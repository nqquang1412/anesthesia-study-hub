//! Các lệnh Tauri chọn và nhập bộ câu hỏi GMHS (tích hợp sẵn và tệp ZIP Windows/Android).

use crate::commands::ScopedDirFileCleanupGuard;
use crate::commands::spike::{AppState, DbManager};
use crate::qbank_pin::{PRIVATE_LEN, PRIVATE_SHA256};
use ash_core::qbank::builtin::{BuiltinCatalog, BuiltinQbank, BuiltinStatus};
use ash_core::qbank::{ImportSummary, QBankImportError, import_gmhs_zip};
use ash_core::svg::AshSvgRenderer;
use ash_storage::StorageLayout;
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::State;

type TempZipCleanupGuard = ScopedDirFileCleanupGuard;

fn import_gmhs_zip_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    renderer: &AshSvgRenderer,
    zip_path: &Path,
) -> Result<ImportSummary, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    db_manager.with_conn_mut(|conn| {
        import_gmhs_zip(conn, layout, renderer, zip_path, now_ms).map_err(|e| e.to_string())
    })
}

#[cfg(feature = "private-qa-qbank")]
const BUILTIN: Option<&[u8]> = Some(include_bytes!(concat!(
    env!("OUT_DIR"),
    "/private-qbank.bin"
)));
#[cfg(not(feature = "private-qa-qbank"))]
const BUILTIN: Option<&[u8]> = None;

const BUILTIN_QUESTIONS: usize = 6_741;
static BUILTIN_CATALOG: std::sync::OnceLock<Result<BuiltinCatalog, ()>> =
    std::sync::OnceLock::new();
// Bound the peak memory of concurrent renderer requests to one decoded package.
static BUILTIN_JOB: Mutex<()> = Mutex::new(());

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltinInfo {
    status: &'static str,
    question_count: usize,
    sha256: Option<&'static str>,
}

fn verify_builtin(bytes: &[u8], renderer: &AshSvgRenderer) -> Result<BuiltinQbank, ()> {
    BuiltinQbank::verify(
        bytes,
        PRIVATE_LEN,
        PRIVATE_SHA256,
        BUILTIN_QUESTIONS,
        renderer,
    )
    .map_err(|_| ())
}

#[tauri::command]
pub async fn gmhs_builtin_qbank_info(state: State<'_, AppState>) -> Result<BuiltinInfo, String> {
    let Some(bytes) = BUILTIN else {
        return Ok(BuiltinInfo {
            status: "unavailable",
            question_count: 0,
            sha256: None,
        });
    };
    let db = Arc::clone(&state.db_manager);
    let renderer = Arc::clone(&state.svg_renderer);
    tokio::task::spawn_blocking(move || {
        let _job = BUILTIN_JOB.lock().map_err(|_| "builtin_failed")?;
        // Cache the identity, never the decoded content or mutable database status.
        let catalog = BUILTIN_CATALOG
            .get_or_init(|| verify_builtin(bytes, &renderer).map(|bank| bank.catalog()))
            .as_ref()
            .map_err(|_| "builtin_invalid")?;
        let status = db
            .with_conn(|conn| catalog.status(conn).map_err(|_| String::new()))
            .map_err(|_| "builtin_failed")?;
        Ok(BuiltinInfo {
            status: match status {
                BuiltinStatus::Available => "available",
                BuiltinStatus::Installed => "installed",
                BuiltinStatus::Conflict => "conflict",
            },
            question_count: BUILTIN_QUESTIONS,
            sha256: Some(PRIVATE_SHA256),
        })
    })
    .await
    .map_err(|_| "builtin_failed")?
}

#[tauri::command]
pub async fn gmhs_import_builtin_qbank(
    state: State<'_, AppState>,
) -> Result<ImportSummary, String> {
    let bytes = BUILTIN.ok_or("builtin_unavailable")?;
    let db = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let renderer = Arc::clone(&state.svg_renderer);
    tokio::task::spawn_blocking(move || {
        let _job = BUILTIN_JOB.lock().map_err(|_| "builtin_failed")?;
        let bank = verify_builtin(bytes, &renderer).map_err(|_| "builtin_invalid")?;
        let now = crate::commands::current_epoch_ms().map_err(|_| "builtin_failed")?;
        let result = db
            .with_conn_mut(|conn| Ok(bank.install(conn, &layout, now)))
            .map_err(|_| "builtin_failed")?;
        result.map_err(|err| {
            match err {
                QBankImportError::AlreadyInstalled => "builtin_installed",
                QBankImportError::EditionConflict(_)
                | QBankImportError::EditionDowngrade { .. } => "builtin_conflict",
                _ => "builtin_failed",
            }
            .to_owned()
        })
    })
    .await
    .map_err(|_| "builtin_failed")?
}

#[tauri::command]
pub async fn qbank_pick_gmhs_zip_windows() -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        let picked = tokio::task::spawn_blocking(crate::platform::win_dialog::pick_zip_open_dialog)
            .await
            .map_err(|e| format!("join pick_zip_open_dialog failed: {e}"))??;
        Ok(picked.map(|path| path.display().to_string()))
    }
    #[cfg(not(windows))]
    Err("Chỉ hỗ trợ chọn đường dẫn GMHS trên Windows".into())
}

#[tauri::command]
pub async fn qbank_import_gmhs_zip(
    state: State<'_, AppState>,
    path: String,
) -> Result<ImportSummary, String> {
    let zip_path =
        crate::commands::validate_input_file_path(&path, Some(&state.storage_layout.root))?;
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let renderer = Arc::clone(&state.svg_renderer);

    tokio::task::spawn_blocking(move || {
        import_gmhs_zip_blocking(&db_manager, &layout, &renderer, &zip_path)
    })
    .await
    .map_err(|e| format!("join qbank_import_gmhs_zip failed: {e}"))?
}

#[tauri::command]
pub async fn qbank_pick_and_import_gmhs_zip_android(
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<ImportSummary, String> {
    let picked = ash_android_bridge::pick_and_import_zip(&webview, "qbank_import")
        .await
        .map_err(|e| e.to_string())?;
    let cleanup_guard =
        TempZipCleanupGuard::new(&picked.dest_path, &state.storage_layout.tmp_dir);
    let zip_path = crate::commands::validate_input_file_path(
        &picked.dest_path,
        Some(&state.storage_layout.tmp_dir),
    )?;

    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let renderer = Arc::clone(&state.svg_renderer);

    tokio::task::spawn_blocking(move || {
        let _guard = cleanup_guard;
        import_gmhs_zip_blocking(&db_manager, &layout, &renderer, &zip_path)
    })
    .await
    .map_err(|e| format!("join qbank_pick_and_import_gmhs_zip_android failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{validate_input_file_path, validate_output_file_path};
    use ash_storage::resolve_windows_data_root;

    #[test]
    fn rejects_invalid_and_traversal_user_paths() {
        for bad in ["", "   ", "foo\0bar.zip", r"\\server\share\a.zip", "../a.zip"] {
            assert!(
                validate_input_file_path(bad, None).is_err(),
                "input validator should reject {bad:?}"
            );
            assert!(
                validate_output_file_path(bad, None).is_err(),
                "output validator should reject {bad:?}"
            );
        }
    }

    #[test]
    fn temp_zip_cleanup_guard_never_deletes_parent_traversal_or_outside_files() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();

        let victim_file = layout.secrets_dir.join("keep_me.txt");
        std::fs::write(&victim_file, b"must survive").unwrap();

        // Both forward-slash and backslash traversal strings pointing out of tmp_dir must be disarmed.
        let slash_traversal = format!("{}/../secrets/keep_me.txt", layout.tmp_dir.display());
        drop(TempZipCleanupGuard::new(&slash_traversal, &layout.tmp_dir));
        assert!(
            victim_file.is_file(),
            "TempZipCleanupGuard must never delete tmp/../victim"
        );

        let backslash_traversal = format!("{}\\..\\secrets\\keep_me.txt", layout.tmp_dir.display());
        drop(TempZipCleanupGuard::new(
            &backslash_traversal,
            &layout.tmp_dir,
        ));
        assert!(
            victim_file.is_file(),
            "TempZipCleanupGuard must never delete tmp\\..\\victim"
        );

        // Passing tmp_dir itself or an adjacent directory prefix must also do nothing.
        drop(TempZipCleanupGuard::new(
            &layout.tmp_dir.display().to_string(),
            &layout.tmp_dir,
        ));
        assert!(layout.tmp_dir.is_dir());

        // A valid temporary ZIP strictly inside tmp_dir IS removed on Drop.
        let valid_tmp_zip = layout.tmp_dir.join("picked_import.zip");
        std::fs::write(&valid_tmp_zip, b"PK\x05\x06").unwrap();
        #[cfg(windows)]
        let valid_raw = valid_tmp_zip.display().to_string().to_uppercase();
        #[cfg(not(windows))]
        let valid_raw = valid_tmp_zip.display().to_string();

        drop(TempZipCleanupGuard::new(&valid_raw, &layout.tmp_dir));
        assert!(
            !valid_tmp_zip.exists(),
            "valid temporary ZIP inside tmp_dir should be cleaned up on Drop"
        );
    }
}
