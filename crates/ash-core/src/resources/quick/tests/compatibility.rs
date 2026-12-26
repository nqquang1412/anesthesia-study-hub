use super::{CATALOG, ITEMS, load};
use crate::{db, resources};
use db::Connection;
use serde_json::{Value, json};

fn seed(c: &mut Connection) {
    db::ensure_sync_device_state(c, 1000).unwrap();
    let tx = c.transaction().unwrap();
    let call = |op, mut q: Value| {
        q["requestId"] = json!(resources::new_id());
        resources::execute(&tx, op, &q, 1000, None).unwrap()
    };
    // Lưu một trạm cá nhân để kiểm cả đầu body, ghi chú, nháp, lịch và lượt dở.
    let id = resources::new_id();
    let body = json!({
        "kind":"osce", "title":"Trạm giả", "scope":"QA", "tags":"QA",
        "sources":[{"sourceId":"s","title":"QA","author":"QA","location":"QA",
            "edition":"1","version":"1","checked":"2026-12-20","rights":"QA"}],
        "nodes":[{"id":"n","kind":"end","prompt":"QA","answer":"QA","source":"s","edges":[]}]
    });
    let result = call("resource_save", json!({"itemId":id,"payload":body,"confirmed":true}));
    let rev = &result["revisionId"];
    call("resource_note", json!({"itemId":id,"payload":{"text":"Ghi chú giả","saved":true}}));
    call("resource_draft", json!({"itemId":id,"baseRevisionId":rev,"payload":body}));
    call("resource_schedule", json!({"itemId":id,"baseRevisionId":rev,"enabled":true}));
    call("osce_start", json!({"itemId":id,"revisionId":rev,"mode":"free"}));
    tx.commit().unwrap();
}

type Table = Vec<Vec<rusqlite::types::Value>>;

fn snapshot(c: &Connection) -> Vec<Table> {
    let version: u32 = c.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
    assert_eq!(version, 1);
    let count: u32 = c.query_row("SELECT count(*) FROM resource_pack", [], |r| r.get(0)).unwrap();
    assert_eq!(count, 7);
    [
        "SELECT type, name, sql FROM sqlite_master ORDER BY type, name",
        "SELECT * FROM resource_pack ORDER BY item",
        "SELECT * FROM study_resource_heads ORDER BY item, channel, revision",
        "SELECT * FROM study_resource_revisions ORDER BY revision",
        "SELECT * FROM study_resource_revisions WHERE channel='note'",
        "SELECT * FROM study_resource_drafts ORDER BY item",
        "SELECT * FROM osce_runs ORDER BY id",
        "SELECT * FROM osce_run_steps ORDER BY run, ordinal",
        "SELECT * FROM flashcards ORDER BY id",
        "SELECT * FROM srs_cards ORDER BY card_id",
        "SELECT * FROM study_resource_outbox ORDER BY seq",
        "SELECT * FROM sync_outbox ORDER BY device_seq",
        "SELECT * FROM sqlite_master WHERE type='trigger' AND tbl_name='question_revisions' ORDER BY name",
        "SELECT * FROM sqlite_master WHERE type='trigger' AND tbl_name='srs_review_logs' ORDER BY name",
    ]
    .iter()
    .map(|sql| {
        let mut stmt = c.prepare(sql).unwrap();
        let columns = stmt.column_count();
        let rows: Table = stmt
            .query_map([], |row| (0..columns).map(|i| row.get(i)).collect())
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert!(!rows.is_empty(), "Thiếu dữ liệu để so sánh {sql}");
        rows
    })
    .collect()
}

#[test]
fn v1_reopens_with_and_without_quick_pack_preserving_r1_and_personal_state() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa.sqlite");
    let mut c = db::open_database(&path, dir.path()).unwrap();
    seed(&mut c);
    let before = snapshot(&c);
    drop(c);

    // Mô phỏng nâng rồi hạ bản bằng cách nạp và bỏ gói khi mở lại cùng DB v1.
    for with_quick in [true, false] {
        let c = db::open_existing_database(&path).unwrap();
        if with_quick {
            assert_eq!(load(Some(CATALOG), ITEMS).items.len(), ITEMS.len());
        }
        assert!(before == snapshot(&c), "Dữ liệu thay đổi khi with_quick={with_quick}");
    }
}
