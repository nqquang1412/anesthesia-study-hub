#[path = "common/last_r1.rs"]
mod last_r1;

use ash_core::{
    db::{Connection, open_in_memory_database},
    flashcards::*,
    resources::*,
    srs::*,
};
use serde_json::{Value, json};
use uuid::Uuid;
fn id() -> String {
    Uuid::new_v4().to_string()
}
fn call(c: &mut Connection, op: &str, mut q: Value) -> Result<Value, String> {
    if q["requestId"].is_null() {
        q["requestId"] = json!(id())
    }
    let tx = c.transaction().unwrap();
    let v = execute(&tx, op, &q, 10000, None)?;
    tx.commit().unwrap();
    Ok(v)
}
fn station() -> Value {
    let node = |k: &str, kind: &str, targets: &[&str]| json!({"id":k,"kind":kind,"prompt":format!("Câu {k}"),"answer":format!("Đáp án {k}"),"source":"s","edges":targets.iter().map(|t|json!({"target":t,"label":t,"reason":"giả định"})).collect::<Vec<_>>()});
    json!({"title":"Đường đi","kind":"osce","scope":"Trạm tổng hợp","tags":"QA","sources":[{"sourceId":"s","title":"Sách mẫu","version":"1","location":"tr. 1","edition":"1","author":"QA","checked":"2026-12-13","rights":"QA"}],
 "nodes":[node("A","branch",&["B","C"]),node("B","step",&["D"]),node("C","step",&["D"]),node("D","end",&[])]})
}
fn save(c: &mut Connection, id: &str, p: Value) -> Value {
    call(
        c,
        "resource_save",
        json!({"itemId":id,"payload":p,"confirmed":true}),
    )
    .unwrap()["revisionId"]
        .clone()
}
#[test]
fn schema_graph_and_private_drafts() {
    let mut c = open_in_memory_database().unwrap();
    ensure(&mut c).unwrap();
    assert_eq!(
        c.query_row("PRAGMA user_version", [], |r| r.get::<_, i32>(0))
            .unwrap(),
        1
    );
    for target in ["X", "A", "C"] {
        let mut b = station();
        b["nodes"][0]["edges"][0]["target"] = json!(target);
        assert!(
            call(&mut c, "resource_validate", json!({"payload":b}))
                .unwrap_err()
                .contains("invalid_graph")
        );
    }
    let mut b = station();
    b["sources"] = json!([]);
    let q = json!({"itemId":id(),"payload":b,"confirmed":true});
    call(&mut c, "resource_draft", q.clone()).unwrap();
    assert!(
        call(&mut c, "resource_save", q)
            .unwrap_err()
            .contains("missing_source")
    );
    assert!(pending(&c).unwrap().is_empty());
    let page = call(
        &mut c,
        "resource_list",
        json!({"osce":true,"filter":"personal"}),
    )
    .unwrap();
    assert_eq!(page["total"], 0);
    assert_eq!(page["drafts"].as_array().unwrap().len(), 1);
    c.execute_batch(
        "DROP TABLE study_resource_drafts; CREATE TABLE study_resource_drafts(item TEXT);",
    )
    .unwrap();
    assert!(ensure(&mut c).is_err());
}
#[test]
fn branching_pause_replay_and_one_schedule() {
    let mut c = open_in_memory_database().unwrap();
    let item = id();
    let rev = save(&mut c, &item, station());
    let page = call(
        &mut c,
        "resource_list",
        json!({"query":"duong di","osce":true}),
    )
    .unwrap();
    assert_eq!(page["total"], 1);
    for _ in 0..2 {
        call(
            &mut c,
            "resource_schedule",
            json!({"itemId":item,"baseRevisionId":rev,"enabled":true}),
        )
        .unwrap();
    }
    let cards = list_flashcards(&c, None, 10, 0).unwrap();
    assert_eq!(cards.len(), 1);
    assert!(review_flashcard(&mut c, &cards[0].id, SrsRating::Easy, "bad", None, 10000).is_err());
    for mode in ["free", "scheduled"] {
        let mut r = call(
            &mut c,
            "osce_start",
            json!({"itemId":item,"revisionId":rev,"mode":mode}),
        )
        .unwrap();
        assert!(call(&mut c, "resource_get", json!({"itemId":item})).is_err());
        let run = r["runId"].clone();
        for (i, key) in ["A", "C", "D"].iter().enumerate() {
            assert!(r.get("answer").is_none());
            assert_eq!(r["prompt"], format!("Câu {key}"));
            if i == 0 {
                r = call(
                    &mut c,
                    "osce_pause",
                    json!({"action":"pause","elapsed":200,"runId":run,"expectedSeq":r["seq"]}),
                )
                .unwrap();
                r = call(
                    &mut c,
                    "osce_pause",
                    json!({"action":"resume","runId":run,"expectedSeq":r["seq"]}),
                )
                .unwrap();
            }
            let q = json!({"action":"reveal","runId":run,"expectedSeq":r["seq"],"requestId":id(),"elapsed":50});
            r = call(&mut c, "osce_step", q.clone()).unwrap();
            assert_eq!(call(&mut c, "osce_step", q).unwrap(), r);
            assert!(!r.to_string().contains("Đáp án B"));
            assert_eq!(r["answer"], format!("Đáp án {key}"));
            r=call(&mut c,"osce_step",json!({"runId":run,"expectedSeq":r["seq"],"action":"advance","mark":if i==1{"skip"}else{"known"},"choice":"C"})).unwrap();
        }
        assert_eq!(r["steps"].as_array().unwrap().len(), 3);
        assert_eq!(r["steps"][0]["elapsed"], 250);
        assert_eq!(r["steps"][1]["mark"], "skip");
        let mut q = json!({"runId":run,"rating":3,"requestId":id()});
        if mode == "free" {
            assert!(call(&mut c, "osce_rate", q).is_err());
            continue;
        }
        assert_eq!(r["intervals"].as_array().unwrap().len(), 4);
        let a = call(&mut c, "osce_rate", q.clone()).unwrap();
        assert_eq!(a, call(&mut c, "osce_rate", q.clone()).unwrap());
        q["rating"] = json!(4);
        assert!(call(&mut c, "osce_rate", q).is_err());
        assert_eq!(
            get_srs_card(&c, &flashcard_card_id(&cards[0].id))
                .unwrap()
                .unwrap()
                .reps,
            1
        );
    }
}
fn walk(nodes: &[(&str, &[&str])], choices: &[&str]) -> Vec<(u64, u64, bool)> {
    let mut c = open_in_memory_database().unwrap();
    let mut p = station();
    p["nodes"] = nodes
        .iter()
        .map(|(id, targets)| {
            json!({"id":id,"kind":match targets.len() {0=>"end",1=>"step",_=>"branch"},"prompt":format!("Câu {id}"),"answer":format!("Đáp án {id}"),"source":"s",
            "edges":targets.iter().map(|t|json!({"target":t,"label":t,"reason":"giả định"})).collect::<Vec<_>>()})
        })
        .collect();
    let item = id();
    let rev = save(&mut c, &item, p);
    let mut r = call(
        &mut c,
        "osce_start",
        json!({"itemId":item,"revisionId":rev,"mode":"free"}),
    )
    .unwrap();
    let mut seen = vec![];
    let mut choices = choices.iter();
    loop {
        // Mở lại phiên đang dở phải cho cùng số bước, không ghi thêm gì.
        let before = c.total_changes();
        let again = call(&mut c, "osce_resume", json!({"runId":r["runId"]})).unwrap();
        assert_eq!(c.total_changes(), before);
        assert_eq!(again["stepTotal"], r["stepTotal"]);
        assert_eq!(again["stepTotalExact"], r["stepTotalExact"]);
        seen.push((
            r["step"]["ordinal"].as_u64().unwrap(),
            r["stepTotal"].as_u64().unwrap(),
            r["stepTotalExact"].as_bool().unwrap(),
        ));
        if r["status"] == "done" {
            return seen;
        }
        let run = r["runId"].clone();
        r = call(
            &mut c,
            "osce_step",
            json!({"action":"reveal","runId":run,"expectedSeq":r["seq"]}),
        )
        .unwrap();
        let mut q =
            json!({"action":"advance","mark":"known","runId":run,"expectedSeq":r["seq"]});
        if r["edges"].as_array().unwrap().len() > 1 {
            q["choice"] = json!(choices.next().unwrap());
        }
        r = call(&mut c, "osce_step", q).unwrap();
    }
}
#[test]
fn step_total_is_exact_only_when_every_remaining_path_has_equal_length() {
    // Đường thẳng; phần tử cuối là phiên đã xong.
    assert_eq!(
        walk(&[("A", &["B"]), ("B", &["C"]), ("C", &[])], &[]),
        [(1, 3, true), (2, 3, true), (3, 3, true), (3, 3, true)]
    );
    // Hai nhánh dài bằng nhau.
    let equal: &[(&str, &[&str])] = &[
        ("A", &["B", "C"]),
        ("B", &["D"]),
        ("C", &["D"]),
        ("D", &[]),
    ];
    assert_eq!(
        walk(equal, &["C"]),
        [(1, 3, true), (2, 3, true), (3, 3, true), (3, 3, true)]
    );
    // Hai nhánh dài khác nhau: chỉ chắc chắn sau khi chọn nhánh.
    let uneven: &[(&str, &[&str])] = &[
        ("A", &["B"]),
        ("B", &["C", "D"]),
        ("C", &["D"]),
        ("D", &[]),
    ];
    assert_eq!(
        walk(uneven, &["C"]),
        [(1, 4, false), (2, 4, false), (3, 4, true), (4, 4, true), (4, 4, true)]
    );
    assert_eq!(
        walk(uneven, &["D"]),
        [(1, 4, false), (2, 4, false), (3, 3, true), (3, 3, true)]
    );
}
#[test]
fn step_total_is_linear_on_a_ladder_of_branches() {
    // 33 nhánh nối tiếp có 2^33 đường đi; liệt kê từng đường sẽ không bao giờ xong.
    let name = |k: &str, i: usize| format!("{k}{i}");
    let mut nodes: Vec<(String, Vec<String>)> = vec![];
    for i in 0..33 {
        nodes.push((name("A", i), vec![name("B", i), name("C", i)]));
        nodes.push((name("B", i), vec![name("A", i + 1)]));
        nodes.push((name("C", i), vec![name("A", i + 1)]));
    }
    nodes.push((name("A", 33), vec![]));
    let targets: Vec<Vec<&str>> = nodes
        .iter()
        .map(|(_, t)| t.iter().map(String::as_str).collect())
        .collect();
    let graph: Vec<(&str, &[&str])> = nodes
        .iter()
        .zip(&targets)
        .map(|((id, _), t)| (id.as_str(), t.as_slice()))
        .collect();
    let choices: Vec<String> = (0..33).map(|i| name("B", i)).collect();
    let choices: Vec<&str> = choices.iter().map(String::as_str).collect();
    let seen = walk(&graph, &choices);
    assert_eq!(seen.len(), 68);
    assert!(seen.iter().all(|(_, total, exact)| *total == 67 && *exact));
}
fn stream(c: &Connection) -> Vec<Vec<u8>> {
    pending(c)
        .unwrap()
        .into_iter()
        .map(|(_, s)| s.into_bytes())
        .collect()
}
#[test]
fn conflict_tombstone_missing_parent_duplicate_and_digest() {
    let mut a = open_in_memory_database().unwrap();
    let mut b = open_in_memory_database().unwrap();
    let item = id();
    let rev = save(&mut a, &item, station());
    apply_batches(&mut b, &stream(&a), &[]).unwrap();
    let mut changed = station();
    changed["title"] = json!("Bản sửa");
    let q = json!({"itemId":item,"baseRevisionId":rev,"payload":changed,"confirmed":true});
    call(&mut b, "resource_save", q.clone()).unwrap();
    call(&mut a, "resource_delete", q).unwrap();
    let mut blank = open_in_memory_database().unwrap();
    assert!(apply_batches(&mut blank, &stream(&b), &[]).is_err());
    let mut bad: Value = serde_json::from_slice(&stream(&b)[0]).unwrap();
    bad["event"]["deleted"] = json!(true);
    assert!(validate_batch(bad.to_string().as_bytes()).is_err());
    for _ in 0..2 {
        apply_batches(&mut a, &stream(&b), &[]).unwrap();
    }
    let heads = call(&mut a, "resource_get", json!({"itemId":item})).unwrap()["heads"].clone();
    let parents = heads
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["revisionId"].clone())
        .collect::<Vec<_>>();
    assert_eq!(parents.len(), 2);
    let tomb = heads
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["deleted"] == true)
        .unwrap();
    call(
        &mut a,
        "resource_resolve_conflict",
        json!({"itemId":item,"keep":tomb["revisionId"],"parents":parents}),
    )
    .unwrap();
    let mut all = stream(&a);
    all.reverse();
    apply_batches(&mut b, &all, &[]).unwrap();
    assert!(call(&mut b, "resource_get", json!({"itemId":item})).is_err());
}
fn calc() -> Value {
    let mut p = station();
    p["kind"] = json!("formula");
    p["nodes"] = json!([]);
    p["formula"] = json!({"version":1,"digits":2,"unit":"µg","vars":[{"id":"x","label":"X","unit":"mg","min":"0","max":"100"}],"expr":{"op":"var","id":"x"},"examples":[{"inputs":{"x":{"unit":"mg","value":"1"}},"expected":"1000"},{"inputs":{"x":{"unit":"mg","value":"0"}},"expected":"0"}]});
    p
}
#[test]
fn dimensional_decimal_and_ephemeral_inputs() {
    let mut c = open_in_memory_database().unwrap();
    let item = id();
    let rev = save(&mut c, &item, calc());
    let before = c.total_changes();
    for raw in ["12.5", "12,5", "1,2.5", "1 000", "NaN", "101", "-1", ""] {
        let q = json!({"itemId":item,"revisionId":rev,"inputs":{"x":{"unit":"mg","value":raw}}});
        let result = call(&mut c, "resource_calculate", q);
        if raw.starts_with("12") {
            assert_eq!(result.unwrap()["value"], "12500.00")
        } else {
            assert!(result.is_err())
        }
    }
    assert_eq!(c.total_changes(), before);
    let mut p = calc();
    let mut expr = json!({"op":"+","left":{"op":"var","id":"x"},"right":{"op":"const","unit":"mL","value":"2"}});
    p["formula"]["expr"] = expr.clone();
    assert_eq!(
        call(&mut c, "resource_validate", json!({"payload":p})).unwrap_err(),
        "invalid_unit"
    );
    expr["op"] = json!("/");
    expr["right"]["value"] = json!("0");
    p["formula"]["expr"] = expr.clone();
    assert_eq!(
        call(&mut c, "resource_validate", json!({"payload":p})).unwrap_err(),
        "division_by_zero"
    );
    for _ in 0..12 {
        expr = json!({"op":"+","left":expr,"right":{"op":"var","id":"x"}})
    }
    p["formula"]["expr"] = expr;
    assert_eq!(
        call(&mut c, "resource_validate", json!({"payload":p})).unwrap_err(),
        "expression_limit"
    );
}

// Arithmetic fixtures from the approved design, excluded from distributed content.
#[test]
fn metric_devine_reference_pairs_and_four_binary_terms() {
    let mut c = open_in_memory_database().unwrap();
    for (base, end) in [("50", "73.0"), ("45.5", "68.5")] {
        let mut p = calc();
        let val = |value: &str, unit: &str| json!({"op":"const","value":value,"unit":unit});
        let op = |op: &str, left: Value, right: Value| json!({"op":op,"left":left,"right":right});
        let delta = op("-", json!({"op":"var","id":"h"}), val("152.4", "cm"));
        let expr = op(
            "+",
            val(base, "kg"),
            op("*", val("2.3", "kg"), op("/", delta, val("2.54", "cm"))),
        );
        p["formula"] = json!({"version":1,"vars":[{"id":"h","label":"h","unit":"cm","min":"152.4","max":"177.8"}],
            "expr":expr,"digits":1,"unit":"kg","examples":[
            {"inputs":{"h":{"value":"152,4","unit":"cm"}},"expected":base},
            {"inputs":{"h":{"value":"177.8","unit":"cm"}},"expected":end}]});
        let item = id();
        let rev = save(&mut c, &item, p);
        let q =
            json!({"itemId":item,"revisionId":rev,"inputs":{"h":{"value":"152,3","unit":"cm"}}});
        assert!(
            call(&mut c, "resource_calculate", q)
                .unwrap_err()
                .contains("out_of_range")
        );
    }
    let mut b = calc();
    b["kind"] = json!("score");
    let ids = ["a", "b", "c", "d"];
    let vars = ids.map(|id| json!({"id":id,"unit":"điểm","label":id,"min":"0","max":"1"}));
    let inputs = |v: &str| {
        Value::Object(
            ids.into_iter()
                .map(|id| (id.to_string(), json!({"unit":"điểm","value":v})))
                .collect(),
        )
    };
    let expr = ids
        .map(|id| json!({"op":"var","id":id}))
        .into_iter()
        .reduce(|left, right| json!({"op":"+","left":left,"right":right}))
        .unwrap();
    b["formula"] = json!({"version":1,"unit":"điểm","digits":0,"vars":vars,"expr":expr,
        "examples":[{"inputs":inputs("0"),"expected":"0"},{"inputs":inputs("1"),"expected":"4"}]});
    let item = id();
    let rev = save(&mut c, &item, b);
    let mut q = json!({"itemId":item,"revisionId":rev,"inputs":inputs("0")});
    q["inputs"]["a"]["value"] = json!("1");
    assert_eq!(
        call(&mut c, "resource_calculate", q.clone()).unwrap()["value"],
        "1"
    );
    q["inputs"]["b"] = Value::Null;
    assert!(
        call(&mut c, "resource_calculate", q)
            .unwrap_err()
            .contains("missing_field")
    );
}

#[test]
fn checkpoint_revision_pin_and_restore_fork() {
    let mut c = open_in_memory_database().unwrap();
    let item = id();
    let rev = save(&mut c, &item, station());
    let before = validate_batch(&stream(&c)[0]).unwrap();
    let r = call(
        &mut c,
        "osce_start",
        json!({"itemId":item,"revisionId":rev,"mode":"free"}),
    )
    .unwrap();
    pause_all(&c).unwrap();
    ash_core::db::mark_sync_paused_after_restore(&c, 20000).unwrap();
    let mut p = station();
    p["nodes"][0]["answer"] = json!("Đổi sau khi mở");
    call(
        &mut c,
        "resource_save",
        json!({"itemId":item,"baseRevisionId":rev,"confirmed":true,"payload":p}),
    )
    .unwrap();
    assert_ne!(
        before["device"],
        validate_batch(&stream(&c)[1]).unwrap()["device"]
    );
    let r = call(&mut c, "osce_resume", r).unwrap();
    assert_eq!(r["paused"], true);
    let r = call(
        &mut c,
        "osce_pause",
        json!({"action":"resume","expectedSeq":r["seq"],"runId":r["runId"]}),
    )
    .unwrap();
    let r = call(
        &mut c,
        "osce_step",
        json!({"action":"reveal","expectedSeq":r["seq"],"runId":r["runId"]}),
    )
    .unwrap();
    assert_eq!(r["answer"], "Đáp án A");
    assert!(r["step"]["elapsed"].is_null());
}

#[test]
fn r1_last_upgrade_preserves_notes_copy_schedule_and_open_run() {
    use last_r1::{ITEM, OLD_REV};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.sqlite");
    let mut c = ash_core::db::open_database(&path, dir.path()).unwrap();
    let item = json!({"itemId":ITEM});

    let current = call(&mut c, "resource_get", item.clone()).unwrap();
    let mut old = last_r1::install_v052(&c);

    let note = json!({"text":"Ghi chú riêng","saved":true});
    call(&mut c, "resource_note", json!({"itemId":ITEM,"payload":note})).unwrap();
    let copy = id();
    old["origin"] = json!(OLD_REV);
    old["title"] = json!("Bản cá nhân");
    let copy_rev = save(&mut c, &copy, old.clone());
    let draft_id = id();
    let draft = json!({"itemId":draft_id,"baseRevisionId":null,"payload":old});
    call(&mut c, "resource_draft", draft.clone()).unwrap();
    call(
        &mut c,
        "resource_schedule",
        json!({"itemId":ITEM,"baseRevisionId":OLD_REV,"enabled":true}),
    )
    .unwrap();
    let cards = list_flashcards(&c, None, 10, 0).unwrap();
    let card = flashcard_card_id(&cards[0].id);
    let schedule = get_srs_card(&c, &card).unwrap().unwrap();
    let run = call(
        &mut c,
        "osce_start",
        json!({"itemId":ITEM,"revisionId":OLD_REV,"mode":"scheduled"}),
    )
    .unwrap();
    let paused = call(
        &mut c,
        "osce_pause",
        json!({"runId":run["runId"],"expectedSeq":run["seq"],"action":"pause","elapsed":230}),
    )
    .unwrap();
    let events = pending(&c).unwrap();
    drop(c);

    let mut c = ash_core::db::open_existing_database(&path).unwrap();
    let upgraded = call(&mut c, "resource_get", item).unwrap();
    assert_eq!(upgraded["heads"], current["heads"]);
    let new_rev = &upgraded["heads"][0]["revisionId"];
    assert_ne!(new_rev, OLD_REV);
    assert_eq!(upgraded["pack"]["revisionId"], *new_rev);
    assert_eq!(upgraded["notes"][0]["payload"], note);
    let personal = call(&mut c, "resource_get", json!({"itemId":copy})).unwrap();
    assert_eq!(personal["heads"][0]["revisionId"], copy_rev);
    assert_eq!(personal["heads"][0]["payload"], old);
    let restored = call(&mut c, "resource_draft_get", json!({"itemId":draft_id})).unwrap();
    assert_eq!(restored, draft);
    assert_eq!(list_flashcards(&c, None, 10, 0).unwrap(), cards);
    assert_eq!(get_srs_card(&c, &card).unwrap(), Some(schedule));
    assert_eq!(pending(&c).unwrap(), events);
    assert_eq!(call(&mut c, "osce_resume", run).unwrap(), paused);

    // Sau khi đóng lượt cũ, chính thẻ đã lên lịch phải mở được bản mới.
    call(
        &mut c,
        "osce_finish",
        json!({"runId":paused["runId"],"expectedSeq":paused["seq"],
               "action":"abandon","confirmed":true}),
    )
    .unwrap();
    let next = call(
        &mut c,
        "osce_start",
        json!({"itemId":ITEM,"revisionId":new_rev,"mode":"scheduled"}),
    )
    .unwrap();
    assert_eq!(next["revisionId"], *new_rev);
}

#[test]
fn last_schedule_accepts_current_link_but_keeps_personal_revision_checks() {
    use last_r1::{ITEM, OLD_REV};
    let mut c = open_in_memory_database().unwrap();
    let last = call(&mut c, "resource_get", json!({"itemId":ITEM})).unwrap();
    let rev = &last["heads"][0]["revisionId"];
    let copy = id();
    let mut payload = last["heads"][0]["payload"].clone();
    payload["origin"] = json!(OLD_REV);
    let copy_rev = save(&mut c, &copy, payload);
    for (item, head) in [(ITEM, rev), (copy.as_str(), &copy_rev)] {
        call(
            &mut c,
            "resource_schedule",
            json!({"itemId":item,"baseRevisionId":head,"enabled":true}),
        )
        .unwrap();
        // Mô phỏng thẻ dùng head mới và thẻ cá nhân trỏ nhầm revision của mẫu.
        let link = if item == ITEM { rev.as_str().unwrap() } else { OLD_REV };
        assert_eq!(
            c.execute(
                "UPDATE flashcards SET source_ref_json=json_set(source_ref_json, '$.osce.revisionId', ?)
                 WHERE json_extract(source_ref_json, '$.osce.itemId')=?",
                [link, item],
            )
            .unwrap(),
            1
        );
    }
    let start = |c: &mut Connection, item: &str, head: &Value| {
        call(c, "osce_start", json!({"itemId":item,"revisionId":head,"mode":"scheduled"}))
    };
    assert_eq!(start(&mut c, &copy, &copy_rev).unwrap_err(), "missing_resource");
    assert_eq!(start(&mut c, ITEM, rev).unwrap()["revisionId"], *rev);
}

#[test]
fn r1_reopens_seven_pinned_items_without_sync_or_duplicate_heads() {
    let mut c = open_in_memory_database().unwrap();
    ensure(&mut c).unwrap();
    ensure(&mut c).unwrap();
    let mut examples = 0;
    let mut r2_osce_scheduled = 0;
    for (osce, count) in [(true, 10), (false, 9)] {
        let page = call(
            &mut c,
            "resource_list",
            json!({"osce":osce,"filter":"builtin"}),
        )
        .unwrap();
        assert_eq!(page["packErrors"], json!([]));
        assert_eq!(page["total"], count);
        for entry in page["items"].as_array().unwrap() {
            let id = &entry["itemId"];
            let detail = call(&mut c, "resource_get", json!({"itemId":id})).unwrap();
            let meta = &detail["pack"];
            assert!(matches!(meta["packVersion"].as_str(), Some("R1" | "R2")));
            assert!(meta.get("reviewer").is_none() && meta.get("rightsEvidence").is_none());
            assert_eq!(detail["heads"].as_array().unwrap().len(), 1);
            let head = &detail["heads"][0];
            assert_eq!(head["revisionId"], meta["revisionId"]);
            let body = &head["payload"];
            assert_eq!(body["nodes"].as_array().unwrap().is_empty(), !osce);
            if osce {
                if meta["packVersion"] == "R2" {
                    call(
                        &mut c,
                        "resource_schedule",
                        json!({"itemId":id,"baseRevisionId":meta["revisionId"],"enabled":true}),
                    )
                    .unwrap();
                    call(
                        &mut c,
                        "resource_schedule",
                        json!({"itemId":id,"baseRevisionId":meta["revisionId"],"enabled":false}),
                    )
                    .unwrap();
                    r2_osce_scheduled += 1;
                }
                continue;
            }
            for ex in body["formula"]["examples"].as_array().unwrap() {
                let mut q =
                    json!({"itemId":id,"revisionId":meta["revisionId"],"inputs":ex["inputs"]});
                let result = call(&mut c, "resource_calculate", q.clone()).unwrap();
                assert_eq!(
                    result["value"].as_str().unwrap().parse::<f64>().unwrap(),
                    ex["expected"].as_str().unwrap().parse::<f64>().unwrap()
                );
                examples += 1;
                if body["tags"] == "IBW" {
                    assert_eq!(meta["inputChoices"]["b"].as_array().unwrap().len(), 2);
                    for bad in ["45.51", "48", "49,999", "50.1"] {
                        q["inputs"]["b"]["value"] = json!(bad);
                        q["inputChoices"] = json!({});
                        assert_eq!(
                            call(&mut c, "resource_calculate", q.clone()).unwrap_err(),
                            "invalid_choice: b"
                        );
                    }
                    for good in ["45,5", "50.0"] {
                        q["inputs"]["b"]["value"] = json!(good);
                        call(&mut c, "resource_calculate", q.clone()).unwrap();
                    }
                    q["inputs"]["b"] = Value::Null;
                    assert!(call(&mut c, "resource_calculate", q).is_err());
                }
            }
        }
    }
    assert_eq!(r2_osce_scheduled, 6);
    assert!(examples >= 50, "expected >= 50 verified R1+R2 examples, got {examples}");
    // Bật/tắt lịch ôn FSRS-5 đẩy sự kiện đồng bộ thẻ, nhưng không tạo bản sửa đổi body mới cho R1/R2.
    let custom_bodies: i64 = c
        .query_row(
            "SELECT count(*) FROM study_resource_revisions WHERE channel='body' AND device!='pack'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(custom_bodies, 0);
}

#[test]
fn search_resources_covers_r1_and_custom_vietnamese_diacritics_ranking_and_due() {
    let mut c = open_in_memory_database().unwrap();

    // Custom drug (matches scope/title with Vietnamese)
    let custom_drug_id = id();
    let mut drug_payload = station();
    drug_payload["kind"] = json!("drug");
    drug_payload["title"] = json!("Gây mê tĩnh mạch Etomidate");
    drug_payload["scope"] = json!("Khởi mê huyết động ổn định ở người lớn");
    drug_payload["tags"] = json!("ETOMIDATE, gay me");
    drug_payload["nodes"] = json!([]);
    drug_payload["drug"] = json!({
        "form": "Ống 20 mg/10 mL",
        "group": "Thuốc mê tĩnh mạch",
        "mechanism": "Tăng cường GABA-A",
        "notes": "Ức chế vỏ thượng thận thoáng qua",
        "contexts": "Khởi mê giả định"
    });
    save(&mut c, &custom_drug_id, drug_payload);

    // Custom OSCE station scheduled -> should return due_epoch_ms
    let custom_osce_id = id();
    let mut osce_payload = station();
    osce_payload["title"] = json!("Đặt nội khí quản khó");
    osce_payload["scope"] = json!("Chuẩn bị dụng cụ gây mê và kế hoạch đường thở");
    osce_payload["tags"] = json!("AIRWAY");
    let osce_rev = save(&mut c, &custom_osce_id, osce_payload);
    call(
        &mut c,
        "resource_schedule",
        json!({"itemId": custom_osce_id, "baseRevisionId": osce_rev, "enabled": true}),
    )
    .unwrap();

    // Soft-deleted custom formula -> must NOT appear
    let deleted_id = id();
    let del_rev = save(&mut c, &deleted_id, calc());
    call(
        &mut c,
        "resource_delete",
        json!({"itemId": deleted_id, "baseRevisionId": del_rev}),
    )
    .unwrap();

    // Empty / whitespace query returns empty
    assert!(search_resources(&c, "   ", None).unwrap().is_empty());

    // Search R1 drug by name ("propofol")
    let propofol_hits = search_resources(&c, "propofol", Some(10)).unwrap();
    assert!(!propofol_hits.is_empty());
    assert_eq!(propofol_hits[0].kind, "drug");
    assert_eq!(propofol_hits[0].origin, "r1");
    assert!(propofol_hits[0].due_epoch_ms.is_none());

    // Search R1 score ("apfel")
    let apfel_hits = search_resources(&c, "apfel", Some(10)).unwrap();
    assert_eq!(apfel_hits.len(), 1);
    assert_eq!(apfel_hits[0].kind, "score");
    assert_eq!(apfel_hits[0].origin, "r1");

    // Search R1 formula ("devine")
    let ibw_hits = search_resources(&c, "devine", Some(10)).unwrap();
    assert_eq!(ibw_hits.len(), 1);
    assert_eq!(ibw_hits[0].kind, "formula");
    assert_eq!(ibw_hits[0].origin, "r1");

    // Search R1 OSCE by Vietnamese without diacritics ("ngo doc")
    let last_hits = search_resources(&c, "ngo doc", Some(10)).unwrap();
    assert!(!last_hits.is_empty());
    assert_eq!(last_hits[0].kind, "osce");
    assert_eq!(last_hits[0].origin, "r1");
    assert_eq!(last_hits[0].tags, vec!["LAST".to_string()]);

    // Ranking: title prefix ("gây mê") beats scope/tags match ("gây mê" in scope of OSCE)
    let gm_no_accent = search_resources(&c, "gay me", Some(10)).unwrap();
    let gm_with_accent = search_resources(&c, "gây mê", Some(10)).unwrap();
    assert_eq!(gm_no_accent, gm_with_accent);
    assert_eq!(gm_no_accent[0].id, custom_drug_id);
    assert_eq!(gm_no_accent[0].origin, "custom");
    assert_eq!(
        gm_no_accent[0].tags,
        vec!["ETOMIDATE".to_string(), "gay me".to_string()]
    );

    let osce_hit = gm_no_accent
        .iter()
        .find(|h| h.id == custom_osce_id)
        .expect("custom OSCE matched via scope");
    assert!(osce_hit.due_epoch_ms.is_some());

    // Deleted item excluded
    assert!(
        search_resources(&c, "Đường đi", Some(20))
            .unwrap()
            .into_iter()
            .all(|h| h.id != deleted_id)
    );

    // Multi-token across title + scope + tags
    let multi = search_resources(&c, "etomidate huyet dong", Some(10)).unwrap();
    assert_eq!(multi.len(), 1);
    assert_eq!(multi[0].id, custom_drug_id);

    // Limit respected
    assert_eq!(search_resources(&c, "gay me", Some(1)).unwrap().len(), 1);

    // Boundary checks: empty query, limit 0, SQL LIKE wildcards (not acting as wildcards), R1 tags ("ibw", "last")
    assert!(search_resources(&c, "", None).unwrap().is_empty());
    assert!(search_resources(&c, "  \t\n ", Some(10)).unwrap().is_empty());
    assert!(search_resources(&c, "gay me", Some(0)).unwrap().is_empty());
    assert!(search_resources(&c, "%%%", Some(20)).unwrap().is_empty());
    let pct_hits = search_resources(&c, "%", Some(20)).unwrap();
    assert!(
        !pct_hits.is_empty()
            && pct_hits.iter().all(|h| {
                h.title.contains('%')
                    || h.scope.contains('%')
                    || h.tags.iter().any(|t| t.contains('%'))
            }),
        "SQL LIKE '%' must match literal '%' only, never act as a wildcard"
    );
    assert!(search_resources(&c, "_", Some(20)).unwrap().is_empty());
    assert_eq!(search_resources(&c, "ibw", Some(5)).unwrap()[0].kind, "formula");
    assert_eq!(search_resources(&c, "last", Some(5)).unwrap()[0].kind, "osce");
}
