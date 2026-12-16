use anyhow::{anyhow, Result};
use keyring::Entry;
use parking_lot::RwLock;
use std::collections::HashMap;
use std::sync::Arc;

const SERVICE_NAME: &str = "com.nexus.app";

/// Guarda las API keys en el llavero del sistema (Keychain en macOS),
/// con una caché en memoria para no pedirlas en cada mensaje.
#[derive(Clone, Default)]
pub struct KeyringManager {
    cache: Arc<RwLock<HashMap<String, String>>>,
}

impl KeyringManager {
    pub fn new() -> Self {
        Self::default()
    }

    fn entry(provider_id: &str) -> Result<Entry> {
        Entry::new(SERVICE_NAME, provider_id).map_err(|e| anyhow!("Llavero no disponible: {e}"))
    }

    pub async fn store(&self, provider_id: &str, api_key: &str) -> Result<()> {
        let entry = Self::entry(provider_id)?;
        let key = api_key.to_string();
        tokio::task::spawn_blocking(move || entry.set_password(&key)).await??;
        self.cache.write().insert(provider_id.to_string(), api_key.to_string());
        Ok(())
    }

    /// Devuelve la key, o `None` si el proveedor no tiene ninguna guardada.
    pub async fn get(&self, provider_id: &str) -> Result<Option<String>> {
        if let Some(key) = self.cache.read().get(provider_id) {
            return Ok(Some(key.clone()));
        }
        let entry = Self::entry(provider_id)?;
        match tokio::task::spawn_blocking(move || entry.get_password()).await? {
            Ok(password) => {
                self.cache.write().insert(provider_id.to_string(), password.clone());
                Ok(Some(password))
            }
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    pub async fn delete(&self, provider_id: &str) -> Result<()> {
        self.cache.write().remove(provider_id);
        let entry = Self::entry(provider_id)?;
        match tokio::task::spawn_blocking(move || entry.delete_credential()).await? {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.into()),
        }
    }
}
