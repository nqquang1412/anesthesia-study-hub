//! Các lệnh Tauri sao lưu, kiểm tra tự động hằng ngày và khôi phục kho dữ liệu.

#[cfg(target_os = "android")]
use crate::commands::ScopedDirFileCleanupGuard;
use crate::commands::restore_runtime::{
    PendingRestoreStore, RestorePreflightDto, RestoreRuntimeContext, RestoreTransactionRequest,
    confirm_restore_blocking, execute_restore_transaction, map_backup_error_code,
    preflight_backup_archive_blocking,
};
use crate::commands::spike::{AppState, DbManager};
use crate::protocols::ashmedia::MediaTileCache;
use ash_core::backup::{
    AUTO_BACKUP_KEEP_COUNT, AutoBackupOutcome, BackupEntrySummary, BackupError, BackupOptions,
    RestoreSourceKind, StoreCountsSummary, create_backup_zip,
    ensure_daily_auto_backup_with_snapshot_and_pins, list_verified_backups,
    sanitize_backup_display_name, snapshot_database_for_backup,
};
#[cfg(test)]
use ash_core::backup::restore_backup_zip;
use ash_core::knowledge::KnowledgeIndex;
use ash_core::library::PdfEngine;
use ash_storage::StorageLayout;
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex, RwLock};
use tauri::State;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResultDto {
    pub archive_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    pub archive_sha256: String,
    pub archive_bytes: u64,
    pub file_count: usize,
    pub includes_pdfs: bool,
    pub pruned_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResultDto {
    pub schema_version: i32,
    pub restored_files: usize,
    pub restored_pdfs: usize,
    pub sync_paused: bool,
    pub pre_restore_backup_file: Option<String>,
    pub active_exam_session_id: Option<String>,
    pub recovered_from_locked_store: bool,
    pub cleanup_warning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restored_counts: Option<StoreCountsSummary>,
}

#[cfg(target_os = "android")]
type TempZipCleanupGuard = ScopedDirFileCleanupGuard;

#[cfg(test)]
fn should_prune_backups(archive_path: &Path, backups_dir: &Path) -> Result<bool, String> {
    let abs_archive = std::path::absolute(archive_path)
        .map_err(|e| format!("resolve backup path failed: {e}"))?;
    let abs_backups = std::path::absolute(backups_dir)
        .map_err(|e| format!("resolve backups dir failed: {e}"))?;
    Ok(crate::commands::path_is_strictly_inside_dir(
        &abs_archive,
        &abs_backups,
    ))
}

fn format_utc_timestamps(epoch_ms: i64) -> (String, String) {
    let secs = epoch_ms.div_euclid(1000);
    let millis = epoch_ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);

    let hour = sod / 3600;
    let minute = (sod % 3600) / 60;
    let second = sod % 60;

    // Howard Hinnant's civil-from-days algorithm
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(m <= 2);

    let rfc3339 = format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z");
    let file_stamp = format!("{year:04}{m:02}{d:02}T{hour:02}{minute:02}{second:02}_{millis:03}Z");
    (rfc3339, file_stamp)
}

#[tauri::command]
pub async fn backup_create_archive(
    state: State<'_, AppState>,
    dest_path: Option<String>,
    include_pdfs: bool,
) -> Result<BackupResultDto, String> {
    let now_ms = super::current_epoch_ms()?;
    let (now_rfc3339, file_stamp) = format_utc_timestamps(now_ms);
    let pinned_backups = Arc::clone(&state.pinned_internal_backups);
    let explicit_target = match dest_path {
        Some(raw) => {
            let validated = super::validate_output_file_path(&raw, Some(&state.storage_layout.root))?;
            let pins_snapshot = pinned_backups
                .lock()
                .map_err(|_| "storage_busy".to_string())?
                .clone();
            super::validate_manual_backup_output_path(
                &state.storage_layout,
                &validated,
                &pins_snapshot,
            )?;
            Some(validated)
        }
        None => None,
    };

    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        let _op_guard = db_manager
            .storage_op_lock
            .lock()
            .map_err(|_| "storage_busy".to_string())?;
        db_manager.check_ready()?;
        if db_manager.has_unexpired_active_exam_readonly(now_ms)? {
            return Err("exam_active".into());
        }

        let pins_snapshot = pinned_backups
            .lock()
            .map_err(|_| "storage_busy".to_string())?
            .clone();
        let target_zip = match explicit_target {
            Some(p) => {
                super::validate_manual_backup_output_path(&layout, &p, &pins_snapshot)?;
                p
            }
            None => {
                let mut candidate = layout.backups_dir.join(format!("ash_backup_{file_stamp}.zip"));
                if std::fs::symlink_metadata(&candidate).is_ok() {
                    let suffix = uuid::Uuid::new_v4().simple().to_string();
                    candidate = layout
                        .backups_dir
                        .join(format!("ash_backup_{file_stamp}_{}.zip", &suffix[..8]));
                }
                super::validate_manual_backup_output_path(&layout, &candidate, &pins_snapshot)?;
                candidate
            }
        };

        let res = db_manager.with_conn(|conn| {
            create_backup_zip(
                conn,
                &layout,
                &target_zip,
                BackupOptions { include_pdfs },
                &now_rfc3339,
            )
            .map_err(|e| match &e {
                BackupError::ReservedBackupName(_) => map_backup_error_code(&e),
                _ => e.to_string(),
            })
        })?;

        // Manual backups are user-managed; NEVER auto-prune on Manual creation (`5.3`, `T28`).
        let display_name =
            sanitize_backup_display_name(res.archive_path.file_name().and_then(|n| n.to_str()));
        Ok(BackupResultDto {
            archive_path: res.archive_path.display().to_string(),
            display_name,
            archive_sha256: res.archive_sha256,
            archive_bytes: res.archive_bytes,
            file_count: res.file_count,
            includes_pdfs: res.includes_pdfs,
            pruned_count: 0,
        })
    })
    .await
    .map_err(|e| format!("join backup_create_archive failed: {e}"))?
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn execute_backup_restore(
    db_manager: &DbManager,
    pdf_engine: &PdfEngine,
    media_cache: &Mutex<MediaTileCache>,
    knowledge_index: &RwLock<KnowledgeIndex>,
    knowledge_refresh_lock: &Mutex<()>,
    layout: &StorageLayout,
    validated_zip: &Path,
) -> Result<RestoreResultDto, String> {
    let now_ms = super::current_epoch_ms()?;
    let live_unavailable = !db_manager.is_ready();
    let out = execute_restore_transaction(
        RestoreRuntimeContext {
            db_manager,
            pdf_engine,
            media_cache,
            knowledge_index,
            knowledge_refresh_lock,
            layout,
            background_services: None,
            pinned_internal_backups: None,
        },
        RestoreTransactionRequest {
            zip_path: validated_zip.to_path_buf(),
            expected_archive_identity: None,
            expected_store_generation: None,
            expected_live_store_unavailable: live_unavailable,
            overwrite_ack: true,
            pinned_file_names: std::collections::HashSet::new(),
            unpin_source_after_commit: None,
            now_ms,
        },
        || Ok(()),
        |_, _, _, _| Ok(()),
        None,
    )?;

    Ok(RestoreResultDto {
        schema_version: out.schema_version,
        restored_files: out.restored_files,
        restored_pdfs: out.restored_pdfs,
        sync_paused: out.sync_paused,
        pre_restore_backup_file: sanitize_backup_display_name(
            out.pre_restore_backup_file.as_deref(),
        ),
        active_exam_session_id: out.active_exam_session_id,
        recovered_from_locked_store: out.recovered_from_locked_store,
        cleanup_warning: out.cleanup_warning,
        restored_counts: out.restored_counts,
    })
}

#[tauri::command]
pub async fn backup_list_verified(
    state: State<'_, AppState>,
) -> Result<Vec<BackupEntrySummary>, String> {
    let backups_dir = state.storage_layout.backups_dir.clone();
    tokio::task::spawn_blocking(move || {
        list_verified_backups(&backups_dir).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("join backup_list_verified failed: {e}"))?
}

pub(crate) fn snapshot_db_for_auto_backup(
    db_manager: &DbManager,
    snapshot: ash_core::backup::DailySnapshot<'_>,
) -> Result<i32, BackupError> {
    db_manager
        .with_conn(|conn| snapshot_database_for_backup(conn, snapshot).map_err(|e| e.to_string()))
        .map_err(BackupError::CorruptDatabase)
}

#[tauri::command]
pub async fn backup_run_daily_auto_check(
    state: State<'_, AppState>,
) -> Result<AutoBackupOutcome, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let pinned = Arc::clone(&state.pinned_internal_backups);
    let layout = state.storage_layout.clone();
    tokio::task::spawn_blocking(move || {
        let _op_guard = db_manager
            .storage_op_lock
            .lock()
            .map_err(|_| "storage_busy".to_string())?;
        db_manager.check_ready()?;
        if db_manager.has_unexpired_active_exam_readonly(now_ms)? {
            return Err("exam_active".into());
        }
        let pins = pinned
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        ensure_daily_auto_backup_with_snapshot_and_pins(
            &layout,
            now_ms,
            AUTO_BACKUP_KEEP_COUNT,
            &pins,
            |snap_path| snapshot_db_for_auto_backup(&db_manager, snap_path),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("join backup_run_daily_auto_check failed: {e}"))?
}

#[tauri::command]
pub async fn backup_export_zip_dialog(
    webview: tauri::Webview,
    state: State<'_, AppState>,
    include_pdfs: bool,
) -> Result<Option<BackupResultDto>, String> {
    let now_ms = super::current_epoch_ms()?;
    let (now_rfc3339, file_stamp) = format_utc_timestamps(now_ms);
    let default_name = format!("ash_backup_{file_stamp}.zip");
    let db_manager = Arc::clone(&state.db_manager);
    #[cfg_attr(not(windows), allow(unused_variables))]
    let pinned_backups = Arc::clone(&state.pinned_internal_backups);
    let layout = state.storage_layout.clone();

    // Gate BEFORE opening native save dialog (`9.1`: blocked in RecoveryRequired and Exam active).
    {
        let db_check = Arc::clone(&db_manager);
        tokio::task::spawn_blocking(move || {
            db_check.check_ready()?;
            if db_check.has_unexpired_active_exam_readonly(now_ms)? {
                return Err("exam_active".into());
            }
            Ok::<(), String>(())
        })
        .await
        .map_err(|e| format!("join backup_export_zip_dialog gate failed: {e}"))??;
    }

    #[cfg(target_os = "android")]
    {
        let staged_zip = layout
            .tmp_dir
            .join(format!("ash_backup_export_{}.zip", uuid::Uuid::new_v4()));
        let mut guard =
            ScopedDirFileCleanupGuard::new(&staged_zip.display().to_string(), &layout.tmp_dir);
        let export_path = staged_zip.clone();

        let res = tokio::task::spawn_blocking(move || {
            let _op_guard = db_manager
                .storage_op_lock
                .lock()
                .map_err(|_| "storage_busy".to_string())?;
            db_manager.check_ready()?;
            if db_manager.has_unexpired_active_exam_readonly(now_ms)? {
                return Err("exam_active".into());
            }
            db_manager.with_conn(|conn| {
                create_backup_zip(
                    conn,
                    &layout,
                    &export_path,
                    BackupOptions { include_pdfs },
                    &now_rfc3339,
                )
                .map_err(|e| match &e {
                    BackupError::ReservedBackupName(_) => map_backup_error_code(&e),
                    _ => e.to_string(),
                })
            })
        })
        .await
        .map_err(|e| format!("join backup_export_zip_dialog failed: {e}"))??;

        let saf_res = match ash_android_bridge::export_zip_to_saf(
            &webview,
            &staged_zip.display().to_string(),
            &default_name,
            "backup_export",
        )
        .await
        {
            Ok(r) => r,
            Err(err) => {
                let msg = err.to_string();
                if msg.contains("hủy") {
                    drop(guard);
                    return Ok(None);
                }
                return Err(msg);
            }
        };
        guard.disarm();
        let _ = std::fs::remove_file(&staged_zip);
        let display_name = sanitize_backup_display_name(saf_res.display_name.as_deref());
        return Ok(Some(BackupResultDto {
            archive_path: display_name.clone().unwrap_or_default(),
            display_name,
            archive_sha256: res.archive_sha256,
            archive_bytes: saf_res.byte_length,
            file_count: res.file_count,
            includes_pdfs: res.includes_pdfs,
            pruned_count: 0,
        }));
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = webview;
        #[cfg(windows)]
        let target_zip = {
            let suggested = default_name.clone();
            let picked = tokio::task::spawn_blocking(move || {
                crate::platform::win_dialog::pick_zip_save_dialog(&suggested)
            })
            .await
            .map_err(|e| format!("join pick_zip_save_dialog failed: {e}"))??;
            let Some(picked) = picked else {
                return Ok(None);
            };
            let validated = super::validate_output_file_path(&picked.display().to_string(), None)?;
            let pins_snapshot = pinned_backups
                .lock()
                .map_err(|_| "storage_busy".to_string())?
                .clone();
            super::validate_manual_backup_output_path(&layout, &validated, &pins_snapshot)?;
            validated
        };
        #[cfg(not(windows))]
        let target_zip = {
            let _ = default_name;
            return Err("Chưa hỗ trợ hộp thoại lưu tệp trên nền tảng này".into());
        };

        let res = tokio::task::spawn_blocking(move || {
            let _op_guard = db_manager
                .storage_op_lock
                .lock()
                .map_err(|_| "storage_busy".to_string())?;
            db_manager.check_ready()?;
            if db_manager.has_unexpired_active_exam_readonly(now_ms)? {
                return Err("exam_active".into());
            }
            let pins_snapshot = pinned_backups
                .lock()
                .map_err(|_| "storage_busy".to_string())?
                .clone();
            super::validate_manual_backup_output_path(&layout, &target_zip, &pins_snapshot)?;
            db_manager.with_conn(|conn| {
                create_backup_zip(
                    conn,
                    &layout,
                    &target_zip,
                    BackupOptions { include_pdfs },
                    &now_rfc3339,
                )
                .map_err(|e| match &e {
                    BackupError::ReservedBackupName(_) => map_backup_error_code(&e),
                    _ => e.to_string(),
                })
            })
        })
        .await
        .map_err(|e| format!("join backup_export_zip_dialog failed: {e}"))??;

        let display_name =
            sanitize_backup_display_name(res.archive_path.file_name().and_then(|n| n.to_str()));
        Ok(Some(BackupResultDto {
            archive_path: res.archive_path.display().to_string(),
            display_name,
            archive_sha256: res.archive_sha256,
            archive_bytes: res.archive_bytes,
            file_count: res.file_count,
            includes_pdfs: res.includes_pdfs,
            pruned_count: 0,
        }))
    }
}

async fn precheck_preflight_entry(
    db_manager: &Arc<DbManager>,
    pending_restore: &PendingRestoreStore,
    now_ms: i64,
) -> Result<u64, String> {
    pending_restore.ensure_not_confirming_or_staging()?;
    let db_check = Arc::clone(db_manager);
    tokio::task::spawn_blocking(move || {
        if db_check.is_ready() && db_check.has_unexpired_active_exam_readonly(now_ms)? {
            return Err("exam_active".into());
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| format!("join preflight gate failed: {e}"))??;
    pending_restore.allocate_preflight_generation()
}

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
pub(crate) fn map_android_saf_backup_pick_error(msg: &str) -> Option<String> {
    if msg.contains("hủy") {
        return None;
    }
    if msg.contains("16 GiB")
        || msg.contains("vượt quá giới hạn")
        || msg.contains("Vượt giới hạn")
    {
        return Some("invalid_backup_archive".into());
    }
    if msg.contains("dung lượng") {
        return Some("insufficient_disk_space:0:0".into());
    }
    Some("invalid_backup_archive".into())
}

#[tauri::command]
pub async fn backup_preflight_zip_dialog(
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<Option<RestorePreflightDto>, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let pending_restore = Arc::clone(&state.pending_restore);
    let layout = state.storage_layout.clone();

    let req_gen = precheck_preflight_entry(&db_manager, &pending_restore, now_ms).await?;

    #[cfg(target_os = "android")]
    let (zip_path, saf_temp_path, display_name) = {
        let picked = match ash_android_bridge::pick_and_import_backup_zip(&webview).await {
            Ok(p) => p,
            Err(err) => match map_android_saf_backup_pick_error(&err.to_string()) {
                None => return Ok(None),
                Some(code) => return Err(code),
            },
        };
        let mut temp_guard =
            TempZipCleanupGuard::new(&picked.dest_path, &layout.tmp_dir);
        let validated =
            super::validate_input_file_path(&picked.dest_path, Some(&layout.tmp_dir))?;
        temp_guard.disarm();
        let display_name = sanitize_backup_display_name(picked.display_name.as_deref()).or_else(
            || sanitize_backup_display_name(validated.file_name().and_then(|n| n.to_str())),
        );
        (validated.clone(), Some(validated), display_name)
    };

    #[cfg(not(target_os = "android"))]
    let (zip_path, saf_temp_path, display_name) = {
        let _ = webview;
        #[cfg(windows)]
        let picked = tokio::task::spawn_blocking(crate::platform::win_dialog::pick_zip_open_dialog)
            .await
            .map_err(|e| format!("join pick_zip_open_dialog failed: {e}"))??;
        #[cfg(not(windows))]
        let picked: Option<std::path::PathBuf> =
            return Err("Chưa hỗ trợ hộp thoại chọn tệp trên nền tảng này".into());

        let Some(picked) = picked else {
            return Ok(None);
        };
        let validated = super::validate_input_file_path(&picked.display().to_string(), None)?;
        let display_name =
            sanitize_backup_display_name(validated.file_name().and_then(|n| n.to_str()));
        (validated, None, display_name)
    };

    let pending_clone = (*pending_restore).clone();
    let dto = tokio::task::spawn_blocking(move || {
        preflight_backup_archive_blocking(
            &db_manager,
            &pending_clone,
            &layout,
            req_gen,
            RestoreSourceKind::ExternalZip,
            None,
            saf_temp_path,
            zip_path,
            display_name,
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join backup_preflight_zip_dialog failed: {e}"))??;

    Ok(Some(dto))
}

#[tauri::command]
pub async fn backup_preflight_internal(
    state: State<'_, AppState>,
    file_name: String,
) -> Result<RestorePreflightDto, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let pending_restore = Arc::clone(&state.pending_restore);
    let layout = state.storage_layout.clone();

    let req_gen = precheck_preflight_entry(&db_manager, &pending_restore, now_ms).await?;
    let pending_clone = (*pending_restore).clone();

    tokio::task::spawn_blocking(move || {
        let (zip_path, verified_name) =
            super::validate_internal_backup_zip_path(&layout.backups_dir, &file_name)?;
        preflight_backup_archive_blocking(
            &db_manager,
            &pending_clone,
            &layout,
            req_gen,
            RestoreSourceKind::InternalBackup,
            Some(verified_name.clone()),
            None,
            zip_path,
            Some(verified_name),
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join backup_preflight_internal failed: {e}"))?
}

#[tauri::command]
pub async fn backup_confirm_restore(
    state: State<'_, AppState>,
    token: String,
    overwrite_ack: bool,
) -> Result<RestoreResultDto, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let media_cache = Arc::clone(&state.media_cache);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();
    let background_services = Arc::clone(&state.background_services);
    let pinned_internal_backups = Arc::clone(&state.pinned_internal_backups);
    let pending_restore = (*state.pending_restore).clone();

    let out = tokio::task::spawn_blocking(move || {
        confirm_restore_blocking(
            &db_manager,
            &pdf_engine,
            &media_cache,
            &knowledge_index,
            &knowledge_refresh_lock,
            &layout,
            Some(&background_services),
            &pinned_internal_backups,
            &pending_restore,
            &token,
            overwrite_ack,
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join backup_confirm_restore failed: {e}"))??;

    Ok(RestoreResultDto {
        schema_version: out.schema_version,
        restored_files: out.restored_files,
        restored_pdfs: out.restored_pdfs,
        sync_paused: out.sync_paused,
        pre_restore_backup_file: sanitize_backup_display_name(
            out.pre_restore_backup_file.as_deref(),
        ),
        active_exam_session_id: out.active_exam_session_id,
        recovered_from_locked_store: out.recovered_from_locked_store,
        cleanup_warning: out.cleanup_warning,
        restored_counts: out.restored_counts,
    })
}

#[tauri::command]
pub async fn backup_cancel_restore_preflight(
    state: State<'_, AppState>,
    token: String,
) -> Result<(), String> {
    let pending_restore = (*state.pending_restore).clone();
    tokio::task::spawn_blocking(move || pending_restore.cancel_ticket(&token))
        .await
        .map_err(|e| format!("join backup_cancel_restore_preflight failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{validate_input_file_path, validate_output_file_path};
    use crate::protocols::ashmedia::{DEFAULT_MEDIA_CACHE_MAX_BYTES, MediaTileCache};
    use ash_storage::resolve_windows_data_root;
    use std::sync::Mutex;

    #[test]
    fn db_manager_releases_lock_during_restore_and_clears_media_cache() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = DbManager::open(&db_path, &layout.backups_dir).unwrap();

        db_manager
            .with_conn_mut(|conn| {
                conn.execute(
                    "INSERT INTO flashcard_decks (
                        id, name, description, color_token, sort_order, is_default, created_ms, updated_ms
                    ) VALUES ('deck-1', 'Airway', NULL, NULL, 0, 1, 100, 100)",
                    [],
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();

        let backup_zip = layout.backups_dir.join("test_backup.zip");
        db_manager
            .with_conn(|conn| {
                create_backup_zip(
                    conn,
                    &layout,
                    &backup_zip,
                    BackupOptions {
                        include_pdfs: false,
                    },
                    "2026-12-09T15:51:52Z",
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();

        db_manager
            .with_conn_mut(|conn| {
                conn.execute(
                    "INSERT INTO flashcard_decks (
                        id, name, description, color_token, sort_order, is_default, created_ms, updated_ms
                    ) VALUES ('deck-after', 'Post Backup', NULL, NULL, 1, 0, 200, 200)",
                    [],
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();

        let cache = Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES));
        cache
            .lock()
            .unwrap()
            .insert("d".repeat(64), 1000, vec![1, 2, 3, 4]);
        assert_eq!(cache.lock().unwrap().stats(), (1, 4));

        let restored = db_manager
            .run_with_closed_db(|| restore_backup_zip(&layout, &backup_zip).map_err(|e| e.to_string()))
            .expect("restore_backup_zip must succeed with closed db handle");
        cache.lock().unwrap().clear();

        assert_eq!(restored.schema_version, 1);
        assert_eq!(cache.lock().unwrap().stats(), (0, 0));

        let deck_count: i64 = db_manager
            .with_conn(|conn| {
                conn.query_row("SELECT COUNT(*) FROM flashcard_decks", [], |r| r.get(0))
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        assert_eq!(deck_count, 1);
    }

    #[test]
    fn backup_prune_check_matches_case_insensitively_on_windows() {
        #[cfg(windows)]
        {
            let archive = Path::new(r"d:\Dev\ASH\Data\Backups\custom.zip");
            let backups_dir = Path::new(r"D:\dev\ash\data\backups");
            assert!(should_prune_backups(archive, backups_dir).unwrap());

            let sibling = Path::new(r"D:\dev\ash\data\backups_other\custom.zip");
            assert!(!should_prune_backups(sibling, backups_dir).unwrap());
        }
        #[cfg(not(windows))]
        {
            let archive = Path::new("/tmp/ash/data/backups/custom.zip");
            let backups_dir = Path::new("/tmp/ash/data/backups");
            assert!(should_prune_backups(archive, backups_dir).unwrap());

            let sibling = Path::new("/tmp/ash/data/backups_other/custom.zip");
            assert!(!should_prune_backups(sibling, backups_dir).unwrap());
        }
    }

    #[test]
    fn t13_t51_path_validators_enforce_internal_backup_isolation_and_preserve_external_imports() {
        use crate::commands::{
            validate_internal_backup_zip_path, validate_manual_backup_output_path,
        };
        use ash_core::backup::{
            AUTO_BACKUP_PREFIX, BackupKind, PRE_RESTORE_BACKUP_PREFIX, write_managed_receipt,
        };
        use std::collections::HashSet;

        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db = DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir)
            .unwrap();

        // 1) Verified Manual + Auto backups inside backups_dir.
        let manual_name = "ash_backup_manual.zip";
        let manual_path = layout.backups_dir.join(manual_name);
        db.with_conn(|c| {
            create_backup_zip(
                c,
                &layout,
                &manual_path,
                BackupOptions { include_pdfs: false },
                "2026-12-10T00:00:00Z",
            )
            .map_err(|e| e.to_string())
        })
        .unwrap();

        let auto_name = format!("{AUTO_BACKUP_PREFIX}20261210T000000_000Z.zip");
        let tmp_auto = tmp.path().join("auto_src.zip");
        let auto_res = db
            .with_conn(|c| {
                create_backup_zip(
                    c,
                    &layout,
                    &tmp_auto,
                    BackupOptions { include_pdfs: false },
                    "2026-12-10T00:00:00Z",
                )
                .map_err(|e| e.to_string())
            })
            .unwrap();
        let auto_path = layout.backups_dir.join(&auto_name);
        std::fs::rename(&auto_res.archive_path, &auto_path).unwrap();
        let auto_pub = ash_core::backup::BackupResult {
            archive_path: auto_path.clone(),
            ..auto_res
        };
        write_managed_receipt(
            &layout.backups_dir,
            BackupKind::Auto,
            &auto_pub,
            "2026-12-10T00:00:00Z",
        )
        .unwrap();

        // validate_internal_backup_zip_path accepts verified internal entries (Manual/Auto)
        assert_eq!(
            validate_internal_backup_zip_path(&layout.backups_dir, manual_name)
                .unwrap()
                .1,
            manual_name
        );
        assert_eq!(
            validate_internal_backup_zip_path(&layout.backups_dir, &auto_name)
                .unwrap()
                .1,
            auto_name
        );

        // Rejects traversal, subpaths, unverified ZIP, non-ZIP, empty
        std::fs::write(layout.backups_dir.join("unverified.zip"), b"not a zip").unwrap();
        for bad in [
            "",
            "   ",
            "../escape.zip",
            "sub/escape.zip",
            "sub\\escape.zip",
            "unverified.zip",
            "missing.zip",
            ".zip",
            "notzip.txt",
        ] {
            assert_eq!(
                validate_internal_backup_zip_path(&layout.backups_dir, bad).unwrap_err(),
                "invalid_backup_archive",
                "must reject internal name {bad:?}"
            );
        }

        // 2) Manual backup destination validation blocks internal dirs, .managed, reserved prefixes,
        // existing files in backups_dir, and pinned names (including relative traversal equivalents!).
        let mut pins = HashSet::new();
        pins.insert("pinned_target.zip".to_string());
        for bad_dest in [
            layout.db_dir.join("evil.zip"),
            layout.library_books_dir.join("evil.zip"),
            layout.library_covers_dir.join("evil.zip"),
            layout.media_svg_dir.join("evil.zip"),
            layout.media_flashcards_dir.join("evil.zip"),
            layout.secrets_dir.join("evil.zip"),
            layout.tmp_dir.join("evil.zip"),
            layout.backups_dir.join(".managed").join("evil.zip"),
            layout.backups_dir.join("..").join("db").join("evil.zip"),
            layout.backups_dir.join(&auto_name),
            layout.backups_dir.join(format!(
                "{}CUSTOM.zip",
                PRE_RESTORE_BACKUP_PREFIX.to_uppercase()
            )),
            manual_path,
            layout.backups_dir.join("pinned_target.zip"),
        ] {
            assert_eq!(
                validate_manual_backup_output_path(&layout, &bad_dest, &pins).unwrap_err(),
                "reserved_backup_name",
                "must block overwrite to {}",
                bad_dest.display()
            );
        }

        // 3) External Windows imports (QBank, PDF, Flashcard) and external backup exports still succeed!
        let outside_dir = tmp.path().join("outside_desktop");
        std::fs::create_dir_all(&outside_dir).unwrap();
        let outside_pdf = outside_dir.join("miller.pdf");
        std::fs::write(&outside_pdf, b"%PDF-1.4\n").unwrap();
        assert!(validate_input_file_path(&outside_pdf.display().to_string(), None).is_ok());

        let outside_export = outside_dir.join("my_export.zip");
        let validated_export =
            validate_output_file_path(&outside_export.display().to_string(), None).unwrap();
        assert!(validate_manual_backup_output_path(&layout, &validated_export, &pins).is_ok());
    }

    #[test]
    fn map_android_saf_backup_pick_error_matches_saf_validators_messages() {
        assert_eq!(
            map_android_saf_backup_pick_error("Người dùng đã hủy chọn tệp ZIP sao lưu"),
            None
        );
        assert_eq!(
            map_android_saf_backup_pick_error(
                "Lỗi tiếp nhận ZIP sao lưu qua SAF: Tệp sao lưu vượt quá giới hạn tối đa 16 GiB"
            ),
            Some("invalid_backup_archive".into())
        );
        assert_eq!(
            map_android_saf_backup_pick_error("Tệp sao lưu vượt quá giới hạn tối đa 8 GiB"),
            Some("invalid_backup_archive".into())
        );
        assert_eq!(
            map_android_saf_backup_pick_error("Vượt giới hạn kích thước"),
            Some("invalid_backup_archive".into())
        );
        assert_eq!(
            map_android_saf_backup_pick_error(
                "Không đủ dung lượng trống để chép tệp sao lưu (cần giữ dự phòng 128 MiB)"
            ),
            Some("insufficient_disk_space:0:0".into())
        );
    }

    #[test]
    fn sanitize_backup_display_name_handles_controls_bidi_uris_and_blanks() {
        assert_eq!(
            sanitize_backup_display_name(Some("ash_backup_20261223.zip")),
            Some("ash_backup_20261223.zip".into())
        );
        assert_eq!(
            sanitize_backup_display_name(Some(r"D:\Users\dr\Backups\gmhs_custom.zip")),
            Some("gmhs_custom.zip".into())
        );
        assert_eq!(
            sanitize_backup_display_name(Some("  /tmp/my backup.zip  ")),
            Some("my backup.zip".into())
        );
        assert_eq!(
            sanitize_backup_display_name(Some("bad\n\u{0085}\u{202E}name.zip")),
            Some("badname.zip".into())
        );
        for bad in [
            None,
            Some(""),
            Some("   "),
            Some("\u{200E}\u{2066}\u{0007}"),
            Some("."),
            Some(".."),
            Some("dir/"),
            Some(r"dir\"),
            Some("content://com.android.externalstorage.documents/document/primary:backup.zip"),
            Some("file:///storage/emulated/0/backup.zip"),
        ] {
            assert_eq!(
                sanitize_backup_display_name(bad),
                None,
                "expected None for {bad:?}"
            );
        }
    }

    #[test]
    fn backup_and_restore_dtos_serialize_optional_feedback_fields() {
        let with_name = serde_json::to_value(BackupResultDto {
            archive_path: r"D:\Backups\custom.zip".into(),
            display_name: Some("custom.zip".into()),
            archive_sha256: "a".repeat(64),
            archive_bytes: 12_345,
            file_count: 4,
            includes_pdfs: false,
            pruned_count: 0,
        })
        .unwrap();
        assert_eq!(with_name["displayName"], "custom.zip");

        let without_name = serde_json::to_value(BackupResultDto {
            archive_path: String::new(),
            display_name: None,
            archive_sha256: "b".repeat(64),
            archive_bytes: 12_345,
            file_count: 4,
            includes_pdfs: false,
            pruned_count: 0,
        })
        .unwrap();
        assert!(without_name.get("displayName").is_none());
        assert_eq!(without_name["archivePath"], "");

        let restore_dto = serde_json::to_value(RestoreResultDto {
            schema_version: 1,
            restored_files: 6,
            restored_pdfs: 1,
            sync_paused: true,
            pre_restore_backup_file: Some("ash_backup_pre_restore_20261223.zip".into()),
            active_exam_session_id: None,
            recovered_from_locked_store: false,
            cleanup_warning: None,
            restored_counts: Some(StoreCountsSummary {
                question_count: 42,
                flashcard_count: 15,
                srs_review_count: 90,
                book_count: 2,
                has_in_progress_exam: false,
            }),
        })
        .unwrap();
        assert_eq!(restore_dto["restoredCounts"]["questionCount"], 42);
        assert_eq!(restore_dto["restoredCounts"]["flashcardCount"], 15);
        assert_eq!(restore_dto["restoredCounts"]["srsReviewCount"], 90);
        assert_eq!(restore_dto["restoredCounts"]["bookCount"], 2);
        assert_eq!(restore_dto["restoredCounts"]["hasInProgressExam"], false);

        let restore_without_counts = serde_json::to_value(RestoreResultDto {
            schema_version: 1,
            restored_files: 6,
            restored_pdfs: 0,
            sync_paused: true,
            pre_restore_backup_file: None,
            active_exam_session_id: None,
            recovered_from_locked_store: false,
            cleanup_warning: None,
            restored_counts: None,
        })
        .unwrap();
        assert!(restore_without_counts.get("restoredCounts").is_none());
    }

    #[test]
    fn execute_backup_restore_returns_real_restored_counts_from_live_store() {
        let engine_guard = crate::test_support::acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp_src = tempfile::tempdir().unwrap();
        let layout_src = resolve_windows_data_root(tmp_src.path()).unwrap();
        let db_src = DbManager::open(
            &layout_src.db_dir.join("anesthesia.sqlite"),
            &layout_src.backups_dir,
        )
        .unwrap();

        db_src
            .with_conn_mut(|conn| {
                let deck = ash_core::flashcards::create_deck(conn, "Airway", None, None, 1_000)
                    .map_err(|e| e.to_string())?;
                ash_core::flashcards::create_flashcard(
                    conn,
                    ash_core::flashcards::CreateFlashcardInput {
                        deck_id: Some(deck.id),
                        card_type: ash_core::flashcards::FlashcardCardType::Basic,
                        front: "Propofol".into(),
                        back: "1.5-2.5 mg/kg".into(),
                        cloze_template: None,
                        extra_note: None,
                        image_refs: vec![],
                        source_kind: ash_core::flashcards::FlashcardSourceKind::Manual,
                        source_ref: None,
                        source_question_id: None,
                        source_highlight_id: None,
                    },
                    1_001,
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();

        let backup_zip = tmp_src.path().join("snapshot.zip");
        db_src
            .with_conn(|conn| {
                create_backup_zip(
                    conn,
                    &layout_src,
                    &backup_zip,
                    BackupOptions {
                        include_pdfs: false,
                    },
                    "2026-12-23T08:00:00Z",
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();
        drop(db_src);

        let tmp_dst = tempfile::tempdir().unwrap();
        let layout_dst = resolve_windows_data_root(tmp_dst.path()).unwrap();
        let db_dst = DbManager::open(
            &layout_dst.db_dir.join("anesthesia.sqlite"),
            &layout_dst.backups_dir,
        )
        .unwrap();
        let media_cache = Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES));
        let knowledge_index = RwLock::new(KnowledgeIndex::empty());
        let knowledge_refresh_lock = Mutex::new(());

        let result = execute_backup_restore(
            &db_dst,
            &pdf_engine,
            &media_cache,
            &knowledge_index,
            &knowledge_refresh_lock,
            &layout_dst,
            &backup_zip,
        )
        .expect("restore must succeed");

        assert_eq!(
            result.restored_counts,
            Some(StoreCountsSummary {
                question_count: 0,
                flashcard_count: 1,
                srs_review_count: 0,
                book_count: 0,
                has_in_progress_exam: false,
            })
        );
    }
}
