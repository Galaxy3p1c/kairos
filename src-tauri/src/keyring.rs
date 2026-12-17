use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::Mutex;

/// Servicio con el que versiones anteriores guardaban las claves en el llavero de macOS.
const KEYCHAIN_SERVICE: &str = "com.nexus.app";
/// Entrada única del llavero que usó brevemente la versión 0.1.2 en desarrollo.
const KEYCHAIN_VAULT: &str = "kairos-vault";

/// Guarda las API keys y los secretos de los conectores en `secrets.json`, dentro de la
/// carpeta de datos de Kairos, con permisos que solo permiten leerlo a tu usuario (0600).
///
/// Antes se usaba el llavero del sistema, pero macOS pedía la contraseña una y otra vez:
/// recuerda el «Permitir siempre» por firma de la app, y la de Kairos cambia en cada
/// compilación y actualización. Las claves antiguas del llavero se copian aquí la primera
/// vez que se necesitan (puede pedirse la contraseña esa última vez) y se borran de allí.
#[derive(Clone)]
pub struct KeyringManager {
    path: PathBuf,
    inner: Arc<Mutex<Option<Store>>>,
}

#[derive(Default, Serialize, Deserialize)]
struct Store {
    #[serde(default)]
    secrets: BTreeMap<String, String>,
    /// Ids ya buscados en el llavero antiguo (no se vuelve a consultar).
    #[serde(default)]
    keychain_checked: BTreeSet<String>,
    /// Si ya se importó la entrada única del llavero.
    #[serde(default)]
    keychain_vault_imported: bool,
}

impl KeyringManager {
    /// `path`: archivo donde se guardan los secretos (normalmente `<datos de la app>/secrets.json`).
    pub fn new(path: PathBuf) -> Self {
        Self { path, inner: Arc::new(Mutex::new(None)) }
    }

    /// Lee el archivo una vez por sesión.
    async fn loaded<'a>(&self, slot: &'a mut Option<Store>) -> Result<&'a mut Store> {
        if slot.is_none() {
            let path = self.path.clone();
            let store = tokio::task::spawn_blocking(move || -> Result<Store> {
                match std::fs::read_to_string(&path) {
                    Ok(json) => serde_json::from_str(&json)
                        .map_err(|e| anyhow!("El archivo de claves está dañado ({}): {e}", path.display())),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Store::default()),
                    Err(e) => Err(anyhow!("No se pudo leer {}: {e}", path.display())),
                }
            })
            .await??;
            *slot = Some(store);
        }
        Ok(slot.as_mut().expect("cargado"))
    }

    async fn save(&self, store: &Store) -> Result<()> {
        let path = self.path.clone();
        let json = serde_json::to_string_pretty(store)?;
        tokio::task::spawn_blocking(move || write_private(&path, &json)).await?
    }

    pub async fn store(&self, id: &str, secret: &str) -> Result<()> {
        let mut slot = self.inner.lock().await;
        let store = self.loaded(&mut slot).await?;
        store.secrets.insert(id.to_string(), secret.to_string());
        // Lo nuevo manda: no hace falta buscar este id en el llavero antiguo.
        store.keychain_checked.insert(id.to_string());
        self.save(store).await
    }

    /// Devuelve el secreto, o `None` si no hay ninguno guardado con ese id.
    pub async fn get(&self, id: &str) -> Result<Option<String>> {
        let mut slot = self.inner.lock().await;
        let store = self.loaded(&mut slot).await?;
        if let Some(secret) = store.secrets.get(id) {
            return Ok(Some(secret.clone()));
        }
        if store.keychain_checked.contains(id) && store.keychain_vault_imported {
            return Ok(None);
        }

        // Migración desde el llavero (solo la primera vez para cada id).
        let mut changed = false;
        if !store.keychain_vault_imported {
            for (k, v) in keychain::take_vault().await {
                store.secrets.entry(k).or_insert(v);
            }
            store.keychain_vault_imported = true;
            changed = true;
        }
        if !store.secrets.contains_key(id) && store.keychain_checked.insert(id.to_string()) {
            if let Some(secret) = keychain::take(id).await {
                store.secrets.insert(id.to_string(), secret);
            }
            changed = true;
        }
        if changed {
            self.save(store).await?;
        }
        Ok(store.secrets.get(id).cloned())
    }

    pub async fn delete(&self, id: &str) -> Result<()> {
        let mut slot = self.inner.lock().await;
        let store = self.loaded(&mut slot).await?;
        store.secrets.remove(id);
        store.keychain_checked.insert(id.to_string());
        self.save(store).await?;
        drop(slot);
        keychain::delete(id).await;
        Ok(())
    }
}

/// Escribe el archivo de forma atómica y con permisos 0600 (solo el usuario).
fn write_private(path: &Path, contents: &str) -> Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(contents.as_bytes())?;
        f.sync_all()?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
    }
    std::fs::rename(&tmp, path)?;
    Ok(())
}

/// Acceso al llavero del sistema, solo para migrar las claves antiguas.
mod keychain {
    use super::{KEYCHAIN_SERVICE, KEYCHAIN_VAULT};
    use std::collections::HashMap;

    /// En las pruebas nunca se toca el llavero real.
    fn entry(account: &str) -> Option<keyring::Entry> {
        if cfg!(test) {
            return None;
        }
        keyring::Entry::new(KEYCHAIN_SERVICE, account).ok()
    }

    /// Lee y borra la entrada antigua de un id.
    pub async fn take(id: &str) -> Option<String> {
        let e = entry(id)?;
        tokio::task::spawn_blocking(move || {
            let secret = e.get_password().ok()?;
            let _ = e.delete_credential();
            Some(secret)
        })
        .await
        .ok()
        .flatten()
    }

    /// Lee y borra la entrada única (si existe).
    pub async fn take_vault() -> HashMap<String, String> {
        take(KEYCHAIN_VAULT)
            .await
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default()
    }

    pub async fn delete(id: &str) {
        if let Some(e) = entry(id) {
            let _ = tokio::task::spawn_blocking(move || e.delete_credential()).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("kairos-secrets-{name}-{}", std::process::id())).join("secrets.json")
    }

    #[tokio::test]
    async fn stores_reads_and_deletes_privately() {
        let path = temp_file("crud");
        let km = KeyringManager::new(path.clone());
        km.store("p1", "sk-uno").await.unwrap();
        km.store("mcp:s1", "{\"env\":{}}").await.unwrap();
        assert_eq!(km.get("p1").await.unwrap().as_deref(), Some("sk-uno"));

        // Otra sesión lee lo guardado.
        let again = KeyringManager::new(path.clone());
        assert_eq!(again.get("mcp:s1").await.unwrap().as_deref(), Some("{\"env\":{}}"));
        again.delete("p1").await.unwrap();
        assert_eq!(KeyringManager::new(path.clone()).get("p1").await.unwrap(), None);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
