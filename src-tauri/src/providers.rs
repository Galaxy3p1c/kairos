//! Proveedores de IA.
//!
//! Cada proveedor implementa `AiProvider`: listar modelos y hacer una petición de chat
//! en streaming, llamando a `on_delta` con cada trozo de texto que llega.

use anyhow::{anyhow, bail, Result};
use async_trait::async_trait;
use futures::StreamExt;
use parking_lot::RwLock;
use reqwest::{Client, RequestBuilder};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{Row, SqlitePool};
use std::collections::HashMap;
use std::sync::Arc;

use crate::keyring::KeyringManager;

// ---------------------------------------------------------------------------
// Tipos compartidos con el frontend (camelCase en JSON)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ProviderType {
    #[default]
    Anthropic,
    #[serde(rename = "openai")]
    OpenAI,
    Google,
    #[serde(rename = "openrouter")]
    OpenRouter,
    Ollama,
    Custom,
}

impl ProviderType {
    pub fn as_str(&self) -> &'static str {
        match self {
            ProviderType::Anthropic => "anthropic",
            ProviderType::OpenAI => "openai",
            ProviderType::Google => "google",
            ProviderType::OpenRouter => "openrouter",
            ProviderType::Ollama => "ollama",
            ProviderType::Custom => "custom",
        }
    }

    pub fn parse(s: &str) -> Result<Self> {
        Ok(match s.to_lowercase().as_str() {
            "anthropic" => ProviderType::Anthropic,
            "openai" => ProviderType::OpenAI,
            "google" => ProviderType::Google,
            "openrouter" => ProviderType::OpenRouter,
            "ollama" => ProviderType::Ollama,
            "custom" => ProviderType::Custom,
            other => bail!("Tipo de proveedor desconocido: {other}"),
        })
    }

    pub fn default_base_url(&self) -> &'static str {
        match self {
            ProviderType::Anthropic => "https://api.anthropic.com",
            ProviderType::OpenAI => "https://api.openai.com/v1",
            ProviderType::Google => "https://generativelanguage.googleapis.com/v1beta",
            ProviderType::OpenRouter => "https://openrouter.ai/api/v1",
            ProviderType::Ollama => "http://localhost:11434/v1",
            ProviderType::Custom => "",
        }
    }

    pub fn requires_api_key(&self) -> bool {
        !matches!(self, ProviderType::Ollama | ProviderType::Custom)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub r#type: ProviderType,
    pub base_url: Option<String>,
    pub default_model_id: Option<String>,
    pub enabled: bool,
    pub config_json: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewProvider {
    pub name: String,
    pub r#type: ProviderType,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
    pub default_model_id: Option<String>,
    pub config_json: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderUpdate {
    pub name: Option<String>,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
    pub default_model_id: Option<String>,
    pub enabled: Option<bool>,
    pub config_json: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub provider_id: String,
    pub name: String,
    pub display_name: Option<String>,
    pub context_window: Option<i64>,
    pub max_output: Option<i64>,
    pub capabilities: Vec<String>,
    pub enabled: bool,
}

impl Model {
    fn new(id: &str, display_name: Option<&str>) -> Self {
        Self {
            id: id.to_string(),
            provider_id: String::new(),
            name: id.to_string(),
            display_name: display_name.map(str::to_string),
            context_window: None,
            max_output: None,
            capabilities: vec!["streaming".into()],
            enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestConnectionResult {
    pub success: bool,
    pub message: String,
    pub models: Option<Vec<Model>>,
    pub latency: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    User,
    Assistant,
}

/// Una herramienta que el modelo puede pedir usar.
#[derive(Debug, Clone, Serialize)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

/// Petición del modelo para ejecutar una herramienta.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub input: Value,
    /// Datos opacos del proveedor que hay que devolver tal cual (p. ej. `thoughtSignature` de Gemini).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra: Option<Value>,
}

/// Resultado de ejecutar una herramienta.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolResult {
    pub tool_call_id: String,
    pub name: String,
    pub content: String,
    pub is_error: bool,
    /// Cambio en un archivo (write_file / edit_file), para mostrar el diff y poder deshacerlo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<FileChange>,
}

/// Contenido de un archivo antes y después de que lo cambiara una herramienta.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    /// `None` si el archivo no existía.
    pub before: Option<String>,
    pub after: String,
    #[serde(default)]
    pub reverted: bool,
}

#[derive(Debug, Clone)]
pub enum Block {
    Text(String),
    /// Imagen en base64 (sin el prefijo `data:`).
    Image { media_type: String, data: String },
    /// Documento (PDF) en base64. Anthropic, Gemini y OpenAI lo leen tal cual;
    /// al resto se le envía el texto extraído.
    Document { media_type: String, data: String, name: String },
    ToolUse(ToolCall),
    ToolResult(ToolResult),
    /// Razonamiento del modelo. Anthropic exige devolver los bloques firmados tal cual.
    Thinking(ThinkingBlock),
}

/// Un bloque de razonamiento (pensamiento extendido).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThinkingBlock {
    /// Texto visible (resumen del razonamiento; puede venir vacío).
    #[serde(default)]
    pub text: String,
    /// Firma de Anthropic; sin ella el bloque no se puede reenviar.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signature: Option<String>,
    /// Razonamiento cifrado (`redacted_thinking` de Anthropic).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redacted: Option<String>,
}

/// Cómo terminó una respuesta.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum StopKind {
    #[default]
    Normal,
    /// Se alcanzó el límite de salida (o de contexto).
    Length,
    /// El flujo acabó sin ninguna señal de final.
    Cut,
}

/// `length`: el proveedor avisó del límite; `terminal`: hubo alguna señal de final.
fn stop_kind(length: bool, terminal: bool) -> StopKind {
    if length {
        StopKind::Length
    } else if terminal {
        StopKind::Normal
    } else {
        StopKind::Cut
    }
}

/// Argumentos de una llamada a herramienta. Devuelve `false` si llegaron cortados o no son un
/// objeto JSON (una cadena vacía es válida: herramienta sin parámetros).
fn parse_args(args: &str) -> (Value, bool) {
    if args.trim().is_empty() {
        return (json!({}), true);
    }
    match serde_json::from_str::<Value>(args) {
        Ok(v) if v.is_object() => (v, true),
        Ok(Value::Null) => (json!({}), true),
        _ => (json!({}), false),
    }
}

/// Salida máxima que se pide cuando no se conoce el modelo.
pub const DEFAULT_MAX_OUTPUT: u32 = 8192;
/// Salida máxima que se pide como mucho.
const TOP_MAX_OUTPUT: u32 = 32_000;

/// Lo que admite un modelo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModelLimits {
    pub max_output: u32,
    /// Tamaño del contexto, solo si el proveedor lo informa.
    pub context_length: Option<u64>,
}

impl Default for ModelLimits {
    fn default() -> Self {
        Self { max_output: DEFAULT_MAX_OUTPUT, context_length: None }
    }
}

/// Salida máxima que se puede pedir sin que la API responda 400. `catalog_max` es lo que declara
/// el catálogo de OpenRouter. Ante la duda, 8192.
pub fn output_limit(kind: ProviderType, model: &str, catalog_max: Option<u64>) -> u32 {
    let id = model.rsplit('/').next().unwrap_or(model).to_ascii_lowercase();
    match kind {
        ProviderType::Anthropic => match claude_version(&id) {
            Some((m, _)) if m >= 4 => TOP_MAX_OUTPUT,
            Some((3, 7)) => TOP_MAX_OUTPUT,
            Some(_) => DEFAULT_MAX_OUTPUT,
            None if ["claude-3-opus", "claude-3-haiku", "claude-3-sonnet"].iter().any(|p| id.starts_with(p)) => 4096,
            None => DEFAULT_MAX_OUTPUT,
        },
        ProviderType::Google if id.starts_with("gemini-2.5") || id.starts_with("gemini-3") => TOP_MAX_OUTPUT,
        ProviderType::OpenAI => {
            if id == "gpt-4o-2024-05-13" {
                4096
            } else if id.starts_with("gpt-4o") || (id.starts_with("gpt-5") && id.contains("chat")) {
                16_384
            } else if ["gpt-5", "gpt-4.1", "o1", "o3", "o4"].iter().any(|p| id.starts_with(p)) {
                TOP_MAX_OUTPUT
            } else {
                DEFAULT_MAX_OUTPUT
            }
        }
        ProviderType::OpenRouter => {
            catalog_max.filter(|n| *n > 0).map_or(DEFAULT_MAX_OUTPUT, |n| n.min(TOP_MAX_OUTPUT as u64) as u32)
        }
        _ => DEFAULT_MAX_OUTPUT,
    }
}

/// ¿El error es que no hay saldo para reservar tanta salida (y pedir menos puede servir)?
fn low_balance(kind: ProviderType, max_tokens: u32, error: &str) -> bool {
    kind == ProviderType::OpenRouter && max_tokens > DEFAULT_MAX_OUTPUT && error.starts_with("Error HTTP 402")
}

/// Lo que dice el catálogo de OpenRouter de un modelo.
#[derive(Debug, Clone, Default, PartialEq)]
struct CatalogEntry {
    context_length: Option<u64>,
    max_output: Option<u64>,
    /// `None` si el catálogo no lista los parámetros admitidos.
    reasoning: Option<bool>,
    tools: bool,
}

fn catalog_entry(m: &Value) -> CatalogEntry {
    let params: Option<Vec<&str>> = m["supported_parameters"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect());
    let has = |name: &str| params.as_ref().is_some_and(|p| p.contains(&name));
    CatalogEntry {
        context_length: m["context_length"].as_u64(),
        max_output: m.pointer("/top_provider/max_completion_tokens").and_then(Value::as_u64),
        reasoning: params.is_some().then(|| has("reasoning") || has("include_reasoning")),
        tools: has("tools"),
    }
}

/// Catálogo de OpenRouter en memoria (dura lo que el proceso), por id de modelo.
#[derive(Default)]
pub struct Catalog {
    entries: RwLock<HashMap<String, CatalogEntry>>,
    /// La carga perezosa solo se intenta una vez.
    loaded: tokio::sync::OnceCell<()>,
}

impl Catalog {
    fn get(&self, model: &str) -> Option<CatalogEntry> {
        self.entries.read().get(model).cloned()
    }

    fn store(&self, body: &Value) {
        let mut entries = self.entries.write();
        for m in body["data"].as_array().into_iter().flatten() {
            if let Some(id) = m["id"].as_str() {
                entries.insert(id.to_string(), catalog_entry(m));
            }
        }
    }
}

/// Espera máxima al cargar el catálogo antes de una respuesta.
const CATALOG_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(4);

/// Un trozo de la respuesta en streaming.
#[derive(Debug, Clone, Copy)]
pub enum Delta<'a> {
    Text(&'a str),
    Thinking(&'a str),
    /// El modelo está escribiendo los argumentos de una llamada; `args` es lo acumulado.
    ToolInput { index: usize, name: &'a str, args: &'a str },
}

#[derive(Debug, Clone)]
pub struct ChatMessage {
    pub role: Role,
    pub blocks: Vec<Block>,
}

impl ChatMessage {
    pub fn text(role: Role, text: impl Into<String>) -> Self {
        Self { role, blocks: vec![Block::Text(text.into())] }
    }

    fn texts(&self) -> String {
        self.blocks
            .iter()
            .filter_map(|b| if let Block::Text(t) = b { Some(t.as_str()) } else { None })
            .collect::<Vec<_>>()
            .join("\n\n")
    }
}

#[derive(Debug, Clone)]
pub struct ChatRequest {
    pub model: String,
    pub system: Option<String>,
    pub messages: Vec<ChatMessage>,
    pub max_tokens: u32,
    pub temperature: Option<f32>,
    pub tools: Vec<ToolSpec>,
    /// Pensamiento extendido pedido por el usuario (solo en los modelos que lo admiten).
    pub thinking: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsage {
    /// Tokens de entrada totales (incluidos los leídos o escritos en caché).
    pub input: u64,
    pub output: u64,
    pub total: u64,
    /// Tokens de entrada servidos desde la caché de prompts (más baratos).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub cache_read: u64,
    /// Tokens de entrada guardados en caché en esta petición.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub cache_write: u64,
    /// De `input`, lo que ocupan las instrucciones y las herramientas (estimado por Kairos).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub fixed: u64,
    /// Coste en USD: el que informa el proveedor (OpenRouter) o el que calcula Kairos con su tabla de precios.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost: Option<f64>,
    /// De `input + output`, lo gastado en intentos descartados (no ocupa contexto).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub discarded: u64,
}

fn is_zero(n: &u64) -> bool {
    *n == 0
}

#[derive(Debug, Clone, Default)]
pub struct ChatResult {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
    pub usage: Option<TokenUsage>,
    /// Límites de uso que el proveedor informa en las cabeceras de la respuesta.
    pub limits: Option<RateLimits>,
    /// Bloques de razonamiento, en orden.
    pub thinking: Vec<ThinkingBlock>,
    /// Milisegundos que pasó pensando (lo mide quien llama).
    pub thinking_ms: u64,
    pub stop: StopKind,
    /// Ids de las llamadas cuyos argumentos llegaron cortados o no válidos (no se guarda ni se envía).
    pub invalid_calls: Vec<String>,
}

/// Un límite (peticiones o tokens) con lo que queda y cuándo se renueva.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Limit {
    pub limit: Option<u64>,
    pub remaining: Option<u64>,
    /// Momento de renovación (ISO 8601) o duración relativa («6m0s»), tal como lo envía el proveedor.
    pub reset: Option<String>,
}

impl Limit {
    fn is_empty(&self) -> bool {
        self.limit.is_none() && self.remaining.is_none()
    }
}

/// Límites por minuto que informan Anthropic (anthropic-ratelimit-*) y OpenAI/compatibles (x-ratelimit-*).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RateLimits {
    pub requests: Option<Limit>,
    pub tokens: Option<Limit>,
    pub input_tokens: Option<Limit>,
    pub output_tokens: Option<Limit>,
    /// Marca de tiempo (ms) de cuando se leyeron.
    pub captured_at: i64,
}

impl RateLimits {
    pub fn from_headers(h: &reqwest::header::HeaderMap) -> Option<Self> {
        let get = |name: &str| h.get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
        let num = |name: &str| get(name).and_then(|v| v.trim().parse::<u64>().ok());
        let anthropic = |kind: &str| Limit {
            limit: num(&format!("anthropic-ratelimit-{kind}-limit")),
            remaining: num(&format!("anthropic-ratelimit-{kind}-remaining")),
            reset: get(&format!("anthropic-ratelimit-{kind}-reset")),
        };
        let openai = |kind: &str| Limit {
            limit: num(&format!("x-ratelimit-limit-{kind}")),
            remaining: num(&format!("x-ratelimit-remaining-{kind}")),
            reset: get(&format!("x-ratelimit-reset-{kind}")),
        };
        let pick = |a: Limit, b: Limit| if !a.is_empty() { Some(a) } else if !b.is_empty() { Some(b) } else { None };
        let limits = RateLimits {
            requests: pick(anthropic("requests"), openai("requests")),
            tokens: pick(anthropic("tokens"), openai("tokens")),
            input_tokens: pick(anthropic("input-tokens"), Limit::default()),
            output_tokens: pick(anthropic("output-tokens"), Limit::default()),
            captured_at: chrono::Utc::now().timestamp_millis(),
        };
        (limits.requests.is_some() || limits.tokens.is_some() || limits.input_tokens.is_some()).then_some(limits)
    }
}

/// Saldo de créditos de la cuenta (solo algunos proveedores lo exponen, p. ej. OpenRouter).
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Credits {
    /// Límite de gasto de la clave (None = sin límite).
    pub limit: Option<f64>,
    pub remaining: Option<f64>,
    pub used: Option<f64>,
    pub currency: String,
}

pub type DeltaFn<'a> = &'a mut (dyn for<'d> FnMut(Delta<'d>) + Send);

#[async_trait]
pub trait AiProvider: Send + Sync {
    async fn list_models(&self) -> Result<Vec<Model>>;
    async fn stream_chat(&self, request: ChatRequest, on_delta: DeltaFn<'_>) -> Result<ChatResult>;
    /// Salida máxima (y contexto, si se sabe) de un modelo.
    async fn limits(&self, _model: &str) -> ModelLimits {
        ModelLimits::default()
    }
    /// Créditos restantes de la cuenta, si el proveedor lo permite.
    async fn credits(&self) -> Result<Option<Credits>> {
        Ok(None)
    }
    /// Pasa a texto un audio WAV (dictado por voz). `language`: código como "es".
    async fn transcribe(&self, _wav: &[u8], _language: &str) -> Result<String> {
        bail!("Este proveedor no puede transcribir audio")
    }
}

/// Modelos usados para el dictado por voz.
const TRANSCRIBE_GEMINI: &str = "gemini-2.5-flash";
const TRANSCRIBE_OPENROUTER: &str = "google/gemini-2.5-flash";
const TRANSCRIBE_OPENAI: &str = "gpt-4o-mini-transcribe";

/// Tipos de proveedor que pueden transcribir audio, por orden de preferencia.
pub fn can_transcribe(kind: ProviderType) -> bool {
    matches!(kind, ProviderType::Google | ProviderType::OpenAI | ProviderType::OpenRouter | ProviderType::Custom)
}

/// Instrucción para transcribir con modelos de chat (Gemini, OpenRouter).
fn transcribe_prompt(language: &str) -> String {
    format!(
        "Transcribe literalmente este audio dictado por el usuario (idioma principal: {language}). \
         Devuelve solo el texto transcrito, con la puntuación correcta, sin comillas, comentarios ni traducciones. \
         Si no se entiende nada, devuelve una cadena vacía."
    )
}

/// Limpia la respuesta de una transcripción hecha con un modelo de chat.
fn clean_transcript(text: &str) -> String {
    text.trim().trim_matches(|c| c == '"' || c == '«' || c == '»').trim().to_string()
}


// ---------------------------------------------------------------------------
// Utilidades HTTP / SSE
// ---------------------------------------------------------------------------

/// Envía la petición y convierte respuestas no-2xx en un error legible.
async fn send_checked(req: RequestBuilder) -> Result<reqwest::Response> {
    let resp = req.send().await.map_err(|e| anyhow!("No se pudo conectar: {e}"))?;
    let status = resp.status();
    if status.is_success() {
        return Ok(resp);
    }
    let body = resp.text().await.unwrap_or_default();
    let detail = serde_json::from_str::<Value>(&body)
        .ok()
        .and_then(|v| {
            v.pointer("/error/message")
                .or_else(|| v.pointer("/error"))
                .or_else(|| v.pointer("/message"))
                .and_then(|m| m.as_str().map(str::to_string))
        })
        .unwrap_or(body);
    bail!("Error HTTP {}: {}", status.as_u16(), detail.trim())
}

/// Lee una respuesta Server-Sent Events y llama a `on_event(event, data)` por cada evento.
/// Devuelve `false` desde el callback para dejar de leer.
pub(crate) async fn read_sse<F>(resp: reqwest::Response, mut on_event: F) -> Result<()>
where
    F: FnMut(Option<&str>, &str) -> Result<bool>,
{
    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    // Bytes de un carácter partido entre dos trozos.
    let mut pending = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        buf.push_str(&decode_utf8_chunk(&mut pending, &chunk));
        if buf.contains('\r') {
            buf = buf.replace("\r\n", "\n");
        }
        while let Some(pos) = buf.find("\n\n") {
            let block: String = buf.drain(..pos + 2).collect();
            if let Some((event, data)) = parse_sse_block(&block) {
                if !on_event(event.as_deref(), &data)? {
                    return Ok(());
                }
            }
        }
    }
    buf.push_str(&String::from_utf8_lossy(&pending));
    if let Some((event, data)) = parse_sse_block(&buf) {
        on_event(event.as_deref(), &data)?;
    }
    Ok(())
}

/// Decodifica los caracteres completos de `pending` + `chunk`; el último, si está a medias, se
/// queda en `pending`. Las secuencias no válidas se sustituyen por U+FFFD.
fn decode_utf8_chunk(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut out = String::new();
    let mut done = 0;
    loop {
        match std::str::from_utf8(&pending[done..]) {
            Ok(text) => {
                out.push_str(text);
                done = pending.len();
                break;
            }
            Err(e) => {
                let valid = done + e.valid_up_to();
                out.push_str(&String::from_utf8_lossy(&pending[done..valid]));
                done = valid;
                match e.error_len() {
                    Some(n) => {
                        out.push('\u{FFFD}');
                        done += n;
                    }
                    None => break,
                }
            }
        }
    }
    pending.drain(..done);
    out
}

fn parse_sse_block(block: &str) -> Option<(Option<String>, String)> {
    let mut event = None;
    let mut data = Vec::new();
    for line in block.lines() {
        if let Some(v) = line.strip_prefix("event:") {
            event = Some(v.trim().to_string());
        } else if let Some(v) = line.strip_prefix("data:") {
            data.push(v.strip_prefix(' ').unwrap_or(v));
        }
    }
    if data.is_empty() {
        None
    } else {
        Some((event, data.join("\n")))
    }
}

fn trim_url(url: &str) -> String {
    url.trim().trim_end_matches('/').to_string()
}

// ---------------------------------------------------------------------------
// Anthropic (Messages API)
// ---------------------------------------------------------------------------

pub struct AnthropicProvider {
    client: Client,
    base_url: String,
    api_key: String,
}

impl AnthropicProvider {
    fn request(&self, method: reqwest::Method, path: &str) -> RequestBuilder {
        self.client
            .request(method, format!("{}{}", self.base_url, path))
            .header("x-api-key", &self.api_key)
            .header("anthropic-version", "2023-06-01")
    }

    fn message_json(m: &ChatMessage) -> Value {
        let content: Vec<Value> = m
            .blocks
            .iter()
            .filter_map(|b| match b {
                Block::Text(t) if t.trim().is_empty() => None,
                Block::Text(t) => Some(json!({ "type": "text", "text": t })),
                Block::Image { media_type, data } => Some(json!({
                    "type": "image",
                    "source": { "type": "base64", "media_type": media_type, "data": data },
                })),
                Block::Document { media_type, data, name } => Some(json!({
                    "type": "document",
                    "title": name,
                    "source": { "type": "base64", "media_type": media_type, "data": data },
                })),
                Block::ToolUse(c) => Some(json!({ "type": "tool_use", "id": c.id, "name": c.name, "input": c.input })),
                Block::Thinking(t) => match (&t.redacted, &t.signature) {
                    (Some(data), _) => Some(json!({ "type": "redacted_thinking", "data": data })),
                    (None, Some(sig)) => Some(json!({ "type": "thinking", "thinking": t.text, "signature": sig })),
                    (None, None) => None,
                },
                Block::ToolResult(r) => Some(json!({
                    "type": "tool_result",
                    "tool_use_id": r.tool_call_id,
                    "content": r.content,
                    "is_error": r.is_error,
                })),
            })
            .collect();
        json!({ "role": if m.role == Role::User { "user" } else { "assistant" }, "content": content })
    }
}

#[async_trait]
impl AiProvider for AnthropicProvider {
    async fn limits(&self, model: &str) -> ModelLimits {
        ModelLimits { max_output: output_limit(ProviderType::Anthropic, model, None), context_length: None }
    }

    async fn list_models(&self) -> Result<Vec<Model>> {
        let resp = send_checked(self.request(reqwest::Method::GET, "/v1/models?limit=100")).await?;
        let body: Value = resp.json().await?;
        let models = body["data"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| {
                        let id = m["id"].as_str()?;
                        let mut model = Model::new(id, m["display_name"].as_str());
                        model.capabilities = vec!["streaming".into(), "vision".into(), "tools".into()];
                        Some(model)
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(models)
    }

    async fn stream_chat(&self, request: ChatRequest, on_delta: DeltaFn<'_>) -> Result<ChatResult> {
        let mut messages: Vec<Value> = request.messages.iter().map(Self::message_json).collect();
        // Caché de prompts: marca el final de las herramientas, del system y del historial.
        // En cada vuelta (y en el bucle de herramientas) se reutiliza todo lo anterior a ~10 % del precio.
        // Por debajo del mínimo de tokens del modelo, la API simplemente no cachea.
        if let Some(last) = messages.last_mut().and_then(|m| m["content"].as_array_mut()).and_then(|c| c.last_mut()) {
            last["cache_control"] = json!({ "type": "ephemeral" });
        }
        let mut body = json!({
            "model": request.model,
            "max_tokens": request.max_tokens,
            "messages": messages,
            "stream": true,
        });
        if let Some(system) = request.system.as_ref().filter(|s| !s.trim().is_empty()) {
            body["system"] = json!([{ "type": "text", "text": system, "cache_control": { "type": "ephemeral" } }]);
        }
        let kind = anthropic_thinking(&request.model);
        if request.thinking {
            match kind {
                AnthropicThinking::Adaptive => {
                    body["thinking"] = json!({ "type": "adaptive", "display": "summarized" });
                    body["output_config"] = json!({ "effort": "high" });
                }
                AnthropicThinking::Budget => {
                    let budget = 8_192u32;
                    body["thinking"] = json!({ "type": "enabled", "budget_tokens": budget });
                    body["max_tokens"] = json!(request.max_tokens.max(budget + 4_096));
                }
                AnthropicThinking::None => {}
            }
        }
        // Con razonamiento (y en los modelos recientes, siempre) no se admite temperature.
        let thinking_on = request.thinking && kind != AnthropicThinking::None;
        if let Some(t) = request.temperature.filter(|_| !thinking_on && !anthropic_no_sampling(&request.model)) {
            body["temperature"] = json!(t);
        }
        if !request.tools.is_empty() {
            body["tools"] = json!(request
                .tools
                .iter()
                .map(|t| json!({ "name": t.name, "description": t.description, "input_schema": t.input_schema }))
                .collect::<Vec<_>>());
            if let Some(last) = body["tools"].as_array_mut().and_then(|t| t.last_mut()) {
                last["cache_control"] = json!({ "type": "ephemeral" });
            }
        }

        let resp = send_checked(self.request(reqwest::Method::POST, "/v1/messages").json(&body)).await?;
        let limits = RateLimits::from_headers(resp.headers());

        let mut result = ChatResult { limits, ..Default::default() };
        let mut usage = TokenUsage::default();
        // Bloque tool_use en curso: (id, nombre, JSON parcial)
        let mut current_tool: Option<(String, String, String)> = None;
        let mut stop_reason: Option<String> = None;
        let mut stopped = false;
        read_sse(resp, |_event, data| {
            let v: Value = match serde_json::from_str(data) {
                Ok(v) => v,
                Err(_) => return Ok(true),
            };
            match v["type"].as_str().unwrap_or_default() {
                "message_start" => {
                    let u = |k: &str| v.pointer(&format!("/message/usage/{k}")).and_then(Value::as_u64).unwrap_or(0);
                    usage.cache_read = u("cache_read_input_tokens");
                    usage.cache_write = u("cache_creation_input_tokens");
                    // input_tokens no incluye los de caché: se suman para saber el tamaño real del contexto.
                    usage.input = u("input_tokens") + usage.cache_read + usage.cache_write;
                }
                "content_block_start" => {
                    let block = &v["content_block"];
                    if block["type"] == "thinking" {
                        result.thinking.push(ThinkingBlock {
                            text: block["thinking"].as_str().unwrap_or_default().to_string(),
                            signature: block["signature"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
                            redacted: None,
                        });
                    } else if block["type"] == "redacted_thinking" {
                        result.thinking.push(ThinkingBlock {
                            redacted: block["data"].as_str().map(str::to_string),
                            ..Default::default()
                        });
                    }
                    if block["type"] == "tool_use" {
                        current_tool = Some((
                            block["id"].as_str().unwrap_or_default().to_string(),
                            block["name"].as_str().unwrap_or_default().to_string(),
                            String::new(),
                        ));
                        let index = v["index"].as_u64().unwrap_or(0) as usize;
                        on_delta(Delta::ToolInput { index, name: block["name"].as_str().unwrap_or_default(), args: "" });
                    }
                }
                "content_block_delta" => match v.pointer("/delta/type").and_then(Value::as_str) {
                    Some("text_delta") => {
                        if let Some(text) = v.pointer("/delta/text").and_then(Value::as_str) {
                            result.content.push_str(text);
                            on_delta(Delta::Text(text));
                        }
                    }
                    Some("thinking_delta") => {
                        if let (Some(text), Some(b)) = (v.pointer("/delta/thinking").and_then(Value::as_str), result.thinking.last_mut()) {
                            b.text.push_str(text);
                            on_delta(Delta::Thinking(text));
                        }
                    }
                    Some("signature_delta") => {
                        if let (Some(sig), Some(b)) = (v.pointer("/delta/signature").and_then(Value::as_str), result.thinking.last_mut()) {
                            b.signature.get_or_insert_with(String::new).push_str(sig);
                        }
                    }
                    Some("input_json_delta") => {
                        if let (Some(tool), Some(part)) =
                            (current_tool.as_mut(), v.pointer("/delta/partial_json").and_then(Value::as_str))
                        {
                            tool.2.push_str(part);
                            let index = v["index"].as_u64().unwrap_or(0) as usize;
                            on_delta(Delta::ToolInput { index, name: &tool.1, args: &tool.2 });
                        }
                    }
                    _ => {}
                },
                "content_block_stop" => {
                    if let Some((id, name, json_str)) = current_tool.take() {
                        let (input, valid) = parse_args(&json_str);
                        if !valid {
                            result.invalid_calls.push(id.clone());
                        }
                        result.tool_calls.push(ToolCall { id, name, input, extra: None });
                    }
                }
                "message_delta" => {
                    if let Some(out) = v.pointer("/usage/output_tokens").and_then(Value::as_u64) {
                        usage.output = out;
                    }
                    if let Some(reason) = v.pointer("/delta/stop_reason").and_then(Value::as_str) {
                        stop_reason = Some(reason.to_string());
                    }
                }
                "message_stop" => {
                    stopped = true;
                    return Ok(false);
                }
                "error" => {
                    let msg = v.pointer("/error/message").and_then(Value::as_str).unwrap_or("error desconocido");
                    bail!("Anthropic: {msg}");
                }
                _ => {}
            }
            Ok(true)
        })
        .await?;

        // Una llamada sin cerrar significa que el flujo se cortó a medias.
        if let Some((id, name, _)) = current_tool.take() {
            result.invalid_calls.push(id.clone());
            result.tool_calls.push(ToolCall { id, name, input: json!({}), extra: None });
        }
        let length = matches!(stop_reason.as_deref(), Some("max_tokens" | "model_context_window_exceeded"));
        result.stop = stop_kind(length, stopped || stop_reason.is_some());
        tracing::info!("Anthropic: fin de la respuesta ({}, {:?})", stop_reason.as_deref().unwrap_or("sin motivo"), result.stop);

        usage.total = usage.input + usage.output;
        result.usage = Some(usage);
        Ok(result)
    }
}

// ---------------------------------------------------------------------------
// OpenAI y compatibles (OpenAI, OpenRouter, Ollama /v1, Custom)
// ---------------------------------------------------------------------------

/// Cómo pide razonamiento cada familia de Claude.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AnthropicThinking {
    /// 4.6 en adelante: `{type: adaptive}` + effort.
    Adaptive,
    /// 3.7 – 4.5: `{type: enabled, budget_tokens}`.
    Budget,
    None,
}

/// (mayor, menor) de un id de Claude: claude-opus-4-5 → (4, 5); claude-sonnet-4-20250514 → (4, 0).
fn claude_version(model: &str) -> Option<(u32, u32)> {
    let id = model.rsplit('/').next().unwrap_or(model).to_ascii_lowercase();
    if id.starts_with("claude-fable") || id.starts_with("claude-mythos") {
        return Some((5, 0));
    }
    if let Some(rest) = id.strip_prefix("claude-3-") {
        let minor = rest.split('-').next()?.parse().ok()?;
        return Some((3, minor));
    }
    let rest = ["claude-opus-", "claude-sonnet-", "claude-haiku-"].iter().find_map(|p| id.strip_prefix(p))?;
    let mut parts = rest.split(['-', '.']);
    let major: u32 = parts.next()?.parse().ok()?;
    // Un número de una o dos cifras es la versión menor; uno largo es la fecha.
    let minor = parts.next().and_then(|p| if p.len() <= 2 { p.parse().ok() } else { None }).unwrap_or(0);
    Some((major, minor))
}

fn anthropic_thinking(model: &str) -> AnthropicThinking {
    match claude_version(model) {
        Some((m, _)) if m >= 5 => AnthropicThinking::Adaptive,
        Some((4, n)) if n >= 6 => AnthropicThinking::Adaptive,
        Some((4, _)) | Some((3, 7)) => AnthropicThinking::Budget,
        _ => AnthropicThinking::None,
    }
}

/// Claude 4.7 en adelante rechaza temperature/top_p/top_k.
fn anthropic_no_sampling(model: &str) -> bool {
    matches!(claude_version(model), Some((m, _)) if m >= 5) || matches!(claude_version(model), Some((4, n)) if n >= 7)
}

/// Modelos de OpenAI (o en OpenRouter) que razonan y aceptan `reasoning_effort`.
fn openai_reasons(model: &str) -> bool {
    let id = model.rsplit('/').next().unwrap_or(model);
    ["o1", "o3", "o4", "gpt-5"].iter().any(|p| id.starts_with(p))
        || model.contains("deepseek-r1")
        || model.contains("qwq")
        || model.starts_with("anthropic/") && anthropic_thinking(model) != AnthropicThinking::None
        || model.starts_with("google/gemini-2.5")
        || model.starts_with("google/gemini-3")
}

/// Texto de un PDF para los modelos que no lo leen como archivo.
fn document_as_text(name: &str, data: &str) -> String {
    use base64::Engine;
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(data.trim()) else {
        return format!("[No se pudo leer el PDF {name}]");
    };
    let pages = crate::pdf::page_count(&bytes);
    let text = crate::pdf::extract_text(&bytes);
    if text.trim().len() < 20 {
        return format!(
            "[PDF {name}: {pages} página(s). Este modelo no lee PDF directamente y no se pudo extraer texto (puede ser un escaneo). Dile al usuario que no puedes ver su contenido; no lo inventes.]"
        );
    }
    let limited: String = text.chars().take(200_000).collect();
    format!("--- PDF: {name} ({pages} página(s), texto extraído; puede faltar formato o tablas) ---\n{limited}")
}

pub struct OpenAiCompatProvider {
    client: Client,
    base_url: String,
    api_key: Option<String>,
    kind: ProviderType,
    catalog: Arc<Catalog>,
}

impl OpenAiCompatProvider {
    fn request(&self, method: reqwest::Method, path: &str) -> RequestBuilder {
        let mut req = self.client.request(method, format!("{}{}", self.base_url, path));
        if let Some(key) = self.api_key.as_deref().filter(|k| !k.is_empty()) {
            req = req.bearer_auth(key);
        }
        if self.kind == ProviderType::OpenRouter {
            req = req.header("X-Title", "Kairos");
        }
        req
    }

    /// OpenAI y OpenRouter aceptan PDF como parte `file`; los servidores locales no.
    fn reads_pdf(&self) -> bool {
        matches!(self.kind, ProviderType::OpenAI | ProviderType::OpenRouter)
    }

    /// Lo que el catálogo de OpenRouter dice del modelo; lo carga la primera vez que hace falta.
    /// Si no se puede, la conversación sigue igual.
    async fn catalog_info(&self, model: &str) -> Option<CatalogEntry> {
        if self.kind != ProviderType::OpenRouter {
            return None;
        }
        if let Some(entry) = self.catalog.get(model) {
            return Some(entry);
        }
        self.catalog
            .loaded
            .get_or_init(|| async {
                if !self.catalog.entries.read().is_empty() {
                    return;
                }
                let load = async {
                    let resp = send_checked(self.request(reqwest::Method::GET, "/models")).await?;
                    Ok::<Value, anyhow::Error>(resp.json().await?)
                };
                match tokio::time::timeout(CATALOG_TIMEOUT, load).await {
                    Ok(Ok(body)) => self.catalog.store(&body),
                    Ok(Err(e)) => tracing::warn!("No se pudo cargar el catálogo de OpenRouter: {e}"),
                    Err(_) => tracing::warn!("El catálogo de OpenRouter tardó demasiado en responder"),
                }
            })
            .await;
        self.catalog.get(model)
    }

    fn messages_json(request: &ChatRequest, reads_pdf: bool) -> Vec<Value> {
        let mut out = Vec::new();
        if let Some(system) = &request.system {
            out.push(json!({ "role": "system", "content": system }));
        }
        for m in &request.messages {
            // Los resultados de herramientas van como mensajes "tool" independientes.
            let results: Vec<&ToolResult> = m
                .blocks
                .iter()
                .filter_map(|b| if let Block::ToolResult(r) = b { Some(r) } else { None })
                .collect();
            for r in &results {
                // Este formato no tiene `is_error`: se dice en el texto.
                let content = if r.is_error && !r.content.starts_with("Error: ") {
                    format!("Error: {}", r.content)
                } else {
                    r.content.clone()
                };
                out.push(json!({ "role": "tool", "tool_call_id": r.tool_call_id, "content": content }));
            }
            let mut text = m.texts();
            if !reads_pdf {
                for b in &m.blocks {
                    if let Block::Document { data, name, .. } = b {
                        text.push_str("\n\n");
                        text.push_str(&document_as_text(name, data));
                    }
                }
            }
            let calls: Vec<Value> = m
                .blocks
                .iter()
                .filter_map(|b| match b {
                    Block::ToolUse(c) => Some(json!({
                        "id": c.id,
                        "type": "function",
                        "function": { "name": c.name, "arguments": c.input.to_string() },
                    })),
                    _ => None,
                })
                .collect();
            let images: Vec<Value> = m
                .blocks
                .iter()
                .filter_map(|b| match b {
                    Block::Image { media_type, data } => Some(json!({
                        "type": "image_url",
                        "image_url": { "url": format!("data:{media_type};base64,{data}") },
                    })),
                    Block::Document { media_type, data, name } if reads_pdf => Some(json!({
                        "type": "file",
                        "file": { "filename": name, "file_data": format!("data:{media_type};base64,{data}") },
                    })),
                    _ => None,
                })
                .collect();
            match m.role {
                Role::User if !images.is_empty() => {
                    let mut parts = Vec::new();
                    if !text.trim().is_empty() {
                        parts.push(json!({ "type": "text", "text": text }));
                    }
                    parts.extend(images);
                    out.push(json!({ "role": "user", "content": parts }));
                }
                Role::User if !text.trim().is_empty() || results.is_empty() => {
                    out.push(json!({ "role": "user", "content": text }));
                }
                Role::User => {}
                Role::Assistant => {
                    let mut msg = json!({ "role": "assistant", "content": if text.is_empty() { Value::Null } else { json!(text) } });
                    if !calls.is_empty() {
                        msg["tool_calls"] = json!(calls);
                    }
                    out.push(msg);
                }
            }
        }
        out
    }
}

#[async_trait]
impl AiProvider for OpenAiCompatProvider {
    async fn transcribe(&self, wav: &[u8], language: &str) -> Result<String> {
        use base64::Engine;
        match self.kind {
            // OpenRouter: un modelo de chat que entiende audio.
            ProviderType::OpenRouter => {
                let body = json!({
                    "model": TRANSCRIBE_OPENROUTER,
                    "temperature": 0,
                    "messages": [{ "role": "user", "content": [
                        { "type": "text", "text": transcribe_prompt(language) },
                        { "type": "input_audio", "input_audio": {
                            "data": base64::engine::general_purpose::STANDARD.encode(wav), "format": "wav" } },
                    ]}],
                });
                let resp = send_checked(self.request(reqwest::Method::POST, "/chat/completions").json(&body)).await?;
                let v: Value = resp.json().await?;
                Ok(clean_transcript(v["choices"][0]["message"]["content"].as_str().unwrap_or_default()))
            }
            // OpenAI y servidores compatibles: endpoint de transcripción.
            ProviderType::OpenAI | ProviderType::Custom => {
                let model = if self.kind == ProviderType::OpenAI { TRANSCRIBE_OPENAI } else { "whisper-1" };
                let part = reqwest::multipart::Part::bytes(wav.to_vec()).file_name("dictado.wav").mime_str("audio/wav")?;
                let form = reqwest::multipart::Form::new()
                    .text("model", model)
                    .text("language", language.to_string())
                    .part("file", part);
                let resp = send_checked(self.request(reqwest::Method::POST, "/audio/transcriptions").multipart(form)).await?;
                let v: Value = resp.json().await?;
                Ok(v["text"].as_str().unwrap_or_default().trim().to_string())
            }
            ProviderType::Ollama | ProviderType::Anthropic | ProviderType::Google => {
                bail!("Este proveedor no puede transcribir audio")
            }
        }
    }

    async fn limits(&self, model: &str) -> ModelLimits {
        let entry = self.catalog_info(model).await;
        ModelLimits {
            max_output: output_limit(self.kind, model, entry.as_ref().and_then(|e| e.max_output)),
            context_length: entry.and_then(|e| e.context_length),
        }
    }

    async fn credits(&self) -> Result<Option<Credits>> {
        if self.kind != ProviderType::OpenRouter {
            return Ok(None);
        }
        let resp = send_checked(self.request(reqwest::Method::GET, "/key")).await?;
        let v: Value = resp.json().await?;
        let d = &v["data"];
        Ok(Some(Credits {
            limit: d["limit"].as_f64(),
            remaining: d["limit_remaining"].as_f64(),
            used: d["usage"].as_f64(),
            currency: "USD".into(),
        }))
    }

    async fn list_models(&self) -> Result<Vec<Model>> {
        let resp = send_checked(self.request(reqwest::Method::GET, "/models")).await?;
        let body: Value = resp.json().await?;
        let openrouter = self.kind == ProviderType::OpenRouter;
        if openrouter {
            self.catalog.store(&body);
        }
        let mut models: Vec<Model> = body["data"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| {
                        let id = m["id"].as_str()?;
                        let mut model = Model::new(id, m["name"].as_str());
                        model.context_window = m["context_length"].as_i64();
                        if openrouter {
                            let entry = catalog_entry(m);
                            model.max_output = entry.max_output.map(|n| n as i64);
                            if entry.reasoning == Some(true) {
                                model.capabilities.push("reasoning".into());
                            }
                            if entry.tools {
                                model.capabilities.push("tools".into());
                            }
                        }
                        Some(model)
                    })
                    .collect()
            })
            .unwrap_or_default();
        if self.kind == ProviderType::OpenAI {
            // La lista de OpenAI incluye embeddings, audio, imágenes… nos quedamos con los de chat.
            models.retain(|m| {
                let id = m.id.as_str();
                (id.starts_with("gpt-") || id.starts_with("o1") || id.starts_with("o3") || id.starts_with("o4") || id.starts_with("chatgpt"))
                    && !["audio", "realtime", "transcribe", "tts", "image", "search"].iter().any(|x| id.contains(x))
            });
        }
        models.sort_by(|a, b| a.id.cmp(&b.id));
        Ok(models)
    }

    async fn stream_chat(&self, request: ChatRequest, on_delta: DeltaFn<'_>) -> Result<ChatResult> {
        let mut body = json!({
            "model": request.model,
            "messages": Self::messages_json(&request, self.reads_pdf()),
            "stream": true,
        });
        if matches!(self.kind, ProviderType::OpenAI | ProviderType::OpenRouter) {
            body["stream_options"] = json!({ "include_usage": true });
        }
        if self.kind == ProviderType::OpenRouter {
            // OpenRouter informa del coste real de cada petición.
            body["usage"] = json!({ "include": true });
        }
        if self.kind == ProviderType::OpenAI {
            body["max_completion_tokens"] = json!(request.max_tokens);
        } else {
            body["max_tokens"] = json!(request.max_tokens);
        }
        let reasoning = request.thinking
            && self
                .catalog_info(&request.model)
                .await
                .and_then(|e| e.reasoning)
                .unwrap_or_else(|| openai_reasons(&request.model));
        if reasoning {
            match self.kind {
                ProviderType::OpenAI => body["reasoning_effort"] = json!("high"),
                ProviderType::OpenRouter => body["reasoning"] = json!({ "effort": "high" }),
                _ => {}
            }
        }
        if let Some(t) = request.temperature.filter(|_| !reasoning) {
            body["temperature"] = json!(t);
        }
        if !request.tools.is_empty() {
            body["tools"] = json!(request
                .tools
                .iter()
                .map(|t| json!({
                    "type": "function",
                    "function": { "name": t.name, "description": t.description, "parameters": t.input_schema },
                }))
                .collect::<Vec<_>>());
        }

        let send = |body: &Value| send_checked(self.request(reqwest::Method::POST, "/chat/completions").json(body));
        let resp = match send(&body).await {
            // OpenRouter reserva saldo para toda la salida pedida: con poco saldo, se pide la de siempre.
            Err(e) if low_balance(self.kind, request.max_tokens, &e.to_string()) => {
                tracing::info!("Saldo insuficiente para la salida pedida: se reintenta con {DEFAULT_MAX_OUTPUT}");
                body["max_tokens"] = json!(DEFAULT_MAX_OUTPUT);
                send(&body).await?
            }
            other => other?,
        };
        let limits = RateLimits::from_headers(resp.headers());

        let mut result = ChatResult { limits, ..Default::default() };
        // Llamadas a herramientas por índice: (id, nombre, argumentos parciales)
        let mut calls: Vec<(String, String, String)> = Vec::new();
        let mut finish_reason: Option<String> = None;
        let mut done = false;
        read_sse(resp, |_event, data| {
            if data.trim() == "[DONE]" {
                done = true;
                return Ok(false);
            }
            let v: Value = match serde_json::from_str(data) {
                Ok(v) => v,
                Err(_) => return Ok(true),
            };
            if let Some(msg) = v.pointer("/error/message").and_then(Value::as_str) {
                bail!("{msg}");
            }
            if let Some(reason) = v.pointer("/choices/0/finish_reason").and_then(Value::as_str) {
                finish_reason = Some(reason.to_string());
            }
            // Razonamiento visible: OpenRouter (`reasoning`), DeepSeek/vLLM/Ollama (`reasoning_content`).
            let delta = v.pointer("/choices/0/delta");
            if let Some(text) = delta
                .and_then(|d| d.get("reasoning").or_else(|| d.get("reasoning_content")))
                .and_then(Value::as_str)
                .filter(|t| !t.is_empty())
            {
                if result.thinking.is_empty() {
                    result.thinking.push(ThinkingBlock::default());
                }
                result.thinking[0].text.push_str(text);
                on_delta(Delta::Thinking(text));
            }
            if let Some(text) = v.pointer("/choices/0/delta/content").and_then(Value::as_str) {
                if !text.is_empty() {
                    result.content.push_str(text);
                    on_delta(Delta::Text(text));
                }
            }
            if let Some(deltas) = v.pointer("/choices/0/delta/tool_calls").and_then(Value::as_array) {
                for d in deltas {
                    let idx = d["index"].as_u64().unwrap_or(calls.len() as u64) as usize;
                    while calls.len() <= idx {
                        calls.push(Default::default());
                    }
                    let c = &mut calls[idx];
                    let unnamed = c.1.is_empty();
                    if let Some(id) = d["id"].as_str() {
                        c.0 = id.to_string();
                    }
                    if let Some(name) = d.pointer("/function/name").and_then(Value::as_str) {
                        c.1.push_str(name);
                    }
                    if let Some(args) = d.pointer("/function/arguments").and_then(Value::as_str) {
                        c.2.push_str(args);
                    }
                    if !c.1.is_empty() {
                        if unnamed {
                            on_delta(Delta::ToolInput { index: idx, name: &c.1, args: "" });
                        }
                        if !c.2.is_empty() {
                            on_delta(Delta::ToolInput { index: idx, name: &c.1, args: &c.2 });
                        }
                    }
                }
            }
            if let Some(u) = v.get("usage").filter(|u| u.is_object()) {
                let input = u["prompt_tokens"].as_u64().unwrap_or(0);
                let output = u["completion_tokens"].as_u64().unwrap_or(0);
                result.usage = Some(TokenUsage {
                    input,
                    output,
                    total: input + output,
                    // prompt_tokens ya incluye los servidos desde la caché.
                    cache_read: u.pointer("/prompt_tokens_details/cached_tokens").and_then(Value::as_u64).unwrap_or(0),
                    cost: u["cost"].as_f64(),
                    ..Default::default()
                });
            }
            Ok(true)
        })
        .await?;

        let reason = finish_reason.as_deref();
        result.stop = stop_kind(reason == Some("length"), done || reason.is_some_and(|r| r != "error"));
        for (id, name, args) in calls.into_iter().filter(|c| !c.1.is_empty()) {
            let id = if id.is_empty() { format!("call_{}", uuid::Uuid::new_v4().simple()) } else { id };
            let (input, valid) = parse_args(&args);
            // Sin argumentos y con la respuesta cortada no se sabe si faltaban: no se ejecuta.
            if !valid || (args.trim().is_empty() && result.stop != StopKind::Normal) {
                result.invalid_calls.push(id.clone());
            }
            result.tool_calls.push(ToolCall { id, name, input, extra: None });
        }
        tracing::info!("Fin de la respuesta ({}, {:?})", reason.unwrap_or("sin motivo"), result.stop);
        Ok(result)
    }
}

// ---------------------------------------------------------------------------
// Google Gemini
// ---------------------------------------------------------------------------

pub struct GoogleProvider {
    client: Client,
    base_url: String,
    api_key: String,
}

impl GoogleProvider {
    fn content_json(m: &ChatMessage) -> Value {
        let parts: Vec<Value> = m
            .blocks
            .iter()
            .filter_map(|b| match b {
                Block::Text(t) if t.trim().is_empty() => None,
                Block::Text(t) => Some(json!({ "text": t })),
                Block::Image { media_type, data } | Block::Document { media_type, data, .. } => {
                    Some(json!({ "inline_data": { "mime_type": media_type, "data": data } }))
                }
                Block::ToolUse(c) => {
                    let mut part = json!({ "functionCall": { "name": c.name, "args": c.input } });
                    if let Some(sig) = c.extra.as_ref().and_then(|e| e.get("thoughtSignature")) {
                        part["thoughtSignature"] = sig.clone();
                    }
                    Some(part)
                }
                Block::Thinking(_) => None,
                Block::ToolResult(r) => Some(json!({
                    "functionResponse": {
                        "name": r.name,
                        "response": if r.is_error { json!({ "error": r.content }) } else { json!({ "content": r.content }) },
                    }
                })),
            })
            .collect();
        json!({ "role": if m.role == Role::User { "user" } else { "model" }, "parts": parts })
    }
}

#[async_trait]
impl AiProvider for GoogleProvider {
    async fn limits(&self, model: &str) -> ModelLimits {
        ModelLimits { max_output: output_limit(ProviderType::Google, model, None), context_length: None }
    }

    async fn transcribe(&self, wav: &[u8], language: &str) -> Result<String> {
        use base64::Engine;
        let url = format!("{}/models/{}:generateContent", self.base_url, TRANSCRIBE_GEMINI);
        let body = json!({
            "contents": [{ "role": "user", "parts": [
                { "inline_data": { "mime_type": "audio/wav", "data": base64::engine::general_purpose::STANDARD.encode(wav) } },
                { "text": transcribe_prompt(language) },
            ]}],
            "generationConfig": { "temperature": 0 },
        });
        let resp = send_checked(self.client.post(url).header("x-goog-api-key", &self.api_key).json(&body)).await?;
        let v: Value = resp.json().await?;
        let text: String = v["candidates"][0]["content"]["parts"]
            .as_array()
            .map(|parts| parts.iter().filter_map(|p| p["text"].as_str()).collect())
            .unwrap_or_default();
        Ok(clean_transcript(&text))
    }

    async fn list_models(&self) -> Result<Vec<Model>> {
        let url = format!("{}/models?pageSize=1000", self.base_url);
        let resp = send_checked(self.client.get(url).header("x-goog-api-key", &self.api_key)).await?;
        let body: Value = resp.json().await?;
        let models = body["models"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter(|m| {
                        m["supportedGenerationMethods"]
                            .as_array()
                            .map(|a| a.iter().any(|x| x == "generateContent"))
                            .unwrap_or(false)
                    })
                    .filter_map(|m| {
                        let id = m["name"].as_str()?.trim_start_matches("models/");
                        let mut model = Model::new(id, m["displayName"].as_str());
                        model.context_window = m["inputTokenLimit"].as_i64();
                        model.max_output = m["outputTokenLimit"].as_i64();
                        Some(model)
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(models)
    }

    async fn stream_chat(&self, request: ChatRequest, on_delta: DeltaFn<'_>) -> Result<ChatResult> {
        let contents: Vec<Value> = request.messages.iter().map(Self::content_json).collect();
        let mut body = json!({
            "contents": contents,
            "generationConfig": { "maxOutputTokens": request.max_tokens },
        });
        if let Some(system) = &request.system {
            body["systemInstruction"] = json!({ "parts": [{ "text": system }] });
        }
        if let Some(t) = request.temperature {
            body["generationConfig"]["temperature"] = json!(t);
        }
        if request.thinking {
            let id = request.model.as_str();
            if id.contains("gemini-2.5") {
                body["generationConfig"]["thinkingConfig"] = json!({ "includeThoughts": true, "thinkingBudget": -1 });
            } else if id.contains("gemini-3") {
                body["generationConfig"]["thinkingConfig"] = json!({ "includeThoughts": true, "thinkingLevel": "high" });
            }
        }
        if !request.tools.is_empty() {
            body["tools"] = json!([{
                "functionDeclarations": request.tools.iter().map(|t| json!({
                    "name": t.name,
                    "description": t.description,
                    "parametersJsonSchema": t.input_schema,
                })).collect::<Vec<_>>()
            }]);
        }

        let url = format!("{}/models/{}:streamGenerateContent?alt=sse", self.base_url, request.model);
        let resp = send_checked(self.client.post(url).header("x-goog-api-key", &self.api_key).json(&body)).await?;
        let limits = RateLimits::from_headers(resp.headers());

        let mut result = ChatResult { limits, ..Default::default() };
        let mut finish_reason: Option<String> = None;
        read_sse(resp, |_event, data| {
            let v: Value = match serde_json::from_str(data) {
                Ok(v) => v,
                Err(_) => return Ok(true),
            };
            if let Some(msg) = v.pointer("/error/message").and_then(Value::as_str) {
                bail!("Google: {msg}");
            }
            if let Some(parts) = v.pointer("/candidates/0/content/parts").and_then(Value::as_array) {
                for part in parts {
                    if let Some(fc) = part.get("functionCall") {
                        result.tool_calls.push(ToolCall {
                            id: fc["id"]
                                .as_str()
                                .map(str::to_string)
                                .unwrap_or_else(|| format!("call_{}", uuid::Uuid::new_v4().simple())),
                            name: fc["name"].as_str().unwrap_or_default().to_string(),
                            input: fc.get("args").cloned().unwrap_or(json!({})),
                            extra: part.get("thoughtSignature").map(|s| json!({ "thoughtSignature": s })),
                        });
                        continue;
                    }
                    // Las "thought" parts son el resumen del razonamiento (solo con includeThoughts).
                    if part["thought"].as_bool() == Some(true) {
                        if let Some(text) = part["text"].as_str().filter(|t| !t.is_empty()) {
                            if result.thinking.is_empty() {
                                result.thinking.push(ThinkingBlock::default());
                            }
                            result.thinking[0].text.push_str(text);
                            on_delta(Delta::Thinking(text));
                        }
                        continue;
                    }
                    if let Some(text) = part["text"].as_str() {
                        result.content.push_str(text);
                        on_delta(Delta::Text(text));
                    }
                }
            }
            if let Some(reason) = v.pointer("/candidates/0/finishReason").and_then(Value::as_str) {
                finish_reason = Some(reason.to_string());
            }
            if let Some(u) = v.get("usageMetadata") {
                let input = u["promptTokenCount"].as_u64().unwrap_or(0);
                // El razonamiento (thoughts) se cobra como salida.
                let output = u["candidatesTokenCount"].as_u64().unwrap_or(0) + u["thoughtsTokenCount"].as_u64().unwrap_or(0);
                result.usage = Some(TokenUsage {
                    input,
                    output,
                    total: input + output,
                    cache_read: u["cachedContentTokenCount"].as_u64().unwrap_or(0),
                    ..Default::default()
                });
            }
            Ok(true)
        })
        .await?;
        let reason = finish_reason.as_deref();
        result.stop = stop_kind(reason == Some("MAX_TOKENS"), reason.is_some());
        tracing::info!("Google: fin de la respuesta ({}, {:?})", reason.unwrap_or("sin motivo"), result.stop);
        Ok(result)
    }
}


// ---------------------------------------------------------------------------
// Gestor de proveedores
// ---------------------------------------------------------------------------

pub struct ProviderManager {
    pool: SqlitePool,
    keyring: Arc<KeyringManager>,
    http_client: Client,
    cache: RwLock<HashMap<String, Arc<dyn AiProvider>>>,
    catalog: Arc<Catalog>,
}

fn row_to_provider(row: &sqlx::sqlite::SqliteRow) -> Result<Provider> {
    let type_str: String = row.try_get("type")?;
    Ok(Provider {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        r#type: ProviderType::parse(&type_str)?,
        base_url: row.try_get("base_url")?,
        default_model_id: row.try_get("default_model_id")?,
        enabled: row.try_get::<Option<i64>, _>("enabled")?.unwrap_or(1) != 0,
        config_json: row.try_get("config_json")?,
        created_at: row.try_get::<Option<i64>, _>("created_at")?.unwrap_or(0) * 1000,
        updated_at: row.try_get::<Option<i64>, _>("updated_at")?.unwrap_or(0) * 1000,
    })
}

const PROVIDER_COLUMNS: &str =
    "id, name, type, base_url, default_model_id, enabled, config_json, created_at, updated_at";

impl ProviderManager {
    pub fn new(pool: SqlitePool, keyring: Arc<KeyringManager>) -> Self {
        let http_client = Client::builder()
            .connect_timeout(std::time::Duration::from_secs(15))
            .build()
            .expect("cliente HTTP");
        Self { pool, keyring, http_client, cache: RwLock::new(HashMap::new()), catalog: Default::default() }
    }

    /// Construye un proveedor a partir de su configuración (sin guardarlo).
    pub fn build(&self, kind: ProviderType, api_key: Option<String>, base_url: Option<&str>) -> Result<Arc<dyn AiProvider>> {
        let base_url = base_url
            .map(trim_url)
            .filter(|u| !u.is_empty())
            .unwrap_or_else(|| kind.default_base_url().to_string());
        if base_url.is_empty() {
            bail!("Este proveedor necesita una Base URL");
        }
        // Ollama expone su API compatible con OpenAI bajo /v1.
        let base_url = if kind == ProviderType::Ollama && !base_url.ends_with("/v1") {
            format!("{base_url}/v1")
        } else {
            base_url
        };
        let api_key = api_key.filter(|k| !k.trim().is_empty());
        if kind.requires_api_key() && api_key.is_none() {
            bail!("Falta la API key");
        }
        let client = self.http_client.clone();
        Ok(match kind {
            ProviderType::Anthropic => Arc::new(AnthropicProvider { client, base_url, api_key: api_key.unwrap() }),
            ProviderType::Google => Arc::new(GoogleProvider { client, base_url, api_key: api_key.unwrap() }),
            ProviderType::OpenAI | ProviderType::OpenRouter | ProviderType::Ollama | ProviderType::Custom => {
                Arc::new(OpenAiCompatProvider { client, base_url, api_key, kind, catalog: self.catalog.clone() })
            }
        })
    }

    pub async fn load_all(&self) -> Result<Vec<Provider>> {
        let rows = sqlx::query(&format!("SELECT {PROVIDER_COLUMNS} FROM providers ORDER BY created_at"))
            .fetch_all(&self.pool)
            .await?;
        rows.iter().map(row_to_provider).collect()
    }

    pub async fn get_db(&self, id: &str) -> Result<Provider> {
        let row = sqlx::query(&format!("SELECT {PROVIDER_COLUMNS} FROM providers WHERE id = ?"))
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| anyhow!("Proveedor no encontrado"))?;
        row_to_provider(&row)
    }

    /// Devuelve el proveedor listo para usar, creándolo desde la base de datos si hace falta.
    pub async fn get_provider(&self, id: &str) -> Result<Arc<dyn AiProvider>> {
        if let Some(p) = self.cache.read().get(id) {
            return Ok(p.clone());
        }
        let provider = self.get_db(id).await?;
        if !provider.enabled {
            bail!("El proveedor «{}» está desactivado", provider.name);
        }
        let api_key = self.keyring.get(id).await?;
        let ai = self.build(provider.r#type, api_key, provider.base_url.as_deref())?;
        self.cache.write().insert(id.to_string(), ai.clone());
        Ok(ai)
    }

    pub async fn add(&self, new: NewProvider) -> Result<Provider> {
        // Validar que la configuración sirve antes de guardar nada.
        self.build(new.r#type, new.api_key.clone(), new.base_url.as_deref())?;

        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().timestamp();
        if let Some(key) = new.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
            self.keyring.store(&id, key).await?;
        }
        let base_url = new.base_url.as_deref().map(trim_url).filter(|u| !u.is_empty());

        sqlx::query(
            "INSERT INTO providers (id, name, type, base_url, default_model_id, enabled, config_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)",
        )
        .bind(&id)
        .bind(&new.name)
        .bind(new.r#type.as_str())
        .bind(&base_url)
        .bind(&new.default_model_id)
        .bind(&new.config_json)
        .bind(now)
        .bind(now)
        .execute(&self.pool)
        .await?;

        self.get_db(&id).await
    }

    pub async fn update(&self, id: &str, updates: ProviderUpdate) -> Result<Provider> {
        let mut provider = self.get_db(id).await?;

        if let Some(key) = updates.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
            self.keyring.store(id, key).await?;
        }
        if let Some(name) = updates.name {
            provider.name = name;
        }
        if let Some(base_url) = updates.base_url {
            let url = trim_url(&base_url);
            provider.base_url = if url.is_empty() { None } else { Some(url) };
        }
        if let Some(model) = updates.default_model_id {
            provider.default_model_id = Some(model);
        }
        if let Some(enabled) = updates.enabled {
            provider.enabled = enabled;
        }
        if let Some(cfg) = updates.config_json {
            provider.config_json = Some(cfg);
        }

        sqlx::query(
            "UPDATE providers SET name = ?, base_url = ?, default_model_id = ?, enabled = ?, config_json = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(&provider.name)
        .bind(&provider.base_url)
        .bind(&provider.default_model_id)
        .bind(provider.enabled as i64)
        .bind(&provider.config_json)
        .bind(chrono::Utc::now().timestamp())
        .bind(id)
        .execute(&self.pool)
        .await?;

        self.cache.write().remove(id);
        self.get_db(id).await
    }

    pub async fn delete(&self, id: &str) -> Result<()> {
        self.cache.write().remove(id);
        self.keyring.delete(id).await?;
        sqlx::query("DELETE FROM providers WHERE id = ?").bind(id).execute(&self.pool).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sse_blocks() {
        let (event, data) = parse_sse_block("event: content_block_delta\ndata: {\"a\":1}\n\n").unwrap();
        assert_eq!(event.as_deref(), Some("content_block_delta"));
        assert_eq!(data, "{\"a\":1}");
        assert!(parse_sse_block(": ping\n\n").is_none());
    }

    /// Servidor HTTP mínimo que responde siempre con `body` como SSE.
    async fn mock_sse_server(body: &'static str) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 65536];
            let _ = sock.read(&mut buf).await;
            let head = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";
            sock.write_all(head.as_bytes()).await.unwrap();
            // Enviar en trozos pequeños para probar el búfer de SSE.
            for chunk in body.as_bytes().chunks(7) {
                sock.write_all(chunk).await.unwrap();
            }
        });
        format!("http://{addr}")
    }

    fn manager() -> ProviderManager {
        let pool = sqlx::sqlite::SqlitePoolOptions::new().connect_lazy("sqlite::memory:").unwrap();
        let secrets = std::env::temp_dir().join(format!("kairos-test-secrets-{}.json", std::process::id()));
        ProviderManager::new(pool, Arc::new(KeyringManager::new(secrets)))
    }

    fn request() -> ChatRequest {
        ChatRequest {
            model: "m".into(),
            system: Some("sé breve".into()),
            messages: vec![ChatMessage::text(Role::User, "hola")],
            max_tokens: 100,
            temperature: None,
            tools: vec![],
            thinking: false,
        }
    }

    #[tokio::test]
    async fn anthropic_streaming() {
        let url = mock_sse_server(concat!(
            "event: message_start\r\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":12}}}\r\n\r\n",
            "event: ping\ndata: {\"type\":\"ping\"}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"¡Hola\"}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\" mundo!\"}}\n\n",
            "event: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":5}}\n\n",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        ))
        .await;
        let p = manager().build(ProviderType::Anthropic, Some("k".into()), Some(&url)).unwrap();
        let mut chunks = Vec::new();
        let r = p.stream_chat(request(), &mut |d| if let Delta::Text(t) = d { chunks.push(t.to_string()) }).await.unwrap();
        assert_eq!(r.content, "¡Hola mundo!");
        assert_eq!(chunks.len(), 2);
        let u = r.usage.unwrap();
        assert_eq!((u.input, u.output, u.total), (12, 5, 17));
    }

    #[tokio::test]
    async fn openai_compatible_streaming() {
        let url = mock_sse_server(concat!(
            "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"Hola\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\" 👋\"}}]}\n\n",
            "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":2}}\n\n",
            "data: [DONE]\n\n",
        ))
        .await;
        let p = manager().build(ProviderType::Custom, None, Some(&url)).unwrap();
        let r = p.stream_chat(request(), &mut |_| {}).await.unwrap();
        assert_eq!(r.content, "Hola 👋");
        assert_eq!(r.usage.unwrap().total, 5);
    }

    #[tokio::test]
    async fn google_streaming() {
        let url = mock_sse_server(concat!(
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Hola\"}]}}]}\r\n\r\n",
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\" Gemini\"}]}}],\"usageMetadata\":{\"promptTokenCount\":4,\"candidatesTokenCount\":2,\"totalTokenCount\":6}}\r\n\r\n",
        ))
        .await;
        let p = manager().build(ProviderType::Google, Some("k".into()), Some(&url)).unwrap();
        let r = p.stream_chat(request(), &mut |_| {}).await.unwrap();
        assert_eq!(r.content, "Hola Gemini");
        assert_eq!(r.usage.unwrap().total, 6);
    }

    #[tokio::test]
    async fn anthropic_tool_calls() {
        let url = mock_sse_server(concat!(
            "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Busco.\"}}\n\n",
            "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n",
            "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_1\",\"name\":\"web_search\",\"input\":{}}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"query\\\": \\\"cli\"}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"ma\\\"}\"}}\n\n",
            "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":1}\n\n",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        ))
        .await;
        let p = manager().build(ProviderType::Anthropic, Some("k".into()), Some(&url)).unwrap();
        let r = p.stream_chat(request(), &mut |_| {}).await.unwrap();
        assert_eq!(r.content, "Busco.");
        assert_eq!(r.tool_calls.len(), 1);
        assert_eq!(r.tool_calls[0].id, "toolu_1");
        assert_eq!(r.tool_calls[0].input["query"], "clima");
    }

    /// Como mock_sse_server, pero devuelve también el cuerpo de la petición recibida.
    async fn mock_sse_capture(body: &'static str) -> (String, tokio::sync::oneshot::Receiver<String>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (tx, rx) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut req = Vec::new();
            let mut buf = vec![0u8; 65536];
            loop {
                let n = sock.read(&mut buf).await.unwrap();
                req.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&req).to_string();
                if let Some(i) = text.find("\r\n\r\n") {
                    let len = text[..i]
                        .lines()
                        .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                        .unwrap_or(0);
                    if req.len() >= i + 4 + len {
                        let _ = tx.send(text[i + 4..].to_string());
                        break;
                    }
                }
                if n == 0 {
                    break;
                }
            }
            let head = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";
            sock.write_all(head.as_bytes()).await.unwrap();
            sock.write_all(body.as_bytes()).await.unwrap();
        });
        (format!("http://{addr}"), rx)
    }

    #[tokio::test]
    async fn anthropic_prompt_cache() {
        let (url, body_rx) = mock_sse_capture(concat!(
            "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":20,\"cache_read_input_tokens\":3000,\"cache_creation_input_tokens\":500}}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"ok\"}}\n\n",
            "event: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":7}}\n\n",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        ))
        .await;
        let p = manager().build(ProviderType::Anthropic, Some("k".into()), Some(&url)).unwrap();
        let mut req = request();
        req.system = Some("Eres Kairos".into());
        req.tools = vec![ToolSpec { name: "a".into(), description: "d".into(), input_schema: json!({"type": "object"}) }];
        let r = p.stream_chat(req, &mut |_| {}).await.unwrap();
        let u = r.usage.unwrap();
        assert_eq!((u.input, u.cache_read, u.cache_write, u.output), (3520, 3000, 500, 7));

        let sent: Value = serde_json::from_str(&body_rx.await.unwrap()).unwrap();
        assert_eq!(sent["system"][0]["cache_control"]["type"], "ephemeral");
        assert_eq!(sent["tools"][0]["cache_control"]["type"], "ephemeral");
        let last = sent["messages"].as_array().unwrap().last().unwrap()["content"].as_array().unwrap().last().unwrap().clone();
        assert_eq!(last["cache_control"]["type"], "ephemeral");
    }

    #[tokio::test]
    async fn openai_tool_calls() {
        let url = mock_sse_server(concat!(
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_a\",\"type\":\"function\",\"function\":{\"name\":\"read_file\",\"arguments\":\"\"}}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"{\\\"path\\\":\"}}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\\\"/tmp/a\\\"}\"}},{\"index\":1,\"id\":\"call_b\",\"function\":{\"name\":\"web_search\",\"arguments\":\"{}\"}}]}}]}\n\n",
            "data: [DONE]\n\n",
        ))
        .await;
        let p = manager().build(ProviderType::Custom, None, Some(&url)).unwrap();
        let r = p.stream_chat(request(), &mut |_| {}).await.unwrap();
        assert_eq!(r.tool_calls.len(), 2);
        assert_eq!(r.tool_calls[0].input["path"], "/tmp/a");
        assert_eq!(r.tool_calls[1].name, "web_search");
    }

    /// Custom y Ollama aceptan API key opcional: si la hay, se envía como Bearer; si no, no.
    #[tokio::test]
    async fn custom_sends_optional_api_key() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        async fn headers_for(key: Option<&str>, kind: ProviderType) -> String {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let (tx, rx) = tokio::sync::oneshot::channel();
            tokio::spawn(async move {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 65536];
                let n = sock.read(&mut buf).await.unwrap();
                let _ = tx.send(String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase());
                let body = "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: [DONE]\n\n";
                let resp = format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\n\r\n{}", body.len(), body);
                let _ = sock.write_all(resp.as_bytes()).await;
            });
            let p = manager().build(kind, key.map(Into::into), Some(&url)).unwrap();
            let _ = p.stream_chat(request(), &mut |_| {}).await;
            rx.await.unwrap()
        }
        assert!(headers_for(Some("sk-local"), ProviderType::Custom).await.contains("authorization: bearer sk-local"));
        assert!(!headers_for(None, ProviderType::Custom).await.contains("authorization:"));
        assert!(headers_for(Some("k2"), ProviderType::Ollama).await.contains("authorization: bearer k2"));
    }

    #[test]
    fn image_formats() {
        let m = ChatMessage {
            role: Role::User,
            blocks: vec![Block::Text("mira".into()), Block::Image { media_type: "image/png".into(), data: "AAA".into() }],
        };
        let a = AnthropicProvider::message_json(&m);
        assert_eq!(a["content"][1]["source"]["media_type"], "image/png");
        assert_eq!(a["content"][1]["source"]["data"], "AAA");
        let req = ChatRequest { messages: vec![m.clone()], ..request() };
        let o = OpenAiCompatProvider::messages_json(&req, true);
        let user = o.iter().find(|v| v["role"] == "user").unwrap();
        assert_eq!(user["content"][0]["text"], "mira");
        assert_eq!(user["content"][1]["image_url"]["url"], "data:image/png;base64,AAA");
        let g = GoogleProvider::content_json(&m);
        assert_eq!(g["parts"][1]["inline_data"]["mime_type"], "image/png");
    }

    #[tokio::test]
    async fn transcribe_requests() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        /// Servidor de una petición: devuelve lo recibido (cabeceras + cuerpo) y responde con `body` JSON.
        async fn serve(body: &'static str) -> (String, tokio::sync::oneshot::Receiver<String>) {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let (tx, rx) = tokio::sync::oneshot::channel();
            tokio::spawn(async move {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut got = Vec::new();
                let mut buf = vec![0u8; 65536];
                // Lee hasta tener la petición completa (cabeceras + content-length).
                loop {
                    let n = sock.read(&mut buf).await.unwrap();
                    got.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&got).to_string();
                    if let Some(end) = text.find("\r\n\r\n") {
                        let len = text.to_ascii_lowercase().split("content-length:").nth(1)
                            .and_then(|r| r.trim_start().split("\r\n").next()?.trim().parse::<usize>().ok()).unwrap_or(0);
                        if got.len() >= end + 4 + len { break; }
                    }
                    if n == 0 { break; }
                }
                let _ = tx.send(String::from_utf8_lossy(&got).to_string());
                let resp = format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{}", body.len(), body);
                let _ = sock.write_all(resp.as_bytes()).await;
            });
            (url, rx)
        }
        let wav = b"RIFF0000WAVEfmt fake-audio".to_vec();

        // OpenAI: multipart a /audio/transcriptions.
        let (url, rx) = serve(r#"{"text":" hola mundo "}"#).await;
        let p = manager().build(ProviderType::OpenAI, Some("k".into()), Some(&url)).unwrap();
        assert_eq!(p.transcribe(&wav, "es").await.unwrap(), "hola mundo");
        let req = rx.await.unwrap();
        assert!(req.starts_with("POST /audio/transcriptions"));
        assert!(req.contains("multipart/form-data") && req.contains("fake-audio") && req.contains("gpt-4o-mini-transcribe"));

        // Gemini: audio en línea + instrucción, respuesta del modelo limpia.
        let (url, rx) = serve(r#"{"candidates":[{"content":{"parts":[{"text":"«hola desde gemini»\n"}]}}]}"#).await;
        let p = manager().build(ProviderType::Google, Some("k".into()), Some(&url)).unwrap();
        assert_eq!(p.transcribe(&wav, "es").await.unwrap(), "hola desde gemini");
        let req = rx.await.unwrap();
        assert!(req.contains(":generateContent") && req.contains("audio/wav") && req.contains("Transcribe"));

        // OpenRouter: chat con input_audio.
        let (url, rx) = serve(r#"{"choices":[{"message":{"content":"hola router"}}]}"#).await;
        let p = manager().build(ProviderType::OpenRouter, Some("k".into()), Some(&url)).unwrap();
        assert_eq!(p.transcribe(&wav, "es").await.unwrap(), "hola router");
        assert!(rx.await.unwrap().contains("input_audio"));

        // Anthropic no transcribe.
        let p = manager().build(ProviderType::Anthropic, Some("k".into()), None).unwrap();
        assert!(p.transcribe(&wav, "es").await.is_err());
        assert!(!can_transcribe(ProviderType::Anthropic) && can_transcribe(ProviderType::Google));
    }

    #[tokio::test]
    async fn google_tool_calls() {
        let url = mock_sse_server(concat!(
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"functionCall\":{\"name\":\"run_command\",\"args\":{\"command\":\"ls\"}},\"thoughtSignature\":\"sig\"}]}}]}\r\n\r\n",
        ))
        .await;
        let p = manager().build(ProviderType::Google, Some("k".into()), Some(&url)).unwrap();
        let r = p.stream_chat(request(), &mut |_| {}).await.unwrap();
        assert_eq!(r.tool_calls[0].name, "run_command");
        assert_eq!(r.tool_calls[0].input["command"], "ls");
        // La firma se devuelve tal cual en el siguiente turno.
        let msg = ChatMessage { role: Role::Assistant, blocks: vec![Block::ToolUse(r.tool_calls[0].clone())] };
        assert_eq!(GoogleProvider::content_json(&msg)["parts"][0]["thoughtSignature"], "sig");
    }

    #[test]
    fn claude_thinking_by_version() {
        assert_eq!(claude_version("claude-opus-4-5-20251101"), Some((4, 5)));
        assert_eq!(claude_version("claude-sonnet-4-20250514"), Some((4, 0)));
        assert_eq!(claude_version("anthropic/claude-opus-5-5"), Some((5, 5)));
        assert_eq!(anthropic_thinking("claude-opus-5-5"), AnthropicThinking::Adaptive);
        assert_eq!(anthropic_thinking("claude-opus-4-6"), AnthropicThinking::Adaptive);
        assert_eq!(anthropic_thinking("claude-haiku-4-5"), AnthropicThinking::Budget);
        assert_eq!(anthropic_thinking("claude-3-7-sonnet-latest"), AnthropicThinking::Budget);
        assert_eq!(anthropic_thinking("claude-3-5-haiku-latest"), AnthropicThinking::None);
        assert_eq!(anthropic_thinking("claude-fable-5-2"), AnthropicThinking::Adaptive);
        assert!(anthropic_no_sampling("claude-opus-4-7") && !anthropic_no_sampling("claude-sonnet-4-6"));
    }

    #[tokio::test]
    async fn anthropic_thinking_request_and_stream() {
        let (url, body) = mock_sse_capture(concat!(
            "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":3}}}\n\n",
            "data: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"thinking\",\"thinking\":\"\"}}\n\n",
            "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"Pienso\"}}\n\n",
            "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"signature_delta\",\"signature\":\"SIG\"}}\n\n",
            "data: {\"type\":\"content_block_stop\",\"index\":0}\n\n",
            "data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hecho\"}}\n\n",
            "data: {\"type\":\"message_stop\"}\n\n",
        ))
        .await;
        let p = manager().build(ProviderType::Anthropic, Some("k".into()), Some(&url)).unwrap();
        let req = ChatRequest { model: "claude-opus-4-7".into(), thinking: true, temperature: Some(0.5), ..request() };
        let mut thought = String::new();
        let r = p.stream_chat(req, &mut |d| if let Delta::Thinking(t) = d { thought.push_str(t) }).await.unwrap();
        let sent: Value = serde_json::from_str(&body.await.unwrap()).unwrap();
        assert_eq!(sent["thinking"]["type"], "adaptive");
        assert!(sent.get("temperature").is_none());
        assert_eq!(thought, "Pienso");
        assert_eq!(r.content, "Hecho");
        assert_eq!(r.thinking, vec![ThinkingBlock { text: "Pienso".into(), signature: Some("SIG".into()), redacted: None }]);
        // Al reenviarlo, el bloque firmado va antes del texto.
        let m = ChatMessage { role: Role::Assistant, blocks: vec![Block::Thinking(r.thinking[0].clone()), Block::Text("Hecho".into())] };
        let a = AnthropicProvider::message_json(&m);
        assert_eq!(a["content"][0]["type"], "thinking");
        assert_eq!(a["content"][0]["signature"], "SIG");
    }

    #[test]
    fn document_formats() {
        let m = ChatMessage {
            role: Role::User,
            blocks: vec![Block::Text("resume".into()), Block::Document { media_type: "application/pdf".into(), data: "AAA".into(), name: "a.pdf".into() }],
        };
        let a = AnthropicProvider::message_json(&m);
        assert_eq!(a["content"][1]["type"], "document");
        let req = ChatRequest { messages: vec![m.clone()], ..request() };
        let o = OpenAiCompatProvider::messages_json(&req, true);
        let user = o.iter().find(|v| v["role"] == "user").unwrap();
        assert_eq!(user["content"][1]["type"], "file");
        // Sin soporte de PDF: va como texto, avisando de que no se pudo leer.
        let o = OpenAiCompatProvider::messages_json(&req, false);
        let user = o.iter().find(|v| v["role"] == "user").unwrap();
        assert!(user["content"].as_str().unwrap().contains("a.pdf"));
        let g = GoogleProvider::content_json(&m);
        assert_eq!(g["parts"][1]["inline_data"]["mime_type"], "application/pdf");
    }

    #[test]
    fn tool_history_formats() {
        let call = ToolCall { id: "c1".into(), name: "t".into(), input: json!({"a": 1}), extra: None };
        let result = ToolResult { tool_call_id: "c1".into(), name: "t".into(), content: "ok".into(), is_error: false, change: None };
        let mut req = request();
        req.messages.push(ChatMessage { role: Role::Assistant, blocks: vec![Block::Text("voy".into()), Block::ToolUse(call)] });
        req.messages.push(ChatMessage { role: Role::User, blocks: vec![Block::ToolResult(result)] });

        let oa = OpenAiCompatProvider::messages_json(&req, true);
        let roles: Vec<&str> = oa.iter().map(|m| m["role"].as_str().unwrap()).collect();
        assert_eq!(roles, vec!["system", "user", "assistant", "tool"]);
        assert_eq!(oa[2]["tool_calls"][0]["function"]["arguments"], "{\"a\":1}");
        assert_eq!(oa[3]["tool_call_id"], "c1");

        let an = AnthropicProvider::message_json(&req.messages[2]);
        assert_eq!(an["content"][0]["type"], "tool_result");
        assert_eq!(an["content"][0]["tool_use_id"], "c1");
    }

    #[tokio::test]
    async fn requires_key_and_url() {
        let m = manager();
        assert!(m.build(ProviderType::Anthropic, None, None).is_err());
        assert!(m.build(ProviderType::Custom, None, None).is_err());
        assert!(m.build(ProviderType::Ollama, None, None).is_ok());
    }

    #[test]
    fn reads_rate_limit_headers() {
        use reqwest::header::{HeaderMap, HeaderValue};
        let mut h = HeaderMap::new();
        h.insert("anthropic-ratelimit-tokens-limit", HeaderValue::from_static("80000"));
        h.insert("anthropic-ratelimit-tokens-remaining", HeaderValue::from_static("61500"));
        h.insert("anthropic-ratelimit-tokens-reset", HeaderValue::from_static("2026-12-16T14:00:00Z"));
        h.insert("anthropic-ratelimit-requests-remaining", HeaderValue::from_static("49"));
        let l = RateLimits::from_headers(&h).unwrap();
        assert_eq!(l.tokens.as_ref().unwrap().remaining, Some(61500));
        assert_eq!(l.requests.unwrap().remaining, Some(49));

        let mut h = HeaderMap::new();
        h.insert("x-ratelimit-limit-tokens", HeaderValue::from_static("30000"));
        h.insert("x-ratelimit-remaining-tokens", HeaderValue::from_static("29000"));
        h.insert("x-ratelimit-reset-tokens", HeaderValue::from_static("2s"));
        let l = RateLimits::from_headers(&h).unwrap();
        assert_eq!(l.tokens.unwrap().limit, Some(30000));

        assert!(RateLimits::from_headers(&HeaderMap::new()).is_none());
    }

    #[test]
    fn provider_type_roundtrip() {
        for t in ["anthropic", "openai", "google", "openrouter", "ollama", "custom"] {
            assert_eq!(ProviderType::parse(t).unwrap().as_str(), t);
            let json = serde_json::to_string(&ProviderType::parse(t).unwrap()).unwrap();
            assert_eq!(json, format!("\"{t}\""));
        }
    }

    async fn run(kind: ProviderType, body: &'static str) -> ChatResult {
        let url = mock_sse_server(body).await;
        let p = manager().build(kind, Some("k".into()), Some(&url)).unwrap();
        p.stream_chat(request(), &mut |_| {}).await.unwrap()
    }

    #[tokio::test]
    async fn finish_reasons() {
        use ProviderType::{Anthropic, Custom, Google};
        let cases: [(ProviderType, &'static str, StopKind); 11] = [
            (Custom, "data: {\"choices\":[{\"delta\":{\"content\":\"a\"},\"finish_reason\":\"length\"}]}\n\ndata: [DONE]\n\n", StopKind::Length),
            // Sin [DONE], el finish_reason basta.
            (Custom, "data: {\"choices\":[{\"delta\":{\"content\":\"a\"},\"finish_reason\":\"stop\"}]}\n\n", StopKind::Normal),
            (Custom, "data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\ndata: [DONE]\n\n", StopKind::Normal),
            (Custom, "data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\n", StopKind::Cut),
            (Anthropic, "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"}}\n\ndata: {\"type\":\"message_stop\"}\n\n", StopKind::Length),
            (Anthropic, "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\n", StopKind::Normal),
            (Anthropic, "data: {\"type\":\"message_stop\"}\n\n", StopKind::Normal),
            (Anthropic, "data: {\"type\":\"ping\"}\n\n", StopKind::Cut),
            (Google, "data: {\"candidates\":[{\"finishReason\":\"MAX_TOKENS\"}]}\n\n", StopKind::Length),
            (Google, "data: {\"candidates\":[{\"finishReason\":\"STOP\"}]}\n\n", StopKind::Normal),
            (Google, "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"a\"}]}}]}\n\n", StopKind::Cut),
        ];
        for (kind, body, stop) in cases {
            assert_eq!(run(kind, body).await.stop, stop, "{body}");
        }
    }

    #[test]
    fn tool_arguments() {
        assert_eq!(parse_args(""), (json!({}), true));
        assert_eq!(parse_args("{\"a\":1}"), (json!({"a": 1}), true));
        assert!(!parse_args("{\"path\":\"a\",\"content\":\"<ht").1);
        assert!(!parse_args("[1]").1);
    }

    #[tokio::test]
    async fn truncated_tool_arguments() {
        let r = run(ProviderType::Custom, concat!(
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"a\",\"function\":{\"name\":\"write_file\",\"arguments\":\"{\\\"path\\\":\"}}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"length\"}]}\n\n",
        ))
        .await;
        assert_eq!((r.invalid_calls, r.stop), (vec!["a".to_string()], StopKind::Length));
        assert_eq!(r.tool_calls[0].input, json!({}));

        // Anthropic: bloque sin cerrar (flujo cortado).
        let r = run(ProviderType::Anthropic, concat!(
            "data: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"tool_use\",\"id\":\"t\",\"name\":\"write_file\"}}\n\n",
            "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\"}}\n\n",
        ))
        .await;
        assert_eq!((r.invalid_calls, r.stop), (vec!["t".to_string()], StopKind::Cut));
        assert_eq!(r.tool_calls.len(), 1);
    }

    #[tokio::test]
    async fn tool_input_deltas() {
        let anthropic = concat!(
            "data: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"tool_use\",\"id\":\"t\",\"name\":\"write_file\"}}\n\n",
            "data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{}\"}}\n\n",
            "data: {\"type\":\"content_block_stop\",\"index\":1}\n\n",
        );
        let openai = "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":1,\"id\":\"t\",\"function\":{\"name\":\"write_file\",\"arguments\":\"{}\"}}]}}]}\n\ndata: [DONE]\n\n";
        for (kind, body) in [(ProviderType::Anthropic, anthropic), (ProviderType::Custom, openai)] {
            let url = mock_sse_server(body).await;
            let p = manager().build(kind, Some("k".into()), Some(&url)).unwrap();
            let mut seen = Vec::new();
            p.stream_chat(request(), &mut |d| {
                if let Delta::ToolInput { index, name, args } = d {
                    seen.push((index, name.to_string(), args.to_string()));
                }
            })
            .await
            .unwrap();
            assert_eq!(seen, vec![(1, "write_file".into(), "".into()), (1, "write_file".into(), "{}".into())]);
        }
    }

    #[test]
    fn utf8_split_across_chunks() {
        let text = "añ€👋 fin";
        for size in 1..5 {
            let mut pending = Vec::new();
            let out: String = text.as_bytes().chunks(size).map(|c| decode_utf8_chunk(&mut pending, c)).collect();
            assert_eq!(out, text);
            assert!(pending.is_empty());
        }
        let mut pending = Vec::new();
        assert_eq!(decode_utf8_chunk(&mut pending, b"a\xffb"), "a\u{FFFD}b");
    }

    #[test]
    fn output_limits() {
        use ProviderType::*;
        let cases = [
            (Anthropic, "claude-opus-4-5", 32_000),
            (Anthropic, "claude-sonnet-4-20250514", 32_000),
            (Anthropic, "claude-3-7-sonnet-latest", 32_000),
            (Anthropic, "claude-3-5-haiku-latest", 8192),
            (Anthropic, "claude-3-opus-20240229", 4096),
            (Anthropic, "claude-3-haiku-20240307", 4096),
            (Anthropic, "otro", 8192),
            (Google, "gemini-2.5-pro", 32_000),
            (Google, "gemini-3-pro", 32_000),
            (Google, "gemini-1.5-pro", 8192),
            (OpenAI, "gpt-5-mini", 32_000),
            (OpenAI, "o3", 32_000),
            (OpenAI, "gpt-4.1", 32_000),
            (OpenAI, "gpt-4o-mini", 16_384),
            (OpenAI, "gpt-3.5-turbo", 8192),
            (Ollama, "gpt-5", 8192),
            (Custom, "claude-opus-4-5", 8192),
            (OpenRouter, "x/y", 8192),
        ];
        for (kind, model, limit) in cases {
            assert_eq!(output_limit(kind, model, None), limit, "{model}");
        }
        assert_eq!(output_limit(OpenRouter, "x/y", Some(64_000)), 32_000);
        assert_eq!(output_limit(OpenRouter, "x/y", Some(4000)), 4000);
    }

    #[test]
    fn low_balance_only_lowers_big_requests() {
        assert!(low_balance(ProviderType::OpenRouter, 32_000, "Error HTTP 402: requires more credits"));
        assert!(!low_balance(ProviderType::OpenRouter, 8192, "Error HTTP 402: requires more credits"));
        assert!(!low_balance(ProviderType::OpenRouter, 32_000, "Error HTTP 429: x"));
        assert!(!low_balance(ProviderType::OpenAI, 32_000, "Error HTTP 402: x"));
    }

    #[tokio::test]
    async fn cut_call_without_arguments_is_invalid() {
        let call = r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"t","arguments":""}}]}}]}

"#;
        let ended = r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"t","arguments":""}}]},"finish_reason":"tool_calls"}]}

data: [DONE]

"#;
        for (body, invalid) in [(call, 1), (ended, 0)] {
            let url = mock_sse_server(body).await;
            let p = manager().build(ProviderType::OpenAI, Some("k".into()), Some(&url)).unwrap();
            let r = p.stream_chat(request(), &mut |_| {}).await.unwrap();
            assert_eq!((r.tool_calls.len(), r.invalid_calls.len()), (1, invalid));
        }
    }

    #[test]
    fn openrouter_catalog() {
        let catalog = Catalog::default();
        catalog.store(&json!({ "data": [
            { "id": "a/b", "context_length": 100000, "supported_parameters": ["include_reasoning", "tools"],
              "top_provider": { "max_completion_tokens": 64000 } },
            { "id": "c/d", "supported_parameters": ["temperature"], "top_provider": { "max_completion_tokens": null } },
            { "id": "e/f" },
        ]}));
        let a = catalog.get("a/b").unwrap();
        assert_eq!(a, CatalogEntry { context_length: Some(100_000), max_output: Some(64_000), reasoning: Some(true), tools: true });
        let c = catalog.get("c/d").unwrap();
        assert_eq!((c.reasoning, c.max_output, c.tools), (Some(false), None, false));
        assert_eq!(catalog.get("e/f").unwrap().reasoning, None);
    }

    #[tokio::test]
    async fn openrouter_list_models_and_failed_load() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let _ = sock.read(&mut vec![0u8; 65536]).await;
            let body = r#"{"data":[{"id":"a/b","supported_parameters":["reasoning","tools"],"top_provider":{"max_completion_tokens":5000},"context_length":9000}]}"#;
            let resp = format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}", body.len());
            let _ = sock.write_all(resp.as_bytes()).await;
        });
        let m = manager();
        let p = m.build(ProviderType::OpenRouter, Some("k".into()), Some(&url)).unwrap();
        let models = p.list_models().await.unwrap();
        assert!(models[0].capabilities.iter().any(|c| c == "reasoning") && models[0].capabilities.iter().any(|c| c == "tools"));
        assert_eq!(models[0].max_output, Some(5000));
        assert_eq!(p.limits("a/b").await, ModelLimits { max_output: 5000, context_length: Some(9000) });
        // El servidor ya no responde: un modelo desconocido se queda con el valor prudente.
        assert_eq!(p.limits("z/z").await, ModelLimits::default());

        // Si la carga falla, no se reintenta.
        let p = manager().build(ProviderType::OpenRouter, Some("k".into()), Some("http://127.0.0.1:1")).unwrap();
        assert_eq!(p.limits("a/b").await, ModelLimits::default());
    }

    #[test]
    fn openai_marks_tool_errors() {
        let result = |content: &str, is_error| {
            Block::ToolResult(ToolResult { tool_call_id: "1".into(), name: "t".into(), content: content.into(), is_error, change: None })
        };
        let req = ChatRequest {
            system: None,
            messages: vec![ChatMessage { role: Role::User, blocks: vec![result("falló", true), result("Error: ya", true), result("bien", false)] }],
            ..request()
        };
        let out = OpenAiCompatProvider::messages_json(&req, true);
        let contents: Vec<&str> = out.iter().map(|m| m["content"].as_str().unwrap()).collect();
        assert_eq!(contents, ["Error: falló", "Error: ya", "bien"]);
    }
}
