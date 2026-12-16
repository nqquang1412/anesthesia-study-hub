mod common;

use ash_core::db::open_database;
use ash_core::qbank::importer::import_gmhs_zip;
use ash_core::srs::{
    DEFAULT_FSRS5_WEIGHTS, FsrsEngine, FsrsState, MAX_ACTIVE_FOCUS_MS, QuestionFocusStopwatch,
    RELEARN_DELAY_MS, RatingAdvisorInput, RatingSource, RecordSrsReviewInput, ReplayLogEntry,
    SrsCardKind, SrsCardStateKind, SrsRating, advise_qbank_rating, ensure_flashcard_srs_card,
    ensure_qbank_srs_card, flashcard_card_id, format_interval_label_vi, get_srs_card,
    override_srs_review, preview_srs_card_intervals, qbank_card_id, query_srs_queue_counts,
    recompute_srs_card_from_logs_in_tx, record_srs_review, set_srs_card_suspended,
};
use ash_core::svg::AshSvgRenderer;
use ash_storage::resolve_windows_data_root;
use common::gmhs_fixture::GmhsSyntheticFixture;
use rusqlite::{Connection, params};
use tempfile::tempdir;

const MS_PER_DAY: i64 = 86_400_000;

fn setup_test_db_with_gmhs() -> (tempfile::TempDir, Connection, i64, i64, i64, String) {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let zip_path = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_path);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_path, 1_893_456_000_000).unwrap();

    let (source_id, q1_id, q1_rev_id, q1_ext_id): (i64, i64, i64, String) = conn
        .query_row(
            "SELECT q.source_id, q.id, qh.active_revision_id, q.external_id
             FROM questions AS q
             JOIN question_heads AS qh ON qh.question_id = q.id
             WHERE q.external_id = 'LAB-Q1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();

    (tmp, conn, source_id, q1_id, q1_rev_id, q1_ext_id)
}

#[test]
fn fsrs5_step_matches_monotonic_intervals_and_state_transitions() {
    let engine = FsrsEngine::default_v5();
    let created_ms = 1_700_000_000_000i64;
    let new_card = FsrsState::new(created_ms);

    let review_t0 = created_ms + 60_000;
    let out_again = engine.step(&new_card, SrsRating::Again, review_t0);
    let out_hard = engine.step(&new_card, SrsRating::Hard, review_t0);
    let out_good = engine.step(&new_card, SrsRating::Good, review_t0);
    let out_easy = engine.step(&new_card, SrsRating::Easy, review_t0);

    assert!(
        out_again.scheduled_days <= out_hard.scheduled_days
            && out_hard.scheduled_days <= out_good.scheduled_days
            && out_good.scheduled_days < out_easy.scheduled_days,
        "expected monotonic intervals Again({}) <= Hard({}) <= Good({}) < Easy({})",
        out_again.scheduled_days,
        out_hard.scheduled_days,
        out_good.scheduled_days,
        out_easy.scheduled_days
    );

    assert_eq!(out_again.after.state, SrsCardStateKind::Learning);
    assert_eq!(out_again.scheduled_days, 0);
    assert_eq!(out_again.due_epoch_ms, review_t0 + RELEARN_DELAY_MS);
    assert_eq!(out_again.after.reps, 1);
    assert_eq!(out_again.after.lapses, 0);

    assert_eq!(out_good.after.state, SrsCardStateKind::Review);
    assert!(out_good.scheduled_days >= 1);
    assert_eq!(out_good.after.reps, 1);
    assert_eq!(out_good.after.lapses, 0);

    let previews = engine.preview_intervals(&new_card, review_t0);
    assert_eq!(previews[0].rating, 1);
    assert_eq!(previews[0].label_vi, "10 phút");
    assert_eq!(previews[1].rating, 2);
    assert_eq!(previews[2].rating, 3);
    assert!(previews[2].label_vi.ends_with("ngày"));
    assert_eq!(previews[3].rating, 4);
    assert_eq!(previews[3].scheduled_days, out_easy.scheduled_days);

    assert_eq!(format_interval_label_vi(0), "10 phút");
    assert_eq!(format_interval_label_vi(29), "29 ngày");
    assert_eq!(format_interval_label_vi(60), "2 tháng");
    assert_eq!(format_interval_label_vi(365), "1 năm");

    // Same-day review (elapsed_days < 1.0) uses FSRS-5 short-term stability formula
    let same_day_t = review_t0 + 2 * 60 * 60 * 1000;
    let short_good = engine.step(&out_good.after, SrsRating::Good, same_day_t);
    let expected_short_s =
        out_good.after.stability * (DEFAULT_FSRS5_WEIGHTS[17] * DEFAULT_FSRS5_WEIGHTS[18]).exp();
    assert!(
        (short_good.after.stability - expected_short_s).abs() < 1e-9,
        "expected short-term stability {expected_short_s}, got {}",
        short_good.after.stability
    );

    // Review -> Again increments lapses and transitions to Relearning with scheduled_days = 0
    let due_t = out_good.due_epoch_ms;
    let lapsed = engine.step(&out_good.after, SrsRating::Again, due_t);
    assert_eq!(lapsed.after.state, SrsCardStateKind::Relearning);
    assert_eq!(lapsed.after.lapses, 1);
    assert_eq!(lapsed.scheduled_days, 0);
    assert_eq!(lapsed.due_epoch_ms, due_t + RELEARN_DELAY_MS);

    // Relearning -> Good returns to Review
    let relearned = engine.step(&lapsed.after, SrsRating::Good, due_t + RELEARN_DELAY_MS);
    assert_eq!(relearned.after.state, SrsCardStateKind::Review);
    assert_eq!(relearned.after.lapses, 1);
    assert!(relearned.scheduled_days >= 1);
    assert_eq!(
        relearned.due_epoch_ms,
        due_t + RELEARN_DELAY_MS + relearned.scheduled_days * MS_PER_DAY
    );
}

#[test]
fn fsrs5_replay_handles_chained_supersedes_and_advisor_blocks_fast_easy() {
    let (_tmp, mut conn, source_id, q1_id, q1_rev_id, q1_ext_id) = setup_test_db_with_gmhs();
    let t0 = 1_750_000_000_000i64;
    let card = ensure_qbank_srs_card(&conn, q1_id, q1_rev_id, t0).unwrap();
    assert_eq!(card.card_id, qbank_card_id(source_id, &q1_ext_id));
    assert_eq!(card.card_kind, SrsCardKind::QBank);

    let t_review = t0 + 30_000;
    let r1 = record_srs_review(
        &mut conn,
        RecordSrsReviewInput {
            card_id: card.card_id.clone(),
            rating: SrsRating::Good,
            rating_source: RatingSource::Auto,
            idempotency_key: "idem-l1".to_string(),
            attempt_id: None,
            active_focus_ms: Some(4_200),
            review_epoch_ms: t_review,
        },
    )
    .unwrap();
    assert!(!r1.idempotent_replay);
    assert_eq!(r1.card.state, SrsCardStateKind::Review);

    // First override: L2 supersedes L1
    let r2 = override_srs_review(
        &mut conn,
        &r1.log.id,
        SrsRating::Hard,
        "idem-l2",
        t_review + 5_000,
    )
    .unwrap();
    assert_eq!(r2.log.supersedes_log_id.as_deref(), Some(r1.log.id.as_str()));
    assert_eq!(r2.log.rating_source, RatingSource::UserOverride);
    assert_eq!(r2.log.review_epoch_ms, t_review);
    assert_eq!(r2.log.state_before, SrsCardStateKind::New);
    assert_eq!(r2.card.state, SrsCardStateKind::Learning);

    // Second override passing the ORIGINAL target_log_id = L1 must chain onto tip L2 (L3 -> L2)
    let r3 = override_srs_review(
        &mut conn,
        &r1.log.id,
        SrsRating::Again,
        "idem-l3",
        t_review + 10_000,
    )
    .unwrap();
    assert_eq!(r3.log.supersedes_log_id.as_deref(), Some(r2.log.id.as_str()));
    assert_eq!(r3.log.rating_source, RatingSource::UserOverride);
    assert_eq!(r3.log.review_epoch_ms, t_review);
    assert_eq!(r3.log.state_before, SrsCardStateKind::New);
    assert_eq!(r3.log.state_after, r3.card.state);
    assert!((r3.log.stability_after - r3.card.stability).abs() < 1e-12);

    // Idempotent replay of override_srs_review must not append a duplicate row
    let r3_replay = override_srs_review(
        &mut conn,
        &r1.log.id,
        SrsRating::Again,
        "idem-l3",
        t_review + 11_000,
    )
    .unwrap();
    assert!(r3_replay.idempotent_replay);
    assert_eq!(r3_replay.log.id, r3.log.id);

    // Deterministic lexicographic ordering test when L1.id < L2.id
    let mut lab_q2_id = 0i64;
    let mut lab_q2_rev_id = 0i64;
    conn.query_row(
        "SELECT q.id, qh.active_revision_id
         FROM questions AS q
         JOIN question_heads AS qh ON qh.question_id = q.id
         WHERE q.external_id = 'LAB-Q2'",
        [],
        |r| {
            lab_q2_id = r.get(0)?;
            lab_q2_rev_id = r.get(1)?;
            Ok(())
        },
    )
    .unwrap();
    let q2_card = ensure_qbank_srs_card(&conn, lab_q2_id, lab_q2_rev_id, t0).unwrap();
    conn.execute(
        "INSERT INTO srs_review_logs (
            id, card_id, idempotency_key, supersedes_log_id, attempt_id,
            rating, rating_source, state_before, state_after,
            stability_before, stability_after, difficulty_before, difficulty_after,
            elapsed_days, scheduled_days, review_epoch_ms, due_epoch_ms_after,
            active_focus_ms, scheduler_version, source_device_id, created_ms
         ) VALUES
            ('0001-l1', ?1, 'lex-1', NULL, NULL, 3, 'auto', 'new', 'review', 0.0, 3.173, 0.0, 5.2824, 0.0, 3, ?2, ?3, 3000, 'fsrs-5', NULL, ?2),
            ('9999-l2', ?1, 'lex-2', '0001-l1', NULL, 2, 'user_override', 'new', 'learning', 0.0, 1.18385, 0.0, 6.4883, 0.0, 1, ?2, ?4, 3000, 'fsrs-5', NULL, ?2)",
        params![q2_card.card_id, t_review, t_review + 3 * MS_PER_DAY, t_review + MS_PER_DAY],
    )
    .unwrap();
    let lex_l3 = override_srs_review(
        &mut conn,
        "0001-l1",
        SrsRating::Again,
        "lex-3",
        t_review + 5_000,
    )
    .unwrap();
    assert_eq!(lex_l3.log.supersedes_log_id.as_deref(), Some("9999-l2"));
    assert_eq!(lex_l3.log.state_before, SrsCardStateKind::New);
    assert_eq!(lex_l3.card.reps, 1);
    assert_eq!(lex_l3.card.lapses, 0);
    assert_eq!(lex_l3.card.state, SrsCardStateKind::Learning);

    let total_logs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM srs_review_logs WHERE card_id = ?1",
            [&card.card_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(total_logs, 3);

    let replay_entries = vec![
        ReplayLogEntry {
            id: r1.log.id.clone(),
            supersedes_log_id: r1.log.supersedes_log_id.clone(),
            rating: r1.log.rating,
            review_epoch_ms: r1.log.review_epoch_ms,
        },
        ReplayLogEntry {
            id: r2.log.id.clone(),
            supersedes_log_id: r2.log.supersedes_log_id.clone(),
            rating: r2.log.rating,
            review_epoch_ms: r2.log.review_epoch_ms,
        },
        ReplayLogEntry {
            id: r3.log.id.clone(),
            supersedes_log_id: r3.log.supersedes_log_id.clone(),
            rating: r3.log.rating,
            review_epoch_ms: r3.log.review_epoch_ms,
        },
    ];
    let replayed = FsrsEngine::default_v5().replay(t0, &replay_entries);
    assert_eq!(r3.card.state, replayed.state);
    assert!((r3.card.stability - replayed.stability).abs() < 1e-12);
    assert!((r3.card.difficulty - replayed.difficulty).abs() < 1e-12);
    assert_eq!(r3.card.scheduled_days, replayed.scheduled_days);
    assert_eq!(r3.card.due_epoch_ms, replayed.due_epoch_ms);
    assert_eq!(r3.card.reps, replayed.reps);
    assert_eq!(r3.card.lapses, replayed.lapses);

    // RatingAdvisor checks
    assert_eq!(
        advise_qbank_rating(RatingAdvisorInput {
            is_correct: true,
            is_unanswered: false,
            was_flagged: false,
            active_focus_ms: 800,
            stem_char_len: 120,
        })
        .rating,
        SrsRating::Good
    );
    assert_eq!(
        advise_qbank_rating(RatingAdvisorInput {
            is_correct: true,
            is_unanswered: false,
            was_flagged: false,
            active_focus_ms: 1_499,
            stem_char_len: 120,
        })
        .rating,
        SrsRating::Good
    );
    assert_eq!(
        advise_qbank_rating(RatingAdvisorInput {
            is_correct: true,
            is_unanswered: false,
            was_flagged: false,
            active_focus_ms: 2_500,
            stem_char_len: 120,
        })
        .rating,
        SrsRating::Easy
    );
    assert_eq!(
        advise_qbank_rating(RatingAdvisorInput {
            is_correct: false,
            is_unanswered: false,
            was_flagged: false,
            active_focus_ms: 5_000,
            stem_char_len: 120,
        })
        .rating,
        SrsRating::Again
    );
    assert_eq!(
        advise_qbank_rating(RatingAdvisorInput {
            is_correct: false,
            is_unanswered: true,
            was_flagged: false,
            active_focus_ms: 0,
            stem_char_len: 120,
        })
        .rating,
        SrsRating::Again
    );
    assert_eq!(
        advise_qbank_rating(RatingAdvisorInput {
            is_correct: true,
            is_unanswered: false,
            was_flagged: true,
            active_focus_ms: 2_500,
            stem_char_len: 120,
        })
        .rating,
        SrsRating::Hard
    );

    // QuestionFocusStopwatch checks
    let mut sw = QuestionFocusStopwatch::new();
    assert_eq!(sw.elapsed_ms(1_000), 0);
    sw.start(1_000);
    assert_eq!(sw.elapsed_ms(2_500), 1_500);
    sw.pause(3_000);
    assert_eq!(sw.elapsed_ms(90_000), 2_000);
    sw.start(100_000);
    assert_eq!(sw.elapsed_ms(600_000), MAX_ACTIVE_FOCUS_MS);
    sw.reset();
    assert_eq!(sw.elapsed_ms(600_000), 0);
}

#[test]
fn srs_review_is_idempotent_by_idempotency_key_and_respects_immutability_triggers() {
    let (_tmp, mut conn, _source_id, q1_id, q1_rev_id, _q1_ext_id) = setup_test_db_with_gmhs();
    let t0 = 1_750_000_000_000i64;
    let card = ensure_qbank_srs_card(&conn, q1_id, q1_rev_id, t0).unwrap();

    let input = RecordSrsReviewInput {
        card_id: card.card_id.clone(),
        rating: SrsRating::Good,
        rating_source: RatingSource::Manual,
        idempotency_key: "review-once-key".to_string(),
        attempt_id: None,
        active_focus_ms: Some(450_000),
        review_epoch_ms: t0 + 10_000,
    };

    let first = record_srs_review(&mut conn, input.clone()).unwrap();
    assert!(!first.idempotent_replay);
    assert_eq!(first.log.active_focus_ms, Some(MAX_ACTIVE_FOCUS_MS));

    let second = record_srs_review(&mut conn, input).unwrap();
    assert!(second.idempotent_replay);
    assert_eq!(second.log.id, first.log.id);
    assert_eq!(second.card, first.card);

    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM srs_review_logs WHERE card_id = ?1",
            [&card.card_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 1);

    // Immutability triggers block UPDATE and DELETE on srs_review_logs
    assert!(
        conn.execute(
            "UPDATE srs_review_logs SET rating = 1 WHERE id = ?1",
            [&first.log.id],
        )
        .is_err()
    );
    assert!(
        conn.execute(
            "DELETE FROM srs_review_logs WHERE id = ?1",
            [&first.log.id],
        )
        .is_err()
    );

    // Flashcard SRS card, preview, suspend, and queue counts
    conn.execute(
        "INSERT INTO flashcard_decks (id, name, is_default, created_ms, updated_ms)
         VALUES ('deck-default', 'Mặc định', 1, ?1, ?1)",
        [t0],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO flashcards (id, deck_id, card_type, front, back, created_ms, updated_ms)
         VALUES ('fc-1', 'deck-default', 'basic', 'MAC Sevoflurane', '2.0%', ?1, ?1)",
        [t0],
    )
    .unwrap();
    let fc_card = ensure_flashcard_srs_card(&conn, "fc-1", t0).unwrap();
    assert_eq!(fc_card.card_id, flashcard_card_id("fc-1"));
    assert_eq!(fc_card.card_kind, SrsCardKind::Flashcard);
    assert!(get_srs_card(&conn, &fc_card.card_id).unwrap().is_some());

    let previews = preview_srs_card_intervals(&conn, &fc_card.card_id, t0).unwrap();
    assert_eq!(previews.len(), 4);

    let counts = query_srs_queue_counts(&conn, t0).unwrap();
    assert_eq!(counts.qbank_due_count, 0);
    assert_eq!(counts.flashcard_due_count, 1);
    assert_eq!(counts.total_due_count, 1);

    let suspended = set_srs_card_suspended(&mut conn, &fc_card.card_id, true, t0 + 1_000).unwrap();
    assert!(suspended.is_suspended);
    let counts_after = query_srs_queue_counts(&conn, t0 + 1_000).unwrap();
    assert_eq!(counts_after.flashcard_due_count, 0);
    assert_eq!(counts_after.suspended_count, 1);
    assert_eq!(counts_after.flashcard_suspended_count, 1);

    // Suspending a QBank card increases suspended_count but NOT flashcard_suspended_count
    let qbank_card = ensure_qbank_srs_card(&conn, q1_id, q1_rev_id, t0 + 1_100).unwrap();
    set_srs_card_suspended(&mut conn, &qbank_card.card_id, true, t0 + 1_200).unwrap();
    let counts_mixed = query_srs_queue_counts(&conn, t0 + 1_200).unwrap();
    assert_eq!(counts_mixed.suspended_count, 2);
    assert_eq!(counts_mixed.flashcard_suspended_count, 1);

    // Soft-deleted flashcard must be rejected by ensure_flashcard_srs_card
    conn.execute(
        "INSERT INTO flashcards (id, deck_id, card_type, front, back, created_ms, updated_ms, deleted_at_ms)
         VALUES ('fc-deleted', 'deck-default', 'basic', 'Deleted', 'Card', ?1, ?1, ?1)",
        [t0],
    )
    .unwrap();
    assert!(ensure_flashcard_srs_card(&conn, "fc-deleted", t0).is_err());
}

#[test]
fn same_millisecond_reviews_match_deterministic_fsrs5_replay() {
    let (_tmp, mut conn, _source_id, _q1_id, _q1_rev_id, _q1_ext_id) = setup_test_db_with_gmhs();
    let t0 = 1_750_000_000_000i64;
    let t_same = t0 + 5_000;
    let engine = FsrsEngine::default_v5();

    conn.execute(
        "INSERT INTO flashcard_decks (id, name, is_default, created_ms, updated_ms)
         VALUES ('deck-default', 'Mặc định', 1, ?1, ?1)",
        [t0],
    )
    .unwrap();

    // Exercise multiple cards so both UUID lexicographical orderings (R2.id < R1.id and R1.id < R2.id) occur.
    for i in 0..16 {
        let fc_id = format!("fc-same-ms-{i}");
        conn.execute(
            "INSERT INTO flashcards (id, deck_id, card_type, front, back, created_ms, updated_ms)
             VALUES (?1, 'deck-default', 'basic', 'Same ms front', 'Same ms back', ?2, ?2)",
            params![fc_id, t0],
        )
        .unwrap();
        let card = ensure_flashcard_srs_card(&conn, &fc_id, t0).unwrap();

        let r1 = record_srs_review(
            &mut conn,
            RecordSrsReviewInput {
                card_id: card.card_id.clone(),
                rating: SrsRating::Good,
                rating_source: RatingSource::Manual,
                idempotency_key: format!("same-ms-{i}-1"),
                attempt_id: None,
                active_focus_ms: Some(2_000),
                review_epoch_ms: t_same,
            },
        )
        .unwrap();
        let r2 = record_srs_review(
            &mut conn,
            RecordSrsReviewInput {
                card_id: card.card_id.clone(),
                rating: SrsRating::Again,
                rating_source: RatingSource::Manual,
                idempotency_key: format!("same-ms-{i}-2"),
                attempt_id: None,
                active_focus_ms: Some(2_000),
                review_epoch_ms: t_same,
            },
        )
        .unwrap();

        let entries = vec![
            ReplayLogEntry {
                id: r1.log.id.clone(),
                supersedes_log_id: r1.log.supersedes_log_id.clone(),
                rating: r1.log.rating,
                review_epoch_ms: r1.log.review_epoch_ms,
            },
            ReplayLogEntry {
                id: r2.log.id.clone(),
                supersedes_log_id: r2.log.supersedes_log_id.clone(),
                rating: r2.log.rating,
                review_epoch_ms: r2.log.review_epoch_ms,
            },
        ];
        let replayed = engine.replay(t0, &entries);
        assert_eq!(r2.card.state, replayed.state);
        assert!((r2.card.stability - replayed.stability).abs() < 1e-12);
        assert!((r2.card.difficulty - replayed.difficulty).abs() < 1e-12);
        assert_eq!(r2.card.scheduled_days, replayed.scheduled_days);
        assert_eq!(r2.card.due_epoch_ms, replayed.due_epoch_ms);
        assert_eq!(r2.card.reps, replayed.reps);
        assert_eq!(r2.card.lapses, replayed.lapses);
    }
}

#[test]
fn fsrs5_step_sanitizes_non_finite_state_weights_and_retention() {
    let t0 = 1_750_000_000_000i64;
    let ratings = [
        SrsRating::Again,
        SrsRating::Hard,
        SrsRating::Good,
        SrsRating::Easy,
    ];

    let corrupted_states = [
        FsrsState {
            state: SrsCardStateKind::Review,
            stability: f64::NAN,
            difficulty: f64::NAN,
            elapsed_days: 0.0,
            scheduled_days: 3,
            due_epoch_ms: t0,
            last_review_epoch_ms: Some(t0 - MS_PER_DAY),
            reps: 1,
            lapses: 0,
        },
        FsrsState {
            state: SrsCardStateKind::Review,
            stability: f64::INFINITY,
            difficulty: f64::INFINITY,
            elapsed_days: 0.0,
            scheduled_days: 3,
            due_epoch_ms: t0,
            last_review_epoch_ms: Some(t0 - MS_PER_DAY),
            reps: 1,
            lapses: 0,
        },
        FsrsState {
            state: SrsCardStateKind::Learning,
            stability: 5.0,
            difficulty: f64::NEG_INFINITY,
            elapsed_days: 0.0,
            scheduled_days: 1,
            due_epoch_ms: t0,
            last_review_epoch_ms: Some(t0 - 1_000),
            reps: 1,
            lapses: 0,
        },
        FsrsState {
            state: SrsCardStateKind::Review,
            stability: f64::MAX,
            difficulty: f64::NAN,
            elapsed_days: 0.0,
            scheduled_days: 10,
            due_epoch_ms: t0,
            last_review_epoch_ms: Some(t0 - 5 * MS_PER_DAY),
            reps: 3,
            lapses: 0,
        },
    ];

    let mut bad_engine = FsrsEngine::default_v5();
    bad_engine.desired_retention = f64::NAN;
    for idx in [0, 4, 5, 6, 7, 8, 11, 15, 16, 17, 18] {
        bad_engine.weights[idx] = if idx % 2 == 0 {
            f64::NAN
        } else {
            f64::INFINITY
        };
    }
    bad_engine.weights[1] = f64::NEG_INFINITY;

    let engines = [FsrsEngine::default_v5(), bad_engine];
    for engine in &engines {
        for state in &corrupted_states {
            for &rating in &ratings {
                let outcome = engine.step(state, rating, t0);
                assert!(
                    outcome.after.stability.is_finite() && outcome.after.stability > 0.0,
                    "stability must be finite positive, got {}",
                    outcome.after.stability
                );
                assert!(
                    outcome.after.difficulty.is_finite()
                        && (0.0..=10.0).contains(&outcome.after.difficulty),
                    "difficulty must be finite in [0, 10], got {}",
                    outcome.after.difficulty
                );
                assert!(outcome.scheduled_days >= 0);
            }
        }
    }
}

#[test]
fn recompute_srs_card_from_logs_in_tx_matches_full_replay() {
    let (_tmp, mut conn, _source_id, q1_id, q1_rev_id, _q1_ext_id) = setup_test_db_with_gmhs();
    let t0 = 1_750_000_000_000i64;
    let card = ensure_qbank_srs_card(&conn, q1_id, q1_rev_id, t0).unwrap();

    record_srs_review(
        &mut conn,
        RecordSrsReviewInput {
            card_id: card.card_id.clone(),
            rating: SrsRating::Good,
            rating_source: RatingSource::Manual,
            idempotency_key: "recompute-1".into(),
            attempt_id: None,
            active_focus_ms: Some(3_000),
            review_epoch_ms: t0 + 10_000,
        },
    )
    .unwrap();
    let second = record_srs_review(
        &mut conn,
        RecordSrsReviewInput {
            card_id: card.card_id.clone(),
            rating: SrsRating::Easy,
            rating_source: RatingSource::Manual,
            idempotency_key: "recompute-2".into(),
            attempt_id: None,
            active_focus_ms: Some(3_000),
            review_epoch_ms: t0 + 86_400_000,
        },
    )
    .unwrap();

    conn.execute(
        "UPDATE srs_cards SET reps = 99, stability = 0.01, state = 'new' WHERE card_id = ?1",
        [&card.card_id],
    )
    .unwrap();

    let tx = conn.transaction().unwrap();
    let recomputed = recompute_srs_card_from_logs_in_tx(&tx, &card.card_id, t0 + 90_000_000).unwrap();
    tx.commit().unwrap();

    assert_eq!(recomputed.state, second.card.state);
    assert_eq!(recomputed.reps, second.card.reps);
    assert!((recomputed.stability - second.card.stability).abs() < 1e-12);
    assert_eq!(recomputed.due_epoch_ms, second.card.due_epoch_ms);
}

#[test]
fn query_srs_queue_counts_excludes_osce_cards_and_deleted_decks() {
    let (_tmp, conn, _source_id, _q1_id, _q1_rev_id, _q1_ext_id) = setup_test_db_with_gmhs();
    let t0 = 1_750_000_000_000i64;

    conn.execute(
        "INSERT INTO flashcard_decks (id, name, is_default, created_ms, updated_ms)
         VALUES ('deck-default', 'Mặc định', 1, ?1, ?1)",
        [t0],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO flashcard_decks (id, name, is_default, created_ms, updated_ms, deleted_at_ms)
         VALUES ('deck-deleted', 'Đã xóa', 0, ?1, ?1, ?1)",
        [t0],
    )
    .unwrap();

    // 1 active regular flashcard
    conn.execute(
        "INSERT INTO flashcards (id, deck_id, card_type, front, back, source_ref_json, created_ms, updated_ms)
         VALUES ('fc-regular', 'deck-default', 'basic', 'Regular', 'Back', '{}', ?1, ?1)",
        [t0],
    )
    .unwrap();
    ensure_flashcard_srs_card(&conn, "fc-regular", t0).unwrap();

    // 1 OSCE flashcard (must NOT be counted as regular flashcard)
    conn.execute(
        "INSERT INTO flashcards (id, deck_id, card_type, front, back, source_ref_json, created_ms, updated_ms)
         VALUES ('fc-osce', 'deck-default', 'basic', 'OSCE Station', 'Back', '{\"osce\":{\"version\":1,\"itemId\":\"item-1\",\"revisionId\":\"rev-1\"}}', ?1, ?1)",
        [t0],
    )
    .unwrap();
    ensure_flashcard_srs_card(&conn, "fc-osce", t0).unwrap();

    // 1 flashcard in a soft-deleted deck (must NOT be counted)
    conn.execute(
        "INSERT INTO flashcards (id, deck_id, card_type, front, back, source_ref_json, created_ms, updated_ms)
         VALUES ('fc-in-deleted-deck', 'deck-deleted', 'basic', 'Orphan', 'Back', '{}', ?1, ?1)",
        [t0],
    )
    .unwrap();
    ensure_flashcard_srs_card(&conn, "fc-in-deleted-deck", t0).unwrap();

    let counts = query_srs_queue_counts(&conn, t0).unwrap();
    assert_eq!(counts.flashcard_due_count, 1);
    assert_eq!(counts.flashcard_total_count, 1);
    assert_eq!(counts.total_due_count, 1);
    assert_eq!(counts.suspended_count, 0);
    assert_eq!(counts.flashcard_suspended_count, 0);
}
