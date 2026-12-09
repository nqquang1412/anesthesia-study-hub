pub mod commands;
pub mod protocols;

use ash_core::library::{DEFAULT_TILE_CACHE_MAX_BYTES, PdfEngine};
use ash_storage::StorageLayout;
use commands::spike::AppState;
#[cfg(not(target_os = "android"))]
use std::path::PathBuf;
use std::sync::Arc;
use tauri::Manager;

#[cfg(not(target_os = "android"))]
fn resolve_desktop_project_root() -> Result<PathBuf, String> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--ash-project-root" {
            if let Some(val) = args.next() {
                return Ok(PathBuf::from(val));
            }
            return Err("missing value for --ash-project-root".into());
        }
        if let Some(val) = arg.strip_prefix("--ash-project-root=") {
            return Ok(PathBuf::from(val));
        }
    }

    if let Ok(exe_path) = std::env::current_exe()
        && let Some(exe_dir) = exe_path.parent()
    {
        let cfg_file = exe_dir.join("ash-project-root.txt");
        if cfg_file.is_file() {
            let raw = std::fs::read_to_string(&cfg_file)
                .map_err(|e| format!("read {}: {e}", cfg_file.display()))?;
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                return Ok(PathBuf::from(trimmed));
            }
        }
    }

    std::env::current_dir().map_err(|e| format!("resolve current_dir failed: {e}"))
}

fn init_storage_layout<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) -> Result<StorageLayout, String> {
    #[cfg(target_os = "android")]
    {
        let data_dir = _app
            .path()
            .app_local_data_dir()
            .map_err(|e| format!("resolve app_local_data_dir failed: {e}"))?;
        let files_dir = if data_dir.ends_with("files") {
            data_dir
        } else {
            let candidate = data_dir.join("files");
            std::fs::create_dir_all(&candidate)
                .map_err(|e| format!("create android files dir failed: {e}"))?;
            candidate
        };
        ash_storage::resolve_android_data_root(&files_dir).map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let root = resolve_desktop_project_root()?;
        ash_storage::resolve_windows_data_root(&root).map_err(|e| e.to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(ash_android_bridge::init_saf())
        .plugin(ash_android_bridge::init_key_sealer())
        .setup(|app| {
            let storage_layout = init_storage_layout(app.handle())?;
            let pdf_engine = Arc::new(
                PdfEngine::new(None, DEFAULT_TILE_CACHE_MAX_BYTES)
                    .map_err(|e| format!("initialize PdfEngine failed: {e}"))?,
            );

            let platform = if cfg!(target_os = "android") {
                "android"
            } else {
                "windows"
            };

            app.manage(AppState {
                pdf_engine,
                storage_layout,
                platform,
            });
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("ashpdf", |ctx, request, responder| {
            if request.method() == http::Method::OPTIONS {
                let resp = http::Response::builder()
                    .status(http::StatusCode::NO_CONTENT)
                    .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .header(http::header::ACCESS_CONTROL_ALLOW_METHODS, "GET, OPTIONS")
                    .header(http::header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
                    .body(Vec::new())
                    .expect("preflight response builder must succeed");
                responder.respond(resp);
                return;
            }

            let engine = Arc::clone(&ctx.app_handle().state::<AppState>().pdf_engine);
            let uri_path = request.uri().path().to_string();
            let query = request.uri().query().map(str::to_string);

            tauri::async_runtime::spawn_blocking(move || {
                let response = protocols::ashpdf::handle_ashpdf_request(
                    engine,
                    &uri_path,
                    query.as_deref(),
                );
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            commands::spike::spike_get_runtime_info,
            commands::spike::spike_open_pdf_path,
            commands::spike::spike_get_page_text_layout,
            commands::spike::spike_get_pdf_metrics,
            commands::spike::spike_close_book,
            commands::spike::spike_pick_and_import_pdf,
            commands::spike::spike_seal_unseal_self_check,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Anesthesia Study Hub");
}
