//! Tra nhanh chỉ đọc. UI chọn khóa trong gói và bản đã khớp, không truyền tệp hay vị trí.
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
    Source(String, String, String, Option<Preview>),
}

#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preview {
    edition_id: Option<String>,
    book_id: Option<String>,
    current_book_id: Option<String>,
    current_handle_id: Option<uuid::Uuid>,
    current_generation: Option<u64>,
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
    preview: Option<Preview>,
) -> Reply<Value> {
    run(state, Request::Source(item_id, revision_id, anchor_id, preview)).await
}

async fn run(state: State<'_, AppState>, request: Request) -> Reply<Value> {
    let db = state.db_manager.clone();
    let snapshot = Snapshot::for_request(&db, &request);
    let engine = state.pdf_engine.clone();
    let layout = state.storage_layout.clone();
    let result = tokio::task::spawn_blocking(move || {
        execute(&db, snapshot, &layout, &engine, quick::embedded(), request)
    }).await.map_err(unavailable)??;
    if let Err(err) = snapshot.fresh(&state.db_manager) {
        if let Some(id) = result["preview"]["handleId"].as_str()
            .and_then(|s| uuid::Uuid::parse_str(s).ok())
        {
            let engine = state.pdf_engine.clone();
            let _ = tokio::task::spawn_blocking(move || engine.close_book(id)).await;
        }
        return Err(err);
    }
    Ok(result)
}

fn unavailable<T>(_: T) -> String {
    "quick_unavailable".into()
}

#[derive(Clone, Copy)]
struct Snapshot {
    preview: Option<u64>,
    epoch: u64,
    generation: u64,
}

impl Snapshot {
    fn new(db: &DbManager) -> Self {
        Self {
            preview: None,
            epoch: db.image_epoch.load(Ordering::Acquire),
            generation: db.store_generation(),
        }
    }

    fn for_request(db: &DbManager, request: &Request) -> Self {
        let mut snapshot = Self::new(db);
        if matches!(request, Request::Source(_, _, _, Some(_))) {
            snapshot.preview = Some(db.quick_files.preview_seq.fetch_add(1, Ordering::AcqRel) + 1);
        }
        snapshot
    }

    fn current_preview(self, files: &VerifiedFiles) -> bool {
        self.preview.is_none_or(|seq| files.preview_seq.load(Ordering::Acquire) == seq)
    }

    fn fresh(self, db: &DbManager) -> Reply<()> {
        if !self.current_preview(&db.quick_files)
            || self.epoch != db.image_epoch.load(Ordering::Acquire)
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
            let mut catalog = json!({ "items": items, "skipped": pack.skipped });
            // Giữ lối tiếp tục mà không cần tải cả danh mục trạm khi vào Tra nhanh.
            if !items.is_empty() {
                let paused: Option<String> = c.query_row(
                    "SELECT max(id) FROM osce_runs WHERE status='open' AND paused=1",
                    [], |row| row.get(0),
                ).map_err(unavailable)?;
                if let Some(id) = paused {
                    catalog["pausedRun"] = json!(id);
                }
            }
            Ok(catalog)
        }),
        Request::Get(id, rev) => snapshot.read(db, |c| {
            let item = item(pack, &id, &rev)?;
            let mut detail = item.detail(c).map_err(unavailable)?;
            // Nhãn in từ gói đã duyệt vẫn đọc được khi không có sách. Chỉ quick_source
            // được cấp bookId, chỉ số trang và khung sau khi kiểm tệp của kho hiện tại.
            let editions = pack.editions.as_deref().unwrap_or_default();
            for (i, anchor) in item.payload.anchors.iter().enumerate() {
                let labels = anchor.pages.iter().filter_map(|page| {
                    let edition = editions.iter().find(|e| e.edition_id == page.edition_id
                        && e.source_id == anchor.source_id && (1..=e.page_count).contains(&page.pdf_page))?;
                    Some(json!({
                        "editionId": edition.edition_id, "edition": edition.edition,
                        "language": edition.language, "number": page.pdf_page,
                    }))
                }).collect();
                detail["anchors"][i]["labels"] = Value::Array(labels);
            }
            Ok(detail)
        }),
        Request::Source(id, rev, key, preview) => {
            let (anchor, mut books) = snapshot.read(db, |c| {
                let anchor = item(pack, &id, &rev)?.payload.anchors.iter()
                    .find(|a| a.anchor_id == key).ok_or("not_found")?;
                Ok((anchor, catalog(c)?))
            })?;
            let mut editions = pack.editions.as_deref().unwrap_or_default();
            // Khi chọn một bản cụ thể, không đợi đọc các bản khác của cùng nguồn.
            if let Some(ref choice) = preview {
                if let Some(ref edition_id) = choice.edition_id {
                    let edition = editions.iter().find(|e| e.edition_id == *edition_id)
                        .ok_or("not_found")?;
                    editions = std::slice::from_ref(edition);
                }
                if let Some(ref book_id) = choice.book_id {
                    books.retain(|book| book.id == *book_id);
                }
            }
            let mut checked = inspect(db, snapshot, layout, engine, editions, anchor, &books);
            let Some(preview) = preview else {
                return publish(db, snapshot, layout, checked);
            };
            snapshot.fresh(db)?;
            let opened = preview.open(engine, snapshot, &mut checked)?;
            finish_preview(engine, opened, publish(db, snapshot, layout, checked))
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

#[derive(Debug, serde::Serialize)]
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
                db.quick_files.check(layout, engine, snapshot, book, indices)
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

struct Opened {
    index: usize,
    handle: uuid::Uuid,
    metadata: Value,
}

// Chỉ bàn giao quyền đóng cho giao diện sau khi hậu kiểm lại cả kho lẫn tệp.
fn finish_preview(
    engine: &PdfEngine,
    opened: Option<Opened>,
    mut result: Reply<Value>,
) -> Reply<Value> {
    if let Some(opened) = opened {
        match &mut result {
            Ok(value) if value["results"][opened.index]["status"] == "verified" => {
                value["preview"] = opened.metadata;
            }
            _ => { let _ = engine.close_book(opened.handle); }
        }
    }
    result
}

impl Preview {
    // Không chọn ngầm khi có nhiều bản hoặc nhiều trang. UI sẽ gửi lại khóa bản đã chọn.
    fn open(
        &self,
        engine: &PdfEngine,
        snapshot: Snapshot,
        checked: &mut [Checked<'_>],
    ) -> Reply<Option<Opened>> {
        use std::io::Seek;
        let mut options = checked.iter_mut().enumerate().filter_map(|(idx, row)| {
            row.target.as_mut().ok().map(|target| (idx, target))
        });
        let Some((idx, target)) = options.next() else { return Ok(None) };
        if options.next().is_some()
            || (target.pages.len() != 1 && self.book_id.is_none() && self.edition_id.is_none())
        {
            return Ok(None);
        }
        let book = target.book;
        if self.current_book_id.as_ref() == Some(&book.id)
            && self.current_generation == Some(snapshot.generation)
            && let Some(handle) = self.current_handle_id
            && engine.has_verified_book(handle, snapshot.generation, &book.sha).map_err(unavailable)?
        {
            return Ok(None);
        }
        // InspectPages và bản sao handle dùng chung con trỏ đọc. Chỉ tua lại sau khi
        // InspectPages kết thúc. UUID tạm tách hẳn vòng đời này khỏi Thư viện.
        let mut file = target.file.reader.take().ok_or("quick_unavailable")?;
        file.rewind().map_err(unavailable)?;
        let id = uuid::Uuid::new_v4();
        let meta = engine.open_book_verified(id, file, snapshot.generation, book.sha.clone())
            .map_err(unavailable)?;
        if meta.page_count != book.count {
            let _ = engine.close_book(id);
            return Err("quick_unavailable".into());
        }
        let metadata = json!({
            "handleId": id, "bookId": book.id, "storeGeneration": snapshot.generation,
            "fileSha256": book.sha, "pageCount": meta.page_count,
            "firstPageWidthPt": meta.first_page_width_pt,
            "firstPageHeightPt": meta.first_page_height_pt,
        });
        Ok(Some(Opened { index: idx, handle: id, metadata }))
    }
}
