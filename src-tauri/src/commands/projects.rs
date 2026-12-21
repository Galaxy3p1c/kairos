//! Proyectos del chat (como los Proyectos de Claude): agrupan conversaciones y comparten
//! instrucciones y archivos de conocimiento, que se añaden a cada conversación del proyecto.
//! En Kairos Code el equivalente es el archivo KAIROS.md de la carpeta: un proyecto puede
//! importar sus instrucciones de ahí.

use crate::providers::{Block, ChatMessage, Role};
use crate::AppState;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::Row;
use std::sync::Arc;
use tauri::State;
use uuid::Uuid;

/// Tamaño máximo de cada archivo de conocimiento (en bytes, ya decodificado).
const MAX_FILE_BYTES: usize = 10 * 1024 * 1024;
/// Texto máximo de los archivos de texto que se meten en las instrucciones.
const MAX_KNOWLEDGE_CHARS: usize = 300_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub instructions: Option<String>,
    pub file_count: i64,
    pub conversation_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub mime_type: String,
    pub size: i64,
    pub created_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPayload {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub instructions: Option<String>,
}

fn clean(s: Option<String>) -> Option<String> {
    s.map(|t| t.trim().to_string()).filter(|t| !t.is_empty())
}

#[tauri::command]
pub async fn list_projects(state: State<'_, Arc<AppState>>) -> Result<Vec<Project>, String> {
    let rows = sqlx::query(
        "SELECT p.id, p.name, p.description, p.instructions, p.created_at, p.updated_at,
                (SELECT COUNT(*) FROM project_files f WHERE f.project_id = p.id) AS file_count,
                (SELECT COUNT(*) FROM conversations c WHERE c.project_id = p.id AND c.archived_at IS NULL) AS conversation_count
         FROM projects p ORDER BY p.updated_at DESC",
    )
    .fetch_all(state.db.pool())
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|r| Project {
            id: r.get("id"),
            name: r.get("name"),
            description: r.get("description"),
            instructions: r.get("instructions"),
            file_count: r.get("file_count"),
            conversation_count: r.get("conversation_count"),
            created_at: r.get::<Option<i64>, _>("created_at").unwrap_or(0) * 1000,
            updated_at: r.get::<Option<i64>, _>("updated_at").unwrap_or(0) * 1000,
        })
        .collect())
}

#[tauri::command]
pub async fn create_project(state: State<'_, Arc<AppState>>, data: ProjectPayload) -> Result<String, String> {
    let name = data.name.trim();
    if name.is_empty() {
        return Err("Ponle un nombre al proyecto".into());
    }
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().timestamp();
    sqlx::query("INSERT INTO projects (id, name, description, instructions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(name)
        .bind(clean(data.description))
        .bind(clean(data.instructions))
        .bind(now)
        .bind(now)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
pub async fn update_project(state: State<'_, Arc<AppState>>, id: String, data: ProjectPayload) -> Result<(), String> {
    let name = data.name.trim();
    if name.is_empty() {
        return Err("Ponle un nombre al proyecto".into());
    }
    sqlx::query("UPDATE projects SET name = ?, description = ?, instructions = ?, updated_at = ? WHERE id = ?")
        .bind(name)
        .bind(clean(data.description))
        .bind(clean(data.instructions))
        .bind(Utc::now().timestamp())
        .bind(&id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Borra el proyecto y sus archivos; sus conversaciones se quedan, fuera de cualquier proyecto.
#[tauri::command]
pub async fn delete_project(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    let mut tx = state.db.pool().begin().await.map_err(|e| e.to_string())?;
    sqlx::query("UPDATE conversations SET project_id = NULL WHERE project_id = ?").bind(&id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM project_files WHERE project_id = ?").bind(&id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM projects WHERE id = ?").bind(&id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn list_project_files(state: State<'_, Arc<AppState>>, project_id: String) -> Result<Vec<ProjectFile>, String> {
    let rows = sqlx::query("SELECT id, project_id, name, mime_type, size, created_at FROM project_files WHERE project_id = ? ORDER BY created_at")
        .bind(&project_id)
        .fetch_all(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|r| ProjectFile {
            id: r.get("id"),
            project_id: r.get("project_id"),
            name: r.get("name"),
            mime_type: r.get("mime_type"),
            size: r.get("size"),
            created_at: r.get::<Option<i64>, _>("created_at").unwrap_or(0) * 1000,
        })
        .collect())
}

/// Añade un archivo de conocimiento (`data`: data URL o base64).
#[tauri::command]
pub async fn add_project_file(
    state: State<'_, Arc<AppState>>,
    project_id: String,
    name: String,
    mime_type: String,
    data: String,
) -> Result<(), String> {
    use base64::Engine;
    let b64 = data.split_once("base64,").map(|(_, b)| b).unwrap_or(&data).trim().to_string();
    let bytes = base64::engine::general_purpose::STANDARD.decode(&b64).map_err(|_| "El archivo no es válido".to_string())?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err(format!("{name} supera los 10 MB"));
    }
    if !supported(&mime_type) {
        return Err(format!("{name}: solo se admiten texto, código, PDF e imágenes"));
    }
    let now = Utc::now().timestamp();
    sqlx::query("INSERT INTO project_files (id, project_id, name, mime_type, data, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(&project_id)
        .bind(&name)
        .bind(&mime_type)
        .bind(&b64)
        .bind(bytes.len() as i64)
        .bind(now)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query("UPDATE projects SET updated_at = ? WHERE id = ?").bind(now).bind(&project_id).execute(state.db.pool()).await.ok();
    Ok(())
}

#[tauri::command]
pub async fn delete_project_file(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    sqlx::query("DELETE FROM project_files WHERE id = ?").bind(&id).execute(state.db.pool()).await.map_err(|e| e.to_string())?;
    Ok(())
}

/// Mete una conversación del chat en un proyecto (o la saca, con `None`).
#[tauri::command]
pub async fn set_conversation_project(
    state: State<'_, Arc<AppState>>,
    conversation_id: String,
    project_id: Option<String>,
) -> Result<(), String> {
    sqlx::query("UPDATE conversations SET project_id = ? WHERE id = ? AND mode = 'chat'")
        .bind(project_id.filter(|p| !p.is_empty()))
        .bind(&conversation_id)
        .execute(state.db.pool())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Instrucciones de KAIROS.md (o CLAUDE.md…) de una carpeta, para importarlas a un proyecto.
#[tauri::command]
pub async fn read_folder_memory(folder: String) -> Result<Option<String>, String> {
    Ok(crate::commands::messages::project_memory(std::path::Path::new(&folder)).map(|(_, text)| text))
}

fn is_text(mime: &str) -> bool {
    mime.starts_with("text/")
        || matches!(
            mime,
            "application/json" | "application/javascript" | "application/typescript" | "application/x-yaml" | "application/toml" | "application/xml" | "application/x-shellscript"
        )
}

fn supported(mime: &str) -> bool {
    is_text(mime) || mime == "application/pdf" || matches!(mime, "image/png" | "image/jpeg" | "image/webp" | "image/gif")
}

/// Lo que el proyecto añade a una conversación: texto para el system prompt
/// (instrucciones + archivos de texto) y bloques (PDF e imágenes) para el primer mensaje.
pub struct ProjectContext {
    pub system: String,
    pub blocks: Vec<Block>,
}

pub async fn context_for(pool: &sqlx::SqlitePool, conversation_id: &str) -> Option<ProjectContext> {
    let row = sqlx::query(
        "SELECT p.id, p.name, p.instructions FROM conversations c JOIN projects p ON p.id = c.project_id WHERE c.id = ? AND c.mode = 'chat'",
    )
    .bind(conversation_id)
    .fetch_optional(pool)
    .await
    .ok()??;
    let project_id: String = row.get("id");
    let name: String = row.get("name");
    let instructions: Option<String> = row.get("instructions");
    let files = sqlx::query("SELECT name, mime_type, data FROM project_files WHERE project_id = ? ORDER BY created_at")
        .bind(&project_id)
        .fetch_all(pool)
        .await
        .unwrap_or_default();
    let files: Vec<(String, String, String)> = files.iter().map(|r| (r.get("name"), r.get("mime_type"), r.get("data"))).collect();
    Some(build_context(&name, instructions.as_deref(), &files))
}

fn build_context(name: &str, instructions: Option<&str>, files: &[(String, String, String)]) -> ProjectContext {
    use base64::Engine;
    let mut system = format!("Esta conversación pertenece al proyecto «{name}».");
    if let Some(text) = instructions.map(str::trim).filter(|t| !t.is_empty()) {
        system.push_str(&format!("\n\nInstrucciones del proyecto (síguelas):\n\n{text}"));
    }
    let mut blocks = Vec::new();
    let mut used = 0;
    let mut knowledge = String::new();
    for (fname, mime, data) in files {
        if is_text(mime) {
            let text = base64::engine::general_purpose::STANDARD
                .decode(data)
                .ok()
                .map(|b| String::from_utf8_lossy(&b).into_owned())
                .unwrap_or_default();
            let room = MAX_KNOWLEDGE_CHARS.saturating_sub(used);
            if room == 0 {
                knowledge.push_str(&format!("\n<archivo nombre=\"{fname}\">(no cabe: el conocimiento del proyecto es demasiado grande)</archivo>\n"));
                continue;
            }
            let mut cut: String = text.chars().take(room).collect();
            used += cut.chars().count();
            if cut.len() < text.len() {
                cut.push_str("\n…(recortado)");
            }
            knowledge.push_str(&format!("\n<archivo nombre=\"{fname}\">\n{cut}\n</archivo>\n"));
        } else if mime == "application/pdf" {
            blocks.push(Block::Document { media_type: mime.clone(), data: data.clone(), name: fname.clone() });
        } else {
            blocks.push(Block::Image { media_type: mime.clone(), data: data.clone() });
        }
    }
    if !knowledge.is_empty() || !blocks.is_empty() {
        system.push_str(
            "\n\nConocimiento del proyecto: archivos que el usuario ha añadido para que los uses como referencia. \
             Cítalos por su nombre cuando los uses y no inventes lo que no dicen.",
        );
        system.push_str(&knowledge);
        if !blocks.is_empty() {
            system.push_str("\n(Los PDF e imágenes del proyecto van al principio de la conversación.)");
        }
    }
    ProjectContext { system, blocks }
}

/// Pone los PDF e imágenes del proyecto al principio del primer mensaje del usuario.
pub fn prepend_blocks(messages: &mut [ChatMessage], blocks: Vec<Block>) {
    if blocks.is_empty() {
        return;
    }
    if let Some(first) = messages.iter_mut().find(|m| m.role == Role::User) {
        let mut all = vec![Block::Text("[Archivos de conocimiento del proyecto]".into())];
        all.extend(blocks);
        all.append(&mut first.blocks);
        first.blocks = all;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;

    #[test]
    fn project_context_has_instructions_and_files() {
        let b64 = |s: &str| base64::engine::general_purpose::STANDARD.encode(s);
        let files = vec![
            ("notas.md".to_string(), "text/markdown".to_string(), b64("El presupuesto es 300 €")),
            ("informe.pdf".to_string(), "application/pdf".to_string(), "JVBERi0=".to_string()),
        ];
        let ctx = build_context("Viaje", Some("Responde en tono cercano"), &files);
        assert!(ctx.system.contains("«Viaje»"));
        assert!(ctx.system.contains("tono cercano"));
        assert!(ctx.system.contains("<archivo nombre=\"notas.md\">") && ctx.system.contains("300 €"));
        assert_eq!(ctx.blocks.len(), 1);

        let mut msgs = vec![ChatMessage::text(Role::User, "hola")];
        prepend_blocks(&mut msgs, ctx.blocks);
        assert!(matches!(&msgs[0].blocks[1], Block::Document { name, .. } if name == "informe.pdf"));
        assert!(matches!(msgs[0].blocks.last(), Some(Block::Text(t)) if t == "hola"));
    }
}
