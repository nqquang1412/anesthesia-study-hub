use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::time::{Duration, Instant};

use ash_core::backup::{
    BackupError, BackupKind, BackupManifest, PRE_RESTORE_BACKUP_KEEP_COUNT, RestoreDiskPhaseInput,
    RestoreFaultInjector, RestoreSourceKind, RescueTransaction, RollbackTransaction,
    StoreCountsSummary, canonical_or_lexical, check_disk_headroom_bytes,
    collect_strict_live_assets, compute_live_store_fingerprint, compute_restore_disk_budget,
    create_and_verify_pre_restore_backup, inspect_backup_for_preflight,
    measure_live_store_disk_footprint, path_starts_with_platform, paths_equal_platform,
    prune_backups_by_kind, quiesce_and_verify_wal_before_close, read_store_counts_summary,
    stage_verified_restore_archive, verify_closed_db_has_no_unmerged_wal,
};
use serde::Serialize;
use uuid::Uuid;
use ash_core::db::{
    Connection, DbError, mark_sync_paused_after_restore, open_existing_database,
    verify_database_integrity,
};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::library::PdfEngine;
use ash_core::qbank::session::practice::PracticeStore;
use ash_core::qbank::{
    find_active_in_progress_exam_id, has_unexpired_active_exam_readonly,
    sweep_expired_exam_sessions,
};
use ash_core::time::format_epoch_ms_utc;
use ash_storage::StorageLayout;
use sha2::{Digest, Sha256};

use crate::commands::spike::DbManager;
use crate::protocols::ashmedia::MediaTileCache;

/// Persistent health state of the live storage directory (`5.2`, `6.3`, `9.3`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoreHealthState {
    Ready,
    RecoveryRequired {
        reason_code: String,
        rescue_dir: Option<String>,
        detail: String,
    },
    UnsupportedFutureSchema {
        found: i32,
        supported: i32,
    },
}

impl StoreHealthState {
    pub fn is_ready(&self) -> bool {
        matches!(self, Self::Ready)
    }

    pub fn is_recovery_required(&self) -> bool {
        matches!(self, Self::RecoveryRequired { .. })
    }

    pub fn error_code(&self) -> Option<String> {
        match self {
            Self::Ready => None,
            Self::RecoveryRequired {
                reason_code,
                rescue_dir,
                ..
            } => Some(format!(
                "recovery_required:{reason_code}:{}",
                rescue_dir.as_deref().unwrap_or("none")
            )),
            Self::UnsupportedFutureSchema { found, .. } => {
                Some(format!("unsupported_schema_version:{found}"))
            }
        }
    }
}

#[derive(Debug, Default)]
struct GateCounts {
    active_writers: usize,
    active_pdf_opens: usize,
    restore_exclusive: bool,
}

/// Non-blocking atomic lease gate preventing concurrent SAF/Drive/PDF writes or PDF handle opens
/// during a restore transaction (`5.5`, `T25`, `T26`).
///
/// The internal `Mutex<GateCounts>` is NEVER held while waiting on any other lock, picker, or HTTP.
#[derive(Debug, Default)]
pub struct StorageActivityGate {
    state: Mutex<GateCounts>,
}

impl StorageActivityGate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn try_acquire_writer(self: &Arc<Self>) -> Result<ExternalWriterLease, String> {
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if guard.restore_exclusive {
            return Err("storage_busy".into());
        }
        guard.active_writers = guard.active_writers.saturating_add(1);
        Ok(ExternalWriterLease {
            gate: Arc::clone(self),
        })
    }

    pub fn try_acquire_pdf_open(self: &Arc<Self>) -> Result<PdfOpenLease, String> {
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if guard.restore_exclusive {
            return Err("storage_busy".into());
        }
        guard.active_pdf_opens = guard.active_pdf_opens.saturating_add(1);
        Ok(PdfOpenLease {
            gate: Arc::clone(self),
        })
    }

    pub fn try_acquire_restore_exclusive(
        self: &Arc<Self>,
    ) -> Result<RestoreExclusiveLease, String> {
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if guard.restore_exclusive || guard.active_writers > 0 || guard.active_pdf_opens > 0 {
            return Err("storage_busy".into());
        }
        guard.restore_exclusive = true;
        Ok(RestoreExclusiveLease {
            gate: Arc::clone(self),
        })
    }
}

#[derive(Debug)]
pub struct ExternalWriterLease {
    gate: Arc<StorageActivityGate>,
}

impl Drop for ExternalWriterLease {
    fn drop(&mut self) {
        let mut guard = self
            .gate
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.active_writers = guard.active_writers.saturating_sub(1);
    }
}

#[derive(Debug)]
pub struct PdfOpenLease {
    gate: Arc<StorageActivityGate>,
}

impl Drop for PdfOpenLease {
    fn drop(&mut self) {
        let mut guard = self
            .gate
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.active_pdf_opens = guard.active_pdf_opens.saturating_sub(1);
    }
}

#[derive(Debug)]
pub struct RestoreExclusiveLease {
    gate: Arc<StorageActivityGate>,
}

impl Drop for RestoreExclusiveLease {
    fn drop(&mut self) {
        let mut guard = self
            .gate
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.restore_exclusive = false;
    }
}

/// Ensures background workers (`ash-daily-auto-backup` + `library::cross_book::start`) start at most once
/// across the process lifetime — either on healthy startup or upon leaving `RecoveryRequired` (`5.2`, `6.4`, `T40`).
pub struct BackgroundServicesController {
    started: AtomicBool,
    db_manager: Arc<DbManager>,
    pdf_engine: Arc<PdfEngine>,
    layout: StorageLayout,
    pinned_backups: Arc<Mutex<HashSet<String>>>,
}

impl BackgroundServicesController {
    pub fn new(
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

    pub fn is_started(&self) -> bool {
        self.started.load(Ordering::Acquire)
    }

    /// Starts background workers at most once. Returns `Ok(true)` if newly started, `Ok(false)` if
    /// already started, or `Err(msg)` if spawning the worker thread failed.
    pub fn ensure_started_once(&self, now_ms: i64) -> Result<bool, String> {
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
                crate::commands::library::cross_book::start(db, layout, engine);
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

/// Runs daily auto-backup serialized under `db_manager.storage_op_lock`, skipping cleanly if the
/// store is not `Ready` or an active Exam is running, and respecting pinned internal backup files.
pub fn run_daily_auto_backup_serialized(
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
    let _ = ash_core::backup::ensure_daily_auto_backup_with_snapshot_and_pins(
        layout,
        now_ms,
        ash_core::backup::AUTO_BACKUP_KEEP_COUNT,
        &pins,
        |snap_path| crate::commands::backup::snapshot_db_for_auto_backup(db_manager, snap_path),
    );
}

/// Returns `true` when an I/O error represents a file lock, sharing violation, memory-mapped
/// section conflict, or OS permission/resource-busy contention rather than corrupt archive bytes.
pub fn is_io_lock_or_permission_busy(err: &std::io::Error) -> bool {
    if matches!(
        err.kind(),
        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::WouldBlock
    ) {
        return true;
    }
    #[cfg(windows)]
    if matches!(err.raw_os_error(), Some(5 | 32 | 33 | 1224)) {
        // 5 = ERROR_ACCESS_DENIED, 32 = ERROR_SHARING_VIOLATION,
        // 33 = ERROR_LOCK_VIOLATION, 1224 = ERROR_USER_MAPPED_FILE
        return true;
    }
    #[cfg(any(target_os = "linux", target_os = "android"))]
    if matches!(err.raw_os_error(), Some(1 | 11 | 13 | 16)) {
        // 1 = EPERM, 11 = EAGAIN, 13 = EACCES, 16 = EBUSY
        return true;
    }
    false
}

/// Maps `BackupError` to stable IPC error codes without exposing internal OS paths (`9.3`).
pub fn map_backup_error_code(err: &BackupError) -> String {
    match err {
        BackupError::NotBackupQbankZip => "not_backup_qbank_zip".into(),
        BackupError::NotBackupSyncZip => "not_backup_sync_zip".into(),
        BackupError::InvalidArchive(_)
        | BackupError::ForbiddenEntry(_)
        | BackupError::DigestMismatch { .. } => "invalid_backup_archive".into(),
        BackupError::CorruptDatabase(_) => "corrupt_backup_database".into(),
        BackupError::UnsupportedSchemaVersion(v) => format!("unsupported_schema_version:{v}"),
        BackupError::ArchiveChangedSincePreflight => "archive_changed_since_preflight".into(),
        BackupError::WalBusyOrUncheckpointed(_) => "storage_busy".into(),
        BackupError::InsufficientDiskSpace {
            required,
            available,
        } => format!("insufficient_disk_space:{required}:{available}"),
        BackupError::PreRestoreBackupFailed(_) => "pre_restore_backup_failed".into(),
        BackupError::RescueCopyFailed(_) => "rescue_copy_failed".into(),
        BackupError::RescueCommitFailed(_) => "rescue_commit_failed".into(),
        BackupError::ReservedBackupName(_) => "reserved_backup_name".into(),
        BackupError::SwapFailedRolledBack(_) => "swap_failed_rolled_back".into(),
        BackupError::RollbackFailed {
            rescue_dir_name, ..
        } => format!("rollback_failed_rescue_preserved:{rescue_dir_name}"),
        BackupError::Db(DbError::UnsupportedFutureSchema { found, .. }) => {
            format!("unsupported_schema_version:{found}")
        }
        BackupError::Db(_) => "corrupt_backup_database".into(),
        BackupError::Io(io_err) | BackupError::Storage(ash_storage::StorageError::Io(io_err))
            if is_io_lock_or_permission_busy(io_err) =>
        {
            "storage_busy".into()
        }
        BackupError::Storage(_) | BackupError::Io(_) => "invalid_backup_archive".into(),
    }
}

pub struct RestoreRuntimeContext<'a> {
    pub db_manager: &'a DbManager,
    pub pdf_engine: &'a PdfEngine,
    pub media_cache: &'a Mutex<MediaTileCache>,
    pub knowledge_index: &'a RwLock<KnowledgeIndex>,
    pub knowledge_refresh_lock: &'a Mutex<()>,
    pub layout: &'a StorageLayout,
    pub background_services: Option<&'a BackgroundServicesController>,
    pub pinned_internal_backups: Option<&'a Mutex<HashSet<String>>>,
}

pub struct RestoreTransactionRequest {
    pub zip_path: PathBuf,
    pub expected_archive_identity: Option<(String, u64)>,
    pub expected_store_generation: Option<u64>,
    pub expected_live_store_unavailable: bool,
    pub overwrite_ack: bool,
    pub pinned_file_names: HashSet<String>,
    pub unpin_source_after_commit: Option<String>,
    pub now_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestoreExecutionOutput {
    pub schema_version: i32,
    pub restored_files: usize,
    pub restored_pdfs: usize,
    pub sync_paused: bool,
    pub pre_restore_backup_file: Option<String>,
    pub active_exam_session_id: Option<String>,
    pub recovered_from_locked_store: bool,
    pub cleanup_warning: Option<String>,
    pub restored_counts: Option<StoreCountsSummary>,
}

fn sha256_file_hex(path: &Path) -> Result<String, BackupError> {
    let mut f = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = std::io::Read::read(&mut f, &mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    Ok(out)
}

/// Conservative check (`5.7`): returns `true` ONLY when verified live DB, RAM Practice/Cram,
/// pending sync/resource outboxes, drafts, and physical asset directories (including orphans) are
/// completely empty. Any uncertainty returns `false` (fail-closed -> requires ACK & `pre_restore`).
pub fn is_live_store_empty_locked(
    conn: &Connection,
    practice: &PracticeStore,
    layout: &StorageLayout,
) -> Result<bool, String> {
    ash_core::backup::is_live_store_empty(conn, practice, layout).map_err(|e| e.to_string())
}

/// Computes `(removed_count, overwritten_count)` of live PDFs when restoring an archive with
/// `includes_pdfs = true` (`5.3`, `T33`).
fn compute_live_pdf_impact(
    layout: &StorageLayout,
    manifest: &BackupManifest,
) -> Result<(usize, usize), BackupError> {
    if !manifest.includes_pdfs {
        return Ok((0, 0));
    }
    let manifest_pdfs: BTreeMap<&str, &str> = manifest
        .files
        .iter()
        .filter(|f| f.path.starts_with("library/books/"))
        .map(|f| (f.path.as_str(), f.sha256.as_str()))
        .collect();

    let live_assets = collect_strict_live_assets(layout, true)?;
    let mut removed = 0usize;
    let mut overwritten = 0usize;
    for (rel_path, disk_path) in live_assets {
        if !rel_path.starts_with("library/books/") {
            continue;
        }
        match manifest_pdfs.get(rel_path.as_str()) {
            None => removed += 1,
            Some(incoming_sha) => {
                let live_sha = sha256_file_hex(&disk_path)?;
                if !live_sha.eq_ignore_ascii_case(incoming_sha) {
                    overwritten += 1;
                }
            }
        }
    }
    Ok((removed, overwritten))
}

struct PostRestoreInitialized {
    conn: Connection,
    knowledge_index: KnowledgeIndex,
    sync_paused: bool,
    active_exam_session_id: Option<String>,
}

/// Best-effort count summary read strictly AFTER commit; any error returns `None` and NEVER
/// fails or rolls back a committed restore (`#247`, review `#251`).
fn read_restored_counts_best_effort(
    conn: &Connection,
    now_ms: i64,
    faults: &mut RestoreFaultInjector,
) -> Option<StoreCountsSummary> {
    if let Some(cb) = faults.on_stage.as_mut()
        && cb("post_commit_restored_counts").is_err()
    {
        return None;
    }
    read_store_counts_summary(conn, None, now_ms).ok()
}

/// Runs the exact `5.2` post-restore verification pipeline BEFORE the Commit Point (`N4` / `E6`),
/// operating strictly on the newly opened `Connection` without re-acquiring any `DbManager` or
/// `KnowledgeIndex` locks.
fn run_post_restore_initialization(
    db_path: &Path,
    now_ms: i64,
) -> Result<PostRestoreInitialized, String> {
    let mut new_conn = open_existing_database(db_path).map_err(|e| e.to_string())?;
    ash_core::insights::ensure(&mut new_conn).map_err(|e| e.to_string())?;
    ash_core::resources::ensure(&mut new_conn).map_err(|e| e.to_string())?;
    verify_database_integrity(&new_conn).map_err(|e| e.to_string())?;
    ash_core::resources::pause_all(&new_conn)?;
    sweep_expired_exam_sessions(&mut new_conn, now_ms).map_err(|e| e.to_string())?;
    let sync_paused =
        mark_sync_paused_after_restore(&new_conn, now_ms).map_err(|e| e.to_string())?;
    let active_exam_session_id =
        find_active_in_progress_exam_id(&new_conn).map_err(|e| e.to_string())?;
    let knowledge_index = KnowledgeIndex::rebuild_from_db(&new_conn).map_err(|e| e.to_string())?;
    verify_database_integrity(&new_conn).map_err(|e| e.to_string())?;

    Ok(PostRestoreInitialized {
        conn: new_conn,
        knowledge_index,
        sync_paused,
        active_exam_session_id,
    })
}

fn build_disk_budget_input(
    staged: &ash_core::backup::StagedRestoreArchive,
    layout: &StorageLayout,
    needs_pre_restore_zip: bool,
    pre_restore_include_pdfs: bool,
    rescue_mode: bool,
) -> Result<RestoreDiskPhaseInput, BackupError> {
    let staged_db_bytes = staged
        .manifest
        .files
        .iter()
        .find(|f| f.path == "db/anesthesia.sqlite")
        .map_or(0, |f| f.size_bytes);
    let staged_non_db_bytes = staged.expanded_bytes.saturating_sub(staged_db_bytes);
    let live_footprint = measure_live_store_disk_footprint(
        layout,
        staged.manifest.includes_pdfs || pre_restore_include_pdfs,
        rescue_mode,
    )?;
    Ok(RestoreDiskPhaseInput {
        staged_expanded_bytes: staged.expanded_bytes,
        staged_file_count: staged.manifest.files.len(),
        staged_db_bytes,
        staged_non_db_bytes,
        needs_pre_restore_zip,
        pre_restore_include_pdfs,
        restore_includes_pdfs: staged.manifest.includes_pdfs,
        rescue_mode,
        live_footprint,
        verify_scratch_overlaps_work: false,
        safety_db_overlaps_verify: false,
    })
}

/// Single runtime coordinator for BOTH Normal Restore (`N1–N5`) and Locked-Store Rescue (`E1–E7`),
/// strictly enforcing Lock Order `5.5` (`5.2`, `5.3`, `5.5`, `6.1–6.4`).
#[allow(clippy::too_many_arguments)]
pub fn execute_restore_transaction<B, R>(
    ctx: RestoreRuntimeContext<'_>,
    request: RestoreTransactionRequest,
    before_stage_hook: B,
    recheck_live_state_hook: R,
    faults: Option<&mut RestoreFaultInjector>,
) -> Result<RestoreExecutionOutput, String>
where
    B: FnOnce() -> Result<(), String>,
    R: FnOnce(Option<&Connection>, &PracticeStore, &StorageLayout, bool) -> Result<(), String>,
{
    let mut default_faults = RestoreFaultInjector::default();
    let faults_ref: &mut RestoreFaultInjector = faults.unwrap_or(&mut default_faults);

    // Lock 1: storage_op_lock (serializes auto-backup, manual, export, prune, and restore)
    let _op_guard = ctx
        .db_manager
        .storage_op_lock
        .lock()
        .map_err(|_| "storage_busy".to_string())?;

    // Lock 2: RestoreExclusiveLease (atomic non-blocking conflict check against SAF/Drive/PDF open)
    let _exclusive_lease = ctx.db_manager.activity_gate.try_acquire_restore_exclusive()?;

    // Ticket finalization / cancellation / TTL check BEFORE Staging (5.5)
    before_stage_hook()?;

    // Stage & verify archive with single read-only handle (`FILE_SHARE_READ` on Windows, 5.6)
    let expected_identity_ref = request
        .expected_archive_identity
        .as_ref()
        .map(|(sha, bytes)| (sha.as_str(), *bytes));
    let staged = stage_verified_restore_archive(
        ctx.layout,
        &request.zip_path,
        expected_identity_ref,
    )
    .map_err(|e| map_backup_error_code(&e))?;

    let now_rfc3339 = format_epoch_ms_utc(request.now_ms);
    let db_path = ctx.layout.db_dir.join("anesthesia.sqlite");
    let restored_files = staged.manifest.files.len();
    let restored_pdfs = staged
        .manifest
        .files
        .iter()
        .filter(|f| f.path.starts_with("library/books/"))
        .count();
    let schema_version = staged.manifest.schema_version;

    // Acquire continuous Lock Order `5.5` across final rechecks -> safety backup -> swap -> post-checks -> publish/rollback:
    // cross_book.changing() -> knowledge_refresh_lock -> knowledge_index.write() -> db_manager.conn -> db_manager.practice
    let _cross_book_guard = ctx.db_manager.cross_book.changing()?;
    let _ki_refresh_guard = ctx
        .knowledge_refresh_lock
        .lock()
        .map_err(|_| "storage_busy".to_string())?;
    let mut ki_guard = ctx
        .knowledge_index
        .write()
        .unwrap_or_else(|e| e.into_inner());
    let mut conn_guard = ctx.db_manager.lock_conn_raw()?;
    let mut practice_guard = ctx.db_manager.lock_practice_raw()?;

    // Check store_generation and health state consistency
    if let Some(expected_gen) = request.expected_store_generation
        && ctx.db_manager.store_generation() != expected_gen
    {
        return Err("live_store_changed_recheck".into());
    }

    let health = ctx.db_manager.health_state();
    match &health {
        StoreHealthState::UnsupportedFutureSchema { found, .. } => {
            return Err(format!("unsupported_schema_version:{found}"));
        }
        StoreHealthState::Ready => {
            if request.expected_live_store_unavailable {
                return Err("live_store_changed_recheck".into());
            }
        }
        StoreHealthState::RecoveryRequired { .. } => {
            if !request.expected_live_store_unavailable {
                return Err("live_store_changed_recheck".into());
            }
        }
    }

    // =========================================================================
    // PATH B: LOCKED-STORE RESCUE (`6.2`, `E1–E7`)
    // =========================================================================
    if !health.is_ready() {
        if !request.overwrite_ack {
            return Err("overwrite_ack_required".into());
        }
        recheck_live_state_hook(None, &practice_guard, ctx.layout, true)?;

        let budget_input = build_disk_budget_input(&staged, ctx.layout, false, false, true)
            .map_err(|e| map_backup_error_code(&e))?;
        let budget = compute_restore_disk_budget(&budget_input)
            .ok_or_else(|| "invalid_backup_archive".to_string())?;
        check_disk_headroom_bytes(
            &ctx.layout.root,
            budget.phase_d_before_snapshot,
            Some(faults_ref),
        )
        .map_err(|e| map_backup_error_code(&e))?;

        // E1: Bump store generation & close any remaining handles/caches
        ctx.db_manager.bump_store_generation();
        ctx.pdf_engine
            .close_all_books()
            .map_err(|e| format!("rescue_copy_failed: {e}"))?;
        let _ = ctx.db_manager.clear_revealed_card();
        ctx.media_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        let _ = conn_guard.take();

        // E2–E4: Create/reuse `tmp/rescue_active/<attemptId>/`, quarantine prior rollback dirs,
        //        copy & read-back verify crime scene into `original/`
        let rescue_tx = RescueTransaction::prepare_and_quarantine(
            ctx.layout,
            staged.manifest.includes_pdfs,
            &now_rfc3339,
            faults_ref,
        )
        .map_err(|e| map_backup_error_code(&e))?;

        // E5: Install staged files & run full 5.2 post-restore initialization BEFORE E6 commit!
        if let Err(err) = rescue_tx.install_staged(ctx.layout, &staged, faults_ref) {
            return Err(map_backup_error_code(&err));
        }
        let initialized = match run_post_restore_initialization(&db_path, request.now_ms) {
            Ok(init) => init,
            Err(_) => {
                // Keep rescue_active/ and RecoveryRequired intact; user can retry with another ZIP.
                return Err("corrupt_backup_database".into());
            }
        };

        // E6: Rescue Commit Point — write RESCUE_RECEIPT.json & atomically rename active -> archive!
        if let Err(err) =
            rescue_tx.commit_rescue(ctx.layout, &staged.archive_sha256, &now_rfc3339, faults_ref)
        {
            drop(initialized);
            return Err(map_backup_error_code(&err));
        }

        // Best-effort counts strictly AFTER E6 commit point on the already-open connection.
        let restored_counts =
            read_restored_counts_best_effort(&initialized.conn, request.now_ms, faults_ref);

        // E7: Publish new state atomically under Lock Order `5.5`!
        *conn_guard = Some(initialized.conn);
        *ki_guard = initialized.knowledge_index;
        *practice_guard = PracticeStore::default();
        let _ = ctx.db_manager.clear_revealed_card();
        ctx.media_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        ctx.db_manager.set_health_state(StoreHealthState::Ready);

        // Release DB & index locks BEFORE post-commit cleanup & one-time background activation!
        drop(practice_guard);
        drop(conn_guard);
        drop(ki_guard);
        drop(_ki_refresh_guard);
        drop(_cross_book_guard);
        drop(staged);

        if let (Some(src_name), Some(pins)) = (
            request.unpin_source_after_commit.as_ref(),
            ctx.pinned_internal_backups,
        ) {
            pins.lock().unwrap_or_else(|e| e.into_inner()).remove(src_name);
        }

        let mut warnings = Vec::new();
        if let Some(bg) = ctx.background_services
            && let Err(bg_err) = bg.ensure_started_once(request.now_ms)
        {
            warnings.push(bg_err);
        }

        return Ok(RestoreExecutionOutput {
            schema_version,
            restored_files,
            restored_pdfs,
            sync_paused: initialized.sync_paused,
            pre_restore_backup_file: None,
            active_exam_session_id: initialized.active_exam_session_id,
            recovered_from_locked_store: true,
            cleanup_warning: (!warnings.is_empty()).then(|| warnings.join("; ")),
            restored_counts,
        });
    }

    // =========================================================================
    // PATH A: NORMAL RESTORE FROM HEALTHY STORE (`6.1`, `N1–N5`)
    // =========================================================================
    // Ensure live conn is open (never auto-creating!)
    if conn_guard.is_none() {
        match open_existing_database(&db_path) {
            Ok(reopened) => *conn_guard = Some(reopened),
            Err(DbError::UnsupportedFutureSchema { found, supported }) => {
                ctx.db_manager
                    .set_health_state(StoreHealthState::UnsupportedFutureSchema {
                        found,
                        supported,
                    });
                return Err(format!("unsupported_schema_version:{found}"));
            }
            Err(err) => {
                ctx.db_manager
                    .set_health_state(StoreHealthState::RecoveryRequired {
                        reason_code: "corrupt_live_database".into(),
                        rescue_dir: None,
                        detail: err.to_string(),
                    });
                return Err("recovery_required:corrupt_live_database:none".into());
            }
        }
    }

    let live_conn = conn_guard
        .as_ref()
        .expect("live connection checked above");

    // N1a: Read-only Exam check under final lock (0 DB/Practice mutation!)
    if practice_guard.has_unexpired_exam_readonly(request.now_ms)
        || has_unexpired_active_exam_readonly(live_conn, request.now_ms)
            .map_err(|_| "corrupt_backup_database".to_string())?
    {
        return Err("exam_active".into());
    }

    // N1b: Fingerprint recheck (T27, T50)
    recheck_live_state_hook(Some(live_conn), &practice_guard, ctx.layout, false)?;

    // N1c: Server-side overwrite ACK enforcement (`G3-3A`)
    let live_empty = is_live_store_empty_locked(live_conn, &practice_guard, ctx.layout)?;
    if !live_empty && !request.overwrite_ack {
        return Err("overwrite_ack_required".into());
    }

    // N1d: Compute PDF protection requirement and Phase C disk headroom (before pre_restore ZIP)
    let (removed_pdfs, overwritten_pdfs) = compute_live_pdf_impact(ctx.layout, &staged.manifest)
        .map_err(|e| map_backup_error_code(&e))?;
    let pre_restore_include_pdfs =
        staged.manifest.includes_pdfs && (removed_pdfs > 0 || overwritten_pdfs > 0);
    let needs_pre_restore = !live_empty;

    let phase_c_input = build_disk_budget_input(
        &staged,
        ctx.layout,
        needs_pre_restore,
        pre_restore_include_pdfs,
        false,
    )
    .map_err(|e| map_backup_error_code(&e))?;
    let phase_c_budget = compute_restore_disk_budget(&phase_c_input)
        .ok_or_else(|| "invalid_backup_archive".to_string())?;
    check_disk_headroom_bytes(
        &ctx.layout.root,
        phase_c_budget.phase_c_before_safety_zip,
        Some(faults_ref),
    )
    .map_err(|e| map_backup_error_code(&e))?;

    // N1e: Create & deeply verify `pre_restore` safety ZIP BEFORE closing live DB (`5.3`, `T24`)
    let pre_restore_file_name = if needs_pre_restore {
        let outcome = create_and_verify_pre_restore_backup(
            live_conn,
            ctx.layout,
            pre_restore_include_pdfs,
            request.now_ms,
        )
        .map_err(|e| map_backup_error_code(&e))?;
        outcome
            .backup
            .archive_path
            .file_name()
            .and_then(|n| n.to_str())
            .map(ToString::to_string)
    } else {
        None
    };

    // Re-measure Phase D disk headroom AFTER `pre_restore` is published, BEFORE rollback snapshot!
    let phase_d_input = build_disk_budget_input(&staged, ctx.layout, false, false, false)
        .map_err(|e| map_backup_error_code(&e))?;
    let phase_d_budget = compute_restore_disk_budget(&phase_d_input)
        .ok_or_else(|| "invalid_backup_archive".to_string())?;
    check_disk_headroom_bytes(
        &ctx.layout.root,
        phase_d_budget.phase_d_before_snapshot,
        Some(faults_ref),
    )
    .map_err(|e| map_backup_error_code(&e))?;

    // N2a: Quiesce WAL BEFORE dropping live connection (T46)!
    // If WAL is busy/uncheckpointed, fail cleanly WITHOUT closing DB or touching live files.
    quiesce_and_verify_wal_before_close(live_conn).map_err(|e| map_backup_error_code(&e))?;

    // N2b: Stash Practice in RAM (T32), bump store_generation & image_epoch, close PDFs & clear caches
    let saved_practice = std::mem::take(&mut *practice_guard);
    ctx.db_manager.bump_store_generation();
    if let Err(err) = ctx.pdf_engine.close_all_books() {
        *practice_guard = saved_practice;
        return Err(format!("storage_busy: {err}"));
    }
    let _ = ctx.db_manager.clear_revealed_card();
    ctx.media_cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clear();

    // Close live SQLite connection handle
    if let Some(old_conn) = conn_guard.take() {
        drop(old_conn);
    }

    // Helper for pre-arm abort: try reopening old DB and restoring saved Practice; if old DB
    // cannot be reopened, enter RecoveryRequired (never fabricate Ready!).
    let recover_pre_arm_abort =
        |err_code: String,
         conn_slot: &mut Option<Connection>,
         practice_slot: &mut PracticeStore,
         ki_slot: &mut KnowledgeIndex,
         saved: PracticeStore|
         -> String {
            match open_existing_database(&db_path) {
                Ok(reopened) => {
                    *conn_slot = Some(reopened);
                    *practice_slot = saved;
                    err_code
                }
                Err(reopen_err) => {
                    *conn_slot = None;
                    *ki_slot = KnowledgeIndex::empty();
                    *practice_slot = PracticeStore::default();
                    ctx.db_manager
                        .set_health_state(StoreHealthState::RecoveryRequired {
                            reason_code: "pre_arm_reopen_failed".into(),
                            rescue_dir: None,
                            detail: reopen_err.to_string(),
                        });
                    "recovery_required:pre_arm_reopen_failed:none".into()
                }
            }
        };

    // N2c: Verify closed DB has zero unmerged WAL/hot journal (never force-delete WAL, T46)
    if let Err(err) = verify_closed_db_has_no_unmerged_wal(&ctx.layout.db_dir) {
        return Err(recover_pre_arm_abort(
            map_backup_error_code(&err),
            &mut conn_guard,
            &mut practice_guard,
            &mut ki_guard,
            saved_practice,
        ));
    }

    // N2d: Prepare, verify, and atomically arm `pre_restore_rollback_<uuid>/COMMIT_PENDING.json`!
    let mut tx = match RollbackTransaction::prepare_and_arm(
        ctx.layout,
        staged.manifest.includes_pdfs,
        &now_rfc3339,
        faults_ref,
    ) {
        Ok(tx) => tx,
        Err(err) => {
            return Err(recover_pre_arm_abort(
                map_backup_error_code(&err),
                &mut conn_guard,
                &mut practice_guard,
                &mut ki_guard,
                saved_practice,
            ));
        }
    };

    // Helper for N5 Rollback once armed!
    let execute_n5_rollback =
        |tx: &mut RollbackTransaction,
         faults_ref: &mut RestoreFaultInjector,
         conn_slot: &mut Option<Connection>,
         practice_slot: &mut PracticeStore,
         ki_slot: &mut KnowledgeIndex,
         saved: PracticeStore|
         -> String {
            let _ = ctx.pdf_engine.close_all_books();
            let _ = ctx.db_manager.clear_revealed_card();
            ctx.media_cache
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clear();

            let rb_res: Result<(Connection, KnowledgeIndex), String> = (|| {
                tx.rollback_live(ctx.layout, faults_ref)
                    .map_err(|e| e.to_string())?;
                let old_conn = open_existing_database(&db_path).map_err(|e| e.to_string())?;
                verify_database_integrity(&old_conn).map_err(|e| e.to_string())?;
                let old_ki =
                    KnowledgeIndex::rebuild_from_db(&old_conn).map_err(|e| e.to_string())?;
                let _cleanup_warn = tx
                    .mark_recovered_and_cleanup(faults_ref)
                    .map_err(|e| e.to_string())?;
                Ok((old_conn, old_ki))
            })();

            match rb_res {
                Ok((old_conn, old_ki)) => {
                    *conn_slot = Some(old_conn);
                    *ki_slot = old_ki;
                    *practice_slot = saved;
                    "swap_failed_rolled_back".into()
                }
                Err(rb_err) => {
                    // Double failure! Keep rollback_dir armed on disk (Drop preserves it!), lock store!
                    let rescue_name = tx.rescue_dir_name().to_string();
                    *conn_slot = None;
                    *ki_slot = KnowledgeIndex::empty();
                    *practice_slot = PracticeStore::default();
                    ctx.db_manager
                        .set_health_state(StoreHealthState::RecoveryRequired {
                            reason_code: "rollback_failed".into(),
                            rescue_dir: Some(rescue_name.clone()),
                            detail: rb_err,
                        });
                    format!("rollback_failed_rescue_preserved:{rescue_name}")
                }
            }
        };

    // N3: Install staged files into live + run full 5.2 post-restore initialization BEFORE Commit!
    if tx.install_staged(ctx.layout, &staged, faults_ref).is_err() {
        return Err(execute_n5_rollback(
            &mut tx,
            faults_ref,
            &mut conn_guard,
            &mut practice_guard,
            &mut ki_guard,
            saved_practice,
        ));
    }

    let initialized = match run_post_restore_initialization(&db_path, request.now_ms) {
        Ok(init) => init,
        Err(_) => {
            return Err(execute_n5_rollback(
                &mut tx,
                faults_ref,
                &mut conn_guard,
                &mut practice_guard,
                &mut ki_guard,
                saved_practice,
            ));
        }
    };

    // N4: Normal Commit Point (write COMMITTED.marker -> delete COMMIT_PENDING.json)!
    let completed_cleanup = match tx.commit_normal(faults_ref) {
        Ok(c) => c,
        Err(_) => {
            drop(initialized);
            return Err(execute_n5_rollback(
                &mut tx,
                faults_ref,
                &mut conn_guard,
                &mut practice_guard,
                &mut ki_guard,
                saved_practice,
            ));
        }
    };

    // Best-effort counts strictly AFTER N4 commit point on the already-open connection.
    let restored_counts =
        read_restored_counts_best_effort(&initialized.conn, request.now_ms, faults_ref);

    // COMMIT ACHIEVED! Publish atomically under Lock Order `5.5` (T31, 6.4)!
    *conn_guard = Some(initialized.conn);
    *ki_guard = initialized.knowledge_index;
    *practice_guard = PracticeStore::default();
    let _ = ctx.db_manager.clear_revealed_card();
    ctx.media_cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clear();
    ctx.db_manager.set_health_state(StoreHealthState::Ready);

    // Release DB & index locks BEFORE post-commit cleanup & retention pruning (still under storage_op_lock)!
    drop(practice_guard);
    drop(conn_guard);
    drop(ki_guard);
    drop(_ki_refresh_guard);
    drop(_cross_book_guard);

    // Post-commit cleanup: failures return `Ok` with `cleanup_warning` and NEVER rollback (`6.4`, `T35`)!
    let mut warnings = Vec::new();
    drop(staged);
    if let Some(w) = completed_cleanup.cleanup(Some(faults_ref)) {
        warnings.push(w);
    }

    let mut protected = match ctx.pinned_internal_backups {
        Some(pins) => {
            let mut guard = pins.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(ref src_name) = request.unpin_source_after_commit {
                guard.remove(src_name);
            }
            let mut set = guard.clone();
            for p in request.pinned_file_names {
                set.insert(p);
            }
            set
        }
        None => request.pinned_file_names,
    };
    if let Some(ref src_name) = request.unpin_source_after_commit {
        protected.remove(src_name);
    }
    if let Some(ref fresh_name) = pre_restore_file_name {
        protected.insert(fresh_name.clone());
    }
    if let Err(prune_err) = prune_backups_by_kind(
        &ctx.layout.backups_dir,
        BackupKind::PreRestore,
        PRE_RESTORE_BACKUP_KEEP_COUNT,
        &protected,
    ) {
        warnings.push(format!("Cắt tỉa bản trước khôi phục chưa hoàn tất: {prune_err}"));
    }

    Ok(RestoreExecutionOutput {
        schema_version,
        restored_files,
        restored_pdfs,
        sync_paused: initialized.sync_paused,
        pre_restore_backup_file: pre_restore_file_name,
        active_exam_session_id: initialized.active_exam_session_id,
        recovered_from_locked_store: false,
        cleanup_warning: (!warnings.is_empty()).then(|| warnings.join("; ")),
        restored_counts,
    })
}

pub const DEFAULT_RESTORE_TICKET_TTL_SECS: u32 = 600;
pub const DEFAULT_RESTORE_TICKET_TTL: Duration =
    Duration::from_secs(DEFAULT_RESTORE_TICKET_TTL_SECS as u64);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePreflightDto {
    pub token: String,
    pub source_kind: RestoreSourceKind,
    pub source_file_name: Option<String>,
    pub display_name: Option<String>,
    pub archive_sha256: String,
    pub archive_bytes: u64,
    pub schema_version: i32,
    pub created_at_utc: String,
    pub includes_pdfs: bool,
    pub file_count: usize,
    pub pdf_file_count: usize,
    pub media_file_count: usize,
    pub total_expanded_bytes: u64,
    pub backup_counts: StoreCountsSummary,
    pub live_store_unavailable: bool,
    pub live_counts: Option<StoreCountsSummary>,
    pub is_live_store_empty: bool,
    pub requires_overwrite_ack: bool,
    pub pre_restore_will_include_pdfs: bool,
    pub rescue_copy_required: bool,
    pub live_pending_sync_outbox_count: Option<u64>,
    pub live_pending_resource_outbox_count: Option<u64>,
    pub live_open_tutor_or_practice_count: Option<u64>,
    pub live_resource_draft_count: Option<u64>,
    pub pdfs_removed_on_restore_count: usize,
    pub pdfs_overwritten_on_restore_count: usize,
    pub backup_books_missing_pdf_on_device_count: usize,
    pub backup_books_mismatched_pdf_on_device_count: usize,
    pub required_disk_bytes: u64,
    pub available_disk_bytes: u64,
    pub insufficient_disk_space: bool,
    pub ttl_seconds: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TicketPhase {
    AwaitingConfirm,
    Confirming { cancelled: bool },
    Staging,
}

#[derive(Debug, Clone)]
pub struct RestoreTicket {
    pub token: String,
    pub source_kind: RestoreSourceKind,
    pub source_file_name: Option<String>,
    pub saf_temp_path: Option<PathBuf>,
    pub zip_path: PathBuf,
    pub display_name: Option<String>,
    pub archive_sha256: String,
    pub archive_bytes: u64,
    pub store_generation: u64,
    pub live_store_unavailable: bool,
    pub live_fingerprint: String,
    pub requires_overwrite_ack: bool,
    pub preflight_gen: u64,
    pub phase: TicketPhase,
    pub created_at: Instant,
}

pub struct MintTicketInput {
    pub preflight_gen: u64,
    pub source_kind: RestoreSourceKind,
    pub source_file_name: Option<String>,
    pub saf_temp_path: Option<PathBuf>,
    pub zip_path: PathBuf,
    pub display_name: Option<String>,
    pub store_generation: u64,
    pub inspect: ash_core::backup::PreflightInspectionResult,
}

#[derive(Debug)]
struct TicketTimerSignal {
    cancelled: Mutex<bool>,
    condvar: Condvar,
}

impl TicketTimerSignal {
    fn new() -> Self {
        Self {
            cancelled: Mutex::new(false),
            condvar: Condvar::new(),
        }
    }

    fn cancel(&self) {
        let mut guard = self.cancelled.lock().unwrap_or_else(|e| e.into_inner());
        *guard = true;
        self.condvar.notify_all();
    }

    fn wait_ttl(&self, ttl: Duration) -> bool {
        let deadline = Instant::now() + ttl;
        let mut guard = self.cancelled.lock().unwrap_or_else(|e| e.into_inner());
        while !*guard {
            let now = Instant::now();
            if now >= deadline {
                return true;
            }
            let remaining = deadline.saturating_duration_since(now);
            let (next_guard, wait_res) = self
                .condvar
                .wait_timeout(guard, remaining)
                .unwrap_or_else(|e| e.into_inner());
            guard = next_guard;
            if wait_res.timed_out() && !*guard && Instant::now() >= deadline {
                return true;
            }
        }
        false
    }
}

#[derive(Debug, Default)]
struct PendingRestoreState {
    latest_preflight_gen: u64,
    active: Option<RestoreTicket>,
    live_timer_cancel: Option<Arc<TicketTimerSignal>>,
}

fn remove_owned_saf_temp(tmp_dir: &Path, maybe_path: Option<&Path>) -> Result<(), String> {
    let Some(path) = maybe_path else {
        return Ok(());
    };
    let tmp_norm = canonical_or_lexical(tmp_dir);
    let path_norm = canonical_or_lexical(path);
    if paths_equal_platform(&path_norm, &tmp_norm)
        || !path_starts_with_platform(&path_norm, &tmp_norm)
    {
        return Ok(());
    }
    match fs::symlink_metadata(path) {
        Ok(md) => {
            if crate::is_symlink_or_reparse(&md) || !md.is_file() {
                return Ok(());
            }
            fs::remove_file(path).map_err(|e| e.to_string())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err.to_string()),
    }
}

/// Drop guard owning an Android SAF temporary ZIP copy prior to ticket minting (`5.5`, `T30`).
pub struct OwnedSafTempGuard {
    tmp_dir: PathBuf,
    path: Option<PathBuf>,
}

impl OwnedSafTempGuard {
    pub fn new(tmp_dir: &Path, path: Option<PathBuf>) -> Self {
        Self {
            tmp_dir: tmp_dir.to_path_buf(),
            path,
        }
    }

    pub fn take_for_mint(&mut self) -> Option<PathBuf> {
        self.path.take()
    }
}

impl Drop for OwnedSafTempGuard {
    fn drop(&mut self) {
        let _ = remove_owned_saf_temp(&self.tmp_dir, self.path.as_deref());
    }
}

#[derive(Clone, Debug)]
pub struct PendingRestoreStore {
    inner: Arc<Mutex<PendingRestoreState>>,
    pinned_internal_backups: Arc<Mutex<HashSet<String>>>,
    tmp_dir: PathBuf,
    ttl: Duration,
}

pub struct ConfirmReservation {
    store: PendingRestoreStore,
    ticket: RestoreTicket,
    post_commit_saf_handled: bool,
}

impl ConfirmReservation {
    pub fn token(&self) -> &str {
        &self.ticket.token
    }

    pub fn ticket(&self) -> &RestoreTicket {
        &self.ticket
    }

    pub fn finalize_after_lock(&self, overwrite_ack: bool) -> Result<(), String> {
        self.store
            .finalize_ticket_after_lock(&self.ticket.token, overwrite_ack)
    }

    pub fn cleanup_saf_after_commit(&mut self) -> Option<String> {
        self.post_commit_saf_handled = true;
        match remove_owned_saf_temp(&self.store.tmp_dir, self.ticket.saf_temp_path.as_deref()) {
            Ok(()) => None,
            Err(err) => Some(format!(
                "Xóa tệp ZIP tạm sau khi khôi phục gặp lỗi: {err}"
            )),
        }
    }
}

impl Drop for ConfirmReservation {
    fn drop(&mut self) {
        let saf_to_clean = self.ticket.saf_temp_path.take();
        {
            let mut state = self
                .store
                .inner
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if state
                .active
                .as_ref()
                .is_some_and(|t| t.token == self.ticket.token)
            {
                state.active = None;
                if let Some(signal) = state.live_timer_cancel.take() {
                    signal.cancel();
                }
            }
            if let Some(ref src_name) = self.ticket.source_file_name {
                self.store
                    .pinned_internal_backups
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(src_name);
            }
        }
        if !self.post_commit_saf_handled {
            let _ = remove_owned_saf_temp(&self.store.tmp_dir, saf_to_clean.as_deref());
        }
    }
}

impl PendingRestoreStore {
    pub fn new(tmp_dir: &Path, pinned_internal_backups: Arc<Mutex<HashSet<String>>>) -> Self {
        Self::with_ttl(tmp_dir, pinned_internal_backups, DEFAULT_RESTORE_TICKET_TTL)
    }

    pub fn with_ttl(
        tmp_dir: &Path,
        pinned_internal_backups: Arc<Mutex<HashSet<String>>>,
        ttl: Duration,
    ) -> Self {
        Self {
            inner: Arc::new(Mutex::new(PendingRestoreState::default())),
            pinned_internal_backups,
            tmp_dir: tmp_dir.to_path_buf(),
            ttl,
        }
    }

    pub fn ensure_not_confirming_or_staging(&self) -> Result<(), String> {
        let state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if matches!(
            state.active.as_ref().map(|t| t.phase),
            Some(TicketPhase::Confirming { .. } | TicketPhase::Staging)
        ) {
            return Err("storage_busy".into());
        }
        Ok(())
    }

    pub fn allocate_preflight_generation(&self) -> Result<u64, String> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if matches!(
            state.active.as_ref().map(|t| t.phase),
            Some(TicketPhase::Confirming { .. } | TicketPhase::Staging)
        ) {
            return Err("storage_busy".into());
        }
        state.latest_preflight_gen = state.latest_preflight_gen.saturating_add(1);
        Ok(state.latest_preflight_gen)
    }

    pub fn mint_ticket_if_latest(
        &self,
        input: MintTicketInput,
    ) -> Result<RestorePreflightDto, String> {
        let mut saf_to_delete_outside: Option<PathBuf> = None;
        let token = Uuid::new_v4().to_string();
        let dto;

        {
            let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if input.preflight_gen != state.latest_preflight_gen {
                saf_to_delete_outside = input.saf_temp_path;
                drop(state);
                let _ = remove_owned_saf_temp(&self.tmp_dir, saf_to_delete_outside.as_deref());
                return Err("preflight_superseded".into());
            }
            if matches!(
                state.active.as_ref().map(|t| t.phase),
                Some(TicketPhase::Confirming { .. } | TicketPhase::Staging)
            ) {
                saf_to_delete_outside = input.saf_temp_path;
                drop(state);
                let _ = remove_owned_saf_temp(&self.tmp_dir, saf_to_delete_outside.as_deref());
                return Err("storage_busy".into());
            }

            if let Some(old_signal) = state.live_timer_cancel.take() {
                old_signal.cancel();
            }
            let old_ticket = state.active.take();
            if let Some(old) = old_ticket {
                if let Some(ref old_name) = old.source_file_name
                    && input.source_file_name.as_deref() != Some(old_name.as_str())
                {
                    self.pinned_internal_backups
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .remove(old_name);
                }
                if old.saf_temp_path != input.saf_temp_path {
                    saf_to_delete_outside = old.saf_temp_path;
                }
            }

            if let Some(ref new_name) = input.source_file_name {
                self.pinned_internal_backups
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(new_name.clone());
            }

            let ttl_seconds =
                u32::try_from(self.ttl.as_secs()).unwrap_or(DEFAULT_RESTORE_TICKET_TTL_SECS);
            let inspect = input.inspect;
            let ticket = RestoreTicket {
                token: token.clone(),
                source_kind: input.source_kind,
                source_file_name: input.source_file_name.clone(),
                saf_temp_path: input.saf_temp_path,
                zip_path: input.zip_path,
                display_name: input.display_name.clone(),
                archive_sha256: inspect.archive_sha256.clone(),
                archive_bytes: inspect.archive_bytes,
                store_generation: input.store_generation,
                live_store_unavailable: inspect.live_store_unavailable,
                live_fingerprint: inspect.live_fingerprint.clone(),
                requires_overwrite_ack: inspect.requires_overwrite_ack,
                preflight_gen: input.preflight_gen,
                phase: TicketPhase::AwaitingConfirm,
                created_at: Instant::now(),
            };
            dto = RestorePreflightDto {
                token: token.clone(),
                source_kind: input.source_kind,
                source_file_name: input.source_file_name,
                display_name: input.display_name,
                archive_sha256: inspect.archive_sha256,
                archive_bytes: inspect.archive_bytes,
                schema_version: inspect.schema_version,
                created_at_utc: inspect.created_at_utc,
                includes_pdfs: inspect.includes_pdfs,
                file_count: inspect.file_count,
                pdf_file_count: inspect.pdf_file_count,
                media_file_count: inspect.media_file_count,
                total_expanded_bytes: inspect.total_expanded_bytes,
                backup_counts: inspect.backup_counts,
                live_store_unavailable: inspect.live_store_unavailable,
                live_counts: inspect.live_counts,
                is_live_store_empty: inspect.is_live_store_empty,
                requires_overwrite_ack: inspect.requires_overwrite_ack,
                pre_restore_will_include_pdfs: inspect.pre_restore_will_include_pdfs,
                rescue_copy_required: inspect.rescue_copy_required,
                live_pending_sync_outbox_count: inspect.live_pending_sync_outbox_count,
                live_pending_resource_outbox_count: inspect.live_pending_resource_outbox_count,
                live_open_tutor_or_practice_count: inspect.live_open_tutor_or_practice_count,
                live_resource_draft_count: inspect.live_resource_draft_count,
                pdfs_removed_on_restore_count: inspect.pdfs_removed_on_restore_count,
                pdfs_overwritten_on_restore_count: inspect.pdfs_overwritten_on_restore_count,
                backup_books_missing_pdf_on_device_count: inspect
                    .backup_books_missing_pdf_on_device_count,
                backup_books_mismatched_pdf_on_device_count: inspect
                    .backup_books_mismatched_pdf_on_device_count,
                required_disk_bytes: inspect.required_disk_bytes,
                available_disk_bytes: inspect.available_disk_bytes,
                insufficient_disk_space: inspect.insufficient_disk_space,
                ttl_seconds,
            };

            let timer_signal = Arc::new(TicketTimerSignal::new());
            state.live_timer_cancel = Some(Arc::clone(&timer_signal));
            state.active = Some(ticket);

            let store = self.clone();
            let timer_token = token;
            let ttl = self.ttl;
            let _ = std::thread::Builder::new()
                .name("ash-restore-ticket-ttl".to_string())
                .spawn(move || {
                    if timer_signal.wait_ttl(ttl) {
                        store.expire_if_still_awaiting(&timer_token);
                    }
                });
        }

        let _ = remove_owned_saf_temp(&self.tmp_dir, saf_to_delete_outside.as_deref());
        Ok(dto)
    }

    pub fn expire_if_still_awaiting(&self, token: &str) -> bool {
        let mut saf_to_clean = None;
        let expired = {
            let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let should_expire = state
                .active
                .as_ref()
                .is_some_and(|t| t.token == token && matches!(t.phase, TicketPhase::AwaitingConfirm));
            if should_expire {
                state.live_timer_cancel = None;
                if let Some(old) = state.active.take() {
                    if let Some(ref name) = old.source_file_name {
                        self.pinned_internal_backups
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .remove(name);
                    }
                    saf_to_clean = old.saf_temp_path;
                }
                true
            } else {
                false
            }
        };
        let _ = remove_owned_saf_temp(&self.tmp_dir, saf_to_clean.as_deref());
        expired
    }

    pub fn cancel_ticket(&self, token: &str) -> Result<(), String> {
        let saf_to_clean = {
            let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(ref mut active) = state.active else {
                return Ok(());
            };
            if active.token != token {
                return Ok(());
            }
            match &mut active.phase {
                TicketPhase::Staging => return Err("storage_busy".into()),
                TicketPhase::Confirming { cancelled } => {
                    *cancelled = true;
                    return Ok(());
                }
                TicketPhase::AwaitingConfirm => {
                    if let Some(signal) = state.live_timer_cancel.take() {
                        signal.cancel();
                    }
                    let old = state.active.take().expect("checked active above");
                    if let Some(ref name) = old.source_file_name {
                        self.pinned_internal_backups
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .remove(name);
                    }
                    old.saf_temp_path
                }
            }
        };
        let _ = remove_owned_saf_temp(&self.tmp_dir, saf_to_clean.as_deref());
        Ok(())
    }

    pub fn begin_confirm(
        &self,
        token: &str,
        overwrite_ack: bool,
    ) -> Result<ConfirmReservation, String> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let is_expired = match state.active.as_ref() {
            None => return Err("restore_ticket_not_found".into()),
            Some(t) if t.token != token => return Err("restore_ticket_not_found".into()),
            Some(t) if !matches!(t.phase, TicketPhase::AwaitingConfirm) => {
                return Err("storage_busy".into());
            }
            Some(t) => t.created_at.elapsed() >= self.ttl,
        };
        if is_expired {
            if let Some(signal) = state.live_timer_cancel.take() {
                signal.cancel();
            }
            let expired = state.active.take().expect("checked active above");
            if let Some(ref name) = expired.source_file_name {
                self.pinned_internal_backups
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(name);
            }
            let saf_to_clean = expired.saf_temp_path;
            drop(state);
            let _ = remove_owned_saf_temp(&self.tmp_dir, saf_to_clean.as_deref());
            return Err("restore_ticket_expired".into());
        }

        let requires_ack = state
            .active
            .as_ref()
            .expect("checked active above")
            .requires_overwrite_ack;
        if requires_ack && !overwrite_ack {
            return Err("overwrite_ack_required".into());
        }

        let cloned = {
            let active = state.active.as_mut().expect("checked active above");
            active.phase = TicketPhase::Confirming { cancelled: false };
            active.clone()
        };
        if let Some(signal) = state.live_timer_cancel.take() {
            signal.cancel();
        }
        Ok(ConfirmReservation {
            store: self.clone(),
            ticket: cloned,
            post_commit_saf_handled: false,
        })
    }

    fn finalize_ticket_after_lock(&self, token: &str, overwrite_ack: bool) -> Result<(), String> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let Some(ref mut active) = state.active else {
            return Err("restore_ticket_not_found".into());
        };
        if active.token != token {
            return Err("restore_ticket_not_found".into());
        }
        match active.phase {
            TicketPhase::Confirming { cancelled: true } => Err("restore_cancelled".into()),
            TicketPhase::Confirming { cancelled: false } => {
                if active.created_at.elapsed() >= self.ttl {
                    return Err("restore_ticket_expired".into());
                }
                if active.requires_overwrite_ack && !overwrite_ack {
                    return Err("overwrite_ack_required".into());
                }
                active.phase = TicketPhase::Staging;
                Ok(())
            }
            TicketPhase::AwaitingConfirm | TicketPhase::Staging => Err("storage_busy".into()),
        }
    }

    #[cfg(test)]
    pub fn active_token(&self) -> Option<(String, TicketPhase)> {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .active
            .as_ref()
            .map(|t| (t.token.clone(), t.phase))
    }
}

#[allow(clippy::too_many_arguments)]
pub fn preflight_backup_archive_blocking(
    db_manager: &DbManager,
    pending_restore: &PendingRestoreStore,
    layout: &StorageLayout,
    req_gen: u64,
    source_kind: RestoreSourceKind,
    source_file_name: Option<String>,
    saf_temp_path: Option<PathBuf>,
    zip_path: PathBuf,
    display_name: Option<String>,
    now_ms: i64,
) -> Result<RestorePreflightDto, String> {
    preflight_backup_archive_with_hook_blocking(
        db_manager,
        pending_restore,
        layout,
        req_gen,
        source_kind,
        source_file_name,
        saf_temp_path,
        zip_path,
        display_name,
        now_ms,
        || {},
    )
}

#[allow(clippy::too_many_arguments)]
pub fn preflight_backup_archive_with_hook_blocking<H>(
    db_manager: &DbManager,
    pending_restore: &PendingRestoreStore,
    layout: &StorageLayout,
    req_gen: u64,
    source_kind: RestoreSourceKind,
    source_file_name: Option<String>,
    saf_temp_path: Option<PathBuf>,
    zip_path: PathBuf,
    display_name: Option<String>,
    now_ms: i64,
    before_mint_hook: H,
) -> Result<RestorePreflightDto, String>
where
    H: FnOnce(),
{
    let mut saf_guard = OwnedSafTempGuard::new(&layout.tmp_dir, saf_temp_path);

    if db_manager.is_ready() && db_manager.has_unexpired_active_exam_readonly(now_ms)? {
        return Err("exam_active".into());
    }

    let (store_gen, inspect) = db_manager.with_preflight_snapshot(|conn, practice, store_gen, live_unavail| {
        let res = inspect_backup_for_preflight(
            layout,
            &zip_path,
            conn,
            practice,
            store_gen,
            live_unavail,
            now_ms,
        )
        .map_err(|e| map_backup_error_code(&e))?;
        Ok((store_gen, res))
    })?;

    before_mint_hook();

    let owned_saf = saf_guard.take_for_mint();
    pending_restore.mint_ticket_if_latest(MintTicketInput {
        preflight_gen: req_gen,
        source_kind,
        source_file_name,
        saf_temp_path: owned_saf,
        zip_path,
        display_name,
        store_generation: store_gen,
        inspect,
    })
}

#[allow(clippy::too_many_arguments)]
pub fn confirm_restore_blocking(
    db_manager: &DbManager,
    pdf_engine: &PdfEngine,
    media_cache: &Mutex<MediaTileCache>,
    knowledge_index: &RwLock<KnowledgeIndex>,
    knowledge_refresh_lock: &Mutex<()>,
    layout: &StorageLayout,
    background_services: Option<&BackgroundServicesController>,
    pinned_internal_backups: &Mutex<HashSet<String>>,
    pending_restore: &PendingRestoreStore,
    token: &str,
    overwrite_ack: bool,
    now_ms: i64,
) -> Result<RestoreExecutionOutput, String> {
    confirm_restore_with_hooks_blocking(
        db_manager,
        pdf_engine,
        media_cache,
        knowledge_index,
        knowledge_refresh_lock,
        layout,
        background_services,
        pinned_internal_backups,
        pending_restore,
        token,
        overwrite_ack,
        now_ms,
        || Ok(()),
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn confirm_restore_with_hooks_blocking<H>(
    db_manager: &DbManager,
    pdf_engine: &PdfEngine,
    media_cache: &Mutex<MediaTileCache>,
    knowledge_index: &RwLock<KnowledgeIndex>,
    knowledge_refresh_lock: &Mutex<()>,
    layout: &StorageLayout,
    background_services: Option<&BackgroundServicesController>,
    pinned_internal_backups: &Mutex<HashSet<String>>,
    pending_restore: &PendingRestoreStore,
    token: &str,
    overwrite_ack: bool,
    now_ms: i64,
    pre_stage_test_hook: H,
    faults: Option<&mut RestoreFaultInjector>,
) -> Result<RestoreExecutionOutput, String>
where
    H: FnOnce() -> Result<(), String>,
{
    let mut reservation = pending_restore.begin_confirm(token, overwrite_ack)?;
    let ticket = reservation.ticket().clone();
    let expected_fp = ticket.live_fingerprint.clone();
    let expected_store_gen = ticket.store_generation;
    let initial_pins = {
        pinned_internal_backups
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    };

    let res = execute_restore_transaction(
        RestoreRuntimeContext {
            db_manager,
            pdf_engine,
            media_cache,
            knowledge_index,
            knowledge_refresh_lock,
            layout,
            background_services,
            pinned_internal_backups: Some(pinned_internal_backups),
        },
        RestoreTransactionRequest {
            zip_path: ticket.zip_path.clone(),
            expected_archive_identity: Some((ticket.archive_sha256.clone(), ticket.archive_bytes)),
            expected_store_generation: Some(expected_store_gen),
            expected_live_store_unavailable: ticket.live_store_unavailable,
            overwrite_ack,
            pinned_file_names: initial_pins,
            unpin_source_after_commit: ticket.source_file_name.clone(),
            now_ms,
        },
        || {
            reservation.finalize_after_lock(overwrite_ack)?;
            pre_stage_test_hook()
        },
        |conn_opt, practice, recheck_layout, recheck_unavail| {
            let current = compute_live_store_fingerprint(
                conn_opt,
                practice,
                recheck_layout,
                expected_store_gen,
                recheck_unavail,
                now_ms,
            )
            .map_err(|e| map_backup_error_code(&e))?;
            if current.fingerprint != expected_fp {
                return Err("live_store_changed_recheck".into());
            }
            Ok(())
        },
        faults,
    );

    match res {
        Ok(mut out) => {
            if let Some(saf_warn) = reservation.cleanup_saf_after_commit() {
                out.cleanup_warning = Some(match out.cleanup_warning.take() {
                    Some(existing) => format!("{existing}; {saf_warn}"),
                    None => saf_warn,
                });
            }
            Ok(out)
        }
        Err(err) => Err(err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::knowledge::refresh_knowledge_index;
    use crate::commands::library::reader::open_library_book_blocking;
    use crate::commands::android::check_native_pdf_writer_gate;
    use crate::protocols::ashmedia::DEFAULT_MEDIA_CACHE_MAX_BYTES;
    use crate::protocols::ashpdf::handle_ashpdf_request_with_db;
    use crate::test_support::{acquire_test_pdf_engine, build_single_page_pdf};
    use ash_core::backup::{BackupOptions, create_backup_zip};
    use ash_core::db::open_database;
    use ash_core::flashcards::{
        CreateFlashcardInput, FlashcardCardType, FlashcardSourceKind, create_deck, create_flashcard,
    };
    use ash_core::library::{get_library_book, import_pdf_book_from_path};
    use ash_core::qbank::session::CreateStudySessionInput;
    use ash_core::qbank::session::practice::PracticeAction;
    use ash_storage::resolve_windows_data_root;
    use std::io::ErrorKind;
    use std::sync::Barrier;

    fn seed_deck_and_card(
        db: &DbManager,
        deck_name: &str,
        card_front: &str,
        now_ms: i64,
    ) -> (String, String) {
        db.with_conn_mut(|conn| {
            let deck = create_deck(conn, deck_name, None, None, now_ms)
                .map_err(|e| e.to_string())?;
            let card = create_flashcard(
                conn,
                CreateFlashcardInput {
                    deck_id: Some(deck.id.clone()),
                    card_type: FlashcardCardType::Basic,
                    front: card_front.into(),
                    back: format!("Đáp án {card_front}"),
                    cloze_template: None,
                    extra_note: None,
                    image_refs: vec![],
                    source_kind: FlashcardSourceKind::Manual,
                    source_ref: None,
                    source_question_id: None,
                    source_highlight_id: None,
                },
                now_ms + 1,
            )
            .map_err(|e| e.to_string())?;
            Ok((deck.id, card.id))
        })
        .unwrap()
    }

    #[test]
    fn t25_t26_storage_activity_gate_blocks_restore_and_native_writers_bidirectionally() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db = DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir)
            .unwrap();

        // Case A: RestoreExclusiveLease active -> writer & PDF open & spike gate get "storage_busy"
        {
            let _restore_lease = db.activity_gate.try_acquire_restore_exclusive().unwrap();
            assert_eq!(
                db.activity_gate.try_acquire_writer().err().as_deref(),
                Some("storage_busy")
            );
            assert_eq!(
                db.activity_gate.try_acquire_pdf_open().err().as_deref(),
                Some("storage_busy")
            );
            assert_eq!(
                check_native_pdf_writer_gate(&db, 1_000).err().as_deref(),
                Some("storage_busy")
            );
        }

        // Case B: ExternalWriterLease active (e.g. spike/SAF picker or Drive book transfer) -> Restore gets "storage_busy"
        {
            let _writer_lease = check_native_pdf_writer_gate(&db, 1_000).unwrap();
            assert_eq!(
                db.activity_gate.try_acquire_restore_exclusive().err().as_deref(),
                Some("storage_busy")
            );
        }

        // Case C: RecoveryRequired blocks native writers BEFORE opening picker (`T40`)
        db.set_health_state(StoreHealthState::RecoveryRequired {
            reason_code: "corrupt_live_database".into(),
            rescue_dir: None,
            detail: "test".into(),
        });
        assert!(
            check_native_pdf_writer_gate(&db, 1_000)
                .unwrap_err()
                .starts_with("recovery_required:")
        );
    }

    #[test]
    fn t12_t53_store_generation_is_independent_of_image_epoch_and_blocks_stale_callbacks() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db = DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir)
            .unwrap();

        let gen0 = db.store_generation();
        // Normal card reveal calls invalidate_images() -> MUST NOT bump store_generation (R20)!
        db.invalidate_images().unwrap();
        db.invalidate_images().unwrap();
        assert_eq!(db.store_generation(), gen0);

        // Restore store replacement bumps BOTH store_generation and image_epoch (never decremented)
        let gen1 = db.bump_store_generation();
        assert_eq!(gen1, gen0 + 1);
        assert_eq!(db.store_generation(), gen1);
    }

    #[test]
    fn t04_t05_t22_t23_t32_t35_t36_t40_t55_runtime_restore_rollback_rescue_and_background_once() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");

        // T55: CleanFirstInstall initializes DB cleanly
        let db_manager = Arc::new(DbManager::initialize_from_layout(&layout).unwrap());
        assert!(db_manager.is_ready());
        seed_deck_and_card(&db_manager, "Deck A", "Propofol", 1_000);
        let media_cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock).unwrap();

        // Prepare Store B archive
        let tmp_b = tempfile::tempdir().unwrap();
        let layout_b = resolve_windows_data_root(tmp_b.path()).unwrap();
        let db_b = DbManager::open(&layout_b.db_dir.join("anesthesia.sqlite"), &layout_b.backups_dir)
            .unwrap();
        seed_deck_and_card(&db_b, "Deck B", "Sugammadex", 2_000);
        let zip_b = tmp_b.path().join("store_b.zip");
        db_b.with_conn(|c| {
            create_backup_zip(c, &layout_b, &zip_b, BackupOptions::default(), "2026-12-17T09:00:00Z")
                .map(|_| ())
                .map_err(|e| e.to_string())
        })
        .unwrap();
        drop(db_b);

        // Seed a RAM Practice draft (T32) by verifying open_session_count via direct PracticeStore
        // and test T04 + T22 rollback preserves live DB and RAM Practice!
        {
            let mut faults = RestoreFaultInjector {
                fail_commit_delete_pending: Some(ErrorKind::PermissionDenied),
                ..Default::default()
            };
            let err = execute_restore_transaction(
                RestoreRuntimeContext {
                    db_manager: &db_manager,
                    pdf_engine: &pdf_engine,
                    media_cache: &media_cache,
                    knowledge_index: &knowledge_index,
                    knowledge_refresh_lock: &knowledge_refresh_lock,
                    layout: &layout,
                    background_services: None,
                    pinned_internal_backups: None,
                },
                RestoreTransactionRequest {
                    zip_path: zip_b.clone(),
                    expected_archive_identity: None,
                    expected_store_generation: Some(db_manager.store_generation()),
                    expected_live_store_unavailable: false,
                    overwrite_ack: true,
                    pinned_file_names: HashSet::new(),
                    unpin_source_after_commit: None,
                    now_ms: 1_797_500_000_000,
                },
                || Ok(()),
                |_, _, _, _| Ok(()),
                Some(&mut faults),
            )
            .unwrap_err();
            assert_eq!(err, "swap_failed_rolled_back");
            assert!(db_manager.is_ready());
            let names: Vec<String> = db_manager
                .with_conn(|c| {
                    let mut st = c.prepare("SELECT name FROM flashcard_decks").unwrap();
                    Ok(st
                        .query_map([], |r| r.get::<_, String>(0))
                        .unwrap()
                        .map(|r| r.unwrap())
                        .collect())
                })
                .unwrap();
            assert_eq!(names, vec!["Deck A"]);
            assert!(
                !knowledge_index
                    .read()
                    .unwrap()
                    .lookup_term("Propofol")
                    .is_empty()
            );
        }

        // T35: Post-commit cleanup failure still returns Ok + cleanup_warning and commits B!
        {
            let mut faults = RestoreFaultInjector {
                fail_cleanup_after_commit: Some(ErrorKind::PermissionDenied),
                ..Default::default()
            };
            let out = execute_restore_transaction(
                RestoreRuntimeContext {
                    db_manager: &db_manager,
                    pdf_engine: &pdf_engine,
                    media_cache: &media_cache,
                    knowledge_index: &knowledge_index,
                    knowledge_refresh_lock: &knowledge_refresh_lock,
                    layout: &layout,
                    background_services: None,
                    pinned_internal_backups: None,
                },
                RestoreTransactionRequest {
                    zip_path: zip_b.clone(),
                    expected_archive_identity: None,
                    expected_store_generation: Some(db_manager.store_generation()),
                    expected_live_store_unavailable: false,
                    overwrite_ack: true,
                    pinned_file_names: HashSet::new(),
                    unpin_source_after_commit: None,
                    now_ms: 1_797_500_010_000,
                },
                || Ok(()),
                |_, _, _, _| Ok(()),
                Some(&mut faults),
            )
            .unwrap();
            assert!(out.cleanup_warning.is_some());
            assert!(out.pre_restore_backup_file.is_some());
            assert!(!out.recovered_from_locked_store);
        }

        // T05 + T23 + T36 + T40: Trigger double failure -> RecoveryRequired with conn=None,
        // remove live DB to simulate worst partial failure, confirm with_conn refuses & NEVER creates DB,
        // then rescue from B, add C, verify background controller starts at most once, and restart twice!
        {
            let mut faults = RestoreFaultInjector {
                fail_after_db_swap: Some(ErrorKind::BrokenPipe),
                fail_during_rollback: Some(ErrorKind::PermissionDenied),
                ..Default::default()
            };
            let err = execute_restore_transaction(
                RestoreRuntimeContext {
                    db_manager: &db_manager,
                    pdf_engine: &pdf_engine,
                    media_cache: &media_cache,
                    knowledge_index: &knowledge_index,
                    knowledge_refresh_lock: &knowledge_refresh_lock,
                    layout: &layout,
                    background_services: None,
                    pinned_internal_backups: None,
                },
                RestoreTransactionRequest {
                    zip_path: zip_b.clone(),
                    expected_archive_identity: None,
                    expected_store_generation: Some(db_manager.store_generation()),
                    expected_live_store_unavailable: false,
                    overwrite_ack: true,
                    pinned_file_names: HashSet::new(),
                    unpin_source_after_commit: None,
                    now_ms: 1_797_500_020_000,
                },
                || Ok(()),
                |_, _, _, _| Ok(()),
                Some(&mut faults),
            )
            .unwrap_err();
            assert!(err.starts_with("rollback_failed_rescue_preserved:"));
            assert!(!db_manager.is_ready());

            let _ = fs::remove_file(&db_path);
            assert!(!db_path.exists());
            assert!(
                db_manager
                    .with_conn(|_| Ok(()))
                    .unwrap_err()
                    .starts_with("recovery_required:")
            );
            assert!(!db_path.exists(), "T23: locked store MUST NEVER auto-create empty DB!");

            let pins = Arc::new(Mutex::new(HashSet::new()));
            let bg = BackgroundServicesController::new(
                Arc::clone(&db_manager),
                Arc::clone(&pdf_engine),
                layout.clone(),
                pins,
            );
            assert!(!bg.is_started());

            let rescued = execute_restore_transaction(
                RestoreRuntimeContext {
                    db_manager: &db_manager,
                    pdf_engine: &pdf_engine,
                    media_cache: &media_cache,
                    knowledge_index: &knowledge_index,
                    knowledge_refresh_lock: &knowledge_refresh_lock,
                    layout: &layout,
                    background_services: Some(&bg),
                    pinned_internal_backups: None,
                },
                RestoreTransactionRequest {
                    zip_path: zip_b.clone(),
                    expected_archive_identity: None,
                    expected_store_generation: Some(db_manager.store_generation()),
                    expected_live_store_unavailable: true,
                    overwrite_ack: true,
                    pinned_file_names: HashSet::new(),
                    unpin_source_after_commit: None,
                    now_ms: 1_797_500_030_000,
                },
                || Ok(()),
                |_, _, _, _| Ok(()),
                None,
            )
            .unwrap();
            assert!(rescued.recovered_from_locked_store);
            assert!(db_manager.is_ready());
            assert!(bg.is_started(), "T40: background services must start once on rescue exit");
            assert!(!bg.ensure_started_once(1_797_500_030_000).unwrap(), "T40: second start must be no-op");

            // Add new record C after rescue success, then simulate 2 restarts via initialize_from_layout!
            seed_deck_and_card(&db_manager, "Deck C Post-Rescue", "Etomidate", 3_000);
            drop(bg);
            drop(db_manager);

            for restart in 1..=2 {
                let restarted = DbManager::initialize_from_layout(&layout).unwrap();
                assert!(restarted.is_ready(), "restart {restart} must stay Ready");
                let deck_names: Vec<String> = restarted
                    .with_conn(|c| {
                        let mut st = c.prepare("SELECT name FROM flashcard_decks ORDER BY name").unwrap();
                        Ok(st
                            .query_map([], |r| r.get::<_, String>(0))
                            .unwrap()
                            .map(|r| r.unwrap())
                            .collect())
                    })
                    .unwrap();
                assert_eq!(deck_names, vec!["Deck B", "Deck C Post-Rescue"]);
            }
        }
    }

    #[test]
    fn t31_t48_concurrent_readers_never_deadlock_or_observe_mixed_index_and_db_generations() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_manager = Arc::new(
            DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap(),
        );
        seed_deck_and_card(&db_manager, "Store Propofol", "Propofol", 1_000);
        let media_cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock).unwrap();

        let tmp_b = tempfile::tempdir().unwrap();
        let layout_b = resolve_windows_data_root(tmp_b.path()).unwrap();
        let db_b = DbManager::open(&layout_b.db_dir.join("anesthesia.sqlite"), &layout_b.backups_dir)
            .unwrap();
        seed_deck_and_card(&db_b, "Store Sugammadex", "Sugammadex", 2_000);
        let zip_b = tmp_b.path().join("sugammadex.zip");
        db_b.with_conn(|c| {
            create_backup_zip(c, &layout_b, &zip_b, BackupOptions::default(), "2026-12-17T09:05:00Z")
                .map(|_| ())
                .map_err(|e| e.to_string())
        })
        .unwrap();
        drop(db_b);

        let done = Arc::new(AtomicBool::new(false));
        let start_barrier = Arc::new(Barrier::new(5));

        std::thread::scope(|scope| {
            for _ in 0..4 {
                let db = Arc::clone(&db_manager);
                let ki = Arc::clone(&knowledge_index);
                let done_flag = Arc::clone(&done);
                let bar = Arc::clone(&start_barrier);
                scope.spawn(move || {
                    bar.wait();
                    while !done_flag.load(Ordering::Acquire) {
                        // Lock order: knowledge_index.read() -> db_manager.with_conn(...) (same as study.rs & library.rs)
                        let guard = ki.read().unwrap();
                        let has_propofol_idx = !guard.lookup_term("Propofol").is_empty();
                        let has_suga_idx = !guard.lookup_term("Sugammadex").is_empty();
                        let db_deck: String = db
                            .with_conn(|c| {
                                c.query_row("SELECT name FROM flashcard_decks LIMIT 1", [], |r| r.get(0))
                                    .map_err(|e| e.to_string())
                            })
                            .unwrap();
                        if db_deck == "Store Propofol" {
                            assert!(has_propofol_idx && !has_suga_idx, "mixed index/DB generation detected!");
                        } else if db_deck == "Store Sugammadex" {
                            assert!(has_suga_idx && !has_propofol_idx, "mixed index/DB generation detected!");
                        } else {
                            panic!("unexpected deck {db_deck}");
                        }
                    }
                });
            }

            start_barrier.wait();
            execute_restore_transaction(
                RestoreRuntimeContext {
                    db_manager: &db_manager,
                    pdf_engine: &pdf_engine,
                    media_cache: &media_cache,
                    knowledge_index: &knowledge_index,
                    knowledge_refresh_lock: &knowledge_refresh_lock,
                    layout: &layout,
                    background_services: None,
                    pinned_internal_backups: None,
                },
                RestoreTransactionRequest {
                    zip_path: zip_b.clone(),
                    expected_archive_identity: None,
                    expected_store_generation: Some(db_manager.store_generation()),
                    expected_live_store_unavailable: false,
                    overwrite_ack: true,
                    pinned_file_names: HashSet::new(),
                    unpin_source_after_commit: None,
                    now_ms: 1_797_500_050_000,
                },
                || Ok(()),
                |_, _, _, _| Ok(()),
                None,
            )
            .unwrap();
            done.store(true, Ordering::Release);
        });
    }

    #[test]
    fn t52_ac10_runtime_pdf_identity_blocks_mismatched_open_and_cover_without_updating_last_opened() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db = DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir)
            .unwrap();

        let src_pdf = tmp.path().join("original.pdf");
        let original_bytes = build_single_page_pdf("Miller Anesthesia Original");
        fs::write(&src_pdf, &original_bytes).unwrap();
        let imported = db
            .with_conn_mut(|c| {
                import_pdf_book_from_path(c, &layout, &pdf_engine, &src_pdf, 1_000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        pdf_engine.close_all_books().unwrap();

        let disk_pdf = layout.root.join(&imported.book.file_rel_path);
        // Replace physical PDF bytes with a different valid PDF at the exact same path!
        fs::write(&disk_pdf, build_single_page_pdf("Wrong Swapped Book")).unwrap();

        let err = open_library_book_blocking(&db, &layout, &pdf_engine, &imported.book.id, 9_999)
            .unwrap_err();
        assert_eq!(err, "book_pdf_mismatch");

        // Verify last_opened_ms was NOT updated on mismatch!
        let book_after = db
            .with_conn(|c| get_library_book(c, &imported.book.id).map_err(|e| e.to_string()))
            .unwrap()
            .unwrap();
        assert_eq!(book_after.last_opened_ms, imported.book.last_opened_ms);

        // Verify /cover/<book_id> returns 409 Conflict ("book_pdf_mismatch")!
        let cover_resp = handle_ashpdf_request_with_db(
            Arc::clone(&pdf_engine),
            &layout,
            Some(&db),
            &format!("/cover/{}", imported.book.id),
            None,
        );
        assert_eq!(cover_resp.status(), http::StatusCode::CONFLICT);
        assert_eq!(String::from_utf8_lossy(cover_resp.body()), "book_pdf_mismatch");

        // Restore exact matching PDF bytes -> open and cover BOTH succeed!
        fs::write(&disk_pdf, &original_bytes).unwrap();
        let opened = open_library_book_blocking(&db, &layout, &pdf_engine, &imported.book.id, 10_500)
            .unwrap();
        assert_eq!(opened.book.last_opened_ms, Some(10_500));
        let ok_cover = handle_ashpdf_request_with_db(
            Arc::clone(&pdf_engine),
            &layout,
            Some(&db),
            &format!("/cover/{}", imported.book.id),
            None,
        );
        assert_eq!(ok_cover.status(), http::StatusCode::OK);
        assert!(ok_cover.body().starts_with(b"\x89PNG\r\n\x1a\n"));
        pdf_engine.close_all_books().unwrap();

        // Missing file -> "book_pdf_missing" & 404
        fs::remove_file(&disk_pdf).unwrap();
        let missing_err =
            open_library_book_blocking(&db, &layout, &pdf_engine, &imported.book.id, 11_000)
                .unwrap_err();
        assert_eq!(missing_err, "book_pdf_missing");
        let missing_cover = handle_ashpdf_request_with_db(
            pdf_engine,
            &layout,
            Some(&db),
            &format!("/cover/{}", imported.book.id),
            None,
        );
        assert_eq!(missing_cover.status(), http::StatusCode::NOT_FOUND);
    }

    #[test]
    fn sync_get_status_without_singleton_is_read_only_and_returns_disabled() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir)
            .unwrap();
        // Confirm sync_device_state starts with 0 rows
        let count_before: i64 = conn
            .query_row("SELECT COUNT(*) FROM sync_device_state", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count_before, 0);

        #[cfg(windows)]
        {
            let http = ash_sync::WinHttpClient::new();
            let store = ash_sync::WindowsDpapiTokenStore::new(layout.clone());
            let client =
                ash_sync::GoogleDriveClient::new(&http, &store, crate::commands::sync::oauth_build_config());
            let status = client.get_sync_status(&conn).unwrap();
            assert_eq!(status.sync_status, ash_sync::SyncStatusKind::Disabled);
            assert!(status.device_id.is_empty());
        }

        let count_after: i64 = conn
            .query_row("SELECT COUNT(*) FROM sync_device_state", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count_after, 0, "sync_get_status must NEVER insert sync_device_state");
    }

    #[test]
    fn t32_failed_restore_preserves_ram_practice_draft_while_commit_clears_it() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp_a = tempfile::tempdir().unwrap();
        let layout_a = resolve_windows_data_root(tmp_a.path()).unwrap();
        let db_a = Arc::new(
            DbManager::open(&layout_a.db_dir.join("anesthesia.sqlite"), &layout_a.backups_dir)
                .unwrap(),
        );
        crate::commands::study::tests::seed_published_qbank_with_clinical_case(&db_a);
        let media_cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));
        refresh_knowledge_index(&db_a, &knowledge_index, &knowledge_refresh_lock).unwrap();

        let now_ms = 1_750_000_000_000i64;
        let practice_input: CreateStudySessionInput =
            serde_json::from_str(r#"{"mode":"tutor","title":"Nháp T32"}"#).unwrap();
        let practice_id = db_a
            .with_practice(|conn, p| {
                let ki = knowledge_index.read().unwrap();
                let created = p.create(conn, practice_input, &ki, now_ms).unwrap();
                let sid = created.session.id.clone();
                p.apply(
                    conn,
                    &sid,
                    PracticeAction::UpdateDraft {
                        item_ordinal: 1,
                        selected_option_ordinal: Some(2),
                        is_flagged: Some(true),
                    },
                    &ki,
                    now_ms + 100,
                )
                .unwrap();
                Ok(sid)
            })
            .unwrap();

        // Prepare valid Store B archive
        let tmp_b = tempfile::tempdir().unwrap();
        let layout_b = resolve_windows_data_root(tmp_b.path()).unwrap();
        let db_b =
            DbManager::open(&layout_b.db_dir.join("anesthesia.sqlite"), &layout_b.backups_dir)
                .unwrap();
        seed_deck_and_card(&db_b, "Deck B", "Vecuronium", 2_000);
        let zip_b = tmp_b.path().join("store_b.zip");
        db_b.with_conn(|c| {
            create_backup_zip(c, &layout_b, &zip_b, BackupOptions::default(), "2026-12-17T09:10:00Z")
                .map(|_| ())
                .map_err(|e| e.to_string())
        })
        .unwrap();
        drop(db_b);

        // Fail restore swap -> rollback MUST keep RAM Practice session and draft intact!
        let mut faults = RestoreFaultInjector {
            fail_after_db_swap: Some(ErrorKind::BrokenPipe),
            ..Default::default()
        };
        let err = execute_restore_transaction(
            RestoreRuntimeContext {
                db_manager: &db_a,
                pdf_engine: &pdf_engine,
                media_cache: &media_cache,
                knowledge_index: &knowledge_index,
                knowledge_refresh_lock: &knowledge_refresh_lock,
                layout: &layout_a,
                background_services: None,
                pinned_internal_backups: None,
            },
            RestoreTransactionRequest {
                zip_path: zip_b.clone(),
                expected_archive_identity: None,
                expected_store_generation: Some(db_a.store_generation()),
                expected_live_store_unavailable: false,
                overwrite_ack: true,
                pinned_file_names: HashSet::new(),
                unpin_source_after_commit: None,
                now_ms: 1_797_500_000_000,
            },
            || Ok(()),
            |_, _, _, _| Ok(()),
            Some(&mut faults),
        )
        .unwrap_err();
        assert_eq!(err, "swap_failed_rolled_back");

        let preserved = db_a
            .with_practice(|conn, p| {
                let ki = knowledge_index.read().unwrap();
                p.get(conn, &ki, now_ms + 200).map_err(|e| e.to_string())
            })
            .unwrap()
            .expect("T32: Practice session MUST remain in RAM after rollback");
        assert_eq!(preserved.session.id, practice_id);
        assert_eq!(preserved.active_item.draft_option_ordinal, Some(2));
        assert!(preserved.active_item.is_flagged);

        // Committed restore clears RAM Practice!
        execute_restore_transaction(
            RestoreRuntimeContext {
                db_manager: &db_a,
                pdf_engine: &pdf_engine,
                media_cache: &media_cache,
                knowledge_index: &knowledge_index,
                knowledge_refresh_lock: &knowledge_refresh_lock,
                layout: &layout_a,
                background_services: None,
                pinned_internal_backups: None,
            },
            RestoreTransactionRequest {
                zip_path: zip_b,
                expected_archive_identity: None,
                expected_store_generation: Some(db_a.store_generation()),
                expected_live_store_unavailable: false,
                overwrite_ack: true,
                pinned_file_names: HashSet::new(),
                unpin_source_after_commit: None,
                now_ms: 1_797_500_010_000,
            },
            || Ok(()),
            |_, _, _, _| Ok(()),
            None,
        )
        .unwrap();

        let after_commit = db_a
            .with_practice(|conn, p| {
                let ki = knowledge_index.read().unwrap();
                p.get(conn, &ki, now_ms + 300).map_err(|e| e.to_string())
            })
            .unwrap();
        assert!(after_commit.is_none(), "Committed restore must clear old RAM Practice");
    }

    #[test]
    fn t07_preflight_internal_oldest_pre_restore_pins_until_commit_then_unpins_and_prunes_to_3() {
        use ash_core::backup::{
            BackupKind, BackupResult, PRE_RESTORE_BACKUP_PREFIX, list_verified_backups,
            write_managed_receipt,
        };

        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db = DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir)
            .unwrap();
        let ki = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let ki_lock = Arc::new(Mutex::new(()));
        let cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let pins = Arc::new(Mutex::new(HashSet::new()));
        let pending = PendingRestoreStore::new(&layout.tmp_dir, Arc::clone(&pins));

        // Seed distinct store states for 3 verified PreRestore backups (`T1 < T2 < T3`).
        let mut names = Vec::new();
        let stamps = [
            ("20261201T000000_000Z", "2026-12-01T00:00:00Z", "PreRestore One"),
            ("20261202T000000_000Z", "2026-12-02T00:00:00Z", "PreRestore Two"),
            ("20261203T000000_000Z", "2026-12-03T00:00:00Z", "PreRestore Three"),
        ];
        for (idx, (stamp, rfc, label)) in stamps.iter().enumerate() {
            seed_deck_and_card(&db, label, label, 1_797_100_000_000 + (idx as i64) * 1000);
            let tmp_zip = tmp.path().join(format!("seed_{idx}.zip"));
            let res: BackupResult = db
                .with_conn(|c| {
                    create_backup_zip(
                        c,
                        &layout,
                        &tmp_zip,
                        BackupOptions { include_pdfs: false },
                        rfc,
                    )
                    .map_err(|e| e.to_string())
                })
                .unwrap();
            let file_name = format!("{PRE_RESTORE_BACKUP_PREFIX}{stamp}.zip");
            let dest = layout.backups_dir.join(&file_name);
            fs::rename(&res.archive_path, &dest).unwrap();
            let published_res = BackupResult {
                archive_path: dest,
                archive_sha256: res.archive_sha256,
                archive_bytes: res.archive_bytes,
                file_count: res.file_count,
                includes_pdfs: res.includes_pdfs,
            };
            write_managed_receipt(&layout.backups_dir, BackupKind::PreRestore, &published_res, rfc)
                .unwrap();
            names.push(file_name);
        }

        // Mutate live DB to distinct live state so restore creates PreRestore #4 (`T4`).
        seed_deck_and_card(&db, "Live Current Deck", "Propofol", 1_797_200_000_000);

        // Preflight oldest PreRestore (`names[0]`) -> pinned while AwaitingConfirm.
        let req_gen = pending.allocate_preflight_generation().unwrap();
        let dto = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            req_gen,
            RestoreSourceKind::InternalBackup,
            Some(names[0].clone()),
            None,
            layout.backups_dir.join(&names[0]),
            Some(names[0].clone()),
            1_797_500_000_000,
        )
        .unwrap();
        assert!(pins.lock().unwrap().contains(&names[0]));
        assert!(dto.requires_overwrite_ack);

        // Confirm restore -> creates `T4`, unpins `names[0]` AFTER Commit Point, prunes to 3 newest (`T2, T3, T4`)!
        let out = confirm_restore_blocking(
            &db,
            &pdf_engine,
            &cache,
            &ki,
            &ki_lock,
            &layout,
            None,
            &pins,
            &pending,
            &dto.token,
            true,
            1_797_500_010_000,
        )
        .unwrap();
        assert!(!out.recovered_from_locked_store);
        let fresh_pre = out.pre_restore_backup_file.expect("fresh pre_restore created");
        assert!(
            pins.lock().unwrap().is_empty(),
            "source backup MUST be unpinned after Commit Point"
        );

        let pre_after: Vec<String> = list_verified_backups(&layout.backups_dir)
            .unwrap()
            .into_iter()
            .filter(|e| e.backup_kind == BackupKind::PreRestore)
            .map(|e| e.file_name)
            .collect();
        assert_eq!(pre_after.len(), 3, "PreRestore must prune down to 3 newest: {pre_after:?}");
        assert!(!pre_after.contains(&names[0]), "oldest restored source T1 must be pruned post-commit");
        assert!(pre_after.contains(&names[1]));
        assert!(pre_after.contains(&names[2]));
        assert!(pre_after.contains(&fresh_pre));
    }

    #[test]
    fn t11_ticket_concurrency_cancel_ttl_ack_replay_and_new_preflight_while_confirming() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db = Arc::new(
            DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap(),
        );
        let ki = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let ki_lock = Arc::new(Mutex::new(()));
        let cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let pins = Arc::new(Mutex::new(HashSet::new()));

        seed_deck_and_card(&db, "Zip Deck", "Etomidate", 1_797_100_000_000);
        let backup_zip = tmp.path().join("src.zip");
        db.with_conn(|c| {
            create_backup_zip(
                c,
                &layout,
                &backup_zip,
                BackupOptions { include_pdfs: false },
                "2026-12-10T00:00:00Z",
            )
            .map_err(|e| e.to_string())
        })
        .unwrap();
        seed_deck_and_card(&db, "Live Extra", "Midazolam", 1_797_100_050_000);

        let pending = PendingRestoreStore::new(&layout.tmp_dir, Arc::clone(&pins));

        // 1) Old-token Cancel must NEVER affect newer Ticket B.
        let saf_a = layout.tmp_dir.join("saf_a.zip");
        fs::copy(&backup_zip, &saf_a).unwrap();
        let g1 = pending.allocate_preflight_generation().unwrap();
        let t1 = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            g1,
            RestoreSourceKind::ExternalZip,
            None,
            Some(saf_a.clone()),
            saf_a.clone(),
            Some("a.zip".into()),
            1_797_500_000_000,
        )
        .unwrap();
        let saf_b = layout.tmp_dir.join("saf_b.zip");
        fs::copy(&backup_zip, &saf_b).unwrap();
        let g2 = pending.allocate_preflight_generation().unwrap();
        let t2 = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            g2,
            RestoreSourceKind::ExternalZip,
            None,
            Some(saf_b.clone()),
            saf_b.clone(),
            Some("b.zip".into()),
            1_797_500_001_000,
        )
        .unwrap();
        assert!(!saf_a.exists(), "replacing AwaitingConfirm ticket A must delete A's SAF temp");
        assert!(saf_b.exists());
        pending.cancel_ticket(&t1.token).unwrap();
        assert_eq!(pending.active_token().unwrap().0, t2.token);

        // 2) Missing ACK stays in AwaitingConfirm and never deletes B's SAF temp.
        let ack_err = confirm_restore_blocking(
            &db,
            &pdf_engine,
            &cache,
            &ki,
            &ki_lock,
            &layout,
            None,
            &pins,
            &pending,
            &t2.token,
            false,
            1_797_500_002_000,
        )
        .unwrap_err();
        assert_eq!(ack_err, "overwrite_ack_required");
        assert!(saf_b.exists());

        // 3) Duplicate concurrent Confirm & New Preflight while Confirm holds lock waiting on storage_op_lock.
        let pre_confirm_saf_c = layout.tmp_dir.join("saf_c.zip");
        fs::copy(&backup_zip, &pre_confirm_saf_c).unwrap();
        let pre_confirm_c_gen = pending.allocate_preflight_generation().unwrap();

        let lock_guard = db.storage_op_lock.lock().unwrap();
        let db_w = Arc::clone(&db);
        let pdf_w = Arc::clone(&pdf_engine);
        let cache_w = Arc::clone(&cache);
        let ki_w = Arc::clone(&ki);
        let kil_w = Arc::clone(&ki_lock);
        let layout_w = layout.clone();
        let pins_w = Arc::clone(&pins);
        let pending_w = pending.clone();
        let tok2 = t2.token.clone();
        let h_confirm = std::thread::spawn(move || {
            confirm_restore_blocking(
                &db_w,
                &pdf_w,
                &cache_w,
                &ki_w,
                &kil_w,
                &layout_w,
                None,
                &pins_w,
                &pending_w,
                &tok2,
                true,
                1_797_500_003_000,
            )
        });
        while !matches!(
            pending.active_token(),
            Some((_, TicketPhase::Confirming { cancelled: false }))
        ) {
            std::thread::yield_now();
        }
        // Duplicate Confirm -> storage_busy, Thread 1 undisturbed!
        let dup_err = confirm_restore_blocking(
            &db,
            &pdf_engine,
            &cache,
            &ki,
            &ki_lock,
            &layout,
            None,
            &pins,
            &pending,
            &t2.token,
            true,
            1_797_500_003_000,
        )
        .unwrap_err();
        assert_eq!(dup_err, "storage_busy");
        // New Preflight while Confirming -> storage_busy (and cleans only C's SAF temp)!
        assert_eq!(
            pending.allocate_preflight_generation().unwrap_err(),
            "storage_busy"
        );
        let late_c_err = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            pre_confirm_c_gen,
            RestoreSourceKind::ExternalZip,
            None,
            Some(pre_confirm_saf_c.clone()),
            pre_confirm_saf_c.clone(),
            Some("c.zip".into()),
            1_797_500_003_000,
        )
        .unwrap_err();
        assert_eq!(late_c_err, "storage_busy");
        assert!(!pre_confirm_saf_c.exists(), "rejected late preflight must clean its own SAF temp");
        assert!(saf_b.exists(), "winning Confirm B's SAF temp must survive rejected preflight");

        drop(lock_guard);
        h_confirm.join().unwrap().unwrap();
        assert!(!saf_b.exists(), "SAF temp deleted after commit");

        // 4) Replaying already-used ticket -> restore_ticket_not_found.
        let replay_err = confirm_restore_blocking(
            &db,
            &pdf_engine,
            &cache,
            &ki,
            &ki_lock,
            &layout,
            None,
            &pins,
            &pending,
            &t2.token,
            true,
            1_797_500_004_000,
        )
        .unwrap_err();
        assert_eq!(replay_err, "restore_ticket_not_found");

        // 5) Cancel arriving while Confirm waits on storage_op_lock -> restore_cancelled BEFORE staging!
        let saf_d = layout.tmp_dir.join("saf_d.zip");
        fs::copy(&backup_zip, &saf_d).unwrap();
        let g4 = pending.allocate_preflight_generation().unwrap();
        let t4 = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            g4,
            RestoreSourceKind::ExternalZip,
            None,
            Some(saf_d.clone()),
            saf_d.clone(),
            Some("d.zip".into()),
            1_797_500_005_000,
        )
        .unwrap();
        let lock_guard = db.storage_op_lock.lock().unwrap();
        let db_w = Arc::clone(&db);
        let pdf_w = Arc::clone(&pdf_engine);
        let cache_w = Arc::clone(&cache);
        let ki_w = Arc::clone(&ki);
        let kil_w = Arc::clone(&ki_lock);
        let layout_w = layout.clone();
        let pins_w = Arc::clone(&pins);
        let pending_w = pending.clone();
        let tok4 = t4.token.clone();
        let h_cancel = std::thread::spawn(move || {
            confirm_restore_blocking(
                &db_w,
                &pdf_w,
                &cache_w,
                &ki_w,
                &kil_w,
                &layout_w,
                None,
                &pins_w,
                &pending_w,
                &tok4,
                true,
                1_797_500_006_000,
            )
        });
        while !matches!(pending.active_token(), Some((_, TicketPhase::Confirming { .. }))) {
            std::thread::yield_now();
        }
        pending.cancel_ticket(&t4.token).unwrap();
        drop(lock_guard);
        let cancel_err = h_cancel.join().unwrap().unwrap_err();
        assert_eq!(cancel_err, "restore_cancelled");
        assert!(!saf_d.exists());

        // 6) TTL expiry while Confirm waits on storage_op_lock -> restore_ticket_expired BEFORE staging!
        let short_pending =
            PendingRestoreStore::with_ttl(&layout.tmp_dir, Arc::clone(&pins), Duration::from_millis(60));
        let saf_e = layout.tmp_dir.join("saf_e.zip");
        fs::copy(&backup_zip, &saf_e).unwrap();
        let g5 = short_pending.allocate_preflight_generation().unwrap();
        let t5 = preflight_backup_archive_blocking(
            &db,
            &short_pending,
            &layout,
            g5,
            RestoreSourceKind::ExternalZip,
            None,
            Some(saf_e.clone()),
            saf_e.clone(),
            Some("e.zip".into()),
            1_797_500_007_000,
        )
        .unwrap();
        let lock_guard = db.storage_op_lock.lock().unwrap();
        let db_w = Arc::clone(&db);
        let pdf_w = Arc::clone(&pdf_engine);
        let cache_w = Arc::clone(&cache);
        let ki_w = Arc::clone(&ki);
        let kil_w = Arc::clone(&ki_lock);
        let layout_w = layout.clone();
        let pins_w = Arc::clone(&pins);
        let pending_w = short_pending.clone();
        let tok5 = t5.token.clone();
        let h_ttl = std::thread::spawn(move || {
            confirm_restore_blocking(
                &db_w,
                &pdf_w,
                &cache_w,
                &ki_w,
                &kil_w,
                &layout_w,
                None,
                &pins_w,
                &pending_w,
                &tok5,
                true,
                1_797_500_008_000,
            )
        });
        while !matches!(short_pending.active_token(), Some((_, TicketPhase::Confirming { .. }))) {
            std::thread::yield_now();
        }
        std::thread::sleep(Duration::from_millis(95));
        drop(lock_guard);
        let ttl_err = h_ttl.join().unwrap().unwrap_err();
        assert_eq!(ttl_err, "restore_ticket_expired");
        assert!(!saf_e.exists());
    }

    #[test]
    fn t27_t50_confirm_rechecks_live_store_fingerprint_against_draft_payload_and_outbox_edits() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db = DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir)
            .unwrap();
        let ki = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let ki_lock = Arc::new(Mutex::new(()));
        let cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let pins = Arc::new(Mutex::new(HashSet::new()));
        let pending = PendingRestoreStore::new(&layout.tmp_dir, Arc::clone(&pins));

        let backup_zip = tmp.path().join("src.zip");
        db.with_conn_mut(|c| {
            c.execute(
                "INSERT INTO study_resource_drafts (item, payload, updated) VALUES ('item-1', '{\"v\":1}', 1000)",
                [],
            )
            .map_err(|e| e.to_string())?;
            c.execute(
                "INSERT INTO sync_outbox (event_id, device_seq, namespace, event_type, entity_key, payload_json, payload_sha256, created_ms, uploaded_ms)
                 VALUES ('evt-1', 1, 'flashcards', 'upsert', 'k1', '{}', '0000000000000000000000000000000000000000000000000000000000000000', 1000, NULL)",
                [],
            )
            .map_err(|e| e.to_string())?;
            create_backup_zip(
                c,
                &layout,
                &backup_zip,
                BackupOptions { include_pdfs: false },
                "2026-12-10T00:00:00Z",
            )
            .map_err(|e| e.to_string())
        })
        .unwrap();

        // T27: Mutate ONLY draft payload (COUNT stays 1!) -> Confirm rejects with live_store_changed_recheck.
        let g1 = pending.allocate_preflight_generation().unwrap();
        let t1 = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            g1,
            RestoreSourceKind::ExternalZip,
            None,
            None,
            backup_zip.clone(),
            Some("src.zip".into()),
            1_797_500_000_000,
        )
        .unwrap();
        db.with_conn_mut(|c| {
            c.execute(
                "UPDATE study_resource_drafts SET payload = '{\"v\":2}' WHERE item = 'item-1'",
                [],
            )
            .map(|_| ())
            .map_err(|e| e.to_string())
        })
        .unwrap();
        let err_t27 = confirm_restore_blocking(
            &db,
            &pdf_engine,
            &cache,
            &ki,
            &ki_lock,
            &layout,
            None,
            &pins,
            &pending,
            &t1.token,
            true,
            1_797_500_001_000,
        )
        .unwrap_err();
        assert_eq!(err_t27, "live_store_changed_recheck");

        // T50: Mutate ONLY sync_outbox.uploaded_ms (COUNT/MAX untouched!) -> Confirm rejects.
        let g2 = pending.allocate_preflight_generation().unwrap();
        let t2 = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            g2,
            RestoreSourceKind::ExternalZip,
            None,
            None,
            backup_zip,
            Some("src.zip".into()),
            1_797_500_002_000,
        )
        .unwrap();
        db.with_conn_mut(|c| {
            c.execute(
                "UPDATE sync_outbox SET uploaded_ms = 2000 WHERE event_id = 'evt-1'",
                [],
            )
            .map(|_| ())
            .map_err(|e| e.to_string())
        })
        .unwrap();
        let err_t50 = confirm_restore_blocking(
            &db,
            &pdf_engine,
            &cache,
            &ki,
            &ki_lock,
            &layout,
            None,
            &pins,
            &pending,
            &t2.token,
            true,
            1_797_500_003_000,
        )
        .unwrap_err();
        assert_eq!(err_t50, "live_store_changed_recheck");
    }

    #[test]
    fn t30_concurrent_preflight_supersession_cleans_only_own_saf_temp_leaving_winner_valid() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db = Arc::new(
            DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap(),
        );
        let ki = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let ki_lock = Arc::new(Mutex::new(()));
        let cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let pins = Arc::new(Mutex::new(HashSet::new()));
        let pending = PendingRestoreStore::new(&layout.tmp_dir, Arc::clone(&pins));

        seed_deck_and_card(&db, "Winner Deck", "Sugammadex", 1_797_100_000_000);
        let zip_src = tmp.path().join("base.zip");
        db.with_conn(|c| {
            create_backup_zip(
                c,
                &layout,
                &zip_src,
                BackupOptions { include_pdfs: false },
                "2026-12-10T00:00:00Z",
            )
            .map_err(|e| e.to_string())
        })
        .unwrap();

        let saf_a = layout.tmp_dir.join("preflight_a.zip");
        let saf_b = layout.tmp_dir.join("preflight_b.zip");
        fs::copy(&zip_src, &saf_a).unwrap();
        fs::copy(&zip_src, &saf_b).unwrap();

        let gen_a = pending.allocate_preflight_generation().unwrap();
        let inspect_done = Arc::new(Barrier::new(2));
        let allow_a_mint = Arc::new(Barrier::new(2));

        let db_a = Arc::clone(&db);
        let pending_a = pending.clone();
        let layout_a = layout.clone();
        let saf_a_w = saf_a.clone();
        let inspect_done_w = Arc::clone(&inspect_done);
        let allow_a_mint_w = Arc::clone(&allow_a_mint);
        let thread_a = std::thread::spawn(move || {
            preflight_backup_archive_with_hook_blocking(
                &db_a,
                &pending_a,
                &layout_a,
                gen_a,
                RestoreSourceKind::ExternalZip,
                None,
                Some(saf_a_w.clone()),
                saf_a_w,
                Some("a.zip".into()),
                1_797_500_000_000,
                || {
                    inspect_done_w.wait();
                    allow_a_mint_w.wait();
                },
            )
        });

        // Wait until A has inspected ZIP and is paused right before minting.
        inspect_done.wait();
        let gen_b = pending.allocate_preflight_generation().unwrap();
        let ticket_b = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            gen_b,
            RestoreSourceKind::ExternalZip,
            None,
            Some(saf_b.clone()),
            saf_b.clone(),
            Some("b.zip".into()),
            1_797_500_001_000,
        )
        .unwrap();

        // Now let A proceed to mint -> A gets preflight_superseded and deletes ONLY saf_a!
        allow_a_mint.wait();
        let err_a = thread_a.join().unwrap().unwrap_err();
        assert_eq!(err_a, "preflight_superseded");
        assert!(!saf_a.exists(), "superseded A MUST clean its own SAF temp");
        assert!(saf_b.exists(), "winner B's SAF temp MUST survive");

        // Ticket B remains 100% valid and confirms cleanly!
        let out = confirm_restore_blocking(
            &db,
            &pdf_engine,
            &cache,
            &ki,
            &ki_lock,
            &layout,
            None,
            &pins,
            &pending,
            &ticket_b.token,
            true,
            1_797_500_002_000,
        )
        .unwrap();
        assert!(!out.recovered_from_locked_store);
        assert!(!saf_b.exists());
    }

    #[test]
    fn t23_t42_rescue_preflight_and_confirm_ticket_cleanup_without_touching_crime_scene() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();

        let seed_db =
            DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
        seed_deck_and_card(&seed_db, "Rescue Deck", "Remifentanil", 1_797_100_000_000);
        let rescue_zip = tmp.path().join("rescue.zip");
        seed_db
            .with_conn(|c| {
                create_backup_zip(
                    c,
                    &layout,
                    &rescue_zip,
                    BackupOptions { include_pdfs: false },
                    "2026-12-10T00:00:00Z",
                )
                .map_err(|e| e.to_string())
            })
            .unwrap();
        drop(seed_db);

        // Delete DB while orphan media remains -> locked store (`RecoveryRequired`)!
        fs::remove_file(layout.db_dir.join("anesthesia.sqlite")).unwrap();
        let orphan = layout.media_svg_dir.join("orphan.svg");
        fs::write(&orphan, b"<svg/>").unwrap();

        let db = DbManager::initialize_from_layout(&layout).unwrap();
        assert!(!db.is_ready());
        let ki = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let ki_lock = Arc::new(Mutex::new(()));
        let cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let pins = Arc::new(Mutex::new(HashSet::new()));
        let pending = PendingRestoreStore::new(&layout.tmp_dir, Arc::clone(&pins));

        // 1) Rescue preflight + cancel cleans SAF temp and keeps store locked & crime scene intact.
        let saf_cancel = layout.tmp_dir.join("saf_rescue_cancel.zip");
        fs::copy(&rescue_zip, &saf_cancel).unwrap();
        let g1 = pending.allocate_preflight_generation().unwrap();
        let dto1 = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            g1,
            RestoreSourceKind::ExternalZip,
            None,
            Some(saf_cancel.clone()),
            saf_cancel.clone(),
            Some("rescue.zip".into()),
            1_797_500_000_000,
        )
        .unwrap();
        assert!(dto1.live_store_unavailable);
        assert!(dto1.rescue_copy_required);
        assert!(dto1.requires_overwrite_ack);
        assert!(dto1.live_counts.is_none());
        pending.cancel_ticket(&dto1.token).unwrap();
        assert!(!saf_cancel.exists());
        assert!(!db.is_ready());
        assert!(orphan.is_file());

        // 2) Confirm with modified external ZIP -> archive_changed_since_preflight BEFORE E4, cleans SAF!
        let saf_tamper = layout.tmp_dir.join("saf_rescue_tamper.zip");
        fs::copy(&rescue_zip, &saf_tamper).unwrap();
        let g2 = pending.allocate_preflight_generation().unwrap();
        let dto2 = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            g2,
            RestoreSourceKind::ExternalZip,
            None,
            Some(saf_tamper.clone()),
            saf_tamper.clone(),
            Some("rescue.zip".into()),
            1_797_500_001_000,
        )
        .unwrap();
        let mut bytes = fs::read(&saf_tamper).unwrap();
        bytes[0] ^= 0xFF;
        fs::write(&saf_tamper, bytes).unwrap();
        let err_tamper = confirm_restore_blocking(
            &db,
            &pdf_engine,
            &cache,
            &ki,
            &ki_lock,
            &layout,
            None,
            &pins,
            &pending,
            &dto2.token,
            true,
            1_797_500_002_000,
        )
        .unwrap_err();
        assert_eq!(err_tamper, "archive_changed_since_preflight");
        assert!(!saf_tamper.exists());
        assert!(!db.is_ready());
        assert!(orphan.is_file());

        // 3) Valid Rescue preflight + confirm -> rescues cleanly and unlocks store!
        let g3 = pending.allocate_preflight_generation().unwrap();
        let dto3 = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            g3,
            RestoreSourceKind::ExternalZip,
            None,
            None,
            rescue_zip,
            Some("rescue.zip".into()),
            1_797_500_003_000,
        )
        .unwrap();
        let out = confirm_restore_blocking(
            &db,
            &pdf_engine,
            &cache,
            &ki,
            &ki_lock,
            &layout,
            None,
            &pins,
            &pending,
            &dto3.token,
            true,
            1_797_500_004_000,
        )
        .unwrap();
        assert!(out.recovered_from_locked_store);
        assert!(db.is_ready());
    }

    #[test]
    fn map_backup_error_code_maps_locked_or_permission_denied_io_to_storage_busy() {
        assert_eq!(
            map_backup_error_code(&BackupError::Io(std::io::Error::new(
                ErrorKind::PermissionDenied,
                "permission denied",
            ))),
            "storage_busy"
        );
        assert_eq!(
            map_backup_error_code(&BackupError::Io(std::io::Error::new(
                ErrorKind::WouldBlock,
                "resource temporarily unavailable",
            ))),
            "storage_busy"
        );
        assert_eq!(
            map_backup_error_code(&BackupError::Storage(ash_storage::StorageError::Io(
                std::io::Error::new(ErrorKind::PermissionDenied, "permission denied"),
            ))),
            "storage_busy"
        );

        #[cfg(windows)]
        for raw_code in [32, 33, 1224] {
            assert_eq!(
                map_backup_error_code(&BackupError::Io(std::io::Error::from_raw_os_error(
                    raw_code
                ))),
                "storage_busy",
                "Windows OS error {raw_code} must map to storage_busy"
            );
        }

        assert_eq!(
            map_backup_error_code(&BackupError::Io(std::io::Error::new(
                ErrorKind::NotFound,
                "missing zip",
            ))),
            "invalid_backup_archive"
        );
        assert_eq!(
            map_backup_error_code(&BackupError::Io(std::io::Error::new(
                ErrorKind::UnexpectedEof,
                "truncated zip",
            ))),
            "invalid_backup_archive"
        );
    }

    #[cfg(windows)]
    #[test]
    fn exclusive_lock_on_live_pdf_maps_to_storage_busy_in_preflight_and_confirm() {
        use std::os::windows::fs::OpenOptionsExt;

        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db = DbManager::open(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir)
            .unwrap();
        let ki = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let ki_lock = Arc::new(Mutex::new(()));
        let cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let pins = Arc::new(Mutex::new(HashSet::new()));
        let pending = PendingRestoreStore::new(&layout.tmp_dir, Arc::clone(&pins));

        // Seed a valid backup ZIP (state A) before adding a live book.
        seed_deck_and_card(&db, "Deck A", "Card A", 1_797_600_000_000);
        let backup_zip = tmp.path().join("backup_a.zip");
        db.with_conn(|c| {
            create_backup_zip(
                c,
                &layout,
                &backup_zip,
                BackupOptions { include_pdfs: true },
                "2026-12-17T06:00:00Z",
            )
            .map_err(|e| e.to_string())
        })
        .unwrap();

        // Import a live PDF book and release PDFium handles so our exclusive lock simulates an external viewer.
        let src_pdf = tmp.path().join("live_book.pdf");
        let original_pdf_bytes = build_single_page_pdf("Exclusive Lock Live Book");
        fs::write(&src_pdf, &original_pdf_bytes).unwrap();
        let imported = db
            .with_conn_mut(|c| {
                import_pdf_book_from_path(c, &layout, &pdf_engine, &src_pdf, 1_797_600_001_000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        pdf_engine.close_all_books().unwrap();
        let disk_pdf = layout.root.join(&imported.book.file_rel_path);

        // 1) Exclusive lock active BEFORE Preflight -> must report "storage_busy" (not "invalid_backup_archive").
        {
            let _lock_handle = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .share_mode(0)
                .open(&disk_pdf)
                .unwrap();
            let g1 = pending.allocate_preflight_generation().unwrap();
            let err = preflight_backup_archive_blocking(
                &db,
                &pending,
                &layout,
                g1,
                RestoreSourceKind::ExternalZip,
                None,
                None,
                backup_zip.clone(),
                Some("backup_a.zip".into()),
                1_797_600_002_000,
            )
            .unwrap_err();
            assert_eq!(err, "storage_busy");
            assert!(db.is_ready());
        }
        assert_eq!(fs::read(&disk_pdf).unwrap(), original_pdf_bytes);

        // 2) Preflight succeeds while unlocked, then external exclusive lock acquired BEFORE Confirm -> "storage_busy".
        let g2 = pending.allocate_preflight_generation().unwrap();
        let dto = preflight_backup_archive_blocking(
            &db,
            &pending,
            &layout,
            g2,
            RestoreSourceKind::ExternalZip,
            None,
            None,
            backup_zip,
            Some("backup_a.zip".into()),
            1_797_600_003_000,
        )
        .unwrap();
        {
            let _lock_handle = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .share_mode(0)
                .open(&disk_pdf)
                .unwrap();
            let err = confirm_restore_blocking(
                &db,
                &pdf_engine,
                &cache,
                &ki,
                &ki_lock,
                &layout,
                None,
                &pins,
                &pending,
                &dto.token,
                true,
                1_797_600_004_000,
            )
            .unwrap_err();
            assert_eq!(err, "storage_busy");
            assert!(db.is_ready());
        }
        assert_eq!(fs::read(&disk_pdf).unwrap(), original_pdf_bytes);
        let live_book = db
            .with_conn(|c| get_library_book(c, &imported.book.id).map_err(|e| e.to_string()))
            .unwrap();
        assert!(live_book.is_some());
    }

    #[test]
    fn post_commit_count_failure_never_breaks_normal_or_rescue_restore() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);

        // Prepare source backup containing Deck B / Sugammadex
        let tmp_src = tempfile::tempdir().unwrap();
        let layout_src = resolve_windows_data_root(tmp_src.path()).unwrap();
        let db_src = DbManager::open(
            &layout_src.db_dir.join("anesthesia.sqlite"),
            &layout_src.backups_dir,
        )
        .unwrap();
        seed_deck_and_card(&db_src, "Deck B", "Sugammadex", 2_000);
        let zip_b = tmp_src.path().join("store_b.zip");
        db_src
            .with_conn(|c| {
                create_backup_zip(
                    c,
                    &layout_src,
                    &zip_b,
                    BackupOptions::default(),
                    "2026-12-23T08:00:00Z",
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();
        drop(db_src);

        // 1) Normal restore: count error injected after commit -> Ok, restored_counts == None, new data present!
        let tmp_norm = tempfile::tempdir().unwrap();
        let layout_norm = resolve_windows_data_root(tmp_norm.path()).unwrap();
        let db_norm = Arc::new(DbManager::initialize_from_layout(&layout_norm).unwrap());
        seed_deck_and_card(&db_norm, "Deck A", "Propofol", 1_000);
        let cache_norm = Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES));
        let ki_norm = RwLock::new(KnowledgeIndex::empty());
        let ki_lock_norm = Mutex::new(());
        let mut norm_faults = RestoreFaultInjector {
            on_stage: Some(Box::new(|stage| {
                if stage == "post_commit_restored_counts" {
                    Err(std::io::Error::other("simulated count query failure"))
                } else {
                    Ok(())
                }
            })),
            ..Default::default()
        };
        let norm_out = execute_restore_transaction(
            RestoreRuntimeContext {
                db_manager: &db_norm,
                pdf_engine: &pdf_engine,
                media_cache: &cache_norm,
                knowledge_index: &ki_norm,
                knowledge_refresh_lock: &ki_lock_norm,
                layout: &layout_norm,
                background_services: None,
                pinned_internal_backups: None,
            },
            RestoreTransactionRequest {
                zip_path: zip_b.clone(),
                expected_archive_identity: None,
                expected_store_generation: None,
                expected_live_store_unavailable: false,
                overwrite_ack: true,
                pinned_file_names: HashSet::new(),
                unpin_source_after_commit: None,
                now_ms: 1_797_700_000_000,
            },
            || Ok(()),
            |_, _, _, _| Ok(()),
            Some(&mut norm_faults),
        )
        .expect("normal restore must still succeed when post-commit count fails");
        assert!(!norm_out.recovered_from_locked_store);
        assert_eq!(norm_out.restored_counts, None);
        assert!(db_norm.is_ready());
        let norm_front: String = db_norm
            .with_conn(|c| {
                c.query_row("SELECT front FROM flashcards LIMIT 1", [], |r| r.get(0))
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        assert_eq!(norm_front, "Sugammadex");

        // 2) Rescue mode restore (RecoveryRequired): count error injected after E6 commit -> Ok, restored_counts == None, rescued data present!
        let tmp_rescue = tempfile::tempdir().unwrap();
        let layout_rescue = resolve_windows_data_root(tmp_rescue.path()).unwrap();
        let db_rescue = Arc::new(DbManager::initialize_from_layout(&layout_rescue).unwrap());
        seed_deck_and_card(&db_rescue, "Deck Broken", "Midazolam", 1_000);
        db_rescue.set_health_state(StoreHealthState::RecoveryRequired {
            reason_code: "corrupt_live_database".into(),
            rescue_dir: None,
            detail: "simulated lock".into(),
        });
        let cache_rescue = Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES));
        let ki_rescue = RwLock::new(KnowledgeIndex::empty());
        let ki_lock_rescue = Mutex::new(());
        let mut rescue_faults = RestoreFaultInjector {
            on_stage: Some(Box::new(|stage| {
                if stage == "post_commit_restored_counts" {
                    Err(std::io::Error::other("simulated rescue count query failure"))
                } else {
                    Ok(())
                }
            })),
            ..Default::default()
        };
        let rescue_out = execute_restore_transaction(
            RestoreRuntimeContext {
                db_manager: &db_rescue,
                pdf_engine: &pdf_engine,
                media_cache: &cache_rescue,
                knowledge_index: &ki_rescue,
                knowledge_refresh_lock: &ki_lock_rescue,
                layout: &layout_rescue,
                background_services: None,
                pinned_internal_backups: None,
            },
            RestoreTransactionRequest {
                zip_path: zip_b,
                expected_archive_identity: None,
                expected_store_generation: None,
                expected_live_store_unavailable: true,
                overwrite_ack: true,
                pinned_file_names: HashSet::new(),
                unpin_source_after_commit: None,
                now_ms: 1_797_700_005_000,
            },
            || Ok(()),
            |_, _, _, _| Ok(()),
            Some(&mut rescue_faults),
        )
        .expect("rescue restore must still succeed when post-commit count fails");
        assert!(rescue_out.recovered_from_locked_store);
        assert_eq!(rescue_out.restored_counts, None);
        assert!(db_rescue.is_ready());
        let rescue_front: String = db_rescue
            .with_conn(|c| {
                c.query_row("SELECT front FROM flashcards LIMIT 1", [], |r| r.get(0))
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        assert_eq!(rescue_front, "Sugammadex");
    }
}
