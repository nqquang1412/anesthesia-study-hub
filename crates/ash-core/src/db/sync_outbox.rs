use std::collections::BTreeSet;
use std::fmt::Write as _;

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::db::DbError;

/// Fixed UUIDv5 namespace for deterministic Anesthesia Study Hub sync event IDs.
pub const ASH_SYNC_UUID_NAMESPACE: Uuid = Uuid::from_bytes([
    0x7c, 0x3b, 0x91, 0x4e, 0x2f, 0x84, 0x4b, 0x9a, 0x9e, 0x12, 0x6d, 0x05, 0x88, 0x4c, 0xa1, 0x37,
]);

/// Computes lowercase SHA-256 hex digest of raw bytes.
pub fn sha256_hex_bytes(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

/// Recursively sorts JSON object keys so `payload_json` & `payload_sha256` are deterministic.
pub fn sort_json_value_keys(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(sort_json_value_keys).collect()),
        Value::Object(map) => {
            let mut sorted = Map::new();
            let mut entries: Vec<(&String, &Value)> = map.iter().collect();
            entries.sort_by_key(|(k, _)| *k);
            for (k, v) in entries {
                sorted.insert(k.clone(), sort_json_value_keys(v));
            }
            Value::Object(sorted)
        }
        other => other.clone(),
    }
}

/// Serializes `value` into key-sorted canonical compact JSON + lowercase SHA-256 hex digest.
pub fn canonical_json_and_sha256(value: &Value) -> Result<(String, String), DbError> {
    let sorted = sort_json_value_keys(value);
    let json_text = serde_json::to_string(&sorted)
        .map_err(|_| DbError::InvalidInput("failed to serialize canonical sync payload"))?;
    let sha = sha256_hex_bytes(json_text.as_bytes());
    Ok((json_text, sha))
}

/// Computes a deterministic UUIDv5 string for a sync outbox event.
pub fn deterministic_sync_event_id(
    namespace: &str,
    event_type: &str,
    entity_key: &str,
    version_tag: &str,
) -> String {
    let composite = format!("{namespace}\0{event_type}\0{entity_key}\0{version_tag}");
    Uuid::new_v5(&ASH_SYNC_UUID_NAMESPACE, composite.as_bytes()).to_string()
}

/// Ensures `sync_device_state (singleton_id = 1)` exists and returns its `device_id`.
///
/// NOTE: Intentionally NOT called in `open_database()` so tests inserting custom
/// `sync_device_state` rows retain full control.
pub fn ensure_sync_device_state(conn: &Connection, now_ms: i64) -> Result<String, DbError> {
    if now_ms < 0 {
        return Err(DbError::InvalidInput("now_ms must be non-negative"));
    }

    if let Some(existing) = conn
        .query_row(
            "SELECT device_id FROM sync_device_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?
    {
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }

    let device_id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT OR IGNORE INTO sync_device_state (
            singleton_id, device_id, sync_status, last_outbox_seq, updated_ms
         ) VALUES (1, ?1, 'disabled', 0, ?2)",
        params![&device_id, now_ms],
    )?;

    conn.query_row(
        "SELECT device_id FROM sync_device_state WHERE singleton_id = 1",
        [],
        |row| row.get(0),
    )
    .map_err(DbError::from)
}

/// Marks sync as `paused_after_restore` if sync was previously configured (non-disabled or Drive-linked).
pub fn mark_sync_paused_after_restore(conn: &Connection, now_ms: i64) -> Result<bool, DbError> {
    if now_ms < 0 {
        return Err(DbError::InvalidInput("now_ms must be non-negative"));
    }

    // A restored snapshot can be older than the last immutable Drive batch.
    // Allocate a fresh stream for future edits, keeping queued events unchanged.
    if conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='study_resource_identity')",[],|r|r.get::<_,bool>(0))? {
        conn.execute("INSERT OR REPLACE INTO study_resource_identity VALUES(1,?)",[Uuid::new_v4().to_string()])?;
    }
    let state: Option<(String, Option<String>)> = conn
        .query_row(
            "SELECT sync_status, drive_folder_id FROM sync_device_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;

    let Some((sync_status, drive_folder_id)) = state else {
        return Ok(false);
    };
    if sync_status == "disabled" && drive_folder_id.is_none() {
        return Ok(false);
    }

    conn.execute(
        "UPDATE sync_device_state
         SET sync_status = 'paused_after_restore',
             last_error_code = 'restored_from_backup',
             updated_ms = MAX(updated_ms, ?1)
         WHERE singleton_id = 1",
        params![now_ms],
    )?;
    Ok(true)
}

/// Appends a deterministic outbox event inside the active transaction when `sync_device_state` exists.
/// Returns `Ok(None)` when `sync_device_state` has not been initialized yet.
#[allow(clippy::too_many_arguments)]
pub fn enqueue_outbox_event_if_initialized(
    conn: &Connection,
    namespace: &str,
    event_type: &str,
    entity_key: &str,
    version_tag: &str,
    payload: &Value,
    required_blobs: &[String],
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    if created_ms < 0 {
        return Err(DbError::InvalidInput("created_ms must be non-negative"));
    }
    if namespace.trim().is_empty() || event_type.trim().is_empty() || entity_key.trim().is_empty() {
        return Err(DbError::InvalidInput(
            "sync outbox namespace, event_type, and entity_key must not be empty",
        ));
    }

    let initialized: Option<i64> = conn
        .query_row(
            "SELECT last_outbox_seq FROM sync_device_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    let Some(_) = initialized else {
        return Ok(None);
    };

    let (payload_json, payload_sha256) = canonical_json_and_sha256(payload)?;
    let is_mutable_lww = matches!(
        event_type,
        "deck_upsert"
            | "flashcard_upsert"
            | "book_metadata"
            | "book_reading_progress"
            | "bookmark_upsert"
            | "highlight_upsert"
            | "card_suspended"
    );
    let effective_version_tag = if is_mutable_lww {
        format!("{version_tag}:{payload_sha256}")
    } else {
        version_tag.to_string()
    };
    let event_id = deterministic_sync_event_id(
        namespace,
        event_type,
        entity_key,
        &effective_version_tag,
    );
    let already_queued: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM sync_outbox WHERE event_id = ?1",
            params![&event_id],
            |row| row.get(0),
        )
        .optional()?;
    if already_queued.is_some() {
        return Ok(Some(event_id));
    }
    let unique_blobs: BTreeSet<String> = required_blobs
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .collect();
    let blobs_vec: Vec<String> = unique_blobs.into_iter().collect();
    let required_blobs_json = serde_json::to_string(&blobs_vec)
        .map_err(|_| DbError::InvalidInput("failed to serialize required_blob_sha256s_json"))?;

    conn.execute(
        "UPDATE sync_device_state
         SET last_outbox_seq = last_outbox_seq + 1,
             updated_ms = MAX(updated_ms, ?1)
         WHERE singleton_id = 1",
        params![created_ms],
    )?;
    let next_seq: i64 = conn.query_row(
        "SELECT last_outbox_seq FROM sync_device_state WHERE singleton_id = 1",
        [],
        |row| row.get(0),
    )?;

    conn.execute(
        "INSERT INTO sync_outbox (
            event_id, device_seq, namespace, event_type, entity_key,
            payload_json, payload_sha256, required_blob_sha256s_json, created_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            &event_id,
            next_seq,
            namespace,
            event_type,
            entity_key,
            &payload_json,
            &payload_sha256,
            &required_blobs_json,
            created_ms,
        ],
    )?;

    Ok(Some(event_id))
}

pub fn enqueue_deck_upsert_by_id(
    conn: &Connection,
    deck_id: &str,
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    type DeckSyncRow = (String, Option<String>, Option<String>, i64, i64, i64, i64);
    let row: Option<DeckSyncRow> = conn
        .query_row(
            "SELECT name, description, color_token, sort_order, is_default, created_ms, updated_ms
             FROM flashcard_decks
             WHERE id = ?1 AND deleted_at_ms IS NULL",
            params![deck_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()?;
    let Some((name, description, color_token, sort_order, is_default, rec_created_ms, updated_ms)) = row
    else {
        return Ok(None);
    };

    let payload = json!({
        "id": deck_id,
        "name": name,
        "description": description,
        "colorToken": color_token,
        "sortOrder": sort_order,
        "isDefault": is_default != 0,
        "createdMs": rec_created_ms,
        "updatedMs": updated_ms,
    });
    enqueue_outbox_event_if_initialized(
        conn,
        "flashcards",
        "deck_upsert",
        &format!("deck:{deck_id}"),
        &updated_ms.to_string(),
        &payload,
        &[],
        created_ms.max(updated_ms),
    )
}

pub fn enqueue_flashcard_upsert_by_id(
    conn: &Connection,
    flashcard_id: &str,
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    type FlashcardRow = (
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        String,
        String,
        String,
        Option<i64>,
        Option<String>,
        i64,
        i64,
    );
    let row: Option<FlashcardRow> = conn
        .query_row(
            "SELECT deck_id, card_type, front, back, cloze_template, extra_note,
                    image_refs_json, source_kind, source_ref_json, source_question_id,
                    source_highlight_id, created_ms, updated_ms
             FROM flashcards
             WHERE id = ?1 AND deleted_at_ms IS NULL",
            params![flashcard_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                ))
            },
        )
        .optional()?;
    let Some((
        deck_id,
        card_type,
        front,
        back,
        cloze_template,
        extra_note,
        image_refs_json,
        source_kind,
        source_ref_json,
        source_question_id,
        source_highlight_id,
        rec_created_ms,
        updated_ms,
    )) = row
    else {
        return Ok(None);
    };

    let image_refs: Value = serde_json::from_str(&image_refs_json).unwrap_or_else(|_| json!([]));
    let mut source_ref: Value = serde_json::from_str(&source_ref_json).unwrap_or_else(|_| json!({}));
    let pending = crate::flashcards::store::take_pending_source(&mut source_ref);

    let mut required_blobs = Vec::new();
    if let Some(arr) = image_refs.as_array() {
        for item in arr {
            if let Some(sha) = item.get("sha256").and_then(Value::as_str) {
                required_blobs.push(sha.to_string());
            }
        }
    }

    let source_question_key: Option<Value> = if let Some(qid) = source_question_id {
        conn.query_row(
            "SELECT qs.provider_key, qs.catalog_external_id, q.external_id
             FROM questions AS q
             JOIN qbank_sources AS qs ON qs.id = q.source_id
             WHERE q.id = ?1",
            params![qid],
            |r| {
                Ok(json!({
                    "providerKey": r.get::<_, String>(0)?,
                    "catalogExternalId": r.get::<_, String>(1)?,
                    "externalId": r.get::<_, String>(2)?,
                }))
            },
        )
        .optional()?
    } else if source_kind == "qbank" {
        pending.as_ref().and_then(|key| {
            let provider = key["providerKey"].as_str()?;
            let catalog = key["catalogExternalId"].as_str()?;
            let external = key["externalId"].as_str()?;
            Some(json!({
                "providerKey": provider,
                "catalogExternalId": catalog,
                "externalId": external,
            }))
        })
    } else {
        None
    };
    let source_highlight_id = source_highlight_id.as_deref().or_else(|| {
        pending.as_ref()
            .filter(|_| source_kind == "library_highlight")
            .and_then(|key| key["highlightId"].as_str())
    });

    let payload = json!({
        "id": flashcard_id,
        "deckId": deck_id,
        "cardType": card_type,
        "front": front,
        "back": back,
        "clozeTemplate": cloze_template,
        "extraNote": extra_note,
        "imageRefs": image_refs,
        "sourceKind": source_kind,
        "sourceRef": source_ref,
        "sourceQuestionKey": source_question_key,
        "sourceHighlightId": source_highlight_id,
        "createdMs": rec_created_ms,
        "updatedMs": updated_ms,
    });
    enqueue_outbox_event_if_initialized(
        conn,
        "flashcards",
        "flashcard_upsert",
        &format!("flashcard:{flashcard_id}"),
        &updated_ms.to_string(),
        &payload,
        &required_blobs,
        created_ms.max(updated_ms),
    )
}

pub fn enqueue_book_metadata_by_id(
    conn: &Connection,
    book_id: &str,
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    let row: Option<(String, String, String, String, i32, i64)> = conn
        .query_row(
            "SELECT file_sha256, title, authors, citation_aliases_json, page_label_offset, updated_ms
             FROM library_books
             WHERE id = ?1",
            params![book_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .optional()?;
    let Some((file_sha256, title, authors, aliases_json, page_label_offset, updated_ms)) = row else {
        return Ok(None);
    };

    let citation_aliases: Value = serde_json::from_str(&aliases_json).unwrap_or_else(|_| json!([]));
    let payload = json!({
        "bookId": book_id,
        "fileSha256": file_sha256,
        "title": title,
        "authors": authors,
        "citationAliases": citation_aliases,
        "pageLabelOffset": page_label_offset,
        "updatedMs": updated_ms,
    });
    enqueue_outbox_event_if_initialized(
        conn,
        "library",
        "book_metadata",
        &format!("book:{book_id}"),
        &updated_ms.to_string(),
        &payload,
        &[],
        created_ms.max(updated_ms),
    )
}

pub fn enqueue_reading_position_by_book_id(
    conn: &Connection,
    book_id: &str,
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    let row: Option<(String, i64, i32, i32, i64)> = conn
        .query_row(
            "SELECT lb.file_sha256, rp.page_index, rp.scroll_offset_permille, rp.zoom_permille, rp.updated_ms
             FROM reading_positions AS rp
             JOIN library_books AS lb ON lb.id = rp.book_id
             WHERE rp.book_id = ?1",
            params![book_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((file_sha256, page_index, scroll_offset_permille, zoom_permille, updated_ms)) = row
    else {
        return Ok(None);
    };

    let payload = json!({
        "bookId": book_id,
        "bookFileSha256": file_sha256,
        "pageIndex": page_index,
        "scrollOffsetPermille": scroll_offset_permille,
        "zoomPermille": zoom_permille,
        "updatedMs": updated_ms,
    });
    enqueue_outbox_event_if_initialized(
        conn,
        "library",
        "reading_position",
        &format!("reading:{book_id}"),
        &updated_ms.to_string(),
        &payload,
        &[],
        created_ms.max(updated_ms),
    )
}

pub fn enqueue_bookmark_upsert_by_id(
    conn: &Connection,
    bookmark_id: &str,
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    let row: Option<(String, String, i64, String, i64, i64)> = conn
        .query_row(
            "SELECT bm.book_id, lb.file_sha256, bm.page_index, bm.label, bm.created_ms, bm.updated_ms
             FROM library_bookmarks AS bm
             JOIN library_books AS lb ON lb.id = bm.book_id
             WHERE bm.id = ?1 AND bm.deleted_at_ms IS NULL",
            params![bookmark_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .optional()?;
    let Some((book_id, book_file_sha256, page_index, label, rec_created_ms, updated_ms)) = row
    else {
        return Ok(None);
    };

    let payload = json!({
        "id": bookmark_id,
        "bookId": book_id,
        "bookFileSha256": book_file_sha256,
        "pageIndex": page_index,
        "label": label,
        "createdMs": rec_created_ms,
        "updatedMs": updated_ms,
    });
    enqueue_outbox_event_if_initialized(
        conn,
        "library",
        "bookmark_upsert",
        &format!("bookmark:{bookmark_id}"),
        &updated_ms.to_string(),
        &payload,
        &[],
        created_ms.max(updated_ms),
    )
}

pub fn enqueue_highlight_upsert_by_id(
    conn: &Connection,
    highlight_id: &str,
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    type HighlightRow = (
        String,
        String,
        i64,
        String,
        String,
        String,
        String,
        String,
        i64,
        i64,
    );
    let row: Option<HighlightRow> = conn
        .query_row(
            "SELECT hl.book_id, lb.file_sha256, hl.page_index, hl.rects_json, hl.color_key,
                    hl.quoted_text, hl.note_text, hl.term_tags_json, hl.created_ms, hl.updated_ms
             FROM library_highlights AS hl
             JOIN library_books AS lb ON lb.id = hl.book_id
             WHERE hl.id = ?1 AND hl.deleted_at_ms IS NULL",
            params![highlight_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                ))
            },
        )
        .optional()?;
    let Some((
        book_id,
        book_file_sha256,
        page_index,
        rects_json,
        color_key,
        quoted_text,
        note_text,
        term_tags_json,
        rec_created_ms,
        updated_ms,
    )) = row
    else {
        return Ok(None);
    };

    let rects: Value = serde_json::from_str(&rects_json).unwrap_or_else(|_| json!([]));
    let term_tags: Value = serde_json::from_str(&term_tags_json).unwrap_or_else(|_| json!([]));
    let payload = json!({
        "id": highlight_id,
        "bookId": book_id,
        "bookFileSha256": book_file_sha256,
        "pageIndex": page_index,
        "rects": rects,
        "colorKey": color_key,
        "quotedText": quoted_text,
        "noteText": note_text,
        "termTags": term_tags,
        "createdMs": rec_created_ms,
        "updatedMs": updated_ms,
    });
    enqueue_outbox_event_if_initialized(
        conn,
        "library",
        "highlight_upsert",
        &format!("highlight:{highlight_id}"),
        &updated_ms.to_string(),
        &payload,
        &[],
        created_ms.max(updated_ms),
    )
}

pub fn enqueue_tombstone_event(
    conn: &Connection,
    entity_kind: &str,
    entity_id: &str,
    deleted_at_ms: i64,
    source_device_id: &str,
) -> Result<Option<String>, DbError> {
    let (namespace, event_type, prefix) = match entity_kind {
        "library_bookmark" => ("library", "bookmark_tombstone", "bookmark"),
        "library_highlight" => ("library", "highlight_tombstone", "highlight"),
        "flashcard_deck" => ("flashcards", "deck_tombstone", "deck"),
        "flashcard" => ("flashcards", "flashcard_tombstone", "flashcard"),
        _ => return Err(DbError::InvalidInput("unsupported tombstone entity_kind")),
    };
    let payload = json!({
        "entityKind": entity_kind,
        "id": entity_id,
        "deletedAtMs": deleted_at_ms,
        "sourceDeviceId": source_device_id,
    });
    enqueue_outbox_event_if_initialized(
        conn,
        namespace,
        event_type,
        &format!("{prefix}:{entity_id}"),
        &format!("del:{deleted_at_ms}"),
        &payload,
        &[],
        deleted_at_ms,
    )
}

pub fn enqueue_completed_session_by_id(
    conn: &Connection,
    session_id: &str,
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    type SessionSyncRow = (
        String,
        String,
        String,
        String,
        i64,
        i32,
        i32,
        Option<i32>,
        i64,
        Option<i64>,
        i64,
        Option<i64>,
        Option<i64>,
        Option<String>,
        i32,
        i32,
        i32,
        i32,
        String,
        String,
    );

    let row: Option<SessionSyncRow> = conn
        .query_row(
            "SELECT mode, status, title, filter_snapshot_json, keep_case_order, total_items,
                    current_item_ordinal, time_limit_seconds, started_epoch_ms, deadline_epoch_ms,
                    last_observed_epoch_ms, submitted_epoch_ms, abandoned_epoch_ms,
                    submission_reason, answered_count, correct_count, incorrect_count,
                    unanswered_count, created_at_utc, updated_at_utc
             FROM study_sessions
             WHERE id = ?1 AND status IN ('submitted', 'abandoned')",
            params![session_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                    r.get(15)?,
                    r.get(16)?,
                    r.get(17)?,
                    r.get(18)?,
                    r.get(19)?,
                ))
            },
        )
        .optional()?;

    let Some((
        mode,
        status,
        title,
        filter_snapshot_json,
        keep_case_order,
        total_items,
        current_item_ordinal,
        time_limit_seconds,
        started_epoch_ms,
        deadline_epoch_ms,
        last_observed_epoch_ms,
        submitted_epoch_ms,
        abandoned_epoch_ms,
        submission_reason,
        answered_count,
        correct_count,
        incorrect_count,
        unanswered_count,
        created_at_utc,
        updated_at_utc,
    )) = row
    else {
        return Ok(None);
    };

    let mut stmt = conn.prepare(
        "SELECT
            ssi.item_ordinal,
            qs.provider_key,
            qs.catalog_external_id,
            q.external_id,
            qr.presentation_sha256,
            ssi.draft_option_ordinal,
            ssi.is_flagged,
            ssi.is_submitted,
            ssi.updated_at_utc,
            aa.selected_option_ordinal,
            aa.is_correct,
            aa.is_unanswered,
            aa.active_focus_ms,
            aa.was_flagged,
            aa.submitted_epoch_ms,
            aa.submitted_at_utc
         FROM study_session_items AS ssi
         JOIN questions AS q ON q.id = ssi.question_id
         JOIN qbank_sources AS qs ON qs.id = q.source_id
         JOIN question_revisions AS qr ON qr.id = ssi.question_revision_id
         LEFT JOIN answer_attempts AS aa ON aa.session_item_id = ssi.id
         WHERE ssi.session_id = ?1
         ORDER BY ssi.item_ordinal ASC",
    )?;
    let items: Vec<Value> = stmt
        .query_map(params![session_id], |r| {
            let attempt_submitted_ms: Option<i64> = r.get(14)?;
            let attempt = if let Some(sub_ms) = attempt_submitted_ms {
                let selected_opt: Option<i32> = r.get(9)?;
                let is_correct: i64 = r.get(10)?;
                let is_unanswered: i64 = r.get(11)?;
                let active_focus_ms: i64 = r.get(12)?;
                let was_flagged: i64 = r.get(13)?;
                let submitted_at_utc: String = r.get(15)?;
                Some(json!({
                    "selectedOptionOrdinal": selected_opt,
                    "isCorrect": is_correct != 0,
                    "isUnanswered": is_unanswered != 0,
                    "activeFocusMs": active_focus_ms,
                    "wasFlagged": was_flagged != 0,
                    "submittedEpochMs": sub_ms,
                    "submittedAtUtc": submitted_at_utc,
                }))
            } else {
                None
            };
            Ok(json!({
                "itemOrdinal": r.get::<_, i32>(0)?,
                "providerKey": r.get::<_, String>(1)?,
                "catalogExternalId": r.get::<_, String>(2)?,
                "questionExternalId": r.get::<_, String>(3)?,
                "revisionPresentationSha256": r.get::<_, String>(4)?,
                "draftOptionOrdinal": r.get::<_, Option<i32>>(5)?,
                "isFlagged": r.get::<_, i64>(6)? != 0,
                "isSubmitted": r.get::<_, i64>(7)? != 0,
                "updatedAtUtc": r.get::<_, String>(8)?,
                "attempt": attempt,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let filter_snapshot: Value =
        serde_json::from_str(&filter_snapshot_json).unwrap_or_else(|_| json!({}));
    let terminal_ts = submitted_epoch_ms
        .or(abandoned_epoch_ms)
        .unwrap_or(last_observed_epoch_ms);
    let version_tag = format!("{status}:{terminal_ts}");
    let payload = json!({
        "id": session_id,
        "mode": mode,
        "status": status,
        "title": title,
        "filterSnapshot": filter_snapshot,
        "keepCaseOrder": keep_case_order != 0,
        "totalItems": total_items,
        "currentItemOrdinal": current_item_ordinal,
        "timeLimitSeconds": time_limit_seconds,
        "startedEpochMs": started_epoch_ms,
        "deadlineEpochMs": deadline_epoch_ms,
        "lastObservedEpochMs": last_observed_epoch_ms,
        "submittedEpochMs": submitted_epoch_ms,
        "abandonedEpochMs": abandoned_epoch_ms,
        "submissionReason": submission_reason,
        "answeredCount": answered_count,
        "correctCount": correct_count,
        "incorrectCount": incorrect_count,
        "unansweredCount": unanswered_count,
        "createdAtUtc": created_at_utc,
        "updatedAtUtc": updated_at_utc,
        "items": items,
    });
    enqueue_outbox_event_if_initialized(
        conn,
        "qbank",
        "session_completed",
        &format!("session:{session_id}"),
        &version_tag,
        &payload,
        &[],
        created_ms.max(terminal_ts),
    )
}

pub fn enqueue_srs_review_log_by_id(
    conn: &Connection,
    log_id: &str,
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    type LogJoinRow = (
        String,
        String,
        Option<i64>,
        Option<String>,
        Option<i64>,
        i64,
        String,
        Option<String>,
        Option<i64>,
        i32,
        String,
        String,
        String,
        f64,
        f64,
        f64,
        f64,
        f64,
        i64,
        i64,
        i64,
        Option<i64>,
        String,
        Option<String>,
        i64,
    );

    let row: Option<LogJoinRow> = conn
        .query_row(
            "SELECT
                l.card_id, sc.card_kind, sc.question_id, sc.flashcard_id, sc.pinned_revision_id,
                sc.created_ms, l.idempotency_key, l.supersedes_log_id, l.attempt_id,
                l.rating, l.rating_source, l.state_before, l.state_after,
                l.stability_before, l.stability_after, l.difficulty_before, l.difficulty_after,
                l.elapsed_days, l.scheduled_days, l.review_epoch_ms, l.due_epoch_ms_after,
                l.active_focus_ms, l.scheduler_version, l.source_device_id, l.created_ms
             FROM srs_review_logs AS l
             JOIN srs_cards AS sc ON sc.card_id = l.card_id
             WHERE l.id = ?1",
            params![log_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                    r.get(15)?,
                    r.get(16)?,
                    r.get(17)?,
                    r.get(18)?,
                    r.get(19)?,
                    r.get(20)?,
                    r.get(21)?,
                    r.get(22)?,
                    r.get(23)?,
                    r.get(24)?,
                ))
            },
        )
        .optional()?;

    let Some((
        card_id,
        card_kind,
        question_id,
        flashcard_id,
        pinned_revision_id,
        card_created_ms,
        idempotency_key,
        supersedes_log_id,
        attempt_id,
        rating,
        rating_source,
        state_before,
        state_after,
        stability_before,
        stability_after,
        difficulty_before,
        difficulty_after,
        elapsed_days,
        scheduled_days,
        review_epoch_ms,
        due_epoch_ms_after,
        active_focus_ms,
        scheduler_version,
        source_device_id,
        log_created_ms,
    )) = row
    else {
        return Ok(None);
    };

    let question_key: Option<Value> = if let Some(qid) = question_id {
        conn.query_row(
            "SELECT qs.provider_key, qs.catalog_external_id, q.external_id, qr.presentation_sha256
             FROM questions AS q
             JOIN qbank_sources AS qs ON qs.id = q.source_id
             JOIN question_heads AS qh ON qh.question_id = q.id
             JOIN question_revisions AS qr ON qr.id = COALESCE(?2, qh.active_revision_id)
             WHERE q.id = ?1",
            params![qid, pinned_revision_id],
            |r| {
                Ok(json!({
                    "providerKey": r.get::<_, String>(0)?,
                    "catalogExternalId": r.get::<_, String>(1)?,
                    "externalId": r.get::<_, String>(2)?,
                    "revisionPresentationSha256": r.get::<_, String>(3)?,
                }))
            },
        )
        .optional()?
    } else {
        None
    };

    let attempt_ref: Option<(String, i32)> = if let Some(aid) = attempt_id {
        conn.query_row(
            "SELECT aa.session_id, ssi.item_ordinal
             FROM answer_attempts AS aa
             JOIN study_session_items AS ssi ON ssi.id = aa.session_item_id
             WHERE aa.id = ?1",
            params![aid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
    } else {
        None
    };

    let payload = json!({
        "id": log_id,
        "cardId": card_id,
        "cardKind": card_kind,
        "flashcardId": flashcard_id,
        "questionKey": question_key,
        "cardCreatedMs": card_created_ms,
        "idempotencyKey": idempotency_key,
        "supersedesLogId": supersedes_log_id,
        "attemptSessionId": attempt_ref.as_ref().map(|x| x.0.clone()),
        "attemptItemOrdinal": attempt_ref.as_ref().map(|x| x.1),
        "rating": rating,
        "ratingSource": rating_source,
        "stateBefore": state_before,
        "stateAfter": state_after,
        "stabilityBefore": stability_before,
        "stabilityAfter": stability_after,
        "difficultyBefore": difficulty_before,
        "difficultyAfter": difficulty_after,
        "elapsedDays": elapsed_days,
        "scheduledDays": scheduled_days,
        "reviewEpochMs": review_epoch_ms,
        "dueEpochMsAfter": due_epoch_ms_after,
        "activeFocusMs": active_focus_ms,
        "schedulerVersion": scheduler_version,
        "sourceDeviceId": source_device_id,
        "createdMs": log_created_ms,
    });
    enqueue_outbox_event_if_initialized(
        conn,
        "srs",
        "review_log",
        &format!("srs_log:{log_id}"),
        log_id,
        &payload,
        &[],
        created_ms.max(log_created_ms),
    )
}

pub fn enqueue_srs_card_suspended_by_id(
    conn: &Connection,
    card_id: &str,
    created_ms: i64,
) -> Result<Option<String>, DbError> {
    type SrsSuspendRow = (String, Option<i64>, Option<String>, i64, i64);
    let row: Option<SrsSuspendRow> = conn
        .query_row(
            "SELECT card_kind, question_id, flashcard_id, is_suspended, updated_ms
             FROM srs_cards
             WHERE card_id = ?1",
            params![card_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((card_kind, question_id, flashcard_id, is_suspended, updated_ms)) = row else {
        return Ok(None);
    };

    let question_key: Option<Value> = if let Some(qid) = question_id {
        conn.query_row(
            "SELECT qs.provider_key, qs.catalog_external_id, q.external_id
             FROM questions AS q
             JOIN qbank_sources AS qs ON qs.id = q.source_id
             WHERE q.id = ?1",
            params![qid],
            |r| {
                Ok(json!({
                    "providerKey": r.get::<_, String>(0)?,
                    "catalogExternalId": r.get::<_, String>(1)?,
                    "externalId": r.get::<_, String>(2)?,
                }))
            },
        )
        .optional()?
    } else {
        None
    };

    let payload = json!({
        "cardId": card_id,
        "cardKind": card_kind,
        "flashcardId": flashcard_id,
        "questionKey": question_key,
        "isSuspended": is_suspended != 0,
        "updatedMs": updated_ms,
    });
    let version_tag = format!("{updated_ms}:{}", is_suspended != 0);
    enqueue_outbox_event_if_initialized(
        conn,
        "srs",
        "card_suspended",
        &format!("srs_suspend:{card_id}"),
        &version_tag,
        &payload,
        &[],
        created_ms.max(updated_ms),
    )
}
