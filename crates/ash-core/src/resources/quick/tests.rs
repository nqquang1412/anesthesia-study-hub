use super::model::{Column, Content, Level, RowKind};
use super::*;
use serde_json::json;

mod compatibility;

const CATALOG: PinnedFile<'_> = PinnedFile {
    raw: include_str!("tests/editions.json"),
    sha256: "18f4678f6c19e75255541c7e237ebf09111864c28211b4e91a41fa89334b3758",
};

const ITEMS: &[(&str, PinnedFile<'_>)] = &[
    (
        "quick-drug",
        PinnedFile {
            raw: include_str!("tests/drug.json"),
            sha256: "85689714e168cd2a77cfd05fc96071fae55b5d587d2da7f176cf355903625f07",
        },
    ),
    (
        "quick-formula",
        PinnedFile {
            raw: include_str!("tests/formula.json"),
            sha256: "da509429897ae1a8f7777f95c3de522d524a50225675279b506793e379130ca0",
        },
    ),
    (
        "quick-score",
        PinnedFile {
            raw: include_str!("tests/score.json"),
            sha256: "24bf9845b904d3fb22cdb731aab5ac3964da60206f9f31309c45a12bbc64c63c",
        },
    ),
    (
        "quick-flow",
        PinnedFile {
            raw: include_str!("tests/flow.json"),
            sha256: "eb70f7f0a59afbd8b960df6559bb8674d10c5d2894cfc529b2877ef43a857f61",
        },
    ),
];

#[test]
fn fake_pack_is_test_only_and_preserves_context_sources_and_pages() {
    assert!(embedded().items.is_empty());
    let pack = load(Some(CATALOG), ITEMS);
    assert_eq!(pack.skipped, 0);
    assert_eq!(pack.items.len(), 4);
    assert_eq!(pack.editions.unwrap()[2].language, "en");
    let drug = &pack.items[0].payload;
    let Content::Drug { rows } = &drug.content else {
        panic!("Sai loại mục thử");
    };
    assert!(matches!(rows[1].kind, RowKind::Form));
    assert!(matches!(rows[3].level, Level::Additional));
    assert!(rows[3].cells[0].qualitative);
    assert_eq!(rows[2].population, "không nêu");
    assert_eq!(rows[2].context, rows[3].context);
    assert_ne!(rows[2].context_id, rows[3].context_id);
    let cells = &rows[2].cells;
    assert_eq!(cells[0].anchor_ids, ["a1", "a5"]);
    assert_eq!(cells[0].note.as_ref().unwrap().anchor_ids, ["b2", "ref"]);
    assert!(matches!(cells[2].column, Column::Supplementary));
    assert_eq!(drug.anchors[0].page.as_ref().unwrap().rects.len(), 2);
    assert_eq!(drug.anchors[1].page.as_ref().unwrap().pdf_page, 5);
    assert!(drug.anchors[2].page.as_ref().unwrap().rects.is_empty());
    assert!(drug.anchors[4].page.is_none());
    assert!(matches!(pack.items[1].payload.content, Content::Formula { .. }));
    assert!(matches!(pack.items[2].payload.content, Content::Score { .. }));
    assert!(matches!(pack.items[3].payload.content, Content::Flowchart { .. }));
}

fn replace_item(index: usize, raw: &str, sha256: &str) -> Pack {
    let mut files = ITEMS.to_vec();
    files[index].1 = PinnedFile { raw, sha256 };
    load(Some(CATALOG), &files)
}

fn assert_isolated(pack: Pack, index: usize) {
    assert_eq!(pack.skipped, 1);
    assert_eq!(pack.items.len(), ITEMS.len() - 1);
    assert!(!pack.items.iter().any(|item| item.item_id == ITEMS[index].0));
}

#[test]
fn pins_whole_file_by_id_and_checks_canonical_payload_independently() {
    let (_, file) = ITEMS[0];
    // Một byte thuộc metadata thay đổi, payload và băm tự khai vẫn đúng.
    let raw = file.raw.replace("2026-12-26", "2026-12-25");
    assert_isolated(replace_item(0, &raw, file.sha256), 0);
    let mut item: Value = file.parse().unwrap();
    item["payload"]["title"] = json!("Sai băm payload");
    let raw = item.to_string();
    assert_isolated(replace_item(0, &raw, &db::sha256_hex_bytes(raw.as_bytes())), 0);

    let mut item: Value = file.parse().unwrap();
    item["sha256"] = json!("0".repeat(64));
    let raw = item.to_string();
    assert_isolated(replace_item(0, &raw, &db::sha256_hex_bytes(raw.as_bytes())), 0);

    // Tự băm lại payload cũng không qua được ghim độc lập.
    item["payload"]["title"] = json!("Thay tên");
    item["sha256"] = json!(digest(&item["payload"]));
    assert_isolated(replace_item(0, &item.to_string(), file.sha256), 0);
    assert_isolated(replace_item(0, ITEMS[1].1.raw, ITEMS[1].1.sha256), 0);
}

#[test]
fn malformed_and_unknown_fields_are_isolated_even_with_a_valid_file_pin() {
    let mut item: Value = ITEMS[1].1.parse().unwrap();
    item["payload"]["content"]["html"] = json!("QA");
    item["sha256"] = json!(digest(&item["payload"]));
    let raw = item.to_string();
    for invalid in ["{", &raw] {
        let hash = db::sha256_hex_bytes(invalid.as_bytes());
        assert_isolated(replace_item(1, invalid, &hash), 1);
    }
}

#[test]
fn ambiguous_ids_reject_both_files_without_poisoning_other_items() {
    let mut files = ITEMS.to_vec();
    files.push(ITEMS[0]);
    let pack = load(Some(CATALOG), &files);
    assert_eq!(pack.skipped, 2);
    assert!(!pack.items.iter().any(|item| item.item_id == ITEMS[0].0));
    let mut item: Value = ITEMS[0].1.parse().unwrap();
    item["revisionId"] = ITEMS[1].1.parse::<Value>().unwrap()["revisionId"].clone();
    let raw = item.to_string();
    let pack = replace_item(0, &raw, &db::sha256_hex_bytes(raw.as_bytes()));
    assert_eq!(pack.skipped, 2);
    assert_eq!(pack.items[0].item_id, "quick-score");
    assert_eq!(pack.items[1].item_id, "quick-flow");
}

#[test]
fn broken_catalog_disables_all_pdf_targets_but_not_citations() {
    let raw = CATALOG.raw.replacen("pdf-a", "pdf-z", 1);
    let pack = load(Some(PinnedFile { raw: &raw, ..CATALOG }), ITEMS);
    assert!(pack.editions.is_none());
    assert_eq!(pack.skipped, 0);
    assert!(pack.items.iter().flat_map(|i| &i.payload.anchors).all(|a| a.page.is_none()));
    assert_eq!(pack.items[0].payload.sources[0].title, "Tài liệu giả a");
    assert_eq!(pack.items[0].payload.anchors[0].location, "Mục giả 1");

    for (path, value) in [
        ("/packVersion", json!(2)),
        ("/editions/1/editionId", json!("pdf-a")),
        ("/editions/1/pageCount", json!(0)),
        ("/editions/1/fileSha256", json!("sai")),
    ] {
        let mut catalog: Value = CATALOG.parse().unwrap();
        *catalog.pointer_mut(path).unwrap() = value;
        let raw = catalog.to_string();
        let hash = db::sha256_hex_bytes(raw.as_bytes());
        assert!(load_editions(PinnedFile { raw: &raw, sha256: &hash }).is_err());
    }
}

// Ghim lại cả hai lớp trong từng ca để lỗi cấu trúc không bị che bởi lỗi băm.
fn reject(index: usize, path: &str, value: Value) {
    let mut item: Value = ITEMS[index].1.parse().unwrap();
    *item.pointer_mut(path).unwrap() = value;
    item["sha256"] = json!(digest(&item["payload"]));
    let raw = item.to_string();
    let pack = replace_item(index, &raw, &db::sha256_hex_bytes(raw.as_bytes()));
    assert_eq!(pack.skipped, 1, "Không từ chối {path}");
    assert_isolated(pack, index);
}

#[test]
fn rejects_bad_versions_dates_contexts_and_dangling_sources() {
    for (path, value) in [
        ("/packVersion", json!(2)),
        ("/language", json!("xx")),
        ("/reviewedOn", json!("2026-02-29")),
        ("/payload/sources/0/checked", json!("2026-12-27")),
        ("/payload/sources/0/checked", json!("2026-13-01")),
        ("/payload/sources", json!([])),
        ("/payload/sources/0/rights", json!(" ")),
        ("/payload/sources/0/sourceId", json!("b")),
        ("/payload/anchors/0/sourceId", json!("missing")),
        ("/payload/anchors/1/anchorId", json!("a1")),
        ("/payload/content/rows/2/rowId", json!("row-0")),
        ("/payload/content/rows/2/population", json!("")),
        ("/payload/content/rows/2/cells/0/unit", Value::Null),
        ("/payload/content/rows/2/cells/1/column", json!("first")),
        ("/payload/content/rows/3/cells/0/column", json!("supplementary")),
        ("/payload/content/rows/2/cells/0/anchorIds", json!(["b2"])),
        ("/payload/content/rows/2/cells/0/note/anchorIds", json!([])),
        ("/payload/content/rows/2/cells/0/note/anchorIds", json!(["missing"])),
    ] {
        reject(0, path, value);
    }
}

#[test]
fn rejects_bad_page_edition_and_out_of_bounds_rects() {
    for (key, value) in [
        ("pdfPage", json!(0)),
        ("pdfPage", json!(6)),
        ("editionId", json!("pdf-c")),
        ("editionId", json!("unknown")),
        ("rects", json!([[0, 0, 0, 1]])),
        ("rects", json!([[0, 0, 1, -1]])),
        ("rects", json!([[-0.1, 0, 1, 1]])),
        ("rects", json!([[0, 0, 1, 1], [0.1, 0, 1, 1]])),
        ("rects", json!([[0, 0.1, 1, 1]])),
    ] {
        reject(0, &format!("/payload/anchors/0/page/{key}"), value);
    }
}

#[test]
fn rejects_missing_coefficient_score_or_node_sources_and_cyclic_graph() {
    reject(1, "/payload/content/expression/left/id", json!("y"));
    reject(1, "/payload/content/expression/right/anchorIds", json!([]));
    reject(2, "/payload/content/criteria/0/anchorIds", json!(["missing"]));
    reject(3, "/payload/content/nodes/0/source", json!("missing"));
    reject(3, "/payload/content/nodes/1/edges/0/target", json!("missing"));
    reject(3, "/payload/content/nodes/1/edges/0/target", json!("left"));
}
