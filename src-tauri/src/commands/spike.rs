use crate::commands::restore_runtime::{
    BackgroundServicesController, ExternalWriterLease, PendingRestoreStore, StorageActivityGate,
    StoreHealthState,
};
use crate::protocols::ashmedia::MediaTileCache;
use ash_core::backup::{
    StartupRecoveryOutcome, inspect_startup_recovery_and_clean_disposable_tmp,
};
use ash_core::db::{Connection, DbError, open_database, open_existing_database};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::library::{
    DEFAULT_TILE_CACHE_MAX_BYTES, MAX_OPEN_DOCUMENTS, PdfEngine, PdfMemoryStats, PdfPageTextLayout,
};
use ash_core::qbank::has_unexpired_active_exam_readonly;
use ash_core::qbank::session::practice::PracticeStore;
use ash_core::svg::AshSvgRenderer;
use ash_storage::StorageLayout;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};
use std::time::Instant;
use tauri::State;
use uuid::Uuid;

const BASE_WINDOW_TITLE: &str = "Anesthesia Study Hub";
const MAX_WINDOW_TITLE_CONTEXT_CHARS: usize = 80;

fn parse_window_theme(theme: &str) -> Result<tauri::Theme, String> {
    match theme {
        "light" => Ok(tauri::Theme::Light),
        "dark" => Ok(tauri::Theme::Dark),
        _ => Err("invalid theme".into()),
    }
}

const fn is_bidi_or_format_char(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{061C}'
            | '\u{180E}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{FEFF}'
    )
}

fn sanitize_window_title_context(raw: &str) -> String {
    let mut collapsed = String::new();
    let mut prev_space = true;
    for ch in raw.chars() {
        if matches!(ch, '\r' | '\n' | '\t' | '\u{000B}' | '\u{000C}' | '\u{2028}' | '\u{2029}')
            || ch.is_whitespace()
        {
            if !prev_space {
                collapsed.push(' ');
                prev_space = true;
            }
            continue;
        }
        if ch.is_control() || is_bidi_or_format_char(ch) {
            continue;
        }
        collapsed.push(ch);
        prev_space = false;
    }
    let trimmed = collapsed.trim_end();
    if trimmed.is_empty() {
        return String::new();
    }
    let mut chars = trimmed.chars();
    let prefix: String = chars.by_ref().take(MAX_WINDOW_TITLE_CONTEXT_CHARS).collect();
    if chars.next().is_some() {
        let shortened: String = prefix
            .chars()
            .take(MAX_WINDOW_TITLE_CONTEXT_CHARS - 1)
            .collect();
        format!("{}…", shortened.trim_end())
    } else {
        prefix
    }
}

pub(crate) fn format_window_title(context: Option<&str>) -> String {
    let Some(raw) = context else {
        return BASE_WINDOW_TITLE.to_string();
    };
    let prefix = sanitize_window_title_context(raw);
    if prefix.is_empty() || prefix.eq_ignore_ascii_case(BASE_WINDOW_TITLE) {
        return BASE_WINDOW_TITLE.to_string();
    }
    format!("{prefix} — {BASE_WINDOW_TITLE}")
}

#[tauri::command]
pub async fn set_system_bar_theme(app: tauri::AppHandle, theme: String) -> Result<(), String> {
    let parsed = parse_window_theme(&theme)?;
    #[cfg(windows)]
    {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            window
                .set_theme(Some(parsed))
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = parsed;
        ash_android_bridge::set_system_bar_theme(&app, &theme)
            .await
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub async fn set_window_title(webview: tauri::Webview, title: Option<String>) -> Result<(), String> {
    let formatted = format_window_title(title.as_deref());
    #[cfg(windows)]
    {
        use tauri::Manager;
        if webview.label() == "main"
            && let Some(window) = webview.app_handle().get_webview_window("main")
        {
            window
                .set_title(&formatted)
                .map_err(|_| "không thể cập nhật tiêu đề cửa sổ".to_string())?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (webview, formatted);
        Ok(())
    }
}

pub struct DbManager {
    pub(crate) store_generation: AtomicU64,
    pub(crate) image_epoch: AtomicU64,
    pub(crate) image_request: AtomicU64,
    pub(crate) revealed_card: Mutex<Option<(String, i64)>>,
    pub cross_book: super::cross_book::Service,
    pub(super) quick_files: super::quick::VerifiedFiles,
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
            quick_files: Default::default(),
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

    /// Giữ thứ tự khóa của with_practice. Không tự mở lại kết nối vì ensure_open
    /// có thể tạm dừng và ghi lượt OSCE khi mở kho.
    pub(super) fn with_practice_readonly<T>(
        &self,
        f: impl FnOnce(&Connection, &PracticeStore) -> Result<T, String>,
    ) -> Result<T, String> {
        let guard = self.lock_conn_raw()?;
        self.check_ready()?;
        let conn = guard.as_ref().ok_or("storage_busy")?;
        let practice = self.lock_practice_raw()?;
        f(conn, &practice)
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpikeRuntimeInfo {
    pub platform: String,
    pub data_root: String,
    pub books_dir: String,
    pub max_cache_bytes: usize,
    pub max_open_docs: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpikeOpenPdfResult {
    pub book_id: String,
    pub page_count: u32,
    pub first_page_width_pt: f32,
    pub first_page_height_pt: f32,
    pub open_ms: f64,
}

fn validate_open_pdf_path(raw: &str, layout: &StorageLayout) -> Result<PathBuf, String> {
    super::validate_input_file_path(raw, Some(&layout.library_books_dir))
}

#[tauri::command]
pub fn spike_get_runtime_info(state: State<'_, AppState>) -> Result<SpikeRuntimeInfo, String> {
    Ok(SpikeRuntimeInfo {
        platform: state.platform.to_string(),
        data_root: state.storage_layout.root.display().to_string(),
        books_dir: state.storage_layout.library_books_dir.display().to_string(),
        max_cache_bytes: DEFAULT_TILE_CACHE_MAX_BYTES,
        max_open_docs: MAX_OPEN_DOCUMENTS,
    })
}

#[tauri::command]
pub async fn spike_open_pdf_path(
    state: State<'_, AppState>,
    path: String,
) -> Result<SpikeOpenPdfResult, String> {
    let pdf_path = validate_open_pdf_path(&path, &state.storage_layout)?;
    let book_id = pdf_path
        .file_stem()
        .and_then(|s| s.to_str())
        .and_then(|s| ash_storage::validate_book_uuid(s).ok())
        .unwrap_or_else(Uuid::new_v4);

    let engine = Arc::clone(&state.pdf_engine);
    let started = Instant::now();
    let meta = tokio::task::spawn_blocking(move || engine.open_book(book_id, pdf_path))
        .await
        .map_err(|e| format!("join open_book failed: {e}"))?
        .map_err(|e| e.to_string())?;
    let open_ms = started.elapsed().as_secs_f64() * 1000.0;

    Ok(SpikeOpenPdfResult {
        book_id: meta.book_id.to_string(),
        page_count: meta.page_count,
        first_page_width_pt: meta.first_page_width_pt,
        first_page_height_pt: meta.first_page_height_pt,
        open_ms,
    })
}

#[tauri::command]
pub async fn spike_get_page_text_layout(
    state: State<'_, AppState>,
    book_id: String,
    page_index: u32,
) -> Result<PdfPageTextLayout, String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let engine = Arc::clone(&state.pdf_engine);
    tokio::task::spawn_blocking(move || engine.extract_page_text_layout(parsed_id, page_index))
        .await
        .map_err(|e| format!("join text layout failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn spike_get_pdf_metrics(state: State<'_, AppState>) -> PdfMemoryStats {
    state.pdf_engine.memory_stats()
}

#[tauri::command]
pub async fn spike_close_book(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<(), String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let engine = Arc::clone(&state.pdf_engine);
    tokio::task::spawn_blocking(move || engine.close_book(parsed_id))
        .await
        .map_err(|e| format!("join close_book failed: {e}"))?
        .map_err(|e| e.to_string())
}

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

#[tauri::command]
pub async fn spike_seal_unseal_self_check(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        let alias = "ash_spike_keystore_v1";
        let secret = "ash_slice0_roundtrip_probe";
        let envelope = ash_android_bridge::seal_secret(&app, alias, secret)
            .await
            .map_err(|e| e.to_string())?;
        let unsealed = ash_android_bridge::unseal_secret(&app, alias, &envelope)
            .await
            .map_err(|e| e.to_string())?;
        if unsealed == secret && envelope.starts_with("v1:") {
            Ok("PASS (AES-256-GCM round-trip)".into())
        } else {
            Err("Keystore round-trip mismatch".into())
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok("Chỉ chạy trên Android (Windows dùng DPAPI ở Slice 1)".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_window_theme_accepts_only_light_and_dark() {
        assert_eq!(parse_window_theme("light"), Ok(tauri::Theme::Light));
        assert_eq!(parse_window_theme("dark"), Ok(tauri::Theme::Dark));
        assert!(parse_window_theme("system").is_err());
        assert!(parse_window_theme("").is_err());
    }

    #[test]
    fn format_window_title_strips_controls_bidi_caps_length_and_matches_single_instance() {
        assert_eq!(format_window_title(None), "Anesthesia Study Hub");
        assert_eq!(format_window_title(Some("")), "Anesthesia Study Hub");
        assert_eq!(format_window_title(Some("   \t\r\n  ")), "Anesthesia Study Hub");
        assert_eq!(
            format_window_title(Some("anesthesia study hub")),
            "Anesthesia Study Hub"
        );
        assert_eq!(
            format_window_title(Some("Gây mê Hồi sức — Chương 1")),
            "Gây mê Hồi sức — Chương 1 — Anesthesia Study Hub"
        );

        // Loại ký tự điều khiển và Bidi (Trojan Source / LRO / RLO / isolates).
        assert_eq!(
            format_window_title(Some("\0\u{0007}\u{001b}Miller\r\n\tAnesthesia\u{007f}\u{0085}")),
            "Miller Anesthesia — Anesthesia Study Hub"
        );
        assert_eq!(
            format_window_title(Some("\u{202E}fdp.exe\u{202C}\u{2066}\u{2069}\u{200E}\u{200F}\u{061C}\u{FEFF}")),
            "fdp.exe — Anesthesia Study Hub"
        );
        assert_eq!(
            format_window_title(Some("\u{202E}\u{202C}\u{2066}\u{0000}\u{001F}")),
            "Anesthesia Study Hub"
        );

        // Giới hạn độ dài phần ngữ cảnh tối đa 80 ký tự kèm dấu ba chấm.
        let long_name = "Chương ".to_string() + &"A".repeat(120);
        let formatted = format_window_title(Some(&long_name));
        let prefix = formatted
            .strip_suffix(" — Anesthesia Study Hub")
            .expect("must keep base suffix");
        assert_eq!(prefix.chars().count(), MAX_WINDOW_TITLE_CONTEXT_CHARS);
        assert!(prefix.ends_with('…'));

        #[cfg(windows)]
        {
            assert!(crate::platform::win_single_instance::matches_app_window_title(
                &formatted,
                BASE_WINDOW_TITLE
            ));
            assert!(crate::platform::win_single_instance::matches_app_window_title(
                &format_window_title(None),
                BASE_WINDOW_TITLE
            ));
        }
    }
}
