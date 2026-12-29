use super::*;
use crate::test_support::{acquire_test_pdf_engine, build_single_page_pdf};
use ash_core::library::{get_library_book, import_pdf_book_from_path};
#[test]
fn disposable_cache_recovers_without_touching_the_study_database() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join(index::CACHE_FILE);
    let main = root.path().join("anesthesia.sqlite");
    fs::write(&main, b"keep").unwrap();
    fs::write(&path, b"this is not a database").unwrap();
    let db = open_cache(&path).unwrap();
    assert!(index::progress(&db).unwrap().is_empty());
    assert_eq!(fs::read(main).unwrap(), b"keep");
}
#[test]
fn background_and_preview_do_not_touch_reader_position_or_evict_books() {
    let guard = acquire_test_pdf_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();
    let layout = ash_storage::resolve_windows_data_root(tmp.path()).unwrap();
    let db = DbManager::open(
        &layout.db_dir.join("anesthesia.sqlite"),
        &layout.backups_dir,
    )
    .unwrap();
    let path = tmp.path().join("test.pdf");
    fs::write(&path, build_single_page_pdf("Airway test")).unwrap();
    let book = db
        .with_conn_mut(|c| {
            import_pdf_book_from_path(c, &layout, engine, &path, 1000).map_err(cache_error)
        })
        .unwrap()
        .book;
    engine.close_all_books().unwrap();
    let mut turn = 0;
    let a = Uuid::new_v4();
    let b = Uuid::new_v4();
    engine.open_book(a, path.clone()).unwrap();
    engine.open_book(b, path.clone()).unwrap();
    assert!(!step(&db, &layout, engine, &mut turn).unwrap());
    assert_eq!(engine.memory_stats().open_doc_count, 2);
    engine.close_book(b).unwrap();
    assert!(step(&db, &layout, engine, &mut turn).unwrap());
    assert!(!step(&db, &layout, engine, &mut turn).unwrap());
    let generation = db.cross_book.ready(|s| Ok(s.generation.clone())).unwrap();
    let target = |page_index| Target {
        generation: generation.clone(),
        request_id: 2,
        book_id: book.id.clone(),
        version: book.file_sha256.clone(),
        page_index,
        query: "airway".into(),
    };
    db.cross_book
        .ready(|s| {
            let (loc, bytes) = resolve(s, engine, target(0), true)?;
            assert!(!loc.rects.is_empty());
            assert!(bytes.starts_with(b"\x89PNG"));
            assert!(resolve(s, engine, target(1), false).is_err());
            Ok(())
        })
        .unwrap();
    assert_eq!(engine.memory_stats().open_doc_count, 1);
    engine.close_book(a).unwrap();
    let after = db
        .with_conn(|c| get_library_book(c, &book.id).map_err(cache_error))
        .unwrap()
        .unwrap();
    assert_eq!(book.last_opened_ms, after.last_opened_ms);
    assert_eq!(after.last_read_page_index, None);
    drop(db.cross_book.changing().unwrap());
    assert!(!step(&db, &layout, engine, &mut turn).unwrap());
    db.cross_book
        .ready(|s| {
            assert!(resolve(s, engine, target(0), true).is_err());
            Ok(())
        })
        .unwrap();
    fs::write(layout.root.join(&book.file_rel_path), b"different file").unwrap();
    assert!(!step(&db, &layout, engine, &mut turn).unwrap());
    db.cross_book
        .ready(|s| {
            let snapshot = status(s)?;
            assert_eq!(snapshot.missing, vec![book.id.clone()]);
            assert!(snapshot.books.is_empty());
            Ok(())
        })
        .unwrap();
}

#[test]
fn pending_restore_discards_in_flight_preview_before_the_write_lock_is_granted() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join(index::CACHE_FILE);
    let svc = Service::default();
    *svc.store.write().unwrap() = Some(Store {
        files: vec![],
        valid: vec![],
        store_generation: 1,
        generation: "before".into(),
        blocked: Mutex::default(),
        writer: Mutex::new(open_cache(&path).unwrap()),
        reader: Mutex::new(index::reader(&path).unwrap()),
    });

    std::thread::scope(|scope| {
        let preview = svc.ready(|_| {
            scope.spawn(|| drop(svc.changing().unwrap()));
            let deadline = std::time::Instant::now() + Duration::from_secs(5);
            while svc.pending_changes.load(Ordering::Acquire) == 0 {
                assert!(std::time::Instant::now() < deadline);
                std::thread::yield_now();
            }
            assert_eq!(svc.ready(|_| Ok(())).unwrap_err(), "stale");
            Ok(vec![1u8, 2, 3])
        });
        assert_eq!(preview.unwrap_err(), "stale");
    });
    assert_eq!(svc.ready(|_| Ok(())).unwrap_err(), "preparing");
}
