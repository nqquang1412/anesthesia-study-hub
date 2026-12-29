//! Nhóm lệnh Tauri cho Thư viện PDF, nhập sách, trình đọc, ghi chú và tìm xuyên sách.

pub mod annotations;
pub mod books;
pub mod cross_book;
pub mod import;
pub mod legacy_pdf;
pub mod reader;
pub mod search;

#[cfg(test)]
mod tests {
    use super::books::populate_book_file_size;
    use super::import::{
        import_pdf_paths_blocking, register_android_picked_batch_blocking,
        register_android_picked_pdf_blocking,
    };
    use super::reader::open_library_book_blocking;
    use crate::commands::knowledge::refresh_knowledge_index;
    use crate::commands::backup::execute_backup_restore;
    use crate::commands::spike::DbManager;
    use crate::protocols::ashmedia::{DEFAULT_MEDIA_CACHE_MAX_BYTES, MediaTileCache};
    use crate::test_support::{acquire_test_pdf_engine, build_single_page_pdf};
    use ash_core::backup::{BackupOptions, create_backup_zip};
    use ash_core::knowledge::KnowledgeIndex;
    use ash_core::library::{
        CreateHighlightInput, NormalizedHighlightRect, create_bookmark, create_highlight,
        delete_highlight, get_reading_position, import_pdf_book_from_path, list_library_books,
        upsert_reading_position,
    };
    use ash_storage::resolve_windows_data_root;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex, RwLock};
    use uuid::Uuid;

    #[test]
    fn backup_restore_closes_open_pdfs_and_rebuilds_knowledge_index() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let media_cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));

        let src_pdf = tmp.path().join("Airway_Guide.pdf");
        std::fs::write(&src_pdf, build_single_page_pdf("Succinylcholine airway")).unwrap();

        let imported = db_manager
            .with_conn_mut(|conn| {
                import_pdf_book_from_path(conn, &layout, &pdf_engine, &src_pdf, 1000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        let hl_before = db_manager
            .with_conn_mut(|conn| {
                create_highlight(
                    conn,
                    CreateHighlightInput {
                        book_id: imported.book.id.clone(),
                        page_index: 0,
                        rects: vec![NormalizedHighlightRect {
                            x: 0.1,
                            y: 0.2,
                            w: 0.3,
                            h: 0.04,
                        }],
                        color_key: "amber".to_string(),
                        quoted_text: "Succinylcholine onset is rapid".to_string(),
                        note_text: "RSI agent".to_string(),
                        term_tags: vec!["Succinylcholine".to_string()],
                    },
                    1100,
                )
                .map_err(|e| e.to_string())
            })
            .unwrap();

        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock).unwrap();
        assert_eq!(
            knowledge_index
                .read()
                .unwrap()
                .lookup_term("Succinylcholine")
                .len(),
            1
        );

        let backup_zip = layout.backups_dir.join("slice2_restore_test.zip");
        db_manager
            .with_conn(|conn| {
                create_backup_zip(
                    conn,
                    &layout,
                    &backup_zip,
                    BackupOptions { include_pdfs: true },
                    "2026-12-10T10:00:00Z",
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();

        db_manager
            .with_conn_mut(|conn| {
                delete_highlight(conn, &hl_before.id, 2000).map_err(|e| e.to_string())?;
                create_highlight(
                    conn,
                    CreateHighlightInput {
                        book_id: imported.book.id.clone(),
                        page_index: 0,
                        rects: vec![NormalizedHighlightRect {
                            x: 0.1,
                            y: 0.3,
                            w: 0.3,
                            h: 0.04,
                        }],
                        color_key: "teal".to_string(),
                        quoted_text: "Rocuronium reversal".to_string(),
                        note_text: "Post backup".to_string(),
                        term_tags: vec!["Rocuronium".to_string()],
                    },
                    2100,
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock).unwrap();
        assert!(
            knowledge_index
                .read()
                .unwrap()
                .lookup_term("Succinylcholine")
                .is_empty()
        );
        assert_eq!(
            knowledge_index
                .read()
                .unwrap()
                .lookup_term("Rocuronium")
                .len(),
            1
        );

        let book_uuid = Uuid::parse_str(&imported.book.id).unwrap();
        let disk_pdf = layout.root.join(&imported.book.file_rel_path);
        pdf_engine.open_book(book_uuid, disk_pdf).unwrap();
        assert_eq!(pdf_engine.memory_stats().open_doc_count, 1);

        let restored = execute_backup_restore(
            &db_manager,
            &pdf_engine,
            &media_cache,
            &knowledge_index,
            &knowledge_refresh_lock,
            &layout,
            &backup_zip,
        )
        .expect("restore helper must succeed");
        assert_eq!(restored.schema_version, 1);
        assert_eq!(pdf_engine.memory_stats().open_doc_count, 0);

        let idx = knowledge_index.read().unwrap();
        assert_eq!(idx.lookup_term("Succinylcholine").len(), 1);
        assert!(idx.lookup_term("Rocuronium").is_empty());
    }

    #[test]
    fn open_book_populates_file_size_and_dto_camel_case_and_bookmark_refreshes_index() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));

        let src_pdf = tmp.path().join("Miller_Airway.pdf");
        let pdf_bytes = build_single_page_pdf("Propofol induction");
        std::fs::write(&src_pdf, &pdf_bytes).unwrap();

        let imported = db_manager
            .with_conn_mut(|conn| {
                import_pdf_book_from_path(conn, &layout, &pdf_engine, &src_pdf, 1000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        let mut listed = db_manager
            .with_conn(|conn| list_library_books(conn).map_err(|e| e.to_string()))
            .unwrap();
        assert_eq!(listed[0].file_size_bytes, 0);
        populate_book_file_size(&layout, &mut listed[0]);
        assert_eq!(listed[0].file_size_bytes, pdf_bytes.len() as u64);

        let opened = open_library_book_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            &imported.book.id,
            5000,
        )
        .unwrap();
        assert_eq!(opened.book.file_size_bytes, pdf_bytes.len() as u64);
        assert_eq!(opened.book.last_opened_ms, Some(5000));
        assert_eq!(opened.metadata.book_id, imported.book.id);
        assert_eq!(opened.metadata.page_count, 1);
        assert!(opened.position.is_none());

        let dto_json = serde_json::to_value(&opened).unwrap();
        assert!(dto_json.get("book").is_some());
        assert!(dto_json["metadata"].get("firstPageWidthPt").is_some());
        assert!(dto_json["metadata"].get("openMs").is_some());

        // Create bookmark -> refresh_knowledge_index -> scan_text finds it
        db_manager
            .with_conn_mut(|conn| {
                create_bookmark(conn, &imported.book.id, 0, "Phản vệ chu phẫu", 6000)
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock).unwrap();
        let spans = knowledge_index
            .read()
            .unwrap()
            .scan_text("Xử trí Phản vệ chu phẫu trong phòng mổ.");
        assert_eq!(spans.len(), 1);
        assert_eq!(spans[0].matched_text, "Phản vệ chu phẫu");

        // Search batch sequence check
        let seq = AtomicU64::new(1);
        let book_uuid = Uuid::parse_str(&imported.book.id).unwrap();
        let batch_ok = pdf_engine
            .search_book_batch(book_uuid, "Propofol", 0, 5, &seq, 1)
            .unwrap();
        assert!(batch_ok.done);
        assert!(!batch_ok.cancelled);
        assert_eq!(batch_ok.hits.len(), 1);

        seq.store(2, Ordering::Release);
        let batch_cancelled = pdf_engine
            .search_book_batch(book_uuid, "Propofol", 0, 5, &seq, 1)
            .unwrap();
        assert!(batch_cancelled.cancelled);

        let _ = pdf_engine.close_all_books();
    }

    #[test]
    fn android_registration_helper_enforces_books_dir_and_cleans_invalid_or_duplicate_files() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());

        // Reject path outside library_books_dir
        let outside_pdf = layout.tmp_dir.join("outside.pdf");
        std::fs::write(&outside_pdf, build_single_page_pdf("Outside")).unwrap();
        let outside_id = Uuid::new_v4().to_string();
        assert!(
            register_android_picked_pdf_blocking(
                &db_manager,
                &layout,
                &pdf_engine,
                &outside_id,
                &outside_pdf.display().to_string(),
                1000,
            )
            .is_err()
        );
        assert!(outside_pdf.is_file(), "outside file must not be deleted");

        // Reject non-PDF inside library_books_dir and clean it up
        let bad_id = Uuid::new_v4().to_string();
        let bad_dest = layout.library_books_dir.join(format!("{bad_id}.pdf"));
        std::fs::write(&bad_dest, b"NOT_A_PDF_HEADER").unwrap();
        assert!(
            register_android_picked_pdf_blocking(
                &db_manager,
                &layout,
                &pdf_engine,
                &bad_id,
                &bad_dest.display().to_string(),
                1000,
            )
            .is_err()
        );
        assert!(!bad_dest.exists(), "invalid staged PDF must be cleaned up");

        // Register first valid PDF in library_books_dir
        let first_id = Uuid::new_v4().to_string();
        let first_dest = layout.library_books_dir.join(format!("{first_id}.pdf"));
        let pdf_bytes = build_single_page_pdf("Sevoflurane MAC");
        std::fs::write(&first_dest, &pdf_bytes).unwrap();
        let res1 = register_android_picked_pdf_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            &first_id,
            &first_dest.display().to_string(),
            2000,
        )
        .unwrap();
        assert!(!res1.deduplicated);
        assert!(first_dest.is_file());

        // Duplicate content with a new UUID cleans up the duplicate file
        let dup_id = Uuid::new_v4().to_string();
        let dup_dest = layout.library_books_dir.join(format!("{dup_id}.pdf"));
        std::fs::write(&dup_dest, &pdf_bytes).unwrap();
        let res2 = register_android_picked_pdf_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            &dup_id,
            &dup_dest.display().to_string(),
            3000,
        )
        .unwrap();
        assert!(res2.deduplicated);
        assert_eq!(res2.book.id, first_id);
        assert!(!dup_dest.exists(), "duplicate staged PDF must be cleaned up");
        assert!(first_dest.is_file(), "original registered PDF must stay");

        // Re-attempting with an already-registered path fails WITHOUT deleting first_dest
        assert!(
            register_android_picked_pdf_blocking(
                &db_manager,
                &layout,
                &pdf_engine,
                &first_id,
                &first_dest.display().to_string(),
                4000,
            )
            .is_err()
        );
        assert!(
            first_dest.is_file(),
            "owned registered PDF must NEVER be deleted on collision"
        );
    }

    #[test]
    fn strict_exam_blocks_qbank_fts_and_preview_ipc_until_exam_expires_or_submits() {
        use crate::commands::qbank::preview::get_preview_question_blocking;
        use crate::commands::qbank::read::search_fts_blocking;
        use ash_core::db::fts::upsert_search_document;

        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let t0 = 1_750_000_000_000i64;
        let sha = "a".repeat(64);

        let question_id: i64 = db_manager
            .with_conn_mut(|conn| {
                let tx = conn.transaction().map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
                     VALUES (1, 'gmhs', 'cat-1', '2026-12-09T00:00:00Z')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO qbank_releases (
                        id, source_id, catalog_version, package_version, declared_scope,
                        source_exported_at, source_archive_sha256, content_sha256,
                        taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json, is_published
                     ) VALUES (1, 1, 1, '1.0', 'all', '2026-12-09T00:00:00Z', ?1, ?1, ?1, ?1,
                               '2026-12-09T00:00:00Z', '{}', 0)",
                    [&sha],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO qbank_modules (
                        release_id, external_id, code, name, order_index, source_created_at, source_updated_at
                     ) VALUES (1, 'mod-1', 1, 'Airway', 1, '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO qbank_lessons (
                        release_id, module_external_id, external_id, name, order_index,
                        source_created_at, source_updated_at
                     ) VALUES (1, 'mod-1', 'les-1', 'RSI', 1, '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO questions (id, source_id, external_id) VALUES (101, 1, 'Q-101')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO question_revisions (
                        id, question_id, source_id, origin_release_id, revision_number, origin_kind,
                        module_external_id, lesson_external_id, difficulty, stem,
                        attending_tip, key_learning_point, reference_source, presentation_sha256
                     ) VALUES (
                        1001, 101, 1, 1, 1, 'original_import', 'mod-1', 'les-1', 3,
                        'Succinylcholine rapid sequence induction',
                        'Check potassium before induction', 'Succinylcholine releases K+',
                        'Miller 9th Ch.34', ?1
                     )",
                    [&sha],
                )
                .map_err(|e| e.to_string())?;
                for (ord, lbl, ok) in [(1, "A", 1), (2, "B", 0), (3, "C", 0), (4, "D", 0)] {
                    tx.execute(
                        "INSERT INTO answer_options (
                            revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                         ) VALUES (1001, ?1, ?2, 'Option text', ?3, 'Detailed rationale')",
                        (ord, lbl, ok),
                    )
                    .map_err(|e| e.to_string())?;
                }
                tx.execute(
                    "INSERT INTO qbank_release_questions (
                        release_id, source_id, question_id, revision_id, source_ordinal,
                        source_record_sha256, source_revision_external_id, live_revision_external_id,
                        academic_lifecycle, source_created_at, source_updated_at
                     ) VALUES (
                        1, 1, 101, 1001, 1, ?1, 'rev-1', 'rev-1', 'published',
                        '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z'
                     )",
                    [&sha],
                )
                .map_err(|e| e.to_string())?;
                tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
                    .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO question_heads (question_id, active_revision_id, upstream_revision_id, availability)
                     VALUES (101, 1001, 1001, 'active')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                upsert_search_document(
                    &tx,
                    "qbank_question",
                    "101",
                    "Succinylcholine RSI",
                    "Succinylcholine releases K+ during burn",
                )
                .map_err(|e| e.to_string())?;
                upsert_search_document(
                    &tx,
                    "library_book",
                    "book-1",
                    "Miller Succinylcholine Chapter",
                    "Textbook reference on neuromuscular blockers",
                )
                .map_err(|e| e.to_string())?;

                // Start an active Exam session with 600s deadline.
                tx.execute(
                    "INSERT INTO study_sessions (
                        id, mode, status, title, filter_snapshot_json, keep_case_order, total_items,
                        current_item_ordinal, time_limit_seconds, started_epoch_ms, deadline_epoch_ms,
                        last_observed_epoch_ms, created_at_utc, updated_at_utc
                     ) VALUES (
                        'exam-active', 'exam', 'in_progress', 'Mock Exam', '{}', 1, 1,
                        1, 600, ?1, ?2, ?1, '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z'
                     )",
                    (t0, t0 + 600_000),
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO study_session_items (
                        session_id, mode, item_ordinal, question_id, question_revision_id, updated_at_utc
                     ) VALUES ('exam-active', 'exam', 1, 101, 1001, '2026-12-09T00:00:00Z')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(101)
            })
            .unwrap();

        // While Exam is active: QBank FTS hits are stripped, library_book remains, and preview is rejected.
        let hits_during_exam =
            search_fts_blocking(&db_manager, "Succinylcholine", None, Some(20), t0 + 5_000).unwrap();
        assert_eq!(hits_during_exam.len(), 1);
        assert_eq!(hits_during_exam[0].entity_kind, "library_book");
        assert!(
            search_fts_blocking(
                &db_manager,
                "Succinylcholine",
                Some("qbank_question"),
                Some(20),
                t0 + 5_000
            )
            .unwrap()
            .is_empty()
        );
        let preview_err =
            get_preview_question_blocking(&db_manager, &knowledge_index, question_id, t0 + 5_000)
                .unwrap_err();
        assert!(preview_err.contains("Đang thi thử"));

        // Once Exam deadline passes, sweep_expired_exam_sessions auto-submits and unlocks both endpoints.
        let hits_after_expiry =
            search_fts_blocking(&db_manager, "Succinylcholine", None, Some(20), t0 + 605_000)
                .unwrap();
        assert!(
            hits_after_expiry
                .iter()
                .any(|hit| hit.entity_kind == "qbank_question" && hit.entity_id == "101")
        );
        let preview_after_expiry =
            get_preview_question_blocking(&db_manager, &knowledge_index, question_id, t0 + 605_000)
                .unwrap();
        assert_eq!(preview_after_expiry.unwrap().question_id, question_id);
    }

    #[test]
    fn register_android_picked_batch_handles_valid_duplicate_and_invalid_without_leaking_files() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());

        let pdf_bytes = build_single_page_pdf("Propofol induction");
        let valid_id = Uuid::new_v4().to_string();
        let valid_dest = layout.library_books_dir.join(format!("{valid_id}.pdf"));
        std::fs::write(&valid_dest, &pdf_bytes).unwrap();

        let dup_id = Uuid::new_v4().to_string();
        let dup_dest = layout.library_books_dir.join(format!("{dup_id}.pdf"));
        std::fs::write(&dup_dest, &pdf_bytes).unwrap();

        let bad_id = Uuid::new_v4().to_string();
        let bad_dest = layout.library_books_dir.join(format!("{bad_id}.pdf"));
        std::fs::write(&bad_dest, b"NOT_A_PDF").unwrap();

        let picked = ash_android_bridge::PickAndImportPdfsResult {
            items: vec![
                ash_android_bridge::PickedPdfBatchItem {
                    book_id: valid_id.clone(),
                    dest_path: valid_dest.display().to_string(),
                    byte_length: pdf_bytes.len() as u64,
                    display_name: Some("Miller_9e.pdf".to_string()),
                },
                ash_android_bridge::PickedPdfBatchItem {
                    book_id: dup_id,
                    dest_path: dup_dest.display().to_string(),
                    byte_length: pdf_bytes.len() as u64,
                    display_name: Some("Miller_9e_copy.pdf".to_string()),
                },
                ash_android_bridge::PickedPdfBatchItem {
                    book_id: bad_id,
                    dest_path: bad_dest.display().to_string(),
                    byte_length: 9,
                    display_name: Some("broken.pdf".to_string()),
                },
            ],
            errors: vec![ash_android_bridge::PickedPdfBatchError {
                display_name: Some("cloud.pdf".to_string()),
                reason: "remote uri rejected".to_string(),
            }],
        };

        let result = register_android_picked_batch_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            picked,
            5000,
        );

        assert_eq!(result.imported.len(), 1);
        assert!(result.imported[0].book.title.contains("Miller_9e"));
        assert_eq!(result.deduplicated.len(), 1);
        assert_eq!(result.deduplicated[0].book.id, valid_id);
        assert_eq!(result.failed.len(), 2);
        assert!(valid_dest.is_file());
        assert!(!dup_dest.exists());
        assert!(!bad_dest.exists());
        assert_eq!(
            std::fs::read_dir(&layout.library_books_dir).unwrap().count(),
            1,
            "duplicate and invalid staged PDFs must be cleaned up"
        );
    }

    #[test]
    fn import_pdf_paths_batch_imports_deduplicates_preserving_reading_position_and_isolates_failures() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());

        let existing_src = tmp.path().join("Miller_Existing.pdf");
        let existing_bytes = build_single_page_pdf("Existing Miller chapter");
        std::fs::write(&existing_src, &existing_bytes).unwrap();
        let existing = db_manager
            .with_conn_mut(|conn| {
                import_pdf_book_from_path(conn, &layout, &pdf_engine, &existing_src, 1000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        db_manager
            .with_conn(|conn| {
                upsert_reading_position(conn, &existing.book.id, 0, 420, 1250, 1500)
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        let dup_src = tmp.path().join("Miller_Copy.pdf");
        std::fs::write(&dup_src, &existing_bytes).unwrap();

        let new_src = tmp.path().join("Barash_New.pdf");
        std::fs::write(&new_src, build_single_page_pdf("New Barash chapter")).unwrap();

        let bad_src = tmp.path().join("Corrupt.pdf");
        std::fs::write(&bad_src, b"NOT_A_VALID_PDF").unwrap();

        let missing_or_traversal = tmp.path().join("..").join("escape.pdf");

        let result = import_pdf_paths_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            vec![
                missing_or_traversal.display().to_string(),
                dup_src.display().to_string(),
                bad_src.display().to_string(),
                new_src.display().to_string(),
            ],
            2000,
        );

        assert_eq!(result.imported.len(), 1);
        assert!(result.imported[0].book.title.contains("Barash_New"));
        assert_eq!(result.deduplicated.len(), 1);
        assert_eq!(result.deduplicated[0].book.id, existing.book.id);
        assert_eq!(result.failed.len(), 2);
        assert_eq!(result.failed[0].display_name.as_deref(), Some("escape.pdf"));
        assert_eq!(result.failed[1].display_name.as_deref(), Some("Corrupt.pdf"));

        let pos = db_manager
            .with_conn(|conn| get_reading_position(conn, &existing.book.id).map_err(|e| e.to_string()))
            .unwrap()
            .expect("reading position must be preserved on deduplicated batch import");
        assert_eq!(pos.scroll_offset_permille, 420);
        assert_eq!(pos.zoom_permille, 1250);
        assert_eq!(pos.updated_ms, 1500);

        let empty_res = import_pdf_paths_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            Vec::new(),
            2100,
        );
        assert!(empty_res.imported.is_empty());
        assert!(empty_res.deduplicated.is_empty());
        assert!(empty_res.failed.is_empty());
    }
}
