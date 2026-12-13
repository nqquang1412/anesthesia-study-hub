//! Only compile-time assets may confer built-in status. No approved clinical content yet.
//! Add one include_str! per independently reviewed JSON file and run the pack gate.
use super::*;
const EMBEDDED: &[&str] = &[];
// SHA-256 of each reviewed UTF-8 file, including reviewer and rights evidence.
// Only add a hash from a signed-off review record. Personal and Drive data
// never populate this list. No clinical sample is approved for 0.2.0.
const APPROVED_FILES: &[&str] = &[];

fn review_date(date: &str) -> Result<()> {
    if date.len() != 10 || crate::time::parse_rfc3339_utc(&format!("{date}T00:00:00Z")).is_none() {
        return Err("invalid_review_date".into());
    }
    Ok(())
}

fn parse(raw: &str) -> Result<Value> {
    let v: Value = serde_json::from_str(raw)?;
    for key in [
        "packVersion",
        "reviewer",
        "reviewedOn",
        "rightsEvidence",
        "language",
        "sha256",
    ] {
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
    fn embedded_review_requires_dated_sources_and_rights_evidence() {
        let body = json!({
            "kind":"osce","title":"QA","scope":"QA","tags":"",
            "sources":[{"sourceId":"s","title":"QA","author":"QA","location":"QA",
                "edition":"1","version":"1","checked":"2026-12-11","rights":"QA"}],
            "nodes":[{"id":"n","kind":"end","prompt":"QA","answer":"QA","source":"s","edges":[]}]
        });
        let mut file = json!({
            "packVersion":"QA","language":"vi","itemId":new_id(),"revisionId":new_id(),
            "reviewer":"QA","reviewedOn":"2026-12-12","sha256":digest(&body),"payload":body
        });
        assert!(parse(&file.to_string()).is_err());
        file["rightsEvidence"] = json!("QA");
        parse(&file.to_string()).unwrap();
        for date in ["2026-12-10", "2026-02-29", "2026-12-12T12:00:00Z"] {
            file["reviewedOn"] = json!(date);
            assert!(parse(&file.to_string()).is_err());
        }
    }
}
