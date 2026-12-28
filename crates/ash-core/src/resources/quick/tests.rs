use super::model::{Column, Content, Level};
use super::*;
use serde_json::json;

mod compatibility;

const CATALOG: PinnedFile<'_> = PinnedFile {
    raw: include_str!("tests/editions.json"),
    sha256: "6f912fe36995ead912d353fe8698eb39e93a7d676f869768b65272d574c4a0d5",
};

const ITEMS: &[(&str, PinnedFile<'_>)] = &[
    (
        "quick-drug",
        PinnedFile {
            raw: include_str!("tests/drug.json"),
            sha256: "64645116fc19d476010833adf0fac8f1c6eb7b68eadc93098701ec25ecbf6261",
        },
    ),
    (
        "quick-formula",
        PinnedFile {
            raw: include_str!("tests/formula.json"),
            sha256: "9c963051a40576ecc5bfb495a8700bde0f2ecd36f3f2c9d1a24106ffa8075e5d",
        },
    ),
    (
        "quick-score",
        PinnedFile {
            raw: include_str!("tests/score.json"),
            sha256: "12e2fdfa631b767ae6065786fddf9851ce26b5032c38626117b7c88a3d0af671",
        },
    ),
    (
        "quick-flow",
        PinnedFile {
            raw: include_str!("tests/flow.json"),
            sha256: "16740003517c27e17f0d2598696910d7e51bd91a56e506f200cac9c79d63de4a",
        },
    ),
];

#[test]
fn fake_pack_is_test_only_and_preserves_context_sources_and_pages() {
    let release = embedded();
    assert!(release.editions.is_some());
    assert_eq!(release.skipped, 0);
    assert!(!release.items.is_empty());
    assert!(
        !release
            .items
            .iter()
            .any(|item| ITEMS.iter().any(|(id, _)| item.item_id == *id))
    );
    let pack = load(Some(CATALOG), ITEMS);
    assert_eq!(pack.skipped, 0);
    assert_eq!(pack.items.len(), 4);
    assert_eq!(pack.editions.unwrap()[2].language, "en");
    let drug = &pack.items[0].payload;
    let Content::Drug { class, forms, doses, onset, duration, cautions, missing } = &drug.content else {
        panic!("Sai loại mục thử");
    };
    assert_eq!(class.value, "Lớp giả");
    assert_eq!(forms[0].value, "Dạng giả");
    assert_eq!(doses[0].display_group, doses[1].display_group);
    assert_eq!(doses[0].population, "không nêu");
    assert_eq!(doses[0].route, "không nêu");
    assert_eq!(doses[1].route, "Đường B");
    assert!(doses[1].unit.is_none());
    assert_eq!(doses[0].amount.anchor_ids, ["a1", "a5"]);
    assert_eq!(doses[0].notes[0].anchor_ids, ["b2"]);
    assert_eq!(doses[0].notes[1].anchor_ids, ["a5", "a1"]);
    assert_eq!(doses[0].notes[2].anchor_ids, ["a5"]);
    assert!(doses[2..].iter().all(|d| d.column == Column::Supplementary));
    assert!(matches!(onset[0].level, Level::Additional));
    assert!(onset[0].qualitative);
    assert_eq!(duration[0].time.source_id, "c");
    assert_eq!(cautions[0].value, "Lưu ý thử");
    assert_eq!(missing, &["Thiếu dữ liệu thử"]);
    assert!(doses[0].unit.is_some());
    assert_eq!(onset[0].notes[0].source_id, "b");
    let pages = &drug.anchors[0].pages;
    assert_eq!(pages.len(), 3);
    assert_eq!(pages[0].rects.len(), 2);
    assert_eq!(pages[1].edition_id, "pdf-a-en");
    assert_eq!(pages[1].rects, [[0.1, 0.1, 0.3, 0.2]]);
    assert_eq!(pages[2].pdf_page, 4);
    assert_eq!(drug.anchors[1].pages[0].pdf_page, 5);
    assert_eq!(drug.anchors[3].pages[0].edition_id, "pdf-c");
    assert!(drug.anchors[5].pages.is_empty());
    assert_eq!(pack.items[3].payload.anchors[0].pages.len(), 3);
    assert!(matches!(pack.items[1].payload.content, Content::Formula { .. }));
    assert!(matches!(pack.items[2].payload.content, Content::Score { .. }));
    assert!(matches!(pack.items[3].payload.content, Content::Flowchart { .. }));
}

#[test]
fn embedded_pack_pins_every_approved_item_without_skips_or_internal_leaks() {
    let release = embedded();
    assert_eq!(release.skipped, 0);
    let editions = release.editions.as_ref().expect("missing approved editions");
    assert_eq!(editions.len(), 8);
    assert_eq!(editions.iter().filter(|e| e.language == "vi").count(), 4);
    assert_eq!(editions.iter().filter(|e| e.language == "en").count(), 4);
    assert_eq!(APPROVED_ITEMS.len(), 74);
    assert_eq!(release.items.len(), 74);
    assert_eq!(
        release
            .items
            .iter()
            .filter(|i| matches!(i.payload.content, Content::Drug { .. }))
            .count(),
        25
    );
    assert_eq!(
        release
            .items
            .iter()
            .filter(|i| matches!(
                i.payload.content,
                Content::Formula { .. } | Content::Score { .. }
            ))
            .count(),
        12
    );
    assert_eq!(
        release
            .items
            .iter()
            .filter(|i| matches!(i.payload.content, Content::Flowchart { .. }))
            .count(),
        9
    );
    assert_eq!(
        release
            .items
            .iter()
            .filter(|i| matches!(i.payload.content, Content::Guideline { .. }))
            .count(),
        28
    );

    let c = db::open_in_memory_database().unwrap();
    c.pragma_update(None, "query_only", true).unwrap();
    let before = c.total_changes();
    for item in &release.items {
        let detail = item.detail(&c).unwrap();
        let lower = detail.to_string().to_lowercase();
        // Không cấm cụm từ lâm sàng "quy trình" vì các lưu đồ R1 (DAS/RCUK) dùng hợp lệ
        // ("quy trình đã huấn luyện", "quy trình của cơ sở"); với từ ngắn tiếng Anh dùng
        // khớp ranh giới từ để không bắt nhầm từ y khoa như "tissue".
        for forbidden_word in ["worker", "issue"] {
            assert!(
                !lower
                    .split(|ch: char| !ch.is_alphanumeric())
                    .any(|token| token == forbidden_word),
                "{} leaked word {forbidden_word}",
                item.item_id
            );
        }
        for forbidden in [
            "phiếu",
            "bản nháp",
            "người soạn",
            "người bệnh",
            "\"trich\"",
            "\"nghi_ngo\"",
            "\"doi_chieu\"",
        ] {
            assert!(
                !lower.contains(forbidden),
                "{} leaked {forbidden}",
                item.item_id
            );
        }
        assert!(!item.payload.anchors.is_empty(), "{}", item.item_id);
        for anchor in &item.payload.anchors {
            for page in &anchor.pages {
                let ed = editions
                    .iter()
                    .find(|e| e.edition_id == page.edition_id)
                    .unwrap();
                assert!((1..=ed.page_count).contains(&page.pdf_page));
            }
        }
    }
    assert_eq!(c.total_changes(), before);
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
    assert_isolated(replace_item(0, "{", &db::sha256_hex_bytes(b"{")), 0);
    for field in ["html", "nghi_ngo", "doi_chieu"] {
        let mut item: Value = ITEMS[0].1.parse().unwrap();
        item["payload"]["content"][field] = json!(["QA"]);
        item["sha256"] = json!(digest(&item["payload"]));
        let raw = item.to_string();
        assert_isolated(replace_item(0, &raw, &db::sha256_hex_bytes(raw.as_bytes())), 0);
    }
}

#[test]
fn ambiguous_ids_reject_both_files_without_poisoning_other_items() {
    let mut files = ITEMS.to_vec();
    files.push(ITEMS[0]);
    let hash = db::sha256_hex_bytes(b"{");
    for bad in [
        ITEMS[0].1,
        PinnedFile { raw: "{", sha256: &hash },
        PinnedFile { sha256: "sai", ..ITEMS[0].1 },
    ] {
        files.last_mut().unwrap().1 = bad;
        let pack = load(Some(CATALOG), &files);
        assert_eq!(pack.skipped, 2);
        assert!(!pack.items.iter().any(|i| i.item_id == ITEMS[0].0));
    }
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
    assert!(pack.items.iter().flat_map(|i| &i.payload.anchors).all(|a| a.pages.is_empty()));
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
        ("/payload/content/doses/1/rowId", json!("dose-0")),
        ("/payload/content/doses/0/population", json!("")),
        ("/payload/content/doses/1/route", json!(" ")),
        ("/payload/content/doses/1/column", json!("first")),
        ("/payload/content/doses/0/amount/anchorIds", json!(["a1", "b2", "a5"])),
        ("/payload/content/doses/0/notes/0/anchorIds", json!([])),
        ("/payload/content/doses/0/notes/1/anchorIds", json!(["a5", "b2"])),
        ("/payload/content/class/anchorIds", json!(["a1", "b2"])),
        ("/payload/content/forms/0/anchorIds", json!(["missing"])),
        ("/payload/content/onset/0/time/anchorIds", json!(["b2"])),
        ("/payload/content/missing", json!([""])),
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
        reject(0, &format!("/payload/anchors/0/pages/0/{key}"), value);
    }
    reject(0, "/payload/anchors/0/pages/2/pdfPage", json!(2));
    reject(3, "/payload/anchors/0/pages/1/editionId", json!("pdf-b"));
    for invalid in ["NaN", "1e309"] {
        let raw = ITEMS[0].1.raw.replacen("0.25", invalid, 1);
        assert_ne!(raw, ITEMS[0].1.raw);
        assert_isolated(replace_item(0, &raw, &db::sha256_hex_bytes(raw.as_bytes())), 0);
    }
}

#[test]
fn rejects_missing_coefficient_score_or_node_sources_and_cyclic_graph() {
    let root = "/payload/content/expression/branches/0/expression/operand";
    reject(1, &format!("{root}/left/id"), json!("y"));
    reject(1, &format!("{root}/right/anchorIds"), json!([]));
    reject(1, "/payload/content/expression/branches", json!([]));
    reject(1, "/payload/content/result", json!(""));
    reject(1, "/payload/content/limits/0/anchorIds", json!(["missing"]));
    reject(1, "/payload/content/reference/0/value", json!(""));
    reject(2, "/payload/content/total", json!(""));
    reject(2, "/payload/content/interpretations/0/anchorIds", json!([]));
    reject(2, "/payload/content/criteria/0/anchorIds", json!(["missing"]));
    reject(3, "/payload/content/nodes/0/source", json!("missing"));
    reject(3, "/payload/content/nodes/1/edges/0/target", json!("missing"));
    reject(3, "/payload/content/nodes/1/edges/0/target", json!("left"));
}

pub(super) fn valid_guideline_value() -> Value {
    let payload = json!({
        "title": "Khuyến cáo theo dõi và hóa giải giãn cơ giả lập",
        "aliases": ["TOF", "sugammadex", "NMB 2023"],
        "group": "Giãn cơ",
        "scope": "Phục vụ học tập, không thay thế phác đồ lâm sàng",
        "sources": [
            {
                "sourceId": "gl",
                "title": "ASA Practice Guidelines for Monitoring and Antagonism of Neuromuscular Blockade",
                "edition": "Anesthesiology 2023",
                "version": "2023",
                "author": "ASA Task Force",
                "location": "Recommendations 1–6",
                "rights": "Tóm tắt học thuật đối chiếu ngoại tuyến",
                "checked": "2026-12-20"
            },
            {
                "sourceId": "a",
                "title": "Tài liệu giả a",
                "edition": "QA a",
                "version": "1",
                "author": "QA",
                "location": "Chương 24",
                "rights": "Dữ liệu giả dùng trong kiểm thử",
                "checked": "2026-12-20"
            }
        ],
        "anchors": [
            {
                "anchorId": "gl-1",
                "sourceId": "gl",
                "location": "Recommendation 1, p. 18",
                "pages": []
            },
            {
                "anchorId": "book-a1",
                "sourceId": "a",
                "location": "Chương 24, trang 2",
                "pages": [
                    {
                        "editionId": "pdf-a",
                        "pdfPage": 2,
                        "printedLabel": "24",
                        "rects": [[0.1, 0.2, 0.4, 0.1]]
                    }
                ]
            }
        ],
        "content": {
            "kind": "guideline",
            "organization": "ASA · 2023",
            "publishedYear": 2023,
            "supersedes": "Cập nhật thực hành theo dõi định tính cũ",
            "keyUpdates": [
                {
                    "sourceId": "gl",
                    "value": "Khuyến cáo theo dõi định lượng tại cơ khép ngón cái và xác nhận TOF ratio >= 0,9 trước rút ống.",
                    "anchorIds": ["gl-1"]
                }
            ],
            "recommendations": [
                {
                    "section": "Theo dõi định lượng & hóa giải",
                    "statement": {
                        "sourceId": "gl",
                        "value": "Ưu tiên sugammadex hơn neostigmine ở mức phong bế sâu, trung bình và nông do rocuronium/vecuronium.",
                        "anchorIds": ["gl-1"]
                    },
                    "strength": "Strong · Moderate",
                    "textbookAnchorIds": ["book-a1"]
                }
            ],
            "thresholds": [
                {
                    "label": "Ngưỡng rút NKQ an toàn",
                    "value": "TOF ratio >= 0,90 tại adductor pollicis",
                    "anchorIds": ["gl-1", "book-a1"]
                }
            ],
            "pitfalls": [
                {
                    "sourceId": "gl",
                    "value": "Đánh giá lâm sàng đơn thuần (nâng đầu 5 giây) không loại trừ được giãn cơ tồn dư.",
                    "anchorIds": ["gl-1"]
                }
            ]
        }
    });
    json!({
        "packVersion": 1,
        "itemId": "quick-gl-test",
        "revisionId": "00000000-0000-4000-8000-000000000099",
        "language": "vi",
        "reviewedOn": "2026-12-26",
        "sha256": digest(&payload),
        "payload": payload
    })
}

fn load_single_guideline(item: &Value) -> Pack {
    let raw = item.to_string();
    let hash = db::sha256_hex_bytes(raw.as_bytes());
    let files = [("quick-gl-test", PinnedFile { raw: &raw, sha256: &hash })];
    load(Some(CATALOG), &files)
}

#[test]
fn guideline_content_validates_cross_source_textbook_anchors_and_optional_fields() {
    let full = valid_guideline_value();
    let pack = load_single_guideline(&full);
    assert_eq!(pack.skipped, 0);
    assert_eq!(pack.items.len(), 1);

    let c = db::open_in_memory_database().unwrap();
    let summary = pack.items[0].summary(&c).unwrap();
    assert_eq!(summary["kind"], "guideline");
    assert_eq!(summary["itemId"], "quick-gl-test");
    assert!(summary["r1"].is_null());

    let detail = pack.items[0].detail(&c).unwrap();
    assert_eq!(detail["kind"], "guideline");
    assert_eq!(detail["content"]["kind"], "guideline");
    assert_eq!(detail["content"]["organization"], "ASA · 2023");
    assert_eq!(detail["content"]["publishedYear"], 2023);
    assert_eq!(
        detail["content"]["recommendations"][0]["textbookAnchorIds"],
        json!(["book-a1"])
    );

    // Các trường tùy chọn (supersedes, strength, textbookAnchorIds, thresholds, pitfalls) được phép lược bỏ.
    let mut minimal = valid_guideline_value();
    minimal["payload"]["sources"] = json!([minimal["payload"]["sources"][0].clone()]);
    minimal["payload"]["anchors"] = json!([minimal["payload"]["anchors"][0].clone()]);
    let content = minimal["payload"]["content"].as_object_mut().unwrap();
    content.remove("supersedes");
    content.remove("thresholds");
    content.remove("pitfalls");
    let rec = content["recommendations"][0].as_object_mut().unwrap();
    rec.remove("strength");
    rec.remove("textbookAnchorIds");
    minimal["sha256"] = json!(digest(&minimal["payload"]));

    let min_pack = load_single_guideline(&minimal);
    assert_eq!(min_pack.skipped, 0);
    let min_detail = min_pack.items[0].detail(&c).unwrap();
    assert!(min_detail["content"].get("supersedes").is_none());
    assert!(min_detail["content"].get("thresholds").is_none());
    assert!(min_detail["content"].get("pitfalls").is_none());
    assert!(min_detail["content"]["recommendations"][0].get("strength").is_none());
    assert!(min_detail["content"]["recommendations"][0].get("textbookAnchorIds").is_none());
}

#[test]
fn rejects_invalid_guideline_fields_wrong_book_and_unused_anchors() {
    for (path, value) in [
        ("/payload/content/organization", json!("   ")),
        ("/payload/content/publishedYear", json!(1989)),
        ("/payload/content/publishedYear", json!(2101)),
        ("/payload/content/supersedes", json!("  ")),
        ("/payload/content/keyUpdates", json!([])),
        ("/payload/content/keyUpdates/0/value", json!("")),
        ("/payload/content/keyUpdates/0/anchorIds", json!(["book-a1"])),
        ("/payload/content/recommendations", json!([])),
        ("/payload/content/recommendations/0/section", json!(" ")),
        ("/payload/content/recommendations/0/strength", json!(" ")),
        ("/payload/content/recommendations/0/statement/anchorIds", json!(["book-a1"])),
        ("/payload/content/recommendations/0/textbookAnchorIds", json!(["missing"])),
        ("/payload/content/recommendations/0/textbookAnchorIds", json!(["book-a1", "book-a1"])),
        ("/payload/content/recommendations/0/textbookAnchorIds", json!([""])),
        ("/payload/content/thresholds/0/label", json!("")),
        ("/payload/content/thresholds/0/value", json!(" ")),
        ("/payload/content/thresholds/0/anchorIds", json!(["missing"])),
        ("/payload/content/pitfalls/0/value", json!(" ")),
        ("/payload/content/pitfalls/0/anchorIds", json!(["book-a1"])),
    ] {
        let mut bad = valid_guideline_value();
        *bad.pointer_mut(path).unwrap_or_else(|| panic!("missing {path}")) = value;
        bad["sha256"] = json!(digest(&bad["payload"]));
        let pack = load_single_guideline(&bad);
        assert_eq!(pack.skipped, 1, "Không từ chối Guideline lỗi tại {path}");
        assert!(pack.items.is_empty());
    }

    // Từ chối trường không xác định (deny_unknown_fields) trên cả Content::Guideline và GuidelineRec.
    let mut bad_unknown_top = valid_guideline_value();
    bad_unknown_top["payload"]["content"]["unknownField"] = json!("x");
    bad_unknown_top["sha256"] = json!(digest(&bad_unknown_top["payload"]));
    assert_eq!(load_single_guideline(&bad_unknown_top).skipped, 1);

    let mut bad_unknown_rec = valid_guideline_value();
    bad_unknown_rec["payload"]["content"]["recommendations"][0]["unknownRecField"] = json!("x");
    bad_unknown_rec["sha256"] = json!(digest(&bad_unknown_rec["payload"]));
    assert_eq!(load_single_guideline(&bad_unknown_rec).skipped, 1);

    // Thừa Anchor không được tham chiếu ở cả statement, textbookAnchorIds lẫn thresholds -> unused_anchor.
    let mut unused = valid_guideline_value();
    unused["payload"]["content"]["recommendations"][0]["textbookAnchorIds"] = json!([]);
    unused["payload"]["content"]["thresholds"][0]["anchorIds"] = json!(["gl-1"]);
    unused["sha256"] = json!(digest(&unused["payload"]));
    let pack = load_single_guideline(&unused);
    assert_eq!(pack.skipped, 1, "Không từ chối unused_anchor trên Guideline");
}
