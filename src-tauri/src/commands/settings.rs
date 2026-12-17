use crate::AppState;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::Row;
use std::sync::Arc;
use tauri::State;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub theme: String,
    pub accent_color: String,
    pub language: String,
    pub auto_update: bool,
    pub start_minimized: bool,
    pub show_line_numbers: bool,
    pub word_wrap: bool,
    pub font_size: i32,
    pub compact_mode: bool,
    /// "ask" (preguntar siempre), "dangerous" (solo las peligrosas) o "never".
    pub tool_permission: String,
    pub web_tools: bool,
    pub file_tools: bool,
    pub command_tools: bool,
    /// Carpetas a las que pueden acceder las herramientas de archivos.
    pub tool_folders: Vec<String>,
    /// Límite mensual de tokens que fija el usuario (0 = sin límite).
    pub monthly_token_limit: u64,
    /// Skills desactivadas (por nombre).
    pub disabled_skills: Vec<String>,
    /// Perfil: nombre que se muestra y con el que la IA se dirige al usuario.
    pub user_name: String,
    /// Foto de perfil como data URL (vacío = iniciales).
    pub user_avatar: String,
    /// Color del avatar de iniciales.
    pub user_color: String,
    /// Lo que la IA debe saber del usuario.
    pub user_about: String,
    /// Cómo quiere el usuario que le respondan.
    pub user_instructions: String,
    /// Ancho del chat: "narrow", "normal" o "wide".
    pub chat_width: String,
    /// Plantillas de prompts guardadas: [{ name, text }].
    pub prompt_templates: Vec<Value>,
    /// Avisar con una notificación del sistema cuando termine una respuesta y Kairos no esté delante.
    pub notify_on_done: bool,
    /// Compactar la conversación sola al acercarse al límite de contexto.
    pub auto_compact: bool,
    /// Estilo de respuesta: "normal", "conciso", "explicativo" o "formal".
    pub response_style: String,
    /// Tope de contexto en tokens (0 = todo el que admita el modelo).
    pub context_limit: u64,
    /// Porcentaje del contexto al que se compacta solo (50–95).
    pub autocompact_percent: u32,
    /// Tope absoluto en tokens a partir del cual se compacta (0 = solo el porcentaje).
    /// Se usa el menor de los dos: con 200k de contexto, 175 000 tokens.
    pub autocompact_tokens: u64,
    /// Modo ahorro: respuestas cortas (estilo caveman), resultados de herramientas antiguos
    /// plegados y sin llamadas extra (títulos), para gastar el mínimo de tokens.
    pub saving_mode: bool,
    /// Precios propios por modelo: { "id-del-modelo": { input, output } } en USD por millón.
    pub model_prices: Value,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "dark".into(),
            accent_color: "#00d4aa".into(),
            language: "es".into(),
            auto_update: true,
            start_minimized: false,
            show_line_numbers: true,
            word_wrap: true,
            font_size: 15,
            compact_mode: false,
            tool_permission: "ask".into(),
            web_tools: true,
            file_tools: true,
            command_tools: true,
            tool_folders: vec![],
            monthly_token_limit: 0,
            disabled_skills: vec![],
            user_name: String::new(),
            user_avatar: String::new(),
            user_color: "#00d4aa".into(),
            user_about: String::new(),
            user_instructions: String::new(),
            chat_width: "normal".into(),
            prompt_templates: vec![],
            notify_on_done: true,
            auto_compact: true,
            response_style: "normal".into(),
            context_limit: 200_000,
            autocompact_percent: 88,
            autocompact_tokens: 175_000,
            saving_mode: false,
            model_prices: Value::Object(Default::default()),
        }
    }
}

const KEYS: [&str; 31] = [
    "autocompactTokens",
    "savingMode",
    "modelPrices",
    "contextLimit",
    "autocompactPercent",
    "autoCompact",
    "responseStyle",
    "chatWidth",
    "promptTemplates",
    "notifyOnDone",
    "theme",
    "accentColor",
    "language",
    "autoUpdate",
    "startMinimized",
    "showLineNumbers",
    "wordWrap",
    "fontSize",
    "compactMode",
    "toolPermission",
    "webTools",
    "fileTools",
    "commandTools",
    "toolFolders",
    "monthlyTokenLimit",
    "disabledSkills",
    "userName",
    "userAvatar",
    "userColor",
    "userAbout",
    "userInstructions",
];

/// Clave antigua (snake_case) con la que se guardaba cada ajuste.
fn legacy_key(key: &str) -> String {
    key.chars()
        .flat_map(|c| if c.is_uppercase() { vec!['_', c.to_ascii_lowercase()] } else { vec![c] })
        .collect()
}

pub async fn load(state: &AppState) -> Result<Settings, String> {
    let rows = sqlx::query("SELECT key, value_json FROM settings")
        .fetch_all(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;

    let mut obj = serde_json::to_value(Settings::default()).map_err(|e| e.to_string())?;
    for row in rows {
        let key: String = row.get("key");
        let value: Value = serde_json::from_str(&row.get::<String, _>("value_json")).unwrap_or(Value::Null);
        if let Some(k) = KEYS.iter().find(|k| **k == key || legacy_key(k) == key) {
            obj[*k] = value;
        }
    }
    // Si algún valor guardado tiene un tipo incorrecto, se vuelve a los valores por defecto.
    Ok(serde_json::from_value(obj).unwrap_or_default())
}

#[tauri::command]
pub async fn get_settings(state: State<'_, Arc<AppState>>) -> Result<Settings, String> {
    load(&state).await
}

/// `updates` es un objeto parcial con los mismos campos que `Settings`.
#[tauri::command]
pub async fn update_settings(
    state: State<'_, Arc<AppState>>,
    updates: serde_json::Map<String, Value>,
) -> Result<Settings, String> {
    for (key, value) in updates {
        if !KEYS.contains(&key.as_str()) || value.is_null() {
            continue;
        }
        sqlx::query(
            "INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        )
        .bind(&key)
        .bind(value.to_string())
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    }
    load(&state).await
}
