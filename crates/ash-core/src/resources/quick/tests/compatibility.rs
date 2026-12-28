use super::{ITEMS, Item, db, digest, embedded, replace_item};
use crate::resources;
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

fn linked(index: usize, link: &Value) -> Item {
    let mut item: Value = ITEMS[index].1.parse().unwrap();
    item["payload"]["r1"] = link.clone();
    item["sha256"] = json!(digest(&item["payload"]));
    let raw = item.to_string();
    let mut pack = replace_item(index, &raw, &db::sha256_hex_bytes(raw.as_bytes()));
    assert_eq!(pack.skipped, 0);
    pack.items.remove(index)
}

fn references(c: &Connection) -> Vec<(String, Value)> {
    c.prepare(
        "SELECT json_extract(payload, '$.kind'), item, revision, digest
         FROM study_resource_revisions WHERE channel='body' AND device='pack'",
    )
    .unwrap()
    .query_map([], |r| {
        let link = json!({
            "itemId": r.get::<_, String>(1)?,
            "revisionId": r.get::<_, String>(2)?,
            "sha256": r.get::<_, String>(3)?,
        });
        Ok((r.get(0)?, link))
    })
    .unwrap()
    .collect::<rusqlite::Result<_>>()
    .unwrap()
}

#[test]
fn r1_links_require_the_pinned_triple_kind_and_current_head() {
    let c = db::open_in_memory_database().unwrap();
    let mut verified = 0;
    for (kind, link) in references(&c) {
        let index = match kind.as_str() {
            "formula" => 1,
            "score" => 2,
            "osce" => 3,
            "drug" => {
                assert!(linked(0, &link).verified_r1(&c).unwrap().is_none());
                continue;
            }
            _ => panic!("Loại R1 lạ"),
        };
        let item = linked(index, &link);
        assert_eq!(json!(item.verified_r1(&c).unwrap().unwrap()), link);
        assert_eq!(item.summary(&c).unwrap()["r1"], link);
        assert_eq!(item.detail(&c).unwrap()["r1"], link);
        assert!(json!(&item)["payload"].get("r1").is_none());
        verified += 1;
        let wrong_kind = if index == 1 { 2 } else { 1 };
        assert!(linked(wrong_kind, &link).verified_r1(&c).unwrap().is_none());
        for field in ["itemId", "revisionId", "sha256"] {
            let mut bad = link.clone();
            bad[field] = json!(if field == "sha256" { "0".repeat(64) } else { resources::new_id() });
            assert!(linked(index, &bad).verified_r1(&c).unwrap().is_none());
        }
        c.execute(
            "DELETE FROM study_resource_heads WHERE item=?1",
            [link["itemId"].as_str().unwrap()],
        )
        .unwrap();
        assert!(item.verified_r1(&c).unwrap().is_none());
        assert!(item.detail(&c).unwrap()["r1"].is_null());
    }
    assert_eq!(verified, 6);
}

#[test]
fn every_declared_embedded_link_must_identify_a_live_r1_revision() {
    let c = db::open_in_memory_database().unwrap();
    let mut linked = 0;
    for item in &embedded().items {
        if item.payload.r1.is_some() {
            assert!(item.verified_r1(&c).unwrap().is_some(), "{}", item.item_id);
            linked += 1;
        }
    }
    assert_eq!(linked, 6);
}

#[test]
fn v1_reopens_with_and_without_quick_pack_preserving_r1_and_personal_state() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa.sqlite");
    let open = || db::open_database(&path, dir.path()).unwrap();
    let mut c = open();
    seed(&mut c);
    let before = snapshot(&c);
    drop(c);

    {
        let c = open();
        c.pragma_update(None, "query_only", true).unwrap();
        let changes = c.total_changes();
        let (_, link) = references(&c).into_iter().find(|(kind, _)| kind == "formula").unwrap();
        assert!(linked(1, &link).verified_r1(&c).unwrap().is_some());
        for item in &embedded().items {
            item.detail(&c).unwrap();
        }
        assert_eq!(c.total_changes(), changes);
        assert!(before == snapshot(&c));
    }
    // Mở lại khi có hoặc không dùng gói Tra nhanh, vẫn đọc được đầy đủ R1 và trạng thái cá nhân.
    let c = open();
    let empty = super::Pack {
        editions: None,
        items: Vec::new(),
        skipped: 0,
    };
    assert!(empty.items.is_empty());
    assert_eq!(embedded().skipped, 0);
    assert!(!embedded().items.is_empty());
    assert_eq!(references(&c).len(), 7);
    assert!(before == snapshot(&c));
}
