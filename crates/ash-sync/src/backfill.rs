use ash_core::db::sync_outbox::{
    enqueue_book_metadata_by_id, enqueue_bookmark_upsert_by_id, enqueue_completed_session_by_id,
    enqueue_deck_upsert_by_id, enqueue_flashcard_upsert_by_id, enqueue_highlight_upsert_by_id,
    enqueue_reading_position_by_book_id, enqueue_srs_card_suspended_by_id,
    enqueue_srs_review_log_by_id, enqueue_tombstone_event,
};
use ash_core::db::ensure_sync_device_state;
use rusqlite::{Connection, TransactionBehavior};

use crate::SyncError;

/// Ensures `sync_device_state` exists and idempotently backfills any existing local rows
/// into `sync_outbox` without duplicating already-queued deterministic `event_id`s.
pub fn backfill_local_state_to_outbox(
    conn: &mut Connection,
    now_ms: i64,
) -> Result<usize, SyncError> {
    if now_ms < 0 {
        return Err(SyncError::InvalidInput("now_ms must be non-negative"));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_sync_device_state(&tx, now_ms)?;
    let before_count: i64 = tx.query_row("SELECT COUNT(*) FROM sync_outbox", [], |r| r.get(0))?;

    let deck_ids = collect_text_col(
        &tx,
        "SELECT id FROM flashcard_decks WHERE deleted_at_ms IS NULL ORDER BY created_ms ASC, id ASC",
    )?;
    for id in &deck_ids {
        enqueue_deck_upsert_by_id(&tx, id, now_ms)?;
    }

    let flashcard_ids = collect_text_col(
        &tx,
        "SELECT id FROM flashcards WHERE deleted_at_ms IS NULL ORDER BY created_ms ASC, id ASC",
    )?;
    for id in &flashcard_ids {
        enqueue_flashcard_upsert_by_id(&tx, id, now_ms)?;
    }

    let book_ids = collect_text_col(
        &tx,
        "SELECT id FROM library_books WHERE updated_ms > 0 ORDER BY created_ms ASC, id ASC",
    )?;
    for id in &book_ids {
        enqueue_book_metadata_by_id(&tx, id, now_ms)?;
    }

    let reading_book_ids = collect_text_col(
        &tx,
        "SELECT book_id FROM reading_positions ORDER BY updated_ms ASC, book_id ASC",
    )?;
    for id in &reading_book_ids {
        enqueue_reading_position_by_book_id(&tx, id, now_ms)?;
    }

    let bookmark_ids = collect_text_col(
        &tx,
        "SELECT id FROM library_bookmarks WHERE deleted_at_ms IS NULL ORDER BY created_ms ASC, id ASC",
    )?;
    for id in &bookmark_ids {
        enqueue_bookmark_upsert_by_id(&tx, id, now_ms)?;
    }

    let highlight_ids = collect_text_col(
        &tx,
        "SELECT id FROM library_highlights WHERE deleted_at_ms IS NULL ORDER BY created_ms ASC, id ASC",
    )?;
    for id in &highlight_ids {
        enqueue_highlight_upsert_by_id(&tx, id, now_ms)?;
    }

    let tombstones: Vec<(String, String, i64, String)> = {
        let mut stmt = tx.prepare(
            "SELECT entity_kind, entity_id, deleted_at_ms, source_device_id
             FROM sync_tombstones
             WHERE expires_at_ms > ?1
             ORDER BY deleted_at_ms ASC, entity_kind ASC, entity_id ASC",
        )?;
        let rows = stmt.query_map([now_ms], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    for (kind, id, deleted_at_ms, source_device_id) in &tombstones {
        enqueue_tombstone_event(&tx, kind, id, *deleted_at_ms, source_device_id)?;
    }

    let session_ids = collect_text_col(
        &tx,
        "SELECT id FROM study_sessions
         WHERE status IN ('submitted', 'abandoned')
         ORDER BY started_epoch_ms ASC, id ASC",
    )?;
    for id in &session_ids {
        enqueue_completed_session_by_id(&tx, id, now_ms)?;
    }

    let log_ids = collect_text_col(
        &tx,
        "SELECT l.id
         FROM srs_review_logs AS l
         JOIN srs_cards AS sc ON sc.card_id = l.card_id
         LEFT JOIN flashcards AS f ON f.id = sc.flashcard_id
         WHERE sc.flashcard_id IS NULL OR f.deleted_at_ms IS NULL
         ORDER BY l.review_epoch_ms ASC, l.created_ms ASC, l.id ASC",
    )?;
    for id in &log_ids {
        enqueue_srs_review_log_by_id(&tx, id, now_ms)?;
    }

    let suspended_cards = collect_text_col(
        &tx,
        "SELECT sc.card_id
         FROM srs_cards AS sc
         LEFT JOIN flashcards AS f ON f.id = sc.flashcard_id
         WHERE sc.is_suspended = 1
           AND (sc.flashcard_id IS NULL OR f.deleted_at_ms IS NULL)
         ORDER BY sc.updated_ms ASC, sc.card_id ASC",
    )?;
    for id in &suspended_cards {
        enqueue_srs_card_suspended_by_id(&tx, id, now_ms)?;
    }

    let after_count: i64 = tx.query_row("SELECT COUNT(*) FROM sync_outbox", [], |r| r.get(0))?;
    tx.commit()?;

    Ok(usize::try_from((after_count - before_count).max(0)).unwrap_or(0))
}

fn collect_text_col(conn: &Connection, sql: &str) -> Result<Vec<String>, SyncError> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    rows.collect::<Result<Vec<_>, _>>().map_err(SyncError::from)
}
