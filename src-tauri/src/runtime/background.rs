//! Điều phối vòng đời dịch vụ nền dùng chung (`ash-daily-auto-backup` và chỉ mục nền `cross_book`)
//! và helper chụp snapshot CSDL cho sao lưu tự động hằng ngày.

use crate::runtime::state::DbManager;
use ash_core::backup::{
    AUTO_BACKUP_KEEP_COUNT, BackupError, DailySnapshot,
    ensure_daily_auto_backup_with_snapshot_and_pins, snapshot_database_for_backup,
};
use ash_core::library::PdfEngine;
use ash_storage::StorageLayout;
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Ensures background workers (`ash-daily-auto-backup` + `runtime::cross_book::start`) start at most once
/// across the process lifetime — either on healthy startup or upon leaving `RecoveryRequired` (`5.2`, `6.4`, `T40`).
pub struct BackgroundServicesController {
    started: AtomicBool,
    db_manager: Arc<DbManager>,
    pdf_engine: Arc<PdfEngine>,
    layout: StorageLayout,
    pinned_backups: Arc<Mutex<HashSet<String>>>,
}

impl BackgroundServicesController {
    pub(crate) fn new(
        db_manager: Arc<DbManager>,
        pdf_engine: Arc<PdfEngine>,
        layout: StorageLayout,
        pinned_backups: Arc<Mutex<HashSet<String>>>,
    ) -> Self {
        Self {
            started: AtomicBool::new(false),
            db_manager,
            pdf_engine,
            layout,
            pinned_backups,
        }
    }

    #[cfg(test)]
    pub(crate) fn is_started(&self) -> bool {
        self.started.load(Ordering::Acquire)
    }

    /// Starts background workers at most once. Returns `Ok(true)` if newly started, `Ok(false)` if
    /// already started, or `Err(msg)` if spawning the worker thread failed.
    pub(crate) fn ensure_started_once(&self, now_ms: i64) -> Result<bool, String> {
        if self
            .started
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Ok(false);
        }

        let db = Arc::clone(&self.db_manager);
        let engine = Arc::clone(&self.pdf_engine);
        let layout = self.layout.clone();
        let pins = Arc::clone(&self.pinned_backups);

        let spawned = std::thread::Builder::new()
            .name("ash-daily-auto-backup".into())
            .spawn(move || {
                run_daily_auto_backup_serialized(&db, &layout, &pins, now_ms);
                crate::runtime::cross_book::start(db, layout, engine);
            });

        match spawned {
            Ok(_) => Ok(true),
            Err(err) => {
                self.started.store(false, Ordering::Release);
                Err(format!("Không thể khởi động dịch vụ nền: {err}"))
            }
        }
    }
}

pub(crate) fn snapshot_db_for_auto_backup(
    db_manager: &DbManager,
    snapshot: DailySnapshot<'_>,
) -> Result<i32, BackupError> {
    db_manager
        .with_conn(|conn| snapshot_database_for_backup(conn, snapshot).map_err(|e| e.to_string()))
        .map_err(BackupError::CorruptDatabase)
}

/// Runs daily auto-backup serialized under `db_manager.storage_op_lock`, skipping cleanly if the
/// store is not `Ready` or an active Exam is running, and respecting pinned internal backup files.
pub(crate) fn run_daily_auto_backup_serialized(
    db_manager: &DbManager,
    layout: &StorageLayout,
    pinned_backups: &Mutex<HashSet<String>>,
    now_ms: i64,
) {
    let Ok(_op_guard) = db_manager.storage_op_lock.lock() else {
        return;
    };
    if !db_manager.is_ready() {
        return;
    }
    if db_manager
        .has_unexpired_active_exam_readonly(now_ms)
        .unwrap_or(true)
    {
        return;
    }
    let pins = pinned_backups
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let _ = ensure_daily_auto_backup_with_snapshot_and_pins(
        layout,
        now_ms,
        AUTO_BACKUP_KEEP_COUNT,
        &pins,
        |snap_path| snapshot_db_for_auto_backup(db_manager, snap_path),
    );
}
