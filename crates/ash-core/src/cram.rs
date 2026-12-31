use crate::{
    flashcards::{cloze::derive_cloze_revealed_text, get_flashcard},
    qbank::session::practice::PracticeStore,
};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashSet, VecDeque};
use uuid::Uuid;

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq, Debug)]
pub struct Plan {
    pub items: Vec<(String, i64)>,
    pub added: usize,
    pub removed: usize,
    pub session: Option<String>,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExamMissedCardsPlan {
    pub missed_question_count: usize,
    pub covered_question_count: usize,
    pub plan: Plan,
}
pub struct CardCram {
    id: String,
    queue: VecDeque<(String, i64, bool)>,
    total: usize,
    turn: usize,
    skipped: usize,
    revealed: bool,
}

impl CardCram {
    pub(crate) fn feed_fingerprint(&self, hasher: &mut sha2::Sha256) {
        use sha2::Digest as _;
        hasher.update((self.id.len() as u64).to_le_bytes());
        hasher.update(self.id.as_bytes());
        hasher.update((self.total as u64).to_le_bytes());
        hasher.update((self.turn as u64).to_le_bytes());
        hasher.update((self.skipped as u64).to_le_bytes());
        hasher.update([u8::from(self.revealed)]);
        hasher.update((self.queue.len() as u64).to_le_bytes());
        for (card_id, version, retried) in &self.queue {
            hasher.update((card_id.len() as u64).to_le_bytes());
            hasher.update(card_id.as_bytes());
            hasher.update(version.to_le_bytes());
            hasher.update([u8::from(*retried)]);
        }
    }
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CardView {
    pub session: String,
    pub total: usize,
    pub turn: usize,
    pub skipped: usize,
    pub id: Option<String>,
    pub version: i64,
    pub front: String,
    pub back: Option<String>,
    pub occlusion: bool,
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
}
#[derive(Deserialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Get,
    Reveal,
    Again,
    Known,
    Close,
    Skip,
}
type Reply<T> = Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

struct CramCard {
    id: String,
    front: String,
    back: String,
    cloze_template: Option<String>,
    occlusion: bool,
    is_suspended: bool,
    updated_ms: i64,
    source_question_id: Option<i64>,
    source_highlight_id: Option<String>,
    book_id: Option<String>,
    book_title: Option<String>,
    page_index: Option<u32>,
}

fn load_cram_card(c: &Connection, id: &str) -> rusqlite::Result<Option<CramCard>> {
    c.query_row(
        "SELECT f.id, f.front, f.back, f.cloze_template,
                json_type(f.source_ref_json, '$.occlusion') IS NOT NULL,
                COALESCE(sc.is_suspended, 0), f.updated_ms,
                qh.question_id, f.source_highlight_id, h.book_id, b.title, h.page_index
         FROM flashcards f
         INNER JOIN flashcard_decks d ON d.id = f.deck_id
         LEFT JOIN srs_cards sc ON sc.flashcard_id = f.id AND sc.card_kind = 'flashcard'
         LEFT JOIN question_heads qh ON qh.question_id = f.source_question_id AND qh.availability = 'active'
         LEFT JOIN library_highlights h ON h.id = f.source_highlight_id AND h.deleted_at_ms IS NULL
         LEFT JOIN library_books b ON b.id = h.book_id
         WHERE f.id = ?1 AND f.deleted_at_ms IS NULL AND d.deleted_at_ms IS NULL",
        [id],
        |r| {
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
            Ok(CramCard {
                id: r.get(0)?,
                front: r.get(1)?,
                back: r.get(2)?,
                cloze_template: r.get(3)?,
                occlusion: r.get::<_, i64>(4)? != 0,
                is_suspended: r.get::<_, i64>(5)? != 0,
                updated_ms: r.get(6)?,
                source_question_id: r.get(7)?,
                source_highlight_id,
                book_id,
                book_title,
                page_index,
            })
        },
    )
    .optional()
}
pub fn exam_open(c: &Connection) -> rusqlite::Result<bool> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM study_sessions WHERE mode='exam' AND status='in_progress')",
        [],
        |r| r.get(0),
    )
}
impl PracticeStore {
    fn start_card_cram(&mut self, plan: &mut Plan) {
        let id = Uuid::new_v4().to_string();
        self.1 = Some(CardCram {
            id: id.clone(),
            total: plan.items.len(),
            turn: 0,
            skipped: 0,
            revealed: false,
            queue: plan
                .items
                .iter()
                .map(|(k, v)| (k.clone(), *v, false))
                .collect(),
        });
        plan.session = Some(id);
    }

    pub fn cram_cards(
        &mut self,
        c: &Connection,
        ids: &[String],
        expected: Option<&Plan>,
    ) -> Reply<Plan> {
        if self.is_open() {
            return Err("Hãy kết thúc phiên đang mở.".into());
        }
        let mut seen = HashSet::new();
        let mut items = vec![];
        for id in ids {
            if seen.insert(id)
                && let Some(card) = get_flashcard(c, id).map_err(err)?
                && card.source_ref.get("osce").is_none()
                && !card.is_suspended
            {
                items.push((card.id, card.updated_ms));
            }
        }
        let mut plan = Plan {
            removed: seen.len() - items.len(),
            added: 0,
            session: None,
            items,
        };
        if let Some(expected) = expected {
            if expected != &plan || plan.items.is_empty() {
                return Err("Danh sách đã thay đổi. Hãy chọn lại.".into());
            }
            self.start_card_cram(&mut plan);
        }
        Ok(plan)
    }

    pub fn cram_exam_missed_cards(
        &mut self,
        c: &Connection,
        session_id: &str,
        expected: Option<&Plan>,
        now: i64,
    ) -> Reply<ExamMissedCardsPlan> {
        if self.exam_active(c, now).map_err(err)? || exam_open(c).map_err(err)? {
            return Err("Hãy kết thúc bài thi trước.".into());
        }
        let trimmed = session_id.trim();
        if trimmed.is_empty()
            || trimmed != session_id
            || trimmed.to_ascii_lowercase().starts_with("practice:")
        {
            return Err("Chỉ hỗ trợ ôn thẻ từ bài thi thử chính thức đã nộp.".into());
        }
        let Some(missed_question_count) = c
            .query_row(
                "SELECT COUNT(DISTINCT a.question_id)
                 FROM study_sessions s
                 LEFT JOIN answer_attempts a
                   ON a.session_id = s.id AND a.mode = 'exam' AND a.is_correct = 0
                 WHERE s.id = ?1 AND s.mode = 'exam' AND s.status = 'submitted'
                 GROUP BY s.id",
                [session_id],
                |r| r.get::<_, i64>(0),
            )
            .optional()
            .map_err(err)?
        else {
            return Err("Chỉ hỗ trợ ôn thẻ từ bài thi thử chính thức đã nộp.".into());
        };

        let mut seen_cards = HashSet::new();
        let mut covered_questions = HashSet::new();
        let mut items = Vec::new();
        if missed_question_count > 0 {
            let mut stmt = c
                .prepare(
                    "SELECT a.question_id, f.id, f.updated_ms
                     FROM answer_attempts a
                     JOIN study_sessions s ON s.id = a.session_id
                     JOIN study_session_items ssi ON ssi.id = a.session_item_id
                     JOIN flashcards f ON f.source_question_id = a.question_id
                     JOIN flashcard_decks d ON d.id = f.deck_id
                     LEFT JOIN srs_cards sc ON sc.flashcard_id = f.id AND sc.card_kind = 'flashcard'
                     WHERE s.id = ?1
                       AND s.mode = 'exam'
                       AND s.status = 'submitted'
                       AND a.mode = 'exam'
                       AND a.is_correct = 0
                       AND f.deleted_at_ms IS NULL
                       AND d.deleted_at_ms IS NULL
                       AND f.card_type IN ('basic', 'cloze')
                       AND COALESCE(sc.is_suspended, 0) = 0
                       AND json_type(f.source_ref_json, '$.osce') IS NULL
                       AND json_type(f.source_ref_json, '$.occlusion') IS NULL
                     ORDER BY ssi.item_ordinal ASC, f.updated_ms DESC, f.id ASC",
                )
                .map_err(err)?;
            let rows = stmt
                .query_map([session_id], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                    ))
                })
                .map_err(err)?;
            for row in rows {
                let (question_id, card_id, updated_ms) = row.map_err(err)?;
                if seen_cards.insert(card_id.clone()) {
                    covered_questions.insert(question_id);
                    items.push((card_id, updated_ms));
                }
            }
        }

        let mut plan = Plan {
            items,
            added: 0,
            removed: 0,
            session: None,
        };
        if let Some(expected) = expected {
            if self.is_open() {
                return Err("Hãy kết thúc phiên đang mở.".into());
            }
            if expected != &plan || plan.items.is_empty() {
                return Err("Danh sách thẻ đã thay đổi. Hãy xem lại.".into());
            }
            self.start_card_cram(&mut plan);
        }

        Ok(ExamMissedCardsPlan {
            missed_question_count: usize::try_from(missed_question_count).map_err(err)?,
            covered_question_count: covered_questions.len(),
            plan,
        })
    }
    pub fn card_action(
        &mut self,
        c: &Connection,
        mut action: Action,
        session: Option<&str>,
        turn: usize,
    ) -> Reply<Option<CardView>> {
        let Some(p) = &mut self.1 else {
            return Ok(None);
        };
        if action != Action::Get && (session != Some(&p.id) || turn != p.turn + p.skipped) {
            return Err("Lượt ôn đã thay đổi.".into());
        }
        if action == Action::Close {
            self.1 = None;
            return Ok(None);
        }
        loop {
            let mut view = CardView {
                session: p.id.clone(),
                total: p.total,
                turn: p.turn,
                skipped: p.skipped,
                id: None,
                version: 0,
                front: String::new(),
                back: None,
                occlusion: false,
                source_question_id: None,
                source_highlight_id: None,
                book_id: None,
                book_title: None,
                page_index: None,
            };
            let Some((id, version, retried)) = p.queue.front().cloned() else {
                return Ok(Some(view));
            };
            let card = load_cram_card(c, &id)
                .map_err(err)?
                .filter(|card| card.id == id && !card.is_suspended && card.updated_ms == version);
            if card.is_none() || action == Action::Skip {
                p.queue.pop_front();
                p.skipped += 1;
                p.revealed = false;
                action = Action::Get;
                continue;
            }
            let card = card.unwrap();
            match action {
                Action::Reveal => p.revealed = true,
                Action::Again | Action::Known => {
                    if !p.revealed {
                        return Err("Hãy lật thẻ trước.".into());
                    }
                    p.queue.pop_front();
                    p.turn += 1;
                    p.revealed = false;
                    if action == Action::Again && !retried {
                        p.queue.push_back((id, version, true))
                    }
                    action = Action::Get;
                    continue;
                }
                _ => {}
            }
            view.id = Some(card.id);
            view.version = card.updated_ms;
            view.front = card.front;
            view.occlusion = card.occlusion;
            view.source_question_id = card.source_question_id;
            view.source_highlight_id = card.source_highlight_id;
            view.book_id = card.book_id;
            view.book_title = card.book_title;
            view.page_index = card.page_index;
            if p.revealed && !view.occlusion {
                view.back = Some(
                    card.cloze_template
                        .as_deref()
                        .map(derive_cloze_revealed_text)
                        .unwrap_or(card.back),
                );
            }
            return Ok(Some(view));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::flashcards::{
        create_deck, create_flashcard, delete_flashcard, set_flashcard_suspended, update_flashcard,
    };
    use crate::knowledge::KnowledgeIndex;
    use crate::qbank::CreateStudySessionInput;
    use rusqlite::params;
    use serde_json::json;

    fn seed_exam_questions(c: &mut Connection, question_count: i64) {
        let hex = "0".repeat(64);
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
        for q in 1..=question_count {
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
        for q in 1..=question_count {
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

    /// Inserts a study session + items (+ attempts when `status == "submitted"`).
    /// Each entry in `items` is `(question_id, selected_option_ordinal)` where correct option is 1.
    fn insert_study_session(
        c: &mut Connection,
        session_id: &str,
        mode: &str,
        status: &str,
        items: &[(i64, Option<i32>)],
    ) {
        let tx = c.transaction().unwrap();
        let total = items.len() as i64;
        let deadline: Option<i64> = if mode == "exam" { Some(100_000) } else { None };
        let time_limit: Option<i64> = if mode == "exam" { Some(600) } else { None };
        let submitted_ms: Option<i64> = if status == "submitted" {
            Some(2_000)
        } else {
            None
        };
        let abandoned_ms: Option<i64> = if status == "abandoned" {
            Some(2_000)
        } else {
            None
        };
        let submission_reason: Option<&str> = if status == "submitted" {
            Some("manual")
        } else {
            None
        };
        let answered = items.iter().filter(|(_, s)| s.is_some()).count() as i64;
        let correct = items.iter().filter(|(_, s)| *s == Some(1)).count() as i64;
        let incorrect = items
            .iter()
            .filter(|(_, s)| matches!(s, Some(v) if *v != 1))
            .count() as i64;
        let unanswered = total - answered;
        tx.execute(
            "INSERT INTO study_sessions (
                id, mode, status, title, filter_snapshot_json, keep_case_order,
                total_items, current_item_ordinal, time_limit_seconds,
                started_epoch_ms, deadline_epoch_ms, last_observed_epoch_ms,
                submitted_epoch_ms, abandoned_epoch_ms, submission_reason,
                answered_count, correct_count, incorrect_count, unanswered_count,
                created_at_utc, updated_at_utc
             ) VALUES (
                ?1, ?2, ?3, 'Session', '{}', 0,
                ?4, 1, ?5,
                1000, ?6, 2000,
                ?7, ?8, ?9,
                ?10, ?11, ?12, ?13,
                '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
             )",
            params![
                session_id,
                mode,
                status,
                total,
                time_limit,
                deadline,
                submitted_ms,
                abandoned_ms,
                submission_reason,
                answered,
                correct,
                incorrect,
                unanswered
            ],
        )
        .unwrap();
        let next_item_id: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(id), 0) + 1 FROM study_session_items",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let next_attempt_id: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(id), 0) + 1 FROM answer_attempts",
                [],
                |r| r.get(0),
            )
            .unwrap();
        for (idx, (qid, selected)) in items.iter().enumerate() {
            let item_id = next_item_id + idx as i64;
            let ord = (idx + 1) as i64;
            let is_sub = i64::from(status == "submitted");
            tx.execute(
                "INSERT INTO study_session_items (
                    id, session_id, mode, item_ordinal, question_id, question_revision_id,
                    draft_option_ordinal, is_flagged, is_submitted, updated_at_utc
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, 0, ?7, '2026-01-01T00:00:00Z')",
                params![item_id, session_id, mode, ord, qid, selected, is_sub],
            )
            .unwrap();
            if status == "submitted" {
                let is_unanswered = i64::from(selected.is_none());
                let is_correct = i64::from(*selected == Some(1));
                tx.execute(
                    "INSERT INTO answer_attempts (
                        id, session_id, session_item_id, mode, question_id, question_revision_id,
                        selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
                        active_focus_ms, was_flagged, scoring_rule_version,
                        submitted_epoch_ms, submitted_at_utc
                     ) VALUES (
                        ?1, ?2, ?3, ?4, ?5, ?5,
                        ?6, 1, ?7, ?8,
                        1000, 0, 1,
                        2000, '2026-01-01T00:00:00Z'
                     )",
                    params![
                        next_attempt_id + idx as i64,
                        session_id,
                        item_id,
                        mode,
                        qid,
                        selected,
                        is_correct,
                        is_unanswered
                    ],
                )
                .unwrap();
            }
        }
        tx.commit().unwrap();
    }

    fn dump_table(c: &Connection, sql: &str) -> Vec<String> {
        let mut stmt = c.prepare(sql).unwrap();
        let col_count = stmt.column_count();
        stmt.query_map([], |row| {
            let mut cols = Vec::with_capacity(col_count);
            for i in 0..col_count {
                let val = row.get_ref(i)?;
                cols.push(format!("{val:?}"));
            }
            Ok(cols.join("|"))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
    }

    fn snapshot_protected_tables(c: &Connection) -> Vec<Vec<String>> {
        vec![
            dump_table(c, "SELECT * FROM srs_cards ORDER BY card_id"),
            dump_table(c, "SELECT * FROM srs_review_logs ORDER BY id"),
            dump_table(c, "SELECT * FROM answer_attempts ORDER BY id"),
            dump_table(c, "SELECT * FROM question_revisions ORDER BY id"),
            dump_table(c, "SELECT * FROM sync_outbox ORDER BY device_seq"),
            dump_table(c, "SELECT * FROM flashcards ORDER BY id"),
        ]
    }

    #[test]
    fn queue_read_only_requeues_once_and_skips_suspended() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        let mut p = PracticeStore::default();
        let mut ids = vec![];
        for title in ["Một", "Hai"] {
            let card = create_flashcard(
                &mut c,
                serde_json::from_value(
                    serde_json::json!({"front":title,"back":"Đáp án","cardType":"basic"}),
                )
                .unwrap(),
                100,
            )
            .unwrap();
            ids.push(card.id);
        }
        c.execute("UPDATE srs_cards SET lapses=3", []).unwrap();
        let filter = || crate::studio::Filter {
            cards: true,
            ..Default::default()
        };
        assert_eq!(
            crate::studio::report(&mut c, filter(), 200).unwrap().total,
            2
        );
        let plan = p.cram_cards(&c, &ids, None).unwrap();
        let id = p
            .cram_cards(&c, &ids, Some(&plan))
            .unwrap()
            .session
            .unwrap();
        set_flashcard_suspended(&mut c, &ids[1], true, 201).unwrap();
        assert_eq!(
            crate::studio::report(&mut c, filter(), 202).unwrap().total,
            1
        );
        c.pragma_update(None, "query_only", true).unwrap();
        let before = c.total_changes();
        let mut run = |a, t| p.card_action(&c, a, Some(&id), t).unwrap().unwrap();
        assert!(run(Action::Get, 0).back.is_none());
        assert_eq!(run(Action::Reveal, 0).back.as_deref(), Some("Đáp án"));
        assert_eq!(run(Action::Again, 0).skipped, 1);
        run(Action::Reveal, 2);
        let end = run(Action::Again, 2);
        assert!(end.id.is_none());
        assert_eq!(end.turn, 2);
        p.card_action(&c, Action::Close, Some(&id), 3).unwrap();
        assert!(!p.is_open());
        assert_eq!(before, c.total_changes());
    }

    #[test]
    fn ac1_exam_missed_cards_filters_counts_and_exceeds_100_limit() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        seed_exam_questions(&mut c, 4);
        // Q1 wrong (2 valid cards + excluded cards), Q2 blank (1 valid card),
        // Q3 wrong (0 valid cards), Q4 correct (1 valid card -> excluded).
        insert_study_session(
            &mut c,
            "exam-submitted",
            "exam",
            "submitted",
            &[(1, Some(2)), (2, None), (3, Some(3)), (4, Some(1))],
        );

        let c1_basic = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Q1 Basic",
                "back": "Đáp án Q1",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            100,
        )
        .unwrap();
        let c2_cloze = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Q1 Cloze",
                "back": "Giải thích",
                "cardType": "cloze",
                "clozeTemplate": "Liều {{c1::2 mg/kg}}",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            101,
        )
        .unwrap();
        // Deleted card on Q1 -> excluded
        let deleted_card = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Q1 Deleted",
                "back": "x",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            102,
        )
        .unwrap();
        delete_flashcard(&mut c, &deleted_card.id, 103).unwrap();

        // Card in deleted deck on Q1 -> excluded
        let temp_deck = create_deck(&mut c, "Bộ sẽ xóa", None, None, 104).unwrap();
        create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "deckId": temp_deck.id,
                "front": "Q1 Deleted Deck",
                "back": "x",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            105,
        )
        .unwrap();
        c.execute(
            "UPDATE flashcard_decks SET deleted_at_ms = 106 WHERE id = ?1",
            [&temp_deck.id],
        )
        .unwrap();

        // Suspended card on Q1 -> excluded
        let suspended_q1 = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Q1 Suspended",
                "back": "x",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            107,
        )
        .unwrap();
        set_flashcard_suspended(&mut c, &suspended_q1.id, true, 108).unwrap();

        // OSCE card on Q1 -> excluded
        let osce_card = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Q1 OSCE",
                "back": "x",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            109,
        )
        .unwrap();
        c.execute(
            "UPDATE flashcards SET source_ref_json = '{\"osce\":{\"station\":\"S1\"}}' WHERE id = ?1",
            [&osce_card.id],
        )
        .unwrap();

        // Occlusion card on Q1 -> excluded
        create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Q1 Occlusion",
                "back": "x",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1,
                "sourceRef": {"occlusion": {"kind": "image_occlusion"}}
            }))
            .unwrap(),
            110,
        )
        .unwrap();

        // Unlinked card (source_question_id IS NULL, pending source) -> excluded
        let unlinked = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Unlinked pending",
                "back": "x",
                "cardType": "basic",
                "sourceKind": "qbank"
            }))
            .unwrap(),
            111,
        )
        .unwrap();
        c.execute(
            "UPDATE flashcards SET source_ref_json = '{\"_ashPendingSource\":{\"externalId\":\"Q1\"}}' WHERE id = ?1",
            [&unlinked.id],
        )
        .unwrap();

        // Q2 blank: 1 valid card
        let c3_blank = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Q2 Blank",
                "back": "Đáp án Q2",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 2
            }))
            .unwrap(),
            112,
        )
        .unwrap();

        // Q3 wrong: only a suspended card -> 0 eligible cards
        let suspended_q3 = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Q3 Suspended only",
                "back": "x",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 3
            }))
            .unwrap(),
            113,
        )
        .unwrap();
        set_flashcard_suspended(&mut c, &suspended_q3.id, true, 114).unwrap();

        // Q4 correct: 1 valid card -> excluded because answer was correct
        create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Q4 Correct",
                "back": "Đáp án Q4",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 4
            }))
            .unwrap(),
            115,
        )
        .unwrap();

        let mut p = PracticeStore::default();
        c.pragma_update(None, "query_only", true).unwrap();
        let summary: ExamMissedCardsPlan = p
            .cram_exam_missed_cards(&c, "exam-submitted", None, 5_000)
            .unwrap();
        assert_eq!(summary.missed_question_count, 3);
        assert_eq!(summary.covered_question_count, 2);
        assert_eq!(summary.plan.items.len(), 3);
        assert!(summary.plan.session.is_none());
        assert_eq!(summary.plan.added, 0);
        assert_eq!(summary.plan.removed, 0);

        let actual_ids: HashSet<String> = summary
            .plan
            .items
            .iter()
            .map(|(id, _)| id.clone())
            .collect();
        let expected_ids: HashSet<String> =
            [c1_basic.id.clone(), c2_cloze.id.clone(), c3_blank.id.clone()]
                .into_iter()
                .collect();
        assert_eq!(actual_ids, expected_ids);

        // Verify camelCase JSON contract required by AC-1.
        let serialized = serde_json::to_value(&summary).unwrap();
        assert_eq!(serialized["missedQuestionCount"], 3);
        assert_eq!(serialized["coveredQuestionCount"], 2);
        assert_eq!(serialized["plan"]["items"].as_array().unwrap().len(), 3);

        // Hit exact 100-card boundary, then exceed 100 cards to verify no LIMIT 100 truncation.
        c.pragma_update(None, "query_only", false).unwrap();
        for i in 0..97 {
            create_flashcard(
                &mut c,
                serde_json::from_value(json!({
                    "front": format!("Bulk card {i}"),
                    "back": "Bulk back",
                    "cardType": "basic",
                    "sourceKind": "qbank",
                    "sourceQuestionId": 1
                }))
                .unwrap(),
                200 + i,
            )
            .unwrap();
        }
        c.pragma_update(None, "query_only", true).unwrap();
        let exact_100 = p
            .cram_exam_missed_cards(&c, "exam-submitted", None, 5_000)
            .unwrap();
        assert_eq!(exact_100.plan.items.len(), 100);

        c.pragma_update(None, "query_only", false).unwrap();
        for i in 97..105 {
            create_flashcard(
                &mut c,
                serde_json::from_value(json!({
                    "front": format!("Bulk card {i}"),
                    "back": "Bulk back",
                    "cardType": "basic",
                    "sourceKind": "qbank",
                    "sourceQuestionId": 1
                }))
                .unwrap(),
                200 + i,
            )
            .unwrap();
        }
        c.pragma_update(None, "query_only", true).unwrap();
        let large = p
            .cram_exam_missed_cards(&c, "exam-submitted", None, 5_000)
            .unwrap();
        assert_eq!(large.missed_question_count, 3);
        assert_eq!(large.covered_question_count, 2);
        assert_eq!(large.plan.items.len(), 108);
        let unique_ids: HashSet<&str> = large.plan.items.iter().map(|(id, _)| id.as_str()).collect();
        assert_eq!(unique_ids.len(), 108);
    }

    #[test]
    fn ac2_exam_missed_cards_blocks_invalid_sessions_and_active_exams_without_leaks() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        seed_exam_questions(&mut c, 3);
        insert_study_session(
            &mut c,
            "exam-submitted",
            "exam",
            "submitted",
            &[(1, Some(2))],
        );
        insert_study_session(
            &mut c,
            "tutor-submitted",
            "tutor",
            "submitted",
            &[(1, Some(2))],
        );
        insert_study_session(
            &mut c,
            "exam-abandoned",
            "exam",
            "abandoned",
            &[(1, Some(2))],
        );

        let card = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "MAT_TRUOC_BI_MAT",
                "back": "DAP_AN_BI_MAT",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            100,
        )
        .unwrap();

        let assert_no_leak = |err_msg: &str| {
            assert!(!err_msg.contains("MAT_TRUOC_BI_MAT"), "leaked front: {err_msg}");
            assert!(!err_msg.contains("DAP_AN_BI_MAT"), "leaked back: {err_msg}");
            assert!(!err_msg.contains(&card.id), "leaked card id: {err_msg}");
        };

        let mut p = PracticeStore::default();
        let valid_preview = p
            .cram_exam_missed_cards(&c, "exam-submitted", None, 5_000)
            .unwrap();
        assert_eq!(valid_preview.plan.items.len(), 1);

        // Invalid / non-existent / spacing / practice:* / tutor / abandoned sessions must be rejected.
        for bad_id in [
            "",
            "   ",
            "missing-session",
            " exam-submitted ",
            "practice:123",
            "practice:cram:456",
            "PRACTICE:789",
            " practice:spaced ",
            "tutor-submitted",
            "exam-abandoned",
        ] {
            let err_preview = p
                .cram_exam_missed_cards(&c, bad_id, None, 5_000)
                .unwrap_err();
            assert_no_leak(&err_preview);
            let err_open = p
                .cram_exam_missed_cards(&c, bad_id, Some(&valid_preview.plan), 5_000)
                .unwrap_err();
            assert_no_leak(&err_open);
        }

        // Active in-memory Practice Exam (`exam_active == true`) blocks even a submitted official exam.
        let knowledge = KnowledgeIndex::empty();
        let practice_exam_input: CreateStudySessionInput = serde_json::from_value(json!({
            "mode": "exam",
            "timeLimitSeconds": 600,
            "questionLimit": 1
        }))
        .unwrap();
        let practice_exam = p
            .create(&c, practice_exam_input, &knowledge, 5_000)
            .unwrap();
        let err_active_preview = p
            .cram_exam_missed_cards(&c, "exam-submitted", None, 5_100)
            .unwrap_err();
        assert_no_leak(&err_active_preview);
        let err_active_open = p
            .cram_exam_missed_cards(&c, "exam-submitted", Some(&valid_preview.plan), 5_100)
            .unwrap_err();
        assert_no_leak(&err_active_open);
        // Abandon the in-memory practice exam.
        p.apply(
            &c,
            &practice_exam.session.id,
            crate::qbank::session::practice::PracticeAction::Abandon,
            &knowledge,
            5_200,
        )
        .unwrap();
        assert!(!p.is_open());

        // Active persistent official Exam (`exam_open == true`) blocks both itself and submitted exams.
        insert_study_session(
            &mut c,
            "exam-in-progress",
            "exam",
            "in_progress",
            &[(2, Some(2))],
        );
        let err_unsubmitted = p
            .cram_exam_missed_cards(&c, "exam-in-progress", None, 5_300)
            .unwrap_err();
        assert_no_leak(&err_unsubmitted);
        let err_blocked_submitted = p
            .cram_exam_missed_cards(&c, "exam-submitted", None, 5_300)
            .unwrap_err();
        assert_no_leak(&err_blocked_submitted);
        let err_blocked_open = p
            .cram_exam_missed_cards(&c, "exam-submitted", Some(&valid_preview.plan), 5_300)
            .unwrap_err();
        assert_no_leak(&err_blocked_open);
        assert!(!p.is_open());
    }

    #[test]
    fn ac3_exam_missed_cards_detects_drift_empty_and_refuses_overwrite_open_store() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        seed_exam_questions(&mut c, 3);
        insert_study_session(
            &mut c,
            "exam-submitted",
            "exam",
            "submitted",
            &[(1, Some(2)), (2, None)],
        );
        insert_study_session(
            &mut c,
            "exam-all-correct",
            "exam",
            "submitted",
            &[(3, Some(1))],
        );

        let card1 = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Thẻ 1",
                "back": "Đáp án 1",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            100,
        )
        .unwrap();
        let other_card = create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Thẻ riêng",
                "back": "Đáp án riêng",
                "cardType": "basic"
            }))
            .unwrap(),
            101,
        )
        .unwrap();

        let mut p = PracticeStore::default();

        // Empty plan cannot be opened.
        let empty_preview = p
            .cram_exam_missed_cards(&c, "exam-all-correct", None, 5_000)
            .unwrap();
        assert_eq!(empty_preview.missed_question_count, 0);
        assert_eq!(empty_preview.covered_question_count, 0);
        assert!(empty_preview.plan.items.is_empty());
        assert!(
            p.cram_exam_missed_cards(&c, "exam-all-correct", Some(&empty_preview.plan), 5_000)
                .is_err()
        );
        assert!(!p.is_open());

        // Drift 1: card updated_ms changes between preview and open.
        let preview1 = p
            .cram_exam_missed_cards(&c, "exam-submitted", None, 5_000)
            .unwrap();
        assert_eq!(preview1.plan.items.len(), 1);
        update_flashcard(
            &mut c,
            &card1.id,
            serde_json::from_value(json!({
                "front": "Thẻ 1 sửa",
                "back": "Đáp án 1 sửa",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            5_100,
        )
        .unwrap();
        assert!(
            p.cram_exam_missed_cards(&c, "exam-submitted", Some(&preview1.plan), 5_200)
                .is_err()
        );
        assert!(!p.is_open());

        // Drift 2: card list changes (new card added for missed Q2).
        let preview2 = p
            .cram_exam_missed_cards(&c, "exam-submitted", None, 5_200)
            .unwrap();
        create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Thẻ 2 mới",
                "back": "Đáp án 2",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 2
            }))
            .unwrap(),
            5_250,
        )
        .unwrap();
        assert!(
            p.cram_exam_missed_cards(&c, "exam-submitted", Some(&preview2.plan), 5_300)
                .is_err()
        );
        assert!(!p.is_open());

        // Open guard 1: existing CardCram must NOT be overwritten.
        let fresh = p
            .cram_exam_missed_cards(&c, "exam-submitted", None, 5_300)
            .unwrap();
        assert_eq!(fresh.plan.items.len(), 2);
        let existing_plan = p
            .cram_cards(&c, std::slice::from_ref(&other_card.id), None)
            .unwrap();
        let existing_session = p
            .cram_cards(
                &c,
                std::slice::from_ref(&other_card.id),
                Some(&existing_plan),
            )
            .unwrap()
            .session
            .unwrap();
        assert!(
            p.cram_exam_missed_cards(&c, "exam-submitted", Some(&fresh.plan), 5_400)
                .is_err()
        );
        let still_existing = p
            .card_action(&c, Action::Get, Some(&existing_session), 0)
            .unwrap()
            .unwrap();
        assert_eq!(still_existing.session, existing_session);
        assert_eq!(still_existing.id.as_deref(), Some(other_card.id.as_str()));
        p.card_action(&c, Action::Close, Some(&existing_session), 0)
            .unwrap();

        // Open guard 2: existing Practice Tutor session must NOT be overwritten.
        let knowledge = KnowledgeIndex::empty();
        let tutor_input: CreateStudySessionInput = serde_json::from_value(json!({
            "mode": "tutor",
            "questionLimit": 1
        }))
        .unwrap();
        let tutor = p.create(&c, tutor_input, &knowledge, 5_500).unwrap();
        assert!(
            p.cram_exam_missed_cards(&c, "exam-submitted", Some(&fresh.plan), 5_600)
                .is_err()
        );
        assert_eq!(
            p.get(&c, &knowledge, 5_600)
                .unwrap()
                .unwrap()
                .session
                .id,
            tutor.session.id
        );
        assert!(p.card_action(&c, Action::Get, None, 0).unwrap().is_none());
        p.apply(
            &c,
            &tutor.session.id,
            crate::qbank::session::practice::PracticeAction::Abandon,
            &knowledge,
            5_700,
        )
        .unwrap();

        // Valid open: starts CardCram in RAM with session ID.
        let opened = p
            .cram_exam_missed_cards(&c, "exam-submitted", Some(&fresh.plan), 5_800)
            .unwrap();
        let cram_session = opened.plan.session.expect("expected opened CardCram session");
        assert!(p.is_open());
        let first_view = p
            .card_action(&c, Action::Get, Some(&cram_session), 0)
            .unwrap()
            .unwrap();
        assert_eq!(first_view.session, cram_session);
        assert_eq!(first_view.total, 2);
        assert!(first_view.back.is_none());
    }

    #[test]
    fn ac4_exam_missed_cards_full_lifecycle_is_zero_write_under_query_only() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        seed_exam_questions(&mut c, 2);
        insert_study_session(
            &mut c,
            "exam-zero-write",
            "exam",
            "submitted",
            &[(1, Some(2)), (2, None)],
        );
        create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Basic Q1",
                "back": "Basic Answer",
                "cardType": "basic",
                "sourceKind": "qbank",
                "sourceQuestionId": 1
            }))
            .unwrap(),
            100,
        )
        .unwrap();
        create_flashcard(
            &mut c,
            serde_json::from_value(json!({
                "front": "Cloze Q2",
                "back": "Cloze Note",
                "cardType": "cloze",
                "clozeTemplate": "MAC của sevoflurane là {{c1::2,0%}}",
                "sourceKind": "qbank",
                "sourceQuestionId": 2
            }))
            .unwrap(),
            101,
        )
        .unwrap();

        let before_tables = snapshot_protected_tables(&c);
        c.pragma_update(None, "query_only", true).unwrap();
        let before_changes = c.total_changes();

        let mut p = PracticeStore::default();
        // Preview
        let preview = p
            .cram_exam_missed_cards(&c, "exam-zero-write", None, 5_000)
            .unwrap();
        assert_eq!(preview.missed_question_count, 2);
        assert_eq!(preview.covered_question_count, 2);
        assert_eq!(preview.plan.items.len(), 2);

        // Open
        let opened = p
            .cram_exam_missed_cards(&c, "exam-zero-write", Some(&preview.plan), 5_001)
            .unwrap();
        let sid = opened.plan.session.unwrap();

        // Card 1: Get -> Reveal -> Again (requeued once)
        let v0 = p.card_action(&c, Action::Get, Some(&sid), 0).unwrap().unwrap();
        assert!(v0.back.is_none());
        assert!(!v0.occlusion);
        let v0_rev = p
            .card_action(&c, Action::Reveal, Some(&sid), 0)
            .unwrap()
            .unwrap();
        assert_eq!(v0_rev.back.as_deref(), Some("Basic Answer"));
        let v1 = p
            .card_action(&c, Action::Again, Some(&sid), 0)
            .unwrap()
            .unwrap();
        assert_eq!(v1.turn, 1);

        // Card 2 (Cloze): Reveal -> Known
        let v1_rev = p
            .card_action(&c, Action::Reveal, Some(&sid), 1)
            .unwrap()
            .unwrap();
        assert_eq!(v1_rev.back.as_deref(), Some("MAC của sevoflurane là 2,0%"));
        let v2 = p
            .card_action(&c, Action::Known, Some(&sid), 1)
            .unwrap()
            .unwrap();
        assert_eq!(v2.turn, 2);

        // Requeued Card 1: Reveal -> Known -> done
        p.card_action(&c, Action::Reveal, Some(&sid), 2)
            .unwrap()
            .unwrap();
        let done = p
            .card_action(&c, Action::Known, Some(&sid), 2)
            .unwrap()
            .unwrap();
        assert!(done.id.is_none());
        assert_eq!(done.turn, 3);

        // Close
        assert!(
            p.card_action(&c, Action::Close, Some(&sid), 3)
                .unwrap()
                .is_none()
        );
        assert!(!p.is_open());

        assert_eq!(c.total_changes(), before_changes);
        assert_eq!(snapshot_protected_tables(&c), before_tables);
    }

    fn insert_flashcard_with_exact_id(
        c: &mut Connection,
        deck_id: &str,
        id: &str,
        front: &str,
        back: &str,
        source_question_id: i64,
        updated_ms: i64,
    ) {
        c.execute(
            "INSERT INTO flashcards (
                id, deck_id, card_type, front, back, cloze_template, extra_note,
                image_refs_json, source_kind, source_ref_json, source_question_id,
                source_highlight_id, created_ms, updated_ms, deleted_at_ms
             ) VALUES (
                ?1, ?2, 'basic', ?3, ?4, NULL, NULL,
                '[]', 'qbank', '{}', ?5,
                NULL, ?6, ?6, NULL
             )",
            params![id, deck_id, front, back, source_question_id, updated_ms],
        )
        .unwrap();
    }

    #[test]
    fn regression_exact_card_id_same_updated_ms_does_not_leak_correct_card() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        seed_exam_questions(&mut c, 3);
        // Q1 wrong, Q2 correct, Q3 blank -> missed = 2 (Q1, Q3)
        insert_study_session(
            &mut c,
            "exam-exact-id-same",
            "exam",
            "submitted",
            &[(1, Some(2)), (2, Some(1)), (3, None)],
        );
        let default_deck = crate::flashcards::ensure_default_deck(&c, 1).unwrap();

        // Card in a soft-deleted deck on Q1 must stay excluded even with spacing ID.
        let deleted_deck = create_deck(&mut c, "Bộ xóa mềm", None, None, 10).unwrap();
        insert_flashcard_with_exact_id(
            &mut c,
            &deleted_deck.id,
            " del ",
            "DELETED_DECK_FRONT",
            "DELETED_DECK_BACK",
            1,
            100,
        );
        c.execute(
            "UPDATE flashcard_decks SET deleted_at_ms = 11 WHERE id = ?1",
            [&deleted_deck.id],
        )
        .unwrap();

        // Mirror sync rows: Q2 (correct) has ID "a", Q1 (missed) has ID " a ",
        // and Q3 (blank) has control ID "b". All share updated_ms = 100.
        insert_flashcard_with_exact_id(
            &mut c,
            &default_deck.id,
            "a",
            "Q2_CORRECT_FRONT",
            "Q2_CORRECT_BACK",
            2,
            100,
        );
        crate::srs::ensure_flashcard_srs_card(&c, "a", 100).unwrap();
        insert_flashcard_with_exact_id(
            &mut c,
            &default_deck.id,
            " a ",
            "Q1_MISSED_SPACED_FRONT",
            "Q1_MISSED_SPACED_BACK",
            1,
            100,
        );
        insert_flashcard_with_exact_id(
            &mut c,
            &default_deck.id,
            "b",
            "Q3_BLANK_CONTROL_FRONT",
            "Q3_BLANK_CONTROL_BACK",
            3,
            100,
        );
        crate::srs::ensure_flashcard_srs_card(&c, "b", 100).unwrap();

        let before_tables = snapshot_protected_tables(&c);
        c.pragma_update(None, "query_only", true).unwrap();
        let before_changes = c.total_changes();

        let mut p = PracticeStore::default();
        let preview_same = p
            .cram_exam_missed_cards(&c, "exam-exact-id-same", None, 5_000)
            .unwrap();
        assert_eq!(preview_same.missed_question_count, 2);
        assert_eq!(preview_same.covered_question_count, 2);
        assert_eq!(
            preview_same.plan.items,
            vec![(" a ".to_string(), 100), ("b".to_string(), 100)]
        );

        let opened_same = p
            .cram_exam_missed_cards(&c, "exam-exact-id-same", Some(&preview_same.plan), 5_001)
            .unwrap();
        let sid_same = opened_same.plan.session.unwrap();

        let first = p
            .card_action(&c, Action::Get, Some(&sid_same), 0)
            .unwrap()
            .unwrap();
        assert_eq!(first.id.as_deref(), Some(" a "));
        assert_eq!(first.skipped, 0);
        assert_eq!(first.front, "Q1_MISSED_SPACED_FRONT");
        assert!(first.back.is_none());

        let first_revealed = p
            .card_action(&c, Action::Reveal, Some(&sid_same), 0)
            .unwrap()
            .unwrap();
        assert_eq!(first_revealed.id.as_deref(), Some(" a "));
        assert_eq!(first_revealed.back.as_deref(), Some("Q1_MISSED_SPACED_BACK"));

        // Again requeues " a " once, then control card "b" loads cleanly.
        let second = p
            .card_action(&c, Action::Again, Some(&sid_same), 0)
            .unwrap()
            .unwrap();
        assert_eq!(second.id.as_deref(), Some("b"));
        assert_eq!(second.front, "Q3_BLANK_CONTROL_FRONT");
        assert_eq!(second.skipped, 0);

        p.card_action(&c, Action::Reveal, Some(&sid_same), 1)
            .unwrap()
            .unwrap();
        let requeued = p
            .card_action(&c, Action::Known, Some(&sid_same), 1)
            .unwrap()
            .unwrap();
        assert_eq!(requeued.id.as_deref(), Some(" a "));
        assert_eq!(requeued.front, "Q1_MISSED_SPACED_FRONT");

        let requeued_rev = p
            .card_action(&c, Action::Reveal, Some(&sid_same), 2)
            .unwrap()
            .unwrap();
        assert_eq!(requeued_rev.back.as_deref(), Some("Q1_MISSED_SPACED_BACK"));

        let done = p
            .card_action(&c, Action::Known, Some(&sid_same), 2)
            .unwrap()
            .unwrap();
        assert!(done.id.is_none());
        assert_eq!(done.skipped, 0);
        assert_eq!(done.turn, 3);
        p.card_action(&c, Action::Close, Some(&sid_same), 3)
            .unwrap();
        assert!(!p.is_open());

        assert_eq!(c.total_changes(), before_changes);
        assert_eq!(snapshot_protected_tables(&c), before_tables);
    }

    #[test]
    fn regression_exact_card_id_different_updated_ms_does_not_skip_and_enforces_drift() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        seed_exam_questions(&mut c, 3);
        // Q1 wrong, Q2 correct, Q3 blank -> missed = 2 (Q1, Q3)
        insert_study_session(
            &mut c,
            "exam-exact-id-diff",
            "exam",
            "submitted",
            &[(1, Some(2)), (2, Some(1)), (3, None)],
        );
        let default_deck = crate::flashcards::ensure_default_deck(&c, 1).unwrap();

        // Q2 (correct) has ID "a" (updated_ms = 100); Q1 (missed) has ID " a " (updated_ms = 101);
        // Q3 (blank) has control ID "b" (updated_ms = 100).
        insert_flashcard_with_exact_id(
            &mut c,
            &default_deck.id,
            "a",
            "Q2_CORRECT_FRONT",
            "Q2_CORRECT_BACK",
            2,
            100,
        );
        crate::srs::ensure_flashcard_srs_card(&c, "a", 100).unwrap();
        insert_flashcard_with_exact_id(
            &mut c,
            &default_deck.id,
            " a ",
            "Q1_MISSED_SPACED_FRONT",
            "Q1_MISSED_SPACED_BACK",
            1,
            101,
        );
        insert_flashcard_with_exact_id(
            &mut c,
            &default_deck.id,
            "b",
            "Q3_BLANK_CONTROL_FRONT",
            "Q3_BLANK_CONTROL_BACK",
            3,
            100,
        );
        crate::srs::ensure_flashcard_srs_card(&c, "b", 100).unwrap();

        let before_tables_diff = snapshot_protected_tables(&c);
        c.pragma_update(None, "query_only", true).unwrap();
        let before_changes_diff = c.total_changes();

        let mut p = PracticeStore::default();
        // Stale plan with outdated updated_ms=100 for " a " must fail drift check.
        let stale_plan = Plan {
            items: vec![(" a ".to_string(), 100), ("b".to_string(), 100)],
            added: 0,
            removed: 0,
            session: None,
        };
        assert!(
            p.cram_exam_missed_cards(&c, "exam-exact-id-diff", Some(&stale_plan), 5_100)
                .is_err()
        );
        assert!(!p.is_open());

        let preview_diff = p
            .cram_exam_missed_cards(&c, "exam-exact-id-diff", None, 5_101)
            .unwrap();
        assert_eq!(preview_diff.missed_question_count, 2);
        assert_eq!(preview_diff.covered_question_count, 2);
        assert_eq!(
            preview_diff.plan.items,
            vec![(" a ".to_string(), 101), ("b".to_string(), 100)]
        );
        let opened_diff = p
            .cram_exam_missed_cards(&c, "exam-exact-id-diff", Some(&preview_diff.plan), 5_102)
            .unwrap();
        let sid_diff = opened_diff.plan.session.unwrap();

        let view_diff = p
            .card_action(&c, Action::Get, Some(&sid_diff), 0)
            .unwrap()
            .unwrap();
        assert_eq!(view_diff.id.as_deref(), Some(" a "));
        assert_eq!(view_diff.version, 101);
        assert_eq!(view_diff.skipped, 0);
        assert_eq!(view_diff.front, "Q1_MISSED_SPACED_FRONT");

        let view_diff_rev = p
            .card_action(&c, Action::Reveal, Some(&sid_diff), 0)
            .unwrap()
            .unwrap();
        assert_eq!(view_diff_rev.back.as_deref(), Some("Q1_MISSED_SPACED_BACK"));

        assert_eq!(c.total_changes(), before_changes_diff);
        assert_eq!(snapshot_protected_tables(&c), before_tables_diff);

        // Mutating or suspending Q2's "a" must not affect or skip Q1's " a ".
        c.pragma_update(None, "query_only", false).unwrap();
        c.execute(
            "UPDATE flashcards SET updated_ms = 500 WHERE id = 'a'",
            [],
        )
        .unwrap();
        set_flashcard_suspended(&mut c, "a", true, 501).unwrap();
        c.pragma_update(None, "query_only", true).unwrap();

        let still_spaced = p
            .card_action(&c, Action::Get, Some(&sid_diff), 0)
            .unwrap()
            .unwrap();
        assert_eq!(still_spaced.id.as_deref(), Some(" a "));
        assert_eq!(still_spaced.skipped, 0);
        assert_eq!(still_spaced.front, "Q1_MISSED_SPACED_FRONT");

        // Mutating " a " itself after open must skip " a " and advance to "b".
        c.pragma_update(None, "query_only", false).unwrap();
        c.execute(
            "UPDATE flashcards SET updated_ms = 600 WHERE id = ' a '",
            [],
        )
        .unwrap();
        c.pragma_update(None, "query_only", true).unwrap();

        let skipped_to_b = p
            .card_action(&c, Action::Get, Some(&sid_diff), 0)
            .unwrap()
            .unwrap();
        assert_eq!(skipped_to_b.id.as_deref(), Some("b"));
        assert_eq!(skipped_to_b.skipped, 1);
        assert_eq!(skipped_to_b.front, "Q3_BLANK_CONTROL_FRONT");

        p.card_action(&c, Action::Close, Some(&sid_diff), 1)
            .unwrap();
        assert!(!p.is_open());
    }

    #[test]
    fn card_action_exposes_active_question_and_live_highlight_sources_only() {
        let mut c = crate::db::open_in_memory_database().unwrap();
        let hex = "0".repeat(64);
        let t0 = 1_750_000_000_000i64;
        seed_exam_questions(&mut c, 2);
        c.execute(
            "UPDATE question_heads SET availability = 'archived' WHERE question_id = 2",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO library_books (
                id, title, authors, citation_aliases_json, page_label_offset,
                file_rel_path, file_sha256, page_count, created_ms, updated_ms
             ) VALUES ('book-1', 'Miller Anesthesia', 'Miller', '[]', 0, 'library/books/book-1.pdf', ?1, 200, ?2, ?2)",
            params![&hex, t0],
        )
        .unwrap();
        for (hid, page_idx) in [("hl-live", 7i64), ("hl-deleted", 9i64)] {
            c.execute(
                "INSERT INTO library_highlights (
                    id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
                    term_tags_json, created_ms, updated_ms, deleted_at_ms
                 ) VALUES (?1, 'book-1', ?2, '[]', 'teal', 'Quote', '', '[]', ?3, ?3, NULL)",
                params![hid, page_idx, t0],
            )
            .unwrap();
        }

        let make = |conn: &mut Connection, payload: serde_json::Value| {
            create_flashcard(conn, serde_json::from_value(payload).unwrap(), t0 + 10)
                .unwrap()
                .id
        };
        let ids = vec![
            make(
                &mut c,
                json!({"front":"Active Q","back":"A","cardType":"basic","sourceKind":"qbank","sourceQuestionId":1}),
            ),
            make(
                &mut c,
                json!({"front":"Archived Q","back":"B","cardType":"basic","sourceKind":"qbank","sourceQuestionId":2}),
            ),
            make(
                &mut c,
                json!({"front":"Live HL","back":"C","cardType":"basic","sourceKind":"libraryHighlight","sourceHighlightId":"hl-live"}),
            ),
            make(
                &mut c,
                json!({"front":"Deleted HL","back":"D","cardType":"basic","sourceKind":"libraryHighlight","sourceHighlightId":"hl-deleted"}),
            ),
            make(
                &mut c,
                json!({"front":"Manual","back":"E","cardType":"basic"}),
            ),
        ];
        c.execute(
            "UPDATE library_highlights SET deleted_at_ms = ?1 WHERE id = 'hl-deleted'",
            [t0 + 20],
        )
        .unwrap();

        let mut p = PracticeStore::default();
        let plan = p.cram_cards(&c, &ids, None).unwrap();
        let session = p.cram_cards(&c, &ids, Some(&plan)).unwrap().session.unwrap();
        c.pragma_update(None, "query_only", true).unwrap();
        let before = c.total_changes();

        let v0 = p.card_action(&c, Action::Get, Some(&session), 0).unwrap().unwrap();
        assert_eq!(v0.source_question_id, Some(1));
        assert_eq!(v0.book_id, None);
        assert_eq!(before, c.total_changes());

        // Archiving question 1 mid-session inside the open session `p` must hide source_question_id immediately.
        c.pragma_update(None, "query_only", false).unwrap();
        c.execute(
            "UPDATE question_heads SET availability = 'archived' WHERE question_id = 1",
            [],
        )
        .unwrap();
        c.pragma_update(None, "query_only", true).unwrap();
        let before_after_archive = c.total_changes();
        let v0_archived = p.card_action(&c, Action::Get, Some(&session), 0).unwrap().unwrap();
        assert_eq!(v0_archived.source_question_id, None);
        assert_eq!(v0_archived.book_id, None);

        p.card_action(&c, Action::Reveal, Some(&session), 0).unwrap();
        let v1 = p.card_action(&c, Action::Known, Some(&session), 0).unwrap().unwrap();
        assert_eq!(v1.source_question_id, None);
        assert_eq!(v1.book_id, None);
        p.card_action(&c, Action::Reveal, Some(&session), 1).unwrap();
        let v2 = p.card_action(&c, Action::Known, Some(&session), 1).unwrap().unwrap();
        assert_eq!(v2.source_highlight_id.as_deref(), Some("hl-live"));
        assert_eq!(v2.book_id.as_deref(), Some("book-1"));
        assert_eq!(v2.book_title.as_deref(), Some("Miller Anesthesia"));
        assert_eq!(v2.page_index, Some(7));
        p.card_action(&c, Action::Reveal, Some(&session), 2).unwrap();
        let v3 = p.card_action(&c, Action::Known, Some(&session), 2).unwrap().unwrap();
        assert_eq!(v3.source_highlight_id.as_deref(), Some("hl-deleted"));
        assert_eq!(v3.book_id, None);
        assert_eq!(v3.book_title, None);
        assert_eq!(v3.page_index, None);
        p.card_action(&c, Action::Reveal, Some(&session), 3).unwrap();
        let v4 = p.card_action(&c, Action::Known, Some(&session), 3).unwrap().unwrap();
        let v4_json = serde_json::to_value(&v4).unwrap();
        for key in [
            "sourceQuestionId",
            "sourceHighlightId",
            "bookId",
            "bookTitle",
            "pageIndex",
        ] {
            assert!(
                v4_json.get(key).is_none(),
                "expected {key} to be omitted when None"
            );
        }
        assert_eq!(before_after_archive, c.total_changes());
    }
}
