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
pub(super) fn allowed(conn: &mut Connection, p: &mut PracticeStore, now: i64) -> Reply<()> {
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
