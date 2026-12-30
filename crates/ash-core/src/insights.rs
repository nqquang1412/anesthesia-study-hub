//! Local-only study metadata. Never reconstruct an initial choice from an attempt.
use crate::db::DbError;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use std::collections::BTreeMap;

const SQL:&str="CREATE TABLE exam_item_insights (
 item_id INTEGER PRIMARY KEY REFERENCES study_session_items(id) ON DELETE CASCADE,
 tracking_complete INTEGER NOT NULL CHECK(tracking_complete IN (0,1)),
 first_choice INTEGER CHECK(first_choice BETWEEN 1 AND 4),
 last_choice INTEGER CHECK(last_choice BETWEEN 1 AND 4),
 change_count INTEGER CHECK(change_count>=0),
 error_tag TEXT CHECK(error_tag IN ('knowledge','reading','dose','changed','other')),
 updated_ms INTEGER NOT NULL CHECK(updated_ms>=0),
 CHECK((tracking_complete=1 AND change_count IS NOT NULL) OR
       (tracking_complete=0 AND change_count IS NULL AND first_choice IS NULL AND last_choice IS NULL))
) STRICT";

fn schema(c: &Connection) -> rusqlite::Result<Option<String>> {
    c.query_row(
        "SELECT sql FROM sqlite_schema WHERE name='exam_item_insights'",
        [],
        |r| r.get(0),
    )
    .optional()
}
pub(crate) fn verify_readonly(c: &Connection) -> Result<bool, DbError> {
    let Some(existing) = schema(c)? else {
        return Ok(false);
    };
    if !crate::backup::sqlite_verify::sql_ddl_equivalent(&existing, SQL) {
        return Err(DbError::IntegrityFailed(
            "Cấu trúc exam_item_insights không hợp lệ. Dữ liệu được giữ nguyên.".into(),
        ));
    }
    Ok(true)
}
pub fn ensure(c: &mut Connection) -> Result<(), DbError> {
    if schema(c)?.is_none() {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if schema(&tx)?.is_none() {
            tx.execute_batch(SQL)?
        }
        tx.commit()?;
    }
    if schema(c)?.as_deref() != Some(SQL) {
        return Err(DbError::IntegrityFailed(
            "Cấu trúc exam_item_insights không hợp lệ. Dữ liệu được giữ nguyên.".into(),
        ));
    }
    Ok(())
}
pub(crate) fn track(
    c: &Connection,
    id: i64,
    choice: Option<i32>,
    now: i64,
) -> rusqlite::Result<()> {
    if let Some(v) = choice {
        c.execute(
            "UPDATE exam_item_insights SET first_choice=COALESCE(first_choice,?1),
 change_count=change_count+CASE WHEN last_choice<>?1 THEN 1 ELSE 0 END,
 last_choice=?1,updated_ms=?2 WHERE item_id=?3 AND tracking_complete=1 AND last_choice IS NOT ?1",
            params![v, now, id],
        )?;
    }
    Ok(())
}
#[derive(Serialize, Default)]
pub struct ExamReport {
    pub items: BTreeMap<i64, Item>,
    pub times: BTreeMap<String, (i64, i64)>,
    pub transitions: [usize; 4],
    pub tracked: usize,
    pub changed: usize,
    pub blank: usize,
    pub untagged: usize,
    pub tags: BTreeMap<String, usize>,
}
#[derive(Serialize)]
pub struct Item {
    pub tag: Option<String>,
    pub changes: Option<i64>,
    pub first: Option<i64>,
    pub wrong: bool,
}
pub fn exam_report(c: &Connection, session: &str) -> rusqlite::Result<ExamReport> {
    let mut s = c.prepare(
        "SELECT a.session_item_id,a.selected_option_ordinal,a.correct_option_ordinal,
 x.first_choice,x.change_count,x.error_tag,a.active_focus_ms,m.name,x.last_choice,
 q.module_external_id,q.origin_release_id
 FROM answer_attempts a JOIN study_sessions s ON s.id=a.session_id
 JOIN question_revisions q ON q.id=a.question_revision_id
 JOIN qbank_modules m ON m.external_id=q.module_external_id AND m.release_id=q.origin_release_id
 LEFT JOIN exam_item_insights x ON x.item_id=a.session_item_id
 WHERE s.id=?1 AND s.mode='exam' AND s.status='submitted'",
    )?;
    let mut rows = s.query([session])?;
    let mut report = ExamReport::default();
    let mut times_by_module: BTreeMap<String, (i64, String, i64, i64)> = BTreeMap::new();
    while let Some(r) = rows.next()? {
        let choice: Option<i64> = r.get(1)?;
        let correct: i64 = r.get(2)?;
        let first: Option<i64> = r.get(3)?;
        let changes: Option<i64> = r.get(4)?;
        let tag: Option<String> = r.get(5)?;
        let ms: i64 = r.get(6)?;
        let mod_name: String = r.get(7)?;
        let mod_ext: String = r.get(9)?;
        let release_id: i64 = r.get(10)?;
        let acc = times_by_module
            .entry(mod_ext)
            .or_insert_with(|| (release_id, mod_name.clone(), 0, 0));
        if release_id > acc.0 {
            acc.0 = release_id;
            acc.1 = mod_name;
        }
        if ms > 0 {
            acc.2 += ms;
            acc.3 += 1;
        }
        let wrong = choice.is_some_and(|v| v != correct);
        if wrong {
            if let Some(k) = &tag {
                *report.tags.entry(k.clone()).or_default() += 1
            } else {
                report.untagged += 1
            }
        }
        if choice.is_none() {
            report.blank += 1
        }
        let valid = choice.is_some() && choice == r.get::<_, Option<i64>>(8)? && first.is_some();
        if valid && let Some(count) = changes {
            report.tracked += 1;
            if count > 0 {
                report.changed += 1;
                let slot = match (first == Some(correct), !wrong) {
                    (true, false) => 0,
                    (false, true) => 1,
                    (false, false) => 2,
                    (true, true) => 3,
                };
                report.transitions[slot] += 1;
            }
        }
        report.items.insert(
            r.get(0)?,
            Item {
                tag,
                wrong,
                changes: changes.filter(|_| valid),
                first: first.filter(|_| valid),
            },
        );
    }
    for (_, (_, name, total_ms, count)) in times_by_module {
        if count > 0 {
            let entry = report.times.entry(name).or_default();
            entry.0 += total_ms;
            entry.1 += count;
        }
    }
    Ok(report)
}
pub fn tag_error(
    c: &Connection,
    session: &str,
    item: i64,
    tag: Option<&str>,
    now: i64,
) -> rusqlite::Result<usize> {
    c.execute("INSERT INTO exam_item_insights(item_id,tracking_complete,error_tag,updated_ms)
 SELECT a.session_item_id,0,?1,?2 FROM answer_attempts a JOIN study_sessions s ON s.id=a.session_id
 WHERE a.session_item_id=?3 AND s.id=?4 AND s.mode='exam' AND s.status='submitted' AND a.is_correct=0 AND a.is_unanswered=0
 ON CONFLICT(item_id) DO UPDATE SET error_tag=excluded.error_tag,updated_ms=excluded.updated_ms",params![tag,now,item,session])
}
#[test]
fn existing_v1_and_malformed_table() {
    let mut c = crate::db::open_in_memory_database().unwrap();
    c.execute_batch("DROP TABLE exam_item_insights").unwrap();
    ensure(&mut c).unwrap();
    ensure(&mut c).unwrap();
    assert_eq!(
        c.pragma_query_value(None, "user_version", |r| r.get::<_, i32>(0))
            .unwrap(),
        1
    );
    c.execute_batch("ALTER TABLE exam_item_insights ADD COLUMN unexpected TEXT")
        .unwrap();
    assert!(ensure(&mut c).is_err());
    assert!(schema(&c).unwrap().unwrap().contains("unexpected"));
}
