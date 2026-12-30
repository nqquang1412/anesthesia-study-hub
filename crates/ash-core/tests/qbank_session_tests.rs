mod common;

use std::collections::BTreeMap;

use ash_core::db::open_database;
use ash_core::knowledge::KnowledgeIndex;
use ash_core::qbank::importer::import_gmhs_zip;
use ash_core::qbank::session::{
    BedsideVitals, CreateStudySessionInput, PreviousAttemptDto, QuestionPoolFilter, StudyMode,
    StudySessionError, StudySessionStatus, VitalsLabRow, create_study_session,
    finish_or_abandon_session, get_qbank_filter_catalog, get_study_session_state,
    has_active_in_progress_exam, list_study_sessions, lock_exam_case_step, observe_session_clock,
    pause_tutor_session, resume_tutor_session, submit_tutor_item, sweep_expired_exam_sessions,
    update_session_item_draft,
};
use ash_core::srs::{RatingSource, SrsRating, override_srs_review};
use ash_core::svg::AshSvgRenderer;
use ash_storage::resolve_windows_data_root;
use common::gmhs_fixture::GmhsSyntheticFixture;
use rusqlite::{Connection, params};
use tempfile::tempdir;

fn setup_gmhs_and_knowledge_with_customizer(
    customize: impl FnOnce(&mut GmhsSyntheticFixture),
) -> (tempfile::TempDir, Connection, KnowledgeIndex) {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let zip_path = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    customize(&mut fixture);
    fixture.write_zip(&zip_path);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_path, 1_893_456_000_000).unwrap();

    let sha = "b".repeat(64);
    let now_ms = 1_750_000_000_000i64;
    conn.execute(
        "INSERT INTO library_books (
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, created_ms, updated_ms
         ) VALUES ('11111111-1111-4111-8111-111111111111', 'Synthetic Handbook', 'Lab Author', '[]', 0,
                   'library/books/11111111-1111-4111-8111-111111111111.pdf', ?1, 50, ?2, ?2)",
        params![sha, now_ms],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO library_highlights (
            id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
            term_tags_json, created_ms, updated_ms, deleted_at_ms
         ) VALUES (
            '22222222-2222-4222-8222-222222222222',
            '11111111-1111-4111-8111-111111111111',
            3, '[{\"x\":0.1,\"y\":0.2,\"w\":0.4,\"h\":0.05}]', 'amber',
            'Mô hình chuẩn và explicit flag trong tài liệu mẫu',
            'Ghi chú kiểm thử phiên học',
            '[\"Mô hình\", \"explicit flag\"]', ?1, ?1, NULL
         )",
        params![now_ms],
    )
    .unwrap();

    let knowledge = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    (tmp, conn, knowledge)
}

#[test]
fn practice_has_no_writes_even_with_existing_reviews_and_repeated_submissions() {
    use ash_core::qbank::session::practice::{PracticeAction::*, PracticeStore};
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let t = 1_750_000_000_000;
    let input: CreateStudySessionInput = serde_json::from_str(r#"{"mode":"tutor"}"#).unwrap();
    let real = create_study_session(&mut conn, input.clone(), &knowledge, t).unwrap();
    submit_tutor_item(&mut conn, &real.session.id, 1, 2, 2000, &knowledge, t + 1).unwrap();
    let before = conn.total_changes();
    conn.pragma_update(None, "query_only", true).unwrap();
    let mut store = PracticeStore::default();
    let p = store
        .create(&conn, input.clone(), &knowledge, t + 2)
        .unwrap();
    assert!(
        store
            .create(&conn, input.clone(), &knowledge, t + 2)
            .is_err()
    );
    let id = p.session.id;
    let mut apply = |a| store.apply(&conn, &id, a, &knowledge, t + 3);
    apply(UpdateDraft {
        item_ordinal: 1,
        selected_option_ordinal: Some(2),
        is_flagged: Some(true),
    })
    .unwrap();
    apply(Pause).unwrap();
    assert!(
        apply(SubmitTutor {
            item_ordinal: 1,
            selected_option_ordinal: 2
        })
        .is_err()
    );
    assert!(apply(Resume).unwrap().unwrap().active_item.is_flagged);
    let result = apply(SubmitTutor {
        item_ordinal: 1,
        selected_option_ordinal: 2,
    })
    .unwrap()
    .unwrap();
    assert_eq!(result.active_item.is_correct, Some(true));
    assert!(result.active_item.key_learning_point.is_some());
    assert!(result.active_item.srs.is_none());
    assert!(
        apply(SubmitTutor {
            item_ordinal: 1,
            selected_option_ordinal: 2
        })
        .is_err()
    );
    apply(OpenItem { item_ordinal: 2 }).unwrap();
    let done = apply(Finish).unwrap().unwrap();
    assert_eq!(done.session.score_percent, Some(100.0));
    assert!(done.active_item.key_learning_point.is_none());
    assert!(apply(Dismiss).unwrap().is_none());
    let next = store.create(&conn, input, &knowledge, t + 4).unwrap();
    assert!(store.apply(&conn, &id, Abandon, &knowledge, t + 5).is_err());
    assert!(
        store
            .apply(&conn, &next.session.id, Abandon, &knowledge, t + 5)
            .unwrap()
            .is_none()
    );
    assert_eq!(conn.total_changes(), before);
    assert_eq!(
        get_qbank_filter_catalog(&conn, t + 6)
            .unwrap()
            .mastered_count,
        0
    );
    assert_eq!(
        get_qbank_filter_catalog(&conn, t + 6)
            .unwrap()
            .flagged_count,
        0
    );
}

#[test]
fn practice_exam_preserves_isolation_and_timeout_precedes_abandon() {
    use ash_core::qbank::session::practice::{PracticeAction::*, PracticeStore};
    let (_tmp, conn, knowledge) = setup_gmhs_and_knowledge();
    let before = conn.total_changes();
    conn.pragma_update(None, "query_only", true).unwrap();
    let t = 1_750_000_000_000;
    let input = serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":60}"#).unwrap();
    let mut store = PracticeStore::default();
    let p = store.create(&conn, input, &knowledge, t).unwrap();
    let id = p.session.id;
    assert!(
        p.active_item
            .options
            .iter()
            .all(|opt| opt.is_correct.is_none() && opt.rationale.is_none())
    );
    assert!(p.active_item.key_info_phrases.is_empty());
    assert!(store.exam_active(&conn, t + 500).unwrap());
    assert!(store.get(&conn, &knowledge, t - 1).is_err());
    assert_eq!(
        store
            .get(&conn, &knowledge, t + 10)
            .unwrap()
            .unwrap()
            .session
            .remaining_ms,
        Some(59500)
    );
    let mut apply = |a, delta| store.apply(&conn, &id, a, &knowledge, t + delta);
    assert!(apply(Pause, 1000).is_err());
    assert!(apply(OpenItem { item_ordinal: 2 }, 1000).is_err());
    let step = apply(
        LockStep {
            item_ordinal: 1,
            selected_option_ordinal: 2,
        },
        1000,
    )
    .unwrap()
    .unwrap();
    assert_eq!(step.active_item.item_ordinal, 2);
    assert!(step.nav_items.iter().all(|n| n.is_correct.is_none()));
    assert!(step.nav_items.iter().all(|n| n.exam_topic.is_none()));
    assert!(
        apply(
            UpdateDraft {
                item_ordinal: 1,
                selected_option_ordinal: Some(1),
                is_flagged: None
            },
            2000
        )
        .is_err()
    );
    let done = apply(Abandon, 60000).unwrap().unwrap();
    assert_eq!(done.session.submission_reason.as_deref(), Some("timeout"));
    assert_eq!(done.session.score_percent, Some(20.0));
    assert_eq!(done.session.unanswered_count, 4);
    assert!(done.nav_items.iter().all(|n| {
        n.exam_topic.as_ref().is_some_and(|t| !t.module_name.is_empty() && t.active_focus_ms.is_none())
    }));
    assert_eq!(apply(Finish, 60001).unwrap().unwrap(), done);
    assert!(done.active_item.key_learning_point.is_some());
    assert!(done.active_item.srs.is_none());
    assert!(apply(Dismiss, 60002).unwrap().is_none());
    assert!(store.get(&conn, &knowledge, t + 60003).unwrap().is_none());
    assert_eq!(conn.total_changes(), before);
}

#[test]
fn matching_count_uses_current_revision_and_counts_before_case_selection() {
    use ash_core::qbank::session::{QuestionFilters, count_matching_questions};
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let now = 1_750_000_000_000;
    let mut input: CreateStudySessionInput =
        serde_json::from_str(r#"{"mode":"tutor","questionLimit":1}"#).unwrap();
    let mut filter = QuestionFilters::default();
    assert_eq!(
        count_matching_questions(&conn, &filter, now)
            .unwrap()
            .matched_count,
        5
    );
    for i in 1..=2 {
        let dto = create_study_session(&mut conn, input.clone(), &knowledge, now).unwrap();
        assert_eq!(dto.session.total_items, 3);
        let item = dto.active_item;
        submit_tutor_item(&mut conn, &dto.session.id, 1, 2, 3000, &knowledge, now + i).unwrap();
        filter = QuestionFilters {
            pool: QuestionPoolFilter::Mastered,
            module_external_ids: vec![item.module_external_id.clone(), item.module_external_id],
            lesson_external_ids: vec![item.lesson_external_id],
            lesson_keys: vec![],
            difficulties: vec![item.difficulty],
            question_ids: vec![],
            quick_mode: false,
        };
        let matched = count_matching_questions(&conn, &filter, now + i).unwrap();
        assert_eq!(matched.matched_count, i - 1);
        assert_eq!(
            get_qbank_filter_catalog(&conn, now + i)
                .unwrap()
                .mastered_count,
            i - 1
        );
    }
    input.pool = QuestionPoolFilter::Mastered;
    let dto = create_study_session(&mut conn, input, &knowledge, now + 3).unwrap();
    assert_eq!(dto.session.total_items, 1);
    assert_eq!(dto.active_item.external_id, "LAB-Q1");
    filter.lesson_external_ids = vec!["missing".into()];
    assert_eq!(
        count_matching_questions(&conn, &filter, now)
            .unwrap()
            .matched_count,
        0
    );
    filter.lesson_external_ids.clear();
    filter.difficulties = vec![6];
    assert!(count_matching_questions(&conn, &filter, now).is_err());
    filter.difficulties.clear();
    submit_tutor_item(&mut conn, &dto.session.id, 1, 1, 3000, &knowledge, now + 4).unwrap();
    assert_eq!(
        count_matching_questions(&conn, &filter, now + 4)
            .unwrap()
            .matched_count,
        0
    );
}

fn setup_gmhs_and_knowledge() -> (tempfile::TempDir, Connection, KnowledgeIndex) {
    setup_gmhs_and_knowledge_with_customizer(|_| {})
}

#[test]
fn localizes_generated_titles_only_without_rewriting_session_history() {
    for (mode, custom, stored, displayed) in [
        (StudyMode::Tutor, None, "Tutor · 5 câu", "Gia sư · 5 câu"),
        (StudyMode::Exam, None, "Exam · 5 câu", "Thi thử · 5 câu"),
        (
            StudyMode::Tutor,
            Some("Tutor · 5 câu"),
            "Tutor · 5 câu",
            "Tutor · 5 câu",
        ),
    ] {
        let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
        let now = 1_800_000_000_000;
        let input = CreateStudySessionInput {
            mode,
            title: custom.map(str::to_owned),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: (mode == StudyMode::Exam).then_some(600),
            question_ids: vec![],
            quick_mode: false,
        };
        let state = create_study_session(&mut conn, input, &knowledge, now).unwrap();
        assert_eq!(state.session.title, displayed);
        assert_eq!(list_study_sessions(&conn, 1).unwrap()[0].title, displayed);
        let dashboard = ash_core::analytics::query_dashboard_snapshot(&mut conn, now, 420).unwrap();
        assert_eq!(dashboard.resumable_sessions[0].title, displayed);
        let raw: String = conn
            .query_row("SELECT title FROM study_sessions", [], |row| row.get(0))
            .unwrap();
        assert_eq!(raw, stored);
    }
}

#[test]
fn tutor_session_grades_items_runs_fsrs_advisor_supports_pause_resume_and_rating_override() {
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let t0 = 1_750_000_000_000i64;

    let catalog = get_qbank_filter_catalog(&conn, t0).unwrap();
    assert_eq!(catalog.total_questions, 5);
    assert_eq!(catalog.unanswered_count, 5);
    assert_eq!(catalog.due_srs_count, 0);
    assert_eq!(catalog.incorrect_count, 0);
    assert_eq!(catalog.flagged_count, 0);
    assert_eq!(catalog.modules.len(), 2);

    // Invalid inputs must fail cleanly before creating rows
    assert!(matches!(
        create_study_session(
            &mut conn,
            CreateStudySessionInput {
                mode: StudyMode::Tutor,
                title: None,
                pool: QuestionPoolFilter::All,
                module_external_ids: vec![],
                lesson_external_ids: vec![],
                lesson_keys: vec![],
                difficulties: vec![],
                question_limit: None,
                keep_case_order: true,
                shuffle: false,
                time_limit_seconds: None,
                question_ids: vec![],
                quick_mode: false,
            },
            &knowledge,
            0,
        ),
        Err(StudySessionError::InvalidInput(_))
    ));
    assert!(matches!(
        create_study_session(
            &mut conn,
            CreateStudySessionInput {
                mode: StudyMode::Tutor,
                title: None,
                pool: QuestionPoolFilter::All,
                module_external_ids: vec![],
                lesson_external_ids: vec![],
                lesson_keys: vec![],
                difficulties: vec![],
                question_limit: None,
                keep_case_order: true,
                shuffle: false,
                time_limit_seconds: Some(300),
                question_ids: vec![],
                quick_mode: false,
            },
            &knowledge,
            t0,
        ),
        Err(StudySessionError::InvalidInput(_))
    ));
    assert!(matches!(
        create_study_session(
            &mut conn,
            CreateStudySessionInput {
                mode: StudyMode::Tutor,
                title: None,
                pool: QuestionPoolFilter::Incorrect,
                module_external_ids: vec![],
                lesson_external_ids: vec![],
                lesson_keys: vec![],
                difficulties: vec![],
                question_limit: None,
                keep_case_order: true,
                shuffle: false,
                time_limit_seconds: None,
                question_ids: vec![],
                quick_mode: false,
            },
            &knowledge,
            t0,
        ),
        Err(StudySessionError::NoMatchingQuestions)
    ));

    let state = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("  Tutor Gây mê  ".to_string()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0,
    )
    .unwrap();

    let sid = state.session.id.clone();
    assert_eq!(state.session.mode, StudyMode::Tutor);
    assert_eq!(state.session.status, StudySessionStatus::InProgress);
    assert_eq!(state.session.title, "Tutor Gây mê");
    assert_eq!(state.session.total_items, 5);
    assert_eq!(state.session.deadline_epoch_ms, None);
    assert_eq!(state.session.unanswered_count, 5);
    assert_eq!(state.nav_items.len(), 5);

    // Item 1 (LAB-Q1): vitals NULL -> None, clues & stem term spans present BEFORE submit, answers & SRS stripped
    let item1 = &state.active_item;
    assert_eq!(item1.external_id, "LAB-Q1");
    assert!(!item1.is_locked);
    assert_eq!(item1.vitals, None);
    assert_eq!(item1.media.len(), 1);
    assert_eq!(item1.key_info_phrases, vec!["mock", "pattern 1"]);
    assert!(
        item1
            .stem_term_spans
            .iter()
            .any(|s| s.canonical_term == "mô hình")
    );
    assert!(item1.key_learning_term_spans.is_empty());
    assert_eq!(item1.attending_tip, None);
    assert_eq!(item1.key_learning_point, None);
    assert_eq!(item1.reference_source, None);
    assert_eq!(item1.srs, None);
    assert_eq!(item1.options.len(), 4);
    for opt in &item1.options {
        assert_eq!(opt.is_correct, None);
        assert_eq!(opt.rationale, None);
    }
    let case1 = item1
        .case_context
        .as_ref()
        .expect("LAB-Q1 is step 1 of LAB-CASE");
    assert_eq!(case1.step_ordinal, 1);
    assert_eq!(case1.total_steps, 3);
    assert_eq!(
        case1.step_new_info.as_deref(),
        Some("Open geometric tile 1.")
    );

    // Item 2 (LAB-Q2) must be locked until item 1 is submitted
    let state2_locked =
        get_study_session_state(&mut conn, &sid, Some(2), &knowledge, t0 + 1_000).unwrap();
    assert!(state2_locked.active_item.is_locked);
    assert!(state2_locked.active_item.stem.is_empty());
    assert!(state2_locked.active_item.options.is_empty());
    assert_eq!(state2_locked.active_item.vitals, None);
    assert_eq!(
        state2_locked
            .active_item
            .case_context
            .as_ref()
            .and_then(|c| c.step_new_info.as_deref()),
        None
    );
    assert!(matches!(
        update_session_item_draft(&mut conn, &sid, 2, Some(3), None, t0 + 1_100),
        Err(StudySessionError::ItemLocked(2))
    ));
    assert!(matches!(
        submit_tutor_item(&mut conn, &sid, 2, 3, 2_000, &knowledge, t0 + 1_200),
        Err(StudySessionError::ItemLocked(2))
    ));

    // Draft + flag round-trip on item 1 (flagging preserves draft)
    update_session_item_draft(&mut conn, &sid, 1, Some(2), None, t0 + 2_000).unwrap();
    update_session_item_draft(&mut conn, &sid, 1, None, Some(true), t0 + 2_100).unwrap();
    update_session_item_draft(&mut conn, &sid, 1, None, Some(false), t0 + 2_200).unwrap();
    let s_draft =
        get_study_session_state(&mut conn, &sid, Some(1), &knowledge, t0 + 2_300).unwrap();
    assert_eq!(s_draft.active_item.draft_option_ordinal, Some(2));
    assert!(!s_draft.active_item.is_flagged);

    // Submit item 1 (LAB-Q1, correct option = 2, focus = 2_500ms -> RatingAdvisor::Easy)
    let submitted1 =
        submit_tutor_item(&mut conn, &sid, 1, 2, 2_500, &knowledge, t0 + 5_000).unwrap();
    assert_eq!(submitted1.session.status, StudySessionStatus::InProgress);
    assert_eq!(submitted1.session.answered_count, 1);
    assert_eq!(submitted1.session.correct_count, 1);
    assert_eq!(submitted1.session.unanswered_count, 4);

    let rev1 = &submitted1.active_item;
    assert!(rev1.is_submitted);
    assert_eq!(rev1.is_correct, Some(true));
    assert_eq!(rev1.options[1].is_correct, Some(true));
    assert!(rev1.options.iter().all(|o| o.rationale.is_some()));
    assert_eq!(
        rev1.attending_tip.as_deref(),
        Some("Compare the drawn shapes.")
    );
    assert!(
        rev1.key_learning_term_spans
            .iter()
            .any(|s| s.canonical_term == "explicit flag")
    );
    let srs1 = rev1.srs.as_ref().expect("SRS returned after Tutor submit");
    assert_eq!(srs1.advised_rating, SrsRating::Easy);
    assert_eq!(srs1.current_rating, Some(SrsRating::Easy));
    assert_eq!(srs1.rating_source, Some(RatingSource::Auto));
    assert_eq!(srs1.interval_previews.len(), 4);
    let log1_id = srs1.last_log_id.clone().expect("last_log_id present");

    // Re-submitting or updating draft on submitted Tutor item is forbidden
    assert!(matches!(
        submit_tutor_item(&mut conn, &sid, 1, 2, 2_500, &knowledge, t0 + 5_100),
        Err(StudySessionError::ItemAlreadySubmitted(1))
    ));
    assert!(matches!(
        update_session_item_draft(&mut conn, &sid, 1, Some(1), None, t0 + 5_200),
        Err(StudySessionError::ItemAlreadySubmitted(1))
    ));

    // 1-tap override FSRS rating on item 1 -> reflected in reloaded session state
    let overridden = override_srs_review(
        &mut conn,
        &log1_id,
        SrsRating::Hard,
        "tutor-override-q1",
        t0 + 6_000,
    )
    .unwrap();
    let after_override =
        get_study_session_state(&mut conn, &sid, Some(1), &knowledge, t0 + 6_500).unwrap();
    let srs1_after = after_override.active_item.srs.as_ref().unwrap();
    assert_eq!(
        srs1_after.last_log_id.as_deref(),
        Some(overridden.log.id.as_str())
    );
    assert_eq!(srs1_after.current_rating, Some(SrsRating::Hard));
    assert_eq!(srs1_after.rating_source, Some(RatingSource::UserOverride));

    // ASH-UX-004 Truth-telling: the label shown before tapping a rating equals the schedule
    // persisted after tapping it, and re-rating the same review does not drift the labels.
    let auto_due_after: i64 = conn
        .query_row(
            "SELECT due_epoch_ms_after FROM srs_review_logs WHERE id = ?1",
            [&log1_id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(srs1.interval_previews[3].due_epoch_ms, auto_due_after);
    assert_eq!(
        srs1.interval_previews[1].due_epoch_ms,
        overridden.log.due_epoch_ms_after
    );
    assert_eq!(
        srs1.interval_previews[1].scheduled_days,
        overridden.log.scheduled_days
    );
    assert!(srs1.interval_previews_exact && srs1_after.interval_previews_exact);
    assert_eq!(srs1_after.interval_previews, srs1.interval_previews);
    assert_eq!(overridden.interval_previews, srs1.interval_previews);
    assert_eq!(srs1_after.due_epoch_ms, overridden.log.due_epoch_ms_after);

    // Pause and resume Tutor session
    let paused = pause_tutor_session(&mut conn, &sid, t0 + 7_000).unwrap();
    assert_eq!(paused.status, StudySessionStatus::Paused);
    assert_eq!(paused.paused_epoch_ms, Some(t0 + 7_000));
    assert!(matches!(
        submit_tutor_item(&mut conn, &sid, 2, 3, 2_500, &knowledge, t0 + 8_000),
        Err(StudySessionError::SessionNotActive(_))
    ));
    let resumed = resume_tutor_session(&mut conn, &sid, &knowledge, t0 + 10_000).unwrap();
    assert_eq!(resumed.session.status, StudySessionStatus::InProgress);
    assert_eq!(resumed.session.paused_epoch_ms, None);

    // Item 2 (LAB-Q2) is now unlocked and exposes BedsideVitals (enabled=true, empty abgOrLabs)
    let state2_unlocked =
        get_study_session_state(&mut conn, &sid, Some(2), &knowledge, t0 + 11_000).unwrap();
    assert!(!state2_unlocked.active_item.is_locked);
    assert_eq!(
        state2_unlocked.active_item.vitals,
        Some(BedsideVitals {
            enabled: true,
            rr: None,
            bp: None,
            temp: None,
            hr: None,
            spo2: None,
            etco2: None,
            abg_or_labs: vec![],
        })
    );
    // Submit item 2 incorrectly (option 1, correct is 3) -> Again
    let sub2 = submit_tutor_item(&mut conn, &sid, 2, 1, 5_000, &knowledge, t0 + 12_000).unwrap();
    assert_eq!(sub2.active_item.is_correct, Some(false));
    assert_eq!(
        sub2.active_item.srs.as_ref().unwrap().advised_rating,
        SrsRating::Again
    );

    // Item 3 (LAB-Q3) exposes BedsideVitals with abgOrLabs flag preserved verbatim
    let state3 =
        get_study_session_state(&mut conn, &sid, Some(3), &knowledge, t0 + 13_000).unwrap();
    assert_eq!(
        state3.active_item.vitals,
        Some(BedsideVitals {
            enabled: true,
            rr: None,
            bp: None,
            temp: None,
            hr: None,
            spo2: None,
            etco2: None,
            abg_or_labs: vec![VitalsLabRow {
                flag: "demo".to_string(),
                label: "vector length".to_string(),
                value: "3 units".to_string(),
            }],
        })
    );
    // Fast correct (<1500ms) -> RatingAdvisor blocks Easy and advises Good
    let sub3 = submit_tutor_item(&mut conn, &sid, 3, 4, 800, &knowledge, t0 + 14_000).unwrap();
    assert_eq!(
        sub3.active_item.srs.as_ref().unwrap().advised_rating,
        SrsRating::Good
    );

    // Item 4 (LAB-Q4): flag before submitting correctly -> Hard
    update_session_item_draft(&mut conn, &sid, 4, None, Some(true), t0 + 15_000).unwrap();
    let sub4 = submit_tutor_item(&mut conn, &sid, 4, 1, 2_500, &knowledge, t0 + 16_000).unwrap();
    assert_eq!(
        sub4.active_item.srs.as_ref().unwrap().advised_rating,
        SrsRating::Hard
    );

    // Item 5 (LAB-Q5): vitals enabled with no abgOrLabs field, focus > 300_000ms clamped -> auto-completes session!
    let state5 =
        get_study_session_state(&mut conn, &sid, Some(5), &knowledge, t0 + 17_000).unwrap();
    assert_eq!(
        state5.active_item.vitals,
        Some(BedsideVitals {
            enabled: true,
            rr: None,
            bp: None,
            temp: None,
            hr: None,
            spo2: None,
            etco2: None,
            abg_or_labs: vec![],
        })
    );
    let sub5 = submit_tutor_item(&mut conn, &sid, 5, 2, 450_000, &knowledge, t0 + 18_000).unwrap();
    assert_eq!(sub5.active_item.active_focus_ms, Some(300_000));
    assert_eq!(sub5.session.status, StudySessionStatus::Submitted);
    assert_eq!(sub5.session.submission_reason.as_deref(), Some("completed"));
    assert_eq!(sub5.session.answered_count, 5);
    assert_eq!(sub5.session.correct_count, 4);
    assert_eq!(sub5.session.incorrect_count, 1);
    assert_eq!(sub5.session.unanswered_count, 0);
    assert_eq!(sub5.session.score_percent, Some(80.0));

    let attempts_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM answer_attempts WHERE session_id = ?1",
            [&sid],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(attempts_count, 5);

    let recent = list_study_sessions(&conn, 10).unwrap();
    assert_eq!(recent.len(), 1);
    assert_eq!(recent[0].id, sid);

    let cat_after = get_qbank_filter_catalog(&conn, t0 + 19_000).unwrap();
    assert_eq!(cat_after.unanswered_count, 0);
    assert_eq!(cat_after.incorrect_count, 1);
    assert_eq!(cat_after.flagged_count, 1);
}

#[test]
fn exam_topics_are_only_returned_after_submission_with_recorded_focus_time() {
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let now = 1_750_000_000_000;
    let input = serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":600}"#).unwrap();
    let state = create_study_session(&mut conn, input, &knowledge, now).unwrap();
    let sid = &state.session.id;
    let before = serde_json::to_value(&state.nav_items).unwrap();
    assert!(before.as_array().unwrap().iter().all(|n| n.get("examTopic").is_none()));
    let done = finish_or_abandon_session(
        &mut conn,
        sid,
        false,
        &BTreeMap::from([(1, 4200), (2, 0)]),
        &knowledge,
        now + 6000,
    )
    .unwrap();
    let nav = serde_json::to_value(&done.nav_items).unwrap();
    assert_eq!(nav[0]["examTopic"]["moduleName"], state.active_item.module_name);
    assert_eq!(nav[0]["examTopic"]["moduleExternalId"], state.active_item.module_external_id);
    assert_eq!(nav[0]["examTopic"]["activeFocusMs"], 4200);
    assert!(nav[1]["examTopic"]["activeFocusMs"].is_null());
    assert!(done.nav_items.iter().all(|item| item.exam_topic.is_some()));
}

#[test]
fn exam_enforces_strict_isolation_utc_timeout_and_sequential_case_lock() {
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let t_start = 1_750_000_000_000i64;

    let exam = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: Some("Kỳ thi thử 10 phút".to_string()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: Some(600),
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t_start,
    )
    .unwrap();

    let sid = exam.session.id.clone();
    assert_eq!(exam.session.mode, StudyMode::Exam);
    assert_eq!(exam.session.status, StudySessionStatus::InProgress);
    assert_eq!(exam.session.deadline_epoch_ms, Some(t_start + 600_000));
    assert_eq!(exam.session.remaining_ms, Some(600_000));

    // Strict Exam Isolation on item 1 while InProgress
    let item1 = &exam.active_item;
    assert_eq!(item1.external_id, "LAB-Q1");
    assert!(!item1.stem.is_empty());
    assert_eq!(item1.options.len(), 4);
    assert!(item1.key_info_phrases.is_empty());
    assert!(item1.stem_term_spans.is_empty());
    assert!(item1.key_learning_term_spans.is_empty());
    assert_eq!(item1.attending_tip, None);
    assert_eq!(item1.key_learning_point, None);
    assert_eq!(item1.reference_source, None);
    assert_eq!(item1.srs, None);
    assert_eq!(item1.is_correct, None);
    assert!(
        item1
            .options
            .iter()
            .all(|o| o.is_correct.is_none() && o.rationale.is_none())
    );

    // Exam cannot pause
    assert!(matches!(
        pause_tutor_session(&mut conn, &sid, t_start + 5_000),
        Err(StudySessionError::ExamCannotPause)
    ));

    // Backward clock before started_epoch_ms must fail
    assert!(matches!(
        observe_session_clock(&mut conn, &sid, &knowledge, t_start - 1_000),
        Err(StudySessionError::ClockMovedBackward { .. })
    ));

    // Step 2 (LAB-Q2) is locked (empty stem & options) until lock_exam_case_step(1)
    let step2_locked =
        get_study_session_state(&mut conn, &sid, Some(2), &knowledge, t_start + 10_000).unwrap();
    assert!(step2_locked.active_item.is_locked);
    assert!(step2_locked.active_item.stem.is_empty());
    assert!(step2_locked.active_item.options.is_empty());
    assert!(matches!(
        update_session_item_draft(&mut conn, &sid, 2, Some(3), None, t_start + 11_000),
        Err(StudySessionError::ItemLocked(2))
    ));
    assert!(matches!(
        lock_exam_case_step(&mut conn, &sid, 2, 3, &knowledge, t_start + 12_000),
        Err(StudySessionError::ItemLocked(2))
    ));

    // Lock step 1 with correct option 2 -> unlocks step 2 without grading or leaking answers
    let after_lock1 =
        lock_exam_case_step(&mut conn, &sid, 1, 2, &knowledge, t_start + 20_000).unwrap();
    assert_eq!(after_lock1.active_item.item_ordinal, 2);
    assert!(!after_lock1.active_item.is_locked);
    assert!(!after_lock1.active_item.stem.is_empty());
    assert_eq!(after_lock1.active_item.options.len(), 4);
    assert!(after_lock1.active_item.key_info_phrases.is_empty());
    assert!(after_lock1.active_item.stem_term_spans.is_empty());
    assert_eq!(after_lock1.active_item.srs, None);

    // Step 1 is locked from backward edits or re-locking, and 0 answer_attempts exist yet
    assert!(matches!(
        update_session_item_draft(&mut conn, &sid, 1, Some(1), None, t_start + 21_000),
        Err(StudySessionError::ItemAlreadySubmitted(1))
    ));
    assert!(matches!(
        lock_exam_case_step(&mut conn, &sid, 1, 1, &knowledge, t_start + 22_000),
        Err(StudySessionError::ItemAlreadySubmitted(1))
    ));
    let attempts_before_submit: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM answer_attempts WHERE session_id = ?1",
            [&sid],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(attempts_before_submit, 0);

    // Draft wrong option 1 on step 2, leave items 3, 4, 5 unanswered
    update_session_item_draft(&mut conn, &sid, 2, Some(1), Some(false), t_start + 30_000).unwrap();
    assert!(has_active_in_progress_exam(&mut conn, t_start + 30_000).unwrap());

    // Advance clock past UTC deadline -> sweep_expired_exam_sessions auto-submits
    let t_timeout = t_start + 601_000;
    assert!(!has_active_in_progress_exam(&mut conn, t_timeout).unwrap());
    let swept = sweep_expired_exam_sessions(&mut conn, t_timeout).unwrap();
    assert!(swept.is_empty());

    let review1 =
        get_study_session_state(&mut conn, &sid, Some(1), &knowledge, t_timeout + 1_000).unwrap();
    assert_eq!(review1.session.status, StudySessionStatus::Submitted);
    assert_eq!(
        review1.session.submission_reason.as_deref(),
        Some("timeout")
    );
    assert_eq!(review1.session.answered_count, 2);
    assert_eq!(review1.session.correct_count, 1);
    assert_eq!(review1.session.incorrect_count, 1);
    assert_eq!(review1.session.unanswered_count, 3);
    assert_eq!(review1.session.score_percent, Some(20.0));

    // Review screen unlocks all explanations, Aho-Corasick spans, and FSRS state
    assert!(!review1.active_item.is_locked);
    assert_eq!(review1.active_item.is_correct, Some(true));
    assert_eq!(review1.active_item.is_unanswered, Some(false));
    assert_eq!(
        review1.active_item.key_info_phrases,
        vec!["mock", "pattern 1"]
    );
    assert!(
        review1
            .active_item
            .stem_term_spans
            .iter()
            .any(|s| s.canonical_term == "mô hình")
    );
    assert!(
        review1
            .active_item
            .key_learning_term_spans
            .iter()
            .any(|s| s.canonical_term == "explicit flag")
    );
    assert!(review1.active_item.attending_tip.is_some());
    assert!(review1.active_item.key_learning_point.is_some());
    assert!(review1.active_item.reference_source.is_some());
    assert!(
        review1
            .active_item
            .options
            .iter()
            .all(|o| o.is_correct.is_some() && o.rationale.is_some())
    );
    let exam_srs1 = review1
        .active_item
        .srs
        .as_ref()
        .expect("FSRS unlocked in Exam Review");
    assert_eq!(exam_srs1.advised_rating, SrsRating::Good);
    assert_eq!(exam_srs1.current_rating, Some(SrsRating::Good));
    assert_eq!(exam_srs1.rating_source, Some(RatingSource::Auto));
    let exam_log1_id = exam_srs1
        .last_log_id
        .clone()
        .expect("last_log_id present in Exam Review");

    // 1-tap FSRS override in Exam Review updates current_rating, last_log_id, and card schedule
    let overridden_exam1 = override_srs_review(
        &mut conn,
        &exam_log1_id,
        SrsRating::Easy,
        "exam-review-override-q1",
        t_timeout + 1_500,
    )
    .unwrap();
    assert_eq!(
        overridden_exam1.log.supersedes_log_id.as_deref(),
        Some(exam_log1_id.as_str())
    );
    let review1_after_override =
        get_study_session_state(&mut conn, &sid, Some(1), &knowledge, t_timeout + 1_600).unwrap();
    let exam_srs1_after = review1_after_override
        .active_item
        .srs
        .as_ref()
        .expect("FSRS still present after Exam Review override");
    assert_eq!(
        exam_srs1_after.last_log_id.as_deref(),
        Some(overridden_exam1.log.id.as_str())
    );
    assert_ne!(
        exam_srs1_after.last_log_id.as_deref(),
        Some(exam_log1_id.as_str())
    );
    assert_eq!(exam_srs1_after.current_rating, Some(SrsRating::Easy));
    assert_eq!(
        exam_srs1_after.rating_source,
        Some(RatingSource::UserOverride)
    );
    assert_eq!(exam_srs1_after.due_epoch_ms, overridden_exam1.card.due_epoch_ms);
    assert_eq!(
        exam_srs1_after.scheduled_days,
        overridden_exam1.card.scheduled_days
    );

    // Step 3 (which was never reached during exam) is unlocked in Review and marked unanswered + wrong
    let review3 =
        get_study_session_state(&mut conn, &sid, Some(3), &knowledge, t_timeout + 2_000).unwrap();
    assert!(!review3.active_item.is_locked);
    assert_eq!(review3.active_item.is_unanswered, Some(true));
    assert_eq!(review3.active_item.is_correct, Some(false));
    assert_eq!(review3.active_item.selected_option_ordinal, None);
    assert_eq!(
        review3.active_item.srs.as_ref().unwrap().advised_rating,
        SrsRating::Again
    );

    let srs_logs_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM srs_review_logs", [], |r| r.get(0))
        .unwrap();
    assert_eq!(srs_logs_count, 6);

    // Also confirm observe_session_clock directly triggers timeout when expired
    let exam2 = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: None,
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(2),
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: Some(120),
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t_timeout + 5_000,
    )
    .unwrap();
    let observed_timeout = observe_session_clock(
        &mut conn,
        &exam2.session.id,
        &knowledge,
        t_timeout + 5_000 + 121_000,
    )
    .unwrap();
    assert_eq!(
        observed_timeout.session.status,
        StudySessionStatus::Submitted
    );
    assert_eq!(
        observed_timeout.session.submission_reason.as_deref(),
        Some("timeout")
    );

    // Calling finish_or_abandon_session on an already-submitted session returns SessionNotActive
    assert!(matches!(
        finish_or_abandon_session(
            &mut conn,
            &exam2.session.id,
            false,
            &BTreeMap::new(),
            &knowledge,
            t_timeout + 200_000,
        ),
        Err(StudySessionError::SessionNotActive(_))
    ));
}

#[test]
fn keep_case_order_never_splits_clinical_case_and_pins_immutable_revisions() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let zip_v1 = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_v1);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_v1, 1_893_456_000_000).unwrap();

    let knowledge = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    let t0 = 1_750_000_000_000i64;

    // Even with small question_limit = 2, keep_case_order = true must keep all 3 steps contiguous
    let small_limit = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: None,
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(2),
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0,
    )
    .unwrap();

    assert_eq!(small_limit.session.total_items, 3);
    let ext_ids: Vec<&str> = small_limit
        .nav_items
        .iter()
        .map(|i| i.external_id.as_str())
        .collect();
    assert_eq!(ext_ids, vec!["LAB-Q1", "LAB-Q2", "LAB-Q3"]);
    let step_ords: Vec<Option<i32>> = small_limit
        .nav_items
        .iter()
        .map(|i| i.case_step_ordinal)
        .collect();
    assert_eq!(step_ords, vec![Some(1), Some(2), Some(3)]);

    let pinned_rev1 = small_limit.active_item.question_revision_id;
    let stem_v1 = small_limit.active_item.stem.clone();

    // Import edition 2 updating LAB-Q1's stem
    let zip_v2 = tmp.path().join("gmhs_v2.zip");
    fixture.set_edition(2);
    fixture.set_question_stem("LAB-Q1", "Updated v2 stem for LAB-Q1.");
    fixture.write_zip(&zip_v2);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_v2, 1_893_456_100_000).unwrap();

    // Existing session stays pinned to immutable v1 revision
    let existing_after_v2 = get_study_session_state(
        &mut conn,
        &small_limit.session.id,
        Some(1),
        &knowledge,
        t0 + 5_000,
    )
    .unwrap();
    assert_eq!(
        existing_after_v2.active_item.question_revision_id,
        pinned_rev1
    );
    assert_eq!(existing_after_v2.active_item.stem, stem_v1);

    let sub_v1 = submit_tutor_item(
        &mut conn,
        &small_limit.session.id,
        1,
        2,
        3_000,
        &knowledge,
        t0 + 6_000,
    )
    .unwrap();
    assert_eq!(sub_v1.active_item.question_revision_id, pinned_rev1);

    // New session after edition 2 pins the new active revision
    let new_session = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: None,
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0 + 10_000,
    )
    .unwrap();
    assert_ne!(new_session.active_item.question_revision_id, pinned_rev1);
    assert_eq!(new_session.active_item.stem, "Updated v2 stem for LAB-Q1.");
}

#[test]
fn pool_filters_shuffle_abandon_vitals_scalars_and_clock_jitter_work_safely() {
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge_with_customizer(|fixture| {
        fixture.question_mut("LAB-Q4").insert(
            "vitals".to_string(),
            serde_json::json!({
                "enabled": true,
                "rr": "18/min",
                "bp": "110/70 mmHg",
                "temp": "37.1 C",
                "hr": "92 bpm",
                "spo2": "98%",
                "etco2": "36 mmHg",
                "abgOrLabs": [{"flag": "high", "label": "Lactate", "value": "2.9 mmol/L"}]
            }),
        );
    });
    let t0 = 1_750_000_000_000i64;

    // 2. Filter by module LAB-M1 -> returns LAB-Q2 and LAB-Q4
    let m1_tutor = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: None,
            pool: QuestionPoolFilter::All,
            module_external_ids: vec!["LAB-M1".to_string()],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0,
    )
    .unwrap();
    assert_eq!(m1_tutor.session.total_items, 2);
    // LAB-Q2 is unlocked because step 1 (LAB-Q1) is not in this filtered session
    assert!(!m1_tutor.active_item.is_locked);
    assert_eq!(m1_tutor.active_item.external_id, "LAB-Q2");

    let q4_state = get_study_session_state(
        &mut conn,
        &m1_tutor.session.id,
        Some(2),
        &knowledge,
        t0 + 1_000,
    )
    .unwrap();
    assert_eq!(
        q4_state.active_item.vitals,
        Some(BedsideVitals {
            enabled: true,
            rr: Some("18/min".to_string()),
            bp: Some("110/70 mmHg".to_string()),
            temp: Some("37.1 C".to_string()),
            hr: Some("92 bpm".to_string()),
            spo2: Some("98%".to_string()),
            etco2: Some("36 mmHg".to_string()),
            abg_or_labs: vec![VitalsLabRow {
                flag: "high".to_string(),
                label: "Lactate".to_string(),
                value: "2.9 mmol/L".to_string(),
            }],
        })
    );

    // Submit only Q2 wrong, leave Q4 unsubmitted, then finish Tutor early -> manual, 1 attempt only
    submit_tutor_item(
        &mut conn,
        &m1_tutor.session.id,
        1,
        1,
        3_000,
        &knowledge,
        t0 + 2_000,
    )
    .unwrap();
    let tutor_early = finish_or_abandon_session(
        &mut conn,
        &m1_tutor.session.id,
        false,
        &BTreeMap::new(),
        &knowledge,
        t0 + 3_000,
    )
    .unwrap();
    assert_eq!(tutor_early.session.status, StudySessionStatus::Submitted);
    assert_eq!(
        tutor_early.session.submission_reason.as_deref(),
        Some("manual")
    );
    assert_eq!(tutor_early.session.answered_count, 1);
    assert_eq!(tutor_early.session.incorrect_count, 1);
    assert_eq!(tutor_early.session.unanswered_count, 1);

    // 3. Test Pool filters: Incorrect -> 1 (LAB-Q2), Unanswered -> 4, DueSrs -> 1 (LAB-Q2 lapses -> due in 10 min)
    let cat = get_qbank_filter_catalog(&conn, t0 + 3_000).unwrap();
    assert_eq!(cat.incorrect_count, 1);
    assert_eq!(cat.unanswered_count, 4);
    assert_eq!(cat.due_srs_count, 0);
    let cat_later = get_qbank_filter_catalog(&conn, t0 + 700_000).unwrap();
    assert_eq!(cat_later.due_srs_count, 1);

    let due_session = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: None,
            pool: QuestionPoolFilter::DueSrs,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0 + 700_000,
    )
    .unwrap();
    assert_eq!(due_session.session.total_items, 1);
    assert_eq!(due_session.active_item.external_id, "LAB-Q2");

    // 4. Test shuffle + keep_case_order keeps 3-step case contiguous in step order 1..=3
    let shuffled = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: None,
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: true,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0 + 710_000,
    )
    .unwrap();
    let case_positions: Vec<(usize, i32)> = shuffled
        .nav_items
        .iter()
        .enumerate()
        .filter_map(|(idx, item)| item.case_step_ordinal.map(|step| (idx, step)))
        .collect();
    assert_eq!(case_positions.len(), 3);
    assert_eq!(case_positions[0].1, 1);
    assert_eq!(case_positions[1].1, 2);
    assert_eq!(case_positions[2].1, 3);
    assert_eq!(case_positions[1].0, case_positions[0].0 + 1);
    assert_eq!(case_positions[2].0, case_positions[1].0 + 1);

    // Check LAB-Q1 (null vitals_json) yields vitals == None
    let q1_ord = shuffled
        .nav_items
        .iter()
        .find(|i| i.external_id == "LAB-Q1")
        .unwrap()
        .item_ordinal;
    let q1_detail = get_study_session_state(
        &mut conn,
        &shuffled.session.id,
        Some(q1_ord),
        &knowledge,
        t0 + 711_000,
    )
    .unwrap();
    assert_eq!(q1_detail.active_item.vitals, None);

    let advanced =
        observe_session_clock(&mut conn, &shuffled.session.id, &knowledge, t0 + 712_000).unwrap();
    assert_eq!(advanced.session.last_observed_epoch_ms, t0 + 712_000);

    // Minor backward jitter (>= started_epoch_ms, < last_observed_epoch_ms) is clamped gracefully
    let jitter_ok =
        observe_session_clock(&mut conn, &shuffled.session.id, &knowledge, t0 + 711_500).unwrap();
    assert_eq!(jitter_ok.session.last_observed_epoch_ms, t0 + 712_000);

    // 5. Test keep_case_order = false unlocks all steps immediately & Exam abandon keeps isolation
    let exam_abandoned = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: None,
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: Some(300),
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0 + 720_000,
    )
    .unwrap();
    let step2_unlocked = get_study_session_state(
        &mut conn,
        &exam_abandoned.session.id,
        Some(2),
        &knowledge,
        t0 + 721_000,
    )
    .unwrap();
    assert!(!step2_unlocked.active_item.is_locked);

    let abandoned = finish_or_abandon_session(
        &mut conn,
        &exam_abandoned.session.id,
        true,
        &BTreeMap::new(),
        &knowledge,
        t0 + 722_000,
    )
    .unwrap();
    assert_eq!(abandoned.session.status, StudySessionStatus::Abandoned);
    assert_eq!(abandoned.session.submission_reason, None);
    assert_eq!(abandoned.active_item.attending_tip, None);
    assert_eq!(abandoned.active_item.srs, None);
    assert!(abandoned.active_item.key_info_phrases.is_empty());
    assert!(
        abandoned
            .active_item
            .options
            .iter()
            .all(|o| o.is_correct.is_none() && o.rationale.is_none())
    );

    // Verify camelCase JSON serialization on StudySessionStateDto
    let json = serde_json::to_value(&q4_state).unwrap();
    assert!(json.get("session").is_some());
    assert!(json.get("activeItem").is_some());
    assert!(json.get("navItems").is_some());
    assert!(json["activeItem"].get("vitals").is_some());
    assert!(json["activeItem"]["vitals"].get("abgOrLabs").is_some());
}

#[test]
fn studio_uses_last_five_distinct_attempts_and_inclusive_window() {
    use ash_core::studio::{Filter, report};
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let start = 1_750_000_000_000;
    for (i, answer) in [1, 1, 2, 1, 1, 2].into_iter().enumerate() {
        let now = start + i as i64 * 10000;
        let input = serde_json::from_str(r#"{"mode":"tutor","questionLimit":1,"keepCaseOrder":false}"#).unwrap();
        let id = create_study_session(&mut conn, input, &knowledge, now).unwrap().session.id;
        let correct: i32 = conn.query_row("SELECT r.ordinal FROM study_session_items i JOIN answer_options r ON r.revision_id=i.question_revision_id WHERE i.session_id=?1 AND r.is_correct=1", [&id], |r|r.get(0)).unwrap();
        let choice = if answer == 2 { correct } else { correct % 4 + 1 };
        submit_tutor_item(&mut conn, &id, 1, choice, 90_000, &knowledge, now+1).unwrap();
        let p = report(&mut conn, Filter::default(), now+2).unwrap();
        if i == 2 { assert_eq!(p.rows[0].reasons.len(),1); }
        if i == 5 {
            assert_eq!(p.under_sampled,1);
            assert_eq!(p.rows[0].evidence.lines().count(),5);
            assert_eq!(p.total,1);
            assert_eq!(p.rows[0].reasons, ["Đúng sau 90 giây", "Sai 3/5 lần"]);
        }
    }
    let end = start + 30 * 86_400_000 + 10_001;
    let filter = || Filter { groups:vec!["repeat".into()], ..Default::default() };
    assert_eq!(report(&mut conn,filter(),end).unwrap().total,1);
    assert_eq!(report(&mut conn,filter(),end+1).unwrap().total,0);
}

#[test]
fn cram_expands_cases_rechecks_selection_and_never_writes() {
    use ash_core::qbank::session::practice::{PracticeAction, PracticeStore};
    let (_tmp, conn, knowledge) = setup_gmhs_and_knowledge();
    let id: i64 = conn.query_row("SELECT question_id FROM question_revisions WHERE case_revision_id IS NOT NULL LIMIT 1", [], |r|r.get(0)).unwrap();
    let ids = vec![id.to_string(), "missing".into()];
    let now = 1_750_000_000_000;
    let mut store = PracticeStore::default();
    conn.pragma_update(None, "query_only", true).unwrap();
    let before = conn.total_changes();
    let mut plan = store.cram_questions(&conn, &ids, None, &knowledge, now).unwrap();
    assert!(plan.added > 0);
    assert_eq!(plan.removed,1);
    plan.added += 1;
    assert!(store.cram_questions(&conn,&ids,Some(&plan),&knowledge,now).is_err());
    plan.added -= 1;
    let session = store.cram_questions(&conn,&ids,Some(&plan),&knowledge,now).unwrap().session.unwrap();
    assert!(session.starts_with("practice:cram:"));
    assert!(store.get(&conn,&knowledge,now).unwrap().is_some());
    store.apply(&conn,&session,PracticeAction::Abandon,&knowledge,now).unwrap();
    assert!(!store.is_open());
    assert_eq!(conn.total_changes(),before);
}

#[test]
fn exam_insights_track_case_lock_timeout_and_retroactive_tags() {
    use ash_core::insights::{exam_report,tag_error};
    let (_tmp,mut conn,knowledge)=setup_gmhs_and_knowledge();
    let t=1_750_000_000_000;
    let input=serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":600}"#).unwrap();
    let exam=create_study_session(&mut conn,input,&knowledge,t).unwrap();
    let sid=&exam.session.id;
    let id=exam.active_item.session_item_id;
    assert!(exam_report(&conn,sid).unwrap().items.is_empty());
    for (i,v) in [Some(1),Some(1),None,Some(2)].into_iter().enumerate() {
        update_session_item_draft(&mut conn,sid,1,v,Some(true),t+10+i as i64).unwrap();
    }
    lock_exam_case_step(&mut conn,sid,1,1,&knowledge,t+100).unwrap();
    observe_session_clock(&mut conn,sid,&knowledge,t+600_001).unwrap();
    let r=exam_report(&conn,sid).unwrap();
    assert_eq!(r.items[&id].changes,Some(2));
    assert_eq!(r.transitions,[0,0,1,0]);
    assert_eq!((r.changed,r.tracked,r.untagged),(1,1,1));
    assert!(r.blank>0);
    for tag in [Some("dose"),Some("other"),None] {
        assert_eq!(tag_error(&conn,sid,id,tag,t+601_000).unwrap(),1);
        assert_eq!(exam_report(&conn,sid).unwrap().items[&id].tag.as_deref(),tag);
    }
    conn.execute("DELETE FROM exam_item_insights WHERE item_id=?1",[id]).unwrap();
    tag_error(&conn,sid,id,Some("knowledge"),t+601_001).unwrap();
    let old=exam_report(&conn,sid).unwrap();
    assert_eq!(old.tracked,0);
    assert!(old.items[&id].first.is_none());
    assert!(tag_error(&conn,sid,id,Some("invalid"),t+601_002).is_err());
}

#[test]
fn studio_restores_both_generations_of_v1_without_backfilling_choices() {
    use ash_core::backup::{BackupOptions, create_backup_zip, restore_backup_zip};
    use ash_core::insights::{exam_report, tag_error};
    let (tmp,mut conn,knowledge) = setup_gmhs_and_knowledge();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let now = 1_750_000_000_000;
    let input = serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":600}"#).unwrap();
    let exam = create_study_session(&mut conn,input,&knowledge,now).unwrap();
    let sid = &exam.session.id;
    let item = exam.active_item.session_item_id;
    lock_exam_case_step(&mut conn,sid,1,1,&knowledge,now+10).unwrap();
    observe_session_clock(&mut conn,sid,&knowledge,now+600_100).unwrap();
    tag_error(&conn,sid,item,Some("reading"),now+601_000).unwrap();
    for old in [false,true] {
        if old { conn.execute_batch("DROP TABLE exam_item_insights").unwrap(); }
        let zip = layout.backups_dir.join(format!("exam-{old}.zip"));
        create_backup_zip(&conn,&layout,&zip,BackupOptions::default(),"2026-12-13T11:00:00Z").unwrap();
        drop(conn);
        restore_backup_zip(&layout,&zip).unwrap();
        conn = open_database(&layout.db_dir.join("anesthesia.sqlite"),&layout.backups_dir).unwrap();
        let report = exam_report(&conn,sid).unwrap();
        let row = &report.items[&item];
        assert_eq!(row.first, (!old).then_some(1));
        assert_eq!(row.tag.as_deref(), (!old).then_some("reading"));
    }
}

#[test]
fn question_ids_filter_deduplicates_ignores_missing_and_forces_flat_case_order() {
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let t0 = 1_750_000_000_000i64;

    let q2_id: i64 = conn
        .query_row(
            "SELECT id FROM questions WHERE external_id = 'LAB-Q2'",
            [],
            |r| r.get(0),
        )
        .unwrap();

    // Passing duplicate q2_id + missing IDs + keep_case_order=true must select only LAB-Q2 unlocked.
    let session = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Ôn câu sai".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![q2_id, q2_id, 999_999, -5],
            quick_mode: false,
        },
        &knowledge,
        t0,
    )
    .unwrap();

    assert!(!session.session.keep_case_order);
    assert_eq!(session.session.total_items, 1);
    assert_eq!(session.active_item.question_id, q2_id);
    assert_eq!(session.active_item.external_id, "LAB-Q2");
    assert!(!session.active_item.is_locked);

    // 0 valid active questions -> Err(StudySessionError::InvalidInput(_))
    let err = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: None,
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![999_999, -1],
            quick_mode: false,
        },
        &knowledge,
        t0 + 1_000,
    )
    .unwrap_err();
    assert!(matches!(err, StudySessionError::InvalidInput(_)));
}

#[test]
fn quick_mode_prioritizes_due_incorrect_unanswered_remaining_and_caps_truthfully() {
    use ash_core::qbank::session::{QuestionFilters, count_matching_questions};
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let t0 = 1_750_000_000_000i64;

    let q_id = |ext: &str| -> i64 {
        conn.query_row(
            "SELECT id FROM questions WHERE external_id = ?1",
            [ext],
            |r| r.get(0),
        )
        .unwrap()
    };
    let q2 = q_id("LAB-Q2");
    let q4 = q_id("LAB-Q4");
    let q5 = q_id("LAB-Q5");

    // Seed attempts:
    // - LAB-Q5: answered wrong -> due soon (we set due_epoch_ms <= t_check) -> Tier 0 (DueSrs)
    // - LAB-Q4: answered wrong -> we set due_epoch_ms > t_check -> Tier 1 (Incorrect, not due)
    // - LAB-Q2: answered right -> due_epoch_ms > t_check -> Tier 3 (Remaining active)
    // - LAB-Q1, LAB-Q3: unanswered -> Tier 2 (Unanswered)
    let seed = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: None,
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![q2, q4, q5],
            quick_mode: false,
        },
        &knowledge,
        t0,
    )
    .unwrap();

    for nav in &seed.nav_items {
        let correct_ord: i32 = conn
            .query_row(
                "SELECT ao.ordinal
                 FROM study_session_items ssi
                 JOIN answer_options ao ON ao.revision_id = ssi.question_revision_id
                 WHERE ssi.session_id = ?1 AND ssi.item_ordinal = ?2 AND ao.is_correct = 1",
                params![&seed.session.id, nav.item_ordinal],
                |r| r.get(0),
            )
            .unwrap();
        let chosen = if nav.question_id == q2 {
            correct_ord
        } else {
            (correct_ord % 4) + 1
        };
        submit_tutor_item(
            &mut conn,
            &seed.session.id,
            nav.item_ordinal,
            chosen,
            3_000,
            &knowledge,
            t0 + 1_000 + i64::from(nav.item_ordinal),
        )
        .unwrap();
    }

    let t_check = t0 + 10_000;
    conn.execute(
        "UPDATE srs_cards SET due_epoch_ms = ?1 WHERE question_id = ?2",
        params![t_check - 100, q5],
    )
    .unwrap();
    conn.execute(
        "UPDATE srs_cards SET due_epoch_ms = ?1 WHERE question_id IN (?2, ?3)",
        params![t_check + 86_400_000, q4, q2],
    )
    .unwrap();

    let count = count_matching_questions(
        &conn,
        &QuestionFilters {
            pool: QuestionPoolFilter::DueSrs,
            quick_mode: true,
            ..Default::default()
        },
        t_check,
    )
    .unwrap();
    assert_eq!(count.matched_count, 5);

    // Quick mode with limit 10 (exceeding 5 active) returns all 5 truthfully in priority order.
    let quick = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Phiên nhanh 10 câu".into()),
            pool: QuestionPoolFilter::DueSrs,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(10),
            keep_case_order: true,
            shuffle: true,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: true,
        },
        &knowledge,
        t_check,
    )
    .unwrap();

    assert!(!quick.session.keep_case_order);
    assert_eq!(quick.session.total_items, 5);
    let ordered_ext: Vec<&str> = quick
        .nav_items
        .iter()
        .map(|n| n.external_id.as_str())
        .collect();
    assert_eq!(
        ordered_ext,
        vec!["LAB-Q5", "LAB-Q4", "LAB-Q1", "LAB-Q3", "LAB-Q2"]
    );

    // Limit 3 picks only the top 3 tiers
    let quick3 = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Phiên nhanh 3 câu".into()),
            pool: QuestionPoolFilter::DueSrs,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(3),
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: true,
        },
        &knowledge,
        t_check + 100,
    )
    .unwrap();
    let ordered3: Vec<&str> = quick3
        .nav_items
        .iter()
        .map(|n| n.external_id.as_str())
        .collect();
    assert_eq!(ordered3, vec!["LAB-Q5", "LAB-Q4", "LAB-Q1"]);
}

#[test]
fn practice_cram_question_ids_is_read_only_and_auto_dismisses_submitted_sessions() {
    use ash_core::qbank::session::practice::{PracticeAction, PracticeStore};
    let (_tmp, conn, knowledge) = setup_gmhs_and_knowledge();
    let q2: i64 = conn
        .query_row(
            "SELECT id FROM questions WHERE external_id = 'LAB-Q2'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let q4: i64 = conn
        .query_row(
            "SELECT id FROM questions WHERE external_id = 'LAB-Q4'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let now = 1_750_000_000_000i64;
    let mut store = PracticeStore::default();

    conn.pragma_update(None, "query_only", true).unwrap();
    let before = conn.total_changes();

    // Direct cram works even when studio::eligible_ids would be empty, and keeps keep_case_order = false
    let cram = store
        .cram_question_ids(&conn, vec![q2, q4, 999_999], &knowledge, now)
        .unwrap();
    assert!(cram.session.id.starts_with("practice:cram:"));
    assert!(!cram.session.keep_case_order);
    assert_eq!(cram.session.total_items, 2);

    // While InProgress, creating another cram/practice session is rejected
    assert!(
        store
            .cram_question_ids(&conn, vec![q4], &knowledge, now + 100)
            .is_err()
    );

    // Submit both items so practice:cram transitions to Submitted
    let after1 = store
        .apply(
            &conn,
            &cram.session.id,
            PracticeAction::SubmitTutor {
                item_ordinal: 1,
                selected_option_ordinal: 1,
            },
            &knowledge,
            now + 200,
        )
        .unwrap()
        .unwrap();
    assert_eq!(after1.session.status, StudySessionStatus::InProgress);

    let after2 = store
        .apply(
            &conn,
            &cram.session.id,
            PracticeAction::SubmitTutor {
                item_ordinal: 2,
                selected_option_ordinal: 1,
            },
            &knowledge,
            now + 300,
        )
        .unwrap()
        .unwrap();
    assert_eq!(after2.session.status, StudySessionStatus::Submitted);

    // Submitted practice session is auto-dismissed on next cram_question_ids / create
    let next_cram = store
        .cram_question_ids(&conn, vec![q4], &knowledge, now + 400)
        .unwrap();
    assert_eq!(next_cram.session.total_items, 1);
    assert_ne!(next_cram.session.id, cram.session.id);

    // Finish next_cram and verify PracticeStore::create also auto-dismisses it
    store
        .apply(
            &conn,
            &next_cram.session.id,
            PracticeAction::Finish,
            &knowledge,
            now + 500,
        )
        .unwrap();
    let next_practice = store
        .create(
            &conn,
            CreateStudySessionInput {
                mode: StudyMode::Tutor,
                title: None,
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
            now + 600,
        )
        .unwrap();
    assert!(next_practice.session.id.starts_with("practice:"));

    assert_eq!(conn.total_changes(), before);
}

#[test]
fn studio_report_populates_optional_question_id_for_weak_question_rows() {
    use ash_core::studio::{Filter, report};
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let start = 1_750_000_000_000i64;
    let q4: i64 = conn
        .query_row(
            "SELECT id FROM questions WHERE external_id = 'LAB-Q4'",
            [],
            |r| r.get(0),
        )
        .unwrap();

    for i in 0..3 {
        let now = start + i * 10_000;
        let created = create_study_session(
            &mut conn,
            CreateStudySessionInput {
                mode: StudyMode::Tutor,
                title: None,
                pool: QuestionPoolFilter::All,
                module_external_ids: vec![],
                lesson_external_ids: vec![],
                lesson_keys: vec![],
                difficulties: vec![],
                question_limit: None,
                keep_case_order: false,
                shuffle: false,
                time_limit_seconds: None,
                question_ids: vec![q4],
                quick_mode: false,
            },
            &knowledge,
            now,
        )
        .unwrap();
        let correct_ord: i32 = conn
            .query_row(
                "SELECT ao.ordinal
                 FROM study_session_items ssi
                 JOIN answer_options ao ON ao.revision_id = ssi.question_revision_id
                 WHERE ssi.session_id = ?1 AND ssi.item_ordinal = 1 AND ao.is_correct = 1",
                [&created.session.id],
                |r| r.get(0),
            )
            .unwrap();
        let wrong_opt = (correct_ord % 4) + 1;
        submit_tutor_item(
            &mut conn,
            &created.session.id,
            1,
            wrong_opt,
            5_000,
            &knowledge,
            now + 100,
        )
        .unwrap();
    }

    let page = report(&mut conn, Filter::default(), start + 40_000).unwrap();
    assert_eq!(page.total, 1);
    assert_eq!(page.rows[0].question_id, Some(q4));
    let json = serde_json::to_value(&page.rows[0]).unwrap();
    assert_eq!(json.get("questionId").and_then(|v| v.as_i64()), Some(q4));
}

#[test]
fn quick_mode_with_zero_active_questions_returns_no_matching_questions() {
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    conn.execute("UPDATE question_heads SET availability = 'archived'", [])
        .unwrap();
    let err = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Phiên nhanh 5 câu".into()),
            pool: QuestionPoolFilter::DueSrs,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(5),
            keep_case_order: true,
            shuffle: true,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: true,
        },
        &knowledge,
        1_750_000_000_000,
    )
    .unwrap_err();
    assert!(matches!(err, StudySessionError::NoMatchingQuestions));
}

#[test]
fn practice_cram_question_ids_rejects_paused_empty_and_active_db_exam() {
    use ash_core::qbank::session::practice::{PracticeAction, PracticeStore};
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let q2: i64 = conn
        .query_row(
            "SELECT id FROM questions WHERE external_id = 'LAB-Q2'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let now = 1_750_000_000_000i64;
    let mut store = PracticeStore::default();

    // Empty list rejected
    let empty_err = store
        .cram_question_ids(&conn, vec![], &knowledge, now)
        .unwrap_err();
    assert!(matches!(empty_err, StudySessionError::InvalidInput(_)));

    // Paused practice session must NOT be auto-dismissed
    let draft = store
        .create(
            &conn,
            CreateStudySessionInput {
                mode: StudyMode::Tutor,
                title: None,
                pool: QuestionPoolFilter::All,
                module_external_ids: vec![],
                lesson_external_ids: vec![],
                lesson_keys: vec![],
                difficulties: vec![],
                question_limit: Some(1),
                keep_case_order: false,
                shuffle: false,
                time_limit_seconds: None,
                question_ids: vec![q2],
                quick_mode: false,
            },
            &knowledge,
            now,
        )
        .unwrap();
    store
        .apply(
            &conn,
            &draft.session.id,
            PracticeAction::Pause,
            &knowledge,
            now + 10,
        )
        .unwrap();
    let paused_err = store
        .cram_question_ids(&conn, vec![q2], &knowledge, now + 20)
        .unwrap_err();
    assert!(matches!(paused_err, StudySessionError::InvalidInput(_)));

    // Abandon draft, then create a persistent in-progress Exam in DB -> cram_question_ids rejected
    store
        .apply(
            &conn,
            &draft.session.id,
            PracticeAction::Abandon,
            &knowledge,
            now + 30,
        )
        .unwrap();
    create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: Some("Thi thử DB".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: Some(600),
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        now + 40,
    )
    .unwrap();
    let exam_err = store
        .cram_question_ids(&conn, vec![q2], &knowledge, now + 50)
        .unwrap_err();
    assert!(matches!(exam_err, StudySessionError::InvalidInput(_)));
}

#[test]
fn t08_readonly_exam_checks_do_not_mutate_expired_db_or_practice_sessions() {
    use ash_core::qbank::session::{
        find_active_in_progress_exam_id, has_unexpired_active_exam_readonly,
        practice::PracticeStore,
    };

    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let start_ms = 1_800_000_000_000i64;
    let exam = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: Some("Expired Exam Probe".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: Some(60),
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        start_ms,
    )
    .unwrap();

    // Unexpired at start_ms + 30s -> true
    assert!(has_unexpired_active_exam_readonly(&conn, start_ms + 30_000).unwrap());
    assert_eq!(
        find_active_in_progress_exam_id(&conn).unwrap().as_deref(),
        Some(exam.session.id.as_str())
    );

    // Expired at start_ms + 120s: read-only check returns false WITHOUT mutating DB!
    let changes_before = conn.total_changes();
    conn.pragma_update(None, "query_only", true).unwrap();
    assert!(!has_unexpired_active_exam_readonly(&conn, start_ms + 120_000).unwrap());
    assert_eq!(conn.total_changes(), changes_before);
    let status: String = conn
        .query_row(
            "SELECT status FROM study_sessions WHERE id = ?1",
            [&exam.session.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(status, "in_progress", "readonly check must not sweep/submit DB exam");
    conn.pragma_update(None, "query_only", false).unwrap();

    // Sweep DB exam so we can create an expired Practice Exam in RAM
    sweep_expired_exam_sessions(&mut conn, start_ms + 120_000).unwrap();
    assert_eq!(find_active_in_progress_exam_id(&conn).unwrap(), None);

    let mut practice = PracticeStore::default();
    let p_exam = practice
        .create(
            &conn,
            serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":60}"#).unwrap(),
            &knowledge,
            start_ms + 200_000,
        )
        .unwrap();
    assert!(practice.has_unexpired_exam_readonly(start_ms + 230_000));
    assert!(!practice.has_unexpired_exam_readonly(start_ms + 300_000));
    // PracticeStore in RAM must remain un-mutated (still in_progress at t + 230s)!
    assert!(practice.has_unexpired_exam_readonly(start_ms + 230_000));
    let _ = p_exam;
}

#[test]
fn list_study_sessions_prioritizes_active_exam_before_limit_200() {
    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let base_ms = 1_850_000_000_000i64;

    let exam = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: Some("Old Active Exam".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: Some(3600),
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        base_ms,
    )
    .unwrap();

    // Insert 255 newer Tutor sessions directly so they outnumber LIMIT 200
    let tx = conn.transaction().unwrap();
    for i in 1..=255i64 {
        let ts = base_ms + i * 1_000;
        let id = format!("tutor-newer-{i:03}");
        tx.execute(
            "INSERT INTO study_sessions (
                id, mode, title, status, keep_case_order, total_items, current_item_ordinal,
                started_epoch_ms, last_observed_epoch_ms, submitted_epoch_ms, answered_count,
                correct_count, incorrect_count, unanswered_count, created_at_utc, updated_at_utc
             ) VALUES (
                ?1, 'tutor', 'Tutor', 'submitted', 0, 1, 1, ?2, ?2, ?2, 1, 1, 0, 0,
                '2026-12-17T00:00:00Z', '2026-12-17T00:00:00Z'
             )",
            params![id, ts],
        )
        .unwrap();
    }
    tx.commit().unwrap();

    let listed = list_study_sessions(&conn, 200).unwrap();
    assert_eq!(listed.len(), 200);
    assert_eq!(
        listed[0].id, exam.session.id,
        "in-progress Exam must appear first even with 255 newer Tutor sessions"
    );
    assert_eq!(listed[1].id, "tutor-newer-255");
    assert_eq!(listed[2].id, "tutor-newer-254");
}

#[test]
fn previous_attempt_honors_reveal_gate_revision_match_ordering_and_index() {
    use ash_core::qbank::session::practice::{PracticeAction, PracticeStore};

    let (tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let t0 = 1_860_000_000_000i64;

    // 1. Tutor Session 1 on LAB-Q1 (item 1 of case): before submit -> None, after submit -> None (no prior attempt)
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
            question_limit: Some(5),
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0,
    )
    .unwrap();
    assert_eq!(tutor1.active_item.external_id, "LAB-Q1");
    assert_eq!(tutor1.active_item.previous_attempt, None);
    let q1_id = tutor1.active_item.question_id;
    let q1_rev1_id = tutor1.active_item.question_revision_id;
    let q2_id = tutor1.nav_items[1].question_id;

    let t1 = t0 + 5_000;
    let tutor1_sub = submit_tutor_item(&mut conn, &tutor1.session.id, 1, 1, 3_000, &knowledge, t1).unwrap();
    assert_eq!(tutor1_sub.active_item.is_correct, Some(false));
    assert_eq!(tutor1_sub.active_item.previous_attempt, None);

    // 2. Tutor Session 2 on same revision: hidden before grading, hidden on locked step, shown after grading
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
            question_limit: Some(5),
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0 + 10_000,
    )
    .unwrap();
    assert_eq!(tutor2.active_item.previous_attempt, None);
    let tutor2_locked = get_study_session_state(&mut conn, &tutor2.session.id, Some(2), &knowledge, t0 + 11_000).unwrap();
    assert!(tutor2_locked.active_item.is_locked);
    assert_eq!(tutor2_locked.active_item.previous_attempt, None);

    let t2 = t0 + 15_000;
    let tutor2_sub = submit_tutor_item(&mut conn, &tutor2.session.id, 1, 2, 4_000, &knowledge, t2).unwrap();
    assert_eq!(tutor2_sub.active_item.is_correct, Some(true));
    assert_eq!(
        tutor2_sub.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(1),
            is_correct: false,
            submitted_epoch_ms: t1,
            mode: StudyMode::Tutor,
        })
    );
    let prev_json = serde_json::to_value(&tutor2_sub.active_item.previous_attempt).unwrap();
    assert_eq!(prev_json["selectedOptionOrdinal"], 1);
    assert_eq!(prev_json["isCorrect"], false);
    assert_eq!(prev_json["submittedEpochMs"], t1);
    assert_eq!(prev_json["mode"], "tutor");

    // 3. Revisiting older Tutor Session 1 after Session 2 must still return None (never future attempts)
    let tutor1_revisited =
        get_study_session_state(&mut conn, &tutor1.session.id, Some(1), &knowledge, t0 + 16_000).unwrap();
    assert_eq!(tutor1_revisited.active_item.previous_attempt, None);

    // 4. Exam Session 3: hidden while in_progress (including after lock_exam_case_step), shown after finish
    let exam = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: Some("Exam 3".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(5),
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: Some(600),
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        t0 + 20_000,
    )
    .unwrap();
    assert_eq!(exam.active_item.previous_attempt, None);

    let exam_after_lock = lock_exam_case_step(&mut conn, &exam.session.id, 1, 2, &knowledge, t0 + 21_000).unwrap();
    assert_eq!(exam_after_lock.active_item.previous_attempt, None);
    let exam_step1_in_progress =
        get_study_session_state(&mut conn, &exam.session.id, Some(1), &knowledge, t0 + 22_000).unwrap();
    assert!(exam_step1_in_progress.active_item.is_submitted);
    assert_eq!(
        exam_step1_in_progress.active_item.previous_attempt, None,
        "Strict Exam Isolation must hide previousAttempt even on a locked/submitted case step before exam submit"
    );

    // Finish Exam (item 1 answered=2, item 2 unanswered!)
    let t3 = t0 + 25_000;
    let exam_done = finish_or_abandon_session(
        &mut conn,
        &exam.session.id,
        false,
        &BTreeMap::from([(1, 3_500)]),
        &knowledge,
        t3,
    )
    .unwrap();
    assert_eq!(
        exam_done.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(2),
            is_correct: true,
            submitted_epoch_ms: t2,
            mode: StudyMode::Tutor,
        })
    );

    // 5. Tutor Session 4 on LAB-Q2 after unanswered Exam attempt -> selected_option_ordinal = None, mode = Exam
    let tutor_q2 = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Tutor Q2".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![q2_id],
            quick_mode: false,
        },
        &knowledge,
        t0 + 30_000,
    )
    .unwrap();
    assert_eq!(tutor_q2.active_item.previous_attempt, None);
    let tutor_q2_sub = submit_tutor_item(&mut conn, &tutor_q2.session.id, 1, 3, 2_000, &knowledge, t0 + 31_000).unwrap();
    assert_eq!(
        tutor_q2_sub.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: None,
            is_correct: false,
            submitted_epoch_ms: t3,
            mode: StudyMode::Exam,
        })
    );

    // 6. Different revision (import v2 updating LAB-Q1 stem) -> hidden/None for attempts on old revision
    let mut v2 = GmhsSyntheticFixture::new();
    v2.set_edition(2);
    v2.set_question_stem("LAB-Q1", "Updated stem v2 for previousAttempt revision isolation");
    let zip_v2 = tmp.path().join("gmhs_v2_prev.zip");
    v2.write_zip(&zip_v2);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_v2, t0 + 40_000).unwrap();

    let tutor_rev2_a = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Rev2 A".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![q1_id],
            quick_mode: false,
        },
        &knowledge,
        t0 + 41_000,
    )
    .unwrap();
    assert_ne!(tutor_rev2_a.active_item.question_revision_id, q1_rev1_id);
    assert_eq!(tutor_rev2_a.active_item.previous_attempt, None);
    let t_r2_a = t0 + 42_000;
    let tutor_rev2_a_sub =
        submit_tutor_item(&mut conn, &tutor_rev2_a.session.id, 1, 1, 2_000, &knowledge, t_r2_a).unwrap();
    assert_eq!(
        tutor_rev2_a_sub.active_item.previous_attempt, None,
        "prior attempts on revision 1 must not match revision 2"
    );

    // Same timestamp tie-break on revision 2: rev2_b submitted at t_r2_a sees rev2_a; rev2_a still sees None
    let tutor_rev2_b = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Rev2 B".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![q1_id],
            quick_mode: false,
        },
        &knowledge,
        t0 + 41_500,
    )
    .unwrap();
    let tutor_rev2_b_sub =
        submit_tutor_item(&mut conn, &tutor_rev2_b.session.id, 1, 2, 2_500, &knowledge, t_r2_a).unwrap();
    assert_eq!(
        tutor_rev2_b_sub.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(1),
            is_correct: false,
            submitted_epoch_ms: t_r2_a,
            mode: StudyMode::Tutor,
        })
    );
    let tutor_rev2_a_again =
        get_study_session_state(&mut conn, &tutor_rev2_a.session.id, Some(1), &knowledge, t0 + 43_000).unwrap();
    assert_eq!(tutor_rev2_a_again.active_item.previous_attempt, None);

    // 7. Practice Tutor: hidden before submit, shows latest persisted attempt after submit
    let mut practice = PracticeStore::default();
    let p_state = practice
        .create(
            &conn,
            CreateStudySessionInput {
                mode: StudyMode::Tutor,
                title: Some("Practice Q1".into()),
                pool: QuestionPoolFilter::All,
                module_external_ids: vec![],
                lesson_external_ids: vec![],
                lesson_keys: vec![],
                difficulties: vec![],
                question_limit: Some(1),
                keep_case_order: false,
                shuffle: false,
                time_limit_seconds: None,
                question_ids: vec![q1_id],
                quick_mode: false,
            },
            &knowledge,
            t0 + 44_000,
        )
        .unwrap();
    assert_eq!(p_state.active_item.previous_attempt, None);
    let p_sub = practice
        .apply(
            &conn,
            &p_state.session.id,
            PracticeAction::SubmitTutor {
                item_ordinal: 1,
                selected_option_ordinal: 2,
            },
            &knowledge,
            t0 + 45_000,
        )
        .unwrap()
        .unwrap();
    assert_eq!(
        p_sub.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(2),
            is_correct: true,
            submitted_epoch_ms: t_r2_a,
            mode: StudyMode::Tutor,
        })
    );

    // 8. Verify EXPLAIN QUERY PLAN uses idx_answer_attempts_question
    let mut plan_stmt = conn
        .prepare(
            "EXPLAIN QUERY PLAN
             SELECT selected_option_ordinal, is_correct, submitted_epoch_ms, mode
             FROM answer_attempts
             WHERE question_id = ?1
               AND question_revision_id = ?2
               AND session_item_id <> ?3
               AND (submitted_epoch_ms < ?4 OR (submitted_epoch_ms = ?4 AND id < ?5))
             ORDER BY submitted_epoch_ms DESC, id DESC
             LIMIT 1",
        )
        .unwrap();
    let plan_details: Vec<String> = plan_stmt
        .query_map(params![q1_id, q1_rev1_id, 999999i64, t3, 999999i64], |r| {
            r.get::<_, String>(3)
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert!(
        plan_details
            .iter()
            .any(|line| line.contains("idx_answer_attempts_question")),
        "expected query plan to use idx_answer_attempts_question, got: {plan_details:?}"
    );
}

#[test]
fn practice_previous_attempt_enforces_grading_upper_bound_including_same_ms_and_exam() {
    use ash_core::qbank::session::practice::{PracticeAction, PracticeStore};

    let (_tmp, mut conn, knowledge) = setup_gmhs_and_knowledge();
    let t0 = 1_870_000_000_000i64;
    let q_ids: Vec<i64> = {
        let mut stmt = conn
            .prepare("SELECT id FROM questions ORDER BY external_id ASC")
            .unwrap();
        stmt.query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    };
    assert_eq!(q_ids.len(), 5);
    let (q1, q2, q3, q4, q5) = (q_ids[0], q_ids[1], q_ids[2], q_ids[3], q_ids[4]);

    let make_input = |mode: StudyMode, ids: Vec<i64>, time_limit: Option<i64>| CreateStudySessionInput {
        mode,
        title: None,
        pool: QuestionPoolFilter::All,
        module_external_ids: vec![],
        lesson_external_ids: vec![],
        lesson_keys: vec![],
        difficulties: vec![],
        question_limit: None,
        keep_case_order: false,
        shuffle: false,
        time_limit_seconds: time_limit,
        question_ids: ids,
        quick_mode: false,
    };

    let ord_of = |dto: &ash_core::qbank::session::StudySessionStateDto, qid: i64| {
        dto.nav_items
            .iter()
            .find(|n| n.question_id == qid)
            .unwrap()
            .item_ordinal
    };

    // 1. Exact repro: Practice Tutor graded at t0+1000, real Tutor submitted at t0+5000,
    // re-reading Practice at t0+6000 must still return None (never leak the later attempt) and write 0 rows.
    let mut practice = PracticeStore::default();
    let before_writes = conn.total_changes();
    conn.pragma_update(None, "query_only", true).unwrap();
    let p1 = practice
        .create(&conn, make_input(StudyMode::Tutor, vec![q1, q2], None), &knowledge, t0)
        .unwrap();
    assert_eq!(p1.active_item.previous_attempt, None);
    let p1_q1_ord = ord_of(&p1, q1);
    let p1_graded = practice
        .apply(
            &conn,
            &p1.session.id,
            PracticeAction::SubmitTutor {
                item_ordinal: p1_q1_ord,
                selected_option_ordinal: 2,
            },
            &knowledge,
            t0 + 1_000,
        )
        .unwrap()
        .unwrap();
    assert_eq!(p1_graded.active_item.question_id, q1);
    assert_eq!(p1_graded.active_item.previous_attempt, None);
    assert_eq!(conn.total_changes(), before_writes);

    conn.pragma_update(None, "query_only", false).unwrap();
    let real_later = create_study_session(
        &mut conn,
        make_input(StudyMode::Tutor, vec![q1], None),
        &knowledge,
        t0 + 4_000,
    )
    .unwrap();
    submit_tutor_item(&mut conn, &real_later.session.id, 1, 1, 2_000, &knowledge, t0 + 5_000)
        .unwrap();

    let after_real_writes = conn.total_changes();
    conn.pragma_update(None, "query_only", true).unwrap();
    let p1_reread = practice
        .get(&conn, &knowledge, t0 + 6_000)
        .unwrap()
        .unwrap();
    assert_eq!(p1_reread.active_item.question_id, q1);
    assert_eq!(
        p1_reread.active_item.previous_attempt, None,
        "re-reading a practice item must never expose a real attempt submitted after practice grading"
    );
    assert_eq!(
        practice
            .apply(&conn, &p1.session.id, PracticeAction::Abandon, &knowledge, t0 + 6_100)
            .unwrap(),
        None
    );
    assert_eq!(conn.total_changes(), after_real_writes);

    // 2. Prior real attempt still shown + same-ms real attempt BEFORE is shown while same-ms AFTER is excluded.
    conn.pragma_update(None, "query_only", false).unwrap();
    let t_same = t0 + 10_000;
    // Prior attempt on q2 strictly before t_same
    let real_q2_prior = create_study_session(
        &mut conn,
        make_input(StudyMode::Tutor, vec![q2], None),
        &knowledge,
        t0 + 7_000,
    )
    .unwrap();
    submit_tutor_item(&mut conn, &real_q2_prior.session.id, 1, 3, 2_000, &knowledge, t0 + 8_000)
        .unwrap();

    // Same-ms attempt on q1 committed BEFORE practice grading at t_same
    let real_q1_same_before = create_study_session(
        &mut conn,
        make_input(StudyMode::Tutor, vec![q1], None),
        &knowledge,
        t0 + 9_000,
    )
    .unwrap();
    submit_tutor_item(
        &mut conn,
        &real_q1_same_before.session.id,
        1,
        2,
        2_500,
        &knowledge,
        t_same,
    )
    .unwrap();

    let before_p2 = conn.total_changes();
    conn.pragma_update(None, "query_only", true).unwrap();
    let p2 = practice
        .create(
            &conn,
            make_input(StudyMode::Tutor, vec![q1, q2, q3], None),
            &knowledge,
            t0 + 9_500,
        )
        .unwrap();
    let (p2_q1_ord, p2_q2_ord, p2_q3_ord) = (ord_of(&p2, q1), ord_of(&p2, q2), ord_of(&p2, q3));
    let p2_q1 = practice
        .apply(
            &conn,
            &p2.session.id,
            PracticeAction::SubmitTutor {
                item_ordinal: p2_q1_ord,
                selected_option_ordinal: 1,
            },
            &knowledge,
            t_same,
        )
        .unwrap()
        .unwrap();
    assert_eq!(p2_q1.active_item.question_id, q1);
    assert_eq!(
        p2_q1.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(2),
            is_correct: true,
            submitted_epoch_ms: t_same,
            mode: StudyMode::Tutor,
        }),
        "same-ms persisted attempt already committed before practice grading must be visible"
    );
    let p2_q2 = practice
        .apply(
            &conn,
            &p2.session.id,
            PracticeAction::SubmitTutor {
                item_ordinal: p2_q2_ord,
                selected_option_ordinal: 1,
            },
            &knowledge,
            t_same,
        )
        .unwrap()
        .unwrap();
    assert_eq!(p2_q2.active_item.question_id, q2);
    assert_eq!(
        p2_q2.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(3),
            is_correct: true,
            submitted_epoch_ms: t0 + 8_000,
            mode: StudyMode::Tutor,
        }),
        "earlier real attempt must remain visible in practice"
    );
    // Grade q3 at t_same when q3 has zero prior attempts
    let p2_q3 = practice
        .apply(
            &conn,
            &p2.session.id,
            PracticeAction::SubmitTutor {
                item_ordinal: p2_q3_ord,
                selected_option_ordinal: 4,
            },
            &knowledge,
            t_same,
        )
        .unwrap()
        .unwrap();
    assert_eq!(p2_q3.active_item.question_id, q3);
    assert_eq!(p2_q3.active_item.previous_attempt, None);
    assert_eq!(conn.total_changes(), before_p2);

    // Now insert real attempts on q1 and q3 AT THE EXACT SAME MILLISECOND t_same AFTER practice grading
    conn.pragma_update(None, "query_only", false).unwrap();
    let real_same_after = create_study_session(
        &mut conn,
        make_input(StudyMode::Tutor, vec![q1, q3], None),
        &knowledge,
        t0 + 9_600,
    )
    .unwrap();
    let (rsa_q1_ord, rsa_q3_ord) = (ord_of(&real_same_after, q1), ord_of(&real_same_after, q3));
    submit_tutor_item(
        &mut conn,
        &real_same_after.session.id,
        rsa_q1_ord,
        3,
        2_000,
        &knowledge,
        t_same,
    )
    .unwrap();
    submit_tutor_item(
        &mut conn,
        &real_same_after.session.id,
        rsa_q3_ord,
        1,
        2_000,
        &knowledge,
        t_same,
    )
    .unwrap();

    let before_p2_reread = conn.total_changes();
    conn.pragma_update(None, "query_only", true).unwrap();
    let p2_q1_after = practice
        .apply(
            &conn,
            &p2.session.id,
            PracticeAction::OpenItem { item_ordinal: p2_q1_ord },
            &knowledge,
            t0 + 11_000,
        )
        .unwrap()
        .unwrap();
    assert_eq!(p2_q1_after.active_item.question_id, q1);
    assert_eq!(
        p2_q1_after.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(2),
            is_correct: true,
            submitted_epoch_ms: t_same,
            mode: StudyMode::Tutor,
        }),
        "same-ms attempt inserted AFTER practice grading must NOT override the prior attempt"
    );
    let p2_q3_after = practice
        .apply(
            &conn,
            &p2.session.id,
            PracticeAction::OpenItem { item_ordinal: p2_q3_ord },
            &knowledge,
            t0 + 11_100,
        )
        .unwrap()
        .unwrap();
    assert_eq!(p2_q3_after.active_item.question_id, q3);
    assert_eq!(
        p2_q3_after.active_item.previous_attempt, None,
        "same-ms attempt inserted AFTER practice grading on an unseen question must NOT leak"
    );
    assert_eq!(
        practice
            .apply(&conn, &p2.session.id, PracticeAction::Dismiss, &knowledge, t0 + 11_200)
            .unwrap(),
        None
    );
    assert_eq!(conn.total_changes(), before_p2_reread);

    // 3. Submitted Practice Exam: shows prior & same-ms-before attempts, hides later & same-ms-after attempts.
    conn.pragma_update(None, "query_only", false).unwrap();
    let t_exam_prior = t0 + 20_000;
    let t_exam_finish = t0 + 25_000;
    let real_q4_prior = create_study_session(
        &mut conn,
        make_input(StudyMode::Tutor, vec![q4], None),
        &knowledge,
        t0 + 19_000,
    )
    .unwrap();
    submit_tutor_item(
        &mut conn,
        &real_q4_prior.session.id,
        1,
        2,
        2_000,
        &knowledge,
        t_exam_prior,
    )
    .unwrap();
    let real_q5_same_before = create_study_session(
        &mut conn,
        make_input(StudyMode::Tutor, vec![q5], None),
        &knowledge,
        t0 + 21_000,
    )
    .unwrap();
    submit_tutor_item(
        &mut conn,
        &real_q5_same_before.session.id,
        1,
        1,
        2_000,
        &knowledge,
        t_exam_finish,
    )
    .unwrap();

    let before_p_exam = conn.total_changes();
    conn.pragma_update(None, "query_only", true).unwrap();
    let p_exam = practice
        .create(
            &conn,
            make_input(StudyMode::Exam, vec![q4, q5], Some(600)),
            &knowledge,
            t0 + 22_000,
        )
        .unwrap();
    let (pe_q4_ord, pe_q5_ord) = (ord_of(&p_exam, q4), ord_of(&p_exam, q5));
    assert_eq!(p_exam.active_item.previous_attempt, None);
    let _p_exam_done = practice
        .apply(
            &conn,
            &p_exam.session.id,
            PracticeAction::Finish,
            &knowledge,
            t_exam_finish,
        )
        .unwrap()
        .unwrap();
    let p_exam_q4 = practice
        .apply(
            &conn,
            &p_exam.session.id,
            PracticeAction::OpenItem { item_ordinal: pe_q4_ord },
            &knowledge,
            t_exam_finish,
        )
        .unwrap()
        .unwrap();
    assert_eq!(p_exam_q4.active_item.question_id, q4);
    assert_eq!(
        p_exam_q4.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(2),
            is_correct: false,
            submitted_epoch_ms: t_exam_prior,
            mode: StudyMode::Tutor,
        })
    );
    let p_exam_q5 = practice
        .apply(
            &conn,
            &p_exam.session.id,
            PracticeAction::OpenItem { item_ordinal: pe_q5_ord },
            &knowledge,
            t_exam_finish,
        )
        .unwrap()
        .unwrap();
    assert_eq!(p_exam_q5.active_item.question_id, q5);
    assert_eq!(
        p_exam_q5.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(1),
            is_correct: false,
            submitted_epoch_ms: t_exam_finish,
            mode: StudyMode::Tutor,
        })
    );
    assert_eq!(conn.total_changes(), before_p_exam);

    // Submit real attempts after Practice Exam finish (q4 strictly later, q5 same-ms after)
    conn.pragma_update(None, "query_only", false).unwrap();
    let real_after_exam = create_study_session(
        &mut conn,
        make_input(StudyMode::Tutor, vec![q4, q5], None),
        &knowledge,
        t0 + 23_000,
    )
    .unwrap();
    let (rae_q4_ord, rae_q5_ord) = (ord_of(&real_after_exam, q4), ord_of(&real_after_exam, q5));
    submit_tutor_item(
        &mut conn,
        &real_after_exam.session.id,
        rae_q4_ord,
        1,
        2_000,
        &knowledge,
        t0 + 30_000,
    )
    .unwrap();
    submit_tutor_item(
        &mut conn,
        &real_after_exam.session.id,
        rae_q5_ord,
        2,
        2_000,
        &knowledge,
        t_exam_finish,
    )
    .unwrap();

    let before_p_exam_reread = conn.total_changes();
    conn.pragma_update(None, "query_only", true).unwrap();
    let p_exam_q5_reread = practice
        .get(&conn, &knowledge, t0 + 31_000)
        .unwrap()
        .unwrap();
    assert_eq!(p_exam_q5_reread.active_item.question_id, q5);
    assert_eq!(
        p_exam_q5_reread.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(1),
            is_correct: false,
            submitted_epoch_ms: t_exam_finish,
            mode: StudyMode::Tutor,
        })
    );
    let p_exam_q4_reread = practice
        .apply(
            &conn,
            &p_exam.session.id,
            PracticeAction::OpenItem { item_ordinal: pe_q4_ord },
            &knowledge,
            t0 + 31_100,
        )
        .unwrap()
        .unwrap();
    assert_eq!(p_exam_q4_reread.active_item.question_id, q4);
    assert_eq!(
        p_exam_q4_reread.active_item.previous_attempt,
        Some(PreviousAttemptDto {
            selected_option_ordinal: Some(2),
            is_correct: false,
            submitted_epoch_ms: t_exam_prior,
            mode: StudyMode::Tutor,
        })
    );
    assert_eq!(conn.total_changes(), before_p_exam_reread);
}
