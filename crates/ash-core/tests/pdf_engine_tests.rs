use ash_core::library::{
    PdfEngine, PdfError, TileCacheKey, TileLruCache,
};
use std::path::PathBuf;
use std::sync::Arc;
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

fn build_test_pdf_bytes(page_texts: &[&str]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");

    let page_count = page_texts.len();
    let total_objs = 3 + page_count * 2;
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

    let xref_offset = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n", total_objs + 1).as_bytes());
    out.extend_from_slice(b"0000000000 65535 f \n");
    for off in offsets.iter().skip(1) {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
            total_objs + 1
        )
        .as_bytes(),
    );

    out
}

#[test]
fn tile_lru_cache_strictly_caps_bytes_and_evicts_oldest() {
    let mut cache = TileLruCache::new(100);
    let book_id = Uuid::new_v4();
    let k0 = TileCacheKey {
        book_id,
        page_index: 0,
        scale_permille: 1000,
    };
    let k1 = TileCacheKey {
        book_id,
        page_index: 1,
        scale_permille: 1000,
    };
    let k2 = TileCacheKey {
        book_id,
        page_index: 2,
        scale_permille: 1000,
    };

    cache.insert(k0, vec![1u8; 40]);
    cache.insert(k1, vec![2u8; 40]);
    cache.insert(k2, vec![3u8; 40]);

    assert_eq!(cache.stats(), (2, 80));
    assert!(cache.get(&k0).is_none());
    assert_eq!(cache.get(&k1).as_deref(), Some(&vec![2u8; 40][..]));
    assert_eq!(cache.get(&k2).as_deref(), Some(&vec![3u8; 40][..]));
}

#[test]
fn tile_lru_cache_clear_book_reclaims_all_bytes() {
    let mut cache = TileLruCache::new(1024);
    let book_a = Uuid::new_v4();
    let book_b = Uuid::new_v4();

    cache.insert(
        TileCacheKey {
            book_id: book_a,
            page_index: 0,
            scale_permille: 1000,
        },
        vec![0xAA; 120],
    );
    cache.insert(
        TileCacheKey {
            book_id: book_a,
            page_index: 1,
            scale_permille: 1500,
        },
        vec![0xBB; 80],
    );
    cache.insert(
        TileCacheKey {
            book_id: book_b,
            page_index: 0,
            scale_permille: 1000,
        },
        vec![0xCC; 55],
    );

    cache.remove_book(book_a);
    assert_eq!(cache.stats(), (1, 55));
}

#[test]
fn pdf_engine_opens_synthetic_pdf_renders_png_and_extracts_normalized_boxes() {
    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("sample.pdf");
    std::fs::write(
        &pdf_path,
        build_test_pdf_bytes(&["Propofol induction", "Airway management", "Spinal block"]),
    )
    .unwrap();

    let engine = PdfEngine::new(Some(win_pdfium_path()), 1024 * 1024).unwrap();
    let book_id = Uuid::new_v4();
    let meta = engine.open_book(book_id, pdf_path).unwrap();
    assert_eq!(meta.page_count, 3);

    let png = engine.render_page_png(book_id, 0, 1000).unwrap();
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));

    let layout = engine.extract_page_text_layout(book_id, 0).unwrap();
    assert!(!layout.spans.is_empty());
    let joined: String = layout
        .spans
        .iter()
        .map(|s| s.text.as_str())
        .collect::<Vec<_>>()
        .join(" ");
    assert!(
        joined.contains("Propofol"),
        "expected extracted text to contain 'Propofol', got '{joined}'"
    );
    for span in &layout.spans {
        assert!((0.0..=1.0).contains(&span.x));
        assert!((0.0..=1.0).contains(&span.y));
        assert!((0.0..=1.0).contains(&span.w));
        assert!((0.0..=1.0).contains(&span.h));
        assert!(span.w > 0.0 && span.h > 0.0);
    }
}

#[test]
fn pdf_engine_enforces_max_two_open_documents_and_bounds_errors() {
    let tmp = tempfile::tempdir().unwrap();
    let engine = PdfEngine::new(Some(win_pdfium_path()), 1024 * 1024).unwrap();

    let mut ids = Vec::new();
    for idx in 0..3 {
        let p = tmp.path().join(format!("book_{idx}.pdf"));
        std::fs::write(&p, build_test_pdf_bytes(&["Page one", "Page two"])).unwrap();
        let id = Uuid::new_v4();
        engine.open_book(id, p).unwrap();
        ids.push(id);
    }

    assert_eq!(engine.memory_stats().open_doc_count, 2);
    assert!(matches!(
        engine.render_page_png(ids[0], 0, 1000).unwrap_err(),
        PdfError::BookNotOpen(_)
    ));
    assert!(matches!(
        engine.render_page_png(ids[2], 99, 1000).unwrap_err(),
        PdfError::PageOutOfBounds {
            page_index: 99,
            page_count: 2
        }
    ));
}

#[test]
fn pdf_engine_handles_concurrent_multithread_render_requests_without_panic() {
    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("concurrent.pdf");
    std::fs::write(
        &pdf_path,
        build_test_pdf_bytes(&["Page zero", "Page one", "Page two"]),
    )
    .unwrap();

    let engine = Arc::new(PdfEngine::new(Some(win_pdfium_path()), 4 * 1024 * 1024).unwrap());
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    let mut handles = Vec::new();
    for t in 0..8u32 {
        let eng = Arc::clone(&engine);
        handles.push(std::thread::spawn(move || {
            let page = t % 3;
            let png = eng.render_page_png(book_id, page, 1000).unwrap();
            assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
            let layout = eng.extract_page_text_layout(book_id, page).unwrap();
            assert!(!layout.spans.is_empty());
        }));
    }

    for h in handles {
        h.join().unwrap();
    }
}
