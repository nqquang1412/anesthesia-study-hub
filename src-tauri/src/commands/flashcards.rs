use crate::commands::knowledge::refresh_knowledge_index;
use crate::runtime::state::{AppState, DbManager};
use crate::commands::{ScopedDirFileCleanupGuard, SrsRatingParam};
use ash_core::flashcards::{
    CreateFlashcardInput, FlashcardCardType, FlashcardDeckRecord, FlashcardError,
    FlashcardImageRef, FlashcardMediaBlobRecord, FlashcardRecord, FlashcardReviewItem,
    FlashcardSourceKind, MAX_FLASHCARD_IMAGE_BYTES, UpdateFlashcardInput, create_deck,
    create_flashcard, delete_deck, delete_flashcard, ensure_default_deck, get_due_flashcard_queue,
    ingest_flashcard_image_bytes, ingest_flashcard_image_from_path, list_decks,
    list_flashcard_counts_by_book_highlights, list_flashcard_counts_by_questions, list_flashcards,
    list_flashcards_by_question, review_flashcard, set_flashcard_suspended, update_deck,
    update_flashcard,
};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::srs::{SrsCardRecord, SrsRating, SrsReviewOutcome};
use ash_storage::StorageLayout;
use ash_core::flashcards::{get_flashcard, occlusion};
use serde::Deserialize;
use serde_json::Value;
use std::path::Path;
use std::sync::{Arc, Mutex, RwLock};
use tauri::State;

/// CamelCase IPC payload for creating or updating a Basic/Cloze flashcard with safe defaults.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardCardPayload {
    #[serde(default)]
    pub deck_id: Option<String>,
    pub card_type: FlashcardCardType,
    #[serde(default)]
    pub front: String,
    #[serde(default)]
    pub back: String,
    #[serde(default)]
    pub cloze_template: Option<String>,
    #[serde(default)]
    pub extra_note: Option<String>,
    #[serde(default)]
    pub image_refs: Vec<FlashcardImageRef>,
    #[serde(default)]
    pub source_kind: FlashcardSourceKind,
    #[serde(default)]
    pub source_ref: Option<Value>,
    #[serde(default)]
    pub source_question_id: Option<i64>,
    #[serde(default)]
    pub source_highlight_id: Option<String>,
}

impl From<FlashcardCardPayload> for CreateFlashcardInput {
    fn from(p: FlashcardCardPayload) -> Self {
        Self {
            deck_id: p.deck_id,
            card_type: p.card_type,
            front: p.front,
            back: p.back,
            cloze_template: p.cloze_template,
            extra_note: p.extra_note,
            image_refs: p.image_refs,
            source_kind: p.source_kind,
            source_ref: p.source_ref,
            source_question_id: p.source_question_id,
            source_highlight_id: p.source_highlight_id,
        }
    }
}

impl From<FlashcardCardPayload> for UpdateFlashcardInput {
    fn from(p: FlashcardCardPayload) -> Self {
        Self {
            deck_id: p.deck_id,
            card_type: p.card_type,
            front: p.front,
            back: p.back,
            cloze_template: p.cloze_template,
            extra_note: p.extra_note,
            image_refs: p.image_refs,
            source_kind: p.source_kind,
            source_ref: p.source_ref,
            source_question_id: p.source_question_id,
            source_highlight_id: p.source_highlight_id,
        }
    }
}

pub(crate) fn create_deck_blocking(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    knowledge_refresh_lock: &Mutex<()>,
    name: &str,
    description: Option<&str>,
    color_token: Option<&str>,
    now_ms: i64,
) -> Result<FlashcardDeckRecord, String> {
    let deck = db_manager.with_conn_mut(|conn| {
        ensure_default_deck(conn, now_ms).map_err(|e| e.to_string())?;
        create_deck(conn, name, description, color_token, now_ms).map_err(|e| e.to_string())
    })?;
    refresh_knowledge_index(db_manager, knowledge_index, knowledge_refresh_lock)?;
    Ok(deck)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn update_deck_blocking(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    knowledge_refresh_lock: &Mutex<()>,
    deck_id: &str,
    name: &str,
    description: Option<&str>,
    color_token: Option<&str>,
    sort_order: Option<i64>,
    now_ms: i64,
) -> Result<FlashcardDeckRecord, String> {
    let deck = db_manager.with_conn_mut(|conn| {
        update_deck(
            conn,
            deck_id,
            name,
            description,
            color_token,
            sort_order,
            now_ms,
        )
        .map_err(|e| e.to_string())
    })?;
    refresh_knowledge_index(db_manager, knowledge_index, knowledge_refresh_lock)?;
    Ok(deck)
}

pub(crate) fn delete_deck_blocking(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    knowledge_refresh_lock: &Mutex<()>,
    deck_id: &str,
    now_ms: i64,
) -> Result<(), String> {
    db_manager.with_conn_mut(|conn| delete_deck(conn, deck_id, now_ms).map_err(|e| e.to_string()))?;
    refresh_knowledge_index(db_manager, knowledge_index, knowledge_refresh_lock)?;
    Ok(())
}

pub(crate) fn create_flashcard_blocking(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    knowledge_refresh_lock: &Mutex<()>,
    input: FlashcardCardPayload,
    now_ms: i64,
) -> Result<FlashcardRecord, String> {
    let card = db_manager.with_conn_mut(|conn| {
        create_flashcard(conn, input.into(), now_ms).map_err(|e| e.to_string())
    })?;
    refresh_knowledge_index(db_manager, knowledge_index, knowledge_refresh_lock)?;
    Ok(card)
}

pub(crate) fn update_flashcard_blocking(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    knowledge_refresh_lock: &Mutex<()>,
    flashcard_id: &str,
    input: FlashcardCardPayload,
    now_ms: i64,
) -> Result<FlashcardRecord, String> {
    let card = db_manager.with_conn_mut(|conn| {
        if get_flashcard(conn, flashcard_id).map_err(|e|e.to_string())?
            .is_some_and(|card|card.source_ref.get("occlusion").is_some()) {
            return Err("Hãy sửa thẻ trong trình chỉnh vùng che.".into());
        }
        update_flashcard(conn, flashcard_id, input.into(), now_ms).map_err(|e| e.to_string())
    })?;
    refresh_knowledge_index(db_manager, knowledge_index, knowledge_refresh_lock)?;
    Ok(card)
}

pub(crate) fn delete_flashcard_blocking(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    knowledge_refresh_lock: &Mutex<()>,
    flashcard_id: &str,
    now_ms: i64,
) -> Result<(), String> {
    db_manager.with_conn_mut(|conn| {
        delete_flashcard(conn, flashcard_id, now_ms).map_err(|e| e.to_string())
    })?;
    refresh_knowledge_index(db_manager, knowledge_index, knowledge_refresh_lock)?;
    Ok(())
}

pub(crate) fn import_flashcard_image_bytes_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    bytes: &[u8],
    now_ms: i64,
) -> Result<FlashcardMediaBlobRecord, String> {
    if bytes.len() > MAX_FLASHCARD_IMAGE_BYTES {
        return Err(FlashcardError::ImageTooLarge.to_string());
    }
    db_manager.with_conn_mut(|conn| {
        ingest_flashcard_image_bytes(conn, layout, bytes, now_ms).map_err(|e| e.to_string())
    })
}

pub(crate) fn import_flashcard_image_path_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    image_path: &Path,
    now_ms: i64,
) -> Result<FlashcardMediaBlobRecord, String> {
    db_manager.with_conn_mut(|conn| {
        ingest_flashcard_image_from_path(conn, layout, image_path, now_ms)
            .map_err(|e| e.to_string())
    })
}

pub(crate) fn ingest_android_staged_image_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    dest_path_raw: &str,
    now_ms: i64,
) -> Result<FlashcardMediaBlobRecord, String> {
    let _cleanup_guard = ScopedDirFileCleanupGuard::new(dest_path_raw, &layout.tmp_dir);
    let staged_path = super::validate_input_file_path(dest_path_raw, Some(&layout.tmp_dir))?;
    let abs_tmp_dir = std::path::absolute(&layout.tmp_dir)
        .map_err(|e| format!("resolve tmp_dir failed: {e}"))?;
    if !super::path_is_strictly_inside_dir(&staged_path, &abs_tmp_dir) {
        return Err(format!(
            "staged Android image must reside strictly inside {}",
            abs_tmp_dir.display()
        ));
    }
    import_flashcard_image_path_blocking(db_manager, layout, &staged_path, now_ms)
}

#[tauri::command]
pub async fn flashcard_list_decks(
    state: State<'_, AppState>,
) -> Result<Vec<FlashcardDeckRecord>, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn_mut(|conn| {
            ensure_default_deck(conn, now_ms).map_err(|e| e.to_string())?;
            list_decks(conn).map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join flashcard_list_decks failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_create_deck(
    state: State<'_, AppState>,
    name: String,
    description: Option<String>,
    color_token: Option<String>,
) -> Result<FlashcardDeckRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    tokio::task::spawn_blocking(move || {
        create_deck_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            &name,
            description.as_deref(),
            color_token.as_deref(),
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join flashcard_create_deck failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_update_deck(
    state: State<'_, AppState>,
    deck_id: String,
    name: String,
    description: Option<String>,
    color_token: Option<String>,
    sort_order: Option<i64>,
) -> Result<FlashcardDeckRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    tokio::task::spawn_blocking(move || {
        update_deck_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            &deck_id,
            &name,
            description.as_deref(),
            color_token.as_deref(),
            sort_order,
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join flashcard_update_deck failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_delete_deck(
    state: State<'_, AppState>,
    deck_id: String,
) -> Result<(), String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    tokio::task::spawn_blocking(move || {
        delete_deck_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            &deck_id,
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join flashcard_delete_deck failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_list_cards(
    state: State<'_, AppState>,
    deck_id: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<FlashcardRecord>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let effective_limit = limit.unwrap_or(200);
    let effective_offset = offset.unwrap_or(0);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| {
            list_flashcards(conn, deck_id.as_deref(), effective_limit, effective_offset)
                .map(|mut cards| {
                    cards.iter_mut().for_each(occlusion::redact);
                    cards
                })
                .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join flashcard_list_cards failed: {e}"))?
}

pub(crate) fn list_flashcards_by_question_blocking(
    db_manager: &DbManager,
    question_id: i64,
) -> Result<Vec<FlashcardRecord>, String> {
    db_manager.with_conn(|conn| {
        list_flashcards_by_question(conn, question_id)
            .map(|mut cards| {
                cards.iter_mut().for_each(occlusion::redact);
                cards
            })
            .map_err(|e| e.to_string())
    })
}

#[tauri::command]
pub async fn flashcard_list_by_question(
    state: State<'_, AppState>,
    question_id: i64,
) -> Result<Vec<FlashcardRecord>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || list_flashcards_by_question_blocking(&db_manager, question_id))
        .await
        .map_err(|e| format!("join flashcard_list_by_question failed: {e}"))?
}

pub(crate) fn list_flashcard_counts_by_book_highlights_blocking(
    db_manager: &DbManager,
    book_id: &str,
) -> Result<std::collections::BTreeMap<String, u32>, String> {
    db_manager.with_conn(|conn| {
        list_flashcard_counts_by_book_highlights(conn, book_id).map_err(|e| e.to_string())
    })
}

#[tauri::command]
pub async fn flashcard_counts_by_book_highlights(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<std::collections::BTreeMap<String, u32>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        list_flashcard_counts_by_book_highlights_blocking(&db_manager, &book_id)
    })
    .await
    .map_err(|e| format!("join flashcard_counts_by_book_highlights failed: {e}"))?
}

pub(crate) fn list_flashcard_counts_by_questions_blocking(
    db_manager: &DbManager,
    question_ids: &[i64],
) -> Result<std::collections::BTreeMap<String, u32>, String> {
    db_manager.with_conn(|conn| {
        list_flashcard_counts_by_questions(conn, question_ids)
            .map(|counts| {
                counts
                    .into_iter()
                    .map(|(qid, count)| (qid.to_string(), count))
                    .collect()
            })
            .map_err(|e| e.to_string())
    })
}

#[tauri::command]
pub async fn flashcard_counts_by_questions(
    state: State<'_, AppState>,
    question_ids: Vec<i64>,
) -> Result<std::collections::BTreeMap<String, u32>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        list_flashcard_counts_by_questions_blocking(&db_manager, &question_ids)
    })
    .await
    .map_err(|e| format!("join flashcard_counts_by_questions failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_create_card(
    state: State<'_, AppState>,
    input: FlashcardCardPayload,
) -> Result<FlashcardRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    tokio::task::spawn_blocking(move || {
        create_flashcard_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            input,
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join flashcard_create_card failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_update_card(
    state: State<'_, AppState>,
    flashcard_id: String,
    input: FlashcardCardPayload,
) -> Result<FlashcardRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    tokio::task::spawn_blocking(move || {
        update_flashcard_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            &flashcard_id,
            input,
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join flashcard_update_card failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_delete_card(
    state: State<'_, AppState>,
    flashcard_id: String,
) -> Result<(), String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    tokio::task::spawn_blocking(move || {
        delete_flashcard_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            &flashcard_id,
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join flashcard_delete_card failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_get_due_queue(
    state: State<'_, AppState>,
    deck_id: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<FlashcardReviewItem>, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let effective_limit = limit.unwrap_or(50);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| {
            get_due_flashcard_queue(conn, deck_id.as_deref(), effective_limit, now_ms)
                .map(|mut items| {
                    for item in &mut items {
                        if item.card.source_ref.get("occlusion").is_some() {
                            item.cloze_blanks.clear();
                            occlusion::redact(&mut item.card);
                        }
                    }
                    items
                })
                .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join flashcard_get_due_queue failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_review_card(
    state: State<'_, AppState>,
    flashcard_id: String,
    rating: SrsRatingParam,
    idempotency_key: String,
    active_focus_ms: Option<i64>,
) -> Result<SrsReviewOutcome, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    tokio::task::spawn_blocking(move || {
        review_flashcard_blocking(
            &db_manager,
            &layout,
            &flashcard_id,
            rating.0,
            &idempotency_key,
            active_focus_ms,
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join flashcard_review_card failed: {e}"))?
}

fn review_flashcard_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    flashcard_id: &str,
    rating: SrsRating,
    idempotency_key: &str,
    active_focus_ms: Option<i64>,
    now_ms: i64,
) -> Result<SrsReviewOutcome, String> {
    db_manager.with_practice(|conn, practice| {
        super::studio::allowed(conn, practice, now_ms)?;
        let card = get_flashcard(conn, flashcard_id).map_err(|e| e.to_string())?;
        let permit = if let Some(card) = card
            && card.source_ref.get("occlusion").is_some()
        {
            let permit = db_manager.revealed_card.lock().map_err(|_| "image lock")?;
            if permit.as_ref() != Some(&(card.id.clone(), card.updated_ms)) {
                return Err("Hãy lật lại thẻ trước khi chấm.".into());
            }
            occlusion::face(layout, &card, true).map_err(|e| e.to_string())?;
            Some(permit)
        } else {
            None
        };
        let outcome = review_flashcard(
            conn,
            flashcard_id,
            rating,
            idempotency_key,
            active_focus_ms,
            now_ms,
        )
        .map_err(|e| e.to_string())?;
        // Chỉ xóa quyền chấm sau khi review_flashcard đã COMMIT thành công.
        if let Some(mut permit) = permit {
            *permit = None;
        }
        Ok(outcome)
    })
}

#[tauri::command]
pub async fn flashcard_set_suspended(
    state: State<'_, AppState>,
    flashcard_id: String,
    is_suspended: bool,
) -> Result<SrsCardRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn_mut(|conn| {
            set_flashcard_suspended(conn, &flashcard_id, is_suspended, now_ms)
                .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join flashcard_set_suspended failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_pick_image_file() -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        tokio::task::spawn_blocking(crate::platform::win_dialog::pick_image_file_dialog)
            .await
            .map_err(|e| format!("join flashcard_pick_image_file failed: {e}"))?
            .map(|opt| opt.map(|p| p.to_string_lossy().into_owned()))
    }
    #[cfg(not(windows))]
    {
        Err("Desktop image picker is only supported on Windows".into())
    }
}

#[tauri::command]
pub async fn flashcard_import_image_path(
    state: State<'_, AppState>,
    path: String,
) -> Result<FlashcardMediaBlobRecord, String> {
    let image_path = super::validate_input_file_path(&path, Some(&state.storage_layout.root))?;
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    tokio::task::spawn_blocking(move || {
        import_flashcard_image_path_blocking(&db_manager, &layout, &image_path, now_ms)
    })
    .await
    .map_err(|e| format!("join flashcard_import_image_path failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_import_image_bytes(
    state: State<'_, AppState>,
    bytes: Vec<u8>,
) -> Result<FlashcardMediaBlobRecord, String> {
    if bytes.len() > MAX_FLASHCARD_IMAGE_BYTES {
        return Err(FlashcardError::ImageTooLarge.to_string());
    }
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    tokio::task::spawn_blocking(move || {
        import_flashcard_image_bytes_blocking(&db_manager, &layout, &bytes, now_ms)
    })
    .await
    .map_err(|e| format!("join flashcard_import_image_bytes failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_pick_image_android(
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<FlashcardMediaBlobRecord, String> {
    let picked = ash_android_bridge::pick_flashcard_image(&webview)
        .await
        .map_err(|e| e.to_string())?;
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    tokio::task::spawn_blocking(move || {
        ingest_android_staged_image_blocking(&db_manager, &layout, &picked.dest_path, now_ms)
    })
    .await
    .map_err(|e| format!("join flashcard_pick_image_android failed: {e}"))?
}

#[tauri::command]
pub async fn flashcard_capture_image_android(
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<FlashcardMediaBlobRecord, String> {
    let captured = ash_android_bridge::capture_flashcard_image(&webview)
        .await
        .map_err(|e| e.to_string())?;
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    tokio::task::spawn_blocking(move || {
        ingest_android_staged_image_blocking(&db_manager, &layout, &captured.dest_path, now_ms)
    })
    .await
    .map_err(|e| format!("join flashcard_capture_image_android failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::state::DbManager;
    use crate::protocols::ashmedia::{
        DEFAULT_MEDIA_CACHE_MAX_BYTES, MediaTileCache, handle_ashmedia_request,
    };
    use ash_core::flashcards::{FlashcardCardType, FlashcardImageRef, MAX_FLASHCARD_IMAGE_BYTES};
    use ash_core::knowledge::KnowledgeIndex;
    use ash_core::svg::AshSvgRenderer;
    use ash_storage::resolve_windows_data_root;
    use std::sync::{Arc, Mutex, RwLock};

    fn minimal_png_bytes() -> Vec<u8> {
        vec![
            0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, b'I', b'H',
            b'D', b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
            0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, b'I', b'D', b'A', b'T', 0x78,
            0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
            0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82,
        ]
    }

    fn image_card_fixture() -> (tempfile::TempDir, StorageLayout, DbManager, FlashcardRecord) {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db = DbManager::open(&db_path, &layout.backups_dir).unwrap();
        let rect = serde_json::json!({"x": 0, "y": 0, "w": 1, "h": 1});
        let group = serde_json::from_value(serde_json::json!({
            "group": uuid::Uuid::new_v4(), "onlyTarget": false,
            "source": {
                "book": uuid::Uuid::new_v4(), "fileSha": "a".repeat(64), "page": 0, "crop": rect
            },
            "questions": [{"id": uuid::Uuid::new_v4(), "rect": rect, "answer": "A"}]
        }))
        .unwrap();
        let card = db
            .with_conn_mut(|conn| {
                occlusion::save(conn, &layout, group, Some(&minimal_png_bytes()), 100).unwrap();
                Ok(list_flashcards(conn, None, 1, 0).unwrap().pop().unwrap())
            })
            .unwrap();
        (tmp, layout, db, card)
    }

    #[test]
    fn image_review_requires_matching_card_and_version() {
        let (_tmp, layout, db, card) = image_card_fixture();
        for permit in [
            ("other".to_string(), card.updated_ms),
            (card.id.clone(), card.updated_ms - 1),
        ] {
            *db.revealed_card.lock().unwrap() = Some(permit.clone());
            let result = review_flashcard_blocking(
                &db, &layout, &card.id, SrsRating::Good, "wrong", None, 200,
            );
            assert_eq!(result.unwrap_err(), "Hãy lật lại thẻ trước khi chấm.");
            assert_eq!(*db.revealed_card.lock().unwrap(), Some(permit));
        }
    }

    fn check_image_review_retry(block_commit: bool) {
        let (_tmp, layout, db, card) = image_card_fixture();
        let permit = Some((card.id.clone(), card.updated_ms));
        *db.revealed_card.lock().unwrap() = permit.clone();
        let review = |key| {
            review_flashcard_blocking(&db, &layout, &card.id, SrsRating::Good, key, None, 200)
        };
        let before = db
            .with_conn(|conn| {
                conn.busy_timeout(std::time::Duration::ZERO).unwrap();
                if block_commit {
                    // Với rollback journal, khóa đọc cho phép ghi và chỉ chặn lúc COMMIT.
                    conn.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA cache_spill=OFF;")
                        .unwrap();
                }
                Ok(conn.total_changes())
            })
            .unwrap();
        let other = ash_core::db::Connection::open(layout.db_dir.join("anesthesia.sqlite")).unwrap();
        let log_count = || {
            other
                .query_row("SELECT COUNT(*) FROM srs_review_logs", [], |row| row.get::<_, i64>(0))
                .unwrap()
        };
        let begin = if block_commit { "BEGIN" } else { "BEGIN IMMEDIATE" };
        other.execute_batch(begin).unwrap();
        assert_eq!(log_count(), 0);
        let error = review("blocked").unwrap_err();
        assert!(error.contains("database is locked"), "{error}");
        other.execute_batch("ROLLBACK").unwrap();
        // total_changes tính cả các lệnh ghi đã được SQLite hoàn tác.
        let after = db.with_conn(|conn| Ok(conn.total_changes())).unwrap();
        assert_eq!(after > before, block_commit);
        assert_eq!(log_count(), 0);
        assert_eq!(*db.revealed_card.lock().unwrap(), permit);

        assert!(!review("retry").unwrap().idempotent_replay);
        assert!(db.revealed_card.lock().unwrap().is_none());
        assert_eq!(log_count(), 1);
        assert_eq!(
            review("duplicate").unwrap_err(),
            "Hãy lật lại thẻ trước khi chấm."
        );
        assert_eq!(log_count(), 1);
    }

    #[test]
    fn image_review_retries_after_busy_begin() {
        check_image_review_retry(false);
    }

    #[test]
    fn image_review_retries_after_busy_commit() {
        check_image_review_retry(true);
    }

    #[test]
    fn flashcard_ipc_refreshes_knowledge_index_and_serves_media() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));
        let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
        let cache = Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES));

        let png_bytes = minimal_png_bytes();
        let t0 = 1_750_000_000_000i64;
        let blob = import_flashcard_image_bytes_blocking(&db_manager, &layout, &png_bytes, t0)
            .expect("valid PNG bytes must ingest");
        assert_eq!(blob.mime_type, "image/png");

        let oversized = vec![0u8; MAX_FLASHCARD_IMAGE_BYTES + 1];
        assert!(import_flashcard_image_bytes_blocking(&db_manager, &layout, &oversized, t0).is_err());

        let deck = create_deck_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            "Hồi sức tích cực",
            Some("Bộ thẻ ICU"),
            Some("teal"),
            t0 + 50,
        )
        .unwrap();

        let payload: FlashcardCardPayload = serde_json::from_value(serde_json::json!({
            "deckId": deck.id,
            "cardType": "cloze",
            "clozeTemplate": "Thuốc đối kháng opioid là {{c1::Naloxone}}.",
            "back": "Tác dụng nhanh, thời gian bán thải ngắn.",
            "imageRefs": [{ "sha256": blob.sha256, "caption": "Sơ đồ" }]
        }))
        .unwrap();

        let created = create_flashcard_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            payload,
            t0 + 100,
        )
        .unwrap();
        assert_eq!(created.card_type, FlashcardCardType::Cloze);
        assert_eq!(
            created.image_refs,
            vec![FlashcardImageRef {
                sha256: blob.sha256.clone(),
                caption: Some("Sơ đồ".to_string())
            }]
        );

        let spans = knowledge_index
            .read()
            .unwrap()
            .scan_text("Truyền Naloxone tĩnh mạch khi suy hô hấp.");
        assert_eq!(spans.len(), 1);
        assert_eq!(spans[0].matched_text, "Naloxone");

        // Updating deck name updates KnowledgeIndex evidence extra_context immediately.
        update_deck_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            &deck.id,
            "Chống độc cấp cứu",
            None,
            None,
            None,
            t0 + 200,
        )
        .unwrap();
        let evidence = knowledge_index.read().unwrap().lookup_term("Naloxone");
        assert_eq!(evidence.len(), 1);
        assert_eq!(evidence[0].extra_context.as_deref(), Some("Chống độc cấp cứu"));

        let resp = handle_ashmedia_request(
            &layout,
            &renderer,
            &cache,
            &format!("/flashcard/{}", blob.sha256),
            None,
        );
        assert_eq!(resp.status(), http::StatusCode::OK);
        assert_eq!(
            resp.headers()
                .get(http::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(resp.body(), &png_bytes);

        // Deleting card removes its term from KnowledgeIndex.
        delete_flashcard_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            &created.id,
            t0 + 300,
        )
        .unwrap();
        assert!(
            knowledge_index
                .read()
                .unwrap()
                .lookup_term("Naloxone")
                .is_empty()
        );
        assert!(list_flashcards_by_question_blocking(&db_manager, 0).unwrap().is_empty());
        assert!(
            list_flashcard_counts_by_book_highlights_blocking(&db_manager, "missing-book")
                .unwrap()
                .is_empty()
        );
        assert!(
            list_flashcard_counts_by_questions_blocking(&db_manager, &[0, -1, 999])
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn flashcard_counts_by_questions_blocking_returns_string_keys() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));
        let t0 = 1_750_000_000_000i64;

        db_manager
            .with_conn(|conn| {
                conn.execute(
                    "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
                     VALUES (1, 't', 'C', '2026-01-01T00:00:00Z')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                conn.execute(
                    "INSERT INTO questions (id, source_id, external_id) VALUES (42, 1, 'Q42')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            })
            .unwrap();

        let payload: FlashcardCardPayload = serde_json::from_value(serde_json::json!({
            "cardType": "basic",
            "front": "Thuốc đối kháng opioid?",
            "back": "Naloxone",
            "sourceKind": "qbank",
            "sourceQuestionId": 42
        }))
        .unwrap();
        create_flashcard_blocking(
            &db_manager,
            &knowledge_index,
            &knowledge_refresh_lock,
            payload,
            t0,
        )
        .unwrap();

        let counts =
            list_flashcard_counts_by_questions_blocking(&db_manager, &[42, 42, 0, -3, 999]).unwrap();
        assert_eq!(counts.len(), 1);
        assert_eq!(counts.get("42"), Some(&1));
    }

    #[test]
    fn android_staged_image_guard_cleans_tmp_files_and_rejects_outside_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let t0 = 1_750_000_000_000i64;

        // Valid staged PNG in tmp_dir is ingested AND deleted from tmp_dir
        let valid_tmp = layout.tmp_dir.join("picked.png");
        std::fs::write(&valid_tmp, minimal_png_bytes()).unwrap();
        let ingested = ingest_android_staged_image_blocking(
            &db_manager,
            &layout,
            &valid_tmp.display().to_string(),
            t0,
        )
        .expect("staged tmp PNG must ingest");
        assert!(!valid_tmp.exists(), "staged tmp PNG must be deleted after ingest");
        assert!(
            layout
                .media_flashcards_dir
                .join(format!("{}.png", ingested.sha256))
                .is_file()
        );

        // Invalid staged file in tmp_dir fails AND is still deleted from tmp_dir
        let bad_tmp = layout.tmp_dir.join("bad.png");
        std::fs::write(&bad_tmp, b"NOT_AN_IMAGE").unwrap();
        assert!(
            ingest_android_staged_image_blocking(
                &db_manager,
                &layout,
                &bad_tmp.display().to_string(),
                t0 + 10,
            )
            .is_err()
        );
        assert!(!bad_tmp.exists(), "invalid staged tmp file must be cleaned up");

        // File outside tmp_dir is rejected WITHOUT deleting the outside file
        let outside = layout.secrets_dir.join("keep_me.png");
        std::fs::write(&outside, minimal_png_bytes()).unwrap();
        assert!(
            ingest_android_staged_image_blocking(
                &db_manager,
                &layout,
                &outside.display().to_string(),
                t0 + 20,
            )
            .is_err()
        );
        assert!(outside.is_file(), "outside file must never be deleted");
    }
}
