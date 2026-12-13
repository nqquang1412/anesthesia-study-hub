use super::spike::AppState;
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
fn allowed(conn: &mut Connection, p: &mut PracticeStore, now: i64) -> Reply<()> {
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

use ash_core::studio::{Action, CardView, Plan};
#[tauri::command]
pub async fn studio_cram(
    state: State<'_, AppState>,
    cards: bool,
    ids: Vec<String>,
    expected: Option<Plan>,
) -> Reply<Plan> {
    let db = state.db_manager.clone();
    let index = state.knowledge_index.clone();
    tokio::task::spawn_blocking(move || {
        let knowledge = index.read().unwrap_or_else(|e| e.into_inner());
        db.with_practice(|c, p| {
            let now = super::current_epoch_ms()?;
            allowed(c, p, now)?;
            if cards {
                p.cram_cards(c, &ids, expected.as_ref())
            } else {
                p.cram_questions(c, &ids, expected.as_ref(), &knowledge, now)
                    .map_err(err)
            }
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
