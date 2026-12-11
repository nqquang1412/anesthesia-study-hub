use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};

use ash_core::db::{fts, open_database, verify_database_integrity};
use ash_core::library::PdfEngine;
use ash_core::library::store::{
    CreateHighlightInput, LIBRARY_BOOK_FTS_ENTITY_KIND, LIBRARY_BOOKMARK_FTS_ENTITY_KIND,
    LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND, LibraryStoreError, NormalizedHighlightRect, TOMBSTONE_TTL_MS,
    UpdateBookMetadataInput, UpdateHighlightInput, create_bookmark, create_highlight,
    delete_bookmark, delete_highlight, delete_library_book, get_library_book, get_reading_position,
    import_pdf_book_from_path, list_bookmarks, list_highlights, list_library_books,
    register_imported_pdf_in_library, suggest_highlight_term_tags, update_bookmark,
    update_highlight, update_library_book_metadata, upsert_reading_position,
};
use ash_core::db::fts::normalize_vietnamese_nfc;
use ash_storage::resolve_windows_data_root;
use uuid::Uuid;

fn win_pdfium_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("src-tauri")
        .join("vendor")
        .join("pdfium")
        .join("win-x64")
        .join("pdfium.dll")
}

fn shared_pdf_engine() -> MutexGuard<'static, PdfEngine> {
    static ENGINE: OnceLock<Mutex<PdfEngine>> = OnceLock::new();
    let mutex = ENGINE.get_or_init(|| {
        Mutex::new(PdfEngine::new(Some(win_pdfium_path()), 1024 * 1024).unwrap())
    });
    let guard = mutex.lock().unwrap_or_else(|e| e.into_inner());
    guard.close_all_books().unwrap();
    guard
}

fn escape_pdf_literal(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            _ => out.push(ch),
        }
    }
    out
}

fn build_test_pdf_with_info(
    page_texts: &[&str],
    title: Option<&str>,
    author: Option<&str>,
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");

    let page_count = page_texts.len();
    let has_info = title.is_some() || author.is_some();
    let total_objs = 3 + page_count * 2 + usize::from(has_info);
    let mut offsets = vec![0usize; total_objs + 1];

    let mut kids = String::new();
    for i in 0..page_count {
        let page_obj = 4 + i * 2;
        if i > 0 {
            kids.push(' ');
        }
        kids.push_str(&format!("{page_obj} 0 R"));
    }

    offsets[1] = out.len();
    out.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    offsets[2] = out.len();
    out.extend_from_slice(
        format!("2 0 obj\n<< /Type /Pages /Kids [{kids}] /Count {page_count} >>\nendobj\n")
            .as_bytes(),
    );

    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );

    for (i, text) in page_texts.iter().enumerate() {
        let page_obj = 4 + i * 2;
        let content_obj = page_obj + 1;

        offsets[page_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{page_obj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_obj} 0 R >>\nendobj\n"
            )
            .as_bytes(),
        );

        let stream = format!("BT /F1 18 Tf 72 720 Td ({}) Tj ET", escape_pdf_literal(text));
        offsets[content_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{content_obj} 0 obj\n<< /Length {} >>\nstream\n{}\nendstream\nendobj\n",
                stream.len(),
                stream
            )
            .as_bytes(),
        );
    }

    let info_obj = if has_info {
        let obj_id = 4 + page_count * 2;
        offsets[obj_id] = out.len();
        let mut dict = String::new();
        if let Some(t) = title {
            dict.push_str(&format!(" /Title ({})", escape_pdf_literal(t)));
        }
        if let Some(a) = author {
            dict.push_str(&format!(" /Author ({})", escape_pdf_literal(a)));
        }
        out.extend_from_slice(format!("{obj_id} 0 obj\n<<{dict} >>\nendobj\n").as_bytes());
        Some(obj_id)
    } else {
        None
    };

    let xref_offset = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n", offsets.len()).as_bytes());
    out.extend_from_slice(b"0000000000 65535 f \n");
    for off in offsets.iter().skip(1) {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    let info_entry = info_obj
        .map(|id| format!(" /Info {id} 0 R"))
        .unwrap_or_default();
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R{info_entry} >>\nstartxref\n{xref_offset}\n%%EOF\n",
            offsets.len()
        )
        .as_bytes(),
    );
    out
}

#[test]
fn imports_pdf_streaming_deduplicates_by_sha256_and_rolls_back_invalid_file() {
    let tmp = tempfile::tempdir().unwrap();
    let project_root = tmp.path().join("project");
    fs::create_dir_all(&project_root).unwrap();
    let layout = resolve_windows_data_root(&project_root).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let pdf_engine = shared_pdf_engine();

    let src_dir = tmp.path().join("external_sources");
    fs::create_dir_all(&src_dir).unwrap();
    let pdf_bytes = build_test_pdf_with_info(
        &["Airway Chapter 1", "Propofol Dosing", "Spinal Block"],
        Some("Miller Airway Manual"),
        Some("R. Miller"),
    );
    let src_pdf = src_dir.join("miller_airway.pdf");
    fs::write(&src_pdf, &pdf_bytes).unwrap();

    let imported = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &src_pdf,
        1_700_000_000_000,
    )
    .unwrap();

    assert!(!imported.deduplicated);
    assert_eq!(imported.book.title, "Miller Airway Manual");
    assert_eq!(imported.book.authors, "R. Miller");
    assert_eq!(imported.book.page_count, 3);
    assert_eq!(imported.book.file_size_bytes, pdf_bytes.len() as u64);
    assert_eq!(
        imported.book.file_rel_path,
        format!("library/books/{}.pdf", imported.book.id)
    );
    assert!(
        layout
            .library_books_dir
            .join(format!("{}.pdf", imported.book.id))
            .is_file()
    );
    assert_eq!(pdf_engine.memory_stats().open_doc_count, 0);

    let fts_hits = fts::search_fts(&conn, "miller", Some(LIBRARY_BOOK_FTS_ENTITY_KIND), 10).unwrap();
    assert_eq!(fts_hits.len(), 1);
    assert_eq!(fts_hits[0].entity_id, imported.book.id);

    let updated = update_library_book_metadata(
        &mut conn,
        &imported.book.id,
        UpdateBookMetadataInput {
            title: "Miller Airway Manual 9th".to_string(),
            authors: "Ronald Miller".to_string(),
            citation_aliases: vec!["Miller's Anesthesia".to_string(), "Miller 9e".to_string()],
            page_label_offset: 12,
        },
        1_700_000_000_100,
    )
    .unwrap();
    assert_eq!(updated.page_label_offset, 12);
    assert_eq!(updated.citation_aliases.len(), 2);
    assert_eq!(list_library_books(&conn).unwrap().len(), 1);
    assert_eq!(
        get_library_book(&conn, &imported.book.id).unwrap().unwrap().title,
        "Miller Airway Manual 9th"
    );

    let alias_hits =
        fts::search_fts(&conn, "anesthesia", Some(LIBRARY_BOOK_FTS_ENTITY_KIND), 10).unwrap();
    assert_eq!(alias_hits.len(), 1);
    assert_eq!(alias_hits[0].entity_id, imported.book.id);

    let json = serde_json::to_value(&imported).unwrap();
    assert!(json.get("deduplicated").is_some());
    assert!(json["book"].get("fileRelPath").is_some());
    assert!(json["book"].get("fileSha256").is_some());
    assert!(json["book"].get("pageCount").is_some());
    assert!(json["book"].get("fileSizeBytes").is_some());

    // Re-import via path deduplicates
    let dedup_from_path = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &src_pdf,
        1_700_000_000_200,
    )
    .unwrap();
    assert!(dedup_from_path.deduplicated);
    assert_eq!(dedup_from_path.book.id, imported.book.id);

    // Re-import via Android SAF staged registration deletes the duplicate copy in library/books/
    let saf_book_id = Uuid::new_v4();
    let saf_staged_path = layout.library_books_dir.join(format!("{saf_book_id}.pdf"));
    fs::write(&saf_staged_path, &pdf_bytes).unwrap();

    let dedup_saf = register_imported_pdf_in_library(
        &mut conn,
        &layout,
        &pdf_engine,
        saf_book_id,
        &saf_staged_path,
        Some("miller_copy.pdf"),
        1_700_000_000_300,
    )
    .unwrap();
    assert!(dedup_saf.deduplicated);
    assert_eq!(dedup_saf.book.id, imported.book.id);
    assert!(!saf_staged_path.exists());
    assert_eq!(pdf_engine.memory_stats().open_doc_count, 0);

    // Invalid PDF header from path fails cleanly without leaving files or DB rows
    let invalid_pdf = src_dir.join("not_a_pdf.pdf");
    fs::write(&invalid_pdf, b"PLAINTEXT_NOT_A_PDF_DOCUMENT").unwrap();
    let err = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &invalid_pdf,
        1_700_000_000_400,
    )
    .unwrap_err();
    assert!(matches!(err, LibraryStoreError::InvalidPdfHeader));

    // Invalid PDF header from Android SAF cleans up the staged file
    let bad_saf_id = Uuid::new_v4();
    let bad_saf_path = layout.library_books_dir.join(format!("{bad_saf_id}.pdf"));
    fs::write(&bad_saf_path, b"NO_HEADER_BYTES").unwrap();
    let saf_err = register_imported_pdf_in_library(
        &mut conn,
        &layout,
        &pdf_engine,
        bad_saf_id,
        &bad_saf_path,
        None,
        1_700_000_000_500,
    )
    .unwrap_err();
    assert!(matches!(saf_err, LibraryStoreError::InvalidPdfHeader));
    assert!(!bad_saf_path.exists());

    // Corrupt PDF body that passes %PDF- header check still rolls back file & DB on PdfEngine failure
    let corrupt_pdf = src_dir.join("corrupt.pdf");
    fs::write(&corrupt_pdf, b"%PDF-1.7\n%%CORRUPTED_GARBAGE_STREAM").unwrap();
    let corrupt_err = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &corrupt_pdf,
        1_700_000_000_600,
    )
    .unwrap_err();
    assert!(matches!(corrupt_err, LibraryStoreError::Pdf(_)));

    let remaining_files: Vec<_> = fs::read_dir(&layout.library_books_dir)
        .unwrap()
        .filter_map(Result::ok)
        .collect();
    assert_eq!(remaining_files.len(), 1);
    assert_eq!(list_library_books(&conn).unwrap().len(), 1);
    verify_database_integrity(&conn).unwrap();
}

#[test]
fn persists_reading_position_and_clamps_page_index() {
    let tmp = tempfile::tempdir().unwrap();
    let project_root = tmp.path().join("project");
    fs::create_dir_all(&project_root).unwrap();
    let layout = resolve_windows_data_root(&project_root).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let pdf_engine = shared_pdf_engine();

    let src_pdf = tmp.path().join("three_pages.pdf");
    fs::write(
        &src_pdf,
        build_test_pdf_with_info(&["Page 1", "Page 2", "Page 3"], None, None),
    )
    .unwrap();
    let imported = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &src_pdf,
        1_700_000_000_000,
    )
    .unwrap();
    assert!(get_reading_position(&conn, &imported.book.id).unwrap().is_none());

    let clamped_high = upsert_reading_position(
        &conn,
        &imported.book.id,
        999,
        1500,
        9999,
        1_700_000_010_000,
    )
    .unwrap();
    assert_eq!(clamped_high.page_index, 2);
    assert_eq!(clamped_high.scroll_offset_permille, 1000);
    assert_eq!(clamped_high.zoom_permille, 5000);
    assert_eq!(clamped_high.updated_ms, 1_700_000_010_000);

    let clamped_low = upsert_reading_position(
        &conn,
        &imported.book.id,
        1,
        -25,
        10,
        1_700_000_020_000,
    )
    .unwrap();
    assert_eq!(clamped_low.page_index, 1);
    assert_eq!(clamped_low.scroll_offset_permille, 0);
    assert_eq!(clamped_low.zoom_permille, 250);

    let fetched = get_reading_position(&conn, &imported.book.id).unwrap().unwrap();
    assert_eq!(fetched, clamped_low);

    let book = get_library_book(&conn, &imported.book.id).unwrap().unwrap();
    assert_eq!(book.last_opened_ms, Some(1_700_000_020_000));

    let missing_err =
        upsert_reading_position(&conn, "nonexistent-book", 0, 0, 1000, 1_700_000_030_000)
            .unwrap_err();
    assert!(matches!(missing_err, LibraryStoreError::BookNotFound(_)));
}

#[test]
fn crud_highlights_and_bookmarks_sync_fts5_and_write_180_day_tombstones() {
    let tmp = tempfile::tempdir().unwrap();
    let project_root = tmp.path().join("project");
    fs::create_dir_all(&project_root).unwrap();
    let layout = resolve_windows_data_root(&project_root).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let pdf_engine = shared_pdf_engine();

    let src_pdf = tmp.path().join("airway_guide.pdf");
    fs::write(
        &src_pdf,
        build_test_pdf_with_info(
            &["Page 1", "Page 2", "Page 3"],
            Some("Cẩm nang Đường thở"),
            None,
        ),
    )
    .unwrap();
    let book = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &src_pdf,
        1_700_000_000_000,
    )
    .unwrap()
    .book;

    let hl = create_highlight(
        &mut conn,
        CreateHighlightInput {
            book_id: book.id.clone(),
            page_index: 1,
            rects: vec![NormalizedHighlightRect {
                x: 0.12,
                y: 0.34,
                w: 0.45,
                h: 0.03,
            }],
            color_key: "amber".to_string(),
            quoted_text: "Đặt nội khí quản thức tỉnh bằng ống soi mềm".to_string(),
            note_text: "Kiểm tra tê thanh quản".to_string(),
            term_tags: vec!["ống soi mềm".to_string(), "Đặt nội khí quản".to_string()],
        },
        1_700_000_100_000,
    )
    .unwrap();

    let fts_folded =
        fts::search_fts(&conn, "ong soi mem", Some(LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND), 10)
            .unwrap();
    assert_eq!(fts_folded.len(), 1);
    assert_eq!(fts_folded[0].entity_id, hl.id);

    let fts_diacritic = fts::search_fts(
        &conn,
        "Kiểm tra tê thanh quản",
        Some(LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND),
        10,
    )
    .unwrap();
    assert_eq!(fts_diacritic.len(), 1);

    let updated_hl = update_highlight(
        &mut conn,
        &hl.id,
        UpdateHighlightInput {
            color_key: "teal".to_string(),
            note_text: "Chuẩn bị lidocain xịt thanh môn".to_string(),
            term_tags: vec!["ống soi mềm".to_string(), "lidocain".to_string()],
        },
        1_700_000_200_000,
    )
    .unwrap();
    assert_eq!(updated_hl.color_key, "teal");
    assert_eq!(list_highlights(&conn, &book.id, Some(1)).unwrap().len(), 1);
    assert!(
        fts::search_fts(
            &conn,
            "te thanh quan",
            Some(LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND),
            10
        )
        .unwrap()
        .is_empty()
    );
    assert_eq!(
        fts::search_fts(&conn, "lidocain", Some(LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND), 10)
            .unwrap()
            .len(),
        1
    );

    let bm = create_bookmark(
        &mut conn,
        &book.id,
        2,
        "Phác đồ đặt nội khí quản khó",
        1_700_000_300_000,
    )
    .unwrap();
    assert_eq!(
        fts::search_fts(&conn, "phac do", Some(LIBRARY_BOOKMARK_FTS_ENTITY_KIND), 10)
            .unwrap()
            .len(),
        1
    );

    let updated_bm = update_bookmark(
        &mut conn,
        &bm.id,
        "Đánh giá Mallampati trước mổ",
        1_700_000_350_000,
    )
    .unwrap();
    assert_eq!(updated_bm.label, "Đánh giá Mallampati trước mổ");
    assert!(
        fts::search_fts(&conn, "phac do", Some(LIBRARY_BOOKMARK_FTS_ENTITY_KIND), 10)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        fts::search_fts(&conn, "mallampati", Some(LIBRARY_BOOKMARK_FTS_ENTITY_KIND), 10)
            .unwrap()
            .len(),
        1
    );

    // Invalid inputs rejected cleanly
    assert!(matches!(
        create_highlight(
            &mut conn,
            CreateHighlightInput {
                book_id: book.id.clone(),
                page_index: 0,
                rects: vec![],
                color_key: "amber".to_string(),
                quoted_text: "test".to_string(),
                note_text: String::new(),
                term_tags: vec![],
            },
            1_700_000_360_000,
        )
        .unwrap_err(),
        LibraryStoreError::InvalidInput(_)
    ));
    assert!(matches!(
        create_highlight(
            &mut conn,
            CreateHighlightInput {
                book_id: book.id.clone(),
                page_index: 0,
                rects: vec![NormalizedHighlightRect {
                    x: 0.1,
                    y: 0.1,
                    w: 0.2,
                    h: 0.05,
                }],
                color_key: "neon-purple".to_string(),
                quoted_text: "test".to_string(),
                note_text: String::new(),
                term_tags: vec![],
            },
            1_700_000_370_000,
        )
        .unwrap_err(),
        LibraryStoreError::InvalidInput(_)
    ));

    assert!(matches!(
        create_highlight(
            &mut conn,
            CreateHighlightInput {
                book_id: book.id.clone(),
                page_index: 99,
                rects: vec![NormalizedHighlightRect {
                    x: 0.1,
                    y: 0.1,
                    w: 0.2,
                    h: 0.05,
                }],
                color_key: "amber".to_string(),
                quoted_text: "test".to_string(),
                note_text: String::new(),
                term_tags: vec![],
            },
            1_700_000_375_000,
        )
        .unwrap_err(),
        LibraryStoreError::InvalidInput(_)
    ));
    assert!(matches!(
        create_highlight(
            &mut conn,
            CreateHighlightInput {
                book_id: book.id.clone(),
                page_index: 0,
                rects: vec![NormalizedHighlightRect {
                    x: f32::NAN,
                    y: 0.1,
                    w: 0.2,
                    h: 0.05,
                }],
                color_key: "amber".to_string(),
                quoted_text: "test".to_string(),
                note_text: String::new(),
                term_tags: vec![],
            },
            1_700_000_380_000,
        )
        .unwrap_err(),
        LibraryStoreError::InvalidInput(_)
    ));

    let hl_json = serde_json::to_value(&updated_hl).unwrap();
    assert!(hl_json.get("bookId").is_some());
    assert!(hl_json.get("pageIndex").is_some());
    assert!(hl_json.get("colorKey").is_some());
    assert!(hl_json.get("quotedText").is_some());
    assert!(hl_json.get("noteText").is_some());
    assert!(hl_json.get("termTags").is_some());

    let delete_ts = 1_700_000_400_000i64;
    delete_highlight(&mut conn, &hl.id, delete_ts).unwrap();
    delete_bookmark(&mut conn, &bm.id, delete_ts).unwrap();

    assert!(list_highlights(&conn, &book.id, None).unwrap().is_empty());
    assert!(list_bookmarks(&conn, &book.id).unwrap().is_empty());
    assert!(
        fts::search_fts(&conn, "ong soi mem", Some(LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND), 10)
            .unwrap()
            .is_empty()
    );
    assert!(
        fts::search_fts(&conn, "mallampati", Some(LIBRARY_BOOKMARK_FTS_ENTITY_KIND), 10)
            .unwrap()
            .is_empty()
    );

    for (kind, id) in [("library_highlight", &hl.id), ("library_bookmark", &bm.id)] {
        let (deleted_at_ms, expires_at_ms, source_device_id): (i64, i64, String) = conn
            .query_row(
                "SELECT deleted_at_ms, expires_at_ms, source_device_id
                 FROM sync_tombstones
                 WHERE entity_kind = ?1 AND entity_id = ?2",
                rusqlite::params![kind, id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(deleted_at_ms, delete_ts);
        assert_eq!(expires_at_ms, delete_ts + TOMBSTONE_TTL_MS);
        assert!(!source_device_id.trim().is_empty());
    }

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn delete_book_tombstones_annotations_cleans_fts_and_respects_fk() {
    let tmp = tempfile::tempdir().unwrap();
    let project_root = tmp.path().join("project");
    fs::create_dir_all(&project_root).unwrap();
    let layout = resolve_windows_data_root(&project_root).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let pdf_engine = shared_pdf_engine();

    conn.execute(
        "INSERT INTO sync_device_state (singleton_id, device_id, updated_ms)
         VALUES (1, 'device-win-qa', 1700000000000)",
        [],
    )
    .unwrap();

    let src_pdf = tmp.path().join("pharmacology.pdf");
    fs::write(
        &src_pdf,
        build_test_pdf_with_info(&["Propofol", "Sevoflurane"], Some("Pharmacology"), None),
    )
    .unwrap();
    let book = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &src_pdf,
        1_700_000_000_000,
    )
    .unwrap()
    .book;
    let book_uuid = Uuid::parse_str(&book.id).unwrap();
    let pdf_disk_path = layout.library_books_dir.join(format!("{}.pdf", book.id));
    pdf_engine.open_book(book_uuid, pdf_disk_path.clone()).unwrap();
    assert_eq!(pdf_engine.memory_stats().open_doc_count, 1);

    let hl = create_highlight(
        &mut conn,
        CreateHighlightInput {
            book_id: book.id.clone(),
            page_index: 0,
            rects: vec![NormalizedHighlightRect {
                x: 0.1,
                y: 0.2,
                w: 0.4,
                h: 0.04,
            }],
            color_key: "emerald".to_string(),
            quoted_text: "Propofol causes dose-dependent hypotension".to_string(),
            note_text: "Monitor MAP".to_string(),
            term_tags: vec!["Propofol".to_string()],
        },
        1_700_000_100_000,
    )
    .unwrap();
    let bm = create_bookmark(&mut conn, &book.id, 1, "Volatile agents", 1_700_000_110_000).unwrap();

    conn.execute(
        "INSERT INTO flashcard_decks (id, name, created_ms, updated_ms)
         VALUES ('deck-1', 'Anesthesia', 1700000000000, 1700000000000)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO flashcards (
            id, deck_id, card_type, front, back, source_kind, source_highlight_id, created_ms, updated_ms
         ) VALUES (
            'card-1', 'deck-1', 'basic', 'Propofol effect', 'Hypotension', 'library_highlight', ?1, 1700000120000, 1700000120000
         )",
        rusqlite::params![&hl.id],
    )
    .unwrap();

    let blocked_err =
        delete_library_book(&mut conn, &layout, &pdf_engine, &book.id, 1_700_000_200_000)
            .unwrap_err();
    assert!(matches!(
        blocked_err,
        LibraryStoreError::BookReferencedByFlashcards(1)
    ));
    assert!(pdf_disk_path.exists());
    assert!(get_library_book(&conn, &book.id).unwrap().is_some());

    // Soft-delete the flashcard, then deleting the book should succeed cleanly
    conn.execute(
        "UPDATE flashcards SET deleted_at_ms = 1700000250000, updated_ms = 1700000250000 WHERE id = 'card-1'",
        [],
    )
    .unwrap();

    // Seed cached cover PNG in library/covers to verify book deletion removes it
    let cover_path = layout.library_covers_dir.join(format!("{}.png", book.id));
    fs::write(&cover_path, b"\x89PNG\r\n\x1a\nFAKE_COVER").unwrap();
    assert!(cover_path.is_file());

    let delete_ts = 1_700_000_300_000i64;
    delete_library_book(&mut conn, &layout, &pdf_engine, &book.id, delete_ts).unwrap();

    assert_eq!(pdf_engine.memory_stats().open_doc_count, 0);
    assert!(!pdf_disk_path.exists());
    assert!(!cover_path.exists());
    assert!(get_library_book(&conn, &book.id).unwrap().is_none());
    assert!(get_reading_position(&conn, &book.id).unwrap().is_none());
    assert!(list_bookmarks(&conn, &book.id).unwrap().is_empty());
    assert!(list_highlights(&conn, &book.id, None).unwrap().is_empty());
    assert!(
        fts::search_fts(&conn, "Pharmacology", Some(LIBRARY_BOOK_FTS_ENTITY_KIND), 10)
            .unwrap()
            .is_empty()
    );
    assert!(
        fts::search_fts(&conn, "Propofol", Some(LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND), 10)
            .unwrap()
            .is_empty()
    );
    assert!(
        fts::search_fts(&conn, "Volatile", Some(LIBRARY_BOOKMARK_FTS_ENTITY_KIND), 10)
            .unwrap()
            .is_empty()
    );

    for (kind, id) in [("library_highlight", &hl.id), ("library_bookmark", &bm.id)] {
        let (deleted_at_ms, expires_at_ms, source_device_id): (i64, i64, String) = conn
            .query_row(
                "SELECT deleted_at_ms, expires_at_ms, source_device_id
                 FROM sync_tombstones
                 WHERE entity_kind = ?1 AND entity_id = ?2",
                rusqlite::params![kind, id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(deleted_at_ms, delete_ts);
        assert_eq!(expires_at_ms, delete_ts + TOMBSTONE_TTL_MS);
        assert_eq!(source_device_id, "device-win-qa");
    }

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn suggests_deterministic_clinical_term_tags_strictly_from_quote() {
    let quote = "Đặt nội khí quản thức tỉnh bằng ống soi mềm và Propofol hoặc Succinylcholine cho bệnh nhân suy hô hấp cấp.";
    let tags_first = suggest_highlight_term_tags(quote);
    let tags_second = suggest_highlight_term_tags(quote);

    assert_eq!(tags_first, tags_second);
    assert!(!tags_first.is_empty());
    assert!(tags_first.len() <= 6);

    let normalized_quote = normalize_vietnamese_nfc(quote);
    for tag in &tags_first {
        let char_len = tag.chars().count();
        assert!(
            (3..=48).contains(&char_len),
            "tag length out of bounds: {tag:?}"
        );
        assert!(
            normalized_quote.contains(tag),
            "tag {tag:?} was not extracted verbatim from quote"
        );
        assert!(
            !matches!(
                tag.to_lowercase().as_str(),
                "và" | "hoặc" | "bằng" | "cho" | "the" | "and" | "for"
            ),
            "stopword leaked into tag suggestions: {tag:?}"
        );
    }

    assert!(suggest_highlight_term_tags("   và hoặc cho với  ").is_empty());

    let nfd_quote = "Đa\u{0323}t no\u{0302}\u{0323}i khi\u{0301} qua\u{0309}n ba\u{0306}\u{0300}ng o\u{0302}\u{0301}ng soi me\u{0302}\u{0300}m";
    let nfd_tags = suggest_highlight_term_tags(nfd_quote);
    let nfc_ref = normalize_vietnamese_nfc(nfd_quote);
    assert!(!nfd_tags.is_empty());
    for tag in &nfd_tags {
        assert!(nfc_ref.contains(tag));
    }
}

#[test]
fn list_library_books_sorts_opened_books_before_newer_unopened_imports() {
    let tmp = tempfile::tempdir().unwrap();
    let project_root = tmp.path().join("project");
    fs::create_dir_all(&project_root).unwrap();
    let layout = resolve_windows_data_root(&project_root).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let pdf_engine = shared_pdf_engine();

    let book_a_path = tmp.path().join("book_a.pdf");
    let book_b_path = tmp.path().join("book_b.pdf");
    fs::write(
        &book_a_path,
        build_test_pdf_with_info(&["A1", "A2"], Some("Book A"), Some("Author A")),
    )
    .unwrap();
    fs::write(
        &book_b_path,
        build_test_pdf_with_info(&["B1", "B2"], Some("Book B"), Some("Author B")),
    )
    .unwrap();

    let book_a = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &book_a_path,
        1_700_000_000_000,
    )
    .unwrap()
    .book;
    upsert_reading_position(&conn, &book_a.id, 1, 0, 1000, 1_700_000_010_000).unwrap();

    // Newer import with last_opened_ms = NULL must appear AFTER opened book_a
    let book_b = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &book_b_path,
        1_700_000_500_000,
    )
    .unwrap()
    .book;
    assert!(book_b.last_opened_ms.is_none());

    let ordered = list_library_books(&conn).unwrap();
    assert_eq!(ordered.len(), 2);
    assert_eq!(ordered[0].id, book_a.id);
    assert_eq!(ordered[0].last_read_page_index, Some(1));
    assert_eq!(ordered[0].highlight_count, 0);
    assert_eq!(ordered[1].id, book_b.id);
    assert_eq!(ordered[1].last_read_page_index, None);
    assert_eq!(ordered[1].highlight_count, 0);
}

#[test]
fn fresh_import_sets_updated_ms_zero_and_skips_book_metadata_outbox() {
    let tmp = tempfile::tempdir().unwrap();
    let project_root = tmp.path().join("project");
    fs::create_dir_all(&project_root).unwrap();
    let layout = resolve_windows_data_root(&project_root).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    ash_core::db::ensure_sync_device_state(&conn, 1_700_000_000_000).unwrap();
    let pdf_engine = shared_pdf_engine();

    let src_pdf = tmp.path().join("miller_raw.pdf");
    fs::write(
        &src_pdf,
        build_test_pdf_with_info(&["Airway Ch 1"], Some("Miller Raw"), Some("R. Miller")),
    )
    .unwrap();

    let imported = import_pdf_book_from_path(
        &mut conn,
        &layout,
        &pdf_engine,
        &src_pdf,
        1_700_000_000_000,
    )
    .unwrap();
    assert_eq!(imported.book.created_ms, 1_700_000_000_000);
    assert_eq!(imported.book.updated_ms, 0);

    let outbox_count_before: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sync_outbox WHERE event_type = 'book_metadata'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(outbox_count_before, 0);

    let updated = update_library_book_metadata(
        &mut conn,
        &imported.book.id,
        UpdateBookMetadataInput {
            title: "Miller's Anesthesia 9e".to_string(),
            authors: "Gropper".to_string(),
            citation_aliases: vec!["Miller 9e".to_string()],
            page_label_offset: 18,
        },
        1_700_000_050_000,
    )
    .unwrap();
    assert_eq!(updated.updated_ms, 1_700_000_050_000);

    let outbox_count_after: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sync_outbox WHERE event_type = 'book_metadata'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(outbox_count_after, 1);
}
