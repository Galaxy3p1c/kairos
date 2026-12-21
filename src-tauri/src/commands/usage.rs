//! Uso de tokens y límites: lo que informan los proveedores y lo que se ha consumido en Kairos.

use crate::commands::{messages, settings};
use crate::pricing::{self, Price};
use crate::providers::{Credits, RateLimits, TokenUsage};
use crate::AppState;
use chrono::{Datelike, Local, TimeZone};
use serde::Serialize;
use serde_json::Value;
use sqlx::Row;
use std::sync::Arc;
use tauri::State;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderUsage {
    pub provider_id: String,
    pub provider_name: String,
    pub provider_type: String,
    /// Límites por minuto de la última respuesta (Anthropic, OpenAI, OpenRouter…).
    pub rate_limits: Option<RateLimits>,
    pub tokens_today: u64,
    pub tokens_month: u64,
    /// Coste en USD (de lo que se puede calcular) hoy y este mes.
    pub cost_today: f64,
    pub cost_month: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationUsage {
    /// Contexto que ocupa ya la conversación (lo mismo que la barrita de contexto).
    pub context_tokens: u64,
    pub total_tokens: u64,
    /// Lo que lleva gastado la conversación en USD.
    pub cost: f64,
    /// Coste de la última respuesta.
    pub last_cost: Option<f64>,
    pub model: String,
    /// Precio del modelo (USD por millón); None si Kairos no lo conoce.
    pub price: Option<Price>,
    /// El precio lo ha puesto el usuario.
    pub custom_price: bool,
    /// Tokens ahorrados gracias a la caché de prompts en esta conversación.
    pub cache_read: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageReport {
    pub providers: Vec<ProviderUsage>,
    /// Límite mensual que fija el propio usuario (0 = sin límite) y lo que queda.
    pub monthly_limit: u64,
    pub tokens_month: u64,
    pub monthly_remaining: Option<u64>,
    pub cost_today: f64,
    pub cost_month: f64,
    /// Hay respuestas de modelos sin precio conocido: el coste se queda corto.
    pub unpriced: bool,
    pub conversation: Option<ConversationUsage>,
    /// Inicio del mes en curso (ms) para mostrar el periodo.
    pub month_start: i64,
    pub saving_mode: bool,
}

fn start_of_today() -> i64 {
    let now = Local::now();
    Local.with_ymd_and_hms(now.year(), now.month(), now.day(), 0, 0, 0).single().map(|d| d.timestamp()).unwrap_or(0)
}

fn start_of_month() -> i64 {
    let now = Local::now();
    Local.with_ymd_and_hms(now.year(), now.month(), 1, 0, 0, 0).single().map(|d| d.timestamp()).unwrap_or(0)
}

/// Una respuesta guardada con su uso, su proveedor y su modelo.
struct Spent {
    usage: TokenUsage,
    created_at: i64,
    provider_id: String,
    cost: Option<f64>,
}

/// Respuestas con uso desde `since` (o de una conversación), con su coste.
async fn usage_rows(state: &AppState, since: i64, conversation: Option<&str>, prices: &Value) -> Result<Vec<Spent>, String> {
    let sql = format!(
        "SELECT m.tokens_json, m.created_at, c.provider_id, c.model_id, COALESCE(p.type, '') AS ptype
         FROM messages m JOIN conversations c ON c.id = m.conversation_id
         LEFT JOIN providers p ON p.id = c.provider_id
         WHERE m.tokens_json IS NOT NULL AND {}",
        if conversation.is_some() { "m.conversation_id = ?" } else { "m.created_at >= ?" }
    );
    let q = sqlx::query(&sql);
    let q = match conversation {
        Some(c) => q.bind(c.to_string()),
        None => q.bind(since),
    };
    let rows = q.fetch_all(state.db.pool()).await.map_err(|e| e.to_string())?;
    let mut cache: std::collections::HashMap<(String, String), Option<Price>> = Default::default();
    Ok(rows
        .iter()
        .filter_map(|r| {
            let usage: TokenUsage = serde_json::from_str(&r.get::<String, _>("tokens_json")).ok()?;
            let model: String = r.get("model_id");
            let ptype: String = r.get("ptype");
            let price = cache
                .entry((model.clone(), ptype.clone()))
                .or_insert_with(|| pricing::lookup(&model, &ptype, prices))
                .to_owned();
            let cost = pricing::cost_of(&usage, price.as_ref());
            Some(Spent { cost, created_at: r.get("created_at"), provider_id: r.get("provider_id"), usage })
        })
        .collect())
}

#[tauri::command]
pub async fn get_usage(
    state: State<'_, Arc<AppState>>,
    conversation_id: Option<String>,
) -> Result<UsageReport, String> {
    let settings = settings::load(&state).await.unwrap_or_default();
    let today = start_of_today();
    let month = start_of_month();
    let rows = usage_rows(&state, month, None, &settings.model_prices).await?;

    let providers_rows = sqlx::query("SELECT id, name, type FROM providers ORDER BY created_at")
        .fetch_all(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    let limits = state.rate_limits.lock().await.clone();
    let mut providers = Vec::new();
    for r in providers_rows {
        let id: String = r.get("id");
        let mine = rows.iter().filter(|x| x.provider_id == id);
        let (mut tt, mut tm, mut ct, mut cm) = (0, 0, 0.0, 0.0);
        for x in mine {
            tm += x.usage.total;
            cm += x.cost.unwrap_or(0.0);
            if x.created_at >= today {
                tt += x.usage.total;
                ct += x.cost.unwrap_or(0.0);
            }
        }
        providers.push(ProviderUsage {
            rate_limits: limits.get(&id).cloned(),
            tokens_today: tt,
            tokens_month: tm,
            cost_today: ct,
            cost_month: cm,
            provider_name: r.get("name"),
            provider_type: r.get("type"),
            provider_id: id,
        });
    }

    let tokens_month: u64 = rows.iter().map(|x| x.usage.total).sum();
    let cost_month: f64 = rows.iter().filter_map(|x| x.cost).sum();
    let cost_today: f64 = rows.iter().filter(|x| x.created_at >= today).filter_map(|x| x.cost).sum();
    let unpriced = rows.iter().any(|x| x.cost.is_none() && x.usage.total > 0);
    let monthly_limit = settings.monthly_token_limit;

    // El modo ahorro solo se aplica en Kairos Code.
    let is_code = match &conversation_id {
        Some(cid) => sqlx::query_scalar::<_, Option<String>>("SELECT mode FROM conversations WHERE id = ?")
            .bind(cid)
            .fetch_optional(state.db.pool())
            .await
            .ok()
            .flatten()
            .flatten()
            .is_some_and(|m| m == "code"),
        None => false,
    };
    let conversation = match conversation_id {
        Some(cid) => {
            let conv = usage_rows(&state, 0, Some(&cid), &settings.model_prices).await?;
            let ctx = messages::context_usage(&state, &cid).await?;
            let provider_id: String = sqlx::query_scalar("SELECT provider_id FROM conversations WHERE id = ?")
                .bind(&cid)
                .fetch_one(state.db.pool())
                .await
                .map_err(|e| e.to_string())?;
            let ptype: String = sqlx::query_scalar("SELECT type FROM providers WHERE id = ?")
                .bind(&provider_id)
                .fetch_optional(state.db.pool())
                .await
                .map_err(|e| e.to_string())?
                .unwrap_or_default();
            Some(ConversationUsage {
                context_tokens: ctx.used,
                total_tokens: conv.iter().map(|x| x.usage.total).sum(),
                cost: conv.iter().filter_map(|x| x.cost).sum(),
                last_cost: conv.iter().max_by_key(|x| x.created_at).and_then(|x| x.cost),
                cache_read: conv.iter().map(|x| x.usage.cache_read).sum(),
                price: pricing::lookup(&ctx.model, &ptype, &settings.model_prices),
                custom_price: settings.model_prices.get(&ctx.model).is_some(),
                model: ctx.model,
            })
        }
        None => None,
    };

    Ok(UsageReport {
        providers,
        monthly_limit,
        tokens_month,
        monthly_remaining: (monthly_limit > 0).then(|| monthly_limit.saturating_sub(tokens_month)),
        cost_today,
        cost_month,
        unpriced,
        conversation,
        month_start: month * 1000,
        saving_mode: settings.saving_mode && is_code,
    })
}

/// Créditos restantes de la cuenta del proveedor (hoy solo OpenRouter los expone con una API key normal).
#[tauri::command]
pub async fn get_provider_credits(
    state: State<'_, Arc<AppState>>,
    provider_id: String,
) -> Result<Option<Credits>, String> {
    let provider = state.providers.get_provider(&provider_id).await.map_err(|e| e.to_string())?;
    provider.credits().await.map_err(|e| e.to_string())
}
