use anyhow::Result;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Connection, Row, SqlitePool};
use std::str::FromStr;
use tauri::Manager;

const DB_NAME: &str = "nexus.db";

/// Versión actual del esquema (PRAGMA user_version).
const SCHEMA_VERSION: i64 = 4;

#[derive(Clone)]
pub struct Database {
    pool: SqlitePool,
}

impl Database {
    pub async fn new(app_handle: tauri::AppHandle) -> Result<Self> {
        let app_dir = app_handle.path().app_data_dir()?;
        std::fs::create_dir_all(&app_dir)?;

        let db_path = app_dir.join(DB_NAME);
        let options = SqliteConnectOptions::from_str(&format!("sqlite://{}", db_path.to_string_lossy()))?
            .create_if_missing(true)
            .foreign_keys(true);

        let pool = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(options)
            .await?;

        Ok(Self { pool })
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    pub async fn migrate(&self) -> Result<()> {
        let mut conn = self.pool.acquire().await?;

        let version: i64 = sqlx::query_scalar("PRAGMA user_version")
            .fetch_one(&mut *conn)
            .await?;
        if version >= SCHEMA_VERSION {
            return Ok(());
        }

        // Tablas base (idempotente).
        sqlx::query(SCHEMA).execute(&mut *conn).await?;

        // Versiones antiguas creaban `conversations` con claves foráneas a `models`
        // (tabla que nunca se llena) y a `providers`: eso impedía crear conversaciones.
        let conv_sql: Option<String> = sqlx::query(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'conversations'",
        )
        .fetch_optional(&mut *conn)
        .await?
        .map(|r| r.get("sql"));

        if conv_sql.map(|s| s.contains("REFERENCES")).unwrap_or(false) {
            sqlx::query("PRAGMA foreign_keys = OFF").execute(&mut *conn).await?;
            let mut tx = conn.begin().await?;
            sqlx::query(
                r#"
                CREATE TABLE conversations_new (
                    id TEXT PRIMARY KEY,
                    title TEXT,
                    provider_id TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    system_prompt TEXT,
                    archived_at INTEGER,
                    created_at INTEGER DEFAULT (strftime('%s','now')),
                    updated_at INTEGER DEFAULT (strftime('%s','now'))
                );
                INSERT INTO conversations_new SELECT id, title, provider_id, model_id, system_prompt, archived_at, created_at, updated_at FROM conversations;
                DROP TABLE conversations;
                ALTER TABLE conversations_new RENAME TO conversations;
                CREATE INDEX IF NOT EXISTS idx_conversations_provider ON conversations(provider_id);
                "#,
            )
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            sqlx::query("PRAGMA foreign_keys = ON").execute(&mut *conn).await?;
        }

        // v3: modo de la conversación (chat / code) y carpeta del proyecto.
        let cols: Vec<String> = sqlx::query("SELECT name FROM pragma_table_info('conversations')")
            .fetch_all(&mut *conn)
            .await?
            .iter()
            .map(|r| r.get("name"))
            .collect();
        if !cols.iter().any(|c| c == "mode") {
            sqlx::query("ALTER TABLE conversations ADD COLUMN mode TEXT NOT NULL DEFAULT 'chat'")
                .execute(&mut *conn)
                .await?;
        }
        if !cols.iter().any(|c| c == "workspace") {
            sqlx::query("ALTER TABLE conversations ADD COLUMN workspace TEXT").execute(&mut *conn).await?;
        }
        // v4: conversaciones fijadas.
        if !cols.iter().any(|c| c == "pinned") {
            sqlx::query("ALTER TABLE conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0")
                .execute(&mut *conn)
                .await?;
        }

        // Versiones antiguas guardaban el tipo de proveedor como número.
        sqlx::query(
            r#"
            UPDATE providers SET type = CASE type
                WHEN '0' THEN 'anthropic' WHEN '1' THEN 'openai' WHEN '2' THEN 'google'
                WHEN '3' THEN 'openrouter' WHEN '4' THEN 'ollama' WHEN '5' THEN 'custom'
                ELSE type END
            "#,
        )
        .execute(&mut *conn)
        .await?;

        sqlx::query(&format!("PRAGMA user_version = {SCHEMA_VERSION}"))
            .execute(&mut *conn)
            .await?;
        tracing::info!("Esquema migrado a la versión {SCHEMA_VERSION}");
        Ok(())
    }
}

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    api_key_encrypted BLOB,
    base_url TEXT,
    default_model_id TEXT,
    enabled INTEGER DEFAULT 1,
    config_json TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    updated_at INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS models (
    id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    display_name TEXT,
    context_window INTEGER,
    max_output INTEGER,
    capabilities_json TEXT,
    pricing_json TEXT,
    enabled INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    system_prompt TEXT,
    archived_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    updated_at INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT,
    tool_calls_json TEXT,
    tool_results_json TEXT,
    tokens_json TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    transport TEXT NOT NULL,
    command TEXT,
    args_json TEXT,
    env_json TEXT,
    url TEXT,
    headers_json TEXT,
    enabled INTEGER DEFAULT 1,
    status TEXT DEFAULT 'stopped',
    pid INTEGER,
    capabilities_json TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    updated_at INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    encrypted INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_conversations_provider ON conversations(provider_id);
CREATE INDEX IF NOT EXISTS idx_models_provider ON models(provider_id);
CREATE INDEX IF NOT EXISTS idx_mcp_servers_status ON mcp_servers(status);
"#;
