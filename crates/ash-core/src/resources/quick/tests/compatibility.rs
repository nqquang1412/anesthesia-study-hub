use super::{CATALOG, ITEMS, Item, PinnedFile, db, digest, embedded, load, replace_item, valid_guideline_value};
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
    assert_eq!(count, 19);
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
        let mut expected = link.clone();
        expected["targetKind"] = json!(kind);
        assert_eq!(json!(item.verified_r1(&c).unwrap().unwrap()), expected);
        assert_eq!(item.summary(&c).unwrap()["r1"], expected);
        assert_eq!(item.detail(&c).unwrap()["r1"], expected);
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
    assert_eq!(verified, 18);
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
    assert_eq!(linked, 22);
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
    assert_eq!(embedded().items.len(), 74);
    assert_eq!(references(&c).len(), 19);
    assert!(before == snapshot(&c));
}

fn install_synthetic_pack_entry(
    c: &Connection,
    pack_version: &str,
    kind: &str,
    title: &str,
) -> Value {
    let item_id = resources::new_id();
    let rev_id = resources::new_id();
    let body = match kind {
        "osce" => json!({
            "kind": "osce",
            "title": title,
            "scope": "QA R2 scope",
            "tags": "R2TAG",
            "sources": [{"sourceId": "s", "title": "QA", "author": "QA", "location": "QA",
                "edition": "1", "version": "1", "checked": "2026-12-20", "rights": "QA"}],
            "nodes": [{"id": "n", "kind": "end", "prompt": "QA", "answer": "QA", "source": "s", "edges": []}]
        }),
        "score" => json!({
            "kind": "score",
            "title": title,
            "scope": "QA R2 score",
            "tags": "R2SCORE",
            "sources": [{"sourceId": "s", "title": "QA", "author": "QA", "location": "QA",
                "edition": "1", "version": "1", "checked": "2026-12-20", "rights": "QA"}],
            "nodes": [],
            "formula": {
                "expression": "a",
                "resultLabel": "Điểm",
                "resultUnit": "points",
                "interpretation": "0-1",
                "limits": "QA",
                "inputs": [{"name": "a", "label": "A", "unit": "points", "min": 0, "max": 1}],
                "examples": [{"label": "E1", "inputs": {"a": 1}, "output": 1}]
            }
        }),
        "formula" => json!({
            "kind": "formula",
            "title": title,
            "scope": "QA R2 formula",
            "tags": "R2FORMULA",
            "sources": [{"sourceId": "s", "title": "QA", "author": "QA", "location": "QA",
                "edition": "1", "version": "1", "checked": "2026-12-20", "rights": "QA"}],
            "nodes": [],
            "formula": {
                "expression": "1.5 * w",
                "resultLabel": "Thể tích",
                "resultUnit": "mL",
                "interpretation": "Bolus",
                "limits": "QA",
                "inputs": [{"name": "w", "label": "W", "unit": "kg", "min": 1, "max": 200}],
                "examples": [{"label": "E1", "inputs": {"w": 60}, "output": 90}]
            }
        }),
        "drug" => json!({
            "kind": "drug",
            "title": title,
            "scope": "QA R2 drug",
            "tags": "R2DRUG",
            "sources": [{"sourceId": "s", "title": "QA", "author": "QA", "location": "QA",
                "edition": "1", "version": "1", "checked": "2026-12-20", "rights": "QA"}],
            "nodes": [],
            "drug": {
                "form": "QA",
                "group": "QA",
                "mechanism": "QA",
                "notes": "QA",
                "contexts": "QA"
            }
        }),
        _ => unreachable!(),
    };
    let hash = digest(&body);
    let meta = json!({
        "packVersion": pack_version,
        "itemId": item_id,
        "revisionId": rev_id,
        "language": "vi",
        "reviewedOn": "2026-12-26",
        "sha256": hash,
    });
    c.execute(
        "INSERT INTO study_resource_revisions VALUES(?1,'body',?2,'[]',?3,0,'pack',0,?4)",
        rusqlite::params![item_id, rev_id, body.to_string(), hash],
    )
    .unwrap();
    c.execute(
        "INSERT INTO study_resource_heads VALUES(?1,'body',?2)",
        rusqlite::params![item_id, rev_id],
    )
    .unwrap();
    c.execute(
        "INSERT INTO resource_pack VALUES(?1,?2)",
        rusqlite::params![item_id, meta.to_string()],
    )
    .unwrap();
    json!({
        "itemId": item_id,
        "revisionId": rev_id,
        "sha256": hash,
    })
}

fn linked_guideline(link: &Value) -> Item {
    let mut item = valid_guideline_value();
    item["payload"]["r1"] = link.clone();
    item["sha256"] = json!(digest(&item["payload"]));
    let raw = item.to_string();
    let hash = db::sha256_hex_bytes(raw.as_bytes());
    let mut pack = load(
        Some(CATALOG),
        &[("quick-gl-test", PinnedFile { raw: &raw, sha256: &hash })],
    );
    assert_eq!(pack.skipped, 0);
    pack.items.remove(0)
}

#[test]
fn r2_pack_and_guideline_bridge_verify_target_kinds_and_search_origin() {
    let c = db::open_in_memory_database().unwrap();
    let r1_refs = references(&c);

    let r2_osce = install_synthetic_pack_entry(&c, "R2", "osce", "Trạm R2 Co thắt thanh quản");
    let r2_score = install_synthetic_pack_entry(&c, "R2", "score", "Thang điểm R2 STOP-BANG");
    let r2_formula = install_synthetic_pack_entry(&c, "R2", "formula", "Công thức R2 Lipid 20");
    let r2_drug = install_synthetic_pack_entry(&c, "R2", "drug", "Thuốc R2 giả lập");
    let r3_osce = install_synthetic_pack_entry(&c, "R3", "osce", "Trạm R3 chưa duyệt");

    // 1. Guideline cho phép liên kết tới osce, score, formula ở cả R1 và R2, kèm targetKind chuẩn.
    for (target_kind, link) in [
        ("osce", &r2_osce),
        ("score", &r2_score),
        ("formula", &r2_formula),
    ] {
        let gl = linked_guideline(link);
        let mut expected = link.clone();
        expected["targetKind"] = json!(target_kind);
        assert_eq!(json!(gl.verified_r1(&c).unwrap().unwrap()), expected);
        assert_eq!(gl.summary(&c).unwrap()["r1"], expected);
        assert_eq!(gl.detail(&c).unwrap()["r1"], expected);
    }

    // Cũng liên kết được tới các mục R1 hiện hữu thuộc osce / score / formula.
    for (r1_kind, r1_link) in r1_refs {
        if matches!(r1_kind.as_str(), "osce" | "score" | "formula") {
            let gl = linked_guideline(&r1_link);
            let verified = json!(gl.verified_r1(&c).unwrap().unwrap());
            assert_eq!(verified["targetKind"], r1_kind);
        }
    }

    // 2. Guideline từ chối liên kết tới mục kind == "drug" hoặc packVersion lạ ("R3").
    assert!(linked_guideline(&r2_drug).verified_r1(&c).unwrap().is_none());
    assert!(linked_guideline(&r3_osce).verified_r1(&c).unwrap().is_none());

    // 3. Các kiểu 1-1 cũ (Formula, Score, Flowchart) cũng nhận R2 đúng kiểu và từ chối lệch kiểu.
    assert_eq!(
        json!(linked(1, &r2_formula).verified_r1(&c).unwrap().unwrap())["targetKind"],
        "formula"
    );
    assert_eq!(
        json!(linked(2, &r2_score).verified_r1(&c).unwrap().unwrap())["targetKind"],
        "score"
    );
    assert_eq!(
        json!(linked(3, &r2_osce).verified_r1(&c).unwrap().unwrap())["targetKind"],
        "osce"
    );
    assert!(linked(1, &r2_score).verified_r1(&c).unwrap().is_none());
    assert!(linked(3, &r3_osce).verified_r1(&c).unwrap().is_none());

    // 4. search_resources trả đúng origin = "r2" cho mục R2 (kể cả tìm tiếng Việt không dấu),
    // giữ nguyên "r1" cho 7 mục R1 (và fallback "r1" khi packVersion rỗng), "custom" cho mục cá nhân.
    let r2_hits = resources::search_resources(&c, "STOP-BANG", Some(10)).unwrap();
    assert!(!r2_hits.is_empty());
    assert!(r2_hits.iter().all(|h| h.origin == "r2"));
    assert!(r2_hits.iter().any(|h| h.id == r2_score["itemId"].as_str().unwrap()));

    let r2_vi_hits = resources::search_resources(&c, "co that thanh quan", Some(10)).unwrap();
    assert!(!r2_vi_hits.is_empty());
    assert!(r2_vi_hits.iter().all(|h| h.origin == "r2"));
    assert!(r2_vi_hits.iter().any(|h| h.id == r2_osce["itemId"].as_str().unwrap()));

    let empty_ver = install_synthetic_pack_entry(&c, "   ", "osce", "Trạm tích hợp không ghi phiên bản");
    let fallback_hits = resources::search_resources(&c, "khong ghi phien ban", Some(10)).unwrap();
    assert_eq!(fallback_hits.len(), 1);
    assert_eq!(fallback_hits[0].id, empty_ver["itemId"].as_str().unwrap());
    assert_eq!(fallback_hits[0].origin, "r1");

    let r1_hits = resources::search_resources(&c, "apfel", Some(10)).unwrap();
    assert_eq!(r1_hits.len(), 1);
    assert_eq!(r1_hits[0].origin, "r1");

    // 5. Khi mục R2 có thêm head xung đột, verified_r1 trên Guideline lập tức thu hồi liên kết.
    let gl_r2 = linked_guideline(&r2_osce);
    assert!(gl_r2.verified_r1(&c).unwrap().is_some());
    let conflict_rev = resources::new_id();
    c.execute(
        "INSERT INTO study_resource_revisions VALUES(?1,'body',?2,'[]','{}',0,'dev',0,'0')",
        rusqlite::params![r2_osce["itemId"].as_str().unwrap(), conflict_rev],
    )
    .unwrap();
    c.execute(
        "INSERT INTO study_resource_heads VALUES(?1,'body',?2)",
        rusqlite::params![r2_osce["itemId"].as_str().unwrap(), conflict_rev],
    )
    .unwrap();
    assert!(gl_r2.verified_r1(&c).unwrap().is_none());
}
