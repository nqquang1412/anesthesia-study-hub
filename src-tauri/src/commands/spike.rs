use crate::protocols::ashmedia::MediaTileCache;
use ash_core::db::{Connection, open_database};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::library::{
    DEFAULT_TILE_CACHE_MAX_BYTES, MAX_OPEN_DOCUMENTS, PdfEngine, PdfMemoryStats, PdfPageTextLayout,
};
use ash_core::qbank::session::practice::PracticeStore;
use ash_core::svg::AshSvgRenderer;
use ash_storage::StorageLayout;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;
use tauri::State;
use uuid::Uuid;

#[tauri::command]
pub async fn set_system_bar_theme(app: tauri::AppHandle, theme: String) -> Result<(), String> {
    if theme != "light" && theme != "dark" {
        return Err("invalid theme".into());
    }
    ash_android_bridge::set_system_bar_theme(&app, &theme)
        .await
        .map_err(|error| error.to_string())
}

pub struct DbManager {
    pub(crate) image_epoch: AtomicU64,
    pub(crate) image_request: AtomicU64,
    pub(crate) revealed_card: Mutex<Option<(String, i64)>>,
    pub cross_book: super::cross_book::Service,
    conn: Mutex<Option<Connection>>,
    practice: Mutex<PracticeStore>,
    db_path: PathBuf,
    backups_dir: PathBuf,
}

impl DbManager {
    pub fn open(db_path: &Path, backups_dir: &Path) -> Result<Self, String> {
        let conn = open_database(db_path, backups_dir)
            .map_err(|e| format!("open database failed: {e}"))?;
        ash_core::resources::pause_all(&conn)?;
        Ok(Self {
            cross_book: Default::default(),
            image_epoch: AtomicU64::new(0),
            image_request: AtomicU64::new(0),
            revealed_card: Mutex::new(None),
            conn: Mutex::new(Some(conn)),
            practice: Mutex::new(PracticeStore::default()),
            db_path: db_path.to_path_buf(),
            backups_dir: backups_dir.to_path_buf(),
        })
    }

    fn ensure_open<'a>(
        guard: &'a mut Option<Connection>,
        db_path: &Path,
        backups_dir: &Path,
    ) -> Result<&'a mut Connection, String> {
        if guard.is_none() {
            let reopened = open_database(db_path, backups_dir)
                .map_err(|e| format!("reopen database failed: {e}"))?;
            ash_core::resources::pause_all(&reopened)?;
            *guard = Some(reopened);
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
        let conn = Self::ensure_open(&mut guard, &self.db_path, &self.backups_dir)?;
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
        let conn = Self::ensure_open(&mut guard, &self.db_path, &self.backups_dir)?;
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
        self.image_epoch.fetch_add(1, std::sync::atomic::Ordering::AcqRel);
        *self.revealed_card.lock().map_err(|_| "image lock")? = None;
        Ok(())
    }

    pub fn run_with_closed_db<T, F>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce() -> Result<T, String>,
    {
        self.image_epoch.fetch_add(1, std::sync::atomic::Ordering::AcqRel);
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| "database mutex poisoned".to_string())?;
        *self.revealed_card.lock().map_err(|_| "image lock")? = None;
        *self
            .practice
            .lock()
            .map_err(|_| "practice mutex poisoned")? = PracticeStore::default();
        if let Some(conn) = guard.take() {
            drop(conn);
        }

        let op_res = f();
        let reopen_res = open_database(&self.db_path, &self.backups_dir)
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

#[tauri::command]
pub async fn spike_pick_and_import_pdf(
    app: tauri::AppHandle,
) -> Result<ash_android_bridge::PickAndImportResult, String> {
    ash_android_bridge::pick_and_import_pdf(&app)
        .await
        .map_err(|e| e.to_string())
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
