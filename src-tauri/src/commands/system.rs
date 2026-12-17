use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub async fn open_external(
    app: AppHandle,
    url: String,
) -> Result<(), String> {
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn show_item_in_folder(
    app: AppHandle,
    path: String,
) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(std::path::Path::new(&path))
        .map_err(|e| e.to_string())
}

/// Guarda texto en un archivo que el usuario elige en el diálogo del sistema.
/// Devuelve la ruta, o None si cancela. La ruta la elige siempre el usuario, nunca la página.
#[tauri::command]
pub async fn export_file(
    app: tauri::AppHandle,
    default_name: String,
    content: String,
    extension: String,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let ext = extension.trim_start_matches('.').to_string();
    let label = match ext.as_str() {
        "md" => "Markdown",
        "html" => "HTML",
        _ => "Archivo",
    };
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().set_file_name(&default_name).add_filter(label, &[ext.as_str()]).blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    std::fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Abre el diálogo de impresión de la ventana principal (desde ahí se puede guardar como PDF).
#[tauri::command]
pub async fn print_window(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    let w = app.get_webview_window("main").ok_or("No se encontró la ventana")?;
    w.print().map_err(|e| e.to_string())
}
