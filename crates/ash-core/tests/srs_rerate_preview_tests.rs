//! ASH-UX-004 / RM-04: FSRS-5 rating labels must tell the truth.
//!
//! For each starting card state (new, learning, review, relearning) and each auto rating, the
//! preview shown on a rating button *before* tapping it must equal the schedule persisted *after*
//! tapping it (`due − review`), across auto, override, repeated same-level override and 3 → 4
//! chains. The scheduler itself is unchanged: persisted rows must equal an independent
//! `FsrsEngine::step` over the same history, timestamp and rating.

mod common;

use ash_core::db::open_database;
use ash_core::qbank::importer::import_gmhs_zip;
use ash_core::srs::{
    FsrsEngine, FsrsState, RatingIntervalPreview, RatingSource, RecordSrsReviewInput,
    SrsCardStateKind, SrsRating, ensure_qbank_srs_card, get_srs_card, override_srs_review,
    preview_srs_rerate_intervals, record_srs_review,
};
use ash_core::svg::AshSvgRenderer;
use ash_storage::resolve_windows_data_root;
use common::gmhs_fixture::GmhsSyntheticFixture;
use rusqlite::Connection;
use tempfile::tempdir;

const MS_PER_DAY: i64 = 86_400_000;
const T0: i64 = 1_750_000_000_000;
const RATINGS: [SrsRating; 4] = [
    SrsRating::Again,
    SrsRating::Hard,
    SrsRating::Good,
    SrsRating::Easy,
];

fn setup_card() -> (tempfile::TempDir, Connection, String) {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let zip_path = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_path);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_path, 1_893_456_000_000).unwrap();
    let (q_id, rev_id): (i64, i64) = conn
        .query_row(
            "SELECT q.id, qh.active_revision_id
             FROM questions AS q
             JOIN question_heads AS qh ON qh.question_id = q.id
             WHERE q.external_id = 'LAB-Q1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    let card = ensure_qbank_srs_card(&conn, q_id, rev_id, T0).unwrap();
    (tmp, conn, card.card_id)
}

fn record(conn: &mut Connection, card_id: &str, rating: SrsRating, at: i64, key: &str) -> i64 {
    record_srs_review(
        conn,
        RecordSrsReviewInput {
            card_id: card_id.to_string(),
            rating,
            rating_source: RatingSource::Auto,
            idempotency_key: key.to_string(),
            attempt_id: None,
            active_focus_ms: Some(20_000),
            review_epoch_ms: at,
        },
    )
    .unwrap()
    .card
    .due_epoch_ms
}

/// Brings the card to `target` with a deterministic history; returns (review time, history).
fn prepare(
    conn: &mut Connection,
    card_id: &str,
    target: SrsCardStateKind,
) -> (i64, Vec<(SrsRating, i64)>) {
    let mut history = Vec::new();
    let mut at = T0 + 30_000;
    let mut push = |conn: &mut Connection, rating: SrsRating, at: i64, n: usize| {
        history.push((rating, at));
        record(conn, card_id, rating, at, &format!("prep-{n}"))
    };
    match target {
        SrsCardStateKind::New => {}
        SrsCardStateKind::Learning => {
            push(conn, SrsRating::Again, at, 0);
            at += MS_PER_DAY;
        }
        SrsCardStateKind::Review => {
            let due = push(conn, SrsRating::Good, at, 0);
            let due = push(conn, SrsRating::Good, due, 1);
            at = due;
        }
        SrsCardStateKind::Relearning => {
            let due = push(conn, SrsRating::Good, at, 0);
            let due = push(conn, SrsRating::Again, due, 1);
            at = due;
        }
    }
    let card = get_srs_card(conn, card_id).unwrap().unwrap();
    assert_eq!(card.state, target, "fixture must reach {target:?}");
    (at, history)
}

/// Independent reference: replay `history` through the pure engine, then step at `at`.
fn reference_step(history: &[(SrsRating, i64)], rating: SrsRating, at: i64) -> (i64, i64) {
    let engine = FsrsEngine::default_v5();
    let mut state = FsrsState::new(T0);
    for (r, t) in history {
        state = engine.step(&state, *r, *t).after;
    }
    let out = engine.step(&state, rating, at);
    (out.scheduled_days, out.due_epoch_ms)
}

fn assert_preview_matches(
    previews: &[RatingIntervalPreview; 4],
    rating: SrsRating,
    stored_scheduled: i64,
    stored_due: i64,
    review_at: i64,
    ctx: &str,
) {
    let p = &previews[(rating.as_i32() - 1) as usize];
    assert_eq!(p.rating, rating.as_i32(), "{ctx}: preview order");
    assert_eq!(p.scheduled_days, stored_scheduled, "{ctx}: scheduled_days");
    assert_eq!(p.due_epoch_ms, stored_due, "{ctx}: due_epoch_ms");
    if stored_scheduled > 0 {
        assert_eq!(
            stored_due - review_at,
            stored_scheduled * MS_PER_DAY,
            "{ctx}: due − review"
        );
    }
}

#[test]
fn rating_labels_match_persisted_schedule_for_every_state_and_rating() {
    let states = [
        SrsCardStateKind::New,
        SrsCardStateKind::Learning,
        SrsCardStateKind::Review,
        SrsCardStateKind::Relearning,
    ];
    let mut table = Vec::new();
    for state in states {
        for auto in RATINGS {
            let (_tmp, mut conn, card_id) = setup_card();
            let (at, history) = prepare(&mut conn, &card_id, state);
            let ctx = format!("{state:?} auto={auto:?}");

            // Auto rating persisted on submit.
            let auto_out = record_srs_review(
                &mut conn,
                RecordSrsReviewInput {
                    card_id: card_id.clone(),
                    rating: auto,
                    rating_source: RatingSource::Auto,
                    idempotency_key: "current-auto".to_string(),
                    attempt_id: None,
                    active_focus_ms: Some(20_000),
                    review_epoch_ms: at,
                },
            )
            .unwrap();
            let shown = auto_out.interval_previews.clone();
            let (ref_days, ref_due) = reference_step(&history, auto, at);
            assert_eq!(auto_out.log.scheduled_days, ref_days, "{ctx}: scheduler unchanged");
            assert_eq!(auto_out.log.due_epoch_ms_after, ref_due, "{ctx}: scheduler unchanged");
            assert_preview_matches(
                &shown,
                auto,
                auto_out.log.scheduled_days,
                auto_out.log.due_epoch_ms_after,
                at,
                &format!("{ctx} auto"),
            );
            assert_eq!(auto_out.card.due_epoch_ms, auto_out.log.due_epoch_ms_after);
            assert!(auto_out.interval_previews_exact, "{ctx}: latest review is exact");
            assert_eq!(
                preview_srs_rerate_intervals(&conn, &auto_out.log.id)
                    .unwrap()
                    .interval_previews,
                shown,
                "{ctx}: read-only preview equals outcome preview"
            );

            // Every override (incl. 3 → 4 and repeating the same level) lands on the label shown.
            let sequence = [
                SrsRating::Good,
                SrsRating::Easy,
                SrsRating::Easy,
                SrsRating::Again,
                SrsRating::Hard,
            ];
            let mut target = auto_out.log.id.clone();
            for (i, rating) in sequence.into_iter().enumerate() {
                let o = override_srs_review(
                    &mut conn,
                    &target,
                    rating,
                    &format!("ovr-{i}"),
                    at + 1_000 * (i as i64 + 1),
                )
                .unwrap();
                let octx = format!("{ctx} override#{i}={rating:?}");
                let (ref_days, ref_due) = reference_step(&history, rating, at);
                assert_eq!(o.log.review_epoch_ms, at, "{octx}: keeps review time");
                assert_eq!(o.log.scheduled_days, ref_days, "{octx}: scheduler unchanged");
                assert_eq!(o.log.due_epoch_ms_after, ref_due, "{octx}: scheduler unchanged");
                assert_preview_matches(
                    &shown,
                    rating,
                    o.log.scheduled_days,
                    o.log.due_epoch_ms_after,
                    at,
                    &octx,
                );
                assert_eq!(o.card.due_epoch_ms, o.log.due_epoch_ms_after, "{octx}: card due");
                assert_eq!(o.interval_previews, shown, "{octx}: labels must not drift");
                assert!(o.interval_previews_exact, "{octx}: still exact");
                target = o.log.id.clone();
            }
            table.push(format!(
                "{state:?}/{auto:?}: {}",
                shown
                    .iter()
                    .map(|p| format!("{}={}d", p.rating, p.scheduled_days))
                    .collect::<Vec<_>>()
                    .join(" ")
            ));
        }
    }
    // Printed with `--nocapture` as evidence table for RM-04.
    for row in &table {
        println!("RM-04 {row}");
    }
    assert_eq!(table.len(), 16);
}

#[test]
fn idempotent_replays_return_rerate_previews() {
    let (_tmp, mut conn, card_id) = setup_card();
    let (at, _) = prepare(&mut conn, &card_id, SrsCardStateKind::Review);
    let input = RecordSrsReviewInput {
        card_id: card_id.clone(),
        rating: SrsRating::Good,
        rating_source: RatingSource::Auto,
        idempotency_key: "idem-current".to_string(),
        attempt_id: None,
        active_focus_ms: None,
        review_epoch_ms: at,
    };
    let first = record_srs_review(&mut conn, input.clone()).unwrap();
    let replay = record_srs_review(&mut conn, input).unwrap();
    assert!(replay.idempotent_replay);
    assert_eq!(replay.interval_previews, first.interval_previews);

    let o1 = override_srs_review(&mut conn, &first.log.id, SrsRating::Easy, "ovr", at + 5).unwrap();
    let o1_replay =
        override_srs_review(&mut conn, &first.log.id, SrsRating::Easy, "ovr", at + 9).unwrap();
    assert!(o1_replay.idempotent_replay);
    assert_eq!(o1_replay.interval_previews, first.interval_previews);
    assert_eq!(o1.interval_previews, first.interval_previews);
}

#[test]
fn rerate_preview_rejects_unknown_log() {
    let (_tmp, conn, _card_id) = setup_card();
    assert!(preview_srs_rerate_intervals(&conn, "missing").is_err());
    assert!(preview_srs_rerate_intervals(&conn, "  ").is_err());
}

/// Reviewer finding 1: an older attempt re-opened after a later review must not present its
/// previews as the card's next schedule.
#[test]
fn older_review_superseded_by_a_later_review_is_not_exact() {
    let (_tmp, mut conn, card_id) = setup_card();
    let t_a = T0 + 30_000;
    let a = record_srs_review(
        &mut conn,
        RecordSrsReviewInput {
            card_id: card_id.clone(),
            rating: SrsRating::Good,
            rating_source: RatingSource::Auto,
            idempotency_key: "a".to_string(),
            attempt_id: None,
            active_focus_ms: None,
            review_epoch_ms: t_a,
        },
    )
    .unwrap();
    assert!(a.interval_previews_exact);
    record(&mut conn, &card_id, SrsRating::Again, a.card.due_epoch_ms, "b");

    let reopened = preview_srs_rerate_intervals(&conn, &a.log.id).unwrap();
    assert!(!reopened.is_exact, "A is no longer the latest review");
    let o = override_srs_review(&mut conn, &a.log.id, SrsRating::Easy, "a-ovr", t_a + 99).unwrap();
    assert!(!o.interval_previews_exact);
    // The A log itself still stores exactly what its preview said.
    assert_eq!(o.log.due_epoch_ms_after, reopened.interval_previews[3].due_epoch_ms);
    // …but the card's next schedule is driven by the later review B.
    assert_ne!(o.card.due_epoch_ms, o.log.due_epoch_ms_after);
}

/// Reviewer finding 2: two active reviews with an identical timestamp make the override replay
/// depend on a random id, so previews are flagged as not exact.
#[test]
fn identical_review_timestamp_is_not_exact() {
    let (_tmp, mut conn, card_id) = setup_card();
    let t = T0 + 30_000;
    let mut ids = Vec::new();
    for key in ["tie-1", "tie-2"] {
        let out = record_srs_review(
            &mut conn,
            RecordSrsReviewInput {
                card_id: card_id.clone(),
                rating: SrsRating::Easy,
                rating_source: RatingSource::Auto,
                idempotency_key: key.to_string(),
                attempt_id: None,
                active_focus_ms: None,
                review_epoch_ms: t,
            },
        )
        .unwrap();
        ids.push(out.log.id);
    }
    for id in &ids {
        assert!(!preview_srs_rerate_intervals(&conn, id).unwrap().is_exact);
    }
}
/// Reviewer round 2: after an older review A is overridden, the card is replayed and the later
/// review B's immutable log keeps its old schedule. The truthful confirmation for B is the card's
/// replayed schedule, and B's label for its own rating must equal that schedule.
#[test]
fn latest_review_labels_follow_card_replay_after_older_override() {
    let (_tmp, mut conn, card_id) = setup_card();
    let t_a = T0 + 30_000;
    let a_out = record_srs_review(
        &mut conn,
        RecordSrsReviewInput {
            card_id: card_id.clone(),
            rating: SrsRating::Good,
            rating_source: RatingSource::Auto,
            idempotency_key: "a".to_string(),
            attempt_id: None,
            active_focus_ms: None,
            review_epoch_ms: t_a,
        },
    )
    .unwrap();
    let t_b = t_a + 6 * 60 * 60 * 1000; // same day as A
    let b_out = record_srs_review(
        &mut conn,
        RecordSrsReviewInput {
            card_id: card_id.clone(),
            rating: SrsRating::Good,
            rating_source: RatingSource::Auto,
            idempotency_key: "b".to_string(),
            attempt_id: None,
            active_focus_ms: None,
            review_epoch_ms: t_b,
        },
    )
    .unwrap();
    override_srs_review(&mut conn, &a_out.log.id, SrsRating::Easy, "a-ovr", t_b + 1).unwrap();

    let card = get_srs_card(&conn, &card_id).unwrap().unwrap();
    let b_now = preview_srs_rerate_intervals(&conn, &b_out.log.id).unwrap();
    assert!(b_now.is_exact, "B is still the latest review");
    // B's label for its saved rating (Good) equals the card's real, replayed schedule …
    assert_eq!(b_now.interval_previews[2].due_epoch_ms, card.due_epoch_ms);
    assert_eq!(b_now.interval_previews[2].scheduled_days, card.scheduled_days);
    // … which may differ from B's immutable historical log row.
    let b_log_due: i64 = conn
        .query_row(
            "SELECT due_epoch_ms_after FROM srs_review_logs WHERE id = ?1",
            [&b_out.log.id],
            |row| row.get(0),
        )
        .unwrap();
    println!("RM-04 A->B->override A: B log due={b_log_due} card due={}", card.due_epoch_ms);
}