use crate::commands::conversations::{row_to_message, Message, MESSAGE_COLUMNS};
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

    let user_msg = insert_message(state, conversation_id, "user", &message.content, None, None, None).await?;

    let rows = sqlx::query(&format!(
        "SELECT {MESSAGE_COLUMNS} FROM messages WHERE conversation_id = ? AND role IN ('user', 'assistant', 'tool')
         ORDER BY created_at DESC, rowid DESC LIMIT ?"
    ))
    .bind(conversation_id)
    .bind(HISTORY_LIMIT)
    .fetch_all(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    let history: Vec<Message> = rows.iter().rev().filter_map(|r| row_to_message(r).ok()).collect();
    let mut messages = build_history(&history);

    // Los adjuntos de texto se añaden al último mensaje (solo para esta petición).
    if let (Some(atts), Some(last)) = (&message.attachments, messages.last_mut()) {
        for att in atts {
            let extra = if att.mime_type.starts_with("text/") || att.mime_type == "application/json" {
                format!("\n\n--- Archivo: {} ---\n{}", att.name, decode_text(&att.data))
            } else {
                format!("\n\n[Adjunto no soportado todavía: {}]", att.name)
            };
            last.blocks.push(Block::Text(extra));
        }
    }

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
            "user" => {
                if !m.content.trim().is_empty() {
                    push_merged(&mut out, ChatMessage::text(Role::User, m.content.clone()));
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
        let starts_ok = first.role == Role::User && first.blocks.iter().all(|b| matches!(b, Block::Text(_)));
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

/// Instrucciones del modo Kairos Code.
const CODE_PROMPT: &str = "Eres Kairos Code, un agente de programación que trabaja directamente en el proyecto del usuario. \
Antes de cambiar nada, explora el proyecto (list_directory, read_file, run_command con git status, ls, rg…) para entender cómo está hecho. \
Haz cambios pequeños y concretos con write_file (escribe el archivo completo), respeta el estilo existente y verifica tu trabajo \
ejecutando las pruebas, el compilador o el linter del proyecto. No ejecutes comandos destructivos (rm -rf, git reset --hard, git push --force) \
sin que el usuario lo pida expresamente. Al terminar, resume qué cambiaste y cómo lo comprobaste.";

/// Instrucciones de sistema que se añaden cuando hay herramientas disponibles.
/// Lo que el usuario ha contado de sí mismo en su perfil.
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
        "Fecha y hora actual: {}. Sistema: macOS. Tienes herramientas disponibles; úsalas cuando ayuden a responder mejor \
         (por ejemplo, busca en la web para datos actuales) y explica brevemente lo que haces.",
        chrono::Local::now().format("%Y-%m-%d %H:%M")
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

    let (prepared, user_msg) = prepare(&state, &conversation_id, &message).await?;
    emit(StreamEvent::User { message: user_msg });

    let cancel = Arc::new(Notify::new());
    state.cancels.lock().await.insert(conversation_id.clone(), cancel.clone());

    let set_title = prepared.set_title.clone();
    let outcome = run_turn(&state, &conversation_id, prepared, &emit, &cancel).await;
    state.cancels.lock().await.remove(&conversation_id);

    match outcome {
        Ok(msg) => {
            finish(&state, &conversation_id, set_title).await?;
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

    if let Some(profile) = profile_note(&settings) {
        request.system = Some(match request.system.take().filter(|s| !s.trim().is_empty()) {
            Some(s) => format!("{s}\n\n{profile}"),
            None => profile,
        });
    }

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
                });
                continue;
            }

            emit(StreamEvent::ToolStart { tool_call_id: call.id.clone() });
            let (content, is_error) = if matches!(route, ToolRoute::Skill) {
                match skills::execute(&skill_list, &call.name, &call.input) {
                    Ok(out) => (out, false),
                    Err(e) => (format!("Error: {e:#}"), true),
                }
            } else {
                tokio::select! {
                    r = state.tools.execute(route, &call.name, &call.input, &settings) => r,
                    _ = cancel.notified() => return Err("Respuesta detenida".into()),
                }
            };
            results.push(ToolResult { tool_call_id: call.id.clone(), name: call.name.clone(), content, is_error });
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

#[cfg(test)]
mod tests {
    use super::*;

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
                    .map(|id| ToolResult { tool_call_id: id.into(), name: "t".into(), content: "ok".into(), is_error: false })
                    .collect()
            }),
            created_at: 0,
        }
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
