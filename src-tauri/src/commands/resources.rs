use super::current_epoch_ms;
use crate::runtime::state::AppState;
use serde_json::Value;
use std::sync::atomic::Ordering;
use tauri::State;

async fn run(
    state: State<'_, AppState>,
    op: &'static str,
    request: Value,
) -> Result<Value, String> {
    let db = state.db_manager.clone();
    let epoch = db.image_epoch.load(Ordering::Acquire);
    let engine = state.pdf_engine.clone();
    tokio::task::spawn_blocking(move || {
        let fresh = || {
            if epoch == db.image_epoch.load(Ordering::Acquire) {
                Ok(())
            } else {
                Err("stale".to_string())
            }
        };
        db.with_practice(|c, p| {
            fresh()?;
            let now = current_epoch_ms()?;
            if p.exam_active(c, now).map_err(|e| e.to_string())?
                || ash_core::qbank::has_active_in_progress_exam(c, now)
                    .map_err(|e| e.to_string())?
            {
                return Err("exam_active".into());
            }
            let tx = c
                .transaction_with_behavior(ash_core::db::TransactionBehavior::Immediate)
                .map_err(|e| e.to_string())?;
            let result = ash_core::resources::execute(&tx, op, &request, now, Some(&engine))?;
            fresh()?;
            tx.commit().map_err(|e| e.to_string())?;
            fresh()?;
            Ok(result)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

macro_rules! command {
    ($name:ident) => {
        #[tauri::command]
        pub async fn $name(state: State<'_, AppState>, request: Value) -> Result<Value, String> {
            run(state, stringify!($name), request).await
        }
    };
}
command!(resource_get);
command!(resource_list);
command!(resource_validate);
command!(resource_save);
command!(resource_note);
command!(resource_pin);
command!(resource_schedule);
command!(resource_draft);
command!(resource_draft_get);
command!(resource_discard);
command!(resource_delete);
command!(resource_resolve_conflict);
command!(resource_calculate);
command!(osce_start);
command!(osce_resume);
command!(osce_step);
command!(osce_pause);
command!(osce_finish);
command!(osce_history);
command!(osce_rate);

#[tauri::command]
pub async fn resource_sources(
    state: State<'_, AppState>,
    request: Value,
) -> Result<Value, String> {
    let db = state.db_manager.clone();
    let epoch = db.image_epoch.load(Ordering::Acquire);
    let engine = state.pdf_engine.clone();
    let data_root = state.storage_layout.root.clone();
    tokio::task::spawn_blocking(move || {
        let fresh = || {
            if epoch == db.image_epoch.load(Ordering::Acquire) {
                Ok(())
            } else {
                Err("stale".to_string())
            }
        };
        let _pdf_lease = db.activity_gate.try_acquire_pdf_open()?;
        let lookup = db.with_practice(|c, p| {
            fresh()?;
            let now = current_epoch_ms()?;
            if p.exam_active(c, now).map_err(|e| e.to_string())?
                || ash_core::qbank::has_active_in_progress_exam(c, now)
                    .map_err(|e| e.to_string())?
            {
                return Err("exam_active".into());
            }
            let tx = c
                .transaction_with_behavior(ash_core::db::TransactionBehavior::Deferred)
                .map_err(|e| e.to_string())?;
            let lookup = ash_core::resources::prepare_resource_source_lookup(&tx, &request)?;
            fresh()?;
            Ok(lookup)
        })?;
        // Định vị PDF ngoài khóa DB để không giữ transaction trong lúc PDFium đọc trang.
        let matches = ash_core::resources::resolve_resource_source_matches(
            &lookup,
            Some(&engine),
            Some(&data_root),
        );
        fresh()?;
        Ok(serde_json::json!(matches))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn resource_search(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<ash_core::resources::ResourceSearchHitDto>, String> {
    let db = state.db_manager.clone();
    tokio::task::spawn_blocking(move || {
        db.with_practice(|c, p| {
            let now = current_epoch_ms()?;
            if p.exam_active(c, now).map_err(|e| e.to_string())?
                || ash_core::qbank::has_active_in_progress_exam(c, now)
                    .map_err(|e| e.to_string())?
            {
                return Err("exam_active".into());
            }
            ash_core::resources::search_resources(c, &query, limit).map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
