use ash_core::db::open_in_memory_database;
use ash_core::knowledge::{
    resolve_citation_against_books, resolve_citation_against_books_in_dir,
};
use ash_core::library::{
    CitationPageLookupRequest, LibraryBookRecord, PageResolutionSource, PdfEngine,
};
use serde_json::json;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use uuid::Uuid;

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
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    static ENGINE: OnceLock<Arc<PdfEngine>> = OnceLock::new();
    let lock = LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let engine = Arc::clone(ENGINE.get_or_init(|| {
        let dll = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("src-tauri")
            .join("vendor")
            .join("pdfium")
            .join("win-x64")
            .join("pdfium.dll");
        Arc::new(PdfEngine::new(Some(dll), 512 * 1024).unwrap())
    }));
    let _ = engine.close_all_books();
    TestEngineGuard {
        _lock: lock,
        engine,
    }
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
        ("ii", 2),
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
fn resolves_all_r1_builtin_locations_and_disagreeing_printed_vs_pdf_pages() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();
    let books_dir = tmp.path().join("library").join("books");
    std::fs::create_dir_all(&books_dir).unwrap();

    // 1) Synthetic Miller: 1,200 pages with /PageLabels so printed "814" is at idx 1097 (PDF 1098),
    // while TOC bookmarks exist for BOTH Chapter 17 (idx 576, trapping Apfel S2 if Miller leaked!)
    // and Chapter 28 (idx 1091, PDF 1092).
    let miller_id = Uuid::new_v4();
    let miller_pdf = {
        let page_count = 1200usize;
        let outline_root = 4 + page_count * 2;
        let bm17_obj = outline_root + 1;
        let bm28_obj = outline_root + 2;
        let total_objs = bm28_obj;
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut offsets = vec![0usize; total_objs + 1];
        let kids = (0..page_count)
            .map(|i| format!("{} 0 R", 4 + i * 2))
            .collect::<Vec<_>>()
            .join(" ");
        offsets[1] = out.len();
        out.extend_from_slice(
            format!(
                "1 0 obj\n<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [0 << /S /r >> 284 << /S /D >>] >> /Outlines {outline_root} 0 R >>\nendobj\n"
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
        offsets[outline_root] = out.len();
        out.extend_from_slice(
            format!(
                "{outline_root} 0 obj\n<< /Type /Outlines /First {bm17_obj} 0 R /Last {bm28_obj} 0 R /Count 2 >>\nendobj\n"
            )
            .as_bytes(),
        );
        let ch17_page_obj = 4 + 576 * 2;
        offsets[bm17_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{bm17_obj} 0 obj\n<< /Title (Chapter 17) /Parent {outline_root} 0 R /Next {bm28_obj} 0 R /Dest [{ch17_page_obj} 0 R /Fit] >>\nendobj\n"
            )
            .as_bytes(),
        );
        let ch28_page_obj = 4 + 1091 * 2;
        offsets[bm28_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{bm28_obj} 0 obj\n<< /Title (Chapter 28) /Parent {outline_root} 0 R /Prev {bm17_obj} 0 R /Dest [{ch28_page_obj} 0 R /Fit] >>\nendobj\n"
            )
            .as_bytes(),
        );
        finalize_pdf(out, &offsets, "")
    };
    std::fs::write(books_dir.join(format!("{miller_id}.pdf")), miller_pdf).unwrap();

    // 2) Synthetic Morgan: 400 pages with TOC Chapter 9 -> idx 230, Chapter 17 -> idx 360
    let morgan_id = Uuid::new_v4();
    let morgan_pages: Vec<Vec<PageItem<'_>>> = (1..=400)
        .map(|n| vec![item(42.0, 764.0, Box::leak(n.to_string().into_boxed_str()))])
        .collect();
    std::fs::write(
        books_dir.join(format!("{morgan_id}.pdf")),
        build_pdf(&morgan_pages, &[("Chapter 9", 230), ("Chapter 17", 360)]),
    )
    .unwrap();

    let mut conn = open_in_memory_database().unwrap();
    ash_core::resources::ensure(&mut conn).unwrap();
    for (id, title, aliases_json, offset, count) in [
        (
            miller_id,
            "Miller's Anesthesia (10th Ed · VI)",
            "[\"Miller's Anesthesia 10th Ed\",\"Miller's Anesthesia\",\"Miller\"]",
            144i32,
            1200u32,
        ),
        (
            morgan_id,
            "Morgan & Mikhail's Clinical Anesthesiology (7th Ed · VI)",
            "[\"Morgan & Mikhail's Clinical Anesthesiology 7th Ed\",\"Morgan & Mikhail's Clinical Anesthesiology\",\"Morgan\"]",
            0i32,
            400u32,
        ),
    ] {
        conn.execute(
            "INSERT INTO library_books(
                id, title, authors, citation_aliases_json, page_label_offset,
                file_rel_path, file_sha256, page_count, created_ms, updated_ms
            ) VALUES(?1, ?2, 'Author', ?3, ?4, ?5, ?6, ?7, 1, 1)",
            rusqlite::params![
                id.to_string(),
                title,
                aliases_json,
                offset,
                format!("library/books/{id}.pdf"),
                "d".repeat(64),
                count
            ],
        )
        .unwrap();
    }

    // Verify EVERY SINGLE source across ALL 7 built-in r1/*.json files through resource_sources!
    let r1_jsons = [
        ("apfel.json", include_str!("../src/resources/r1/apfel.json")),
        ("das.json", include_str!("../src/resources/r1/das.json")),
        ("ibw.json", include_str!("../src/resources/r1/ibw.json")),
        ("last.json", include_str!("../src/resources/r1/last.json")),
        ("mh.json", include_str!("../src/resources/r1/mh.json")),
        ("pro.json", include_str!("../src/resources/r1/pro.json")),
        ("rcuk.json", include_str!("../src/resources/r1/rcuk.json")),
    ];
    let mut checked = 0usize;
    for (fname, raw) in r1_jsons {
        let v: serde_json::Value = serde_json::from_str(raw).unwrap();
        let item_id = v["itemId"].as_str().unwrap();
        let rev_id = v["revisionId"].as_str().unwrap();
        for s in v["payload"]["sources"].as_array().unwrap() {
            let sid = s["sourceId"].as_str().unwrap();
            let tx = conn.transaction().unwrap();
            let lookup = ash_core::resources::prepare_resource_source_lookup(
                &tx,
                &json!({"itemId": item_id, "revisionId": rev_id, "source": sid}),
            )
            .unwrap();
            drop(tx);
            let matches = ash_core::resources::resolve_resource_source_matches(
                &lookup,
                Some(engine),
                Some(tmp.path()),
            );
            checked += 1;
            match (fname, sid) {
                ("apfel.json", "S2") => {
                    assert_eq!(matches.len(), 1, "Apfel S2 must match only Morgan, not Miller");
                    assert_eq!(matches[0].book_id, morgan_id.to_string());
                    assert_eq!(matches[0].page_index, 369);
                    assert_eq!(matches[0].printed_page.as_deref(), Some("PDF 370"));
                    assert!(!matches[0].page_approximate);
                }
                ("ibw.json", "S2") => {
                    assert_eq!(matches.len(), 1);
                    assert_eq!(matches[0].book_id, miller_id.to_string());
                    assert_eq!(matches[0].page_index, 1097);
                    assert_eq!(matches[0].printed_page.as_deref(), Some("814"));
                    assert!(!matches[0].page_approximate);
                }
                ("pro.json", "S2") => {
                    assert_eq!(matches.len(), 1);
                    assert_eq!(matches[0].book_id, morgan_id.to_string());
                    assert_eq!(matches[0].page_index, 239);
                    assert_eq!(matches[0].printed_page.as_deref(), Some("PDF 240"));
                    assert!(!matches[0].page_approximate);
                }
                _ => {
                    assert!(matches.is_empty(), "{fname} {sid} must be unmatched in 2-book store");
                }
            }
        }
    }
    assert_eq!(checked, 12);

    // 3) Disagreeing printed page vs PDF page:
    //    - Exact printed page ("10" at idx 13) vs conflicting PDF 6 (idx 5) -> opens verified printed page 13 AND flags approximate=true.
    //    - Approximate/out-of-range printed page ("99") vs explicit PDF 6 (idx 5) -> does NOT override explicit PDF 6; returns idx 5 with approximate=true.
    //    - Unnumbered interior gap ("5" in 5-blank gap 3..7, approximate) vs PDF 7 or PDF 11 -> returns explicit PDF page with approximate=true.
    //    - Scanned/textless PDF (no folios/labels, printed "10" approximate) vs PDF 14 -> returns explicit PDF 14 (idx 13) with approximate=true.
    let shift_labels = [
        "", "", "", "", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14",
        "15",
    ];
    let shift_pages: Vec<Vec<PageItem<'_>>> = shift_labels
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
    let shift_id = Uuid::new_v4();
    std::fs::write(
        books_dir.join(format!("{shift_id}.pdf")),
        build_pdf(&shift_pages, &[]),
    )
    .unwrap();
    let shift_book = make_book_record(shift_id, "Shifted Textbook", shift_labels.len() as u32, 4);

    let exact_printed_wins = resolve_citation_against_books_in_dir(
        "Shifted Textbook, tr. in 10, PDF 6",
        std::slice::from_ref(&shift_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(exact_printed_wins.page_index, 13);
    assert_eq!(exact_printed_wins.printed_page.as_deref(), Some("10"));
    assert!(exact_printed_wins.page_approximate);

    let missing_printed_falls_back_to_pdf = resolve_citation_against_books_in_dir(
        "Shifted Textbook, tr. in 99, PDF 6",
        std::slice::from_ref(&shift_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(missing_printed_falls_back_to_pdf.page_index, 5);
    assert!(missing_printed_falls_back_to_pdf.page_approximate);

    let gap_labels = ["", "", "1", "2", "", "", "", "", "", "8", "9", "10", "11"];
    let gap_pages: Vec<Vec<PageItem<'_>>> = gap_labels
        .iter()
        .enumerate()
        .map(|(i, lbl)| {
            if lbl.is_empty() {
                vec![item(200.0, 400.0, "Table body")]
            } else {
                vec![item(if i % 2 == 0 { 42.0 } else { 540.0 }, 764.0, lbl)]
            }
        })
        .collect();
    let gap_id = Uuid::new_v4();
    std::fs::write(books_dir.join(format!("{gap_id}.pdf")), build_pdf(&gap_pages, &[])).unwrap();
    let gap_book = make_book_record(gap_id, "Gap Textbook", gap_labels.len() as u32, 2);

    let gap_agrees_with_pdf = resolve_citation_against_books_in_dir(
        "Gap Textbook (pp. 5, PDF 7)",
        std::slice::from_ref(&gap_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(gap_agrees_with_pdf.page_index, 6);
    assert!(gap_agrees_with_pdf.page_approximate);

    let gap_disagrees_with_pdf = resolve_citation_against_books_in_dir(
        "Gap Textbook (pp. 5, PDF 11)",
        std::slice::from_ref(&gap_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(gap_disagrees_with_pdf.page_index, 10);
    assert!(gap_disagrees_with_pdf.page_approximate);

    let scanned_id = Uuid::new_v4();
    std::fs::write(
        books_dir.join(format!("{scanned_id}.pdf")),
        build_pdf(&vec![vec![]; 20], &[]),
    )
    .unwrap();
    let scanned_book = make_book_record(scanned_id, "Scanned Textbook", 20, 4);

    let scanned_uses_pdf = resolve_citation_against_books_in_dir(
        "Scanned Textbook, tr. in 10, PDF 14",
        std::slice::from_ref(&scanned_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(scanned_uses_pdf.page_index, 13);
    assert!(scanned_uses_pdf.page_approximate);
}

fn build_pdf_with_page_labels_and_bookmarks(
    page_count: usize,
    page_labels_nums: &str,
    bookmarks: &[(&str, usize)],
) -> Vec<u8> {
    let mut out = b"%PDF-1.4\n".to_vec();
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
            format!(
                "1 0 obj\n<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [{page_labels_nums}] >> /Outlines {outline_root} 0 R >>\nendobj\n"
            )
            .as_bytes(),
        );
    } else {
        out.extend_from_slice(
            format!(
                "1 0 obj\n<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [{page_labels_nums}] >> >>\nendobj\n"
            )
            .as_bytes(),
        );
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

#[test]
fn compares_review_cases_against_hardcoded_main_160b3d4_baseline() {
    let guard = acquire_engine();
    let engine = &guard.engine;
    let tmp = tempfile::tempdir().unwrap();
    let books_dir = tmp.path().join("library").join("books");
    std::fs::create_dir_all(&books_dir).unwrap();

    // Synthetic 3,393-page Miller & 1,879-page Morgan reproducing exact real page indices:
    // Miller: "5" -> 147, "12" -> 155, "123" -> 281, "814" -> 1097; TOC Ch.9 -> 318, Ch.28 -> 1091, Ch.68 -> 2685.
    // Morgan: "1".."1879" -> 0..1878; TOC Ch.9 -> 230, Ch.17 -> 360.
    let miller_id = Uuid::new_v4();
    std::fs::write(
        books_dir.join(format!("{miller_id}.pdf")),
        build_pdf_with_page_labels_and_bookmarks(
            3393,
            "0 << /S /r >> 143 << /S /D /St 1 >> 152 << /S /D /St 9 >> 170 << /S /D /St 12 >> 407 << /S /D /St 124 >>",
            &[("Chapter 9", 318), ("Chapter 28", 1091), ("Chapter 68", 2685)],
        ),
    )
    .unwrap();
    let morgan_id = Uuid::new_v4();
    std::fs::write(
        books_dir.join(format!("{morgan_id}.pdf")),
        build_pdf_with_page_labels_and_bookmarks(
            1879,
            "0 << /S /D /St 1 >>",
            &[("Chapter 9", 230), ("Chapter 17", 360)],
        ),
    )
    .unwrap();

    let mut miller = make_book_record(miller_id, "Miller's Anesthesia (10th Ed · VI)", 3393, 144);
    miller.citation_aliases = vec![
        "Miller's Anesthesia 10th Ed".into(),
        "Miller's Anesthesia".into(),
        "Millers Anesthesia".into(),
        "Miller".into(),
    ];
    let mut morgan = make_book_record(
        morgan_id,
        "Morgan & Mikhail's Clinical Anesthesiology (7th Ed · VI)",
        1879,
        0,
    );
    morgan.citation_aliases = vec![
        "Morgan & Mikhail's Clinical Anesthesiology 7th Ed".into(),
        "Morgan & Mikhail's Clinical Anesthesiology".into(),
        "Morgan & Mikhail".into(),
        "Morgan".into(),
    ];
    let books = vec![morgan.clone(), miller.clone()];
    let m_id = miller_id.to_string();
    let k_id = morgan_id.to_string();

    // Table columns:
    // (raw, main_160b3d4_book, main_160b3d4_page, main_160b3d4_approx, exp_book, exp_page, exp_printed, exp_approx, target_exact_page)
    type BaselineRow<'a> = (
        &'a str,
        &'a str,
        u32,
        bool,
        &'a str,
        u32,
        Option<&'a str>,
        bool,
        Option<u32>,
    );
    let table: &[BaselineRow<'_>] = &[
        (
            "Miller's Anesthesia 10th Ed, Ch. 28, p. 814ff",
            &m_id, 1091, true,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed, Ch. 28, p. 814f",
            &m_id, 1091, true,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed, Ch. 28, p. 814/815",
            &m_id, 1091, true,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed, p. 123ff",
            &m_id, 0, true,
            &m_id, 281, Some("123"), false, Some(281),
        ),
        (
            "Miller's Anesthesia 10th Ed, p. 123a",
            &m_id, 0, true,
            &m_id, 0, Some("123a"), true, None,
        ),
        (
            "Miller's Anesthesia 10th Ed, p. 12/13",
            &m_id, 0, true,
            &m_id, 155, Some("12"), false, Some(155),
        ),
        (
            "Miller's Anesthesia 10th Ed, Ch. 68, tr. 68.6",
            &m_id, 2685, true,
            &m_id, 2685, Some("68.6"), true, None,
        ),
        (
            "Miller's Anesthesia 10th Ed. Xem thêm Chương 28, tr. 814",
            &m_id, 1097, false,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed (xem thêm Chương 28, tr. 814)",
            &m_id, 1097, false,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed (see also p. 814)",
            &m_id, 1097, false,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed, tr. 9999, PDF 1098",
            &m_id, 1097, false,
            &m_id, 1097, Some("9999"), true, None,
        ),
        (
            "Miller's Anesthesia 10th Ed PDF 2025, Ch. 28",
            &m_id, 1091, false,
            &m_id, 1091, None, false, Some(1091),
        ),
        (
            "Morgan & Mikhail, tr. PDF 370, đối chiếu thêm Miller’s Anesthesia 10, tr. in 814",
            &m_id, 0, false,
            &k_id, 369, Some("PDF 370"), false, Some(369),
        ),
        (
            "Miller's Anesthesia 10th Ed, tr. in 814, PDF 1050",
            &m_id, 1049, false,
            &m_id, 1097, Some("814"), true, None,
        ),
        // Round 3 cases (Review 8bf7471)
        (
            "Miller's Anesthesia 10th Ed. Xem thêm ở Chương 28, tr. 814",
            &m_id, 1097, false,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed. Xem thêm tại trang 814",
            &m_id, 1097, false,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed (xem thêm ở trang 814)",
            &m_id, 1097, false,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed, xem thêm sơ đồ tr. 814",
            &m_id, 1097, false,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed. See also the section on IBW, p. 814",
            &m_id, 1097, false,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed, Chương 28, CF patients, tr. 814",
            &m_id, 1097, false,
            &m_id, 1097, Some("814"), false, Some(1097),
        ),
        (
            "Miller's Anesthesia 10th Ed, Chương 9 (xem thêm Chương 28)",
            &m_id, 318, false,
            &m_id, 318, None, false, Some(318),
        ),
        (
            "Morgan & Mikhail, Chương 9, PDF 240. Xem thêm tr. 814",
            &k_id, 239, false,
            &k_id, 239, Some("PDF 240"), false, Some(239),
        ),
        (
            "Morgan & Mikhail, Chương 9, PDF 240 (xem thêm tr. 814)",
            &k_id, 239, false,
            &k_id, 239, Some("PDF 240"), false, Some(239),
        ),
        (
            "Morgan & Mikhail, tr. PDF 370. Đối chiếu thêm Part A, tr. 814",
            &k_id, 813, false,
            &k_id, 369, Some("PDF 370"), false, Some(369),
        ),
        (
            "Morgan & Mikhail, tr. PDF 370. Đối chiếu thêm Box Hill, tr. 814",
            &k_id, 813, false,
            &k_id, 369, Some("PDF 370"), false, Some(369),
        ),
        (
            "Morgan & Mikhail, tr. PDF 370. Đối chiếu thêm Hình ảnh học, tr. 814",
            &k_id, 813, false,
            &k_id, 369, Some("PDF 370"), false, Some(369),
        ),
        (
            "Miller's Anesthesia 10th Ed, p. 12/2024",
            &m_id, 0, true,
            &m_id, 0, Some("12/2024"), true, None,
        ),
        (
            "Miller's Anesthesia 10th Ed, Ch. 28, p. 12/2024",
            &m_id, 1091, true,
            &m_id, 1091, Some("12/2024"), true, None,
        ),
        (
            "Miller's Anesthesia 10th Ed, p. 5/7",
            &m_id, 0, true,
            &m_id, 147, Some("5"), false, Some(147),
        ),
    ];

    for &(raw, main_book, main_page, main_approx, exp_book, exp_page, exp_printed, exp_approx, target_exact) in table {
        let got = resolve_citation_against_books_in_dir(raw, &books, Some(engine), Some(tmp.path()))
            .unwrap_or_else(|| panic!("expected match for {raw:?}"));
        assert_eq!(got.book_id, exp_book, "book_id for {raw:?}");
        assert_eq!(got.page_index, exp_page, "page_index for {raw:?}");
        assert_eq!(got.printed_page.as_deref(), exp_printed, "printed_page for {raw:?}");
        assert_eq!(got.page_approximate, exp_approx, "page_approximate for {raw:?}");

        // Guard against any regression vs hardcoded main 160b3d4 baseline:
        // 1) Never silently open a non-exact / conflicting page without flagging page_approximate=true.
        if target_exact != Some(got.page_index) {
            assert!(got.page_approximate, "non-exact target for {raw:?} must flag page_approximate");
        }
        // 2) If main already hit the exact target page on the right book without conflict, we must keep exact target.
        if main_book == exp_book && target_exact == Some(main_page) && !main_approx {
            assert_eq!(got.page_index, main_page, "regressed from main exact page on {raw:?}");
            assert!(!got.page_approximate, "regressed from main exact flag on {raw:?}");
        }
    }

    // PageLabels missing label "35" AND TOC missing Chapter 9 -> must estimate via page_label_offset
    // like main ((35 - 1) + 10 = 44, i.e., PDF 45, page_approximate = true), NOT clamp to page 1 (idx 0)!
    let partial_labels_id = Uuid::new_v4();
    std::fs::write(
        books_dir.join(format!("{partial_labels_id}.pdf")),
        build_pdf_with_page_labels_and_bookmarks(
            60,
            "0 << /S /r >> 10 << /S /D /St 1 >> 30 << /S /A >>",
            &[("Chapter 1", 10)],
        ),
    )
    .unwrap();
    let partial_labels_book =
        make_book_record(partial_labels_id, "Partial Labels Book", 60, 10);
    let partial_res = resolve_citation_against_books_in_dir(
        "Partial Labels Book, Ch. 9, tr. 35",
        std::slice::from_ref(&partial_labels_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(partial_res.page_index, 44);
    assert_eq!(partial_res.printed_page.as_deref(), Some("35"));
    assert!(partial_res.page_approximate);

    // Conversely, when TOC truly contains the chapter ("Chapter 1" -> idx 10), retry uses TOC with approx=true.
    let toc_hit_res = resolve_citation_against_books_in_dir(
        "Partial Labels Book, Ch. 1, tr. 35",
        std::slice::from_ref(&partial_labels_book),
        Some(engine),
        Some(tmp.path()),
    )
    .unwrap();
    assert_eq!(toc_hit_res.page_index, 10);
    assert_eq!(toc_hit_res.printed_page.as_deref(), Some("35"));
    assert!(toc_hit_res.page_approximate);
}
