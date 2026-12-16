//! Skills: carpetas con un SKILL.md (frontmatter `name` y `description` + instrucciones).
//!
//! Solo se usan las que el usuario instala en la carpeta de Kairos (`<datos de la app>/skills`).
//! Las de `~/.claude/skills` o de los proyectos no se cargan: se pueden instalar desde la pestaña Skills.
//!
//! El modelo ve solo nombre y descripción; carga las instrucciones con `use_skill`
//! cuando las necesita y lee el resto de archivos con `read_skill_file`.

use anyhow::{anyhow, bail, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

use crate::providers::ToolSpec;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub name: String,
    pub description: String,
    pub path: String,
    /// "project" | "kairos" | "claude"
    pub source: String,
    pub enabled: bool,
    /// Archivos de la skill (rutas relativas), sin contar SKILL.md.
    pub files: Vec<String>,
}

/// Lee el frontmatter YAML sencillo de SKILL.md: claves de primer nivel, con valores
/// en línea, entre comillas o en bloque (`>`, `>-`, `|`, `|-`).
pub fn parse_frontmatter(text: &str) -> (Vec<(String, String)>, String) {
    let text = text.trim_start_matches('\u{feff}');
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (vec![], text.to_string());
    }
    let mut fm: Vec<&str> = Vec::new();
    let mut body_start = None;
    let mut offset = text.find('\n').map(|i| i + 1).unwrap_or(text.len());
    for line in lines {
        let next = offset + line.len() + 1;
        if line.trim() == "---" {
            body_start = Some(next.min(text.len()));
            break;
        }
        fm.push(line);
        offset = next;
    }
    let Some(body_start) = body_start else { return (vec![], text.to_string()) };

    let mut out = Vec::new();
    let mut i = 0;
    while i < fm.len() {
        let line = fm[i];
        i += 1;
        if line.starts_with(' ') || line.starts_with('\t') || line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once(':') else { continue };
        let key = key.trim().to_string();
        let value = value.trim();
        let parsed = if matches!(value, ">" | ">-" | "|" | "|-" | ">+" | "|+") {
            let mut block = Vec::new();
            while i < fm.len() && (fm[i].starts_with(' ') || fm[i].starts_with('\t') || fm[i].trim().is_empty()) {
                block.push(fm[i].trim());
                i += 1;
            }
            if value.starts_with('>') {
                block.iter().filter(|l| !l.is_empty()).cloned().collect::<Vec<_>>().join(" ")
            } else {
                block.join("\n").trim_end().to_string()
            }
        } else {
            let v = value.trim();
            if (v.starts_with('"') && v.ends_with('"') && v.len() >= 2) || (v.starts_with('\'') && v.ends_with('\'') && v.len() >= 2) {
                v[1..v.len() - 1].replace("\\\"", "\"").replace("''", "'")
            } else {
                v.to_string()
            }
        };
        out.push((key, parsed));
    }
    (out, text[body_start..].trim_start_matches(['\r', '\n']).to_string())
}

fn list_files(dir: &Path, base: &Path, out: &mut Vec<String>, depth: usize) {
    if depth > 4 || out.len() > 200 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = entries.filter_map(|e| e.ok()).collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name == "node_modules" || name == "__pycache__" {
            continue;
        }
        let path = e.path();
        if path.is_dir() {
            list_files(&path, base, out, depth + 1);
        } else if let Ok(rel) = path.strip_prefix(base) {
            let rel = rel.to_string_lossy().into_owned();
            if rel != "SKILL.md" {
                out.push(rel);
            }
        }
    }
}

/// Lee una skill de su carpeta.
pub fn load_skill(dir: &Path, source: &str) -> Option<Skill> {
    let text = std::fs::read_to_string(dir.join("SKILL.md")).ok()?;
    let (fm, _) = parse_frontmatter(&text);
    let get = |k: &str| fm.iter().find(|(key, _)| key == k).map(|(_, v)| v.clone());
    let name = get("name")
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    let mut files = Vec::new();
    list_files(dir, dir, &mut files, 0);
    Some(Skill {
        name: name.trim().to_string(),
        description: get("description").unwrap_or_default().trim().to_string(),
        path: dir.to_string_lossy().into_owned(),
        source: source.into(),
        enabled: true,
        files,
    })
}

/// Carpetas donde buscar: solo la de Kairos (las instaladas por el usuario).
pub fn roots(kairos_dir: &Path, _workspace: Option<&str>) -> Vec<(PathBuf, &'static str)> {
    vec![(kairos_dir.to_path_buf(), "kairos")]
}

pub fn discover(kairos_dir: &Path, workspace: Option<&str>, disabled: &[String]) -> Vec<Skill> {
    let mut skills: Vec<Skill> = Vec::new();
    for (root, source) in roots(kairos_dir, workspace) {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        let mut dirs: Vec<PathBuf> = entries.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_dir()).collect();
        dirs.sort();
        for dir in dirs {
            if let Some(mut skill) = load_skill(&dir, source) {
                if skills.iter().any(|s| s.name == skill.name) {
                    continue;
                }
                skill.enabled = !disabled.contains(&skill.name);
                skills.push(skill);
            }
        }
    }
    skills
}

/// ¿Está `path` dentro de alguna carpeta de skills conocida?
pub fn is_skill_path(path: &Path, kairos_dir: &Path, workspace: Option<&str>) -> bool {
    let Ok(p) = path.canonicalize() else { return false };
    roots(kairos_dir, workspace)
        .iter()
        .any(|(root, _)| root.canonicalize().map(|r| p.starts_with(r)).unwrap_or(false))
}

pub fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            name: "use_skill".into(),
            description: "Carga las instrucciones completas de una skill de la lista de skills disponibles. \
                Úsala en cuanto la tarea del usuario encaje con la descripción de una skill, antes de responder."
                .into(),
            input_schema: json!({
                "type": "object",
                "properties": { "name": { "type": "string", "description": "Nombre exacto de la skill" } },
                "required": ["name"]
            }),
        },
        ToolSpec {
            name: "read_skill_file".into(),
            description: "Lee un archivo auxiliar de una skill (plantillas, referencias, scripts) por su ruta relativa.".into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "Nombre de la skill" },
                    "path": { "type": "string", "description": "Ruta relativa dentro de la carpeta de la skill" }
                },
                "required": ["name", "path"]
            }),
        },
    ]
}

/// Texto que se añade al system prompt con las skills disponibles.
pub fn system_note(skills: &[Skill]) -> Option<String> {
    let enabled: Vec<&Skill> = skills.iter().filter(|s| s.enabled).take(80).collect();
    if enabled.is_empty() {
        return None;
    }
    let mut note = String::from(
        "Skills disponibles (paquetes de instrucciones especializadas). Si la petición encaja con una, \
         llama a use_skill con su nombre y sigue sus instrucciones:\n",
    );
    for s in enabled {
        let desc: String = s.description.chars().take(400).collect();
        note.push_str(&format!("- {}: {}\n", s.name, desc));
    }
    Some(note)
}

/// Contenido de una skill tal como lo recibe el modelo.
pub fn render(skill: &Skill) -> Result<String> {
    let text = std::fs::read_to_string(Path::new(&skill.path).join("SKILL.md"))?;
    let (_, body) = parse_frontmatter(&text);
    let mut out = format!("# Skill: {}\nCarpeta: {}\n\n{}", skill.name, skill.path, body.trim());
    if !skill.files.is_empty() {
        out.push_str("\n\n---\nArchivos de la skill (léelos con read_skill_file; para ejecutar scripts usa run_command con la ruta absoluta):\n");
        for f in &skill.files {
            out.push_str(&format!("- {f}\n"));
        }
    }
    Ok(out)
}

pub fn execute(skills: &[Skill], name: &str, input: &Value) -> Result<String> {
    let skill_name = input["name"].as_str().ok_or_else(|| anyhow!("Falta el parámetro «name»"))?;
    let skill = skills
        .iter()
        .find(|s| s.enabled && s.name == skill_name)
        .ok_or_else(|| anyhow!("No hay ninguna skill activa llamada «{skill_name}»"))?;
    match name {
        "use_skill" => render(skill),
        "read_skill_file" => {
            let rel = input["path"].as_str().ok_or_else(|| anyhow!("Falta el parámetro «path»"))?;
            let root = Path::new(&skill.path).canonicalize()?;
            let full = root.join(rel).canonicalize().with_context(|| format!("No existe: {rel}"))?;
            if !full.starts_with(&root) {
                bail!("La ruta está fuera de la carpeta de la skill");
            }
            let meta = std::fs::metadata(&full)?;
            if meta.len() > 1_000_000 {
                bail!("El archivo es demasiado grande ({} bytes)", meta.len());
            }
            let text = String::from_utf8(std::fs::read(&full)?).map_err(|_| anyhow!("No es un archivo de texto"))?;
            Ok(super::builtin::truncate(text, super::builtin::MAX_OUTPUT_CHARS))
        }
        other => bail!("Herramienta desconocida: {other}"),
    }
}

/// Copia recursiva de una carpeta.
pub fn copy_dir(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') || name == "node_modules" {
            continue;
        }
        let src = entry.path();
        let dst = to.join(&name);
        let ft = entry.file_type()?;
        if ft.is_dir() {
            copy_dir(&src, &dst)?;
        } else if ft.is_file() {
            std::fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frontmatter() {
        let text = "---\nname: replica-build\ndescription: >-\n  Rebuilds an app\n  screen by screen.\nlicense: \"MIT\"\n---\n\n# Título\nCuerpo";
        let (fm, body) = parse_frontmatter(text);
        assert_eq!(fm[0], ("name".into(), "replica-build".into()));
        assert_eq!(fm[1].1, "Rebuilds an app screen by screen.");
        assert_eq!(fm[2].1, "MIT");
        assert_eq!(body, "# Título\nCuerpo");
        let (fm, body) = parse_frontmatter("sin frontmatter");
        assert!(fm.is_empty());
        assert_eq!(body, "sin frontmatter");
    }

    #[test]
    fn discovers_and_runs_skills() {
        let base = std::env::temp_dir().join(format!("kairos-skills-{}", std::process::id()));
        let dir = base.join("saludo");
        std::fs::create_dir_all(dir.join("ref")).unwrap();
        std::fs::write(dir.join("SKILL.md"), "---\nname: saludar\ndescription: Saluda con estilo\n---\nDi hola.").unwrap();
        std::fs::write(dir.join("ref/frases.txt"), "¡Buenas!").unwrap();

        let skills = discover(&base, None, &[]);
        let s = skills.iter().find(|s| s.name == "saludar").unwrap();
        assert_eq!(s.source, "kairos");
        assert_eq!(s.files, vec!["ref/frases.txt".to_string()]);

        let out = execute(&skills, "use_skill", &json!({"name": "saludar"})).unwrap();
        assert!(out.contains("Di hola.") && out.contains("ref/frases.txt"));
        let f = execute(&skills, "read_skill_file", &json!({"name": "saludar", "path": "ref/frases.txt"})).unwrap();
        assert_eq!(f, "¡Buenas!");
        assert!(execute(&skills, "read_skill_file", &json!({"name": "saludar", "path": "../../../etc/passwd"})).is_err());

        let off = discover(&base, None, &["saludar".into()]);
        assert!(!off.iter().find(|s| s.name == "saludar").unwrap().enabled);
        assert!(system_note(&off).map(|n| !n.contains("saludar")).unwrap_or(true));
        std::fs::remove_dir_all(&base).unwrap();
    }
}
