mod common;

use std::collections::BTreeMap;

use ash_core::analytics::{TutorPace, query_dashboard_snapshot};
use ash_core::db::{open_database, open_in_memory_database, verify_database_integrity};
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
    assert!(snap.lessons.is_empty());
    assert_eq!(snap.tutor_pace, None);
    let snap_json = serde_json::to_value(&snap).unwrap();
    assert_eq!(snap_json["lessons"], serde_json::json!([]));
    assert!(snap_json["tutorPace"].is_null());

    assert_eq!(snap.trend_30d.len(), 30);
    assert!(snap.trend_30d.iter().all(|p| p.activity_total == 0 && p.accuracy_percent.is_none()));

    assert_eq!(snap.heatmap_26w.len(), 182);
    assert!(snap.heatmap_26w.iter().all(|c| c.total_activity == 0 && c.intensity_level == 0));

    assert_eq!(snap.current_streak_days, 0);
    assert_eq!(snap.longest_streak_days, 0);
    assert_eq!(snap.forecast_7d.len(), 7);
    assert!(snap.forecast_7d[0].is_today);
    assert_eq!(snap.forecast_overdue_count, 0);
    assert_eq!(snap.weak_question_count, 0);
    assert_eq!(snap.leech_card_count, 0);
    assert_eq!(snap_json["weakQuestionCount"], serde_json::json!(0));
    assert_eq!(snap_json["leechCardCount"], serde_json::json!(0));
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
            lesson_keys: vec![],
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
            lesson_keys: vec![],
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
            lesson_keys: vec![],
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
            lesson_keys: vec![],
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
    let last: serde_json::Value =
        serde_json::from_str(include_str!("../src/resources/r1/last.json")).unwrap();
    let r1_rev_id = &last["revisionId"];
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

fn hex64_test(seed: i64) -> String {
    format!("{seed:064x}")
}

fn insert_minimal_question(
    conn: &Connection,
    qid: i64,
    rev_id: i64,
    release_id: i64,
    source_ordinal: i64,
    module_ext: &str,
    lesson_ext: &str,
) {
    conn.execute(
        "INSERT INTO questions (id, source_id, external_id) VALUES (?1, 1, ?2)",
        params![qid, format!("TEST-Q{qid}")],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO question_revisions (
            id, question_id, source_id, origin_release_id, revision_number,
            origin_kind, predecessor_id, case_revision_id,
            module_external_id, lesson_external_id, difficulty,
            stem, attending_tip, key_learning_point, reference_source, presentation_sha256
         ) VALUES (
            ?1, ?2, 1, ?3, 1,
            'original_import', NULL, NULL,
            ?4, ?5, 3,
            'Stem test', 'Tip test', 'Key test', 'Ref test', ?6
         )",
        params![rev_id, qid, release_id, module_ext, lesson_ext, hex64_test(1_000 + rev_id)],
    )
    .unwrap();
    for (ord, label) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
        conn.execute(
            "INSERT INTO answer_options (
                revision_id, ordinal, source_option_id, option_text, is_correct, rationale
             ) VALUES (?1, ?2, ?3, ?4, ?5, 'Rationale')",
            params![rev_id, ord, label, format!("Option {label}"), i64::from(ord == 1)],
        )
        .unwrap();
    }
    conn.execute(
        "INSERT INTO qbank_release_questions (
            release_id, source_id, question_id, revision_id, source_ordinal,
            source_record_sha256, source_revision_external_id, live_revision_external_id,
            academic_lifecycle, source_created_at, source_updated_at
         ) VALUES (
            ?1, 1, ?2, ?3, ?4,
            ?5, 'orig', 'live', 'official', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
         )",
        params![release_id, qid, rev_id, source_ordinal, hex64_test(2_000 + rev_id)],
    )
    .unwrap();
}

#[allow(clippy::too_many_arguments)]
fn insert_attempt_session(
    conn: &Connection,
    session_id: &str,
    item_id: i64,
    mode: &str,
    question_id: i64,
    revision_id: i64,
    is_correct: bool,
    is_unanswered: bool,
    active_focus_ms: i64,
    submitted_epoch_ms: i64,
) {
    let deadline = if mode == "exam" {
        Some(submitted_epoch_ms + 600_000)
    } else {
        None
    };
    let time_limit = if mode == "exam" { Some(600) } else { None };
    let selected_opt: Option<i32> = if is_unanswered {
        None
    } else if is_correct {
        Some(1)
    } else {
        Some(2)
    };
    conn.execute(
        "INSERT INTO study_sessions (
            id, mode, status, title, filter_snapshot_json, keep_case_order,
            total_items, current_item_ordinal, time_limit_seconds,
            started_epoch_ms, deadline_epoch_ms, last_observed_epoch_ms,
            submitted_epoch_ms, submission_reason,
            answered_count, correct_count, incorrect_count, unanswered_count,
            created_at_utc, updated_at_utc
         ) VALUES (
            ?1, ?2, 'submitted', 'Test', '{}', 0,
            1, 1, ?3,
            ?4, ?5, ?6,
            ?6, 'completed',
            ?7, ?8, ?9, ?10,
            '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
         )",
        params![
            session_id,
            mode,
            time_limit,
            submitted_epoch_ms - 1_000,
            deadline,
            submitted_epoch_ms,
            i32::from(!is_unanswered),
            i32::from(is_correct && !is_unanswered),
            i32::from(!is_correct && !is_unanswered),
            i32::from(is_unanswered),
        ],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO study_session_items (
            id, session_id, mode, item_ordinal, question_id, question_revision_id,
            draft_option_ordinal, is_flagged, is_submitted, updated_at_utc
         ) VALUES (?1, ?2, ?3, 1, ?4, ?5, ?6, 0, 1, '2026-01-01T00:00:00Z')",
        params![item_id, session_id, mode, question_id, revision_id, selected_opt],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO answer_attempts (
            id, session_id, session_item_id, mode, question_id, question_revision_id,
            selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
            active_focus_ms, was_flagged, scoring_rule_version,
            submitted_epoch_ms, submitted_at_utc
         ) VALUES (
            ?1, ?2, ?1, ?3, ?4, ?5,
            ?6, 1, ?7, ?8,
            ?9, 0, 1,
            ?10, '2026-01-01T00:00:00Z'
         )",
        params![
            item_id,
            session_id,
            mode,
            question_id,
            revision_id,
            selected_opt,
            i64::from(is_correct && !is_unanswered),
            i64::from(is_unanswered),
            active_focus_ms,
            submitted_epoch_ms,
        ],
    )
    .unwrap();
}

#[test]
fn dashboard_lessons_match_modules_across_releases_duplicate_external_id_archived_suspended_and_due_boundary() {
    let mut conn = open_in_memory_database().unwrap();
    let now_ms = 1_796_900_000_000i64;

    {
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
             VALUES (1, 'test', 'MULTI-REL', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();

        // Release 1 (draft -> populate -> seal)
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                1, 1, 1, '1.0.0', 'active-only',
                '2026-01-01T00:00:00Z', ?1, ?2, ?3, ?4,
                '2026-01-01T00:00:00Z', '{}', 0, 1
             )",
            params![hex64_test(1), hex64_test(2), hex64_test(3), hex64_test(4)],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES
                (1, 'MOD-A', 1, 'Học phần A v1', 0, 2, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                (1, 'MOD-B', 2, 'Học phần B v1', 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_lessons (
                release_id, module_external_id, external_id, name, order_index,
                source_created_at, source_updated_at
             ) VALUES
                (1, 'MOD-A', 'SHARED-L', 'Bài chung A v1', 2, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                (1, 'MOD-A', 'L-A2', 'Bài A2 v1', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                (1, 'MOD-B', 'L-B1', 'Bài B1 v1', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();

        insert_minimal_question(&tx, 1, 1, 1, 1, "MOD-A", "SHARED-L");
        insert_minimal_question(&tx, 2, 2, 1, 2, "MOD-A", "SHARED-L");
        insert_minimal_question(&tx, 3, 3, 1, 3, "MOD-A", "L-A2");
        insert_minimal_question(&tx, 4, 4, 1, 4, "MOD-A", "L-A2");
        insert_minimal_question(&tx, 5, 5, 1, 5, "MOD-B", "L-B1");
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap();

        // Release 2: reorders MOD-A before MOD-B, renames/reorders L-A2, and defines SHARED-L under MOD-B!
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                2, 1, 2, '2.0.0', 'active-only',
                '2026-02-01T00:00:00Z', ?1, ?2, ?3, ?4,
                '2026-02-01T00:00:00Z', '{}', 0, 1
             )",
            params![hex64_test(11), hex64_test(12), hex64_test(13), hex64_test(14)],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES
                (2, 'MOD-A', 1, 'Học phần A v2', 0, 1, '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z'),
                (2, 'MOD-B', 2, 'Học phần B v2', 0, 2, '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_lessons (
                release_id, module_external_id, external_id, name, order_index,
                source_created_at, source_updated_at
             ) VALUES
                (2, 'MOD-B', 'SHARED-L', 'Bài chung B v2', 1, '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z'),
                (2, 'MOD-A', 'L-A2', 'Bài A2 v2', 2, '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z'),
                (2, 'MOD-A', 'L-A1-NEW', 'Bài A1 mới v2', 1, '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z')",
            [],
        )
        .unwrap();

        insert_minimal_question(&tx, 6, 6, 2, 1, "MOD-B", "SHARED-L");
        insert_minimal_question(&tx, 7, 7, 2, 2, "MOD-A", "L-A2");
        insert_minimal_question(&tx, 8, 8, 2, 3, "MOD-A", "L-A1-NEW");
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 2", [])
            .unwrap();

        for (qid, avail) in [
            (1, "active"),
            (2, "active"),
            (3, "active"),
            (4, "archived"),
            (5, "active"),
            (6, "active"),
            (7, "active"),
            (8, "active"),
        ] {
            tx.execute(
                "INSERT INTO question_heads (
                    question_id, active_revision_id, upstream_revision_id, availability
                 ) VALUES (?1, ?1, ?1, ?2)",
                params![qid, avail],
            )
            .unwrap();
        }

        // SRS cards: exact now_ms boundary, now_ms + 1, suspended, archived, now_ms - 1
        let cards = [
            ("c1", 1, now_ms, 0),          // due == now_ms -> DUE
            ("c2", 2, now_ms + 1, 0),      // due == now_ms + 1 -> NOT due
            ("c3", 3, now_ms - 10_000, 1), // suspended -> NOT due
            ("c4", 4, now_ms - 10_000, 0), // archived question -> excluded
            ("c6", 6, now_ms - 1, 0),      // due < now_ms -> DUE
            ("c7", 7, now_ms, 0),          // due == now_ms -> DUE
        ];
        for (cid, qid, due_ms, suspended) in cards {
            tx.execute(
                "INSERT INTO srs_cards (
                    card_id, card_kind, question_id, flashcard_id, pinned_revision_id,
                    state, stability, difficulty, elapsed_days, scheduled_days,
                    due_epoch_ms, last_review_epoch_ms, reps, lapses, is_suspended,
                    created_ms, updated_ms
                 ) VALUES (
                    ?1, 'qbank', ?2, NULL, ?2,
                    'review', 5.0, 5.0, 1.0, 5,
                    ?3, ?4, 1, 0, ?5,
                    ?4, ?4
                 )",
                params![cid, qid, due_ms, now_ms - MS_PER_DAY, suspended],
            )
            .unwrap();
        }

        // Attempts for mastery states
        insert_attempt_session(&tx, "s1", 1, "tutor", 1, 1, true, false, 5_000, now_ms - 50_000);
        insert_attempt_session(&tx, "s2", 2, "tutor", 1, 1, true, false, 5_000, now_ms - 40_000); // Q1 mastered
        insert_attempt_session(&tx, "s3", 3, "tutor", 2, 2, true, false, 5_000, now_ms - 30_000); // Q2 learning
        insert_attempt_session(&tx, "s4", 4, "tutor", 3, 3, false, false, 5_000, now_ms - 25_000); // Q3 needs_review
        insert_attempt_session(&tx, "s5", 5, "tutor", 4, 4, true, false, 5_000, now_ms - 20_000); // Q4 archived
        insert_attempt_session(&tx, "s6", 6, "tutor", 4, 4, true, false, 5_000, now_ms - 19_000); // Q4 archived
        insert_attempt_session(&tx, "s7", 7, "tutor", 6, 6, true, false, 5_000, now_ms - 15_000);
        insert_attempt_session(&tx, "s8", 8, "tutor", 6, 6, true, false, 5_000, now_ms - 10_000); // Q6 mastered
        insert_attempt_session(&tx, "s9", 9, "tutor", 8, 8, true, false, 5_000, now_ms - 5_000); // Q8 learning

        tx.commit().unwrap();
    }

    verify_database_integrity(&conn).unwrap();

    // Schema v1 FK prevents a question_revisions row with an unmatched (release, module, lesson).
    {
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                3, 1, 3, '3.0.0', 'active-only',
                '2026-03-01T00:00:00Z', ?1, ?2, ?3, ?4,
                '2026-03-01T00:00:00Z', '{}', 0, 1
             )",
            params![hex64_test(21), hex64_test(22), hex64_test(23), hex64_test(24)],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES (3, 'MOD-A', 1, 'M', 0, 1, '2026-03-01T00:00:00Z', '2026-03-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute("INSERT INTO questions (id, source_id, external_id) VALUES (99, 1, 'ORPHAN-Q')", [])
            .unwrap();
        let fk_err = tx.execute(
            "INSERT INTO question_revisions (
                id, question_id, source_id, origin_release_id, revision_number,
                origin_kind, predecessor_id, case_revision_id,
                module_external_id, lesson_external_id, difficulty,
                stem, attending_tip, key_learning_point, reference_source, presentation_sha256
             ) VALUES (
                99, 99, 1, 3, 1,
                'original_import', NULL, NULL,
                'MOD-A', 'MISSING-LESSON', 3,
                'Stem', 'Tip', 'Key', 'Ref', ?1
             )",
            params![hex64_test(999)],
        );
        assert!(fk_err.is_err(), "FK must reject question_revisions without matching qbank_lessons");
        tx.rollback().unwrap();
    }

    let snap = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();

    // Modules ordered by latest release order_index: MOD-A (1), MOD-B (2)
    assert_eq!(snap.modules.len(), 2);
    assert_eq!(snap.modules[0].external_id, "MOD-A");
    assert_eq!(snap.modules[0].name, "Học phần A v2");
    assert_eq!(snap.modules[0].order_index, 1);
    assert_eq!(snap.modules[1].external_id, "MOD-B");
    assert_eq!(snap.modules[1].name, "Học phần B v2");
    assert_eq!(snap.modules[1].order_index, 2);

    // 5 lessons ordered by module order then lesson order, with duplicate external_id separated by module
    assert_eq!(snap.lessons.len(), 5);
    let keys: Vec<(&str, &str, &str, i64)> = snap
        .lessons
        .iter()
        .map(|l| (l.module_external_id.as_str(), l.external_id.as_str(), l.name.as_str(), l.order_index))
        .collect();
    assert_eq!(
        keys,
        vec![
            ("MOD-A", "L-A1-NEW", "Bài A1 mới v2", 1),
            ("MOD-A", "L-A2", "Bài A2 v2", 2),
            ("MOD-A", "SHARED-L", "Bài chung A v1", 2),
            ("MOD-B", "L-B1", "Bài B1 v1", 1),
            ("MOD-B", "SHARED-L", "Bài chung B v2", 1),
        ]
    );

    // Exact per-lesson counts (archived Q4 excluded, suspended c3 excluded, due boundary exact)
    assert_eq!(
        (snap.lessons[0].total_questions, snap.lessons[0].mastered, snap.lessons[0].learning, snap.lessons[0].needs_review, snap.lessons[0].unseen, snap.lessons[0].due_srs_count),
        (1, 0, 1, 0, 0, 0)
    );
    assert_eq!(
        (snap.lessons[1].total_questions, snap.lessons[1].mastered, snap.lessons[1].learning, snap.lessons[1].needs_review, snap.lessons[1].unseen, snap.lessons[1].due_srs_count),
        (2, 0, 0, 1, 1, 1)
    );
    assert_eq!(
        (snap.lessons[2].total_questions, snap.lessons[2].mastered, snap.lessons[2].learning, snap.lessons[2].needs_review, snap.lessons[2].unseen, snap.lessons[2].due_srs_count),
        (2, 1, 1, 0, 0, 1)
    );
    assert_eq!(
        (snap.lessons[3].total_questions, snap.lessons[3].mastered, snap.lessons[3].learning, snap.lessons[3].needs_review, snap.lessons[3].unseen, snap.lessons[3].due_srs_count),
        (1, 0, 0, 0, 1, 0)
    );
    assert_eq!(
        (snap.lessons[4].total_questions, snap.lessons[4].mastered, snap.lessons[4].learning, snap.lessons[4].needs_review, snap.lessons[4].unseen, snap.lessons[4].due_srs_count),
        (1, 1, 0, 0, 0, 1)
    );

    // Every lesson's 4 mastery buckets sum to total_questions
    for l in &snap.lessons {
        assert_eq!(
            l.mastered + l.learning + l.needs_review + l.unseen,
            l.total_questions,
            "4 states must partition total_questions for {}/{}",
            l.module_external_id,
            l.external_id
        );
    }

    // Sum by lesson equals each module AND global module sum for every shared field
    for m in &snap.modules {
        let mod_lessons: Vec<_> = snap
            .lessons
            .iter()
            .filter(|l| l.module_external_id == m.external_id)
            .collect();
        assert_eq!(mod_lessons.iter().map(|l| l.total_questions).sum::<i64>(), m.total_questions);
        assert_eq!(mod_lessons.iter().map(|l| l.mastered).sum::<i64>(), m.mastered);
        assert_eq!(mod_lessons.iter().map(|l| l.learning).sum::<i64>(), m.learning);
        assert_eq!(mod_lessons.iter().map(|l| l.needs_review).sum::<i64>(), m.needs_review);
        assert_eq!(mod_lessons.iter().map(|l| l.unseen).sum::<i64>(), m.unseen);
        assert_eq!(mod_lessons.iter().map(|l| l.due_srs_count).sum::<i64>(), m.due_srs_count);
    }
    assert_eq!(
        snap.lessons.iter().map(|l| l.total_questions).sum::<i64>(),
        snap.modules.iter().map(|m| m.total_questions).sum::<i64>()
    );
    assert_eq!(
        snap.lessons.iter().map(|l| l.mastered).sum::<i64>(),
        snap.modules.iter().map(|m| m.mastered).sum::<i64>()
    );
    assert_eq!(
        snap.lessons.iter().map(|l| l.learning).sum::<i64>(),
        snap.modules.iter().map(|m| m.learning).sum::<i64>()
    );
    assert_eq!(
        snap.lessons.iter().map(|l| l.needs_review).sum::<i64>(),
        snap.modules.iter().map(|m| m.needs_review).sum::<i64>()
    );
    assert_eq!(
        snap.lessons.iter().map(|l| l.unseen).sum::<i64>(),
        snap.modules.iter().map(|m| m.unseen).sum::<i64>()
    );
    assert_eq!(
        snap.lessons.iter().map(|l| l.due_srs_count).sum::<i64>(),
        snap.modules.iter().map(|m| m.due_srs_count).sum::<i64>()
    );

    // At now_ms + 1, Q2 (due = now_ms + 1) flips from not-due to due in both module and lesson
    let snap_plus1 = query_dashboard_snapshot(&mut conn, now_ms + 1, 420).unwrap();
    let shared_a = snap_plus1
        .lessons
        .iter()
        .find(|l| l.module_external_id == "MOD-A" && l.external_id == "SHARED-L")
        .unwrap();
    assert_eq!(shared_a.due_srs_count, 2);

    // Verify JSON camelCase field names for LessonCompetencyRow
    let json = serde_json::to_value(&snap).unwrap();
    let first_lesson = &json["lessons"][0];
    assert_eq!(first_lesson["externalId"], "L-A1-NEW");
    assert_eq!(first_lesson["moduleExternalId"], "MOD-A");
    assert_eq!(first_lesson["name"], "Bài A1 mới v2");
    assert_eq!(first_lesson["orderIndex"], 1);
    assert_eq!(first_lesson["totalQuestions"], 1);
    assert_eq!(first_lesson["mastered"], 0);
    assert_eq!(first_lesson["learning"], 1);
    assert_eq!(first_lesson["needsReview"], 0);
    assert_eq!(first_lesson["unseen"], 0);
    assert_eq!(first_lesson["dueSrsCount"], 0);
}

#[test]
fn dashboard_tutor_pace_respects_threshold_parity_window_and_filters() {
    let mut conn = open_in_memory_database().unwrap();
    let now_ms = 1_796_900_000_000i64;

    {
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
             VALUES (1, 'test', 'PACE', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                1, 1, 1, '1.0.0', 'active-only',
                '2026-01-01T00:00:00Z', ?1, ?2, ?3, ?4,
                '2026-01-01T00:00:00Z', '{}', 0, 1
             )",
            params![hex64_test(31), hex64_test(32), hex64_test(33), hex64_test(34)],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES (1, 'MOD-1', 1, 'M1', 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_lessons (
                release_id, module_external_id, external_id, name, order_index,
                source_created_at, source_updated_at
             ) VALUES (1, 'MOD-1', 'LES-1', 'L1', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        insert_minimal_question(&tx, 1, 1, 1, 1, "MOD-1", "LES-1");
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap();
        tx.execute(
            "INSERT INTO question_heads (
                question_id, active_revision_id, upstream_revision_id, availability
             ) VALUES (1, 1, 1, 'active')",
            [],
        )
        .unwrap();
        tx.commit().unwrap();
    }

    let mut next_id = 1i64;
    let base_ts = now_ms - 10 * MS_PER_DAY;

    // 19 valid Tutor attempts: 10 at 4_000ms and 9 at 10_000ms
    for i in 0..19i64 {
        let focus = if i < 10 { 4_000 } else { 10_000 };
        insert_attempt_session(
            &conn,
            &format!("t-valid-{next_id}"),
            next_id,
            "tutor",
            1,
            1,
            true,
            false,
            focus,
            base_ts + next_id * 1_000,
        );
        next_id += 1;
    }
    // Add noise that MUST be excluded: 5 Tutor attempts with 0ms, 5 answered Exam attempts, 5 unanswered Exam attempts
    for _ in 0..5 {
        insert_attempt_session(
            &conn,
            &format!("t-zero-{next_id}"),
            next_id,
            "tutor",
            1,
            1,
            true,
            false,
            0,
            base_ts + next_id * 1_000,
        );
        next_id += 1;
    }
    for _ in 0..5 {
        insert_attempt_session(
            &conn,
            &format!("e-ans-{next_id}"),
            next_id,
            "exam",
            1,
            1,
            true,
            false,
            90_000,
            base_ts + next_id * 1_000,
        );
        next_id += 1;
    }
    for _ in 0..5 {
        insert_attempt_session(
            &conn,
            &format!("e-unans-{next_id}"),
            next_id,
            "exam",
            1,
            1,
            false,
            true,
            0,
            base_ts + next_id * 1_000,
        );
        next_id += 1;
    }

    // 19 valid Tutor attempts (< 20) -> None
    let snap19 = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(snap19.tutor_pace, None);

    // 20th valid Tutor attempt (10_000ms) -> 10x 4_000 + 10x 10_000 -> even median = (4_000 + 10_000) / 2 = 7_000
    insert_attempt_session(
        &conn,
        &format!("t-valid-{next_id}"),
        next_id,
        "tutor",
        1,
        1,
        false,
        false,
        10_000,
        base_ts + next_id * 1_000,
    );
    next_id += 1;
    let snap20 = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(
        snap20.tutor_pace,
        Some(TutorPace {
            median_focus_ms: 7_000,
            sample_size: 20,
        })
    );
    let json20 = serde_json::to_value(&snap20).unwrap();
    assert_eq!(json20["tutorPace"]["medianFocusMs"], 7_000);
    assert_eq!(json20["tutorPace"]["sampleSize"], 20);

    // 21st valid Tutor attempt (8_500ms) -> odd median = 8_500
    insert_attempt_session(
        &conn,
        &format!("t-valid-{next_id}"),
        next_id,
        "tutor",
        1,
        1,
        true,
        false,
        8_500,
        base_ts + next_id * 1_000,
    );
    next_id += 1;
    let snap21 = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(
        snap21.tutor_pace,
        Some(TutorPace {
            median_focus_ms: 8_500,
            sample_size: 21,
        })
    );

    // Add 100 newer valid Tutor attempts (1_000..=100_000 step 1_000) -> window caps at 100 newest,
    // older 21 attempts are evicted, even median of 1_000..=100_000 = (50_000 + 51_000) / 2 = 50_500.
    for k in 1..=100i64 {
        insert_attempt_session(
            &conn,
            &format!("t-win-{next_id}"),
            next_id,
            "tutor",
            1,
            1,
            true,
            false,
            k * 1_000,
            base_ts + next_id * 1_000,
        );
        next_id += 1;
    }
    let snap121 = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(
        snap121.tutor_pace,
        Some(TutorPace {
            median_focus_ms: 50_500,
            sample_size: 100,
        })
    );
}

#[test]
fn dashboard_keeps_module_count_if_unmatched_lesson_exists_with_fk_disabled() {
    let mut conn = open_in_memory_database().unwrap();
    let now_ms = 1_796_900_000_000i64;
    conn.execute_batch("PRAGMA foreign_keys = OFF;").unwrap();
    {
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
             VALUES (1, 'test', 'UNMATCHED', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                1, 1, 1, '1.0.0', 'active-only',
                '2026-01-01T00:00:00Z', ?1, ?2, ?3, ?4,
                '2026-01-01T00:00:00Z', '{}', 0, 1
             )",
            params![hex64_test(41), hex64_test(42), hex64_test(43), hex64_test(44)],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES (1, 'MOD-1', 1, 'M1', 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        insert_minimal_question(&tx, 1, 1, 1, 1, "MOD-1", "NO-SUCH-LESSON");
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap();
        tx.execute(
            "INSERT INTO question_heads (
                question_id, active_revision_id, upstream_revision_id, availability
             ) VALUES (1, 1, 1, 'active')",
            [],
        )
        .unwrap();
        tx.commit().unwrap();
    }

    let snap = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(snap.mastery.total_active, 1);
    assert_eq!(snap.modules.len(), 1);
    assert_eq!(snap.modules[0].total_questions, 1);
    assert_eq!(snap.modules[0].unseen, 1);
    assert!(snap.lessons.is_empty());
}

#[test]
fn dashboard_lesson_uses_latest_release_when_smaller_qid_is_on_release_2_and_larger_qid_stays_on_release_1() {
    let mut conn = open_in_memory_database().unwrap();
    let now_ms = 1_796_900_000_000i64;

    {
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
             VALUES (1, 'test', 'REV-ORDER', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();

        // Release 1: LES-1 has old name & order_index=2; LES-OTHER has order_index=1
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                1, 1, 1, '1.0.0', 'active-only',
                '2026-01-01T00:00:00Z', ?1, ?2, ?3, ?4,
                '2026-01-01T00:00:00Z', '{}', 0, 1
             )",
            params![hex64_test(51), hex64_test(52), hex64_test(53), hex64_test(54)],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES (1, 'MOD-1', 1, 'Học phần 1', 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_lessons (
                release_id, module_external_id, external_id, name, order_index,
                source_created_at, source_updated_at
             ) VALUES
                (1, 'MOD-1', 'LES-OTHER', 'Bài phụ R1', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                (1, 'MOD-1', 'LES-1', 'Bài cũ R1', 2, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        insert_minimal_question(&tx, 1, 1, 1, 1, "MOD-1", "LES-1");
        insert_minimal_question(&tx, 2, 2, 1, 2, "MOD-1", "LES-1");
        insert_minimal_question(&tx, 3, 3, 1, 3, "MOD-1", "LES-OTHER");
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap();

        // Release 2: LES-1 renamed to "Bài mới R2" with order_index=1; LES-OTHER moved to order_index=2.
        // Only the SMALLER qid (qid=1) moves to Release 2 (revision 101), while qid=2 stays on Release 1!
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                2, 1, 2, '2.0.0', 'active-only',
                '2026-02-01T00:00:00Z', ?1, ?2, ?3, ?4,
                '2026-02-01T00:00:00Z', '{}', 0, 1
             )",
            params![hex64_test(61), hex64_test(62), hex64_test(63), hex64_test(64)],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES (2, 'MOD-1', 1, 'Học phần 1', 0, 1, '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_lessons (
                release_id, module_external_id, external_id, name, order_index,
                source_created_at, source_updated_at
             ) VALUES
                (2, 'MOD-1', 'LES-1', 'Bài mới R2', 1, '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z'),
                (2, 'MOD-1', 'LES-OTHER', 'Bài phụ R2', 2, '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z')",
            [],
        )
        .unwrap();
        for (rev_id, qid, pred_id, ord, les_ext) in [
            (101i64, 1i64, 1i64, 1i64, "LES-1"),
            (103i64, 3i64, 3i64, 2i64, "LES-OTHER"),
        ] {
            tx.execute(
                "INSERT INTO question_revisions (
                    id, question_id, source_id, origin_release_id, revision_number,
                    origin_kind, predecessor_id, case_revision_id,
                    module_external_id, lesson_external_id, difficulty,
                    stem, attending_tip, key_learning_point, reference_source, presentation_sha256
                 ) VALUES (
                    ?1, ?2, 1, 2, 2,
                    'source_update', ?3, NULL,
                    'MOD-1', ?4, 3,
                    'Stem R2', 'Tip R2', 'Key R2', 'Ref R2', ?5
                 )",
                params![rev_id, qid, pred_id, les_ext, hex64_test(3_000 + rev_id)],
            )
            .unwrap();
            for (opt_ord, label) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                tx.execute(
                    "INSERT INTO answer_options (
                        revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                     ) VALUES (?1, ?2, ?3, 'Opt R2', ?4, 'Rat R2')",
                    params![rev_id, opt_ord, label, i64::from(opt_ord == 1)],
                )
                .unwrap();
            }
            tx.execute(
                "INSERT INTO qbank_release_questions (
                    release_id, source_id, question_id, revision_id, source_ordinal,
                    source_record_sha256, source_revision_external_id, live_revision_external_id,
                    academic_lifecycle, source_created_at, source_updated_at
                 ) VALUES (
                    2, 1, ?1, ?2, ?3,
                    ?4, 'orig', 'live', 'official', '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z'
                 )",
                params![qid, rev_id, ord, hex64_test(4_000 + rev_id)],
            )
            .unwrap();
        }
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 2", [])
            .unwrap();

        // qid=1 (smaller) -> rev 101 (R2); qid=2 (larger) -> rev 2 (R1); qid=3 -> rev 103 (R2)
        for (qid, rev_id) in [(1, 101), (2, 2), (3, 103)] {
            tx.execute(
                "INSERT INTO question_heads (
                    question_id, active_revision_id, upstream_revision_id, availability
                 ) VALUES (?1, ?2, ?2, 'active')",
                params![qid, rev_id],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }

    verify_database_integrity(&conn).unwrap();
    let snap = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(snap.lessons.len(), 2);
    assert_eq!(snap.lessons[0].external_id, "LES-1");
    assert_eq!(snap.lessons[0].name, "Bài mới R2");
    assert_eq!(snap.lessons[0].order_index, 1);
    assert_eq!(snap.lessons[0].total_questions, 2);
    assert_eq!(snap.lessons[1].external_id, "LES-OTHER");
    assert_eq!(snap.lessons[1].name, "Bài phụ R2");
    assert_eq!(snap.lessons[1].order_index, 2);
}

#[test]
fn dashboard_tutor_pace_orders_by_submitted_epoch_ms_over_id_and_breaks_100_same_ms_tie_by_id() {
    let mut conn = open_in_memory_database().unwrap();
    let now_ms = 1_796_900_000_000i64;

    {
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
             VALUES (1, 'test', 'PACE-ORDER', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                1, 1, 1, '1.0.0', 'active-only',
                '2026-01-01T00:00:00Z', ?1, ?2, ?3, ?4,
                '2026-01-01T00:00:00Z', '{}', 0, 1
             )",
            params![hex64_test(71), hex64_test(72), hex64_test(73), hex64_test(74)],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES (1, 'MOD-1', 1, 'M1', 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_lessons (
                release_id, module_external_id, external_id, name, order_index,
                source_created_at, source_updated_at
             ) VALUES (1, 'MOD-1', 'LES-1', 'L1', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        insert_minimal_question(&tx, 1, 1, 1, 1, "MOD-1", "LES-1");
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap();
        tx.execute(
            "INSERT INTO question_heads (
                question_id, active_revision_id, upstream_revision_id, availability
             ) VALUES (1, 1, 1, 'active')",
            [],
        )
        .unwrap();
        tx.commit().unwrap();
    }

    // Part 1: Earlier-inserted rows (id 1..=100) have NEWER submitted_epoch_ms (focus 5_000ms),
    // while later-inserted rows (id 101..=200) have OLDER submitted_epoch_ms (focus 90_000ms).
    let t_new = now_ms - 10_000;
    let t_old = now_ms - 500_000;
    for id in 1..=100i64 {
        insert_attempt_session(
            &conn,
            &format!("new-{id}"),
            id,
            "tutor",
            1,
            1,
            true,
            false,
            5_000,
            t_new + id,
        );
    }
    for k in 1..=100i64 {
        let id = 100 + k;
        insert_attempt_session(
            &conn,
            &format!("old-late-insert-{id}"),
            id,
            "tutor",
            1,
            1,
            true,
            false,
            90_000,
            t_old + k,
        );
    }
    let snap_order = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(
        snap_order.tutor_pace,
        Some(TutorPace {
            median_focus_ms: 5_000,
            sample_size: 100,
        }),
        "later-inserted rows with older submitted_epoch_ms must not evict newer timestamps"
    );

    // Part 2: 120 rows at the EXACT SAME submitted_epoch_ms -> keep the 100 highest attempt_ids (221..=320).
    let t_same = now_ms - 1_000;
    for id in 201..=220i64 {
        insert_attempt_session(
            &conn,
            &format!("same-low-{id}"),
            id,
            "tutor",
            1,
            1,
            true,
            false,
            2_000,
            t_same,
        );
    }
    for k in 1..=100i64 {
        let id = 220 + k;
        insert_attempt_session(
            &conn,
            &format!("same-high-{id}"),
            id,
            "tutor",
            1,
            1,
            true,
            false,
            10_000 + k * 100,
            t_same,
        );
    }
    let snap_same = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(
        snap_same.tutor_pace,
        Some(TutorPace {
            median_focus_ms: 15_050,
            sample_size: 100,
        }),
        "same-ms boundary of 100 attempts must deterministically retain the 100 highest IDs"
    );
}

#[test]
fn dashboard_lessons_tie_break_modules_with_equal_order_index_deterministically() {
    let mut conn = open_in_memory_database().unwrap();
    let now_ms = 1_796_900_000_000i64;

    {
        let tx = conn.transaction().unwrap();
        // Two separate sources/releases, each defining a module with order_index = 1:
        // insert MOD-Z (qid=1) BEFORE MOD-A (qid=2) so sorting must tie-break by module external_id ascending.
        for (src_id, rel_id, cat_ext, mod_ext, les_ext, qid) in [
            (1i64, 1i64, "SRC-Z", "MOD-Z", "L-Z1", 1i64),
            (2i64, 2i64, "SRC-A", "MOD-A", "L-A1", 2i64),
        ] {
            tx.execute(
                "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
                 VALUES (?1, 'test', ?2, '2026-01-01T00:00:00Z')",
                params![src_id, cat_ext],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_releases (
                    id, source_id, catalog_version, package_version, declared_scope,
                    source_exported_at, source_archive_sha256, content_sha256,
                    taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                    is_published, publication_requirement
                 ) VALUES (
                    ?1, ?2, 1, '1.0.0', 'active-only',
                    '2026-01-01T00:00:00Z', ?3, ?4, ?5, ?6,
                    '2026-01-01T00:00:00Z', '{}', 0, 1
                 )",
                params![
                    rel_id,
                    src_id,
                    hex64_test(80 + rel_id * 10 + 1),
                    hex64_test(80 + rel_id * 10 + 2),
                    hex64_test(80 + rel_id * 10 + 3),
                    hex64_test(80 + rel_id * 10 + 4),
                ],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_modules (
                    release_id, external_id, code, name, is_system_seed, order_index,
                    source_created_at, source_updated_at
                 ) VALUES (?1, ?2, 1, ?3, 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                params![rel_id, mod_ext, format!("Học phần {mod_ext}")],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_lessons (
                    release_id, module_external_id, external_id, name, order_index,
                    source_created_at, source_updated_at
                 ) VALUES (?1, ?2, ?3, ?4, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                params![rel_id, mod_ext, les_ext, format!("Bài {les_ext}")],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO questions (id, source_id, external_id) VALUES (?1, ?2, ?3)",
                params![qid, src_id, format!("Q-{qid}")],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO question_revisions (
                    id, question_id, source_id, origin_release_id, revision_number,
                    origin_kind, predecessor_id, case_revision_id,
                    module_external_id, lesson_external_id, difficulty,
                    stem, attending_tip, key_learning_point, reference_source, presentation_sha256
                 ) VALUES (
                    ?1, ?1, ?2, ?3, 1,
                    'original_import', NULL, NULL,
                    ?4, ?5, 3,
                    'Stem tie', 'Tip', 'Key', 'Ref', ?6
                 )",
                params![qid, src_id, rel_id, mod_ext, les_ext, hex64_test(5_000 + qid)],
            )
            .unwrap();
            for (opt_ord, label) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                tx.execute(
                    "INSERT INTO answer_options (
                        revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                     ) VALUES (?1, ?2, ?3, 'Opt', ?4, 'Rat')",
                    params![qid, opt_ord, label, i64::from(opt_ord == 1)],
                )
                .unwrap();
            }
            tx.execute(
                "INSERT INTO qbank_release_questions (
                    release_id, source_id, question_id, revision_id, source_ordinal,
                    source_record_sha256, source_revision_external_id, live_revision_external_id,
                    academic_lifecycle, source_created_at, source_updated_at
                 ) VALUES (
                    ?1, ?2, ?3, ?3, 1,
                    ?4, 'orig', 'live', 'official', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                 )",
                params![rel_id, src_id, qid, hex64_test(6_000 + qid)],
            )
            .unwrap();
            tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = ?1", [rel_id])
                .unwrap();
            tx.execute(
                "INSERT INTO question_heads (
                    question_id, active_revision_id, upstream_revision_id, availability
                 ) VALUES (?1, ?1, ?1, 'active')",
                [qid],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }

    verify_database_integrity(&conn).unwrap();
    let snap = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    assert_eq!(
        snap.modules.iter().map(|m| m.external_id.as_str()).collect::<Vec<_>>(),
        vec!["MOD-A", "MOD-Z"]
    );
    assert_eq!(
        snap.lessons
            .iter()
            .map(|l| (l.module_external_id.as_str(), l.external_id.as_str()))
            .collect::<Vec<_>>(),
        vec![("MOD-A", "L-A1"), ("MOD-Z", "L-Z1")]
    );
}

#[test]
fn dashboard_weak_question_and_leech_card_counts_match_studio_report() {
    let mut conn = open_in_memory_database().unwrap();
    let now_ms = 1_796_900_000_000i64;
    let hex = "a".repeat(64);
    {
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
             VALUES (1, 'gmhs', 'GMHS', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                1, 1, 1, '1.0.0', 'active-only',
                '2026-01-01T00:00:00Z', ?1, ?1, ?1, ?1,
                '2026-01-01T00:00:00Z', '{}', 0, 1
             )",
            [&hex],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (release_id, external_id, code, name, order_index, source_created_at, source_updated_at)
             VALUES (1, 'M1', 1, 'Cơ bản', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                    (1, 'M2', 2, 'Chuyên đề yếu', 2, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_lessons (release_id, module_external_id, external_id, name, order_index, source_created_at, source_updated_at)
             VALUES (1, 'M1', 'L1', 'Bài 1', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                    (1, 'M2', 'L2', 'Bài 2', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        // Q1: repeat missed (M1); Q2: slow correct (M1); Q3..Q7: weak module M2 (2/5 correct = 40% < 70%);
        // Q8: archived head (excluded); Q9: unanswered only (ignored).
        for (qid, ext, mk, lk, stem) in [
            (1i64, "Q1", "M1", "L1", "Câu hay sai"),
            (2, "Q2", "M1", "L1", "Câu đúng chậm"),
            (3, "Q3", "M2", "L2", "Yếu 1"),
            (4, "Q4", "M2", "L2", "Yếu 2"),
            (5, "Q5", "M2", "L2", "Yếu 3"),
            (6, "Q6", "M2", "L2", "Yếu 4"),
            (7, "Q7", "M2", "L2", "Yếu 5"),
            (8, "Q8", "M1", "L1", "Lưu trữ"),
            (9, "Q9", "M1", "L1", "Bỏ trống"),
        ] {
            tx.execute(
                "INSERT INTO questions (id, source_id, external_id) VALUES (?1, 1, ?2)",
                params![qid, ext],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO question_revisions (
                    id, question_id, source_id, origin_release_id, revision_number, origin_kind,
                    module_external_id, lesson_external_id, stem, attending_tip, key_learning_point,
                    reference_source, presentation_sha256
                 ) VALUES (?1, ?1, 1, 1, 1, 'original_import', ?2, ?3, ?4, 'Tip', 'Key', 'Ref', ?5)",
                params![qid, mk, lk, stem, &hex],
            )
            .unwrap();
            for (ord, lbl) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                tx.execute(
                    "INSERT INTO answer_options (revision_id, ordinal, source_option_id, option_text, is_correct, rationale)
                     VALUES (?1, ?2, ?3, 'Opt', ?4, 'Rat')",
                    params![qid, ord, lbl, i64::from(ord == 1)],
                )
                .unwrap();
            }
            tx.execute(
                "INSERT INTO qbank_release_questions (
                    release_id, source_id, question_id, revision_id, source_ordinal,
                    source_record_sha256, source_revision_external_id, live_revision_external_id,
                    academic_lifecycle, source_created_at, source_updated_at
                 ) VALUES (1, 1, ?1, ?1, ?1, ?2, 'rev-1', 'rev-1', 'official', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                params![qid, &hex],
            )
            .unwrap();
        }
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap();
        for qid in 1i64..=9 {
            let availability = if qid == 8 { "archived" } else { "active" };
            tx.execute(
                "INSERT INTO question_heads (question_id, active_revision_id, upstream_revision_id, availability)
                 VALUES (?1, ?1, ?1, ?2)",
                params![qid, availability],
            )
            .unwrap();
        }
        // Helper closure to record a submitted attempt.
        let record_attempt = |sid: &str, qid: i64, is_correct: i64, is_unanswered: i64, focus_ms: i64, ts: i64| {
            let mode = if is_unanswered == 1 { "exam" } else { "tutor" };
            let deadline = if is_unanswered == 1 { Some(ts + 60_000) } else { None };
            let picked = if is_unanswered == 1 { None } else if is_correct == 1 { Some(1i64) } else { Some(2i64) };
            tx.execute(
                "INSERT INTO study_sessions (
                    id, mode, status, title, total_items, started_epoch_ms, deadline_epoch_ms,
                    last_observed_epoch_ms, submitted_epoch_ms, created_at_utc, updated_at_utc
                 ) VALUES (?1, ?4, 'submitted', 'Test', 1, ?2, ?5, ?3, ?3, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                params![sid, ts - 1_000, ts, mode, deadline],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO study_session_items (
                    session_id, item_ordinal, mode, question_id, question_revision_id,
                    draft_option_ordinal, is_flagged, is_submitted, updated_at_utc
                 ) VALUES (?1, 1, ?4, ?2, ?2, ?3, 0, 1, '2026-01-01T00:00:00Z')",
                params![sid, qid, picked, mode],
            )
            .unwrap();
            let item_id: i64 = tx
                .query_row(
                    "SELECT id FROM study_session_items WHERE session_id = ?1 AND item_ordinal = 1",
                    [sid],
                    |r| r.get(0),
                )
                .unwrap();
            tx.execute(
                "INSERT INTO answer_attempts (
                    session_id, session_item_id, mode, question_id, question_revision_id,
                    selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
                    active_focus_ms, was_flagged, scoring_rule_version, submitted_epoch_ms, submitted_at_utc
                 ) VALUES (?1, ?2, ?9, ?3, ?3, ?4, 1, ?5, ?6, ?7, 0, 1, ?8, '2026-01-01T00:00:00Z')",
                params![sid, item_id, qid, picked, is_correct, is_unanswered, focus_ms, ts, mode],
            )
            .unwrap();
        };
        // Q1: 3 wrong submitted attempts -> repeat-missed eligible.
        record_attempt("s-weak-1", 1, 0, 0, 2_000, now_ms - 3_000);
        record_attempt("s-weak-2", 1, 0, 0, 2_000, now_ms - 2_000);
        record_attempt("s-weak-3", 1, 0, 0, 2_000, now_ms - 1_000);
        // Q2: slow correct (>= 90_000 ms) -> slow eligible.
        record_attempt("s-slow-1", 2, 1, 0, 95_000, now_ms - 1_500);
        // Q3..Q7: M2 has 5 questions with 2/5 correct (40% < 70%) -> all 5 weak eligible.
        record_attempt("s-m2-3", 3, 1, 0, 2_000, now_ms - 1_400);
        record_attempt("s-m2-4", 4, 1, 0, 2_000, now_ms - 1_300);
        record_attempt("s-m2-5", 5, 0, 0, 2_000, now_ms - 1_200);
        record_attempt("s-m2-6", 6, 0, 0, 2_000, now_ms - 1_100);
        record_attempt("s-m2-7", 7, 0, 0, 2_000, now_ms - 1_050);
        // Q8: archived head wrong 3 times (excluded).
        record_attempt("s-arch-1", 8, 0, 0, 2_000, now_ms - 3_000);
        record_attempt("s-arch-2", 8, 0, 0, 2_000, now_ms - 2_000);
        record_attempt("s-arch-3", 8, 0, 0, 2_000, now_ms - 1_000);
        // Q9: unanswered (ignored).
        record_attempt("s-blank-1", 9, 0, 1, 2_000, now_ms - 900);
        // Flashcards: 1 eligible leech (lapses=3), 1 below threshold (lapses=2), 1 OSCE card (excluded), 1 suspended card (excluded).
        tx.execute(
            "INSERT INTO flashcard_decks (id, name, is_default, created_ms, updated_ms)
             VALUES ('deck-1', 'Deck', 1, ?1, ?1)",
            [now_ms - 10 * MS_PER_DAY],
        )
        .unwrap();
        for (cid, source_ref, lapses, suspended) in [
            ("fc-leech", "{}", 3i64, 0i64),
            ("fc-ok", "{}", 2i64, 0i64),
            ("fc-osce", r#"{"osce":{"itemId":"x"}}"#, 5i64, 0i64),
            ("fc-susp", "{}", 4i64, 1i64),
        ] {
            tx.execute(
                "INSERT INTO flashcards (id, deck_id, card_type, front, back, source_kind, source_ref_json, created_ms, updated_ms)
                 VALUES (?1, 'deck-1', 'basic', 'F', 'B', 'manual', ?2, ?3, ?3)",
                params![cid, source_ref, now_ms - 5 * MS_PER_DAY],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO srs_cards (card_id, card_kind, flashcard_id, state, stability, difficulty, lapses, reps, due_epoch_ms, is_suspended, updated_ms)
                 VALUES (?1, 'flashcard', ?2, 'review', 1.0, 5.0, ?3, 3, ?4, ?5, ?4)",
                params![format!("srs-{cid}"), cid, lapses, now_ms - 1_000, suspended],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }

    let snap = query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
    let studio_q = ash_core::studio::report(
        &mut conn,
        ash_core::studio::Filter {
            cards: false,
            ..Default::default()
        },
        now_ms,
    )
    .unwrap();
    let studio_c = ash_core::studio::report(
        &mut conn,
        ash_core::studio::Filter {
            cards: true,
            ..Default::default()
        },
        now_ms,
    )
    .unwrap();

    assert_eq!(snap.weak_question_count, 7);
    assert_eq!(snap.leech_card_count, 1);
    assert_eq!(snap.weak_question_count, studio_q.total as i64);
    assert_eq!(snap.leech_card_count, studio_c.total as i64);
}
