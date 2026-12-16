mod common;

use std::collections::BTreeMap;

use ash_core::analytics::query_dashboard_snapshot;
use ash_core::db::open_database;
use ash_core::flashcards::{
    CreateFlashcardInput, FlashcardCardType, create_deck, create_flashcard, ensure_default_deck,
    review_flashcard,
};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::qbank::importer::import_gmhs_zip;
use ash_core::qbank::session::{
    CreateStudySessionInput, QuestionPoolFilter, StudyMode, create_study_session,
    finish_or_abandon_session, get_study_session_state, submit_tutor_item,
    update_session_item_draft,
};
use ash_core::srs::SrsRating;
use ash_core::svg::AshSvgRenderer;
use ash_core::time::MS_PER_DAY;
use ash_storage::resolve_windows_data_root;
use common::gmhs_fixture::GmhsSyntheticFixture;
use rusqlite::{Connection, TransactionBehavior, params};
use tempfile::tempdir;

fn find_correct_option_ordinal(conn: &Connection, revision_id: i64) -> i32 {
    conn.query_row(
        "SELECT ordinal FROM answer_options WHERE revision_id = ?1 AND is_correct = 1",
        [revision_id],
        |r| r.get(0),
    )
    .unwrap()
}

fn find_wrong_option_ordinal(conn: &Connection, revision_id: i64) -> i32 {
    conn.query_row(
        "SELECT ordinal FROM answer_options WHERE revision_id = ?1 AND is_correct = 0 LIMIT 1",
        [revision_id],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn empty_database_snapshot_has_zero_counts_and_no_fabricated_percentages() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let now_ms = 1_796_900_000_000i64;

    let snap = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(snap.tz_offset_minutes, 420);
    assert_eq!(snap.queue.qbank_due_count, 0);
    assert_eq!(snap.queue.flashcard_due_count, 0);
    assert_eq!(snap.queue.total_due_count, 0);
    assert!(snap.resumable_sessions.is_empty());
    assert!(snap.recent_book.is_none());

    assert_eq!(snap.tutor_accuracy.correct, 0);
    assert_eq!(snap.tutor_accuracy.total, 0);
    assert_eq!(snap.tutor_accuracy.percent, None);
    assert_eq!(snap.tutor_accuracy.delta_percent, None);

    assert_eq!(snap.exam_score.correct, 0);
    assert_eq!(snap.exam_score.total, 0);
    assert_eq!(snap.exam_score.percent, None);
    assert_eq!(snap.exam_score.delta_percent, None);

    assert_eq!(snap.fsrs_retention_30d.total, 0);
    assert_eq!(snap.fsrs_retention_30d.percent, None);
    assert_eq!(snap.fsrs_retention_30d.delta_percent, None);

    assert_eq!(snap.mastery.total_active, 0);
    assert_eq!(snap.mastery.mastered, 0);
    assert_eq!(snap.mastery.learning, 0);
    assert_eq!(snap.mastery.needs_review, 0);
    assert_eq!(snap.mastery.unseen, 0);
    assert!(snap.modules.is_empty());

    assert_eq!(snap.trend_30d.len(), 30);
    assert!(snap.trend_30d.iter().all(|p| p.activity_total == 0 && p.accuracy_percent.is_none()));

    assert_eq!(snap.heatmap_26w.len(), 182);
    assert!(snap.heatmap_26w.iter().all(|c| c.total_activity == 0 && c.intensity_level == 0));

    assert_eq!(snap.current_streak_days, 0);
    assert_eq!(snap.longest_streak_days, 0);
    assert_eq!(snap.forecast_7d.len(), 7);
    assert!(snap.forecast_7d[0].is_today);
    assert_eq!(snap.forecast_overdue_count, 0);
}

#[test]
fn dashboard_computes_mastery_v1_separated_tutor_exam_modules_forecast_and_tz_boundaries() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    // Base time: 2026-12-10T10:00:00Z -> 17:00 in UTC+7
    let t0 = 1_796_896_800_000i64;
    let zip_v1 = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_v1);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_v1, t0 - 10 * MS_PER_DAY).unwrap();

    let knowledge = KnowledgeIndex::rebuild_from_db(&conn).unwrap();

    // Insert a book + reading position
    conn.execute(
        "INSERT INTO library_books (
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, last_opened_ms, created_ms, updated_ms
         ) VALUES (
            '11111111-1111-4111-8111-111111111111', 'Miller Anesthesia', 'Gropper', '[]', 0,
            'library/books/11111111-1111-4111-8111-111111111111.pdf', ?1, 200, ?2, ?2, ?2
         )",
        params!["a".repeat(64), t0 - 1_000],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO reading_positions (book_id, page_index, scroll_offset_permille, zoom_permille, updated_ms)
         VALUES ('11111111-1111-4111-8111-111111111111', 42, 300, 1200, ?1)",
        [t0 - 500],
    )
    .unwrap();

    // Create default deck + 1 flashcard due today and review another flashcard
    ensure_default_deck(&conn, t0 - 5 * MS_PER_DAY).unwrap();
    let _deck2 = create_deck(&mut conn, "Airway", None, Some("teal"), t0 - 5 * MS_PER_DAY).unwrap();
    let fc_due = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Cloze,
            front: String::new(),
            back: String::new(),
            cloze_template: Some("Propofol liều {{c1::1.5-2.5 mg/kg}} IV".into()),
            extra_note: None,
            image_refs: vec![],
            source_kind: Default::default(),
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        t0 - 3 * MS_PER_DAY,
    )
    .unwrap();
    // Review fc_due Yesterday -> wait, let's make fc_due due immediately by leaving it unreviewed,
    // and create a second flashcard reviewed today with Easy (pushes due > 0 days).
    let fc_reviewed = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "MAC Sevoflurane".into(),
            back: "2.0%".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: Default::default(),
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        t0 - 3 * MS_PER_DAY,
    )
    .unwrap();
    review_flashcard(
        &mut conn,
        &fc_reviewed.id,
        SrsRating::Good,
        "dash-fc-rev-1",
        Some(4_000),
        t0 - 2 * MS_PER_DAY,
    )
    .unwrap();

    // Tutor session 1 (yesterday, t0 - 1 day): answer LAB-Q1 & LAB-Q2 correctly
    let tutor1 = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Tutor 1".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            difficulties: vec![],
            question_limit: Some(2),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0 - MS_PER_DAY,
    )
    .unwrap();
    let tutor1_item1 = get_study_session_state(&mut conn, &tutor1.session.id, Some(1), &knowledge, t0 - MS_PER_DAY + 1_000).unwrap();
    let q1_ok = find_correct_option_ordinal(&conn, tutor1_item1.active_item.question_revision_id);
    submit_tutor_item(&mut conn, &tutor1.session.id, 1, q1_ok, 5_000, &knowledge, t0 - MS_PER_DAY + 10_000).unwrap();

    let tutor1_item2 = get_study_session_state(&mut conn, &tutor1.session.id, Some(2), &knowledge, t0 - MS_PER_DAY + 11_000).unwrap();
    let q2_ok = find_correct_option_ordinal(&conn, tutor1_item2.active_item.question_revision_id);
    submit_tutor_item(&mut conn, &tutor1.session.id, 2, q2_ok, 5_000, &knowledge, t0 - MS_PER_DAY + 20_000).unwrap();

    // Tutor session 2 (today, t0): answer Q1 correctly again (Mastered = 2 consecutive!), Q2 wrong (NeedsReview), Q3 right (Learning)
    let tutor2 = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Tutor 2".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            difficulties: vec![],
            question_limit: Some(3),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0,
    )
    .unwrap();
    let t2_i1 = get_study_session_state(&mut conn, &tutor2.session.id, Some(1), &knowledge, t0 + 500).unwrap();
    let t2_q1_ok = find_correct_option_ordinal(&conn, t2_i1.active_item.question_revision_id);
    submit_tutor_item(&mut conn, &tutor2.session.id, 1, t2_q1_ok, 4_000, &knowledge, t0 + 1_000).unwrap();

    let t2_i2 = get_study_session_state(&mut conn, &tutor2.session.id, Some(2), &knowledge, t0 + 1_500).unwrap();
    let q2_bad = find_wrong_option_ordinal(&conn, t2_i2.active_item.question_revision_id);
    submit_tutor_item(&mut conn, &tutor2.session.id, 2, q2_bad, 4_000, &knowledge, t0 + 2_000).unwrap();

    let t2_i3 = get_study_session_state(&mut conn, &tutor2.session.id, Some(3), &knowledge, t0 + 2_500).unwrap();
    let q3_ok = find_correct_option_ordinal(&conn, t2_i3.active_item.question_revision_id);
    submit_tutor_item(&mut conn, &tutor2.session.id, 3, q3_ok, 4_000, &knowledge, t0 + 3_000).unwrap();
    // So far Tutor: 5 attempts (4 correct, 1 wrong -> 80%).
    // Mastery on 5 questions: Q1 Mastered, Q2 NeedsReview, Q3 Learning, Q4 Unseen, Q5 Unseen.

    // Exam session: limit 2 questions, answer 1 right, leave 1 blank -> 50% Exam score!
    // NOTE: Answering Q4 right in Exam also makes Q4 Learning; leaving Q5 blank makes Q5 NeedsReview!
    let exam = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: Some("Exam 1".into()),
            pool: QuestionPoolFilter::Unanswered,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            difficulties: vec![],
            question_limit: Some(2),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: Some(600),
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0 + 10_000,
    )
    .unwrap();
    let exam_q4_ok = find_correct_option_ordinal(&conn, exam.active_item.question_revision_id);
    update_session_item_draft(&mut conn, &exam.session.id, 1, Some(exam_q4_ok), Some(false), t0 + 11_000).unwrap();
    let mut focus_map = BTreeMap::new();
    focus_map.insert(1, 6_000);
    finish_or_abandon_session(&mut conn, &exam.session.id, false, &focus_map, &knowledge, t0 + 12_000).unwrap();

    // Also create a paused Tutor session so resumable_sessions is non-empty
    let _resumable = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Tutor Dang Lam".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            difficulties: vec![],
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0 + 20_000,
    )
    .unwrap();

    let snap = query_dashboard_snapshot(&mut conn, t0 + 30_000, 420).unwrap();

    // Separated accuracy
    assert_eq!(snap.tutor_accuracy.correct, 4);
    assert_eq!(snap.tutor_accuracy.total, 5);
    assert!((snap.tutor_accuracy.percent.unwrap() - 80.0).abs() < 0.01);

    assert_eq!(snap.exam_score.correct, 1);
    assert_eq!(snap.exam_score.total, 2);
    assert!((snap.exam_score.percent.unwrap() - 50.0).abs() < 0.01);

    // Mastery partition invariant: Q1 Mastered (1), Q2 NeedsReview (1), Q3 Learning (1), Q4 Learning (1), Q5 Unanswered->NeedsReview (1)
    assert_eq!(snap.mastery.total_active, 5);
    assert_eq!(
        snap.mastery.mastered + snap.mastery.learning + snap.mastery.needs_review + snap.mastery.unseen,
        snap.mastery.total_active
    );
    assert_eq!(snap.mastery.mastered, 1);
    assert_eq!(snap.mastery.learning, 2);
    assert_eq!(snap.mastery.needs_review, 2);
    assert_eq!(snap.mastery.unseen, 0);

    // Modules matrix matches active question distribution
    assert_eq!(snap.modules.len(), 2);
    let sum_mod_total: i64 = snap.modules.iter().map(|m| m.total_questions).sum();
    assert_eq!(sum_mod_total, 5);

    // Resumable session + recent book
    assert_eq!(snap.resumable_sessions.len(), 1);
    assert_eq!(snap.resumable_sessions[0].title, "Tutor Dang Lam");
    let recent_book = snap.recent_book.expect("recent book present");
    assert_eq!(recent_book.title, "Miller Anesthesia");
    assert_eq!(recent_book.page_index, 42);

    // Queue counts include fc_due
    assert_eq!(snap.queue.flashcard_due_count, 1);
    assert_eq!(snap.forecast_7d[0].flashcard_due, 1);
    assert_eq!(snap.forecast_overdue_count, 1); // fc_due was created 3 days ago with due = created_ms

    // Streak: activity two days ago (fc_reviewed), yesterday (tutor1), and today (tutor2 + exam) -> 3 days
    assert_eq!(snap.current_streak_days, 3);
    assert_eq!(snap.longest_streak_days, 3);
    let _ = fc_due;

    let mastered_ext_id = t2_i1.active_item.external_id.clone();
    // Verify revision bump resets mastery for that updated question (`question_revision_id = active_revision_id`)
    let mut v2 = GmhsSyntheticFixture::new();
    v2.set_edition(2);
    v2.set_question_stem(
        &mastered_ext_id,
        "Câu hỏi phiên bản cập nhật v2 cho kiểm thử Mastery",
    );
    let zip_v2 = tmp.path().join("gmhs_v2.zip");
    v2.write_zip(&zip_v2);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_v2, t0 + 40_000).unwrap();

    let snap_after_v2 = query_dashboard_snapshot(&mut conn, t0 + 50_000, 420).unwrap();
    assert_eq!(snap_after_v2.mastery.mastered, 0);
    assert_eq!(snap_after_v2.mastery.unseen, 1);

    // Verify UTC+7 day boundary in trend_30d: t_utc = 2026-12-10T17:30:00Z = 2026-12-11 00:30 UTC+7
    let t_next_local_day = t0 + 7 * 3600 * 1000 + 30 * 60 * 1000;
    let snap_next = query_dashboard_snapshot(&mut conn, t_next_local_day, 420).unwrap();
    assert_eq!(snap_next.trend_30d.last().unwrap().date_ymd, "2026-12-11");

    // Verify calendar-week Monday alignment on heatmap_26w
    assert_eq!(snap.heatmap_26w.len(), 182);
    for pair in snap.heatmap_26w.windows(2) {
        let prev = &pair[0];
        let curr = &pair[1];
        assert!(
            (curr.week_index, curr.weekday_mon0) > (prev.week_index, prev.weekday_mon0),
            "heatmap cells must advance monotonically by (week_index, weekday_mon0): prev={prev:?} curr={curr:?}"
        );
    }

    // Verify read-only snapshot doesn't leave stray transactions open
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();
    tx.rollback().unwrap();
}

#[test]
fn recent_book_prioritizes_opened_book_over_newer_unopened_imports() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let t0 = 1_796_896_800_000i64;

    // Book A opened at t0 (e.g., Miller p.234)
    conn.execute(
        "INSERT INTO library_books (
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, last_opened_ms, created_ms, updated_ms
         ) VALUES (
            '11111111-1111-4111-8111-111111111111', 'Miller Anesthesia', 'Gropper', '[]', 0,
            'library/books/11111111-1111-4111-8111-111111111111.pdf', ?1, 3393, ?2, ?3, ?2
         )",
        params!["a".repeat(64), t0, t0 - 10_000],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO reading_positions (book_id, page_index, scroll_offset_permille, zoom_permille, updated_ms)
         VALUES ('11111111-1111-4111-8111-111111111111', 233, 0, 1000, ?1)",
        [t0],
    )
    .unwrap();

    // Book B imported much later with last_opened_ms = NULL
    conn.execute(
        "INSERT INTO library_books (
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, last_opened_ms, created_ms, updated_ms
         ) VALUES (
            '22222222-2222-4222-8222-222222222222', 'Oxford Handbook', 'Allman', '[]', 0,
            'library/books/22222222-2222-4222-8222-222222222222.pdf', ?1, 1273, NULL, ?2, ?2
         )",
        params!["b".repeat(64), t0 + 500_000],
    )
    .unwrap();

    let snap = query_dashboard_snapshot(&mut conn, t0 + 600_000, 420).unwrap();
    let recent = snap.recent_book.expect("recent_book present");
    assert_eq!(recent.book_id, "11111111-1111-4111-8111-111111111111");
    assert_eq!(recent.title, "Miller Anesthesia");
    assert_eq!(recent.page_index, 233);
}

#[test]
fn dashboard_separates_osce_from_flashcards_and_prioritizes_open_run_then_due() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let t0 = 1_796_896_800_000i64;

    // 1 normal flashcard due at t0
    ensure_default_deck(&conn, t0 - 1_000).unwrap();
    let _fc = create_flashcard(
        &mut conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Normal Card".into(),
            back: "Answer".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: Default::default(),
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        t0 - 1_000,
    )
    .unwrap();

    // Schedule an R1 OSCE station (`last.json` itemId & revisionId)
    let r1_item_id = "dd84ca13-dbb3-5627-b384-95d68ed5fb1d";
    let r1_rev_id = "67af04ad-d562-5600-88c6-99544e7ce7dd";
    {
        let tx = conn.transaction().unwrap();
        ash_core::resources::execute(
            &tx,
            "resource_schedule",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": r1_item_id,
                "baseRevisionId": r1_rev_id,
                "enabled": true,
            }),
            t0 - 500,
            None,
        )
        .unwrap();
        tx.commit().unwrap();
    }

    // Create a custom OSCE station, schedule it, and push its due date into the future
    let custom_id = uuid::Uuid::new_v4().to_string();
    let custom_payload = serde_json::json!({
        "kind": "osce",
        "title": "Xử trí phản vệ nặng",
        "scope": "Trạm phòng mổ",
        "tags": "ANAPHYLAXIS",
        "sources": [{
            "sourceId": "s1",
            "title": "Sách mẫu",
            "version": "1",
            "location": "tr. 10",
            "edition": "1",
            "author": "QA",
            "checked": "2026-12-13",
            "rights": "QA"
        }],
        "nodes": [{
            "id": "n1",
            "kind": "end",
            "prompt": "Câu hỏi 1",
            "answer": "Đáp án 1",
            "source": "s1",
            "edges": []
        }]
    });
    let custom_rev = {
        let tx = conn.transaction().unwrap();
        let saved = ash_core::resources::execute(
            &tx,
            "resource_save",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": custom_id,
                "payload": custom_payload,
                "confirmed": true,
            }),
            t0 - 400,
            None,
        )
        .unwrap();
        let rev = saved["revisionId"].as_str().unwrap().to_string();
        ash_core::resources::execute(
            &tx,
            "resource_schedule",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": custom_id,
                "baseRevisionId": rev,
                "enabled": true,
            }),
            t0 - 300,
            None,
        )
        .unwrap();
        tx.commit().unwrap();
        rev
    };

    // Push custom OSCE card due date to tomorrow so only R1 OSCE is due
    let custom_fc_id = uuid::Uuid::new_v5(
        &ash_core::db::ASH_SYNC_UUID_NAMESPACE,
        format!("osce/{custom_id}").as_bytes(),
    )
    .to_string();
    conn.execute(
        "UPDATE srs_cards SET due_epoch_ms = ?1 WHERE flashcard_id = ?2",
        params![t0 + MS_PER_DAY, custom_fc_id],
    )
    .unwrap();

    let snap = query_dashboard_snapshot(&mut conn, t0, 420).unwrap();
    // Flashcards must NOT count the 2 scheduled OSCE stations
    assert_eq!(snap.queue.flashcard_due_count, 1);
    assert_eq!(snap.queue.flashcard_total_count, 1);
    assert_eq!(snap.forecast_7d[0].flashcard_due, 1);
    assert_eq!(snap.forecast_7d[1].flashcard_due, 0);

    let osce = snap.osce.expect("osce summary should be populated");
    assert_eq!(osce.due_count, 1);
    assert_eq!(osce.scheduled_count, 2);
    assert_eq!(osce.in_progress_count, 0);
    let target = osce.next_target.expect("due OSCE target expected");
    assert_eq!(target.id, r1_item_id);
    assert_eq!(target.status, "due");
    assert_eq!(target.title, "Ngộ độc thuốc tê toàn thân");
    assert!(!target.scope.is_empty());

    // Start an open OSCE run on the custom station -> next_target must switch to open_run
    {
        let tx = conn.transaction().unwrap();
        ash_core::resources::execute(
            &tx,
            "osce_start",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": custom_id,
                "revisionId": custom_rev,
                "mode": "free",
            }),
            t0 - 100,
            None,
        )
        .unwrap();
        tx.commit().unwrap();
    }

    let snap_with_run = query_dashboard_snapshot(&mut conn, t0, 420).unwrap();
    let osce_run = snap_with_run.osce.expect("osce summary expected");
    assert_eq!(osce_run.due_count, 1);
    assert_eq!(osce_run.scheduled_count, 2);
    assert_eq!(osce_run.in_progress_count, 1);
    let open_target = osce_run.next_target.expect("open_run target expected");
    assert_eq!(open_target.id, custom_id);
    assert_eq!(open_target.status, "open_run");
    assert_eq!(open_target.title, "Xử trí phản vệ nặng");
    assert_eq!(open_target.scope, "Trạm phòng mổ");
}

#[test]
fn dashboard_excludes_soft_deleted_and_suspended_osce_and_keeps_forecast_clean() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let mut conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let t0 = 1_796_896_800_000i64;

    // 1. Custom OSCE station scheduled for future (day +3), no open run
    let future_id = uuid::Uuid::new_v4().to_string();
    let make_osce = |title: &str| {
        serde_json::json!({
            "kind": "osce",
            "title": title,
            "scope": "Phạm vi kiểm thử",
            "tags": "OSCE",
            "sources": [{
                "sourceId": "s1",
                "title": "Sách mẫu",
                "version": "1",
                "location": "tr. 1",
                "edition": "1",
                "author": "QA",
                "checked": "2026-12-13",
                "rights": "QA"
            }],
            "nodes": [{
                "id": "n1",
                "kind": "end",
                "prompt": "Câu 1",
                "answer": "Đáp án 1",
                "source": "s1",
                "edges": []
            }]
        })
    };

    let future_rev = {
        let tx = conn.transaction().unwrap();
        let saved = ash_core::resources::execute(
            &tx,
            "resource_save",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": future_id,
                "payload": make_osce("Trạm tương lai"),
                "confirmed": true,
            }),
            t0 - 1_000,
            None,
        )
        .unwrap();
        let rev = saved["revisionId"].as_str().unwrap().to_string();
        ash_core::resources::execute(
            &tx,
            "resource_schedule",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": future_id,
                "baseRevisionId": rev,
                "enabled": true,
            }),
            t0 - 900,
            None,
        )
        .unwrap();
        tx.commit().unwrap();
        rev
    };
    let future_fc_id = uuid::Uuid::new_v5(
        &ash_core::db::ASH_SYNC_UUID_NAMESPACE,
        format!("osce/{future_id}").as_bytes(),
    )
    .to_string();
    conn.execute(
        "UPDATE srs_cards SET due_epoch_ms = ?1 WHERE flashcard_id = ?2",
        params![t0 + 3 * MS_PER_DAY, future_fc_id],
    )
    .unwrap();

    let snap_future = query_dashboard_snapshot(&mut conn, t0, 420).unwrap();
    let osce_future = snap_future.osce.expect("osce summary expected");
    assert_eq!(osce_future.due_count, 0);
    assert_eq!(osce_future.scheduled_count, 1);
    assert_eq!(osce_future.in_progress_count, 0);
    let future_target = osce_future.next_target.expect("scheduled target expected");
    assert_eq!(future_target.id, future_id);
    assert_eq!(future_target.status, "scheduled");
    // forecast_7d across all 7 buckets + overdue must exclude OSCE cards
    assert_eq!(snap_future.forecast_overdue_count, 0);
    for bucket in &snap_future.forecast_7d {
        assert_eq!(bucket.flashcard_due, 0);
        assert_eq!(bucket.total_due, 0);
    }

    // 2. Suspend the future station -> excluded completely
    {
        let tx = conn.transaction().unwrap();
        ash_core::resources::execute(
            &tx,
            "resource_schedule",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": future_id,
                "baseRevisionId": future_rev,
                "enabled": false,
            }),
            t0 - 500,
            None,
        )
        .unwrap();
        tx.commit().unwrap();
    }
    let snap_suspended = query_dashboard_snapshot(&mut conn, t0, 420).unwrap();
    let osce_suspended = snap_suspended.osce.expect("osce summary expected");
    assert_eq!(osce_suspended.due_count, 0);
    assert_eq!(osce_suspended.scheduled_count, 0);
    assert!(osce_suspended.next_target.is_none());
    assert_eq!(snap_suspended.queue.suspended_count, 0);

    // 3. Another overdue OSCE station soft-deleted in study_resource_heads (even if srs_cards.is_suspended = 0)
    let del_id = uuid::Uuid::new_v4().to_string();
    let del_rev = {
        let tx = conn.transaction().unwrap();
        let saved = ash_core::resources::execute(
            &tx,
            "resource_save",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": del_id,
                "payload": make_osce("Trạm đã xóa mềm"),
                "confirmed": true,
            }),
            t0 - 800,
            None,
        )
        .unwrap();
        let rev = saved["revisionId"].as_str().unwrap().to_string();
        ash_core::resources::execute(
            &tx,
            "resource_schedule",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": del_id,
                "baseRevisionId": rev,
                "enabled": true,
            }),
            t0 - 700,
            None,
        )
        .unwrap();
        ash_core::resources::execute(
            &tx,
            "resource_delete",
            &serde_json::json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "itemId": del_id,
                "baseRevisionId": rev,
            }),
            t0 - 600,
            None,
        )
        .unwrap();
        tx.commit().unwrap();
        rev
    };
    let _ = del_rev;
    // Force srs_cards.is_suspended = 0 and overdue to verify study_resource_heads deleted check independently
    let del_fc_id = uuid::Uuid::new_v5(
        &ash_core::db::ASH_SYNC_UUID_NAMESPACE,
        format!("osce/{del_id}").as_bytes(),
    )
    .to_string();
    conn.execute(
        "UPDATE srs_cards SET is_suspended = 0, due_epoch_ms = ?1 WHERE flashcard_id = ?2",
        params![t0 - 2 * MS_PER_DAY, del_fc_id],
    )
    .unwrap();

    let snap_deleted = query_dashboard_snapshot(&mut conn, t0, 420).unwrap();
    let osce_deleted = snap_deleted.osce.expect("osce summary expected");
    assert_eq!(osce_deleted.due_count, 0);
    assert_eq!(osce_deleted.scheduled_count, 0);
    assert!(osce_deleted.next_target.is_none());
    assert_eq!(snap_deleted.forecast_overdue_count, 0);
    assert_eq!(snap_deleted.queue.flashcard_due_count, 0);
    assert_eq!(snap_deleted.queue.flashcard_total_count, 0);
}
