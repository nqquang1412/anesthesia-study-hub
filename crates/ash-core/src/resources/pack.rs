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
];
// Pin complete review files separately from the canonical payload hashes.
const APPROVED_FILES: &[&str] = &[
    "e7c1bb140361d3ef7f1be578b9ce05db959ae01dddd5c1c8a0de7af7368ed1af",
    "64dffe6692d7910cc576d3c36a9a8f3b66a86c883c8c39707caf4b82b201b92c",
    "0ba638f8d7915de72631457cb51f08f0de65da4ca1ac330455d7614412687155",
    "eb0d1eae571f37dbe065eaf6038530b6cb4b485dcc01b32778965497d221686c",
    "7ce718abf71582d0e438830317df3d3498351021b5235dde06e8b360e7b51f08",
    "8fa5280e61474933997bac3961559437f9092a0369bf15daa03818850e8d3f42",
    "bd266d4325901822a1fe6ea94c99161301faa4608202a931fcb3610cf3fbb46e",
    "9c1fcd565b935e476c0b6067da973dc26750cd00fd42a9c13bc455dabe18b195",
    "12cfb425def5a18194c7d7088ec9930f7f0f44532cb2ccd745843d23fd61241e",
    "e7b05c3400756bc9327cb4d9cb3f3873cce663919ccce28e93eb265c6d8deead",
    "5a8eb635e2430d0b393231ed2453c5798952d9325708492acf738e4d294c34e2",
    "2b50b3ec0392bfbec93e7f45c12e0c1ef80139c8ce594aca0a07d0dfb10da30b",
    "e9317a6956e53a1872d0e2702c42ad14a53be1f3ba5fc97ab09cc6b415365887",
    "ee0b8f6dbd4f779de8f828f3a64c02d74f2babc83415eb4d9ecbc0dcf2b4ebed",
    "e10dece615eae754f0d17990a7b24c2455e30a6d01c81c4877e449890a3e46c5",
    "087483eb563a0684af8d2617e4d527baebbff9ba6d18c3e5ce953891dfbf3bfb",
    "20f3c16092df22264b092a8995ba55a5d00c67e5d15275dd5daf64d5a82c3a69",
    "a1784bb4259a8c139303d3abe2cfff2abec8b6c4a7c7fd96a0318036ba64f7cd",
    "83a509ed364a4d97a0ea3f4ade9403c38d028a1ecb055c43d43246105be3f9a6",
];

pub(super) fn review_date(date: &str) -> Result<()> {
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

// v0.5.2 tra trực tiếp revision trên thẻ. Chỉ thẻ của mẫu LAST tích hợp
// dùng mã R1 gốc để đồng bộ, còn lượt luyện luôn chốt theo head trên máy.
pub(super) fn original_schedule_revision(c: &Connection, id: &str) -> Result<Option<&'static str>> {
    if id == "dd84ca13-dbb3-5627-b384-95d68ed5fb1d" && metadata(c, id)?.is_some() {
        return Ok(Some("67af04ad-d562-5600-88c6-99544e7ce7dd"));
    }
    Ok(None)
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
        assert_eq!(EMBEDDED.len(), 19);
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
