use crate::{
    flashcards::{cloze::derive_cloze_revealed_text, get_flashcard},
    qbank::session::practice::PracticeStore,
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::{HashSet, VecDeque};
use uuid::Uuid;

#[derive(Deserialize, Serialize, PartialEq, Debug)]
pub struct Plan {
    pub items: Vec<(String, i64)>,
    pub added: usize,
    pub removed: usize,
    pub session: Option<String>,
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
pub fn exam_open(c: &Connection) -> rusqlite::Result<bool> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM study_sessions WHERE mode='exam' AND status='in_progress')",
        [],
        |r| r.get(0),
    )
}
fn active_question_id(c: &Connection, question_id: Option<i64>) -> Reply<Option<i64>> {
    let Some(qid) = question_id.filter(|&id| id > 0) else {
        return Ok(None);
    };
    let active: bool = c
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM question_heads WHERE question_id = ?1 AND availability = 'active')",
            [qid],
            |r| r.get(0),
        )
        .map_err(err)?;
    Ok(active.then_some(qid))
}
impl PracticeStore {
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
        Ok(plan)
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
            let card = get_flashcard(c, &id)
                .map_err(err)?
                .filter(|card| !card.is_suspended && card.updated_ms == version);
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
            view.id = Some(id);
            view.version = version;
            view.front = card.front;
            view.occlusion = card.source_ref.get("occlusion").is_some();
            view.source_question_id = active_question_id(c, card.source_question_id)?;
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
    use crate::flashcards::{create_flashcard, set_flashcard_suspended};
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
    fn card_action_exposes_active_question_and_live_highlight_sources_only() {
        use rusqlite::params;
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
            for (hid, page_idx) in [("hl-live", 7i64), ("hl-deleted", 9i64)] {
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

        let make = |conn: &mut Connection, payload: serde_json::Value| {
            create_flashcard(conn, serde_json::from_value(payload).unwrap(), t0 + 10)
                .unwrap()
                .id
        };
        let ids = vec![
            make(
                &mut c,
                serde_json::json!({"front":"Active Q","back":"A","cardType":"basic","sourceKind":"qbank","sourceQuestionId":1}),
            ),
            make(
                &mut c,
                serde_json::json!({"front":"Archived Q","back":"B","cardType":"basic","sourceKind":"qbank","sourceQuestionId":2}),
            ),
            make(
                &mut c,
                serde_json::json!({"front":"Live HL","back":"C","cardType":"basic","sourceKind":"libraryHighlight","sourceHighlightId":"hl-live"}),
            ),
            make(
                &mut c,
                serde_json::json!({"front":"Deleted HL","back":"D","cardType":"basic","sourceKind":"libraryHighlight","sourceHighlightId":"hl-deleted"}),
            ),
            make(
                &mut c,
                serde_json::json!({"front":"Manual","back":"E","cardType":"basic"}),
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
        assert_eq!(before, c.total_changes());

        // Archiving the question after cram started must immediately suppress source_question_id.
        c.pragma_update(None, "query_only", false).unwrap();
        c.execute(
            "UPDATE question_heads SET availability = 'archived' WHERE question_id = 1",
            [],
        )
        .unwrap();
        let mut p2 = PracticeStore::default();
        let plan2 = p2.cram_cards(&c, &ids[..1], None).unwrap();
        let session2 = p2.cram_cards(&c, &ids[..1], Some(&plan2)).unwrap().session.unwrap();
        let archived_after = p2.card_action(&c, Action::Get, Some(&session2), 0).unwrap().unwrap();
        assert_eq!(archived_after.source_question_id, None);
    }
}
