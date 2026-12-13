use super::spike::AppState;
use ash_core::{
    db::Connection,
    qbank::{has_active_in_progress_exam, session::practice::PracticeStore},
    studio::{Filter, Page, report},
};
use tauri::State;
type Reply<T> = Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn allowed(conn: &mut Connection, p: &mut PracticeStore, now: i64) -> Reply<()> {
    if p.exam_active(conn, now).map_err(err)?
        || has_active_in_progress_exam(conn, now).map_err(err)?
    {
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
