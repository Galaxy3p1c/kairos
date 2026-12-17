use anyhow::{anyhow, Result};
use keyring::Entry;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use tokio::sync::Mutex;

const SERVICE_NAME: &str = "com.nexus.app";
/// Única entrada del llavero donde se guardan todas las claves (JSON id → secreto).
const VAULT_ACCOUNT: &str = "kairos-vault";

/// Guarda las API keys y los secretos de los conectores en el llavero del sistema
/// (Keychain en macOS).
///
/// Todo va en **una sola entrada** que se lee una vez por sesión y se queda en memoria:
/// macOS pide la contraseña por cada entrada a la que accede una app, así que con una
/// entrada por proveedor o conector se pedía varias veces (por ejemplo, al abrir el
/// selector de modelo, que carga los modelos de todos los proveedores a la vez).
/// Las claves antiguas (una entrada por id) se migran solas la primera vez que se leen.
#[derive(Clone, Default)]
pub struct KeyringManager {
    inner: Arc<Mutex<Vault>>,
}

#[derive(Default)]
struct Vault {
    /// `None` hasta que se lee del llavero.
    secrets: Option<HashMap<String, String>>,
    /// Ids ya buscados en el formato antiguo (para no volver a consultar el llavero).
    legacy_checked: HashSet<String>,
}

fn entry(account: &str) -> Result<Entry> {
    Entry::new(SERVICE_NAME, account).map_err(|e| anyhow!("Llavero no disponible: {e}"))
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T> {
    Ok(tokio::task::spawn_blocking(f).await?)
}

impl KeyringManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Carga la entrada única (una vez); las llamadas simultáneas esperan a la misma lectura.
    async fn loaded<'a>(vault: &'a mut Vault) -> Result<&'a mut HashMap<String, String>> {
        if vault.secrets.is_none() {
            let e = entry(VAULT_ACCOUNT)?;
            let map = match blocking(move || e.get_password()).await? {
                Ok(json) => serde_json::from_str(&json).unwrap_or_default(),
                Err(keyring::Error::NoEntry) => HashMap::new(),
                Err(err) => return Err(anyhow!("No se pudo leer el llavero: {err}")),
            };
            vault.secrets = Some(map);
        }
        Ok(vault.secrets.as_mut().expect("cargado"))
    }

    async fn save(map: &HashMap<String, String>) -> Result<()> {
        let e = entry(VAULT_ACCOUNT)?;
        if map.is_empty() {
            return match blocking(move || e.delete_credential()).await? {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(err) => Err(err.into()),
            };
        }
        let json = serde_json::to_string(map)?;
        blocking(move || e.set_password(&json)).await??;
        Ok(())
    }

    pub async fn store(&self, id: &str, secret: &str) -> Result<()> {
        let mut vault = self.inner.lock().await;
        let map = Self::loaded(&mut vault).await?;
        map.insert(id.to_string(), secret.to_string());
        let snapshot = map.clone();
        vault.legacy_checked.insert(id.to_string());
        Self::save(&snapshot).await?;
        drop(vault);
        Self::delete_legacy(id).await;
        Ok(())
    }

    /// Devuelve el secreto, o `None` si no hay ninguno guardado con ese id.
    pub async fn get(&self, id: &str) -> Result<Option<String>> {
        let mut vault = self.inner.lock().await;
        let map = Self::loaded(&mut vault).await?;
        if let Some(secret) = map.get(id) {
            return Ok(Some(secret.clone()));
        }
        if !vault.legacy_checked.insert(id.to_string()) {
            return Ok(None);
        }

        // Formato antiguo: una entrada por id. Se pasa a la entrada única y se borra.
        let e = entry(id)?;
        let legacy = match blocking(move || e.get_password()).await? {
            Ok(secret) => secret,
            Err(keyring::Error::NoEntry) => return Ok(None),
            Err(err) => return Err(err.into()),
        };
        let map = Self::loaded(&mut vault).await?;
        map.insert(id.to_string(), legacy.clone());
        let snapshot = map.clone();
        Self::save(&snapshot).await?;
        drop(vault);
        Self::delete_legacy(id).await;
        Ok(Some(legacy))
    }

    pub async fn delete(&self, id: &str) -> Result<()> {
        let mut vault = self.inner.lock().await;
        let map = Self::loaded(&mut vault).await?;
        if map.remove(id).is_some() {
            let snapshot = map.clone();
            Self::save(&snapshot).await?;
        }
        vault.legacy_checked.insert(id.to_string());
        drop(vault);
        Self::delete_legacy(id).await;
        Ok(())
    }

    /// Borra la entrada antigua de un id (si existe). Los fallos no importan.
    async fn delete_legacy(id: &str) {
        if let Ok(e) = entry(id) {
            let _ = blocking(move || e.delete_credential()).await;
        }
    }
}
