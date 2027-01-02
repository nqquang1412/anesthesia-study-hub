//! Nhóm lệnh Tauri cho chỉ mục Tri thức (`KnowledgeIndex`) và tra cứu trích dẫn.

use crate::runtime::state::{AppState, DbManager};
use ash_core::knowledge::{
    BookStudyLinksSnapshot, KnowledgeIndex, KnowledgeIndexStats, MatchedTermSpan, ResolvedCitation,
    TermEvidenceItem, finalize_book_study_links, load_book_study_links_seed,
    resolve_citation_against_books_in_dir,
};
use ash_core::library::list_library_books;
use std::sync::{Arc, Mutex, RwLock};
use tauri::State;

pub(crate) fn refresh_knowledge_index(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    refresh_lock: &Mutex<()>,
) -> Result<(), String> {
    // Serialize rebuilds outside db_manager so stale snapshots never overwrite newer commits.
    let _refresh_guard = refresh_lock
        .lock()
        .map_err(|_| "knowledge refresh mutex poisoned".to_string())?;
    let rebuilt = db_manager
        .with_conn(|conn| KnowledgeIndex::rebuild_from_db(conn).map_err(|e| e.to_string()))?;
    let mut guard = knowledge_index
        .write()
        .unwrap_or_else(|e| e.into_inner());
    *guard = rebuilt;
    Ok(())
}

#[tauri::command]
pub fn knowledge_get_stats(state: State<'_, AppState>) -> Result<KnowledgeIndexStats, String> {
    state.db_manager.check_ready()?;
    let guard = state
        .knowledge_index
        .read()
        .unwrap_or_else(|e| e.into_inner());
    Ok(guard.stats())
}

#[tauri::command]
pub fn knowledge_scan_text(
    state: State<'_, AppState>,
    text: String,
) -> Result<Vec<MatchedTermSpan>, String> {
    state.db_manager.check_ready()?;
    let guard = state
        .knowledge_index
        .read()
        .unwrap_or_else(|e| e.into_inner());
    Ok(guard.scan_text(&text))
}

#[tauri::command]
pub fn knowledge_lookup_term(
    state: State<'_, AppState>,
    term: String,
) -> Result<Vec<TermEvidenceItem>, String> {
    state.db_manager.check_ready()?;
    let guard = state
        .knowledge_index
        .read()
        .unwrap_or_else(|e| e.into_inner());
    Ok(guard.lookup_term(&term))
}

#[tauri::command]
pub async fn knowledge_resolve_citation(
    state: State<'_, AppState>,
    reference_source: String,
) -> Result<Option<ResolvedCitation>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let data_root = state.storage_layout.root.clone();

    tokio::task::spawn_blocking(move || {
        let _pdf_lease = db_manager.activity_gate.try_acquire_pdf_open()?;
        let books =
            db_manager.with_conn(|conn| list_library_books(conn).map_err(|e| e.to_string()))?;
        Ok(resolve_citation_against_books_in_dir(
            &reference_source,
            &books,
            Some(&pdf_engine),
            Some(&data_root),
        ))
    })
    .await
    .map_err(|e| format!("join knowledge_resolve_citation failed: {e}"))?
}

#[tauri::command]
pub async fn knowledge_list_book_study_links(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<BookStudyLinksSnapshot, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);

    tokio::task::spawn_blocking(move || {
        let now_ms = crate::runtime::current_epoch_ms()?;
        let seed = db_manager.with_practice(|conn, practice| {
            crate::commands::studio::allowed(conn, practice, now_ms)?;
            load_book_study_links_seed(conn, &book_id)
        })?;
        // Resolve PDF labels/TOC outside the DB mutex so large books never stall SQLite readers/writers.
        Ok(finalize_book_study_links(seed, Some(&pdf_engine)))
    })
    .await
    .map_err(|e| format!("join knowledge_list_book_study_links failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::refresh_knowledge_index;
    use crate::runtime::state::DbManager;
    use crate::test_support::{acquire_test_pdf_engine, build_single_page_pdf};
    use ash_core::knowledge::KnowledgeIndex;
    use ash_core::library::{create_bookmark, import_pdf_book_from_path};
    use ash_storage::resolve_windows_data_root;
    use std::sync::{Arc, Mutex, RwLock};

    #[test]
    fn refresh_knowledge_index_serializes_concurrent_rebuilds() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));

        let src_pdf = tmp.path().join("Airway.pdf");
        std::fs::write(&src_pdf, build_single_page_pdf("Rocuronium")).unwrap();
        let imported = db_manager
            .with_conn_mut(|conn| {
                import_pdf_book_from_path(conn, &layout, &pdf_engine, &src_pdf, 1000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        db_manager
            .with_conn_mut(|conn| {
                create_bookmark(conn, &imported.book.id, 0, "Sugammadex reversal", 1500)
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        std::thread::scope(|s| {
            for _ in 0..4 {
                let db = Arc::clone(&db_manager);
                let idx = Arc::clone(&knowledge_index);
                let lock = Arc::clone(&knowledge_refresh_lock);
                s.spawn(move || {
                    refresh_knowledge_index(&db, &idx, &lock).unwrap();
                });
            }
        });

        let guard = knowledge_index.read().unwrap();
        assert_eq!(guard.lookup_term("Sugammadex reversal").len(), 1);
    }
}
