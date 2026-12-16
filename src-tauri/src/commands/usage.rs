//! Uso de tokens y límites: lo que informan los proveedores y lo que se ha consumido en Kairos.

use crate::commands::settings;
use crate::providers::{Credits, RateLimits};
use crate::AppState;
use chrono::{Datelike, Local, TimeZone};
use serde::Serialize;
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
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationUsage {
    /// Tokens de entrada de la última respuesta: cuánto contexto ocupa ya la conversación.
    pub context_tokens: u64,
    pub total_tokens: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageReport {
    pub providers: Vec<ProviderUsage>,
    /// Límite mensual que fija el propio usuario (0 = sin límite) y lo que queda.
    pub monthly_limit: u64,
    pub tokens_month: u64,
    pub monthly_remaining: Option<u64>,
    pub conversation: Option<ConversationUsage>,
    /// Inicio del mes en curso (ms) para mostrar el periodo.
    pub month_start: i64,
}

fn start_of_today() -> i64 {
    let now = Local::now();
    Local.with_ymd_and_hms(now.year(), now.month(), now.day(), 0, 0, 0).single().map(|d| d.timestamp()).unwrap_or(0)
}

fn start_of_month() -> i64 {
    let now = Local::now();
    Local.with_ymd_and_hms(now.year(), now.month(), 1, 0, 0, 0).single().map(|d| d.timestamp()).unwrap_or(0)
}

async fn sum_tokens(state: &AppState, provider_id: Option<&str>, since: i64) -> Result<u64, String> {
    let sql = format!(
        "SELECT COALESCE(SUM(CAST(json_extract(m.tokens_json, '$.total') AS INTEGER)), 0) AS total
         FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE m.tokens_json IS NOT NULL AND m.created_at >= ? {}",
        if provider_id.is_some() { "AND c.provider_id = ?" } else { "" }
    );
    let mut q = sqlx::query(&sql).bind(since);
    if let Some(p) = provider_id {
        q = q.bind(p);
    }
    let row = q.fetch_one(state.db.pool()).await.map_err(|e| e.to_string())?;
    Ok(row.try_get::<i64, _>("total").unwrap_or(0).max(0) as u64)
}

#[tauri::command]
pub async fn get_usage(
    state: State<'_, Arc<AppState>>,
    conversation_id: Option<String>,
) -> Result<UsageReport, String> {
    let settings = settings::load(&state).await.unwrap_or_default();
    let today = start_of_today();
    let month = start_of_month();

    let rows = sqlx::query("SELECT id, name, type FROM providers ORDER BY created_at")
        .fetch_all(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    let limits = state.rate_limits.lock().await.clone();
    let mut providers = Vec::new();
    for r in rows {
        let id: String = r.get("id");
        providers.push(ProviderUsage {
            rate_limits: limits.get(&id).cloned(),
            tokens_today: sum_tokens(&state, Some(&id), today).await?,
            tokens_month: sum_tokens(&state, Some(&id), month).await?,
            provider_name: r.get("name"),
            provider_type: r.get("type"),
            provider_id: id,
        });
    }

    let tokens_month = sum_tokens(&state, None, month).await?;
    let monthly_limit = settings.monthly_token_limit;

    let conversation = match conversation_id {
        Some(cid) => {
            let row = sqlx::query(
                "SELECT
                   (SELECT CAST(json_extract(tokens_json, '$.input') AS INTEGER) FROM messages
                      WHERE conversation_id = ?1 AND tokens_json IS NOT NULL
                      ORDER BY created_at DESC, rowid DESC LIMIT 1) AS ctx,
                   (SELECT COALESCE(SUM(CAST(json_extract(tokens_json, '$.total') AS INTEGER)), 0) FROM messages
                      WHERE conversation_id = ?1 AND tokens_json IS NOT NULL) AS total",
            )
            .bind(&cid)
            .fetch_one(state.db.pool())
            .await
            .map_err(|e| e.to_string())?;
            Some(ConversationUsage {
                context_tokens: row.try_get::<Option<i64>, _>("ctx").ok().flatten().unwrap_or(0).max(0) as u64,
                total_tokens: row.try_get::<i64, _>("total").unwrap_or(0).max(0) as u64,
            })
        }
        None => None,
    };

    Ok(UsageReport {
        providers,
        monthly_limit,
        tokens_month,
        monthly_remaining: (monthly_limit > 0).then(|| monthly_limit.saturating_sub(tokens_month)),
        conversation,
        month_start: month * 1000,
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
