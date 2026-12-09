mod common;

use ash_core::db::open_database;
use ash_core::knowledge::KnowledgeIndex;
use ash_core::qbank::importer::import_gmhs_zip;
use ash_core::qbank::preview::{
    QBankPreviewDetail, QBankPreviewListItem, get_active_question_preview,
    list_active_questions_preview,
};
use ash_core::svg::AshSvgRenderer;
use ash_storage::resolve_windows_data_root;
use common::gmhs_fixture::GmhsSyntheticFixture;
use rusqlite::params;
use tempfile::tempdir;

fn slice_utf16(input: &str, start_utf16: usize, end_utf16: usize) -> String {
    let units: Vec<u16> = input.encode_utf16().collect();
    String::from_utf16(&units[start_utf16..end_utf16]).expect("valid UTF-16 slice")
}

fn insert_book_and_highlight(
    conn: &rusqlite::Connection,
    book_id: &str,
    highlight_id: &str,
    term_tags_json: &str,
) {
    let sha = "b".repeat(64);
    let now_ms = 1_750_000_000_000i64;
    conn.execute(
        "INSERT INTO library_books (
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, created_ms, updated_ms
         ) VALUES (?1, 'Synthetic Handbook', 'Lab Author', '[]', 0, ?2, ?3, 50, ?4, ?4)",
        params![book_id, format!("library/books/{book_id}.pdf"), sha, now_ms],
    )
    .expect("insert library book");

    conn.execute(
        "INSERT INTO library_highlights (
            id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
            term_tags_json, created_ms, updated_ms, deleted_at_ms
         ) VALUES (
            ?1, ?2, 3, '[{\"x\":0.1,\"y\":0.2,\"w\":0.4,\"h\":0.05}]', 'amber',
            'Mô hình chuẩn và explicit flag trong tài liệu mẫu',
            'Ghi chú kiểm thử xem trước câu hỏi',
            ?3, ?4, ?4, NULL
         )",
        params![highlight_id, book_id, term_tags_json, now_ms],
    )
    .expect("insert library highlight");
}

#[test]
fn lists_and_loads_active_qbank_questions_with_matched_personal_terms_and_svg_media() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let zip_path = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_path);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_path, 1_893_456_000_000).unwrap();

    insert_book_and_highlight(
        &conn,
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        r#"["Mô hình", "explicit flag"]"#,
    );
    let knowledge = KnowledgeIndex::rebuild_from_db(&conn).unwrap();

    assert!(
        list_active_questions_preview(&conn, 0, 0)
            .unwrap()
            .is_empty()
    );

    let items: Vec<QBankPreviewListItem> = list_active_questions_preview(&conn, 20, 0).unwrap();
    assert_eq!(items.len(), 5);

    // Order must be deterministic across repeated calls and pagination slices.
    let items_repeat = list_active_questions_preview(&conn, 20, 0).unwrap();
    assert_eq!(items, items_repeat);

    let page1 = list_active_questions_preview(&conn, 2, 0).unwrap();
    let page2 = list_active_questions_preview(&conn, 2, 2).unwrap();
    let page3 = list_active_questions_preview(&conn, 2, 4).unwrap();
    let paginated: Vec<QBankPreviewListItem> =
        page1.into_iter().chain(page2).chain(page3).collect();
    assert_eq!(paginated, items);

    for item in &items {
        assert!(!item.module_name.is_empty());
        assert!(!item.lesson_name.is_empty());
        assert!(!item.stem_excerpt.is_empty());
        assert_eq!(item.reference_source, "Synthetic shape handbook, table A.");
    }

    let q1_item = items
        .iter()
        .find(|item| item.external_id == "LAB-Q1")
        .expect("LAB-Q1 present");
    assert_eq!(q1_item.module_name, "Shape class 2");
    assert_eq!(q1_item.lesson_name, "Pattern lab 2");
    assert!(q1_item.has_svg);

    let q4_item = items
        .iter()
        .find(|item| item.external_id == "LAB-Q4")
        .expect("LAB-Q4 present");
    assert!(q4_item.has_svg);

    for no_svg_id in ["LAB-Q2", "LAB-Q3", "LAB-Q5"] {
        let item = items
            .iter()
            .find(|item| item.external_id == no_svg_id)
            .expect("question present");
        assert!(!item.has_svg, "{no_svg_id} should have has_svg = false");
    }

    let detail: QBankPreviewDetail =
        get_active_question_preview(&conn, q1_item.question_id, &knowledge)
            .unwrap()
            .expect("active question detail must exist");

    assert_eq!(detail.question_id, q1_item.question_id);
    assert_eq!(detail.external_id, "LAB-Q1");
    assert_eq!(detail.module_name, "Shape class 2");
    assert_eq!(detail.lesson_name, "Pattern lab 2");
    assert_eq!(detail.difficulty, 1);
    assert_eq!(detail.attending_tip, "Compare the drawn shapes.");
    assert_eq!(
        detail.key_learning_point,
        "For the fixture, follow the explicit flag."
    );
    assert_eq!(
        detail.reference_source,
        "Synthetic shape handbook, table A."
    );

    assert_eq!(detail.options.len(), 4);
    let labels: Vec<&str> = detail
        .options
        .iter()
        .map(|opt| opt.option_label.as_str())
        .collect();
    assert_eq!(labels, vec!["A", "B", "C", "D"]);
    let ordinals: Vec<i32> = detail.options.iter().map(|opt| opt.ordinal).collect();
    assert_eq!(ordinals, vec![1, 2, 3, 4]);
    let flags: Vec<bool> = detail.options.iter().map(|opt| opt.is_correct).collect();
    assert_eq!(flags, vec![false, true, false, false]);
    for opt in &detail.options {
        assert!(!opt.option_text.is_empty());
        assert!(!opt.rationale.is_empty());
    }

    assert_eq!(detail.media.len(), 1);
    let svg = &detail.media[0];
    assert_eq!(svg.ordinal, 1);
    assert_eq!(
        svg.asset_sha256,
        "2e2c111b643209d7e78838af3e93142194c4b502531cb5a9b4aa7d0b39fab9b0"
    );
    assert_eq!(svg.asset_sha256.len(), 64);
    assert!(svg.asset_sha256.bytes().all(|b| b.is_ascii_hexdigit()));
    assert_eq!(svg.width, 720);
    assert_eq!(svg.height, 360);
    assert_eq!(svg.caption, "Synthetic square 1");

    assert!(
        detail
            .stem_term_spans
            .iter()
            .any(|span| span.canonical_term == "mô hình"),
        "expected stem_term_spans to include 'mô hình', got {:?}",
        detail.stem_term_spans
    );
    for span in &detail.stem_term_spans {
        assert_eq!(
            slice_utf16(&detail.stem, span.start_utf16, span.end_utf16),
            span.matched_text
        );
    }

    assert!(
        detail
            .key_learning_term_spans
            .iter()
            .any(|span| span.canonical_term == "explicit flag"),
        "expected key_learning_term_spans to include 'explicit flag', got {:?}",
        detail.key_learning_term_spans
    );
    for span in &detail.key_learning_term_spans {
        assert_eq!(
            slice_utf16(&detail.key_learning_point, span.start_utf16, span.end_utf16),
            span.matched_text
        );
    }

    let serialized = serde_json::to_value(&detail).unwrap();
    assert!(serialized.get("questionId").is_some());
    assert!(serialized.get("stemTermSpans").is_some());
    assert!(serialized.get("keyLearningTermSpans").is_some());
    assert!(serialized["options"][0].get("optionLabel").is_some());
    assert!(serialized["media"][0].get("assetSha256").is_some());
}

#[test]
fn excludes_archived_questions_and_never_mutates_immutable_revisions() {
    let tmp = tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let zip_path = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_path);
    import_gmhs_zip(&mut conn, &layout, &renderer, &zip_path, 1_893_456_000_000).unwrap();

    let snapshot_before: Vec<(i64, String, String, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, presentation_sha256, stem, key_learning_point
                 FROM question_revisions ORDER BY id ASC",
            )
            .unwrap();
        stmt.query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
    };

    let archived_question_id: i64 = conn
        .query_row(
            "SELECT id FROM questions WHERE external_id = 'LAB-Q3'",
            [],
            |row| row.get(0),
        )
        .unwrap();

    conn.execute(
        "UPDATE question_heads SET availability = 'archived' WHERE question_id = ?1",
        [archived_question_id],
    )
    .unwrap();

    let knowledge = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    let active_items = list_active_questions_preview(&conn, 20, 0).unwrap();
    assert_eq!(active_items.len(), 4);
    assert!(
        active_items
            .iter()
            .all(|item| item.question_id != archived_question_id && item.external_id != "LAB-Q3")
    );

    let archived_detail =
        get_active_question_preview(&conn, archived_question_id, &knowledge).unwrap();
    assert_eq!(archived_detail, None);

    let snapshot_after: Vec<(i64, String, String, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, presentation_sha256, stem, key_learning_point
                 FROM question_revisions ORDER BY id ASC",
            )
            .unwrap();
        stmt.query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
    };
    assert_eq!(snapshot_before, snapshot_after);

    let session_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM study_sessions", [], |r| r.get(0))
        .unwrap();
    let attempt_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM answer_attempts", [], |r| r.get(0))
        .unwrap();
    assert_eq!(session_count, 0);
    assert_eq!(attempt_count, 0);
}
