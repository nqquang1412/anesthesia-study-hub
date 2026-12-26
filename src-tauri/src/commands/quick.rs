//! Tra nhanh chỉ đọc. UI chỉ truyền các khóa trong gói, không truyền tệp hay vị trí.
mod file;
#[cfg(test)]
mod tests;

use super::{
    current_epoch_ms,
    spike::{AppState, DbManager},
};
use ash_core::{
    db::Connection,
    library::PdfEngine,
    qbank::has_unexpired_active_exam_readonly,
    resources::quick::{self, Anchor, Edition, Item, Pack, Page},
};
use ash_storage::StorageLayout;
pub(super) use file::VerifiedFiles;
use serde_json::{Value, json};
use std::sync::atomic::Ordering;
use tauri::State;

type Reply<T> = Result<T, String>;

enum Request {
    List,
    Get(String, String),
    Source(String, String, String),
}

#[tauri::command]
pub async fn quick_list(state: State<'_, AppState>) -> Reply<Value> {
    run(state, Request::List).await
}

#[tauri::command]
pub async fn quick_get(
    state: State<'_, AppState>,
    item_id: String,
    revision_id: String,
) -> Reply<Value> {
    run(state, Request::Get(item_id, revision_id)).await
}

#[tauri::command]
pub async fn quick_source(
    state: State<'_, AppState>,
    item_id: String,
    revision_id: String,
    anchor_id: String,
) -> Reply<Value> {
    run(state, Request::Source(item_id, revision_id, anchor_id)).await
}

async fn run(state: State<'_, AppState>, request: Request) -> Reply<Value> {
    let db = state.db_manager.clone();
    let snapshot = Snapshot::new(&db);
    let engine = state.pdf_engine.clone();
    let layout = state.storage_layout.clone();
    let result = tokio::task::spawn_blocking(move || {
        execute(&db, snapshot, &layout, &engine, quick::embedded(), request)
    }).await.map_err(unavailable)??;
    snapshot.fresh(&state.db_manager)?;
    Ok(result)
}

fn unavailable<T>(_: T) -> String {
    "quick_unavailable".into()
}

#[derive(Clone, Copy)]
struct Snapshot {
    epoch: u64,
    generation: u64,
}

impl Snapshot {
    fn new(db: &DbManager) -> Self {
        Self {
            epoch: db.image_epoch.load(Ordering::Acquire),
            generation: db.store_generation(),
        }
    }

    fn fresh(self, db: &DbManager) -> Reply<()> {
        if self.epoch != db.image_epoch.load(Ordering::Acquire)
            || self.generation != db.store_generation()
        {
            return Err("stale".into());
        }
        Ok(())
    }

    fn read<T>(self, db: &DbManager, op: impl FnOnce(&Connection) -> Reply<T>) -> Reply<T> {
        db.with_practice_readonly(|c, practice| {
            self.fresh(db)?;
            let now = current_epoch_ms().map_err(unavailable)?;
            if practice.has_unexpired_exam_readonly(now)
                || has_unexpired_active_exam_readonly(c, now).map_err(unavailable)?
            {
                return Err("exam_active".into());
            }
            let active: bool = c.query_row(
                "SELECT EXISTS(SELECT 1 FROM osce_runs WHERE status='open' AND paused=0)",
                [], |row| row.get(0),
            ).map_err(unavailable)?;
            if active {
                return Err("osce_active".into());
            }
            let result = op(c)?;
            self.fresh(db)?;
            Ok(result)
        }).map_err(|e| match e.as_str() {
            "stale" | "exam_active" | "osce_active" | "not_found" | "storage_busy" => e,
            _ => unavailable(e),
        })
    }
}

fn item<'a>(pack: &'a Pack, id: &str, rev: &str) -> Reply<&'a Item> {
    pack.items.iter().find(|i| i.item_id == id && i.revision_id == rev)
        .ok_or_else(|| "not_found".into())
}

fn execute(
    db: &DbManager,
    snapshot: Snapshot,
    layout: &StorageLayout,
    engine: &PdfEngine,
    pack: &Pack,
    request: Request,
) -> Reply<Value> {
    let _lease = db.activity_gate.try_acquire_pdf_open()?;
    match request {
        Request::List => snapshot.read(db, |c| {
            let items = pack.items.iter().map(|i| i.summary(c))
                .collect::<Result<Vec<_>, _>>().map_err(unavailable)?;
            Ok(json!({ "items": items, "skipped": pack.skipped }))
        }),
        Request::Get(id, rev) => snapshot.read(db, |c| {
            item(pack, &id, &rev)?.detail(c).map_err(unavailable)
        }),
        Request::Source(id, rev, key) => {
            let (anchor, books) = snapshot.read(db, |c| {
                let anchor = item(pack, &id, &rev)?.payload.anchors.iter()
                    .find(|a| a.anchor_id == key).ok_or("not_found")?;
                Ok((anchor, catalog(c)?))
            })?;
            let editions = pack.editions.as_deref().unwrap_or_default();
            let checked = inspect(db, snapshot, layout, engine, editions, anchor, &books);
            publish(db, snapshot, layout, checked)
        }
    }
}

#[derive(PartialEq, Eq)]
struct Book {
    id: String,
    rel: String,
    sha: String,
    count: u32,
    title: String,
    aliases: Vec<String>,
}

fn catalog(c: &Connection) -> Reply<Vec<Book>> {
    let mut stmt = c.prepare_cached(
        "SELECT id,file_rel_path,file_sha256,page_count,title,citation_aliases_json
         FROM library_books ORDER BY id",
    ).map_err(unavailable)?;
    stmt.query_map([], |r| Ok(Book {
        id: r.get(0)?,
        rel: r.get(1)?,
        sha: r.get(2)?,
        count: r.get(3)?,
        title: r.get(4)?,
        aliases: serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or_default(),
    })).map_err(unavailable)?.collect::<Result<_, _>>().map_err(unavailable)
}

fn similar(book: &Book, edition: &Edition) -> bool {
    book.count == edition.page_count
        || std::iter::once(&book.title).chain(&book.aliases).any(|title| {
            std::iter::once(&edition.title).chain(&edition.aliases)
                .any(|name| name.trim().to_lowercase() == title.trim().to_lowercase())
        })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
enum Failure {
    NotInLibrary,
    DifferentEdition,
    MissingFile,
    InvalidFile,
    DigestMismatch,
    InvalidPdf,
    PageCountMismatch,
    InvalidPage,
    Changed,
}

struct Target<'a> {
    book: &'a Book,
    file: file::CheckedFile,
    pages: Vec<(&'a Page, u32)>,
}

struct Checked<'a> {
    edition: &'a Edition,
    target: Result<Target<'a>, Failure>,
}

fn inspect<'a>(
    db: &DbManager,
    snapshot: Snapshot,
    layout: &StorageLayout,
    engine: &PdfEngine,
    editions: &'a [Edition],
    anchor: &'a Anchor,
    books: &'a [Book],
) -> Vec<Checked<'a>> {
    let mut results = Vec::new();
    for edition in editions.iter().filter(|e| e.source_id == anchor.source_id) {
        let pages: Vec<_> = anchor.pages.iter()
            .filter(|p| p.edition_id == edition.edition_id).collect();
        if pages.is_empty() {
            continue;
        }
        let mut candidates = books.iter().filter(|b| b.sha == edition.file_sha256).peekable();
        if candidates.peek().is_none() {
            // Một bản cùng đầu sách nhưng không có ánh xạ trên dòng này chỉ để tự tìm.
            let status = if books.iter().any(|b| {
                similar(b, edition) || editions.iter().any(|e| {
                    e.source_id == anchor.source_id && e.file_sha256 == b.sha
                })
            }) {
                Failure::DifferentEdition
            } else {
                Failure::NotInLibrary
            };
            results.push(Checked { edition, target: Err(status) });
        }
        for book in candidates {
            let target = if book.count != edition.page_count {
                Err(Failure::PageCountMismatch)
            } else if pages.iter().any(|p| !(1..=book.count).contains(&p.pdf_page)) {
                Err(Failure::InvalidPage)
            } else {
                let pages: Vec<_> = pages.iter().map(|&p| (p, p.pdf_page - 1)).collect();
                let indices = pages.iter().map(|&(_, index)| index).collect();
                db.quick_files.check(layout, engine, snapshot.generation, book, indices)
                    .map(|file| Target { book, file, pages })
            };
            results.push(Checked { edition, target });
        }
    }
    results
}

fn page_details((page, index): (&Page, u32)) -> Value {
    let rects: Vec<_> = page.rects.iter().map(|[x, y, w, h]| {
        json!({ "x": x, "y": y, "w": w, "h": h })
    }).collect();
    json!({
        "pdfPage": page.pdf_page, "pageIndex": index,
        "printedLabel": page.printed_label,
        "translationNote": page.translation_note, "rects": rects,
    })
}

fn publish(
    db: &DbManager,
    snapshot: Snapshot,
    layout: &StorageLayout,
    checked: Vec<Checked<'_>>,
) -> Reply<Value> {
    // Trong lúc băm có thể đổi sách, đổi kho, vào Exam hoặc bắt đầu luyện trạm.
    snapshot.read(db, |c| {
        let current = catalog(c)?;
        let mut results = Vec::new();
        for Checked { edition, target } in checked {
            let mut row = json!({
                "editionId": edition.edition_id, "title": edition.title,
                "edition": edition.edition, "language": edition.language,
            });
            match target {
                Err(status) => row["status"] = json!(status),
                Ok(Target { book, file, pages })
                    if current.contains(book) && file.still_current(layout, book) =>
                {
                    row["status"] = json!("verified");
                    row["bookId"] = json!(book.id);
                    row["fileSha256"] = json!(book.sha);
                    row["pageCount"] = json!(book.count);
                    row["pages"] = Value::Array(pages.into_iter().map(page_details).collect());
                }
                Ok(_) => row["status"] = json!(Failure::Changed),
            }
            results.push(row);
        }
        Ok(json!({
            "storeGeneration": snapshot.generation,
            "status": if results.is_empty() { "citationOnly" } else { "editions" },
            "results": results,
        }))
    })
}
