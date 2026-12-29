//! Only compile-time assets may confer built-in status.
use super::*;
const EMBEDDED: &[&str] = &[
    include_str!("r1/last.json"),
    include_str!("r1/mh.json"),
    include_str!("r1/das.json"),
    include_str!("r1/rcuk.json"),
    include_str!("r1/ibw.json"),
    include_str!("r1/apfel.json"),
    include_str!("r1/pro.json"),
    include_str!("r2/laryngospasm.json"),
    include_str!("r2/bronchospasm.json"),
    include_str!("r2/high-spinal.json"),
    include_str!("r2/major-hemorrhage.json"),
    include_str!("r2/puma-esophageal.json"),
    include_str!("r2/acls-periop-2025.json"),
    include_str!("r2/stop-bang.json"),
    include_str!("r2/rcri.json"),
    include_str!("r2/qsofa.json"),
    include_str!("r2/frail.json"),
    include_str!("r2/abw.json"),
    include_str!("r2/lipid20-bolus.json"),
    include_str!("r3/calc-aldrete.json"),
    include_str!("r3/calc-ariscat.json"),
    include_str!("r3/calc-caprini-vte.json"),
    include_str!("r3/calc-child-pugh.json"),
    include_str!("r3/calc-cockcroft-gault.json"),
    include_str!("r3/calc-el-ganzouri.json"),
    include_str!("r3/calc-gcs.json"),
    include_str!("r3/calc-holliday-segar.json"),
    include_str!("r3/calc-lung-protective-vt.json"),
    include_str!("r3/calc-mabl.json"),
    include_str!("r3/calc-parkland.json"),
    include_str!("r3/calc-vasopressor-pump.json"),
    include_str!("r3/drug-atropine.json"),
    include_str!("r3/drug-bupivacaine.json"),
    include_str!("r3/drug-cisatracurium.json"),
    include_str!("r3/drug-dexmedetomidine.json"),
    include_str!("r3/drug-ephedrine.json"),
    include_str!("r3/drug-etomidate.json"),
    include_str!("r3/drug-fentanyl.json"),
    include_str!("r3/drug-ketamine.json"),
    include_str!("r3/drug-lidocaine.json"),
    include_str!("r3/drug-midazolam.json"),
    include_str!("r3/drug-morphine.json"),
    include_str!("r3/drug-neostigmine.json"),
    include_str!("r3/drug-norepinephrine.json"),
    include_str!("r3/drug-ondansetron.json"),
    include_str!("r3/drug-phenylephrine.json"),
    include_str!("r3/drug-remifentanil.json"),
    include_str!("r3/drug-rocuronium.json"),
    include_str!("r3/drug-succinylcholine.json"),
    include_str!("r3/drug-sugammadex.json"),
    include_str!("r3/drug-tranexamic-acid.json"),
];
// Pin complete review files separately from the canonical payload hashes.
const APPROVED_FILES: &[&str] = &[
    "51ee5de5ec43f74bd5bec83a74c5a7c23d569b6c53306170522daba0d7003d3b",
    "b3129128fd71ceaafa1263ffa02c5ea0c7afd6906c0f6dd3ded05c2fbaaa23bd",
    "06e114bb35356732e45fb916aec5b5df8d90a379f5dc9a8d63509b8bf7632b97",
    "c9b34138256c7d4a1ac278c531a919c8f0552400399a136897c893d7a117cb2b",
    "04f57116d4d36b13a3640bb3337e7a8b33b148222da187180b64cf7c4b28a33a",
    "ede661ff305da209ecbb805e716a8a949a33b19dbb31536021bfe28b47220790",
    "4cff4d5812867fbffb8ed150dc0399afa72e3419c49cf50d5c45722cf31eadf6",
    "a430939bda8b328f234b9306b713a1f4a60f38bf392d3a90f669a6c5fb2407d6",
    "776ee57309d63cdc6151e208cc69a4c3d0baf4ff06d59867625c833adc150dbd",
    "fa637ca4b6903d5ba162e056c6fa2513e945349efa1ce17dca64ae2354baf747",
    "a35eb56528e6444029c54be46533bc1259ade15119aac195475e8e5f1a8da24c",
    "c8c18afe42956f527b3fe2c238f026515ae57790c621261af17310a3c749d624",
    "40188c1efe5066b188ba0c600c188f70c8cc51a3430bc3e359cfab5fc02c869d",
    "b21115eb9b2fd69545b38b9e0506de6f45c3d78c9fb693ecca9fa5f614032def",
    "86fc737c502341409ac3ccab84460e108354339342494fafece458c4a23c8fac",
    "d660a497ca81ecdc199f05539899317ffb41e1ff77976dd678a50d39fb85101b",
    "84a5670e34764d08171c421f2cbc0b980106b75c3cb4bc6e23407f8aeed43bc6",
    "8c68acb1683bd454569529b1a5fcb63f39f19b1fac0c62f970a18971d1c59458",
    "570c55dd4cb1d46bacc8d61036341c04467e3e7543eb8d11c7dbba97d253d392",
    "d58110c777c21bc5ad85cbbe5672bd1ebb9420cac6ea421afec672f13502d6b7",
    "7c78ff9f7fd66fb6abe257da57f540c7d2aca09f8eefa6053c0c1407921c6d81",
    "3a391411354ea7d9e6fbc447cc75fb5fa95a220800e1bf09fec05b2979857c26",
    "c269a512fdd531187d2d3a85453a487f3ab81dede6851dcde01188b19902a54f",
    "f3669a5b80b5e58626441b134b6c497f1c0c90bf155cf9e66fc2d0c91f4bb4f6",
    "7bbfe0f4a7fdaf2c964cc74d9d93874911c6fba71f7ea0483ae4caf82ebd9adb",
    "6e482581f09fc74f178edda585366d37fec187f1d4486571e52342f18fe710e8",
    "2c633293a43a105f9693f18c347e22090581fe510ce0f08d0113eba5b10f1aeb",
    "9d017b965955574318f46b2f03aaa5fb6380aa2f3d8ae1f6f313239dd4447438",
    "499fef7876247c79bbf861076f00d740d7ec5e23943f6c1f1da29c1673015f88",
    "950de56de459eef5dc8650456dfa58516e2876d6c7668efb7db5e20e41802e9c",
    "6a9b47b969fff92132e718a9e08e1b307faff23d3aecde2be6ef126077d08a1d",
    "bf5c03b96722c85d0d9c8b1776aa47f7df23b5e21d6824cbd950cb7683d9b509",
    "df74afccf925b74e02b81eed42b50a63c62777e7169a86ced8cdef13668fb016",
    "d00d6e8d020ffa1df8846fbb0d5ce90256e25a607ef8657775c48468599a6153",
    "40cd35acecad72c41c694992b0a50d030093bd0b96817026f8ba61ec13751fcf",
    "c88ccd9edf08457ef7a9fd5966a7b1c4b14f130f2efdc40d8840b61b851ff794",
    "5bb9d70d27e60c96c7a39871bf03dfa474acd8b312ed40663ce0fbb14c8696a2",
    "2290fa9e3268b57674ff07c7b630c25ef931743c024d5da2f21f88b21379f77c",
    "5ee24cdaf3585b234982ecd03402ca5edcb585636e14f70feb8409a5e557f206",
    "3c8267589144e61c17039e4c399520d13e7c5d101fc7898a26e3c9c81ef13bd3",
    "f5dd292f2ddfb59951b80338c11c35ccd7c09f070d84fe9d74f9fd69d3c75211",
    "bb2dadfaba23c7f2de91827ecf79f29a20a274314fccd7e6876e37f0cc0ec60c",
    "1ca771ed20eb8c0b751d60eaaf29ecb96f0d28ced1cc2cc3c01c8bfc43265820",
    "dcf7956935a5783f218dcb58042b6e51dca58d19b19b7ab57825645a3f549c05",
    "8bfb367d0512fb950d8baf6d8ae15d22592d8878d2de37711909f39e0632864c",
    "1e09310fd9749a3cf0a5b55e39036086fea87752d40e71f35ce60a19d698e8f4",
    "5c31842f275987ff107fe54fa2a27389a84b3ae574840f6024f535de9d260657",
    "86415b5c8e9665aa0c21db07adade1689694a4cb9ff9238a3a8c32878aa070af",
    "33601b6ce5cfb56086ca37b32d2de8a4025cd98736ef500f6042c1d973b47861",
    "93ef3a3a4bb8183d490b86de8c8345c4194bf776ca7deaf8a6612f708e8bbe5b",
    "adff5d7e4b41b904a00d35aa66827be48276afb8850e81a2e23db8ff197ea947",
];

fn review_date(date: &str) -> Result<()> {
    if date.len() != 10 || crate::time::parse_rfc3339_utc(&format!("{date}T00:00:00Z")).is_none() {
        return Err("invalid_review_date".into());
    }
    Ok(())
}

fn parse(raw: &str) -> Result<Value> {
    let v: Value = serde_json::from_str(raw)?;
    for key in ["packVersion", "reviewedOn", "language", "sha256"] {
        field(&v, key)?;
    }
    uuid(&v, "itemId")?;
    uuid(&v, "revisionId")?;
    let reviewed_on = field(&v, "reviewedOn")?;
    review_date(reviewed_on)?;
    if v["language"] != "vi" || digest(&v["payload"]) != v["sha256"] {
        return Err("invalid_digest".into());
    }
    let b: Body = serde_json::from_value(v["payload"].clone())?;
    b.validate()?;
    if let Some(choices) = v.get("inputChoices") {
        let examples = v["payload"]["formula"]["examples"]
            .as_array()
            .ok_or("invalid_choices")?;
        for example in examples {
            calculate::check_choices(choices, &example["inputs"])?;
        }
    }
    for source in &b.sources {
        review_date(&source.checked)?;
        if source.checked.as_str() > reviewed_on {
            return Err("source_checked_after_review".into());
        }
    }
    if b.kind != "osce" {
        let book = &v["textbook"];
        for k in ["title", "edition", "chapter", "pageOrTable"] {
            field(book, k)?;
        }
        if !b
            .sources
            .iter()
            .any(|s| s.title == book["title"] && s.edition == book["edition"])
        {
            return Err("missing_source".into());
        }
    }
    Ok(v)
}
pub(super) fn load(tx: &Transaction<'_>) -> std::result::Result<(), DbError> {
    tx.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS resource_pack(item TEXT PRIMARY KEY, metadata TEXT);
 CREATE TEMP TABLE IF NOT EXISTS resource_pack_errors(reason TEXT);
 DELETE FROM resource_pack; DELETE FROM resource_pack_errors;",
    )?;
    for (i, raw) in EMBEDDED.iter().enumerate() {
        tx.execute_batch("SAVEPOINT resource_item")?;
        if let Err(e) = install(tx, raw) {
            tx.execute_batch("ROLLBACK TO resource_item")?;
            tx.execute(
                "INSERT INTO resource_pack_errors VALUES(?)",
                [format!("Mẫu {} · {e}", i + 1)],
            )?;
        }
        tx.execute_batch("RELEASE resource_item")?;
    }
    Ok(())
}
fn install(tx: &Transaction<'_>, raw: &str) -> Result<()> {
    if !APPROVED_FILES.contains(&db::sha256_hex_bytes(raw.as_bytes()).as_str()) {
        return Err("unapproved_file".into());
    }
    let mut v = parse(raw)?;
    let item = field(&v, "itemId")?.to_string();
    let rev = field(&v, "revisionId")?.to_string();
    let payload = v["payload"].take();
    let hash = digest(&payload);
    if tx.query_row("SELECT EXISTS(SELECT 1 FROM study_resource_revisions WHERE item=? AND channel='body' AND device!='pack')",[&item],|r|r.get::<_,bool>(0))?{return Err("conflict".into())}
    tx.execute(
        "INSERT OR IGNORE INTO study_resource_revisions VALUES(?,'body',?,'[]',?,0,'pack',0,?)",
        params![item, rev, payload.to_string(), hash],
    )?;
    let stored:String=tx.query_row("SELECT payload FROM study_resource_revisions WHERE item=? AND revision=? AND device='pack'",[&item,&rev],|r|r.get(0))?;
    if digest(&serde_json::from_str(&stored)?) != hash {
        return Err("conflict".into());
    }
    tx.execute(
        "DELETE FROM study_resource_heads WHERE item=? AND channel='body'",
        [&item],
    )?;
    tx.execute(
        "INSERT INTO study_resource_heads VALUES(?,'body',?)",
        [&item, &rev],
    )?;
    tx.execute(
        "INSERT INTO resource_pack VALUES(?,?)",
        params![item, v.to_string()],
    )?;
    Ok(())
}

// Bảo toàn mã revision gốc trên thẻ đồng bộ của các trạm OSCE tích hợp R1/R2
// khi nâng cấp metadata thị giác, còn lượt luyện luôn chốt theo head trên máy.
const BUILTIN_OSCE_SCHEDULE_REVISIONS: &[(&str, &[&str])] = &[
    (
        "dd84ca13-dbb3-5627-b384-95d68ed5fb1d",
        &[
            "67af04ad-d562-5600-88c6-99544e7ce7dd",
            "ec554060-2f82-4c13-8a2d-29058b30198e",
        ],
    ),
    (
        "e1ce958a-6456-5281-8b3c-4c9d024f5f5c",
        &["b140830c-07fc-5e9c-b5d4-f6d37818b03c"],
    ),
    (
        "17f28e85-e1e1-5404-9c35-436cdf55cc13",
        &["0a5e662c-0f58-532a-acd3-ba4388673c88"],
    ),
    (
        "41a2e6db-f127-52d8-8ae1-dc98f71f3976",
        &["0eba8f01-0f80-576b-8931-1601bf37485e"],
    ),
    (
        "90a562cb-8aa5-5067-a8f9-e3e97a68e610",
        &["76f7e660-2398-5071-ae17-e693cfe0bcb1"],
    ),
    (
        "9aed4c9d-caa9-54b2-a4db-a4daf7302e51",
        &["1fe87e84-6172-5482-81d3-ad24ca81ab01"],
    ),
    (
        "8239567e-4e04-5a57-8afb-4f10596ee6a0",
        &["16ecae74-7ee4-53ee-93f1-61ab72df6713"],
    ),
    (
        "8beffcd7-681d-5f16-9141-f346614f967d",
        &["9d09d6b2-249e-5942-8b2c-9d70bbf19b17"],
    ),
    (
        "d4d6c3c3-4cb7-55d6-a482-0aa1a2ec8034",
        &["99f88961-45f7-5ecf-98cb-350f7ce59851"],
    ),
    (
        "e9cba968-a130-599f-ad3e-93a2c724bfdb",
        &["eb4520e5-c9bd-55a3-b529-649657419a55"],
    ),
];

pub(super) fn original_schedule_revision(c: &Connection, id: &str) -> Result<Option<&'static str>> {
    if metadata(c, id)?.is_none() {
        return Ok(None);
    }
    Ok(BUILTIN_OSCE_SCHEDULE_REVISIONS
        .iter()
        .find_map(|&(item_id, revs)| (item_id == id).then_some(revs[0])))
}

pub(super) fn accepts_schedule_revision(
    c: &Connection,
    id: &str,
    linked: &str,
) -> Result<bool> {
    if metadata(c, id)?.is_none() {
        return Ok(false);
    }
    Ok(BUILTIN_OSCE_SCHEDULE_REVISIONS
        .iter()
        .any(|&(item_id, revs)| item_id == id && revs.contains(&linked)))
}

pub(super) fn metadata(c: &Connection, id: &str) -> Result<Option<Value>> {
    let raw: Option<String> = c
        .query_row(
            "SELECT metadata FROM resource_pack WHERE item=?",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(raw.map(|s| serde_json::from_str(&s)).transpose()?)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn verify_embedded_pack() {
        assert_eq!(EMBEDDED.len(), 51);
        assert_eq!(EMBEDDED.len(), APPROVED_FILES.len());
        let mut c = db::open_in_memory_database().unwrap();
        let tx = c.transaction().unwrap();
        load(&tx).unwrap();
        assert_eq!(
            tx.query_row("SELECT count(*) FROM resource_pack_errors", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            install(&tx, r#"{"language":"vi","reviewer":"QA"}"#)
                .unwrap_err()
                .to_string(),
            "unapproved_file"
        );
    }

    #[test]
    fn review_requires_dates_but_accepts_optional_legacy_attribution() {
        let body = json!({
            "kind":"osce","title":"QA","scope":"QA","tags":"",
            "sources":[{"sourceId":"s","title":"QA","author":"QA","location":"QA",
                "edition":"1","version":"1","checked":"2026-12-11","rights":"QA"}],
            "nodes":[{"id":"n","kind":"end","prompt":"QA","answer":"QA","source":"s","edges":[]}]
        });
        let mut file = json!({
            "packVersion":"QA","language":"vi","itemId":new_id(),"revisionId":new_id(),
            "reviewedOn":"2026-12-12","sha256":digest(&body),"payload":body
        });
        parse(&file.to_string()).unwrap();
        file["reviewer"] = json!("QA");
        file["rightsEvidence"] = json!("QA");
        parse(&file.to_string()).unwrap();
        for date in ["2026-12-10", "2026-02-29", "2026-12-12T12:00:00Z"] {
            file["reviewedOn"] = json!(date);
            assert!(parse(&file.to_string()).is_err());
        }
    }
}
