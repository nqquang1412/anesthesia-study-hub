use ash_core::library::{
    CitationPageLookupRequest, PdfEngine, PdfError, PdfLinkTarget, PdfTocItem, TileCacheKey,
    TileLruCache, TileRegion, sanitize_pdf_external_url,
};
use image::GenericImageView;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use uuid::Uuid;

const TEST_TILE_CACHE_CAP_BYTES: usize = 512 * 1024;

struct TestEngineGuard {
    _lock: MutexGuard<'static, ()>,
    pub engine: Arc<PdfEngine>,
}

impl Drop for TestEngineGuard {
    fn drop(&mut self) {
        let _ = self.engine.close_all_books();
    }
}

fn acquire_test_pdf_engine() -> TestEngineGuard {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    static ENGINE: OnceLock<Arc<PdfEngine>> = OnceLock::new();
    let lock = LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let engine = Arc::clone(ENGINE.get_or_init(|| {
        Arc::new(PdfEngine::new(Some(win_pdfium_path()), TEST_TILE_CACHE_CAP_BYTES).unwrap())
    }));
    let _ = engine.close_all_books();
    TestEngineGuard {
        _lock: lock,
        engine,
    }
}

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

fn encode_hex_text_with_cmap(
    texts: &[&str],
) -> (Vec<String>, String) {
    // Map ASCII 0x20..=0x7E directly, and assign non-ASCII BMP chars to 0x80..=0xFF.
    let mut non_ascii_map: BTreeMap<char, u8> = BTreeMap::new();
    let mut next_code: u8 = 0x80;
    let mut encoded_pages = Vec::with_capacity(texts.len());

    for text in texts {
        let mut hex = String::with_capacity(text.len() * 2);
        for ch in text.chars() {
            let byte = if (' '..='~').contains(&ch) {
                ch as u8
            } else if let Some(&existing) = non_ascii_map.get(&ch) {
                existing
            } else {
                assert!(next_code < 0xFF, "too many unique non-ASCII chars in test fixture");
                let code = next_code;
                next_code += 1;
                non_ascii_map.insert(ch, code);
                code
            };
            hex.push_str(&format!("{byte:02X}"));
        }
        encoded_pages.push(hex);
    }

    let mut bfchar = String::new();
    for (&ch, &code) in &non_ascii_map {
        bfchar.push_str(&format!("<{code:02X}> <{:04X}>\n", ch as u32));
    }

    let cmap = format!(
        "/CIDInit /ProcSet findresource begin\n\
         12 dict begin\n\
         begincmap\n\
         /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n\
         /CMapName /Adobe-Identity-UCS def\n\
         /CMapType 2 def\n\
         1 begincodespacerange\n\
         <00> <FF>\n\
         endcodespacerange\n\
         1 beginbfrange\n\
         <20> <7E> <0020>\n\
         endbfrange\n\
         {count} beginbfchar\n\
         {bfchar}endbfchar\n\
         endcmap\n\
         CMapName currentdict /CMap defineresource pop\n\
         end\n\
         end\n",
        count = non_ascii_map.len().max(1),
        bfchar = if bfchar.is_empty() {
            "<20> <0020>\n".to_string()
        } else {
            bfchar
        }
    );

    (encoded_pages, cmap)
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

    finalize_pdf(out, &offsets, 1)
}

fn build_unicode_test_pdf_bytes(page_texts: &[&str]) -> Vec<u8> {
    let (encoded_pages, cmap) = encode_hex_text_with_cmap(page_texts);
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");

    let page_count = page_texts.len();
    // 1: Catalog, 2: Pages, 3: Font, 4: FontDescriptor, 5: ToUnicode CMap, 6..: pages + contents
    let total_objs = 5 + page_count * 2;
    let mut offsets = vec![0usize; total_objs + 1];

    let mut kids = String::new();
    for i in 0..page_count {
        let page_obj = 6 + i * 2;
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

    let widths = vec!["556"; 224].join(" ");
    offsets[3] = out.len();
    out.extend_from_slice(
        format!(
            "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar 32 /LastChar 255 /Widths [{widths}] /FontDescriptor 4 0 R /ToUnicode 5 0 R >>\nendobj\n"
        )
        .as_bytes(),
    );

    offsets[4] = out.len();
    out.extend_from_slice(
        b"4 0 obj\n<< /Type /FontDescriptor /FontName /Helvetica /Flags 32 /FontBBox [-166 -225 1000 931] /ItalicAngle 0 /Ascent 718 /Descent -207 /CapHeight 718 /StemV 88 >>\nendobj\n",
    );

    offsets[5] = out.len();
    out.extend_from_slice(
        format!(
            "5 0 obj\n<< /Length {} >>\nstream\n{}endstream\nendobj\n",
            cmap.len(),
            cmap
        )
        .as_bytes(),
    );

    for (i, hex) in encoded_pages.iter().enumerate() {
        let page_obj = 6 + i * 2;
        let content_obj = page_obj + 1;

        offsets[page_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{page_obj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_obj} 0 R >>\nendobj\n"
            )
            .as_bytes(),
        );

        let stream = format!("BT /F1 18 Tf 72 720 Td <{hex}> Tj ET");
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

    finalize_pdf(out, &offsets, 1)
}

fn build_quadrant_test_pdf_bytes() -> Vec<u8> {
    quadrant_rotation(0)
}

fn quadrant_rotation(rotation: i32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");

    let mut offsets = vec![0usize; 6];
    offsets[1] = out.len();
    out.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    offsets[2] = out.len();
    out.extend_from_slice(b"2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n");

    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );

    offsets[4] = out.len();
    out.extend_from_slice(
        format!("4 0 obj\n<< /Type /Page /Parent 2 0 R /Rotate {rotation} /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n").as_bytes(),
    );

    // Draw bold text into all four quadrants of the 612x792 page:
    // Top-Left (x=72, y=680), Top-Right (x=380, y=680),
    // Bottom-Left (x=72, y=140), Bottom-Right (x=380, y=140).
    let stream = concat!(
        "BT /F1 24 Tf 72 680 Td (QUAD TOP LEFT) Tj ET\n",
        "BT /F1 24 Tf 360 680 Td (QUAD TOP RIGHT) Tj ET\n",
        "BT /F1 24 Tf 72 140 Td (QUAD BOT LEFT) Tj ET\n",
        "BT /F1 24 Tf 360 140 Td (QUAD BOT RIGHT) Tj ET"
    );
    offsets[5] = out.len();
    out.extend_from_slice(
        format!(
            "5 0 obj\n<< /Length {} >>\nstream\n{}\nendstream\nendobj\n",
            stream.len(),
            stream
        )
        .as_bytes(),
    );

    finalize_pdf(out, &offsets, 1)
}

fn build_toc_and_pagelabels_pdf_bytes() -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");

    // 1: Catalog, 2: Pages, 3: Font
    // 4..11: 4 pages + 4 contents (pages at 4, 6, 8, 10)
    // 12: Outlines root, 13: Ch1 (page 0), 14: Sec 1.1 (page 1), 15: Ch2 (page 2 via GoTo action)
    // 16: Info dictionary (Title, Author)
    let mut offsets = vec![0usize; 17];

    offsets[1] = out.len();
    out.extend_from_slice(
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Outlines 12 0 R /PageLabels << /Nums [ 0 << /S /r >> 2 << /S /D >> ] >> >>\nendobj\n",
    );

    offsets[2] = out.len();
    out.extend_from_slice(
        b"2 0 obj\n<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R 10 0 R] /Count 4 >>\nendobj\n",
    );

    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );

    let page_texts = ["Front i", "Front ii", "Body 1", "Body 2"];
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

    offsets[12] = out.len();
    out.extend_from_slice(
        b"12 0 obj\n<< /Type /Outlines /First 13 0 R /Last 15 0 R /Count 3 >>\nendobj\n",
    );

    offsets[13] = out.len();
    out.extend_from_slice(
        b"13 0 obj\n<< /Title (Chapter 1: Airway) /Parent 12 0 R /Next 15 0 R /First 14 0 R /Last 14 0 R /Count 1 /Dest [4 0 R /Fit] >>\nendobj\n",
    );

    offsets[14] = out.len();
    out.extend_from_slice(
        b"14 0 obj\n<< /Title (1.1 Rapid Sequence) /Parent 13 0 R /Dest [6 0 R /Fit] >>\nendobj\n",
    );

    offsets[15] = out.len();
    out.extend_from_slice(
        b"15 0 obj\n<< /Title (Chapter 2: Pharmacology) /Parent 12 0 R /Prev 13 0 R /A << /S /GoTo /D [8 0 R /Fit] >> >>\nendobj\n",
    );

    offsets[16] = out.len();
    out.extend_from_slice(
        b"16 0 obj\n<< /Title (Miller Airway Manual) /Author (R. Miller) >>\nendobj\n",
    );

    finalize_pdf_with_info(out, &offsets, 1, Some(16))
}

fn finalize_pdf(out: Vec<u8>, offsets: &[usize], root_obj: usize) -> Vec<u8> {
    finalize_pdf_with_info(out, offsets, root_obj, None)
}

fn finalize_pdf_with_info(
    mut out: Vec<u8>,
    offsets: &[usize],
    root_obj: usize,
    info_obj: Option<usize>,
) -> Vec<u8> {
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
            "trailer\n<< /Size {} /Root {root_obj} 0 R{info_entry} >>\nstartxref\n{xref_offset}\n%%EOF\n",
            offsets.len()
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
        tile: TileRegion::Full,
    };
    let k1 = TileCacheKey {
        book_id,
        page_index: 1,
        scale_permille: 1000,
        tile: TileRegion::Full,
    };
    let k2 = TileCacheKey {
        book_id,
        page_index: 2,
        scale_permille: 1000,
        tile: TileRegion::Full,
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
            tile: TileRegion::Full,
        },
        vec![0xAA; 120],
    );
    cache.insert(
        TileCacheKey {
            book_id: book_a,
            page_index: 1,
            scale_permille: 1500,
            tile: TileRegion::Full,
        },
        vec![0xBB; 80],
    );
    cache.insert(
        TileCacheKey {
            book_id: book_b,
            page_index: 0,
            scale_permille: 1000,
            tile: TileRegion::Full,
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

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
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
    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);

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

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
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

#[test]
fn quad_tile_renders_all_four_quadrants_within_cache_cap() {
    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("quadrant.pdf");
    std::fs::write(&pdf_path, build_quadrant_test_pdf_bytes()).unwrap();

    let max_cache_bytes = TEST_TILE_CACHE_CAP_BYTES;
    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    let full_png = engine
        .render_page_tile_png(book_id, 0, 2000, TileRegion::Full)
        .unwrap();
    let full_img = image::load_from_memory(&full_png).unwrap();
    let (full_w, full_h) = full_img.dimensions();

    let mut tiles = Vec::new();
    for row in 0..=1u8 {
        for col in 0..=1u8 {
            let png = engine
                .render_page_tile_png(book_id, 0, 2000, TileRegion::Quad { row, col })
                .unwrap();
            assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
            let decoded = image::load_from_memory(&png).unwrap();
            let rgba = decoded.to_rgba8();
            let has_non_white = rgba
                .pixels()
                .any(|p| p[0] < 245 || p[1] < 245 || p[2] < 245);
            assert!(
                has_non_white,
                "expected quadrant ({row}, {col}) to contain rendered text pixels"
            );
            tiles.push(((row, col), decoded.dimensions()));
        }
    }

    let d00 = tiles[0].1;
    let d01 = tiles[1].1;
    let d10 = tiles[2].1;
    let d11 = tiles[3].1;

    assert_eq!(d00.0 + d01.0, full_w);
    assert_eq!(d10.0 + d11.0, full_w);
    assert_eq!(d00.1 + d10.1, full_h);
    assert_eq!(d01.1 + d11.1, full_h);
    assert_eq!(d00.1, d01.1);
    assert_eq!(d10.1, d11.1);
    assert_eq!(d00.0, d10.0);
    assert_eq!(d01.0, d11.0);

    assert!(engine.memory_stats().tile_cache_bytes <= max_cache_bytes);

    let invalid = engine.render_page_tile_png(book_id, 0, 2000, TileRegion::Quad { row: 2, col: 0 });
    assert!(matches!(invalid, Err(PdfError::InvalidTile { row: 2, col: 0 })));
}

#[test]
fn extracts_pdf_toc_and_resolves_printed_page_labels_with_offset() {
    let tmp = tempfile::tempdir().unwrap();
    let toc_pdf = tmp.path().join("toc_labels.pdf");
    std::fs::write(&toc_pdf, build_toc_and_pagelabels_pdf_bytes()).unwrap();

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    let book_a = Uuid::new_v4();
    let meta_a = engine.open_book(book_a, toc_pdf).unwrap();
    assert_eq!(meta_a.title.as_deref(), Some("Miller Airway Manual"));
    assert_eq!(meta_a.author.as_deref(), Some("R. Miller"));

    let toc = engine.extract_toc(book_a).unwrap();
    assert_eq!(
        toc,
        vec![
            PdfTocItem {
                title: "Chapter 1: Airway".to_string(),
                page_index: Some(0),
                depth: 0,
                children: vec![PdfTocItem {
                    title: "1.1 Rapid Sequence".to_string(),
                    page_index: Some(1),
                    depth: 1,
                    children: vec![],
                }],
            },
            PdfTocItem {
                title: "Chapter 2: Pharmacology".to_string(),
                page_index: Some(2),
                depth: 0,
                children: vec![],
            },
        ]
    );

    let metrics = engine.get_page_metrics_window(book_a, 0, 4).unwrap();
    assert_eq!(metrics.len(), 4);
    let labels: Vec<Option<&str>> = metrics.iter().map(|m| m.label.as_deref()).collect();
    assert_eq!(
        labels,
        vec![Some("i"), Some("ii"), Some("1"), Some("2")]
    );

    assert_eq!(
        engine.resolve_printed_page_label(book_a, "ii", 0).unwrap(),
        Some(1)
    );
    assert_eq!(
        engine.resolve_printed_page_label(book_a, "2", 0).unwrap(),
        Some(3)
    );

    let plain_pages: Vec<&str> = (0..16).map(|_| "Plain textbook page").collect();
    let plain_pdf = tmp.path().join("no_labels.pdf");
    std::fs::write(&plain_pdf, build_test_pdf_bytes(&plain_pages)).unwrap();
    let book_b = Uuid::new_v4();
    engine.open_book(book_b, plain_pdf).unwrap();

    assert_eq!(
        engine.resolve_printed_page_label(book_b, "10", 4).unwrap(),
        Some(13)
    );
    assert_eq!(
        engine.resolve_printed_page_label(book_b, "50", 4).unwrap(),
        Some(15)
    );
}

#[test]
fn high_priority_render_preempts_low_priority_and_search_seq_cancels_batch() {
    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("vietnamese_search.pdf");
    std::fs::write(
        &pdf_path,
        build_unicode_test_pdf_bytes(&[
            "Trang mo dau",
            "Giai phau duong tho",
            "Danh gia Mallampati",
            "Tien me va khoi me",
            "Đặt nội khí quản khó",
            "Theo doi sau dat ong",
        ]),
    )
    .unwrap();

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    let seq = AtomicU64::new(1);
    let res = engine
        .search_book_batch(book_id, "dat noi khi quan", 0, 6, &seq, 1)
        .unwrap();
    assert!(!res.cancelled);
    assert!(res.done);
    assert_eq!(res.scanned_pages, 6);
    assert_eq!(res.next_page_index, None);
    let p4_layout = engine.extract_page_text_layout(book_id, 4).unwrap();
    assert!(
        !res.hits.is_empty(),
        "expected search hit for 'dat noi khi quan', page 4 layout: {p4_layout:?}"
    );
    assert_eq!(res.hits[0].page_index, 4);
    assert!(!res.hits[0].rects.is_empty());
    for rect in &res.hits[0].rects {
        assert!((0.0..=1.0).contains(&rect.x));
        assert!((0.0..=1.0).contains(&rect.y));
        assert!((0.0..=1.0).contains(&rect.w));
        assert!((0.0..=1.0).contains(&rect.h));
        assert!(rect.w > 0.0 && rect.h > 0.0);
    }

    seq.store(2, Ordering::Release);
    let cancelled = engine
        .search_book_batch(book_id, "dat noi khi quan", 0, 6, &seq, 1)
        .unwrap();
    assert!(cancelled.cancelled);
    assert!(!cancelled.done);

    let mut handles = Vec::new();
    for page in 0..6u32 {
        let eng = Arc::clone(&engine);
        handles.push(std::thread::spawn(move || {
            eng.prefetch_adjacent_pages(book_id, page, 1000);
            let png = eng
                .render_page_tile_png(book_id, page, 1000, TileRegion::Full)
                .unwrap();
            assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        }));
    }
    for h in handles {
        h.join().unwrap();
    }

    engine.close_all_books().unwrap();
    assert_eq!(engine.memory_stats().open_doc_count, 0);
}

#[test]
fn search_book_batch_paginates_linearly_and_clamps_max_pages() {
    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("batch_linear.pdf");
    std::fs::write(
        &pdf_path,
        build_unicode_test_pdf_bytes(&[
            "Page zero",
            "Propofol bolus",
            "Sevoflurane MAC",
            "Propofol infusion",
            "Fentanyl dose",
        ]),
    )
    .unwrap();

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    let seq = AtomicU64::new(7);
    let b1 = engine
        .search_book_batch(book_id, "propofol", 0, 2, &seq, 7)
        .unwrap();
    assert_eq!(b1.scanned_pages, 2);
    assert_eq!(b1.next_page_index, Some(2));
    assert!(!b1.done);
    assert!(!b1.cancelled);
    assert_eq!(b1.hits.len(), 1);
    assert_eq!(b1.hits[0].page_index, 1);

    // max_pages = 0 clamps to 1
    let b2 = engine
        .search_book_batch(book_id, "propofol", 2, 0, &seq, 7)
        .unwrap();
    assert_eq!(b2.scanned_pages, 1);
    assert_eq!(b2.next_page_index, Some(3));
    assert!(!b2.done);
    assert!(b2.hits.is_empty());

    let b3 = engine
        .search_book_batch(book_id, "propofol", 3, 10, &seq, 7)
        .unwrap();
    assert_eq!(b3.scanned_pages, 2);
    assert_eq!(b3.next_page_index, None);
    assert!(b3.done);
    assert_eq!(b3.hits.len(), 1);
    assert_eq!(b3.hits[0].page_index, 3);

    // start_page >= page_count returns done immediately with 0 scanned pages
    let b_eof = engine
        .search_book_batch(book_id, "propofol", 5, 10, &seq, 7)
        .unwrap();
    assert_eq!(b_eof.scanned_pages, 0);
    assert_eq!(b_eof.next_page_index, None);
    assert!(b_eof.done);
    assert!(!b_eof.cancelled);
    assert!(b_eof.hits.is_empty());
}

#[test]
fn reopen_same_book_id_invalidates_text_layout_and_tile_caches() {
    let tmp = tempfile::tempdir().unwrap();
    let pdf_v1 = tmp.path().join("v1.pdf");
    let pdf_v2 = tmp.path().join("v2.pdf");
    std::fs::write(&pdf_v1, build_test_pdf_bytes(&["First edition text"])).unwrap();
    std::fs::write(&pdf_v2, build_test_pdf_bytes(&["Second edition text"])).unwrap();

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    let book_id = Uuid::new_v4();

    engine.open_book(book_id, pdf_v1).unwrap();
    let l1 = engine.extract_page_text_layout(book_id, 0).unwrap();
    assert!(l1.spans.iter().any(|s| s.text == "First"));
    let _ = engine.render_page_png(book_id, 0, 1000).unwrap();

    engine.open_book(book_id, pdf_v2).unwrap();
    let l2 = engine.extract_page_text_layout(book_id, 0).unwrap();
    let joined: String = l2
        .spans
        .iter()
        .map(|s| s.text.as_str())
        .collect::<Vec<_>>()
        .join(" ");
    assert!(
        joined.contains("Second"),
        "expected invalidated cache on reopen, got '{joined}'"
    );
    assert!(!joined.contains("First"));
}

#[test]
fn get_page_metrics_window_caps_at_200_and_handles_out_of_range() {
    let tmp = tempfile::tempdir().unwrap();
    let pages: Vec<&str> = vec!["Page text"; 205];
    let pdf_path = tmp.path().join("many_pages.pdf");
    std::fs::write(&pdf_path, build_test_pdf_bytes(&pages)).unwrap();

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    let w1 = engine.get_page_metrics_window(book_id, 0, 500).unwrap();
    assert_eq!(w1.len(), 200);
    assert_eq!(w1[0].page_index, 0);
    assert_eq!(w1[199].page_index, 199);

    let w2 = engine.get_page_metrics_window(book_id, 200, 50).unwrap();
    assert_eq!(w2.len(), 5);
    assert_eq!(w2[0].page_index, 200);
    assert_eq!(w2[4].page_index, 204);

    let w_empty = engine.get_page_metrics_window(book_id, 205, 10).unwrap();
    assert!(w_empty.is_empty());
}

#[test]
fn renders_hidpi_192dpi_png_and_splits_td_positioned_words_without_space_char() {
    // Construct a PDF where "Anesthesia" and "Care" are separated by an explicit Td horizontal shift
    // (~0.25em gap) without a literal 0x20 space character.
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");
    let mut offsets = vec![0usize; 6];
    offsets[1] = out.len();
    out.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    offsets[2] = out.len();
    out.extend_from_slice(b"2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n");
    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );
    offsets[4] = out.len();
    out.extend_from_slice(
        b"4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    );
    // "Anesthesia" at 12pt is ~59pt wide; moving 63pt (~4pt word gap = ~0.33em) then "Care".
    let stream = "BT /F1 12 Tf 72 720 Td (Anesthesia) Tj 63 0 Td (Care) Tj ET";
    offsets[5] = out.len();
    out.extend_from_slice(
        format!(
            "5 0 obj\n<< /Length {} >>\nstream\n{stream}\nendstream\nendobj\n",
            stream.len()
        )
        .as_bytes(),
    );
    let pdf_bytes = finalize_pdf(out, &offsets, 1);

    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("hidpi_td_spacing.pdf");
    std::fs::write(&pdf_path, pdf_bytes).unwrap();

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    // Scale 1000 uses 192 DPI base -> 612pt * 192 / 72 = 1632px wide
    let png = engine.render_page_png(book_id, 0, 1000).unwrap();
    let img = image::load_from_memory(&png).unwrap();
    assert!(
        img.width() >= 1500,
        "expected 192 DPI base render width >= 1500px, got {}",
        img.width()
    );

    let layout = engine.extract_page_text_layout(book_id, 0).unwrap();
    let span_texts: Vec<&str> = layout.spans.iter().map(|s| s.text.as_str()).collect();
    assert_eq!(span_texts, vec!["Anesthesia", "Care"]);
}

#[test]
fn render_cover_thumbnail_png_scales_page_zero_without_leaving_open_docs() {
    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("cover_test.pdf");
    std::fs::write(&pdf_path, build_test_pdf_bytes(&["Cover Title Page", "Chapter 1"])).unwrap();

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    assert_eq!(engine.memory_stats().open_doc_count, 0);

    let png = engine
        .render_cover_thumbnail_png(None, pdf_path.clone(), 280)
        .unwrap();
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
    let img = image::load_from_memory(&png).unwrap();
    assert_eq!(img.width(), 280);
    assert!(img.height() > 300);
    assert_eq!(engine.memory_stats().open_doc_count, 0);

    let missing_err = engine
        .render_cover_thumbnail_png(None, tmp.path().join("missing.pdf"), 280)
        .unwrap_err();
    assert!(matches!(missing_err, PdfError::FileNotFound(_)));
}

fn build_links_test_pdf_bytes() -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");

    let mut offsets = vec![0usize; 15];

    offsets[1] = out.len();
    out.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    offsets[2] = out.len();
    out.extend_from_slice(
        b"2 0 obj\n<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>\nendobj\n",
    );

    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );

    offsets[4] = out.len();
    out.extend_from_slice(
        b"4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Annots [10 0 R 11 0 R 12 0 R 13 0 R 14 0 R] /Contents 5 0 R >>\nendobj\n",
    );
    let p0_stream = "BT /F1 14 Tf 60 704 Td (Go to page 3) Tj ET";
    offsets[5] = out.len();
    out.extend_from_slice(
        format!(
            "5 0 obj\n<< /Length {} >>\nstream\n{p0_stream}\nendstream\nendobj\n",
            p0_stream.len()
        )
        .as_bytes(),
    );

    for (i, label) in ["Target Page 2", "Target Page 3"].iter().enumerate() {
        let page_obj = 6 + i * 2;
        let content_obj = page_obj + 1;
        offsets[page_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{page_obj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_obj} 0 R >>\nendobj\n"
            )
            .as_bytes(),
        );
        let stream = format!("BT /F1 14 Tf 72 720 Td ({label}) Tj ET");
        offsets[content_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{content_obj} 0 obj\n<< /Length {} >>\nstream\n{stream}\nendstream\nendobj\n",
                stream.len()
            )
            .as_bytes(),
        );
    }

    // 10: Non-link annotation BEFORE links to ensure PdfPageAnnotations iteration never duplicates links.
    offsets[10] = out.len();
    out.extend_from_slice(
        b"10 0 obj\n<< /Type /Annot /Subtype /Text /Rect [10 10 30 30] /Contents (Margin comment) >>\nendobj\n",
    );

    // 11: Direct /Dest XYZ link targeting page index 2 at vertical point y=396 (500 permille down on 792pt page)
    offsets[11] = out.len();
    out.extend_from_slice(
        b"11 0 obj\n<< /Type /Annot /Subtype /Link /Rect [60 700 200 720] /Dest [8 0 R /XYZ 0 396 0] >>\nendobj\n",
    );

    // 12: /A /GoTo action targeting page index 1 with /Fit (no vertical offset)
    offsets[12] = out.len();
    out.extend_from_slice(
        b"12 0 obj\n<< /Type /Annot /Subtype /Link /Rect [60 660 220 680] /A << /S /GoTo /D [6 0 R /Fit] >> >>\nendobj\n",
    );

    // 13: Safe external HTTPS URI link
    offsets[13] = out.len();
    out.extend_from_slice(
        b"13 0 obj\n<< /Type /Annot /Subtype /Link /Rect [60 620 260 640] /A << /S /URI /URI (https://pubmed.ncbi.nlm.nih.gov/12345/) >> >>\nendobj\n",
    );

    // 14: Unsafe javascript: URI link (must be filtered out)
    offsets[14] = out.len();
    out.extend_from_slice(
        b"14 0 obj\n<< /Type /Annot /Subtype /Link /Rect [60 580 180 600] /A << /S /URI /URI (javascript:alert\\(1\\)) >> >>\nendobj\n",
    );

    finalize_pdf(out, &offsets, 1)
}

#[test]
fn sanitize_pdf_external_url_allows_only_safe_http_https_and_mailto_schemes() {
    assert_eq!(
        sanitize_pdf_external_url("https://pubmed.ncbi.nlm.nih.gov/12345/?q=test"),
        Some("https://pubmed.ncbi.nlm.nih.gov/12345/?q=test".to_string())
    );
    assert_eq!(
        sanitize_pdf_external_url("  http://shop.lww.com/  "),
        Some("http://shop.lww.com/".to_string())
    );
    assert_eq!(
        sanitize_pdf_external_url("HTTPS://Example.org/Path"),
        Some("HTTPS://Example.org/Path".to_string())
    );
    assert_eq!(
        sanitize_pdf_external_url("mailto:permissions@lww.com?subject=Reprint"),
        Some("mailto:permissions@lww.com?subject=Reprint".to_string())
    );

    assert_eq!(sanitize_pdf_external_url(""), None);
    assert_eq!(sanitize_pdf_external_url("   "), None);
    assert_eq!(sanitize_pdf_external_url("javascript:alert(1)"), None);
    assert_eq!(sanitize_pdf_external_url("file:///C:/Windows/System32/cmd.exe"), None);
    assert_eq!(sanitize_pdf_external_url("data:text/html,<script>1</script>"), None);
    assert_eq!(sanitize_pdf_external_url("https:///missing-host"), None);
    assert_eq!(sanitize_pdf_external_url("mailto:not-an-email"), None);
    assert_eq!(sanitize_pdf_external_url("https://evil.example/has space"), None);
    assert_eq!(sanitize_pdf_external_url("https://evil.example/\"quoted\""), None);
    assert_eq!(sanitize_pdf_external_url("https://evil.example/\nline"), None);
    let oversized = format!("https://example.org/{}", "a".repeat(2050));
    assert_eq!(sanitize_pdf_external_url(&oversized), None);
}

#[test]
fn extracts_internal_goto_and_sanitized_external_links_without_duplicates() {
    let tmp = tempfile::tempdir().unwrap();
    let pdf_path = tmp.path().join("links_test.pdf");
    std::fs::write(&pdf_path, build_links_test_pdf_bytes()).unwrap();

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    let layout = engine.extract_page_text_layout(book_id, 0).unwrap();
    assert_eq!(
        layout.links.len(),
        3,
        "expected exactly 3 valid links (filtering non-link Text annot and unsafe javascript URI), got {:?}",
        layout.links
    );

    let first = &layout.links[0];
    assert!((first.x - (60.0 / 612.0)).abs() < 0.01);
    assert!((first.y - (1.0 - 720.0 / 792.0)).abs() < 0.01);
    assert!((first.w - (140.0 / 612.0)).abs() < 0.01);
    assert!((first.h - (20.0 / 792.0)).abs() < 0.01);
    assert_eq!(
        first.target,
        PdfLinkTarget::Internal {
            page_index: 2,
            y_offset_permille: Some(500),
        }
    );

    let second = &layout.links[1];
    assert!((second.x - (60.0 / 612.0)).abs() < 0.01);
    assert!((second.y - (1.0 - 680.0 / 792.0)).abs() < 0.01);
    assert_eq!(
        second.target,
        PdfLinkTarget::Internal {
            page_index: 1,
            y_offset_permille: None,
        }
    );

    let third = &layout.links[2];
    assert_eq!(
        third.target,
        PdfLinkTarget::External {
            url: "https://pubmed.ncbi.nlm.nih.gov/12345/".to_string(),
        }
    );

    let serialized = serde_json::to_value(&layout.links).unwrap();
    assert_eq!(serialized[0]["target"]["kind"], "internal");
    assert_eq!(serialized[0]["target"]["pageIndex"], 2);
    assert_eq!(serialized[0]["target"]["yOffsetPermille"], 500);
    assert_eq!(serialized[1]["target"]["kind"], "internal");
    assert_eq!(serialized[1]["target"]["pageIndex"], 1);
    assert!(serialized[1]["target"]["yOffsetPermille"].is_null());
    assert_eq!(serialized[2]["target"]["kind"], "external");
    assert_eq!(
        serialized[2]["target"]["url"],
        "https://pubmed.ncbi.nlm.nih.gov/12345/"
    );
}

#[test]
fn studio_crop_matches_rotated_page_at_multiple_scales() {
    let tmp = tempfile::tempdir().unwrap();
    let guard = acquire_test_pdf_engine();
    let engine = &guard.engine;
    for angle in [0, 90, 180, 270] {
        let path = tmp.path().join(format!("rotate-{angle}.pdf"));
        std::fs::write(&path, quadrant_rotation(angle)).unwrap();
        let id = Uuid::new_v4();
        engine.open_book(id, path).unwrap();
        for scale in [750, 1500] {
            let full = image::load_from_memory(&engine.render_page_png(id, 0, scale).unwrap()).unwrap();
            let (w, h) = full.dimensions();
            let tile = TileRegion::Crop([0, 0, 500_000, 500_000]);
            let bytes = engine.render_page_tile_png(id, 0, scale, tile).unwrap();
            let actual = image::load_from_memory(&bytes).unwrap().into_rgba8();
            let expected = full.crop_imm(0, 0, w.div_ceil(2), h.div_ceil(2)).into_rgba8();
            assert_eq!(actual.dimensions(), expected.dimensions());
            assert!(actual.pixels().any(|p| p[0] < 230));
            assert!(actual == expected, "rotation={angle} scale={scale}");
        }
        engine.close_book(id).unwrap();
    }
}

/// Một trang có khối đen ở 25–75% bề ngang, 25–37,5% bề dọc tính từ trên xuống.
fn marked_page(w: u32, h: u32) -> Vec<u8> {
    let mut out = b"%PDF-1.4\n".to_vec();
    let (fw, fh) = (f64::from(w), f64::from(h));
    let stream = format!("0 g {} {} {} {} re f", fw * 0.25, fh * 0.625, fw * 0.5, fh * 0.125);
    let mut offsets = vec![0usize];
    for body in [
        "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
        format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w} {h}] /Contents 4 0 R >>"),
        format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()),
    ] {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n{body}\nendobj\n", offsets.len() - 1).as_bytes());
    }
    finalize_pdf(out, &offsets, 1)
}

#[test]
fn studio_crop_lowers_resolution_only_when_over_pixel_limit() {
    let tmp = tempfile::tempdir().unwrap();
    let guard = acquire_test_pdf_engine();
    let engine = &guard.engine;
    let open = |w: u32, h: u32| {
        let path = tmp.path().join(format!("{w}x{h}.pdf"));
        std::fs::write(&path, marked_page(w, h)).unwrap();
        let id = Uuid::new_v4();
        engine.open_book(id, path).unwrap();
        id
    };
    let full = [0, 0, 1_000_000, 1_000_000];
    let most = [100_003, 50_001, 1_000_000, 990_007];
    // A4 đứng, A4 ngang, A0, trang rất rộng.
    for (w, h) in [(595, 842), (842, 595), (2384, 3370), (3000, 1500)] {
        let id = open(w, h);
        for (crop, scale) in [(full, 2000), (full, 3000), (most, 2500)] {
            let png = engine.render_page_tile_png(id, 0, scale, TileRegion::Crop(crop)).unwrap();
            let img = image::load_from_memory(&png).unwrap().into_luma8();
            let (iw, ih) = img.dimensions();
            let label = format!("{w}x{h} crop={crop:?} scale={scale} -> {iw}x{ih}");
            let pixels = u64::from(iw) * u64::from(ih);
            assert!((7_900_000..=8_000_000).contains(&pixels), "{label}");

            let [l, t, r, b] = crop.map(|v| f64::from(v) / 1e6);
            let (cw, ch) = (r - l, b - t);
            let ratio = (f64::from(iw) / f64::from(ih)) / (f64::from(w) * cw / (f64::from(h) * ch));
            assert!((ratio - 1.0).abs() < 0.002, "{label} ratio={ratio}");

            // Vùng che lưu theo phần của ảnh, nên khối đen phải nằm đúng chỗ cũ.
            let dark = |x: f64, y: f64| {
                let at = |v: f64, size: u32| (v * f64::from(size)).round() as u32;
                img.get_pixel(at(x, iw), at(y, ih))[0] < 128
            };
            let (x0, x1) = ((0.25 - l) / cw, (0.75 - l) / cw);
            let (y0, y1) = ((0.25 - t) / ch, (0.375 - t) / ch);
            let d = 0.003;
            let (mx, my) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
            for (x, y, inside) in [
                (x0 - d, my, false), (x0 + d, my, true), (x1 - d, my, true), (x1 + d, my, false),
                (mx, y0 - d, false), (mx, y0 + d, true), (mx, y1 - d, true), (mx, y1 + d, false),
            ] {
                assert_eq!(dark(x, y), inside, "{label} x={x} y={y}");
            }
        }
        engine.close_book(id).unwrap();
    }

    // Cắt nhỏ vẫn trùng từng điểm ảnh với trang dựng ở đúng độ nét đã chọn.
    let id = open(595, 842);
    let page = image::load_from_memory(&engine.render_page_png(id, 0, 2000).unwrap()).unwrap();
    let (w, h) = page.dimensions();
    assert!(u64::from(w) * u64::from(h) > 8_000_000);
    let png = engine
        .render_page_tile_png(id, 0, 2000, TileRegion::Crop([0, 0, 500_000, 500_000]))
        .unwrap();
    let small = image::load_from_memory(&png).unwrap().into_rgba8();
    let expected = page.crop_imm(0, 0, w.div_ceil(2), h.div_ceil(2)).into_rgba8();
    assert_eq!(small.dimensions(), expected.dimensions());
    assert!(small == expected);
}

struct SyntheticPageItem<'a> {
    x_pt: f32,
    y_pt: f32,
    font_pt: f32,
    text: &'a str,
}

fn build_positioned_text_pdf_bytes(
    pages: &[Vec<SyntheticPageItem<'_>>],
    bookmarks: &[(&str, usize)],
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");

    let page_count = pages.len();
    let has_outlines = !bookmarks.is_empty();
    let outline_root_obj = 4 + page_count * 2;
    let total_objs = if has_outlines {
        outline_root_obj + bookmarks.len()
    } else {
        3 + page_count * 2
    };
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
    if has_outlines {
        out.extend_from_slice(
            format!("1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Outlines {outline_root_obj} 0 R >>\nendobj\n")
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
        for item in items {
            stream.push_str(&format!(
                "BT /F1 {:.1} Tf {:.1} {:.1} Td ({}) Tj ET\n",
                item.font_pt,
                item.x_pt,
                item.y_pt,
                escape_pdf_literal(item.text)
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
        let first_bm = outline_root_obj + 1;
        let last_bm = outline_root_obj + bookmarks.len();
        offsets[outline_root_obj] = out.len();
        out.extend_from_slice(
            format!(
                "{outline_root_obj} 0 obj\n<< /Type /Outlines /First {first_bm} 0 R /Last {last_bm} 0 R /Count {} >>\nendobj\n",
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
                    "{bm_obj} 0 obj\n<< /Title ({}) /Parent {outline_root_obj} 0 R{nav} /Dest [{page_obj} 0 R /Fit] >>\nendobj\n",
                    escape_pdf_literal(title)
                )
                .as_bytes(),
            );
        }
    }

    finalize_pdf(out, &offsets, 1)
}

#[test]
fn resolves_printed_pages_from_margin_folios_with_epages_missing_roman_and_figure_noise() {
    // 612 x 792 pt: y_pt=764 -> top ~3.5%, y_pt=36 -> bottom ~95.5%, y_pt=400 -> middle body.
    let item = |x_pt: f32, y_pt: f32, text: &'static str| SyntheticPageItem {
        x_pt,
        y_pt,
        font_pt: 10.0,
        text,
    };
    let pages: Vec<Vec<SyntheticPageItem<'_>>> = vec![
        // idx 0: unnumbered cover
        vec![item(200.0, 420.0, "Synthetic Textbook Cover")],
        // idx 1..3: Roman front matter (i, ii, iii) in top outer corners
        vec![item(550.0, 764.0, "i"), item(100.0, 500.0, "Preface")],
        vec![item(42.0, 764.0, "ii"), item(100.0, 500.0, "Contributors")],
        vec![item(550.0, 764.0, "iii"), item(100.0, 500.0, "Contents Intro")],
        // idx 4: TOC page with misleading right-column numbers (must not be treated as body folio)
        vec![
            item(550.0, 764.0, "10"),
            item(550.0, 740.0, "50"),
            item(550.0, 716.0, "120"),
            item(80.0, 764.0, "Chapter 1"),
        ],
        // idx 5: Chapter 1 opener: folio "1" at bottom-left, figure numbers "12" and "20" in body
        vec![
            item(42.0, 36.0, "1"),
            item(100.0, 720.0, "Chapter 1"),
            item(260.0, 400.0, "Fig 12"),
            item(320.0, 360.0, "20"),
        ],
        // idx 6..8: body pages 2, 3, 4 (with distracting body numbers)
        vec![item(42.0, 764.0, "2"), item(300.0, 764.0, "1"), item(200.0, 450.0, "10")],
        vec![item(550.0, 764.0, "3"), item(300.0, 764.0, "1"), item(200.0, 450.0, "15")],
        vec![item(42.0, 764.0, "4"), item(300.0, 764.0, "1"), item(200.0, 450.0, "2024")],
        // idx 9..11: mid-chapter inserted electronic pages 4.e1, 4.e2, 4.e3
        vec![item(540.0, 36.0, "4.e1"), item(100.0, 500.0, "References")],
        vec![item(42.0, 764.0, "4.e2"), item(100.0, 500.0, "References")],
        vec![item(540.0, 764.0, "4.e3"), item(100.0, 500.0, "References")],
        // idx 12: Chapter 2 opener with MISSING page number (uniquely page 5 between 4.e3 and 6)
        vec![item(100.0, 720.0, "Chapter 2"), item(200.0, 400.0, "Figure 10")],
        // idx 13..15: body pages 6, 7, 8 (figure numbers "3" and "10" in body)
        vec![item(42.0, 764.0, "6"), item(300.0, 764.0, "2")],
        vec![item(550.0, 764.0, "7"), item(300.0, 764.0, "2"), item(240.0, 380.0, "3"), item(310.0, 380.0, "10")],
        vec![item(42.0, 764.0, "8"), item(300.0, 764.0, "2")],
        // idx 16..17: inserted electronic pages 8.e1, 8.e2
        vec![item(540.0, 36.0, "8.e1"), item(100.0, 500.0, "References")],
        vec![item(42.0, 764.0, "8.e2"), item(100.0, 500.0, "References")],
        // idx 18..20: Chapter 3 pages 9, 10, 11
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
    let pdf_path = tmp.path().join("synthetic_epages.pdf");
    std::fs::write(&pdf_path, build_positioned_text_pdf_bytes(&pages, &bookmarks)).unwrap();

    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);
    let book_id = Uuid::new_v4();
    engine.open_book(book_id, pdf_path).unwrap();

    // Fixed offset 5 would map "6" -> 10 (wrong by 3) and "10" -> 14 (wrong by 5).
    assert_eq!(engine.resolve_printed_page_label(book_id, "1", 5).unwrap(), Some(5));
    assert_eq!(engine.resolve_printed_page_label(book_id, "4", 5).unwrap(), Some(8));
    assert_eq!(engine.resolve_printed_page_label(book_id, "4.e2", 5).unwrap(), Some(10));
    assert_eq!(engine.resolve_printed_page_label(book_id, "5", 5).unwrap(), Some(12));
    assert_eq!(engine.resolve_printed_page_label(book_id, "6", 5).unwrap(), Some(13));
    assert_eq!(engine.resolve_printed_page_label(book_id, "10", 5).unwrap(), Some(19));
    assert_eq!(engine.resolve_printed_page_label(book_id, "ii", 5).unwrap(), Some(2));

    // Verify exact vs approximate flags via resolve_citation_page:
    let exact_10 = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id,
            file_path: None,
            file_sha256: None,
            cache_path: None,
            printed_label: Some("10"),
            chapter_hint: Some("3"),
            page_label_offset: 5,
        })
        .unwrap()
        .unwrap();
    assert_eq!(exact_10.page_index, 19);
    assert!(!exact_10.approximate);

    // Figure-only number "20" (appears in body of idx 5, exceeds max printed page 11):
    // must NOT jump to idx 5; opens nearest page (end of book) and flags approximate = true.
    let approx_out_of_range = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id,
            file_path: None,
            file_sha256: None,
            cache_path: None,
            printed_label: Some("20"),
            chapter_hint: None,
            page_label_offset: 5,
        })
        .unwrap()
        .unwrap();
    assert_eq!(approx_out_of_range.page_index, 20);
    assert!(approx_out_of_range.approximate);

    // Chapter-only citation resolves directly to TOC chapter 3 (idx 18) with approximate = false.
    let ch_only = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id,
            file_path: None,
            file_sha256: None,
            cache_path: None,
            printed_label: None,
            chapter_hint: Some("3"),
            page_label_offset: 5,
        })
        .unwrap()
        .unwrap();
    assert_eq!(ch_only.page_index, 18);
    assert!(!ch_only.approximate);

    // Closed-book resolution via file_path + rebuildable disk cache must work without evicting open docs.
    let closed_id = Uuid::new_v4();
    let closed_pdf = tmp.path().join("closed_epages.pdf");
    std::fs::write(&closed_pdf, build_positioned_text_pdf_bytes(&pages, &bookmarks)).unwrap();
    let cache_file = tmp.path().join("pdf_folio_cache.json");
    let fake_sha = "1".repeat(64);
    let from_disk = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: closed_id,
            file_path: Some(&closed_pdf),
            file_sha256: Some(&fake_sha),
            cache_path: Some(&cache_file),
            printed_label: Some("10"),
            chapter_hint: Some("3"),
            page_label_offset: 5,
        })
        .unwrap()
        .unwrap();
    assert_eq!(from_disk.page_index, 19);
    assert!(!from_disk.approximate);
    assert_eq!(engine.memory_stats().open_doc_count, 1);
    assert!(cache_file.is_file());

    // Simulate app restart (clear all in-memory state) and verify rebuildable cache hit.
    engine.close_all_books().unwrap();
    let after_restart = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: closed_id,
            file_path: Some(&closed_pdf),
            file_sha256: Some(&fake_sha),
            cache_path: Some(&cache_file),
            printed_label: Some("10"),
            chapter_hint: Some("3"),
            page_label_offset: 5,
        })
        .unwrap()
        .unwrap();
    assert_eq!(after_restart.page_index, 19);
    assert!(!after_restart.approximate);
}

#[test]
fn resolves_dual_footer_and_flags_approximate_for_ambiguous_gap_and_scanned_pdf() {
    fn item<'a>(x_pt: f32, y_pt: f32, text: &'a str) -> SyntheticPageItem<'a> {
        SyntheticPageItem {
            x_pt,
            y_pt,
            font_pt: 10.0,
            text,
        }
    }
    let tmp = tempfile::tempdir().unwrap();
    let guard = acquire_test_pdf_engine();
    let engine = Arc::clone(&guard.engine);

    // 1) Dual-number bottom-center footer (book page + resetting chapter page) + constant header "9"
    let book_nums: Vec<String> = (1..=15).map(|n| n.to_string()).collect();
    let ch_nums: Vec<String> = (0..15).map(|i| ((i % 5) + 1).to_string()).collect();
    let dual_pages: Vec<Vec<SyntheticPageItem<'_>>> = (0..15)
        .map(|i| {
            vec![
                item(260.0, 764.0, "9"),
                item(295.0, 32.0, &book_nums[i]),
                item(320.0, 32.0, &ch_nums[i]),
            ]
        })
        .collect();
    let dual_pdf = tmp.path().join("dual_footer.pdf");
    std::fs::write(&dual_pdf, build_positioned_text_pdf_bytes(&dual_pages, &[])).unwrap();
    let dual_id = Uuid::new_v4();
    engine.open_book(dual_id, dual_pdf).unwrap();
    let dual_res = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: dual_id,
            file_path: None,
            file_sha256: None,
            cache_path: None,
            printed_label: Some("12"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .unwrap();
    assert_eq!(dual_res.page_index, 11);
    assert!(!dual_res.approximate);

    // 2) Ambiguous missing page gap: 3 consecutive unnumbered pages between printed "2" and "4"
    let gap_pages: Vec<Vec<SyntheticPageItem<'_>>> = vec![
        vec![item(42.0, 764.0, "1")],
        vec![item(550.0, 764.0, "2")],
        vec![item(200.0, 400.0, "Unnumbered A")],
        vec![item(200.0, 400.0, "Unnumbered B")],
        vec![item(200.0, 400.0, "Unnumbered C")],
        vec![item(42.0, 764.0, "4")],
        vec![item(550.0, 764.0, "5")],
    ];
    let gap_pdf = tmp.path().join("ambiguous_gap.pdf");
    std::fs::write(&gap_pdf, build_positioned_text_pdf_bytes(&gap_pages, &[])).unwrap();
    let gap_id = Uuid::new_v4();
    engine.open_book(gap_id, gap_pdf).unwrap();
    let gap_res = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: gap_id,
            file_path: None,
            file_sha256: None,
            cache_path: None,
            printed_label: Some("3"),
            chapter_hint: None,
            page_label_offset: 0,
        })
        .unwrap()
        .unwrap();
    assert!((1..=5).contains(&gap_res.page_index));
    assert!(gap_res.approximate);

    // 3) Scanned/textless PDF with TOC falls back to TOC chapter and flags approximate = true
    let empty_pages: Vec<Vec<SyntheticPageItem<'_>>> = vec![vec![], vec![], vec![], vec![], vec![]];
    let scanned_pdf = tmp.path().join("scanned.pdf");
    std::fs::write(
        &scanned_pdf,
        build_positioned_text_pdf_bytes(&empty_pages, &[("Chapter 2: Airway", 3)]),
    )
    .unwrap();
    let scanned_id = Uuid::new_v4();
    engine.open_book(scanned_id, scanned_pdf).unwrap();
    let scanned_res = engine
        .resolve_citation_page(CitationPageLookupRequest {
            book_id: scanned_id,
            file_path: None,
            file_sha256: None,
            cache_path: None,
            printed_label: Some("42"),
            chapter_hint: Some("2"),
            page_label_offset: 0,
        })
        .unwrap()
        .unwrap();
    assert_eq!(scanned_res.page_index, 3);
    assert!(scanned_res.approximate);
}
