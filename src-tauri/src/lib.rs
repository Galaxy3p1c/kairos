// Nexus - Cliente de chat multi-proveedor
// Tauri v2 + Rust backend

mod commands;
mod database;
mod keyring;
mod pdf;
mod pricing;
mod providers;
mod tools;

use database::Database;
use keyring::KeyringManager;
use providers::ProviderManager;

use std::collections::HashMap;
use std::sync::Arc;
use tauri::Manager;
use tokio::sync::{oneshot, Mutex, Notify};
use tools::ToolRegistry;
use tauri_plugin_global_shortcut::ShortcutState;

/// Atajo global que abre la ventana rápida para preguntar sin abrir la app.
pub const QUICK_WINDOW_SHORTCUT: &str = "Alt+Space";

pub struct AppState {
    pub db: Database,
    pub providers: ProviderManager,
    pub keyring: Arc<KeyringManager>,
    pub tools: ToolRegistry,
    /// Peticiones de permiso pendientes: request_id → respuesta.
    pub approvals: Mutex<HashMap<String, oneshot::Sender<bool>>>,
    /// Preguntas del modelo al usuario pendientes (ask_user): request_id → respuesta.
    pub questions: Mutex<HashMap<String, oneshot::Sender<String>>>,
    /// Respuestas en curso que se pueden detener: conversation_id → aviso.
    pub cancels: Mutex<HashMap<String, Arc<Notify>>>,
    /// Últimos límites de uso informados por cada proveedor (provider_id → límites).
    pub rate_limits: Mutex<HashMap<String, providers::RateLimits>>,
    /// Carpeta de skills propia de Kairos.
    pub skills_dir: std::path::PathBuf,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt::try_init();

    let global_shortcuts = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            if shortcut.into_string().eq_ignore_ascii_case(&normalized_quick_shortcut()) {
                commands::window::toggle_quick_window(app);
            }
        })
        .build();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(global_shortcuts)
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let db = tauri::async_runtime::block_on(async {
                let db = Database::new(app.handle().clone()).await?;
                db.migrate().await?;
                anyhow::Ok(db)
            })?;

            let keyring = Arc::new(KeyringManager::new(app.path().app_data_dir()?.join("secrets.json")));
            let providers = ProviderManager::new(db.pool().clone(), keyring.clone());
            let tools = ToolRegistry::new(db.pool().clone(), keyring.clone());
            let skills_dir = app.path().app_data_dir()?.join("skills");
            let _ = std::fs::create_dir_all(&skills_dir);
            app.manage(Arc::new(AppState {
                db,
                providers,
                keyring,
                tools,
                approvals: Mutex::new(HashMap::new()),
                questions: Mutex::new(HashMap::new()),
                cancels: Mutex::new(HashMap::new()),
                rate_limits: Mutex::new(HashMap::new()),
                skills_dir,
            }));

            // Un atajo ocupado por otra app no debe impedir que Nexus arranque.
            use tauri_plugin_global_shortcut::GlobalShortcutExt;
            if let Err(e) = app.global_shortcut().register(QUICK_WINDOW_SHORTCUT) {
                tracing::warn!("No se pudo registrar el atajo {QUICK_WINDOW_SHORTCUT}: {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::providers::list_providers,
            commands::conversations::search_messages,
            commands::providers::transcribe_audio,
            commands::providers::add_provider,
            commands::providers::update_provider,
            commands::providers::delete_provider,
            commands::providers::test_provider_connection,
            commands::providers::preview_models,
            commands::providers::fetch_models,
            commands::providers::store_api_key,
            commands::providers::get_api_key,
            commands::providers::delete_api_key,
            commands::conversations::create_conversation,
            commands::projects::list_projects,
            commands::projects::create_project,
            commands::projects::update_project,
            commands::projects::delete_project,
            commands::projects::list_project_files,
            commands::projects::add_project_file,
            commands::projects::delete_project_file,
            commands::projects::set_conversation_project,
            commands::projects::read_folder_memory,
            commands::conversations::list_conversations,
            commands::conversations::get_conversation,
            commands::conversations::update_conversation_title,
            commands::conversations::archive_conversation,
            commands::conversations::delete_conversation,
            commands::conversations::set_conversation_workspace,
            commands::conversations::set_conversation_model,
            commands::conversations::set_conversation_pinned,
            commands::conversations::list_workspace_files,
            commands::conversations::read_workspace_file,
            commands::system::export_file,
            commands::system::print_window,
            commands::window::hide_quick_window,
            commands::window::quick_submit,
            commands::messages::send_message,
            commands::messages::stream_message,
            commands::messages::respond_tool_approval,
            commands::messages::answer_question,
            commands::messages::cancel_stream,
            commands::messages::revert_file_change,
            commands::messages::compact_conversation,
            commands::messages::conversation_context,
            commands::messages::open_project_memory,
            commands::skills::list_skills,
            commands::skills::read_skill,
            commands::skills::install_skill,
            commands::skills::delete_skill,
            commands::skills::skills_folder,
            commands::usage::get_usage,
            commands::usage::get_provider_credits,
            commands::mcp::list_mcp_servers,
            commands::mcp::add_mcp_server,
            commands::mcp::update_mcp_server,
            commands::mcp::delete_mcp_server,
            commands::mcp::start_mcp_server,
            commands::mcp::stop_mcp_server,
            commands::settings::get_settings,
            commands::settings::update_settings,
            commands::shortcuts::register_global_hotkey,
            commands::shortcuts::unregister_global_hotkey,
            commands::app::get_app_version,
            commands::app::check_for_updates,
            commands::app::install_update,
            commands::window::minimize_window,
            commands::window::maximize_window,
            commands::window::close_window,
            commands::window::show_window,
            commands::window::hide_window,
            commands::window::is_window_maximized,
            commands::system::open_external,
            commands::system::show_item_in_folder,
            commands::clipboard::write_text,
            commands::clipboard::read_text,
            commands::notifications::send_notification,
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar la aplicación");
}

fn normalized_quick_shortcut() -> String {
    use std::str::FromStr;
    tauri_plugin_global_shortcut::Shortcut::from_str(QUICK_WINDOW_SHORTCUT)
        .map(|s| s.into_string())
        .unwrap_or_default()
}
