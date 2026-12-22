use crate::commands::conversations::{row_to_message, Message, MessageThinking, StoredAttachment, MESSAGE_COLUMNS};
use crate::commands::settings::{self, Settings};
use crate::pricing::{self, Price};
use crate::providers::{
    Block, ChatMessage, ChatRequest, ChatResult, Delta, ModelLimits, Role, StopKind, TokenUsage, ToolCall, ToolResult,
    DEFAULT_MAX_OUTPUT,
};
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
/// Salida máxima de la compactación (las respuestas usan la del modelo).
const MAX_TOKENS: u32 = DEFAULT_MAX_OUTPUT;
/// Rondas máximas de herramientas por respuesta.
const MAX_TOOL_ROUNDS: usize = 25;
/// Modo ahorro: caracteres máximos de cada resultado de herramienta que se envían al modelo
/// (el resultado completo se guarda igual en el historial).
const SAVING_MAX_OUTPUT: usize = 12_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessagePayload {
    pub content: String,
    pub attachments: Option<Vec<AttachmentPayload>>,
    /// Editar y reenviar / regenerar: se borra este mensaje y todos los posteriores antes de enviar.
    #[serde(default)]
    pub replace_from: Option<String>,
    /// Modo plan (Kairos Code): investigar y proponer un plan sin cambiar nada.
    #[serde(default)]
    pub plan: bool,
    /// Pensamiento extendido (solo tiene efecto en los modelos que lo admiten).
    #[serde(default)]
    pub thinking: bool,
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
    /// Trozo del razonamiento (pensamiento extendido).
    Thinking { content: String },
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
    /// El modelo pregunta algo al usuario (ask_user) y espera su respuesta.
    #[serde(rename_all = "camelCase")]
    Question { request_id: String, tool_call_id: String },
    /// Resultados de una ronda de herramientas (ya guardados).
    Tool { message: Message },
    /// El modelo está escribiendo los argumentos de una llamada (p. ej. el contenido de un archivo).
    ToolInput { name: String, chars: usize, path: Option<String> },
    /// Autocompact: se está resumiendo la conversación antes de enviar.
    Compacting,
    /// Resumen guardado (va antes del mensaje del usuario).
    Compacted { message: Message },
    /// `incomplete`: «length», «empty» o «cut» si la respuesta no está entera.
    Done {
        message: Message,
        #[serde(skip_serializing_if = "Option::is_none")]
        incomplete: Option<&'static str>,
    },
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
    plan: bool,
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
    let mut messages = build_history(&history);
    // Proyecto del chat: instrucciones y archivos de conocimiento.
    let mut system = system;
    if let Some(ctx) = crate::commands::projects::context_for(state.db.pool(), conversation_id).await {
        system = Some(match system.filter(|s| !s.trim().is_empty()) {
            Some(s) => format!("{}\n\n{s}", ctx.system),
            None => ctx.system,
        });
        crate::commands::projects::prepend_blocks(&mut messages, ctx.blocks);
    }

    let set_title = title.filter(|t| !t.trim().is_empty()).is_none().then(|| make_title(&message.content));

    Ok((
        Prepared {
            request: ChatRequest {
                model,
                system,
                messages,
                // Se ajusta al modelo antes de enviar.
                max_tokens: MAX_TOKENS,
                temperature: None,
                tools: vec![],
                thinking: message.thinking,
            },
            provider_id,
            set_title,
            plan: message.plan && mode == "code",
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
                let mut blocks: Vec<Block> =
                    m.thinking.iter().flat_map(|t| t.blocks.iter().cloned().map(Block::Thinking)).collect();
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
            first.role == Role::User && first.blocks.iter().all(|b| matches!(b, Block::Text(_) | Block::Image { .. } | Block::Document { .. }));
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
    } else if att.mime_type == "application/pdf" {
        let data = att.data.split_once("base64,").map(|(_, b)| b).unwrap_or(&att.data);
        Block::Document { media_type: att.mime_type.clone(), data: data.to_string(), name: att.name.clone() }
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
    let thinking_json = result
        .filter(|r| !r.thinking.is_empty())
        .map(|r| MessageThinking { blocks: r.thinking.clone(), ms: r.thinking_ms })
        .and_then(|t| serde_json::to_string(&t).ok());
    sqlx::query(
        "INSERT INTO messages (id, conversation_id, role, content, tokens_json, tool_calls_json, tool_results_json, thinking_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(conversation_id)
    .bind(role)
    .bind(content)
    .bind(&tokens_json)
    .bind(&calls_json)
    .bind(&results_json)
    .bind(&thinking_json)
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
            thinking: false,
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

/// Instrucciones del modo Kairos Code. En modo plan se omite todo lo que habla de cambiar archivos.
fn code_prompt(plan: bool) -> String {
    let changes = if plan {
        ""
    } else {
        "- Haz cambios pequeños y concretos, respetando el estilo existente. Los archivos se crean y se cambian solo con \
write_file y edit_file, nunca con run_command (nada de cat, echo, heredocs, tee ni sed -i). Para cambiar parte de un archivo \
usa edit_file; write_file sirve para crear un archivo o reescribirlo entero. Si write_file falla, lee el error y corrige la llamada.\n\
- Archivos largos (más de unas 400 líneas): escríbelos por partes (write_file con la primera y edit_file para ampliarlo).\n\
- Verifica tu trabajo con las pruebas, el compilador o el linter del proyecto.\n"
    };
    let ending = if plan {
        ""
    } else {
        "\n- Al terminar, resume en pocas líneas qué cambiaste, qué comprobaste de verdad (y cómo) y qué quedó sin comprobar."
    };
    format!(
        "Eres Kairos Code, un agente de programación que trabaja directamente en el proyecto del usuario.\n\
- Explora solo lo que la petición necesita. Tienes abajo la estructura del proyecto: no la vuelvas a listar. \
Localiza el código con search_files y lee solo los archivos (o los trozos, con offset y limit) que vayas a usar o cambiar.\n\
- Lo que ya leíste en esta conversación sigue valiendo: no vuelvas a leer un archivo salvo que haya cambiado desde entonces \
o necesites un trozo que no tienes (por ejemplo, el texto exacto para edit_file).\n\
- Pregunta con ask_user (con 2 a 4 opciones si las hay) solo si falta un dato que únicamente el usuario sabe o si equivocarte \
saldría caro o sería difícil de deshacer. En decisiones técnicas o de diseño con una opción razonable (framework, estructura, \
colores), elige la más sencilla, sigue y di qué elegiste. No inventes requisitos, nombres ni datos.\n\
- Si la petición tiene 3 o más pasos, después de entenderla llama a update_tasks con la lista de tareas y ve actualizándola \
(una en curso a la vez). No escribas además la lista en el texto.\n\
{changes}\
- No ejecutes comandos destructivos (rm -rf, git reset --hard, git push --force) sin que el usuario lo pida expresamente.\
{ending}"
    )
}

/// Instrucciones del modo plan (Kairos Code).
const PLAN_PROMPT: &str = "MODO PLAN: el usuario quiere ver un plan antes de que cambies nada. \
No modifiques archivos (no tienes edit_file ni write_file) y usa run_command solo para comandos que no cambian nada (git status, git log, ls, cat, pruebas…). \
1) Investiga lo justo para entender la petición. Si te falta algo que solo el usuario sabe, pregúntaselo con ask_user (no lo supongas). \
2) Llama a update_tasks con los pasos del plan, todos como «pending». \
3) Responde con el plan: qué vas a cambiar y en qué archivos, decisiones y riesgos, y cómo lo comprobarás. Breve y concreto, sin repetir la lista de tareas paso a paso. \
En las comprobaciones pon solo las que puedas hacer con tus herramientas y con comandos que existan en el proyecto (no tienes navegador), \
y aparte lo que el usuario tendrá que probar a mano. \
Termina ahí: el usuario lo aprobará o te pedirá cambios.";

/// Para que no se invente las cosas (con y sin la herramienta de preguntar).
const HONESTY: &str = "No inventes: si no sabes algo o no estás seguro, dilo claramente en vez de suponerlo, \
y si te falta información que solo el usuario sabe, pregúntasela.";
const HONESTY_ASK: &str = "No inventes: si no sabes algo o no estás seguro, dilo claramente en vez de suponerlo. \
Pregunta con ask_user solo cuando falte un dato que únicamente el usuario sabe (datos, nombres, preferencias, qué quiere exactamente) \
o cuando una mala elección salga cara o sea difícil de deshacer, y ofrece de 2 a 4 opciones si las hay. \
En decisiones técnicas o de diseño con una opción razonable, elige la más sencilla, sigue y di qué elegiste.";

/// Entradas máximas del árbol del proyecto que se pone en las instrucciones.
const TREE_ENTRIES: usize = 250;

/// Tokens que ocupan el system prompt y las herramientas en la petición en curso de cada conversación
/// (se guardan también con cada respuesta, en `tokens.fixed`).
static FIXED_CONTEXT: once_cell::sync::Lazy<parking_lot::Mutex<std::collections::HashMap<String, u64>>> =
    once_cell::sync::Lazy::new(Default::default);

/// Estimación de tokens a partir de caracteres (unos 4 por token).
fn estimate_tokens(chars: usize) -> u64 {
    (chars as u64).div_ceil(4)
}

/// Tokens aproximados que ocupa un mensaje guardado en el contexto.
fn estimate_message(m: &Message) -> u64 {
    let mut chars = m.content.len();
    for c in m.tool_calls.iter().flatten() {
        chars += c.name.len() + c.input.to_string().len();
    }
    for r in m.tool_results.iter().flatten() {
        chars += r.content.len();
    }
    for t in m.thinking.iter().flat_map(|t| &t.blocks) {
        chars += t.text.len() + t.signature.as_ref().map_or(0, |s| s.len() / 4);
    }
    let mut tokens = estimate_tokens(chars);
    for a in m.attachments.iter().flatten() {
        // Una imagen reducida ronda los 1 500 tokens; un archivo de texto, su texto.
        tokens += if a.is_image() {
            1_600
        } else if a.mime_type == "application/pdf" {
            // Los proveedores que leen PDF cobran texto + imagen de cada página (~1 800 tokens).
            use base64::Engine;
            let pages = base64::engine::general_purpose::STANDARD
                .decode(a.data.trim())
                .map(|b| crate::pdf::page_count(&b))
                .unwrap_or(1)
                .max(1);
            pages as u64 * 1_800
        } else {
            estimate_tokens(a.data.len() * 3 / 4)
        };
    }
    tokens + 4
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
    let m = model.to_ascii_lowercase().replace('.', "-");
    if m.contains("gemini") {
        1_000_000
    } else if m.contains("claude") || m.contains("fable") || m.contains("mythos") {
        // La familia 5 y Opus/Sonnet 4.6 en adelante admiten 1M; los anteriores, 200k.
        const MILLION: [&str; 9] =
            ["fable", "mythos", "opus-5", "sonnet-5", "haiku-5", "opus-4-6", "opus-4-7", "opus-4-8", "sonnet-4-6"];
        if MILLION.iter().any(|x| m.contains(x)) { 1_000_000 } else { 200_000 }
    } else if m.contains("gpt-4.1") || m.contains("gpt-4-1") || m.contains("gpt-5") {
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

/// Proporción 175 000 / 200 000: con un tope en tokens, en contextos menores se compacta a esta altura.
const TOKENS_RATIO: f64 = 0.875;

/// Tokens a partir de los cuales se compacta sola la conversación.
/// Con un tope en tokens (por defecto 175 000) se usa ese, sin pasar del 87,5 % del contexto;
/// sin tope, el porcentaje del ajuste.
pub fn autocompact_threshold(window: u64, s: &Settings) -> u64 {
    if s.autocompact_tokens > 0 {
        s.autocompact_tokens.min((window as f64 * TOKENS_RATIO) as u64)
    } else {
        (window as f64 * autocompact_fraction(s.autocompact_percent)) as u64
    }
}

/// Contexto que ocupa una conversación.
pub struct ContextUsage {
    /// Tokens que se enviarían ahora (última petición medida + lo añadido después, o estimación).
    pub used: u64,
    pub window: u64,
    pub model: String,
    /// De `used`, instrucciones y herramientas.
    pub fixed: u64,
    /// No hay medida del proveedor: es una estimación por caracteres.
    pub estimated: bool,
}

/// Cuánto contexto ocupa la conversación: lo que informó el proveedor en la última respuesta
/// posterior al último resumen, más lo que se ha añadido después. Si no hay medida (recién
/// compactada, proveedor que no informa del uso…), se estima a partir del texto.
pub async fn context_usage(state: &AppState, conversation_id: &str) -> Result<ContextUsage, String> {
    let limit = settings::load(state).await.map(|s| s.context_limit).unwrap_or(0);
    let model: String = sqlx::query_scalar("SELECT model_id FROM conversations WHERE id = ?")
        .bind(conversation_id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Conversación no encontrada")?;
    let window = effective_window(&model, limit);

    let rows = sqlx::query(&format!(
        "SELECT {MESSAGE_COLUMNS} FROM messages WHERE conversation_id = ?1
         AND role IN ('user', 'assistant', 'tool', 'summary') AND rowid >= {SINCE_SUMMARY} ORDER BY rowid"
    ))
    .bind(conversation_id)
    .fetch_all(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    let history: Vec<Message> = rows.iter().filter_map(|r| row_to_message(r).ok()).collect();

    // Instrucciones y herramientas: las de la petición en curso o las guardadas con la última respuesta.
    let last_fixed: Option<u64> = sqlx::query_scalar(
        "SELECT CAST(json_extract(tokens_json, '$.fixed') AS INTEGER) FROM messages
         WHERE conversation_id = ? AND role = 'assistant' AND json_extract(tokens_json, '$.fixed') IS NOT NULL
         ORDER BY rowid DESC LIMIT 1",
    )
    .bind(conversation_id)
    .fetch_optional(state.db.pool())
    .await
    .map_err(|e| e.to_string())?
    .flatten()
    .map(|n: i64| n.max(0) as u64);
    let fixed_now = FIXED_CONTEXT.lock().get(conversation_id).copied().or(last_fixed).unwrap_or(0);

    // Última respuesta con uso medido (el resumen no cuenta: su uso es el de la llamada que resumió).
    let measured = history.iter().enumerate().rev().find_map(|(i, m)| {
        let u = m.tokens.as_ref().filter(|u| m.role == "assistant" && u.input > 0 && u.input + u.output > u.discarded)?;
        Some((i, u.clone()))
    });
    let (used, fixed, estimated) = match measured {
        Some((i, u)) => {
            let after: u64 = history[i + 1..].iter().map(estimate_message).sum();
            let fixed = if u.fixed > 0 { u.fixed } else { fixed_now };
            (u.input + u.output - u.discarded + after, fixed, false)
        }
        None if history.is_empty() => (0, 0, false),
        None => (fixed_now + history.iter().map(estimate_message).sum::<u64>(), fixed_now, true),
    };
    Ok(ContextUsage { used, window, model, fixed: fixed.min(used), estimated })
}

async fn needs_autocompact(state: &AppState, conversation_id: &str) -> bool {
    let Ok(s) = settings::load(state).await else { return false };
    if !s.auto_compact {
        return false;
    }
    match context_usage(state, conversation_id).await {
        Ok(c) => c.used >= autocompact_threshold(c.window, &s),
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

    let settings = settings::load(state).await.unwrap_or_default();
    let mut system = COMPACT_PROMPT.to_string();
    // El modo ahorro es de Kairos Code.
    let is_code: bool = sqlx::query_scalar::<_, Option<String>>("SELECT mode FROM conversations WHERE id = ?")
        .bind(conversation_id)
        .fetch_optional(state.db.pool())
        .await
        .ok()
        .flatten()
        .flatten()
        .is_some_and(|m| m == "code");
    if settings.saving_mode && is_code {
        system.push_str(" Escribe denso: frases cortas, sin relleno ni repeticiones, solo lo necesario para continuar.");
    }
    let provider = state.providers.get_provider(&provider_id).await.map_err(|e| e.to_string())?;
    let price = model_price(state, &provider_id, &model, &settings).await;
    let request = ChatRequest {
        model,
        system: Some(system),
        messages: vec![ChatMessage::text(Role::User, ask)],
        max_tokens: MAX_TOKENS,
        temperature: None,
        tools: vec![],
            thinking: false,
    };
    let mut result = provider.stream_chat(request, &mut |_| {}).await.map_err(|e| format!("No se pudo compactar: {e}"))?;
    annotate_usage(&mut result, price.as_ref(), 0);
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
    /// Tokens a los que se compacta sola.
    pub threshold: u64,
    /// `used` es una estimación (no hay medida del proveedor desde el último resumen).
    pub estimated: bool,
    /// Modo ahorro activado.
    pub saving_mode: bool,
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
    let c = context_usage(&state, &conversation_id).await?;
    let (ws, mode): (Option<String>, Option<String>) = sqlx::query_as("SELECT workspace, mode FROM conversations WHERE id = ?")
        .bind(&conversation_id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or((None, None));
    let is_code = mode.as_deref() == Some("code");
    let memory_file = ws.and_then(|w| project_memory(std::path::Path::new(&w)).map(|(f, _)| f.to_string()));
    let s = settings::load(&state).await.unwrap_or_default();
    let threshold = autocompact_threshold(c.window, &s);
    Ok(ContextInfo {
        fixed: c.fixed,
        messages: c.used - c.fixed,
        used: c.used,
        window: c.window,
        model_window: context_window(&c.model),
        model: c.model,
        auto_compact: s.auto_compact,
        autocompact_at: if c.window > 0 { threshold as f64 / c.window as f64 } else { 1.0 },
        threshold,
        estimated: c.estimated,
        // El modo ahorro solo se aplica en Kairos Code.
        saving_mode: s.saving_mode && is_code,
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

/// Modo ahorro: voz «caveman» (di menos) adaptada al español. Basado en la skill caveman:
/// la respuesta primero, sin relleno, y todo el contenido técnico intacto.
const SAVING_PROMPT: &str = "Modo ahorro (cada token cuesta): responde corto, como un cavernícola listo: todo el contenido técnico se queda, solo muere el relleno.\n\
- Primero la respuesta, luego el motivo y el siguiente paso: «[cosa] [acción] [motivo]. [siguiente paso].»\n\
- Sin saludos, rodeos, cortesías ni resúmenes finales («Claro», «Voy a», «Espero que te ayude»). Sin «simplemente», «básicamente», «realmente».\n\
- Palabras cortas; vale usar fragmentos. Los artículos sobran si se entiende a la primera, pero nunca quites «no», «nunca», «solo» ni «excepto». Números y unidades exactos.\n\
- Una idea por frase: 20 palabras como máximo, en voz activa.\n\
- Código, comandos, rutas, nombres de API y errores, literales. Al mostrar un cambio de código, solo las líneas cambiadas y 1-2 de contexto, no el archivo entero (salvo que sea nuevo o te lo pidan).\n\
- Con herramientas: no escribas entre llamadas rutinarias; una línea al empezar una tarea de varios pasos y otra con el resultado al final. Lee solo lo necesario (búsquedas concretas, trozos de archivo, salidas filtradas con head, tail o grep) en vez de archivos o salidas enteras, y no repitas lecturas que ya tienes.\n\
- Responde en el idioma del usuario. Sin tablas ni emojis decorativos. No menciones este modo ni imites a un cavernícola: si la frase corta no es más clara, usa la normal.\n\
- Usa frases completas en avisos de seguridad, acciones irreversibles (confírmalas antes), pasos cuyo orden importe o si el usuario está confundido. Lo que se guarda fuera del chat (código, comentarios, commits, documentos) se escribe con normalidad.";

/// Precio del modelo de una conversación (tabla de Kairos o el que haya puesto el usuario).
async fn model_price(state: &AppState, provider_id: &str, model: &str, settings: &Settings) -> Option<Price> {
    let kind: String = sqlx::query_scalar("SELECT type FROM providers WHERE id = ?")
        .bind(provider_id)
        .fetch_optional(state.db.pool())
        .await
        .ok()
        .flatten()
        .unwrap_or_default();
    pricing::lookup(model, &kind, &settings.model_prices)
}

/// Añade al uso de una respuesta lo que ocupan instrucciones y herramientas y su coste.
fn annotate_usage(result: &mut ChatResult, price: Option<&Price>, fixed: u64) {
    if let Some(u) = result.usage.as_mut() {
        u.fixed = fixed.min(u.input);
        if u.cost.is_none() {
            u.cost = price.map(|p| pricing::cost(u, p));
        }
    }
}

/// Marca de un resultado de herramienta ya plegado.
const FOLD_MARK: &str = "[… resultado plegado para ahorrar contexto";

fn notable(line: &str) -> bool {
    let l = line.to_lowercase();
    ["error", "fail", "panic", "warning", "exception", "traceback", "denied"].iter().any(|k| l.contains(k))
}

fn cut_chars(s: &str, n: usize) -> &str {
    match s.char_indices().nth(n) {
        Some((i, _)) => &s[..i],
        None => s,
    }
}

/// Pliega un resultado largo: el principio y las líneas con errores o avisos.
/// Devuelve None si ya es corto o ya está plegado.
fn fold_text(text: &str) -> Option<String> {
    const KEEP: usize = 600;
    if text.len() <= KEEP * 2 || text.contains(FOLD_MARK) {
        return None;
    }
    let head = cut_chars(text, KEEP);
    let head = head.rsplit_once('\n').map(|(h, _)| h).filter(|h| h.len() > 100).unwrap_or(head);
    let flagged: Vec<&str> = text[head.len()..].lines().filter(|l| notable(l)).take(8).map(|l| cut_chars(l.trim(), 200)).collect();
    let mut out = head.to_string();
    if !flagged.is_empty() {
        out.push_str("\n…\n");
        out.push_str(&flagged.join("\n"));
    }
    out.push_str(&format!(
        "\n{FOLD_MARK}: se omitieron unos {} caracteres; vuelve a usar la herramienta si necesitas el detalle …]",
        text.len() - head.len()
    ));
    Some(out)
}

/// Pliega los resultados de herramientas de `messages[..until]`.
fn fold_tool_results(messages: &mut [ChatMessage], until: usize) -> usize {
    let mut folded = 0;
    for m in messages.iter_mut().take(until) {
        for b in m.blocks.iter_mut() {
            if let Block::ToolResult(r) = b {
                if let Some(t) = fold_text(&r.content) {
                    r.content = t;
                    folded += 1;
                }
            }
        }
    }
    folded
}

/// Recorta una salida de herramienta muy larga (modo ahorro): principio, final y líneas con errores.
fn shrink_output(text: &str, max: usize) -> Option<String> {
    let total = text.chars().count();
    if total <= max || text.contains(FOLD_MARK) {
        return None;
    }
    let head = cut_chars(text, max * 2 / 3);
    let tail_start = text.char_indices().nth(total - max / 3).map(|(i, _)| i).unwrap_or(text.len());
    let middle = &text[head.len()..tail_start.max(head.len())];
    let flagged: Vec<&str> = middle.lines().filter(|l| notable(l)).take(10).map(|l| cut_chars(l.trim(), 200)).collect();
    let mut out = head.to_string();
    out.push_str(&format!("\n[… {} caracteres omitidos (modo ahorro) …]\n", middle.len()));
    if !flagged.is_empty() {
        out.push_str(&flagged.join("\n"));
        out.push_str("\n[…]\n");
    }
    out.push_str(&text[tail_start.max(head.len())..]);
    Some(out)
}

/// Índice del último mensaje escrito por el usuario (no resultados de herramientas).
fn last_user_turn(messages: &[ChatMessage]) -> usize {
    messages
        .iter()
        .rposition(|m| m.role == Role::User && m.blocks.iter().any(|b| matches!(b, Block::Text(_) | Block::Image { .. } | Block::Document { .. })))
        .unwrap_or(0)
}

fn tools_system_note(settings: &Settings, tools: &ToolSet) -> String {
    // Solo la fecha (sin la hora): así el system prompt no cambia en cada mensaje y la caché
    // de prompts del proveedor sigue sirviendo todo el historial a ~10 % del precio.
    let mut note = format!(
        "Fecha de hoy: {}. Sistema: {}. Tienes herramientas disponibles; úsalas cuando ayuden a responder mejor \
         (por ejemplo, busca en la web para datos actuales){}.",
        chrono::Local::now().format("%Y-%m-%d"),
        match std::env::consts::OS { "macos" => "macOS", "windows" => "Windows", "linux" => "Linux", other => other },
        if settings.saving_mode { "" } else { " y explica brevemente lo que haces" }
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

/// Se añade a la petición (no se guarda) cuando la respuesta llega vacía.
const EMPTY_NUDGE: &str = "[Aviso de Kairos] Tu última respuesta llegó vacía o cortada. Continúa con la tarea: \
usa las herramientas si hace falta o responde brevemente.";

/// Por qué la respuesta final no está entera (`None` si está bien).
fn incomplete_reason(content: &str, stop: StopKind) -> Option<&'static str> {
    match stop {
        StopKind::Length => Some("length"),
        StopKind::Cut => Some("cut"),
        StopKind::Normal => content.trim().is_empty().then_some("empty"),
    }
}

/// Una respuesta vacía y sin herramientas se reintenta una sola vez por turno.
fn should_retry_empty(result: &ChatResult, retried: bool) -> bool {
    !retried && result.tool_calls.is_empty() && result.content.trim().is_empty()
}

/// Suma a la respuesta lo gastado por un intento descartado.
fn add_discarded(result: &mut ChatResult, previous: TokenUsage) {
    let spent = previous.input + previous.output;
    let u = result.usage.get_or_insert_with(Default::default);
    u.input += previous.input;
    u.output += previous.output;
    u.total += previous.total;
    u.cache_read += previous.cache_read;
    u.cache_write += previous.cache_write;
    u.discarded += spent;
    u.cost = match (u.cost, previous.cost) {
        (Some(a), Some(b)) => Some(a + b),
        (a, b) => a.or(b),
    };
}

/// Resultado de una llamada cuyos argumentos llegaron cortados: no se ejecuta.
fn invalid_args_result(call: &ToolCall) -> ToolResult {
    let mut content = "Error: los argumentos de la llamada llegaron cortados o no son válidos. No se hizo nada.".to_string();
    if call.name == "write_file" {
        content.push_str(
            " Escribe el archivo por partes: write_file con la primera parte y después edit_file para ampliarlo. \
             No uses run_command para escribir archivos.",
        );
    }
    ToolResult { tool_call_id: call.id.clone(), name: call.name.clone(), content, is_error: true, change: None }
}

/// Tokens aproximados de una petición.
fn estimate_request(request: &ChatRequest) -> u64 {
    let mut chars = request.system.as_deref().map_or(0, str::len)
        + serde_json::to_string(&request.tools).map_or(0, |t| t.len());
    let mut tokens = 0;
    for b in request.messages.iter().flat_map(|m| &m.blocks) {
        match b {
            Block::Text(t) => chars += t.len(),
            Block::Image { .. } => tokens += 1_600,
            Block::Document { data, .. } => {
                use base64::Engine;
                let pages = base64::engine::general_purpose::STANDARD
                    .decode(data.trim())
                    .map(|b| crate::pdf::page_count(&b))
                    .unwrap_or(1)
                    .max(1);
                tokens += pages as u64 * 1_800;
            }
            Block::ToolUse(c) => chars += c.name.len() + c.input.to_string().len(),
            Block::ToolResult(r) => chars += r.content.len(),
            Block::Thinking(t) => chars += t.text.len(),
        }
    }
    tokens + estimate_tokens(chars)
}

/// Salida que se pide: la del modelo, dejando sitio en el contexto para la entrada.
fn fit_output(limits: ModelLimits, model: &str, input: u64) -> u32 {
    // El tamaño que informa el proveedor; si no, el estimado, solo cuando se pide más de lo habitual.
    let (window, floor) = match limits.context_length {
        Some(w) => (w, 1_024),
        None if limits.max_output > DEFAULT_MAX_OUTPUT => (context_window(model), DEFAULT_MAX_OUTPUT),
        None => return limits.max_output,
    };
    let room = window.saturating_sub(input + input / 10 + 1_024);
    room.max(floor as u64).min(limits.max_output as u64) as u32
}

/// Valor de «path» en un JSON a medio escribir, si ya llegó entero.
fn partial_path(args: &str) -> Option<String> {
    let bytes = args.as_bytes();
    let (mut depth, mut i, mut is_path) = (0i32, 0, false);
    while i < bytes.len() {
        match bytes[i] {
            b'{' | b'[' => depth += 1,
            b'}' | b']' => depth -= 1,
            b'"' => {
                let start = i;
                i += 1;
                while i < bytes.len() && bytes[i] != b'"' {
                    i += if bytes[i] == b'\\' { 2 } else { 1 };
                }
                if i >= bytes.len() {
                    return None;
                }
                let is_key = args[i + 1..].trim_start().starts_with(':');
                if depth == 1 && is_path && !is_key {
                    return serde_json::from_str(&args[start..=i]).ok();
                }
                is_path = depth == 1 && is_key && &args[start..=i] == "\"path\"";
            }
            b':' | b' ' | b'\n' | b'\r' | b'\t' => {}
            _ => is_path = false,
        }
        i += 1;
    }
    None
}

const TOOL_INPUT_INTERVAL: std::time::Duration = std::time::Duration::from_millis(150);
const TOOL_INPUT_CHARS: usize = 400;

/// Frena los avisos de «escribiendo argumentos»: uno al empezar cada llamada y luego cada
/// 150 ms o 400 caracteres nuevos.
#[derive(Default)]
struct ToolInputThrottle {
    /// Por índice de llamada: último aviso, bytes avisados y ruta ya conocida.
    calls: std::collections::HashMap<usize, (std::time::Instant, usize, Option<String>)>,
}

impl ToolInputThrottle {
    fn update(&mut self, index: usize, name: &str, args: &str, now: std::time::Instant) -> Option<StreamEvent> {
        let path = match self.calls.get(&index) {
            Some((at, len, path)) => {
                if args.len() <= *len || (now.duration_since(*at) < TOOL_INPUT_INTERVAL && args.len() - len < TOOL_INPUT_CHARS) {
                    return None;
                }
                path.clone()
            }
            None => None,
        };
        let path = path.or_else(|| partial_path(args));
        self.calls.insert(index, (now, args.len(), path.clone()));
        Some(StreamEvent::ToolInput { name: name.to_string(), chars: args.chars().count(), path })
    }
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
            "search_files" => "Buscar en archivos".into(),
            "update_tasks" => "Lista de tareas".into(),
            "ask_user" => "Pregunta".into(),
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
    let mut request = prepared.request;
    let limits = provider.limits(&request.model).await;
    request.max_tokens = fit_output(limits, &request.model, estimate_request(&request));
    let result = provider.stream_chat(request, &mut |_| {}).await.map_err(|e| e.to_string())?;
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
    let is_code = prepared.mode == "code";
    let outcome = run_turn(&state, &conversation_id, prepared, &emit, &cancel).await;
    state.cancels.lock().await.remove(&conversation_id);

    match outcome {
        Ok((msg, incomplete)) => {
            finish(&state, &conversation_id, set_title.clone()).await?;
            // Primera respuesta: el modelo propone un título corto (en segundo plano).
            // En modo ahorro no se hace esa llamada extra: se queda el título del primer mensaje.
            let saving = is_code && settings::load(&state).await.map(|s| s.saving_mode).unwrap_or(false);
            if let Some(fallback) = set_title.filter(|_| !saving) {
                spawn_title(app.clone(), conversation_id.clone(), title_job.0, title_job.1, message.content.clone(), msg.content.clone(), fallback);
            }
            emit(StreamEvent::Done { message: msg, incomplete });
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
) -> Result<(Message, Option<&'static str>), String> {
    let mut settings = settings::load(state).await.unwrap_or_default();
    // Archivos y comandos son cosa de Kairos Code: el chat no trabaja con carpetas
    // (aunque una conversación antigua tuviera una elegida).
    let is_code = prepared.mode == "code";
    let workspace = if is_code { prepared.workspace.clone() } else { None };
    settings.file_tools = is_code;
    settings.command_tools = is_code;
    // El modo ahorro solo se aplica en Kairos Code; en el chat manda el estilo de respuesta.
    settings.saving_mode = settings.saving_mode && is_code;
    let plan = prepared.plan;
    // La carpeta del proyecto queda autorizada y es la carpeta de trabajo de los comandos.
    if let Some(ws) = &workspace {
        settings.tool_folders.retain(|f| f != ws);
        settings.tool_folders.insert(0, ws.clone());
    }
    let mode = PermissionMode::parse(&settings.tool_permission);
    let mut tools = state.tools.available(&settings).await;
    // Preguntar al usuario: en Code siempre; en el chat si ya hay herramientas
    // (algunos modelos locales no admiten herramientas y fallarían).
    if is_code || !tools.specs.is_empty() {
        let spec = crate::tools::builtin::ask_spec();
        tools.routes.insert(spec.name.clone(), ToolRoute::Builtin);
        tools.specs.push(spec);
    }
    if is_code {
        let spec = crate::tools::builtin::task_spec();
        tools.routes.insert(spec.name.clone(), ToolRoute::Builtin);
        tools.specs.push(spec);
    }
    if plan {
        // En modo plan no se puede escribir.
        tools.specs.retain(|s| s.name != "write_file" && s.name != "edit_file");
        tools.routes.remove("write_file");
        tools.routes.remove("edit_file");
    }

    // Skills: nombre y descripción en el system prompt; el contenido se carga con use_skill.
    let skill_list = skills::discover(&state.skills_dir, workspace.as_deref(), &settings.disabled_skills);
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
        if let Some(ws) = &workspace {
            note.push_str(&format!(
                " El usuario está trabajando en el proyecto de la carpeta {ws}; las rutas relativas que mencione se refieren a ella y los comandos se ejecutan ahí."
            ));
        }
        if is_code {
            note = format!("{}\n\n{note}", code_prompt(plan));
            if let Some(ws) = &workspace {
                let tree = crate::tools::builtin::project_tree(std::path::Path::new(ws), TREE_ENTRIES);
                if !tree.is_empty() {
                    note.push_str(&format!("\n\nEstructura del proyecto ({ws}; sin carpetas ocultas ni de dependencias):\n{tree}"));
                }
            }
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

    if let Some(ws) = &workspace {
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
    // Chat: estilo de respuesta. Code: modo ahorro (si está activado).
    let style = if is_code {
        settings.saving_mode.then_some(SAVING_PROMPT)
    } else {
        style_note(&settings.response_style)
    };
    if let Some(style) = style {
        request.system = Some(match request.system.take().filter(|s| !s.trim().is_empty()) {
            Some(s) => format!("{s}\n\n{style}"),
            None => style.to_string(),
        });
    }

    // No inventar: decir que no se sabe o preguntar.
    let honesty = if tools.routes.contains_key("ask_user") { HONESTY_ASK } else { HONESTY };
    request.system = Some(match request.system.take().filter(|s| !s.trim().is_empty()) {
        Some(s) => format!("{s}\n\n{honesty}"),
        None => honesty.to_string(),
    });

    if plan {
        request.system = Some(match request.system.take().filter(|s| !s.trim().is_empty()) {
            Some(s) => format!("{s}\n\n{PLAN_PROMPT}"),
            None => PLAN_PROMPT.to_string(),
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
    let fixed = estimate_tokens(fixed_chars);
    FIXED_CONTEXT.lock().insert(conversation_id.to_string(), fixed);
    let price = model_price(state, &prepared_provider_id, &request.model, &settings).await;

    // Modo ahorro: los resultados de herramientas de turnos anteriores se pliegan (el modelo ya
    // los usó; si los necesita, vuelve a pedirlos). Solo cambia una vez por turno, así que la
    // caché de prompts sigue sirviendo el resto.
    // Se pliegan los de antes del turno anterior: lo que se leyó justo antes sigue entero,
    // para no tener que volver a leerlo al pedir un cambio sobre ello.
    if settings.saving_mode {
        let last = last_user_turn(&request.messages);
        let until = last_user_turn(&request.messages[..last]);
        fold_tool_results(&mut request.messages, until);
    }
    // Si dentro de un mismo turno (muchas rondas de herramientas) se llega al límite de
    // autocompactado, se pliegan los resultados antiguos para poder terminar el trabajo.
    let threshold = autocompact_threshold(effective_window(&request.model, settings.context_limit), &settings);

    let limits = tokio::select! {
        l = provider.limits(&request.model) => l,
        _ = cancel.notified() => return Err("Respuesta detenida".into()),
    };
    // Contexto medido en la ronda anterior.
    let mut measured: u64 = 0;
    // Intento vacío descartado: su gasto se suma a la siguiente respuesta.
    let mut discarded: Option<TokenUsage> = None;
    let mut retried = false;
    let mut round = 0;
    loop {
        if round >= MAX_TOOL_ROUNDS {
            request.tools.clear(); // última vuelta: obligar a responder con texto
        }
        request.max_tokens = fit_output(limits, &request.model, estimate_request(&request).max(measured));
        // Cuánto tarda en pensar: desde el primer trozo de razonamiento hasta el primero de texto
        // o de argumentos de una herramienta.
        let started = std::time::Instant::now();
        let think_span: std::sync::Mutex<(Option<u128>, Option<u128>)> = std::sync::Mutex::new((None, None));
        let mut throttle = ToolInputThrottle::default();
        let end_thinking = || {
            let mut span = think_span.lock().unwrap();
            if span.0.is_some() && span.1.is_none() {
                span.1 = Some(started.elapsed().as_millis());
            }
        };
        let mut on_delta = |d: Delta<'_>| match d {
            Delta::Text(text) => {
                end_thinking();
                emit(StreamEvent::Content { content: text.to_string() })
            }
            Delta::Thinking(text) => {
                think_span.lock().unwrap().0.get_or_insert(started.elapsed().as_millis());
                emit(StreamEvent::Thinking { content: text.to_string() })
            }
            Delta::ToolInput { index, name, args } => {
                end_thinking();
                if let Some(event) = throttle.update(index, name, args, std::time::Instant::now()) {
                    emit(event)
                }
            }
        };
        let mut result = tokio::select! {
            r = provider.stream_chat(request.clone(), &mut on_delta) => r.map_err(|e| e.to_string())?,
            _ = cancel.notified() => return Err("Respuesta detenida".into()),
        };
        let (t0, t1) = *think_span.lock().unwrap();
        if let Some(t0) = t0 {
            result.thinking_ms = (t1.unwrap_or_else(|| started.elapsed().as_millis()) - t0) as u64;
        }
        annotate_usage(&mut result, price.as_ref(), fixed);
        if let Some(limits) = &result.limits {
            state.rate_limits.lock().await.insert(prepared_provider_id.clone(), limits.clone());
        }

        // Contexto que ocupa de verdad esta ronda (sin contar intentos descartados).
        let used = result.usage.as_ref().map_or(0, |u| u.input + u.output);
        measured = used;
        // Última vuelta: si aun así pide herramientas, no se ejecutan.
        if round >= MAX_TOOL_ROUNDS {
            result.tool_calls.clear();
        }

        if should_retry_empty(&result, retried) {
            tracing::info!("Respuesta vacía ({:?}): se reintenta una vez", result.stop);
            retried = true;
            discarded = result.usage.take();
            push_merged(&mut request.messages, ChatMessage::text(Role::User, EMPTY_NUDGE));
            continue;
        }
        if let Some(previous) = discarded.take() {
            add_discarded(&mut result, previous);
        }

        if result.tool_calls.is_empty() {
            let incomplete = incomplete_reason(&result.content, result.stop);
            let msg = insert_message(state, conversation_id, "assistant", &result.content, Some(&result), None, None).await?;
            return Ok((msg, incomplete));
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
            // Argumentos cortados: ni se pide permiso ni se ejecuta.
            if result.invalid_calls.contains(&call.id) {
                results.push(invalid_args_result(call));
                continue;
            }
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

            // En modo plan los comandos siempre piden permiso (solo deberían leer).
            let approved = if route.needs_approval(&call.name, mode) || (plan && call.name == "run_command") {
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

            if call.name == "ask_user" {
                let request_id = Uuid::new_v4().to_string();
                let (tx, rx) = oneshot::channel();
                state.questions.lock().await.insert(request_id.clone(), tx);
                emit(StreamEvent::Question { request_id: request_id.clone(), tool_call_id: call.id.clone() });
                let answer = tokio::select! {
                    a = rx => a.unwrap_or_default(),
                    _ = cancel.notified() => {
                        state.questions.lock().await.remove(&request_id);
                        return Err("Respuesta detenida".into());
                    }
                };
                let answer = answer.trim().to_string();
                let content = if answer.is_empty() {
                    "El usuario no respondió. Sigue sin suponer nada: di qué necesitarías saber.".to_string()
                } else {
                    format!("Respuesta del usuario: {answer}")
                };
                results.push(ToolResult { tool_call_id: call.id.clone(), name: call.name.clone(), content, is_error: false, change: None });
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
            blocks: result
                .thinking
                .iter()
                .cloned()
                .map(Block::Thinking)
                .chain(std::iter::once(Block::Text(result.content.clone())).filter(|b| matches!(b, Block::Text(t) if !t.trim().is_empty())))
                .chain(result.tool_calls.iter().cloned().map(Block::ToolUse))
                .collect(),
        });
        if settings.saving_mode {
            for r in results.iter_mut() {
                if let Some(t) = shrink_output(&r.content, SAVING_MAX_OUTPUT) {
                    r.content = t;
                }
            }
        }
        request.messages.push(ChatMessage { role: Role::User, blocks: results.into_iter().map(Block::ToolResult).collect() });

        if settings.auto_compact && threshold > 0 && used >= threshold {
            // Se conservan enteras las dos últimas rondas de resultados.
            let recent = request
                .messages
                .iter()
                .enumerate()
                .rev()
                .filter(|(_, m)| m.blocks.iter().any(|b| matches!(b, Block::ToolResult(_))))
                .nth(1)
                .map(|(i, _)| i)
                .unwrap_or(0);
            let n = fold_tool_results(&mut request.messages, recent);
            tracing::info!("Contexto en {used} tokens (límite {threshold}): {n} resultados plegados");
        }
        round += 1;
    }
}

/// Respuesta del usuario a una pregunta del modelo (ask_user).
#[tauri::command]
pub async fn answer_question(state: State<'_, Arc<AppState>>, request_id: String, answer: String) -> Result<(), String> {
    match state.questions.lock().await.remove(&request_id) {
        Some(tx) => {
            let _ = tx.send(answer);
            Ok(())
        }
        None => Err("Esa pregunta ya no está pendiente".into()),
    }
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
            thinking: None,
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
        assert_eq!(effective_window("claude-sonnet-5-5", 0), 1_000_000);
        assert_eq!(effective_window("claude-haiku-4-5", 0), 200_000);
        assert_eq!(effective_window("claude-sonnet-5-5", 50_000), 50_000);
        assert_eq!(effective_window("claude-haiku-4-5", 900_000), 200_000, "no pasa del máximo del modelo");

        // Autocompact: 175 000 de 200 000 por defecto; en contextos menores, a la misma altura.
        let s = Settings::default();
        assert_eq!(autocompact_threshold(200_000, &s), 175_000);
        assert_eq!(autocompact_threshold(1_000_000, &s), 175_000);
        assert_eq!(autocompact_threshold(64_000, &s), 56_000);
        let pct = Settings { autocompact_tokens: 0, autocompact_percent: 80, ..Settings::default() };
        assert_eq!(autocompact_threshold(100_000, &pct), 80_000);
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

    #[test]
    fn folds_long_tool_results() {
        let long = format!("cabecera\n{}\nerror: algo falló en la línea 3\n{}", "x".repeat(2000), "y".repeat(2000));
        let folded = fold_text(&long).unwrap();
        assert!(folded.len() < 1200, "{}", folded.len());
        assert!(folded.starts_with("cabecera"));
        assert!(folded.contains("error: algo falló"));
        assert!(fold_text(&folded).is_none(), "no se pliega dos veces");
        assert!(fold_text("corto").is_none());

        let shrunk = shrink_output(&"línea\n".repeat(5000), 1200).unwrap();
        assert!(shrunk.chars().count() < 1400);
        assert!(shrink_output("corto", 1200).is_none());

        let result = |c: &str| Block::ToolResult(ToolResult {
            tool_call_id: "1".into(), name: "read_file".into(), content: c.into(), is_error: false, change: None,
        });
        let mut msgs = vec![
            ChatMessage::text(Role::User, "hola"),
            ChatMessage { role: Role::User, blocks: vec![result(&long)] },
            ChatMessage::text(Role::User, "sigue"),
            ChatMessage { role: Role::User, blocks: vec![result(&long)] },
        ];
        let until = last_user_turn(&msgs);
        assert_eq!(until, 2);
        assert_eq!(fold_tool_results(&mut msgs, until), 1);
        assert!(matches!(&msgs[3].blocks[0], Block::ToolResult(r) if r.content == long), "el turno actual queda entero");
    }

    #[test]
    fn incomplete_answers() {
        assert_eq!(incomplete_reason("hola", StopKind::Normal), None);
        assert_eq!(incomplete_reason(" ", StopKind::Normal), Some("empty"));
        assert_eq!(incomplete_reason("a", StopKind::Length), Some("length"));
        assert_eq!(incomplete_reason("", StopKind::Cut), Some("cut"));
        let blank = ChatResult::default();
        assert!(should_retry_empty(&blank, false) && !should_retry_empty(&blank, true));
        assert!(!should_retry_empty(&ChatResult { content: "a".into(), ..Default::default() }, false));

        // El aviso se une al último mensaje del usuario: se mantiene la alternancia.
        let mut messages = vec![ChatMessage::text(Role::User, "hola")];
        push_merged(&mut messages, ChatMessage::text(Role::User, EMPTY_NUDGE));
        assert_eq!((messages.len(), messages[0].blocks.len()), (1, 2));
    }

    #[test]
    fn discarded_attempt_is_counted() {
        let usage = |input, output, cost| TokenUsage { input, output, total: input + output, cost, ..Default::default() };
        let mut r = ChatResult { usage: Some(usage(110, 20, Some(0.2))), ..Default::default() };
        add_discarded(&mut r, usage(100, 10, Some(0.1)));
        let u = r.usage.unwrap();
        assert_eq!((u.input, u.output, u.total, u.discarded), (210, 30, 240, 110));
        assert!((u.cost.unwrap() - 0.3).abs() < 1e-9);
    }

    #[test]
    fn cut_arguments_are_not_executed() {
        let call = |name: &str| ToolCall { id: "1".into(), name: name.into(), input: serde_json::json!({}), extra: None };
        let r = invalid_args_result(&call("write_file"));
        assert!(r.is_error && r.content.contains("edit_file"));
        assert!(!invalid_args_result(&call("read_file")).content.contains("edit_file"));
    }

    #[test]
    fn output_leaves_room_in_context() {
        let l = |max_output, context_length| ModelLimits { max_output, context_length };
        assert_eq!(fit_output(l(32_000, None), "claude-opus-4-5", 1_000), 32_000);
        assert_eq!(fit_output(l(32_000, None), "claude-opus-4-5", 175_000), 8192);
        assert_eq!(fit_output(l(8192, None), "llama", 100_000), 8192);
        assert_eq!(fit_output(l(8192, Some(8_000)), "x/y", 3_000), 3_676);
        assert_eq!(fit_output(l(8192, Some(8_000)), "x/y", 20_000), 1_024);
    }

    #[test]
    fn tool_input_events() {
        assert_eq!(partial_path("{\"path\": \"src/a.ts\", \"content\": \"ho").as_deref(), Some("src/a.ts"));
        assert_eq!(partial_path("{\"content\":\"\\\"path\\\": x\",\"path\":\"b\"}").as_deref(), Some("b"));
        assert_eq!(partial_path("{\"path\":\"src/a"), None);
        assert_eq!(partial_path("{\"o\":{\"path\":\"x\"}"), None);
        assert_eq!(partial_path("{\"q\":\"path\",\"r\":\"x\""), None);

        let chars = |e: Option<StreamEvent>| e.map(|e| serde_json::to_value(e).unwrap());
        let mut t = ToolInputThrottle::default();
        let now = std::time::Instant::now();
        let first = chars(t.update(0, "write_file", "", now)).unwrap();
        assert_eq!(first, serde_json::json!({"type": "toolInput", "name": "write_file", "chars": 0, "path": null}));
        assert!(t.update(0, "write_file", "{\"path\":\"a\"", now).is_none());
        let later = chars(t.update(0, "write_file", "{\"path\":\"a\"", now + TOOL_INPUT_INTERVAL)).unwrap();
        assert_eq!(later["path"], "a");
        let big = format!("{{\"path\":\"a\",\"content\":\"{}", "x".repeat(500));
        assert!(t.update(0, "write_file", &big, now + TOOL_INPUT_INTERVAL).is_some());
        assert!(t.update(1, "write_file", "", now + TOOL_INPUT_INTERVAL).is_some());
    }

    #[test]
    fn done_event_and_prompts() {
        let done = |incomplete| {
            serde_json::to_value(StreamEvent::Done { message: msg("assistant", "a", None, None), incomplete }).unwrap()
        };
        assert!(done(None).get("incomplete").is_none());
        assert_eq!(done(Some("cut"))["incomplete"], "cut");
        assert!(code_prompt(false).contains("write_file"));
        assert!(!code_prompt(true).contains("write_file") && !code_prompt(true).contains("qué cambiaste"));
    }
}
