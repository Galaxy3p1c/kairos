use crate::commands::settings;
use crate::tools::skills::{self, Skill};
use crate::AppState;
use std::path::Path;
use std::sync::Arc;
use tauri::State;

/// Skills instaladas por el usuario en Kairos.
#[tauri::command]
pub async fn list_skills(state: State<'_, Arc<AppState>>, workspace: Option<String>) -> Result<Vec<Skill>, String> {
    let settings = settings::load(&state).await.unwrap_or_default();
    Ok(skills::discover(&state.skills_dir, workspace.as_deref(), &settings.disabled_skills))
}

/// Contenido de SKILL.md de una skill instalada.
#[tauri::command]
pub async fn read_skill(state: State<'_, Arc<AppState>>, path: String) -> Result<String, String> {
    let dir = Path::new(&path);
    if !skills::is_skill_path(dir, &state.skills_dir, None) {
        return Err("No es una skill instalada".into());
    }
    std::fs::read_to_string(dir.join("SKILL.md")).map_err(|e| e.to_string())
}

/// Copia una carpeta con SKILL.md a la carpeta de skills de Kairos.
#[tauri::command]
pub async fn install_skill(state: State<'_, Arc<AppState>>, source: String) -> Result<Skill, String> {
    let src = Path::new(&source);
    if !src.join("SKILL.md").is_file() {
        return Err("La carpeta no contiene un archivo SKILL.md".into());
    }
    let skill = skills::load_skill(src, "kairos").ok_or("No se pudo leer SKILL.md")?;
    let folder: String = skill
        .name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let dest = state.skills_dir.join(if folder.is_empty() { "skill".into() } else { folder });
    if dest.exists() {
        return Err(format!("Ya hay una skill instalada con el nombre «{}»", skill.name));
    }
    skills::copy_dir(src, &dest).map_err(|e| e.to_string())?;
    skills::load_skill(&dest, "kairos").ok_or_else(|| "No se pudo instalar".into())
}

/// Elimina una skill de la carpeta de Kairos (las de ~/.claude o del proyecto no se tocan).
#[tauri::command]
pub async fn delete_skill(state: State<'_, Arc<AppState>>, path: String) -> Result<(), String> {
    let dir = Path::new(&path).canonicalize().map_err(|e| e.to_string())?;
    let root = state.skills_dir.canonicalize().map_err(|e| e.to_string())?;
    if dir.parent() != Some(root.as_path()) || !dir.join("SKILL.md").is_file() {
        return Err("Solo se pueden eliminar las skills de la carpeta de Kairos".into());
    }
    std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())
}

/// Ruta de la carpeta de skills de Kairos (se crea si no existe).
#[tauri::command]
pub async fn skills_folder(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    std::fs::create_dir_all(&state.skills_dir).map_err(|e| e.to_string())?;
    Ok(state.skills_dir.to_string_lossy().into_owned())
}
