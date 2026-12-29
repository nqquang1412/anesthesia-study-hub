//! Tạm giữ trạng thái runtime cốt lõi (`DbManager` và `AppState`) cho đến Đợt 4B.6
//! khi gom cùng `restore_runtime.rs` sang `src-tauri/src/runtime/` và xóa tệp này.
//! Toàn bộ 10 lệnh IPC từng nằm tại đây đã tách sang `window.rs`, `android.rs`,
//! `library/legacy_pdf.rs` và `diagnostics.rs` ở Đợt 4B.5.

use crate::commands::restore_runtime::{
    BackgroundServicesController, PendingRestoreStore, StorageActivityGate, StoreHealthState,
};
use crate::protocols::ashmedia::MediaTileCache;
use ash_core::backup::{
    StartupRecoveryOutcome, inspect_startup_recovery_and_clean_disposable_tmp,
};
use ash_core::db::{Connection, DbError, open_database, open_existing_database};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::library::PdfEngine;
use ash_core::qbank::has_unexpired_active_exam_readonly;
use ash_core::qbank::session::practice::PracticeStore;
use ash_core::svg::AshSvgRenderer;
use ash_storage::StorageLayout;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};

pub struct DbManager {
    pub(crate) store_generation: AtomicU64,
    pub(crate) image_epoch: AtomicU64,
    pub(crate) image_request: AtomicU64,
    pub(crate) revealed_card: Mutex<Option<(String, i64)>>,
    pub cross_book: super::library::cross_book::Service,
    pub storage_op_lock: Arc<Mutex<()>>,
    pub activity_gate: Arc<StorageActivityGate>,
    health: Mutex<StoreHealthState>,
    conn: Mutex<Option<Connection>>,
    practice: Mutex<PracticeStore>,
    db_path: PathBuf,
}

impl DbManager {
    fn from_parts(
        conn: Option<Connection>,
        health: StoreHealthState,
        db_path: &Path,
        _backups_dir: &Path,
    ) -> Self {
        Self {
            store_generation: AtomicU64::new(1),
            cross_book: Default::default(),
            storage_op_lock: Arc::new(Mutex::new(())),
            activity_gate: Arc::new(StorageActivityGate::new()),
            health: Mutex::new(health),
            image_epoch: AtomicU64::new(0),
            image_request: AtomicU64::new(0),
            revealed_card: Mutex::new(None),
            conn: Mutex::new(conn),
            practice: Mutex::new(PracticeStore::default()),
            db_path: db_path.to_path_buf(),
        }
    }

    /// Creates or opens a database (used ONLY on verified `CleanFirstInstall` and test fixtures).
    pub fn open(db_path: &Path, backups_dir: &Path) -> Result<Self, String> {
        let conn = open_database(db_path, backups_dir)
            .map_err(|e| format!("open database failed: {e}"))?;
        ash_core::resources::pause_all(&conn)?;
        Ok(Self::from_parts(
            Some(conn),
            StoreHealthState::Ready,
            db_path,
            backups_dir,
        ))
    }

    /// Opens an existing Schema v1 database without `SQLITE_OPEN_CREATE` (`5.2`, `6.3`).
    /// On corruption or future schema version, returns a locked `DbManager` (`conn = None`) so
    /// Rescue UI can mount cleanly without ever fabricating an empty DB (`T40`, `T55`).
    pub fn open_existing_or_locked(db_path: &Path, backups_dir: &Path) -> Self {
        match open_existing_database(db_path) {
            Ok(mut conn) => {
                let init_res = (|| -> Result<(), String> {
                    ash_core::insights::ensure(&mut conn).map_err(|e| e.to_string())?;
                    ash_core::resources::ensure(&mut conn).map_err(|e| e.to_string())?;
                    ash_core::resources::pause_all(&conn)?;
                    Ok(())
                })();
                match init_res {
                    Ok(()) => Self::from_parts(
                        Some(conn),
                        StoreHealthState::Ready,
                        db_path,
                        backups_dir,
                    ),
                    Err(detail) => Self::from_parts(
                        None,
                        StoreHealthState::RecoveryRequired {
                            reason_code: "corrupt_live_database".into(),
                            rescue_dir: None,
                            detail,
                        },
                        db_path,
                        backups_dir,
                    ),
                }
            }
            Err(DbError::UnsupportedFutureSchema { found, supported }) => Self::from_parts(
                None,
                StoreHealthState::UnsupportedFutureSchema { found, supported },
                db_path,
                backups_dir,
            ),
            Err(err) => Self::from_parts(
                None,
                StoreHealthState::RecoveryRequired {
                    reason_code: "corrupt_live_database".into(),
                    rescue_dir: None,
                    detail: err.to_string(),
                },
                db_path,
                backups_dir,
            ),
        }
    }

    /// Creates a locked `DbManager` (`conn = None`) in `RecoveryRequired` / `UnsupportedFutureSchema`.
    pub fn new_locked(db_path: &Path, backups_dir: &Path, health: StoreHealthState) -> Self {
        Self::from_parts(None, health, db_path, backups_dir)
    }

    /// Mandatory startup entry point (`5.2`, `6.3`, `T40`, `T55`): runs startup recovery and
    /// disposable temp cleanup BEFORE opening any DB, and calls `open_database` ONLY on
    /// `StartupRecoveryOutcome::CleanFirstInstall`.
    pub fn initialize_from_layout(layout: &StorageLayout) -> Result<Self, String> {
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        match inspect_startup_recovery_and_clean_disposable_tmp(layout) {
            StartupRecoveryOutcome::CleanFirstInstall => {
                Self::open(&db_path, &layout.backups_dir)
            }
            StartupRecoveryOutcome::HealthyExisting
            | StartupRecoveryOutcome::RecoveredRollback { .. } => {
                Ok(Self::open_existing_or_locked(&db_path, &layout.backups_dir))
            }
            StartupRecoveryOutcome::UnsupportedFutureSchema { found, supported } => Ok(
                Self::new_locked(
                    &db_path,
                    &layout.backups_dir,
                    StoreHealthState::UnsupportedFutureSchema { found, supported },
                ),
            ),
            StartupRecoveryOutcome::RecoveryRequired {
                reason_code,
                rescue_dir,
                detail,
            } => Ok(Self::new_locked(
                &db_path,
                &layout.backups_dir,
                StoreHealthState::RecoveryRequired {
                    reason_code,
                    rescue_dir,
                    detail,
                },
            )),
        }
    }

    pub fn store_generation(&self) -> u64 {
        self.store_generation.load(Ordering::Acquire)
    }

    /// Increments `store_generation` AND `image_epoch` (never decremented on rollback, `5.5`).
    pub(crate) fn bump_store_generation(&self) -> u64 {
        self.image_epoch.fetch_add(1, Ordering::AcqRel);
        self.store_generation.fetch_add(1, Ordering::AcqRel) + 1
    }

    pub fn health_state(&self) -> StoreHealthState {
        self.health
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn is_ready(&self) -> bool {
        self.health_state().is_ready()
    }

    pub fn check_ready(&self) -> Result<(), String> {
        if let Some(code) = self.health_state().error_code() {
            return Err(code);
        }
        Ok(())
    }

    pub(crate) fn set_health_state(&self, next: StoreHealthState) {
        *self.health.lock().unwrap_or_else(|e| e.into_inner()) = next;
    }

    pub(crate) fn lock_conn_raw(&self) -> Result<MutexGuard<'_, Option<Connection>>, String> {
        self.conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())
    }

    pub(crate) fn lock_practice_raw(&self) -> Result<MutexGuard<'_, PracticeStore>, String> {
        self.practice
            .lock()
            .map_err(|_| "practice mutex poisoned".to_string())
    }

    pub(crate) fn clear_revealed_card(&self) -> Result<(), String> {
        *self.revealed_card.lock().map_err(|_| "image lock")? = None;
        Ok(())
    }

    /// Pure read-only check whether any unexpired DB Exam or RAM Practice Exam is active (`5.4`, `9.1`).
    pub fn has_unexpired_active_exam_readonly(&self, now_ms: i64) -> Result<bool, String> {
        self.with_practice(|conn, practice| {
            if practice.has_unexpired_exam_readonly(now_ms) {
                return Ok(true);
            }
            has_unexpired_active_exam_readonly(conn, now_ms).map_err(|e| e.to_string())
        })
    }

    /// Runs `f` with `(conn_opt, practice, store_generation, live_store_unavailable)` under Lock Order
    /// `conn -> practice` without auto-creating a missing database (`5.2`, `5.4`, `6.3`).
    pub fn with_preflight_snapshot<T>(
        &self,
        f: impl FnOnce(Option<&Connection>, &PracticeStore, u64, bool) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut conn_guard = self
            .conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())?;
        let live_store_unavailable = if self.is_ready() {
            if conn_guard.is_none() {
                self.ensure_open(&mut conn_guard).is_err()
            } else {
                false
            }
        } else {
            true
        };
        let practice = self
            .practice
            .lock()
            .map_err(|_| "practice mutex poisoned".to_string())?;
        let store_gen = self.store_generation();
        let conn_opt = if live_store_unavailable {
            None
        } else {
            conn_guard.as_ref()
        };
        f(conn_opt, &practice, store_gen, live_store_unavailable)
    }

    /// Checks `StoreHealthState` first, and if `Ready` with `None`, reopens ONLY via
    /// `open_existing_database` (NEVER auto-creating an empty DB, `5.2`, `T23`, `T55`).
    fn ensure_open<'a>(
        &self,
        guard: &'a mut Option<Connection>,
    ) -> Result<&'a mut Connection, String> {
        if let Some(err_code) = self.health_state().error_code() {
            return Err(err_code);
        }
        if guard.is_none() {
            match open_existing_database(&self.db_path) {
                Ok(reopened) => {
                    ash_core::resources::pause_all(&reopened)?;
                    *guard = Some(reopened);
                }
                Err(DbError::UnsupportedFutureSchema { found, supported }) => {
                    self.set_health_state(StoreHealthState::UnsupportedFutureSchema {
                        found,
                        supported,
                    });
                    return Err(format!("unsupported_schema_version:{found}"));
                }
                Err(err) => {
                    self.set_health_state(StoreHealthState::RecoveryRequired {
                        reason_code: "corrupt_live_database".into(),
                        rescue_dir: None,
                        detail: err.to_string(),
                    });
                    return Err("recovery_required:corrupt_live_database:none".into());
                }
            }
        }
        Ok(guard.as_mut().expect("database connection initialized"))
    }

    pub fn with_conn<T, F>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&Connection) -> Result<T, String>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())?;
        let conn = self.ensure_open(&mut guard)?;
        f(conn)
    }

    pub fn with_conn_mut<T, F>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&mut Connection) -> Result<T, String>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())?;
        let conn = self.ensure_open(&mut guard)?;
        f(conn)
    }

    // Always lock the connection before practice, including restore and Exam checks.
    pub fn with_practice<T>(
        &self,
        f: impl FnOnce(&mut Connection, &mut PracticeStore) -> Result<T, String>,
    ) -> Result<T, String> {
        self.with_conn_mut(|conn| {
            let mut practice = self
                .practice
                .lock()
                .map_err(|_| "practice mutex poisoned")?;
            f(conn, &mut practice)
        })
    }

    pub fn with_study<T>(
        &self,
        now_ms: i64,
        f: impl FnOnce(&mut Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        self.with_practice(|conn, practice| {
            if practice
                .exam_active(conn, now_ms)
                .map_err(|e| e.to_string())?
            {
                return Err("Hãy kết thúc bài thi thử nháp trước khi mở phiên khác.".into());
            }
            f(conn)
        })
    }

    pub(crate) fn invalidate_images(&self) -> Result<(), String> {
        self.image_epoch.fetch_add(1, Ordering::AcqRel);
        *self.revealed_card.lock().map_err(|_| "image lock")? = None;
        Ok(())
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn run_with_closed_db<T, F>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce() -> Result<T, String>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())?;
        self.bump_store_generation();
        *self.revealed_card.lock().map_err(|_| "image lock")? = None;
        *self
            .practice
            .lock()
            .map_err(|_| "practice mutex poisoned")? = PracticeStore::default();
        if let Some(conn) = guard.take() {
            drop(conn);
        }

        let op_res = f();
        let reopen_res = open_existing_database(&self.db_path)
            .map_err(|e| format!("reopen database failed: {e}"))
            .and_then(|conn| {
                ash_core::resources::pause_all(&conn)?;
                *guard = Some(conn);
                Ok(())
            });

        match (op_res, reopen_res) {
            (Ok(val), Ok(())) => Ok(val),
            (Ok(_), Err(reopen_err)) => Err(reopen_err),
            (Err(op_err), Ok(())) => Err(op_err),
            (Err(op_err), Err(reopen_err)) => Err(format!("{op_err}; {reopen_err}")),
        }
    }
}

pub struct AppState {
    pub pdf_engine: Arc<PdfEngine>,
    pub svg_renderer: Arc<AshSvgRenderer>,
    pub media_cache: Arc<Mutex<MediaTileCache>>,
    pub db_manager: Arc<DbManager>,
    pub knowledge_index: Arc<RwLock<KnowledgeIndex>>,
    pub knowledge_refresh_lock: Arc<Mutex<()>>,
    pub background_services: Arc<BackgroundServicesController>,
    pub pinned_internal_backups: Arc<Mutex<HashSet<String>>>,
    pub pending_restore: Arc<PendingRestoreStore>,
    pub pdf_search_seq: Arc<AtomicU64>,
    pub storage_layout: StorageLayout,
    pub platform: &'static str,
}
