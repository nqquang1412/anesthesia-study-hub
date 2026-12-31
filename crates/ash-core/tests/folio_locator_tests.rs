use ash_core::backup::{
    BackupOptions, create_backup_zip, inspect_backup_zip, is_clean_first_install,
};
use ash_core::db::{open_database, open_in_memory_database};
use ash_core::knowledge::{
    resolve_citation_against_books, resolve_citation_against_books_in_dir,
};
use ash_core::library::{
    CitationPageLookupRequest, FOLIO_CACHE_FILE, LibraryBookRecord, PageResolutionSource,
    PdfEngine,
};
use ash_storage::resolve_windows_data_root;
use serde_json::json;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use uuid::Uuid;

static PDFIUM_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static SHARED_ENGINE: OnceLock<Mutex<Option<Arc<PdfEngine>>>> = OnceLock::new();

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

struct TestEngineGuard {
    _lock: MutexGuard<'static, ()>,
    engine: Arc<PdfEngine>,
}

impl Drop for TestEngineGuard {
    fn drop(&mut self) {
        let _ = self.engine.close_all_books();
    }
}

fn acquire_engine() -> TestEngineGuard {
    let lock = PDFIUM_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let engine = {
        let mut slot = SHARED_ENGINE
            .get_or_init(|| Mutex::new(None))
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        Arc::clone(
            slot.get_or_insert_with(|| {
                Arc::new(PdfEngine::new(Some(win_pdfium_path()), 512 * 1024).unwrap())
            }),
        )
    };
    let _ = engine.close_all_books();
    TestEngineGuard {
        _lock: lock,
        engine,
    }
}

fn acquire_exclusive_pdfium_lock() -> MutexGuard<'static, ()> {
    let lock = PDFIUM_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let mut slot = SHARED_ENGINE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    *slot = None;
    lock
}

#[derive(Clone)]
struct PageItem<'a> {
    x_pt: f32,
    y_pt: f32,
    text: &'a str,
}

fn item<'a>(x_pt: f32, y_pt: f32, text: &'a str) -> PageItem<'a> {
    PageItem { x_pt, y_pt, text }
}

fn escape_pdf(s: &str) -> String {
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

fn finalize_pdf(mut out: Vec<u8>, offsets: &[usize], extra_trailer: &str) -> Vec<u8> {
    let xref_offset = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", offsets.len()).as_bytes());
    for &off in &offsets[1..] {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R{extra_trailer} >>\nstartxref\n{xref_offset}\n%%EOF\n",
            offsets.len()
        )
        .as_bytes(),
    );
    out
}

fn build_pdf(pages: &[Vec<PageItem<'_>>], bookmarks: &[(&str, usize)]) -> Vec<u8> {
    let mut out = b"%PDF-1.4\n".to_vec();
    let page_count = pages.len();
    let has_outlines = !bookmarks.is_empty();
    let outline_root = 4 + page_count * 2;
    let total_objs = if has_outlines {
        outline_root + bookmarks.len()
    } else {
        3 + page_count * 2
    };
    let mut offsets = vec![0usize; total_objs + 1];

    let kids = (0..page_count)
        .map(|i| format!("{} 0 R", 4 + i * 2))
        .collect::<Vec<_>>()
        .join(" ");

    offsets[1] = out.len();
    if has_outlines {
        out.extend_from_slice(
            format!("1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Outlines {outline_root} 0 R >>\nendobj\n")
                .as_bytes(),
        );
    } else {
        out.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    }

    offsets[2] = out.len();
    out.extend_from_slice(
        format!("2 0 obj\n<< /Type /Pages /Kids [{kids}] /Count {page_count} >>\nendobj\n")
            .as_bytes(),
    );

    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );

    for (i, items) in pages.iter().enumerate() {
        let page_obj = 4 + i * 2;
        let content_obj = page_obj + 1;
        offsets[page_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{page_obj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_obj} 0 R >>\nendobj\n"
            )
            .as_bytes(),
        );
        let mut stream = String::new();
        for it in items {
            stream.push_str(&format!(
                "BT /F1 10.0 Tf {:.1} {:.1} Td ({}) Tj ET\n",
                it.x_pt,
                it.y_pt,
                escape_pdf(it.text)
            ));
        }
        offsets[content_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{content_obj} 0 obj\n<< /Length {} >>\nstream\n{}endstream\nendobj\n",
                stream.len(),
                stream
            )
            .as_bytes(),
        );
    }

    if has_outlines {
        let first_bm = outline_root + 1;
        let last_bm = outline_root + bookmarks.len();
        offsets[outline_root] = out.len();
        out.extend_from_slice(
            format!(
                "{outline_root} 0 obj\n<< /Type /Outlines /First {first_bm} 0 R /Last {last_bm} 0 R /Count {} >>\nendobj\n",
                bookmarks.len()
            )
            .as_bytes(),
        );
        for (idx, (title, target_page)) in bookmarks.iter().enumerate() {
            let bm_obj = first_bm + idx;
            let page_obj = 4 + target_page * 2;
            let mut nav = String::new();
            if idx > 0 {
                nav.push_str(&format!(" /Prev {} 0 R", bm_obj - 1));
            }
            if idx + 1 < bookmarks.len() {
                nav.push_str(&format!(" /Next {} 0 R", bm_obj + 1));
            }
            offsets[bm_obj] = out.len();
            out.extend_from_slice(
                format!(
                    "{bm_obj} 0 obj\n<< /Title ({}) /Parent {outline_root} 0 R{nav} /Dest [{page_obj} 0 R /Fit] >>\nendobj\n",
                    escape_pdf(title)
                )
                .as_bytes(),
            );
        }
    }

    finalize_pdf(out, &offsets, "")
}

/// Minimal PDF with a Standard `/Encrypt` dictionary so PDFium rejects opening without a password.
fn build_encrypted_stub_pdf() -> Vec<u8> {
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = vec![0usize; 6];
    offsets[1] = out.len();
    out.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    offsets[2] = out.len();
    out.extend_from_slice(b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n",
    );
    offsets[4] = out.len();
    out.extend_from_slice(
        b"4 0 obj\n<< /Filter /Standard /V 1 /R 2 /O <00112233445566778899AABBCCDDEEFF00112233445566778899AABBCCDDEEFF> /U <00112233445566778899AABBCCDDEEFF00112233445566778899AABBCCDDEEFF> /P -4 >>\nendobj\n",
    );
    offsets[5] = out.len();
    out.extend_from_slice(b"5 0 obj\n<< >>\nendobj\n");
    finalize_pdf(out, &offsets, " /Encrypt 4 0 R /ID [<01> <01>]")
}

fn make_book_record(id: Uuid, title: &str, page_count: u32, offset: i32) -> LibraryBookRecord {
    LibraryBookRecord {
        id: id.to_string(),
        title: title.to_string(),
        authors: String::new(),
        citation_aliases: vec![title.to_string()],
        page_label_offset: offset,
        file_rel_path: format!("library/books/{id}.pdf"),
        file_sha256: "a".repeat(64),
        page_count,
        file_size_bytes: 0,
        highlight_count: 0,
        last_read_page_index: None,
        last_opened_ms: None,
        created_ms: 1,
        updated_ms: 1,
    }
}

#[test]
fn resolves_margin_folios_with_epages_missing_roman_figure_noise_and_toc() {
    let pages: Vec<Vec<PageItem<'_>>> = vec![
        vec![item(200.0, 420.0, "Synthetic Cover")],
        vec![item(550.0, 764.0, "i"), item(100.0, 500.0, "Preface")],
        vec![item(42.0, 764.0, "ii"), item(100.0, 500.0, "Contributors")],
        vec![item(550.0, 764.0, "iii"), item(100.0, 500.0, "Contents")],
        // TOC page with misleading right-column numbers (must be rejected by slope/monotonicity)
        vec![
            item(550.0, 764.0, "10"),
            item(550.0, 740.0, "50"),
            item(550.0, 716.0, "120"),
            item(80.0, 764.0, "Chapter 1"),
        ],
        // Ch 1 opener: bottom-left folio "1", distracting body figure numbers "12" & "20"
        vec![
            item(42.0, 36.0, "1"),
            item(100.0, 720.0, "Chapter 1"),
            item(260.0, 400.0, "Fig 12"),
            item(320.0, 360.0, "20"),
        ],
        vec![item(42.0, 764.0, "2"), item(300.0, 764.0, "1"), item(200.0, 450.0, "10")],
        vec![item(550.0, 764.0, "3"), item(300.0, 764.0, "1"), item(200.0, 450.0, "15")],
        vec![item(42.0, 764.0, "4"), item(300.0, 764.0, "1"), item(200.0, 450.0, "2024")],
        // Mid-chapter inserted .e pages
        vec![item(540.0, 36.0, "4.e1"), item(100.0, 500.0, "References")],
        vec![item(42.0, 764.0, "4.e2"), item(100.0, 500.0, "References")],
        vec![item(540.0, 36.0, "4.e3"), item(100.0, 500.0, "References")],
        // Ch 2 opener: MISSING folio (uniquely page 5 between 4.e3 and 6)
        vec![item(100.0, 720.0, "Chapter 2"), item(200.0, 400.0, "Figure 10")],
        vec![item(42.0, 764.0, "6"), item(300.0, 764.0, "2")],
        vec![item(550.0, 764.0, "7"), item(300.0, 764.0, "2"), item(240.0, 380.0, "3"), item(310.0, 380.0, "10")],
        vec![item(42.0, 764.0, "8"), item(300.0, 764.0, "2")],
        vec![item(540.0, 36.0, "8.e1"), item(100.0, 500.0, "References")],
        vec![item(42.0, 764.0, "8.e2"), item(100.0, 500.0, "References")],
        vec![item(42.0, 36.0, "9"), item(100.0, 720.0, "Chapter 3")],
        vec![item(42.0, 764.0, "10"), item(300.0, 764.0, "3")],
        vec![item(550.0, 764.0, "11"), item(300.0, 764.0, "3")],
    ];
    let bookmarks = [
        ("1. First Chapter", 5),
        ("2. Second Chapter", 12),
        ("3. Third Chapter", 18),
    ];

    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("synthetic.pdf");
    std::fs::write(&pdf_path, build_pdf(&pages, &bookmarks)).unwrap();

    let guard = acquire_engine();
    let engine = &guard.engine;
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    for (label, expected) in [
        ("1", 5),
        ("4", 8),
        ("4.e2", 10),
        ("5", 12),
        ("6", 13),
        ("10", 19),
    ] {
        let res = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id,
                file_path: None,
                file_sha256: None,
                printed_label: Some(label),
                chapter_hint: None,
                page_label_offset: 5,
            })
            .unwrap()
            .unwrap();
        assert_eq!(res.page_index, expected, "label={label}");
        assert!(!res.approximate, "label={label}");
        assert_eq!(res.source, PageResolutionSource::Margin, "label={label}");
    }

    for sha in [Some("sha-synth-roman"), Some("sha-synth-roman")] {
        let roman_res = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id,
                file_path: None,
                file_sha256: sha,
                printed_label: Some("ii"),
                chapter_hint: None,
                page_label_offset: 5,
            })
            .unwrap()
            .unwrap();
        assert_eq!(roman_res.page_index, 2);
        assert!(roman_res.approximate);
        assert_eq!(roman_res.source, PageResolutionSource::Margin);
    }

    // Out-of-range page "20" (only appears inside figure on idx 5): clamps to end + approximate.
    let oob = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id,
            file_path: None,
            file_sha256: None,
            printed_label: Some("20"),
            chapter_hint: None,
            page_label_offset: 5,
        })
        .unwrap()
        .unwrap();
    assert_eq!(oob.page_index, 20);
    assert!(oob.approximate);

    // Chapter-only citation resolves via TOC.
    let ch_only = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id,
            file_path: None,
            file_sha256: None,
            printed_label: None,
            chapter_hint: Some("3"),
            page_label_offset: 5,
        })
        .unwrap()
        .unwrap();
    assert_eq!(ch_only.page_index, 18);
    assert!(!ch_only.approximate);
    assert_eq!(ch_only.source, PageResolutionSource::Toc);
}

#[test]
fn resolves_dual_footer_and_handles_ambiguous_gap_and_textless_pdf() {
    let tmp = tempfile::tempdir().unwrap();
    let guard = acquire_engine();
    let engine = &guard.engine;

    // 1) Dual-number bottom-center footer (book page + resetting chapter page) + constant header
    let book_nums: Vec<String> = (1..=15).map(|n| n.to_string()).collect();
    let ch_nums: Vec<String> = (0..15).map(|i| ((i % 5) + 1).to_string()).collect();
    let dual_pages: Vec<Vec<PageItem<'_>>> = (0..15)
        .map(|i| {
            vec![
                item(260.0, 764.0, "9"),
                item(295.0, 32.0, &book_nums[i]),
                item(320.0, 32.0, &ch_nums[i]),
            ]
        })
        .collect();
    let dual_pdf = tmp.path().join("dual.pdf");
    std::fs::write(&dual_pdf, build_pdf(&dual_pages, &[])).unwrap();
    let dual_id = Uuid::new_v4();
    engine.open_book(dual_id, dual_pdf).unwrap();
    let dual_res = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: dual_id,
            file_path: None,
            file_sha256: None,
            printed_label: Some("12"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .unwrap();
    assert_eq!(dual_res.page_index, 11);
    assert!(!dual_res.approximate);
    assert_eq!(dual_res.source, PageResolutionSource::Margin);

    // 2) Ambiguous missing-number gap: 3 unnumbered pages between "2" and "4" -> approximate
    let gap_pages = vec![
        vec![item(42.0, 764.0, "1")],
        vec![item(550.0, 764.0, "2")],
        vec![item(200.0, 400.0, "Blank A")],
        vec![item(200.0, 400.0, "Blank B")],
        vec![item(200.0, 400.0, "Blank C")],
        vec![item(42.0, 764.0, "4")],
        vec![item(550.0, 764.0, "5")],
    ];
    let gap_pdf = tmp.path().join("gap.pdf");
    std::fs::write(&gap_pdf, build_pdf(&gap_pages, &[])).unwrap();
    let gap_id = Uuid::new_v4();
    engine.open_book(gap_id, gap_pdf).unwrap();
    let gap_res = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: gap_id,
            file_path: None,
            file_sha256: None,
            printed_label: Some("3"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .unwrap();
    assert!((1..=5).contains(&gap_res.page_index));
    assert!(gap_res.approximate);

    // 3) Textless/scanned PDF with TOC -> TOC approximate fallback; without TOC -> offset approximate fallback
    let empty_pages: Vec<Vec<PageItem<'_>>> = vec![vec![]; 6];
    let scanned_pdf = tmp.path().join("scanned.pdf");
    std::fs::write(&scanned_pdf, build_pdf(&empty_pages, &[("Chapter 2: Airway", 3)])).unwrap();
    let scanned_id = Uuid::new_v4();
    engine.open_book(scanned_id, scanned_pdf).unwrap();

    let with_toc = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: scanned_id,
            file_path: None,
            file_sha256: None,
            printed_label: Some("42"),
            chapter_hint: Some("2"),
            page_label_offset: 1,
        })
        .unwrap()
        .unwrap();
    assert_eq!(with_toc.page_index, 3);
    assert!(with_toc.approximate);
    assert_eq!(with_toc.source, PageResolutionSource::Toc);

    let no_toc = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: scanned_id,
            file_path: None,
            file_sha256: None,
            printed_label: Some("4"),
            chapter_hint: None,
            page_label_offset: 1,
        })
        .unwrap()
        .unwrap();
    assert_eq!(no_toc.page_index, 4);
    assert!(no_toc.approximate);
    assert_eq!(no_toc.source, PageResolutionSource::Offset);
}

#[test]
fn handles_corrupt_locked_oob_and_already_open_books_without_eviction() {
    let tmp = tempfile::tempdir().unwrap();
    let books_dir = tmp.path().join("library").join("books");
    std::fs::create_dir_all(&books_dir).unwrap();

    let guard = acquire_engine();
    let engine = &guard.engine;

    // 1) Corrupt/truncated PDF -> falls back safely to offset and flags page_approximate = true
    let corrupt_id = Uuid::new_v4();
    std::fs::write(books_dir.join(format!("{corrupt_id}.pdf")), b"%PDF-1.4 truncated junk").unwrap();
    let corrupt_book = make_book_record(corrupt_id, "Corrupt Manual", 20, 2);

    let corrupt_res = resolve_citation_against_books_in_dir(
        "Corrupt Manual, tr. 5",
        std::slice::from_ref(&corrupt_book),
        Some(engine),
        Some(tmp.path()),
    )
    .expect("corrupt PDF must still return approximate fallback");
    assert_eq!(corrupt_res.page_index, 6);
    assert!(corrupt_res.page_approximate);

    // 2) Password-locked PDF -> falls back safely to offset and flags page_approximate = true
    let locked_id = Uuid::new_v4();
    std::fs::write(books_dir.join(format!("{locked_id}.pdf")), build_encrypted_stub_pdf()).unwrap();
    let locked_book = make_book_record(locked_id, "Locked Manual", 20, 3);

    let locked_res = resolve_citation_against_books_in_dir(
        "Locked Manual, tr. 5",
        std::slice::from_ref(&locked_book),
        Some(engine),
        Some(tmp.path()),
    )
    .expect("locked PDF must still return approximate fallback");
    assert_eq!(locked_res.page_index, 7);
    assert!(locked_res.page_approximate);

    // 3) Non-existent printed page AND out-of-range explicit PDF page -> clamp + page_approximate = true
    let valid_pages: Vec<Vec<PageItem<'_>>> = (1..=8)
        .map(|n| vec![item(42.0, 764.0, Box::leak(n.to_string().into_boxed_str()))])
        .collect();
    let valid_id = Uuid::new_v4();
    let valid_path = books_dir.join(format!("{valid_id}.pdf"));
    std::fs::write(&valid_path, build_pdf(&valid_pages, &[])).unwrap();
    let valid_book = make_book_record(valid_id, "Valid Book", 8, 0);

    let oob_printed = resolve_citation_against_books_in_dir(
        "Valid Book, tr. 9999",
        std::slice::from_ref(&valid_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(oob_printed.page_index, 7);
    assert!(oob_printed.page_approximate);

    let oob_pdf = resolve_citation_against_books_in_dir(
        "Valid Book (PDF pp. 9999)",
        std::slice::from_ref(&valid_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(oob_pdf.page_index, 7);
    assert!(oob_pdf.page_approximate);

    // 4) Book already open in another pane (plus 2-doc pool at MAX_OPEN_DOCUMENTS=2):
    // resolving on open book OR a 3rd closed book must NOT evict open books!
    let other_a = Uuid::new_v4();
    let other_b = Uuid::new_v4();
    let path_a = tmp.path().join("a.pdf");
    let path_b = tmp.path().join("b.pdf");
    std::fs::write(&path_a, build_pdf(&valid_pages, &[])).unwrap();
    std::fs::write(&path_b, build_pdf(&valid_pages, &[])).unwrap();
    engine.open_book(other_a, path_a).unwrap();
    engine.open_book(other_b, path_b).unwrap();
    assert_eq!(engine.memory_stats().open_doc_count, 2);

    // Resolve 3rd closed book while pool is full (2/2): must succeed and keep open_doc_count == 2
    let third_res = resolve_citation_against_books_in_dir(
        "Valid Book, tr. 6",
        std::slice::from_ref(&valid_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(third_res.page_index, 5);
    assert!(!third_res.page_approximate);
    assert_eq!(engine.memory_stats().open_doc_count, 2);
    // Both previously open books remain open and renderable without re-opening!
    assert!(engine.extract_page_text_layout(other_a, 0).is_ok());
    assert!(engine.extract_page_text_layout(other_b, 0).is_ok());

    // Now open valid_book itself (simulating reading it in another pane) and resolve again
    engine.open_book(valid_id, valid_path).unwrap();
    let open_res = resolve_citation_against_books_in_dir(
        "Valid Book, tr. 4",
        std::slice::from_ref(&valid_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(open_res.page_index, 3);
    assert!(!open_res.page_approximate);
    assert!(engine.extract_page_text_layout(valid_id, 3).is_ok());
}

fn build_pdf_with_page_labels(page_count: usize, page_labels_nums: &str) -> Vec<u8> {
    let mut out = b"%PDF-1.4\n".to_vec();
    let total_objs = 3 + page_count * 2;
    let mut offsets = vec![0usize; total_objs + 1];
    let kids = (0..page_count)
        .map(|i| format!("{} 0 R", 4 + i * 2))
        .collect::<Vec<_>>()
        .join(" ");

    offsets[1] = out.len();
    out.extend_from_slice(
        format!(
            "1 0 obj\n<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [{page_labels_nums}] >> >>\nendobj\n"
        )
        .as_bytes(),
    );
    offsets[2] = out.len();
    out.extend_from_slice(
        format!("2 0 obj\n<< /Type /Pages /Kids [{kids}] /Count {page_count} >>\nendobj\n")
            .as_bytes(),
    );
    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );
    for i in 0..page_count {
        let page_obj = 4 + i * 2;
        let content_obj = page_obj + 1;
        offsets[page_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{page_obj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_obj} 0 R >>\nendobj\n"
            )
            .as_bytes(),
        );
        offsets[content_obj] = out.len();
        out.extend_from_slice(
            format!("{content_obj} 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n")
                .as_bytes(),
        );
    }
    finalize_pdf(out, &offsets, "")
}

#[test]
fn page_labels_pdf_missing_en_label_falls_back_to_base_approximate() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("labels.pdf");
    // idx 0..3 -> Roman i..iv, idx 4..18 -> Arabic 1..15 (so printed "10" is idx 13).
    std::fs::write(
        &pdf_path,
        build_pdf_with_page_labels(19, "0 << /S /r >> 4 << /S /D >>"),
    )
    .unwrap();
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    // Exact Roman label "ii" in /PageLabels -> idx 1, approximate=false (both scan and cached)
    for _ in 0..2 {
        let roman_hit = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id,
                file_path: None,
                file_sha256: Some("sha-labels"),
                printed_label: Some("ii"),
                chapter_hint: None,
                page_label_offset: 0,
            })
            .unwrap()
            .expect("exact Roman /PageLabels hit");
        assert_eq!(roman_hit.page_index, 1);
        assert!(!roman_hit.approximate);
        assert_eq!(roman_hit.source, PageResolutionSource::Labels);
    }

    // Exact label "10" -> idx 13, approximate=false
    let exact_hit = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id,
            file_path: None,
            file_sha256: Some("sha-labels"),
            printed_label: Some("10"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .expect("exact /PageLabels hit");
    assert_eq!(exact_hit.page_index, 13);
    assert!(!exact_hit.approximate);
    assert_eq!(exact_hit.source, PageResolutionSource::Labels);

    // Missing ".e2" label in /PageLabels -> must retry base "10" and report approximate=true
    let en_hit = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id,
            file_path: None,
            file_sha256: Some("sha-labels"),
            printed_label: Some("10.e2"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .expect("missing .e2 in /PageLabels must fall back to base page 10");
    assert_eq!(en_hit.page_index, 13);
    assert!(en_hit.approximate);
    assert_eq!(en_hit.source, PageResolutionSource::Labels);
}

#[test]
fn closed_book_growing_en_drift_and_cache_invalidation_on_sha_or_store_change() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let store_a = tempfile::tempdir().unwrap();
    let store_b = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(store_a.path().join("library").join("books")).unwrap();
    std::fs::create_dir_all(store_b.path().join("library").join("books")).unwrap();

    // Store A: front matter (2 pages) + pp. 1..5 + 5.e1, 5.e2 + pp. 6..10 + 10.e1..10.e3 + pp. 11..15
    let labels_a = [
        "", "", "1", "2", "3", "4", "5", "5.e1", "5.e2", "6", "7", "8", "9", "10", "10.e1",
        "10.e2", "10.e3", "11", "12", "13", "14", "15",
    ];
    let pages_a: Vec<Vec<PageItem<'_>>> = labels_a
        .iter()
        .enumerate()
        .map(|(i, lbl)| {
            if lbl.is_empty() {
                vec![]
            } else {
                vec![item(if i % 2 == 0 { 42.0 } else { 540.0 }, 764.0, lbl)]
            }
        })
        .collect();
    let book_id = Uuid::new_v4();
    std::fs::write(
        store_a
            .path()
            .join("library")
            .join("books")
            .join(format!("{book_id}.pdf")),
        build_pdf(&pages_a, &[]),
    )
    .unwrap();
    let mut book_a = make_book_record(book_id, "Miller Drift", labels_a.len() as u32, 2);
    book_a.file_sha256 = "a".repeat(64);

    // Book is CLOSED: without data_root, old fixed offset lands on 14 - 1 + 2 = 15 (wrong!)
    let without_dir = resolve_citation_against_books(
        "Miller Drift, tr. 14",
        std::slice::from_ref(&book_a),
        Some(engine),
    )
    .unwrap();
    assert_eq!(without_dir.page_index, 15);
    assert!(without_dir.page_approximate);

    // With data_root on CLOSED book: exact shifted page idx=20 ("14") and idx=15 ("10.e2")
    let closed_p14 = resolve_citation_against_books_in_dir(
        "Miller Drift, tr. 14",
        std::slice::from_ref(&book_a),
        Some(engine),
        Some(store_a.path()),
    )
    .unwrap();
    assert_eq!(closed_p14.page_index, 20);
    assert!(!closed_p14.page_approximate);

    let closed_e2 = resolve_citation_against_books_in_dir(
        "Miller Drift, tr. 10.e2",
        std::slice::from_ref(&book_a),
        Some(engine),
        Some(store_a.path()),
    )
    .unwrap();
    assert_eq!(closed_e2.page_index, 15);
    assert!(!closed_e2.page_approximate);

    // Store B (same book_id, DIFFERENT SHA and different store): 4 extra .eN pages before 14 -> idx=24
    let labels_b = [
        "", "", "1", "2", "3", "4", "5", "5.e1", "5.e2", "5.e3", "5.e4", "6", "7", "8", "9", "10",
        "10.e1", "10.e2", "10.e3", "10.e4", "10.e5", "11", "12", "13", "14", "15",
    ];
    let pages_b: Vec<Vec<PageItem<'_>>> = labels_b
        .iter()
        .enumerate()
        .map(|(i, lbl)| {
            if lbl.is_empty() {
                vec![]
            } else {
                vec![item(if i % 2 == 0 { 42.0 } else { 540.0 }, 764.0, lbl)]
            }
        })
        .collect();
    std::fs::write(
        store_b
            .path()
            .join("library")
            .join("books")
            .join(format!("{book_id}.pdf")),
        build_pdf(&pages_b, &[]),
    )
    .unwrap();
    let mut book_b = make_book_record(book_id, "Miller Drift", labels_b.len() as u32, 2);
    book_b.file_sha256 = "b".repeat(64);

    let after_sha_change = resolve_citation_against_books_in_dir(
        "Miller Drift, tr. 14",
        std::slice::from_ref(&book_b),
        Some(engine),
        Some(store_b.path()),
    )
    .unwrap();
    assert_eq!(after_sha_change.page_index, 24);
    assert!(!after_sha_change.page_approximate);

    // Simulate store restore (close_all_books clears folio cache) with same book_id back to Store A
    engine.close_all_books().unwrap();
    let after_store_restore = resolve_citation_against_books_in_dir(
        "Miller Drift, tr. 14",
        std::slice::from_ref(&book_a),
        Some(engine),
        Some(store_a.path()),
    )
    .unwrap();
    assert_eq!(after_store_restore.page_index, 20);
    assert!(!after_store_restore.page_approximate);
}

#[test]
fn resource_sources_resolves_en_label_and_closed_book_drift() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(tmp.path().join("library").join("books")).unwrap();

    let labels = [
        "", "", "1", "2", "3", "4", "5", "5.e1", "5.e2", "6", "7", "8", "9", "10", "10.e1",
        "10.e2", "11", "12", "13", "14",
    ];
    let pages: Vec<Vec<PageItem<'_>>> = labels
        .iter()
        .enumerate()
        .map(|(i, lbl)| {
            if lbl.is_empty() {
                vec![]
            } else {
                vec![item(if i % 2 == 0 { 42.0 } else { 540.0 }, 764.0, lbl)]
            }
        })
        .collect();
    let book_id = Uuid::new_v4();
    let pdf_path = tmp
        .path()
        .join("library")
        .join("books")
        .join(format!("{book_id}.pdf"));
    std::fs::write(&pdf_path, build_pdf(&pages, &[])).unwrap();

    let mut conn = open_in_memory_database().unwrap();
    ash_core::resources::ensure(&mut conn).unwrap();
    conn.execute(
        "INSERT INTO library_books(
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, created_ms, updated_ms
        ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, 1)",
        rusqlite::params![
            book_id.to_string(),
            "Miller's Anesthesia",
            "Miller",
            "[\"Miller's Anesthesia\"]",
            2i32,
            format!("library/books/{book_id}.pdf"),
            "c".repeat(64),
            labels.len() as u32
        ],
    )
    .unwrap();

    let item_id = Uuid::new_v4().to_string();
    let payload = json!({
        "title": "Nguồn Miller .e2",
        "kind": "osce",
        "scope": "QA",
        "tags": "QA",
        "sources": [
            {"sourceId": "s-en", "title": "Miller's Anesthesia", "version": "10", "location": "tr. 10.e2", "edition": "10", "author": "Miller", "checked": "2026-12-25", "rights": "QA"},
            {"sourceId": "s-drift", "title": "Miller's Anesthesia", "version": "10", "location": "tr. 14", "edition": "10", "author": "Miller", "checked": "2026-12-25", "rights": "QA"},
            {"sourceId": "s-oob", "title": "Miller's Anesthesia", "version": "10", "location": "tr. 9999", "edition": "10", "author": "Miller", "checked": "2026-12-25", "rights": "QA"},
            {"sourceId": "s-ch-notoc", "title": "Miller's Anesthesia", "version": "10", "location": "Chương 7", "edition": "10", "author": "Miller", "checked": "2026-12-25", "rights": "QA"},
            {"sourceId": "s-sec-notoc", "title": "Miller's Anesthesia", "version": "10", "location": "Mục 1, 3, 5", "edition": "10", "author": "Miller", "checked": "2026-12-25", "rights": "QA"}
        ],
        "nodes": [
            {"id": "A", "kind": "end", "prompt": "P", "answer": "A", "source": "s-en", "edges": []}
        ]
    });
    let tx = conn.transaction().unwrap();
    let saved = ash_core::resources::execute(
        &tx,
        "resource_save",
        &json!({"requestId": Uuid::new_v4().to_string(), "itemId": item_id, "payload": payload, "confirmed": true}),
        10_000,
        None,
    )
    .unwrap();
    let rev_id = saved["revisionId"].as_str().unwrap().to_string();

    // 1) CLOSED book via prepare_resource_source_lookup + resolve_resource_source_matches (outside tx, with data_root)
    let lookup_drift = ash_core::resources::prepare_resource_source_lookup(
        &tx,
        &json!({"itemId": item_id, "revisionId": rev_id, "source": "s-drift"}),
    )
    .unwrap();
    let lookup_en = ash_core::resources::prepare_resource_source_lookup(
        &tx,
        &json!({"itemId": item_id, "revisionId": rev_id, "source": "s-en"}),
    )
    .unwrap();
    let lookup_oob = ash_core::resources::prepare_resource_source_lookup(
        &tx,
        &json!({"itemId": item_id, "revisionId": rev_id, "source": "s-oob"}),
    )
    .unwrap();
    let lookup_ch_notoc = ash_core::resources::prepare_resource_source_lookup(
        &tx,
        &json!({"itemId": item_id, "revisionId": rev_id, "source": "s-ch-notoc"}),
    )
    .unwrap();
    let lookup_sec_notoc = ash_core::resources::prepare_resource_source_lookup(
        &tx,
        &json!({"itemId": item_id, "revisionId": rev_id, "source": "s-sec-notoc"}),
    )
    .unwrap();
    tx.commit().unwrap();

    // Book is strictly CLOSED in PdfEngine -> must match exact shifted pages with data_root!
    let drift_matches = ash_core::resources::resolve_resource_source_matches(
        &lookup_drift,
        Some(engine),
        Some(tmp.path()),
    );
    assert_eq!(drift_matches.len(), 1);
    assert_eq!(drift_matches[0].page_index, 19);
    assert!(!drift_matches[0].page_approximate);

    let en_matches = ash_core::resources::resolve_resource_source_matches(
        &lookup_en,
        Some(engine),
        Some(tmp.path()),
    );
    assert_eq!(en_matches.len(), 1);
    assert_eq!(en_matches[0].page_index, 15);
    assert!(!en_matches[0].page_approximate);

    let oob_matches = ash_core::resources::resolve_resource_source_matches(
        &lookup_oob,
        Some(engine),
        Some(tmp.path()),
    );
    assert_eq!(oob_matches.len(), 1);
    assert_eq!(oob_matches[0].page_index, 19);
    assert!(oob_matches[0].page_approximate);

    // Chapter/section-only sources when PDF has NO TOC must return empty ("Chưa khớp") instead of fake PDF page 1
    assert!(
        ash_core::resources::resolve_resource_source_matches(
            &lookup_ch_notoc,
            Some(engine),
            Some(tmp.path()),
        )
        .is_empty(),
        "Chương 7 on PDF without TOC must not fabricate PDF page 1"
    );
    assert!(
        ash_core::resources::resolve_resource_source_matches(
            &lookup_sec_notoc,
            Some(engine),
            Some(tmp.path()),
        )
        .is_empty(),
        "Mục 1, 3, 5 on PDF without TOC must not fabricate PDF page 1"
    );

    // 2) Also verify execute("resource_sources") with open book resolves tr. 10.e2 cleanly
    engine.open_book(book_id, pdf_path).unwrap();
    let tx2 = conn.transaction().unwrap();
    let exec_en = ash_core::resources::execute(
        &tx2,
        "resource_sources",
        &json!({"itemId": item_id, "revisionId": rev_id, "source": "s-en"}),
        10_000,
        Some(engine),
    )
    .unwrap();
    tx2.commit().unwrap();
    let arr = exec_en.as_array().expect("resource_sources array");
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["pageIndex"], 15);
    assert_eq!(arr[0]["pageApproximate"], false);
}

#[test]
fn corrupt_sample_page_is_skipped_without_failing_book() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();

    // 1) 10-page PDF where middle sample page idx=5 (also page_count/2 in /PageLabels probe)
    // points to a corrupt/non-existent object (9999 0 R), while all other pages carry "100".."109".
    let build_pdf_with_corrupt_mid_page = |with_labels: bool| -> Vec<u8> {
        let total_pages = 10usize;
        let corrupt_idx = 5usize;
        let valid_count = total_pages - 1;
        let total_objs = 3 + valid_count * 2;
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut offsets = vec![0usize; total_objs + 1];
        let mut kids = Vec::with_capacity(total_pages);
        let mut obj_slot = 0usize;
        for idx in 0..total_pages {
            if idx == corrupt_idx {
                kids.push("9999 0 R".to_string());
            } else {
                kids.push(format!("{} 0 R", 4 + obj_slot * 2));
                obj_slot += 1;
            }
        }

        offsets[1] = out.len();
        if with_labels {
            out.extend_from_slice(
                b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [0 << /S /D /St 100 >>] >> >>\nendobj\n",
            );
        } else {
            out.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
        }
        offsets[2] = out.len();
        out.extend_from_slice(
            format!(
                "2 0 obj\n<< /Type /Pages /Kids [{}] /Count {total_pages} >>\nendobj\n",
                kids.join(" ")
            )
            .as_bytes(),
        );
        offsets[3] = out.len();
        out.extend_from_slice(
            b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        );
        let mut slot = 0usize;
        for idx in 0..total_pages {
            if idx == corrupt_idx {
                continue;
            }
            let page_obj = 4 + slot * 2;
            let content_obj = page_obj + 1;
            slot += 1;
            offsets[page_obj] = out.len();
            out.extend_from_slice(
                format!(
                    "{page_obj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_obj} 0 R >>\nendobj\n"
                )
                .as_bytes(),
            );
            let label = (100 + idx).to_string();
            let x = if idx % 2 == 0 { 42.0 } else { 540.0 };
            let stream = format!("BT /F1 11 Tf 1 0 0 1 {x} 764 Tm ({label}) Tj ET\n");
            offsets[content_obj] = out.len();
            out.extend_from_slice(
                format!(
                    "{content_obj} 0 obj\n<< /Length {} >>\nstream\n{stream}endstream\nendobj\n",
                    stream.len()
                )
                .as_bytes(),
            );
        }
        finalize_pdf(out, &offsets, "")
    };

    let margin_path = tmp.path().join("corrupt-sample-margin.pdf");
    std::fs::write(&margin_path, build_pdf_with_corrupt_mid_page(false)).unwrap();
    let margin_id = Uuid::new_v4();
    engine.open_book(margin_id, margin_path).unwrap();
    let res_margin = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: margin_id,
            file_path: None,
            file_sha256: Some("sha-corrupt-sample-margin"),
            printed_label: Some("107"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .expect("skipping corrupt sample page 5 must still resolve valid page 107");
    assert_eq!(res_margin.page_index, 7);
    assert!(!res_margin.approximate);
    assert_eq!(res_margin.source, PageResolutionSource::Margin);

    let labels_path = tmp.path().join("corrupt-sample-labels.pdf");
    std::fs::write(&labels_path, build_pdf_with_corrupt_mid_page(true)).unwrap();
    let labels_id = Uuid::new_v4();
    engine.open_book(labels_id, labels_path).unwrap();
    let res_labels = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: labels_id,
            file_path: None,
            file_sha256: Some("sha-corrupt-sample-labels"),
            printed_label: Some("107"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .expect("skipping corrupt page 5 in /PageLabels must still resolve valid page 107");
    assert_eq!(res_labels.page_index, 7);
    assert!(!res_labels.approximate);
    assert_eq!(res_labels.source, PageResolutionSource::Labels);
}

#[test]
fn margin_heading_numbers_and_roman_folios_never_silently_misresolve() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();

    // 29-page PDF without printed "1":
    // - idx 0..8: front matter with Roman section headings ("I.", "II.", "VI") and stray
    //   margin section numbers "1" at idx 2 (initial sample) and idx 5 (bisection probe).
    // - idx 9: unnumbered Chapter 1 opener (logical page 1).
    // - idx 10..28: printed Arabic pages "2".."20".
    let mut pages: Vec<Vec<PageItem<'_>>> = vec![vec![item(200.0, 420.0, "Cover")]; 29];
    pages[1] = vec![item(550.0, 764.0, "I."), item(100.0, 500.0, "Section I")];
    pages[2] = vec![item(42.0, 764.0, "1"), item(100.0, 500.0, "Outline 1")];
    pages[3] = vec![item(550.0, 764.0, "II."), item(100.0, 500.0, "Section II")];
    pages[5] = vec![item(550.0, 764.0, "1"), item(100.0, 500.0, "Table 1")];
    pages[6] = vec![item(42.0, 764.0, "VI"), item(100.0, 500.0, "Part VI")];
    pages[9] = vec![item(100.0, 700.0, "Chapter 1 Opener")];
    let body_labels: Vec<String> = (2..=20).map(|n| n.to_string()).collect();
    for (offset, lbl) in body_labels.iter().enumerate() {
        let idx = 10 + offset;
        let x = if idx % 2 == 0 { 42.0 } else { 550.0 };
        pages[idx] = vec![item(x, 764.0, lbl), item(120.0, 500.0, "Body")];
    }

    let pdf_path = tmp.path().join("order-and-roman.pdf");
    std::fs::write(&pdf_path, build_pdf(&pages, &[])).unwrap();
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    // 1) Immediate lookup of missing printed "1" on cold cache -> must warn approximate=true.
    let cold_one = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id,
            file_path: None,
            file_sha256: Some("sha-cold-1"),
            printed_label: Some("1"),
            chapter_hint: None,
            page_label_offset: 9,
        })
        .unwrap()
        .unwrap();
    assert!(cold_one.approximate, "cold missing '1' must be approximate: {cold_one:?}");
    assert_eq!(cold_one.page_index, 9);

    // 2) Lookup "5" first (exact idx 13), then "1" (twice, testing scan + cached lookup):
    //    must NOT accept stray "1" at idx 2 or idx 5 as exact, and must NOT poison anchors.
    let hit_five = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id,
            file_path: None,
            file_sha256: Some("sha-after-5"),
            printed_label: Some("5"),
            chapter_hint: None,
            page_label_offset: 9,
        })
        .unwrap()
        .unwrap();
    assert_eq!(hit_five.page_index, 13);
    assert!(!hit_five.approximate);

    for pass in 0..2 {
        let after_five_one = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id,
                file_path: None,
                file_sha256: Some("sha-after-5"),
                printed_label: Some("1"),
                chapter_hint: None,
                page_label_offset: 9,
            })
            .unwrap()
            .unwrap();
        assert!(
            after_five_one.approximate,
            "pass {pass}: '1' after '5' must never silently open wrong page: {after_five_one:?}"
        );
        assert_eq!(after_five_one.page_index, cold_one.page_index);
    }

    // 3) Margin Roman numerals ("i", "ii", "vi") must always flag approximate=true
    //    both on first scan and on warm lookup_cached_exact.
    for pass in 0..2 {
        for rom in ["i", "ii", "vi"] {
            let r = engine
                .resolve_citation_page(CitationPageLookupRequest {
                    book_id,
                    file_path: None,
                    file_sha256: Some("sha-roman-margin"),
                    printed_label: Some(rom),
                    chapter_hint: None,
                    page_label_offset: 9,
                })
                .unwrap()
                .unwrap();
            assert!(
                r.approximate,
                "pass {pass} roman={rom}: margin Roman must be approximate: {r:?}"
            );
        }
    }
}

#[test]
fn persists_folio_cache_across_restart_without_rescanning_and_preserves_clean_first_install() {
    let _lock = acquire_exclusive_pdfium_lock();
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let folio_cache_path = layout.db_dir.join(FOLIO_CACHE_FILE);

    // 1) Engine init must stay strictly lazy so clean first install remains untouched.
    let engine1 = PdfEngine::new_with_folio_cache(
        Some(win_pdfium_path()),
        512 * 1024,
        Some(folio_cache_path.clone()),
    )
    .unwrap();
    assert!(
        is_clean_first_install(&layout).unwrap(),
        "lazy folio cache init must preserve is_clean_first_install == true"
    );
    assert!(
        !folio_cache_path.exists(),
        "pdf_folio_cache.json must not be created at startup"
    );

    let pdf_path = tmp.path().join("persisted-labels.pdf");
    // idx 0..3 -> Roman i..iv, idx 4..18 -> Arabic 1..15 ("10" = idx 13, "ii" = idx 1, "5" = idx 8)
    std::fs::write(
        &pdf_path,
        build_pdf_with_page_labels(19, "0 << /S /r >> 4 << /S /D >>"),
    )
    .unwrap();
    let sha_a = "A".repeat(64);
    let sha_b = "b".repeat(64);

    let hit1 = engine1
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: Uuid::new_v4(),
            file_path: Some(&pdf_path),
            file_sha256: Some(&sha_a),
            printed_label: Some("10"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .expect("initial /PageLabels lookup must resolve");
    assert_eq!(hit1.page_index, 13);
    assert!(!hit1.approximate);
    assert_eq!(hit1.source, PageResolutionSource::Labels);
    assert_eq!(engine1.folio_full_scan_count(), 1);
    assert!(
        folio_cache_path.is_file(),
        "pdf_folio_cache.json must be written after first full scan"
    );
    drop(engine1);

    // 2) Restart: fresh engine hydrates BookFolioCache from disk with 0 full scans
    //    for both previously queried and other labels in the same /PageLabels table.
    let engine2 = PdfEngine::new_with_folio_cache(
        Some(win_pdfium_path()),
        512 * 1024,
        Some(folio_cache_path.clone()),
    )
    .unwrap();
    let restarted_book_id = Uuid::new_v4();
    for (label, expected_idx) in [("10", 13u32), ("ii", 1u32), ("5", 8u32)] {
        let hit = engine2
            .resolve_citation_page(CitationPageLookupRequest {
                book_id: restarted_book_id,
                file_path: Some(&pdf_path),
                file_sha256: Some(&sha_a.to_ascii_lowercase()),
                printed_label: Some(label),
                chapter_hint: None,
                page_label_offset: 0,
            })
            .unwrap()
            .unwrap();
        assert_eq!(hit.page_index, expected_idx, "label={label}");
        assert!(!hit.approximate, "label={label}");
        assert_eq!(hit.source, PageResolutionSource::Labels, "label={label}");
    }
    assert_eq!(
        engine2.folio_full_scan_count(),
        0,
        "restarted engine must hydrate persisted /PageLabels without rescanning"
    );

    // 3) Different SHA must miss disk cache and perform a new scan.
    let hit_b = engine2
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: Uuid::new_v4(),
            file_path: Some(&pdf_path),
            file_sha256: Some(&sha_b),
            printed_label: Some("10"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .unwrap();
    assert_eq!(hit_b.page_index, 13);
    assert!(!hit_b.approximate);
    assert_eq!(engine2.folio_full_scan_count(), 1);
    drop(engine2);

    // 4) Corrupt JSON on disk must self-heal silently on next restart.
    std::fs::write(&folio_cache_path, b"{corrupt json!!!").unwrap();
    let engine3 = PdfEngine::new_with_folio_cache(
        Some(win_pdfium_path()),
        512 * 1024,
        Some(folio_cache_path.clone()),
    )
    .unwrap();
    let recovered = engine3
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: Uuid::new_v4(),
            file_path: Some(&pdf_path),
            file_sha256: Some(&sha_a),
            printed_label: Some("10"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .unwrap();
    assert_eq!(recovered.page_index, 13);
    assert!(!recovered.approximate);
    assert_eq!(engine3.folio_full_scan_count(), 1);
    drop(engine3);

    // 5) Disposable pdf_folio_cache.json must never leak into backup ZIPs.
    let conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let backup_zip = layout.backups_dir.join("manual_backup_test.zip");
    create_backup_zip(
        &conn,
        &layout,
        &backup_zip,
        BackupOptions::default(),
        "2026-12-31T12:00:00Z",
    )
    .unwrap();
    let manifest = inspect_backup_zip(&backup_zip).unwrap();
    assert!(
        !manifest
            .files
            .iter()
            .any(|f| f.path.contains(FOLIO_CACHE_FILE)),
        "backup manifest must exclude {FOLIO_CACHE_FILE}"
    );
    let zip_file = std::fs::File::open(&backup_zip).unwrap();
    let mut archive = zip::ZipArchive::new(zip_file).unwrap();
    for i in 0..archive.len() {
        let entry = archive.by_index(i).unwrap();
        let entry_name = entry.name().unwrap();
        assert!(
            !entry_name.contains(FOLIO_CACHE_FILE),
            "backup zip entry leaked {FOLIO_CACHE_FILE}: {entry_name}"
        );
    }
}

#[test]
fn roman_page_locator_uses_monotonic_chain_to_reject_front_matter_noise() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();

    // Cover/front matter contains out-of-order "X" (idx 1) and "V" (idx 2),
    // followed by monotonic preface "i".."v", "x" (idx 3..8), then body "1".."10".
    let mut pages: Vec<Vec<PageItem<'_>>> = vec![
        vec![item(200.0, 420.0, "Textbook Cover")],
        vec![item(550.0, 764.0, "X"), item(100.0, 500.0, "Edition X")],
        vec![item(42.0, 764.0, "V"), item(100.0, 500.0, "Series V")],
        vec![item(550.0, 764.0, "i"), item(100.0, 500.0, "Preface")],
        vec![item(42.0, 764.0, "ii"), item(100.0, 500.0, "Contributors")],
        vec![item(550.0, 764.0, "iii"), item(100.0, 500.0, "Foreword")],
        vec![item(42.0, 764.0, "iv"), item(100.0, 500.0, "Contents")],
        vec![item(550.0, 764.0, "v"), item(100.0, 500.0, "Contents cont.")],
        vec![item(42.0, 764.0, "x"), item(100.0, 500.0, "Abbreviations")],
    ];
    let body_labels: Vec<String> = (1..=10).map(|n| n.to_string()).collect();
    for (offset, lbl) in body_labels.iter().enumerate() {
        let idx = 9 + offset;
        let x = if idx % 2 == 0 { 42.0 } else { 550.0 };
        pages.push(vec![item(x, 764.0, lbl), item(120.0, 500.0, "Body")]);
    }

    let pdf_path = tmp.path().join("roman-monotonic.pdf");
    std::fs::write(&pdf_path, build_pdf(&pages, &[])).unwrap();
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    for pass in 0..2 {
        let res_v = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id,
                file_path: None,
                file_sha256: Some("sha-roman-chain"),
                printed_label: Some("v"),
                chapter_hint: None,
                page_label_offset: 9,
            })
            .unwrap()
            .expect("roman 'v' must resolve");
        assert_eq!(res_v.page_index, 7, "pass {pass}: must skip stray 'V' at idx 2");
        assert!(res_v.approximate, "pass {pass}");
        assert_eq!(res_v.source, PageResolutionSource::Margin, "pass {pass}");

        let res_x = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id,
                file_path: None,
                file_sha256: Some("sha-roman-chain"),
                printed_label: Some("x"),
                chapter_hint: None,
                page_label_offset: 9,
            })
            .unwrap()
            .expect("roman 'x' must resolve");
        assert_eq!(res_x.page_index, 8, "pass {pass}: must skip stray 'X' at idx 1");
        assert!(res_x.approximate, "pass {pass}");
        assert_eq!(res_x.source, PageResolutionSource::Margin, "pass {pass}");
    }
}

#[test]
fn reset_numbering_books_downgrade_to_approximate_for_page_labels_and_margins() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();

    // Case A: /PageLabels resetting from 1 (0..4 -> "1".."5", 5..9 -> "1".."5")
    let labels_path = tmp.path().join("reset-labels.pdf");
    std::fs::write(
        &labels_path,
        build_pdf_with_page_labels(10, "0 << /S /D >> 5 << /S /D >>"),
    )
    .unwrap();
    let labels_book = Uuid::new_v4();
    engine.open_book(labels_book, labels_path).unwrap();

    for pass in 0..2 {
        let res = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id: labels_book,
                file_path: None,
                file_sha256: Some("sha-reset-labels"),
                printed_label: Some("2"),
                chapter_hint: None,
                page_label_offset: 0,
            })
            .unwrap()
            .expect("duplicate /PageLabels '2' must resolve");
        assert_eq!(res.page_index, 1, "pass {pass}");
        assert!(
            res.approximate,
            "pass {pass}: duplicate /PageLabels must stay approximate"
        );
        assert_eq!(res.source, PageResolutionSource::Labels, "pass {pass}");
    }

    // Case B: Margin folios 1..8 followed by reset 1..8 (no /PageLabels)
    let nums: Vec<String> = (1..=8).map(|n| n.to_string()).collect();
    let mut margin_pages: Vec<Vec<PageItem<'_>>> = Vec::with_capacity(16);
    for section in 0..2 {
        for (i, lbl) in nums.iter().enumerate() {
            let idx = section * 8 + i;
            let x = if idx % 2 == 0 { 42.0 } else { 550.0 };
            margin_pages.push(vec![item(x, 764.0, lbl), item(120.0, 500.0, "Section body")]);
        }
    }
    let margin_path = tmp.path().join("reset-margins.pdf");
    std::fs::write(&margin_path, build_pdf(&margin_pages, &[])).unwrap();
    let margin_book = Uuid::new_v4();
    engine.open_book(margin_book, margin_path).unwrap();

    for pass in 0..2 {
        let res = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id: margin_book,
                file_path: None,
                file_sha256: Some("sha-reset-margins"),
                printed_label: Some("3"),
                chapter_hint: None,
                page_label_offset: 0,
            })
            .unwrap()
            .expect("resetting margin folio '3' must resolve");
        assert!(
            res.page_index == 2 || res.page_index == 10,
            "pass {pass}: unexpected page_index {}",
            res.page_index
        );
        assert!(
            res.approximate,
            "pass {pass}: resetting margin book must downgrade to approximate"
        );
        assert_eq!(res.source, PageResolutionSource::Margin, "pass {pass}");
    }
}

#[test]
fn duplicate_toc_chapters_downgrade_to_approximate_while_unique_stays_exact() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();

    let pages: Vec<Vec<PageItem<'_>>> = (0..14)
        .map(|i| vec![item(120.0, 500.0, Box::leak(format!("Page {i}").into_boxed_str()))])
        .collect();
    let bookmarks = [
        ("Chapter 1: Part A", 2),
        ("Chapter 2: Unique", 6),
        ("Chapter 1: Part B", 10),
    ];
    let pdf_path = tmp.path().join("dup-toc.pdf");
    std::fs::write(&pdf_path, build_pdf(&pages, &bookmarks)).unwrap();
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    for pass in 0..2 {
        let dup = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id,
                file_path: None,
                file_sha256: Some("sha-dup-toc"),
                printed_label: None,
                chapter_hint: Some("1"),
                page_label_offset: 0,
            })
            .unwrap()
            .expect("duplicate chapter 1 must resolve");
        assert_eq!(dup.page_index, 2, "pass {pass}");
        assert!(
            dup.approximate,
            "pass {pass}: duplicate TOC chapter must be approximate"
        );
        assert_eq!(dup.source, PageResolutionSource::Toc, "pass {pass}");

        let unique = engine
            .resolve_citation_page(CitationPageLookupRequest {
                book_id,
                file_path: None,
                file_sha256: Some("sha-dup-toc"),
                printed_label: None,
                chapter_hint: Some("2"),
                page_label_offset: 0,
            })
            .unwrap()
            .expect("unique chapter 2 must resolve");
        assert_eq!(unique.page_index, 6, "pass {pass}");
        assert!(
            !unique.approximate,
            "pass {pass}: unique TOC chapter must stay exact"
        );
        assert_eq!(unique.source, PageResolutionSource::Toc, "pass {pass}");
    }
}
