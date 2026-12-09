use ash_core::db::fts::{
    build_fts5_match_query, delete_search_document, fold_vietnamese_search_text,
    normalize_vietnamese_nfc, search_fts, upsert_search_document,
};
use ash_core::db::{
    CURRENT_SCHEMA_VERSION, Connection, DbError, open_database, open_in_memory_database,
    verify_database_integrity,
};
use std::collections::BTreeSet;

fn insert_minimal_draft_release(
    conn: &Connection,
    source_id: i64,
    release_id: i64,
    catalog_version: i64,
) {
    let digest_a = "a".repeat(64);
    let digest_b = "b".repeat(64);
    let digest_c = "c".repeat(64);
    let digest_d = "d".repeat(64);

    conn.execute(
        "INSERT OR IGNORE INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
         VALUES (?1, 'gmhs', 'LAB-CATALOG', '2030-01-01T00:00:00Z')",
        [source_id],
    )
    .unwrap();

    conn.execute(
        "INSERT INTO qbank_releases (
            id, source_id, catalog_version, package_version, declared_scope,
            effective_semantics, source_exported_at, source_archive_sha256,
            content_sha256, taxonomy_sha256, case_sha256, evidence_json,
            mapping_version, accepted_at_utc, logical_projection_json
        ) VALUES (
            ?1, ?2, ?3, '1.0.0', 'active-only',
            'active_only_non_archiving', '2030-01-01T00:00:00Z', ?4,
            ?5, ?6, ?7, '{}',
            1, '2030-01-01T00:00:00Z', '{}'
        )",
        rusqlite::params![
            release_id,
            source_id,
            catalog_version,
            digest_a,
            digest_b,
            digest_c,
            digest_d
        ],
    )
    .unwrap();

    conn.execute(
        "INSERT INTO qbank_modules (
            release_id, external_id, code, name, is_system_seed, order_index,
            source_created_at, source_updated_at
        ) VALUES (?1, 'MOD-1', 1, 'Airway', 0, 1, '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z')",
        [release_id],
    )
    .unwrap();

    conn.execute(
        "INSERT INTO qbank_lessons (
            release_id, module_external_id, external_id, name, order_index,
            source_created_at, source_updated_at
        ) VALUES (?1, 'MOD-1', 'LES-1', 'Intubation', 1, '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z')",
        [release_id],
    )
    .unwrap();
}

fn insert_question_and_revision(
    conn: &Connection,
    source_id: i64,
    release_id: i64,
    question_id: i64,
    revision_id: i64,
    external_id: &str,
    case_revision_id: Option<i64>,
) {
    let digest = "e".repeat(64);
    conn.execute(
        "INSERT OR IGNORE INTO questions (id, source_id, external_id) VALUES (?1, ?2, ?3)",
        rusqlite::params![question_id, source_id, external_id],
    )
    .unwrap();

    conn.execute(
        "INSERT INTO question_revisions (
            id, question_id, source_id, origin_release_id, revision_number, origin_kind,
            predecessor_id, case_revision_id, module_external_id, lesson_external_id,
            source_status, is_sample_seed, question_type, difficulty, stem,
            tags_json, key_info_phrases_json, vitals_json, attending_tip,
            key_learning_point, reference_source, presentation_sha256,
            comparison_version, presentation_projection_json, change_roles_json
        ) VALUES (
            ?1, ?2, ?3, ?4, 1, 'original_import',
            NULL, ?5, 'MOD-1', 'LES-1',
            'published', 0, 'single_best_answer', 3, 'Airway management stem?',
            '[]', '[\"Mallampati\"]', NULL, 'Keep oxygen available.',
            'Preoxygenate before induction.', 'Miller 10th ed', ?6,
            1, '{}', '[]'
        )",
        rusqlite::params![
            revision_id,
            question_id,
            source_id,
            release_id,
            case_revision_id,
            digest
        ],
    )
    .unwrap();
}

fn insert_answer_option(
    conn: &Connection,
    revision_id: i64,
    ordinal: i64,
    is_correct: i64,
) {
    let label = match ordinal {
        1 => "A",
        2 => "B",
        3 => "C",
        4 => "D",
        _ => unreachable!(),
    };
    conn.execute(
        "INSERT INTO answer_options (
            revision_id, ordinal, source_option_id, option_text, is_correct, rationale
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        rusqlite::params![
            revision_id,
            ordinal,
            label,
            format!("Option {label}"),
            is_correct,
            format!("Rationale {label}")
        ],
    )
    .unwrap();
}

fn insert_release_question(
    conn: &Connection,
    release_id: i64,
    source_id: i64,
    question_id: i64,
    revision_id: i64,
    ordinal: i64,
) {
    let digest = "f".repeat(64);
    conn.execute(
        "INSERT INTO qbank_release_questions (
            release_id, source_id, question_id, revision_id, source_ordinal,
            source_record_sha256, source_revision_external_id, live_revision_external_id,
            academic_lifecycle, source_created_at, source_updated_at,
            producer_fingerprints_json, stem_image_ids_json, explanation_image_ids_json
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5,
            ?6, 'rev-1', 'rev-1',
            'legacy_development', '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z',
            '{}', '[]', '[]'
        )",
        rusqlite::params![release_id, source_id, question_id, revision_id, ordinal, digest],
    )
    .unwrap();
}

#[test]
fn migrator_initializes_strict_wal_fk_fts5_and_passes_integrity_check() {
    let tmp = tempfile::tempdir().unwrap();
    let db_path = tmp.path().join("db").join("anesthesia.sqlite");
    let backup_dir = tmp.path().join("backups");

    {
        let conn = open_database(&db_path, &backup_dir).unwrap();

        let user_version: i32 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(user_version, CURRENT_SCHEMA_VERSION);
        assert_eq!(CURRENT_SCHEMA_VERSION, 1);

        let fk_enabled: i64 = conn
            .pragma_query_value(None, "foreign_keys", |row| row.get(0))
            .unwrap();
        assert_eq!(fk_enabled, 1);

        let journal_mode: String = conn
            .pragma_query_value(None, "journal_mode", |row| row.get(0))
            .unwrap();
        assert_eq!(journal_mode.to_ascii_lowercase(), "wal");

        let fts5_enabled: i64 = conn
            .query_row("SELECT sqlite_compileoption_used('ENABLE_FTS5')", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(fts5_enabled, 1);

        let expected_core_tables = [
            "qbank_sources",
            "qbank_releases",
            "qbank_modules",
            "qbank_lessons",
            "questions",
            "question_revisions",
            "question_heads",
            "answer_options",
            "clinical_cases",
            "clinical_case_revisions",
            "clinical_case_members",
            "media_assets",
            "question_revision_media",
            "qbank_release_questions",
            "qbank_release_question_media",
            "import_runs",
            "study_sessions",
            "study_session_items",
            "answer_attempts",
            "library_books",
            "reading_positions",
            "library_bookmarks",
            "library_highlights",
            "srs_cards",
            "srs_review_logs",
            "flashcard_decks",
            "flashcards",
            "flashcard_media_blobs",
            "sync_device_state",
            "sync_outbox",
            "sync_applied_events",
            "sync_tombstones",
        ];

        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .unwrap();
        let existing: BTreeSet<String> = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();

        for tbl in expected_core_tables {
            assert!(existing.contains(tbl), "missing core table {tbl}");
            let is_strict: i64 = conn
                .query_row(
                    "SELECT strict FROM pragma_table_list WHERE name = ?1",
                    [tbl],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(is_strict, 1, "table {tbl} must be STRICT");
        }
        assert!(existing.contains("search_fts"), "missing search_fts table");

        verify_database_integrity(&conn).unwrap();
    }

    // Re-opening must be idempotent
    {
        let conn = open_database(&db_path, &backup_dir).unwrap();
        verify_database_integrity(&conn).unwrap();
        conn.pragma_update(None, "user_version", 99i32).unwrap();
    }

    let err = open_database(&db_path, &backup_dir).unwrap_err();
    assert!(matches!(
        err,
        DbError::UnsupportedFutureSchema {
            found: 99,
            supported: 1
        }
    ));
}

#[test]
fn immutability_triggers_block_update_delete_on_qbank_and_append_only_logs() {
    let mut conn = open_in_memory_database().unwrap();
    let svg_sha = "1".repeat(64);

    {
        let tx = conn.transaction().unwrap();
        insert_minimal_draft_release(&tx, 1, 1, 1);

        tx.execute(
            "INSERT INTO media_assets (
                sha256, byte_length, mime_type, width, height, render_profile
            ) VALUES (?1, 128, 'image/svg+xml', 320, 120, 'resvg-inproc-arimo-gmhs-svg-v1')",
            [&svg_sha],
        )
        .unwrap();
        // Shared SVGs across releases must work idempotently via INSERT OR IGNORE
        tx.execute(
            "INSERT OR IGNORE INTO media_assets (
                sha256, byte_length, mime_type, width, height, render_profile
            ) VALUES (?1, 128, 'image/svg+xml', 320, 120, 'resvg-inproc-arimo-gmhs-svg-v1')",
            [&svg_sha],
        )
        .unwrap();

        insert_question_and_revision(&tx, 1, 1, 1, 1, "Q1", None);
        for ordinal in 1..=4 {
            insert_answer_option(&tx, 1, ordinal, if ordinal == 1 { 1 } else { 0 });
        }
        tx.execute(
            "INSERT INTO question_revision_media (revision_id, placement, ordinal, asset_sha256, caption)
             VALUES (1, 'stem', 1, ?1, 'Airway diagram')",
            [&svg_sha],
        )
        .unwrap();
        insert_release_question(&tx, 1, 1, 1, 1, 1);
        tx.execute(
            "INSERT INTO qbank_release_question_media (
                release_id, question_id, placement, ordinal, asset_sha256,
                source_asset_id, member_path, origin, producer_fingerprint
            ) VALUES (1, 1, 'stem', 1, ?1, 'asset-1', 'images/shape-1.svg', 'explicit', ?2)",
            rusqlite::params![&svg_sha, &"2".repeat(64)],
        )
        .unwrap();

        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap();
        tx.execute(
            "INSERT INTO question_heads (question_id, active_revision_id, upstream_revision_id, availability)
             VALUES (1, 1, 1, 'active')",
            [],
        )
        .unwrap();
        tx.commit().unwrap();
    }

    // Seed session, attempt, SRS card, and SRS review log
    conn.execute(
        "INSERT INTO study_sessions (
            id, mode, status, title, total_items, started_epoch_ms,
            deadline_epoch_ms, last_observed_epoch_ms, created_at_utc, updated_at_utc
        ) VALUES ('sess-tutor-1', 'tutor', 'in_progress', 'Airway Practice', 1, 1000, NULL, 1000, '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO study_session_items (
            id, session_id, mode, item_ordinal, question_id, question_revision_id,
            draft_option_ordinal, is_submitted, updated_at_utc
        ) VALUES (1, 'sess-tutor-1', 'tutor', 1, 1, 1, 1, 1, '2030-01-01T00:00:00Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO answer_attempts (
            id, session_id, session_item_id, mode, question_id, question_revision_id,
            selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
            active_focus_ms, submitted_epoch_ms, submitted_at_utc
        ) VALUES (1, 'sess-tutor-1', 1, 'tutor', 1, 1, 1, 1, 1, 0, 12000, 13000, '2030-01-01T00:00:13Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO srs_cards (
            card_id, card_kind, question_id, flashcard_id, pinned_revision_id,
            state, stability, difficulty, due_epoch_ms, last_review_epoch_ms,
            reps, lapses, is_suspended, updated_ms
        ) VALUES ('qbank:gmhs:LAB-CATALOG:Q1', 'qbank', 1, NULL, 1, 'review', 4.5, 5.0, 999999, 13000, 1, 0, 0, 13000)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO srs_review_logs (
            id, card_id, idempotency_key, attempt_id, rating, rating_source,
            state_before, state_after, stability_before, stability_after,
            difficulty_before, difficulty_after, elapsed_days, scheduled_days,
            review_epoch_ms, due_epoch_ms_after, created_ms
        ) VALUES (
            'revlog-1', 'qbank:gmhs:LAB-CATALOG:Q1', 'idem-1', 1, 3, 'auto',
            'new', 'review', 0.0, 4.5, 5.0, 5.0, 0.0, 4, 13000, 999999, 13000
        )",
        [],
    )
    .unwrap();

    let blocked_statements = [
        "UPDATE qbank_sources SET catalog_external_id = 'MUTATED' WHERE id = 1",
        "DELETE FROM qbank_sources WHERE id = 1",
        "UPDATE question_revisions SET stem = 'MUTATED' WHERE id = 1",
        "DELETE FROM question_revisions WHERE id = 1",
        "UPDATE answer_options SET option_text = 'MUTATED' WHERE revision_id = 1 AND ordinal = 1",
        "DELETE FROM answer_options WHERE revision_id = 1 AND ordinal = 1",
        "UPDATE media_assets SET byte_length = 99 WHERE width = 320",
        "DELETE FROM media_assets WHERE width = 320",
        "UPDATE qbank_releases SET package_version = '9.9.9' WHERE id = 1",
        "DELETE FROM qbank_releases WHERE id = 1",
        "UPDATE answer_attempts SET is_correct = 0 WHERE id = 1",
        "DELETE FROM answer_attempts WHERE id = 1",
        "UPDATE srs_review_logs SET rating = 1 WHERE id = 'revlog-1'",
        "DELETE FROM srs_review_logs WHERE id = 'revlog-1'",
    ];

    for sql in blocked_statements {
        assert!(
            conn.execute(sql, []).is_err(),
            "expected immutability trigger to block: {sql}"
        );
    }

    // Study session mode/status/deadline checks
    assert!(
        conn.execute(
            "INSERT INTO study_sessions (
                id, mode, status, title, total_items, started_epoch_ms,
                deadline_epoch_ms, last_observed_epoch_ms, created_at_utc, updated_at_utc
            ) VALUES ('sess-exam-paused', 'exam', 'paused', 'Exam', 1, 1000, 5000, 1000, '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z')",
            [],
        )
        .is_err(),
        "exam session must not allow paused status"
    );

    assert!(
        conn.execute(
            "INSERT INTO study_sessions (
                id, mode, status, title, total_items, started_epoch_ms,
                deadline_epoch_ms, last_observed_epoch_ms, created_at_utc, updated_at_utc
            ) VALUES ('sess-exam-nodeadline', 'exam', 'in_progress', 'Exam', 1, 1000, NULL, 1000, '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z')",
            [],
        )
        .is_err(),
        "exam session must require deadline_epoch_ms"
    );

    conn.execute(
        "INSERT INTO study_sessions (
            id, mode, status, title, total_items, started_epoch_ms,
            deadline_epoch_ms, last_observed_epoch_ms, created_at_utc, updated_at_utc
        ) VALUES ('sess-tutor-paused', 'tutor', 'paused', 'Tutor', 1, 1000, NULL, 1000, '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z')",
        [],
    )
    .unwrap();

    // flashcard_media_blobs 5 MiB limit
    assert!(
        conn.execute(
            "INSERT INTO flashcard_media_blobs (
                sha256, mime_type, file_ext, byte_length, width, height, created_ms
            ) VALUES (?1, 'image/png', 'png', 5242881, 100, 100, 1000)",
            [&"3".repeat(64)],
        )
        .is_err(),
        "flashcard_media_blobs must reject > 5 MiB"
    );
    conn.execute(
        "INSERT INTO flashcard_media_blobs (
            sha256, mime_type, file_ext, byte_length, width, height, created_ms
        ) VALUES (?1, 'image/png', 'png', 5242880, 100, 100, 1000)",
        [&"3".repeat(64)],
    )
    .unwrap();

    verify_database_integrity(&conn).unwrap();
}

#[test]
fn release_seal_trigger_rejects_incomplete_question_or_case_aggregate() {
    let mut conn = open_in_memory_database().unwrap();

    // Case 0: Empty release with 0 observations must fail seal
    {
        let tx = conn.transaction().unwrap();
        insert_minimal_draft_release(&tx, 1, 1, 1);
        let err_empty = tx
            .execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap_err()
            .to_string();
        assert!(
            err_empty.contains("QBank release has no observations"),
            "unexpected error for empty release: {err_empty}"
        );
        tx.rollback().unwrap();
    }

    // Case 1: Only 3 answer options -> seal fails; 4 options with 0 correct -> still fails
    {
        let tx = conn.transaction().unwrap();
        insert_minimal_draft_release(&tx, 1, 1, 1);
        insert_question_and_revision(&tx, 1, 1, 1, 1, "Q1", None);
        for ordinal in 1..=3 {
            insert_answer_option(&tx, 1, ordinal, 0);
        }
        insert_release_question(&tx, 1, 1, 1, 1, 1);

        let err_three = tx
            .execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap_err()
            .to_string();
        assert!(
            err_three.contains("QBank question aggregate incomplete"),
            "unexpected error for 3 options: {err_three}"
        );

        // Add 4th option, still 0 correct
        insert_answer_option(&tx, 1, 4, 0);
        let err_zero_correct = tx
            .execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap_err()
            .to_string();
        assert!(
            err_zero_correct.contains("QBank question aggregate incomplete"),
            "unexpected error for 0 correct options: {err_zero_correct}"
        );
        tx.rollback().unwrap();
    }

    // Partial unique index uq_answer_one_correct must reject two correct options
    {
        let tx = conn.transaction().unwrap();
        insert_minimal_draft_release(&tx, 1, 1, 1);
        insert_question_and_revision(&tx, 1, 1, 1, 1, "Q1", None);
        insert_answer_option(&tx, 1, 1, 1);
        assert!(
            tx.execute(
                "INSERT INTO answer_options (
                    revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                ) VALUES (1, 2, 'B', 'Option B', 1, 'Rationale B')",
                [],
            )
            .is_err(),
            "uq_answer_one_correct must reject second correct answer option"
        );
        tx.rollback().unwrap();
    }

    // Case 2: Incomplete clinical case aggregate (step_count=3, only 2 members)
    {
        let tx = conn.transaction().unwrap();
        insert_minimal_draft_release(&tx, 1, 1, 1);
        tx.execute(
            "INSERT INTO clinical_cases (id, source_id, external_id) VALUES (1, 1, 'CASE-1')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO clinical_case_revisions (
                id, case_id, source_id, origin_release_id, scenario_base,
                step_count, presentation_sha256, comparison_version, presentation_projection_json
            ) VALUES (1, 1, 1, 1, 'Patient presents for laparotomy', 3, ?1, 1, '{}')",
            [&"7".repeat(64)],
        )
        .unwrap();

        for idx in 1..=2 {
            tx.execute(
                "INSERT INTO questions (id, source_id, external_id) VALUES (?1, 1, ?2)",
                rusqlite::params![idx, format!("CQ-{idx}")],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO clinical_case_members (
                    case_revision_id, source_id, question_id, step_ordinal, step_new_info
                ) VALUES (1, 1, ?1, ?1, ?2)",
                rusqlite::params![idx, format!("Step {idx} update")],
            )
            .unwrap();
            insert_question_and_revision(&tx, 1, 1, idx, idx, &format!("CQ-{idx}"), Some(1));
            for ord in 1..=4 {
                insert_answer_option(&tx, idx, ord, if ord == 1 { 1 } else { 0 });
            }
            insert_release_question(&tx, 1, 1, idx, idx, idx);
        }

        let err_case = tx
            .execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap_err()
            .to_string();
        assert!(
            err_case.contains("QBank case aggregate incomplete"),
            "unexpected error for incomplete clinical case: {err_case}"
        );
        tx.rollback().unwrap();
    }

    // Case 3: Deferred self-FK rejects committing unsealed draft release
    {
        let tx = conn.transaction().unwrap();
        insert_minimal_draft_release(&tx, 1, 1, 1);
        assert!(
            tx.commit().is_err(),
            "committing an unsealed draft release must fail deferred FK check"
        );
    }

    // Case 4: Valid 4-option question with 1 correct option seals cleanly once; 2nd seal rejected
    {
        let tx = conn.transaction().unwrap();
        insert_minimal_draft_release(&tx, 1, 1, 1);
        insert_question_and_revision(&tx, 1, 1, 1, 1, "Q1", None);
        for ordinal in 1..=4 {
            insert_answer_option(&tx, 1, ordinal, if ordinal == 2 { 1 } else { 0 });
        }
        insert_release_question(&tx, 1, 1, 1, 1, 1);
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap();
        tx.commit().unwrap();
    }

    let err_second_seal = conn
        .execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
        .unwrap_err()
        .to_string();
    assert!(
        err_second_seal.contains("QBank release can only be sealed once"),
        "unexpected error on second seal: {err_second_seal}"
    );
}

#[test]
fn fts5_matches_vietnamese_diacritics_d_stroke_and_escapes_punctuation() {
    let conn = open_in_memory_database().unwrap();

    assert_eq!(normalize_vietnamese_nfc("ga\u{0302}y me\u{0302}"), "gây mê");
    assert_eq!(fold_vietnamese_search_text("Đường thở"), "duong tho");
    assert!(build_fts5_match_query("").is_none());
    assert!(build_fts5_match_query("   ---   ").is_none());

    upsert_search_document(
        &conn,
        "qbank_question",
        "qbank:1",
        "Quản lý đường thở khó — C-MAC & SpO2 < 90%",
        "Đánh giá Mallampati và chuẩn bị dụng cụ nội khí quản.",
    )
    .unwrap();
    upsert_search_document(
        &conn,
        "qbank_question",
        "qbank:2",
        "Đặt nội khí quản tỉnh bằng ống soi mềm",
        "Gây tê tại chỗ đường thở với lidocaine.",
    )
    .unwrap();
    upsert_search_document(
        &conn,
        "qbank_question",
        "qbank:3",
        "Dương tính giả trên capnography",
        "Theo dõi sóng EtCO2 liên tục.",
    )
    .unwrap();
    upsert_search_document(
        &conn,
        "qbank_question",
        "qbank:4",
        "Gây mê hồi sức ngoại thần kinh",
        "Kiểm soát áp lực nội sọ.",
    )
    .unwrap();

    let hits_folded = search_fts(&conn, "duong tho", None, 10).unwrap();
    let hit_folded_q1 = hits_folded
        .iter()
        .find(|h| h.entity_id == "qbank:1")
        .unwrap_or_else(|| panic!("folded 'duong tho' should match qbank:1, got {hits_folded:?}"));
    assert!(
        hit_folded_q1.snippet.contains("Quản lý đường thở khó"),
        "unaccented query snippet must preserve NFC diacritics & casing, got {:?}",
        hit_folded_q1.snippet
    );
    let hit_folded_q2 = hits_folded
        .iter()
        .find(|h| h.entity_id == "qbank:2")
        .unwrap_or_else(|| panic!("folded 'duong tho' should match qbank:2, got {hits_folded:?}"));
    assert_eq!(
        hit_folded_q2.snippet,
        "Gây tê tại chỗ đường thở với lidocaine."
    );

    let hits_diacritic = search_fts(&conn, "đường thở", None, 10).unwrap();
    let hit_dia_q1 = hits_diacritic
        .iter()
        .find(|h| h.entity_id == "qbank:1")
        .expect("diacritic 'đường thở' should match qbank:1");
    assert!(
        hit_dia_q1.snippet.contains("Quản lý đường thở khó"),
        "accented query snippet must preserve NFC diacritics & casing, got {:?}",
        hit_dia_q1.snippet
    );
    assert!(
        !hits_diacritic.iter().any(|h| h.entity_id == "qbank:3"),
        "diacritic 'đường thở' must not match 'Dương tính'"
    );

    let hits_d_stroke = search_fts(&conn, "dat noi khi quan", None, 10).unwrap();
    let hit_d_stroke_q2 = hits_d_stroke
        .iter()
        .find(|h| h.entity_id == "qbank:2")
        .expect("folded 'dat noi khi quan' should match qbank:2 via đ -> d folding");
    assert!(
        hit_d_stroke_q2.snippet.contains("Đặt nội khí quản"),
        "unaccented d-stroke snippet must preserve 'Đặt' NFC casing, got {:?}",
        hit_d_stroke_q2.snippet
    );

    // Decomposed NFD query must normalize to NFC before routing to *_nfc
    let hits_nfd = search_fts(&conn, "ga\u{0302}y me\u{0302}", None, 10).unwrap();
    let hit_nfd_q4 = hits_nfd
        .iter()
        .find(|h| h.entity_id == "qbank:4")
        .expect("NFD decomposed 'ga\\u{0302}y me\\u{0302}' must match NFC 'Gây mê'");
    assert!(
        hit_nfd_q4.snippet.contains("Gây mê"),
        "NFD query snippet must preserve NFC 'Gây mê', got {:?}",
        hit_nfd_q4.snippet
    );
    let hits_nfd_me = search_fts(&conn, "me\u{0302}", None, 10).unwrap();
    assert!(
        hits_nfd_me.iter().any(|h| h.entity_id == "qbank:4"),
        "NFD decomposed 'me\\u{{0302}}' must match NFC 'mê'"
    );

    // Long body (>24 words): unaccented match near the end still produces an NFC windowed snippet
    upsert_search_document(
        &conn,
        "qbank_question",
        "qbank:long",
        "Ghi chú hồi sức",
        "Một hai ba bốn năm sáu bảy tám chín mười mười một mười hai mười ba mười bốn mười lăm mười sáu mười bảy mười tám mười chín hai mươi đặt ống nội khí quản cấp cứu.",
    )
    .unwrap();
    let hits_long = search_fts(&conn, "ong noi khi quan cap cuu", None, 10).unwrap();
    let hit_long = hits_long
        .iter()
        .find(|h| h.entity_id == "qbank:long")
        .expect("long document should match unaccented query");
    assert!(
        hit_long.snippet.starts_with("...") && hit_long.snippet.contains("đặt ống nội khí quản cấp cứu."),
        "windowed NFC snippet should preserve ellipsis and accented match, got {:?}",
        hit_long.snippet
    );
    delete_search_document(&conn, "qbank_question", "qbank:long").unwrap();

    // Case-insensitive matching on Vietnamese diacritics and Đ/đ
    for q in ["đặt", "Đặt", "ĐẶT"] {
        let hits = search_fts(&conn, q, None, 10).unwrap();
        assert!(
            hits.iter().any(|h| h.entity_id == "qbank:2"),
            "diacritic query '{q}' should match qbank:2"
        );
    }

    // Punctuation & malformed FTS5 operators must never fail
    let hits_cmac = search_fts(&conn, "C-MAC", None, 10).unwrap();
    assert!(hits_cmac.iter().any(|h| h.entity_id == "qbank:1"));

    let hits_spo2 = search_fts(&conn, "SpO2 < 90%", None, 10).unwrap();
    assert!(hits_spo2.iter().any(|h| h.entity_id == "qbank:1"));

    for edge in ["", "   ", "\"unclosed", "a* OR NOT : (", "--- !!! ???"] {
        let res = search_fts(&conn, edge, None, 10);
        assert!(res.is_ok(), "query {edge:?} must not error: {res:?}");
    }

    // Upsert must replace without creating duplicate FTS rows
    upsert_search_document(
        &conn,
        "qbank_question",
        "qbank:4",
        "Gây mê hồi sức ngoại thần kinh (cập nhật)",
        "Kiểm soát áp lực nội sọ.",
    )
    .unwrap();
    let count_q4: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM search_fts WHERE entity_kind = 'qbank_question' AND entity_id = 'qbank:4'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count_q4, 1);

    // IPC JSON round-trip check for FtsSearchHit
    let json = serde_json::to_string(&hits_folded[0]).unwrap();
    let decoded: ash_core::db::FtsSearchHit = serde_json::from_str(&json).unwrap();
    assert_eq!(decoded, hits_folded[0]);

    // Delete & entity_kind filter verification
    assert!(
        search_fts(&conn, "duong tho", Some("flashcard"), 10)
            .unwrap()
            .is_empty()
    );
    delete_search_document(&conn, "qbank_question", "qbank:4").unwrap();
    assert!(
        !search_fts(&conn, "ga\u{0302}y me\u{0302}", None, 10)
            .unwrap()
            .iter()
            .any(|h| h.entity_id == "qbank:4")
    );
}
