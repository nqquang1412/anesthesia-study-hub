use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use ash_core::db::{
    TOMBSTONE_TTL_MS, canonical_json_and_sha256, ensure_sync_device_state, fts, sha256_hex_bytes,
};
use ash_core::flashcards::media::ingest_flashcard_image_bytes;
use ash_core::flashcards::store::{
    DEFAULT_DECK_ID, FLASHCARD_FTS_ENTITY_KIND, PENDING_SOURCE_KEY, get_flashcard,
    relink_pending_questions, same_source_ref, take_pending_source, upsert_flashcard_fts,
};
use ash_core::flashcards::{FlashcardCardType, FlashcardSourceKind};
use ash_core::library::store::{
    LIBRARY_BOOKMARK_FTS_ENTITY_KIND, LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND, LibraryBookmarkRecord,
    LibraryHighlightRecord, NormalizedHighlightRect, get_library_book, upsert_book_fts,
    upsert_bookmark_fts, upsert_highlight_fts,
};
use ash_core::srs::{
    RatingSource, SrsCardStateKind, SrsRating, ensure_flashcard_srs_card, ensure_qbank_srs_card,
    flashcard_card_id, qbank_card_id, recompute_srs_card_from_logs_in_tx,
};
use ash_storage::StorageLayout;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::SyncError;
use crate::model::{
    DeferredSyncSourceDto, SYNC_FORMAT_V1, SYNC_SCHEMA_VERSION, SyncApplyReport, SyncEnvelope,
    SyncEventRecord, ensure_event_has_no_forbidden_payload,
};

struct DeferredInfo {
    kind: &'static str,
    key: String,
    label: String,
}

enum ApplyOutcome {
    Applied,
    Skipped,
    Deferred(DeferredInfo),
}

fn short_prefix(raw: &str) -> String {
    raw.trim().chars().take(8).collect()
}

fn is_fallback_deferred_label(label: &str) -> bool {
    let trimmed = label.trim();
    trimmed.is_empty()
        || trimmed.starts_with("Sách PDF (")
        || trimmed.starts_with("Ảnh thẻ ghi nhớ (")
        || trimmed.starts_with("Thẻ ghi nhớ (")
        || trimmed.starts_with("Lịch sử ôn tập gốc (")
}

fn record_deferred_source(
    map: &mut BTreeMap<(String, String), DeferredSyncSourceDto>,
    kind: &str,
    key: String,
    label: String,
) {
    let clean_key = if key.trim().is_empty() {
        "unknown".to_string()
    } else {
        key
    };
    let map_key = (kind.to_string(), clean_key.clone());
    match map.get_mut(&map_key) {
        Some(existing) => {
            existing.event_count += 1;
            if is_fallback_deferred_label(&existing.label) && !is_fallback_deferred_label(&label) {
                existing.label = label;
            }
        }
        None => {
            map.insert(
                map_key,
                DeferredSyncSourceDto {
                    kind: kind.to_string(),
                    key: clean_key,
                    label,
                    event_count: 1,
                },
            );
        }
    }
}

pub fn merge_apply_report(dst: &mut SyncApplyReport, src: &SyncApplyReport) {
    dst.envelopes_processed += src.envelopes_processed;
    dst.events_applied += src.events_applied;
    dst.events_skipped += src.events_skipped;
    dst.events_deferred += src.events_deferred;
    dst.blobs_imported += src.blobs_imported;
    dst.fsrs_cards_replayed += src.fsrs_cards_replayed;
    dst.sessions_imported += src.sessions_imported;

    if src.deferred_sources.is_empty() {
        return;
    }

    let mut merged: BTreeMap<(String, String), DeferredSyncSourceDto> = BTreeMap::new();
    for existing in dst.deferred_sources.drain(..) {
        merged.insert((existing.kind.clone(), existing.key.clone()), existing);
    }
    for item in &src.deferred_sources {
        let map_key = (item.kind.clone(), item.key.clone());
        match merged.get_mut(&map_key) {
            Some(existing) => {
                existing.event_count += item.event_count;
                if is_fallback_deferred_label(&existing.label)
                    && !is_fallback_deferred_label(&item.label)
                {
                    existing.label = item.label.clone();
                }
            }
            None => {
                merged.insert(map_key, item.clone());
            }
        }
    }
    dst.deferred_sources = merged.into_values().collect();
}

fn deferred_book_info(
    book_id: &str,
    file_sha256: &str,
    explicit_title: Option<&str>,
    book_title_by_sha: &HashMap<String, String>,
    book_title_by_id: &HashMap<String, String>,
) -> DeferredInfo {
    let sha_clean = file_sha256.trim().to_ascii_lowercase();
    let id_clean = book_id.trim();
    let key = if !sha_clean.is_empty() {
        sha_clean.clone()
    } else {
        id_clean.to_string()
    };
    let label = explicit_title
        .map(|t| fts::normalize_vietnamese_nfc(t.trim()))
        .filter(|t| !t.is_empty())
        .or_else(|| {
            if !sha_clean.is_empty() {
                book_title_by_sha.get(&sha_clean).cloned()
            } else {
                None
            }
        })
        .or_else(|| {
            if !id_clean.is_empty() {
                book_title_by_id.get(id_clean).cloned()
            } else {
                None
            }
        })
        .unwrap_or_else(|| format!("Sách PDF ({})", short_prefix(&key)));
    DeferredInfo {
        kind: "book",
        key,
        label,
    }
}

fn deferred_qbank_info(key: &QuestionLookupKey) -> DeferredInfo {
    let composite = format!(
        "{}:{}:{}",
        key.provider_key, key.catalog_external_id, key.external_id
    );
    let label = format!(
        "Gói câu hỏi {} / {} (câu {})",
        key.provider_key, key.catalog_external_id, key.external_id
    );
    DeferredInfo {
        kind: "qbank",
        key: composite,
        label,
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeckUpsertPayload {
    id: String,
    name: String,
    description: Option<String>,
    color_token: Option<String>,
    sort_order: i64,
    is_default: bool,
    created_ms: i64,
    updated_ms: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QuestionLookupKey {
    provider_key: String,
    catalog_external_id: String,
    #[serde(alias = "questionExternalId")]
    external_id: String,
    revision_presentation_sha256: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlashcardUpsertPayload {
    id: String,
    deck_id: String,
    card_type: String,
    front: String,
    back: String,
    cloze_template: Option<String>,
    extra_note: Option<String>,
    image_refs: Value,
    source_kind: String,
    source_ref: Value,
    source_question_key: Option<QuestionLookupKey>,
    source_highlight_id: Option<String>,
    created_ms: i64,
    updated_ms: i64,
}

impl FlashcardUpsertPayload {
    fn pending_source(&self) -> Option<Value> {
        match self.source_kind.as_str() {
            "qbank" => self.source_question_key.as_ref().map(|key| {
                json!({
                    "providerKey": key.provider_key,
                    "catalogExternalId": key.catalog_external_id,
                    "externalId": key.external_id,
                })
            }),
            "library_highlight" => self.source_highlight_id.as_ref()
                .map(|id| json!({"highlightId": id})),
            _ => None,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TombstonePayload {
    entity_kind: String,
    id: String,
    deleted_at_ms: i64,
    source_device_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BookMetadataPayload {
    book_id: String,
    file_sha256: String,
    title: String,
    authors: String,
    citation_aliases: Value,
    page_label_offset: i32,
    updated_ms: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingPositionPayload {
    book_id: String,
    book_file_sha256: String,
    page_index: i64,
    scroll_offset_permille: i32,
    zoom_permille: i32,
    updated_ms: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BookmarkUpsertPayload {
    id: String,
    book_id: String,
    book_file_sha256: String,
    page_index: u32,
    label: String,
    created_ms: i64,
    updated_ms: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HighlightUpsertPayload {
    id: String,
    book_id: String,
    book_file_sha256: String,
    page_index: u32,
    rects: Vec<NormalizedHighlightRect>,
    color_key: String,
    quoted_text: String,
    note_text: String,
    term_tags: Vec<String>,
    created_ms: i64,
    updated_ms: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionAttemptPayload {
    selected_option_ordinal: Option<i32>,
    is_unanswered: bool,
    active_focus_ms: i64,
    was_flagged: bool,
    submitted_epoch_ms: i64,
    submitted_at_utc: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionItemPayload {
    item_ordinal: i32,
    provider_key: String,
    catalog_external_id: String,
    question_external_id: String,
    revision_presentation_sha256: String,
    draft_option_ordinal: Option<i32>,
    is_flagged: bool,
    is_submitted: bool,
    updated_at_utc: String,
    attempt: Option<SessionAttemptPayload>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionCompletedPayload {
    id: String,
    mode: String,
    status: String,
    title: String,
    filter_snapshot: Value,
    keep_case_order: bool,
    total_items: i32,
    current_item_ordinal: i32,
    time_limit_seconds: Option<i32>,
    started_epoch_ms: i64,
    deadline_epoch_ms: Option<i64>,
    last_observed_epoch_ms: i64,
    submitted_epoch_ms: Option<i64>,
    abandoned_epoch_ms: Option<i64>,
    submission_reason: Option<String>,
    answered_count: i32,
    correct_count: i32,
    incorrect_count: i32,
    unanswered_count: i32,
    created_at_utc: String,
    updated_at_utc: String,
    items: Vec<SessionItemPayload>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewLogPayload {
    id: String,
    card_kind: String,
    flashcard_id: Option<String>,
    question_key: Option<QuestionLookupKey>,
    card_created_ms: i64,
    idempotency_key: String,
    supersedes_log_id: Option<String>,
    attempt_session_id: Option<String>,
    attempt_item_ordinal: Option<i32>,
    rating: i32,
    rating_source: String,
    state_before: String,
    state_after: String,
    stability_before: f64,
    stability_after: f64,
    difficulty_before: f64,
    difficulty_after: f64,
    elapsed_days: f64,
    scheduled_days: i64,
    review_epoch_ms: i64,
    due_epoch_ms_after: i64,
    active_focus_ms: Option<i64>,
    scheduler_version: String,
    source_device_id: Option<String>,
    created_ms: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CardSuspendedPayload {
    card_kind: String,
    flashcard_id: Option<String>,
    question_key: Option<QuestionLookupKey>,
    is_suspended: bool,
    updated_ms: i64,
}

/// Validates and merges a remote [`SyncEnvelope`] atomically into SQLite, replaying FSRS-5
/// states and enforcing LWW + 180-day tombstones and terminal-only QBank session semantics.
pub fn apply_sync_envelope<F>(
    conn: &mut Connection,
    layout: &StorageLayout,
    envelope: &SyncEnvelope,
    mut blob_loader: F,
    now_ms: i64,
) -> Result<SyncApplyReport, SyncError>
where
    F: FnMut(&str) -> Result<Option<Vec<u8>>, SyncError>,
{
    if now_ms < 0 {
        return Err(SyncError::InvalidInput("now_ms must be non-negative"));
    }
    if envelope.format != SYNC_FORMAT_V1 {
        return Err(SyncError::InvalidEnvelope(format!(
            "unsupported sync envelope format: {}",
            envelope.format
        )));
    }
    if envelope.schema_version != SYNC_SCHEMA_VERSION {
        return Err(SyncError::InvalidEnvelope(format!(
            "unsupported sync schema version: {}",
            envelope.schema_version
        )));
    }
    if envelope.source_device_id.trim().is_empty() {
        return Err(SyncError::InvalidEnvelope(
            "source_device_id must not be empty".into(),
        ));
    }

    for event in &envelope.events {
        ensure_event_has_no_forbidden_payload(event)?;
        let (_, computed_sha) = canonical_json_and_sha256(&event.payload)?;
        if computed_sha != event.payload_sha256 {
            return Err(SyncError::DigestMismatch {
                path: format!("event:{}", event.event_id),
            });
        }
    }

    let local_device_id = ensure_sync_device_state(conn, now_ms)?;
    let mut report = SyncApplyReport {
        envelopes_processed: 1,
        ..Default::default()
    };

    if envelope.source_device_id.trim() == local_device_id {
        report.events_skipped = envelope.events.len();
        return Ok(report);
    }

    // Pre-flight required flashcard media blobs outside the merge transaction so
    // `ingest_flashcard_image_bytes` writes and verifies each blob atomically.
    let mut missing_blobs = HashSet::new();
    let mut required_shas = BTreeSet::new();
    for event in &envelope.events {
        for sha in &event.required_blob_sha256s {
            let clean = sha.trim().to_ascii_lowercase();
            if !clean.is_empty() {
                required_shas.insert(clean);
            }
        }
    }

    for sha in required_shas {
        let local_ext: Option<String> = conn
            .query_row(
                "SELECT file_ext FROM flashcard_media_blobs WHERE sha256 = ?1",
                params![&sha],
                |r| r.get(0),
            )
            .optional()?;
        let blob_present = local_ext.is_some_and(|ext| {
            layout
                .media_flashcards_dir
                .join(format!("{sha}.{ext}"))
                .is_file()
        });
        if blob_present {
            continue;
        }
        match blob_loader(&sha)? {
            Some(bytes) => {
                let actual = sha256_hex_bytes(&bytes);
                if actual != sha {
                    return Err(SyncError::DigestMismatch {
                        path: format!("blobs/{sha}"),
                    });
                }
                ingest_flashcard_image_bytes(conn, layout, &bytes, now_ms)?;
                report.blobs_imported += 1;
            }
            None => {
                missing_blobs.insert(sha);
            }
        }
    }

    let envelope_parent_by_log_id: HashMap<String, Option<String>> = envelope
        .events
        .iter()
        .filter(|e| e.event_type == "review_log")
        .filter_map(|e| {
            let id = e.payload.get("id")?.as_str()?.to_string();
            let sup = e
                .payload
                .get("supersedesLogId")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            Some((id, sup))
        })
        .collect();

    let mut book_title_by_sha: HashMap<String, String> = HashMap::new();
    let mut book_title_by_id: HashMap<String, String> = HashMap::new();
    for event in &envelope.events {
        if event.event_type == "book_metadata"
            && let Ok(meta) = serde_json::from_value::<BookMetadataPayload>(event.payload.clone())
        {
            let clean_title = fts::normalize_vietnamese_nfc(meta.title.trim());
            if !clean_title.is_empty() {
                let sha = meta.file_sha256.trim().to_ascii_lowercase();
                if !sha.is_empty() {
                    book_title_by_sha.insert(sha, clean_title.clone());
                }
                let bid = meta.book_id.trim().to_string();
                if !bid.is_empty() {
                    book_title_by_id.insert(bid, clean_title);
                }
            }
        }
    }

    let ordered_indices = topological_sort_events(&envelope.events);
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut replay_card_ids: BTreeSet<String> = BTreeSet::new();
    let mut deferred_map: BTreeMap<(String, String), DeferredSyncSourceDto> = BTreeMap::new();
    let mut relink = HashSet::new();

    for idx in ordered_indices {
        let event = &envelope.events[idx];
        let already_applied: Option<bool> = tx
            .prepare_cached(
                "SELECT event_id = ?1 AND payload_sha256 = ?4 AND event_type = 'flashcard_upsert'
                 FROM sync_applied_events
                 WHERE event_id = ?1 OR (source_device_id = ?2 AND source_device_seq = ?3)
                 ORDER BY (event_id = ?1) DESC
                 LIMIT 1",
            )?
            .query_row(
                params![
                    &event.event_id, &envelope.source_device_id, event.device_seq, &event.payload_sha256
                ],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(same_card_event) = already_applied {
            if same_card_event && event.event_type == "flashcard_upsert" {
                relink.extend(recover_pending_source(&tx, &event.payload)?);
            }
            report.events_skipped += 1;
            continue;
        }

        let missing_for_event: BTreeSet<String> = event
            .required_blob_sha256s
            .iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty() && missing_blobs.contains(s))
            .collect();
        if !missing_for_event.is_empty() {
            report.events_deferred += 1;
            for sha in missing_for_event {
                let label = format!("Ảnh thẻ ghi nhớ ({})", short_prefix(&sha));
                record_deferred_source(&mut deferred_map, "flashcard", sha, label);
            }
            continue;
        }

        let outcome = apply_single_event(
            &tx,
            &envelope.source_device_id,
            event,
            now_ms,
            &envelope_parent_by_log_id,
            &book_title_by_sha,
            &book_title_by_id,
            &mut replay_card_ids,
            &mut report,
        )?;

        match outcome {
            ApplyOutcome::Deferred(info) => {
                report.events_deferred += 1;
                record_deferred_source(&mut deferred_map, info.kind, info.key, info.label);
            }
            ApplyOutcome::Skipped => {
                // Gói cũ thiếu nguồn có thể đến trước bản gốc cùng phiên bản.
                // Tải lại từ Drive cũng giữ thẻ nhưng đã xóa biên nhận cũ.
                if event.event_type == "flashcard_upsert" {
                    relink.extend(recover_pending_source(&tx, &event.payload)?);
                }
                record_applied_event(&tx, &envelope.source_device_id, event, now_ms)?;
                report.events_skipped += 1;
            }
            ApplyOutcome::Applied => {
                record_applied_event(&tx, &envelope.source_device_id, event, now_ms)?;
                if event.event_type == "highlight_upsert" {
                    relink.insert(FlashcardSourceKind::LibraryHighlight);
                }
                report.events_applied += 1;
            }
        }
    }

    // Mỗi loại nguồn chỉ cần duyệt thẻ một lần cho cả gói, sau cả tombstone.
    if relink.contains(&FlashcardSourceKind::QBank) {
        relink_pending_questions(&tx)?;
    }
    if relink.contains(&FlashcardSourceKind::LibraryHighlight) {
        tx.execute(
            "UPDATE flashcards AS f
             SET source_highlight_id = h.id,
                 source_ref_json = json_remove(f.source_ref_json, '$._ashPendingSource')
             FROM library_highlights AS h
             WHERE f.deleted_at_ms IS NULL AND f.source_kind = 'library_highlight'
               AND f.source_highlight_id IS NULL AND h.deleted_at_ms IS NULL
               AND h.id = COALESCE(json_extract(f.source_ref_json, '$._ashPendingSource.highlightId'),
                                   json_extract(f.source_ref_json, '$.highlightId'))",
            [],
        )?;
    }
    report.deferred_sources = deferred_map.into_values().collect();

    for card_id in &replay_card_ids {
        let max_log_ts: i64 = tx.query_row(
            "SELECT COALESCE(MAX(MAX(created_ms, review_epoch_ms)), 0)
             FROM srs_review_logs
             WHERE card_id = ?1",
            params![card_id],
            |r| r.get(0),
        )?;
        recompute_srs_card_from_logs_in_tx(&tx, card_id, max_log_ts)?;
        report.fsrs_cards_replayed += 1;
    }

    tx.execute(
        "DELETE FROM sync_tombstones WHERE expires_at_ms < ?1",
        params![now_ms],
    )?;

    tx.commit()?;
    Ok(report)
}

fn topological_sort_events(events: &[SyncEventRecord]) -> Vec<usize> {
    let mut supersedes_by_log: HashMap<&str, Option<&str>> = HashMap::new();
    for event in events {
        if event.event_type == "review_log"
            && let Some(id) = event.payload.get("id").and_then(Value::as_str)
        {
            let sup = event.payload.get("supersedesLogId").and_then(Value::as_str);
            supersedes_by_log.insert(id, sup);
        }
    }

    let compute_chain_depth = |id: &str| -> usize {
        let mut depth = 0usize;
        let mut cur = id;
        let mut seen = HashSet::new();
        while let Some(Some(parent)) = supersedes_by_log.get(cur) {
            if !seen.insert(*parent) || depth > 64 {
                break;
            }
            depth += 1;
            cur = parent;
        }
        depth
    };

    let mut indices: Vec<usize> = (0..events.len()).collect();
    indices.sort_by(|&a, &b| {
        let ea = &events[a];
        let eb = &events[b];
        let pa = event_priority(&ea.event_type);
        let pb = event_priority(&eb.event_type);
        pa.cmp(&pb)
            .then_with(|| {
                if ea.event_type == "review_log" && eb.event_type == "review_log" {
                    let da = ea
                        .payload
                        .get("id")
                        .and_then(Value::as_str)
                        .map_or(0, compute_chain_depth);
                    let db = eb
                        .payload
                        .get("id")
                        .and_then(Value::as_str)
                        .map_or(0, compute_chain_depth);
                    let ra = ea
                        .payload
                        .get("reviewEpochMs")
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
                    let rb = eb
                        .payload
                        .get("reviewEpochMs")
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
                    da.cmp(&db).then_with(|| ra.cmp(&rb))
                } else {
                    std::cmp::Ordering::Equal
                }
            })
            .then_with(|| ea.device_seq.cmp(&eb.device_seq))
            .then_with(|| ea.event_id.cmp(&eb.event_id))
    });
    indices
}

fn event_priority(event_type: &str) -> u8 {
    match event_type {
        "book_metadata" => 0,
        "highlight_upsert" | "bookmark_upsert" | "reading_position" => 1,
        "deck_upsert" => 2,
        "flashcard_upsert" => 3,
        "session_completed" => 4,
        "review_log" => 5,
        "card_suspended" => 6,
        "flashcard_tombstone" | "bookmark_tombstone" | "highlight_tombstone" => 7,
        "deck_tombstone" => 8,
        _ => 9,
    }
}

fn record_applied_event(
    tx: &Connection,
    source_device_id: &str,
    event: &SyncEventRecord,
    now_ms: i64,
) -> Result<(), SyncError> {
    tx.execute(
        "INSERT OR IGNORE INTO sync_applied_events (
            event_id, source_device_id, source_device_seq, namespace,
            event_type, payload_sha256, applied_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            &event.event_id,
            source_device_id,
            event.device_seq,
            &event.namespace,
            &event.event_type,
            &event.payload_sha256,
            now_ms,
        ],
    )?;
    Ok(())
}

fn ensure_default_deck_no_outbox_in_tx(tx: &Connection) -> Result<(), SyncError> {
    tx.execute(
        "INSERT OR IGNORE INTO flashcard_decks (
            id, name, description, color_token, sort_order, is_default,
            created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, 'Bộ thẻ mặc định', NULL, 'teal', 0, 1, 0, 0, NULL)",
        params![DEFAULT_DECK_ID],
    )?;
    Ok(())
}

fn set_srs_card_suspended_no_outbox_in_tx(
    tx: &Connection,
    card_id: &str,
    is_suspended: bool,
    now_ms: i64,
) -> Result<(), SyncError> {
    tx.execute(
        "UPDATE srs_cards
         SET is_suspended = ?1,
             updated_ms = MAX(updated_ms, ?2)
         WHERE card_id = ?3",
        params![i64::from(is_suspended), now_ms.max(0), card_id],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn apply_single_event(
    tx: &Connection,
    source_device_id: &str,
    event: &SyncEventRecord,
    now_ms: i64,
    envelope_parent_by_log_id: &HashMap<String, Option<String>>,
    book_title_by_sha: &HashMap<String, String>,
    book_title_by_id: &HashMap<String, String>,
    replay_card_ids: &mut BTreeSet<String>,
    report: &mut SyncApplyReport,
) -> Result<ApplyOutcome, SyncError> {
    match event.event_type.as_str() {
        "deck_upsert" => apply_deck_upsert(tx, &event.payload),
        "deck_tombstone" => apply_deck_tombstone(tx, &event.payload, now_ms),
        "flashcard_upsert" => apply_flashcard_upsert(tx, &event.payload),
        "flashcard_tombstone" => apply_flashcard_tombstone(tx, &event.payload, now_ms),
        "book_metadata" => {
            apply_book_metadata(tx, &event.payload, book_title_by_sha, book_title_by_id)
        }
        "reading_position" => {
            apply_reading_position(tx, &event.payload, book_title_by_sha, book_title_by_id)
        }
        "bookmark_upsert" => {
            apply_bookmark_upsert(tx, &event.payload, now_ms, book_title_by_sha, book_title_by_id)
        }
        "bookmark_tombstone" => apply_bookmark_tombstone(tx, &event.payload, now_ms),
        "highlight_upsert" => {
            apply_highlight_upsert(tx, &event.payload, now_ms, book_title_by_sha, book_title_by_id)
        }
        "highlight_tombstone" => apply_highlight_tombstone(tx, &event.payload, now_ms),
        "session_completed" => apply_session_completed(tx, &event.payload, report),
        "review_log" => apply_review_log(
            tx,
            source_device_id,
            &event.payload,
            envelope_parent_by_log_id,
            replay_card_ids,
        ),
        "card_suspended" => apply_card_suspended(tx, &event.payload),
        other => Err(SyncError::InvalidEnvelope(format!(
            "unknown sync event_type: {other}"
        ))),
    }
}

fn tombstone_deleted_at(
    tx: &Connection,
    entity_kind: &str,
    entity_id: &str,
) -> Result<Option<i64>, SyncError> {
    tx.query_row(
        "SELECT deleted_at_ms FROM sync_tombstones WHERE entity_kind = ?1 AND entity_id = ?2",
        params![entity_kind, entity_id],
        |r| r.get(0),
    )
    .optional()
    .map_err(SyncError::from)
}

fn upsert_tombstone(
    tx: &Connection,
    entity_kind: &str,
    entity_id: &str,
    deleted_at_ms: i64,
    source_device_id: &str,
) -> Result<(), SyncError> {
    let expires_at_ms = deleted_at_ms.saturating_add(TOMBSTONE_TTL_MS);
    tx.execute(
        "INSERT INTO sync_tombstones (
            entity_kind, entity_id, deleted_at_ms, expires_at_ms, source_device_id
         ) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(entity_kind, entity_id) DO UPDATE SET
            deleted_at_ms = MAX(sync_tombstones.deleted_at_ms, excluded.deleted_at_ms),
            expires_at_ms = MAX(sync_tombstones.expires_at_ms, excluded.expires_at_ms),
            source_device_id = CASE
                WHEN excluded.deleted_at_ms >= sync_tombstones.deleted_at_ms
                THEN excluded.source_device_id
                ELSE sync_tombstones.source_device_id
            END",
        params![
            entity_kind,
            entity_id,
            deleted_at_ms,
            expires_at_ms,
            source_device_id,
        ],
    )?;
    Ok(())
}

fn apply_deck_upsert(
    tx: &Connection,
    payload_val: &Value,
) -> Result<ApplyOutcome, SyncError> {
    let p: DeckUpsertPayload = serde_json::from_value(payload_val.clone())?;
    if p.id.trim().is_empty() || p.name.trim().is_empty() {
        return Err(SyncError::InvalidEnvelope("invalid deck_upsert payload".into()));
    }

    if let Some(tomb_ms) = tombstone_deleted_at(tx, "flashcard_deck", &p.id)? {
        if tomb_ms >= p.updated_ms {
            return Ok(ApplyOutcome::Skipped);
        }
        tx.execute(
            "DELETE FROM sync_tombstones WHERE entity_kind = 'flashcard_deck' AND entity_id = ?1",
            params![&p.id],
        )?;
    }

    let existing: Option<(i64, Option<i64>, String)> = tx
        .query_row(
            "SELECT updated_ms, deleted_at_ms, name FROM flashcard_decks WHERE id = ?1",
            params![&p.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;

    if let Some((ex_updated, ex_deleted, _)) = &existing
        && (ex_deleted.is_some_and(|d| d >= p.updated_ms) || *ex_updated >= p.updated_ms)
    {
        return Ok(ApplyOutcome::Skipped);
    }

    if p.id == DEFAULT_DECK_ID {
        ensure_default_deck_no_outbox_in_tx(tx)?;
    }

    tx.execute(
        "INSERT INTO flashcard_decks (
            id, name, description, color_token, sort_order, is_default,
            created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL)
         ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            color_token = excluded.color_token,
            sort_order = excluded.sort_order,
            is_default = CASE WHEN flashcard_decks.id = 'deck-default' THEN 1 ELSE excluded.is_default END,
            updated_ms = excluded.updated_ms,
            deleted_at_ms = NULL",
        params![
            &p.id,
            p.name.trim(),
            &p.description,
            &p.color_token,
            p.sort_order.max(0),
            i64::from(p.is_default || p.id == DEFAULT_DECK_ID),
            p.created_ms.max(0),
            p.updated_ms.max(0),
        ],
    )?;

    if existing.is_some_and(|(_, _, old_name)| old_name != p.name.trim()) {
        let mut stmt = tx.prepare(
            "SELECT id FROM flashcards WHERE deck_id = ?1 AND deleted_at_ms IS NULL",
        )?;
        let card_ids: Vec<String> = stmt
            .query_map(params![&p.id], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);
        for cid in card_ids {
            if let Some(card) = get_flashcard(tx, &cid)? {
                upsert_flashcard_fts(tx, &card)?;
            }
        }
    }

    Ok(ApplyOutcome::Applied)
}

fn apply_deck_tombstone(tx: &Connection, payload_val: &Value, _now_ms: i64) -> Result<ApplyOutcome, SyncError> {
    let p: TombstonePayload = serde_json::from_value(payload_val.clone())?;
    if p.entity_kind != "flashcard_deck" {
        return Err(SyncError::InvalidEnvelope(format!(
            "unexpected deck tombstone entity_kind: {}",
            p.entity_kind
        )));
    }
    if p.id == DEFAULT_DECK_ID {
        return Ok(ApplyOutcome::Skipped);
    }

    let existing: Option<(i64, Option<i64>, i64)> = tx
        .query_row(
            "SELECT updated_ms, deleted_at_ms, is_default FROM flashcard_decks WHERE id = ?1",
            params![&p.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    if let Some((ex_updated, ex_deleted, is_default)) = existing {
        if is_default != 0 || (ex_deleted.is_none() && ex_updated > p.deleted_at_ms) {
            return Ok(ApplyOutcome::Skipped);
        }
        let active_cards: i64 = tx.query_row(
            "SELECT COUNT(*) FROM flashcards WHERE deck_id = ?1 AND deleted_at_ms IS NULL",
            params![&p.id],
            |r| r.get(0),
        )?;
        if active_cards > 0 {
            return Ok(ApplyOutcome::Skipped);
        }
        tx.execute(
            "UPDATE flashcard_decks
             SET deleted_at_ms = ?1, updated_ms = ?1
             WHERE id = ?2",
            params![p.deleted_at_ms.max(0), &p.id],
        )?;
    }

    upsert_tombstone(
        tx,
        "flashcard_deck",
        &p.id,
        p.deleted_at_ms.max(0),
        &p.source_device_id,
    )?;
    Ok(ApplyOutcome::Applied)
}

fn resolve_question_id_and_revision(
    tx: &Connection,
    key: &QuestionLookupKey,
) -> Result<Option<(i64, i64)>, SyncError> {
    let q_row: Option<(i64, i64)> = tx
        .query_row(
            "SELECT q.id, qh.active_revision_id
             FROM questions AS q
             JOIN qbank_sources AS qs ON qs.id = q.source_id
             JOIN question_heads AS qh ON qh.question_id = q.id
             WHERE qs.provider_key = ?1
               AND qs.catalog_external_id = ?2
               AND q.external_id = ?3
             LIMIT 1",
            params![&key.provider_key, &key.catalog_external_id, &key.external_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((question_id, active_rev_id)) = q_row else {
        return Ok(None);
    };

    if let Some(sha) = &key.revision_presentation_sha256 {
        let exact_rev: Option<i64> = tx
            .query_row(
                "SELECT id FROM question_revisions
                 WHERE question_id = ?1 AND presentation_sha256 = ?2
                 ORDER BY revision_number DESC LIMIT 1",
                params![question_id, sha],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(rev_id) = exact_rev {
            return Ok(Some((question_id, rev_id)));
        }
    }

    Ok(Some((question_id, active_rev_id)))
}

// Chỉ bổ sung khóa thiếu của đúng phiên bản thẻ, không phát lại nội dung hay lịch ôn.
fn recover_pending_source(
    tx: &Connection,
    payload: &Value,
) -> Result<Option<FlashcardSourceKind>, SyncError> {
    if payload["sourceQuestionKey"].is_null() && payload["sourceHighlightId"].is_null() {
        return Ok(None);
    }
    let p = FlashcardUpsertPayload::deserialize(payload)?;
    let Some(key) = p.pending_source() else {
        return Ok(None);
    };
    let existing: Option<String> = tx
        .prepare_cached(
            "SELECT source_ref_json FROM flashcards
             WHERE id = ?1 AND updated_ms = ?2 AND created_ms = ?3 AND deleted_at_ms IS NULL
               AND source_kind = ?4 AND json_type(source_ref_json, '$._ashPendingSource') IS NULL
               AND source_question_id IS NULL AND source_highlight_id IS NULL",
        )?
        .query_row(params![p.id, p.updated_ms, p.created_ms, p.source_kind], |r| r.get(0))
        .optional()?;
    let Some(raw) = existing else {
        return Ok(None);
    };
    if !same_source_ref(&serde_json::from_str(&raw)?, &p.source_ref) {
        return Ok(None);
    }
    tx.prepare_cached(
        "UPDATE flashcards
         SET source_ref_json = json_insert(source_ref_json, '$._ashPendingSource', json(?1))
         WHERE id = ?2",
    )?
    .execute(params![key.to_string(), p.id])?;
    Ok(FlashcardSourceKind::from_db_str(&p.source_kind))
}

fn apply_flashcard_upsert(
    tx: &Connection,
    payload_val: &Value,
) -> Result<ApplyOutcome, SyncError> {
    let mut p = FlashcardUpsertPayload::deserialize(payload_val)?;
    if p.id.trim().is_empty() || p.front.trim().is_empty() {
        return Err(SyncError::InvalidEnvelope(
            "invalid flashcard_upsert payload".into(),
        ));
    }

    if let Some(tomb_ms) = tombstone_deleted_at(tx, "flashcard", &p.id)? {
        if tomb_ms >= p.updated_ms {
            return Ok(ApplyOutcome::Skipped);
        }
        tx.execute(
            "DELETE FROM sync_tombstones WHERE entity_kind = 'flashcard' AND entity_id = ?1",
            params![&p.id],
        )?;
    }

    let existing: Option<(i64, Option<i64>, Option<String>)> = tx
        .query_row(
            "SELECT updated_ms, deleted_at_ms,
                    CASE WHEN source_kind = ?2 AND deleted_at_ms IS NULL
                          AND source_question_id IS NULL AND source_highlight_id IS NULL
                         THEN source_ref_json END
             FROM flashcards WHERE id = ?1",
            params![&p.id, &p.source_kind],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    if let Some((ex_updated, ex_deleted, _)) = existing
        && (ex_deleted.is_some_and(|d| d >= p.updated_ms) || ex_updated >= p.updated_ms)
    {
        return Ok(ApplyOutcome::Skipped);
    }

    let target_deck_id = {
        let deck_active: Option<i64> = tx
            .query_row(
                "SELECT 1 FROM flashcard_decks WHERE id = ?1 AND deleted_at_ms IS NULL",
                params![&p.deck_id],
                |r| r.get(0),
            )
            .optional()?;
        if deck_active.is_some() {
            p.deck_id.clone()
        } else {
            ensure_default_deck_no_outbox_in_tx(tx)?;
            DEFAULT_DECK_ID.to_string()
        }
    };

    let card_type = FlashcardCardType::from_db_str(&p.card_type).ok_or_else(|| {
        SyncError::InvalidEnvelope(format!("invalid flashcard card_type: {}", p.card_type))
    })?;
    let source_kind = FlashcardSourceKind::from_db_str(&p.source_kind).unwrap_or_default();

    let source_question_id = match &p.source_question_key {
        Some(key) => resolve_question_id_and_revision(tx, key)?.map(|(qid, _)| qid),
        None => None,
    };
    let source_highlight_id = match &p.source_highlight_id {
        Some(hl_id) => {
            let exists: Option<i64> = tx
                .query_row(
                    "SELECT 1 FROM library_highlights WHERE id = ?1",
                    params![hl_id],
                    |r| r.get(0),
                )
                .optional()?;
            if exists.is_some() {
                Some(hl_id.clone())
            } else {
                None
            }
        }
        None => None,
    };

    take_pending_source(&mut p.source_ref);
    if source_question_id.is_none() && source_highlight_id.is_none() {
        let mut pending = p.pending_source();
        if pending.is_none()
            && let Some((_, _, Some(raw))) = existing
        {
            let mut old_ref = serde_json::from_str(&raw)?;
            let old_key = take_pending_source(&mut old_ref);
            if same_source_ref(&old_ref, &p.source_ref) {
                pending = old_key;
            }
        }
        if let Some(key) = pending
            && let Some(fields) = p.source_ref.as_object_mut()
        {
            fields.insert(PENDING_SOURCE_KEY.to_string(), key);
        }
    }
    // Chỉ bỏ liên kết khi chuyển sang thẻ thủ công. Bản cũ có thể gửi hai
    // trường null chỉ vì máy đó chưa có học liệu, vẫn phải giữ COALESCE.
    let removed_source = p.source_kind == "manual"
        && p.source_question_key.is_none()
        && p.source_highlight_id.is_none();
    let image_refs_json = serde_json::to_string(&p.image_refs)?;
    let source_ref_json = serde_json::to_string(&p.source_ref)?;

    tx.execute(
        "INSERT INTO flashcards (
            id, deck_id, card_type, front, back, cloze_template, extra_note,
            image_refs_json, source_kind, source_ref_json, source_question_id,
            source_highlight_id, created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, NULL)
         ON CONFLICT(id) DO UPDATE SET
            deck_id = excluded.deck_id,
            card_type = excluded.card_type,
            front = excluded.front,
            back = excluded.back,
            cloze_template = excluded.cloze_template,
            extra_note = excluded.extra_note,
            image_refs_json = excluded.image_refs_json,
            source_kind = excluded.source_kind,
            source_ref_json = excluded.source_ref_json,
            source_question_id = CASE WHEN ?15 THEN NULL
                ELSE COALESCE(excluded.source_question_id, flashcards.source_question_id) END,
            source_highlight_id = CASE WHEN ?15 THEN NULL
                ELSE COALESCE(excluded.source_highlight_id, flashcards.source_highlight_id) END,
            updated_ms = excluded.updated_ms,
            deleted_at_ms = NULL",
        params![
            &p.id,
            &target_deck_id,
            card_type.as_db_str(),
            &p.front,
            &p.back,
            &p.cloze_template,
            &p.extra_note,
            &image_refs_json,
            source_kind.as_db_str(),
            &source_ref_json,
            source_question_id,
            source_highlight_id,
            p.created_ms.max(0),
            p.updated_ms.max(0),
            removed_source,
        ],
    )?;

    ensure_flashcard_srs_card(tx, &p.id, p.created_ms.max(0))?;
    if let Some(record) = get_flashcard(tx, &p.id)? {
        upsert_flashcard_fts(tx, &record)?;
    }

    Ok(ApplyOutcome::Applied)
}

fn apply_flashcard_tombstone(
    tx: &Connection,
    payload_val: &Value,
    _now_ms: i64,
) -> Result<ApplyOutcome, SyncError> {
    let p: TombstonePayload = serde_json::from_value(payload_val.clone())?;
    if p.entity_kind != "flashcard" {
        return Err(SyncError::InvalidEnvelope(format!(
            "unexpected flashcard tombstone entity_kind: {}",
            p.entity_kind
        )));
    }
    let existing: Option<(i64, Option<i64>)> = tx
        .query_row(
            "SELECT updated_ms, deleted_at_ms FROM flashcards WHERE id = ?1",
            params![&p.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;

    if let Some((ex_updated, ex_deleted)) = existing {
        if ex_deleted.is_none() && ex_updated > p.deleted_at_ms {
            return Ok(ApplyOutcome::Skipped);
        }
        tx.execute(
            "UPDATE flashcards
             SET deleted_at_ms = ?1, updated_ms = ?1
             WHERE id = ?2",
            params![p.deleted_at_ms.max(0), &p.id],
        )?;
        let srs_id = flashcard_card_id(&p.id);
        let has_srs: Option<i64> = tx
            .query_row(
                "SELECT 1 FROM srs_cards WHERE card_id = ?1",
                params![&srs_id],
                |r| r.get(0),
            )
            .optional()?;
        if has_srs.is_some() {
            set_srs_card_suspended_no_outbox_in_tx(tx, &srs_id, true, p.deleted_at_ms.max(0))?;
        }
        fts::delete_search_document(tx, FLASHCARD_FTS_ENTITY_KIND, &p.id)?;
    }

    upsert_tombstone(
        tx,
        "flashcard",
        &p.id,
        p.deleted_at_ms.max(0),
        &p.source_device_id,
    )?;
    Ok(ApplyOutcome::Applied)
}

fn resolve_local_book_id(
    tx: &Connection,
    remote_book_id: &str,
    book_file_sha256: &str,
) -> Result<Option<(String, String, u32)>, SyncError> {
    let row: Option<(String, String, i64)> = tx
        .query_row(
            "SELECT id, title, page_count FROM library_books WHERE id = ?1",
            params![remote_book_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    if let Some((id, title, pc)) = row {
        return Ok(Some((id, title, u32::try_from(pc.max(1)).unwrap_or(1))));
    }

    let by_sha: Option<(String, String, i64)> = tx
        .query_row(
            "SELECT id, title, page_count FROM library_books WHERE file_sha256 = ?1 LIMIT 1",
            params![book_file_sha256],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    Ok(by_sha.map(|(id, title, pc)| (id, title, u32::try_from(pc.max(1)).unwrap_or(1))))
}

fn apply_book_metadata(
    tx: &Connection,
    payload_val: &Value,
    book_title_by_sha: &HashMap<String, String>,
    book_title_by_id: &HashMap<String, String>,
) -> Result<ApplyOutcome, SyncError> {
    let p: BookMetadataPayload = serde_json::from_value(payload_val.clone())?;
    let Some((local_book_id, _, _)) = resolve_local_book_id(tx, &p.book_id, &p.file_sha256)? else {
        return Ok(ApplyOutcome::Deferred(deferred_book_info(
            &p.book_id,
            &p.file_sha256,
            Some(&p.title),
            book_title_by_sha,
            book_title_by_id,
        )));
    };

    let existing_updated: i64 = tx.query_row(
        "SELECT updated_ms FROM library_books WHERE id = ?1",
        params![&local_book_id],
        |r| r.get(0),
    )?;
    if p.updated_ms <= 0 || existing_updated >= p.updated_ms {
        return Ok(ApplyOutcome::Skipped);
    }

    let clean_title = fts::normalize_vietnamese_nfc(p.title.trim());
    if clean_title.is_empty() {
        return Ok(ApplyOutcome::Skipped);
    }
    let clean_authors = fts::normalize_vietnamese_nfc(p.authors.trim());
    let aliases_json = serde_json::to_string(&p.citation_aliases)?;

    tx.execute(
        "UPDATE library_books
         SET title = ?1, authors = ?2, citation_aliases_json = ?3,
             page_label_offset = ?4, updated_ms = ?5
         WHERE id = ?6",
        params![
            &clean_title,
            &clean_authors,
            &aliases_json,
            p.page_label_offset,
            p.updated_ms.max(0),
            &local_book_id,
        ],
    )?;

    if let Some(book) = get_library_book(tx, &local_book_id)? {
        upsert_book_fts(tx, &book)?;
    }
    Ok(ApplyOutcome::Applied)
}

fn apply_reading_position(
    tx: &Connection,
    payload_val: &Value,
    book_title_by_sha: &HashMap<String, String>,
    book_title_by_id: &HashMap<String, String>,
) -> Result<ApplyOutcome, SyncError> {
    let p: ReadingPositionPayload = serde_json::from_value(payload_val.clone())?;
    let Some((local_book_id, _, page_count)) =
        resolve_local_book_id(tx, &p.book_id, &p.book_file_sha256)?
    else {
        return Ok(ApplyOutcome::Deferred(deferred_book_info(
            &p.book_id,
            &p.book_file_sha256,
            None,
            book_title_by_sha,
            book_title_by_id,
        )));
    };

    let existing_updated: Option<i64> = tx
        .query_row(
            "SELECT updated_ms FROM reading_positions WHERE book_id = ?1",
            params![&local_book_id],
            |r| r.get(0),
        )
        .optional()?;
    if existing_updated.is_some_and(|u| u >= p.updated_ms) {
        return Ok(ApplyOutcome::Skipped);
    }

    let clamped_page = p.page_index.clamp(0, i64::from(page_count.saturating_sub(1)));
    let clamped_scroll = p.scroll_offset_permille.clamp(0, 1000);
    let clamped_zoom = p.zoom_permille.clamp(250, 5000);

    tx.execute(
        "INSERT INTO reading_positions (
            book_id, page_index, scroll_offset_permille, zoom_permille, updated_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(book_id) DO UPDATE SET
            page_index = excluded.page_index,
            scroll_offset_permille = excluded.scroll_offset_permille,
            zoom_permille = excluded.zoom_permille,
            updated_ms = excluded.updated_ms",
        params![
            &local_book_id,
            clamped_page,
            clamped_scroll,
            clamped_zoom,
            p.updated_ms.max(0),
        ],
    )?;
    tx.execute(
        "UPDATE library_books
         SET last_opened_ms = MAX(COALESCE(last_opened_ms, 0), ?1)
         WHERE id = ?2",
        params![p.updated_ms.max(0), &local_book_id],
    )?;
    Ok(ApplyOutcome::Applied)
}

fn apply_bookmark_upsert(
    tx: &Connection,
    payload_val: &Value,
    _now_ms: i64,
    book_title_by_sha: &HashMap<String, String>,
    book_title_by_id: &HashMap<String, String>,
) -> Result<ApplyOutcome, SyncError> {
    let p: BookmarkUpsertPayload = serde_json::from_value(payload_val.clone())?;
    let tomb_to_clear = if let Some(tomb_ms) = tombstone_deleted_at(tx, "library_bookmark", &p.id)? {
        if tomb_ms >= p.updated_ms {
            return Ok(ApplyOutcome::Skipped);
        }
        true
    } else {
        false
    };

    let Some((local_book_id, book_title, page_count)) =
        resolve_local_book_id(tx, &p.book_id, &p.book_file_sha256)?
    else {
        return Ok(ApplyOutcome::Deferred(deferred_book_info(
            &p.book_id,
            &p.book_file_sha256,
            None,
            book_title_by_sha,
            book_title_by_id,
        )));
    };

    if tomb_to_clear {
        tx.execute(
            "DELETE FROM sync_tombstones WHERE entity_kind = 'library_bookmark' AND entity_id = ?1",
            params![&p.id],
        )?;
    }

    let existing: Option<(i64, Option<i64>)> = tx
        .query_row(
            "SELECT updated_ms, deleted_at_ms FROM library_bookmarks WHERE id = ?1",
            params![&p.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((ex_updated, ex_deleted)) = existing
        && (ex_deleted.is_some_and(|d| d >= p.updated_ms) || ex_updated >= p.updated_ms)
    {
        return Ok(ApplyOutcome::Skipped);
    }

    let page_index = p.page_index.min(page_count.saturating_sub(1));
    let label = fts::normalize_vietnamese_nfc(p.label.trim());

    tx.execute(
        "INSERT INTO library_bookmarks (
            id, book_id, page_index, label, created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)
         ON CONFLICT(id) DO UPDATE SET
            book_id = excluded.book_id,
            page_index = excluded.page_index,
            label = excluded.label,
            updated_ms = excluded.updated_ms,
            deleted_at_ms = NULL",
        params![
            &p.id,
            &local_book_id,
            i64::from(page_index),
            &label,
            p.created_ms.max(0),
            p.updated_ms.max(0),
        ],
    )?;

    upsert_bookmark_fts(
        tx,
        &LibraryBookmarkRecord {
            id: p.id,
            book_id: local_book_id,
            page_index,
            label,
            created_ms: p.created_ms.max(0),
            updated_ms: p.updated_ms.max(0),
        },
        &book_title,
    )?;

    Ok(ApplyOutcome::Applied)
}

fn apply_bookmark_tombstone(
    tx: &Connection,
    payload_val: &Value,
    _now_ms: i64,
) -> Result<ApplyOutcome, SyncError> {
    let p: TombstonePayload = serde_json::from_value(payload_val.clone())?;
    if p.entity_kind != "library_bookmark" {
        return Err(SyncError::InvalidEnvelope(format!(
            "unexpected bookmark tombstone entity_kind: {}",
            p.entity_kind
        )));
    }
    let existing: Option<(i64, Option<i64>)> = tx
        .query_row(
            "SELECT updated_ms, deleted_at_ms FROM library_bookmarks WHERE id = ?1",
            params![&p.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((ex_updated, ex_deleted)) = existing {
        if ex_deleted.is_none() && ex_updated > p.deleted_at_ms {
            return Ok(ApplyOutcome::Skipped);
        }
        tx.execute(
            "UPDATE library_bookmarks SET deleted_at_ms = ?1, updated_ms = ?1 WHERE id = ?2",
            params![p.deleted_at_ms.max(0), &p.id],
        )?;
        fts::delete_search_document(tx, LIBRARY_BOOKMARK_FTS_ENTITY_KIND, &p.id)?;
    }

    upsert_tombstone(
        tx,
        "library_bookmark",
        &p.id,
        p.deleted_at_ms.max(0),
        &p.source_device_id,
    )?;
    Ok(ApplyOutcome::Applied)
}

fn apply_highlight_upsert(
    tx: &Connection,
    payload_val: &Value,
    _now_ms: i64,
    book_title_by_sha: &HashMap<String, String>,
    book_title_by_id: &HashMap<String, String>,
) -> Result<ApplyOutcome, SyncError> {
    let p: HighlightUpsertPayload = serde_json::from_value(payload_val.clone())?;
    let tomb_to_clear = if let Some(tomb_ms) = tombstone_deleted_at(tx, "library_highlight", &p.id)? {
        if tomb_ms >= p.updated_ms {
            return Ok(ApplyOutcome::Skipped);
        }
        true
    } else {
        false
    };

    let Some((local_book_id, book_title, page_count)) =
        resolve_local_book_id(tx, &p.book_id, &p.book_file_sha256)?
    else {
        return Ok(ApplyOutcome::Deferred(deferred_book_info(
            &p.book_id,
            &p.book_file_sha256,
            None,
            book_title_by_sha,
            book_title_by_id,
        )));
    };

    if tomb_to_clear {
        tx.execute(
            "DELETE FROM sync_tombstones WHERE entity_kind = 'library_highlight' AND entity_id = ?1",
            params![&p.id],
        )?;
    }

    let existing: Option<(i64, Option<i64>)> = tx
        .query_row(
            "SELECT updated_ms, deleted_at_ms FROM library_highlights WHERE id = ?1",
            params![&p.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((ex_updated, ex_deleted)) = existing
        && (ex_deleted.is_some_and(|d| d >= p.updated_ms) || ex_updated >= p.updated_ms)
    {
        return Ok(ApplyOutcome::Skipped);
    }

    let page_index = p.page_index.min(page_count.saturating_sub(1));
    let color_key = if ash_core::library::HIGHLIGHT_COLORS.contains(&p.color_key.as_str()) {
        p.color_key.clone()
    } else {
        "amber".to_string()
    };
    let quoted_text = fts::normalize_vietnamese_nfc(p.quoted_text.trim());
    let note_text = fts::normalize_vietnamese_nfc(p.note_text.trim());
    let term_tags: Vec<String> = p
        .term_tags
        .into_iter()
        .map(|t| fts::normalize_vietnamese_nfc(t.trim()))
        .filter(|t| !t.is_empty())
        .collect();

    let rects_json = serde_json::to_string(&p.rects)?;
    let term_tags_json = serde_json::to_string(&term_tags)?;

    tx.execute(
        "INSERT INTO library_highlights (
            id, book_id, page_index, rects_json, color_key, quoted_text,
            note_text, term_tags_json, created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL)
         ON CONFLICT(id) DO UPDATE SET
            book_id = excluded.book_id,
            page_index = excluded.page_index,
            rects_json = excluded.rects_json,
            color_key = excluded.color_key,
            quoted_text = excluded.quoted_text,
            note_text = excluded.note_text,
            term_tags_json = excluded.term_tags_json,
            updated_ms = excluded.updated_ms,
            deleted_at_ms = NULL",
        params![
            &p.id,
            &local_book_id,
            i64::from(page_index),
            &rects_json,
            &color_key,
            &quoted_text,
            &note_text,
            &term_tags_json,
            p.created_ms.max(0),
            p.updated_ms.max(0),
        ],
    )?;

    upsert_highlight_fts(
        tx,
        &LibraryHighlightRecord {
            id: p.id,
            book_id: local_book_id,
            page_index,
            rects: p.rects,
            color_key,
            quoted_text,
            note_text,
            term_tags,
            created_ms: p.created_ms.max(0),
            updated_ms: p.updated_ms.max(0),
        },
        &book_title,
    )?;

    Ok(ApplyOutcome::Applied)
}

fn apply_highlight_tombstone(
    tx: &Connection,
    payload_val: &Value,
    _now_ms: i64,
) -> Result<ApplyOutcome, SyncError> {
    let p: TombstonePayload = serde_json::from_value(payload_val.clone())?;
    if p.entity_kind != "library_highlight" {
        return Err(SyncError::InvalidEnvelope(format!(
            "unexpected highlight tombstone entity_kind: {}",
            p.entity_kind
        )));
    }
    let existing: Option<(i64, Option<i64>)> = tx
        .query_row(
            "SELECT updated_ms, deleted_at_ms FROM library_highlights WHERE id = ?1",
            params![&p.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((ex_updated, ex_deleted)) = existing {
        if ex_deleted.is_none() && ex_updated > p.deleted_at_ms {
            return Ok(ApplyOutcome::Skipped);
        }
        tx.execute(
            "UPDATE library_highlights SET deleted_at_ms = ?1, updated_ms = ?1 WHERE id = ?2",
            params![p.deleted_at_ms.max(0), &p.id],
        )?;
        fts::delete_search_document(tx, LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND, &p.id)?;
    }

    upsert_tombstone(
        tx,
        "library_highlight",
        &p.id,
        p.deleted_at_ms.max(0),
        &p.source_device_id,
    )?;
    Ok(ApplyOutcome::Applied)
}

fn apply_session_completed(
    tx: &Connection,
    payload_val: &Value,
    report: &mut SyncApplyReport,
) -> Result<ApplyOutcome, SyncError> {
    let p: SessionCompletedPayload = serde_json::from_value(payload_val.clone())?;
    if !matches!(p.status.as_str(), "submitted" | "abandoned") {
        return Err(SyncError::ForbiddenContent(format!(
            "only terminal study sessions may sync (got status '{}')",
            p.status
        )));
    }
    if p.items.is_empty() {
        return Err(SyncError::InvalidEnvelope(
            "session_completed must include at least one item".into(),
        ));
    }

    let exists: Option<i64> = tx
        .query_row(
            "SELECT 1 FROM study_sessions WHERE id = ?1",
            params![&p.id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_some() {
        return Ok(ApplyOutcome::Skipped);
    }

    struct ResolvedSessionItem<'a> {
        item: &'a SessionItemPayload,
        question_id: i64,
        revision_id: i64,
        case_rev_id: Option<i64>,
        case_step_ordinal: Option<i32>,
        correct_option_ordinal: i32,
    }

    let mut resolved = Vec::with_capacity(p.items.len());
    for item in &p.items {
        let lookup_key = QuestionLookupKey {
            provider_key: item.provider_key.clone(),
            catalog_external_id: item.catalog_external_id.clone(),
            external_id: item.question_external_id.clone(),
            revision_presentation_sha256: Some(item.revision_presentation_sha256.clone()),
        };
        let Some((question_id, revision_id)) = resolve_question_id_and_revision(tx, &lookup_key)?
        else {
            return Ok(ApplyOutcome::Deferred(deferred_qbank_info(&lookup_key)));
        };

        let (case_rev_id, case_step_ordinal, correct_opt): (Option<i64>, Option<i32>, i32) = tx
            .query_row(
                "SELECT
                    qr.case_revision_id,
                    ccm.step_ordinal,
                    (SELECT ao.ordinal FROM answer_options AS ao
                     WHERE ao.revision_id = qr.id AND ao.is_correct = 1)
                 FROM question_revisions AS qr
                 LEFT JOIN clinical_case_members AS ccm
                   ON ccm.case_revision_id = qr.case_revision_id
                  AND ccm.question_id = qr.question_id
                 WHERE qr.id = ?1",
                params![revision_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;

        resolved.push(ResolvedSessionItem {
            item,
            question_id,
            revision_id,
            case_rev_id,
            case_step_ordinal,
            correct_option_ordinal: correct_opt,
        });
    }

    let filter_snapshot_json = serde_json::to_string(&p.filter_snapshot)?;
    tx.execute(
        "INSERT INTO study_sessions (
            id, mode, status, title, filter_snapshot_json, keep_case_order, total_items,
            current_item_ordinal, time_limit_seconds, started_epoch_ms, deadline_epoch_ms,
            last_observed_epoch_ms, paused_epoch_ms, submitted_epoch_ms, abandoned_epoch_ms,
            submission_reason, scoring_rule_version, answered_count, correct_count,
            incorrect_count, unanswered_count, created_at_utc, updated_at_utc
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7,
            ?8, ?9, ?10, ?11,
            ?12, NULL, ?13, ?14,
            ?15, 1, ?16, ?17,
            ?18, ?19, ?20, ?21
         )",
        params![
            &p.id,
            &p.mode,
            &p.status,
            &p.title,
            &filter_snapshot_json,
            i64::from(p.keep_case_order),
            p.total_items,
            p.current_item_ordinal.clamp(1, p.total_items.max(1)),
            p.time_limit_seconds,
            p.started_epoch_ms,
            p.deadline_epoch_ms,
            p.last_observed_epoch_ms.max(p.started_epoch_ms),
            p.submitted_epoch_ms,
            p.abandoned_epoch_ms,
            &p.submission_reason,
            p.answered_count,
            p.correct_count,
            p.incorrect_count,
            p.unanswered_count,
            &p.created_at_utc,
            &p.updated_at_utc,
        ],
    )?;

    for res_item in resolved {
        tx.execute(
            "INSERT INTO study_session_items (
                session_id, mode, item_ordinal, question_id, question_revision_id,
                clinical_case_revision_id, clinical_case_member_ordinal,
                draft_option_ordinal, is_flagged, is_submitted, updated_at_utc
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                &p.id,
                &p.mode,
                res_item.item.item_ordinal,
                res_item.question_id,
                res_item.revision_id,
                res_item.case_rev_id,
                res_item.case_step_ordinal,
                res_item.item.draft_option_ordinal,
                i64::from(res_item.item.is_flagged),
                i64::from(res_item.item.is_submitted),
                &res_item.item.updated_at_utc,
            ],
        )?;
        let session_item_id = tx.last_insert_rowid();

        if let Some(att) = &res_item.item.attempt {
            let is_correct = !att.is_unanswered
                && att
                    .selected_option_ordinal
                    .is_some_and(|opt| opt == res_item.correct_option_ordinal);
            tx.execute(
                "INSERT INTO answer_attempts (
                    session_id, session_item_id, mode, question_id, question_revision_id,
                    selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
                    active_focus_ms, was_flagged, scoring_rule_version,
                    submitted_epoch_ms, submitted_at_utc
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5,
                    ?6, ?7, ?8, ?9,
                    ?10, ?11, 1,
                    ?12, ?13
                 )",
                params![
                    &p.id,
                    session_item_id,
                    &p.mode,
                    res_item.question_id,
                    res_item.revision_id,
                    att.selected_option_ordinal,
                    res_item.correct_option_ordinal,
                    i64::from(is_correct),
                    i64::from(att.is_unanswered),
                    att.active_focus_ms.clamp(0, 300_000),
                    i64::from(att.was_flagged),
                    att.submitted_epoch_ms,
                    &att.submitted_at_utc,
                ],
            )?;
        }
    }

    report.sessions_imported += 1;
    Ok(ApplyOutcome::Applied)
}

fn ensure_flashcard_srs_card_including_deleted(
    tx: &Connection,
    flashcard_id: &str,
    created_ms: i64,
) -> Result<Option<String>, SyncError> {
    let row: Option<Option<i64>> = tx
        .query_row(
            "SELECT deleted_at_ms FROM flashcards WHERE id = ?1",
            params![flashcard_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(deleted_at) = row else {
        return Ok(None);
    };

    if deleted_at.is_none() {
        let card = ensure_flashcard_srs_card(tx, flashcard_id, created_ms.max(0))?;
        return Ok(Some(card.card_id));
    }

    let cid = flashcard_card_id(flashcard_id);
    tx.execute(
        "INSERT OR IGNORE INTO srs_cards (
            card_id, card_kind, question_id, flashcard_id, pinned_revision_id,
            scheduler_version, state, stability, difficulty, elapsed_days,
            scheduled_days, due_epoch_ms, last_review_epoch_ms, reps, lapses,
            is_suspended, created_ms, updated_ms
         ) VALUES (
            ?1, 'flashcard', NULL, ?2, NULL,
            'fsrs-5', 'new', 0.0, 0.0, 0.0,
            0, ?3, NULL, 0, 0,
            1, ?3, ?3
         )",
        params![&cid, flashcard_id, created_ms.max(0)],
    )?;
    Ok(Some(cid))
}

enum SupersedesResolution {
    Target(String),
    MissingParent,
    LostTie,
}

fn resolve_supersedes_target_in_tx(
    tx: &Connection,
    parent_id: &str,
    incoming_created_ms: i64,
    incoming_id: &str,
) -> Result<SupersedesResolution, SyncError> {
    let parent_exists: Option<i64> = tx
        .query_row(
            "SELECT 1 FROM srs_review_logs WHERE id = ?1",
            params![parent_id],
            |r| r.get(0),
        )
        .optional()?;
    if parent_exists.is_none() {
        return Ok(SupersedesResolution::MissingParent);
    }

    let mut tip_id = parent_id.to_string();
    let mut tip_created_ms = i64::MIN;
    let mut has_child = false;
    let mut seen = HashSet::new();
    seen.insert(tip_id.clone());

    while let Some((child_id, child_created)) = tx
        .query_row(
            "SELECT id, created_ms FROM srs_review_logs WHERE supersedes_log_id = ?1",
            params![&tip_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        )
        .optional()?
    {
        if !seen.insert(child_id.clone()) {
            break;
        }
        has_child = true;
        tip_id = child_id;
        tip_created_ms = child_created;
    }

    if !has_child {
        return Ok(SupersedesResolution::Target(parent_id.to_string()));
    }

    if (incoming_created_ms, incoming_id) >= (tip_created_ms, tip_id.as_str()) {
        Ok(SupersedesResolution::Target(tip_id))
    } else {
        Ok(SupersedesResolution::LostTie)
    }
}

fn apply_review_log(
    tx: &Connection,
    source_device_id: &str,
    payload_val: &Value,
    envelope_parent_by_log_id: &HashMap<String, Option<String>>,
    replay_card_ids: &mut BTreeSet<String>,
) -> Result<ApplyOutcome, SyncError> {
    let p: ReviewLogPayload = serde_json::from_value(payload_val.clone())?;

    if SrsRating::from_i32(p.rating).is_none()
        || RatingSource::from_db_str(&p.rating_source).is_none()
        || SrsCardStateKind::from_db_str(&p.state_before).is_none()
        || SrsCardStateKind::from_db_str(&p.state_after).is_none()
    {
        return Err(SyncError::InvalidEnvelope("invalid review_log enum value".into()));
    }

    let existing_by_id: Option<i64> = tx
        .query_row(
            "SELECT 1 FROM srs_review_logs WHERE id = ?1",
            params![&p.id],
            |r| r.get(0),
        )
        .optional()?;
    if existing_by_id.is_some() {
        return Ok(ApplyOutcome::Skipped);
    }

    let local_card_id = match p.card_kind.as_str() {
        "flashcard" => {
            let Some(fc_id) = p.flashcard_id.as_deref() else {
                return Err(SyncError::InvalidEnvelope(
                    "flashcard review_log missing flashcard_id".into(),
                ));
            };
            let Some(cid) = ensure_flashcard_srs_card_including_deleted(
                tx,
                fc_id,
                p.card_created_ms.min(p.review_epoch_ms),
            )?
            else {
                return Ok(ApplyOutcome::Deferred(DeferredInfo {
                    kind: "flashcard",
                    key: fc_id.to_string(),
                    label: format!("Thẻ ghi nhớ ({})", short_prefix(fc_id)),
                }));
            };
            cid
        }
        "qbank" => {
            let Some(ref q_key) = p.question_key else {
                return Err(SyncError::InvalidEnvelope(
                    "qbank review_log missing question_key".into(),
                ));
            };
            let Some((question_id, rev_id)) = resolve_question_id_and_revision(tx, q_key)? else {
                return Ok(ApplyOutcome::Deferred(deferred_qbank_info(q_key)));
            };
            let card = ensure_qbank_srs_card(
                tx,
                question_id,
                rev_id,
                p.card_created_ms.min(p.review_epoch_ms),
            )?;
            card.card_id
        }
        other => {
            return Err(SyncError::InvalidEnvelope(format!(
                "unknown card_kind '{other}' in review_log"
            )));
        }
    };

    let effective_supersedes = match p.supersedes_log_id.as_deref() {
        None => None,
        Some(parent_id) => {
            let mut anchor_id = parent_id.to_string();
            let mut visited = HashSet::new();
            visited.insert(anchor_id.clone());
            loop {
                let exists_in_db: Option<i64> = tx
                    .query_row(
                        "SELECT 1 FROM srs_review_logs WHERE id = ?1",
                        params![&anchor_id],
                        |r| r.get(0),
                    )
                    .optional()?;
                if exists_in_db.is_some() {
                    break;
                }
                if let Some(Some(next_parent)) = envelope_parent_by_log_id.get(&anchor_id)
                    && visited.insert(next_parent.clone())
                {
                    anchor_id = next_parent.clone();
                } else {
                    return Ok(ApplyOutcome::Deferred(DeferredInfo {
                        kind: "reviewParent",
                        key: anchor_id.clone(),
                        label: format!("Lịch sử ôn tập gốc ({})", short_prefix(&anchor_id)),
                    }));
                }
            }
            match resolve_supersedes_target_in_tx(tx, &anchor_id, p.created_ms, &p.id)? {
                SupersedesResolution::Target(target) => Some(target),
                SupersedesResolution::MissingParent => {
                    return Ok(ApplyOutcome::Deferred(DeferredInfo {
                        kind: "reviewParent",
                        key: anchor_id.clone(),
                        label: format!("Lịch sử ôn tập gốc ({})", short_prefix(&anchor_id)),
                    }));
                }
                SupersedesResolution::LostTie => return Ok(ApplyOutcome::Skipped),
            }
        }
    };

    let idem_collision: Option<i64> = tx
        .query_row(
            "SELECT 1 FROM srs_review_logs WHERE idempotency_key = ?1",
            params![&p.idempotency_key],
            |r| r.get(0),
        )
        .optional()?;
    let effective_idem_key = if idem_collision.is_some() {
        format!("sync:{source_device_id}:{}", p.id)
    } else {
        p.idempotency_key.clone()
    };

    let local_attempt_id: Option<i64> =
        if let (Some(sess_id), Some(item_ord)) = (&p.attempt_session_id, p.attempt_item_ordinal) {
            tx.query_row(
                "SELECT aa.id
                 FROM answer_attempts AS aa
                 JOIN study_session_items AS ssi ON ssi.id = aa.session_item_id
                 WHERE aa.session_id = ?1 AND ssi.item_ordinal = ?2",
                params![sess_id, item_ord],
                |r| r.get(0),
            )
            .optional()?
        } else {
            None
        };

    tx.execute(
        "INSERT INTO srs_review_logs (
            id, card_id, idempotency_key, supersedes_log_id, attempt_id,
            rating, rating_source, state_before, state_after,
            stability_before, stability_after, difficulty_before, difficulty_after,
            elapsed_days, scheduled_days, review_epoch_ms, due_epoch_ms_after,
            active_focus_ms, scheduler_version, source_device_id, created_ms
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5,
            ?6, ?7, ?8, ?9,
            ?10, ?11, ?12, ?13,
            ?14, ?15, ?16, ?17,
            ?18, ?19, ?20, ?21
         )",
        params![
            &p.id,
            &local_card_id,
            &effective_idem_key,
            &effective_supersedes,
            local_attempt_id,
            p.rating,
            &p.rating_source,
            &p.state_before,
            &p.state_after,
            p.stability_before.max(0.0),
            p.stability_after.max(0.0),
            p.difficulty_before.clamp(0.0, 10.0),
            p.difficulty_after.clamp(0.0, 10.0),
            p.elapsed_days.max(0.0),
            p.scheduled_days.max(0),
            p.review_epoch_ms.max(0),
            p.due_epoch_ms_after.max(0),
            p.active_focus_ms.map(|v| v.clamp(0, 300_000)),
            &p.scheduler_version,
            p.source_device_id.as_deref().or(Some(source_device_id)),
            p.created_ms.max(0),
        ],
    )?;

    replay_card_ids.insert(local_card_id);
    Ok(ApplyOutcome::Applied)
}

fn apply_card_suspended(tx: &Connection, payload_val: &Value) -> Result<ApplyOutcome, SyncError> {
    let p: CardSuspendedPayload = serde_json::from_value(payload_val.clone())?;
    enum SuspendTarget {
        Flashcard(String),
        QBank { question_id: i64, revision_id: i64 },
    }

    let (local_card_id, target) = match p.card_kind.as_str() {
        "flashcard" => {
            let Some(fc_id) = p.flashcard_id.as_deref() else {
                return Err(SyncError::InvalidEnvelope(
                    "flashcard card_suspended missing flashcard_id".into(),
                ));
            };
            let fc_exists: Option<i64> = tx
                .query_row(
                    "SELECT 1 FROM flashcards WHERE id = ?1",
                    params![fc_id],
                    |r| r.get(0),
                )
                .optional()?;
            if fc_exists.is_none() {
                return Ok(ApplyOutcome::Deferred(DeferredInfo {
                    kind: "flashcard",
                    key: fc_id.to_string(),
                    label: format!("Thẻ ghi nhớ ({})", short_prefix(fc_id)),
                }));
            }
            (
                flashcard_card_id(fc_id),
                SuspendTarget::Flashcard(fc_id.to_string()),
            )
        }
        "qbank" => {
            let Some(ref q_key) = p.question_key else {
                return Err(SyncError::InvalidEnvelope(
                    "qbank card_suspended missing question_key".into(),
                ));
            };
            let Some((question_id, revision_id)) = resolve_question_id_and_revision(tx, q_key)? else {
                return Ok(ApplyOutcome::Deferred(deferred_qbank_info(q_key)));
            };
            let source_id: i64 = tx.query_row(
                "SELECT source_id FROM questions WHERE id = ?1",
                params![question_id],
                |r| r.get(0),
            )?;
            (
                qbank_card_id(source_id, &q_key.external_id),
                SuspendTarget::QBank {
                    question_id,
                    revision_id,
                },
            )
        }
        _ => return Ok(ApplyOutcome::Skipped),
    };

    let existing_updated: Option<i64> = tx
        .query_row(
            "SELECT updated_ms FROM srs_cards WHERE card_id = ?1",
            params![&local_card_id],
            |r| r.get(0),
        )
        .optional()?;

    if let Some(ex_updated) = existing_updated {
        if ex_updated >= p.updated_ms {
            return Ok(ApplyOutcome::Skipped);
        }
    } else {
        match target {
            SuspendTarget::Flashcard(fc_id) => {
                if ensure_flashcard_srs_card_including_deleted(tx, &fc_id, p.updated_ms)?.is_none() {
                    return Ok(ApplyOutcome::Deferred(DeferredInfo {
                        kind: "flashcard",
                        key: fc_id.clone(),
                        label: format!("Thẻ ghi nhớ ({})", short_prefix(&fc_id)),
                    }));
                }
            }
            SuspendTarget::QBank {
                question_id,
                revision_id,
            } => {
                ensure_qbank_srs_card(tx, question_id, revision_id, p.updated_ms.max(0))?;
            }
        }
    }

    set_srs_card_suspended_no_outbox_in_tx(tx, &local_card_id, p.is_suspended, p.updated_ms)?;
    Ok(ApplyOutcome::Applied)
}
