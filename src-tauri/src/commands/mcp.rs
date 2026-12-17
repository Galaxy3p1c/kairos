use crate::tools::mcp::{McpServerConfig, McpTool};
use crate::AppState;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tauri::State;
use uuid::Uuid;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInfo {
    #[serde(flatten)]
    pub config: McpServerConfig,
    /// "running" | "stopped" | "error"
    pub status: String,
    pub error: Option<String>,
    pub tools: Vec<McpTool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInput {
    pub name: String,
    pub transport: String,
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub url: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub enabled: Option<bool>,
}

async fn info(state: &AppState, config: McpServerConfig) -> McpServerInfo {
    let (status, error, tools) = state.tools.status(&config.id).await;
    McpServerInfo { config, status, error, tools }
}

fn validate(input: &McpServerInput) -> Result<(), String> {
    if input.name.trim().is_empty() {
        return Err("El nombre es obligatorio".into());
    }
    match input.transport.as_str() {
        "stdio" if input.command.as_deref().map(str::trim).unwrap_or("").is_empty() => {
            Err("El comando es obligatorio".into())
        }
        "http" if !input.url.as_deref().map(|u| u.starts_with("http://") || u.starts_with("https://")).unwrap_or(false) => {
            Err("La URL debe empezar por http:// o https://".into())
        }
        "stdio" | "http" => Ok(()),
        other => Err(format!("Transporte no soportado: {other}")),
    }
}

#[tauri::command]
pub async fn list_mcp_servers(state: State<'_, Arc<AppState>>) -> Result<Vec<McpServerInfo>, String> {
    let servers = state.tools.load_servers().await.map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for s in servers {
        out.push(info(&state, s).await);
    }
    Ok(out)
}

/// Guarda el servidor y lo intenta arrancar. Si no arranca se guarda igual, con el error visible.
#[tauri::command]
pub async fn add_mcp_server(state: State<'_, Arc<AppState>>, server: McpServerInput) -> Result<McpServerInfo, String> {
    validate(&server)?;
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().timestamp();
    sqlx::query(
        "INSERT INTO mcp_servers (id, name, transport, command, args_json, env_json, url, headers_json, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(server.name.trim())
    .bind(&server.transport)
    .bind(server.command.as_deref().map(str::trim))
    .bind(serde_json::to_string(&server.args).unwrap_or_default())
    .bind("{}") // los valores van al llavero
    .bind(server.url.as_deref().map(str::trim))
    .bind("{}")
    .bind(server.enabled.unwrap_or(true) as i64)
    .bind(now)
    .bind(now)
    .execute(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    state.tools.save_secrets(&id, &server.env, &server.headers).await.map_err(|e| format!("No se pudo guardar en el llavero: {e}"))?;

    let cfg = state.tools.get_server(&id).await.map_err(|e| e.to_string())?;
    if cfg.enabled {
        let _ = state.tools.ensure_client(&cfg).await;
    }
    Ok(info(&state, cfg).await)
}

#[tauri::command]
pub async fn update_mcp_server(
    state: State<'_, Arc<AppState>>,
    id: String,
    server: McpServerInput,
) -> Result<McpServerInfo, String> {
    validate(&server)?;
    sqlx::query(
        "UPDATE mcp_servers SET name = ?, transport = ?, command = ?, args_json = ?, env_json = ?, url = ?, headers_json = ?,
         enabled = ?, updated_at = ? WHERE id = ?",
    )
    .bind(server.name.trim())
    .bind(&server.transport)
    .bind(server.command.as_deref().map(str::trim))
    .bind(serde_json::to_string(&server.args).unwrap_or_default())
    .bind("{}") // los valores van al llavero
    .bind(server.url.as_deref().map(str::trim))
    .bind("{}")
    .bind(server.enabled.unwrap_or(true) as i64)
    .bind(Utc::now().timestamp())
    .bind(&id)
    .execute(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    state.tools.save_secrets(&id, &server.env, &server.headers).await.map_err(|e| format!("No se pudo guardar en el llavero: {e}"))?;

    state.tools.stop(&id).await;
    let cfg = state.tools.get_server(&id).await.map_err(|e| e.to_string())?;
    if cfg.enabled {
        let _ = state.tools.ensure_client(&cfg).await;
    }
    Ok(info(&state, cfg).await)
}

#[tauri::command]
pub async fn delete_mcp_server(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    state.tools.stop(&id).await;
    let _ = state.tools.delete_secrets(&id).await;
    sqlx::query("DELETE FROM mcp_servers WHERE id = ?")
        .bind(&id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Activa el servidor y lo arranca.
#[tauri::command]
pub async fn start_mcp_server(state: State<'_, Arc<AppState>>, id: String) -> Result<McpServerInfo, String> {
    sqlx::query("UPDATE mcp_servers SET enabled = 1 WHERE id = ?")
        .bind(&id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    state.tools.stop(&id).await;
    let cfg = state.tools.get_server(&id).await.map_err(|e| e.to_string())?;
    let _ = state.tools.ensure_client(&cfg).await;
    Ok(info(&state, cfg).await)
}

/// Detiene el servidor y lo desactiva (no se volverá a arrancar solo).
#[tauri::command]
pub async fn stop_mcp_server(state: State<'_, Arc<AppState>>, id: String) -> Result<McpServerInfo, String> {
    sqlx::query("UPDATE mcp_servers SET enabled = 0 WHERE id = ?")
        .bind(&id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    state.tools.stop(&id).await;
    let cfg = state.tools.get_server(&id).await.map_err(|e| e.to_string())?;
    Ok(info(&state, cfg).await)
}
