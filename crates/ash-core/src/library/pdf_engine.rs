use crate::library::folio_locator::{BookFolioCache, ResolvedPdfPage, resolve_page_for_doc};
use crate::library::search::{
    PdfSearchBatchResult, PdfSearchHit, search_page_layout_with_boxes,
};
use crate::library::tile_cache::{TileCacheKey, TileLruCache, TileRegion};
use crossbeam_channel::{Sender, bounded, select_biased, unbounded};
use image::ImageEncoder;
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use lru::LruCache;
use pdfium_render::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use thiserror::Error;
use unicode_normalization::char::is_combining_mark;
use uuid::Uuid;

pub const DEFAULT_TILE_CACHE_MAX_BYTES: usize = 96 * 1024 * 1024;
pub const DEFAULT_TEXT_LAYOUT_CACHE_PAGES: usize = 16;
pub const MAX_OPEN_DOCUMENTS: usize = 2;
pub const MAX_TOC_ITEMS: usize = 4000;
pub const MAX_TOC_DEPTH: u8 = 12;
pub const MAX_LINKS_PER_PAGE: usize = 2000;

const MAX_METRICS_WINDOW: u32 = 200;
const MAX_EXTERNAL_URL_BYTES: usize = 2048;
const LOW_PRIORITY_QUEUE_CAP: usize = 32;
const MAX_FOLIO_CACHES: usize = 16;
const FOLIO_CACHE_DISK_VERSION: u32 = 1;
const MAX_FOLIO_CACHE_FILE_BYTES: u64 = 16 * 1024 * 1024;

type FolioCacheKey = (Uuid, Option<String>, u32);

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedFolioEntry {
    file_sha256: String,
    page_count: u32,
    cache: BookFolioCache,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedFolioFile {
    version: u32,
    entries: Vec<PersistedFolioEntry>,
}

fn normalize_folio_sha(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_ascii_lowercase())
    }
}

struct PersistedFolioStore {
    path: Option<PathBuf>,
    loaded: bool,
    entries: Vec<PersistedFolioEntry>,
    write_counter: u64,
}

impl PersistedFolioStore {
    fn new(path: Option<PathBuf>) -> Self {
        Self {
            path,
            loaded: false,
            entries: Vec::new(),
            write_counter: 0,
        }
    }

    fn ensure_loaded(&mut self) {
        if self.loaded {
            return;
        }
        self.loaded = true;
        let Some(path) = self.path.as_deref() else {
            return;
        };
        let md = match fs::symlink_metadata(path) {
            Ok(md) => md,
            Err(_) => return,
        };
        if is_symlink_or_reparse_pdf(&md)
            || !md.is_file()
            || md.len() > MAX_FOLIO_CACHE_FILE_BYTES
        {
            return;
        }
        let Ok(file) = File::open(path) else {
            return;
        };
        let Ok(handle_md) = file.metadata() else {
            return;
        };
        if is_symlink_or_reparse_pdf(&handle_md)
            || !handle_md.is_file()
            || handle_md.len() > MAX_FOLIO_CACHE_FILE_BYTES
        {
            return;
        }
        let mut bytes = Vec::new();
        if file
            .take(MAX_FOLIO_CACHE_FILE_BYTES + 1)
            .read_to_end(&mut bytes)
            .is_err()
            || (bytes.len() as u64) > MAX_FOLIO_CACHE_FILE_BYTES
        {
            return;
        }
        let Ok(parsed) = serde_json::from_slice::<PersistedFolioFile>(&bytes) else {
            return;
        };
        if parsed.version != FOLIO_CACHE_DISK_VERSION {
            return;
        }
        let mut seen = HashSet::new();
        for mut entry in parsed.entries {
            let Some(norm_sha) = normalize_folio_sha(&entry.file_sha256) else {
                continue;
            };
            entry.file_sha256 = norm_sha;
            if seen.insert((entry.file_sha256.clone(), entry.page_count)) {
                self.entries.push(entry);
                if self.entries.len() >= MAX_FOLIO_CACHES {
                    break;
                }
            }
        }
    }

    fn get(&mut self, norm_sha: &str, page_count: u32) -> Option<BookFolioCache> {
        self.ensure_loaded();
        let pos = self
            .entries
            .iter()
            .position(|e| e.file_sha256 == norm_sha && e.page_count == page_count)?;
        if pos > 0 {
            let entry = self.entries.remove(pos);
            self.entries.insert(0, entry);
        }
        Some(self.entries[0].cache.clone())
    }

    fn upsert_and_save(&mut self, raw_sha: &str, page_count: u32, cache: &BookFolioCache) {
        if self.path.is_none() {
            return;
        }
        let Some(norm_sha) = normalize_folio_sha(raw_sha) else {
            return;
        };
        self.ensure_loaded();
        self.entries
            .retain(|e| !(e.file_sha256 == norm_sha && e.page_count == page_count));
        self.entries.insert(
            0,
            PersistedFolioEntry {
                file_sha256: norm_sha,
                page_count,
                cache: cache.clone(),
            },
        );
        self.entries.truncate(MAX_FOLIO_CACHES);
        self.save();
    }

    fn save(&mut self) {
        let Some(path) = self.path.as_deref() else {
            return;
        };
        let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) else {
            return;
        };
        let Ok(parent_md) = fs::symlink_metadata(parent) else {
            return;
        };
        if is_symlink_or_reparse_pdf(&parent_md) || !parent_md.is_dir() {
            return;
        }
        match fs::symlink_metadata(path) {
            Ok(dest_md) if is_symlink_or_reparse_pdf(&dest_md) || !dest_md.is_file() => return,
            Ok(_) => {}
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(_) => return,
        }
        let payload = PersistedFolioFile {
            version: FOLIO_CACHE_DISK_VERSION,
            entries: self.entries.clone(),
        };
        let Ok(json_bytes) = serde_json::to_vec(&payload) else {
            return;
        };
        if (json_bytes.len() as u64) > MAX_FOLIO_CACHE_FILE_BYTES {
            return;
        }
        self.write_counter = self.write_counter.wrapping_add(1);
        let file_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("pdf_folio_cache.json");
        let tmp_path = parent.join(format!(
            "{file_name}.tmp.{}.{}",
            std::process::id(),
            self.write_counter
        ));
        match fs::symlink_metadata(&tmp_path) {
            Ok(tmp_md) if is_symlink_or_reparse_pdf(&tmp_md) => return,
            Ok(_) => {
                let _ = fs::remove_file(&tmp_path);
            }
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(_) => return,
        }
        let write_result = (|| -> std::io::Result<()> {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&tmp_path)?;
            file.write_all(&json_bytes)?;
            file.sync_all()?;
            drop(file);
            match fs::symlink_metadata(path) {
                Ok(dest_md) if is_symlink_or_reparse_pdf(&dest_md) || !dest_md.is_file() => {
                    return Err(std::io::Error::new(
                        ErrorKind::PermissionDenied,
                        "folio cache destination is not a regular file",
                    ));
                }
                Ok(_) => {}
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
            fs::rename(&tmp_path, path)?;
            Ok(())
        })();
        if write_result.is_err() {
            let _ = fs::remove_file(&tmp_path);
        }
    }
}

struct FolioCacheState {
    ram: LruCache<FolioCacheKey, BookFolioCache>,
    disk: PersistedFolioStore,
    full_scan_count: Arc<AtomicU64>,
}

struct FolioResolveParams<'a> {
    book_id: Uuid,
    file_sha256: Option<&'a str>,
    printed_label: Option<&'a str>,
    chapter_hint: Option<&'a str>,
    page_label_offset: i32,
}

impl FolioCacheState {
    fn new(folio_cache_path: Option<PathBuf>, full_scan_count: Arc<AtomicU64>) -> Self {
        let folio_cap = NonZeroUsize::new(MAX_FOLIO_CACHES).expect("MAX_FOLIO_CACHES must be > 0");
        Self {
            ram: LruCache::new(folio_cap),
            disk: PersistedFolioStore::new(folio_cache_path),
            full_scan_count,
        }
    }

    fn lookup_ram_cached(
        &self,
        book_id: Uuid,
        file_sha256: &str,
        printed_label: Option<&str>,
        chapter_hint: Option<&str>,
    ) -> Option<ResolvedPdfPage> {
        let norm_sha = normalize_folio_sha(file_sha256)?;
        self.ram.iter().find_map(|(k, c)| {
            if k.0 == book_id
                && k.1
                    .as_deref()
                    .is_some_and(|s| s.eq_ignore_ascii_case(&norm_sha))
            {
                c.lookup_cached_exact(printed_label, chapter_hint)
            } else {
                None
            }
        })
    }

    fn resolve_for_doc(
        &mut self,
        doc: &PdfDocument<'_>,
        params: FolioResolveParams<'_>,
    ) -> Result<Option<ResolvedPdfPage>, PdfError> {
        let page_count = doc.pages().len() as u32;
        let norm_sha = params.file_sha256.and_then(normalize_folio_sha);
        let key = (params.book_id, norm_sha.clone(), page_count);
        let cache = get_or_create_folio_cache(&mut self.ram, &mut self.disk, key);
        let before = cache.clone();
        let res = resolve_page_for_doc(
            doc,
            cache,
            params.printed_label,
            params.chapter_hint,
            params.page_label_offset,
        );
        if BookFolioCache::did_full_scan_probe(&before, cache) {
            self.full_scan_count.fetch_add(1, Ordering::AcqRel);
        }
        if res.is_ok()
            && *cache != before
            && let Some(sha) = norm_sha.as_deref()
        {
            self.disk.upsert_and_save(sha, page_count, cache);
        }
        res
    }

    fn evict_book(&mut self, book_id: Uuid, keep_sha: Option<&str>) {
        evict_folio_cache_for_book(&mut self.ram, book_id, keep_sha);
    }

    fn clear_ram(&mut self) {
        self.ram.clear();
    }
}

struct WorkerShared {
    cache_state: Arc<Mutex<EngineCacheState>>,
    open_doc_count: Arc<AtomicUsize>,
    folio_full_scan_count: Arc<AtomicU64>,
}

#[derive(Debug, Clone)]
pub struct CitationPageLookupRequest<'a> {
    pub book_id: Uuid,
    pub file_path: Option<&'a Path>,
    pub file_sha256: Option<&'a str>,
    pub printed_label: Option<&'a str>,
    pub chapter_hint: Option<&'a str>,
    pub page_label_offset: i32,
}

#[derive(Debug, Error)]
pub enum PdfError {
    #[error("failed to bind PDFium library: {0}")]
    BindingFailed(String),
    #[error("PDF file not found: {0}")]
    FileNotFound(PathBuf),
    #[error("book_pdf_mismatch")]
    DigestMismatch,
    #[error("book is not open: {0}")]
    BookNotOpen(Uuid),
    #[error("page index {page_index} out of bounds (page_count={page_count})")]
    PageOutOfBounds { page_index: u32, page_count: u32 },
    #[error("invalid quad tile coordinates: row={row}, col={col}")]
    InvalidTile { row: u8, col: u8 },
    #[error("PDFium render failed: {0}")]
    RenderFailed(String),
    #[error("PDFium worker closed")]
    WorkerClosed,
}

#[derive(Debug, Clone, Serialize)]
pub struct PdfBookMetadata {
    pub book_id: Uuid,
    pub page_count: u32,
    pub first_page_width_pt: f32,
    pub first_page_height_pt: f32,
    pub title: Option<String>,
    pub author: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PdfCharBox {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PdfLinkTarget {
    #[serde(rename_all = "camelCase")]
    Internal {
        page_index: u32,
        y_offset_permille: Option<u16>,
    },
    #[serde(rename_all = "camelCase")]
    External {
        url: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPageLink {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub target: PdfLinkTarget,
}

#[derive(Debug, Clone, Serialize)]
pub struct PdfPageTextLayout {
    pub page_index: u32,
    pub width_pt: f32,
    pub height_pt: f32,
    pub spans: Vec<PdfCharBox>,
    pub links: Vec<PdfPageLink>,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct PdfMemoryStats {
    pub open_doc_count: usize,
    pub tile_cache_bytes: usize,
    pub tile_cache_entries: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPageMetrics {
    pub page_index: u32,
    pub width_pt: f32,
    pub height_pt: f32,
    pub label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfTocItem {
    pub title: String,
    pub page_index: Option<u32>,
    pub depth: u8,
    pub children: Vec<PdfTocItem>,
}

struct RawRenderedBitmap {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

enum HighPriorityCommand {
    OpenBook {
        book_id: Uuid,
        file_path: PathBuf,
        reply: Sender<Result<PdfBookMetadata, PdfError>>,
    },
    OpenBookVerified {
        book_id: Uuid,
        file: File,
        store_generation: u64,
        expected_sha256: String,
        reply: Sender<Result<PdfBookMetadata, PdfError>>,
    },
    CloseBook {
        book_id: Uuid,
        reply: Sender<Result<(), PdfError>>,
    },
    CloseAllBooks {
        reply: Sender<Result<(), PdfError>>,
    },
    RenderTileRaw {
        book_id: Uuid,
        page_index: u32,
        scale_permille: u32,
        tile: TileRegion,
        reply: Sender<Result<RawRenderedBitmap, PdfError>>,
    },
    ExtractTextLayout {
        book_id: Uuid,
        page_index: u32,
        reply: Sender<Result<PdfPageTextLayout, PdfError>>,
    },
    GetPageMetricsWindow {
        book_id: Uuid,
        start_page: u32,
        count: u32,
        reply: Sender<Result<Vec<PdfPageMetrics>, PdfError>>,
    },
    ExtractToc {
        book_id: Uuid,
        reply: Sender<Result<Vec<PdfTocItem>, PdfError>>,
    },
    ResolvePrintedPageLabel {
        book_id: Uuid,
        printed_label: String,
        page_label_offset: i32,
        reply: Sender<Result<Option<u32>, PdfError>>,
    },
    ResolveCitationPage {
        book_id: Uuid,
        file_path: Option<PathBuf>,
        file_sha256: Option<String>,
        printed_label: Option<String>,
        chapter_hint: Option<String>,
        page_label_offset: i32,
        reply: Sender<Result<Option<ResolvedPdfPage>, PdfError>>,
    },
    ResolveBookCitationsFast {
        book_id: Uuid,
        file_sha256: Option<String>,
        page_count: u32,
        page_label_offset: i32,
        queries: Vec<(Option<String>, Option<String>)>,
        reply: Sender<Result<Vec<Option<ResolvedPdfPage>>, PdfError>>,
    },
    RenderCoverThumbnail {
        book_id: Option<Uuid>,
        file_path: PathBuf,
        max_width_px: u32,
        reply: Sender<Result<RawRenderedBitmap, PdfError>>,
    },
    RenderCoverThumbnailVerified {
        book_id: Option<Uuid>,
        file: File,
        store_generation: u64,
        expected_sha256: String,
        max_width_px: u32,
        reply: Sender<Result<RawRenderedBitmap, PdfError>>,
    },
}

pub enum CrossBookPage {
    Text(String, Option<String>),
    Preview(PdfPageTextLayout, Vec<u8>),
    Busy,
}
enum LowPriorityCommand {
    CrossBook {
        id: Uuid,
        file: PathBuf,
        store_generation: Option<u64>,
        expected_sha256: Option<String>,
        index: u32,
        preview: Option<bool>,
        reply: Sender<Result<CrossBookPage, PdfError>>,
    },
    ReleaseTemporary(Sender<()>),
    PrefetchTile {
        book_id: Uuid,
        page_index: u32,
        scale_permille: u32,
        tile: TileRegion,
        expected_gen: u64,
    },
    ExtractSearchPage {
        book_id: Uuid,
        page_index: u32,
        reply: Sender<Result<(PdfPageTextLayout, Option<String>), PdfError>>,
    },
}

struct CachedBook<'a> {
    doc: PdfDocument<'a>,
    store_generation: Option<u64>,
    file_sha256: Option<String>,
}

struct TemporaryBook<'a> {
    id: Uuid,
    store_generation: Option<u64>,
    file_sha256: Option<String>,
    doc: PdfDocument<'a>,
}

fn is_symlink_or_reparse_pdf(md: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    md.file_type().is_symlink()
}

/// Opens a regular non-symlink PDF file with a single read-only handle (`FILE_SHARE_READ` on
/// Windows), verifies its full SHA-256 from byte 0 against `expected_sha256`, and rewinds the
/// exact same handle to byte 0 so PDFium loads the verified bytes (`5.3`, `T52`, `AC-10`).
pub fn open_and_verify_pdf_file(
    file_path: &Path,
    expected_sha256: &str,
) -> Result<(File, u64), PdfError> {
    let pre_md = match fs::symlink_metadata(file_path) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return Err(PdfError::FileNotFound(file_path.to_path_buf()));
        }
        Err(err) => {
            return Err(PdfError::RenderFailed(format!(
                "cannot stat PDF {}: {err}",
                file_path.display()
            )));
        }
    };
    if is_symlink_or_reparse_pdf(&pre_md) || !pre_md.is_file() {
        return Err(PdfError::RenderFailed(
            "PDF path must be a regular non-symlink file".into(),
        ));
    }

    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_SHARE_READ (0x1): prevent concurrent mutation or unlink while verified bytes load.
        opts.share_mode(0x1);
    }
    let mut file = match opts.open(file_path) {
        Ok(f) => f,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return Err(PdfError::FileNotFound(file_path.to_path_buf()));
        }
        Err(err) => {
            return Err(PdfError::RenderFailed(format!(
                "open PDF {}: {err}",
                file_path.display()
            )));
        }
    };
    let handle_md = file
        .metadata()
        .map_err(|e| PdfError::RenderFailed(format!("inspect PDF handle failed: {e}")))?;
    if is_symlink_or_reparse_pdf(&handle_md) || !handle_md.is_file() {
        return Err(PdfError::RenderFailed(
            "PDF handle is not a regular non-symlink file".into(),
        ));
    }

    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut total_bytes = 0u64;
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| PdfError::RenderFailed(format!("hash PDF read failed: {e}")))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total_bytes = total_bytes
            .checked_add(n as u64)
            .ok_or_else(|| PdfError::RenderFailed("PDF byte count overflow".into()))?;
    }
    let digest = hasher.finalize();
    let mut actual_hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut actual_hex, "{b:02x}");
    }
    if !actual_hex.eq_ignore_ascii_case(expected_sha256) {
        return Err(PdfError::DigestMismatch);
    }

    file.seek(SeekFrom::Start(0))
        .map_err(|e| PdfError::RenderFailed(format!("rewind verified PDF handle failed: {e}")))?;
    Ok((file, total_bytes))
}

struct TextLayoutLruCache {
    entries: LruCache<(Uuid, u32), Arc<PdfPageTextLayout>>,
}

impl TextLayoutLruCache {
    fn new(max_pages: usize) -> Self {
        let cap = NonZeroUsize::new(max_pages.max(1)).expect("text layout cache cap > 0");
        Self {
            entries: LruCache::new(cap),
        }
    }

    fn get(&mut self, key: &(Uuid, u32)) -> Option<Arc<PdfPageTextLayout>> {
        self.entries.get(key).cloned()
    }

    fn insert(&mut self, key: (Uuid, u32), layout: Arc<PdfPageTextLayout>) {
        self.entries.put(key, layout);
    }

    fn remove_book(&mut self, book_id: Uuid) {
        let keys: Vec<(Uuid, u32)> = self
            .entries
            .iter()
            .filter_map(|(k, _)| if k.0 == book_id { Some(*k) } else { None })
            .collect();
        for key in keys {
            self.entries.pop(&key);
        }
    }

    fn clear(&mut self) {
        self.entries.clear();
    }
}

struct EngineCacheState {
    tile_cache: TileLruCache,
    text_layouts: TextLayoutLruCache,
    generations: HashMap<Uuid, u64>,
    page_counts: HashMap<Uuid, u32>,
    next_gen: u64,
}

impl EngineCacheState {
    fn new(max_bytes: usize) -> Self {
        Self {
            tile_cache: TileLruCache::new(max_bytes),
            text_layouts: TextLayoutLruCache::new(DEFAULT_TEXT_LAYOUT_CACHE_PAGES),
            generations: HashMap::new(),
            page_counts: HashMap::new(),
            next_gen: 1,
        }
    }

    fn mark_opened(&mut self, book_id: Uuid, page_count: u32) {
        self.tile_cache.remove_book(book_id);
        self.text_layouts.remove_book(book_id);
        let generation = self.next_gen;
        self.next_gen = self.next_gen.wrapping_add(1).max(1);
        self.generations.insert(book_id, generation);
        self.page_counts.insert(book_id, page_count);
    }

    fn mark_closed(&mut self, book_id: Uuid) {
        self.generations.remove(&book_id);
        self.page_counts.remove(&book_id);
        self.tile_cache.remove_book(book_id);
        self.text_layouts.remove_book(book_id);
    }

    fn mark_all_closed(&mut self) {
        self.generations.clear();
        self.page_counts.clear();
        self.tile_cache.clear();
        self.text_layouts.clear();
    }
}

pub struct PdfEngine {
    high_tx: Option<Sender<HighPriorityCommand>>,
    low_tx: Option<Sender<LowPriorityCommand>>,
    worker_handle: Option<JoinHandle<()>>,
    cache_state: Arc<Mutex<EngineCacheState>>,
    open_doc_count: Arc<AtomicUsize>,
    folio_full_scan_count: Arc<AtomicU64>,
}

impl Drop for PdfEngine {
    fn drop(&mut self) {
        self.high_tx.take();
        self.low_tx.take();
        if let Some(handle) = self.worker_handle.take() {
            let _ = handle.join();
        }
    }
}

fn init_pdfium_instance(explicit_path: Option<&Path>) -> Result<Pdfium, PdfError> {
    let bind_res = {
        #[cfg(target_os = "android")]
        {
            let _ = explicit_path;
            Pdfium::bind_to_library("libpdfium.so")
        }

        #[cfg(not(target_os = "android"))]
        {
            if let Some(path) = explicit_path {
                Pdfium::bind_to_library(path)
            } else {
                let beside_exe = std::env::current_exe()
                    .ok()
                    .and_then(|exe| exe.parent().map(|dir| dir.join("pdfium.dll")))
                    .filter(|p| p.is_file());
                if let Some(beside_exe) = beside_exe {
                    Pdfium::bind_to_library(&beside_exe)
                } else {
                    Pdfium::bind_to_library(Pdfium::pdfium_platform_library_name_at_path("./"))
                        .or_else(|err| {
                            if matches!(
                                err,
                                PdfiumError::PdfiumLibraryBindingsAlreadyInitialized
                            ) {
                                Err(err)
                            } else {
                                Pdfium::bind_to_system_library()
                            }
                        })
                }
            }
        }
    };

    match bind_res {
        Ok(bindings) => Ok(Pdfium::new(bindings)),
        Err(PdfiumError::PdfiumLibraryBindingsAlreadyInitialized) => Ok(Pdfium::default()),
        Err(err) => Err(PdfError::BindingFailed(match explicit_path {
            Some(path) => format!("{}: {err}", path.display()),
            None => format!("pdfium bindings: {err}"),
        })),
    }
}

const BASE_RENDER_DPI: f32 = 192.0;
const MAX_RENDER_WIDTH_PX: i32 = 4800;
const MAX_RENDER_HEIGHT_PX: i32 = 6400;
const MAX_CROP_PIXELS: i64 = 8_000_000;

fn compute_target_page_size(width_pt: f32, height_pt: f32, scale_permille: u32) -> (i32, i32) {
    let safe_w = width_pt.max(1.0);
    let safe_h = height_pt.max(1.0);
    let scale_factor = (scale_permille as f32) / 1000.0;
    let mut target_w = ((safe_w * scale_factor * (BASE_RENDER_DPI / 72.0)).round() as i32)
        .clamp(320, MAX_RENDER_WIDTH_PX);
    let mut target_h = ((target_w as f32 * (safe_h / safe_w)).round() as i32).max(1);
    if target_h > MAX_RENDER_HEIGHT_PX {
        target_h = MAX_RENDER_HEIGHT_PX;
        target_w = ((target_h as f32 * (safe_w / safe_h)).round() as i32)
            .clamp(320, MAX_RENDER_WIDTH_PX);
    }
    (target_w, target_h)
}

/// Khung cắt `[x, y, w, h]` theo điểm ảnh trên trang đã dựng.
fn crop_box([l, t, r, b]: [u32; 4], full_w: i32, full_h: i32) -> [i32; 4] {
    const UNIT: i64 = 1_000_000;
    let edge = |v: u32, size: i32, round: i64| ((i64::from(v) * i64::from(size) + round) / UNIT) as i32;
    let (x, y) = (edge(l, full_w, 0), edge(t, full_h, 0));
    [x, y, edge(r, full_w, UNIT - 1) - x, edge(b, full_h, UNIT - 1) - y]
}

/// Hạ độ nét cả trang vừa đủ để khung cắt lọt `MAX_CROP_PIXELS`. Tỉ lệ trang và tọa độ
/// vùng che (tính theo phần của ảnh) không đổi; khung cắt đã lọt thì giữ nguyên cỡ.
fn fit_crop_page_size(crop: [u32; 4], full_w: i32, full_h: i32) -> (i32, i32) {
    let area = |w: i32, h: i32| {
        let [_, _, cw, ch] = crop_box(crop, w, h);
        i64::from(cw) * i64::from(ch)
    };
    let full_area = area(full_w, full_h);
    if full_area <= MAX_CROP_PIXELS {
        return (full_w, full_h);
    }
    let height_for = |w: i32| ((f64::from(w) * f64::from(full_h) / f64::from(full_w)).round() as i32).max(1);
    let mut w = (f64::from(full_w) * (MAX_CROP_PIXELS as f64 / full_area as f64).sqrt()) as i32;
    // Làm tròn mép có thể dư vài điểm ảnh.
    while w > 1 && area(w, height_for(w)) > MAX_CROP_PIXELS {
        w -= 1;
    }
    (w, height_for(w))
}

fn encode_rgba_to_png(raw: &RawRenderedBitmap) -> Result<Vec<u8>, PdfError> {
    encode_png_with_filter(raw, FilterType::Sub)
}

// Fast DEFLATE benefits from zero runs. Sample adjacent pixels in both
// directions so repeated scanlines don't turn into multi-MB Sub residuals.
// Keep the original encoding for persisted image crops and thumbnails.
fn reader_filter(raw: &RawRenderedBitmap, tile: TileRegion) -> FilterType {
    if matches!(tile, TileRegion::Crop(_)) || raw.width < 2 || raw.height < 2 {
        return FilterType::Sub;
    }
    let stride = raw.width as usize * 4;
    if raw.rgba.len() != stride * raw.height as usize {
        return FilterType::Sub;
    }
    let mut horizontal = 0;
    let mut vertical = 0;
    for y in (1..raw.height as usize).step_by((raw.height as usize / 64).max(1)) {
        for x in (1..raw.width as usize).step_by((raw.width as usize / 64).max(1)) {
            let i = y * stride + x * 4;
            let pixel = &raw.rgba[i..i + 4];
            horizontal += usize::from(pixel == &raw.rgba[i - 4..i]);
            vertical += usize::from(pixel == &raw.rgba[i - stride..i - stride + 4]);
        }
    }
    if vertical > horizontal {
        FilterType::Up
    } else {
        FilterType::Sub
    }
}

fn encode_png_with_filter(raw: &RawRenderedBitmap, filter: FilterType) -> Result<Vec<u8>, PdfError> {
    let mut png_bytes = Vec::with_capacity((raw.width * raw.height) as usize / 4);
    let encoder = PngEncoder::new_with_quality(&mut png_bytes, CompressionType::Fast, filter);
    encoder
        .write_image(
            &raw.rgba,
            raw.width,
            raw.height,
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|e| PdfError::RenderFailed(format!("png encode failed: {e}")))?;
    Ok(png_bytes)
}

fn render_raw_page_tile(
    doc: &PdfDocument<'_>,
    page_index: u32,
    scale_permille: u32,
    tile: TileRegion,
) -> Result<RawRenderedBitmap, PdfError> {
    if let TileRegion::Quad { row, col } = tile
        && (row > 1 || col > 1)
    {
        return Err(PdfError::InvalidTile { row, col });
    }

    let page_count = doc.pages().len() as u32;
    let idx = PdfPageIndex::try_from(page_index).map_err(|_| PdfError::PageOutOfBounds {
        page_index,
        page_count,
    })?;
    if page_index >= page_count {
        return Err(PdfError::PageOutOfBounds {
            page_index,
            page_count,
        });
    }

    let page = doc
        .pages()
        .get(idx)
        .map_err(|e| PdfError::RenderFailed(format!("load page {page_index}: {e}")))?;

    let (full_w, full_h) =
        compute_target_page_size(page.width().value, page.height().value, scale_permille);

    let bitmap = match tile {
        TileRegion::Full => {
            let config = PdfRenderConfig::new()
                .set_fixed_size(full_w, full_h)
                .set_clear_color(PdfColor::WHITE)
                .set_text_smoothing(true)
                .set_image_smoothing(true)
                .set_path_smoothing(true);
            page.render_with_config(&config)
                .map_err(|e| PdfError::RenderFailed(format!("render page {page_index}: {e}")))?
        }
        TileRegion::Crop([l, t, r, b]) => {
            if l >= r || t >= b || r > 1_000_000 || b > 1_000_000 {
                return Err(PdfError::RenderFailed("Vùng cắt không hợp lệ".into()));
            }
            let (full_w, full_h) = fit_crop_page_size([l, t, r, b], full_w, full_h);
            let [x, y, w, h] = crop_box([l, t, r, b], full_w, full_h);
            if !(1..=8192).contains(&w) || !(1..=8192).contains(&h) || i64::from(w) * i64::from(h) > MAX_CROP_PIXELS {
                return Err(PdfError::RenderFailed("Hãy thu nhỏ vùng cắt.".into()));
            }
            let mut bmp = PdfBitmap::empty(w, h, PdfBitmapFormat::BGRA)
                .map_err(|e| PdfError::RenderFailed(e.to_string()))?;
            let cfg = PdfRenderConfig::new().set_fixed_size(full_w, full_h)
                .set_origin(-x, -y).set_clear_color(PdfColor::WHITE);
            page.render_into_bitmap_with_config(&mut bmp, &cfg)
                .map_err(|e| PdfError::RenderFailed(e.to_string()))?;
            bmp
        }
        TileRegion::Quad { row, col } => {
            let mid_x = full_w / 2;
            let mid_y = full_h / 2;
            let (tile_x, tile_w) = if col == 0 {
                (0, mid_x)
            } else {
                (mid_x, full_w - mid_x)
            };
            let (tile_y, tile_h) = if row == 0 {
                (0, mid_y)
            } else {
                (mid_y, full_h - mid_y)
            };
            if tile_w <= 0 || tile_h <= 0 {
                return Err(PdfError::RenderFailed(format!(
                    "degenerate quad tile size {tile_w}x{tile_h} for page {page_index}"
                )));
            }

            let mut bmp = PdfBitmap::empty(tile_w, tile_h, PdfBitmapFormat::BGRA)
                .map_err(|e| PdfError::RenderFailed(format!("allocate tile bitmap: {e}")))?;
            let config = PdfRenderConfig::new()
                .set_fixed_size(full_w, full_h)
                .set_origin(-tile_x, -tile_y)
                .set_clear_color(PdfColor::WHITE)
                .set_text_smoothing(true)
                .set_image_smoothing(true)
                .set_path_smoothing(true);
            page.render_into_bitmap_with_config(&mut bmp, &config).map_err(|e| {
                PdfError::RenderFailed(format!(
                    "render quad tile ({row},{col}) page {page_index}: {e}"
                ))
            })?;
            bmp
        }
    };

    let width = u32::try_from(bitmap.width())
        .map_err(|_| PdfError::RenderFailed("negative bitmap width".into()))?;
    let height = u32::try_from(bitmap.height())
        .map_err(|_| PdfError::RenderFailed("negative bitmap height".into()))?;
    let rgba = bitmap.as_rgba_bytes();

    Ok(RawRenderedBitmap {
        width,
        height,
        rgba,
    })
}

fn render_cover_page_zero(
    doc: &PdfDocument<'_>,
    max_width_px: u32,
) -> Result<RawRenderedBitmap, PdfError> {
    let page_count = doc.pages().len() as u32;
    if page_count == 0 {
        return Err(PdfError::PageOutOfBounds {
            page_index: 0,
            page_count: 0,
        });
    }
    let idx = PdfPageIndex::try_from(0u32).map_err(|_| PdfError::PageOutOfBounds {
        page_index: 0,
        page_count,
    })?;
    let page = doc
        .pages()
        .get(idx)
        .map_err(|e| PdfError::RenderFailed(format!("load cover page 0: {e}")))?;
    let safe_w = page.width().value.max(1.0);
    let safe_h = page.height().value.max(1.0);
    let target_w = max_width_px.clamp(120, 480) as i32;
    let target_h = ((target_w as f32) * (safe_h / safe_w))
        .round()
        .clamp(120.0, 720.0) as i32;

    let config = PdfRenderConfig::new()
        .set_fixed_size(target_w, target_h)
        .set_clear_color(PdfColor::WHITE)
        .set_text_smoothing(true)
        .set_image_smoothing(true)
        .set_path_smoothing(true);
    let bitmap = page
        .render_with_config(&config)
        .map_err(|e| PdfError::RenderFailed(format!("render cover page 0: {e}")))?;

    let width = u32::try_from(bitmap.width())
        .map_err(|_| PdfError::RenderFailed("negative cover bitmap width".into()))?;
    let height = u32::try_from(bitmap.height())
        .map_err(|_| PdfError::RenderFailed("negative cover bitmap height".into()))?;
    let rgba = bitmap.as_rgba_bytes();

    Ok(RawRenderedBitmap {
        width,
        height,
        rgba,
    })
}

fn normalized_page_label(page: &PdfPage<'_>) -> Option<String> {
    page.label()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Validates and trims external PDF URI targets to safe `http://`, `https://`, or `mailto:` links.
pub fn sanitize_pdf_external_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_EXTERNAL_URL_BYTES {
        return None;
    }
    if trimmed.bytes().any(|b| {
        b < 0x20 || b == 0x7F || b.is_ascii_whitespace() || matches!(b, b'"' | b'\'' | b'<' | b'>')
    }) {
        return None;
    }

    let lower = trimmed.to_ascii_lowercase();
    if let Some(rest) = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))
    {
        let first = rest.as_bytes().first().copied()?;
        if matches!(first, b'/' | b'?' | b'#') {
            return None;
        }
        return Some(trimmed.to_string());
    }

    if let Some(rest) = lower.strip_prefix("mailto:") {
        let addr_part = rest.split('?').next().unwrap_or("");
        let (local, domain) = addr_part.split_once('@')?;
        if local.is_empty() || domain.is_empty() || domain.contains('@') {
            return None;
        }
        return Some(trimmed.to_string());
    }

    None
}

fn destination_vertical_pt(dest: &PdfDestination<'_>) -> Option<f32> {
    match dest.view_settings().ok()? {
        PdfDestinationViewSettings::SpecificCoordinatesAndZoom(_, Some(y), _)
        | PdfDestinationViewSettings::FitPageHorizontallyToWindow(Some(y))
        | PdfDestinationViewSettings::FitBoundsHorizontallyToWindow(Some(y)) => Some(y.value),
        PdfDestinationViewSettings::FitPageToRectangle(rect) => Some(rect.top().value),
        _ => None,
    }
}

fn resolve_destination_target(
    doc: &PdfDocument<'_>,
    dest: &PdfDestination<'_>,
    page_count: u32,
    fallback_height_pt: f32,
    target_heights: &mut HashMap<u32, f32>,
) -> Option<PdfLinkTarget> {
    let raw_idx = dest.page_index().ok()?;
    let target_page_index = u32::try_from(raw_idx).ok().filter(|&idx| idx < page_count)?;

    let y_offset_permille = destination_vertical_pt(dest).map(|y_pt| {
        let target_height_pt = *target_heights.entry(target_page_index).or_insert_with(|| {
            PdfPageIndex::try_from(target_page_index)
                .ok()
                .and_then(|idx| doc.pages().page_size(idx).ok())
                .map(|rect| rect.height().value.max(1.0))
                .unwrap_or(fallback_height_pt.max(1.0))
        });
        let ratio = (1.0 - (y_pt / target_height_pt)).clamp(0.0, 1.0);
        (ratio * 1000.0).round() as u16
    });

    Some(PdfLinkTarget::Internal {
        page_index: target_page_index,
        y_offset_permille,
    })
}

fn normalize_link_rect(
    page: &PdfPage<'_>,
    pdf_rect: PdfRect,
    width_pt: f32,
    height_pt: f32,
) -> Option<(f32, f32, f32, f32)> {
    const NORM_SCALE: i32 = 10_000;
    let config = PdfRenderConfig::new().set_fixed_size(NORM_SCALE, NORM_SCALE);
    let corners = [
        (pdf_rect.left(), pdf_rect.bottom()),
        (pdf_rect.left(), pdf_rect.top()),
        (pdf_rect.right(), pdf_rect.bottom()),
        (pdf_rect.right(), pdf_rect.top()),
    ];

    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    let mut converted_ok = true;

    for (cx, cy) in corners {
        match page.points_to_pixels(cx, cy, &config) {
            Ok((px, py)) => {
                let nx = (px as f32 / NORM_SCALE as f32).clamp(0.0, 1.0);
                let ny = (py as f32 / NORM_SCALE as f32).clamp(0.0, 1.0);
                min_x = min_x.min(nx);
                min_y = min_y.min(ny);
                max_x = max_x.max(nx);
                max_y = max_y.max(ny);
            }
            Err(_) => {
                converted_ok = false;
                break;
            }
        }
    }

    let (x, y, r, b) = if converted_ok {
        (min_x, min_y, max_x.max(min_x), max_y.max(min_y))
    } else {
        let nx0 = (pdf_rect.left().value / width_pt).clamp(0.0, 1.0);
        let nx1 = (pdf_rect.right().value / width_pt).clamp(nx0, 1.0);
        let ny0 = (1.0 - (pdf_rect.top().value / height_pt)).clamp(0.0, 1.0);
        let ny1 = (1.0 - (pdf_rect.bottom().value / height_pt)).clamp(ny0, 1.0);
        (nx0, ny0, nx1, ny1)
    };

    let w = (r - x).clamp(0.0, 1.0 - x);
    let h = (b - y).clamp(0.0, 1.0 - y);
    if w <= 0.0005 || h <= 0.0005 {
        return None;
    }
    Some((x, y, w, h))
}

fn extract_links_from_page(
    doc: &PdfDocument<'_>,
    page: &PdfPage<'_>,
    page_count: u32,
    width_pt: f32,
    height_pt: f32,
) -> Vec<PdfPageLink> {
    let mut links = Vec::new();
    let mut target_heights: HashMap<u32, f32> = HashMap::new();

    // Iterate page annotations rather than PdfPageLinksIterator to avoid duplicate links when non-link annotations precede links.
    for annot in page.annotations().iter() {
        if links.len() >= MAX_LINKS_PER_PAGE {
            break;
        }
        let Some(link_annot) = annot.as_link_annotation() else {
            continue;
        };
        let Ok(link) = link_annot.link() else {
            continue;
        };
        let Ok(pdf_rect) = link.rect().or_else(|_| annot.bounds()) else {
            continue;
        };
        if pdf_rect.right().value <= pdf_rect.left().value
            || pdf_rect.top().value <= pdf_rect.bottom().value
        {
            continue;
        }

        let target = if let Some(dest) = link.destination() {
            resolve_destination_target(doc, &dest, page_count, height_pt, &mut target_heights)
        } else if let Some(action) = link.action() {
            if let Some(local) = action.as_local_destination_action() {
                local.destination().ok().and_then(|dest| {
                    resolve_destination_target(
                        doc,
                        &dest,
                        page_count,
                        height_pt,
                        &mut target_heights,
                    )
                })
            } else if let Some(uri_action) = action.as_uri_action() {
                uri_action
                    .uri()
                    .ok()
                    .and_then(|raw| sanitize_pdf_external_url(&raw))
                    .map(|url| PdfLinkTarget::External { url })
            } else {
                None
            }
        } else {
            None
        };

        let Some(target) = target else {
            continue;
        };
        let Some((x, y, w, h)) = normalize_link_rect(page, pdf_rect, width_pt, height_pt) else {
            continue;
        };

        links.push(PdfPageLink { x, y, w, h, target });
    }

    links
}

fn extract_layout_and_label_from_page(
    doc: &PdfDocument<'_>,
    page_index: u32,
    include_links: bool,
    literal_words: bool,
) -> Result<(PdfPageTextLayout, Option<String>), PdfError> {
    let page_count = doc.pages().len() as u32;
    let idx = PdfPageIndex::try_from(page_index).map_err(|_| PdfError::PageOutOfBounds {
        page_index,
        page_count,
    })?;
    if page_index >= page_count {
        return Err(PdfError::PageOutOfBounds {
            page_index,
            page_count,
        });
    }

    let page = doc
        .pages()
        .get(idx)
        .map_err(|e| PdfError::RenderFailed(format!("load page {page_index}: {e}")))?;
    let page_label = normalized_page_label(&page);
    let width_pt = page.width().value.max(1.0);
    let height_pt = page.height().value.max(1.0);
    let text_page = page
        .text()
        .map_err(|e| PdfError::RenderFailed(format!("text page {page_index}: {e}")))?;

    let mut spans = Vec::new();
    let mut active_text = String::new();
    let mut min_x = 0.0f32;
    let mut min_y = 0.0f32;
    let mut max_r = 0.0f32;
    let mut max_b = 0.0f32;
    let mut word_line_y = 0.0f32;
    let mut word_line_h = 0.0f32;
    let mut has_loose_x = false;
    let mut word_loose_x = 0.0f32;
    let mut word_loose_r = 0.0f32;

    let flush_word = |spans: &mut Vec<PdfCharBox>,
                      active_text: &mut String,
                      min_x: f32,
                      min_y: f32,
                      max_r: f32,
                      max_b: f32,
                      has_loose_x: &mut bool| {
        *has_loose_x = false;
        if !active_text.is_empty() {
            let w = (max_r - min_x).clamp(0.0, 1.0 - min_x);
            let h = (max_b - min_y).clamp(0.0, 1.0 - min_y);
            if w > 0.0 && h > 0.0 {
                spans.push(PdfCharBox {
                    text: std::mem::take(active_text),
                    x: min_x,
                    y: min_y,
                    w,
                    h,
                });
            } else {
                active_text.clear();
            }
        }
    };

    for ch in text_page.chars().iter() {
        let Some(c) = ch.unicode_char() else {
            flush_word(
                &mut spans,
                &mut active_text,
                min_x,
                min_y,
                max_r,
                max_b,
                &mut has_loose_x,
            );
            continue;
        };
        if c == '\0' || c.is_whitespace() || c.is_control() {
            flush_word(
                &mut spans,
                &mut active_text,
                min_x,
                min_y,
                max_r,
                max_b,
                &mut has_loose_x,
            );
            continue;
        }

        let loose = ch
            .loose_bounds()
            .ok()
            .filter(|b| b.right().value > b.left().value && b.top().value > b.bottom().value);
        let tight = ch
            .tight_bounds()
            .ok()
            .filter(|b| b.right().value > b.left().value && b.top().value > b.bottom().value);

        let bounds = match (tight, loose) {
            (Some(t), Some(l)) => {
                let lh = l.top().value - l.bottom().value;
                let th = t.top().value - t.bottom().value;
                if th >= lh * 0.05 { t } else { l }
            }
            (Some(t), None) => t,
            (None, Some(l)) => l,
            (None, None) => {
                if is_combining_mark(c) && !active_text.is_empty() {
                    active_text.push(c);
                    continue;
                }
                flush_word(
                    &mut spans,
                    &mut active_text,
                    min_x,
                    min_y,
                    max_r,
                    max_b,
                    &mut has_loose_x,
                );
                continue;
            }
        };
        let line_bounds = loose.unwrap_or(bounds);

        let cx = (bounds.left().value / width_pt).clamp(0.0, 1.0);
        let cy = (1.0 - bounds.top().value / height_pt).clamp(0.0, 1.0);
        let cr = (bounds.right().value / width_pt).clamp(cx, 1.0);
        let cb = (1.0 - bounds.bottom().value / height_pt).clamp(cy, 1.0);
        let ch_w = cr - cx;
        let ch_h = cb - cy;

        let ly = (1.0 - line_bounds.top().value / height_pt).clamp(0.0, 1.0);
        let lb = (1.0 - line_bounds.bottom().value / height_pt).clamp(ly, 1.0);
        let lh = (lb - ly).max(ch_h);
        let (span_y, span_b) = if lb > ly && (lb - ly) <= ch_h * 2.5 {
            (ly, lb)
        } else {
            (cy, cb)
        };

        let (char_has_loose_x, lx, lr) = match loose {
            Some(l) => {
                let nlx = (l.left().value / width_pt).clamp(0.0, 1.0);
                let nlr = (l.right().value / width_pt).clamp(nlx, 1.0);
                (nlr > nlx, nlx, nlr)
            }
            None => (false, cx, cr),
        };

        if ch_w <= 0.0 || ch_h <= 0.0 {
            if is_combining_mark(c) && !active_text.is_empty() {
                active_text.push(c);
            }
            continue;
        }

        if active_text.is_empty() {
            active_text.push(c);
            min_x = cx;
            min_y = span_y;
            max_r = cr;
            max_b = span_b;
            word_line_y = ly;
            word_line_h = lh;
            has_loose_x = char_has_loose_x;
            word_loose_x = lx;
            word_loose_r = lr;
        } else {
            let ref_h = word_line_h.max(lh);
            let same_line = (ly - word_line_y).abs() <= ref_h * 0.65;
            let small_gap = if has_loose_x && char_has_loose_x {
                lx >= word_loose_x - ref_h * 0.25 && (lx - word_loose_r) <= ref_h * 0.16
            } else {
                cx >= min_x - ref_h * 0.25 && (cx - max_r) <= ref_h * 0.25
            };
            if literal_words || (same_line && small_gap) {
                active_text.push(c);
                min_x = min_x.min(cx);
                min_y = min_y.min(span_y);
                max_r = max_r.max(cr);
                max_b = max_b.max(span_b);
                word_line_y = word_line_y.min(ly);
                word_line_h = ref_h;
                if char_has_loose_x {
                    if has_loose_x {
                        word_loose_x = word_loose_x.min(lx);
                        word_loose_r = word_loose_r.max(lr);
                    } else {
                        has_loose_x = true;
                        word_loose_x = lx;
                        word_loose_r = lr;
                    }
                }
            } else {
                flush_word(
                    &mut spans,
                    &mut active_text,
                    min_x,
                    min_y,
                    max_r,
                    max_b,
                    &mut has_loose_x,
                );
                active_text.push(c);
                min_x = cx;
                min_y = span_y;
                max_r = cr;
                max_b = span_b;
                word_line_y = ly;
                word_line_h = lh;
                has_loose_x = char_has_loose_x;
                word_loose_x = lx;
                word_loose_r = lr;
            }
        }
    }

    flush_word(
        &mut spans,
        &mut active_text,
        min_x,
        min_y,
        max_r,
        max_b,
        &mut has_loose_x,
    );

    let links = if include_links {
        extract_links_from_page(doc, &page, page_count, width_pt, height_pt)
    } else {
        Vec::new()
    };

    Ok((
        PdfPageTextLayout {
            page_index,
            width_pt,
            height_pt,
            spans,
            links,
        },
        page_label,
    ))
}

fn bookmark_page_index(bookmark: &PdfBookmark<'_>, page_count: u32) -> Option<u32> {
    let raw_idx = if let Some(dest) = bookmark.destination() {
        dest.page_index().ok()
    } else if let Some(action) = bookmark.action() {
        action
            .as_local_destination_action()
            .and_then(|local| local.destination().ok())
            .and_then(|dest| dest.page_index().ok())
    } else {
        None
    };
    raw_idx
        .and_then(|idx| u32::try_from(idx).ok())
        .filter(|&idx| idx < page_count)
}

fn collect_toc_siblings<'a>(
    first: Option<PdfBookmark<'a>>,
    depth: u8,
    page_count: u32,
    visited: &mut HashSet<PdfBookmark<'a>>,
    total_items: &mut usize,
) -> Vec<PdfTocItem> {
    let mut items = Vec::new();
    let mut current = first;
    while let Some(bm) = current {
        if *total_items >= MAX_TOC_ITEMS {
            break;
        }
        if !visited.insert(bm.clone()) {
            break;
        }
        *total_items += 1;

        let title = bm
            .title()
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let page_index = bookmark_page_index(&bm, page_count);
        let children = if depth < MAX_TOC_DEPTH && *total_items < MAX_TOC_ITEMS {
            collect_toc_siblings(
                bm.first_child(),
                depth + 1,
                page_count,
                visited,
                total_items,
            )
        } else {
            Vec::new()
        };

        items.push(PdfTocItem {
            title,
            page_index,
            depth,
            children,
        });

        current = bm.next_sibling();
    }
    items
}

pub(crate) fn extract_toc_from_doc_pub(doc: &PdfDocument<'_>) -> Vec<PdfTocItem> {
    extract_toc_from_doc(doc)
}

fn extract_toc_from_doc(doc: &PdfDocument<'_>) -> Vec<PdfTocItem> {
    let page_count = doc.pages().len() as u32;
    let mut visited = HashSet::new();
    let mut total_items = 0usize;
    collect_toc_siblings(
        doc.bookmarks().root(),
        0,
        page_count,
        &mut visited,
        &mut total_items,
    )
}

fn get_page_metrics_window_from_doc(
    doc: &PdfDocument<'_>,
    start_page: u32,
    count: u32,
) -> Result<Vec<PdfPageMetrics>, PdfError> {
    let page_count = doc.pages().len() as u32;
    let capped_count = count.min(MAX_METRICS_WINDOW);
    if start_page >= page_count || capped_count == 0 {
        return Ok(Vec::new());
    }

    let end_page = start_page.saturating_add(capped_count).min(page_count);
    let mut metrics = Vec::with_capacity((end_page - start_page) as usize);
    for page_index in start_page..end_page {
        let idx = PdfPageIndex::try_from(page_index).map_err(|_| PdfError::PageOutOfBounds {
            page_index,
            page_count,
        })?;
        let page = doc
            .pages()
            .get(idx)
            .map_err(|e| PdfError::RenderFailed(format!("load page {page_index}: {e}")))?;
        let label = normalized_page_label(&page);
        metrics.push(PdfPageMetrics {
            page_index,
            width_pt: page.width().value,
            height_pt: page.height().value,
            label,
        });
    }
    Ok(metrics)
}

fn get_or_create_folio_cache<'c>(
    folio_caches: &'c mut LruCache<FolioCacheKey, BookFolioCache>,
    persisted_store: &mut PersistedFolioStore,
    key: FolioCacheKey,
) -> &'c mut BookFolioCache {
    if !folio_caches.contains(&key) {
        let initial = key
            .1
            .as_deref()
            .and_then(|sha| persisted_store.get(sha, key.2))
            .unwrap_or_default();
        folio_caches.put(key.clone(), initial);
    }
    folio_caches
        .get_mut(&key)
        .expect("folio cache entry just inserted")
}

fn evict_folio_cache_for_book(
    folio_caches: &mut LruCache<FolioCacheKey, BookFolioCache>,
    book_id: Uuid,
    keep_sha: Option<&str>,
) {
    let norm_keep = keep_sha.and_then(normalize_folio_sha);
    let stale: Vec<FolioCacheKey> = folio_caches
        .iter()
        .filter_map(|(k, _)| {
            if k.0 == book_id
                && match (norm_keep.as_deref(), k.1.as_deref()) {
                    (Some(a), Some(b)) => !a.eq_ignore_ascii_case(b),
                    _ => true,
                }
            {
                Some(k.clone())
            } else {
                None
            }
        })
        .collect();
    for k in stale {
        folio_caches.pop(&k);
    }
}

fn resolve_printed_page_label_for_book(
    book_id: Uuid,
    book: &CachedBook<'_>,
    folio_state: &mut FolioCacheState,
    printed_label: &str,
    page_label_offset: i32,
) -> Result<Option<u32>, PdfError> {
    Ok(folio_state
        .resolve_for_doc(
            &book.doc,
            FolioResolveParams {
                book_id,
                file_sha256: book.file_sha256.as_deref(),
                printed_label: Some(printed_label),
                chapter_hint: None,
                page_label_offset,
            },
        )?
        .map(|r| r.page_index))
}

fn register_loaded_book<'a>(
    book_id: Uuid,
    doc: PdfDocument<'a>,
    store_generation: Option<u64>,
    file_sha256: Option<String>,
    open_docs: &mut LruCache<Uuid, CachedBook<'a>>,
    cache_state: &Arc<Mutex<EngineCacheState>>,
    open_doc_count: &Arc<AtomicUsize>,
) -> Result<PdfBookMetadata, PdfError> {
    let page_count = doc.pages().len() as u32;
    if page_count == 0 {
        return Err(PdfError::RenderFailed("PDF contains 0 pages".into()));
    }
    let (first_page_width_pt, first_page_height_pt) = doc
        .pages()
        .get(0)
        .map(|p| (p.width().value, p.height().value))
        .map_err(|e| PdfError::RenderFailed(format!("inspect page 0 failed: {e}")))?;

    let meta = doc.metadata();
    let title = meta
        .get(PdfDocumentMetadataTagType::Title)
        .map(|t| t.value().trim().to_string())
        .filter(|s| !s.is_empty());
    let author = meta
        .get(PdfDocumentMetadataTagType::Author)
        .map(|t| t.value().trim().to_string())
        .filter(|s| !s.is_empty());

    if open_docs.contains(&book_id) {
        open_docs.pop(&book_id);
        if let Ok(mut state) = cache_state.lock() {
            state.mark_closed(book_id);
        }
    } else if open_docs.len() >= MAX_OPEN_DOCUMENTS
        && let Some((evicted_id, _)) = open_docs.pop_lru()
        && let Ok(mut state) = cache_state.lock()
    {
        state.mark_closed(evicted_id);
    }

    if let Ok(mut state) = cache_state.lock() {
        state.mark_opened(book_id, page_count);
    }
    open_docs.put(
        book_id,
        CachedBook {
            doc,
            store_generation,
            file_sha256,
        },
    );
    open_doc_count.store(open_docs.len(), Ordering::Release);

    Ok(PdfBookMetadata {
        book_id,
        page_count,
        first_page_width_pt,
        first_page_height_pt,
        title,
        author,
    })
}

fn handle_high_priority_command<'a>(
    cmd: HighPriorityCommand,
    pdfium: &'a Pdfium,
    temporary: &mut Option<TemporaryBook<'a>>,
    open_docs: &mut LruCache<Uuid, CachedBook<'a>>,
    folio_state: &mut FolioCacheState,
    shared: &WorkerShared,
) {
    let cache_state = &shared.cache_state;
    let open_doc_count = &shared.open_doc_count;
    match cmd {
        HighPriorityCommand::OpenBook {
            book_id,
            file_path,
            reply,
        } => {
            *temporary = None;
            folio_state.evict_book(book_id, None);
            if !file_path.is_file() {
                let _ = reply.send(Err(PdfError::FileNotFound(file_path)));
                return;
            }
            let res = match pdfium.load_pdf_from_file(&file_path, None) {
                Ok(doc) => register_loaded_book(
                    book_id,
                    doc,
                    None,
                    None,
                    open_docs,
                    cache_state,
                    open_doc_count,
                ),
                Err(e) => Err(PdfError::RenderFailed(format!(
                    "load {}: {e}",
                    file_path.display()
                ))),
            };
            let _ = reply.send(res);
        }
        HighPriorityCommand::OpenBookVerified {
            book_id,
            file,
            store_generation,
            expected_sha256,
            reply,
        } => {
            *temporary = None;
            folio_state.evict_book(book_id, Some(&expected_sha256));
            let res = match pdfium.load_pdf_from_reader(file, None) {
                Ok(doc) => register_loaded_book(
                    book_id,
                    doc,
                    Some(store_generation),
                    Some(expected_sha256),
                    open_docs,
                    cache_state,
                    open_doc_count,
                ),
                Err(e) => Err(PdfError::RenderFailed(format!(
                    "load verified PDF {book_id}: {e}"
                ))),
            };
            let _ = reply.send(res);
        }
        HighPriorityCommand::CloseBook { book_id, reply } => {
            *temporary = None;
            let closed_sha = open_docs
                .pop(&book_id)
                .and_then(|b| b.file_sha256);
            if closed_sha.is_none() {
                folio_state.evict_book(book_id, None);
            }
            if let Ok(mut state) = cache_state.lock() {
                state.mark_closed(book_id);
            }
            open_doc_count.store(open_docs.len(), Ordering::Release);
            let _ = reply.send(Ok(()));
        }
        HighPriorityCommand::CloseAllBooks { reply } => {
            *temporary = None;
            open_docs.clear();
            folio_state.clear_ram();
            if let Ok(mut state) = cache_state.lock() {
                state.mark_all_closed();
            }
            open_doc_count.store(0, Ordering::Release);
            let _ = reply.send(Ok(()));
        }
        HighPriorityCommand::RenderTileRaw {
            book_id,
            page_index,
            scale_permille,
            tile,
            reply,
        } => {
            let res = match open_docs.get(&book_id) {
                Some(book) => render_raw_page_tile(&book.doc, page_index, scale_permille, tile),
                None => Err(PdfError::BookNotOpen(book_id)),
            };
            let _ = reply.send(res);
        }
        HighPriorityCommand::ExtractTextLayout {
            book_id,
            page_index,
            reply,
        } => {
            let res = match open_docs.get(&book_id) {
                Some(book) => extract_layout_and_label_from_page(&book.doc, page_index, true, false)
                    .map(|(layout, _)| layout),
                None => Err(PdfError::BookNotOpen(book_id)),
            };
            let _ = reply.send(res);
        }
        HighPriorityCommand::GetPageMetricsWindow {
            book_id,
            start_page,
            count,
            reply,
        } => {
            let res = match open_docs.get(&book_id) {
                Some(book) => get_page_metrics_window_from_doc(&book.doc, start_page, count),
                None => Err(PdfError::BookNotOpen(book_id)),
            };
            let _ = reply.send(res);
        }
        HighPriorityCommand::ExtractToc { book_id, reply } => {
            let res = match open_docs.get(&book_id) {
                Some(book) => Ok(extract_toc_from_doc(&book.doc)),
                None => Err(PdfError::BookNotOpen(book_id)),
            };
            let _ = reply.send(res);
        }
        HighPriorityCommand::ResolvePrintedPageLabel {
            book_id,
            printed_label,
            page_label_offset,
            reply,
        } => {
            let res = match open_docs.get(&book_id) {
                Some(book) => resolve_printed_page_label_for_book(
                    book_id,
                    book,
                    folio_state,
                    &printed_label,
                    page_label_offset,
                ),
                None => Err(PdfError::BookNotOpen(book_id)),
            };
            let _ = reply.send(res);
        }
        HighPriorityCommand::ResolveCitationPage {
            book_id,
            file_path,
            file_sha256,
            printed_label,
            chapter_hint,
            page_label_offset,
            reply,
        } => {
            if let Some(ref sha) = file_sha256
                && let Some(hit) = folio_state.lookup_ram_cached(
                    book_id,
                    sha,
                    printed_label.as_deref(),
                    chapter_hint.as_deref(),
                )
            {
                let _ = reply.send(Ok(Some(hit)));
                return;
            }

            let res = if let Some(book) = open_docs.peek(&book_id)
                && match (&file_sha256, &book.file_sha256) {
                    (Some(expected), Some(actual)) => expected.eq_ignore_ascii_case(actual),
                    _ => true,
                }
            {
                let key_sha = file_sha256.as_deref().or(book.file_sha256.as_deref());
                folio_state.resolve_for_doc(
                    &book.doc,
                    FolioResolveParams {
                        book_id,
                        file_sha256: key_sha,
                        printed_label: printed_label.as_deref(),
                        chapter_hint: chapter_hint.as_deref(),
                        page_label_offset,
                    },
                )
            } else if let Some(path) = file_path {
                match fs::symlink_metadata(&path) {
                    Ok(md) if md.is_file() && !is_symlink_or_reparse_pdf(&md) => {
                        match pdfium.load_pdf_from_file(&path, None) {
                            Ok(doc) => folio_state.resolve_for_doc(
                                &doc,
                                FolioResolveParams {
                                    book_id,
                                    file_sha256: file_sha256.as_deref(),
                                    printed_label: printed_label.as_deref(),
                                    chapter_hint: chapter_hint.as_deref(),
                                    page_label_offset,
                                },
                            ),
                            Err(e) => Err(PdfError::RenderFailed(format!(
                                "load citation PDF {}: {e}",
                                path.display()
                            ))),
                        }
                    }
                    Ok(_) => Err(PdfError::RenderFailed(
                        "PDF path must be a regular non-symlink file".into(),
                    )),
                    Err(e) if e.kind() == ErrorKind::NotFound => Err(PdfError::FileNotFound(path)),
                    Err(e) => Err(PdfError::RenderFailed(format!(
                        "stat citation PDF {}: {e}",
                        path.display()
                    ))),
                }
            } else {
                Err(PdfError::BookNotOpen(book_id))
            };
            let _ = reply.send(res);
        }
        HighPriorityCommand::ResolveBookCitationsFast {
            book_id,
            file_sha256,
            page_count,
            page_label_offset,
            queries,
            reply,
        } => {
            let norm_sha = file_sha256.as_deref().and_then(normalize_folio_sha);
            let effective_page_count = open_docs
                .peek(&book_id)
                .filter(|book| match (&norm_sha, &book.file_sha256) {
                    (Some(expected), Some(actual)) => expected.eq_ignore_ascii_case(actual),
                    _ => true,
                })
                .map(|book| book.doc.pages().len() as u32)
                .unwrap_or(page_count);
            let key = (book_id, norm_sha.clone(), effective_page_count);
            let cache = get_or_create_folio_cache(&mut folio_state.ram, &mut folio_state.disk, key);
            if let Some(book) = open_docs.peek(&book_id)
                && match (&norm_sha, &book.file_sha256) {
                    (Some(expected), Some(actual)) => expected.eq_ignore_ascii_case(actual),
                    _ => true,
                }
            {
                let before = cache.clone();
                crate::library::folio_locator::warm_labels_and_toc_only(&book.doc, cache);
                if *cache != before
                    && let Some(sha) = norm_sha.as_deref()
                {
                    folio_state.disk.upsert_and_save(sha, effective_page_count, cache);
                }
            }
            let results = queries
                .iter()
                .map(|(printed_label, chapter_hint)| {
                    cache.resolve_cached_or_offset(
                        printed_label.as_deref(),
                        chapter_hint.as_deref(),
                        page_label_offset,
                        effective_page_count,
                    )
                })
                .collect();
            let _ = reply.send(Ok(results));
        }
        HighPriorityCommand::RenderCoverThumbnail {
            book_id,
            file_path,
            max_width_px,
            reply,
        } => {
            let res = if let Some(id) = book_id
                && let Some(open_book) = open_docs.peek(&id)
            {
                render_cover_page_zero(&open_book.doc, max_width_px)
            } else if !file_path.is_file() {
                Err(PdfError::FileNotFound(file_path))
            } else {
                match pdfium.load_pdf_from_file(&file_path, None) {
                    Ok(doc) => render_cover_page_zero(&doc, max_width_px),
                    Err(e) => Err(PdfError::RenderFailed(format!(
                        "load cover {}: {e}",
                        file_path.display()
                    ))),
                }
            };
            let _ = reply.send(res);
        }
        HighPriorityCommand::RenderCoverThumbnailVerified {
            book_id,
            file,
            store_generation,
            expected_sha256,
            max_width_px,
            reply,
        } => {
            let res = if let Some(id) = book_id
                && let Some(open_book) = open_docs.peek(&id)
                && open_book.store_generation == Some(store_generation)
                && open_book
                    .file_sha256
                    .as_deref()
                    .is_some_and(|sha| sha.eq_ignore_ascii_case(&expected_sha256))
            {
                render_cover_page_zero(&open_book.doc, max_width_px)
            } else {
                match pdfium.load_pdf_from_reader(file, None) {
                    Ok(doc) => render_cover_page_zero(&doc, max_width_px),
                    Err(e) => Err(PdfError::RenderFailed(format!("load verified cover: {e}"))),
                }
            };
            let _ = reply.send(res);
        }
    }
}

fn cross_book_page(doc: &PdfDocument<'_>, index: u32, preview: Option<bool>) -> Result<CrossBookPage, PdfError> {
    let idx = PdfPageIndex::try_from(index).map_err(|_| PdfError::PageOutOfBounds { page_index: index, page_count: doc.pages().len() as u32 })?;
    let page = doc.pages().get(idx).map_err(|e| PdfError::RenderFailed(e.to_string()))?;
    if let Some(render) = preview {
        let scale = (960.0 * 1000.0 / (page.width().value.max(1.0) * BASE_RENDER_DPI / 72.0)).clamp(1.0, 3000.0) as u32;
        drop(page);
        let (layout, _) = extract_layout_and_label_from_page(doc, index, false, true)?;
        let png = if render {
            encode_rgba_to_png(&render_raw_page_tile(doc, index, scale, TileRegion::Full)?)?
        } else { Vec::new() };
        Ok(CrossBookPage::Preview(layout, png))
    } else {
        let layer = page.text().map_err(|e| PdfError::RenderFailed(e.to_string()))?;
        let mut text = layer.all();
        // A malformed UTF-16 unit or embedded NUL can truncate the bulk result.
        // Recover the page from individual glyphs only on a substantial discrepancy.
        if text.is_empty() || text.encode_utf16().count() + 8 < layer.len().max(0) as usize {
            text = layer.chars().iter()
                .map(|ch| ch.unicode_char().unwrap_or(' '))
                .collect();
        }
        Ok(CrossBookPage::Text(text, normalized_page_label(&page)))
    }
}

fn handle_low_priority_command<'a>(
    cmd: LowPriorityCommand,
    pdfium: &'a Pdfium,
    temporary: &mut Option<TemporaryBook<'a>>,
    open_docs: &mut LruCache<Uuid, CachedBook<'a>>,
    cache_state: &Arc<Mutex<EngineCacheState>>,
) {
    match cmd {
        LowPriorityCommand::ReleaseTemporary(reply) => {
            *temporary = None;
            let _ = reply.send(());
        }
        LowPriorityCommand::CrossBook {
            id,
            file,
            store_generation,
            expected_sha256,
            index,
            preview,
            reply,
        } => {
            let matches_identity = |book_gen: Option<u64>, book_sha: Option<&str>| -> bool {
                match (store_generation, expected_sha256.as_deref()) {
                    (Some(g), Some(sha)) => {
                        book_gen == Some(g)
                            && book_sha.is_some_and(|s| s.eq_ignore_ascii_case(sha))
                    }
                    _ => true,
                }
            };

            let result = if let Some(book) = open_docs.peek(&id)
                && matches_identity(book.store_generation, book.file_sha256.as_deref())
            {
                cross_book_page(&book.doc, index, preview)
            } else if open_docs.len() >= MAX_OPEN_DOCUMENTS {
                Ok(CrossBookPage::Busy)
            } else {
                let reuse_temp = temporary.as_ref().is_some_and(|t| {
                    t.id == id && matches_identity(t.store_generation, t.file_sha256.as_deref())
                });
                if !reuse_temp {
                    *temporary = None;
                    let loaded = if let Some(ref expected_sha) = expected_sha256 {
                        match open_and_verify_pdf_file(&file, expected_sha) {
                            Ok((verified_file, _)) => pdfium
                                .load_pdf_from_reader(verified_file, None)
                                .map_err(|_| PdfError::FileNotFound(PathBuf::new())),
                            Err(err) => Err(err),
                        }
                    } else {
                        pdfium
                            .load_pdf_from_file(&file, None)
                            .map_err(|_| PdfError::FileNotFound(PathBuf::new()))
                    };
                    match loaded {
                        Ok(doc) => {
                            *temporary = Some(TemporaryBook {
                                id,
                                store_generation,
                                file_sha256: expected_sha256,
                                doc,
                            });
                        }
                        Err(err) => {
                            let _ = reply.send(Err(err));
                            return;
                        }
                    }
                }
                let result = cross_book_page(&temporary.as_ref().unwrap().doc, index, preview);
                if preview.is_some() {
                    *temporary = None;
                }
                result
            };
            let _ = reply.send(result);
        }
        LowPriorityCommand::PrefetchTile {
            book_id,
            page_index,
            scale_permille,
            tile,
            expected_gen,
        } => {
            let key = TileCacheKey {
                book_id,
                page_index,
                scale_permille,
                tile,
            };
            if let Ok(state) = cache_state.lock() {
                if state.generations.get(&book_id).copied() != Some(expected_gen) {
                    return;
                }
                if state.tile_cache.contains_key(&key) {
                    return;
                }
            }

            let Some(book) = open_docs.peek(&book_id) else {
                return;
            };
            let Ok(raw) = render_raw_page_tile(&book.doc, page_index, scale_permille, tile) else {
                return;
            };
            let Ok(png_bytes) = encode_png_with_filter(&raw, reader_filter(&raw, tile)) else {
                return;
            };

            if let Ok(mut state) = cache_state.lock()
                && state.generations.get(&book_id).copied() == Some(expected_gen)
            {
                state.tile_cache.insert(key, png_bytes);
            }
        }
        LowPriorityCommand::ExtractSearchPage {
            book_id,
            page_index,
            reply,
        } => {
            let res = match open_docs.peek(&book_id) {
                Some(book) => extract_layout_and_label_from_page(&book.doc, page_index, false, false),
                None => Err(PdfError::BookNotOpen(book_id)),
            };
            let _ = reply.send(res);
        }
    }
}

fn run_pdfium_worker(
    pdfium_lib_path: Option<PathBuf>,
    folio_cache_path: Option<PathBuf>,
    high_rx: crossbeam_channel::Receiver<HighPriorityCommand>,
    low_rx: crossbeam_channel::Receiver<LowPriorityCommand>,
    init_tx: Sender<Result<(), PdfError>>,
    shared: WorkerShared,
) {
    let pdfium = match init_pdfium_instance(pdfium_lib_path.as_deref()) {
        Ok(p) => p,
        Err(err) => {
            let _ = init_tx.send(Err(err));
            return;
        }
    };
    let _ = init_tx.send(Ok(()));

    let cap = NonZeroUsize::new(MAX_OPEN_DOCUMENTS).expect("MAX_OPEN_DOCUMENTS must be > 0");
    let mut open_docs: LruCache<Uuid, CachedBook<'_>> = LruCache::new(cap);
    let mut folio_state =
        FolioCacheState::new(folio_cache_path, Arc::clone(&shared.folio_full_scan_count));
    let mut temporary: Option<TemporaryBook<'_>> = None;
    let mut low_open = true;

    loop {
        if !low_open {
            match high_rx.recv() {
                Ok(cmd) => handle_high_priority_command(
                    cmd,
                    &pdfium,
                    &mut temporary,
                    &mut open_docs,
                    &mut folio_state,
                    &shared,
                ),
                Err(_) => break,
            }
            continue;
        }

        select_biased! {
            recv(high_rx) -> msg => match msg {
                Ok(cmd) => {
                    handle_high_priority_command(
                        cmd,
                        &pdfium,
                        &mut temporary,
                        &mut open_docs,
                        &mut folio_state,
                        &shared,
                    );
                }
                Err(_) => break,
            },
            recv(low_rx) -> msg => match msg {
                Ok(cmd) => handle_low_priority_command(cmd, &pdfium, &mut temporary, &mut open_docs, &shared.cache_state),
                Err(_) => {
                    low_open = false;
                }
            },
        }
    }
}

impl PdfEngine {
    pub fn new(pdfium_lib_path: Option<PathBuf>, max_cache_bytes: usize) -> Result<Self, PdfError> {
        Self::new_with_folio_cache(pdfium_lib_path, max_cache_bytes, None)
    }

    pub fn new_with_folio_cache(
        pdfium_lib_path: Option<PathBuf>,
        max_cache_bytes: usize,
        folio_cache_path: Option<PathBuf>,
    ) -> Result<Self, PdfError> {
        let (high_tx, high_rx) = unbounded::<HighPriorityCommand>();
        let (low_tx, low_rx) = bounded::<LowPriorityCommand>(LOW_PRIORITY_QUEUE_CAP);
        let (init_tx, init_rx) = bounded::<Result<(), PdfError>>(1);
        let cache_state = Arc::new(Mutex::new(EngineCacheState::new(max_cache_bytes)));
        let open_doc_count = Arc::new(AtomicUsize::new(0));
        let folio_full_scan_count = Arc::new(AtomicU64::new(0));

        let shared = WorkerShared {
            cache_state: Arc::clone(&cache_state),
            open_doc_count: Arc::clone(&open_doc_count),
            folio_full_scan_count: Arc::clone(&folio_full_scan_count),
        };

        let worker_handle = std::thread::Builder::new()
            .name("ash-pdfium-worker".into())
            .spawn(move || {
                run_pdfium_worker(
                    pdfium_lib_path,
                    folio_cache_path,
                    high_rx,
                    low_rx,
                    init_tx,
                    shared,
                );
            })
            .map_err(|e| PdfError::BindingFailed(format!("spawn worker thread: {e}")))?;

        match init_rx.recv() {
            Ok(Ok(())) => Ok(Self {
                high_tx: Some(high_tx),
                low_tx: Some(low_tx),
                worker_handle: Some(worker_handle),
                cache_state,
                open_doc_count,
                folio_full_scan_count,
            }),
            Ok(Err(err)) => {
                let _ = worker_handle.join();
                Err(err)
            }
            Err(_) => {
                let _ = worker_handle.join();
                Err(PdfError::WorkerClosed)
            }
        }
    }

    pub fn folio_full_scan_count(&self) -> u64 {
        self.folio_full_scan_count.load(Ordering::Acquire)
    }

    fn high_sender(&self) -> Result<&Sender<HighPriorityCommand>, PdfError> {
        self.high_tx.as_ref().ok_or(PdfError::WorkerClosed)
    }

    fn low_sender(&self) -> Result<&Sender<LowPriorityCommand>, PdfError> {
        self.low_tx.as_ref().ok_or(PdfError::WorkerClosed)
    }

    pub fn cross_book_page(&self, id: Uuid, file: PathBuf, index: u32, preview: Option<bool>) -> Result<CrossBookPage, PdfError> {
        let (reply, rx) = bounded(1);
        self.low_sender()?
            .send(LowPriorityCommand::CrossBook {
                id,
                file,
                store_generation: None,
                expected_sha256: None,
                index,
                preview,
                reply,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn cross_book_page_verified(
        &self,
        id: Uuid,
        file: PathBuf,
        store_generation: u64,
        expected_sha256: String,
        index: u32,
        preview: Option<bool>,
    ) -> Result<CrossBookPage, PdfError> {
        let (reply, rx) = bounded(1);
        self.low_sender()?
            .send(LowPriorityCommand::CrossBook {
                id,
                file,
                store_generation: Some(store_generation),
                expected_sha256: Some(expected_sha256),
                index,
                preview,
                reply,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn release_temporary(&self) {
        let (tx, rx) = bounded(1);
        if let Ok(queue) = self.low_sender()
            && queue.send(LowPriorityCommand::ReleaseTemporary(tx)).is_ok() {
            let _ = rx.recv();
        }
    }

    pub fn open_book(&self, book_id: Uuid, file_path: PathBuf) -> Result<PdfBookMetadata, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::OpenBook {
                book_id,
                file_path,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn open_book_verified(
        &self,
        book_id: Uuid,
        file: File,
        store_generation: u64,
        expected_sha256: String,
    ) -> Result<PdfBookMetadata, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::OpenBookVerified {
                book_id,
                file,
                store_generation,
                expected_sha256,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn close_book(&self, book_id: Uuid) -> Result<(), PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::CloseBook {
                book_id,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn close_all_books(&self) -> Result<(), PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::CloseAllBooks { reply: reply_tx })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn render_page_png(
        &self,
        book_id: Uuid,
        page_index: u32,
        scale_permille: u32,
    ) -> Result<Vec<u8>, PdfError> {
        self.render_page_tile_png(book_id, page_index, scale_permille, TileRegion::Full)
    }

    pub fn render_cover_thumbnail_png(
        &self,
        book_id: Option<Uuid>,
        file_path: PathBuf,
        max_width_px: u32,
    ) -> Result<Vec<u8>, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::RenderCoverThumbnail {
                book_id,
                file_path,
                max_width_px,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        let raw = reply_rx.recv().map_err(|_| PdfError::WorkerClosed)??;
        encode_rgba_to_png(&raw)
    }

    pub fn render_cover_thumbnail_verified_png(
        &self,
        book_id: Option<Uuid>,
        file: File,
        store_generation: u64,
        expected_sha256: String,
        max_width_px: u32,
    ) -> Result<Vec<u8>, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::RenderCoverThumbnailVerified {
                book_id,
                file,
                store_generation,
                expected_sha256,
                max_width_px,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        let raw = reply_rx.recv().map_err(|_| PdfError::WorkerClosed)??;
        encode_rgba_to_png(&raw)
    }

    pub fn render_page_tile_png(
        &self,
        book_id: Uuid,
        page_index: u32,
        scale_permille: u32,
        tile: TileRegion,
    ) -> Result<Vec<u8>, PdfError> {
        if let TileRegion::Quad { row, col } = tile
            && (row > 1 || col > 1)
        {
            return Err(PdfError::InvalidTile { row, col });
        }

        let clamped_scale = scale_permille.clamp(500, 3000);
        let key = TileCacheKey {
            book_id,
            page_index,
            scale_permille: clamped_scale,
            tile,
        };

        let pre_gen = if let Ok(mut state) = self.cache_state.lock() {
            if let Some(cached_png) = state.tile_cache.get(&key) {
                return Ok(cached_png);
            }
            state.generations.get(&book_id).copied()
        } else {
            None
        };

        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::RenderTileRaw {
                book_id,
                page_index,
                scale_permille: clamped_scale,
                tile,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;

        let raw = reply_rx.recv().map_err(|_| PdfError::WorkerClosed)??;
        let png_bytes = encode_png_with_filter(&raw, reader_filter(&raw, tile))?;

        if let Some(expected_gen) = pre_gen
            && let Ok(mut state) = self.cache_state.lock()
            && state.generations.get(&book_id).copied() == Some(expected_gen)
        {
            state.tile_cache.insert(key, png_bytes.clone());
        }

        Ok(png_bytes)
    }

    pub fn prefetch_adjacent_pages(&self, book_id: Uuid, center_page: u32, scale_permille: u32) {
        let Some(low_tx) = self.low_tx.as_ref() else {
            return;
        };
        let clamped_scale = scale_permille.clamp(500, 3000);

        let Ok(state) = self.cache_state.lock() else {
            return;
        };
        let Some(expected_gen) = state.generations.get(&book_id).copied() else {
            return;
        };
        let Some(page_count) = state.page_counts.get(&book_id).copied() else {
            return;
        };

        let mut candidates = Vec::with_capacity(2);
        if let Some(prev) = center_page.checked_sub(1)
            && prev < page_count
        {
            candidates.push(prev);
        }
        if let Some(next) = center_page.checked_add(1)
            && next < page_count
        {
            candidates.push(next);
        }

        let regions: Vec<TileRegion> = if clamped_scale >= 1750 {
            vec![
                TileRegion::Quad { row: 0, col: 0 },
                TileRegion::Quad { row: 0, col: 1 },
                TileRegion::Quad { row: 1, col: 0 },
                TileRegion::Quad { row: 1, col: 1 },
            ]
        } else {
            vec![TileRegion::Full]
        };

        let mut pending = Vec::new();
        for page_index in candidates {
            for &tile in &regions {
                let key = TileCacheKey {
                    book_id,
                    page_index,
                    scale_permille: clamped_scale,
                    tile,
                };
                if !state.tile_cache.contains_key(&key) {
                    pending.push(LowPriorityCommand::PrefetchTile {
                        book_id,
                        page_index,
                        scale_permille: clamped_scale,
                        tile,
                        expected_gen,
                    });
                }
            }
        }
        drop(state);

        for cmd in pending {
            if low_tx.try_send(cmd).is_err() {
                break;
            }
        }
    }

    pub fn extract_page_text_layout(
        &self,
        book_id: Uuid,
        page_index: u32,
    ) -> Result<PdfPageTextLayout, PdfError> {
        let pre_gen = if let Ok(mut state) = self.cache_state.lock() {
            if let Some(cached) = state.text_layouts.get(&(book_id, page_index)) {
                return Ok((*cached).clone());
            }
            state.generations.get(&book_id).copied()
        } else {
            None
        };

        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::ExtractTextLayout {
                book_id,
                page_index,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        let layout = reply_rx.recv().map_err(|_| PdfError::WorkerClosed)??;

        if let Some(expected_gen) = pre_gen
            && let Ok(mut state) = self.cache_state.lock()
            && state.generations.get(&book_id).copied() == Some(expected_gen)
        {
            state
                .text_layouts
                .insert((book_id, page_index), Arc::new(layout.clone()));
        }

        Ok(layout)
    }

    pub fn get_page_metrics_window(
        &self,
        book_id: Uuid,
        start_page: u32,
        count: u32,
    ) -> Result<Vec<PdfPageMetrics>, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::GetPageMetricsWindow {
                book_id,
                start_page,
                count: count.min(MAX_METRICS_WINDOW),
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn extract_toc(&self, book_id: Uuid) -> Result<Vec<PdfTocItem>, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::ExtractToc {
                book_id,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn resolve_printed_page_label(
        &self,
        book_id: Uuid,
        printed_label: &str,
        page_label_offset: i32,
    ) -> Result<Option<u32>, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::ResolvePrintedPageLabel {
                book_id,
                printed_label: printed_label.to_string(),
                page_label_offset,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn resolve_citation_page(
        &self,
        req: CitationPageLookupRequest<'_>,
    ) -> Result<Option<ResolvedPdfPage>, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::ResolveCitationPage {
                book_id: req.book_id,
                file_path: req.file_path.map(Path::to_path_buf),
                file_sha256: req.file_sha256.map(str::to_string),
                printed_label: req.printed_label.map(str::to_string),
                chapter_hint: req.chapter_hint.map(str::to_string),
                page_label_offset: req.page_label_offset,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn resolve_book_citations_fast(
        &self,
        book_id: Uuid,
        file_sha256: Option<&str>,
        page_count: u32,
        page_label_offset: i32,
        queries: &[(Option<String>, Option<String>)],
    ) -> Result<Vec<Option<ResolvedPdfPage>>, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.high_sender()?
            .send(HighPriorityCommand::ResolveBookCitationsFast {
                book_id,
                file_sha256: file_sha256.map(str::to_string),
                page_count,
                page_label_offset,
                queries: queries.to_vec(),
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn search_book_batch(
        &self,
        book_id: Uuid,
        query: &str,
        start_page: u32,
        max_pages: u32,
        search_seq: &AtomicU64,
        expected_seq: u64,
    ) -> Result<PdfSearchBatchResult, PdfError> {
        if search_seq.load(Ordering::Acquire) != expected_seq {
            return Ok(PdfSearchBatchResult {
                query: query.to_string(),
                scanned_pages: 0,
                next_page_index: Some(start_page),
                done: false,
                cancelled: true,
                hits: Vec::new(),
            });
        }

        let page_count = self
            .cache_state
            .lock()
            .ok()
            .and_then(|state| state.page_counts.get(&book_id).copied())
            .ok_or(PdfError::BookNotOpen(book_id))?;

        if start_page >= page_count || query.trim().is_empty() {
            return Ok(PdfSearchBatchResult {
                query: query.to_string(),
                scanned_pages: 0,
                next_page_index: None,
                done: true,
                cancelled: false,
                hits: Vec::new(),
            });
        }

        let batch_pages = max_pages.clamp(1, 32);
        let end_page = start_page.saturating_add(batch_pages).min(page_count);
        let mut scanned_pages = 0u32;
        let mut hits: Vec<PdfSearchHit> = Vec::new();
        let low_tx = self.low_sender()?;

        for page_index in start_page..end_page {
            if search_seq.load(Ordering::Acquire) != expected_seq {
                return Ok(PdfSearchBatchResult {
                    query: query.to_string(),
                    scanned_pages,
                    next_page_index: Some(page_index),
                    done: false,
                    cancelled: true,
                    hits,
                });
            }

            let (reply_tx, reply_rx) = bounded(1);
            low_tx
                .send(LowPriorityCommand::ExtractSearchPage {
                    book_id,
                    page_index,
                    reply: reply_tx,
                })
                .map_err(|_| PdfError::WorkerClosed)?;

            let (layout, page_label) = reply_rx.recv().map_err(|_| PdfError::WorkerClosed)??;

            if search_seq.load(Ordering::Acquire) != expected_seq {
                return Ok(PdfSearchBatchResult {
                    query: query.to_string(),
                    scanned_pages,
                    next_page_index: Some(page_index),
                    done: false,
                    cancelled: true,
                    hits,
                });
            }

            scanned_pages += 1;
            hits.extend(search_page_layout_with_boxes(
                &layout,
                page_label.as_deref(),
                query,
            ));
        }

        let done = end_page >= page_count;
        let next_page_index = (!done).then_some(end_page);
        Ok(PdfSearchBatchResult {
            query: query.to_string(),
            scanned_pages,
            next_page_index,
            done,
            cancelled: false,
            hits,
        })
    }

    pub fn memory_stats(&self) -> PdfMemoryStats {
        let (tile_cache_entries, tile_cache_bytes) = self
            .cache_state
            .lock()
            .map(|state| state.tile_cache.stats())
            .unwrap_or((0, 0));

        PdfMemoryStats {
            open_doc_count: self.open_doc_count.load(Ordering::Acquire),
            tile_cache_bytes,
            tile_cache_entries,
        }
    }
}

#[cfg(test)]
mod png_tests {
    use super::*;

    #[test]
    fn reader_png_preserves_all_channels_and_crop_encoding() {
        for vertical in [true, false] {
            let mut raw = RawRenderedBitmap {
                width: 513,
                height: 257,
                rgba: Vec::new(),
            };
            for y in 0..raw.height {
                for x in 0..raw.width {
                    let v = if vertical { x } else { y } as u8;
                    raw.rgba.extend([v, 123, !v, v.wrapping_mul(7)]);
                }
            }
            let original = encode_rgba_to_png(&raw).unwrap();
            let crop = reader_filter(&raw, TileRegion::Crop([0, 0, 500_000, 500_000]));
            assert_eq!(encode_png_with_filter(&raw, crop).unwrap(), original);
            for tile in [TileRegion::Full, TileRegion::Quad { row: 1, col: 0 }] {
                let filter = reader_filter(&raw, tile);
                assert_eq!(matches!(filter, FilterType::Up), vertical);
                let png = encode_png_with_filter(&raw, filter).unwrap();
                assert!(png.len() <= original.len());
                let image = image::load_from_memory(&png).unwrap().into_rgba8();
                assert_eq!(image.dimensions(), (raw.width, raw.height));
                assert_eq!(image.as_raw(), &raw.rgba);
            }
        }
    }
}

#[cfg(test)]
mod persisted_folio_store_tests {
    use super::*;

    #[test]
    fn lazy_unicode_lru_and_corrupt_recovery_behave_safely() {
        let tmp = tempfile::tempdir().unwrap();
        let unicode_dir = tmp.path().join("Thư mục Gây mê — Hồ sơ");
        fs::create_dir_all(&unicode_dir).unwrap();
        let cache_path = unicode_dir.join(crate::library::FOLIO_CACHE_FILE);

        // 1) Lazy init must never create file on disk.
        let mut store = PersistedFolioStore::new(Some(cache_path.clone()));
        assert!(!cache_path.exists());
        assert!(store.get("abc", 10).is_none());
        assert!(!cache_path.exists());

        // 2) Empty/whitespace SHA is never persisted.
        store.upsert_and_save("   ", 10, &BookFolioCache::default());
        assert!(!cache_path.exists());

        // 3) Case-insensitive SHA normalization + LRU cap at MAX_FOLIO_CACHES (16).
        for i in 0..(MAX_FOLIO_CACHES + 4) {
            let sha = format!("  {:064X} ", i + 1);
            store.upsert_and_save(&sha, (100 + i) as u32, &BookFolioCache::default());
        }
        assert!(cache_path.is_file());
        let mut reloaded = PersistedFolioStore::new(Some(cache_path.clone()));
        let oldest_sha = format!("{:064x}", 1);
        let newest_sha = format!("{:064x}", MAX_FOLIO_CACHES + 4);
        assert!(reloaded.get(&oldest_sha, 100).is_none());
        assert!(
            reloaded
                .get(&newest_sha, (100 + MAX_FOLIO_CACHES + 3) as u32)
                .is_some()
        );

        // 4) Wrong schema version or invalid JSON recovers cleanly as empty.
        fs::write(&cache_path, br#"{"version": 99, "entries": []}"#).unwrap();
        let mut bad_ver = PersistedFolioStore::new(Some(cache_path.clone()));
        assert!(
            bad_ver
                .get(&newest_sha, (100 + MAX_FOLIO_CACHES + 3) as u32)
                .is_none()
        );

        fs::write(&cache_path, b"not-json{{{").unwrap();
        let mut corrupt = PersistedFolioStore::new(Some(cache_path.clone()));
        assert!(corrupt.get(&newest_sha, 100).is_none());
        corrupt.upsert_and_save(&newest_sha, 42, &BookFolioCache::default());
        let mut recovered = PersistedFolioStore::new(Some(cache_path.clone()));
        assert!(recovered.get(&newest_sha, 42).is_some());

        // 5) Missing parent directory is skipped silently without panicking.
        let missing_parent = tmp.path().join("does-not-exist").join("pdf_folio_cache.json");
        let mut missing_store = PersistedFolioStore::new(Some(missing_parent.clone()));
        missing_store.upsert_and_save(&newest_sha, 42, &BookFolioCache::default());
        assert!(!missing_parent.exists());
    }
}
