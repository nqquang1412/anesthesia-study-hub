use super::*;
use crate::commands::study;
use crate::test_support::{TestEngineGuard, acquire_test_pdf_engine};
use ash_core::{db::sha256_hex_bytes, knowledge::KnowledgeIndex, library::import_pdf_book_from_path};
use std::{fs, io::Write, path::PathBuf, sync::RwLock, time::Instant};

const ID: &str = "quick-flow";
const REV: &str = "00000000-0000-4000-8000-000000000004";

fn source() -> Request {
    Request::Source(ID.into(), REV.into(), "a1".into(), None)
}

// PDF tổng hợp bốn trang trắng, phần đệm tùy chọn nằm trước bảng xref.
fn pdf(label: &str, padding: usize) -> Vec<u8> {
    let mut bytes = format!("%PDF-1.4\n% {label}\n").into_bytes();
    let mut offsets = Vec::new();
    for (i, obj) in [
        "/Type /Catalog /Pages 2 0 R",
        "/Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R] /Count 4 /MediaBox [0 0 612 792]",
        "/Type /Page /Parent 2 0 R",
        "/Type /Page /Parent 2 0 R",
        "/Type /Page /Parent 2 0 R",
        "/Type /Page /Parent 2 0 R",
    ].iter().enumerate() {
        offsets.push(bytes.len());
        writeln!(bytes, "{} 0 obj\n<< {obj} >>\nendobj", i + 1).unwrap();
    }
    bytes.resize(bytes.len() + padding, b' ');
    let xref = bytes.len();
    writeln!(bytes, "xref\n0 7\n0000000000 65535 f ").unwrap();
    for offset in offsets {
        writeln!(bytes, "{offset:010} 00000 n ").unwrap();
    }
    writeln!(bytes, "trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF").unwrap();
    bytes
}

fn fixture() -> Pack {
    let item = serde_json::from_str(include_str!(
        "../../../../crates/ash-core/src/resources/quick/tests/flow.json"
    )).unwrap();
    let catalog: Value = serde_json::from_str(include_str!(
        "../../../../crates/ash-core/src/resources/quick/tests/editions.json"
    )).unwrap();
    let mut editions: Vec<Edition> = serde_json::from_value(catalog["editions"].clone()).unwrap();
    editions.retain(|e| e.source_id == "a");
    for e in &mut editions {
        e.page_count = 4;
        e.file_sha256 = sha256_hex_bytes(&pdf(&e.language, 0));
    }
    Pack { items: vec![item], editions: Some(editions), skipped: 0 }
}

struct TestStore {
    db: DbManager,
    layout: StorageLayout,
    guard: TestEngineGuard,
    root: tempfile::TempDir,
}

impl TestStore {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let layout = ash_storage::resolve_android_data_root(root.path()).unwrap();
        let db = DbManager::open(&layout.db_dir.join("qa.sqlite"), &layout.backups_dir).unwrap();
        Self { db, layout, guard: acquire_test_pdf_engine(), root }
    }

    fn call(&self, pack: &Pack, request: Request) -> Reply<Value> {
        execute(&self.db, Snapshot::for_request(&self.db, &request), &self.layout, &self.guard.engine, pack, request)
    }

    fn import(&self, bytes: &[u8]) -> (String, PathBuf) {
        let path = self.root.path().join("QA a.pdf");
        fs::write(&path, bytes).unwrap();
        let book = self.db.with_conn_mut(|c| {
            import_pdf_book_from_path(c, &self.layout, &self.guard.engine, &path, 1000)
                .map_err(unavailable)
        }).unwrap().book;
        (book.id, self.layout.root.join(book.file_rel_path))
    }

    fn sql(&self, sql: &str) {
        self.db.with_conn(|c| c.execute_batch(sql).map_err(unavailable)).unwrap();
    }

    fn reads(&self) -> usize {
        self.db.quick_files.reads.load(Ordering::Relaxed)
    }

    fn interrupted(&self, pack: &Pack, change: impl FnOnce()) -> Reply<Value> {
        let snapshot = Snapshot::new(&self.db);
        let books = snapshot.read(&self.db, catalog)?;
        let checked = inspect(
            &self.db, snapshot, &self.layout, &self.guard.engine,
            pack.editions.as_deref().unwrap(), &pack.items[0].payload.anchors[0], &books,
        );
        assert!(checked[0].target.is_ok());
        change();
        publish(&self.db, snapshot, &self.layout, checked)
    }
}

fn assert_no_target(row: &Value, status: &str) {
    assert_eq!(row["status"], status);
    for field in ["bookId", "fileSha256", "pages", "pdfPage", "pageIndex", "rects", "fileRelPath"] {
        assert!(row.get(field).is_none(), "{field}");
    }
}

#[test]
fn empty_pack_and_read_only_catalog_do_not_expose_unchecked_pages() {
    let store = TestStore::new();
    let pack = fixture();
    let empty = Pack {
        editions: None,
        items: Vec::new(),
        skipped: 0,
    };
    store.sql("PRAGMA query_only=ON");
    assert_eq!(store.call(&empty, Request::List).unwrap(), json!({"items":[],"skipped":0}));
    let embedded_list = store.call(quick::embedded(), Request::List).unwrap();
    assert_eq!(embedded_list["skipped"], 0);
    assert!(!embedded_list["items"].as_array().unwrap().is_empty());
    assert_eq!(store.call(quick::embedded(), source()).unwrap_err(), "not_found");
    let summary = store.call(&pack, Request::List).unwrap();
    assert_eq!(summary["items"][0]["kind"], "flowchart");
    assert!(summary["items"][0].get("content").is_none());
    let detail = store.call(&pack, Request::Get(ID.into(), REV.into())).unwrap();
    assert_eq!(detail["content"]["kind"], "flowchart");
    assert_eq!(detail["anchors"][0]["anchorId"], "a1");
    assert_eq!(detail["sources"][0]["sourceId"], "a");
    assert!(detail["anchors"][0].get("pages").is_none());
    let labels = detail["anchors"][0]["labels"].as_array().unwrap();
    assert_eq!(labels.len(), 3);
    assert_eq!(labels[0]["number"], 1);
    assert_eq!(labels[1]["language"], "en");
    for label in labels {
        for key in ["bookId", "fileSha256", "pageIndex", "rects"] {
            assert!(label.get(key).is_none());
        }
    }
    assert!(detail["r1"].is_null());
    for bad in [
        Request::Get(ID.into(), "wrong".into()),
        Request::Source(ID.into(), "wrong".into(), "a1".into(), None),
        Request::Source(ID.into(), REV.into(), "not-here".into(), None),
    ] {
        assert_eq!(store.call(&pack, bad).unwrap_err(), "not_found");
    }
    assert_no_target(&store.call(&pack, source()).unwrap()["results"][0], "notInLibrary");
    let mut no_map = fixture();
    no_map.editions = None;
    let detail = store.call(&no_map, Request::Get(ID.into(), REV.into())).unwrap();
    assert_eq!(detail["anchors"][0]["labels"], json!([]));
    assert_eq!(store.call(&no_map, source()).unwrap()["status"], "citationOnly");
    assert_eq!(store.reads(), 0);
}

#[test]
fn same_title_same_count_and_different_hash_cannot_supply_targets() {
    let store = TestStore::new();
    let pack = fixture();
    store.import(&pdf("xx", 0));
    let response = store.call(&pack, source()).unwrap();
    for row in response["results"].as_array().unwrap() {
        assert_no_target(row, "differentEdition");
    }
    assert_eq!(store.reads(), 0);
}

#[test]
fn bilingual_editions_keep_separate_pages_rectangles_and_duplicate_books() {
    let store = TestStore::new();
    let mut pack = fixture();
    let (english, _) = store.import(&pdf("en", 0));
    let response = store.call(&pack, source()).unwrap();
    let en = &response["results"][1];
    assert_no_target(&response["results"][0], "differentEdition");
    assert_eq!(en["bookId"], english);
    assert_eq!(en["language"], "en");
    assert_eq!(en["pages"][0]["pageIndex"], 1);
    assert_eq!(en["pages"][0]["rects"][0]["x"], 0.1);
    assert_eq!(en["pages"][1]["pdfPage"], 4);
    assert_eq!(en["pages"][1]["pageIndex"], 3);
    assert_eq!(en["pages"][1]["rects"], json!([]));

    let en_pages = pack.items[0].payload.anchors[0].pages.split_off(1);
    let response = store.call(&pack, source()).unwrap();
    assert_eq!(response["results"].as_array().unwrap().len(), 1);
    assert_no_target(&response["results"][0], "differentEdition");
    pack.items[0].payload.anchors[0].pages.extend(en_pages);

    let (vietnamese, path) = store.import(&pdf("vi", 0));
    let second = uuid::Uuid::new_v4();
    fs::copy(path, store.layout.library_books_dir.join(format!("{second}.pdf"))).unwrap();
    store.sql(&format!(
        "INSERT INTO library_books(id,title,file_rel_path,file_sha256,page_count)
         SELECT '{second}', 'QA', 'library/books/{second}.pdf', file_sha256, page_count
         FROM library_books WHERE id='{vietnamese}';
         UPDATE library_books SET title='Đã đổi tên', page_label_offset=93;
         PRAGMA query_only=ON;"
    ));
    let changes = || store.db.with_conn(|c| Ok(c.total_changes())).unwrap();
    let before = changes();
    let response = store.call(&pack, source()).unwrap();
    let rows = response["results"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    for id in [&vietnamese, &second.to_string()] {
        let vi = rows.iter().find(|r| r["bookId"] == *id).unwrap();
        assert_eq!(vi["language"], "vi");
        assert_eq!(vi["pages"][0]["pageIndex"], 0);
        assert_eq!(vi["pages"][0]["printedLabel"], "p1");
        assert_eq!(vi["pages"][0]["rects"].as_array().unwrap().len(), 2);
    }
    assert_eq!(&rows[2], en);
    let reads = store.reads();
    assert_eq!(store.call(&pack, source()).unwrap(), response);
    assert_eq!(store.reads(), reads);
    assert_eq!(store.guard.engine.memory_stats().open_doc_count, 0);
    assert_eq!(before, changes());
}

#[test]
fn renamed_pdf_and_new_uuid_still_resolve_but_an_unsafe_path_does_not() {
    let store = TestStore::new();
    let pack = fixture();
    let (_, path) = store.import(&pdf("vi", 0));
    let id = uuid::Uuid::new_v4();
    let renamed = store.layout.library_books_dir.join("đổi tên.pdf");
    fs::rename(path, &renamed).unwrap();
    store.sql(&format!(
        "UPDATE library_books SET id='{id}', title='QA', file_rel_path='library/books/đổi tên.pdf'"
    ));
    let row = &store.call(&pack, source()).unwrap()["results"][0];
    assert_eq!(row["status"], "verified");
    assert_eq!(row["bookId"], id.to_string());
    assert_eq!(store.reads(), 1);
    store.sql("UPDATE library_books SET file_rel_path='library/other.pdf'");
    let response = store.call(&pack, source()).unwrap();
    assert_no_target(&response["results"][0], "invalidFile");
    assert!(!response.to_string().contains("other.pdf"));
    assert_eq!(store.reads(), 1);
}

#[test]
fn reject_bad_page_or_count_in_catalog_database_and_pdf() {
    let store = TestStore::new();
    let mut pack = fixture();
    store.import(&pdf("vi", 0));
    for page in [0, 5] {
        pack.items[0].payload.anchors[0].pages[0].pdf_page = page;
        assert_no_target(&store.call(&pack, source()).unwrap()["results"][0], "invalidPage");
    }
    pack.items[0].payload.anchors[0].pages[0].pdf_page = 1;
    store.sql("UPDATE library_books SET page_count=5");
    assert_no_target(&store.call(&pack, source()).unwrap()["results"][0], "pageCountMismatch");
    pack.editions.as_mut().unwrap()[0].page_count = 5;
    assert_no_target(&store.call(&pack, source()).unwrap()["results"][0], "pageCountMismatch");
}

#[test]
fn cache_detects_replacement_modified_time_restore_and_missing_or_invalid_pdf() {
    let store = TestStore::new();
    let mut pack = fixture();
    let (_, path) = store.import(&pdf("vi", 0));
    let result = || store.call(&pack, source()).unwrap()["results"][0].clone();
    assert_eq!(result()["status"], "verified");
    assert_eq!(result()["status"], "verified");
    assert_eq!(store.reads(), 1);
    let time = fs::metadata(&path).unwrap().modified().unwrap();
    fs::write(&path, pdf("xx", 0)).unwrap();
    fs::File::options().write(true).open(&path).unwrap().set_modified(time).unwrap();
    assert_no_target(&result(), "digestMismatch");
    assert_no_target(&result(), "digestMismatch");
    assert_eq!(store.reads(), 2);
    fs::remove_file(&path).unwrap();
    assert_no_target(&result(), "missingFile");
    let corrupt = b"not a PDF";
    fs::write(&path, corrupt).unwrap();
    let hash = sha256_hex_bytes(corrupt);
    store.sql(&format!("UPDATE library_books SET file_sha256='{hash}'"));
    pack.editions.as_mut().unwrap()[0].file_sha256 = hash;
    assert_no_target(&store.call(&pack, source()).unwrap()["results"][0], "invalidPdf");
}

#[test]
fn recheck_the_file_db_row_and_store_after_pdfium_before_returning_targets() {
    let store = TestStore::new();
    let pack = fixture();
    let (_, path) = store.import(&pdf("vi", 0));
    let res = store.interrupted(&pack, || fs::write(&path, pdf("xx", 0)).unwrap()).unwrap();
    assert_no_target(&res["results"][0], "changed");
    fs::write(&path, pdf("vi", 0)).unwrap();
    let res = store.interrupted(&pack, || store.sql("UPDATE library_books SET page_count=3")).unwrap();
    assert_no_target(&res["results"][0], "changed");
    store.sql("UPDATE library_books SET page_count=4");
    let err = store.interrupted(&pack, || {
        store.db.run_with_closed_db(|| Ok(())).unwrap();
    }).unwrap_err();
    assert_eq!(err, "stale");
    let reads = store.reads();
    let res = store.call(&pack, source()).unwrap();
    assert_eq!(res["storeGeneration"], 2);
    assert_eq!(store.reads(), reads + 1);
    let _lease = store.db.activity_gate.try_acquire_restore_exclusive().unwrap();
    assert_eq!(store.call(&pack, source()).unwrap_err(), "storage_busy");
}

#[test]
fn unfinished_station_blocks_every_command_until_paused_even_mid_lookup() {
    let store = TestStore::new();
    let pack = fixture();
    store.import(&pdf("vi", 0));
    let err = store.interrupted(&pack, || store.sql(
        "INSERT INTO osce_runs(id,item,revision,scheduled,status,paused,seq,updated)
         VALUES('qa','unrelated','rev',0,'open',0,0,1)"
    )).unwrap_err();
    assert_eq!(err, "osce_active");
    for op in [Request::List, Request::Get(ID.into(), REV.into()), source()] {
        assert_eq!(store.call(&pack, op).unwrap_err(), "osce_active");
    }
    store.sql("UPDATE osce_runs SET paused=1");
    let empty = Pack {
        editions: None,
        items: Vec::new(),
        skipped: 0,
    };
    assert_eq!(store.call(&pack, Request::List).unwrap()["pausedRun"], "qa");
    assert_eq!(store.call(quick::embedded(), Request::List).unwrap()["pausedRun"], "qa");
    assert!(store.call(&empty, Request::List).unwrap().get("pausedRun").is_none());
    assert_eq!(store.call(&pack, source()).unwrap()["results"][0]["status"], "verified");
}

#[test]
fn exam_or_practice_exam_started_while_reading_drops_all_results() {
    for practice in [true, false] {
        let store = TestStore::new();
        let pack = fixture();
        store.import(&pdf("vi", 0));
        study::tests::seed_published_qbank_with_clinical_case(&store.db);
        let err = store.interrupted(&pack, || {
            let now = current_epoch_ms().unwrap();
            let input: study::StudyCreateSessionInput = serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":600}"#).unwrap();
            let index = RwLock::new(KnowledgeIndex::empty());
            if practice {
                store.db.with_practice(|c, p| {
                    p.create(c, input.into(), &index.read().unwrap(), now).unwrap();
                    Ok(())
                }).unwrap();
            } else {
                study::create_study_session_blocking(&store.db, &index, input, now).unwrap();
            }
        }).unwrap_err();
        assert_eq!(err, if practice { "exam_active" } else { "stale" });
        store.sql("PRAGMA query_only=ON");
        for op in [Request::List, Request::Get(ID.into(), REV.into()), source()] {
            assert_eq!(store.call(&pack, op).unwrap_err(), "exam_active");
        }
    }
}

#[test]
fn expired_exam_is_never_submitted_and_a_closed_store_is_never_reopened() {
    let store = TestStore::new();
    study::tests::seed_published_qbank_with_clinical_case(&store.db);
    let input = serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":60}"#).unwrap();
    study::create_study_session_blocking(
        &store.db, &RwLock::new(KnowledgeIndex::empty()), input, 1_750_000_000_000,
    ).unwrap();
    store.sql("PRAGMA query_only=ON");
    store.call(&fixture(), Request::List).unwrap();
    assert!(store.db.with_conn(|c| {
        ash_core::qbank::find_active_in_progress_exam_id(c).map_err(unavailable)
    }).unwrap().is_some());
    let connection = store.db.lock_conn_raw().unwrap().take();
    assert_eq!(store.call(&fixture(), Request::List).unwrap_err(), "storage_busy");
    assert!(store.db.lock_conn_raw().unwrap().is_none());
    *store.db.lock_conn_raw().unwrap() = connection;
}

#[test]
#[ignore = "Đo riêng chi phí băm PDF giả 128 MiB"]
fn large_synthetic_pdf() {
    let store = TestStore::new();
    let mut pack = fixture();
    let bytes = pdf("vi", 128 * 1024 * 1024);
    let (id, _) = store.import(&bytes);
    let hash = store.db.with_conn(|c| {
        c.query_row("SELECT file_sha256 FROM library_books WHERE id=?", [&id], |r| r.get(0))
            .map_err(unavailable)
    }).unwrap();
    pack.editions.as_mut().unwrap()[0].file_sha256 = hash;
    store.sql("PRAGMA query_only=ON");
    let measure = || {
        let start = Instant::now();
        assert_eq!(store.call(&pack, source()).unwrap()["results"][0]["status"], "verified");
        start.elapsed()
    };
    let cold = measure();
    let mut warm: Vec<_> = (0..30).map(|_| measure()).collect();
    warm.sort();
    assert_eq!(store.reads(), 1);
    assert_eq!(store.guard.engine.memory_stats().open_doc_count, 0);
    println!("{} bytes, cold={cold:?}, warm p50={:?} p95={:?}", bytes.len(), warm[14], warm[28]);
}

fn preview(options: Preview) -> Request {
    Request::Source(ID.into(), REV.into(), "a1".into(), Some(options))
}

#[test]
fn preview_reads_once_keeps_library_open_and_does_not_write_even_on_reselection() {
    let store = TestStore::new();
    let pack = fixture();
    let (book, path) = store.import(&pdf("vi", 0));
    let engine = &store.guard.engine;
    let library = uuid::Uuid::parse_str(&book).unwrap();
    engine.open_book(library, path).unwrap();
    store.sql("UPDATE library_books SET last_opened_ms=123;
        PRAGMA query_only=ON;");
    let changes = || store.db.with_conn(|c| Ok(c.total_changes())).unwrap();
    let before = changes();
    for _ in 0..30 {
        let result = store.call(&pack, preview(Preview::default())).unwrap();
        let opened = &result["preview"];
        let id = uuid::Uuid::parse_str(opened["handleId"].as_str().unwrap()).unwrap();
        assert_ne!(id, library);
        assert_eq!(opened["bookId"], book);
        assert_eq!(opened["storeGeneration"], result["storeGeneration"]);
        assert_eq!(opened["fileSha256"], result["results"][0]["fileSha256"]);
        assert_eq!(opened["pageCount"], 4);
        assert_eq!(engine.get_page_metrics_window(id, 0, 4).unwrap().len(), 4);
        let again = store.call(&pack, preview(Preview {
            current_book_id: Some(book.clone()),
            current_handle_id: Some(id),
            current_generation: opened["storeGeneration"].as_u64(),
            ..Default::default()
        })).unwrap();
        assert_eq!(again["results"], result["results"]);
        assert!(again.get("preview").is_none());
        engine.close_book(id).unwrap();
        assert_eq!(engine.memory_stats().open_doc_count, 1);
        assert!(engine.get_page_metrics_window(library, 0, 1).is_ok());
    }
    assert_eq!(changes(), before);
    assert_eq!(store.reads(), 1);
    engine.close_book(library).unwrap();
    assert_eq!(engine.memory_stats().open_doc_count, 0);
}

#[test]
fn reopens_evicted_preview_after_three_books_and_checks_each_handle() {
    let store = TestStore::new();
    let pack = fixture();
    let (book, _) = store.import(&pdf("vi", 0));
    let engine = &store.guard.engine;
    let first = store.call(&pack, preview(Preview::default())).unwrap();
    let old = uuid::Uuid::parse_str(first["preview"]["handleId"].as_str().unwrap()).unwrap();
    let generation = first["storeGeneration"].as_u64().unwrap();
    let sha = first["preview"]["fileSha256"].as_str().unwrap();
    assert!(!engine.has_verified_book(old, generation + 1, sha).unwrap());
    assert!(!engine.has_verified_book(old, generation, "other").unwrap());
    let mut handles = vec![];
    for title in ["b", "c"] {
        let (_, path) = store.import(&pdf(title, 0));
        let id = uuid::Uuid::new_v4();
        engine.open_book(id, path).unwrap();
        handles.push(id);
    }
    assert!(!engine.has_verified_book(old, generation, sha).unwrap());
    let again = store.call(&pack, preview(Preview {
        current_book_id: Some(book),
        current_handle_id: Some(old),
        current_generation: Some(generation),
        ..Default::default()
    })).unwrap();
    let new = uuid::Uuid::parse_str(again["preview"]["handleId"].as_str().unwrap()).unwrap();
    assert_ne!(new, old);
    assert!(engine.has_verified_book(new, generation, sha).unwrap());
    for id in handles.into_iter().chain([new]) {
        engine.close_book(id).unwrap();
    }
    assert_eq!(engine.memory_stats().open_doc_count, 0);
}

#[test]
fn preview_requires_a_choice_and_rejects_a_superseded_open() {
    let store = TestStore::new();
    let pack = fixture();
    let (en, _) = store.import(&pdf("en", 0));
    let choose = || preview(Preview {
        book_id: Some(en.clone()),
        edition_id: Some(pack.editions.as_ref().unwrap()[1].edition_id.clone()),
        ..Default::default()
    });
    let request = preview(Preview::default());
    let old = Snapshot::for_request(&store.db, &request);
    let first = store.call(&pack, preview(Preview::default())).unwrap();
    assert!(first.get("preview").is_none()); // Hai trang tiếng Anh.
    store.import(&pdf("vi", 0));
    assert!(store.call(&pack, preview(Preview::default())).unwrap().get("preview").is_none());
    let engine = &store.guard.engine;
    let current = store.call(&pack, choose()).unwrap();
    assert_eq!(current["results"].as_array().unwrap().len(), 1);
    assert_eq!(current["preview"]["bookId"], en);
    let id = uuid::Uuid::parse_str(current["preview"]["handleId"].as_str().unwrap()).unwrap();
    assert_eq!(execute(&store.db, old, &store.layout, engine, &pack, request).unwrap_err(), "stale");
    engine.close_book(id).unwrap();
    assert_eq!(engine.memory_stats().open_doc_count, 0);
}

#[test]
fn late_a_after_b_then_a_cannot_close_the_new_handle() {
    let store = TestStore::new();
    let pack = fixture();
    store.import(&pdf("vi", 0));
    let next = || preview(Preview::default());
    let snapshot = Snapshot::for_request(&store.db, &next());
    let books = snapshot.read(&store.db, catalog).unwrap();
    let engine = &store.guard.engine;
    let mut checked = inspect(
        &store.db, snapshot, &store.layout, engine, pack.editions.as_deref().unwrap(),
        &pack.items[0].payload.anchors[0], &books,
    );
    let opened = Preview::default().open(engine, snapshot, &mut checked).unwrap();
    let old = opened.as_ref().unwrap().handle;
    let b = Snapshot::for_request(&store.db, &next());
    let latest = store.call(&pack, next()).unwrap();
    assert!(!b.current_preview(&store.db.quick_files));
    let current = uuid::Uuid::parse_str(latest["preview"]["handleId"].as_str().unwrap()).unwrap();
    let result = publish(&store.db, snapshot, &store.layout, checked);
    assert_eq!(finish_preview(engine, opened, result).unwrap_err(), "stale");
    assert!(engine.get_page_metrics_window(old, 0, 1).is_err());
    assert!(engine.get_page_metrics_window(current, 0, 1).is_ok());
    engine.close_book(current).unwrap();
    assert_eq!(engine.memory_stats().open_doc_count, 0);
}

#[test]
fn stale_digest_stops_before_reading_the_whole_file() {
    use ash_core::library::pdf_engine::hash_pdf_file_while;
    use std::io::Seek;
    let mut input = tempfile::tempfile().unwrap();
    input.set_len(2 * 1024 * 1024).unwrap();
    let calls = std::cell::Cell::new(0);
    let result = hash_pdf_file_while(&mut input, || {
        calls.set(calls.get() + 1);
        calls.get() == 1
    });
    assert!(result.is_err());
    assert!((1..input.metadata().unwrap().len()).contains(&input.stream_position().unwrap()));
}
