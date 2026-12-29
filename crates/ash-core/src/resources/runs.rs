use super::*;

fn valid_node_tone(tone: &str) -> bool {
    matches!(
        tone,
        "critical" | "action" | "decision" | "parallel" | "reassess" | "end"
    )
}

pub(super) fn validate(
    nodes: &[Node],
    loops: &[LoopEdge],
    callouts: &[Callout],
    sources: &HashSet<&String>,
) -> Result<()> {
    if nodes.is_empty() || nodes.len() > 100 {
        return Err("invalid_graph: 1–100 bước".into());
    }
    let mut degree: HashMap<_, usize> = nodes.iter().map(|n| (&n.id, 0)).collect();
    if degree.len() != nodes.len() {
        return Err("invalid_graph: trùng ID".into());
    }
    for (i, n) in nodes.iter().enumerate() {
        let mut labels = HashSet::new();
        let ok = match n.kind.as_str() {
            "step" => n.edges.len() == 1,
            "end" => n.edges.is_empty(),
            "branch" => {
                (2..=8).contains(&n.edges.len())
                    && n.edges.iter().all(|e| {
                        !e.label.trim().is_empty()
                            && !e.reason.trim().is_empty()
                            && labels.insert(e.label.trim().to_lowercase())
                    })
            }
            _ => false,
        };
        let visual_ok = n
            .title
            .as_ref()
            .is_none_or(|t| !t.trim().is_empty() && t.chars().count() <= 140)
            && n.tone.as_ref().is_none_or(|t| valid_node_tone(t))
            && n.chips.len() <= 8
            && n.chips
                .iter()
                .all(|c| !c.trim().is_empty() && c.chars().count() <= 140)
            && (n.parallel.is_empty() || (2..=4).contains(&n.parallel.len()))
            && n.parallel.iter().all(|p| {
                !p.title.trim().is_empty()
                    && !p.detail.trim().is_empty()
                    && p.tone.as_ref().is_none_or(|t| valid_node_tone(t))
            });
        if !ok
            || !visual_ok
            || n.id.trim().is_empty()
            || n.answer.trim().is_empty()
            || n.prompt.trim().is_empty()
            || !sources.contains(&n.source)
        {
            return Err(format!("invalid_graph: bước {}", i + 1).into());
        }
        for e in &n.edges {
            *degree
                .get_mut(&e.target)
                .ok_or_else(|| format!("invalid_graph: đích bước {}", i + 1))? += 1
        }
    }
    let mut ready: Vec<_> = nodes.iter().filter(|n| degree[&n.id] == 0).collect();
    if ready.len() != 1 || ready[0].id != nodes[0].id {
        return Err("invalid_graph: Bước 1 phải là điểm bắt đầu duy nhất".into());
    }
    let mut count = 0usize;
    let mut topo_order: HashMap<&str, usize> = HashMap::with_capacity(nodes.len());
    while let Some(n) = ready.pop() {
        topo_order.insert(n.id.as_str(), count);
        count += 1;
        for e in &n.edges {
            let d = degree.get_mut(&e.target).unwrap();
            *d -= 1;
            if *d == 0 {
                ready.push(nodes.iter().find(|n| n.id == e.target).unwrap())
            }
        }
    }
    if count != nodes.len() {
        return Err(format!(
            "invalid_graph: vòng lặp ở bước {}",
            nodes.iter().position(|n| degree[&n.id] > 0).unwrap() + 1
        )
        .into());
    }
    if loops.len() > 8 {
        return Err("invalid_graph: quá 8 vòng lặp thị giác".into());
    }
    for l in loops {
        let Some(&from_ord) = topo_order.get(l.from.as_str()) else {
            return Err("invalid_graph: đích vòng lặp".into());
        };
        let Some(&to_ord) = topo_order.get(l.to.as_str()) else {
            return Err("invalid_graph: đích vòng lặp".into());
        };
        if from_ord <= to_ord
            || l.label.trim().is_empty()
            || !matches!(l.side.as_str(), "" | "left" | "right")
        {
            return Err("invalid_graph: vòng lặp thị giác".into());
        }
    }
    if callouts.len() > 6 {
        return Err("invalid_graph: quá 6 hộp tham chiếu".into());
    }
    let mut callout_ids = HashSet::new();
    for c in callouts {
        if c.id.trim().is_empty()
            || !callout_ids.insert(&c.id)
            || !matches!(c.tone.as_str(), "dosing" | "warning" | "checklist")
            || c.title.trim().is_empty()
            || c.items.is_empty()
            || c.items.len() > 12
            || c.items.iter().any(|x| x.trim().is_empty())
            || !sources.contains(&c.source)
        {
            return Err("invalid_graph: hộp tham chiếu".into());
        }
    }
    Ok(())
}
/// Số bước ít nhất và nhiều nhất còn lại sau nút `id`, mỗi nút chỉ tính một lần.
/// Trả `None` khi lưu đồ hỏng (thiếu đích hoặc có vòng lặp).
fn remaining<'a>(
    id: &'a str,
    nodes: &HashMap<&'a str, &'a Node>,
    seen: &mut HashMap<&'a str, Option<(usize, usize)>>,
) -> Option<(usize, usize)> {
    if let Some(known) = seen.get(id) {
        return *known;
    }
    // Nút đang đi dở giữ `None`: gặp lại nghĩa là vòng lặp.
    seen.insert(id, None);
    let mut span: Option<(usize, usize)> = None;
    for e in &nodes.get(id)?.edges {
        let (lo, hi) = remaining(&e.target, nodes, seen)?;
        span = Some(span.map_or((lo + 1, hi + 1), |(a, b)| (a.min(lo + 1), b.max(hi + 1))));
    }
    let span = span.unwrap_or((0, 0));
    seen.insert(id, Some(span));
    Some(span)
}
fn due(c: &Connection, item: &str, now: i64) -> Result<String> {
    let card = revisions::card(c, item)?
        .filter(|v| !v.is_suspended && v.due_epoch_ms.is_some_and(|t| t <= now))
        .ok_or("not_due")?;
    let linked = field(&card.source_ref["osce"], "revisionId")?;
    // Các nơi gọi đã kiểm tra current() của lượt. Máy cài mới có thể thiếu
    // revision gốc ghi trên thẻ đồng bộ dù đã có head hợp lệ của mẫu R1.
    if !pack::accepts_schedule_revision(c, item, linked)? {
        revisions::body(c, item, linked)?;
    }
    Ok(flashcard_card_id(&card.id))
}
fn snapshot(c: &Connection, run: &str) -> Result<Value> {
    let mut v=c.query_row("SELECT item,revision,scheduled,status,paused,seq,log,due FROM osce_runs WHERE id=?",[run],|r|Ok(json!({
 "runId":run,"itemId":r.get::<_,String>(0)?,"revisionId":r.get::<_,String>(1)?,"scheduled":r.get::<_,bool>(2)?,"status":r.get::<_,String>(3)?,"paused":r.get::<_,bool>(4)?,"seq":r.get::<_,i64>(5)?,"log":r.get::<_,Option<String>>(6)?,"due":r.get::<_,Option<i64>>(7)?
 })))?;
    let mut st=c.prepare("SELECT node,ordinal,revealed,mark,choice,elapsed FROM osce_run_steps WHERE run=? ORDER BY ordinal")?;
    let mut steps=st.query_map([run],|r|Ok(json!({"node":r.get::<_,String>(0)?,"ordinal":r.get::<_,i64>(1)?,"revealed":r.get::<_,bool>(2)?,"mark":r.get::<_,Option<String>>(3)?,"choice":r.get::<_,Option<String>>(4)?,"elapsed":r.get::<_,Option<i64>>(5)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let step = steps.last().ok_or("missing_step")?;
    v["step"] = step.clone();
    if v["status"] == "done" {
        v["steps"] = json!(steps)
    } else {
        steps.clear()
    }
    Ok(v)
}
pub(super) fn read(c: &Connection, q: &Value, now: i64) -> Result<Value> {
    let mut v = snapshot(c, field(q, "runId")?)?;
    let id = field(&v, "itemId")?;
    let rev = field(&v, "revisionId")?;
    let b = revisions::body(c, id, rev)?;
    let n = b
        .nodes
        .iter()
        .find(|n| v["step"]["node"] == n.id)
        .ok_or("missing_step")?;
    let source = b
        .sources
        .iter()
        .find(|s| s.source_id == n.source)
        .ok_or("missing_source")?;
    if v["status"] == "done"
        && v["scheduled"] == true
        && v["log"].is_null()
        && revisions::current(c, id, rev).is_ok()
        && let Ok(card) = due(c, id, now)
    {
        v["intervals"] = json!(preview_srs_card_intervals(c, &card, now)?);
    }
    let by_id = b.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    if let Some((lo, hi)) = remaining(&n.id, &by_id, &mut HashMap::new())
        && let Some(done) = v["step"]["ordinal"].as_u64()
    {
        v["stepTotal"] = json!(done + hi as u64);
        v["stepTotalExact"] = json!(lo == hi);
    }
    v["canSkip"] = json!(n.kind != "branch");
    v["title"] = json!(b.title);
    v["scope"] = json!(b.scope);
    v["prompt"] = json!(n.prompt);
    v["sourceLabel"] = json!(format!("{} · {}", source.title, source.version));
    if v["step"]["revealed"] == true {
        v["answer"] = json!(n.answer);
        v["source"] = json!(source);
        v["edges"] = json!(n.edges);
    }
    if v["status"] == "done"
        && let Some(steps) = v["steps"].as_array_mut()
    {
        for s in steps {
            if let Some(n) = b.nodes.iter().find(|n| n.id == s["node"]) {
                s["prompt"] = json!(n.prompt)
            }
        }
    }
    Ok(v)
}
pub(super) fn write(tx: &Transaction<'_>, op: &str, q: &Value, now: i64) -> Result<Value> {
    if op == "osce_start" {
        if active(tx)?.is_some() {
            return Err("run_active".into());
        }
        let id = uuid(q, "itemId")?;
        let rev = uuid(q, "revisionId")?;
        let b = revisions::current(tx, &id, &rev)?;
        let scheduled = match field(q, "mode")? {
            "scheduled" => true,
            "free" => false,
            _ => return Err("invalid_mode".into()),
        };
        if scheduled {
            due(tx, &id, now)?;
        }
        let first = b.nodes.first().ok_or("invalid_graph")?;
        let run = new_id();
        tx.execute("INSERT INTO osce_runs(id,item,revision,scheduled,status,paused,seq,updated) VALUES(?,?,?,?,'open',0,0,?)",params![run,id,rev,scheduled,now])?;
        tx.execute(
            "INSERT INTO osce_run_steps(run,ordinal,node,revealed) VALUES(?,1,?,0)",
            params![run, first.id],
        )?;
        return read(tx, &json!({"runId":run}), now);
    }
    let run = uuid(q, "runId")?;
    let v = snapshot(tx, &run)?;
    let id = field(&v, "itemId")?;
    let rev = field(&v, "revisionId")?;
    if op == "osce_rate" {
        let rating = q["rating"]
            .as_i64()
            .and_then(|r| i32::try_from(r).ok())
            .and_then(SrsRating::from_i32)
            .ok_or("invalid_rating")?;
        if v["scheduled"] != true || v["status"] != "done" {
            return Err("invalid_run".into());
        }
        if !v["log"].is_null() {
            let old: i32 =
                tx.query_row("SELECT rating FROM osce_runs WHERE id=?", [&run], |r| {
                    r.get(0)
                })?;
            if old != rating.as_i32() {
                return Err("conflict".into());
            }
            return read(tx, q, now);
        }
        revisions::current(tx, id, rev)?;
        let out = record_srs_review_in_tx(
            tx,
            RecordSrsReviewInput {
                card_id: due(tx, id, now)?,
                rating,
                rating_source: RatingSource::Manual,
                idempotency_key: format!("osce:{run}"),
                attempt_id: None,
                active_focus_ms: None,
                review_epoch_ms: now,
            },
        )?;
        tx.execute(
            "UPDATE osce_runs SET log=?,rating=?,due=? WHERE id=?",
            params![out.log.id, rating.as_i32(), out.card.due_epoch_ms, run],
        )?;
        return read(tx, q, now);
    }
    if op == "osce_finish"
        && q["missing"] == true
        && q["confirmed"] == true
        && q["action"] == "abandon"
        && v["status"] == "open"
        && revisions::body(tx, id, rev).is_err()
    {
        tx.execute(
            "UPDATE osce_runs SET status='abandoned',seq=seq+1 WHERE id=?",
            [run],
        )?;
        return Ok(json!({"status":"abandoned"}));
    }
    if v["status"] != "open" || q["expectedSeq"] != v["seq"] {
        return Err("stale_step".into());
    }
    let step = &v["step"];
    let ordinal = step["ordinal"].as_i64().ok_or("missing_step")?;
    let action = field(q, "action")?;
    let mut paused = false;
    let mut status = "open";
    if v["paused"] == true && !matches!(action, "resume" | "abandon" | "pause") {
        return Err("paused".into());
    }
    if step["revealed"] == false
        && v["paused"] == false
        && let Some(ms) = q["elapsed"].as_i64()
    {
        if !(0..=86_400_000).contains(&ms) {
            return Err("invalid_time".into());
        }
        tx.execute(
            "UPDATE osce_run_steps SET elapsed=coalesce(elapsed,0)+? WHERE run=? AND ordinal=?",
            params![ms, run, ordinal],
        )?;
    }
    match (op, action) {
        ("osce_pause", "pause") => paused = true,
        ("osce_pause", "resume") => {}
        ("osce_finish", "abandon") if q["confirmed"] == true => status = "abandoned",
        ("osce_step", "back")
            if ordinal > 1 && v["scheduled"] == false && q["confirmed"] == true =>
        {
            tx.execute(
                "DELETE FROM osce_run_steps WHERE run=? AND ordinal=?",
                params![run, ordinal],
            )?;
            tx.execute(
                "UPDATE osce_run_steps SET mark=NULL,choice=NULL WHERE run=? AND ordinal=?",
                params![run, ordinal - 1],
            )?;
        }
        ("osce_step", "reveal") if step["revealed"] == false => {
            tx.execute(
                "UPDATE osce_run_steps SET revealed=1 WHERE run=? AND ordinal=?",
                params![run, ordinal],
            )?;
        }
        ("osce_step", "advance") if step["revealed"] == true || q["mark"] == "skip" => {
            let mark = field(q, "mark")?;
            if !matches!(mark, "known" | "again" | "skip") {
                return Err("invalid_mark".into());
            }
            let b = revisions::body(tx, id, rev)?;
            let n = b
                .nodes
                .iter()
                .find(|n| step["node"] == n.id)
                .ok_or("missing_step")?;
            if n.kind == "branch" && step["revealed"] != true {
                return Err("missing_choice".into());
            }
            let edge = match n.kind.as_str() {
                "branch" => Some(
                    n.edges
                        .iter()
                        .find(|e| q["choice"] == e.label)
                        .ok_or("missing_choice")?,
                ),
                "step" => n.edges.first(),
                _ => None,
            };
            tx.execute(
                "UPDATE osce_run_steps SET mark=?,choice=? WHERE run=? AND ordinal=?",
                params![mark, edge.map(|e| &e.label), run, ordinal],
            )?;
            if let Some(e) = edge {
                tx.execute(
                    "INSERT INTO osce_run_steps(run,ordinal,node,revealed) VALUES(?,?,?,0)",
                    params![run, ordinal + 1, e.target],
                )?;
            } else {
                status = "done"
            }
        }
        _ => return Err("invalid_action".into()),
    }
    tx.execute(
        "UPDATE osce_runs SET seq=seq+1,paused=?,status=?,updated=? WHERE id=?",
        params![paused, status, now, run],
    )?;
    if status == "abandoned" {
        return Ok(json!({"status":status}));
    }
    read(tx, q, now)
}
