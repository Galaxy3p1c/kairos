use crate::providers::{TokenUsage, ToolCall, ToolResult};
use crate::AppState;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::sqlite::SqliteRow;
use sqlx::Row;
use std::sync::Arc;
use tauri::State;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateConversationPayload {
    pub provider_id: String,
    pub model_id: String,
    pub system_prompt: Option<String>,
    pub title: Option<String>,
    /// "chat" (por defecto) o "code".
    pub mode: Option<String>,
    /// Carpeta del proyecto.
    pub workspace: Option<String>,
}

/// Las marcas de tiempo se guardan en segundos y se envían al frontend en milisegundos.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub title: Option<String>,
    pub provider_id: String,
    pub model_id: String,
    pub system_prompt: Option<String>,
    pub mode: String,
    pub workspace: Option<String>,
    pub pinned: bool,
    pub archived_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationWithMessages {
    #[serde(flatten)]
    pub conversation: Conversation,
    pub messages: Vec<Message>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub conversation_id: String,
    pub role: String,
    pub content: String,
    pub tokens: Option<TokenUsage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<ToolCall>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_results: Option<Vec<ToolResult>>,
    pub created_at: i64,
}

const CONVERSATION_COLUMNS: &str =
    "id, title, provider_id, model_id, system_prompt, mode, workspace, pinned, archived_at, created_at, updated_at";
pub const MESSAGE_COLUMNS: &str =
    "id, conversation_id, role, content, tokens_json, tool_calls_json, tool_results_json, created_at";

fn row_to_conversation(row: &SqliteRow) -> Result<Conversation, sqlx::Error> {
    Ok(Conversation {
        id: row.try_get("id")?,
        title: row.try_get("title")?,
        provider_id: row.try_get("provider_id")?,
        model_id: row.try_get("model_id")?,
        system_prompt: row.try_get("system_prompt")?,
        mode: row.try_get::<Option<String>, _>("mode")?.unwrap_or_else(|| "chat".into()),
        workspace: row.try_get("workspace")?,
        pinned: row.try_get::<Option<i64>, _>("pinned")?.unwrap_or(0) != 0,
        archived_at: row.try_get::<Option<i64>, _>("archived_at")?.map(|t| t * 1000),
        created_at: row.try_get::<Option<i64>, _>("created_at")?.unwrap_or(0) * 1000,
        updated_at: row.try_get::<Option<i64>, _>("updated_at")?.unwrap_or(0) * 1000,
    })
}

pub fn row_to_message(row: &SqliteRow) -> Result<Message, sqlx::Error> {
    let tokens_json: Option<String> = row.try_get("tokens_json")?;
    Ok(Message {
        id: row.try_get("id")?,
        conversation_id: row.try_get("conversation_id")?,
        role: row.try_get("role")?,
        content: row.try_get::<Option<String>, _>("content")?.unwrap_or_default(),
        tokens: tokens_json.and_then(|s| serde_json::from_str(&s).ok()),
        tool_calls: row
            .try_get::<Option<String>, _>("tool_calls_json")?
            .and_then(|s| serde_json::from_str(&s).ok()),
        tool_results: row
            .try_get::<Option<String>, _>("tool_results_json")?
            .and_then(|s| serde_json::from_str(&s).ok()),
        created_at: row.try_get::<Option<i64>, _>("created_at")?.unwrap_or(0) * 1000,
    })
}

#[tauri::command]
pub async fn create_conversation(
    state: State<'_, Arc<AppState>>,
    data: CreateConversationPayload,
) -> Result<Conversation, String> {
    state.providers.get_db(&data.provider_id).await.map_err(|e| e.to_string())?;
    if data.model_id.trim().is_empty() {
        return Err("Elige un modelo antes de crear la conversación".into());
    }

    let id = Uuid::new_v4().to_string();
    let now = Utc::now().timestamp();
    let mode = match data.mode.as_deref() {
        Some("code") => "code".to_string(),
        _ => "chat".to_string(),
    };
    let workspace = data.workspace.filter(|w| !w.trim().is_empty());
    if let Some(w) = &workspace {
        if !std::path::Path::new(w).is_dir() {
            return Err(format!("La carpeta no existe: {w}"));
        }
    }

    sqlx::query(
        "INSERT INTO conversations (id, title, provider_id, model_id, system_prompt, mode, workspace, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&data.title)
    .bind(&data.provider_id)
    .bind(&data.model_id)
    .bind(&data.system_prompt)
    .bind(&mode)
    .bind(&workspace)
    .bind(now)
    .bind(now)
    .execute(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;

    Ok(Conversation {
        id,
        title: data.title,
        provider_id: data.provider_id,
        model_id: data.model_id,
        system_prompt: data.system_prompt,
        mode,
        workspace,
        pinned: false,
        archived_at: None,
        created_at: now * 1000,
        updated_at: now * 1000,
    })
}

#[tauri::command]
pub async fn list_conversations(state: State<'_, Arc<AppState>>) -> Result<Vec<Conversation>, String> {
    let rows = sqlx::query(&format!(
        "SELECT {CONVERSATION_COLUMNS} FROM conversations ORDER BY pinned DESC, updated_at DESC"
    ))
    .fetch_all(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;

    rows.iter().map(row_to_conversation).collect::<Result<_, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_conversation(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<ConversationWithMessages, String> {
    let row = sqlx::query(&format!("SELECT {CONVERSATION_COLUMNS} FROM conversations WHERE id = ?"))
        .bind(&id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Conversación no encontrada")?;
    let conversation = row_to_conversation(&row).map_err(|e| e.to_string())?;

    let rows = sqlx::query(&format!(
        "SELECT {MESSAGE_COLUMNS} FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid"
    ))
    .bind(&id)
    .fetch_all(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    let messages = rows.iter().map(row_to_message).collect::<Result<_, _>>().map_err(|e| e.to_string())?;

    Ok(ConversationWithMessages { conversation, messages })
}

#[tauri::command]
pub async fn update_conversation_title(
    state: State<'_, Arc<AppState>>,
    id: String,
    title: String,
) -> Result<(), String> {
    sqlx::query("UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?")
        .bind(title)
        .bind(Utc::now().timestamp())
        .bind(id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn archive_conversation(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    let now = Utc::now().timestamp();
    sqlx::query("UPDATE conversations SET archived_at = ?, updated_at = ? WHERE id = ?")
        .bind(now)
        .bind(now)
        .bind(id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn delete_conversation(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    sqlx::query("DELETE FROM conversations WHERE id = ?")
        .bind(id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Fija (o suelta) una conversación arriba de la lista.
#[tauri::command]
pub async fn set_conversation_pinned(state: State<'_, Arc<AppState>>, id: String, pinned: bool) -> Result<(), String> {
    sqlx::query("UPDATE conversations SET pinned = ? WHERE id = ?")
        .bind(pinned as i64)
        .bind(&id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

async fn conversation_workspace(state: &AppState, id: &str) -> Result<std::path::PathBuf, String> {
    let ws: Option<String> = sqlx::query_scalar("SELECT workspace FROM conversations WHERE id = ?")
        .bind(id)
        .fetch_optional(state.db.pool())
        .await
        .map_err(|e| e.to_string())?
        .flatten();
    let ws = ws.ok_or("Esta conversación no tiene carpeta de proyecto")?;
    std::path::Path::new(&ws).canonicalize().map_err(|_| format!("La carpeta no existe: {ws}"))
}

/// Carpetas que no se listan al mencionar archivos con @.
const SKIP_DIRS: &[&str] = &["node_modules", "target", "dist", "build", "out", "vendor", "__pycache__", "venv", "Pods", "DerivedData"];
const MAX_LISTED_FILES: usize = 5000;
const MAX_MENTION_BYTES: u64 = 300_000;

pub fn list_files(root: &std::path::Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().into_owned();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                if depth < 12 && !name.starts_with('.') && !SKIP_DIRS.contains(&name.as_str()) {
                    stack.push((e.path(), depth + 1));
                }
            } else if ft.is_file() && name != ".DS_Store" {
                if let Ok(rel) = e.path().strip_prefix(root) {
                    out.push(rel.to_string_lossy().replace('\\', "/"));
                }
                if out.len() >= MAX_LISTED_FILES {
                    return out;
                }
            }
        }
    }
    out.sort();
    out
}

/// Archivos del proyecto de la conversación (rutas relativas), para mencionarlos con @.
#[tauri::command]
pub async fn list_workspace_files(state: State<'_, Arc<AppState>>, conversation_id: String) -> Result<Vec<String>, String> {
    let root = conversation_workspace(&state, &conversation_id).await?;
    tauri::async_runtime::spawn_blocking(move || list_files(&root)).await.map_err(|e| e.to_string())
}

/// Lee un archivo de texto del proyecto de la conversación (solo dentro de su carpeta).
#[tauri::command]
pub async fn read_workspace_file(
    state: State<'_, Arc<AppState>>,
    conversation_id: String,
    path: String,
) -> Result<String, String> {
    let root = conversation_workspace(&state, &conversation_id).await?;
    let full = root.join(&path).canonicalize().map_err(|_| format!("No existe: {path}"))?;
    if !full.starts_with(&root) || !full.is_file() {
        return Err("Ese archivo no está dentro del proyecto".into());
    }
    let size = std::fs::metadata(&full).map_err(|e| e.to_string())?.len();
    if size > MAX_MENTION_BYTES {
        return Err(format!("{path} es demasiado grande para adjuntarlo ({} KB)", size / 1024));
    }
    let bytes = std::fs::read(&full).map_err(|e| e.to_string())?;
    String::from_utf8(bytes).map_err(|_| format!("{path} no es un archivo de texto"))
}

/// Cambia el proveedor y el modelo de una conversación; los siguientes mensajes usan el nuevo.
#[tauri::command]
pub async fn set_conversation_model(
    state: State<'_, Arc<AppState>>,
    id: String,
    provider_id: String,
    model_id: String,
) -> Result<(), String> {
    if model_id.trim().is_empty() {
        return Err("Elige un modelo".into());
    }
    let res = sqlx::query("UPDATE conversations SET provider_id = ?, model_id = ? WHERE id = ?")
        .bind(&provider_id)
        .bind(&model_id)
        .bind(&id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    if res.rows_affected() == 0 {
        return Err("No se encontró la conversación".into());
    }
    Ok(())
}

/// Cambia la carpeta del proyecto de una conversación (None para quitarla).
#[tauri::command]
pub async fn set_conversation_workspace(
    state: State<'_, Arc<AppState>>,
    id: String,
    workspace: Option<String>,
) -> Result<(), String> {
    let workspace = workspace.filter(|w| !w.trim().is_empty());
    if let Some(w) = &workspace {
        if !std::path::Path::new(w).is_dir() {
            return Err(format!("La carpeta no existe: {w}"));
        }
    }
    sqlx::query("UPDATE conversations SET workspace = ? WHERE id = ?")
        .bind(&workspace)
        .bind(&id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::list_files;

    #[test]
    fn lists_project_files_skipping_noise() {
        let dir = std::env::temp_dir().join(format!("kairos-files-{}", std::process::id()));
        for d in ["src/ui", "node_modules/x", ".git", "target/debug"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
        }
        for f in ["README.md", "src/main.rs", "src/ui/app.tsx", "node_modules/x/i.js", ".git/HEAD", "target/debug/b", ".env"] {
            std::fs::write(dir.join(f), "x").unwrap();
        }
        let files = list_files(&dir);
        assert_eq!(files, vec![".env", "README.md", "src/main.rs", "src/ui/app.tsx"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
