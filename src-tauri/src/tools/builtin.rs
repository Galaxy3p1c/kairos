//! Herramientas integradas: búsqueda web, lectura de páginas, archivos y comandos.

use anyhow::{anyhow, bail, Context, Result};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::providers::{FileChange, ToolSpec};

/// Límite de texto que se devuelve al modelo por cada herramienta.
pub const MAX_OUTPUT_CHARS: usize = 30_000;

pub fn truncate(mut s: String, max: usize) -> String {
    if s.chars().count() > max {
        s = s.chars().take(max).collect();
        s.push_str("\n\n[… salida recortada …]");
    }
    s
}

fn spec(name: &str, description: &str, schema: Value) -> ToolSpec {
    ToolSpec { name: name.into(), description: description.into(), input_schema: schema }
}

pub fn web_specs() -> Vec<ToolSpec> {
    vec![
        spec(
            "web_search",
            "Busca en internet y devuelve títulos, enlaces y fragmentos de los resultados. Úsala para información actual.",
            json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Texto a buscar" },
                    "max_results": { "type": "integer", "description": "Número de resultados (1-10)", "default": 6 }
                },
                "required": ["query"]
            }),
        ),
        spec(
            "fetch_url",
            "Descarga una página web (http/https) y devuelve su texto legible.",
            json!({
                "type": "object",
                "properties": { "url": { "type": "string", "description": "URL completa" } },
                "required": ["url"]
            }),
        ),
    ]
}

pub fn file_specs() -> Vec<ToolSpec> {
    vec![
        spec(
            "list_directory",
            "Lista el contenido de una carpeta. Solo funciona dentro de las carpetas autorizadas.",
            json!({
                "type": "object",
                "properties": { "path": { "type": "string", "description": "Ruta absoluta de la carpeta" } },
                "required": ["path"]
            }),
        ),
        spec(
            "read_file",
            "Lee un archivo de texto. Solo funciona dentro de las carpetas autorizadas. En archivos grandes, \
             lee solo el trozo que necesitas con offset y limit (por ejemplo, tras localizarlo con search_files). \
             No vuelvas a leer un archivo que ya tienes en la conversación salvo que haya cambiado.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Ruta absoluta del archivo" },
                    "offset": { "type": "integer", "description": "Primera línea a leer, contando desde 1 (opcional)" },
                    "limit": { "type": "integer", "description": "Número máximo de líneas a leer (opcional)" }
                },
                "required": ["path"]
            }),
        ),
        spec(
            "search_files",
            "Busca un texto o expresión regular en los archivos de una carpeta (como rg/grep) y devuelve ruta:línea: texto. \
             Ignora .git, node_modules, target, dist y build. Úsala para localizar código antes de leer archivos enteros.",
            json!({
                "type": "object",
                "properties": {
                    "pattern": { "type": "string", "description": "Expresión regular (sintaxis de Rust regex)" },
                    "path": { "type": "string", "description": "Carpeta o archivo donde buscar (ruta absoluta)" },
                    "glob": { "type": "string", "description": "Filtrar por extensión o nombre, p. ej. \"*.tsx\" o \"*.rs\" (opcional)" },
                    "ignore_case": { "type": "boolean", "description": "Sin distinguir mayúsculas (por defecto false)" }
                },
                "required": ["pattern", "path"]
            }),
        ),
        spec(
            "edit_file",
            "Edita un archivo existente sustituyendo un fragmento exacto por otro. Es la forma preferida de cambiar código: \
             lee antes el archivo, copia en old_string el texto exacto (con su sangría) y con contexto suficiente para que sea único.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Ruta absoluta del archivo" },
                    "old_string": { "type": "string", "description": "Texto exacto a sustituir; debe aparecer una sola vez salvo con replace_all" },
                    "new_string": { "type": "string", "description": "Texto nuevo" },
                    "replace_all": { "type": "boolean", "description": "Sustituir todas las apariciones (por defecto false)" }
                },
                "required": ["path", "old_string", "new_string"]
            }),
        ),
        spec(
            "write_file",
            "Crea un archivo nuevo o lo reescribe entero. Para cambiar parte de un archivo existente usa edit_file. Solo funciona dentro de las carpetas autorizadas.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Ruta absoluta del archivo" },
                    "content": { "type": "string", "description": "Contenido completo del archivo" }
                },
                "required": ["path", "content"]
            }),
        ),
    ]
}

/// Lista de tareas del agente: el modelo la manda al empezar un trabajo de varios pasos
/// y cada vez que cambia el estado de una tarea. Kairos la dibuja; no hace nada más.
pub fn task_spec() -> ToolSpec {
    spec(
        "update_tasks",
        "Muestra al usuario la lista de tareas de tu trabajo y su estado. Llámala al empezar una petición de 3 o más pasos \
         (después de entenderla, antes de cambiar nada) y de nuevo cuando una tarea empiece o termine, enviando siempre la lista completa. \
         Solo una tarea en curso a la vez. No la uses para preguntas o cambios de un solo paso.",
        json!({
            "type": "object",
            "properties": {
                "tasks": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "title": { "type": "string", "description": "Tarea, corta y en infinitivo («Añadir el botón de exportar»)" },
                            "status": { "type": "string", "enum": ["pending", "in_progress", "done"] }
                        },
                        "required": ["title", "status"]
                    }
                }
            },
            "required": ["tasks"]
        }),
    )
}

/// Preguntar al usuario en vez de inventar. Kairos pausa la respuesta hasta que contesta.
pub fn ask_spec() -> ToolSpec {
    spec(
        "ask_user",
        "Pregunta al usuario y espera su respuesta. Úsala solo cuando falte un dato que únicamente él sabe \
         (qué quiere exactamente, datos, nombres, rutas, credenciales, preferencias) o cuando elegir mal salga caro o sea \
         difícil de deshacer. No inventes ni supongas esos datos: pregunta. En decisiones técnicas o de diseño con una opción \
         razonable (framework, estructura, colores), elige la más sencilla, sigue y di qué elegiste. \
         Haz una sola pregunta clara y ofrece de 2 a 4 opciones cortas cuando existan (el usuario también puede escribir otra respuesta). \
         No la uses para pedir permiso para usar herramientas, para dudas que puedes resolver tú mirando el proyecto o la web, ni al final de una respuesta.",
        json!({
            "type": "object",
            "properties": {
                "question": { "type": "string", "description": "La pregunta, en el idioma del usuario" },
                "options": {
                    "type": "array",
                    "description": "Respuestas posibles (opcional, de 2 a 4)",
                    "items": {
                        "type": "object",
                        "properties": {
                            "label": { "type": "string", "description": "Respuesta corta" },
                            "description": { "type": "string", "description": "Qué implica (opcional)" }
                        },
                        "required": ["label"]
                    }
                }
            },
            "required": ["question"]
        }),
    )
}

pub fn command_specs() -> Vec<ToolSpec> {
    vec![spec(
        "run_command",
        "Ejecuta un comando de terminal (zsh/sh) en el Mac del usuario y devuelve su salida y código de salida. Tiempo máximo: 2 minutos.",
        json!({
            "type": "object",
            "properties": {
                "command": { "type": "string", "description": "Comando a ejecutar" },
                "cwd": { "type": "string", "description": "Carpeta de trabajo (opcional)" }
            },
            "required": ["command"]
        }),
    )]
}

/// Herramientas integradas que modifican cosas y por tanto se consideran peligrosas.
pub fn is_dangerous(name: &str) -> bool {
    matches!(name, "write_file" | "edit_file" | "run_command")
}

fn str_arg<'a>(input: &'a Value, key: &str) -> Result<&'a str> {
    input[key].as_str().filter(|s| !s.trim().is_empty()).ok_or_else(|| anyhow!("Falta el parámetro «{key}»"))
}

pub async fn execute(client: &reqwest::Client, name: &str, input: &Value, folders: &[String]) -> Result<String> {
    match name {
        "web_search" => {
            let max = input["max_results"].as_u64().unwrap_or(6).clamp(1, 10) as usize;
            web_search(client, str_arg(input, "query")?, max).await
        }
        "fetch_url" => fetch_url(client, str_arg(input, "url")?).await,
        "list_directory" => list_directory(&allowed_path(str_arg(input, "path")?, folders, false)?),
        "read_file" => read_file(
            &allowed_path(str_arg(input, "path")?, folders, false)?,
            input["offset"].as_u64().map(|n| n as usize),
            input["limit"].as_u64().map(|n| n as usize),
        ),
        "search_files" => search_files(
            &allowed_path(str_arg(input, "path")?, folders, false)?,
            str_arg(input, "pattern")?,
            input["glob"].as_str().filter(|g| !g.trim().is_empty()),
            input["ignore_case"].as_bool().unwrap_or(false),
        ),
        "update_tasks" => Ok(task_summary(input)),
        "write_file" | "edit_file" => file_tool(name, input, folders).map(|(out, _)| out),
        "run_command" => {
            let cwd = match input["cwd"].as_str().filter(|s| !s.trim().is_empty()) {
                Some(c) => PathBuf::from(expand_home(c)),
                None => folders.first().map(PathBuf::from).or_else(dirs::home_dir).unwrap_or_else(|| "/".into()),
            };
            run_command(str_arg(input, "command")?, &cwd).await
        }
        other => bail!("Herramienta desconocida: {other}"),
    }
}

// ---------------------------------------------------------------------------
// Web
// ---------------------------------------------------------------------------

static RESULT_LINK: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?s)<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#).unwrap());
static RESULT_SNIPPET: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?s)<a[^>]*class="result__snippet"[^>]*>(.*?)</a>"#).unwrap());

async fn web_search(client: &reqwest::Client, query: &str, max: usize) -> Result<String> {
    let resp = client
        .post("https://html.duckduckgo.com/html/")
        .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15")
        .form(&[("q", query)])
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .context("No se pudo conectar con el buscador")?;
    let html = resp.text().await?;

    let links: Vec<(String, String)> = RESULT_LINK
        .captures_iter(&html)
        .map(|c| (decode_ddg_link(&c[1]), html_to_text(&c[2])))
        .collect();
    let snippets: Vec<String> = RESULT_SNIPPET.captures_iter(&html).map(|c| html_to_text(&c[1])).collect();

    if links.is_empty() {
        bail!("El buscador no devolvió resultados (puede que haya limitado las peticiones automáticas). Prueba otra consulta o usa fetch_url con una URL concreta.");
    }
    let mut out = format!("Resultados para «{query}»:\n");
    for (i, (url, title)) in links.iter().take(max).enumerate() {
        out.push_str(&format!("\n{}. {}\n   {}\n", i + 1, title.trim(), url));
        if let Some(snip) = snippets.get(i) {
            out.push_str(&format!("   {}\n", snip.trim()));
        }
    }
    Ok(out)
}

/// DuckDuckGo envuelve los enlaces en //duckduckgo.com/l/?uddg=<url codificada>.
fn decode_ddg_link(href: &str) -> String {
    let href = decode_entities(href);
    if let Some(pos) = href.find("uddg=") {
        let enc = href[pos + 5..].split('&').next().unwrap_or_default();
        if let Ok(url) = urlencoding::decode(enc) {
            return url.into_owned();
        }
    }
    if href.starts_with("//") {
        format!("https:{href}")
    } else {
        href
    }
}

async fn fetch_url(client: &reqwest::Client, url: &str) -> Result<String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        bail!("Solo se admiten URLs http o https");
    }
    let resp = client
        .get(url)
        .header("User-Agent", "Mozilla/5.0 (Macintosh) Kairos/0.1")
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .with_context(|| format!("No se pudo descargar {url}"))?;
    let status = resp.status();
    let is_html = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|ct| ct.contains("html"))
        .unwrap_or(true);
    let bytes = resp.bytes().await?;
    let body = String::from_utf8_lossy(&bytes[..bytes.len().min(3_000_000)]).into_owned();
    let text = if is_html { html_to_text(&body) } else { body };
    let mut out = format!("URL: {url}\nEstado HTTP: {}\n\n", status.as_u16());
    out.push_str(text.trim());
    Ok(truncate(out, MAX_OUTPUT_CHARS))
}

static STRIP_BLOCKS: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?is)<(script|style|noscript|svg|head|nav|footer)[^>]*>.*?</(script|style|noscript|svg|head|nav|footer)>").unwrap());
static BLOCK_TAGS: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)</?(p|div|br|li|tr|h[1-6]|section|article|ul|ol|table|blockquote|pre)[^>]*>").unwrap());
static ANY_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)<[^>]+>").unwrap());
static SPACES: Lazy<Regex> = Lazy::new(|| Regex::new(r"[ \t\r\f]+").unwrap());
static NEWLINES: Lazy<Regex> = Lazy::new(|| Regex::new(r"\n\s*\n+").unwrap());

pub fn html_to_text(html: &str) -> String {
    let s = STRIP_BLOCKS.replace_all(html, " ");
    let s = BLOCK_TAGS.replace_all(&s, "\n");
    let s = ANY_TAG.replace_all(&s, "");
    let s = decode_entities(&s);
    let s = SPACES.replace_all(&s, " ");
    NEWLINES.replace_all(&s, "\n\n").trim().to_string()
}

fn decode_entities(s: &str) -> String {
    s.replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

// ---------------------------------------------------------------------------
// Archivos (solo dentro de las carpetas autorizadas)
// ---------------------------------------------------------------------------

fn expand_home(p: &str) -> String {
    if let Some(rest) = p.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest).to_string_lossy().into_owned();
        }
    }
    p.to_string()
}

/// Resuelve la ruta y comprueba que esté dentro de alguna carpeta autorizada.
/// Con `for_write`, el archivo puede no existir todavía (se comprueba su carpeta).
fn allowed_path(path: &str, folders: &[String], for_write: bool) -> Result<PathBuf> {
    if folders.is_empty() {
        bail!("No hay carpetas autorizadas. El usuario debe añadir alguna en Configuración → Herramientas.");
    }
    let raw = PathBuf::from(expand_home(path));
    if !raw.is_absolute() {
        bail!("Usa una ruta absoluta (carpetas autorizadas: {})", folders.join(", "));
    }
    let resolved = if for_write && !raw.exists() {
        // Subir hasta el primer ancestro existente para resolver enlaces simbólicos.
        let mut existing = raw.as_path();
        let mut rest = Vec::new();
        while !existing.exists() {
            rest.push(existing.file_name().ok_or_else(|| anyhow!("Ruta no válida"))?.to_owned());
            existing = existing.parent().ok_or_else(|| anyhow!("Ruta no válida"))?;
        }
        let mut base = existing.canonicalize()?;
        for part in rest.iter().rev() {
            if part == ".." {
                bail!("Ruta no válida");
            }
            base.push(part);
        }
        base
    } else {
        raw.canonicalize().with_context(|| format!("No existe: {}", raw.display()))?
    };

    let inside = folders.iter().any(|f| {
        Path::new(&expand_home(f)).canonicalize().map(|root| resolved.starts_with(&root)).unwrap_or(false)
    });
    if !inside {
        bail!(
            "Acceso denegado: {} está fuera de las carpetas autorizadas ({})",
            resolved.display(),
            folders.join(", ")
        );
    }
    Ok(resolved)
}

fn list_directory(path: &Path) -> Result<String> {
    let mut entries: Vec<(bool, String, u64)> = std::fs::read_dir(path)?
        .filter_map(|e| e.ok())
        .map(|e| {
            let meta = e.metadata().ok();
            (
                meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
                e.file_name().to_string_lossy().into_owned(),
                meta.map(|m| m.len()).unwrap_or(0),
            )
        })
        .collect();
    entries.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.to_lowercase().cmp(&b.1.to_lowercase())));
    let mut out = format!("{}\n", path.display());
    for (is_dir, name, size) in entries.iter().take(500) {
        if *is_dir {
            out.push_str(&format!("  {name}/\n"));
        } else {
            out.push_str(&format!("  {name}  ({size} bytes)\n"));
        }
    }
    if entries.len() > 500 {
        out.push_str(&format!("  … y {} más\n", entries.len() - 500));
    }
    Ok(out)
}

fn read_file(path: &Path, offset: Option<usize>, limit: Option<usize>) -> Result<String> {
    let meta = std::fs::metadata(path)?;
    if meta.is_dir() {
        bail!("{} es una carpeta; usa list_directory", path.display());
    }
    if meta.len() > 2_000_000 {
        bail!("El archivo es demasiado grande ({} bytes)", meta.len());
    }
    let bytes = std::fs::read(path)?;
    let text = String::from_utf8(bytes).map_err(|_| anyhow!("No es un archivo de texto"))?;
    if offset.is_none() && limit.is_none() {
        let total = text.lines().count();
        let out = truncate(text, MAX_OUTPUT_CHARS);
        return Ok(if out.ends_with("[… salida recortada …]") {
            format!("{out}\n[El archivo tiene {total} líneas: lee el resto con offset y limit]")
        } else {
            out
        });
    }
    Ok(slice_lines(&text, offset.unwrap_or(1), limit))
}

/// Trozo de un texto por líneas (offset desde 1), con una cabecera que dice qué parte es.
fn slice_lines(text: &str, offset: usize, limit: Option<usize>) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let total = lines.len();
    let start = offset.max(1).min(total.max(1)) - 1;
    let end = limit.map_or(total, |l| (start + l.max(1)).min(total));
    let body = lines.get(start..end).unwrap_or(&[]).join("\n");
    truncate(format!("[líneas {}-{} de {total}]\n{body}", start + 1, end), MAX_OUTPUT_CHARS)
}

/// Carpetas que no se recorren al buscar ni al resumir un proyecto.
pub const SKIP_DIRS: [&str; 12] =
    [".git", "node_modules", "target", "dist", "build", ".next", ".venv", "venv", "__pycache__", ".turbo", ".cache", "coverage"];

/// ¿Cumple `name` un filtro sencillo tipo «*.rs», «*.{ts,tsx}» o «Cargo.toml»?
fn glob_match(glob: &str, name: &str) -> bool {
    let glob = glob.trim().trim_start_matches("**/");
    if let Some(rest) = glob.strip_prefix("*.") {
        let exts: Vec<&str> = rest.trim_start_matches('{').trim_end_matches('}').split(',').map(str::trim).collect();
        return exts.iter().any(|e| name.ends_with(&format!(".{e}")));
    }
    if let Some(suffix) = glob.strip_prefix('*') {
        return name.ends_with(suffix);
    }
    name == glob
}

fn search_files(root: &Path, pattern: &str, glob: Option<&str>, ignore_case: bool) -> Result<String> {
    const MAX_MATCHES: usize = 200;
    const MAX_FILES: usize = 20_000;
    let re = regex::RegexBuilder::new(pattern)
        .case_insensitive(ignore_case)
        .build()
        .with_context(|| format!("Expresión no válida: {pattern}"))?;
    let mut out = String::new();
    let mut matches = 0;
    let mut files = 0;
    let mut stack = vec![root.to_path_buf()];
    'walk: while let Some(path) = stack.pop() {
        if path.is_dir() {
            let Ok(entries) = std::fs::read_dir(&path) else { continue };
            let mut children: Vec<PathBuf> = entries.filter_map(|e| e.ok()).map(|e| e.path()).collect();
            children.sort();
            for child in children.into_iter().rev() {
                let name = child.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                if child.is_dir() && SKIP_DIRS.contains(&name.as_str()) {
                    continue;
                }
                stack.push(child);
            }
            continue;
        }
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        if glob.is_some_and(|g| !glob_match(g, &name)) {
            continue;
        }
        files += 1;
        if files > MAX_FILES {
            out.push_str("[… demasiados archivos: acota la carpeta …]\n");
            break;
        }
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if meta.len() > 1_000_000 {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else { continue }; // binarios: se saltan
        let rel = path.strip_prefix(root).unwrap_or(&path).display().to_string();
        let rel = if rel.is_empty() { path.display().to_string() } else { rel };
        for (i, line) in text.lines().enumerate() {
            if re.is_match(line) {
                let line = line.trim();
                let line: String = line.chars().take(240).collect();
                out.push_str(&format!("{rel}:{}: {line}\n", i + 1));
                matches += 1;
                if matches >= MAX_MATCHES {
                    out.push_str(&format!("[… más de {MAX_MATCHES} coincidencias: afina la búsqueda …]\n"));
                    break 'walk;
                }
            }
        }
    }
    if matches == 0 {
        return Ok(format!("Sin coincidencias de «{pattern}» en {}", root.display()));
    }
    Ok(truncate(format!("Rutas relativas a {}\n{out}", root.display()), MAX_OUTPUT_CHARS))
}

/// Respuesta de update_tasks para el modelo: el estado en una línea.
fn task_summary(input: &Value) -> String {
    let tasks = input["tasks"].as_array().cloned().unwrap_or_default();
    let done = tasks.iter().filter(|t| t["status"] == "done").count();
    let current = tasks.iter().find(|t| t["status"] == "in_progress").and_then(|t| t["title"].as_str());
    match current {
        Some(c) => format!("Lista de tareas mostrada al usuario ({done}/{} hechas; en curso: {c}).", tasks.len()),
        None => format!("Lista de tareas mostrada al usuario ({done}/{} hechas).", tasks.len()),
    }
}

/// Árbol compacto de un proyecto (hasta `max` entradas), para no tener que explorarlo con list_directory.
pub fn project_tree(root: &Path, max: usize) -> String {
    fn walk(dir: &Path, depth: usize, prefix: &str, out: &mut Vec<String>, max: usize) {
        if depth > 3 || out.len() >= max {
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut items: Vec<(bool, String, PathBuf)> = entries
            .filter_map(|e| e.ok())
            .map(|e| (e.path().is_dir(), e.file_name().to_string_lossy().into_owned(), e.path()))
            .filter(|(is_dir, name, _)| !(*is_dir && (SKIP_DIRS.contains(&name.as_str()) || name.starts_with('.'))))
            .filter(|(_, name, _)| name != ".DS_Store")
            .collect();
        items.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.to_lowercase().cmp(&b.1.to_lowercase())));
        for (is_dir, name, path) in items {
            if out.len() >= max {
                out.push(format!("{prefix}…"));
                return;
            }
            if is_dir {
                out.push(format!("{prefix}{name}/"));
                walk(&path, depth + 1, &format!("{prefix}  "), out, max);
            } else {
                out.push(format!("{prefix}{name}"));
            }
        }
    }
    let mut out = Vec::new();
    walk(root, 0, "", &mut out, max);
    out.join("\n")
}

// ---------------------------------------------------------------------------
// Escritura de archivos (con registro del cambio para el diff y deshacer)
// ---------------------------------------------------------------------------

/// Tamaño máximo para guardar el antes/después de un archivo (más grande: sin diff ni deshacer).
const MAX_CHANGE_BYTES: usize = 400_000;

/// write_file y edit_file. Devuelve el texto para el modelo y el cambio realizado.
pub fn file_tool(name: &str, input: &Value, folders: &[String]) -> Result<(String, Option<FileChange>)> {
    let path = allowed_path(str_arg(input, "path")?, folders, name == "write_file")?;
    let before = match std::fs::read(&path) {
        Ok(bytes) => Some(String::from_utf8(bytes).map_err(|_| anyhow!("No es un archivo de texto"))?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.into()),
    };

    let (after, summary) = if name == "write_file" {
        let content = input["content"].as_str().ok_or_else(|| anyhow!("Falta el parámetro «content»"))?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let verb = if before.is_some() { "reescrito" } else { "creado" };
        (content.to_string(), format!("Archivo {verb}: {} ({} bytes)", path.display(), content.len()))
    } else {
        let current = before.as_deref().ok_or_else(|| anyhow!("No existe: {}", path.display()))?;
        let old = input["old_string"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| anyhow!("Falta el parámetro «old_string»"))?;
        let new = input["new_string"].as_str().ok_or_else(|| anyhow!("Falta el parámetro «new_string»"))?;
        let all = input["replace_all"].as_bool().unwrap_or(false);
        let count = current.matches(old).count();
        if count == 0 {
            bail!("No se encontró old_string en {}. Vuelve a leer el archivo y copia el texto exacto, con su sangría.", path.display());
        }
        if count > 1 && !all {
            bail!("old_string aparece {count} veces en {}: añade más contexto para que sea único o usa replace_all.", path.display());
        }
        let after = if all { current.replace(old, new) } else { current.replacen(old, new, 1) };
        let n = if all { count } else { 1 };
        (after, format!("Archivo editado: {} ({n} {})", path.display(), if n == 1 { "cambio" } else { "cambios" }))
    };

    std::fs::write(&path, &after)?;
    let small = after.len() <= MAX_CHANGE_BYTES && before.as_ref().map_or(true, |b| b.len() <= MAX_CHANGE_BYTES);
    let change = (small && before.as_deref() != Some(after.as_str())).then(|| FileChange {
        path: path.to_string_lossy().into_owned(),
        before,
        after,
        reverted: false,
    });
    Ok((summary, change))
}

/// Deshace un cambio si el archivo sigue tal como lo dejó la herramienta.
pub fn revert_change(change: &FileChange) -> Result<()> {
    let path = Path::new(&change.path);
    let current = std::fs::read_to_string(path).ok();
    if current.as_deref() != Some(change.after.as_str()) {
        bail!("El archivo ha cambiado después; no se puede deshacer automáticamente.");
    }
    match &change.before {
        Some(text) => std::fs::write(path, text)?,
        None => std::fs::remove_file(path)?,
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Comandos
// ---------------------------------------------------------------------------

/// PATH del shell de login del usuario: las apps de macOS abiertas desde el Finder
/// reciben un PATH mínimo y no encontrarían `npx`, `brew`, `python3`…
pub static USER_PATH: Lazy<String> = Lazy::new(|| {
    if cfg!(windows) {
        return std::env::var("PATH").unwrap_or_default();
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let from_shell = std::process::Command::new(&shell)
        .args(["-ilc", "printf '%s' \"$PATH\""])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.lines().last().unwrap_or_default().trim().to_string())
        .filter(|s| s.contains('/'));
    let current = std::env::var("PATH").unwrap_or_default();
    let base = from_shell.unwrap_or(current);
    format!("{base}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")
});

/// En Windows, que un proceso hijo no abra su propia ventana de consola.
pub fn hide_console(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Shell con el que se ejecutan los comandos: `cmd /C` en Windows, `$SHELL -c` en macOS y Linux.
fn shell_command(command: &str) -> tokio::process::Command {
    if cfg!(windows) {
        let mut cmd = tokio::process::Command::new("cmd");
        cmd.arg("/C").arg(command);
        hide_console(&mut cmd);
        cmd
    } else {
        let default = if cfg!(target_os = "macos") { "/bin/zsh" } else { "/bin/sh" };
        let shell = std::env::var("SHELL").unwrap_or_else(|_| default.into());
        let mut cmd = tokio::process::Command::new(shell);
        cmd.arg("-c").arg(command);
        cmd
    }
}

async fn run_command(command: &str, cwd: &Path) -> Result<String> {
    let mut cmd = shell_command(command);
    cmd.current_dir(cwd)
        .env("PATH", USER_PATH.as_str())
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(120), cmd.output())
        .await
        .map_err(|_| anyhow!("El comando superó el tiempo máximo de 2 minutos"))?
        .with_context(|| format!("No se pudo ejecutar en {}", cwd.display()))?;

    let mut out = format!("$ {command}\n(carpeta: {})\ncódigo de salida: {}\n", cwd.display(), output.status.code().unwrap_or(-1));
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !stdout.trim().is_empty() {
        out.push_str(&format!("\n--- stdout ---\n{}", stdout.trim_end()));
    }
    if !stderr.trim().is_empty() {
        out.push_str(&format!("\n--- stderr ---\n{}", stderr.trim_end()));
    }
    Ok(truncate(out, MAX_OUTPUT_CHARS))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn html_text_and_links() {
        let html = "<html><head><title>x</title></head><body><script>var a</script><p>Hola &amp; adiós</p><div>Mundo</div></body></html>";
        assert_eq!(html_to_text(html), "Hola & adiós\n\nMundo");
        assert_eq!(
            decode_ddg_link("//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&amp;rut=x"),
            "https://example.com/a?b=1"
        );
    }

    #[test]
    fn edit_write_and_revert() {
        let dir = std::env::temp_dir().join(format!("kairos-edit-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let folders = vec![dir.to_string_lossy().into_owned()];
        let file = dir.join("a.txt");
        let path = file.to_string_lossy().into_owned();

        // Crear
        let (_, c) = file_tool("write_file", &json!({"path": path, "content": "uno\ndos\ndos\n"}), &folders).unwrap();
        let created = c.unwrap();
        assert_eq!(created.before, None);

        // Editar: ambiguo, luego único, luego todos
        assert!(file_tool("edit_file", &json!({"path": path, "old_string": "dos", "new_string": "2"}), &folders).is_err());
        assert!(file_tool("edit_file", &json!({"path": path, "old_string": "tres", "new_string": "3"}), &folders).is_err());
        let (out, c) = file_tool("edit_file", &json!({"path": path, "old_string": "uno", "new_string": "1"}), &folders).unwrap();
        assert!(out.contains("1 cambio"));
        let edit = c.unwrap();
        assert_eq!(edit.before.as_deref(), Some("uno\ndos\ndos\n"));
        file_tool("edit_file", &json!({"path": path, "old_string": "dos", "new_string": "2", "replace_all": true}), &folders).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "1\n2\n2\n");

        // Deshacer solo si el archivo no cambió después
        assert!(revert_change(&edit).is_err());
        let (_, last) = file_tool("edit_file", &json!({"path": path, "old_string": "1", "new_string": "uno"}), &folders).unwrap();
        revert_change(&last.unwrap()).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "1\n2\n2\n");

        // Deshacer la creación borra el archivo (forzando el estado que dejó)
        std::fs::write(&file, &created.after).unwrap();
        revert_change(&created).unwrap();
        assert!(!file.exists());

        // Fuera de las carpetas autorizadas
        assert!(file_tool("write_file", &json!({"path": "/tmp/fuera-kairos.txt", "content": "x"}), &folders).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn folder_sandbox() {
        let dir = std::env::temp_dir().join(format!("nexus-test-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("sub/a.txt"), "hola").unwrap();
        let folders = vec![dir.to_string_lossy().into_owned()];

        assert!(allowed_path(&dir.join("sub/a.txt").to_string_lossy(), &folders, false).is_ok());
        assert!(allowed_path(&dir.join("nuevo/b.txt").to_string_lossy(), &folders, true).is_ok());
        assert!(allowed_path("/etc/passwd", &folders, false).is_err());
        assert!(allowed_path(&dir.join("sub/../../fuera.txt").to_string_lossy(), &folders, true).is_err());
        assert!(allowed_path("relativa.txt", &folders, false).is_err());
        assert!(allowed_path("/tmp/x", &[], false).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn runs_commands() {
        let out = run_command("echo hola && echo error >&2; exit 3", &std::env::temp_dir()).await.unwrap();
        assert!(out.contains("código de salida: 3"));
        assert!(out.contains("hola"));
        assert!(out.contains("error"));
    }

    #[test]
    fn reads_line_ranges() {
        let text = "a\nb\nc\nd\ne";
        assert_eq!(slice_lines(text, 2, Some(2)), "[líneas 2-3 de 5]\nb\nc");
        assert_eq!(slice_lines(text, 4, None), "[líneas 4-5 de 5]\nd\ne");
        assert_eq!(slice_lines(text, 99, Some(3)), "[líneas 5-5 de 5]\ne");
    }

    #[test]
    fn matches_simple_globs() {
        assert!(glob_match("*.rs", "main.rs"));
        assert!(glob_match("*.{ts,tsx}", "App.tsx"));
        assert!(!glob_match("*.ts", "App.tsx"));
        assert!(glob_match("Cargo.toml", "Cargo.toml"));
        assert!(glob_match("**/*.md", "README.md"));
    }

    #[test]
    fn searches_files_and_skips_dependencies() {
        let base = std::env::temp_dir().join(format!("kairos-search-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("src")).unwrap();
        std::fs::create_dir_all(base.join("node_modules/pkg")).unwrap();
        std::fs::write(base.join("src/app.ts"), "const a = 1\nexport function hola() {}\n").unwrap();
        std::fs::write(base.join("src/notes.md"), "hola en markdown\n").unwrap();
        std::fs::write(base.join("node_modules/pkg/index.js"), "function hola() {}\n").unwrap();

        let out = search_files(&base, "hola", None, false).unwrap();
        assert!(out.contains("app.ts:2:"));
        assert!(out.contains("notes.md:1:"));
        assert!(!out.contains("node_modules"));

        let only_ts = search_files(&base, "HOLA", Some("*.ts"), true).unwrap();
        assert!(only_ts.contains("app.ts:2:") && !only_ts.contains("notes.md"));

        let tree = project_tree(&base, 50);
        assert!(tree.contains("src/") && tree.contains("app.ts") && !tree.contains("node_modules"));
        let _ = std::fs::remove_dir_all(&base);
    }
}
