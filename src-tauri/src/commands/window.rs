use tauri::{AppHandle, Manager};

#[tauri::command]
pub async fn minimize_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.minimize().map_err(|e| e.to_string())
    } else {
        Err("Main window not found".into())
    }
}

#[tauri::command]
pub async fn maximize_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.maximize().map_err(|e| e.to_string())
    } else {
        Err("Main window not found".into())
    }
}

#[tauri::command]
pub async fn close_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.close().map_err(|e| e.to_string())
    } else {
        Err("Main window not found".into())
    }
}

#[tauri::command]
pub async fn show_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())
    } else {
        Err("Main window not found".into())
    }
}

#[tauri::command]
pub async fn hide_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.hide().map_err(|e| e.to_string())
    } else {
        Err("Main window not found".into())
    }
}

#[tauri::command]
pub async fn is_window_maximized(app: AppHandle) -> Result<bool, String> {
    if let Some(window) = app.get_webview_window("main") {
        window.is_maximized().map_err(|e| e.to_string())
    } else {
        Err("Main window not found".into())
    }
}

/// Muestra u oculta la ventana rápida (atajo global).
pub fn toggle_quick_window(app: &AppHandle) {
    let Some(quick) = app.get_webview_window("quick") else { return };
    if quick.is_visible().unwrap_or(false) {
        let _ = quick.hide();
    } else {
        let _ = quick.center();
        let _ = quick.show();
        let _ = quick.set_focus();
        let _ = tauri::Emitter::emit_to(app, "quick", "quick-open", ());
    }
}

#[tauri::command]
pub async fn hide_quick_window(app: AppHandle) -> Result<(), String> {
    if let Some(quick) = app.get_webview_window("quick") {
        quick.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Envía la pregunta de la ventana rápida a la ventana principal y la trae al frente.
#[tauri::command]
pub async fn quick_submit(app: AppHandle, text: String) -> Result<(), String> {
    if let Some(quick) = app.get_webview_window("quick") {
        let _ = quick.hide();
    }
    let main = app.get_webview_window("main").ok_or("No se encontró la ventana principal")?;
    let _ = main.unminimize();
    main.show().map_err(|e| e.to_string())?;
    main.set_focus().map_err(|e| e.to_string())?;
    tauri::Emitter::emit_to(&app, "main", "quick-ask", text).map_err(|e| e.to_string())
}
