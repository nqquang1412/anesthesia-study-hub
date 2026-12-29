//! Các lệnh Tauri và cổng khóa ghi PDF native cho cầu nối SAF Android.

use crate::commands::restore_runtime::ExternalWriterLease;
use crate::commands::spike::{AppState, DbManager};
use std::sync::Arc;
use tauri::State;

pub(crate) fn check_native_pdf_writer_gate(
    db_manager: &DbManager,
    now_ms: i64,
) -> Result<ExternalWriterLease, String> {
    db_manager.check_ready()?;
    if db_manager.has_unexpired_active_exam_readonly(now_ms)? {
        return Err("exam_active".into());
    }
    db_manager.activity_gate.try_acquire_writer()
}

// Chỉ chuyển lease sang bước đăng ký PDF khi picker thành công. Nếu mất WebView
// trước dispatch hoặc bị hủy khi đang chờ, trả lỗi và nhả lease ngay tại đây.
pub(crate) async fn pick_pdf_with_lease<T>(
    db: Arc<DbManager>,
    now_ms: i64,
    picker: impl Future<Output = Result<T, ash_android_bridge::BridgeError>>,
) -> Result<(T, ExternalWriterLease), String> {
    let lease = tokio::task::spawn_blocking(move || check_native_pdf_writer_gate(&db, now_ms))
        .await
        .map_err(|e| format!("join native PDF writer gate failed: {e}"))??;
    let picked = picker.await.map_err(|e| e.to_string())?;
    Ok((picked, lease))
}

#[tauri::command]
pub async fn android_take_pending_saf_notice(app: tauri::AppHandle) -> Result<Option<String>, String> {
    ash_android_bridge::take_pending_saf_picker_notice(&app)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn spike_pick_and_import_pdf(
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<ash_android_bridge::PickAndImportResult, String> {
    let (picked, _lease) = pick_pdf_with_lease(
        Arc::clone(&state.db_manager),
        super::current_epoch_ms()?,
        ash_android_bridge::pick_and_import_pdf(&webview),
    ).await?;
    Ok(picked)
}
