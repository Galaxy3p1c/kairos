use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};
use std::str::FromStr;

/// Atajos globales (funcionan aunque la app no tenga el foco).
/// El de la ventana rápida (Cmd/Ctrl+Shift+Q) se registra al arrancar en `lib.rs`.
fn accelerator(action: &str) -> Result<&'static str, String> {
    Ok(match action {
        "quick-window" => crate::QUICK_WINDOW_SHORTCUT,
        "dictation" => "CmdOrCtrl+Shift+D",
        _ => return Err(format!("Acción de atajo desconocida: {action}")),
    })
}

#[tauri::command]
pub async fn register_global_hotkey(app: AppHandle, action: String) -> Result<(), String> {
    let shortcut = Shortcut::from_str(accelerator(&action)?).map_err(|e| e.to_string())?;
    let gs = app.global_shortcut();
    if gs.is_registered(shortcut) {
        return Ok(());
    }
    gs.register(shortcut).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn unregister_global_hotkey(app: AppHandle, action: String) -> Result<(), String> {
    let shortcut = Shortcut::from_str(accelerator(&action)?).map_err(|e| e.to_string())?;
    app.global_shortcut().unregister(shortcut).map_err(|e| e.to_string())
}
