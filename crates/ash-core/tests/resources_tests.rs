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
fn r1_reopens_seven_pinned_items_without_sync_or_duplicate_heads() {
    let mut c = open_in_memory_database().unwrap();
    ensure(&mut c).unwrap();
    ensure(&mut c).unwrap();
    let mut examples = 0;
    for (osce, count) in [(true, 4), (false, 3)] {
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
            assert_eq!(meta["packVersion"], "R1");
            assert!(meta.get("reviewer").is_none() && meta.get("rightsEvidence").is_none());
            assert_eq!(detail["heads"].as_array().unwrap().len(), 1);
            let head = &detail["heads"][0];
            assert_eq!(head["revisionId"], meta["revisionId"]);
            let body = &head["payload"];
            assert_eq!(body["nodes"].as_array().unwrap().is_empty(), !osce);
            if osce {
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
    assert_eq!(examples, 26);
    assert!(pending(&c).unwrap().is_empty());
}
