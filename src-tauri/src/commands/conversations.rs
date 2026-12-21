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
    /// Proyecto del chat al que pertenece.
    #[serde(default)]
    pub project_id: Option<String>,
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
    /// Proyecto del chat (instrucciones y archivos comunes).
    pub project_id: Option<String>,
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
    /// Adjuntos enviados con el mensaje (imágenes y archivos de texto).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attachments: Option<Vec<StoredAttachment>>,
    /// Razonamiento del modelo (pensamiento extendido).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thinking: Option<MessageThinking>,
    pub created_at: i64,
}

/// Razonamiento guardado con un mensaje del asistente.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageThinking {
    pub blocks: Vec<crate::providers::ThinkingBlock>,
    /// Milisegundos que pasó pensando.
    #[serde(default)]
    pub ms: u64,
}

/// Adjunto guardado con un mensaje del usuario.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredAttachment {
    pub name: String,
    pub mime_type: String,
    /// Contenido en base64 (sin prefijo `data:`).
    pub data: String,
}

impl StoredAttachment {
    pub fn is_image(&self) -> bool {
        matches!(self.mime_type.as_str(), "image/png" | "image/jpeg" | "image/webp" | "image/gif")
    }
}

const CONVERSATION_COLUMNS: &str =
    "id, title, provider_id, model_id, system_prompt, mode, workspace, pinned, project_id, archived_at, created_at, updated_at";
pub const MESSAGE_COLUMNS: &str =
    "id, conversation_id, role, content, tokens_json, tool_calls_json, tool_results_json, attachments_json, thinking_json, created_at";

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
        project_id: row.try_get::<Option<String>, _>("project_id").ok().flatten(),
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
        attachments: row
            .try_get::<Option<String>, _>("attachments_json")
            .ok()
            .flatten()
            .and_then(|s| serde_json::from_str(&s).ok()),
        thinking: row
            .try_get::<Option<String>, _>("thinking_json")
            .ok()
            .flatten()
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

    // Los proyectos son del chat; en Code manda el KAIROS.md de la carpeta.
    let project_id = data.project_id.filter(|p| !p.is_empty() && mode == "chat");
    sqlx::query(
        "INSERT INTO conversations (id, title, provider_id, model_id, system_prompt, mode, workspace, project_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&data.title)
    .bind(&data.provider_id)
    .bind(&data.model_id)
    .bind(&data.system_prompt)
    .bind(&mode)
    .bind(&workspace)
    .bind(&project_id)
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
        project_id,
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

/// Resultado de buscar dentro de los mensajes.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub conversation_id: String,
    pub message_id: String,
    pub title: String,
    pub mode: String,
    pub role: String,
    /// Fragmento con las coincidencias marcadas entre «⟦» y «⟧».
    pub snippet: String,
    pub created_at: i64,
}

/// Convierte lo que escribe el usuario en una consulta FTS5 segura: cada palabra, por prefijo.
pub fn fts_query(text: &str) -> Option<String> {
    let words: Vec<String> = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .take(8)
        .map(|w| format!("\"{}\"*", w))
        .collect();
    (!words.is_empty()).then(|| words.join(" "))
}

pub async fn search_in(pool: &sqlx::SqlitePool, query: &str, limit: i64) -> Result<Vec<SearchHit>, String> {
    let Some(q) = fts_query(query) else { return Ok(vec![]) };
    let rows = sqlx::query(
        "SELECT m.id, m.conversation_id, m.role, m.created_at, c.title, c.mode,
                snippet(messages_fts, 0, '⟦', '⟧', '…', 14) AS snippet
         FROM messages_fts
         JOIN messages m ON m.rowid = messages_fts.rowid
         JOIN conversations c ON c.id = m.conversation_id
         WHERE messages_fts MATCH ?1
         ORDER BY bm25(messages_fts), m.created_at DESC
         LIMIT ?2",
    )
    .bind(&q)
    .bind(limit)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .filter_map(|r| {
            Some(SearchHit {
                conversation_id: r.try_get("conversation_id").ok()?,
                message_id: r.try_get("id").ok()?,
                title: r.try_get::<Option<String>, _>("title").ok()?.unwrap_or_else(|| "Sin título".into()),
                mode: r.try_get::<Option<String>, _>("mode").ok()?.unwrap_or_else(|| "chat".into()),
                role: r.try_get("role").ok()?,
                snippet: r.try_get::<String, _>("snippet").ok()?.replace('\n', " "),
                created_at: r.try_get::<Option<i64>, _>("created_at").ok()?.unwrap_or(0) * 1000,
            })
        })
        .collect())
}

/// Busca un texto dentro de todos los mensajes (no solo en los títulos).
#[tauri::command]
pub async fn search_messages(state: State<'_, Arc<AppState>>, query: String) -> Result<Vec<SearchHit>, String> {
    search_in(state.db.pool(), &query, 40).await
}

#[cfg(test)]
mod search_tests {
    use super::*;

    #[tokio::test]
    async fn finds_words_ignoring_accents_and_case() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
        sqlx::raw_sql(
            "CREATE TABLE conversations (id TEXT PRIMARY KEY, title TEXT, mode TEXT);
             CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT, content TEXT, created_at INTEGER);
             INSERT INTO conversations VALUES ('c1', 'Receta', 'chat');
             INSERT INTO messages VALUES ('m0', 'c1', 'user', 'Mensaje antiguo sobre el pan de centeno', 1);",
        )
        .execute(&pool)
        .await
        .unwrap();
        let mut conn = pool.acquire().await.unwrap();
        crate::database::create_search_index(&mut conn).await.unwrap();
        drop(conn);
        sqlx::raw_sql(
            "INSERT INTO messages VALUES ('m1', 'c1', 'assistant', 'La CANCIÓN del verano', 2);
             INSERT INTO messages VALUES ('m2', 'c1', 'tool', 'canción oculta', 3);",
        )
        .execute(&pool)
        .await
        .unwrap();

        let hits = search_in(&pool, "cancion", 10).await.unwrap();
        assert_eq!(hits.len(), 1, "las herramientas no se indexan");
        assert_eq!(hits[0].message_id, "m1");
        assert!(hits[0].snippet.contains("⟦CANCIÓN⟧"));
        // Lo que ya había antes del índice también se encuentra, y por prefijo.
        assert_eq!(search_in(&pool, "cente", 10).await.unwrap()[0].message_id, "m0");
        // Comillas u operadores no rompen la consulta.
        assert!(search_in(&pool, "\"pan\" OR (", 10).await.is_ok());
        // Al borrar el mensaje sale del índice.
        sqlx::query("DELETE FROM messages WHERE id = 'm1'").execute(&pool).await.unwrap();
        assert!(search_in(&pool, "verano", 10).await.unwrap().is_empty());
    }
}
