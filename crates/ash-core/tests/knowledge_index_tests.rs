use std::path::PathBuf;
use std::time::{Duration, Instant};

use ash_core::db::open_in_memory_database;
use ash_core::knowledge::{
    KnowledgeIndex, TermSourceKind, parse_reference_source, resolve_citation_against_books,
};
use ash_core::library::{LibraryBookRecord, PdfEngine};
use rusqlite::params;
use unicode_normalization::UnicodeNormalization;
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

fn build_pagelabels_pdf_bytes() -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");

    let mut offsets = [0usize; 12];
    offsets[1] = out.len();
    out.extend_from_slice(
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [ 0 << /S /r >> 2 << /S /D >> ] >> >>\nendobj\n",
    );

    offsets[2] = out.len();
    out.extend_from_slice(
        b"2 0 obj\n<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R 10 0 R] /Count 4 >>\nendobj\n",
    );

    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );

    for (i, text) in ["Front i", "Front ii", "Body 1", "Body 2"].iter().enumerate() {
        let page_obj = 4 + i * 2;
        let content_obj = page_obj + 1;
        offsets[page_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{page_obj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_obj} 0 R >>\nendobj\n"
            )
            .as_bytes(),
        );
        let stream = format!("BT /F1 18 Tf 72 720 Td ({text}) Tj ET");
        offsets[content_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{content_obj} 0 obj\n<< /Length {} >>\nstream\n{stream}\nendstream\nendobj\n",
                stream.len()
            )
            .as_bytes(),
        );
    }

    let xref_offset = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n", offsets.len()).as_bytes());
    out.extend_from_slice(b"0000000000 65535 f \n");
    for off in offsets.iter().skip(1) {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
            offsets.len()
        )
        .as_bytes(),
    );
    out
}

fn insert_test_book(
    conn: &rusqlite::Connection,
    id: &str,
    title: &str,
    page_count: i64,
    now_ms: i64,
) {
    let sha = "a".repeat(64);
    conn.execute(
        "INSERT INTO library_books (
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, created_ms, updated_ms
         ) VALUES (?1, ?2, 'Test Author', '[]', 0, ?3, ?4, ?5, ?6, ?6)",
        params![
            id,
            title,
            format!("library/books/{id}.pdf"),
            sha,
            page_count,
            now_ms,
        ],
    )
    .unwrap();
}

struct TestHighlight<'a> {
    id: &'a str,
    book_id: &'a str,
    page_index: i64,
    quoted_text: &'a str,
    note_text: &'a str,
    term_tags_json: &'a str,
    updated_ms: i64,
    deleted_at_ms: Option<i64>,
}

fn insert_test_highlight(conn: &rusqlite::Connection, hl: TestHighlight<'_>) {
    conn.execute(
        "INSERT INTO library_highlights (
            id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
            term_tags_json, created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, '[{\"x\":0.1,\"y\":0.2,\"w\":0.3,\"h\":0.05}]', 'amber', ?4, ?5, ?6, ?7, ?7, ?8)",
        params![
            hl.id,
            hl.book_id,
            hl.page_index,
            hl.quoted_text,
            hl.note_text,
            hl.term_tags_json,
            hl.updated_ms,
            hl.deleted_at_ms,
        ],
    )
    .unwrap();
}

fn insert_test_bookmark(
    conn: &rusqlite::Connection,
    id: &str,
    book_id: &str,
    page_index: i64,
    label: &str,
    updated_ms: i64,
    deleted_at_ms: Option<i64>,
) {
    conn.execute(
        "INSERT INTO library_bookmarks (
            id, book_id, page_index, label, created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)",
        params![id, book_id, page_index, label, updated_ms, deleted_at_ms],
    )
    .unwrap();
}

fn slice_utf16(input: &str, start_utf16: usize, end_utf16: usize) -> String {
    let units: Vec<u16> = input.encode_utf16().collect();
    String::from_utf16(&units[start_utf16..end_utf16]).unwrap()
}

#[test]
fn aho_corasick_enforces_vietnamese_boundaries_excludes_generic_bookmarks_and_emits_utf16_offsets() {
    let conn = open_in_memory_database().unwrap();
    let book_id = Uuid::new_v4().to_string();
    insert_test_book(&conn, &book_id, "Airway Textbook", 100, 1_700_000_000_000);

    insert_test_highlight(
        &conn,
        TestHighlight {
            id: "hl-1",
            book_id: &book_id,
            page_index: 12,
            quoted_text: "Nồng độ phế nang tối thiểu (MAC) và đặt nội khí quản thức tỉnh",
            note_text: "Chú ý khi gây mê",
            term_tags_json: r#"["MAC", "đặt nội khí quản"]"#,
            updated_ms: 1_700_000_001_000,
            deleted_at_ms: None,
        },
    );

    for (idx, generic_label) in [
        "Chapter 1",
        "Chương 2",
        "Mục lục",
        "Part IV",
        "Appendix 3",
        "Trang 12",
        "References",
        "Lời nói đầu",
        "ABC",
    ]
    .iter()
    .enumerate()
    {
        insert_test_bookmark(
            &conn,
            &format!("bm-gen-{idx}"),
            &book_id,
            idx as i64,
            generic_label,
            1_700_000_002_000,
            None,
        );
    }

    let index = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    assert_eq!(index.stats().unique_term_count, 2);

    let nfc_input =
        "Bệnh nhân có tiền sử stomach pain, nồng độ MAC 1.2, chỉ định Đặt nội khí quản thức tỉnh.";
    let nfc_spans = index.scan_text(nfc_input);
    assert_eq!(nfc_spans.len(), 2, "expected only MAC and Đặt nội khí quản, got {nfc_spans:?}");
    assert_eq!(nfc_spans[0].matched_text, "MAC");
    assert_eq!(
        slice_utf16(nfc_input, nfc_spans[0].start_utf16, nfc_spans[0].end_utf16),
        "MAC"
    );
    assert_eq!(nfc_spans[1].matched_text, "Đặt nội khí quản");
    assert_eq!(
        slice_utf16(nfc_input, nfc_spans[1].start_utf16, nfc_spans[1].end_utf16),
        "Đặt nội khí quản"
    );

    // NFD decomposed Vietnamese + leading surrogate-pair char to validate exact UTF-16 indexing.
    let nfd_input: String = format!("🩺 {nfc_input}").nfd().collect();
    let nfd_spans = index.scan_text(&nfd_input);
    assert_eq!(nfd_spans.len(), 2, "NFD input should match identically: {nfd_spans:?}");
    for span in &nfd_spans {
        assert_eq!(
            slice_utf16(&nfd_input, span.start_utf16, span.end_utf16),
            span.matched_text
        );
    }
    assert_eq!(
        nfd_spans[1].matched_text.nfc().collect::<String>(),
        "Đặt nội khí quản"
    );

    assert!(index.lookup_term("Chapter 1").is_empty());
    assert!(index.lookup_term("Chương 2").is_empty());
    assert!(index.lookup_term("Mục lục").is_empty());
    assert!(index.lookup_term("Part IV").is_empty());
    assert!(
        index
            .scan_text("Chapter 1 Chương 2 Mục lục Part IV")
            .is_empty()
    );
}

#[test]
fn cloze_syllable_does_not_match_compounds_unless_explicitly_tagged() {
    let conn = open_in_memory_database().unwrap();
    conn.execute_batch(
        "INSERT INTO flashcard_decks (id, name, created_ms, updated_ms)
         VALUES ('deck', 'Test', 1, 1);
         INSERT INTO flashcards (
            id, deck_id, card_type, front, back, cloze_template, source_kind, created_ms, updated_ms
         ) VALUES ('card', 'deck', 'cloze', 'Test', '', '{{c1::tiền}}', 'manual', 1, 1);",
    )
    .unwrap();

    let text = "tiền sử và tiền mê";
    let index = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    assert_eq!(index.scan_text(text), []);
    assert!(index.lookup_term("tiền").is_empty());

    insert_test_book(&conn, "book", "Test", 1, 1);
    insert_test_highlight(
        &conn,
        TestHighlight {
            id: "tag",
            book_id: "book",
            page_index: 0,
            quoted_text: text,
            note_text: "",
            term_tags_json: r#"["tiền"]"#,
            updated_ms: 2,
            deleted_at_ms: None,
        },
    );
    let index = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    assert_eq!(index.scan_text(text).len(), 2);
    let evidence = index.lookup_term("tiền");
    assert_eq!(evidence.len(), 1);
    assert_eq!(evidence[0].source_kind, TermSourceKind::HighlightTag);
}

#[test]
fn extracts_curated_terms_from_all_four_sources_and_ignores_soft_deleted_rows() {
    let conn = open_in_memory_database().unwrap();
    let book_id = Uuid::new_v4().to_string();
    insert_test_book(&conn, &book_id, "Pharmacology Manual", 200, 1_700_000_000_000);

    // 1. HighlightTag (active + soft-deleted)
    insert_test_highlight(
        &conn,
        TestHighlight {
            id: "hl-active",
            book_id: &book_id,
            page_index: 40,
            quoted_text: "Dantrolene is first-line therapy for malignant hyperthermia.",
            note_text: "2.5 mg/kg IV initial bolus",
            term_tags_json: r#"["Dantrolene"]"#,
            updated_ms: 1_700_000_010_000,
            deleted_at_ms: None,
        },
    );
    insert_test_highlight(
        &conn,
        TestHighlight {
            id: "hl-deleted",
            book_id: &book_id,
            page_index: 41,
            quoted_text: "SecretDeleted should never appear",
            note_text: "Deleted note",
            term_tags_json: r#"["SecretDeleted"]"#,
            updated_ms: 1_700_000_020_000,
            deleted_at_ms: Some(1_700_000_025_000),
        },
    );

    conn.execute(
        "INSERT INTO flashcard_decks (id, name, created_ms, updated_ms)
         VALUES ('deck-1', 'Anesthesia Core', 1700000000000, 1700000000000)",
        [],
    )
    .unwrap();

    // 2. ClozeAnswer (>= 3 chars passes; < 3 chars excluded; soft-deleted excluded)
    conn.execute(
        "INSERT INTO flashcards (
            id, deck_id, card_type, front, back, cloze_template, extra_note,
            source_kind, source_highlight_id, created_ms, updated_ms, deleted_at_ms
         ) VALUES
         ('card-cloze-1', 'deck-1', 'cloze', 'Cloze prompt', 'Depolarizing NMB',
          '{{c1::Succinylcholine::NMB}} causes fasciculations and {{c2::Ok}}.',
          'Avoid in hyperkalemia', 'library_highlight', 'hl-active', 1700000030000, 1700000030000, NULL),
         ('card-cloze-del', 'deck-1', 'cloze', 'Deleted cloze', 'Deleted',
          '{{c1::DeletedClozeTerm}} is deleted.', NULL, 'manual', NULL, 1700000031000, 1700000031000, 1700000032000)",
        [],
    )
    .unwrap();

    // 3. BasicCardFront (<= 60 chars passes; > 60 chars excluded; soft-deleted excluded)
    let long_front = "A".repeat(61);
    conn.execute(
        "INSERT INTO flashcards (
            id, deck_id, card_type, front, back, cloze_template, extra_note,
            source_kind, source_highlight_id, created_ms, updated_ms, deleted_at_ms
         ) VALUES
         ('card-basic-1', 'deck-1', 'basic', 'Sugammadex', 'Selective relaxant binding agent',
          NULL, NULL, 'manual', NULL, 1700000040000, 1700000040000, NULL),
         ('card-basic-long', 'deck-1', 'basic', ?1, 'Too long front',
          NULL, NULL, 'manual', NULL, 1700000041000, 1700000041000, NULL),
         ('card-basic-del', 'deck-1', 'basic', 'DeletedBasic', 'Deleted',
          NULL, NULL, 'manual', NULL, 1700000042000, 1700000042000, 1700000043000)",
        params![long_front],
    )
    .unwrap();

    // 4. Bookmark (>= 4 chars and non-generic passes; soft-deleted excluded)
    insert_test_bookmark(
        &conn,
        "bm-active",
        &book_id,
        88,
        "Phản vệ chu phẫu",
        1_700_000_050_000,
        None,
    );
    insert_test_bookmark(
        &conn,
        "bm-deleted",
        &book_id,
        89,
        "DeletedBookmark",
        1_700_000_060_000,
        Some(1_700_000_065_000),
    );

    let index = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    let stats = index.stats();
    assert_eq!(stats.unique_term_count, 4);
    assert_eq!(stats.evidence_count, 4);

    let dantrolene = index.lookup_term("dantrolene");
    assert_eq!(dantrolene.len(), 1);
    assert_eq!(dantrolene[0].source_kind, TermSourceKind::HighlightTag);
    assert_eq!(dantrolene[0].highlight_id.as_deref(), Some("hl-active"));

    let succ = index.lookup_term("Succinylcholine");
    assert_eq!(succ.len(), 1);
    assert_eq!(succ[0].source_kind, TermSourceKind::ClozeAnswer);
    assert_eq!(succ[0].book_id.as_deref(), Some(book_id.as_str()));
    assert_eq!(succ[0].page_index, Some(40));

    let sug = index.lookup_term("Sugammadex");
    assert_eq!(sug.len(), 1);
    assert_eq!(sug[0].source_kind, TermSourceKind::BasicCardFront);

    let anaphylaxis = index.lookup_term("phản vệ chu phẫu");
    assert_eq!(anaphylaxis.len(), 1);
    assert_eq!(anaphylaxis[0].source_kind, TermSourceKind::Bookmark);
    assert_eq!(anaphylaxis[0].page_index, Some(88));

    assert!(index.lookup_term("SecretDeleted").is_empty());
    assert!(index.lookup_term("Ok").is_empty());
    assert!(index.lookup_term(&long_front).is_empty());
    assert!(index.lookup_term("DeletedClozeTerm").is_empty());
    assert!(index.lookup_term("DeletedBasic").is_empty());
    assert!(index.lookup_term("DeletedBookmark").is_empty());

    let spans = index.scan_text(
        "Dantrolene và Succinylcholine, Sugammadex, xử trí Phản vệ chu phẫu (Ok, SecretDeleted).",
    );
    let matched_terms: Vec<&str> = spans.iter().map(|s| s.canonical_term.as_str()).collect();
    assert_eq!(
        matched_terms,
        vec![
            "dantrolene",
            "succinylcholine",
            "sugammadex",
            "phản vệ chu phẫu",
        ]
    );
}

#[test]
fn scans_medical_stem_in_under_1ms_and_returns_verbatim_evidence_only() {
    let conn = open_in_memory_database().unwrap();
    let book_id = Uuid::new_v4().to_string();
    insert_test_book(&conn, &book_id, "Miller's Anesthesia", 3000, 1_700_000_000_000);

    let mut terms: Vec<String> = vec![
        "Propofol".to_string(),
        "Sevoflurane".to_string(),
        "Rocuronium".to_string(),
    ];
    for i in 0..497 {
        terms.push(format!("AnesthesiaTerm{i:03}"));
    }
    let tags_json = serde_json::to_string(&terms).unwrap();
    let expected_quote = "Propofol decreases systemic vascular resistance and arterial blood pressure in a dose-dependent manner.";
    let expected_note = "Reduce induction dose in hypovolemic or elderly patients.";

    insert_test_highlight(
        &conn,
        TestHighlight {
            id: "hl-perf-1",
            book_id: &book_id,
            page_index: 1141,
            quoted_text: expected_quote,
            note_text: expected_note,
            term_tags_json: &tags_json,
            updated_ms: 1_700_000_100_000,
            deleted_at_ms: None,
        },
    );

    let index = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    assert_eq!(index.stats().unique_term_count, 500);

    let stem = "A 68-year-old man with severe aortic stenosis and coronary artery disease is scheduled for urgent laparoscopic cholecystectomy. Baseline blood pressure is 110/70 mmHg and heart rate is 72 bpm. Following preoxygenation with 100% oxygen, general anesthesia is induced with slow titrated Propofol and fentanyl, followed by Rocuronium for endotracheal intubation. Maintenance is initiated with Sevoflurane in oxygen and air while invasive arterial line monitoring is established. Five minutes after intubation, blood pressure drops to 74/42 mmHg without surgical stimulation. Arterial blood gas reveals normal hemoglobin and electrolytes. Which physiologic mechanism best explains the acute hemodynamic instability observed immediately following induction in this clinical scenario?";
    assert!(stem.chars().count() >= 750);

    // Warmup + average timing verification (< 1ms per scan across 500 terms)
    let warmup = index.scan_text(stem);
    assert_eq!(warmup.len(), 3);

    let iterations = 50u32;
    let start = Instant::now();
    for _ in 0..iterations {
        let spans = index.scan_text(stem);
        assert_eq!(spans.len(), 3);
    }
    let avg_elapsed = start.elapsed() / iterations;
    assert!(
        avg_elapsed < Duration::from_millis(1),
        "expected < 1ms average scan over 500 terms, took {avg_elapsed:?}"
    );

    let evidence = index.lookup_term("Propofol");
    assert_eq!(evidence.len(), 1);
    assert_eq!(evidence[0].quote_text, expected_quote);
    assert_eq!(evidence[0].note_text, expected_note);
    assert_eq!(evidence[0].book_id.as_deref(), Some(book_id.as_str()));
    assert_eq!(evidence[0].book_title.as_deref(), Some("Miller's Anesthesia"));
    assert_eq!(evidence[0].page_index, Some(1141));
    assert_eq!(evidence[0].highlight_id.as_deref(), Some("hl-perf-1"));
}

#[test]
fn parses_and_resolves_english_and_vietnamese_citations_against_aliases_and_page_labels() {
    let en = parse_reference_source("Miller's Anesthesia, 9th ed., Ch. 35, p. 1142");
    assert_eq!(en.book_hint, "Miller's Anesthesia");
    assert_eq!(en.printed_page.as_deref(), Some("1142"));
    assert_eq!(en.chapter_hint.as_deref(), Some("35"));

    let vi = parse_reference_source("Bài giảng Gây mê Hồi sức, Chương 4, tr. xiv");
    assert_eq!(vi.book_hint, "Bài giảng Gây mê Hồi sức");
    assert_eq!(vi.printed_page.as_deref(), Some("xiv"));
    assert_eq!(vi.chapter_hint.as_deref(), Some("4"));

    let miller_id = Uuid::new_v4();
    let vn_book_id = Uuid::new_v4();
    let books = vec![
        LibraryBookRecord {
            id: miller_id.to_string(),
            title: "Miller Textbook Complete".to_string(),
            authors: "Ronald Miller".to_string(),
            citation_aliases: vec!["Miller's Anesthesia".to_string(), "Miller 9e".to_string()],
            page_label_offset: 12,
            file_rel_path: format!("library/books/{miller_id}.pdf"),
            file_sha256: "b".repeat(64),
            page_count: 3000,
            file_size_bytes: 1024,
            last_opened_ms: None,
            created_ms: 1_700_000_000_000,
            updated_ms: 1_700_000_000_000,
            last_read_page_index: None,
            highlight_count: 0,
        },
        LibraryBookRecord {
            id: vn_book_id.to_string(),
            title: "Bài giảng Gây mê Hồi sức".to_string(),
            authors: "Bộ môn GMHS".to_string(),
            citation_aliases: vec!["Giao trinh GMHS".to_string()],
            page_label_offset: 4,
            file_rel_path: format!("library/books/{vn_book_id}.pdf"),
            file_sha256: "c".repeat(64),
            page_count: 16,
            file_size_bytes: 1024,
            last_opened_ms: None,
            created_ms: 1_700_000_000_000,
            updated_ms: 1_700_000_000_000,
            last_read_page_index: None,
            highlight_count: 0,
        },
    ];

    // Resolves via alias + page_label_offset without PdfEngine
    let resolved_en = resolve_citation_against_books(
        "Miller's Anesthesia, 9th ed., Ch. 35, p. 1142",
        &books,
        None,
    )
    .expect("Miller alias should resolve");
    assert_eq!(resolved_en.book_id, miller_id.to_string());
    assert_eq!(resolved_en.page_index, 1141 + 12);
    assert_eq!(resolved_en.printed_page.as_deref(), Some("1142"));

    // Unaccented citation resolves to Vietnamese-accented book title + offset fallback
    let resolved_vi_unaccented = resolve_citation_against_books(
        "Bai giang Gay me Hoi suc, Chuong 4, tr. 10",
        &books,
        None,
    )
    .expect("Unaccented Vietnamese citation should resolve");
    assert_eq!(resolved_vi_unaccented.book_id, vn_book_id.to_string());
    assert_eq!(resolved_vi_unaccented.page_index, 13);

    // Resolves via PdfEngine::resolve_printed_page_label when open, and falls back when BookNotOpen
    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("labels.pdf");
    std::fs::write(&pdf_path, build_pagelabels_pdf_bytes()).unwrap();
    let engine = PdfEngine::new(Some(win_pdfium_path()), 1024 * 1024).unwrap();
    engine.open_book(vn_book_id, pdf_path).unwrap();

    let resolved_roman = resolve_citation_against_books(
        "Bài giảng Gây mê Hồi sức, Chương 1, tr. ii",
        &books,
        Some(&engine),
    )
    .expect("Roman page label should resolve via PdfEngine");
    assert_eq!(resolved_roman.book_id, vn_book_id.to_string());
    assert_eq!(resolved_roman.page_index, 1);

    let resolved_body = resolve_citation_against_books(
        "Giao trinh GMHS, tr. 2",
        &books,
        Some(&engine),
    )
    .expect("Alias + decimal page label should resolve via PdfEngine");
    assert_eq!(resolved_body.page_index, 3);

    // BookNotOpen fallback (Ruling #3): Miller is not open in PdfEngine; must fall back cleanly
    // without failing and without evicting vn_book_id from the 2-doc pool.
    let resolved_not_open = resolve_citation_against_books(
        "Miller 9e, Ch. 35, p. 1142",
        &books,
        Some(&engine),
    )
    .expect("Closed book must fall back to offset calculation");
    assert_eq!(resolved_not_open.book_id, miller_id.to_string());
    assert_eq!(resolved_not_open.page_index, 1141 + 12);
    assert_eq!(engine.memory_stats().open_doc_count, 1);

    // Unmatched textbook returns None
    assert!(
        resolve_citation_against_books("Unrelated Textbook, p. 12", &books, Some(&engine)).is_none()
    );

    // Printed page exceeding page_count clamps safely to page_count - 1
    let clamped = resolve_citation_against_books(
        "Bài giảng Gây mê Hồi sức, tr. 999",
        &books,
        Some(&engine),
    )
    .expect("Clamped citation should still resolve");
    assert_eq!(clamped.page_index, 15);
}

#[test]
fn verifies_camel_case_serde_leftmost_longest_and_boundary_lengths() {
    let conn = open_in_memory_database().unwrap();
    let book_id = Uuid::new_v4().to_string();
    insert_test_book(&conn, &book_id, "Cẩm nang Đường thở", 50, 1_700_000_000_000);

    insert_test_highlight(
        &conn,
        TestHighlight {
            id: "hl-ll",
            book_id: &book_id,
            page_index: 3,
            quoted_text: "Đặt nội khí quản thức tỉnh",
            note_text: "Note",
            term_tags_json: r#"["khí quản", "đặt nội khí quản", "đệm"]"#,
            updated_ms: 1_700_000_001_000,
            deleted_at_ms: None,
        },
    );

    conn.execute(
        "INSERT INTO flashcard_decks (id, name, created_ms, updated_ms)
         VALUES ('deck-edge', 'Edge Deck', 1700000000000, 1700000000000)",
        [],
    )
    .unwrap();
    let exact_60_vn = "ệ".repeat(60);
    conn.execute(
        "INSERT INTO flashcards (
            id, deck_id, card_type, front, back, cloze_template,
            source_kind, created_ms, updated_ms
         ) VALUES
         ('card-60', 'deck-edge', 'basic', ?1, '60 Unicode chars', NULL, 'manual', 1700000002000, 1700000002000),
         ('card-cloze-3', 'deck-edge', 'cloze', 'Prompt', 'Back', '{{c1::Âm3}} {{c2::Âm}}', 'manual', 1700000003000, 1700000003000)",
        params![exact_60_vn],
    )
    .unwrap();

    let index = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    assert!(!index.lookup_term(&exact_60_vn).is_empty());
    assert!(!index.lookup_term("âm3").is_empty());
    assert!(index.lookup_term("âm").is_empty());

    // LeftmostLongest prefers "đặt nội khí quản" over "khí quản",
    // and non-canonical NFD order (dot below \u{0323} before circumflex \u{0302}) matches NFC "đệm".
    let weird_nfd = "Đặt nội khí quản và đe\u{0323}\u{0302}m.";
    let spans = index.scan_text(weird_nfd);
    assert_eq!(spans.len(), 2);
    assert_eq!(spans[0].canonical_term, "đặt nội khí quản");
    assert_eq!(spans[1].canonical_term, "đệm");
    assert_eq!(
        slice_utf16(weird_nfd, spans[1].start_utf16, spans[1].end_utf16),
        "đe\u{0323}\u{0302}m"
    );

    // Exact camelCase JSON contract check
    let span_json = serde_json::to_value(&spans[0]).unwrap();
    assert!(span_json.get("startUtf16").is_some());
    assert!(span_json.get("endUtf16").is_some());
    assert!(span_json.get("matchedText").is_some());
    assert!(span_json.get("canonicalTerm").is_some());
    assert!(span_json.get("evidenceCount").is_some());

    let stats_json = serde_json::to_value(index.stats()).unwrap();
    assert!(stats_json.get("uniqueTermCount").is_some());
    assert!(stats_json.get("evidenceCount").is_some());
    assert!(stats_json.get("buildMs").is_some());

    let ev = &index.lookup_term("đệm")[0];
    let ev_json = serde_json::to_value(ev).unwrap();
    assert_eq!(ev_json.get("sourceKind").unwrap(), "highlightTag");
    assert!(ev_json.get("sourceId").is_some());
    assert!(ev_json.get("bookId").is_some());
    assert!(ev_json.get("bookTitle").is_some());
    assert!(ev_json.get("pageIndex").is_some());
    assert!(ev_json.get("highlightId").is_some());
    assert!(ev_json.get("quoteText").is_some());
    assert!(ev_json.get("noteText").is_some());
    assert!(ev_json.get("extraContext").is_some());
    assert!(ev_json.get("updatedMs").is_some());

    let parsed = parse_reference_source("Cẩm nang Đường thở, Chương 2, tr. 4");
    let parsed_json = serde_json::to_value(&parsed).unwrap();
    assert!(parsed_json.get("raw").is_some());
    assert!(parsed_json.get("bookHint").is_some());
    assert!(parsed_json.get("printedPage").is_some());
    assert!(parsed_json.get("chapterHint").is_some());

    let book = LibraryBookRecord {
        id: book_id,
        title: "Cẩm nang Đường thở".to_string(),
        authors: String::new(),
        citation_aliases: vec![],
        page_label_offset: 0,
        file_rel_path: "library/books/test.pdf".to_string(),
        file_sha256: "d".repeat(64),
        page_count: 50,
        file_size_bytes: 100,
        last_opened_ms: None,
        created_ms: 0,
        updated_ms: 0,
        last_read_page_index: None,
        highlight_count: 0,
    };
    let resolved = resolve_citation_against_books("Cẩm nang Đường thở, tr. 4", &[book], None).unwrap();
    let res_json = serde_json::to_value(&resolved).unwrap();
    assert!(res_json.get("bookId").is_some());
    assert!(res_json.get("bookTitle").is_some());
    assert!(res_json.get("pageIndex").is_some());
    assert!(res_json.get("printedPage").is_some());
    assert!(res_json.get("confidence").is_some());
}

#[test]
fn falls_back_to_shorter_prefix_when_longer_match_fails_trailing_boundary() {
    let conn = open_in_memory_database().unwrap();
    let book_id = Uuid::new_v4().to_string();
    insert_test_book(&conn, &book_id, "Preoperative Risk", 100, 1_700_000_000_000);

    insert_test_highlight(
        &conn,
        TestHighlight {
            id: "hl-asa",
            book_id: &book_id,
            page_index: 5,
            quoted_text: "ASA physical status classification and Mallampati score",
            note_text: "Risk stratification",
            term_tags_json: r#"["ASA", "ASA I", "Mallampati", "Mallampati I"]"#,
            updated_ms: 1_700_000_001_000,
            deleted_at_ms: None,
        },
    );

    let index = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    let text = "Patient is ASA II with Mallampati II airway, unlike ASA I or Mallampati I.";
    let spans = index.scan_text(text);
    let pairs: Vec<(&str, &str)> = spans
        .iter()
        .map(|s| (s.matched_text.as_str(), s.canonical_term.as_str()))
        .collect();
    assert_eq!(
        pairs,
        vec![
            ("ASA", "asa"),
            ("Mallampati", "mallampati"),
            ("ASA I", "asa i"),
            ("Mallampati I", "mallampati i"),
        ]
    );
    for span in &spans {
        assert_eq!(
            slice_utf16(text, span.start_utf16, span.end_utf16),
            span.matched_text
        );
    }
}

#[test]
fn citation_resolution_is_alias_order_independent_and_preserves_section_page_labels() {
    // Regression: section-page labels starting with Roman letters must not be truncated
    for (raw, expected_page) in [
        ("Miller's Anesthesia, p. C-12", "C-12"),
        ("Miller's Anesthesia, p. I-12", "I-12"),
        ("Miller's Anesthesia, tr. D-5", "D-5"),
        ("Miller's Anesthesia, pp. 1142-1145", "1142"),
        ("Miller's Anesthesia, pp. xiv–xvi", "xiv"),
    ] {
        let parsed = parse_reference_source(raw);
        assert_eq!(
            parsed.printed_page.as_deref(),
            Some(expected_page),
            "unexpected printed_page for {raw:?}"
        );
    }

    // Regression: short partial alias before exact alias must not shadow the exact alias score
    let miller_id = Uuid::new_v4().to_string();
    let comp_id = Uuid::new_v4().to_string();
    let books = vec![
        LibraryBookRecord {
            id: miller_id.clone(),
            title: "Textbook Alpha".to_string(),
            authors: "Ronald Miller".to_string(),
            citation_aliases: vec![
                "Miller".to_string(),
                "Miller's Anesthesia".to_string(),
            ],
            page_label_offset: 0,
            file_rel_path: format!("library/books/{miller_id}.pdf"),
            file_sha256: "e".repeat(64),
            page_count: 2000,
            file_size_bytes: 100,
            last_opened_ms: None,
            created_ms: 0,
            updated_ms: 0,
            last_read_page_index: None,
            highlight_count: 0,
        },
        LibraryBookRecord {
            id: comp_id.clone(),
            title: "Textbook Beta".to_string(),
            authors: "Other".to_string(),
            citation_aliases: vec!["Miller's".to_string()],
            page_label_offset: 0,
            file_rel_path: format!("library/books/{comp_id}.pdf"),
            file_sha256: "f".repeat(64),
            page_count: 500,
            file_size_bytes: 100,
            last_opened_ms: None,
            created_ms: 0,
            updated_ms: 0,
            last_read_page_index: None,
            highlight_count: 0,
        },
    ];

    let resolved = resolve_citation_against_books("Miller's Anesthesia, p. 100", &books, None)
        .expect("exact alias should outrank shorter partial alias on competing book");
    assert_eq!(resolved.book_id, miller_id);
    assert_eq!(resolved.confidence, "alias");
    assert_eq!(resolved.page_index, 99);
}

#[test]
fn resolves_real_gmhs_multi_source_pdf_pp_book_pp_and_edition_preference() {
    let miller_9_id = Uuid::new_v4().to_string();
    let miller_10_id = Uuid::new_v4().to_string();
    let mm_7_id = Uuid::new_v4().to_string();
    let oxford_5_id = Uuid::new_v4().to_string();
    let mgh_10_id = Uuid::new_v4().to_string();
    let gtpnt_id = Uuid::new_v4().to_string();

    let make_book = |id: &str, title: &str, offset: i32, aliases: Vec<&str>| LibraryBookRecord {
        id: id.to_string(),
        title: title.to_string(),
        authors: "Anesthesia Reference".to_string(),
        citation_aliases: aliases.into_iter().map(str::to_string).collect(),
        page_label_offset: offset,
        file_rel_path: format!("library/books/{id}.pdf"),
        file_sha256: "a".repeat(64),
        page_count: 3500,
        file_size_bytes: 2048,
        last_opened_ms: None,
        created_ms: 0,
        updated_ms: 0,
        last_read_page_index: None,
        highlight_count: 0,
    };

    let books = vec![
        make_book(&miller_9_id, "Miller's Anesthesia 9th Ed", 10, vec![]),
        make_book(&miller_10_id, "Miller's Anesthesia 10th Ed", 15, vec![]),
        make_book(
            &mm_7_id,
            "Morgan & Mikhail's Clinical Anesthesiology 7th Ed",
            25,
            vec![],
        ),
        make_book(
            &oxford_5_id,
            "Oxford Handbook of Anaesthesia 5th Ed",
            21,
            vec![],
        ),
        make_book(
            &mgh_10_id,
            "MGH Clinical Anesthesia Procedures 10th Ed",
            30,
            vec![],
        ),
        make_book(
            &gtpnt_id,
            "Giáo trình Gây mê Hồi sức",
            8,
            vec!["Giáo trình Gây mê Hồi sức (ĐHYK Phạm Ngọc Thạch)"],
        ),
    ];

    // Edition preference: 10th Ed must outrank 9th Ed when both exist
    let miller_10 = resolve_citation_against_books(
        "Miller's Anesthesia 10th Ed, Ch. 53: Anesthesia for Neurologic Surgery and Neurointerventions (book pp. 1740-1783.e9)",
        &books,
        None,
    )
    .expect("Miller 10th Ed book pp. citation should resolve");
    assert_eq!(miller_10.book_id, miller_10_id);
    assert_eq!(miller_10.printed_page.as_deref(), Some("1740"));
    assert_eq!(miller_10.page_index, 1739 + 15);

    // Direct PDF pp. bypasses page_label_offset (25 must NOT be added to 966)
    let mm_resolved = resolve_citation_against_books(
        "Morgan & Mikhail's Clinical Anesthesiology 7th Ed, Ch. 27: Anesthesia for Neurosurgery (PDF pp. 966-996)",
        &books,
        None,
    )
    .expect("Morgan & Mikhail PDF pp. should resolve");
    assert_eq!(mm_resolved.book_id, mm_7_id);
    assert_eq!(mm_resolved.page_index, 965);
    assert_eq!(mm_resolved.printed_page.as_deref(), Some("PDF 966"));

    // Both printed and direct PDF in Oxford: direct PDF wins for page_index while preserving printed_page
    let ox_resolved = resolve_citation_against_books(
        "Oxford Handbook of Anaesthesia 5th Ed, Ch. 21: Neurosurgery (pp. 557-588, PDF 578-609)",
        &books,
        None,
    )
    .expect("Oxford dual pp/PDF citation should resolve");
    assert_eq!(ox_resolved.book_id, oxford_5_id);
    assert_eq!(ox_resolved.page_index, 577);
    assert_eq!(ox_resolved.printed_page.as_deref(), Some("557"));

    // Multi-source citation where first source is unmatched slide/guideline: resolves later textbook with ITS OWN page (no slide page leak)
    let multi_no_leak = resolve_citation_against_books(
        "Cập nhật điều trị tăng áp lực nội sọ - BS.CK2 Nguyễn Ngọc Anh - 2026) — Slide 14; MGH Clinical Anesthesia Procedures 10th Ed, Chapter 26: Anesthesia for Abdominal Surgery (PDF pp. 464-477)",
        &books,
        None,
    )
    .expect("Second source in multi-source citation should resolve cleanly");
    assert_eq!(multi_no_leak.book_id, mgh_10_id);
    assert_eq!(multi_no_leak.page_index, 463);

    // Multi-source where Slide 4 appears before a chapter-only textbook reference: never leaks "4" onto textbook
    let chapter_only_no_leak = resolve_citation_against_books(
        "Rối loạn cân bằng kiềm – toan - PGS.TS.BS Nguyễn Thị Thanh · Slide 14; Miller's Anesthesia 10th Ed., Ch. 43",
        &books,
        None,
    )
    .expect("Textbook without page in multi-source must not inherit slide number from source 0");
    assert_eq!(chapter_only_no_leak.book_id, miller_10_id);
    assert_eq!(chapter_only_no_leak.page_index, 0);
    assert_eq!(chapter_only_no_leak.printed_page, None);

    // Vietnamese textbook with Bài 9 + PDF pp. 83-91
    let gtpnt_resolved = resolve_citation_against_books(
        "Giáo trình Gây mê Hồi sức (ĐHYK Phạm Ngọc Thạch), Bài 9: ĐẠI CƯƠNG GÂY TÊ (PDF pp. 83-91)",
        &books,
        None,
    )
    .expect("Giáo trình GMHS Bài 9 should resolve directly to PDF page 83");
    assert_eq!(gtpnt_resolved.book_id, gtpnt_id);
    assert_eq!(gtpnt_resolved.page_index, 82);

    // Bracketed Mục citation
    let parsed_muc = parse_reference_source(
        "Tăng áp lực nội sọ: Sinh lý bệnh & Điều trị (Bài đọc) - BS.CK2 Nguyễn Ngọc Anh · Mục 2",
    );
    assert_eq!(parsed_muc.chapter_hint.as_deref(), Some("2"));
    assert!(!parsed_muc.book_hint.is_empty());
}
