use super::*;
use db::fts::fold_vietnamese_search_text as fold;

fn heads(c: &Connection, id: &str, ch: &str) -> Result<Vec<Value>> {
    let mut stmt=c.prepare("SELECT revision,payload,deleted,created FROM study_resource_heads JOIN study_resource_revisions USING(item,channel,revision) WHERE item=? AND channel=? ORDER BY revision")?;
    let mut rows = stmt.query([id, ch])?;
    let mut out = vec![];
    while let Some(r) = rows.next()? {
        let data: Value = serde_json::from_str(&r.get::<_, String>(1)?)?;
        out.push(json!({"revisionId":r.get::<_,String>(0)?,"payload":data,"deleted":r.get::<_,bool>(2)?,"updated":r.get::<_,i64>(3)?}))
    }
    Ok(out)
}
pub(super) fn body(c: &Connection, id: &str, rev: &str) -> Result<Body> {
    let data:String=c.query_row("SELECT payload FROM study_resource_revisions WHERE item=? AND revision=? AND channel='body' AND deleted=0",[id,rev],|r|r.get(0)).optional()?.ok_or("missing_resource")?;
    Ok(serde_json::from_str(&data)?)
}
pub(super) fn current(c: &Connection, id: &str, rev: &str) -> Result<Body> {
    let h = heads(c, id, "body")?;
    if h.len() > 1 || heads(c, id, "note")?.len() > 1 {
        return Err("conflict".into());
    }
    if h.first().is_none_or(|v| v["revisionId"] != rev) {
        return Err("stale_revision".into());
    }
    body(c, id, rev)
}
pub(super) fn card_id(id: &str) -> String {
    Uuid::new_v5(
        &db::ASH_SYNC_UUID_NAMESPACE,
        format!("osce/{id}").as_bytes(),
    )
    .to_string()
}
pub(super) fn card(c: &Connection, id: &str) -> Result<Option<FlashcardRecord>> {
    let card = get_flashcard(c, &card_id(id))?;
    if let Some(v) = &card {
        let link = &v.source_ref["osce"];
        if link["itemId"] != id
            || link["version"] != 1
            || v.card_type != FlashcardCardType::Basic
            || v.source_kind != FlashcardSourceKind::Manual
        {
            return Err("conflict".into());
        }
    }
    Ok(card)
}
fn schedule(
    tx: &Transaction<'_>,
    id: &str,
    rev: &str,
    b: &Body,
    enabled: bool,
    now: i64,
) -> Result<()> {
    if b.kind != "osce" {
        return Err("invalid_kind".into());
    }
    if let Some(card) = card(tx, id)? {
        if card.is_suspended == enabled {
            set_srs_card_suspended_in_tx(tx, &flashcard_card_id(&card.id), !enabled, now)?;
        }
    } else if enabled {
        let rev = pack::original_schedule_revision(tx, id)?.unwrap_or(rev);
        let input = CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: b.title.clone(),
            back: format!(
                "Mở trạm OSCE · {} ({})\nPhục vụ học tập, không thay thế phác đồ lâm sàng",
                b.sources[0].title, b.sources[0].version
            ),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: Some(json!({"osce":{"version":1,"itemId":id,"revisionId":rev}})),
            source_question_id: None,
            source_highlight_id: None,
        };
        crate::flashcards::store::create_with_id(tx, input, card_id(id), now)?;
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceSearchHitDto {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub scope: String,
    pub tags: Vec<String>,
    pub origin: String,
    pub due_epoch_ms: Option<i64>,
}

fn parse_resource_tags(raw: &Value) -> Vec<String> {
    if let Some(s) = raw.as_str() {
        s.split([',', ';'])
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .map(str::to_string)
            .collect()
    } else if let Some(arr) = raw.as_array() {
        arr.iter()
            .filter_map(|v| v.as_str())
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .map(str::to_string)
            .collect()
    } else {
        Vec::new()
    }
}

pub fn search_resources(
    c: &Connection,
    query: &str,
    limit: Option<usize>,
) -> Result<Vec<ResourceSearchHitDto>> {
    let max_hits = limit.unwrap_or(20).min(100);
    if max_hits == 0 {
        return Ok(Vec::new());
    }

    let folded_query = fold(query.trim());
    let tokens: Vec<&str> = folded_query.split_whitespace().collect();
    if tokens.is_empty() {
        return Ok(Vec::new());
    }
    let normalized_query = tokens.join(" ");

    let mut stmt = c.prepare(
        "SELECT h.item, r.payload, r.deleted, r.device
         FROM study_resource_heads AS h
         JOIN study_resource_revisions AS r
           ON r.item = h.item AND r.channel = h.channel AND r.revision = h.revision
         WHERE h.channel = 'body'
         ORDER BY h.item ASC, r.deleted ASC, h.revision ASC",
    )?;
    let mut rows = stmt.query([])?;

    let mut chosen_by_item: Vec<(String, String, String)> = Vec::new();
    let mut seen_items: HashSet<String> = HashSet::new();
    while let Some(r) = rows.next()? {
        let item: String = r.get(0)?;
        let deleted: bool = r.get(2)?;
        if deleted || !seen_items.insert(item.clone()) {
            continue;
        }
        chosen_by_item.push((item, r.get(1)?, r.get(3)?));
    }

    let mut scored: Vec<((u8, String, String), ResourceSearchHitDto)> = Vec::new();
    for (id, payload_raw, device) in chosen_by_item {
        let payload: Value = serde_json::from_str(&payload_raw)?;
        let kind = payload["kind"].as_str().unwrap_or("").trim().to_string();
        if !matches!(kind.as_str(), "osce" | "formula" | "score" | "drug") {
            continue;
        }
        let title = payload["title"].as_str().unwrap_or("").trim().to_string();
        let scope = payload["scope"].as_str().unwrap_or("").trim().to_string();
        let tags = parse_resource_tags(&payload["tags"]);

        let title_folded = fold(&title);
        let title_norm = title_folded.split_whitespace().collect::<Vec<_>>().join(" ");
        let scope_folded = fold(&scope);
        let tags_joined = tags.join(" ");
        let tags_folded = fold(&tags_joined);
        let tags_norm = tags_folded.split_whitespace().collect::<Vec<_>>().join(" ");
        let combined_folded = format!("{title_folded} {scope_folded} {tags_folded}");

        if !tokens.iter().all(|tok| combined_folded.contains(tok)) {
            continue;
        }

        let tier: u8 = if title_norm == normalized_query {
            0
        } else if title_norm.starts_with(&normalized_query) {
            1
        } else if tokens.iter().all(|tok| title_folded.contains(tok)) {
            2
        } else if tags_norm == normalized_query {
            3
        } else if tokens.iter().all(|tok| tags_folded.contains(tok)) {
            4
        } else {
            5
        };

        let origin = if let Some(meta) = pack::metadata(c, &id)? {
            meta["packVersion"]
                .as_str()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map_or_else(|| "r1".to_string(), str::to_ascii_lowercase)
        } else if device == "pack" {
            "r1".to_string()
        } else {
            "custom".to_string()
        };
        let due_epoch_ms = if kind == "osce" {
            card(c, &id)?
                .filter(|v| !v.is_suspended)
                .and_then(|v| v.due_epoch_ms)
        } else {
            None
        };

        scored.push((
            (tier, title_norm, id.clone()),
            ResourceSearchHitDto {
                id,
                kind,
                title,
                scope,
                tags,
                origin,
                due_epoch_ms,
            },
        ));
    }

    scored.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(scored
        .into_iter()
        .take(max_hits)
        .map(|(_, hit)| hit)
        .collect())
}

pub(super) fn get(c: &Connection, id: &str) -> Result<Value> {
    let mut bodies = heads(c, id, "body")?;
    // The editor expects an empty graph on handbook entries. Only normalize
    // the response, preserving the original payload for hashing and sync.
    for head in &mut bodies {
        if head["payload"].is_object() && head["payload"].get("nodes").is_none() {
            head["payload"]["nodes"] = json!([]);
        }
    }
    if bodies.is_empty() || bodies.len() == 1 && bodies[0]["deleted"] == true {
        return Err("missing_resource".into());
    }
    let notes = heads(c, id, "note")?;
    let due = card(c, id)?
        .filter(|v| !v.is_suspended)
        .and_then(|v| v.due_epoch_ms);
    let mut stmt=c.prepare("SELECT id,updated FROM osce_runs WHERE item=? AND status='done' ORDER BY updated DESC LIMIT 20")?;
    let history = stmt
        .query_map([id], |r| {
            Ok(json!({"id":r.get::<_,String>(0)?,"updated":r.get::<_,i64>(1)?}))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let pack = pack::metadata(c, id)?;
    Ok(json!({"pack":pack,"itemId":id,"heads":bodies,"notes":notes,"due":due,"history":history}))
}
pub(super) fn list(c: &Connection, q: &Value, now: i64) -> Result<Value> {
    let query = fold(q["query"].as_str().unwrap_or("")).to_lowercase();
    let filter = q["filter"].as_str().unwrap_or("");
    let category = q["category"].as_str().unwrap_or("");
    let osce_tab = q["osce"] == true;
    let mut stmt=c.prepare("SELECT item,min(json_extract(payload,'$.title')),count(*),max(deleted),max((SELECT max(updated) FROM osce_runs WHERE item=h.item AND status='done')) FROM study_resource_heads h JOIN study_resource_revisions USING(item,channel,revision) WHERE channel='body' GROUP BY item ORDER BY 2 COLLATE NOCASE,item")?;
    let mut rows = stmt.query([])?;
    let mut items = vec![];
    let mut has_personal = false;
    let mut due_count = 0usize;
    let mut saved_count = 0usize;
    while let Some(r) = rows.next()? {
        let id: String = r.get(0)?;
        let conflict = r.get::<_, i64>(2)? > 1;
        if !conflict && r.get::<_, bool>(3)? {
            continue;
        }
        let h = heads(c, &id, "body")?;
        let b = &h[0]["payload"];
        if (b["kind"] == "osce") != osce_tab {
            continue;
        }
        let builtin = pack::metadata(c, &id)?.is_some();
        if !builtin {
            has_personal = true;
        }
        let notes = heads(c, &id, "note")?;
        let saved = notes.iter().any(|v| v["payload"]["saved"] == true);
        if saved {
            saved_count += 1;
        }
        let due = card(c, &id)?
            .filter(|v| !v.is_suspended)
            .and_then(|v| v.due_epoch_ms);
        let is_due = osce_tab && due.is_some_and(|t| t <= now);
        if is_due {
            due_count += 1;
        }
        if !fold(&format!(
            "{} {} {}",
            b["title"],
            b["tags"],
            b["category"].as_str().unwrap_or("")
        ))
        .to_lowercase()
        .contains(&query)
        {
            continue;
        }
        if filter == "builtin" && !builtin
            || filter == "personal" && builtin
            || filter == "saved" && !saved
            || filter == "due" && !is_due
            || matches!(filter, "score" | "formula" | "drug") && b["kind"] != filter
            || !category.is_empty() && b["category"].as_str() != Some(category)
        {
            continue;
        }
        let mut entry = json!({"builtin":builtin,"itemId":id,"title":b["title"],"kind":b["kind"],"category":b["category"],"source":b["sources"][0]["title"],"version":b["sources"][0]["version"],"conflict":conflict||notes.len()>1,"due":due,"saved":saved,"last":r.get::<_,Option<i64>>(4)?});
        if b["kind"] == "drug"
            && let Some(spec) = b.get("drugSpec").and_then(Value::as_object)
            && let Some(obj) = entry.as_object_mut()
        {
            if let Some(iso) = spec.get("isoClass").and_then(Value::as_str)
                && !iso.trim().is_empty()
            {
                obj.insert("isoClass".into(), json!(iso));
            }
            if spec
                .get("highAlert")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                obj.insert("highAlert".into(), json!(true));
            }
            let pk = spec.get("pk");
            let primary_dose = spec
                .get("dosing")
                .and_then(Value::as_array)
                .and_then(|rows| rows.first())
                .and_then(|row| row.get("dose"))
                .and_then(Value::as_str)
                .unwrap_or("");
            obj.insert(
                "drugSummary".into(),
                json!({
                    "weightBasis": pk.and_then(|p| p.get("weightBasis")).and_then(Value::as_str).unwrap_or(""),
                    "onset": pk.and_then(|p| p.get("onset")).and_then(Value::as_str).unwrap_or(""),
                    "duration": pk.and_then(|p| p.get("duration")).and_then(Value::as_str).unwrap_or(""),
                    "primaryDose": primary_dose
                }),
            );
        }
        items.push(entry);
    }
    if osce_tab && filter.is_empty() {
        items.sort_by_key(|v| !v["due"].as_i64().is_some_and(|t| t <= now));
    } else if !osce_tab && filter != "saved" {
        items.sort_by_key(|v| !v["saved"].as_bool().unwrap_or(false));
    }
    let total = items.len();
    let items: Vec<_> = items
        .into_iter()
        .skip(q["offset"].as_u64().unwrap_or(0) as usize)
        .take(50)
        .collect();
    let mut stmt=c.prepare("SELECT item,json_extract(payload,'$.payload.title') FROM study_resource_drafts ORDER BY updated DESC")?;
    let drafts = stmt
        .query_map([], |r| {
            Ok(json!({"itemId":r.get::<_,String>(0)?,"title":r.get::<_,Option<String>>(1)?}))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let errors = c
        .prepare("SELECT reason FROM resource_pack_errors")?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let pending: i64 = c.query_row(
        "SELECT count(*) FROM study_resource_outbox WHERE uploaded=0",
        [],
        |r| r.get(0),
    )?;
    Ok(
        json!({"packErrors":errors,"pending":pending,"hasPersonal":has_personal,"dueCount":due_count,"savedCount":saved_count,"items":items,"total":total,"drafts":drafts,"active":active(c)?}),
    )
}

pub(super) fn write(tx: &Transaction<'_>, op: &str, q: &Value, now: i64) -> Result<Value> {
    let id = uuid(q, "itemId")?;
    if locked(tx, &id)? {
        return Err("pause_first".into());
    }
    if op == "resource_draft" {
        let value =
            json!({"itemId":id,"baseRevisionId":q["baseRevisionId"],"payload":q["payload"]});
        tx.execute(
            "INSERT OR REPLACE INTO study_resource_drafts VALUES(?,?,?)",
            params![id, value.to_string(), now],
        )?;
        return Ok(json!(true));
    }
    if op == "resource_discard" {
        tx.execute("DELETE FROM study_resource_drafts WHERE item=?", [id])?;
        return Ok(json!(true));
    }
    if op == "resource_pin" {
        if heads(tx, &id, "body")?.is_empty() {
            return Err("missing_resource".into());
        }
        let h = heads(tx, &id, "note")?;
        if h.len() > 1 {
            return Err("conflict".into());
        }
        let existing_text = h
            .first()
            .and_then(|v| v["payload"]["text"].as_str())
            .unwrap_or("")
            .to_string();
        let saved = q["saved"] == true;
        if let Some(first) = h.first()
            && first["deleted"] == false
            && first["payload"]["saved"] == json!(saved)
        {
            return Ok(json!({"itemId": id, "revisionId": first["revisionId"], "saved": saved}));
        }
        let parents: Vec<_> = h.iter().map(|a| a["revisionId"].clone()).collect();
        let payload = json!({"text": existing_text, "saved": saved});
        let revision = emit(tx, &id, "note", parents, payload, false, now)?;
        return Ok(json!({"itemId": id, "revisionId": revision, "saved": saved}));
    }
    let resolving = op == "resource_resolve_conflict";
    let ch = if op == "resource_note" || resolving && q["channel"] == "note" {
        "note"
    } else {
        "body"
    };
    let h = heads(tx, &id, ch)?;
    let parents: Vec<_> = h.iter().map(|a| a["revisionId"].clone()).collect();
    if resolving {
        if parents.len() < 2 || q["parents"] != json!(parents) {
            return Err("conflict".into());
        }
    } else if h.len() > 1 || q["baseRevisionId"] != parents.first().cloned().unwrap_or_default() {
        return Err(format!("stale_revision: {}", json!(parents)).into());
    }
    if op == "resource_schedule" {
        let rev = field(q, "baseRevisionId")?;
        schedule(
            tx,
            &id,
            rev,
            &current(tx, &id, rev)?,
            q["enabled"] == true,
            now,
        )?;
        return Ok(json!(true));
    }
    if ch == "note" && heads(tx, &id, "body")?.is_empty() {
        return Err("missing_resource".into());
    }
    let mut payload = q["payload"].clone();
    let mut deleted = op == "resource_delete";
    if deleted {
        payload = h.first().ok_or("missing_resource")?["payload"].clone()
    }
    if resolving {
        let chosen = h
            .iter()
            .find(|v| v["revisionId"] == q["keep"])
            .ok_or("conflict")?;
        deleted = chosen["deleted"] == true;
        payload = chosen["payload"].clone();
        if q["both"] == true {
            if ch != "body" || h.iter().any(|i| i["deleted"] == true) {
                return Err("conflict".into());
            }
            for other in h.iter().filter(|i| i["revisionId"] != q["keep"]) {
                let mut copy = other["payload"].clone();
                copy["origin"] = other["revisionId"].clone();
                emit(tx, &new_id(), ch, vec![], copy, false, now)?;
            }
        }
    } else if op == "resource_save" {
        if q["confirmed"] != true {
            return Err("missing_source".into());
        }
        if let Some(old) = h.first()
            && (old["deleted"] == true
                || old["payload"]["kind"] != payload["kind"]
                || old["payload"]["origin"] != payload["origin"])
        {
            return Err("conflict".into());
        }
    }
    let revision = emit(tx, &id, ch, parents, payload, deleted, now)?;
    if ch == "body" && !resolving && !deleted {
        tx.execute("DELETE FROM study_resource_drafts WHERE item=?", [&id])?;
    }
    Ok(json!({"itemId":id,"revisionId":revision}))
}

fn emit(
    tx: &Transaction<'_>,
    id: &str,
    ch: &str,
    parents: Vec<Value>,
    payload: Value,
    deleted: bool,
    now: i64,
) -> Result<String> {
    let original = db::ensure_sync_device_state(tx, now)?;
    tx.execute(
        "INSERT OR IGNORE INTO study_resource_identity VALUES(1,?)",
        [original],
    )?;
    let device: String = tx.query_row(
        "SELECT device FROM study_resource_identity WHERE singleton=1",
        [],
        |r| r.get(0),
    )?;
    let rev = new_id();
    let seq: i64 = tx.query_row(
        "INSERT INTO study_resource_outbox(event) VALUES('') RETURNING seq",
        [],
        |r| r.get(0),
    )?;
    let event = json!({"device":device,"seq":seq,"item":id,"revision":rev,"channel":ch,"parents":parents,"created":now,"payload":payload,"deleted":deleted});
    let batch = json!({"format":"ASH_STUDY_RESOURCES_V1","first":seq,"last":seq,"digest":digest(&event),"event":event});
    let raw = batch.to_string();
    validate_batch(raw.as_bytes())?;
    if !apply(tx, &event)? {
        return Err("missing_parent".into());
    }
    tx.execute(
        "UPDATE study_resource_outbox SET event=? WHERE seq=?",
        params![raw, seq],
    )?;
    Ok(rev)
}
pub fn validate_batch(bytes: &[u8]) -> Result<Value> {
    if bytes.len() > 600 * 1024 {
        return Err("too_large".into());
    }
    let v: Value = serde_json::from_slice(bytes)?;
    let e = &v["event"];
    if v["format"] != "ASH_STUDY_RESOURCES_V1"
        || v["digest"] != digest(e)
        || v["first"] != e["seq"]
        || v["last"] != e["seq"]
        || e["seq"].as_i64().unwrap_or(0) < 1
        || e["created"].as_i64().unwrap_or(-1) < 0
        || !e["deleted"].is_boolean()
    {
        return Err("invalid_batch".into());
    }
    for k in ["device", "item", "revision"] {
        uuid(e, k)?;
    }
    let parents = e["parents"].as_array().ok_or("invalid_parent")?;
    if parents.len() > 64
        || parents
            .iter()
            .any(|p| p == &e["revision"] || Uuid::parse_str(p.as_str().unwrap_or("")).is_err())
    {
        return Err("invalid_parent".into());
    }
    let p = &e["payload"];
    match field(e, "channel")? {
        "body" => serde_json::from_value::<Body>(p.clone())?.validate()?,
        "note" if p["text"].is_string() && p["saved"].is_boolean() && e["deleted"] == false => {}
        _ => return Err("invalid_payload".into()),
    }
    Ok(e.clone())
}
fn apply(tx: &Transaction<'_>, e: &Value) -> Result<bool> {
    let id = field(e, "item")?;
    let rev = field(e, "revision")?;
    let ch = field(e, "channel")?;
    let device = field(e, "device")?;
    let seq = e["seq"].as_i64().ok_or("invalid_seq")?;
    if ch == "body" && pack::metadata(tx, id)?.is_some() {
        return Err("readonly_pack".into());
    }
    let hash = digest(e);
    if let Some(existing) = tx
        .query_row(
            "SELECT digest FROM study_resource_applied WHERE revision=? OR (device=? AND seq=?)",
            params![rev, device, seq],
            |r| r.get::<_, String>(0),
        )
        .optional()?
    {
        if existing != hash {
            return Err("conflict: digest".into());
        }
        return Ok(true);
    }
    let parents = e["parents"].as_array().ok_or("invalid_parent")?;
    for p in parents {
        if !tx.query_row("SELECT EXISTS(SELECT 1 FROM study_resource_revisions WHERE item=? AND channel=? AND revision=?)",params![id,ch,p.as_str()],|r|r.get::<_,bool>(0))?{return Ok(false)}
    }
    if ch == "body" {
        for parent in parents {
            let old: String = tx.query_row(
                "SELECT payload FROM study_resource_revisions WHERE revision=?",
                [parent.as_str()],
                |r| r.get(0),
            )?;
            let previous: Value = serde_json::from_str(&old)?;
            if previous["kind"] != e["payload"]["kind"]
                || previous["origin"] != e["payload"]["origin"]
            {
                return Err("conflict".into());
            }
        }
    }
    let now = e["created"].as_i64().ok_or("invalid_time")?;
    let deleted = e["deleted"] == true;
    tx.execute(
        "INSERT INTO study_resource_revisions VALUES(?,?,?,?,?,?,?,?,?)",
        params![
            id,
            ch,
            rev,
            e["parents"].to_string(),
            e["payload"].to_string(),
            deleted,
            device,
            now,
            hash
        ],
    )?;
    for p in parents {
        tx.execute(
            "DELETE FROM study_resource_heads WHERE item=? AND channel=? AND revision=?",
            params![id, ch, p.as_str()],
        )?;
    }
    tx.execute(
        "INSERT INTO study_resource_heads VALUES(?,?,?)",
        [id, ch, rev],
    )?;
    tx.execute(
        "INSERT INTO study_resource_applied VALUES(?,?,?,?)",
        params![device, seq, rev, hash],
    )?;
    if deleted
        && let Some(card) = card(tx, id)?
        && !card.is_suspended
    {
        set_srs_card_suspended_in_tx(tx, &flashcard_card_id(&card.id), true, now)?;
    }
    Ok(true)
}
pub fn pending(c: &Connection) -> Result<Vec<(i64, String)>> {
    let mut st =
        c.prepare("SELECT seq,event FROM study_resource_outbox WHERE uploaded=0 ORDER BY seq")?;
    Ok(st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?)
}
pub fn apply_batches(c: &mut Connection, batches: &[Vec<u8>], ack: &[(i64, String)]) -> Result<()> {
    let mut events = batches
        .iter()
        .map(|b| validate_batch(b))
        .collect::<Result<Vec<_>>>()?;
    let tx = c.transaction_with_behavior(db::TransactionBehavior::Immediate)?;
    while !events.is_empty() {
        let count = events.len();
        let mut waiting = vec![];
        for e in events {
            if !apply(&tx, &e)? {
                waiting.push(e)
            }
        }
        if waiting.len() == count {
            return Err("missing_parent".into());
        }
        events = waiting;
    }
    for (seq, raw) in ack {
        tx.execute(
            "UPDATE study_resource_outbox SET uploaded=1 WHERE seq=? AND event=?",
            params![seq, raw],
        )?;
    }
    tx.commit()?;
    Ok(())
}
