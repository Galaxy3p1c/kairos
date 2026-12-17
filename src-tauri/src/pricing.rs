//! Precio de los tokens de cada modelo (USD por millón) y coste de una respuesta.
//!
//! Son los precios públicos de las API (sin descuentos de lote ni de prioridad). El usuario
//! puede corregirlos o añadir los que falten en Ajustes; un precio propio siempre gana.

use crate::providers::TokenUsage;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Price {
    /// USD por millón de tokens de entrada (sin caché).
    pub input: f64,
    /// USD por millón de tokens de salida.
    pub output: f64,
    /// USD por millón de tokens leídos de la caché (si no se sabe, 10 % de la entrada).
    #[serde(default)]
    pub cache_read: Option<f64>,
    /// USD por millón de tokens escritos en la caché (si no se sabe, 125 % de la entrada).
    #[serde(default)]
    pub cache_write: Option<f64>,
}

const fn p(input: f64, output: f64, cache_read: Option<f64>) -> Price {
    Price { input, output, cache_read, cache_write: None }
}

/// (patrón, solo al principio, precio). Se comprueban en orden: los más concretos primero.
const TABLE: &[(&str, bool, Price)] = &[
    // Anthropic
    ("fable-5-2", false, p(8.0, 40.0, Some(0.20))),
    ("mythos-5-2", false, p(8.0, 40.0, Some(0.20))),
    ("fable-5", false, p(10.0, 50.0, None)),
    ("mythos-5", false, p(10.0, 50.0, None)),
    ("opus-5-5", false, p(4.0, 20.0, Some(0.20))),
    ("opus-5", false, p(5.0, 25.0, None)),
    ("opus-4-8", false, p(5.0, 25.0, None)),
    ("opus-4-7", false, p(5.0, 25.0, None)),
    ("opus-4-6", false, p(5.0, 25.0, None)),
    ("opus-4-5", false, p(5.0, 25.0, None)),
    ("opus-4", false, p(15.0, 75.0, None)),
    ("3-opus", false, p(15.0, 75.0, None)),
    ("sonnet-5-5", false, p(2.0, 10.0, Some(0.10))),
    ("sonnet-5", false, p(2.0, 10.0, None)),
    ("sonnet", false, p(3.0, 15.0, None)),
    ("haiku-5-5", false, p(0.10, 0.50, None)),
    ("haiku-4-5", false, p(1.0, 5.0, None)),
    ("3-5-haiku", false, p(0.80, 4.0, None)),
    ("haiku", false, p(0.25, 1.25, None)),
    // OpenAI
    ("gpt-5-nano", false, p(0.05, 0.40, Some(0.005))),
    ("gpt-5-mini", false, p(0.25, 2.0, Some(0.025))),
    ("gpt-5", false, p(1.25, 10.0, Some(0.125))),
    ("gpt-4-1-nano", false, p(0.10, 0.40, Some(0.025))),
    ("gpt-4-1-mini", false, p(0.40, 1.60, Some(0.10))),
    ("gpt-4-1", false, p(2.0, 8.0, Some(0.50))),
    ("gpt-4o-mini", false, p(0.15, 0.60, Some(0.075))),
    ("gpt-4o", false, p(2.50, 10.0, Some(1.25))),
    ("gpt-4-turbo", false, p(10.0, 30.0, None)),
    ("gpt-3-5", false, p(0.50, 1.50, None)),
    ("o4-mini", true, p(1.10, 4.40, Some(0.275))),
    ("o3-mini", true, p(1.10, 4.40, Some(0.55))),
    ("o3", true, p(2.0, 8.0, Some(0.50))),
    ("o1-mini", true, p(1.10, 4.40, Some(0.55))),
    ("o1", true, p(15.0, 60.0, Some(7.50))),
    // Google
    ("gemini-2-5-pro", false, p(1.25, 10.0, Some(0.31))),
    ("gemini-2-5-flash-lite", false, p(0.10, 0.40, Some(0.025))),
    ("gemini-2-5-flash", false, p(0.30, 2.50, Some(0.075))),
    ("gemini-2-0-flash-lite", false, p(0.075, 0.30, None)),
    ("gemini-2-0-flash", false, p(0.10, 0.40, Some(0.025))),
    ("gemini-1-5-pro", false, p(1.25, 5.0, None)),
    ("gemini-1-5-flash", false, p(0.075, 0.30, None)),
    // Otros habituales en OpenRouter
    ("deepseek-chat", false, p(0.27, 1.10, Some(0.07))),
    ("deepseek-reasoner", false, p(0.55, 2.19, Some(0.14))),
];

/// «anthropic/claude-sonnet-4.5» → «claude-sonnet-4-5».
fn normalize(model: &str) -> String {
    let m = model.trim().to_ascii_lowercase();
    let m = m.rsplit('/').next().unwrap_or(&m);
    let m = m.split(':').next().unwrap_or(m); // «:free», «:beta»…
    m.replace(['.', '_'], "-")
}

/// Precio del modelo: el que haya puesto el usuario o el de la tabla.
/// `overrides` es el ajuste `modelPrices`: { "id-del-modelo": { input, output } }.
pub fn lookup(model: &str, provider_type: &str, overrides: &Value) -> Option<Price> {
    if let Some(custom) = overrides.get(model).and_then(|v| serde_json::from_value::<Price>(v.clone()).ok()) {
        return Some(custom);
    }
    if provider_type == "ollama" {
        return Some(p(0.0, 0.0, None)); // modelos locales: gratis
    }
    let m = normalize(model);
    if m.ends_with("-free") || model.ends_with(":free") {
        return Some(p(0.0, 0.0, None));
    }
    TABLE
        .iter()
        .find(|(pat, prefix, _)| if *prefix { m.starts_with(pat) } else { m.contains(pat) })
        .map(|(_, _, price)| *price)
}

/// Coste en USD de una respuesta. `usage.input` incluye los tokens leídos y escritos en caché.
pub fn cost(usage: &TokenUsage, price: &Price) -> f64 {
    let cache_read = price.cache_read.unwrap_or(price.input * 0.1);
    let cache_write = price.cache_write.unwrap_or(price.input * 1.25);
    let fresh = usage.input.saturating_sub(usage.cache_read + usage.cache_write);
    (fresh as f64 * price.input
        + usage.cache_read as f64 * cache_read
        + usage.cache_write as f64 * cache_write
        + usage.output as f64 * price.output)
        / 1_000_000.0
}

/// Coste de una respuesta guardada: el que informó el proveedor (OpenRouter) o el calculado.
pub fn cost_of(usage: &TokenUsage, price: Option<&Price>) -> Option<f64> {
    usage.cost.or_else(|| price.map(|p| cost(usage, p)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_prices() {
        let none = Value::Null;
        assert_eq!(lookup("claude-opus-5-5", "anthropic", &none).unwrap().input, 4.0);
        assert_eq!(lookup("claude-opus-4-1-20250805", "anthropic", &none).unwrap().input, 15.0);
        assert_eq!(lookup("claude-opus-4-5-20251101", "anthropic", &none).unwrap().input, 5.0);
        assert_eq!(lookup("anthropic/claude-sonnet-4.5", "openrouter", &none).unwrap().input, 3.0);
        assert_eq!(lookup("claude-sonnet-5-5", "anthropic", &none).unwrap().output, 10.0);
        assert_eq!(lookup("gpt-4o-mini", "openai", &none).unwrap().input, 0.15);
        assert_eq!(lookup("o3", "openai", &none).unwrap().input, 2.0);
        assert_eq!(lookup("models/gemini-2.5-flash", "google", &none).unwrap().input, 0.30);
        assert_eq!(lookup("llama3.1:8b", "ollama", &none).unwrap().input, 0.0);
        assert!(lookup("modelo-raro", "custom", &none).is_none());
        let custom = serde_json::json!({ "modelo-raro": { "input": 1.0, "output": 2.0 } });
        assert_eq!(lookup("modelo-raro", "custom", &custom).unwrap().output, 2.0);
    }

    #[test]
    fn counts_cache() {
        let price = p(4.0, 20.0, Some(0.20));
        let u = TokenUsage { input: 1_000_000, output: 100_000, cache_read: 800_000, cache_write: 100_000, ..Default::default() };
        // 100k frescos × 4 + 800k × 0,2 + 100k × 5 + 100k × 20 (por millón)
        let c = cost(&u, &price);
        assert!((c - (0.4 + 0.16 + 0.5 + 2.0)).abs() < 1e-9, "{c}");
    }
}
