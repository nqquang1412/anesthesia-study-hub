//! Analytics over completed, immutable attempts. No scheduler writes.
pub use crate::cram::{Action, CardCram, CardView, ExamMissedCardsPlan, Plan, exam_open};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

const DAY: i64 = 86_400_000;
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Filter {
    pub as_of: Option<i64>,
    pub groups: Vec<String>,
    pub module: String,
    pub lesson: String,
    pub offset: usize,
    pub cards: bool,
}
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub question_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_question_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_highlight_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub book_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub book_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_index: Option<u32>,
    pub title: String,
    pub topic: String,
    pub lesson: String,
    pub reasons: Vec<String>,
    pub updated: bool,
    pub revision: i64,
    pub evidence: String,
    #[serde(skip)]
    score: i64,
    #[serde(skip)]
    tie: i64,
}
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub as_of: i64,
    pub total: usize,
    pub rows: Vec<Row>,
    pub topics: BTreeMap<String, String>,
    pub lessons: BTreeMap<String, String>,
    pub skipped: i64,
    pub samples: usize,
    pub under_sampled: usize,
}
impl Page {
    fn finish(mut self, offset: usize) -> Self {
        self.rows.sort_by(|a, b| {
            b.score
                .cmp(&a.score)
                .then_with(|| b.tie.cmp(&a.tie))
                .then_with(|| a.id.cmp(&b.id))
        });
        self.total = self.rows.len();
        self.rows = self.rows.into_iter().skip(offset).take(50).collect();
        self
    }
}
fn weak(good: i64, n: i64) -> bool {
    n >= 5 && good * 10 < n * 7
}
fn weak_topic_reason(good: i64, n: i64) -> String {
    format!(
        "Chuyên đề yếu · {good}/{n} câu đúng ({}%)",
        good * 100 / n
    )
}
fn slow(correct: bool, time: i64) -> bool {
    correct && time >= 90_000
}
pub fn report(conn: &mut Connection, f: Filter, now: i64) -> rusqlite::Result<Page> {
    let offset = f.offset;
    let cards = f.cards;
    let mut page = matching(conn, f, now)?.finish(offset);
    if !cards {
        let mut options = conn.prepare("SELECT source_option_id,option_text FROM answer_options WHERE revision_id=?1 ORDER BY ordinal")?;
        for item in &mut page.rows {
            let mut rows = options.query([item.revision])?;
            while let Some(r) = rows.next()? {
                item.evidence.push_str(&format!(
                    "\n{}. {}",
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?
                ));
            }
        }
    }
    Ok(page)
}

pub fn eligible_ids(
    conn: &mut Connection,
    filter: Filter,
    now: i64,
) -> rusqlite::Result<HashSet<String>> {
    Ok(matching(conn, filter, now)?
        .rows
        .into_iter()
        .map(|row| row.id)
        .collect())
}

fn matching(conn: &mut Connection, f: Filter, now: i64) -> rusqlite::Result<Page> {
    let tx = conn.transaction()?;
    matching_in_conn(&tx, f, now)
}

/// Counts eligible Studio items (questions when `cards = false`, cards when `cards = true`)
/// inside the caller's open connection/transaction using the same eligibility rules as
/// `matching_in_conn`, without book/highlight LEFT JOINs, `Vec<Row>` allocations, evidence strings,
/// or the separate skipped-unanswered query.
pub(crate) fn count_eligible_in_conn(
    conn: &Connection,
    cards: bool,
    groups: &[String],
    now: i64,
) -> rusqlite::Result<i64> {
    let end = now.max(0);
    if cards {
        let mut stmt = conn.prepare(
            "SELECT s.lapses, f.created_ms
             FROM flashcards f
             JOIN flashcard_decks d ON d.id = f.deck_id
             JOIN srs_cards s ON s.flashcard_id = f.id AND s.card_kind = 'flashcard'
             WHERE json_type(f.source_ref_json, '$.osce') IS NULL
               AND f.deleted_at_ms IS NULL
               AND d.deleted_at_ms IS NULL
               AND s.is_suspended = 0
               AND f.created_ms <= ?1",
        )?;
        let mut rows = stmt.query([end])?;
        let mut count = 0i64;
        while let Some(r) = rows.next()? {
            let lapses: i64 = r.get(0)?;
            let created: i64 = r.get(1)?;
            if !card_reasons(lapses, created, end, groups).is_empty() {
                count += 1;
            }
        }
        return Ok(count);
    }

    let has = |k: &str| groups.is_empty() || groups.iter().any(|g| g == k);
    let has_weak = has("weak");
    let has_slow = has("slow");
    let has_repeat = has("repeat");
    if !has_weak && !has_slow && !has_repeat {
        return Ok(0);
    }

    let mut stmt = conn.prepare(
        "WITH history AS (
           SELECT a.question_id, a.question_revision_id, a.is_correct, a.active_focus_ms,
             row_number() OVER(PARTITION BY a.question_id ORDER BY a.submitted_epoch_ms DESC, a.id DESC) AS pos,
             row_number() OVER(PARTITION BY a.question_id, a.question_revision_id ORDER BY a.submitted_epoch_ms DESC, a.id DESC) AS rev_pos
           FROM answer_attempts a
           JOIN study_sessions s ON s.id = a.session_id
           WHERE s.status = 'submitted'
             AND a.is_unanswered = 0
             AND a.submitted_epoch_ms BETWEEN ?1 AND ?2
         ), repeated AS (
           SELECT question_revision_id, SUM(1 - is_correct) AS misses
           FROM history
           WHERE rev_pos <= 5
           GROUP BY question_revision_id
         ), latest AS (
           SELECT h.question_revision_id, h.is_correct, h.active_focus_ms,
             r.module_external_id AS mk
           FROM history h
           JOIN question_revisions r ON r.id = h.question_revision_id
           JOIN question_heads q ON q.question_id = h.question_id AND q.availability = 'active'
           JOIN qbank_modules m ON m.release_id = r.origin_release_id AND m.external_id = r.module_external_id
           WHERE h.pos = 1
         )
         SELECT is_correct, active_focus_ms,
           SUM(is_correct) OVER(PARTITION BY mk),
           COUNT(*) OVER(PARTITION BY mk),
           misses
         FROM latest JOIN repeated USING(question_revision_id)",
    )?;
    let mut rows = stmt.query(params![end - 30 * DAY, end])?;
    let mut count = 0i64;
    while let Some(r) = rows.next()? {
        let correct: bool = r.get(0)?;
        let time: i64 = r.get(1)?;
        let good: i64 = r.get(2)?;
        let n: i64 = r.get(3)?;
        let misses: i64 = r.get(4)?;
        if (has_weak && weak(good, n))
            || (has_slow && slow(correct, time))
            || (has_repeat && misses >= 3)
        {
            count += 1;
        }
    }
    Ok(count)
}

pub(crate) fn matching_in_conn(conn: &Connection, f: Filter, now: i64) -> rusqlite::Result<Page> {
    let end = f.as_of.unwrap_or(now).clamp(0, now);
    let mut page = Page {
        as_of: end,
        ..Default::default()
    };
    if f.cards {
        let mut stmt=conn.prepare("SELECT f.id,f.front,d.id,d.name,s.lapses,f.created_ms,f.updated_ms,
        qh.question_id,f.source_highlight_id,h.book_id,b.title,h.page_index
        FROM flashcards f JOIN flashcard_decks d ON d.id=f.deck_id
        JOIN srs_cards s ON s.flashcard_id=f.id AND s.card_kind='flashcard'
        LEFT JOIN question_heads qh ON qh.question_id=f.source_question_id AND qh.availability='active'
        LEFT JOIN library_highlights h ON h.id=f.source_highlight_id AND h.deleted_at_ms IS NULL
        LEFT JOIN library_books b ON b.id=h.book_id
        WHERE json_type(f.source_ref_json,'$.osce') IS NULL AND f.deleted_at_ms IS NULL AND d.deleted_at_ms IS NULL AND s.is_suspended=0 AND f.created_ms<=?1")?;
        let mut rows = stmt.query([end])?;
        while let Some(r) = rows.next()? {
            let key: String = r.get(2)?;
            let topic: String = r.get(3)?;
            page.topics.insert(key.clone(), topic.clone());
            if !f.module.is_empty() && f.module != key {
                continue;
            }
            page.samples += 1;
            let lapses: i64 = r.get(4)?;
            let created: i64 = r.get(5)?;
            let reasons = card_reasons(lapses, created, end, &f.groups);
            if reasons.is_empty() {
                continue;
            }
            let source_question_id: Option<i64> = r.get(7)?;
            let source_highlight_id: Option<String> = r.get(8)?;
            let linked_book_id: Option<String> = r.get(9)?;
            let linked_book_title: Option<String> = r.get(10)?;
            let linked_page_raw: Option<i64> = r.get(11)?;
            let (book_id, book_title, page_index) = match (
                source_highlight_id.as_ref(),
                linked_book_id,
                linked_book_title,
                linked_page_raw,
            ) {
                (Some(_), Some(bid), Some(btitle), Some(pg)) => (
                    Some(bid),
                    Some(btitle),
                    Some(u32::try_from(pg.max(0)).unwrap_or(0)),
                ),
                _ => (None, None, None),
            };
            page.rows.push(Row {
                id: r.get(0)?,
                source_question_id,
                source_highlight_id,
                book_id,
                book_title,
                page_index,
                title: r.get(1)?,
                topic,
                reasons,
                revision: r.get(6)?,
                score: lapses,
                tie: created,
                evidence: format!("Đã quên {lapses} lần khi ôn theo lịch FSRS."),
                ..Default::default()
            });
        }
        return Ok(page);
    }
    let mut insufficient = HashSet::new();
    let mut topic_releases: HashMap<String, i64> = HashMap::new();
    let mut lesson_releases: HashMap<String, i64> = HashMap::new();
    let mut row_keys: Vec<(String, String)> = Vec::new();
    let mut stmt=conn.prepare("WITH history AS (
      SELECT a.*,row_number() OVER(PARTITION BY a.question_id ORDER BY a.submitted_epoch_ms DESC,a.id DESC) AS pos,
        row_number() OVER(PARTITION BY a.question_id,a.question_revision_id ORDER BY a.submitted_epoch_ms DESC,a.id DESC) AS rev_pos
      FROM answer_attempts a JOIN study_sessions s ON s.id=a.session_id
      WHERE s.status='submitted' AND a.is_unanswered=0 AND a.submitted_epoch_ms BETWEEN ?1 AND ?2
    ), repeated AS (
      SELECT question_revision_id, COUNT(*) AS tries, SUM(1-is_correct) AS misses,
        MAX(CASE WHEN is_correct=0 THEN submitted_epoch_ms ELSE 0 END) AS last_miss
      FROM history WHERE rev_pos<=5 GROUP BY question_revision_id
    ), latest AS (
      SELECT h.*,r.stem,r.origin_release_id,
        m.name AS topic,COALESCE(l.name, '') AS lesson,q.active_revision_id,
        r.module_external_id AS mk, r.module_external_id||'/'||r.lesson_external_id AS lk
      FROM history h JOIN question_revisions r ON r.id=h.question_revision_id
      JOIN question_heads q ON q.question_id=h.question_id AND q.availability='active'
      JOIN qbank_modules m ON m.release_id=r.origin_release_id AND m.external_id=r.module_external_id
      LEFT JOIN qbank_lessons l ON l.release_id=r.origin_release_id
        AND l.module_external_id=r.module_external_id
        AND l.external_id=r.lesson_external_id
      WHERE h.pos=1
    ) SELECT question_id,stem,mk,topic,lk,lesson,question_revision_id,active_revision_id,
      is_correct,active_focus_ms,selected_option_ordinal,correct_option_ordinal,
      SUM(is_correct) OVER(PARTITION BY mk),COUNT(*) OVER(PARTITION BY mk),tries,misses,last_miss,
      origin_release_id
      FROM latest JOIN repeated USING(question_revision_id)")?;
    let mut rows = stmt.query(params![end - 30 * DAY, end])?;
    while let Some(r) = rows.next()? {
        let mk: String = r.get(2)?;
        let lk: String = r.get(4)?;
        let topic: String = r.get(3)?;
        let lesson: String = r.get(5)?;
        let release_id: i64 = r.get(17)?;
        if topic_releases.get(&mk).is_none_or(|&prev| release_id > prev) {
            topic_releases.insert(mk.clone(), release_id);
            page.topics.insert(mk.clone(), topic.clone());
        }
        if !f.module.is_empty() && f.module != mk {
            continue;
        }
        if !lesson.is_empty() && lesson_releases.get(&lk).is_none_or(|&prev| release_id > prev) {
            lesson_releases.insert(lk.clone(), release_id);
            page.lessons.insert(lk.clone(), lesson.clone());
        }
        if !f.lesson.is_empty() && f.lesson != lk {
            continue;
        }
        page.samples += 1;
        let (good, n): (i64, i64) = (r.get(12)?, r.get(13)?);
        if n < 5 {
            insufficient.insert(mk.clone());
        }
        let time: i64 = r.get(9)?;
        let correct: bool = r.get(8)?;
        let mut reasons = vec![];
        let mut score = 0;
        let has = |k: &str| f.groups.is_empty() || f.groups.iter().any(|g| g == k);
        if weak(good, n) && has("weak") {
            reasons.push(weak_topic_reason(good, n));
            score = 1_000_000 - 100_000 * good / n;
        }
        if slow(correct, time) && has("slow") {
            reasons.push(format!("Đúng sau {} giây", time / 1000));
            score = score.max(time);
        }
        let misses: i64 = r.get(15)?;
        let mut tie = n;
        if misses >= 3 && has("repeat") {
            let tries: i64 = r.get(14)?;
            reasons.push(format!("Sai {misses}/{tries} lần"));
            score = 2_000_000 + misses;
            tie = r.get(16)?;
        }
        if reasons.is_empty() {
            continue;
        }
        let revision = r.get(6)?;
        let question_id: i64 = r.get(0)?;
        let letter = |i: u8| char::from(b'A' + i - 1);
        row_keys.push((mk, lk));
        page.rows.push(Row {
            id: question_id.to_string(),
            question_id: Some(question_id),
            title: r.get(1)?,
            topic,
            lesson,
            reasons,
            revision,
            updated: revision != r.get::<_, i64>(7)?,
            evidence: format!(
                "Lần gần nhất · Đã chọn {} · Đáp án {} · Bản #{}",
                letter(r.get(10)?),
                letter(r.get(11)?),
                revision
            ),
            score,
            tie,
            ..Default::default()
        });
    }
    for (row, (mk, lk)) in page.rows.iter_mut().zip(row_keys) {
        if let Some(canonical_topic) = page.topics.get(&mk) {
            row.topic = canonical_topic.clone();
        }
        if !row.lesson.is_empty()
            && let Some(canonical_lesson) = page.lessons.get(&lk)
        {
            row.lesson = canonical_lesson.clone();
        }
    }
    page.skipped=conn.query_row("SELECT COUNT(*) FROM answer_attempts a JOIN study_sessions s ON s.id=a.session_id
      JOIN question_revisions r ON r.id=a.question_revision_id JOIN question_heads q ON q.question_id=a.question_id AND q.availability='active'
      WHERE s.status='submitted' AND a.is_unanswered=1 AND a.submitted_epoch_ms BETWEEN ?1 AND ?2
      AND (?3='' OR r.module_external_id=?3) AND (?4='' OR r.module_external_id||'/'||r.lesson_external_id=?4)",
      params![end-30*DAY,end,f.module,f.lesson],|r|r.get(0))?;
    page.under_sampled = insufficient.len();
    Ok(page)
}

fn card_reasons(lapses: i64, created: i64, end: i64, groups: &[String]) -> Vec<String> {
    let mut reasons = vec![];
    if lapses >= 3 && (groups.is_empty() || groups.iter().any(|k| k == "lapses")) {
        reasons.push(format!("Khó nhớ · {lapses} lần quên"));
    }
    if created >= end - 7 * DAY && groups.iter().any(|k| k == "recent") {
        reasons.push("Tạo trong 7 ngày qua".into());
    }
    reasons
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn card_filters() {
        assert!(card_reasons(2, 0, 30 * DAY, &[]).is_empty());
        assert_eq!(card_reasons(3, 0, 30 * DAY, &[]).len(), 1);
        assert_eq!(
            card_reasons(3, 23 * DAY, 30 * DAY, &["recent".into(), "lapses".into()]).len(),
            2
        );
        let mut c = crate::db::open_in_memory_database().unwrap();
        assert_eq!(
            report(
                &mut c,
                Filter {
                    cards: true,
                    ..Default::default()
                },
                30 * DAY
            )
            .unwrap()
            .total,
            0
        );
    }
    #[test]
    fn boundaries() {
        assert!(!weak(0, 4));
        assert!(weak(3, 5));
        assert!(!weak(7, 10));
        assert!(!slow(true, 89_999));
        assert!(slow(true, 90_000));
        assert!(!slow(false, 100_000));
    }
    #[test]
    fn empty_and_paged() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        assert_eq!(
            report(&mut c, Filter::default(), 30 * DAY).unwrap().total,
            0
        );
        let page = Page {
            rows: (0..51)
                .map(|i| Row {
                    id: format!("{i:03}"),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
        .finish(50);
        assert_eq!(page.total, 51);
        assert_eq!(page.rows[0].id, "050");
    }
    #[test]
    fn weak_topic_reason_contract_issue_159() {
        assert_eq!(weak_topic_reason(1, 9), "Chuyên đề yếu · 1/9 câu đúng (11%)");
        assert_eq!(weak_topic_reason(0, 5), "Chuyên đề yếu · 0/5 câu đúng (0%)");
        assert_eq!(weak_topic_reason(2, 3), "Chuyên đề yếu · 2/3 câu đúng (66%)");

        let mut c = crate::db::open_in_memory_database().unwrap();
        let hex = "0".repeat(64);
        {
            let tx = c.transaction().unwrap();
            tx.execute(
                "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
                 VALUES (1, 't', 'C', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_releases (
                    id, source_id, catalog_version, package_version, declared_scope,
                    source_exported_at, source_archive_sha256, content_sha256,
                    taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                    is_published, publication_requirement
                 ) VALUES (
                    1, 1, 1, '1.0.0', 'active-only',
                    '2026-01-01T00:00:00Z', ?1, ?1, ?1, ?1,
                    '2026-01-01T00:00:00Z', '{}', 0, 1
                 )",
                [&hex],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_modules (
                    release_id, external_id, code, name, is_system_seed, order_index,
                    source_created_at, source_updated_at
                 ) VALUES (1, 'M1', 1, 'Đường thở', 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_lessons (
                    release_id, module_external_id, external_id, name, order_index,
                    source_created_at, source_updated_at
                 ) VALUES (1, 'M1', 'L1', 'Bài 1', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO study_sessions (
                    id, mode, status, title, filter_snapshot_json, keep_case_order,
                    total_items, current_item_ordinal, started_epoch_ms, last_observed_epoch_ms,
                    submitted_epoch_ms, submission_reason, answered_count, correct_count,
                    incorrect_count, unanswered_count, created_at_utc, updated_at_utc
                 ) VALUES (
                    's-weak', 'tutor', 'submitted', 'T', '{}', 0, 9, 9, 1000, 2000, 2000,
                    'completed', 9, 1, 8, 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                 )",
                [],
            )
            .unwrap();
            for q in 1..=9_i64 {
                tx.execute(
                    "INSERT INTO questions (id, source_id, external_id) VALUES (?1, 1, ?2)",
                    params![q, format!("Q{q}")],
                )
                .unwrap();
                tx.execute(
                    "INSERT INTO question_revisions (
                        id, question_id, source_id, origin_release_id, revision_number,
                        origin_kind, predecessor_id, case_revision_id,
                        module_external_id, lesson_external_id, difficulty,
                        stem, attending_tip, key_learning_point, reference_source, presentation_sha256
                     ) VALUES (
                        ?1, ?1, 1, 1, 1, 'original_import', NULL, NULL,
                        'M1', 'L1', 3, ?2, 'Tip', 'Key', 'Ref', ?3
                     )",
                    params![q, format!("Stem {q}"), &hex],
                )
                .unwrap();
                for (ord, lbl) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                    tx.execute(
                        "INSERT INTO answer_options (
                            revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                         ) VALUES (?1, ?2, ?3, 'Opt', ?4, 'Rat')",
                        params![q, ord, lbl, i64::from(ord == 1)],
                    )
                    .unwrap();
                }
                tx.execute(
                    "INSERT INTO qbank_release_questions (
                        release_id, source_id, question_id, revision_id, source_ordinal,
                        source_record_sha256, source_revision_external_id, live_revision_external_id,
                        academic_lifecycle, source_created_at, source_updated_at
                     ) VALUES (
                        1, 1, ?1, ?1, ?1, ?2, ?3, ?3, 'official',
                        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                     )",
                    params![q, &hex, format!("rev-{q}")],
                )
                .unwrap();
                let is_correct = i64::from(q == 1);
                let selected = if q == 1 { 1 } else { 2 };
                tx.execute(
                    "INSERT INTO study_session_items (
                        id, session_id, mode, item_ordinal, question_id, question_revision_id,
                        draft_option_ordinal, is_flagged, is_submitted, updated_at_utc
                     ) VALUES (?1, 's-weak', 'tutor', ?1, ?1, ?1, ?2, 0, 1, '2026-01-01T00:00:00Z')",
                    params![q, selected],
                )
                .unwrap();
                tx.execute(
                    "INSERT INTO answer_attempts (
                        id, session_id, session_item_id, mode, question_id, question_revision_id,
                        selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
                        active_focus_ms, was_flagged, scoring_rule_version,
                        submitted_epoch_ms, submitted_at_utc
                     ) VALUES (
                        ?1, 's-weak', ?1, 'tutor', ?1, ?1, ?2, 1, ?3, 0, 3000, 0, 1, ?4,
                        '2026-01-01T00:00:00Z'
                     )",
                    params![q, selected, is_correct, 25 * DAY + q * 1000],
                )
                .unwrap();
            }
            tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
                .unwrap();
            for q in 1..=9_i64 {
                tx.execute(
                    "INSERT INTO question_heads (
                        question_id, active_revision_id, upstream_revision_id, availability
                     ) VALUES (?1, ?1, ?1, 'active')",
                    [q],
                )
                .unwrap();
            }
            tx.commit().unwrap();
        }
        let page = report(&mut c, Filter::default(), 30 * DAY).unwrap();
        assert_eq!(page.total, 9);
        assert!(page
            .rows
            .iter()
            .all(|row| row.reasons == vec!["Chuyên đề yếu · 1/9 câu đúng (11%)".to_string()]));
    }
    #[test]
    fn card_report_includes_active_question_and_live_highlight_sources() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        let hex = "0".repeat(64);
        let t0 = 1_750_000_000_000i64;
        {
            let tx = c.transaction().unwrap();
            tx.execute(
                "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
                 VALUES (1, 't', 'C', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_releases (
                    id, source_id, catalog_version, package_version, declared_scope,
                    source_exported_at, source_archive_sha256, content_sha256,
                    taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                    is_published, publication_requirement
                 ) VALUES (
                    1, 1, 1, '1.0.0', 'active-only',
                    '2026-01-01T00:00:00Z', ?1, ?1, ?1, ?1,
                    '2026-01-01T00:00:00Z', '{}', 0, 1
                 )",
                [&hex],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_modules (
                    release_id, external_id, code, name, is_system_seed, order_index,
                    source_created_at, source_updated_at
                 ) VALUES (1, 'M1', 1, 'Đường thở', 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_lessons (
                    release_id, module_external_id, external_id, name, order_index,
                    source_created_at, source_updated_at
                 ) VALUES (1, 'M1', 'L1', 'Bài 1', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            for q in [1i64, 2i64] {
                tx.execute(
                    "INSERT INTO questions (id, source_id, external_id) VALUES (?1, 1, ?2)",
                    params![q, format!("Q{q}")],
                )
                .unwrap();
                tx.execute(
                    "INSERT INTO question_revisions (
                        id, question_id, source_id, origin_release_id, revision_number,
                        origin_kind, predecessor_id, case_revision_id,
                        module_external_id, lesson_external_id, difficulty,
                        stem, attending_tip, key_learning_point, reference_source, presentation_sha256
                     ) VALUES (
                        ?1, ?1, 1, 1, 1, 'original_import', NULL, NULL,
                        'M1', 'L1', 3, ?2, 'Tip', 'Key', 'Ref', ?3
                     )",
                    params![q, format!("Stem {q}"), &hex],
                )
                .unwrap();
                for (ord, lbl) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                    tx.execute(
                        "INSERT INTO answer_options (
                            revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                         ) VALUES (?1, ?2, ?3, 'Opt', ?4, 'Rat')",
                        params![q, ord, lbl, i64::from(ord == 1)],
                    )
                    .unwrap();
                }
                tx.execute(
                    "INSERT INTO qbank_release_questions (
                        release_id, source_id, question_id, revision_id, source_ordinal,
                        source_record_sha256, source_revision_external_id, live_revision_external_id,
                        academic_lifecycle, source_created_at, source_updated_at
                     ) VALUES (
                        1, 1, ?1, ?1, ?1, ?2, ?3, ?3, 'official',
                        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                     )",
                    params![q, &hex, format!("rev-{q}")],
                )
                .unwrap();
            }
            tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
                .unwrap();
            tx.execute(
                "INSERT INTO question_heads (
                    question_id, active_revision_id, upstream_revision_id, availability
                 ) VALUES (1, 1, 1, 'active'), (2, 2, 2, 'archived')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO library_books (
                    id, title, authors, citation_aliases_json, page_label_offset,
                    file_rel_path, file_sha256, page_count, created_ms, updated_ms
                 ) VALUES ('book-1', 'Miller Anesthesia', 'Miller', '[]', 0, 'library/books/book-1.pdf', ?1, 200, ?2, ?2)",
                params![&hex, t0],
            )
            .unwrap();
            for (hid, page_idx) in [("hl-live", 12i64), ("hl-deleted", 20i64)] {
                tx.execute(
                    "INSERT INTO library_highlights (
                        id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
                        term_tags_json, created_ms, updated_ms, deleted_at_ms
                     ) VALUES (?1, 'book-1', ?2, '[]', 'teal', 'Quote', '', '[]', ?3, ?3, NULL)",
                    params![hid, page_idx, t0],
                )
                .unwrap();
            }
            tx.commit().unwrap();
        }

        let make_card = |conn: &mut Connection, payload: serde_json::Value| {
            crate::flashcards::create_flashcard(
                conn,
                serde_json::from_value(payload).unwrap(),
                t0 + 10,
            )
            .unwrap()
            .id
        };
        let c_active_q = make_card(
            &mut c,
            serde_json::json!({
                "front": "Câu active",
                "back": "A",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }),
        );
        let c_archived_q = make_card(
            &mut c,
            serde_json::json!({
                "front": "Câu archived",
                "back": "B",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 2
            }),
        );
        let c_live_hl = make_card(
            &mut c,
            serde_json::json!({
                "front": "Highlight sống",
                "back": "C",
                "cardType": "basic",
                "sourceKind": "libraryHighlight",
                "sourceHighlightId": "hl-live"
            }),
        );
        let c_deleted_hl = make_card(
            &mut c,
            serde_json::json!({
                "front": "Highlight xóa mềm",
                "back": "D",
                "cardType": "basic",
                "sourceKind": "libraryHighlight",
                "sourceHighlightId": "hl-deleted"
            }),
        );
        let c_manual = make_card(
            &mut c,
            serde_json::json!({
                "front": "Thẻ thủ công",
                "back": "E",
                "cardType": "basic"
            }),
        );
        c.execute(
            "UPDATE library_highlights SET deleted_at_ms = ?1 WHERE id = 'hl-deleted'",
            [t0 + 20],
        )
        .unwrap();
        c.execute("UPDATE srs_cards SET lapses = 3", []).unwrap();

        let page = report(
            &mut c,
            Filter {
                cards: true,
                ..Default::default()
            },
            t0 + 1000,
        )
        .unwrap();
        assert_eq!(page.total, 5);
        let by_id: HashMap<&str, &Row> = page.rows.iter().map(|r| (r.id.as_str(), r)).collect();

        let r_active = by_id[c_active_q.as_str()];
        assert_eq!(r_active.source_question_id, Some(1));
        assert_eq!(r_active.source_highlight_id, None);
        assert_eq!(r_active.book_id, None);

        let r_archived = by_id[c_archived_q.as_str()];
        assert_eq!(r_archived.source_question_id, None);
        assert_eq!(r_archived.book_id, None);

        let r_live_hl = by_id[c_live_hl.as_str()];
        assert_eq!(r_live_hl.source_question_id, None);
        assert_eq!(r_live_hl.source_highlight_id.as_deref(), Some("hl-live"));
        assert_eq!(r_live_hl.book_id.as_deref(), Some("book-1"));
        assert_eq!(r_live_hl.book_title.as_deref(), Some("Miller Anesthesia"));
        assert_eq!(r_live_hl.page_index, Some(12));

        let r_deleted_hl = by_id[c_deleted_hl.as_str()];
        assert_eq!(
            r_deleted_hl.source_highlight_id.as_deref(),
            Some("hl-deleted")
        );
        assert_eq!(r_deleted_hl.book_id, None);
        assert_eq!(r_deleted_hl.book_title, None);
        assert_eq!(r_deleted_hl.page_index, None);

        let r_manual = by_id[c_manual.as_str()];
        let manual_json = serde_json::to_value(r_manual).unwrap();
        for key in [
            "sourceQuestionId",
            "sourceHighlightId",
            "bookId",
            "bookTitle",
            "pageIndex",
        ] {
            assert!(
                manual_json.get(key).is_none(),
                "expected {key} to be omitted when None"
            );
        }

        // Verify count_eligible_in_conn fast path matches matching_in_conn across card group filters.
        for groups in [
            vec![],
            vec!["lapses".to_string()],
            vec!["recent".to_string()],
            vec!["lapses".to_string(), "recent".to_string()],
            vec!["unknown".to_string()],
        ] {
            let fast = count_eligible_in_conn(&c, true, &groups, t0 + 1000).unwrap();
            let full = matching_in_conn(
                &c,
                Filter {
                    cards: true,
                    groups,
                    ..Default::default()
                },
                t0 + 1000,
            )
            .unwrap();
            assert_eq!(fast, full.rows.len() as i64);
        }
    }
}
