use crate::commands::conversations::{row_to_message, Message, StoredAttachment, MESSAGE_COLUMNS};
use crate::commands::settings::{self, Settings};
use crate::providers::{Block, ChatMessage, ChatRequest, ChatResult, Role, ToolCall, ToolResult};
use crate::tools::{skills, PermissionMode, ToolRoute, ToolSet};
use crate::AppState;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::Row;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{oneshot, Notify};
use uuid::Uuid;

/// Cuántos mensajes anteriores se envían como contexto.
const HISTORY_LIMIT: i64 = 60;
const MAX_TOKENS: u32 = 8192;
/// Rondas máximas de herramientas por respuesta.
const MAX_TOOL_ROUNDS: usize = 25;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessagePayload {
    pub content: String,
    pub attachments: Option<Vec<AttachmentPayload>>,
    /// Editar y reenviar / regenerar: se borra este mensaje y todos los posteriores antes de enviar.
    #[serde(default)]
    pub replace_from: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentPayload {
    pub name: String,
    pub mime_type: String,
    /// Data URL o base64 del archivo.
    pub data: String,
}

/// Eventos que se emiten en `stream-{conversationId}` mientras se genera la respuesta.
#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
enum StreamEvent {
    /// El mensaje del usuario ya está guardado.
    User { message: Message },
    Content { content: String },
    /// Mensaje intermedio del asistente que pide usar herramientas (ya guardado).
    Step { message: Message },
    /// Se va a ejecutar una herramienta.
    #[serde(rename_all = "camelCase")]
    ToolStart { tool_call_id: String },
    /// El modelo quiere usar una herramienta que requiere permiso.
    #[serde(rename_all = "camelCase")]
    ToolApproval {
        request_id: String,
        tool_call_id: String,
        name: String,
        label: String,
        input: Value,
        dangerous: bool,
    },
    /// Resultados de una ronda de herramientas (ya guardados).
    Tool { message: Message },
    /// Autocompact: se está resumiendo la conversación antes de enviar.
    Compacting,
    /// Resumen guardado (va antes del mensaje del usuario).
    Compacted { message: Message },
    Done { message: Message },
    Error { error: String },
}

struct Prepared {
    request: ChatRequest,
    provider_id: String,
    set_title: Option<String>,
    mode: String,
    workspace: Option<String>,
    /// Skill invocada con «/nombre» al principio del mensaje.
    invoked_skill: Option<String>,
}

/// Guarda el mensaje del usuario y arma la petición con el historial.
async fn prepare(
    state: &AppState,
    conversation_id: &str,
    message: &SendMessagePayload,
) -> Result<(Prepared, Message), String> {
    let conv = sqlx::query("SELECT provider_id, model_id, system_prompt, title, mode, workspace FROM conversations WHERE id = ?")
        .bind(conversation_id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Conversación no encontrada")?;
    let provider_id: String = conv.get("provider_id");
    let model: String = conv.get("model_id");
    let system: Option<String> = conv.get("system_prompt");
    let title: Option<String> = conv.get("title");
    let mode: String = conv.get::<Option<String>, _>("mode").unwrap_or_else(|| "chat".into());
    let workspace: Option<String> = conv.get("workspace");

    if let Some(from) = &message.replace_from {
        sqlx::query(
            "DELETE FROM messages WHERE conversation_id = ?1
             AND rowid >= (SELECT rowid FROM messages WHERE id = ?2 AND conversation_id = ?1)",
        )
        .bind(conversation_id)
        .bind(from)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    }

    let mut user_msg = insert_message(state, conversation_id, "user", &message.content, None, None, None).await?;
    // Los adjuntos se guardan con el mensaje: se ven en el chat y siguen en el contexto de los turnos siguientes.
    let stored: Vec<StoredAttachment> = message
        .attachments
        .iter()
        .flatten()
        .map(|a| StoredAttachment {
            name: a.name.clone(),
            mime_type: a.mime_type.clone(),
            data: a.data.split_once("base64,").map(|(_, b)| b).unwrap_or(&a.data).trim().to_string(),
        })
        .collect();
    if !stored.is_empty() {
        let json = serde_json::to_string(&stored).map_err(|e| e.to_string())?;
        sqlx::query("UPDATE messages SET attachments_json = ? WHERE id = ?")
            .bind(&json)
            .bind(&user_msg.id)
            .execute(state.db.pool())
            .await
            .map_err(|e| e.to_string())?;
        user_msg.attachments = Some(stored);
    }

    // Solo lo posterior al último resumen (/compact): lo anterior ya está resumido en él.
    let rows = sqlx::query(&format!(
        "SELECT {MESSAGE_COLUMNS} FROM messages WHERE conversation_id = ?1 AND role IN ('user', 'assistant', 'tool', 'summary')
         AND rowid >= {SINCE_SUMMARY}
         ORDER BY created_at DESC, rowid DESC LIMIT ?2"
    ))
    .bind(conversation_id)
    .bind(HISTORY_LIMIT)
    .fetch_all(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    let history: Vec<Message> = rows.iter().rev().filter_map(|r| row_to_message(r).ok()).collect();
    let messages = build_history(&history);

    let set_title = title.filter(|t| !t.trim().is_empty()).is_none().then(|| make_title(&message.content));

    Ok((
        Prepared {
            request: ChatRequest {
                model,
                system,
                messages,
                max_tokens: MAX_TOKENS,
                temperature: None,
                tools: vec![],
            },
            provider_id,
            set_title,
            mode,
            workspace,
            invoked_skill: message
                .content
                .trim_start()
                .strip_prefix('/')
                .and_then(|r| r.split_whitespace().next())
                .map(str::to_string),
        },
        user_msg,
    ))
}

/// Convierte las filas guardadas en mensajes para el proveedor, garantizando que
/// cada llamada a herramienta tenga su resultado y que se empiece por el usuario.
fn build_history(history: &[Message]) -> Vec<ChatMessage> {
    let mut out: Vec<ChatMessage> = Vec::new();
    let mut i = 0;
    while i < history.len() {
        let m = &history[i];
        match m.role.as_str() {
            "summary" => push_merged(
                &mut out,
                ChatMessage::text(
                    Role::User,
                    format!("[Resumen de la parte anterior de esta conversación, que se compactó para ahorrar contexto]\n\n{}", m.content),
                ),
            ),
            "user" => {
                let mut blocks = Vec::new();
                if !m.content.trim().is_empty() {
                    blocks.push(Block::Text(m.content.clone()));
                }
                for att in m.attachments.iter().flatten() {
                    blocks.push(attachment_block(att));
                }
                if !blocks.is_empty() {
                    push_merged(&mut out, ChatMessage { role: Role::User, blocks });
                }
            }
            "assistant" => {
                let mut blocks = Vec::new();
                if !m.content.trim().is_empty() {
                    blocks.push(Block::Text(m.content.clone()));
                }
                let calls = m.tool_calls.clone().unwrap_or_default();
                let next_results = history
                    .get(i + 1)
                    .filter(|n| n.role == "tool")
                    .and_then(|n| n.tool_results.clone())
                    .unwrap_or_default();
                // Solo se envían las llamadas que tienen resultado.
                let answered: Vec<ToolCall> = calls
                    .into_iter()
                    .filter(|c| next_results.iter().any(|r| r.tool_call_id == c.id))
                    .collect();
                let answered_ids: Vec<String> = answered.iter().map(|c| c.id.clone()).collect();
                blocks.extend(answered.into_iter().map(Block::ToolUse));
                if !blocks.is_empty() {
                    push_merged(&mut out, ChatMessage { role: Role::Assistant, blocks });
                }
                if !answered_ids.is_empty() {
                    let results = next_results
                        .into_iter()
                        .filter(|r| answered_ids.contains(&r.tool_call_id))
                        .map(Block::ToolResult)
                        .collect();
                    push_merged(&mut out, ChatMessage { role: Role::User, blocks: results });
                    i += 1; // ya consumimos la fila de resultados
                }
            }
            _ => {} // resultados huérfanos (su llamada quedó fuera del historial)
        }
        i += 1;
    }
    // Debe empezar por un mensaje del usuario que no sea un resultado de herramienta.
    while let Some(first) = out.first() {
        let starts_ok =
            first.role == Role::User && first.blocks.iter().all(|b| matches!(b, Block::Text(_) | Block::Image { .. }));
        if starts_ok {
            break;
        }
        out.remove(0);
    }
    out
}

/// Une mensajes consecutivos del mismo rol (las APIs exigen alternancia).
fn push_merged(out: &mut Vec<ChatMessage>, msg: ChatMessage) {
    match out.last_mut() {
        Some(last) if last.role == msg.role => last.blocks.extend(msg.blocks),
        _ => out.push(msg),
    }
}

/// Bloque para un adjunto: las imágenes van como imagen; los archivos de texto, como texto.
fn attachment_block(att: &StoredAttachment) -> Block {
    if att.is_image() {
        Block::Image { media_type: att.mime_type.clone(), data: att.data.clone() }
    } else if att.mime_type.starts_with("text/") || att.mime_type == "application/json" {
        Block::Text(format!("--- Archivo: {} ---\n{}", att.name, decode_text(&att.data)))
    } else {
        Block::Text(format!("[Adjunto no soportado todavía: {}]", att.name))
    }
}

fn decode_text(data: &str) -> String {
    use base64::Engine;
    let b64 = data.split_once("base64,").map(|(_, b)| b).unwrap_or(data);
    base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .unwrap_or_else(|| data.to_string())
}

fn make_title(content: &str) -> String {
    let line = content.lines().find(|l| !l.trim().is_empty()).unwrap_or("Nueva conversación").trim();
    let mut title: String = line.chars().take(60).collect();
    if line.chars().count() > 60 {
        title.push('…');
    }
    title
}

async fn insert_message(
    state: &AppState,
    conversation_id: &str,
    role: &str,
    content: &str,
    result: Option<&ChatResult>,
    tool_calls: Option<&[ToolCall]>,
    tool_results: Option<&[ToolResult]>,
) -> Result<Message, String> {
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().timestamp();
    let tokens_json = result.and_then(|r| r.usage.as_ref()).and_then(|u| serde_json::to_string(u).ok());
    let calls_json = tool_calls.filter(|c| !c.is_empty()).and_then(|c| serde_json::to_string(c).ok());
    let results_json = tool_results.filter(|r| !r.is_empty()).and_then(|r| serde_json::to_string(r).ok());
    sqlx::query(
        "INSERT INTO messages (id, conversation_id, role, content, tokens_json, tool_calls_json, tool_results_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(conversation_id)
    .bind(role)
    .bind(content)
    .bind(&tokens_json)
    .bind(&calls_json)
    .bind(&results_json)
    .bind(now)
    .execute(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;

    let row = sqlx::query(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE id = ?"))
        .bind(&id)
        .fetch_one(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    row_to_message(&row).map_err(|e| e.to_string())
}

async fn finish(state: &AppState, conversation_id: &str, set_title: Option<String>) -> Result<(), String> {
    let now = Utc::now().timestamp();
    match set_title {
        Some(title) => sqlx::query("UPDATE conversations SET updated_at = ?, title = ? WHERE id = ?")
            .bind(now)
            .bind(title)
            .bind(conversation_id),
        None => sqlx::query("UPDATE conversations SET updated_at = ? WHERE id = ?")
            .bind(now)
            .bind(conversation_id),
    }
    .execute(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Serialize, Clone)]
struct TitleEvent {
    id: String,
    title: String,
}

/// Pide al modelo un título breve y lo guarda si el usuario no lo ha cambiado mientras tanto.
fn spawn_title(
    app: AppHandle,
    conversation_id: String,
    provider_id: String,
    model: String,
    question: String,
    answer: String,
    fallback: String,
) {
    tauri::async_runtime::spawn(async move {
        use tauri::Manager;
        let state = app.state::<Arc<AppState>>();
        let Ok(provider) = state.providers.get_provider(&provider_id).await else { return };
        let excerpt = |s: &str, n: usize| s.chars().take(n).collect::<String>();
        let request = ChatRequest {
            model,
            system: Some(
                "Escribe un título breve (de 2 a 6 palabras) para esta conversación, en el mismo idioma que el usuario. \
                 Responde solo con el título: sin comillas, sin punto final y sin emojis."
                    .into(),
            ),
            messages: vec![ChatMessage::text(
                Role::User,
                format!("Usuario: {}\n\nAsistente: {}", excerpt(&question, 1500), excerpt(&answer, 1500)),
            )],
            max_tokens: 300,
            temperature: None,
            tools: vec![],
        };
        let Ok(result) = provider.stream_chat(request, &mut |_| {}).await else { return };
        let Some(title) = clean_title(&result.content) else { return };
        let updated = sqlx::query("UPDATE conversations SET title = ? WHERE id = ? AND title = ?")
            .bind(&title)
            .bind(&conversation_id)
            .bind(&fallback)
            .execute(state.db.pool())
            .await
            .map(|r| r.rows_affected() > 0)
            .unwrap_or(false);
        if updated {
            let _ = app.emit("conversation-title", TitleEvent { id: conversation_id, title });
        }
    });
}

fn clean_title(raw: &str) -> Option<String> {
    let line = raw.lines().map(str::trim).find(|l| !l.is_empty())?;
    let line = line.trim_start_matches(|c| c == '#' || c == '*').trim();
    let line = line.strip_prefix("Título:").or_else(|| line.strip_prefix("Title:")).unwrap_or(line).trim();
    let t = line.trim_matches(|c: char| matches!(c, '"' | '\'' | '«' | '»' | '“' | '”' | '*' | '.' | '`')).trim();
    if t.is_empty() {
        return None;
    }
    let mut out: String = t.chars().take(60).collect();
    if t.chars().count() > 60 {
        out.push('…');
    }
    Some(out)
}

/// Instrucciones del modo Kairos Code.
const CODE_PROMPT: &str = "Eres Kairos Code, un agente de programación que trabaja directamente en el proyecto del usuario. \
Antes de cambiar nada, explora el proyecto (list_directory, read_file, run_command con git status, ls, rg…) para entender cómo está hecho. \
Haz cambios pequeños y concretos: usa edit_file para modificar archivos existentes y write_file solo para archivos nuevos; respeta el estilo existente y verifica tu trabajo \
ejecutando las pruebas, el compilador o el linter del proyecto. No ejecutes comandos destructivos (rm -rf, git reset --hard, git push --force) \
sin que el usuario lo pida expresamente. Al terminar, resume qué cambiaste y cómo lo comprobaste.";

/// Instrucciones de sistema que se añaden cuando hay herramientas disponibles.
/// Lo que el usuario ha contado de sí mismo en su perfil.
/// Tokens que ocupan el system prompt y las herramientas en la última petición de cada conversación.
static FIXED_CONTEXT: once_cell::sync::Lazy<parking_lot::Mutex<std::collections::HashMap<String, u64>>> =
    once_cell::sync::Lazy::new(Default::default);

/// Estimación de tokens a partir de caracteres (unos 4 por token).
fn estimate_tokens(chars: usize) -> u64 {
    (chars as u64).div_ceil(4)
}

/// Rowid del último resumen de la conversación (?1), o 0 si no hay.
const SINCE_SUMMARY: &str =
    "COALESCE((SELECT MAX(rowid) FROM messages WHERE conversation_id = ?1 AND role = 'summary'), 0)";

/// Archivos de instrucciones del proyecto, como CLAUDE.md en Claude Code.
pub const MEMORY_FILES: [&str; 4] = ["KAIROS.md", "CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md"];
const MAX_MEMORY_BYTES: usize = 40_000;

/// Primer archivo de instrucciones que exista en la carpeta del proyecto.
pub fn project_memory(ws: &std::path::Path) -> Option<(&'static str, String)> {
    MEMORY_FILES.iter().find_map(|name| {
        let text = std::fs::read_to_string(ws.join(name)).ok()?;
        let text = text.trim();
        if text.is_empty() {
            return None;
        }
        let mut cut: String = text.chars().take(MAX_MEMORY_BYTES).collect();
        if cut.len() < text.len() {
            cut.push_str("\n…(recortado)");
        }
        Some((*name, cut))
    })
}

/// Estilos de respuesta, como en la app de Claude.
fn style_note(style: &str) -> Option<&'static str> {
    Some(match style {
        "conciso" => "Estilo de respuesta: conciso. Ve al grano, con frases cortas y sin introducciones ni resúmenes finales; usa listas solo si ayudan.",
        "explicativo" => "Estilo de respuesta: explicativo. Explica paso a paso y el porqué de cada cosa, con ejemplos, como un buen profesor.",
        "formal" => "Estilo de respuesta: formal. Usa un tono profesional y cuidado, bien estructurado, sin coloquialismos ni emojis.",
        _ => return None,
    })
}

/// Tamaño de contexto aproximado de un modelo (en tokens) cuando el proveedor no lo dice.
pub fn context_window(model: &str) -> u64 {
    let m = model.to_ascii_lowercase();
    if m.contains("gemini") {
        1_000_000
    } else if m.contains("claude") {
        200_000
    } else if m.contains("gpt-4.1") || m.contains("gpt-5") {
        400_000
    } else if m.contains("gpt-4o") || m.contains("o1") || m.contains("o3") || m.contains("o4") {
        128_000
    } else if m.contains("llama") || m.contains("mistral") || m.contains("qwen") || m.contains("deepseek") {
        64_000
    } else {
        128_000
    }
}

/// Contexto que se usa de verdad: el del modelo, recortado al tope que ponga el usuario.
pub fn effective_window(model: &str, limit: u64) -> u64 {
    let full = context_window(model);
    if limit > 0 { limit.min(full) } else { full }
}

/// Fracción del contexto a la que se compacta (ajuste entre 50 % y 95 %).
pub fn autocompact_fraction(percent: u32) -> f64 {
    percent.clamp(50, 95) as f64 / 100.0
}

/// Datos del contexto de una conversación: tokens de la última petición y contexto disponible.
pub async fn context_usage(state: &AppState, conversation_id: &str) -> Result<(u64, u64, String), String> {
    let limit = settings::load(state).await.map(|s| s.context_limit).unwrap_or(0);
    let model: String = sqlx::query_scalar("SELECT model_id FROM conversations WHERE id = ?")
        .bind(conversation_id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Conversación no encontrada")?;
    let tokens: Option<String> = sqlx::query_scalar(&format!(
        "SELECT tokens_json FROM messages WHERE conversation_id = ?1 AND role = 'assistant' AND tokens_json IS NOT NULL
         AND rowid > {SINCE_SUMMARY} ORDER BY rowid DESC LIMIT 1"
    ))
    .bind(conversation_id)
    .fetch_optional(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    let used = tokens
        .and_then(|t| serde_json::from_str::<crate::providers::TokenUsage>(&t).ok())
        .map(|u| u.input + u.output)
        .unwrap_or(0);
    Ok((used, effective_window(&model, limit), model))
}

async fn needs_autocompact(state: &AppState, conversation_id: &str) -> bool {
    let Ok(s) = settings::load(state).await else { return false };
    if !s.auto_compact {
        return false;
    }
    match context_usage(state, conversation_id).await {
        Ok((used, window, _)) => used as f64 >= window as f64 * autocompact_fraction(s.autocompact_percent),
        Err(_) => false,
    }
}

const COMPACT_PROMPT: &str = "Vas a compactar una conversación entre un usuario y Kairos (un asistente de IA) para que pueda continuar \
con menos contexto. Escribe un resumen completo en el idioma de la conversación que permita seguir trabajando sin perder nada importante:\n\
- El objetivo del usuario y sus peticiones (con sus palabras cuando importen).\n\
- Decisiones tomadas, datos, nombres, cifras y preferencias que haya expresado.\n\
- Lo que se hizo: archivos leídos o cambiados (con rutas), comandos ejecutados y sus resultados relevantes, errores y cómo se resolvieron.\n\
- El estado actual y lo que queda pendiente o el siguiente paso.\n\
Incluye fragmentos de código solo si son necesarios para continuar. No saludes ni comentes el resumen: escribe solo el resumen.";

/// Transcripción en texto de los mensajes (los resultados largos de herramientas se recortan).
fn transcript(history: &[Message]) -> String {
    let cut = |s: &str, n: usize| -> String {
        if s.chars().count() <= n {
            s.to_string()
        } else {
            format!("{}… (recortado)", s.chars().take(n).collect::<String>())
        }
    };
    let mut out = String::new();
    for m in history {
        match m.role.as_str() {
            "summary" => out.push_str(&format!("[Resumen anterior]\n{}\n\n", m.content)),
            "user" => out.push_str(&format!("Usuario: {}\n\n", m.content)),
            "assistant" => {
                if !m.content.trim().is_empty() {
                    out.push_str(&format!("Kairos: {}\n\n", m.content));
                }
                for c in m.tool_calls.iter().flatten() {
                    out.push_str(&format!("Kairos usa la herramienta {} con {}\n", c.name, cut(&c.input.to_string(), 600)));
                }
            }
            "tool" => {
                for r in m.tool_results.iter().flatten() {
                    let tag = if r.is_error { "error" } else { "resultado" };
                    out.push_str(&format!("[{tag} de {}]: {}\n", r.name, cut(&r.content, 1500)));
                }
                out.push('\n');
            }
            _ => {}
        }
    }
    out
}

/// Resume la conversación desde el último resumen y guarda el nuevo como mensaje «summary».
pub async fn compact_internal(state: &AppState, conversation_id: &str, instructions: Option<&str>) -> Result<Message, String> {
    let conv = sqlx::query("SELECT provider_id, model_id FROM conversations WHERE id = ?")
        .bind(conversation_id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Conversación no encontrada")?;
    let provider_id: String = conv.get("provider_id");
    let model: String = conv.get("model_id");

    let rows = sqlx::query(&format!(
        "SELECT {MESSAGE_COLUMNS} FROM messages WHERE conversation_id = ?1 AND role IN ('user', 'assistant', 'tool', 'summary')
         AND rowid >= {SINCE_SUMMARY} ORDER BY created_at, rowid"
    ))
    .bind(conversation_id)
    .fetch_all(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    let history: Vec<Message> = rows.iter().filter_map(|r| row_to_message(r).ok()).collect();
    if history.iter().filter(|m| m.role == "user").count() == 0 {
        return Err("Todavía no hay nada que compactar".into());
    }

    // Si la transcripción no cabe, se conserva el final (lo más reciente).
    let mut text = transcript(&history);
    let budget = (context_window(&model) as usize).saturating_mul(3).min(1_500_000);
    if text.len() > budget {
        let start = text.len() - budget;
        let start = (start..text.len()).find(|i| text.is_char_boundary(*i)).unwrap_or(start);
        text = format!("(…principio omitido…)\n{}", &text[start..]);
    }
    let mut ask = format!("Conversación a compactar:\n\n{text}");
    if let Some(extra) = instructions.map(str::trim).filter(|s| !s.is_empty()) {
        ask.push_str(&format!("\n\nInstrucciones del usuario para el resumen: {extra}"));
    }

    let provider = state.providers.get_provider(&provider_id).await.map_err(|e| e.to_string())?;
    let request = ChatRequest {
        model,
        system: Some(COMPACT_PROMPT.into()),
        messages: vec![ChatMessage::text(Role::User, ask)],
        max_tokens: MAX_TOKENS,
        temperature: None,
        tools: vec![],
    };
    let result = provider.stream_chat(request, &mut |_| {}).await.map_err(|e| format!("No se pudo compactar: {e}"))?;
    if result.content.trim().is_empty() {
        return Err("El modelo devolvió un resumen vacío".into());
    }
    insert_message(state, conversation_id, "summary", result.content.trim(), Some(&result), None, None).await
}

/// /compact: resume la conversación para seguir con menos contexto.
#[tauri::command]
pub async fn compact_conversation(
    state: State<'_, Arc<AppState>>,
    conversation_id: String,
    instructions: Option<String>,
) -> Result<Message, String> {
    let msg = compact_internal(&state, &conversation_id, instructions.as_deref()).await?;
    finish(&state, &conversation_id, None).await?;
    Ok(msg)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextInfo {
    /// Tokens que ocupó la última petición (entrada + salida).
    pub used: u64,
    pub window: u64,
    pub model: String,
    pub auto_compact: bool,
    pub autocompact_at: f64,
    /// Tope puesto por el usuario (0 = sin tope) y contexto completo del modelo.
    pub limit: u64,
    pub model_window: u64,
    /// Archivo de instrucciones del proyecto que se está usando (KAIROS.md, CLAUDE.md…).
    pub memory_file: Option<String>,
    /// De `used`: lo que ocupan instrucciones y herramientas (estimado) y la conversación.
    pub fixed: u64,
    pub messages: u64,
}

const MEMORY_TEMPLATE: &str = "# Instrucciones para Kairos\n\n\
Kairos lee este archivo en cada conversación de este proyecto (como CLAUDE.md en Claude Code).\n\n\
## El proyecto\n- \n\n## Cómo trabajar\n- \n\n## Comandos útiles\n- \n";

/// /memory: abre el archivo de instrucciones del proyecto (y lo crea si no existe).
#[tauri::command]
pub async fn open_project_memory(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    conversation_id: String,
) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    let ws: Option<String> = sqlx::query_scalar("SELECT workspace FROM conversations WHERE id = ?")
        .bind(&conversation_id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .flatten();
    let ws = ws.ok_or("Esta conversación no tiene proyecto: elige una carpeta con /proyecto")?;
    let dir = std::path::Path::new(&ws);
    let path = MEMORY_FILES
        .iter()
        .map(|f| dir.join(f))
        .find(|p| p.is_file())
        .unwrap_or_else(|| dir.join("KAIROS.md"));
    if !path.exists() {
        std::fs::write(&path, MEMORY_TEMPLATE).map_err(|e| format!("No se pudo crear {}: {e}", path.display()))?;
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// /context: cuánto contexto se está usando.
#[tauri::command]
pub async fn conversation_context(state: State<'_, Arc<AppState>>, conversation_id: String) -> Result<ContextInfo, String> {
    let (used, window, model) = context_usage(&state, &conversation_id).await?;
    let ws: Option<String> = sqlx::query_scalar("SELECT workspace FROM conversations WHERE id = ?")
        .bind(&conversation_id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .flatten();
    let memory_file = ws.and_then(|w| project_memory(std::path::Path::new(&w)).map(|(f, _)| f.to_string()));
    let s = settings::load(&state).await.unwrap_or_default();
    let fixed = FIXED_CONTEXT.lock().get(&conversation_id).copied().unwrap_or(0).min(used);
    Ok(ContextInfo {
        fixed,
        messages: used - fixed,
        used,
        window,
        model_window: context_window(&model),
        model,
        auto_compact: s.auto_compact,
        autocompact_at: autocompact_fraction(s.autocompact_percent),
        limit: s.context_limit,
        memory_file,
    })
}

fn profile_note(settings: &Settings) -> Option<String> {
    let mut parts = Vec::new();
    let name = settings.user_name.trim();
    if !name.is_empty() {
        parts.push(format!("El usuario se llama {name}."));
    }
    let about = settings.user_about.trim();
    if !about.is_empty() {
        parts.push(format!("Lo que el usuario cuenta de sí mismo:\n{about}"));
    }
    let how = settings.user_instructions.trim();
    if !how.is_empty() {
        parts.push(format!("Cómo quiere el usuario que le respondas:\n{how}"));
    }
    (!parts.is_empty()).then(|| format!("Perfil del usuario (tenlo en cuenta sin mencionarlo salvo que venga a cuento):\n{}", parts.join("\n\n")))
}

fn tools_system_note(settings: &Settings, tools: &ToolSet) -> String {
    let mut note = format!(
        "Fecha y hora actual: {}. Sistema: {}. Tienes herramientas disponibles; úsalas cuando ayuden a responder mejor \
         (por ejemplo, busca en la web para datos actuales) y explica brevemente lo que haces.",
        chrono::Local::now().format("%Y-%m-%d %H:%M"),
        match std::env::consts::OS { "macos" => "macOS", "windows" => "Windows", "linux" => "Linux", other => other }
    );
    if tools.routes.contains_key("read_file") {
        if settings.tool_folders.is_empty() {
            note.push_str(" No hay carpetas autorizadas para archivos: si el usuario pide trabajar con archivos, indícale que añada una en Configuración → Herramientas.");
        } else {
            note.push_str(&format!(" Carpetas autorizadas para archivos: {}.", settings.tool_folders.join(", ")));
        }
    }
    note
}

/// Nombre legible de una herramienta para mostrar al usuario.
fn tool_label(tools: &ToolSet, name: &str) -> String {
    match tools.routes.get(name) {
        Some(crate::tools::ToolRoute::Mcp { server_name, tool, .. }) => format!("{server_name} · {tool}"),
        _ => match name {
            "web_search" => "Búsqueda web".into(),
            "fetch_url" => "Leer página web".into(),
            "list_directory" => "Listar carpeta".into(),
            "read_file" => "Leer archivo".into(),
            "write_file" => "Escribir archivo".into(),
            "edit_file" => "Editar archivo".into(),
            "run_command" => "Ejecutar comando".into(),
            other => other.into(),
        },
    }
}

/// Envía un mensaje y espera la respuesta completa (sin streaming ni herramientas).
#[tauri::command]
pub async fn send_message(
    state: State<'_, Arc<AppState>>,
    conversation_id: String,
    message: SendMessagePayload,
) -> Result<Message, String> {
    let (prepared, _user) = prepare(&state, &conversation_id, &message).await?;
    let provider = state.providers.get_provider(&prepared.provider_id).await.map_err(|e| e.to_string())?;
    let result = provider.stream_chat(prepared.request, &mut |_| {}).await.map_err(|e| e.to_string())?;
    let msg = insert_message(&state, &conversation_id, "assistant", &result.content, Some(&result), None, None).await?;
    finish(&state, &conversation_id, prepared.set_title).await?;
    Ok(msg)
}

/// Envía un mensaje y emite la respuesta por trozos en el evento `stream-{conversationId}`.
/// Si el modelo pide herramientas, las ejecuta (pidiendo permiso según los ajustes) y sigue.
#[tauri::command]
pub async fn stream_message(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    conversation_id: String,
    message: SendMessagePayload,
) -> Result<(), String> {
    let channel = format!("stream-{conversation_id}");
    let emit = |ev: StreamEvent| {
        let _ = app.emit(&channel, ev);
    };

    // Autocompact: si la última petición ya ocupaba casi todo el contexto, se resume antes de seguir.
    if message.replace_from.is_none() && needs_autocompact(&state, &conversation_id).await {
        emit(StreamEvent::Compacting);
        match compact_internal(&state, &conversation_id, None).await {
            Ok(summary) => emit(StreamEvent::Compacted { message: summary }),
            Err(e) => tracing::warn!("No se pudo autocompactar: {e}"),
        }
    }

    let (prepared, user_msg) = prepare(&state, &conversation_id, &message).await?;
    emit(StreamEvent::User { message: user_msg });

    let cancel = Arc::new(Notify::new());
    state.cancels.lock().await.insert(conversation_id.clone(), cancel.clone());

    let set_title = prepared.set_title.clone();
    let title_job = (prepared.provider_id.clone(), prepared.request.model.clone());
    let outcome = run_turn(&state, &conversation_id, prepared, &emit, &cancel).await;
    state.cancels.lock().await.remove(&conversation_id);

    match outcome {
        Ok(msg) => {
            finish(&state, &conversation_id, set_title.clone()).await?;
            // Primera respuesta: el modelo propone un título corto (en segundo plano).
            if let Some(fallback) = set_title {
                spawn_title(app.clone(), conversation_id.clone(), title_job.0, title_job.1, message.content.clone(), msg.content.clone(), fallback);
            }
            emit(StreamEvent::Done { message: msg });
        }
        Err(error) => {
            finish(&state, &conversation_id, set_title).await?;
            emit(StreamEvent::Error { error });
        }
    }
    Ok(())
}

async fn run_turn(
    state: &AppState,
    conversation_id: &str,
    prepared: Prepared,
    emit: &(dyn Fn(StreamEvent) + Sync),
    cancel: &Notify,
) -> Result<Message, String> {
    let mut settings = settings::load(state).await.unwrap_or_default();
    // La carpeta del proyecto queda autorizada y es la carpeta de trabajo de los comandos.
    if let Some(ws) = &prepared.workspace {
        settings.tool_folders.retain(|f| f != ws);
        settings.tool_folders.insert(0, ws.clone());
    }
    let is_code = prepared.mode == "code";
    if is_code {
        settings.file_tools = true;
        settings.command_tools = true;
    }
    let mode = PermissionMode::parse(&settings.tool_permission);
    let mut tools = state.tools.available(&settings).await;

    // Skills: nombre y descripción en el system prompt; el contenido se carga con use_skill.
    let skill_list = skills::discover(&state.skills_dir, prepared.workspace.as_deref(), &settings.disabled_skills);
    let skills_note = skills::system_note(&skill_list);
    if skills_note.is_some() {
        for spec in skills::specs() {
            tools.routes.insert(spec.name.clone(), ToolRoute::Skill);
            tools.specs.push(spec);
        }
    }
    let invoked = prepared
        .invoked_skill
        .as_ref()
        .and_then(|n| skill_list.iter().find(|s| s.enabled && &s.name == n))
        .and_then(|s| skills::render(s).ok());
    let provider = state.providers.get_provider(&prepared.provider_id).await.map_err(|e| e.to_string())?;

    let prepared_provider_id = prepared.provider_id.clone();
    let mut request = prepared.request;
    request.tools = tools.specs.clone();
    if !tools.specs.is_empty() {
        let mut note = tools_system_note(&settings, &tools);
        if let Some(ws) = &prepared.workspace {
            note.push_str(&format!(
                " El usuario está trabajando en el proyecto de la carpeta {ws}; las rutas relativas que mencione se refieren a ella y los comandos se ejecutan ahí."
            ));
        }
        if is_code {
            note = format!("{CODE_PROMPT}\n\n{note}");
        }
        if let Some(sn) = &skills_note {
            note.push_str("\n\n");
            note.push_str(sn);
        }
        if let Some(content) = &invoked {
            note.push_str(&format!(
                "\n\nEl usuario ha invocado esta skill al principio de su mensaje; síguela:\n\n{content}"
            ));
        }
        request.system = Some(match request.system.take().filter(|s| !s.trim().is_empty()) {
            Some(s) => format!("{s}\n\n{note}"),
            None => note,
        });
    }

    if let Some(ws) = &prepared.workspace {
        if let Some((file, text)) = project_memory(std::path::Path::new(ws)) {
            let note = format!(
                "Instrucciones del proyecto (archivo {file} de la carpeta del proyecto; síguelas):\n\n{text}"
            );
            request.system = Some(match request.system.take().filter(|s| !s.trim().is_empty()) {
                Some(s) => format!("{s}\n\n{note}"),
                None => note,
            });
        }
    }
    if let Some(style) = style_note(&settings.response_style) {
        request.system = Some(match request.system.take().filter(|s| !s.trim().is_empty()) {
            Some(s) => format!("{s}\n\n{style}"),
            None => style.to_string(),
        });
    }

    if let Some(profile) = profile_note(&settings) {
        request.system = Some(match request.system.take().filter(|s| !s.trim().is_empty()) {
            Some(s) => format!("{s}\n\n{profile}"),
            None => profile,
        });
    }

    // Cuánto ocupan las instrucciones y las herramientas (para el desglose del contexto).
    let fixed_chars = request.system.as_deref().map_or(0, str::len)
        + serde_json::to_string(&request.tools).map_or(0, |t| t.len());
    FIXED_CONTEXT.lock().insert(conversation_id.to_string(), estimate_tokens(fixed_chars));

    for round in 0..=MAX_TOOL_ROUNDS {
        if round == MAX_TOOL_ROUNDS {
            request.tools.clear(); // última vuelta: obligar a responder con texto
        }
        let mut on_delta = |text: &str| emit(StreamEvent::Content { content: text.to_string() });
        let result = tokio::select! {
            r = provider.stream_chat(request.clone(), &mut on_delta) => r.map_err(|e| e.to_string())?,
            _ = cancel.notified() => return Err("Respuesta detenida".into()),
        };
        if let Some(limits) = &result.limits {
            state.rate_limits.lock().await.insert(prepared_provider_id.clone(), limits.clone());
        }

        if result.tool_calls.is_empty() {
            return insert_message(state, conversation_id, "assistant", &result.content, Some(&result), None, None).await;
        }

        let step = insert_message(
            state,
            conversation_id,
            "assistant",
            &result.content,
            Some(&result),
            Some(&result.tool_calls),
            None,
        )
        .await?;
        emit(StreamEvent::Step { message: step });

        let mut results = Vec::new();
        for call in &result.tool_calls {
            let Some(route) = tools.routes.get(&call.name) else {
                results.push(ToolResult {
                    tool_call_id: call.id.clone(),
                    name: call.name.clone(),
                    content: format!("Error: la herramienta «{}» no existe", call.name),
                    is_error: true,
                    change: None,
                });
                continue;
            };

            let approved = if route.needs_approval(&call.name, mode) {
                let request_id = Uuid::new_v4().to_string();
                let (tx, rx) = oneshot::channel();
                state.approvals.lock().await.insert(request_id.clone(), tx);
                emit(StreamEvent::ToolApproval {
                    request_id: request_id.clone(),
                    tool_call_id: call.id.clone(),
                    name: call.name.clone(),
                    label: tool_label(&tools, &call.name),
                    input: call.input.clone(),
                    dangerous: route.is_dangerous(&call.name),
                });
                let answer = tokio::select! {
                    a = rx => a.unwrap_or(false),
                    _ = cancel.notified() => {
                        state.approvals.lock().await.remove(&request_id);
                        return Err("Respuesta detenida".into());
                    }
                };
                answer
            } else {
                true
            };

            if !approved {
                results.push(ToolResult {
                    tool_call_id: call.id.clone(),
                    name: call.name.clone(),
                    content: "El usuario no permitió usar esta herramienta. No lo intentes de nuevo salvo que te lo pida.".into(),
                    is_error: true,
                    change: None,
                });
                continue;
            }

            emit(StreamEvent::ToolStart { tool_call_id: call.id.clone() });
            let (content, is_error, change) = if matches!(route, ToolRoute::Skill) {
                match skills::execute(&skill_list, &call.name, &call.input) {
                    Ok(out) => (out, false, None),
                    Err(e) => (format!("Error: {e:#}"), true, None),
                }
            } else {
                tokio::select! {
                    r = state.tools.execute(route, &call.name, &call.input, &settings) => r,
                    _ = cancel.notified() => return Err("Respuesta detenida".into()),
                }
            };
            results.push(ToolResult { tool_call_id: call.id.clone(), name: call.name.clone(), content, is_error, change });
        }

        let tool_msg = insert_message(state, conversation_id, "tool", "", None, None, Some(&results)).await?;
        emit(StreamEvent::Tool { message: tool_msg });

        request.messages.push(ChatMessage {
            role: Role::Assistant,
            blocks: std::iter::once(Block::Text(result.content.clone()))
                .filter(|b| matches!(b, Block::Text(t) if !t.trim().is_empty()))
                .chain(result.tool_calls.iter().cloned().map(Block::ToolUse))
                .collect(),
        });
        request.messages.push(ChatMessage { role: Role::User, blocks: results.into_iter().map(Block::ToolResult).collect() });
    }
    unreachable!()
}

/// Respuesta del usuario a una petición de permiso.
#[tauri::command]
pub async fn respond_tool_approval(
    state: State<'_, Arc<AppState>>,
    request_id: String,
    approved: bool,
) -> Result<(), String> {
    if let Some(tx) = state.approvals.lock().await.remove(&request_id) {
        let _ = tx.send(approved);
    }
    Ok(())
}

/// Detiene la respuesta en curso de una conversación.
#[tauri::command]
pub async fn cancel_stream(state: State<'_, Arc<AppState>>, conversation_id: String) -> Result<(), String> {
    if let Some(n) = state.cancels.lock().await.get(&conversation_id) {
        n.notify_waiters();
        n.notify_one();
    }
    Ok(())
}

/// Deshace el cambio de archivo de un paso (write_file / edit_file) y lo marca en el historial,
/// para que el modelo sepa en los siguientes turnos que el archivo volvió a su estado anterior.
#[tauri::command]
pub async fn revert_file_change(
    state: State<'_, Arc<AppState>>,
    message_id: String,
    tool_call_id: String,
) -> Result<Message, String> {
    let json: Option<String> = sqlx::query_scalar("SELECT tool_results_json FROM messages WHERE id = ?")
        .bind(&message_id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .flatten();
    let mut results: Vec<ToolResult> =
        json.and_then(|j| serde_json::from_str(&j).ok()).ok_or("No se encontró el paso")?;
    let result = results
        .iter_mut()
        .find(|r| r.tool_call_id == tool_call_id)
        .ok_or("No se encontró el resultado de la herramienta")?;
    let change = result.change.as_mut().ok_or("Este paso no tiene cambios que deshacer")?;
    if change.reverted {
        return Err("Este cambio ya se deshizo".into());
    }
    crate::tools::builtin::revert_change(change).map_err(|e| e.to_string())?;
    change.reverted = true;
    result.content.push_str("\n\n[El usuario deshizo este cambio: el archivo volvió a su estado anterior.]");

    sqlx::query("UPDATE messages SET tool_results_json = ? WHERE id = ?")
        .bind(serde_json::to_string(&results).map_err(|e| e.to_string())?)
        .bind(&message_id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    let row = sqlx::query(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE id = ?"))
        .bind(&message_id)
        .fetch_one(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    row_to_message(&row).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn cleans_generated_titles() {
        assert_eq!(super::clean_title("\n\"Receta de pan casero.\"\n").as_deref(), Some("Receta de pan casero"));
        assert_eq!(super::clean_title("**Título:** Viaje a Japón").as_deref(), Some("Viaje a Japón"));
        assert_eq!(super::clean_title("   "), None);
    }

    use super::*;

#[test]
    fn images_go_into_history() {
        let mut m = msg("user", "¿Qué es esto?", None, None);
        m.attachments = Some(vec![
            StoredAttachment { name: "a.png".into(), mime_type: "image/png".into(), data: "iVBOR".into() },
            StoredAttachment { name: "n.txt".into(), mime_type: "text/plain".into(), data: "aG9sYQ==".into() },
        ]);
        let only_image = {
            let mut m = msg("user", "", None, None);
            m.attachments = Some(vec![StoredAttachment { name: "b.jpg".into(), mime_type: "image/jpeg".into(), data: "/9j/".into() }]);
            m
        };
        let out = build_history(&[m, msg("assistant", "Un gato", None, None), only_image]);
        assert_eq!(out.len(), 3);
        assert!(matches!(&out[0].blocks[1], Block::Image { media_type, data } if media_type == "image/png" && data == "iVBOR"));
        assert!(matches!(&out[0].blocks[2], Block::Text(t) if t.contains("n.txt") && t.contains("hola")));
        // Un mensaje solo con imagen también cuenta.
        assert!(matches!(&out[2].blocks[0], Block::Image { .. }));
    }

        fn msg(role: &str, content: &str, calls: Option<Vec<&str>>, results: Option<Vec<&str>>) -> Message {
        Message {
            id: Uuid::new_v4().to_string(),
            conversation_id: "c".into(),
            role: role.into(),
            content: content.into(),
            tokens: None,
            tool_calls: calls.map(|ids| {
                ids.into_iter()
                    .map(|id| ToolCall { id: id.into(), name: "t".into(), input: serde_json::json!({}), extra: None })
                    .collect()
            }),
            tool_results: results.map(|ids| {
                ids.into_iter()
                    .map(|id| ToolResult { tool_call_id: id.into(), name: "t".into(), content: "ok".into(), is_error: false, change: None })
                    .collect()
            }),
            attachments: None,
            created_at: 0,
        }
    }

    #[test]
    fn summary_becomes_context_and_memory_is_read() {
        let h = vec![msg("summary", "Hablábamos de pan", None, None), msg("user", "¿y la masa madre?", None, None)];
        let out = build_history(&h);
        assert_eq!(out.len(), 1, "el resumen se une al mensaje del usuario");
        let text = format!("{:?}", out[0].blocks);
        assert!(text.contains("Hablábamos de pan") && text.contains("masa madre"));

        let dir = std::env::temp_dir().join(format!("kairos-mem-{}", Uuid::new_v4()));
        std::fs::create_dir_all(dir.join(".claude")).unwrap();
        assert!(project_memory(&dir).is_none());
        std::fs::write(dir.join(".claude/CLAUDE.md"), "usa pnpm").unwrap();
        assert_eq!(project_memory(&dir).unwrap().0, ".claude/CLAUDE.md");
        std::fs::write(dir.join("KAIROS.md"), "  ").unwrap(); // vacío: se ignora
        std::fs::write(dir.join("CLAUDE.md"), "tests con cargo").unwrap();
        assert_eq!(project_memory(&dir).unwrap(), ("CLAUDE.md", "tests con cargo".into()));
        std::fs::remove_dir_all(&dir).ok();

        assert!(context_window("claude-sonnet-5-5") >= 200_000);
        assert!(context_window("gemini-2.5-pro") >= 1_000_000);
        assert!(style_note("conciso").is_some() && style_note("normal").is_none());
        assert_eq!(effective_window("claude-sonnet-5-5", 0), 200_000);
        assert_eq!(effective_window("claude-sonnet-5-5", 50_000), 50_000);
        assert_eq!(effective_window("claude-sonnet-5-5", 900_000), 200_000, "no pasa del máximo del modelo");
        assert_eq!(autocompact_fraction(80), 0.8);
        assert_eq!(autocompact_fraction(10), 0.5);
        assert_eq!(autocompact_fraction(100), 0.95);
    }

    #[tokio::test]
    async fn history_starts_at_last_summary() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE messages (conversation_id TEXT, role TEXT, content TEXT)").execute(&pool).await.unwrap();
        for (c, role, content) in [
            ("a", "user", "viejo"), ("a", "summary", "r1"), ("b", "user", "otra conv"),
            ("a", "user", "medio"), ("a", "summary", "r2"), ("a", "user", "nuevo"),
        ] {
            sqlx::query("INSERT INTO messages VALUES (?, ?, ?)").bind(c).bind(role).bind(content).execute(&pool).await.unwrap();
        }
        let got: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT content FROM messages WHERE conversation_id = ?1 AND rowid >= {SINCE_SUMMARY} ORDER BY rowid"
        ))
        .bind("a")
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(got, ["r2", "nuevo"]);
        let all: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT content FROM messages WHERE conversation_id = ?1 AND rowid >= {SINCE_SUMMARY} ORDER BY rowid"
        ))
        .bind("b")
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(all, ["otra conv"], "sin resumen se usa todo");
    }

    #[test]
    fn history_pairs_tool_calls() {
        let h = vec![
            msg("tool", "", None, Some(vec!["x"])), // huérfano: se descarta
            msg("user", "hola", None, None),
            msg("assistant", "busco", Some(vec!["a", "b"]), None),
            msg("tool", "", None, Some(vec!["a"])), // falta "b": se quita la llamada
            msg("assistant", "listo", None, None),
            msg("user", "otra", None, None),
            msg("assistant", "", Some(vec!["c"]), None), // sin resultados (interrumpido)
            msg("user", "sigue", None, None),
        ];
        let out = build_history(&h);
        let roles: Vec<Role> = out.iter().map(|m| m.role).collect();
        assert_eq!(roles, vec![Role::User, Role::Assistant, Role::User, Role::Assistant, Role::User]);
        // asistente: texto + llamada "a"
        assert_eq!(out[1].blocks.len(), 2);
        assert!(matches!(&out[1].blocks[1], Block::ToolUse(c) if c.id == "a"));
        // resultados de "a"
        assert!(matches!(&out[2].blocks[0], Block::ToolResult(r) if r.tool_call_id == "a"));
        // "listo" se une con nada; luego "otra" + "sigue" quedan unidos (la llamada "c" se descartó)
        assert_eq!(out[4].blocks.len(), 2);
    }
}
