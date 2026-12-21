//! Herramientas que el modelo puede usar: integradas (web, archivos, comandos) y de servidores MCP.

pub mod builtin;
pub mod mcp;
pub mod skills;

use crate::keyring::KeyringManager;
use anyhow::{anyhow, Result};
use serde_json::Value;
use sqlx::{Row, SqlitePool};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

use crate::commands::settings::Settings;
use crate::providers::{FileChange, ToolSpec};
use mcp::{McpClient, McpServerConfig};

/// Cuándo pedir permiso al usuario antes de ejecutar una herramienta.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PermissionMode {
    /// Preguntar siempre.
    Ask,
    /// Preguntar solo para las que modifican cosas (escribir, ejecutar, MCP sin readOnlyHint).
    Dangerous,
    /// No preguntar nunca.
    Never,
}

impl PermissionMode {
    pub fn parse(s: &str) -> Self {
        match s {
            "never" => PermissionMode::Never,
            "dangerous" => PermissionMode::Dangerous,
            _ => PermissionMode::Ask,
        }
    }
}

/// A qué se refiere cada nombre de herramienta que ve el modelo.
#[derive(Debug, Clone)]
pub enum ToolRoute {
    Builtin,
    /// use_skill / read_skill_file: solo leen las instrucciones de las skills instaladas.
    Skill,
    Mcp { server_id: String, server_name: String, tool: String, read_only: bool },
}

impl ToolRoute {
    pub fn is_dangerous(&self, name: &str) -> bool {
        match self {
            ToolRoute::Builtin => builtin::is_dangerous(name),
            ToolRoute::Skill => false,
            ToolRoute::Mcp { read_only, .. } => !read_only,
        }
    }

    pub fn needs_approval(&self, name: &str, mode: PermissionMode) -> bool {
        // Leer skills y dibujar la lista de tareas no tocan nada: nunca piden permiso.
        if matches!(self, ToolRoute::Skill) || name == "update_tasks" || name == "ask_user" {
            return false;
        }
        match mode {
            PermissionMode::Ask => true,
            PermissionMode::Dangerous => self.is_dangerous(name),
            PermissionMode::Never => false,
        }
    }
}

pub struct ToolSet {
    pub specs: Vec<ToolSpec>,
    pub routes: HashMap<String, ToolRoute>,
}

pub struct ToolRegistry {
    pool: SqlitePool,
    /// Valores de `env` y `headers` de los servidores MCP (tokens): van al llavero, no a SQLite.
    keyring: Arc<KeyringManager>,
    http: reqwest::Client,
    clients: Mutex<HashMap<String, Arc<McpClient>>>,
    errors: Mutex<HashMap<String, String>>,
}

/// Nombre válido para las APIs (letras, números, _ y -; máx. 64; empieza por letra).
fn sanitize(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect()
}

fn mcp_tool_name(server: &str, tool: &str) -> String {
    let mut name = format!("mcp_{}__{}", sanitize(server), sanitize(tool));
    name.truncate(64);
    name
}

pub fn row_to_server(row: &sqlx::sqlite::SqliteRow) -> McpServerConfig {
    let json_or = |col: &str| -> Option<String> { row.try_get::<Option<String>, _>(col).ok().flatten() };
    McpServerConfig {
        id: row.get("id"),
        name: row.get("name"),
        transport: row.get("transport"),
        command: row.try_get("command").ok().flatten(),
        args: json_or("args_json").and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default(),
        env: json_or("env_json").and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default(),
        url: row.try_get("url").ok().flatten(),
        headers: json_or("headers_json").and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default(),
        enabled: row.try_get::<Option<i64>, _>("enabled").ok().flatten().unwrap_or(1) != 0,
    }
}

impl ToolRegistry {
    pub fn new(pool: SqlitePool, keyring: Arc<KeyringManager>) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(15))
            .build()
            .expect("cliente HTTP");
        Self { pool, keyring, http, clients: Mutex::new(HashMap::new()), errors: Mutex::new(HashMap::new()) }
    }

    fn secrets_key(id: &str) -> String {
        format!("mcp:{id}")
    }

    /// Guarda `env` y `headers` en el llavero (o borra la entrada si están vacíos).
    pub async fn save_secrets(&self, id: &str, env: &HashMap<String, String>, headers: &HashMap<String, String>) -> Result<()> {
        let key = Self::secrets_key(id);
        if env.is_empty() && headers.is_empty() {
            return self.keyring.delete(&key).await;
        }
        let blob = serde_json::to_string(&serde_json::json!({ "env": env, "headers": headers }))?;
        self.keyring.store(&key, &blob).await
    }

    pub async fn delete_secrets(&self, id: &str) -> Result<()> {
        self.keyring.delete(&Self::secrets_key(id)).await
    }

    /// Completa la configuración con los secretos del llavero. Si la base de datos aún tiene
    /// valores en texto plano (versiones anteriores), los mueve al llavero y los borra de SQLite.
    async fn with_secrets(&self, mut cfg: McpServerConfig) -> McpServerConfig {
        if !cfg.env.is_empty() || !cfg.headers.is_empty() {
            if self.save_secrets(&cfg.id, &cfg.env, &cfg.headers).await.is_ok() {
                let _ = sqlx::query("UPDATE mcp_servers SET env_json = '{}', headers_json = '{}' WHERE id = ?")
                    .bind(&cfg.id)
                    .execute(&self.pool)
                    .await;
            }
            return cfg;
        }
        if let Ok(Some(blob)) = self.keyring.get(&Self::secrets_key(&cfg.id)).await {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&blob) {
                cfg.env = serde_json::from_value(v["env"].clone()).unwrap_or_default();
                cfg.headers = serde_json::from_value(v["headers"].clone()).unwrap_or_default();
            }
        }
        cfg
    }

    pub async fn load_servers(&self) -> Result<Vec<McpServerConfig>> {
        let rows = sqlx::query("SELECT * FROM mcp_servers ORDER BY created_at").fetch_all(&self.pool).await?;
        let mut out = Vec::with_capacity(rows.len());
        for row in &rows {
            out.push(self.with_secrets(row_to_server(row)).await);
        }
        Ok(out)
    }

    pub async fn get_server(&self, id: &str) -> Result<McpServerConfig> {
        let row = sqlx::query("SELECT * FROM mcp_servers WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| anyhow!("Servidor MCP no encontrado"))?;
        Ok(self.with_secrets(row_to_server(&row)).await)
    }

    /// Devuelve el cliente conectado, arrancándolo si hace falta.
    pub async fn ensure_client(&self, cfg: &McpServerConfig) -> Result<Arc<McpClient>> {
        if let Some(c) = self.clients.lock().await.get(&cfg.id).cloned() {
            if c.is_alive().await {
                return Ok(c);
            }
        }
        match McpClient::connect(cfg, builtin::USER_PATH.as_str()).await {
            Ok(client) => {
                let client = Arc::new(client);
                self.clients.lock().await.insert(cfg.id.clone(), client.clone());
                self.errors.lock().await.remove(&cfg.id);
                Ok(client)
            }
            Err(e) => {
                self.errors.lock().await.insert(cfg.id.clone(), e.to_string());
                Err(e)
            }
        }
    }

    pub async fn stop(&self, id: &str) {
        if let Some(c) = self.clients.lock().await.remove(id) {
            c.shutdown().await;
        }
        self.errors.lock().await.remove(id);
    }

    /// Estado de un servidor: ("running" | "error" | "stopped", mensaje de error, herramientas).
    pub async fn status(&self, id: &str) -> (String, Option<String>, Vec<mcp::McpTool>) {
        if let Some(c) = self.clients.lock().await.get(id).cloned() {
            if c.is_alive().await {
                return ("running".into(), None, c.tools.clone());
            }
        }
        if let Some(e) = self.errors.lock().await.get(id) {
            return ("error".into(), Some(e.clone()), vec![]);
        }
        ("stopped".into(), None, vec![])
    }

    /// Herramientas disponibles según los ajustes y los servidores MCP activos.
    /// Los servidores que fallen se omiten (su error queda visible en Configuración).
    pub async fn available(&self, settings: &Settings) -> ToolSet {
        let mut specs = Vec::new();
        if settings.web_tools {
            specs.extend(builtin::web_specs());
        }
        if settings.file_tools {
            specs.extend(builtin::file_specs());
        }
        if settings.command_tools {
            specs.extend(builtin::command_specs());
        }
        let mut routes: HashMap<String, ToolRoute> = specs.iter().map(|s| (s.name.clone(), ToolRoute::Builtin)).collect();

        for cfg in self.load_servers().await.unwrap_or_default().into_iter().filter(|c| c.enabled) {
            let client = match self.ensure_client(&cfg).await {
                Ok(c) => c,
                Err(e) => {
                    tracing::warn!("MCP {} no disponible: {e}", cfg.name);
                    continue;
                }
            };
            for tool in &client.tools {
                let name = mcp_tool_name(&cfg.name, &tool.name);
                if routes.contains_key(&name) {
                    continue;
                }
                specs.push(ToolSpec {
                    name: name.clone(),
                    description: format!("[{}] {}", cfg.name, tool.description),
                    input_schema: tool.input_schema.clone(),
                });
                routes.insert(
                    name,
                    ToolRoute::Mcp {
                        server_id: cfg.id.clone(),
                        server_name: cfg.name.clone(),
                        tool: tool.name.clone(),
                        read_only: tool.read_only,
                    },
                );
            }
        }
        ToolSet { specs, routes }
    }

    /// Ejecuta una herramienta y devuelve (salida, es_error). Nunca falla: los errores van como texto.
    pub async fn execute(&self, route: &ToolRoute, name: &str, input: &Value, settings: &Settings) -> (String, bool, Option<FileChange>) {
        if matches!(route, ToolRoute::Builtin) && matches!(name, "write_file" | "edit_file") {
            return match builtin::file_tool(name, input, &settings.tool_folders) {
                Ok((out, change)) => (out, false, change),
                Err(e) => (format!("Error: {e:#}"), true, None),
            };
        }
        let result = match route {
            ToolRoute::Builtin => builtin::execute(&self.http, name, input, &settings.tool_folders).await.map(|s| (s, false)),
            ToolRoute::Skill => Err(anyhow!("Las skills se ejecutan aparte")),
            ToolRoute::Mcp { server_id, tool, .. } => async {
                let cfg = self.get_server(server_id).await?;
                let client = self.ensure_client(&cfg).await?;
                client.call_tool(tool, input.clone()).await
            }
            .await,
        };
        match result {
            Ok((out, is_error)) => (builtin::truncate(out, builtin::MAX_OUTPUT_CHARS), is_error, None),
            Err(e) => (format!("Error: {e:#}"), true, None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_permissions() {
        assert_eq!(mcp_tool_name("Git Hub", "create.issue"), "mcp_Git_Hub__create_issue");
        assert!(mcp_tool_name(&"x".repeat(80), "y").len() <= 64);

        let write = ToolRoute::Builtin;
        assert!(write.needs_approval("write_file", PermissionMode::Dangerous));
        assert!(!write.needs_approval("read_file", PermissionMode::Dangerous));
        assert!(write.needs_approval("read_file", PermissionMode::Ask));
        assert!(!write.needs_approval("run_command", PermissionMode::Never));

        let ro = ToolRoute::Mcp { server_id: "s".into(), server_name: "s".into(), tool: "t".into(), read_only: true };
        assert!(!ro.needs_approval("x", PermissionMode::Dangerous));
    }
}
