mod common;

use std::fs;
use std::io::Cursor;

use ash_core::db::{TOMBSTONE_TTL_MS, fts, open_database, verify_database_integrity};
use ash_core::flashcards::{
    ClozeBlank, CreateFlashcardInput, DEFAULT_DECK_ID, FLASHCARD_FTS_ENTITY_KIND,
    FlashcardCardType, FlashcardError, FlashcardImageRef, FlashcardSourceKind,
    MAX_FLASHCARD_IMAGE_BYTES, MAX_IMAGE_DIMENSION, UpdateFlashcardInput, create_deck,
    create_flashcard, delete_deck, delete_flashcard, derive_cloze_front_text, ensure_default_deck,
    get_due_flashcard_queue, ingest_flashcard_image_bytes, ingest_flashcard_image_from_path,
    inspect_and_validate_image_bytes, list_decks, list_flashcard_counts_by_book_highlights,
    list_flashcard_counts_by_questions, list_flashcards, list_flashcards_by_question,
    parse_cloze_blanks, review_flashcard, set_flashcard_suspended, update_deck, update_flashcard,
};
use ash_core::knowledge::{KnowledgeIndex, TermSourceKind};
use ash_core::library::delete_highlight;
use ash_core::qbank::importer::import_gmhs_zip;
use ash_core::srs::{RatingSource, SrsRating, flashcard_card_id, get_srs_card, query_srs_queue_counts};
use ash_core::svg::AshSvgRenderer;
use ash_storage::{StorageError, resolve_windows_data_root};
use common::gmhs_fixture::GmhsSyntheticFixture;
use image::{ImageBuffer, ImageEncoder, Rgba, codecs::png::PngEncoder};
use rusqlite::{Connection, params};
use serde_json::json;
use tempfile::tempdir;
use uuid::Uuid;

fn make_real_png_bytes(width: u32, height: u32) -> Vec<u8> {
    let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
        ImageBuffer::from_pixel(width, height, Rgba([12, 160, 148, 255]));
    let mut out = Vec::new();
    PngEncoder::new(Cursor::new(&mut out))
        .write_image(img.as_raw(), width, height, image::ExtendedColorType::Rgba8)
        .unwrap();
    out
}

fn make_synthetic_png_header(width: u32, height: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity(45);
    out.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    out.extend_from_slice(&13u32.to_be_bytes());
    out.extend_from_slice(b"IHDR");
    out.extend_from_slice(&width.to_be_bytes());
    out.extend_from_slice(&height.to_be_bytes());
    out.extend_from_slice(&[8, 6, 0, 0, 0]);
    out.extend_from_slice(&[0, 0, 0, 0]); // dummy CRC
    out.extend_from_slice(&0u32.to_be_bytes());
    out.extend_from_slice(b"IEND");
    out.extend_from_slice(&[0xAE, 0x42, 0x60, 0x82]);
    out
}

fn make_jpeg_sof0_bytes(width: u16, height: u16) -> Vec<u8> {
    let mut out = Vec::new();
    // SOI
    out.extend_from_slice(&[0xFF, 0xD8]);
    // APP0 segment (length = 16)
    out.extend_from_slice(&[0xFF, 0xE0, 0x00, 0x10]);
    out.extend_from_slice(b"JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00");
    // DHT segment (0xC4 - must NOT be mistaken for SOF!)
    out.extend_from_slice(&[0xFF, 0xC4, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00]);
    // SOF0 segment (0xC0, length = 11: 2 len + 1 prec + 2 h + 2 w + 1 comp + 3*1)
    out.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x0B, 0x08]);
    out.extend_from_slice(&height.to_be_bytes());
    out.extend_from_slice(&width.to_be_bytes());
    out.extend_from_slice(&[0x01, 0x01, 0x11, 0x00]);
    // SOS + EOI
    out.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00]);
    out.extend_from_slice(&[0xFF, 0xD9]);
    out
}

fn make_webp_vp8_bytes(width: u16, height: u16) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(22u32).to_le_bytes()); // 4 WEBP + 8 hdr + 10 payload
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(b"VP8 ");
    out.extend_from_slice(&(10u32).to_le_bytes());
    // Frame tag (bit 0 = 0 => keyframe), then start code 9D 01 2A
    out.extend_from_slice(&[0x10, 0x00, 0x00, 0x9D, 0x01, 0x2A]);
    out.extend_from_slice(&(width & 0x3FFF).to_le_bytes());
    out.extend_from_slice(&(height & 0x3FFF).to_le_bytes());
    out
}

fn make_webp_vp8l_bytes(width: u32, height: u32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(18u32).to_le_bytes()); // 4 WEBP + 8 hdr + 5 payload + 1 pad
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(b"VP8L");
    out.extend_from_slice(&(5u32).to_le_bytes());
    out.push(0x2F);
    let packed = ((width - 1) & 0x3FFF) | (((height - 1) & 0x3FFF) << 14);
    out.extend_from_slice(&packed.to_le_bytes());
    out.push(0x00); // RIFF even padding
    out
}

fn make_webp_vp8x_bytes(width: u32, height: u32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(22u32).to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(b"VP8X");
    out.extend_from_slice(&(10u32).to_le_bytes());
    out.extend_from_slice(&[0x10, 0x00, 0x00, 0x00]); // flags
    let w_bytes = (width - 1).to_le_bytes();
    let h_bytes = (height - 1).to_le_bytes();
    out.extend_from_slice(&w_bytes[0..3]);
    out.extend_from_slice(&h_bytes[0..3]);
    out
}

fn seed_device_book_highlight_and_qbank(
    tmp: &tempfile::TempDir,
    conn: &mut Connection,
    layout: &ash_storage::StorageLayout,
    now_ms: i64,
) -> (String, String, i64) {
    conn.execute(
        "INSERT INTO sync_device_state (singleton_id, device_id, updated_ms)
         VALUES (1, 'device-win-fc', ?1)",
        params![now_ms],
    )
    .unwrap();

    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let zip_path = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_path);
    import_gmhs_zip(conn, layout, &renderer, &zip_path, now_ms).unwrap();

    let question_id: i64 = conn
        .query_row(
            "SELECT id FROM questions WHERE external_id = 'LAB-Q1'",
            [],
            |r| r.get(0),
        )
        .unwrap();

    let book_id = Uuid::new_v4().to_string();
    let highlight_id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO library_books (
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, created_ms, updated_ms
         ) VALUES (?1, 'Pharmacology of Anesthesia', 'Miller', '[]', 0,
                   ?2, ?3, 120, ?4, ?4)",
        params![
            book_id,
            format!("library/books/{book_id}.pdf"),
            "a".repeat(64),
            now_ms,
        ],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO library_highlights (
            id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
            term_tags_json, created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, 14, '[{\"x\":0.1,\"y\":0.2,\"w\":0.3,\"h\":0.04}]', 'amber',
                   'Succinylcholine causes hyperkalemia in burn injuries', 'Check K+ first',
                   '[]', ?3, ?3, NULL)",
        params![highlight_id, book_id, now_ms],
    )
    .unwrap();

    (book_id, highlight_id, question_id)
}

#[test]
fn flashcard_media_validation_cloze_crud_tombstones_and_knowledge_sync() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let t0 = 1_750_000_000_000i64;
    let (book_id, highlight_id, question_id) =
        seed_device_book_highlight_and_qbank(&tmp, &mut conn, &layout, t0);

    // 1. Image header & bounds validation (PNG IHDR, JPEG SOF0, WebP VP8/VP8L/VP8X)
    let real_png = make_real_png_bytes(16, 12);
    let png_hdr = inspect_and_validate_image_bytes(&real_png).unwrap();
    assert_eq!(png_hdr.mime_type, "image/png");
    assert_eq!(png_hdr.file_ext, "png");
    assert_eq!((png_hdr.width, png_hdr.height), (16, 12));

    let jpeg_bytes = make_jpeg_sof0_bytes(640, 480);
    let jpg_hdr = inspect_and_validate_image_bytes(&jpeg_bytes).unwrap();
    assert_eq!(jpg_hdr.mime_type, "image/jpeg");
    assert_eq!(jpg_hdr.file_ext, "jpg");
    assert_eq!((jpg_hdr.width, jpg_hdr.height), (640, 480));

    let vp8_hdr = inspect_and_validate_image_bytes(&make_webp_vp8_bytes(320, 240)).unwrap();
    assert_eq!(vp8_hdr.mime_type, "image/webp");
    assert_eq!((vp8_hdr.width, vp8_hdr.height), (320, 240));

    let vp8l_hdr = inspect_and_validate_image_bytes(&make_webp_vp8l_bytes(1024, 768)).unwrap();
    assert_eq!(vp8l_hdr.mime_type, "image/webp");
    assert_eq!((vp8l_hdr.width, vp8l_hdr.height), (1024, 768));

    let vp8x_hdr = inspect_and_validate_image_bytes(&make_webp_vp8x_bytes(2048, 1536)).unwrap();
    assert_eq!(vp8x_hdr.mime_type, "image/webp");
    assert_eq!((vp8x_hdr.width, vp8x_hdr.height), (2048, 1536));

    // Boundary 8192 px accepted; 8193 px & 0 px & oversized > 5 MiB & spoofed rejected
    assert_eq!(
        inspect_and_validate_image_bytes(&make_synthetic_png_header(
            MAX_IMAGE_DIMENSION,
            MAX_IMAGE_DIMENSION
        ))
        .unwrap()
        .width,
        MAX_IMAGE_DIMENSION
    );
    assert!(matches!(
        inspect_and_validate_image_bytes(&make_synthetic_png_header(MAX_IMAGE_DIMENSION + 1, 100)),
        Err(FlashcardError::ImageDimensionsOutOfRange { .. })
    ));
    assert!(matches!(
        inspect_and_validate_image_bytes(&make_synthetic_png_header(0, 100)),
        Err(FlashcardError::ImageDimensionsOutOfRange { .. })
    ));
    assert!(matches!(
        inspect_and_validate_image_bytes(&make_webp_vp8x_bytes(8193, 100)),
        Err(FlashcardError::ImageDimensionsOutOfRange { .. })
    ));
    assert!(matches!(
        inspect_and_validate_image_bytes(b"not an image"),
        Err(FlashcardError::InvalidImage(_))
    ));
    assert!(matches!(
        inspect_and_validate_image_bytes(b""),
        Err(FlashcardError::InvalidImage(_))
    ));
    assert!(matches!(
        inspect_and_validate_image_bytes(&real_png[..18]),
        Err(FlashcardError::InvalidImage(_))
    ));
    // Exact 5 MiB boundary accepted, 5 MiB + 1 rejected; progressive SOF2 JPEG accepted
    let mut exact_max_png = make_synthetic_png_header(100, 100);
    exact_max_png.resize(MAX_FLASHCARD_IMAGE_BYTES, 0);
    assert_eq!(
        inspect_and_validate_image_bytes(&exact_max_png)
            .unwrap()
            .byte_length,
        MAX_FLASHCARD_IMAGE_BYTES
    );

    let mut sof2_jpeg = make_jpeg_sof0_bytes(800, 600);
    let sof0_pos = sof2_jpeg.windows(2).position(|w| w == [0xFF, 0xC0]).unwrap();
    sof2_jpeg[sof0_pos + 1] = 0xC2; // SOF2 progressive
    let sof2_hdr = inspect_and_validate_image_bytes(&sof2_jpeg).unwrap();
    assert_eq!((sof2_hdr.width, sof2_hdr.height), (800, 600));

    let mut oversized = vec![0u8; MAX_FLASHCARD_IMAGE_BYTES + 1];
    oversized[..real_png.len()].copy_from_slice(&real_png);
    assert!(matches!(
        inspect_and_validate_image_bytes(&oversized),
        Err(FlashcardError::ImageTooLarge)
    ));

    let oversized_path = tmp.path().join("too_big.png");
    fs::write(&oversized_path, &oversized).unwrap();
    assert!(matches!(
        ingest_flashcard_image_from_path(&mut conn, &layout, &oversized_path, t0 + 50),
        Err(FlashcardError::ImageTooLarge)
    ));

    #[cfg(windows)]
    {
        let link_src = tmp.path().join("link_img.jpg");
        let real_target = tmp.path().join("real_target.jpg");
        fs::write(&real_target, &jpeg_bytes).unwrap();
        if std::os::windows::fs::symlink_file(&real_target, &link_src).is_ok() {
            assert!(matches!(
                ingest_flashcard_image_from_path(&mut conn, &layout, &link_src, t0 + 60),
                Err(FlashcardError::Storage(StorageError::SymlinkDetected(_)))
            ));
        }
    }

    // Ingest bytes & path + deduplication
    let media1 = ingest_flashcard_image_bytes(&mut conn, &layout, &real_png, t0 + 100).unwrap();
    assert!(!media1.deduplicated);
    assert!(media1.disk_path.starts_with(&layout.media_flashcards_dir));
    assert!(media1.disk_path.is_file());

    let jpg_path = tmp.path().join("airway.jpg");
    fs::write(&jpg_path, &jpeg_bytes).unwrap();
    let media2 = ingest_flashcard_image_from_path(&mut conn, &layout, &jpg_path, t0 + 200).unwrap();
    assert!(!media2.deduplicated);
    assert_eq!(media2.file_ext, "jpg");

    let media1_dup =
        ingest_flashcard_image_bytes(&mut conn, &layout, &real_png, t0 + 300).unwrap();
    assert!(media1_dup.deduplicated);
    assert_eq!(media1_dup.sha256, media1.sha256);

    let blob_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM flashcard_media_blobs", [], |r| r.get(0))
        .unwrap();
    assert_eq!(blob_count, 2);

    // 2. Cloze parser & front derivation
    let nfd_cloze = "Đặt {{c1::Nô\u{0323}i khi\u{0301} qua\u{0309}n::đường thở}} khi {{c2::OK}}.";
    let blanks = parse_cloze_blanks(nfd_cloze).unwrap();
    assert_eq!(
        blanks,
        vec![
            ClozeBlank {
                index: 1,
                answer: "Nội khí quản".to_string(),
                hint: Some("đường thở".to_string()),
                raw_start_byte: blanks[0].raw_start_byte,
                raw_end_byte: blanks[0].raw_end_byte,
            },
            ClozeBlank {
                index: 2,
                answer: "OK".to_string(),
                hint: None,
                raw_start_byte: blanks[1].raw_start_byte,
                raw_end_byte: blanks[1].raw_end_byte,
            },
        ]
    );
    assert_eq!(
        derive_cloze_front_text("{{c1::Succinylcholine::NMB}} gây {{c2::tăng kali máu}}."),
        "[NMB] gây [...]."
    );
    assert_eq!(derive_cloze_front_text("{{c1::Propofol}}"), "[...]");
    for bad_cloze in [
        "",
        "Không có chỗ trống",
        "{{c0::Zero}}",
        "{{c1::   }}",
        "{{c1::::hint}}",
        "{{c1::unclosed",
        "{{c1:single_colon}}",
        "{{c1::outer {{c2::inner}}}}",
    ] {
        assert!(
            matches!(
                parse_cloze_blanks(bad_cloze),
                Err(FlashcardError::InvalidCloze(_))
            ),
            "should reject cloze {bad_cloze:?}"
        );
    }

    // 3. Reject missing media / highlight / question references
    assert!(matches!(
        create_flashcard(
            &mut conn,
            CreateFlashcardInput {
                deck_id: None,
                card_type: FlashcardCardType::Basic,
                front: "Propofol".to_string(),
                back: "IV anesthetic".to_string(),
                cloze_template: None,
                extra_note: None,
                image_refs: vec![FlashcardImageRef {
                    sha256: "f".repeat(64),
                    caption: None,
                }],
                source_kind: FlashcardSourceKind::Manual,
                source_ref: None,
                source_question_id: None,
                source_highlight_id: None,
            },
            t0 + 400,
        ),
        Err(FlashcardError::MediaNotFound(_))
    ));
    assert!(matches!(
        create_flashcard(
            &mut conn,
            CreateFlashcardInput {
                deck_id: None,
                card_type: FlashcardCardType::Basic,
                front: "Propofol".to_string(),
                back: "IV anesthetic".to_string(),
                cloze_template: None,
                extra_note: None,
                image_refs: vec![],
                source_kind: FlashcardSourceKind::LibraryHighlight,
                source_ref: None,
                source_question_id: None,
                source_highlight_id: Some("missing-hl".to_string()),
            },
            t0 + 400,
        ),
        Err(FlashcardError::SourceHighlightNotFound(_))
    ));
    assert!(matches!(
        create_flashcard(
            &mut conn,
            CreateFlashcardInput {
                deck_id: Some("missing-deck".to_string()),
                card_type: FlashcardCardType::Basic,
                front: "Propofol".to_string(),
                back: "IV anesthetic".to_string(),
                cloze_template: None,
                extra_note: None,
                image_refs: vec![],
                source_kind: FlashcardSourceKind::Manual,
                source_ref: None,
                source_question_id: None,
                source_highlight_id: None,
            },
            t0 + 400,
        ),
        Err(FlashcardError::DeckNotFound(_))
    ));
    conn.execute(
        "INSERT INTO library_highlights (
            id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
            term_tags_json, created_ms, updated_ms, deleted_at_ms
         ) VALUES ('hl-deleted', ?1, 2, '[{\"x\":0.1,\"y\":0.2,\"w\":0.3,\"h\":0.04}]',
                   'amber', 'Deleted quote', '', '[]', ?2, ?2, ?2)",
        params![book_id, t0],
    )
    .unwrap();
    assert!(matches!(
        create_flashcard(
            &mut conn,
            CreateFlashcardInput {
                deck_id: None,
                card_type: FlashcardCardType::Basic,
                front: "Propofol".to_string(),
                back: "IV anesthetic".to_string(),
                cloze_template: None,
                extra_note: None,
                image_refs: vec![],
                source_kind: FlashcardSourceKind::LibraryHighlight,
                source_ref: None,
                source_question_id: None,
                source_highlight_id: Some("hl-deleted".to_string()),
            },
            t0 + 400,
        ),
        Err(FlashcardError::SourceHighlightNotFound(_))
    ));
    assert!(matches!(
        create_flashcard(
            &mut conn,
            CreateFlashcardInput {
                deck_id: None,
                card_type: FlashcardCardType::Basic,
                front: "Propofol".to_string(),
                back: "IV anesthetic".to_string(),
                cloze_template: None,
                extra_note: None,
                image_refs: vec![],
                source_kind: FlashcardSourceKind::QBank,
                source_ref: None,
                source_question_id: Some(999_999),
                source_highlight_id: None,
            },
            t0 + 400,
        ),
        Err(FlashcardError::SourceQuestionNotFound(999_999))
    ));

    // 4. Create Cloze card (with image + highlight link) & Basic card (<=60 chars + qbank link)
    let cloze_card = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None, // auto-ensures deck-default
            card_type: FlashcardCardType::Cloze,
            front: String::new(), // auto-derived via derive_cloze_front_text
            back: "Chống chỉ định bỏng nặng sau 24 giờ".to_string(),
            cloze_template: Some(
                "{{c1::Succinylcholine::Thuốc giãn cơ khử cực}} làm tăng kali máu.".to_string(),
            ),
            extra_note: Some("Theo dõi ECG và điện giải đồ".to_string()),
            image_refs: vec![FlashcardImageRef {
                sha256: media1.sha256.clone(),
                caption: Some("Biểu đồ kali huyết tương".to_string()),
            }],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: Some(json!({ "chapter": 34 })),
            source_question_id: None,
            source_highlight_id: Some(highlight_id.clone()),
        },
        t0 + 1_000,
    )
    .unwrap();
    assert_eq!(cloze_card.deck_id, DEFAULT_DECK_ID);
    assert_eq!(
        cloze_card.front,
        "[Thuốc giãn cơ khử cực] làm tăng kali máu."
    );
    assert_eq!(cloze_card.book_id.as_deref(), Some(book_id.as_str()));
    assert_eq!(cloze_card.page_index, Some(14));
    assert_eq!(cloze_card.image_refs.len(), 1);
    assert!(!cloze_card.is_suspended);

    let basic_card = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: Some(DEFAULT_DECK_ID.to_string()),
            card_type: FlashcardCardType::Basic,
            front: "Đặt nội khí quản".to_string(),
            back: "Kiểm tra EtCO2 dạng sóng liên tục để xác nhận vị trí ống".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: Some(json!({ "externalId": "LAB-Q1" })),
            source_question_id: Some(question_id),
            source_highlight_id: None,
        },
        t0 + 2_000,
    )
    .unwrap();
    assert_eq!(basic_card.book_id, None);
    assert_eq!(basic_card.page_index, None);

    // Also add a Basic card > 60 chars + Cloze blank < 3 chars to verify KnowledgeIndex length filters
    let _long_basic = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "LongBasicTerm".repeat(5), // 65 chars > 60
            back: "Long front should not pollute KnowledgeIndex".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        t0 + 2_500,
    )
    .unwrap();

    let listed = list_flashcards(&conn, Some(DEFAULT_DECK_ID), 50, 0).unwrap();
    assert_eq!(listed.len(), 3);

    // 5. FTS5 search (Vietnamese with diacritics & folded)
    let fts_diacritic = fts::search_fts(
        &conn,
        "Đặt nội khí quản",
        Some(FLASHCARD_FTS_ENTITY_KIND),
        10,
    )
    .unwrap();
    assert_eq!(fts_diacritic.len(), 1);
    assert_eq!(fts_diacritic[0].entity_id, basic_card.id);

    let fts_folded =
        fts::search_fts(&conn, "tang kali mau", Some(FLASHCARD_FTS_ENTITY_KIND), 10).unwrap();
    assert_eq!(fts_folded.len(), 1);
    assert_eq!(fts_folded[0].entity_id, cloze_card.id);

    let fts_cloze_answer = fts::search_fts(
        &conn,
        "succinylcholine",
        Some(FLASHCARD_FTS_ENTITY_KIND),
        10,
    )
    .unwrap();
    assert_eq!(fts_cloze_answer.len(), 1);
    assert_eq!(fts_cloze_answer[0].entity_id, cloze_card.id);

    // 6. KnowledgeIndex integration: Cloze answer (>=3) + Basic front (<=60) + highlight link
    let idx = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    let succ_ev = idx.lookup_term("Succinylcholine");
    assert_eq!(succ_ev.len(), 1);
    assert_eq!(succ_ev[0].source_kind, TermSourceKind::ClozeAnswer);
    assert_eq!(succ_ev[0].book_id.as_deref(), Some(book_id.as_str()));
    assert_eq!(succ_ev[0].page_index, Some(14));

    let basic_ev = idx.lookup_term("đặt nội khí quản");
    assert_eq!(basic_ev.len(), 1);
    assert_eq!(basic_ev[0].source_kind, TermSourceKind::BasicCardFront);
    assert!(idx.lookup_term(&"LongBasicTerm".repeat(5)).is_empty());

    let spans = idx.scan_text("Chuẩn bị Đặt nội khí quản và tránh Succinylcholine.");
    assert_eq!(spans.len(), 2);

    // 7. Update flashcard re-syncs FTS5 cleanly
    let updated_basic = update_flashcard(
        &mut conn,
        &basic_card.id,
        UpdateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Sugammadex".to_string(),
            back: "Đối kháng Rocuronium chọn lọc".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![FlashcardImageRef {
                sha256: media2.sha256.clone(),
                caption: None,
            }],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: Some(json!({ "externalId": "LAB-Q1" })),
            source_question_id: Some(question_id),
            source_highlight_id: None,
        },
        t0 + 3_000,
    )
    .unwrap();
    assert_eq!(updated_basic.front, "Sugammadex");
    assert!(
        fts::search_fts(
            &conn,
            "dat noi khi quan",
            Some(FLASHCARD_FTS_ENTITY_KIND),
            10
        )
        .unwrap()
        .is_empty()
    );
    assert_eq!(
        fts::search_fts(&conn, "sugammadex", Some(FLASHCARD_FTS_ENTITY_KIND), 10)
            .unwrap()
            .len(),
        1
    );

    // 8. Soft-delete flashcard -> suspends SRS, strips FTS5 & KnowledgeIndex, writes 180d tombstone
    let delete_ts = t0 + 5_000;
    delete_flashcard(&mut conn, &cloze_card.id, delete_ts).unwrap();

    let srs_after_del = get_srs_card(&conn, &flashcard_card_id(&cloze_card.id))
        .unwrap()
        .unwrap();
    assert!(srs_after_del.is_suspended);
    assert!(
        fts::search_fts(
            &conn,
            "succinylcholine",
            Some(FLASHCARD_FTS_ENTITY_KIND),
            10
        )
        .unwrap()
        .is_empty()
    );
    let idx_after_del = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    assert!(idx_after_del.lookup_term("Succinylcholine").is_empty());
    assert_eq!(idx_after_del.lookup_term("Sugammadex").len(), 1);

    let (del_at, exp_at, dev_id): (i64, i64, String) = conn
        .query_row(
            "SELECT deleted_at_ms, expires_at_ms, source_device_id
             FROM sync_tombstones
             WHERE entity_kind = 'flashcard' AND entity_id = ?1",
            params![cloze_card.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(del_at, delete_ts);
    assert_eq!(exp_at, delete_ts + TOMBSTONE_TTL_MS);
    assert_eq!(dev_id, "device-win-fc");

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn flashcard_due_queue_and_fsrs5_review_and_deck_guards() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let t0 = 1_750_000_000_000i64;

    conn.execute(
        "INSERT INTO sync_device_state (singleton_id, device_id, updated_ms)
         VALUES (1, 'device-win-deck', ?1)",
        params![t0],
    )
    .unwrap();

    let default_deck = ensure_default_deck(&conn, t0).unwrap();
    assert_eq!(default_deck.id, DEFAULT_DECK_ID);
    assert!(default_deck.is_default);

    assert!(matches!(
        delete_deck(&mut conn, DEFAULT_DECK_ID, t0 + 100),
        Err(FlashcardError::CannotDeleteDefaultDeck)
    ));

    let custom_deck = create_deck(
        &mut conn,
        "Dược lý Gây mê",
        Some("Thuốc mê tĩnh mạch và giãn cơ"),
        Some("cobalt"),
        t0 + 200,
    )
    .unwrap();
    assert!(!custom_deck.is_default);
    assert_eq!(list_decks(&conn).unwrap().len(), 2);

    let updated_deck = update_deck(
        &mut conn,
        &custom_deck.id,
        "Dược lý Hồi sức",
        Some("Cập nhật phác đồ"),
        Some("teal"),
        None,
        t0 + 300,
    )
    .unwrap();
    assert_eq!(updated_deck.name, "Dược lý Hồi sức");

    let card = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: Some(custom_deck.id.clone()),
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: "Giảm huyết áp qua giãn mạch ngoại vi".to_string(),
            cloze_template: Some("{{c1::Propofol}} là thuốc khởi mê tĩnh mạch.".to_string()),
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        t0 + 400,
    )
    .unwrap();

    // Cannot delete non-empty deck
    assert!(matches!(
        delete_deck(&mut conn, &custom_deck.id, t0 + 500),
        Err(FlashcardError::DeckNotEmpty)
    ));

    // Suspend/unsuspend round-trip + camelCase JSON contract
    let suspended_srs = set_flashcard_suspended(&mut conn, &card.id, true, t0 + 550).unwrap();
    assert!(suspended_srs.is_suspended);
    assert!(
        get_due_flashcard_queue(&conn, Some(&custom_deck.id), 20, t0 + 560)
            .unwrap()
            .is_empty()
    );
    assert!(matches!(
        review_flashcard(&mut conn, &card.id, SrsRating::Good, "fc-susp", None, t0 + 570),
        Err(FlashcardError::InvalidInput(_))
    ));
    let unsuspended_srs = set_flashcard_suspended(&mut conn, &card.id, false, t0 + 580).unwrap();
    assert!(!unsuspended_srs.is_suspended);

    // Due queue returns due card with 4 FSRS-5 previews
    let due_before = get_due_flashcard_queue(&conn, Some(&custom_deck.id), 20, t0 + 600).unwrap();
    assert_eq!(due_before.len(), 1);
    let due_json = serde_json::to_value(&due_before[0]).unwrap();
    assert!(due_json.get("card").is_some());
    assert!(due_json.get("srs").is_some());
    assert!(due_json.get("clozeBlanks").is_some());
    assert!(due_json.get("intervalPreviews").is_some());
    assert!(due_json["card"].get("deckId").is_some());
    assert!(due_json["card"].get("deckName").is_some());
    assert!(due_json["card"].get("cardType").is_some());
    assert!(due_json["card"].get("imageRefs").is_some());
    assert_eq!(due_before.len(), 1);
    assert_eq!(due_before[0].card.id, card.id);
    assert_eq!(due_before[0].cloze_blanks.len(), 1);
    assert_eq!(due_before[0].cloze_blanks[0].answer, "Propofol");
    assert_eq!(due_before[0].interval_previews.len(), 4);
    assert_eq!(due_before[0].interval_previews[0].rating, 1);
    assert_eq!(due_before[0].interval_previews[3].rating, 4);

    // Review card with Good -> advances due_epoch_ms into future and clears immediate queue
    let review_t = t0 + 1_000;
    let outcome = review_flashcard(
        &mut conn,
        &card.id,
        SrsRating::Good,
        "fc-review-1",
        Some(3_200),
        review_t,
    )
    .unwrap();
    assert!(!outcome.idempotent_replay);
    assert_eq!(outcome.log.rating, SrsRating::Good);
    assert_eq!(outcome.log.rating_source, RatingSource::Manual);
    assert!(outcome.card.due_epoch_ms > review_t);
    assert!(outcome.card.scheduled_days >= 1);

    let replay = review_flashcard(
        &mut conn,
        &card.id,
        SrsRating::Good,
        "fc-review-1",
        Some(3_200),
        review_t + 50,
    )
    .unwrap();
    assert!(replay.idempotent_replay);
    assert_eq!(replay.log.id, outcome.log.id);

    assert!(
        get_due_flashcard_queue(&conn, Some(&custom_deck.id), 20, review_t + 100)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        get_due_flashcard_queue(
            &conn,
            Some(&custom_deck.id),
            20,
            outcome.card.due_epoch_ms
        )
        .unwrap()
        .len(),
        1
    );
    let counts = query_srs_queue_counts(&conn, review_t + 100).unwrap();
    assert_eq!(counts.flashcard_total_count, 1);
    assert_eq!(counts.flashcard_due_count, 0);

    // Move card to default deck -> custom deck becomes empty and can be deleted with tombstone
    update_flashcard(
        &mut conn,
        &card.id,
        UpdateFlashcardInput {
            deck_id: Some(DEFAULT_DECK_ID.to_string()),
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: card.back.clone(),
            cloze_template: card.cloze_template.clone(),
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        t0 + 2_000,
    )
    .unwrap();

    let deck_del_ts = t0 + 3_000;
    delete_deck(&mut conn, &custom_deck.id, deck_del_ts).unwrap();
    assert_eq!(list_decks(&conn).unwrap().len(), 1);

    let (del_at, exp_at, dev_id): (i64, i64, String) = conn
        .query_row(
            "SELECT deleted_at_ms, expires_at_ms, source_device_id
             FROM sync_tombstones
             WHERE entity_kind = 'flashcard_deck' AND entity_id = ?1",
            params![custom_deck.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(del_at, deck_del_ts);
    assert_eq!(exp_at, deck_del_ts + TOMBSTONE_TTL_MS);
    assert_eq!(dev_id, "device-win-deck");

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn update_deck_resyncs_fts5_for_more_than_500_flashcards() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let t0 = 1_750_000_000_000i64;

    let deck = create_deck(&mut conn, "OldDeckAlpha", None, Some("teal"), t0).unwrap();

    let mut first_card_id = String::new();
    let mut card_505_id = String::new();
    for i in 1..=505i64 {
        let created = create_flashcard(
            &mut conn,
            CreateFlashcardInput {
                deck_id: Some(deck.id.clone()),
                card_type: FlashcardCardType::Basic,
                front: format!("CardToken{i:04}"),
                back: format!("Clinical note {i:04}"),
                cloze_template: None,
                extra_note: None,
                image_refs: vec![],
                source_kind: FlashcardSourceKind::Manual,
                source_ref: None,
                source_question_id: None,
                source_highlight_id: None,
            },
            t0 + i,
        )
        .unwrap();
        if i == 1 {
            first_card_id = created.id.clone();
        } else if i == 505 {
            card_505_id = created.id;
        }
    }

    assert_eq!(
        fts::search_fts(
            &conn,
            "OldDeckAlpha CardToken0001",
            Some(FLASHCARD_FTS_ENTITY_KIND),
            10,
        )
        .unwrap()
        .len(),
        1
    );

    let renamed = update_deck(
        &mut conn,
        &deck.id,
        "NewDeckBeta",
        None,
        Some("teal"),
        None,
        t0 + 1_000,
    )
    .unwrap();
    assert_eq!(renamed.name, "NewDeckBeta");
    assert_eq!(renamed.card_count, 505);

    assert!(
        fts::search_fts(&conn, "OldDeckAlpha", Some(FLASHCARD_FTS_ENTITY_KIND), 10)
            .unwrap()
            .is_empty(),
        "no card should retain the old deck name in search_fts after update_deck"
    );

    let hit_first = fts::search_fts(
        &conn,
        "NewDeckBeta CardToken0001",
        Some(FLASHCARD_FTS_ENTITY_KIND),
        10,
    )
    .unwrap();
    assert_eq!(hit_first.len(), 1);
    assert_eq!(hit_first[0].entity_id, first_card_id);

    let hit_505 = fts::search_fts(
        &conn,
        "NewDeckBeta CardToken0505",
        Some(FLASHCARD_FTS_ENTITY_KIND),
        10,
    )
    .unwrap();
    assert_eq!(hit_505.len(), 1);
    assert_eq!(hit_505[0].entity_id, card_505_id);

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn update_flashcard_preserves_soft_deleted_source_highlight_and_rejects_new_deleted_highlight() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let t0 = 1_750_000_000_000i64;
    let (book_id, highlight_id, _question_id) =
        seed_device_book_highlight_and_qbank(&tmp, &mut conn, &layout, t0);

    // Seed a second soft-deleted highlight so we verify re-assigning to a different deleted highlight still fails.
    conn.execute(
        "INSERT INTO library_highlights (
            id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
            term_tags_json, created_ms, updated_ms, deleted_at_ms
         ) VALUES ('hl-other-deleted', ?1, 3, '[{\"x\":0.1,\"y\":0.2,\"w\":0.3,\"h\":0.04}]',
                   'amber', 'Other deleted quote', '', '[]', ?2, ?2, ?2)",
        params![book_id, t0],
    )
    .unwrap();

    let custom_deck = create_deck(&mut conn, "Airway Notes", None, Some("teal"), t0 + 100).unwrap();
    let img_bytes = make_real_png_bytes(16, 12);
    let media = ingest_flashcard_image_bytes(&mut conn, &layout, &img_bytes, t0 + 150).unwrap();

    let created = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Succinylcholine burn risk".to_string(),
            back: "Hyperkalemia after 24h".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: Some(json!({ "bookId": book_id, "pageIndex": 14 })),
            source_question_id: None,
            source_highlight_id: Some(highlight_id.clone()),
        },
        t0 + 200,
    )
    .unwrap();
    assert_eq!(
        created.source_highlight_id.as_deref(),
        Some(highlight_id.as_str())
    );

    // Soft-delete the linked PDF highlight.
    delete_highlight(&mut conn, &highlight_id, t0 + 300).unwrap();

    // Updating front, deck, and image_refs while preserving the same source_highlight_id must succeed.
    let updated = update_flashcard(
        &mut conn,
        &created.id,
        UpdateFlashcardInput {
            deck_id: Some(custom_deck.id.clone()),
            card_type: FlashcardCardType::Basic,
            front: "Succinylcholine burn contraindication".to_string(),
            back: "Avoid >24h post-burn due to extrajunctional AChR upregulation".to_string(),
            cloze_template: None,
            extra_note: Some("Use rocuronium instead".to_string()),
            image_refs: vec![FlashcardImageRef {
                sha256: media.sha256,
                caption: Some("Burn window".to_string()),
            }],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: Some(json!({ "bookId": book_id, "pageIndex": 14 })),
            source_question_id: None,
            source_highlight_id: Some(format!("  {highlight_id}  ")),
        },
        t0 + 400,
    )
    .unwrap();
    assert_eq!(updated.deck_id, custom_deck.id);
    assert_eq!(updated.front, "Succinylcholine burn contraindication");
    assert_eq!(updated.image_refs.len(), 1);
    assert_eq!(
        updated.source_highlight_id.as_deref(),
        Some(highlight_id.as_str())
    );
    assert_eq!(updated.book_id, None);

    // Re-assigning to a different soft-deleted highlight must still fail with SourceHighlightNotFound.
    let err = update_flashcard(
        &mut conn,
        &created.id,
        UpdateFlashcardInput {
            deck_id: Some(custom_deck.id),
            card_type: FlashcardCardType::Basic,
            front: "Changed highlight".to_string(),
            back: "Should fail".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: Some("hl-other-deleted".to_string()),
        },
        t0 + 500,
    )
    .unwrap_err();
    assert!(matches!(
        err,
        FlashcardError::SourceHighlightNotFound(ref id) if id == "hl-other-deleted"
    ));

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn list_flashcards_by_question_returns_only_active_cards_linked_to_question() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let t0 = 1_750_000_000_000i64;
    let (_book_id, _highlight_id, question_id) =
        seed_device_book_highlight_and_qbank(&tmp, &mut conn, &layout, t0);

    let other_qid: i64 = conn
        .query_row(
            "SELECT id FROM questions WHERE id != ?1 LIMIT 1",
            [question_id],
            |r| r.get(0),
        )
        .unwrap();

    assert!(list_flashcards_by_question(&conn, 0).unwrap().is_empty());
    assert!(list_flashcards_by_question(&conn, -5).unwrap().is_empty());
    assert!(list_flashcards_by_question(&conn, question_id).unwrap().is_empty());

    let cloze_card = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: String::new(),
            cloze_template: Some("Truyền {{c1::Dantrolene}} 2,5 mg/kg".to_string()),
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: Some(json!({ "questionExternalId": "QB-1" })),
            source_question_id: Some(question_id),
            source_highlight_id: None,
        },
        t0 + 100,
    )
    .unwrap();

    let basic_card = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Xử trí sốt cao ác tính?".to_string(),
            back: "Ngừng thuốc kích phát, bolus Dantrolene.".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: None,
            source_question_id: Some(question_id),
            source_highlight_id: None,
        },
        t0 + 200,
    )
    .unwrap();

    let deleted_card = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Thẻ sẽ xóa".to_string(),
            back: "Đã xóa".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: None,
            source_question_id: Some(question_id),
            source_highlight_id: None,
        },
        t0 + 300,
    )
    .unwrap();
    delete_flashcard(&mut conn, &deleted_card.id, t0 + 400).unwrap();

    let _other_card = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Câu khác".to_string(),
            back: "Nội dung khác".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: None,
            source_question_id: Some(other_qid),
            source_highlight_id: None,
        },
        t0 + 500,
    )
    .unwrap();

    let found = list_flashcards_by_question(&conn, question_id).unwrap();
    let ids: Vec<&str> = found.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, vec![basic_card.id.as_str(), cloze_card.id.as_str()]);

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn list_flashcard_counts_by_book_highlights_counts_only_active_non_osce_cards() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let t0 = 1_750_000_000_000i64;
    let (book_id, highlight_id, _question_id) =
        seed_device_book_highlight_and_qbank(&tmp, &mut conn, &layout, t0);

    let hl_second = Uuid::new_v4().to_string();
    let hl_deleted = Uuid::new_v4().to_string();
    let other_book_id = Uuid::new_v4().to_string();
    let hl_other_book = Uuid::new_v4().to_string();

    conn.execute(
        "INSERT INTO library_books (
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, created_ms, updated_ms
         ) VALUES (?1, 'Other Book', 'Author', '[]', 0, ?2, ?3, 50, ?4, ?4)",
        params![
            other_book_id,
            format!("library/books/{other_book_id}.pdf"),
            "b".repeat(64),
            t0,
        ],
    )
    .unwrap();
    for (hid, bid) in [
        (&hl_second, &book_id),
        (&hl_deleted, &book_id),
        (&hl_other_book, &other_book_id),
    ] {
        conn.execute(
            "INSERT INTO library_highlights (
                id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
                term_tags_json, created_ms, updated_ms, deleted_at_ms
             ) VALUES (?1, ?2, 3, '[{\"x\":0.1,\"y\":0.2,\"w\":0.3,\"h\":0.04}]', 'teal',
                       'Ketamine preserves airway reflexes', '', '[]', ?3, ?3, NULL)",
            params![hid, bid, t0],
        )
        .unwrap();
    }

    assert!(
        list_flashcard_counts_by_book_highlights(&conn, "   ")
            .unwrap()
            .is_empty()
    );
    assert!(
        list_flashcard_counts_by_book_highlights(&conn, &book_id)
            .unwrap()
            .is_empty()
    );

    let deleted_deck = create_deck(&mut conn, "Deck sẽ xóa", None, None, t0 + 10).unwrap();

    // Two active non-OSCE cards linked to highlight_id + one active card on hl_second
    for idx in 0..2 {
        create_flashcard(
            &mut conn,
            CreateFlashcardInput {
                deck_id: None,
                card_type: FlashcardCardType::Cloze,
                front: String::new(),
                back: String::new(),
                cloze_template: Some(format!("Tác dụng phụ {{{{c1::tăng kali {idx}}}}}")),
                extra_note: None,
                image_refs: vec![],
                source_kind: FlashcardSourceKind::LibraryHighlight,
                source_ref: Some(json!({ "bookId": book_id, "highlightId": highlight_id })),
                source_question_id: None,
                source_highlight_id: Some(highlight_id.clone()),
            },
            t0 + 20 + i64::from(idx),
        )
        .unwrap();
    }
    create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: String::new(),
            cloze_template: Some("{{c1::Ketamine}} giữ phản xạ đường thở".to_string()),
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: Some(hl_second.clone()),
        },
        t0 + 30,
    )
    .unwrap();

    // Exclusions: soft-deleted card, card in deleted deck, OSCE card, deleted highlight, other book
    let to_delete = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: String::new(),
            cloze_template: Some("Thẻ sẽ xóa {{c1::nội dung}}".to_string()),
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: Some(highlight_id.clone()),
        },
        t0 + 40,
    )
    .unwrap();
    delete_flashcard(&mut conn, &to_delete.id, t0 + 41).unwrap();

    create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: Some(deleted_deck.id.clone()),
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: String::new(),
            cloze_template: Some("Thẻ thuộc {{c1::deck xóa}}".to_string()),
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: Some(highlight_id.clone()),
        },
        t0 + 50,
    )
    .unwrap();
    conn.execute(
        "UPDATE flashcard_decks SET deleted_at_ms = ?1 WHERE id = ?2",
        params![t0 + 51, deleted_deck.id],
    )
    .unwrap();

    let osce_card = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: String::new(),
            cloze_template: Some("Trạm {{c1::OSCE}} không đếm".to_string()),
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: Some(highlight_id.clone()),
        },
        t0 + 60,
    )
    .unwrap();
    conn.execute(
        "UPDATE flashcards
         SET source_ref_json = '{\"osce\":{\"version\":1,\"itemId\":\"ST-1\",\"revisionId\":\"rev-1\"}}'
         WHERE id = ?1",
        params![osce_card.id],
    )
    .unwrap();

    create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: String::new(),
            cloze_template: Some("Highlight sẽ bị xóa {{c1::abc}}".to_string()),
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: Some(hl_deleted.clone()),
        },
        t0 + 70,
    )
    .unwrap();
    delete_highlight(&mut conn, &hl_deleted, t0 + 71).unwrap();

    create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: String::new(),
            cloze_template: Some("Sách khác {{c1::xyz}}".to_string()),
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: Some(hl_other_book),
        },
        t0 + 80,
    )
    .unwrap();

    let counts = list_flashcard_counts_by_book_highlights(&conn, &book_id).unwrap();
    assert_eq!(counts.len(), 2);
    assert_eq!(counts.get(&highlight_id), Some(&2));
    assert_eq!(counts.get(&hl_second), Some(&1));
    assert_eq!(counts.get(&hl_deleted), None);

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn list_flashcard_counts_by_questions_handles_filters_dedup_and_chunking() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let t0 = 1_750_000_000_000i64;
    let (_book_id, _highlight_id, q1) =
        seed_device_book_highlight_and_qbank(&tmp, &mut conn, &layout, t0);
    assert!(q1 <= 500, "q1 must reside in the first SQL IN chunk");

    let source_id: i64 = conn
        .query_row("SELECT source_id FROM questions WHERE id = ?1", [q1], |r| {
            r.get(0)
        })
        .unwrap();
    let q_high = 600i64;
    let q_zero = 700i64;
    for (qid, ext) in [(q_high, "LAB-Q600"), (q_zero, "LAB-Q700")] {
        conn.execute(
            "INSERT INTO questions (id, source_id, external_id) VALUES (?1, ?2, ?3)",
            params![qid, source_id, ext],
        )
        .unwrap();
    }

    assert!(list_flashcard_counts_by_questions(&conn, &[]).unwrap().is_empty());
    assert!(
        list_flashcard_counts_by_questions(&conn, &[0, -1, -42])
            .unwrap()
            .is_empty()
    );
    assert!(
        list_flashcard_counts_by_questions(&conn, &[q1, q_high, q_zero])
            .unwrap()
            .is_empty()
    );

    let deleted_deck = create_deck(&mut conn, "Deck xóa cho câu hỏi", None, None, t0 + 10).unwrap();

    // Two active non-OSCE cards on q1, one on q_high (chunk 2), zero on q_zero.
    for idx in 0..2 {
        create_flashcard(
            &mut conn,
            CreateFlashcardInput {
                deck_id: None,
                card_type: FlashcardCardType::Basic,
                front: format!("Câu hỏi q1 #{idx}"),
                back: "Đáp án".to_string(),
                cloze_template: None,
                extra_note: None,
                image_refs: vec![],
                source_kind: FlashcardSourceKind::QBank,
                source_ref: None,
                source_question_id: Some(q1),
                source_highlight_id: None,
            },
            t0 + 20 + idx,
        )
        .unwrap();
    }
    create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Câu hỏi ở lô thứ 2".to_string(),
            back: "Đáp án".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: None,
            source_question_id: Some(q_high),
            source_highlight_id: None,
        },
        t0 + 30,
    )
    .unwrap();

    // Exclusions: soft-deleted card, card in soft-deleted deck, OSCE card.
    let to_delete = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Thẻ sẽ xóa".to_string(),
            back: "Đáp án".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: None,
            source_question_id: Some(q1),
            source_highlight_id: None,
        },
        t0 + 40,
    )
    .unwrap();
    delete_flashcard(&mut conn, &to_delete.id, t0 + 41).unwrap();

    create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: Some(deleted_deck.id.clone()),
            card_type: FlashcardCardType::Basic,
            front: "Thẻ deck xóa".to_string(),
            back: "Đáp án".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: None,
            source_question_id: Some(q1),
            source_highlight_id: None,
        },
        t0 + 50,
    )
    .unwrap();
    conn.execute(
        "UPDATE flashcard_decks SET deleted_at_ms = ?1 WHERE id = ?2",
        params![t0 + 51, deleted_deck.id],
    )
    .unwrap();

    let osce_card = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Thẻ OSCE".to_string(),
            back: "Đáp án".to_string(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::QBank,
            source_ref: None,
            source_question_id: Some(q1),
            source_highlight_id: None,
        },
        t0 + 60,
    )
    .unwrap();
    conn.execute(
        "UPDATE flashcards
         SET source_ref_json = '{\"osce\":{\"version\":1,\"itemId\":\"ST-1\",\"revisionId\":\"rev-1\"}}'
         WHERE id = ?1",
        params![osce_card.id],
    )
    .unwrap();

    // Include duplicates, invalid IDs, and >500 distinct positive IDs spanning two chunks.
    let mut query_ids: Vec<i64> = (1..=505).collect();
    query_ids.extend([q1, q1, q_high, q_high, q_zero, 0, -5]);

    let counts = list_flashcard_counts_by_questions(&conn, &query_ids).unwrap();
    assert_eq!(counts.len(), 2);
    assert_eq!(counts.get(&q1), Some(&2));
    assert_eq!(counts.get(&q_high), Some(&1));
    assert_eq!(counts.get(&q_zero), None);

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn ensure_default_deck_only_enqueues_sync_event_when_creating_or_restoring_default_deck() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let t0 = 1_750_000_000_000i64;

    conn.execute(
        "INSERT INTO sync_device_state (singleton_id, device_id, last_outbox_seq, updated_ms)
         VALUES (1, 'device-win-314', 0, ?1)",
        params![t0],
    )
    .unwrap();

    // Lần đầu: tạo mới bộ mặc định -> thêm đúng 1 sự kiện deck_upsert.
    let first = ensure_default_deck(&conn, t0).unwrap();
    assert_eq!(first.id, DEFAULT_DECK_ID);
    let outbox_after_create: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sync_outbox WHERE event_type = 'deck_upsert'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let seq_after_create: i64 = conn
        .query_row(
            "SELECT last_outbox_seq FROM sync_device_state WHERE singleton_id = 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(outbox_after_create, 1);
    assert_eq!(seq_after_create, 1);

    // Mô phỏng kho sau khôi phục hoặc sau khi đã dọn outbox: bộ mặc định đã tồn tại và đang hoạt động.
    conn.execute("DELETE FROM sync_outbox", []).unwrap();

    // Gọi lại ensure_default_deck (như flashcard_list_decks) không được thêm sự kiện thừa hay tăng seq.
    let second = ensure_default_deck(&conn, t0 + 1_000).unwrap();
    assert_eq!(second.id, DEFAULT_DECK_ID);
    let outbox_after_noop: i64 = conn
        .query_row("SELECT COUNT(*) FROM sync_outbox", [], |r| r.get(0))
        .unwrap();
    let seq_after_noop: i64 = conn
        .query_row(
            "SELECT last_outbox_seq FROM sync_device_state WHERE singleton_id = 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(outbox_after_noop, 0);
    assert_eq!(seq_after_noop, 1);

    // Khi bộ mặc định bị đánh dấu xóa mềm hoặc mất cờ mặc định, ensure_default_deck phải phục hồi và ghi sự kiện.
    conn.execute(
        "UPDATE flashcard_decks SET deleted_at_ms = ?1 WHERE id = ?2",
        params![t0 + 1_500, DEFAULT_DECK_ID],
    )
    .unwrap();
    let restored = ensure_default_deck(&conn, t0 + 2_000).unwrap();
    assert_eq!(restored.id, DEFAULT_DECK_ID);
    assert!(restored.is_default);
    let outbox_after_restore: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sync_outbox WHERE event_type = 'deck_upsert'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(outbox_after_restore, 1);
}
