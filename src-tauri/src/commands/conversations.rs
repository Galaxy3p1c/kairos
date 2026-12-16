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
    "id, title, provider_id, model_id, system_prompt, mode, workspace, archived_at, created_at, updated_at";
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
        archived_at: None,
        created_at: now * 1000,
        updated_at: now * 1000,
    })
}

#[tauri::command]
pub async fn list_conversations(state: State<'_, Arc<AppState>>) -> Result<Vec<Conversation>, String> {
    let rows = sqlx::query(&format!(
        "SELECT {CONVERSATION_COLUMNS} FROM conversations ORDER BY updated_at DESC"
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
