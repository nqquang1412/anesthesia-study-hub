#[path = "../../ash-core/tests/common/last_r1.rs"]
mod last_r1;
#[path = "../../ash-core/tests/common/gmhs_fixture.rs"]
mod gmhs_fixture;

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use ash_core::db::{
    canonical_json_and_sha256, ensure_sync_device_state, fts::search_fts,
    mark_sync_paused_after_restore, open_database, sha256_hex_bytes,
};
use ash_core::flashcards::media::ingest_flashcard_image_bytes;
use ash_core::flashcards::store::{
    CreateFlashcardInput, UpdateFlashcardInput, create_deck, create_flashcard, delete_deck,
    delete_flashcard, get_flashcard, list_decks, review_flashcard, set_flashcard_suspended,
    update_flashcard,
};
use ash_core::flashcards::{FlashcardCardType, FlashcardImageRef, FlashcardSourceKind};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::library::PdfEngine;
use ash_core::library::store::{
    CreateHighlightInput, NormalizedHighlightRect, UpdateBookMetadataInput, UpdateHighlightInput,
    create_bookmark, create_highlight, delete_bookmark, delete_highlight, get_library_book,
    get_reading_position, list_bookmarks, list_highlights, register_imported_pdf_in_library,
    update_highlight, update_library_book_metadata, upsert_reading_position,
};
use ash_core::qbank::importer::import_gmhs_zip;
use ash_core::qbank::session::{
    CreateStudySessionInput, QuestionPoolFilter, StudyMode, StudySessionStatus,
    create_study_session, finish_or_abandon_session, get_study_session_state, list_study_sessions,
    submit_tutor_item,
};
use ash_core::srs::{SrsRating, flashcard_card_id, get_srs_card, override_srs_review, qbank_card_id};
use ash_core::svg::AshSvgRenderer;
use ash_storage::{StorageLayout, resolve_android_data_root};
use ash_sync::model::{SYNC_SCHEMA_VERSION, SyncArchiveManifestFile};
use ash_sync::{
    SYNC_FORMAT_V1, SYNC_MANIFEST_PATH, SyncArchiveManifest, SyncEnvelope, SyncError,
    SyncEventRecord, apply_sync_envelope, backfill_local_state_to_outbox, export_sync_zip,
    import_sync_zip,
};
use gmhs_fixture::GmhsSyntheticFixture;
use rusqlite::{Connection, OptionalExtension};
use serde_json::json;
use tempfile::TempDir;
use uuid::Uuid;
use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

const ONE_BY_ONE_PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44,
    0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
    0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00,
    0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
    0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
];

struct TestPdfEngineGuard {
    _lock: MutexGuard<'static, ()>,
    engine: Arc<PdfEngine>,
}

#[test]
fn practice_is_absent_from_backfill_and_zip_while_mastered_sessions_round_trip() {
    use ash_core::qbank::session::practice::{PracticeAction, PracticeStore};
    let now = 1_700_000_000_000;
    let mut a = TestDevice::new(now);
    let mut b = TestDevice::new(now);
    import_sample_gmhs(&mut a, now);
    import_sample_gmhs(&mut b, now);
    let knowledge = KnowledgeIndex::rebuild_from_db(&a.conn).unwrap();
    let mut practice = PracticeStore::default();
    let exam = serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":1}"#).unwrap();
    let p = practice
        .create(&a.conn, exam, &knowledge, now + 100)
        .unwrap();
    practice
        .apply(
            &a.conn,
            &p.session.id,
            PracticeAction::ObserveClock,
            &knowledge,
            now + 1100,
        )
        .unwrap();
    backfill_local_state_to_outbox(&mut a.conn, now + 1200).unwrap();
    let count =
        |conn: &Connection, sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
    assert_eq!(
        count(
            &a.conn,
            "SELECT COUNT(*) FROM sync_outbox WHERE event_type IN ('session_completed','review_log')"
        ),
        0
    );
    let mut input: CreateStudySessionInput =
        serde_json::from_str(r#"{"mode":"tutor","questionLimit":1,"keepCaseOrder":false}"#)
            .unwrap();
    for i in 1..=3 {
        if i == 3 {
            input.pool = QuestionPoolFilter::Mastered;
        }
        let time = now + i * 10000;
        let s = create_study_session(&mut a.conn, input.clone(), &knowledge, time).unwrap();
        let correct = a
            .conn
            .query_row(
                "SELECT ordinal FROM answer_options WHERE revision_id=? AND is_correct=1",
                [s.active_item.question_revision_id],
                |r| r.get(0),
            )
            .unwrap();
        submit_tutor_item(
            &mut a.conn,
            &s.session.id,
            1,
            correct,
            2000,
            &knowledge,
            time + 1,
        )
        .unwrap();
    }
    for suffix in ["", "-wal", "-shm", "-journal"] {
        fs::write(a.layout.db_dir.join(format!("pdf_search_cache.sqlite{suffix}")), b"private-index-only").unwrap();
    }
    let zip = a.dir().join("mastered.zip");
    export_sync_zip(&mut a.conn, &a.layout, &zip, now + 40000).unwrap();
    let exported = zip::ZipArchive::new(File::open(&zip).unwrap()).unwrap();
    assert!(
        exported
            .file_names()
            .all(|path| !path.unwrap().contains("pdf_search_cache"))
    );
    drop(exported);
    for i in 0..2 {
        import_sync_zip(&mut b.conn, &b.layout, &zip, now + 50000 + i).unwrap();
        assert_eq!(count(&b.conn, "SELECT COUNT(*) FROM study_sessions"), 3);
        assert_eq!(
            count(
                &b.conn,
                "SELECT COUNT(*) FROM study_sessions WHERE json_extract(filter_snapshot_json, '$.pool')='mastered'"
            ),
            1
        );
        assert_eq!(count(&b.conn, "SELECT COUNT(*) FROM answer_attempts"), 3);
        assert_eq!(count(&b.conn, "SELECT COUNT(*) FROM srs_review_logs"), 3);
    }
}

impl Drop for TestPdfEngineGuard {
    fn drop(&mut self) {
        let _ = self.engine.close_all_books();
    }
}

fn acquire_pdf_engine() -> TestPdfEngineGuard {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    static ENGINE: OnceLock<Arc<PdfEngine>> = OnceLock::new();
    let lock = LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let pdfium_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("src-tauri")
        .join("vendor")
        .join("pdfium")
        .join("win-x64")
        .join("pdfium.dll");
    let engine = Arc::clone(
        ENGINE.get_or_init(|| Arc::new(PdfEngine::new(Some(pdfium_path), 512 * 1024).unwrap())),
    );
    let _ = engine.close_all_books();
    TestPdfEngineGuard {
        _lock: lock,
        engine,
    }
}

struct TestDevice {
    _root: TempDir,
    layout: StorageLayout,
    conn: Connection,
    device_id: String,
}

impl TestDevice {
    fn new(now_ms: i64) -> Self {
        let root = tempfile::tempdir().unwrap();
        let layout = resolve_android_data_root(root.path()).unwrap();
        let conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
        let device_id = ensure_sync_device_state(&conn, now_ms).unwrap();
        Self {
            _root: root,
            layout,
            conn,
            device_id,
        }
    }

    fn dir(&self) -> &Path {
        self._root.path()
    }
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

fn build_test_pdf_bytes(page_texts: &[&str], title: &str) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");

    let page_count = page_texts.len();
    let total_objs = 4 + page_count * 2;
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

    let info_obj = 4 + page_count * 2;
    offsets[info_obj] = out.len();
    out.extend_from_slice(
        format!(
            "{info_obj} 0 obj\n<< /Title ({}) /Author (Sync Test) >>\nendobj\n",
            escape_pdf_literal(title)
        )
        .as_bytes(),
    );

    let xref_offset = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n", offsets.len()).as_bytes());
    out.extend_from_slice(b"0000000000 65535 f \n");
    for off in offsets.iter().skip(1) {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R /Info {info_obj} 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
            offsets.len()
        )
        .as_bytes(),
    );
    out
}

fn import_sample_gmhs(dev: &mut TestDevice, now_ms: i64) {
    let zip_path = dev.dir().join("sample_gmhs.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_path);
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    import_gmhs_zip(&mut dev.conn, &dev.layout, &renderer, &zip_path, now_ms).unwrap();
}

fn import_sample_pdf(dev: &mut TestDevice, book_id: Uuid, now_ms: i64) -> String {
    let pdf_path = dev.dir().join(format!("{book_id}.pdf"));
    fs::write(
        &pdf_path,
        build_test_pdf_bytes(
            &[
                "Airway pharmacology Propofol induction overview",
                "MAC sevoflurane hemodynamic response",
            ],
            "Morgan Mikhail Extract",
        ),
    )
    .unwrap();
    let guard = acquire_pdf_engine();
    let res = register_imported_pdf_in_library(
        &mut dev.conn,
        &dev.layout,
        &guard.engine,
        book_id,
        &pdf_path,
        Some("Morgan Mikhail.pdf"),
        now_ms,
    )
    .unwrap();
    res.book.id
}

#[test]
fn fsrs_replay_supersedes_collision_missing_parent_defer_and_qbank_idem_collision() {
    let mut dev_a = TestDevice::new(1_700_000_000_000);
    let mut dev_b = TestDevice::new(1_700_000_000_000);
    import_sample_gmhs(&mut dev_a, 1_700_000_000_000);
    import_sample_gmhs(&mut dev_b, 1_700_000_000_000);

    let card = create_flashcard(
        &mut dev_a.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Liễu khởi mê Propofol".into(),
            back: "1.5 - 2.5 mg/kg IV".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: Vec::new(),
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        1_700_000_010_000,
    )
    .unwrap();

    let rev_a1 = review_flashcard(
        &mut dev_a.conn,
        &card.id,
        SrsRating::Good,
        "fc-rev-1",
        Some(8_000),
        1_700_000_020_000,
    )
    .unwrap();

    // Create a local QBank attempt on Device A (attempt_id = 1, idempotency_key = "qbank-attempt:1")
    // AND a different local QBank attempt on Device B (also attempt_id = 1, "qbank-attempt:1")
    let ki_a = KnowledgeIndex::rebuild_from_db(&dev_a.conn).unwrap();
    let sess_a = create_study_session(
        &mut dev_a.conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Tutor A".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: Vec::new(),
            lesson_external_ids: Vec::new(),
            lesson_keys: Vec::new(),
            difficulties: Vec::new(),
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: Vec::new(),
            quick_mode: false,
        },
        &ki_a,
        1_700_000_030_000,
    )
    .unwrap();
    let opt_a = sess_a.active_item.options[0].ordinal;
    let submitted_a = submit_tutor_item(
        &mut dev_a.conn,
        &sess_a.session.id,
        1,
        opt_a,
        5_000,
        &ki_a,
        1_700_000_035_000,
    )
    .unwrap();
    assert_eq!(submitted_a.session.status, StudySessionStatus::Submitted);

    let ki_b = KnowledgeIndex::rebuild_from_db(&dev_b.conn).unwrap();
    let sess_b = create_study_session(
        &mut dev_b.conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Tutor B".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: Vec::new(),
            lesson_external_ids: Vec::new(),
            lesson_keys: Vec::new(),
            difficulties: Vec::new(),
            question_limit: Some(2),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: Vec::new(),
            quick_mode: false,
        },
        &ki_b,
        1_700_000_050_000,
    )
    .unwrap();
    let state_b2 = get_study_session_state(&mut dev_b.conn, &sess_b.session.id, Some(2), &ki_b, 1_700_000_051_000).unwrap();
    let opt_b2 = state_b2.active_item.options[0].ordinal;
    submit_tutor_item(
        &mut dev_b.conn,
        &sess_b.session.id,
        2,
        opt_b2,
        6_000,
        &ki_b,
        1_700_000_055_000,
    )
    .unwrap();
    finish_or_abandon_session(
        &mut dev_b.conn,
        &sess_b.session.id,
        false,
        &BTreeMap::new(),
        &ki_b,
        1_700_000_060_000,
    )
    .unwrap();

    // Sync A -> B first so both share `rev_a1.log.id` and QBank attempts don't collide on "qbank-attempt:1".
    let zip_a1 = dev_a.dir().join("sync_a1.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_a1, 1_700_000_070_000).unwrap();
    let imp_b1 = import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_a1, 1_700_000_080_000).unwrap();
    assert_eq!(imp_b1.sessions_imported, 1);

    let b_logs_count: i64 = dev_b
        .conn
        .query_row("SELECT COUNT(*) FROM srs_review_logs", [], |r| r.get(0))
        .unwrap();
    assert_eq!(b_logs_count, 3, "B should have its own log + A's flashcard & QBank logs");
    let namespaced_key: Option<String> = dev_b
        .conn
        .query_row(
            "SELECT idempotency_key FROM srs_review_logs WHERE idempotency_key LIKE 'sync:%'",
            [],
            |r| r.get(0),
        )
        .optional()
        .unwrap();
    assert!(
        namespaced_key
            .as_deref()
            .is_some_and(|k| k.starts_with(&format!("sync:{}:", dev_a.device_id))),
        "colliding qbank-attempt:1 key should be deterministically namespaced"
    );

    // Concurrent supersedes collision: both A and B offline override `rev_a1.log.id` at different times.
    override_srs_review(
        &mut dev_a.conn,
        &rev_a1.log.id,
        SrsRating::Hard,
        "override-a",
        1_700_000_100_000,
    )
    .unwrap();
    override_srs_review(
        &mut dev_b.conn,
        &rev_a1.log.id,
        SrsRating::Easy,
        "override-b",
        1_700_000_150_000,
    )
    .unwrap();

    // Exchange ZIPs both ways -> both converge on identical FSRS card state and valid non-branching chain.
    let zip_a2 = dev_a.dir().join("sync_a2.zip");
    let zip_b2 = dev_b.dir().join("sync_b2.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_a2, 1_700_000_200_000).unwrap();
    export_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_b2, 1_700_000_200_000).unwrap();

    import_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_b2, 1_700_000_210_000).unwrap();
    import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_a2, 1_700_000_210_000).unwrap();

    let srs_id = rev_a1.card.card_id.clone();
    let card_a = get_srs_card(&dev_a.conn, &srs_id).unwrap().unwrap();
    let card_b = get_srs_card(&dev_b.conn, &srs_id).unwrap().unwrap();
    assert_eq!(card_a.state, card_b.state);
    assert!((card_a.stability - card_b.stability).abs() < 1e-9);
    assert!((card_a.difficulty - card_b.difficulty).abs() < 1e-9);
    assert_eq!(card_a.due_epoch_ms, card_b.due_epoch_ms);
    assert_eq!(card_a.reps, card_b.reps);
    assert_eq!(card_a.lapses, card_b.lapses);

    // Verify 1-to-1 supersedes chain invariant: no parent has >1 child.
    let multi_children: i64 = dev_a
        .conn
        .query_row(
            "SELECT COUNT(*) FROM (
                SELECT supersedes_log_id FROM srs_review_logs
                WHERE supersedes_log_id IS NOT NULL
                GROUP BY supersedes_log_id HAVING COUNT(*) > 1
             )",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(multi_children, 0);

    // Test out-of-order missing-parent supersede deferral on fresh Device C.
    let mut dev_c = TestDevice::new(1_700_000_000_000);
    let orphan_payload = json!({
        "id": "log-orphan-override",
        "cardKind": "flashcard",
        "flashcardId": card.id,
        "questionKey": null,
        "cardCreatedMs": 1_700_000_010_000i64,
        "idempotencyKey": "orphan-override",
        "supersedesLogId": "parent-log-not-yet-arrived",
        "attemptSessionId": null,
        "attemptItemOrdinal": null,
        "rating": 2,
        "ratingSource": "user_override",
        "stateBefore": "new",
        "stateAfter": "learning",
        "stabilityBefore": 0.0,
        "stabilityAfter": 1.0,
        "difficultyBefore": 0.0,
        "difficultyAfter": 5.0,
        "elapsedDays": 0.0,
        "scheduledDays": 1,
        "reviewEpochMs": 1_700_000_090_000i64,
        "dueEpochMsAfter": 1_700_086_490_000i64,
        "activeFocusMs": 4_000,
        "schedulerVersion": "fsrs-5",
        "sourceDeviceId": "remote-dev-z",
        "createdMs": 1_700_000_090_000i64,
    });
    let (_, orphan_sha) = canonical_json_and_sha256(&orphan_payload).unwrap();
    let orphan_env = SyncEnvelope {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: 1,
        source_device_id: "remote-dev-z".to_string(),
        generated_at_ms: 1_700_000_100_000,
        events: vec![SyncEventRecord {
            event_id: "evt-orphan-1".to_string(),
            device_seq: 1,
            namespace: "srs".to_string(),
            event_type: "review_log".to_string(),
            entity_key: "srs-log:log-orphan-override".to_string(),
            payload: orphan_payload,
            payload_sha256: orphan_sha,
            required_blob_sha256s: Vec::new(),
            created_ms: 1_700_000_090_000,
        }],
    };

    // First import A's flashcard without logs? Simpler: apply zip_a1 on C first, then send orphan_env whose parent is missing!
    let flashcard_only_report = import_sync_zip(&mut dev_c.conn, &dev_c.layout, &zip_a1, 1_700_000_110_000).unwrap();
    assert!(flashcard_only_report.events_applied >= 1);

    let rep_orphan1 = apply_sync_envelope(
        &mut dev_c.conn,
        &dev_c.layout,
        &orphan_env,
        |_| Ok(None),
        1_700_000_120_000,
    )
    .unwrap();
    assert_eq!(rep_orphan1.events_deferred, 1);
    assert_eq!(rep_orphan1.events_applied, 0);

    // Ensure deferred event was NOT marked as applied.
    let applied_orphan: Option<i64> = dev_c
        .conn
        .query_row(
            "SELECT 1 FROM sync_applied_events WHERE event_id = 'evt-orphan-1'",
            [],
            |r| r.get(0),
        )
        .optional()
        .unwrap();
    assert!(applied_orphan.is_none());

    // Now supply the missing parent log from remote-dev-z and re-apply orphan_env.
    let parent_payload = json!({
        "id": "parent-log-not-yet-arrived",
        "cardKind": "flashcard",
        "flashcardId": card.id,
        "questionKey": null,
        "cardCreatedMs": 1_700_000_010_000i64,
        "idempotencyKey": "parent-log-key",
        "supersedesLogId": null,
        "attemptSessionId": null,
        "attemptItemOrdinal": null,
        "rating": 3,
        "ratingSource": "manual",
        "stateBefore": "new",
        "stateAfter": "review",
        "stabilityBefore": 0.0,
        "stabilityAfter": 2.3,
        "difficultyBefore": 0.0,
        "difficultyAfter": 5.0,
        "elapsedDays": 0.0,
        "scheduledDays": 2,
        "reviewEpochMs": 1_700_000_085_000i64,
        "dueEpochMsAfter": 1_700_172_885_000i64,
        "activeFocusMs": 3_000,
        "schedulerVersion": "fsrs-5",
        "sourceDeviceId": "remote-dev-z",
        "createdMs": 1_700_000_085_000i64,
    });
    let (_, parent_sha) = canonical_json_and_sha256(&parent_payload).unwrap();
    let parent_env = SyncEnvelope {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: 1,
        source_device_id: "remote-dev-z".to_string(),
        generated_at_ms: 1_700_000_125_000,
        events: vec![SyncEventRecord {
            event_id: "evt-parent-1".to_string(),
            device_seq: 2,
            namespace: "srs".to_string(),
            event_type: "review_log".to_string(),
            entity_key: "srs-log:parent-log-not-yet-arrived".to_string(),
            payload: parent_payload,
            payload_sha256: parent_sha,
            required_blob_sha256s: Vec::new(),
            created_ms: 1_700_000_085_000,
        }],
    };
    apply_sync_envelope(&mut dev_c.conn, &dev_c.layout, &parent_env, |_| Ok(None), 1_700_000_130_000)
        .unwrap();

    let rep_orphan2 = apply_sync_envelope(
        &mut dev_c.conn,
        &dev_c.layout,
        &orphan_env,
        |_| Ok(None),
        1_700_000_135_000,
    )
    .unwrap();
    assert_eq!(rep_orphan2.events_deferred, 0);
    assert_eq!(rep_orphan2.events_applied, 1);
}

#[test]
fn lww_tombstones_preserve_deletes_revivals_and_same_envelope_highlight_links() {
    let mut dev_a = TestDevice::new(1_700_000_000_000);
    let mut dev_b = TestDevice::new(1_700_000_000_000);
    let shared_book_uuid = Uuid::new_v4();
    let book_a_id = import_sample_pdf(&mut dev_a, shared_book_uuid, 1_700_000_000_000);
    let book_b_id = import_sample_pdf(&mut dev_b, shared_book_uuid, 1_700_000_000_000);
    assert_eq!(book_a_id, book_b_id);

    // 1. Same-envelope highlight + flashcard referencing `source_highlight_id` + bookmark + deck
    let hl_keep = create_highlight(
        &mut dev_a.conn,
        CreateHighlightInput {
            book_id: book_a_id.clone(),
            page_index: 0,
            rects: vec![NormalizedHighlightRect {
                x: 0.1,
                y: 0.2,
                w: 0.3,
                h: 0.05,
            }],
            color_key: "amber".into(),
            quoted_text: "Propofol induction overview".into(),
            note_text: "Same envelope note".into(),
            term_tags: vec!["propofol".into()],
        },
        1_700_000_010_000,
    )
    .unwrap();
    let deck = create_deck(
        &mut dev_a.conn,
        "Dược lý gây mê",
        Some("Deck sync test"),
        Some("cobalt"),
        1_700_000_011_000,
    )
    .unwrap();
    let card_linked = create_flashcard(
        &mut dev_a.conn,
        CreateFlashcardInput {
            deck_id: Some(deck.id.clone()),
            card_type: FlashcardCardType::Basic,
            front: "Linked card front".into(),
            back: "Linked card back".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: Vec::new(),
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: Some(json!({ "bookId": book_a_id })),
            source_question_id: None,
            source_highlight_id: Some(hl_keep.id.clone()),
        },
        1_700_000_012_000,
    )
    .unwrap();
    let bm = create_bookmark(&mut dev_a.conn, &book_a_id, 1, "SEVO page", 1_700_000_013_000).unwrap();

    let zip_1 = dev_a.dir().join("sync_1.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_1, 1_700_000_020_000).unwrap();
    import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_1, 1_700_000_025_000).unwrap();

    let synced_card = get_flashcard(&dev_b.conn, &card_linked.id).unwrap().unwrap();
    assert_eq!(
        synced_card.source_highlight_id.as_deref(),
        Some(hl_keep.id.as_str()),
        "event_priority must apply highlight before flashcard in the same envelope"
    );

    // 2. delete >= edit wins for highlight & bookmark
    update_highlight(
        &mut dev_b.conn,
        &hl_keep.id,
        UpdateHighlightInput {
            color_key: "teal".into(),
            note_text: "Edited at t=30s".into(),
            term_tags: vec!["propofol".into()],
        },
        1_700_000_030_000,
    )
    .unwrap();
    delete_highlight(&mut dev_a.conn, &hl_keep.id, 1_700_000_030_000).unwrap();
    delete_bookmark(&mut dev_a.conn, &bm.id, 1_700_000_031_000).unwrap();

    // 3. edit > delete revives flashcard cleanly on both devices
    delete_flashcard(&mut dev_b.conn, &card_linked.id, 1_700_000_040_000).unwrap();
    update_flashcard(
        &mut dev_a.conn,
        &card_linked.id,
        UpdateFlashcardInput {
            deck_id: Some(deck.id.clone()),
            card_type: FlashcardCardType::Basic,
            front: "Edited newer front".into(),
            back: "Edited newer back".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: Vec::new(),
            source_kind: FlashcardSourceKind::LibraryHighlight,
            source_ref: Some(json!({ "bookId": book_a_id })),
            source_question_id: None,
            source_highlight_id: None,
        },
        1_700_000_050_000,
    )
    .unwrap();

    let zip_a = dev_a.dir().join("sync_lww_a.zip");
    let zip_b = dev_b.dir().join("sync_lww_b.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_a, 1_700_000_060_000).unwrap();
    export_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_b, 1_700_000_060_000).unwrap();

    import_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_b, 1_700_000_070_000).unwrap();
    import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_a, 1_700_000_070_000).unwrap();

    assert!(list_highlights(&dev_a.conn, &book_a_id, None).unwrap().is_empty());
    assert!(list_highlights(&dev_b.conn, &book_b_id, None).unwrap().is_empty());
    assert!(list_bookmarks(&dev_a.conn, &book_a_id).unwrap().is_empty());
    assert!(list_bookmarks(&dev_b.conn, &book_b_id).unwrap().is_empty());

    let card_a_after = get_flashcard(&dev_a.conn, &card_linked.id).unwrap().unwrap();
    let card_b_after = get_flashcard(&dev_b.conn, &card_linked.id).unwrap().unwrap();
    assert_eq!(card_a_after.front, "Edited newer front");
    assert_eq!(card_b_after.front, "Edited newer front");

    // 4. Deck delete succeeds once no active cards belong to it (delete card then deck)
    delete_flashcard(&mut dev_a.conn, &card_linked.id, 1_700_000_080_000).unwrap();
    delete_deck(&mut dev_a.conn, &deck.id, 1_700_000_090_000).unwrap();
    let zip_a_del = dev_a.dir().join("sync_deck_del.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_a_del, 1_700_000_095_000).unwrap();
    import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_a_del, 1_700_000_100_000).unwrap();
    let decks_b = list_decks(&dev_b.conn).unwrap();
    assert!(!decks_b.iter().any(|d| d.id == deck.id));
}

#[test]
fn terminal_qbank_session_sync_works_and_rejects_in_progress_or_paused() {
    let mut dev_a = TestDevice::new(1_700_000_000_000);
    let mut dev_b = TestDevice::new(1_700_000_000_000);
    import_sample_gmhs(&mut dev_a, 1_700_000_000_000);
    import_sample_gmhs(&mut dev_b, 1_700_000_000_000);

    // Device A runs one abandoned local session first so local autoincrement IDs advance.
    let ki_a = KnowledgeIndex::rebuild_from_db(&dev_a.conn).unwrap();
    let s_a = create_study_session(
        &mut dev_a.conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Local A".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: Vec::new(),
            lesson_external_ids: Vec::new(),
            lesson_keys: Vec::new(),
            difficulties: Vec::new(),
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: Vec::new(),
            quick_mode: false,
        },
        &ki_a,
        1_700_000_010_000,
    )
    .unwrap();
    finish_or_abandon_session(
        &mut dev_a.conn,
        &s_a.session.id,
        true,
        &BTreeMap::new(),
        &ki_a,
        1_700_000_015_000,
    )
    .unwrap();

    // Device B completes a submitted Tutor session + an abandoned Exam session.
    let ki_b = KnowledgeIndex::rebuild_from_db(&dev_b.conn).unwrap();
    let s_b1 = create_study_session(
        &mut dev_b.conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("B Tutor".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: Vec::new(),
            lesson_external_ids: Vec::new(),
            lesson_keys: Vec::new(),
            difficulties: Vec::new(),
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: Vec::new(),
            quick_mode: false,
        },
        &ki_b,
        1_700_000_020_000,
    )
    .unwrap();
    let opt = s_b1.active_item.options[0].ordinal;
    let submitted_b1 = submit_tutor_item(
        &mut dev_b.conn,
        &s_b1.session.id,
        1,
        opt,
        4_500,
        &ki_b,
        1_700_000_025_000,
    )
    .unwrap();
    assert_eq!(submitted_b1.session.status, StudySessionStatus::Submitted);

    let s_b2 = create_study_session(
        &mut dev_b.conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: Some("B Exam Abandoned".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: Vec::new(),
            lesson_external_ids: Vec::new(),
            lesson_keys: Vec::new(),
            difficulties: Vec::new(),
            question_limit: Some(2),
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: Some(300),
            question_ids: Vec::new(),
            quick_mode: false,
        },
        &ki_b,
        1_700_000_040_000,
    )
    .unwrap();
    finish_or_abandon_session(
        &mut dev_b.conn,
        &s_b2.session.id,
        true,
        &BTreeMap::new(),
        &ki_b,
        1_700_000_045_000,
    )
    .unwrap();

    let zip_b = dev_b.dir().join("sync_sessions_b.zip");
    export_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_b, 1_700_000_050_000).unwrap();
    let report = import_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_b, 1_700_000_055_000).unwrap();
    assert_eq!(report.sessions_imported, 2);

    let sessions_a = list_study_sessions(&dev_a.conn, 10).unwrap();
    assert_eq!(sessions_a.len(), 3);
    assert!(sessions_a.iter().any(|s| s.id == s_b1.session.id && s.status == StudySessionStatus::Submitted));
    assert!(sessions_a.iter().any(|s| s.id == s_b2.session.id && s.status == StudySessionStatus::Abandoned));

    // Reject forged non-terminal `in_progress` or `paused` session_completed events.
    for bad_status in ["in_progress", "paused"] {
        let bad_payload = json!({
            "id": format!("bad-session-{bad_status}"),
            "mode": "tutor",
            "status": bad_status,
            "title": "Illegal live session",
            "filterSnapshot": {},
            "keepCaseOrder": false,
            "totalItems": 1,
            "currentItemOrdinal": 1,
            "timeLimitSeconds": null,
            "startedEpochMs": 1_700_000_000_000i64,
            "deadlineEpochMs": null,
            "lastObservedEpochMs": 1_700_000_001_000i64,
            "submittedEpochMs": null,
            "abandonedEpochMs": null,
            "submissionReason": null,
            "answeredCount": 0,
            "correctCount": 0,
            "incorrectCount": 0,
            "unansweredCount": 1,
            "createdAtUtc": "2023-11-14T22:13:20Z",
            "updatedAtUtc": "2023-11-14T22:13:21Z",
            "items": [{
                "itemOrdinal": 1,
                "providerKey": "gmhs",
                "catalogExternalId": "LAB-CATALOG",
                "questionExternalId": "q-1",
                "revisionPresentationSha256": "abc",
                "draftOptionOrdinal": null,
                "isFlagged": false,
                "isSubmitted": false,
                "updatedAtUtc": "2023-11-14T22:13:21Z",
                "attempt": null
            }]
        });
        let (_, sha) = canonical_json_and_sha256(&bad_payload).unwrap();
        let bad_env = SyncEnvelope {
            format: SYNC_FORMAT_V1.to_string(),
            schema_version: 1,
            source_device_id: "remote-bad".to_string(),
            generated_at_ms: 1_700_000_060_000,
            events: vec![SyncEventRecord {
                event_id: format!("evt-bad-{bad_status}"),
                device_seq: 1,
                namespace: "qbank".to_string(),
                event_type: "session_completed".to_string(),
                entity_key: format!("session:bad-session-{bad_status}"),
                payload: bad_payload,
                payload_sha256: sha,
                required_blob_sha256s: Vec::new(),
                created_ms: 1_700_000_060_000,
            }],
        };
        let err = apply_sync_envelope(&mut dev_a.conn, &dev_a.layout, &bad_env, |_| Ok(None), 1_700_000_061_000)
            .unwrap_err();
        assert!(matches!(err, SyncError::ForbiddenContent(_)));
    }
}

#[test]
fn blob_media_sync_fts_indexing_and_digest_mismatch() {
    let mut dev_a = TestDevice::new(1_700_000_000_000);
    let mut dev_b = TestDevice::new(1_700_000_000_000);

    let blob = ingest_flashcard_image_bytes(
        &mut dev_a.conn,
        &dev_a.layout,
        ONE_BY_ONE_PNG,
        1_700_000_010_000,
    )
    .unwrap();
    let card = create_flashcard(
        &mut dev_a.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Sơ đồ ống nội khí quản".into(),
            back: "Kích thước chuẩn 7.0 - 7.5 mm".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![FlashcardImageRef {
                sha256: blob.sha256.clone(),
                caption: Some("Airway diagram".into()),
            }],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        1_700_000_020_000,
    )
    .unwrap();

    let zip_path = dev_a.dir().join("sync_blob.zip");
    let exp = export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_path, 1_700_000_030_000).unwrap();
    assert_eq!(exp.blob_count, 1);

    let rep = import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_path, 1_700_000_040_000).unwrap();
    assert_eq!(rep.blobs_imported, 1);
    let expected_blob_path = dev_b.layout.media_flashcards_dir.join(format!("{}.png", blob.sha256));
    assert!(expected_blob_path.is_file());
    assert_eq!(fs::read(&expected_blob_path).unwrap(), ONE_BY_ONE_PNG);

    let fts_hits = search_fts(&dev_b.conn, "ống nội khí quản", Some("flashcard"), 10).unwrap();
    assert_eq!(fts_hits.len(), 1);
    assert_eq!(fts_hits[0].entity_id, card.id);

    // Tampered blob fails with DigestMismatch
    backfill_local_state_to_outbox(&mut dev_a.conn, 1_700_000_050_000).unwrap();
    let tampered_payload = json!({
        "id": "card-corrupt-blob",
        "deckId": "default",
        "cardType": "basic",
        "front": "Tampered",
        "back": "Tampered",
        "clozeTemplate": null,
        "extraNote": null,
        "imageRefs": [{ "sha256": blob.sha256, "caption": null }],
        "sourceKind": "manual",
        "sourceRef": null,
        "sourceQuestionKey": null,
        "sourceHighlightId": null,
        "createdMs": 1_700_000_055_000i64,
        "updatedMs": 1_700_000_055_000i64,
    });
    let (_, sha) = canonical_json_and_sha256(&tampered_payload).unwrap();
    let bad_env = SyncEnvelope {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: 1,
        source_device_id: "remote-corrupt".to_string(),
        generated_at_ms: 1_700_000_060_000,
        events: vec![SyncEventRecord {
            event_id: "evt-corrupt-blob".to_string(),
            device_seq: 1,
            namespace: "flashcards".to_string(),
            event_type: "flashcard_upsert".to_string(),
            entity_key: "flashcard:card-corrupt-blob".to_string(),
            payload: tampered_payload,
            payload_sha256: sha,
            required_blob_sha256s: vec![blob.sha256],
            created_ms: 1_700_000_055_000,
        }],
    };
    let mut dev_c = TestDevice::new(1_700_000_000_000);
    let err = apply_sync_envelope(
        &mut dev_c.conn,
        &dev_c.layout,
        &bad_env,
        |_| Ok(Some(b"NOT_MATCHING_PNG_BYTES".to_vec())),
        1_700_000_065_000,
    )
    .unwrap_err();
    assert!(matches!(err, SyncError::DigestMismatch { .. }));
}

fn event_count(db: &Connection) -> i64 {
    db.query_row("SELECT COUNT(*) FROM sync_outbox", [], |r| r.get(0)).unwrap()
}

fn source_card(
    dev: &mut TestDevice,
    question: Option<i64>,
    highlight: Option<&str>,
    now: i64,
) -> String {
    source_card_with_ref(dev, question, highlight, json!({}), now)
}

fn source_card_with_ref(
    dev: &mut TestDevice,
    question: Option<i64>,
    highlight: Option<&str>,
    source_ref: serde_json::Value,
    now: i64,
) -> String {
    create_flashcard(
        &mut dev.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Mặt trước".into(),
            back: "Mặt sau".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: if question.is_some() {
                FlashcardSourceKind::QBank
            } else {
                FlashcardSourceKind::LibraryHighlight
            },
            source_ref: Some(source_ref),
            source_question_id: question,
            source_highlight_id: highlight.map(str::to_owned),
        },
        now,
    )
    .unwrap()
    .id
}

fn sample_highlight(dev: &mut TestDevice, now: i64) -> String {
    let book_id = import_sample_pdf(dev, Uuid::new_v4(), now);
    create_highlight(
        &mut dev.conn,
        CreateHighlightInput {
            book_id,
            page_index: 1,
            rects: vec![NormalizedHighlightRect {
                x: 0.1,
                y: 0.2,
                w: 0.3,
                h: 0.05,
            }],
            color_key: "amber".into(),
            quoted_text: "Đoạn mẫu".into(),
            note_text: String::new(),
            term_tags: vec![],
        },
        now + 1,
    )
    .unwrap()
    .id
}

#[test]
fn relink_question_on_import_without_resync_and_only_for_exact_source() {
    use ash_core::qbank::importer::import_verified_archive_with_hook;
    use ash_core::qbank::{QBankImportError, read_and_verify_gmhs_zip};

    let now = 1_700_000_000_000;
    let mut b = TestDevice::new(now);
    let mut env = SyncEnvelope {
        format: SYNC_FORMAT_V1.into(),
        schema_version: 1,
        source_device_id: "device-a".into(),
        generated_at_ms: now,
        events: vec![],
    };
    for (id, provider, catalog, external) in [
        ("match", "gmhs", "LAB-CATALOG", "LAB-Q4"),
        ("provider", "other", "LAB-CATALOG", "LAB-Q4"),
        ("catalog", "gmhs", "other", "LAB-Q4"),
        ("question", "gmhs", "LAB-CATALOG", "other"),
        ("deleted", "gmhs", "LAB-CATALOG", "LAB-Q4"),
    ] {
        let payload = json!({
            "id": id, "deckId": "deck-default", "cardType": "basic",
            "front": "Trước", "back": "Sau", "imageRefs": [], "sourceKind": "qbank",
            "sourceRef": {"questionExternalId": "LAB-Q4"},
            "sourceQuestionKey": {
                "providerKey": provider, "catalogExternalId": catalog, "externalId": external
            },
            "createdMs": now, "updatedMs": now,
        });
        env.events.push(SyncEventRecord {
            event_id: format!("event-{id}"),
            device_seq: env.events.len() as i64 + 1,
            namespace: "flashcards".into(),
            event_type: "flashcard_upsert".into(),
            entity_key: format!("flashcard:{id}"),
            payload_sha256: canonical_json_and_sha256(&payload).unwrap().1,
            payload,
            required_blob_sha256s: vec![],
            created_ms: now,
        });
    }
    let report = apply_sync_envelope(&mut b.conn, &b.layout, &env, |_| Ok(None), now).unwrap();
    assert_eq!((report.events_applied, report.events_deferred), (5, 0));
    assert_eq!(event_count(&b.conn), 0);
    let card = get_flashcard(&b.conn, "match").unwrap().unwrap();
    assert_eq!(card.source_question_id, None);
    assert_eq!(card.source_ref, json!({"questionExternalId": "LAB-Q4"}));
    review_flashcard(&mut b.conn, "match", SrsRating::Good, "review", None, now + 1).unwrap();
    delete_flashcard(&mut b.conn, "deleted", now + 2).unwrap();
    let before = event_count(&b.conn);
    let path = b.dir().join("qbank.zip");
    GmhsSyntheticFixture::new().write_zip(&path);
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let archive = read_and_verify_gmhs_zip(&path, &renderer).unwrap();
    let check = |db: &Connection| {
        let mut stmt = db.prepare(
            "SELECT f.id, q.external_id FROM flashcards f JOIN questions q ON q.id = f.source_question_id",
        ).unwrap();
        let linked = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .unwrap().collect::<Result<Vec<_>, _>>().unwrap();
        assert_eq!(linked, [("match".to_string(), "LAB-Q4".to_string())]);
        assert_eq!(event_count(db), before);
    };
    let failed = import_verified_archive_with_hook(&mut b.conn, &b.layout, &archive, now + 3, |db| {
        check(db);
        Err(QBankImportError::InvalidPayload("rollback"))
    });
    assert!(matches!(failed, Err(QBankImportError::InvalidPayload("rollback"))));
    assert_eq!(get_flashcard(&b.conn, "match").unwrap().unwrap().source_question_id, None);
    assert!(!import_gmhs_zip(&mut b.conn, &b.layout, &renderer, &path, now + 4).unwrap().replay);
    check(&b.conn);
    assert!(import_gmhs_zip(&mut b.conn, &b.layout, &renderer, &path, now + 5).unwrap().replay);
    check(&b.conn);
}

#[test]
fn relink_highlight_after_pdf_even_with_empty_ref_and_no_card_replay() {
    let now = 1_700_000_000_000;
    let mut a = TestDevice::new(now);
    let mut b = TestDevice::new(now);
    let highlight = sample_highlight(&mut a, now);
    let highlights_only = a.dir().join("highlights.zip");
    export_sync_zip(&mut a.conn, &a.layout, &highlights_only, now + 2).unwrap();
    let id = source_card(&mut a, None, Some(&highlight), now + 3);
    let all = a.dir().join("all.zip");
    export_sync_zip(&mut a.conn, &a.layout, &all, now + 4).unwrap();
    let first = import_sync_zip(&mut b.conn, &b.layout, &all, now + 5).unwrap();
    assert!(first.events_deferred > 0);
    let card = get_flashcard(&b.conn, &id).unwrap().unwrap();
    assert_eq!(card.source_ref, json!({}));
    assert_eq!(card.source_highlight_id, None);
    review_flashcard(&mut b.conn, &id, SrsRating::Good, "review", None, now + 6).unwrap();
    let book = import_sample_pdf(&mut b, Uuid::new_v4(), now + 7);
    let before = event_count(&b.conn);
    for step in [8, 9] {
        let report = import_sync_zip(&mut b.conn, &b.layout, &highlights_only, now + step).unwrap();
        assert_eq!(report.events_deferred, 0);
        assert_eq!(event_count(&b.conn), before);
        let linked = get_flashcard(&b.conn, &id).unwrap().unwrap();
        assert_eq!(linked.source_highlight_id.as_ref(), Some(&highlight));
        assert_eq!(linked.book_id.as_ref(), Some(&book));
        assert_eq!(linked.page_index, Some(1));
        assert_eq!(linked.updated_ms, card.updated_ms);
        assert_eq!(linked.source_ref, json!({}));
    }
}

#[derive(PartialEq)]
enum Relay {
    Backfill,
    Edit,
    LegacyBackfill,
    LegacyEdit,
    LegacyEditBeforeSources,
}

fn check_relay(mode: Relay, b_first: bool) {
    let edited = !matches!(mode, Relay::Backfill | Relay::LegacyBackfill);
    let legacy = !matches!(mode, Relay::Backfill | Relay::Edit);
    let now = 1_700_000_000_000;
    let mut a = TestDevice::new(now);
    let mut b = TestDevice::new(now);
    let mut c = TestDevice::new(now);
    import_sample_gmhs(&mut a, now);
    let highlight = sample_highlight(&mut a, now);
    let sources = a.dir().join("sources.zip");
    export_sync_zip(&mut a.conn, &a.layout, &sources, now + 1).unwrap();
    let load_sources = |dev: &mut TestDevice| {
        import_sample_gmhs(dev, now);
        import_sample_pdf(dev, Uuid::new_v4(), now);
        import_sync_zip(&mut dev.conn, &dev.layout, &sources, now + 1).unwrap();
    };
    if mode != Relay::LegacyEditBeforeSources {
        load_sources(&mut c);
    }
    let source_ref = json!({"z": [1.0], "a": "ref"});
    let q = source_card_with_ref(&mut a, Some(1), None, source_ref.clone(), now + 2);
    let h = source_card_with_ref(&mut a, None, Some(&highlight), source_ref, now + 2);
    let from_a = a.dir().join("a.zip");
    export_sync_zip(&mut a.conn, &a.layout, &from_a, now + 3).unwrap();
    import_sync_zip(&mut b.conn, &b.layout, &from_a, now + 4).unwrap();
    if edited {
        for id in [&q, &h] {
            let card = get_flashcard(&b.conn, id).unwrap().unwrap();
            update_flashcard(
                &mut b.conn,
                id,
                UpdateFlashcardInput {
                    deck_id: None,
                    card_type: card.card_type,
                    front: card.front,
                    back: card.back,
                    cloze_template: None,
                    extra_note: Some("B".into()),
                    image_refs: vec![],
                    source_kind: card.source_kind,
                    source_ref: Some(json!({"a": "ref", "z": [1]})),
                    source_question_id: None,
                    source_highlight_id: None,
                },
                now + 5,
            )
            .unwrap();
        }
    }
    let from_b = b.dir().join("b.zip");
    export_sync_zip(&mut b.conn, &b.layout, &from_b, now + 6).unwrap();
    let mut archive = zip::ZipArchive::new(File::open(&from_b).unwrap()).unwrap();
    let entry = archive.by_name(&format!("envelopes/{}.json", b.device_id)).unwrap();
    let mut relay: SyncEnvelope = serde_json::from_reader(entry).unwrap();
    if legacy {
        for event in relay.events.iter_mut().filter(|e| e.event_type == "flashcard_upsert") {
            event.event_id = Uuid::new_v4().to_string();
            event.payload["sourceQuestionKey"] = json!(null);
            event.payload["sourceHighlightId"] = json!(null);
            event.payload["sourceRef"]["z"] = json!([1]);
            event.payload_sha256 = canonical_json_and_sha256(&event.payload).unwrap().1;
        }
    }
    for receive_b in [b_first, !b_first] {
        if receive_b {
            apply_sync_envelope(&mut c.conn, &c.layout, &relay, |_| Ok(None), now + 7).unwrap();
        } else {
            import_sync_zip(&mut c.conn, &c.layout, &from_a, now + 7).unwrap();
        }
    }
    if mode == Relay::LegacyEditBeforeSources {
        load_sources(&mut c);
    }
    let question = get_flashcard(&c.conn, &q).unwrap().unwrap();
    let pdf = get_flashcard(&c.conn, &h).unwrap().unwrap();
    assert_eq!((question.source_question_id, pdf.source_highlight_id), (Some(1), Some(highlight)));
    assert_eq!(question.extra_note.as_deref(), edited.then_some("B"));
    assert_eq!(pdf.extra_note, question.extra_note);
    if !legacy {
        let mut cards = relay.events.iter().filter(|e| e.event_type == "flashcard_upsert");
        assert_eq!(cards.clone().count(), 2);
        assert!(cards.all(|e| {
            e.payload["sourceRef"].get("_ashPendingSource").is_none()
                && (!e.payload["sourceQuestionKey"].is_null()
                    || !e.payload["sourceHighlightId"].is_null())
        }));
    }
}

#[test]
fn relink_backfill_b_before_a() {
    check_relay(Relay::Backfill, true);
}

#[test]
fn relink_backfill_a_before_b() {
    check_relay(Relay::Backfill, false);
}

#[test]
fn relink_edited_b_before_a() {
    check_relay(Relay::Edit, true);
}

#[test]
fn relink_edited_a_before_b() {
    check_relay(Relay::Edit, false);
}

#[test]
fn relink_legacy_null_relay_before_original_at_same_timestamp() {
    check_relay(Relay::LegacyBackfill, true);
}

#[test]
fn relink_legacy_edit_with_null_keys_preserves_existing_links() {
    check_relay(Relay::LegacyEdit, false);
}

#[test]
fn relink_legacy_edit_with_equivalent_ref_preserves_pending_sources() {
    check_relay(Relay::LegacyEditBeforeSources, false);
}

#[test]
fn relink_preserves_edits_and_reverse_zip_preserves_both_original_sources() {
    let now = 1_700_000_000_000;
    let mut a = TestDevice::new(now);
    let mut b = TestDevice::new(now);
    import_sample_gmhs(&mut a, now);
    let highlight = sample_highlight(&mut a, now);
    let q = source_card(&mut a, Some(1), None, now + 2);
    let h = source_card(&mut a, None, Some(&highlight), now + 2);
    let switched = source_card(&mut a, Some(1), None, now + 2);
    let from_a = a.dir().join("a.zip");
    export_sync_zip(&mut a.conn, &a.layout, &from_a, now + 3).unwrap();
    import_sync_zip(&mut b.conn, &b.layout, &from_a, now + 4).unwrap();
    for id in [&q, &h, &switched] {
        let card = get_flashcard(&b.conn, id).unwrap().unwrap();
        assert_eq!((card.source_question_id, card.source_highlight_id), (None, None));
        update_flashcard(
            &mut b.conn,
            id,
            UpdateFlashcardInput {
                deck_id: None,
                card_type: card.card_type,
                front: card.front,
                back: card.back,
                cloze_template: None,
                extra_note: Some("Sửa trên B".into()),
                image_refs: vec![],
                source_kind: if id == &switched {
                    FlashcardSourceKind::Manual
                } else {
                    card.source_kind
                },
                source_ref: Some(card.source_ref),
                source_question_id: None,
                source_highlight_id: None,
            },
            now + 5,
        )
        .unwrap();
    }
    let from_b = b.dir().join("b.zip");
    export_sync_zip(&mut b.conn, &b.layout, &from_b, now + 6).unwrap();
    let payload = |db: &Connection, id: &str| -> serde_json::Value {
        let raw: String = db.query_row(
            "SELECT payload_json FROM sync_outbox WHERE entity_key = ?1 AND event_type = 'flashcard_upsert'
             ORDER BY device_seq DESC LIMIT 1",
            [format!("flashcard:{id}")], |r| r.get(0),
        ).unwrap();
        serde_json::from_str(&raw).unwrap()
    };
    for id in [&q, &h] {
        let mut expected = payload(&a.conn, id);
        expected["extraNote"] = json!("Sửa trên B");
        expected["updatedMs"] = json!(now + 5);
        assert_eq!(payload(&b.conn, id), expected);
    }
    let check = |db: &Connection| {
        let question_card = get_flashcard(db, &q).unwrap().unwrap();
        let highlight_card = get_flashcard(db, &h).unwrap().unwrap();
        assert_eq!(question_card.source_question_id, Some(1));
        assert_eq!(highlight_card.source_highlight_id.as_ref(), Some(&highlight));
        for card in [question_card, highlight_card] {
            assert_eq!(card.extra_note.as_deref(), Some("Sửa trên B"));
            assert_eq!(card.updated_ms, now + 5);
        }
    };
    import_sync_zip(&mut a.conn, &a.layout, &from_b, now + 7).unwrap();
    check(&a.conn);
    let manual_a = get_flashcard(&a.conn, &switched).unwrap().unwrap();
    assert_eq!(manual_a.source_kind, FlashcardSourceKind::Manual);
    assert_eq!(manual_a.source_question_id, None);
    import_sample_gmhs(&mut b, now + 8);
    import_sample_pdf(&mut b, Uuid::new_v4(), now + 9);
    import_sync_zip(&mut b.conn, &b.layout, &from_a, now + 10).unwrap();
    check(&b.conn);
    let manual = get_flashcard(&b.conn, &switched).unwrap().unwrap();
    assert_eq!(manual.source_kind, FlashcardSourceKind::Manual);
    assert_eq!(manual.source_question_id, None);
}

#[test]
fn relink_legacy_card_only_from_its_original_applied_event() {
    let now = 1_700_000_000_000;
    let mut a = TestDevice::new(now);
    let mut b = TestDevice::new(now);
    import_sample_gmhs(&mut a, now);
    let id = source_card_with_ref(&mut a, Some(1), None, json!({"a": 1.0, "b": true}), now + 1);
    let zip = a.dir().join("legacy.zip");
    export_sync_zip(&mut a.conn, &a.layout, &zip, now + 2).unwrap();
    import_sync_zip(&mut b.conn, &b.layout, &zip, now + 3).unwrap();
    // Trạng thái v0.3/v0.4 sau lần nhận thẻ đầu tiên, chỉ còn mã băm trong biên nhận.
    b.conn.execute(
        "UPDATE flashcards SET source_ref_json = ?1 WHERE id = ?2",
        [r#"{ "b": true, "a": 1 }"#, &id],
    ).unwrap();
    import_sample_gmhs(&mut b, now + 4);
    let mut archive = zip::ZipArchive::new(File::open(&zip).unwrap()).unwrap();
    let mut altered: SyncEnvelope = serde_json::from_reader(
        archive.by_name(&format!("envelopes/{}.json", a.device_id)).unwrap(),
    ).unwrap();
    let event = altered.events.iter_mut().find(|e| e.event_type == "flashcard_upsert").unwrap();
    event.payload["sourceQuestionKey"]["externalId"] = json!("LAB-Q5");
    event.payload_sha256 = canonical_json_and_sha256(&event.payload).unwrap().1;
    apply_sync_envelope(&mut b.conn, &b.layout, &altered, |_| Ok(None), now + 4).unwrap();
    assert_eq!(get_flashcard(&b.conn, &id).unwrap().unwrap().source_question_id, None);
    // Một dòng khác trùng cặp máy và số thứ tự của sự kiện nhận lại.
    b.conn.execute(
        "UPDATE sync_applied_events SET source_device_id = 'other' WHERE event_type = 'flashcard_upsert'",
        [],
    ).unwrap();
    b.conn.execute(
        "INSERT INTO sync_applied_events SELECT 'collision', ?1, source_device_seq, namespace,
         'deck_upsert', payload_sha256, applied_ms FROM sync_applied_events WHERE event_type = 'flashcard_upsert'",
        [&a.device_id],
    ).unwrap();
    let replay = import_sync_zip(&mut b.conn, &b.layout, &zip, now + 5).unwrap();
    assert_eq!(replay.events_applied, 0);
    assert!(replay.events_skipped > 0);
    assert_eq!(get_flashcard(&b.conn, &id).unwrap().unwrap().source_question_id, Some(1));
}

#[test]
fn defers_missing_qbank_and_pdf_until_imported_then_applies_on_resync() {
    let mut dev_a = TestDevice::new(1_700_000_000_000);
    let mut dev_c = TestDevice::new(1_700_000_000_000);

    import_sample_gmhs(&mut dev_a, 1_700_000_000_000);
    let book_uuid = Uuid::new_v4();
    let book_id = import_sample_pdf(&mut dev_a, book_uuid, 1_700_000_001_000);
    update_library_book_metadata(
        &mut dev_a.conn,
        &book_id,
        UpdateBookMetadataInput {
            title: "Morgan Mikhail Extract".into(),
            authors: "Sync Test".into(),
            citation_aliases: vec!["Morgan".into()],
            page_label_offset: 0,
        },
        1_700_000_002_000,
    )
    .unwrap();

    // Create QBank session + answer + annotation on PDF + reading position on A
    let ki_a = KnowledgeIndex::rebuild_from_db(&dev_a.conn).unwrap();
    let sess_a = create_study_session(
        &mut dev_a.conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Deferred Tutor".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: Vec::new(),
            lesson_external_ids: Vec::new(),
            lesson_keys: Vec::new(),
            difficulties: Vec::new(),
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: Vec::new(),
            quick_mode: false,
        },
        &ki_a,
        1_700_000_010_000,
    )
    .unwrap();
    let opt = sess_a.active_item.options[0].ordinal;
    let submitted_a = submit_tutor_item(
        &mut dev_a.conn,
        &sess_a.session.id,
        1,
        opt,
        4_200,
        &ki_a,
        1_700_000_015_000,
    )
    .unwrap();
    assert_eq!(submitted_a.session.status, StudySessionStatus::Submitted);

    create_highlight(
        &mut dev_a.conn,
        CreateHighlightInput {
            book_id: book_id.clone(),
            page_index: 1,
            rects: vec![NormalizedHighlightRect {
                x: 0.1,
                y: 0.3,
                w: 0.4,
                h: 0.04,
            }],
            color_key: "cobalt".into(),
            quoted_text: "MAC sevoflurane".into(),
            note_text: "Deferred PDF highlight".into(),
            term_tags: vec!["sevoflurane".into()],
        },
        1_700_000_030_000,
    )
    .unwrap();
    create_bookmark(&mut dev_a.conn, &book_id, 1, "Ch 2", 1_700_000_032_000).unwrap();
    upsert_reading_position(&dev_a.conn, &book_id, 1, 450, 1100, 1_700_000_035_000).unwrap();

    let zip_path = dev_a.dir().join("sync_defer.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_path, 1_700_000_040_000).unwrap();

    // First sync to completely empty Device C -> QBank & PDF events must defer cleanly
    let rep1 = import_sync_zip(&mut dev_c.conn, &dev_c.layout, &zip_path, 1_700_000_050_000).unwrap();
    assert!(rep1.events_deferred >= 6);
    assert!(list_study_sessions(&dev_c.conn, 10).unwrap().is_empty());

    // Now import matching GMHS ZIP and PDF onto Device C, then re-import same sync ZIP
    import_sample_gmhs(&mut dev_c, 1_700_000_060_000);
    import_sample_pdf(&mut dev_c, book_uuid, 1_700_000_065_000);

    let rep2 = import_sync_zip(&mut dev_c.conn, &dev_c.layout, &zip_path, 1_700_000_070_000).unwrap();
    assert_eq!(rep2.events_deferred, 0);
    assert_eq!(rep2.sessions_imported, 1);
    assert_eq!(list_highlights(&dev_c.conn, &book_id, None).unwrap().len(), 1);
    assert_eq!(list_bookmarks(&dev_c.conn, &book_id).unwrap().len(), 1);
    assert_eq!(get_reading_position(&dev_c.conn, &book_id).unwrap().unwrap().page_index, 1);
    assert!(get_library_book(&dev_c.conn, &book_id).unwrap().is_some());

    let q_srs = qbank_card_id(1, &sess_a.active_item.external_id);
    assert!(get_srs_card(&dev_c.conn, &q_srs).unwrap().unwrap().reps >= 1);
}

#[test]
fn rejects_forbidden_zip_entries_and_handles_paused_after_restore() {
    let mut dev = TestDevice::new(1_700_000_000_000);

    for bad_name in [
        "db/anesthesia.sqlite",
        "anesthesia.sqlite-wal",
        "secrets/google_drive_oauth_v1.bin",
        "../evil.json",
        "library/books/book.pdf",
    ] {
        let zip_path = dev
            .dir()
            .join(format!("bad_{}.zip", Uuid::new_v4().simple()));
        let f = File::create(&zip_path).unwrap();
        let mut zw = zip::ZipWriter::new(f);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zw.start_file(bad_name, opts).unwrap();
        zw.write_all(b"forbidden").unwrap();
        zw.finish().unwrap();

        let err = import_sync_zip(&mut dev.conn, &dev.layout, &zip_path, 1_700_000_010_000)
            .unwrap_err();
        assert!(
            matches!(err, SyncError::ForbiddenContent(_)),
            "expected ForbiddenContent for '{bad_name}', got {err:?}"
        );
    }

    // `mark_sync_paused_after_restore` ignores unconfigured disabled sync, pauses configured sync.
    assert!(!mark_sync_paused_after_restore(&dev.conn, 1_700_000_020_000).unwrap());
    let status_still: String = dev
        .conn
        .query_row(
            "SELECT sync_status FROM sync_device_state WHERE singleton_id = 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(status_still, "disabled");

    dev.conn
        .execute(
            "UPDATE sync_device_state SET sync_status = 'ready', drive_folder_id = 'folder-123' WHERE singleton_id = 1",
            [],
        )
        .unwrap();
    assert!(mark_sync_paused_after_restore(&dev.conn, 1_700_000_030_000).unwrap());
    let (status_paused, err_code): (String, Option<String>) = dev
        .conn
        .query_row(
            "SELECT sync_status, last_error_code FROM sync_device_state WHERE singleton_id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(status_paused, "paused_after_restore");
    assert_eq!(err_code.as_deref(), Some("restored_from_backup"));
}

#[test]
fn multi_step_supersedes_chain_rebases_cleanly_on_conflict() {
    let now = 1_700_000_000_000;
    let mut dev_a = TestDevice::new(now);
    let mut dev_b = TestDevice::new(now);

    let fc = create_flashcard(
        &mut dev_a.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Supersedes chain".into(),
            back: "Rebases cleanly".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: Vec::new(),
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 100,
    )
    .unwrap();
    let r0 = review_flashcard(&mut dev_a.conn, &fc.id, SrsRating::Good, "k0", None, now + 200).unwrap();

    let init_zip = dev_a.dir().join("init.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &init_zip, now + 300).unwrap();
    import_sync_zip(&mut dev_b.conn, &dev_b.layout, &init_zip, now + 400).unwrap();

    // Device A builds a 3-step chain: r0 -> a1 -> a2 -> a3, where a1 lost a timestamp tie to b1
    // but a2 & a3 are newer than b1 and must rebase onto b1 without deferring.
    let r0_id = r0.log.id;
    let a1 = override_srs_review(&mut dev_a.conn, &r0_id, SrsRating::Again, "ka1", now + 1_000).unwrap();
    let a2 = override_srs_review(
        &mut dev_a.conn,
        &a1.log.id,
        SrsRating::Good,
        "ka2",
        now + 6_000,
    )
    .unwrap();
    let a3 = override_srs_review(
        &mut dev_a.conn,
        &a2.log.id,
        SrsRating::Easy,
        "ka3",
        now + 7_000,
    )
    .unwrap();

    let b1 = override_srs_review(&mut dev_b.conn, &r0_id, SrsRating::Hard, "kb1", now + 5_000).unwrap();
    assert_ne!(b1.log.id, a1.log.id);

    let chain_zip = dev_a.dir().join("chain.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &chain_zip, now + 8_000).unwrap();
    let rep = import_sync_zip(&mut dev_b.conn, &dev_b.layout, &chain_zip, now + 9_000).unwrap();
    assert_eq!(rep.events_deferred, 0);

    let srs_b = get_srs_card(&dev_b.conn, &flashcard_card_id(&fc.id)).unwrap().unwrap();
    assert_eq!(srs_b.due_epoch_ms, a3.card.due_epoch_ms);
}

#[test]
fn merge_applies_card_suspend_with_zero_outbox_echo() {
    let now = 1_700_000_000_000;
    let mut dev_a = TestDevice::new(now);
    let mut dev_b = TestDevice::new(now);

    let fc = create_flashcard(
        &mut dev_a.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Suspend echo".into(),
            back: "No outbox echo".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: Vec::new(),
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 100,
    )
    .unwrap();
    set_flashcard_suspended(&mut dev_a.conn, &fc.id, true, now + 200).unwrap();

    let zip_path = dev_a.dir().join("suspend.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_path, now + 300).unwrap();
    import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_path, now + 400).unwrap();

    let card_b = get_flashcard(&dev_b.conn, &fc.id).unwrap().unwrap();
    assert!(card_b.is_suspended);
    let srs_b = get_srs_card(&dev_b.conn, &flashcard_card_id(&fc.id)).unwrap().unwrap();
    assert!(srs_b.is_suspended);

    let outbox_count_b: i64 = dev_b
        .conn
        .query_row("SELECT COUNT(*) FROM sync_outbox", [], |r| r.get(0))
        .unwrap();
    assert_eq!(outbox_count_b, 0);
}

#[test]
fn deferred_annotation_upsert_preserves_existing_tombstone() {
    let now = 1_700_000_000_000;
    let mut dev_b = TestDevice::new(now);
    let bm_id = Uuid::new_v4().to_string();
    let hl_id = Uuid::new_v4().to_string();

    dev_b
        .conn
        .execute(
            "INSERT INTO sync_tombstones (entity_kind, entity_id, deleted_at_ms, expires_at_ms, source_device_id)
             VALUES ('library_bookmark', ?1, ?2, ?3, 'dev-other'),
                    ('library_highlight', ?4, ?2, ?3, 'dev-other')",
            rusqlite::params![&bm_id, now + 500, now + 500 + 180 * 86_400_000, &hl_id],
        )
        .unwrap();

    let missing_book_id = Uuid::new_v4().to_string();
    let bm_payload = json!({
        "id": bm_id,
        "bookId": missing_book_id,
        "bookFileSha256": "deadbeef",
        "pageIndex": 0,
        "label": "Later bookmark",
        "createdMs": now + 100,
        "updatedMs": now + 700,
    });
    let (_, bm_sha) = canonical_json_and_sha256(&bm_payload).unwrap();

    let hl_payload = json!({
        "id": hl_id,
        "bookId": missing_book_id,
        "bookFileSha256": "deadbeef",
        "pageIndex": 0,
        "rects": [{ "x": 0.1, "y": 0.2, "w": 0.3, "h": 0.04 }],
        "colorKey": "amber",
        "quotedText": "airway",
        "noteText": "",
        "termTags": [],
        "createdMs": now + 100,
        "updatedMs": now + 700,
    });
    let (_, hl_sha) = canonical_json_and_sha256(&hl_payload).unwrap();

    let env = SyncEnvelope {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: 1,
        source_device_id: "remote-device-1".to_string(),
        generated_at_ms: now + 800,
        events: vec![
            SyncEventRecord {
                event_id: Uuid::new_v4().to_string(),
                device_seq: 1,
                namespace: "pdf".into(),
                event_type: "bookmark_upsert".into(),
                entity_key: bm_id.clone(),
                payload: bm_payload,
                payload_sha256: bm_sha,
                required_blob_sha256s: Vec::new(),
                created_ms: now + 700,
            },
            SyncEventRecord {
                event_id: Uuid::new_v4().to_string(),
                device_seq: 2,
                namespace: "pdf".into(),
                event_type: "highlight_upsert".into(),
                entity_key: hl_id.clone(),
                payload: hl_payload,
                payload_sha256: hl_sha,
                required_blob_sha256s: Vec::new(),
                created_ms: now + 700,
            },
        ],
    };

    let rep = apply_sync_envelope(&mut dev_b.conn, &dev_b.layout, &env, |_| Ok(None), now + 900).unwrap();
    assert_eq!(rep.events_deferred, 2);

    let tomb_count: i64 = dev_b
        .conn
        .query_row(
            "SELECT COUNT(*) FROM sync_tombstones WHERE entity_id IN (?1, ?2)",
            rusqlite::params![&bm_id, &hl_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(tomb_count, 2);
}

#[test]
fn rejects_small_zip_bomb_with_high_compression_ratio() {
    let now = 1_700_000_000_000;
    let mut dev = TestDevice::new(now);
    let zip_path = dev.dir().join("small_bomb.zip");

    let bloated_env = vec![b'A'; 512 * 1024];
    let env_sha = sha256_hex_bytes(&bloated_env);
    let manifest = SyncArchiveManifest {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: SYNC_SCHEMA_VERSION,
        source_device_id: "remote-bomb".to_string(),
        created_at_utc: "2026-01-01T00:00:00Z".to_string(),
        files: vec![SyncArchiveManifestFile {
            path: "envelopes/remote-bomb.json".to_string(),
            sha256: env_sha,
            size_bytes: bloated_env.len() as u64,
        }],
    };
    let manifest_bytes = serde_json::to_vec(&manifest).unwrap();

    {
        let f = File::create(&zip_path).unwrap();
        let mut zw = zip::ZipWriter::new(f);
        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zw.start_file("envelopes/remote-bomb.json", deflated).unwrap();
        zw.write_all(&bloated_env).unwrap();
        zw.start_file(SYNC_MANIFEST_PATH, deflated).unwrap();
        zw.write_all(&manifest_bytes).unwrap();
        zw.finish().unwrap();
    }

    let err = import_sync_zip(&mut dev.conn, &dev.layout, &zip_path, now + 100).unwrap_err();
    assert!(matches!(err, SyncError::InvalidEnvelope(_)));
}

#[test]
fn raw_import_on_second_device_does_not_overwrite_curated_book_metadata_and_applies_deferred_on_resync() {
    let mut dev_a = TestDevice::new(1_700_000_000_000);
    let mut dev_b = TestDevice::new(1_700_000_000_000);

    let pdf_bytes = build_test_pdf_bytes(
        &["Airway Chapter 1", "Hemodynamics Chapter 2"],
        "Raw Pdf Embedded Title",
    );
    let pdf_a_path = dev_a.dir().join("miller_win.pdf");
    fs::write(&pdf_a_path, &pdf_bytes).unwrap();
    let pdf_b_path = dev_b.dir().join("miller_android.pdf");
    fs::write(&pdf_b_path, &pdf_bytes).unwrap();

    let guard = acquire_pdf_engine();
    let book_a_id = register_imported_pdf_in_library(
        &mut dev_a.conn,
        &dev_a.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_a_path,
        Some("miller_win.pdf"),
        1_700_000_010_000,
    )
    .unwrap()
    .book
    .id;

    update_library_book_metadata(
        &mut dev_a.conn,
        &book_a_id,
        UpdateBookMetadataInput {
            title: "Miller's Anesthesia 9e".to_string(),
            authors: "Gropper".to_string(),
            citation_aliases: vec!["Miller 9e".to_string()],
            page_label_offset: 18,
        },
        1_700_000_020_000,
    )
    .unwrap();

    create_highlight(
        &mut dev_a.conn,
        CreateHighlightInput {
            book_id: book_a_id.clone(),
            page_index: 0,
            rects: vec![NormalizedHighlightRect {
                x: 0.1,
                y: 0.2,
                w: 0.3,
                h: 0.04,
            }],
            color_key: "amber".to_string(),
            quoted_text: "Airway Chapter 1".to_string(),
            note_text: "Curated highlight".to_string(),
            term_tags: vec!["airway".to_string()],
        },
        1_700_000_030_000,
    )
    .unwrap();

    let zip_a = dev_a.dir().join("sync_from_a.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_a, 1_700_000_040_000).unwrap();

    // Device B syncs before importing the PDF -> book_metadata + highlight defer cleanly
    let rep1 = import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_a, 1_700_000_050_000).unwrap();
    assert!(rep1.events_deferred >= 2);

    // Device B imports the same raw PDF much later (T2 > T1_edit) under a fresh UUID
    let book_b_id = register_imported_pdf_in_library(
        &mut dev_b.conn,
        &dev_b.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_b_path,
        Some("miller_android.pdf"),
        1_700_000_999_000,
    )
    .unwrap()
    .book
    .id;

    let book_b_raw = get_library_book(&dev_b.conn, &book_b_id).unwrap().unwrap();
    assert_eq!(book_b_raw.updated_ms, 0);
    let b_meta_outbox: i64 = dev_b
        .conn
        .query_row(
            "SELECT COUNT(*) FROM sync_outbox WHERE event_type = 'book_metadata'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(b_meta_outbox, 0);

    // Re-applying A's sync zip restores curated metadata and deferred highlights onto B
    let rep2 = import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_a, 1_700_001_000_000).unwrap();
    assert_eq!(rep2.events_deferred, 0);

    let book_b_synced = get_library_book(&dev_b.conn, &book_b_id).unwrap().unwrap();
    assert_eq!(book_b_synced.title, "Miller's Anesthesia 9e");
    assert_eq!(book_b_synced.authors, "Gropper");
    assert_eq!(book_b_synced.citation_aliases, vec!["Miller 9e".to_string()]);
    assert_eq!(book_b_synced.page_label_offset, 18);
    assert_eq!(book_b_synced.updated_ms, 1_700_000_020_000);
    assert_eq!(list_highlights(&dev_b.conn, &book_b_id, None).unwrap().len(), 1);

    // Syncing B back to A never overwrites A's curated metadata
    let zip_b = dev_b.dir().join("sync_from_b.zip");
    export_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_b, 1_700_001_010_000).unwrap();
    import_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_b, 1_700_001_020_000).unwrap();

    let book_a_after = get_library_book(&dev_a.conn, &book_a_id).unwrap().unwrap();
    assert_eq!(book_a_after.title, "Miller's Anesthesia 9e");
    assert_eq!(book_a_after.authors, "Gropper");
    assert_eq!(book_a_after.citation_aliases, vec!["Miller 9e".to_string()]);
    assert_eq!(book_a_after.page_label_offset, 18);
}

#[test]
fn apply_sync_envelope_reports_detailed_deferred_sources_and_legacy_json_compat() {
    use ash_sync::{DeferredSyncSourceDto, SyncApplyReport, merge_apply_report};

    // Legacy SyncApplyReport JSON without `deferredSources` deserializes cleanly.
    let legacy: SyncApplyReport = serde_json::from_str(
        r#"{"envelopesProcessed":1,"eventsApplied":0,"eventsSkipped":0,"eventsDeferred":2,"blobsImported":0,"fsrsCardsReplayed":0,"sessionsImported":0}"#,
    )
    .unwrap();
    assert!(legacy.deferred_sources.is_empty());

    let now = 1_700_000_000_000i64;
    let mut dev = TestDevice::new(now);

    let missing_blob_sha = "b".repeat(64);
    let missing_book_sha = "c".repeat(64);
    let missing_book_id = Uuid::new_v4().to_string();
    let missing_fc_id = Uuid::new_v4().to_string();

    let fc_payload = json!({
        "id": Uuid::new_v4().to_string(),
        "deckId": "deck-default",
        "cardType": "basic",
        "front": "Image card",
        "back": "Back",
        "clozeTemplate": null,
        "extraNote": null,
        "imageRefs": [{ "sha256": missing_blob_sha, "caption": null }],
        "sourceKind": "manual",
        "sourceRef": {},
        "sourceQuestionKey": null,
        "sourceHighlightId": null,
        "createdMs": now,
        "updatedMs": now,
    });
    let book_meta_payload = json!({
        "bookId": missing_book_id,
        "fileSha256": missing_book_sha,
        "title": "Morgan & Mikhail 7e",
        "authors": "Butterworth",
        "citationAliases": [],
        "pageLabelOffset": 0,
        "updatedMs": now + 10,
    });
    let rp_payload = json!({
        "bookId": missing_book_id,
        "bookFileSha256": missing_book_sha,
        "pageIndex": 12,
        "scrollOffsetPermille": 300,
        "zoomPermille": 1000,
        "updatedMs": now + 20,
    });
    let qbank_review_payload = json!({
        "id": "log-qbank-missing",
        "cardKind": "qbank",
        "flashcardId": null,
        "questionKey": {
            "providerKey": "gmhs",
            "catalogExternalId": "cat-gmhs",
            "externalId": "Q-999",
            "revisionPresentationSha256": null,
        },
        "cardCreatedMs": now,
        "idempotencyKey": "k-qbank",
        "supersedesLogId": null,
        "attemptSessionId": null,
        "attemptItemOrdinal": null,
        "rating": 3,
        "ratingSource": "manual",
        "stateBefore": "new",
        "stateAfter": "learning",
        "stabilityBefore": 0.0,
        "stabilityAfter": 1.0,
        "difficultyBefore": 0.0,
        "difficultyAfter": 5.0,
        "elapsedDays": 0.0,
        "scheduledDays": 1,
        "reviewEpochMs": now + 30,
        "dueEpochMsAfter": now + 86_400_000,
        "activeFocusMs": 1000,
        "schedulerVersion": "fsrs-5",
        "sourceDeviceId": "remote-dev",
        "createdMs": now + 30,
    });
    let fc_suspend_payload = json!({
        "cardKind": "flashcard",
        "flashcardId": missing_fc_id,
        "questionKey": null,
        "isSuspended": true,
        "updatedMs": now + 40,
    });

    let make_event = |seq: i64, etype: &str, key: &str, payload: serde_json::Value, blobs: Vec<String>| {
        let (_, sha) = canonical_json_and_sha256(&payload).unwrap();
        SyncEventRecord {
            event_id: Uuid::new_v4().to_string(),
            device_seq: seq,
            namespace: "test".into(),
            event_type: etype.into(),
            entity_key: key.into(),
            payload,
            payload_sha256: sha,
            required_blob_sha256s: blobs,
            created_ms: now + seq,
        }
    };

    let env = SyncEnvelope {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: 1,
        source_device_id: "remote-dev".to_string(),
        generated_at_ms: now + 100,
        events: vec![
            make_event(1, "flashcard_upsert", "fc:1", fc_payload, vec![missing_blob_sha.clone()]),
            make_event(2, "book_metadata", "book:1", book_meta_payload, vec![]),
            make_event(3, "reading_position", "rp:1", rp_payload, vec![]),
            make_event(4, "review_log", "rl:1", qbank_review_payload, vec![]),
            make_event(5, "card_suspended", "cs:1", fc_suspend_payload, vec![]),
        ],
    };

    let rep = apply_sync_envelope(&mut dev.conn, &dev.layout, &env, |_| Ok(None), now + 200).unwrap();
    assert_eq!(rep.events_deferred, 5);

    let blob_src = rep
        .deferred_sources
        .iter()
        .find(|s| s.key == missing_blob_sha)
        .expect("missing media blob should be reported");
    assert_eq!(blob_src.kind, "flashcard");
    assert!(blob_src.label.contains("Ảnh thẻ ghi nhớ"));
    assert_eq!(blob_src.event_count, 1);

    let book_src = rep
        .deferred_sources
        .iter()
        .find(|s| s.kind == "book" && s.key == missing_book_sha)
        .expect("missing book should be reported");
    assert_eq!(book_src.label, "Morgan & Mikhail 7e");
    assert_eq!(book_src.event_count, 2);

    let qbank_src = rep
        .deferred_sources
        .iter()
        .find(|s| s.kind == "qbank")
        .expect("missing qbank should be reported");
    assert!(qbank_src.key.contains("Q-999"));
    assert_eq!(qbank_src.event_count, 1);

    let fc_src = rep
        .deferred_sources
        .iter()
        .find(|s| s.kind == "flashcard" && s.key == missing_fc_id)
        .expect("missing flashcard should be reported");
    assert_eq!(fc_src.event_count, 1);

    // Merging a fallback book report with a titled book report sums counts and keeps specific title.
    let mut dst = SyncApplyReport {
        events_deferred: 1,
        deferred_sources: vec![DeferredSyncSourceDto {
            kind: "book".into(),
            key: missing_book_sha.clone(),
            label: "Sách PDF (cccccccc)".into(),
            event_count: 1,
        }],
        ..Default::default()
    };
    merge_apply_report(&mut dst, &rep);
    let merged_book = dst
        .deferred_sources
        .iter()
        .find(|s| s.kind == "book" && s.key == missing_book_sha)
        .unwrap();
    assert_eq!(merged_book.event_count, 3);
    assert_eq!(merged_book.label, "Morgan & Mikhail 7e");
}

#[test]
fn import_sync_zip_merges_and_returns_deferred_sources_for_missing_books() {
    let now = 1_700_000_000_000i64;
    let mut dev_a = TestDevice::new(now);
    let mut dev_b = TestDevice::new(now);

    let book_id = Uuid::new_v4();
    let imported_id = import_sample_pdf(&mut dev_a, book_id, now + 10);
    update_library_book_metadata(
        &mut dev_a.conn,
        &imported_id,
        UpdateBookMetadataInput {
            title: "Miller ZIP Book".into(),
            authors: "Gropper".into(),
            citation_aliases: vec![],
            page_label_offset: 0,
        },
        now + 20,
    )
    .unwrap();
    upsert_reading_position(&dev_a.conn, &imported_id, 1, 250, 1000, now + 30).unwrap();

    let zip_path = dev_a.dir().join("deferred_book.zip");
    export_sync_zip(&mut dev_a.conn, &dev_a.layout, &zip_path, now + 40).unwrap();

    let rep = import_sync_zip(&mut dev_b.conn, &dev_b.layout, &zip_path, now + 50).unwrap();
    assert_eq!(rep.events_deferred, 2);
    assert_eq!(rep.deferred_sources.len(), 1);
    assert_eq!(rep.deferred_sources[0].kind, "book");
    assert_eq!(rep.deferred_sources[0].label, "Miller ZIP Book");
    assert_eq!(rep.deferred_sources[0].event_count, 2);
}

#[test]
fn import_sync_zip_merges_multiple_envelopes_upgrading_fallback_book_label_and_keeps_blob_kind_flashcard() {
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    let now = 1_700_000_000_000i64;
    let mut dev = TestDevice::new(now);

    let missing_book_id = Uuid::new_v4().to_string();
    let missing_book_sha = "d".repeat(64);
    let missing_blob_sha = "e".repeat(64);

    let make_event = |seq: i64, etype: &str, key: &str, payload: serde_json::Value, blobs: Vec<String>| {
        let (_, sha) = canonical_json_and_sha256(&payload).unwrap();
        SyncEventRecord {
            event_id: Uuid::new_v4().to_string(),
            device_seq: seq,
            namespace: "test".into(),
            event_type: etype.into(),
            entity_key: key.into(),
            payload,
            payload_sha256: sha,
            required_blob_sha256s: blobs,
            created_ms: now + seq,
        }
    };

    // Envelope 1: reading_position WITHOUT book_metadata (produces fallback "Sách PDF (dddddddd)")
    // + library_highlight flashcard with missing media blob (MUST classify as "flashcard", NOT "book")
    let env1 = SyncEnvelope {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: 1,
        source_device_id: "dev-1".to_string(),
        generated_at_ms: now + 10,
        events: vec![
            make_event(
                1,
                "reading_position",
                &format!("rp:{missing_book_id}"),
                json!({
                    "bookId": missing_book_id,
                    "bookFileSha256": missing_book_sha,
                    "pageIndex": 5,
                    "scrollOffsetPermille": 100,
                    "zoomPermille": 1000,
                    "updatedMs": now + 11,
                }),
                vec![],
            ),
            make_event(
                2,
                "flashcard_upsert",
                "fc:hl-img",
                json!({
                    "id": Uuid::new_v4().to_string(),
                    "deckId": "deck-default",
                    "cardType": "basic",
                    "front": "Airway image from book",
                    "back": "Answer",
                    "clozeTemplate": null,
                    "extraNote": null,
                    "imageRefs": [{ "sha256": missing_blob_sha, "caption": null }],
                    "sourceKind": "library_highlight",
                    "sourceRef": { "bookId": missing_book_id },
                    "sourceQuestionKey": null,
                    "sourceHighlightId": null,
                    "createdMs": now + 12,
                    "updatedMs": now + 12,
                }),
                vec![missing_blob_sha.clone()],
            ),
        ],
    };

    // Envelope 2: book_metadata (with real title) + bookmark_upsert
    let env2 = SyncEnvelope {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: 1,
        source_device_id: "dev-2".to_string(),
        generated_at_ms: now + 20,
        events: vec![
            make_event(
                1,
                "book_metadata",
                &format!("book:{missing_book_id}"),
                json!({
                    "bookId": missing_book_id,
                    "fileSha256": missing_book_sha,
                    "title": "Barash Clinical Anesthesia 8e",
                    "authors": "Barash",
                    "citationAliases": [],
                    "pageLabelOffset": 0,
                    "updatedMs": now + 21,
                }),
                vec![],
            ),
            make_event(
                2,
                "bookmark_upsert",
                "bm:1",
                json!({
                    "id": Uuid::new_v4().to_string(),
                    "bookId": missing_book_id,
                    "bookFileSha256": missing_book_sha,
                    "pageIndex": 3,
                    "label": "Chapter 3",
                    "createdMs": now + 22,
                    "updatedMs": now + 22,
                }),
                vec![],
            ),
        ],
    };

    let env1_bytes = serde_json::to_vec(&env1).unwrap();
    let env2_bytes = serde_json::to_vec(&env2).unwrap();
    let manifest = ash_sync::model::SyncArchiveManifest {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: 1,
        source_device_id: "dev-zip".to_string(),
        created_at_utc: "2026-12-16T00:00:00Z".to_string(),
        files: vec![
            ash_sync::model::SyncArchiveManifestFile {
                path: "envelopes/dev-1.json".into(),
                sha256: ash_core::db::sha256_hex_bytes(&env1_bytes),
                size_bytes: env1_bytes.len() as u64,
            },
            ash_sync::model::SyncArchiveManifestFile {
                path: "envelopes/dev-2.json".into(),
                sha256: ash_core::db::sha256_hex_bytes(&env2_bytes),
                size_bytes: env2_bytes.len() as u64,
            },
        ],
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest).unwrap();

    let zip_path = dev.dir().join("multi_env_defer.zip");
    {
        let f = File::create(&zip_path).unwrap();
        let mut zw = ZipWriter::new(f);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zw.start_file("envelopes/dev-1.json", opts).unwrap();
        zw.write_all(&env1_bytes).unwrap();
        zw.start_file("envelopes/dev-2.json", opts).unwrap();
        zw.write_all(&env2_bytes).unwrap();
        zw.start_file("sync-manifest.json", opts).unwrap();
        zw.write_all(&manifest_bytes).unwrap();
        zw.finish().unwrap();
    }

    let rep = import_sync_zip(&mut dev.conn, &dev.layout, &zip_path, now + 50).unwrap();
    assert_eq!(rep.envelopes_processed, 2);
    assert_eq!(rep.events_deferred, 4);

    let book_src = rep
        .deferred_sources
        .iter()
        .find(|s| s.kind == "book" && s.key == missing_book_sha)
        .expect("book deferred source should be aggregated across envelopes");
    assert_eq!(book_src.label, "Barash Clinical Anesthesia 8e");
    assert_eq!(book_src.event_count, 3);

    let blob_src = rep
        .deferred_sources
        .iter()
        .find(|s| s.key == missing_blob_sha)
        .expect("missing media blob must be listed");
    assert_eq!(blob_src.kind, "flashcard");
}

#[test]
fn last_schedule_sync_v052_to_fresh_install() {
    sync_last_schedule(true);
}

#[test]
fn last_schedule_sync_fresh_install_to_v052() {
    sync_last_schedule(false);
}

fn sync_last_schedule(from_old: bool) {
    use last_r1::{ITEM, OLD_REV};
    use serde_json::Value;

    let now = 1_700_000_000_000;
    let mut old = TestDevice::new(now);
    let mut fresh = TestDevice::new(now);
    last_r1::install_v052(&old.conn);
    let (sender, receiver) = if from_old {
        (&mut old, &mut fresh)
    } else {
        (&mut fresh, &mut old)
    };
    let call = |c: &mut Connection, op: &str, mut q: Value| {
        q["requestId"] = json!(Uuid::new_v4().to_string());
        let tx = c.transaction().unwrap();
        let time = if op == "resource_schedule" { now + 100 } else { now + 400 };
        let result = ash_core::resources::execute(&tx, op, &q, time, None)
            .unwrap_or_else(|e| panic!("{op}: {e}"));
        tx.commit().unwrap();
        result
    };
    let detail = |c: &mut Connection| call(c, "resource_get", json!({"itemId":ITEM}));
    let sent = detail(&mut sender.conn);
    call(
        &mut sender.conn,
        "resource_schedule",
        json!({"itemId":ITEM,"baseRevisionId":sent["heads"][0]["revisionId"],"enabled":true}),
    );
    let zip = sender.dir().join("last.zip");
    export_sync_zip(&mut sender.conn, &sender.layout, &zip, now + 200).unwrap();
    import_sync_zip(&mut receiver.conn, &receiver.layout, &zip, now + 300).unwrap();

    let c = &mut receiver.conn;
    let received = detail(c);
    let rev = &received["heads"][0]["revisionId"];
    assert_ne!(*rev, sent["heads"][0]["revisionId"]);
    assert_eq!(*rev == OLD_REV, !from_old);
    assert!(received["due"].is_number());
    let cards = ash_core::flashcards::list_flashcards(c, None, 10, 0).unwrap();
    assert_eq!(cards.len(), 1);
    let mut run = call(
        c,
        "osce_start",
        json!({"itemId":ITEM,"revisionId":rev,"mode":"scheduled"}),
    );
    // v0.5.2 phải tra được revision của thẻ. Máy mới chỉ có head mới.
    let linked = cards[0].source_ref["osce"]["revisionId"].as_str().unwrap();
    assert_eq!(linked, OLD_REV);
    let has_linked_body: bool = c
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM study_resource_revisions
             WHERE item=? AND revision=? AND channel='body' AND deleted=0)",
            [ITEM, linked],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(has_linked_body, !from_old);

    assert_eq!(run["revisionId"], *rev);
    for node in ["1", "2", "4", "5"] {
        assert_eq!(run["step"]["node"], node);
        run = call(c, "osce_step", json!({
            "runId":run["runId"],"expectedSeq":run["seq"],"action":"reveal"
        }));
        if node == "4" {
            assert_eq!(run["answer"], received["heads"][0]["payload"]["nodes"][3]["answer"]);
        }
        run = call(c, "osce_step", json!({
            "runId":run["runId"],"expectedSeq":run["seq"],"action":"advance",
            "mark":"known","choice":"Loạn nhịp hoặc tụt huyết áp"
        }));
    }
    assert_eq!(run["intervals"].as_array().unwrap().len(), 4);
    let rated = call(c, "osce_rate", json!({"runId":run["runId"],"rating":3}));
    assert!(rated["log"].is_string());
    let card = get_srs_card(c, &flashcard_card_id(&cards[0].id)).unwrap().unwrap();
    assert_eq!(card.reps, 1);
}
