mod common;

use std::collections::BTreeMap;

use ash_core::db::open_database;
use ash_core::insights;
use ash_core::knowledge::KnowledgeIndex;
use ash_core::qbank::importer::import_gmhs_zip;
use ash_core::qbank::preview::{get_active_question_preview, list_active_questions_preview};
use ash_core::qbank::session::practice::{PracticeAction, PracticeStore};
use ash_core::qbank::session::{
    CreateStudySessionInput, QBankLessonKey, QuestionFilters, QuestionPoolFilter, StudyMode,
    StudySessionError, StudySessionStatus, count_matching_questions, create_study_session,
    finish_or_abandon_session, submit_tutor_item, update_session_item_draft,
};
use ash_core::studio;
use ash_core::svg::AshSvgRenderer;
use ash_storage::resolve_windows_data_root;
use common::gmhs_fixture::GmhsSyntheticFixture;
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use tempfile::tempdir;

fn make_question_json(id: &str, module_id: &str, lesson_id: &str, stem: &str) -> Value {
    json!({
        "id": id,
        "status": "published",
        "isSampleSeed": false,
        "moduleId": module_id,
        "lessonId": lesson_id,
        "tags": ["abstract", "synthetic"],
        "difficulty": 3,
        "stem": stem,
        "keyInfoPhrases": ["mock"],
        "stemImageIds": [],
        "attendingTip": "Tip",
        "options": [
            {"id": "A", "text": "Đáp án A", "isCorrect": true, "rationale": "Đúng."},
            {"id": "B", "text": "Đáp án B", "isCorrect": false, "rationale": "Sai B."},
            {"id": "C", "text": "Đáp án C", "isCorrect": false, "rationale": "Sai C."},
            {"id": "D", "text": "Đáp án D", "isCorrect": false, "rationale": "Sai D."}
        ],
        "keyLearningPoint": "Điểm chính.",
        "explanationImageIds": [],
        "referenceSource": "Tài liệu tổng hợp.",
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null
    })
}

fn build_source_fixture(
    catalog_id: &str,
    modules: &[(&str, i64, &str, i64)],
    lessons: &[(&str, &str, &str, i64)],
    questions: &[(&str, &str, &str, &str)],
) -> GmhsSyntheticFixture {
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.manifest["catalogId"] = json!(catalog_id);
    fixture.taxonomy["modules"] = Value::Array(
        modules
            .iter()
            .map(|(id, code, name, order)| {
                json!({
                    "id": id,
                    "code": code,
                    "name": name,
                    "isSystemSeed": false,
                    "orderIndex": order,
                    "createdAt": "2030-01-01T00:00:00Z",
                    "updatedAt": "2030-01-01T00:00:00Z",
                    "deletedAt": null
                })
            })
            .collect(),
    );
    fixture.taxonomy["lessons"] = Value::Array(
        lessons
            .iter()
            .map(|(id, module_id, name, order)| {
                json!({
                    "id": id,
                    "moduleId": module_id,
                    "name": name,
                    "orderIndex": order,
                    "createdAt": "2030-01-01T00:00:00Z",
                    "updatedAt": "2030-01-01T00:00:00Z",
                    "deletedAt": null
                })
            })
            .collect(),
    );
    fixture.sync_bundle["payload"]["questions"] = Value::Array(
        questions
            .iter()
            .map(|(id, module_id, lesson_id, stem)| {
                make_question_json(id, module_id, lesson_id, stem)
            })
            .collect(),
    );
    fixture.case_registry["cases"] = json!({});
    fixture.case_registry["items"] = json!({});
    fixture.media_manifest["assets"] = json!([]);
    fixture.media_manifest["bindings"] = json!([]);
    fixture.media_manifest["v12FallbackMap"] = json!({});
    fixture.media_bytes_by_path.clear();
    fixture.revisions_index["entries"] = json!([]);
    fixture
}

fn setup_two_sources_shared_module() -> (tempfile::TempDir, Connection, KnowledgeIndex) {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let mut src1 = build_source_fixture(
        "GMHS-MASTER",
        &[("LAB-M1", 1, "Đường thở chuẩn", 1)],
        &[("LAB-L1", "LAB-M1", "Đặt nội khí quản", 1)],
        &[
            ("S1-Q1", "LAB-M1", "LAB-L1", "Câu đường thở nguồn 1 số 1"),
            ("S1-Q2", "LAB-M1", "LAB-L1", "Câu đường thở nguồn 1 số 2"),
            ("S1-Q3", "LAB-M1", "LAB-L1", "Câu đường thở nguồn 1 số 3"),
            ("S1-Q4", "LAB-M1", "LAB-L1", "Câu đường thở nguồn 1 bỏ trống"),
        ],
    );
    let zip1 = tmp.path().join("gmhs_master.zip");
    src1.write_zip(&zip1);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip1, 1_893_456_000_000).unwrap();

    let mut src2 = build_source_fixture(
        "GMHS-EXP-2026",
        &[("LAB-M1", 1, "Đường thở — Bổ sung", 1)],
        &[("LAB-L1", "LAB-M1", "Đặt nội khí quản — Bổ sung", 1)],
        &[
            ("S2-Q1", "LAB-M1", "LAB-L1", "Câu đường thở nguồn 2 số 1"),
            ("S2-Q2", "LAB-M1", "LAB-L1", "Câu đường thở nguồn 2 số 2"),
            ("S2-Q3", "LAB-M1", "LAB-L1", "Câu đường thở nguồn 2 số 3"),
        ],
    );
    let zip2 = tmp.path().join("gmhs_exp_2026.zip");
    src2.write_zip(&zip2);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip2, 1_893_456_001_000).unwrap();

    let knowledge = KnowledgeIndex::empty();
    (tmp, conn, knowledge)
}

#[test]
fn scenario_a_studio_merges_shared_module_across_two_sources() {
    let (_tmp, mut conn, knowledge) = setup_two_sources_shared_module();
    let now = 1_760_000_000_000_i64;

    let session = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: Some("Phiên đa nguồn".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: Some(600),
            question_ids: vec![],
            quick_mode: false,
        },
        &knowledge,
        now,
    )
    .unwrap();

    assert_eq!(session.nav_items.len(), 7);
    let sid = session.session.id.clone();

    // Nguồn 1: làm 3 câu (1/3 đúng: S1-Q1 đúng, S1-Q2/S1-Q3 sai), bỏ trống S1-Q4.
    // Nguồn 2: làm 3 câu (1/3 đúng: S2-Q1 đúng, S2-Q2/S2-Q3 sai).
    let mut focus = BTreeMap::new();
    for (idx, item) in session.nav_items.iter().enumerate() {
        let selected = match item.external_id.as_str() {
            "S1-Q1" | "S2-Q1" => Some(1),                     // đúng (A)
            "S1-Q2" | "S1-Q3" | "S2-Q2" | "S2-Q3" => Some(2), // sai (B)
            "S1-Q4" => None,                                  // bỏ trống
            other => panic!("unexpected external_id {other}"),
        };
        if let Some(opt) = selected {
            update_session_item_draft(
                &mut conn,
                &sid,
                item.item_ordinal,
                Some(opt),
                None,
                now + 1_000 + (idx as i64) * 1_000,
            )
            .unwrap();
            focus.insert(item.item_ordinal, 5_000_i64);
        }
    }
    finish_or_abandon_session(&mut conn, &sid, false, &focus, &knowledge, now + 20_000).unwrap();

    let report_now = now + 30_000;
    let page = studio::report(&mut conn, studio::Filter::default(), report_now).unwrap();

    assert_eq!(
        page.topics.len(),
        1,
        "page.topics phải gom LAB-M1 thành 1 khóa duy nhất, thực tế: {:?}",
        page.topics
    );
    assert_eq!(
        page.topics.get("LAB-M1").map(String::as_str),
        Some("Đường thở — Bổ sung")
    );
    assert_eq!(page.lessons.len(), 1);
    assert_eq!(
        page.lessons.get("LAB-M1/LAB-L1").map(String::as_str),
        Some("Đặt nội khí quản — Bổ sung")
    );
    assert_eq!(page.under_sampled, 0);
    assert_eq!(page.samples, 6);
    assert_eq!(page.total, 6);
    assert_eq!(page.skipped, 1);
    assert!(
        page.rows
            .iter()
            .all(|row| row.reasons == vec!["Chuyên đề yếu · 2/6 câu đúng (33%)".to_string()]),
        "lý do thực tế: {:?}",
        page.rows
            .iter()
            .map(|r| (&r.title, &r.reasons))
            .collect::<Vec<_>>()
    );
    assert!(
        page.rows
            .iter()
            .all(|row| row.topic == "Đường thở — Bổ sung")
    );

    let filtered = studio::report(
        &mut conn,
        studio::Filter {
            module: "LAB-M1".into(),
            ..Default::default()
        },
        report_now,
    )
    .unwrap();
    assert_eq!(filtered.total, 6);
    assert_eq!(filtered.skipped, 1);

    let filtered_lesson = studio::report(
        &mut conn,
        studio::Filter {
            module: "LAB-M1".into(),
            lesson: "LAB-M1/LAB-L1".into(),
            ..Default::default()
        },
        report_now,
    )
    .unwrap();
    assert_eq!(filtered_lesson.total, 6);
    assert_eq!(filtered_lesson.skipped, 1);
}

#[test]
fn scenario_a_exam_insights_groups_times_by_module_external_id() {
    let (_tmp, mut conn, knowledge) = setup_two_sources_shared_module();
    let now = 1_760_000_000_000_i64;

    let qids_both: Vec<i64> = {
        let mut stmt = conn
            .prepare(
                "SELECT id FROM questions WHERE external_id IN ('S1-Q1','S1-Q2','S2-Q1','S2-Q2') ORDER BY id",
            )
            .unwrap();
        stmt.query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    assert_eq!(qids_both.len(), 4);

    let mixed_exam = create_study_session(
        &mut conn,
        CreateStudySessionInput {
            mode: StudyMode::Exam,
            title: Some("Đề trộn đích danh 2 nguồn".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: Some(600),
            question_ids: qids_both,
            quick_mode: false,
        },
        &knowledge,
        now + 1_000,
    )
    .unwrap();
    let mixed_sid = mixed_exam.session.id.clone();
    assert_eq!(mixed_exam.nav_items.len(), 4);

    let mut focus = BTreeMap::new();
    for item in &mixed_exam.nav_items {
        update_session_item_draft(
            &mut conn,
            &mixed_sid,
            item.item_ordinal,
            Some(1),
            None,
            now + 2_000,
        )
        .unwrap();
        focus.insert(item.item_ordinal, 10_000_i64);
    }
    finish_or_abandon_session(&mut conn, &mixed_sid, false, &focus, &knowledge, now + 50_000)
        .unwrap();

    let report = insights::exam_report(&conn, &mixed_sid).unwrap();
    assert_eq!(
        report.times.len(),
        1,
        "report.times phải gom thành 1 chuyên đề duy nhất, thực tế: {:?}",
        report.times
    );
    assert_eq!(
        report.times.get("Đường thở — Bổ sung"),
        Some(&(40_000, 4))
    );
}

#[test]
fn scenario_b_orphan_lesson_survives_preview_and_studio() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let knowledge = KnowledgeIndex::empty();

    let mut src1 = build_source_fixture(
        "GMHS-ORPHAN-BASE",
        &[("M1", 1, "Học phần 1", 1)],
        &[("L1", "M1", "Bài 1", 1)],
        &[("Q-NORMAL", "M1", "L1", "Câu bình thường")],
    );
    let zip1 = tmp.path().join("orphan_base.zip");
    src1.write_zip(&zip1);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip1, 1_893_456_000_000).unwrap();

    let hex = "c".repeat(64);
    conn.pragma_update(None, "foreign_keys", "OFF").unwrap();
    let orphan_qid: i64 = {
        let tx = conn.transaction().unwrap();
        let source_id: i64 = tx
            .query_row("SELECT id FROM qbank_sources LIMIT 1", [], |r| r.get(0))
            .unwrap();
        let release_id: i64 = tx
            .query_row("SELECT MAX(id) + 1 FROM qbank_releases", [], |r| r.get(0))
            .unwrap();
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                ?1, ?2, 2, '1.0.1', 'active-only',
                '2030-01-02T00:00:00Z', ?3, ?3, ?3, ?3,
                '2030-01-02T00:00:00Z', '{}', 0, 1
             )",
            params![release_id, source_id, &hex],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES (?1, 'M1', 1, 'Học phần 1', 0, 1, '2030-01-02T00:00:00Z', '2030-01-02T00:00:00Z')",
            [release_id],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO questions (source_id, external_id) VALUES (?1, 'Q-ORPHAN')",
            [source_id],
        )
        .unwrap();
        let qid = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO question_revisions (
                question_id, source_id, origin_release_id, revision_number,
                origin_kind, predecessor_id, case_revision_id,
                module_external_id, lesson_external_id, difficulty,
                stem, attending_tip, key_learning_point, reference_source, presentation_sha256
             ) VALUES (
                ?1, ?2, ?3, 1, 'original_import', NULL, NULL,
                'M1', 'L-MISSING', 3, 'Câu thiếu dòng qbank_lessons', 'Tip', 'Key', 'Ref', ?4
             )",
            params![qid, source_id, release_id, &hex],
        )
        .unwrap();
        let rev_id = tx.last_insert_rowid();
        for (ord, lbl) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
            tx.execute(
                "INSERT INTO answer_options (
                    revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                 ) VALUES (?1, ?2, ?3, 'Opt', ?4, 'Rat')",
                params![rev_id, ord, lbl, i64::from(ord == 1)],
            )
            .unwrap();
        }
        tx.execute(
            "INSERT INTO qbank_release_questions (
                release_id, source_id, question_id, revision_id, source_ordinal,
                source_record_sha256, source_revision_external_id, live_revision_external_id,
                academic_lifecycle, source_created_at, source_updated_at
             ) VALUES (
                ?1, ?2, ?3, ?4, 1, ?5, 'orig', 'live', 'official',
                '2030-01-02T00:00:00Z', '2030-01-02T00:00:00Z'
             )",
            params![release_id, source_id, qid, rev_id, &hex],
        )
        .unwrap();
        tx.execute(
            "UPDATE qbank_releases SET is_published = 1 WHERE id = ?1",
            [release_id],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO question_heads (
                question_id, active_revision_id, upstream_revision_id, availability
             ) VALUES (?1, ?2, ?2, 'active')",
            params![qid, rev_id],
        )
        .unwrap();
        tx.commit().unwrap();
        qid
    };
    conn.pragma_update(None, "foreign_keys", "ON").unwrap();

    // 1. preview::list_active_questions_preview trả đủ câu và xếp câu thiếu bài sau câu có bài.
    let list = list_active_questions_preview(&conn, 50, 0).unwrap();
    let list_ids: Vec<&str> = list.iter().map(|i| i.external_id.as_str()).collect();
    assert_eq!(list_ids, vec!["Q-NORMAL", "Q-ORPHAN"]);
    assert_eq!(list[1].lesson_name, "");

    // 2. preview::get_active_question_preview trả Some với lesson_name == "".
    let detail = get_active_question_preview(&conn, orphan_qid, &knowledge).unwrap();
    assert!(detail.is_some());
    assert_eq!(detail.unwrap().lesson_name, "");

    // 3. studio::report giữ Q-ORPHAN với lesson == "" và không tạo tùy chọn bài rỗng.
    let now = 1_760_000_000_000_i64;
    let sess = create_study_session(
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
            question_ids: vec![orphan_qid],
            quick_mode: false,
        },
        &knowledge,
        now,
    )
    .unwrap();
    let submitted = submit_tutor_item(
        &mut conn,
        &sess.session.id,
        1,
        1,
        95_000,
        &knowledge,
        now + 1_000,
    )
    .unwrap();
    assert_eq!(submitted.session.status, StudySessionStatus::Submitted);

    let page = studio::report(&mut conn, studio::Filter::default(), now + 5_000).unwrap();
    let orphan_row = page
        .rows
        .iter()
        .find(|r| r.question_id == Some(orphan_qid));
    assert!(orphan_row.is_some());
    assert_eq!(orphan_row.unwrap().lesson, "");
    assert!(
        page.lessons.values().all(|label| !label.is_empty()),
        "page.lessons không được chứa nhãn bài rỗng: {:?}",
        page.lessons
    );

    // 4. Lọc tường minh bằng lesson_keys cho bài không có trong qbank_lessons trả 0 câu.
    let missing_key_count = count_matching_questions(
        &conn,
        &QuestionFilters {
            pool: QuestionPoolFilter::All,
            lesson_keys: vec![QBankLessonKey {
                module_external_id: "M1".into(),
                lesson_external_id: "L-MISSING".into(),
            }],
            ..Default::default()
        },
        now + 6_000,
    )
    .unwrap();
    assert_eq!(missing_key_count.matched_count, 0);
}

#[test]
fn scenario_b_lesson_keys_filters_precisely_and_preserves_legacy_compat() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let knowledge = KnowledgeIndex::empty();

    let mut src1 = build_source_fixture(
        "GMHS-SRC-1",
        &[("M1", 1, "Chuyên đề M1", 1)],
        &[("SHARED-L1", "M1", "Bài chung ở M1", 1)],
        &[("Q-A1", "M1", "SHARED-L1", "Câu thuộc M1 / SHARED-L1")],
    );
    let zip1 = tmp.path().join("src1.zip");
    src1.write_zip(&zip1);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip1, 1_893_456_000_000).unwrap();

    let mut src2 = build_source_fixture(
        "GMHS-SRC-2",
        &[("M2", 2, "Chuyên đề M2", 2)],
        &[
            ("SHARED-L1", "M2", "Bài trùng mã ở M2", 1),
            ("L-ONLY-B", "M2", "Bài riêng ở M2", 2),
        ],
        &[
            (
                "Q-B1",
                "M2",
                "SHARED-L1",
                "Câu thuộc M2 / SHARED-L1 (không được kéo lọt)",
            ),
            ("Q-B2", "M2", "L-ONLY-B", "Câu thuộc M2 / L-ONLY-B"),
        ],
    );
    let zip2 = tmp.path().join("src2.zip");
    src2.write_zip(&zip2);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip2, 1_893_456_001_000).unwrap();

    let now = 1_760_000_000_000_i64;
    let target_keys = vec![
        QBankLessonKey {
            module_external_id: "M1".into(),
            lesson_external_id: "SHARED-L1".into(),
        },
        QBankLessonKey {
            module_external_id: "M2".into(),
            lesson_external_id: "L-ONLY-B".into(),
        },
    ];

    // Kiểm cả 2 trường hợp: module_external_ids rỗng và module_external_ids = [M1, M2].
    for (case_idx, module_filter) in [vec![], vec!["M1".to_string(), "M2".to_string()]]
        .into_iter()
        .enumerate()
    {
        let t = now + (case_idx as i64) * 10_000;
        let count = count_matching_questions(
            &conn,
            &QuestionFilters {
                pool: QuestionPoolFilter::All,
                module_external_ids: module_filter.clone(),
                lesson_keys: target_keys.clone(),
                ..Default::default()
            },
            t,
        )
        .unwrap();
        assert_eq!(count.matched_count, 2);

        let input = CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some(format!("Phiên lesson_keys #{case_idx}")),
            pool: QuestionPoolFilter::All,
            module_external_ids: module_filter.clone(),
            lesson_external_ids: vec![],
            lesson_keys: target_keys.clone(),
            difficulties: vec![],
            question_limit: None,
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        };

        let real = create_study_session(&mut conn, input.clone(), &knowledge, t + 100).unwrap();
        let real_ids: Vec<&str> = real
            .nav_items
            .iter()
            .map(|n| n.external_id.as_str())
            .collect();
        assert_eq!(real_ids, vec!["Q-A1", "Q-B2"]);
        finish_or_abandon_session(
            &mut conn,
            &real.session.id,
            true,
            &BTreeMap::new(),
            &knowledge,
            t + 200,
        )
        .unwrap();

        let mut store = PracticeStore::default();
        let practice = store.create(&conn, input, &knowledge, t + 300).unwrap();
        let practice_ids: Vec<&str> = practice
            .nav_items
            .iter()
            .map(|n| n.external_id.as_str())
            .collect();
        assert_eq!(practice_ids, vec!["Q-A1", "Q-B2"]);
        store
            .apply(
                &conn,
                &practice.session.id,
                PracticeAction::Abandon,
                &knowledge,
                t + 400,
            )
            .unwrap();
    }

    // Giao giữa module_external_ids = [M1] và lesson_keys = [(M1, SHARED-L1), (M2, L-ONLY-B)] chỉ giữ Q-A1.
    let intersected = count_matching_questions(
        &conn,
        &QuestionFilters {
            pool: QuestionPoolFilter::All,
            module_external_ids: vec!["M1".into()],
            lesson_keys: target_keys.clone(),
            ..Default::default()
        },
        now + 30_000,
    )
    .unwrap();
    assert_eq!(intersected.matched_count, 1);

    // Khử trùng và cắt khoảng trắng ở lesson_keys.
    let dedup_count = count_matching_questions(
        &conn,
        &QuestionFilters {
            pool: QuestionPoolFilter::All,
            lesson_keys: vec![
                QBankLessonKey {
                    module_external_id: " M1 ".into(),
                    lesson_external_id: " SHARED-L1 ".into(),
                },
                QBankLessonKey {
                    module_external_id: "M1".into(),
                    lesson_external_id: "SHARED-L1".into(),
                },
            ],
            ..Default::default()
        },
        now + 31_000,
    )
    .unwrap();
    assert_eq!(dedup_count.matched_count, 1);

    // Từ chối lesson_keys có mã rỗng/khoảng trắng.
    let invalid = count_matching_questions(
        &conn,
        &QuestionFilters {
            pool: QuestionPoolFilter::All,
            lesson_keys: vec![QBankLessonKey {
                module_external_id: "M1".into(),
                lesson_external_id: "   ".into(),
            }],
            ..Default::default()
        },
        now + 32_000,
    );
    assert!(matches!(invalid, Err(StudySessionError::InvalidInput(_))));

    // Tương thích ngược: caller cũ dùng lesson_external_ids (không truyền lesson_keys) vẫn hoạt động y cũ.
    let legacy_count = count_matching_questions(
        &conn,
        &QuestionFilters {
            pool: QuestionPoolFilter::All,
            module_external_ids: vec!["M1".into(), "M2".into()],
            lesson_external_ids: vec!["SHARED-L1".into(), "L-ONLY-B".into()],
            ..Default::default()
        },
        now + 33_000,
    )
    .unwrap();
    assert_eq!(legacy_count.matched_count, 3);

    // Tuần tự hóa CreateStudySessionInput bỏ qua khóa lessonKeys khi rỗng (tương thích snapshot cũ).
    let legacy_input = CreateStudySessionInput {
        mode: StudyMode::Tutor,
        title: None,
        pool: QuestionPoolFilter::All,
        module_external_ids: vec!["M1".into()],
        lesson_external_ids: vec!["SHARED-L1".into()],
        lesson_keys: vec![],
        difficulties: vec![],
        question_limit: None,
        keep_case_order: true,
        shuffle: false,
        time_limit_seconds: None,
        question_ids: vec![],
        quick_mode: false,
    };
    let snapshot_json = serde_json::to_string(&legacy_input).unwrap();
    assert!(!snapshot_json.contains("lessonKeys"));

    // Giải tuần tự hóa QuestionFilters (IPC qbank_count_matching_questions) có và không có lessonKeys.
    let parsed_legacy_filter: QuestionFilters =
        serde_json::from_str(r#"{"pool":"all","lessonExternalIds":["SHARED-L1"]}"#).unwrap();
    assert!(parsed_legacy_filter.lesson_keys.is_empty());
    assert_eq!(parsed_legacy_filter.lesson_external_ids, vec!["SHARED-L1"]);

    let parsed_key_filter: QuestionFilters = serde_json::from_str(
        r#"{"pool":"all","lessonKeys":[{"moduleExternalId":"M1","lessonExternalId":"SHARED-L1"}]}"#,
    )
    .unwrap();
    assert_eq!(parsed_key_filter.lesson_keys.len(), 1);
    assert_eq!(
        count_matching_questions(&conn, &parsed_key_filter, now + 34_000)
            .unwrap()
            .matched_count,
        1
    );
}
