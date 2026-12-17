use crate::providers::{Model, NewProvider, Provider, ProviderUpdate, TestConnectionResult};
use crate::AppState;
use std::sync::Arc;
use std::time::Instant;
use tauri::State;

type AppStateRef<'a> = State<'a, Arc<AppState>>;

#[tauri::command]
pub async fn list_providers(state: AppStateRef<'_>) -> Result<Vec<Provider>, String> {
    state.providers.load_all().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_provider(state: AppStateRef<'_>, provider: NewProvider) -> Result<Provider, String> {
    state.providers.add(provider).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_provider(state: AppStateRef<'_>, id: String, updates: ProviderUpdate) -> Result<Provider, String> {
    state.providers.update(&id, updates).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_provider(state: AppStateRef<'_>, id: String) -> Result<(), String> {
    state.providers.delete(&id).await.map_err(|e| e.to_string())
}

/// Prueba la conexión de un proveedor ya guardado (lista sus modelos).
#[tauri::command]
pub async fn test_provider_connection(state: AppStateRef<'_>, id: String) -> Result<TestConnectionResult, String> {
    let start = Instant::now();
    let result = match state.providers.get_provider(&id).await {
        Ok(p) => p.list_models().await,
        Err(e) => Err(e),
    };
    Ok(to_test_result(result, &id, start))
}

/// Prueba una configuración sin guardarla y devuelve sus modelos (usado en el onboarding).
#[tauri::command]
pub async fn preview_models(state: AppStateRef<'_>, provider: NewProvider) -> Result<TestConnectionResult, String> {
    let start = Instant::now();
    let result = match state.providers.build(provider.r#type, provider.api_key, provider.base_url.as_deref()) {
        Ok(p) => p.list_models().await,
        Err(e) => Err(e),
    };
    Ok(to_test_result(result, "", start))
}

fn to_test_result(result: anyhow::Result<Vec<Model>>, provider_id: &str, start: Instant) -> TestConnectionResult {
    match result {
        Ok(mut models) => {
            for m in &mut models {
                m.provider_id = provider_id.to_string();
            }
            TestConnectionResult {
                success: true,
                message: format!("Conexión correcta ({} modelos)", models.len()),
                models: Some(models),
                latency: Some(start.elapsed().as_millis() as u64),
            }
        }
        Err(e) => TestConnectionResult { success: false, message: e.to_string(), models: None, latency: None },
    }
}

#[tauri::command]
pub async fn fetch_models(state: AppStateRef<'_>, provider_id: String) -> Result<Vec<Model>, String> {
    let provider = state.providers.get_provider(&provider_id).await.map_err(|e| e.to_string())?;
    let mut models = provider.list_models().await.map_err(|e| e.to_string())?;
    for m in &mut models {
        m.provider_id = provider_id.clone();
    }
    Ok(models)
}

#[tauri::command]
pub async fn store_api_key(state: AppStateRef<'_>, provider_id: String, key: String) -> Result<(), String> {
    state.keyring.store(&provider_id, &key).await.map_err(|e| e.to_string())?;
    // El proveedor cacheado tenía la key anterior.
    state.providers.update(&provider_id, ProviderUpdate::default()).await.map_err(|e| e.to_string())?;
    Ok(())
}

/// Indica si el proveedor tiene una API key guardada (nunca devuelve la key).
#[tauri::command]
pub async fn get_api_key(state: AppStateRef<'_>, provider_id: String) -> Result<bool, String> {
    state.keyring.get(&provider_id).await.map(|k| k.is_some()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_api_key(state: AppStateRef<'_>, provider_id: String) -> Result<(), String> {
    state.keyring.delete(&provider_id).await.map_err(|e| e.to_string())?;
    state.providers.update(&provider_id, ProviderUpdate::default()).await.map_err(|e| e.to_string())?;
    Ok(())
}

/// Dictado por voz: pasa a texto un audio WAV (en base64) con el primer proveedor que sepa hacerlo.
/// Se prueba primero el proveedor de la conversación (`preferred`) y luego el resto.
#[tauri::command]
pub async fn transcribe_audio(
    state: AppStateRef<'_>,
    audio: String,
    language: Option<String>,
    preferred: Option<String>,
) -> Result<String, String> {
    use base64::Engine;
    let wav = base64::engine::general_purpose::STANDARD
        .decode(audio.as_bytes())
        .map_err(|e| format!("Audio no válido: {e}"))?;
    if wav.len() < 1000 {
        return Ok(String::new());
    }
    let language = language.unwrap_or_else(|| "es".into());
    let mut providers: Vec<Provider> = state
        .providers
        .load_all()
        .await
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|p| p.enabled && crate::providers::can_transcribe(p.r#type))
        .collect();
    if providers.is_empty() {
        return Err(
            "Ninguno de tus proveedores puede transcribir audio. Añade Google (Gemini), OpenAI u OpenRouter, \
             o usa el dictado del sistema (en Mac, pulsa dos veces la tecla Fn)."
                .into(),
        );
    }
    // El proveedor preferido primero; los «Custom» al final (no todos tienen transcripción).
    providers.sort_by_key(|p| {
        (preferred.as_deref() != Some(p.id.as_str()), p.r#type == crate::providers::ProviderType::Custom)
    });
    let mut errors = Vec::new();
    for p in providers {
        let result = match state.providers.get_provider(&p.id).await {
            Ok(ai) => ai.transcribe(&wav, &language).await,
            Err(e) => Err(e),
        };
        match result {
            Ok(text) => return Ok(text),
            Err(e) => errors.push(format!("{}: {e}", p.name)),
        }
    }
    Err(format!("No se pudo transcribir el audio. {}", errors.join(" · ")))
}
