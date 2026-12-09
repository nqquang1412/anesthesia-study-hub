use crate::library::tile_cache::{TileCacheKey, TileLruCache};
use crossbeam_channel::{Sender, bounded, unbounded};
use image::ImageEncoder;
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use lru::LruCache;
use pdfium_render::prelude::*;
use serde::Serialize;
use std::collections::HashMap;
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use thiserror::Error;
use uuid::Uuid;

pub const DEFAULT_TILE_CACHE_MAX_BYTES: usize = 96 * 1024 * 1024;
pub const MAX_OPEN_DOCUMENTS: usize = 2;

#[derive(Debug, Error)]
pub enum PdfError {
    #[error("failed to bind PDFium library: {0}")]
    BindingFailed(String),
    #[error("PDF file not found: {0}")]
    FileNotFound(PathBuf),
    #[error("book is not open: {0}")]
    BookNotOpen(Uuid),
    #[error("page index {page_index} out of bounds (page_count={page_count})")]
    PageOutOfBounds { page_index: u32, page_count: u32 },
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
}

#[derive(Debug, Clone, Serialize)]
pub struct PdfCharBox {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct PdfPageTextLayout {
    pub page_index: u32,
    pub width_pt: f32,
    pub height_pt: f32,
    pub spans: Vec<PdfCharBox>,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct PdfMemoryStats {
    pub open_doc_count: usize,
    pub tile_cache_bytes: usize,
    pub tile_cache_entries: usize,
}

struct RawRenderedBitmap {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

enum WorkerCommand {
    OpenBook {
        book_id: Uuid,
        file_path: PathBuf,
        reply: Sender<Result<PdfBookMetadata, PdfError>>,
    },
    CloseBook {
        book_id: Uuid,
        reply: Sender<Result<(), PdfError>>,
    },
    RenderPageRaw {
        book_id: Uuid,
        page_index: u32,
        scale_permille: u32,
        reply: Sender<Result<RawRenderedBitmap, PdfError>>,
    },
    ExtractTextLayout {
        book_id: Uuid,
        page_index: u32,
        reply: Sender<Result<PdfPageTextLayout, PdfError>>,
    },
}

struct CachedBook<'a> {
    doc: PdfDocument<'a>,
}

struct TileCacheState {
    cache: TileLruCache,
    generations: HashMap<Uuid, u64>,
    next_gen: u64,
}

impl TileCacheState {
    fn new(max_bytes: usize) -> Self {
        Self {
            cache: TileLruCache::new(max_bytes),
            generations: HashMap::new(),
            next_gen: 1,
        }
    }

    fn mark_opened(&mut self, book_id: Uuid) {
        self.cache.remove_book(book_id);
        let generation = self.next_gen;
        self.next_gen = self.next_gen.wrapping_add(1).max(1);
        self.generations.insert(book_id, generation);
    }

    fn mark_closed(&mut self, book_id: Uuid) {
        self.generations.remove(&book_id);
        self.cache.remove_book(book_id);
    }
}

pub struct PdfEngine {
    cmd_tx: Option<Sender<WorkerCommand>>,
    worker_handle: Option<JoinHandle<()>>,
    tile_cache: Arc<Mutex<TileCacheState>>,
    open_doc_count: Arc<AtomicUsize>,
}

impl Drop for PdfEngine {
    fn drop(&mut self) {
        self.cmd_tx.take();
        if let Some(handle) = self.worker_handle.take() {
            let _ = handle.join();
        }
    }
}

fn bind_pdfium_library(
    explicit_path: Option<&Path>,
) -> Result<Box<dyn PdfiumLibraryBindings>, PdfError> {
    #[cfg(target_os = "android")]
    {
        let _ = explicit_path;
        Pdfium::bind_to_library("libpdfium.so")
            .map_err(|e| PdfError::BindingFailed(format!("android libpdfium.so: {e}")))
    }

    #[cfg(not(target_os = "android"))]
    {
        if let Some(path) = explicit_path {
            return Pdfium::bind_to_library(path)
                .map_err(|e| PdfError::BindingFailed(format!("{}: {e}", path.display())));
        }

        if let Ok(exe_path) = std::env::current_exe()
            && let Some(exe_dir) = exe_path.parent()
        {
            let beside_exe = exe_dir.join("pdfium.dll");
            if beside_exe.is_file()
                && let Ok(bindings) = Pdfium::bind_to_library(&beside_exe)
            {
                return Ok(bindings);
            }
        }

        Pdfium::bind_to_library(Pdfium::pdfium_platform_library_name_at_path("./"))
            .or_else(|_| Pdfium::bind_to_system_library())
            .map_err(|e| PdfError::BindingFailed(format!("system/local pdfium: {e}")))
    }
}

fn render_raw_page(
    doc: &PdfDocument<'_>,
    page_index: u32,
    scale_permille: u32,
) -> Result<RawRenderedBitmap, PdfError> {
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

    let scale_factor = (scale_permille as f32) / 1000.0;
    let target_px = ((page.width().value * scale_factor * (96.0 / 72.0)).round() as i32)
        .clamp(160, 3200);

    let config = PdfRenderConfig::new().set_target_width(target_px);
    let bitmap = page
        .render_with_config(&config)
        .map_err(|e| PdfError::RenderFailed(format!("render page {page_index}: {e}")))?;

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

fn extract_layout_from_page(
    doc: &PdfDocument<'_>,
    page_index: u32,
) -> Result<PdfPageTextLayout, PdfError> {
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
    let mut prev_h = 0.0f32;

    let flush_word = |spans: &mut Vec<PdfCharBox>,
                      active_text: &mut String,
                      min_x: f32,
                      min_y: f32,
                      max_r: f32,
                      max_b: f32| {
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
            flush_word(&mut spans, &mut active_text, min_x, min_y, max_r, max_b);
            continue;
        };
        if c == '\0' || c.is_whitespace() || c.is_control() {
            flush_word(&mut spans, &mut active_text, min_x, min_y, max_r, max_b);
            continue;
        }

        let bounds = match ch.tight_bounds().or_else(|_| ch.loose_bounds()) {
            Ok(b) => b,
            Err(_) => {
                flush_word(&mut spans, &mut active_text, min_x, min_y, max_r, max_b);
                continue;
            }
        };

        let cx = (bounds.left().value / width_pt).clamp(0.0, 1.0);
        let cy = (1.0 - bounds.top().value / height_pt).clamp(0.0, 1.0);
        let cr = (bounds.right().value / width_pt).clamp(cx, 1.0);
        let cb = (1.0 - bounds.bottom().value / height_pt).clamp(cy, 1.0);
        let ch_w = cr - cx;
        let ch_h = cb - cy;

        if ch_w <= 0.0 || ch_h <= 0.0 {
            continue;
        }

        if active_text.is_empty() {
            active_text.push(c);
            min_x = cx;
            min_y = cy;
            max_r = cr;
            max_b = cb;
            prev_h = ch_h;
        } else {
            let ref_h = prev_h.max(ch_h);
            let same_line = (cy - min_y).abs() <= ref_h * 0.75;
            let small_gap = cx >= min_x - ref_h * 0.25 && (cx - max_r) <= ref_h * 0.45;
            if same_line && small_gap {
                active_text.push(c);
                min_x = min_x.min(cx);
                min_y = min_y.min(cy);
                max_r = max_r.max(cr);
                max_b = max_b.max(cb);
                prev_h = ref_h;
            } else {
                flush_word(&mut spans, &mut active_text, min_x, min_y, max_r, max_b);
                active_text.push(c);
                min_x = cx;
                min_y = cy;
                max_r = cr;
                max_b = cb;
                prev_h = ch_h;
            }
        }
    }

    flush_word(&mut spans, &mut active_text, min_x, min_y, max_r, max_b);

    Ok(PdfPageTextLayout {
        page_index,
        width_pt,
        height_pt,
        spans,
    })
}

fn run_pdfium_worker(
    pdfium_lib_path: Option<PathBuf>,
    cmd_rx: crossbeam_channel::Receiver<WorkerCommand>,
    init_tx: Sender<Result<(), PdfError>>,
    tile_cache: Arc<Mutex<TileCacheState>>,
    open_doc_count: Arc<AtomicUsize>,
) {
    let bindings = match bind_pdfium_library(pdfium_lib_path.as_deref()) {
        Ok(b) => b,
        Err(err) => {
            let _ = init_tx.send(Err(err));
            return;
        }
    };

    let pdfium = Pdfium::new(bindings);
    let _ = init_tx.send(Ok(()));

    let cap = NonZeroUsize::new(MAX_OPEN_DOCUMENTS).expect("MAX_OPEN_DOCUMENTS must be > 0");
    let mut open_docs: LruCache<Uuid, CachedBook<'_>> = LruCache::new(cap);

    while let Ok(cmd) = cmd_rx.recv() {
        match cmd {
            WorkerCommand::OpenBook {
                book_id,
                file_path,
                reply,
            } => {
                if !file_path.is_file() {
                    let _ = reply.send(Err(PdfError::FileNotFound(file_path)));
                    continue;
                }

                let res = match pdfium.load_pdf_from_file(&file_path, None) {
                    Ok(doc) => {
                        let page_count = doc.pages().len() as u32;
                        if page_count == 0 {
                            Err(PdfError::RenderFailed("PDF contains 0 pages".into()))
                        } else {
                            let page_dims = doc.pages().get(0).map(|p| {
                                (p.width().value, p.height().value)
                            });
                            match page_dims {
                                Ok((first_page_width_pt, first_page_height_pt)) => {
                                    if open_docs.contains(&book_id) {
                                        open_docs.pop(&book_id);
                                        if let Ok(mut state) = tile_cache.lock() {
                                            state.mark_closed(book_id);
                                        }
                                    } else if open_docs.len() >= MAX_OPEN_DOCUMENTS
                                        && let Some((evicted_id, _)) = open_docs.pop_lru()
                                        && let Ok(mut state) = tile_cache.lock()
                                    {
                                        state.mark_closed(evicted_id);
                                    }

                                    if let Ok(mut state) = tile_cache.lock() {
                                        state.mark_opened(book_id);
                                    }
                                    open_docs.put(book_id, CachedBook { doc });
                                    open_doc_count.store(open_docs.len(), Ordering::Release);

                                    Ok(PdfBookMetadata {
                                        book_id,
                                        page_count,
                                        first_page_width_pt,
                                        first_page_height_pt,
                                    })
                                }
                                Err(e) => Err(PdfError::RenderFailed(format!(
                                    "inspect page 0 failed: {e}"
                                ))),
                            }
                        }
                    }
                    Err(e) => Err(PdfError::RenderFailed(format!(
                        "load {}: {e}",
                        file_path.display()
                    ))),
                };
                let _ = reply.send(res);
            }
            WorkerCommand::CloseBook { book_id, reply } => {
                open_docs.pop(&book_id);
                if let Ok(mut state) = tile_cache.lock() {
                    state.mark_closed(book_id);
                }
                open_doc_count.store(open_docs.len(), Ordering::Release);
                let _ = reply.send(Ok(()));
            }
            WorkerCommand::RenderPageRaw {
                book_id,
                page_index,
                scale_permille,
                reply,
            } => {
                let res = match open_docs.get(&book_id) {
                    Some(book) => render_raw_page(&book.doc, page_index, scale_permille),
                    None => Err(PdfError::BookNotOpen(book_id)),
                };
                let _ = reply.send(res);
            }
            WorkerCommand::ExtractTextLayout {
                book_id,
                page_index,
                reply,
            } => {
                let res = match open_docs.get(&book_id) {
                    Some(book) => extract_layout_from_page(&book.doc, page_index),
                    None => Err(PdfError::BookNotOpen(book_id)),
                };
                let _ = reply.send(res);
            }
        }
    }
}

impl PdfEngine {
    pub fn new(pdfium_lib_path: Option<PathBuf>, max_cache_bytes: usize) -> Result<Self, PdfError> {
        let (cmd_tx, cmd_rx) = unbounded::<WorkerCommand>();
        let (init_tx, init_rx) = bounded::<Result<(), PdfError>>(1);
        let tile_cache = Arc::new(Mutex::new(TileCacheState::new(max_cache_bytes)));
        let open_doc_count = Arc::new(AtomicUsize::new(0));

        let cache_clone = Arc::clone(&tile_cache);
        let count_clone = Arc::clone(&open_doc_count);

        let worker_handle = std::thread::Builder::new()
            .name("ash-pdfium-worker".into())
            .spawn(move || {
                run_pdfium_worker(pdfium_lib_path, cmd_rx, init_tx, cache_clone, count_clone);
            })
            .map_err(|e| PdfError::BindingFailed(format!("spawn worker thread: {e}")))?;

        match init_rx.recv() {
            Ok(Ok(())) => Ok(Self {
                cmd_tx: Some(cmd_tx),
                worker_handle: Some(worker_handle),
                tile_cache,
                open_doc_count,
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

    fn sender(&self) -> Result<&Sender<WorkerCommand>, PdfError> {
        self.cmd_tx.as_ref().ok_or(PdfError::WorkerClosed)
    }

    pub fn open_book(&self, book_id: Uuid, file_path: PathBuf) -> Result<PdfBookMetadata, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.sender()?
            .send(WorkerCommand::OpenBook {
                book_id,
                file_path,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn close_book(&self, book_id: Uuid) -> Result<(), PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.sender()?
            .send(WorkerCommand::CloseBook {
                book_id,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn render_page_png(
        &self,
        book_id: Uuid,
        page_index: u32,
        scale_permille: u32,
    ) -> Result<Vec<u8>, PdfError> {
        let clamped_scale = scale_permille.clamp(500, 3000);
        let key = TileCacheKey {
            book_id,
            page_index,
            scale_permille: clamped_scale,
        };

        let pre_gen = if let Ok(mut state) = self.tile_cache.lock() {
            if let Some(cached_png) = state.cache.get(&key) {
                return Ok(cached_png);
            }
            state.generations.get(&book_id).copied()
        } else {
            None
        };

        let (reply_tx, reply_rx) = bounded(1);
        self.sender()?
            .send(WorkerCommand::RenderPageRaw {
                book_id,
                page_index,
                scale_permille: clamped_scale,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;

        let raw = reply_rx.recv().map_err(|_| PdfError::WorkerClosed)??;
        let mut png_bytes = Vec::with_capacity((raw.width * raw.height) as usize / 4);
        let encoder = PngEncoder::new_with_quality(
            &mut png_bytes,
            CompressionType::Fast,
            FilterType::Sub,
        );
        encoder
            .write_image(
                &raw.rgba,
                raw.width,
                raw.height,
                image::ExtendedColorType::Rgba8,
            )
            .map_err(|e| PdfError::RenderFailed(format!("png encode failed: {e}")))?;

        if let Some(expected_gen) = pre_gen
            && let Ok(mut state) = self.tile_cache.lock()
            && state.generations.get(&book_id).copied() == Some(expected_gen)
        {
            state.cache.insert(key, png_bytes.clone());
        }

        Ok(png_bytes)
    }

    pub fn extract_page_text_layout(
        &self,
        book_id: Uuid,
        page_index: u32,
    ) -> Result<PdfPageTextLayout, PdfError> {
        let (reply_tx, reply_rx) = bounded(1);
        self.sender()?
            .send(WorkerCommand::ExtractTextLayout {
                book_id,
                page_index,
                reply: reply_tx,
            })
            .map_err(|_| PdfError::WorkerClosed)?;
        reply_rx.recv().map_err(|_| PdfError::WorkerClosed)?
    }

    pub fn memory_stats(&self) -> PdfMemoryStats {
        let (tile_cache_entries, tile_cache_bytes) = self
            .tile_cache
            .lock()
            .map(|state| state.cache.stats())
            .unwrap_or((0, 0));

        PdfMemoryStats {
            open_doc_count: self.open_doc_count.load(Ordering::Acquire),
            tile_cache_bytes,
            tile_cache_entries,
        }
    }
}
