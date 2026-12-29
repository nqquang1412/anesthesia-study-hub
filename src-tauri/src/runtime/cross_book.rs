//! Dịch vụ chỉ mục nền và truy vấn toàn văn xuyên sách PDF dùng chung ở tầng `runtime/`.

use crate::runtime::{current_epoch_ms, state::DbManager};
use ash_core::{
    db::Connection,
    library::{
        NormalizedRect, PdfEngine, PdfError,
        cross_book::{self as index, Cursor, Page, Phrase, Source},
        pdf_engine::CrossBookPage,
    },
};
use ash_storage::StorageLayout;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::{Duration, SystemTime},
};
use uuid::Uuid;

#[cfg(test)]
#[path = "cross_book_tests.rs"]
mod tests;

type Reply<T> = Result<T, String>;

pub(crate) fn cache_error(_: impl std::fmt::Display) -> String {
    "cache_unavailable".into()
}

#[derive(Clone, PartialEq, Eq)]
struct File {
    source: Source,
    path: PathBuf,
    stamp: Option<(u64, SystemTime)>,
}

fn catalog(db: &DbManager, layout: &StorageLayout) -> Reply<(u64, Vec<File>)> {
    let (store_gen, rows) = db.with_practice(|conn, practice| {
        let now = current_epoch_ms()?;
        if practice.has_unexpired_exam_readonly(now)
            || ash_core::qbank::has_unexpired_active_exam_readonly(conn, now)
                .map_err(cache_error)?
        {
            return Err("exam_active".into());
        }
        let store_gen = db.store_generation();
        let mut stmt = conn
            .prepare_cached(
                "SELECT id,file_sha256,page_count,file_rel_path FROM library_books ORDER BY id",
            )
            .map_err(cache_error)?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    Source {
                        id: r.get(0)?,
                        hash: r.get(1)?,
                        pages: r.get(2)?,
                    },
                    r.get::<_, String>(3)?,
                ))
            })
            .map_err(cache_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(cache_error)?;
        Ok((store_gen, rows))
    })?;
    let files = rows
        .into_iter()
        .map(|(source, rel)| {
            let path = ash_storage::validate_safe_rel_path(&rel)
                .map(|p| layout.root.join(p))
                .unwrap_or_default();
            let stamp = if path.parent() == Some(layout.library_books_dir.as_path())
                && Uuid::parse_str(&source.id).is_ok()
            {
                fs::symlink_metadata(&path)
                    .ok()
                    .filter(|m| m.is_file() && !crate::is_symlink_or_reparse(m))
                    .and_then(|m| Some((m.len(), m.modified().ok()?)))
            } else {
                None
            };
            File {
                source,
                path,
                stamp,
            }
        })
        .collect();
    Ok((store_gen, files))
}

fn matches_hash(f: &File) -> bool {
    if f.stamp.is_none() {
        return false;
    }
    let Ok(mut input) = fs::File::open(&f.path) else {
        return false;
    };
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 128 * 1024];
    loop {
        match std::io::Read::read(&mut input, &mut buf) {
            Ok(0) => break,
            Ok(n) => hash.update(&buf[..n]),
            Err(_) => return false,
        }
    }
    f.source.hash.len() == 64
        && f.source.hash.is_ascii()
        && hash
            .finalize()
            .iter()
            .enumerate()
            .all(|(i, byte)| u8::from_str_radix(&f.source.hash[2 * i..2 * i + 2], 16) == Ok(*byte))
}

pub(crate) struct Store {
    files: Vec<File>,
    valid: Vec<Source>,
    store_generation: u64,
    generation: String,
    blocked: Mutex<Vec<String>>,
    writer: Mutex<Connection>,
    reader: Mutex<Connection>,
}

#[derive(Default)]
pub struct Service {
    store: RwLock<Option<Store>>,
    pending_changes: AtomicUsize,
    paused: AtomicBool,
    failed: AtomicBool,
    retry: Mutex<Vec<String>>,
}

impl Service {
    pub(crate) fn changing(&self) -> Reply<impl Drop + '_> {
        // Invalidate existing readers before waiting for PDFium. Once the write
        // lock is held, no reader can use the old generation.
        self.pending_changes.fetch_add(1, Ordering::AcqRel);
        let locked = self.store.write();
        self.pending_changes.fetch_sub(1, Ordering::AcqRel);
        let mut guard = locked.map_err(cache_error)?;
        *guard = None;
        self.failed.store(false, Ordering::Release);
        Ok(guard)
    }

    pub(crate) fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::Release);
    }

    pub(crate) fn retry_index(
        &self,
        db: &DbManager,
        layout: &StorageLayout,
        book_id: Option<String>,
    ) -> Reply<()> {
        let (_gen, files) = catalog(db, layout)?;
        let _guard = self.changing()?;
        *self.retry.lock().map_err(cache_error)? = files
            .into_iter()
            .map(|f| f.source.id)
            .filter(|id| book_id.as_ref().is_none_or(|b| id == b))
            .collect();
        catalog(db, layout)?;
        Ok(())
    }

    pub(crate) fn guarded_blocking<T>(
        &self,
        db: &DbManager,
        layout: &StorageLayout,
        engine: &PdfEngine,
        op: impl FnOnce(&Store, &PdfEngine) -> Reply<T>,
    ) -> Reply<T> {
        let (store_gen, files) = catalog(db, layout)?;
        self.ready(|s| {
            if store_gen != s.store_generation || files != s.files {
                return Err("preparing".into());
            }
            let result = op(s, engine)?;
            let (after_gen, after_files) = catalog(db, layout)?;
            if after_gen != s.store_generation || after_files != s.files {
                return Err("stale".into());
            }
            Ok(result)
        })
    }

    fn check_pending(&self) -> Reply<()> {
        if self.pending_changes.load(Ordering::Acquire) != 0 {
            return Err("stale".into());
        }
        Ok(())
    }

    fn ready<T>(&self, f: impl FnOnce(&Store) -> Reply<T>) -> Reply<T> {
        self.check_pending()?;
        if self.failed.load(Ordering::Acquire) {
            return Err("cache_unavailable".into());
        }
        let guard = self.store.read().map_err(cache_error)?;
        let value = f(guard.as_ref().ok_or("preparing")?)?;
        self.check_pending()?;
        Ok(value)
    }

    fn refresh(
        &self,
        db: &DbManager,
        layout: &StorageLayout,
        store_generation: u64,
        files: &[File],
    ) -> Reply<()> {
        let (old, known) = {
            let guard = self.store.read().map_err(cache_error)?;
            if let Some(s) = guard.as_ref() {
                if s.store_generation == store_generation && s.files == files {
                    return Ok(());
                }
                (s.files.clone(), s.valid.clone())
            } else {
                (vec![], vec![])
            }
        };
        let valid = files
            .iter()
            .filter(|f| {
                if old.contains(f) {
                    known.contains(&f.source)
                } else {
                    matches_hash(f)
                }
            })
            .map(|f| f.source.clone())
            .collect::<Vec<_>>();
        let mut guard = self.store.write().map_err(cache_error)?;
        let (recheck_gen, recheck_files) = catalog(db, layout)?;
        if recheck_gen != store_generation || recheck_files != files {
            return Err("stale".into());
        }
        *guard = None;
        let path = layout.db_dir.join(index::CACHE_FILE);
        let mut writer = open_cache(&path)?;
        index::reconcile(&mut writer, &valid).map_err(cache_error)?;
        let reader = index::reader(&path).map_err(cache_error)?;
        *guard = Some(Store {
            files: files.to_vec(),
            valid,
            store_generation,
            generation: Uuid::new_v4().to_string(),
            blocked: Mutex::new(vec![]),
            writer: Mutex::new(writer),
            reader: Mutex::new(reader),
        });
        Ok(())
    }
}

fn open_cache(path: &Path) -> Reply<Connection> {
    let files = ["", "-wal", "-shm", "-journal"]
        .map(|suffix| path.with_file_name(format!("{}{suffix}", index::CACHE_FILE)));
    for file in &files {
        match fs::symlink_metadata(file) {
            Ok(md) if !md.is_file() || crate::is_symlink_or_reparse(&md) => {
                return Err("cache_unavailable".into());
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(cache_error(e)),
            _ => {}
        }
    }
    match index::writer(path) {
        Ok(c) => Ok(c),
        Err(e) if index::rebuildable(&e) => {
            for p in files {
                if p.exists() {
                    fs::remove_file(p).map_err(cache_error)?;
                }
            }
            index::writer(path).map_err(cache_error)
        }
        Err(e) => Err(cache_error(e)),
    }
}

pub(crate) fn start(db: Arc<DbManager>, layout: StorageLayout, engine: Arc<PdfEngine>) {
    let mut turn = 0usize;
    while Arc::strong_count(&db) > 1 {
        let svc = &db.cross_book;
        let result = if !db.is_ready()
            || svc.failed.load(Ordering::Acquire)
            || svc.paused.load(Ordering::Acquire)
        {
            Ok(false)
        } else {
            step(&db, &layout, &engine, &mut turn)
        };
        if matches!(&result, Err(e) if e == "cache_unavailable") {
            svc.failed.store(true, Ordering::Release);
        }
        std::thread::sleep(Duration::from_millis(if matches!(result, Ok(true)) {
            12
        } else {
            1200
        }));
    }
}

fn step(
    db: &DbManager,
    layout: &StorageLayout,
    engine: &PdfEngine,
    turn: &mut usize,
) -> Reply<bool> {
    let (store_gen, files) = catalog(db, layout)?;
    let svc = &db.cross_book;
    svc.refresh(db, layout, store_gen, &files)?;
    svc.ready(|s| {
        let mut w = s.writer.lock().map_err(cache_error)?;
        for _ in 0..s.valid.len() {
            let source = &s.valid[*turn % s.valid.len()];
            *turn = turn.wrapping_add(1);
            if s.blocked.lock().map_err(cache_error)?.contains(&source.id) {
                continue;
            }
            let f = s
                .files
                .iter()
                .find(|f| &f.source == source)
                .ok_or("stale")?;
            let mut retry = svc.retry.lock().map_err(cache_error)?;
            let retrying = retry.contains(&source.id);
            let Some(start) = index::next(&w, source, retrying).map_err(cache_error)? else {
                retry.retain(|x| x != &source.id);
                continue;
            };
            drop(retry);
            let id = Uuid::parse_str(&source.id).map_err(cache_error)?;
            let mut batch = Vec::new();
            let mut bytes = 0;
            for i in start..source.pages.min(start + 16) {
                if svc.paused.load(Ordering::Acquire) || svc.check_pending().is_err() {
                    break;
                }
                let page = match engine.cross_book_page_verified(
                    id,
                    f.path.clone(),
                    s.store_generation,
                    f.source.hash.clone(),
                    i,
                    None,
                ) {
                    Ok(CrossBookPage::Text(t, label)) => {
                        bytes += t.len();
                        Page {
                            index: i,
                            label,
                            text: Some(t),
                        }
                    }
                    Ok(_) => break,
                    Err(PdfError::FileNotFound(_) | PdfError::DigestMismatch) => {
                        s.blocked
                            .lock()
                            .map_err(cache_error)?
                            .push(source.id.clone());
                        break;
                    }
                    Err(_) => Page {
                        index: i,
                        label: None,
                        text: None,
                    },
                };
                batch.push(page);
                if retrying || bytes >= 1024 * 1024 {
                    break;
                }
            }
            engine.release_temporary();
            svc.check_pending()?;
            if batch.is_empty() {
                continue;
            }
            let (after_gen, after_files) = catalog(db, layout)?;
            if after_gen != s.store_generation || after_files != s.files {
                return Err("stale".into());
            }
            if retrying && batch[0].text.is_none() {
                svc.retry
                    .lock()
                    .map_err(cache_error)?
                    .retain(|x| x != &source.id);
            }
            index::commit_pages(&mut w, source, &batch).map_err(cache_error)?;
            return Ok(true);
        }
        Ok(false)
    })
}

pub(crate) struct StatusSnapshot {
    pub(crate) generation: String,
    pub(crate) books: Vec<index::Progress>,
    pub(crate) blocked: Vec<String>,
    pub(crate) missing: Vec<String>,
}

pub(crate) fn status(s: &Store) -> Reply<StatusSnapshot> {
    let r = s.reader.lock().map_err(cache_error)?;
    Ok(StatusSnapshot {
        generation: s.generation.clone(),
        books: index::progress(&r).map_err(cache_error)?,
        blocked: s.blocked.lock().map_err(cache_error)?.clone(),
        missing: s
            .files
            .iter()
            .filter(|f| !s.valid.contains(&f.source))
            .map(|f| f.source.id.clone())
            .collect(),
    })
}

pub(crate) struct SearchPagesResult {
    pub(crate) generation: String,
    pub(crate) partial: bool,
    pub(crate) results: index::Results,
}

pub(crate) fn search_pages(
    s: &Store,
    query: &str,
    book_id: Option<&str>,
    cursor: Option<Cursor>,
) -> Reply<SearchPagesResult> {
    let phrase = Phrase::parse(query)?;
    let mut r = s.reader.lock().map_err(cache_error)?;
    let results = index::search(&mut r, &phrase, book_id, cursor).map_err(cache_error)?;
    let partial = s.valid.len() != s.files.len()
        || r.query_row(
            "SELECT EXISTS(SELECT 1 FROM index_books WHERE indexed_page_count<pages)
             OR EXISTS(SELECT 1 FROM index_pages WHERE state='error')",
            [],
            |r| r.get::<_, bool>(0),
        )
        .map_err(cache_error)?;
    Ok(SearchPagesResult {
        results,
        generation: s.generation.clone(),
        partial,
    })
}

pub(crate) struct HitTarget {
    pub(crate) generation: String,
    pub(crate) book_id: String,
    pub(crate) version: String,
    pub(crate) page_index: u32,
    pub(crate) query: String,
}

pub(crate) fn resolve_hit(
    s: &Store,
    engine: &PdfEngine,
    target: &HitTarget,
    render: bool,
) -> Reply<(Vec<NormalizedRect>, Vec<u8>)> {
    let phrase = Phrase::parse(&target.query)?;
    let file = s
        .files
        .iter()
        .find(|f| {
            f.source.id == target.book_id
                && f.source.hash == target.version
                && target.page_index < f.source.pages
                && s.valid.contains(&f.source)
        })
        .ok_or("stale")?;
    if target.generation != s.generation {
        return Err("stale".into());
    }
    let id = Uuid::parse_str(&target.book_id).map_err(cache_error)?;
    let (rects, png) = match engine.cross_book_page_verified(
        id,
        file.path.clone(),
        s.store_generation,
        file.source.hash.clone(),
        target.page_index,
        Some(render),
    ) {
        Ok(CrossBookPage::Preview(layout, png)) => (phrase.rects(&layout), png),
        Err(PdfError::DigestMismatch) => return Err("book_pdf_mismatch".into()),
        _ if !render => (vec![], vec![]),
        _ => return Err("preview_failed".into()),
    };
    Ok((rects, png))
}
