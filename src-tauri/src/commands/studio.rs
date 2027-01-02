use crate::runtime::state::AppState;
use ash_core::{
    db::Connection,
    qbank::session::practice::PracticeStore,
    studio::{Filter, Page, report},
};
use tauri::State;
type Reply<T> = Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
pub(crate) fn allowed(conn: &mut Connection, p: &mut PracticeStore, now: i64) -> Reply<()> {
    if p.exam_active(conn, now).map_err(err)? || ash_core::studio::exam_open(conn).map_err(err)? {
        return Err("Hãy kết thúc bài thi trước.".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn studio_report(state: State<'_, AppState>, filter: Filter) -> Reply<Page> {
    let db = state.db_manager.clone();
    tokio::task::spawn_blocking(move || {
        db.with_practice(|c, p| {
            let now = super::current_epoch_ms()?;
            allowed(c, p, now)?;
            report(c, filter, now).map_err(err)
        })
    })
    .await
    .map_err(err)?
}

use ash_core::studio::{Action, CardView, ExamMissedCardsPlan, Plan};
#[tauri::command]
pub async fn studio_cram(
    state: State<'_, AppState>,
    cards: bool,
    ids: Vec<String>,
    filter: Filter,
    mut expected: Option<Plan>,
) -> Reply<Plan> {
    let db = state.db_manager.clone();
    let index = state.knowledge_index.clone();
    tokio::task::spawn_blocking(move || {
        let knowledge = index.read().unwrap_or_else(|e| e.into_inner());
        db.with_practice(|c, p| {
            let now = super::current_epoch_ms()?;
            allowed(c, p, now)?;
            if filter.cards != cards {
                return Err("Bộ lọc không khớp loại nội dung.".into());
            }
            let eligible = ash_core::studio::eligible_ids(c, filter, now).map_err(err)?;
            let mut ids = ids;
            let count = ids.len();
            ids.retain(|k| eligible.contains(k));
            let excluded = count - ids.len();
            if let Some(plan) = expected.as_mut() {
                plan.removed = plan
                    .removed
                    .checked_sub(excluded)
                    .ok_or("Danh sách đã thay đổi. Hãy chọn lại.")?;
            }
            let mut plan = if cards {
                p.cram_cards(c, &ids, expected.as_ref())?
            } else {
                p.cram_questions(c, &ids, expected.as_ref(), &knowledge, now)
                    .map_err(err)?
            };
            plan.removed += excluded;
            Ok(plan)
        })
    })
    .await
    .map_err(err)?
}
pub(crate) fn exam_missed_cards_cram_blocking(
    conn: &mut Connection,
    practice: &mut PracticeStore,
    session_id: &str,
    expected: Option<&Plan>,
    now: i64,
) -> Reply<ExamMissedCardsPlan> {
    allowed(conn, practice, now)?;
    practice.cram_exam_missed_cards(conn, session_id, expected, now)
}

#[tauri::command]
pub async fn studio_exam_missed_cards_cram(
    state: State<'_, AppState>,
    session_id: String,
    expected: Option<Plan>,
) -> Reply<ExamMissedCardsPlan> {
    let db = state.db_manager.clone();
    tokio::task::spawn_blocking(move || {
        db.with_practice(|c, p| {
            let now = super::current_epoch_ms()?;
            exam_missed_cards_cram_blocking(c, p, &session_id, expected.as_ref(), now)
        })
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn studio_card_action(
    state: State<'_, AppState>,
    action: Action,
    session: Option<String>,
    turn: usize,
) -> Reply<Option<CardView>> {
    let db = state.db_manager.clone();
    tokio::task::spawn_blocking(move || {
        db.with_practice(|c, p| {
            allowed(c, p, super::current_epoch_ms()?)?;
            p.card_action(c, action, session.as_deref(), turn)
        })
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn studio_exam(
    state: State<'_, AppState>,
    session: String,
    item: Option<i64>,
    tag: Option<String>,
) -> Reply<ash_core::insights::ExamReport> {
    let db = state.db_manager.clone();
    tokio::task::spawn_blocking(move || {
        db.with_practice(|c, p| {
            let now = super::current_epoch_ms()?;
            allowed(c, p, now)?;
            let tx = c.transaction().map_err(err)?;
            if let Some(id) = item
                && ash_core::insights::tag_error(&tx, &session, id, tag.as_deref(), now)
                    .map_err(err)?
                    != 1
            {
                return Err("Chỉ gắn nhãn cho câu sai trong bài đã nộp.".into());
            }
            let report = ash_core::insights::exam_report(&tx, &session).map_err(err)?;
            tx.commit().map_err(err)?;
            Ok(report)
        })
    })
    .await
    .map_err(err)?
}

use ash_core::{
    flashcards::{
        get_flashcard,
        occlusion::{self, Group},
    },
    library::TileRegion,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::sync::atomic::Ordering;
fn data_url(bytes: Vec<u8>) -> String {
    format!("data:image/png;base64,{}", STANDARD.encode(bytes))
}

#[tauri::command]
pub async fn studio_image(
    state: State<'_, AppState>,
    id: String,
    version: i64,
    reveal: bool,
    cram: bool,
) -> Reply<serde_json::Value> {
    let db = state.db_manager.clone();
    let layout = state.storage_layout.clone();
    let epoch = db.image_epoch.load(Ordering::Acquire);
    let request = db.image_request.fetch_add(1, Ordering::AcqRel) + 1;
    tokio::task::spawn_blocking(move || {
        let card = db.with_practice(|c, p| {
            allowed(c, p, super::current_epoch_ms()?)?;
            get_flashcard(c, &id)
                .map_err(err)?
                .filter(|r| r.updated_ms == version && !r.is_suspended)
                .ok_or_else(|| "Thẻ đã thay đổi.".into())
        })?;
        let png = data_url(occlusion::face(&layout, &card, reveal).map_err(err)?);
        db.with_practice(|c, p| {
            allowed(c, p, super::current_epoch_ms()?)?;
            if request != db.image_request.load(Ordering::Acquire)
                || epoch != db.image_epoch.load(Ordering::Acquire)
                || get_flashcard(c, &id).map_err(err)?.as_ref() != Some(&card)
            {
                return Err("stale".into());
            }
            if !cram {
                *db.revealed_card.lock().map_err(|_| "image lock")? =
                    reveal.then_some((id, version));
            }
            if reveal {
                Ok(serde_json::json!({"png":png,"answer":card.back,"pearl":card.extra_note}))
            } else {
                Ok(serde_json::json!({"png":png}))
            }
        })
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn studio_edit_image(state: State<'_, AppState>, id: String) -> Reply<(Group, String)> {
    let db = state.db_manager.clone();
    let layout = state.storage_layout.clone();
    tokio::task::spawn_blocking(move || {
        db.with_practice(|c, p| {
            allowed(c, p, super::current_epoch_ms()?)?;
            let (group, png) = occlusion::edit_group(c, &layout, &id).map_err(err)?;
            Ok((group, data_url(png)))
        })
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn studio_save_image(
    state: State<'_, AppState>,
    group: Group,
    scale: u32,
) -> Reply<usize> {
    let db = state.db_manager.clone();
    let layout = state.storage_layout.clone();
    let engine = state.pdf_engine.clone();
    let knowledge = state.knowledge_index.clone();
    let lock = state.knowledge_refresh_lock.clone();
    let epoch = db.image_epoch.load(Ordering::Acquire);
    tokio::task::spawn_blocking(move||{
  let check=|c:&mut Connection,p:&mut PracticeStore|->Reply<()>{
    allowed(c,p,super::current_epoch_ms()?)?;
    if epoch!=db.image_epoch.load(Ordering::Acquire){return Err("stale".into())}
    if group.expected.is_empty()&&!c.query_row("SELECT EXISTS(SELECT 1 FROM library_books WHERE id=?1 AND file_sha256=?2 AND page_count>?3)",
      (group.source.book.to_string(),&group.source.file_sha,group.source.page),|r|r.get::<_,bool>(0)).map_err(err)?{return Err("Giáo trình đã thay đổi.".into())}
    Ok(())
  };
  db.with_practice(check)?;
  let png=if group.expected.is_empty(){
   let tile=TileRegion::Crop(group.source.crop.edges(1_000_000,1_000_000).map_err(err)?);
   Some(engine.render_page_tile_png(group.source.book,group.source.page,scale,tile).map_err(err)?)
  }else{None};
  let count=db.with_practice(|c,p|{
     check(c,p)?;
     occlusion::save(c,&layout,group.clone(),png.as_deref(),super::current_epoch_ms()?).map_err(err)
  })?;
  super::knowledge::refresh_knowledge_index(&db,&knowledge,&lock)?;
  Ok(count)
 }).await.map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::state::DbManager;
    use ash_core::flashcards::create_flashcard;
    use ash_core::knowledge::KnowledgeIndex;
    use ash_core::qbank::CreateStudySessionInput;
    use ash_storage::resolve_windows_data_root;
    use serde_json::json;

    #[test]
    fn ipc_studio_exam_missed_cards_cram_guards_and_opens_cram() {
        let dir = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(dir.path()).unwrap();
        let db = DbManager::open(
            &layout.db_dir.join("anesthesia.sqlite"),
            &layout.backups_dir,
        )
        .unwrap();

        let hex = "0".repeat(64);
        db.with_practice(|c, _| {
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
                "INSERT INTO questions (id, source_id, external_id) VALUES (1, 1, 'Q1')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO question_revisions (
                    id, question_id, source_id, origin_release_id, revision_number,
                    origin_kind, predecessor_id, case_revision_id,
                    module_external_id, lesson_external_id, difficulty,
                    stem, attending_tip, key_learning_point, reference_source, presentation_sha256
                 ) VALUES (
                    1, 1, 1, 1, 1, 'original_import', NULL, NULL,
                    'M1', 'L1', 3, 'Stem 1', 'Tip', 'Key', 'Ref', ?1
                 )",
                [&hex],
            )
            .unwrap();
            for (ord, lbl) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                tx.execute(
                    "INSERT INTO answer_options (
                        revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                     ) VALUES (1, ?1, ?2, 'Opt', ?3, 'Rat')",
                    (ord, lbl, i64::from(ord == 1)),
                )
                .unwrap();
            }
            tx.execute(
                "INSERT INTO qbank_release_questions (
                    release_id, source_id, question_id, revision_id, source_ordinal,
                    source_record_sha256, source_revision_external_id, live_revision_external_id,
                    academic_lifecycle, source_created_at, source_updated_at
                 ) VALUES (
                    1, 1, 1, 1, 1, ?1, 'rev-1', 'rev-1', 'official',
                    '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                 )",
                [&hex],
            )
            .unwrap();
            tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
                .unwrap();
            tx.execute(
                "INSERT INTO question_heads (
                    question_id, active_revision_id, upstream_revision_id, availability
                 ) VALUES (1, 1, 1, 'active')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO study_sessions (
                    id, mode, status, title, filter_snapshot_json, keep_case_order,
                    total_items, current_item_ordinal, time_limit_seconds,
                    started_epoch_ms, deadline_epoch_ms, last_observed_epoch_ms,
                    submitted_epoch_ms, submission_reason,
                    answered_count, correct_count, incorrect_count, unanswered_count,
                    created_at_utc, updated_at_utc
                 ) VALUES (
                    'exam-ipc-1', 'exam', 'submitted', 'Thi thử 1', '{}', 0,
                    1, 1, 600, 1000, 100000, 2000, 2000, 'manual',
                    1, 0, 1, 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                 )",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO study_session_items (
                    id, session_id, mode, item_ordinal, question_id, question_revision_id,
                    draft_option_ordinal, is_flagged, is_submitted, updated_at_utc
                 ) VALUES (1, 'exam-ipc-1', 'exam', 1, 1, 1, 2, 0, 1, '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO answer_attempts (
                    id, session_id, session_item_id, mode, question_id, question_revision_id,
                    selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
                    active_focus_ms, was_flagged, scoring_rule_version,
                    submitted_epoch_ms, submitted_at_utc
                 ) VALUES (
                    1, 'exam-ipc-1', 1, 'exam', 1, 1,
                    2, 1, 0, 0, 1000, 0, 1, 2000, '2026-01-01T00:00:00Z'
                 )",
                [],
            )
            .unwrap();
            tx.commit().unwrap();

            create_flashcard(
                c,
                serde_json::from_value(json!({
                    "front": "IPC_SECRET_FRONT",
                    "back": "IPC_SECRET_BACK",
                    "cardType": "basic",
                    "sourceKind": "qbank",
                    "sourceQuestionId": 1
                }))
                .unwrap(),
                100,
            )
            .unwrap();
            Ok(())
        })
        .unwrap();

        let now = 5_000;
        // 1. Practice IDs rejected without leaking content
        let err = db
            .with_practice(|c, p| {
                exam_missed_cards_cram_blocking(c, p, "practice:abc", None, now)
            })
            .unwrap_err();
        assert!(!err.contains("IPC_SECRET_FRONT"));
        assert!(!err.contains("IPC_SECRET_BACK"));

        // 2. Active practice exam blocks IPC via `allowed`
        let knowledge = KnowledgeIndex::empty();
        let active_err = db
            .with_practice(|c, p| {
                let exam_in: CreateStudySessionInput = serde_json::from_value(json!({
                    "mode": "exam",
                    "timeLimitSeconds": 600,
                    "questionLimit": 1
                }))
                .unwrap();
                let practice_exam = p.create(c, exam_in, &knowledge, now).unwrap();
                let blocked = exam_missed_cards_cram_blocking(c, p, "exam-ipc-1", None, now + 10);
                p.apply(
                    c,
                    &practice_exam.session.id,
                    ash_core::qbank::session::practice::PracticeAction::Abandon,
                    &knowledge,
                    now + 20,
                )
                .unwrap();
                blocked
            })
            .unwrap_err();
        assert!(!active_err.contains("IPC_SECRET_FRONT"));

        // 3. Persistent in-progress exam (`exam_open`) blocks IPC without leaking content
        let open_exam_err = db
            .with_practice(|c, p| {
                c.execute(
                    "INSERT INTO study_sessions (
                        id, mode, status, title, filter_snapshot_json, keep_case_order,
                        total_items, current_item_ordinal, time_limit_seconds,
                        started_epoch_ms, deadline_epoch_ms, last_observed_epoch_ms,
                        answered_count, correct_count, incorrect_count, unanswered_count,
                        created_at_utc, updated_at_utc
                     ) VALUES (
                        'exam-ipc-open', 'exam', 'in_progress', 'Đang thi', '{}', 0,
                        1, 1, 600, 1000, 100000, 2000,
                        0, 0, 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                     )",
                    [],
                )
                .unwrap();
                let blocked = exam_missed_cards_cram_blocking(c, p, "exam-ipc-1", None, now + 25);
                c.execute("DELETE FROM study_sessions WHERE id = 'exam-ipc-open'", [])
                    .unwrap();
                blocked
            })
            .unwrap_err();
        assert!(!open_exam_err.contains("IPC_SECRET_FRONT"));

        // 4. Valid preview + open works through IPC handler
        let opened = db
            .with_practice(|c, p| {
                let preview = exam_missed_cards_cram_blocking(c, p, "exam-ipc-1", None, now + 30)?;
                assert_eq!(preview.missed_question_count, 1);
                assert_eq!(preview.covered_question_count, 1);
                assert_eq!(preview.plan.items.len(), 1);
                exam_missed_cards_cram_blocking(
                    c,
                    p,
                    "exam-ipc-1",
                    Some(&preview.plan),
                    now + 40,
                )
            })
            .unwrap();
        assert!(opened.plan.session.is_some());
    }
}
