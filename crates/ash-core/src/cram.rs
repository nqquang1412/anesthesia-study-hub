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
}
