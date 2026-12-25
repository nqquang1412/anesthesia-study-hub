mod common;

use std::collections::BTreeSet;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;
use std::time::{Duration, UNIX_EPOCH};

use ash_core::backup::service::restore_backup_zip_with_fault;
use ash_core::backup::{
    BACKUP_FORMAT_V1, BackupError, BackupManifest, BackupManifestFile, BackupOptions,
    create_backup_zip, ensure_daily_auto_backup, inspect_backup_zip, list_verified_backups,
    prune_verified_backups, restore_backup_zip,
};
use ash_core::db::{CURRENT_SCHEMA_VERSION, fts, open_database, verify_database_integrity};
use ash_core::qbank::{QBankStats, import_gmhs_zip, query_qbank_stats};
use ash_core::svg::AshSvgRenderer;
use ash_storage::{StorageLayout, resolve_windows_data_root};
use common::gmhs_fixture::{GmhsSyntheticFixture, sha256_bytes};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

fn setup_populated_store(root: &Path) -> (StorageLayout, rusqlite::Connection, String, String) {
    let layout = resolve_windows_data_root(root).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let gmhs_zip = root.join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&gmhs_zip);
    import_gmhs_zip(&mut conn, &layout, &renderer, &gmhs_zip, 1_893_456_000_000)
        .expect("GMHS v1 fixture must import");

    conn.execute(
        "INSERT INTO flashcard_decks (
            id, name, description, color_token, sort_order, is_default, created_ms, updated_ms
        ) VALUES (
            'deck-before-backup', 'Airway Core', 'Pre-backup deck', 'teal', 1, 1, 1000, 1000
        )",
        [],
    )
    .unwrap();

    let flashcard_png = b"\x89PNG\r\n\x1a\nFAKE_FLASHCARD_BLOB_PAYLOAD".to_vec();
    let flashcard_sha = sha256_bytes(&flashcard_png);
    let flashcard_name = format!("{flashcard_sha}.png");
    fs::write(layout.media_flashcards_dir.join(&flashcard_name), &flashcard_png).unwrap();

    fs::write(
        layout.secrets_dir.join("google_oauth.sealed"),
        b"dpapi-sealed-secret-token-material",
    )
    .unwrap();

    let book_name = format!("{}.pdf", Uuid::new_v4());
    fs::write(
        layout.library_books_dir.join(&book_name),
        b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n",
    )
    .unwrap();

    (layout, conn, flashcard_name, book_name)
}

fn rewrite_zip_with_transforms<F>(src_zip: &Path, dest_zip: &Path, mut transform: F)
where
    F: FnMut(&str, Vec<u8>) -> Option<(String, Vec<u8>)>,
{
    let src_file = File::open(src_zip).unwrap();
    let mut archive = ZipArchive::new(src_file).unwrap();
    let dest_file = File::create(dest_zip).unwrap();
    let mut writer = ZipWriter::new(dest_file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    for idx in 0..archive.len() {
        let mut entry = archive.by_index(idx).unwrap();
        let name = entry.name().unwrap().into_owned();
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf).unwrap();
        if let Some((new_name, new_bytes)) = transform(&name, buf) {
            writer.start_file(new_name, options).unwrap();
            writer.write_all(&new_bytes).unwrap();
        }
    }
    writer.finish().unwrap();
}

#[test]
fn backup_excludes_secrets_wal_and_default_pdfs_while_optional_flag_includes_pdfs() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, flashcard_name, book_name) = setup_populated_store(tmp.path());

    for suffix in ["", "-wal", "-shm", "-journal"] {
        fs::write(layout.db_dir.join(format!("pdf_search_cache.sqlite{suffix}")), b"rebuildable").unwrap();
    }
    fs::write(layout.db_dir.join("pdf_folio_cache.json"), b"{\"version\":1,\"books\":[]}").unwrap();
    // Ensure WAL sidecars exist while connection is open
    assert!(
        layout.db_dir.join("anesthesia.sqlite-wal").exists()
            || layout.db_dir.join("anesthesia.sqlite-shm").exists()
    );

    let default_zip = layout.backups_dir.join("backup_default.zip");
    let default_res = create_backup_zip(
        &conn,
        &layout,
        &default_zip,
        BackupOptions::default(),
        "2026-12-09T10:00:00Z",
    )
    .unwrap();

    assert_eq!(default_res.archive_path, default_zip);
    assert!(!default_res.includes_pdfs);
    assert_eq!(default_res.archive_sha256.len(), 64);
    assert!(default_res.archive_bytes > 0);
    assert_eq!(default_res.file_count, 4); // db + 2 SVGs + 1 flashcard image

    let manifest = inspect_backup_zip(&default_zip).unwrap();
    assert_eq!(manifest.format, BACKUP_FORMAT_V1);
    assert_eq!(manifest.schema_version, CURRENT_SCHEMA_VERSION);
    assert!(!manifest.includes_pdfs);

    let manifest_paths: BTreeSet<&str> = manifest.files.iter().map(|f| f.path.as_str()).collect();
    assert!(manifest_paths.contains("db/anesthesia.sqlite"));
    assert!(
        manifest_paths
            .iter()
            .filter(|p| p.starts_with("media/svg/") && p.ends_with(".svg"))
            .count()
            == 2
    );
    assert!(manifest_paths.contains(format!("media/flashcards/{flashcard_name}").as_str()));
    assert!(
        !manifest_paths
            .iter()
            .any(|p| p.starts_with("secrets/") || p.contains("-wal") || p.contains("-shm") || p.ends_with(".pdf"))
    );

    let archive = ZipArchive::new(File::open(&default_zip).unwrap()).unwrap();
    for name in archive.file_names() {
        let name = name.unwrap();
        assert!(!name.starts_with("secrets/"), "secrets leaked: {name}");
        assert!(!name.ends_with("-wal"), "WAL leaked: {name}");
        assert!(!name.ends_with("-shm"), "SHM leaked: {name}");
        assert!(!name.ends_with("-journal"), "journal leaked: {name}");
        assert!(!name.ends_with(".pdf"), "PDF leaked in default mode: {name}");
    }

    let pdf_zip = layout.backups_dir.join("backup_with_pdfs.zip");
    let pdf_res = create_backup_zip(
        &conn,
        &layout,
        &pdf_zip,
        BackupOptions { include_pdfs: true },
        "2026-12-09T10:05:00Z",
    )
    .unwrap();
    assert!(pdf_res.includes_pdfs);
    assert_eq!(pdf_res.file_count, 5);

    let pdf_manifest = inspect_backup_zip(&pdf_zip).unwrap();
    assert!(pdf_manifest.includes_pdfs);
    for archive in [&pdf_manifest, &manifest] {
        assert!(archive.files.iter().all(|file| !file.path.contains("pdf_search_cache") && !file.path.contains("pdf_folio_cache")));
    }
    let expected_pdf_rel = format!("library/books/{book_name}");
    let expected_pdf_bytes = fs::read(layout.library_books_dir.join(&book_name)).unwrap();
    let pdf_entry = pdf_manifest
        .files
        .iter()
        .find(|f| f.path == expected_pdf_rel)
        .expect("PDF entry must be present when include_pdfs = true");
    assert_eq!(pdf_entry.size_bytes, expected_pdf_bytes.len() as u64);
    assert_eq!(pdf_entry.sha256, sha256_bytes(&expected_pdf_bytes));
}

#[test]
fn backup_and_restore_round_trips_database_and_media_cleanly() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, flashcard_name, book_name) = setup_populated_store(tmp.path());

    let svg_entries_before: Vec<(String, Vec<u8>)> = fs::read_dir(&layout.media_svg_dir)
        .unwrap()
        .map(|res| {
            let p = res.unwrap().path();
            (
                p.file_name().unwrap().to_string_lossy().into_owned(),
                fs::read(&p).unwrap(),
            )
        })
        .collect();
    assert_eq!(svg_entries_before.len(), 2);
    let flashcard_bytes_before = fs::read(layout.media_flashcards_dir.join(&flashcard_name)).unwrap();
    let book_bytes_before = fs::read(layout.library_books_dir.join(&book_name)).unwrap();
    let secret_bytes_before = fs::read(layout.secrets_dir.join("google_oauth.sealed")).unwrap();

    let backup_zip = layout.backups_dir.join("roundtrip_backup.zip");
    create_backup_zip(
        &conn,
        &layout,
        &backup_zip,
        BackupOptions::default(),
        "2026-12-09T11:00:00Z",
    )
    .unwrap();
    let pdf_backup_zip = layout.backups_dir.join("roundtrip_backup_with_pdfs.zip");
    create_backup_zip(
        &conn,
        &layout,
        &pdf_backup_zip,
        BackupOptions { include_pdfs: true },
        "2026-12-09T11:05:00Z",
    )
    .unwrap();

    // Mutate live DB and media after backup
    conn.execute(
        "INSERT INTO flashcard_decks (
            id, name, description, color_token, sort_order, is_default, created_ms, updated_ms
        ) VALUES (
            'deck-after-backup', 'Post-Backup Deck', 'Should vanish after restore', 'amber', 2, 0, 2000, 2000
        )",
        [],
    )
    .unwrap();
    drop(conn);

    for entry in fs::read_dir(&layout.media_svg_dir).unwrap() {
        fs::remove_file(entry.unwrap().path()).unwrap();
    }
    fs::write(layout.media_svg_dir.join("stale_post_backup.svg"), b"<svg/>").unwrap();
    fs::remove_file(layout.media_flashcards_dir.join(&flashcard_name)).unwrap();

    // Simulate stale WAL/SHM files left behind on disk before restore
    fs::write(layout.db_dir.join("anesthesia.sqlite-wal"), b"stale-wal").unwrap();
    fs::write(layout.db_dir.join("anesthesia.sqlite-shm"), b"stale-shm").unwrap();

    let restore_res = restore_backup_zip(&layout, &backup_zip).unwrap();
    assert_eq!(restore_res.schema_version, CURRENT_SCHEMA_VERSION);
    assert_eq!(restore_res.restored_files, 4);
    assert_eq!(restore_res.restored_pdfs, 0);

    assert!(!layout.db_dir.join("anesthesia.sqlite-wal").exists());
    assert!(!layout.db_dir.join("anesthesia.sqlite-shm").exists());
    assert!(!layout.media_svg_dir.join("stale_post_backup.svg").exists());

    let reopened = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    verify_database_integrity(&reopened).unwrap();

    let stats = query_qbank_stats(&reopened).unwrap();
    assert_eq!(
        stats,
        QBankStats {
            source_count: 1,
            release_count: 1,
            module_count: 2,
            lesson_count: 2,
            question_count: 5,
            case_count: 1,
            svg_asset_count: 2,
        }
    );

    let fts_hits = fts::search_fts(&reopened, "mo hinh", Some("qbank_question"), 10).unwrap();
    assert_eq!(fts_hits.len(), 5);
    let accented_hits = fts::search_fts(&reopened, "mô hình", Some("qbank_question"), 10).unwrap();
    assert_eq!(accented_hits.len(), 5);

    let pre_deck_count: i64 = reopened
        .query_row(
            "SELECT COUNT(*) FROM flashcard_decks WHERE id = 'deck-before-backup'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let post_deck_count: i64 = reopened
        .query_row(
            "SELECT COUNT(*) FROM flashcard_decks WHERE id = 'deck-after-backup'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(pre_deck_count, 1);
    assert_eq!(post_deck_count, 0);

    for (svg_name, svg_bytes) in &svg_entries_before {
        let restored_svg = fs::read(layout.media_svg_dir.join(svg_name)).unwrap();
        assert_eq!(&restored_svg, svg_bytes);
    }
    assert_eq!(
        fs::read(layout.media_flashcards_dir.join(&flashcard_name)).unwrap(),
        flashcard_bytes_before
    );
    assert_eq!(
        fs::read(layout.library_books_dir.join(&book_name)).unwrap(),
        book_bytes_before,
        "include_pdfs=false restore must not clobber existing library/books"
    );
    assert_eq!(
        fs::read(layout.secrets_dir.join("google_oauth.sealed")).unwrap(),
        secret_bytes_before
    );
    drop(reopened);

    // Also verify include_pdfs=true restore recovers deleted PDFs cleanly
    fs::remove_file(layout.library_books_dir.join(&book_name)).unwrap();
    let pdf_restore = restore_backup_zip(&layout, &pdf_backup_zip).unwrap();
    assert_eq!(pdf_restore.restored_files, 5);
    assert_eq!(pdf_restore.restored_pdfs, 1);
    assert_eq!(
        fs::read(layout.library_books_dir.join(&book_name)).unwrap(),
        book_bytes_before
    );
}

#[test]
fn restore_rejects_corrupt_or_tampered_zip_and_rolls_back_on_swap_fault() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, flashcard_name, _book_name) = setup_populated_store(tmp.path());

    let valid_zip = layout.backups_dir.join("valid_for_fault_test.zip");
    create_backup_zip(
        &conn,
        &layout,
        &valid_zip,
        BackupOptions::default(),
        "2026-12-09T12:00:00Z",
    )
    .unwrap();

    // Mutate live DB & media after backup so we can verify 100% preservation on error/rollback
    conn.execute(
        "INSERT INTO flashcard_decks (
            id, name, description, color_token, sort_order, is_default, created_ms, updated_ms
        ) VALUES (
            'live-sentinel-deck', 'Live Sentinel', 'Must survive failed restore', 'blue', 9, 0, 9000, 9000
        )",
        [],
    )
    .unwrap();
    drop(conn);

    let sentinel_media_path = layout.media_flashcards_dir.join("live_sentinel.png");
    fs::write(&sentinel_media_path, b"\x89PNG\r\n\x1a\nLIVE_SENTINEL").unwrap();

    // (a) Modify 1 byte in db/anesthesia.sqlite while keeping original manifest -> DigestMismatch
    let tampered_digest_zip = tmp.path().join("tampered_digest.zip");
    rewrite_zip_with_transforms(&valid_zip, &tampered_digest_zip, |name, mut bytes| {
        if name == "db/anesthesia.sqlite" {
            let last = bytes.len() - 1;
            bytes[last] ^= 0xFF;
        }
        Some((name.to_string(), bytes))
    });
    let err_a = restore_backup_zip(&layout, &tampered_digest_zip).unwrap_err();
    assert!(
        matches!(err_a, BackupError::DigestMismatch { ref path } if path == "db/anesthesia.sqlite"),
        "expected DigestMismatch for db/anesthesia.sqlite, got {err_a:?}"
    );

    // (b) Pack garbage SQLite bytes with a matching updated manifest -> CorruptDatabase
    let garbage_db = b"NOT_A_SQLITE_FILE_CORRUPT_PAYLOAD_123456".to_vec();
    let garbage_sha = sha256_bytes(&garbage_db);
    let garbage_len = garbage_db.len() as u64;
    let corrupt_db_zip = tmp.path().join("corrupt_db.zip");
    rewrite_zip_with_transforms(&valid_zip, &corrupt_db_zip, |name, bytes| {
        if name == "db/anesthesia.sqlite" {
            Some((name.to_string(), garbage_db.clone()))
        } else if name == "backup-manifest.json" {
            let mut manifest: BackupManifest = serde_json::from_slice(&bytes).unwrap();
            for f in &mut manifest.files {
                if f.path == "db/anesthesia.sqlite" {
                    f.sha256 = garbage_sha.clone();
                    f.size_bytes = garbage_len;
                }
            }
            Some((
                name.to_string(),
                serde_json::to_vec_pretty(&manifest).unwrap(),
            ))
        } else {
            Some((name.to_string(), bytes))
        }
    });
    let err_b = restore_backup_zip(&layout, &corrupt_db_zip).unwrap_err();
    assert!(
        matches!(err_b, BackupError::CorruptDatabase(_)),
        "expected CorruptDatabase, got {err_b:?}"
    );

    // (c) Forbidden entries: secrets/leak.txt and ../escape.txt -> ForbiddenEntry
    for forbidden_name in ["secrets/leak.txt", "../escape.txt"] {
        let forbidden_zip = tmp.path().join(format!(
            "forbidden_{}.zip",
            forbidden_name.replace(['/', '.'], "_")
        ));
        let src_file = File::open(&valid_zip).unwrap();
        let mut archive = ZipArchive::new(src_file).unwrap();
        let mut writer = ZipWriter::new(File::create(&forbidden_zip).unwrap());
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for idx in 0..archive.len() {
            let mut entry = archive.by_index(idx).unwrap();
            let entry_name = entry.name().unwrap().into_owned();
            let mut buf = Vec::new();
            entry.read_to_end(&mut buf).unwrap();
            writer.start_file(entry_name, opts).unwrap();
            writer.write_all(&buf).unwrap();
        }
        writer.start_file(forbidden_name, opts).unwrap();
        writer.write_all(b"forbidden").unwrap();
        writer.finish().unwrap();

        let err_c = restore_backup_zip(&layout, &forbidden_zip).unwrap_err();
        assert!(
            matches!(err_c, BackupError::ForbiddenEntry(_)),
            "expected ForbiddenEntry for {forbidden_name}, got {err_c:?}"
        );
    }

    // Also reject unsupported future schema version before mutating live storage
    let future_schema_zip = tmp.path().join("future_schema.zip");
    rewrite_zip_with_transforms(&valid_zip, &future_schema_zip, |name, bytes| {
        if name == "backup-manifest.json" {
            let mut manifest: BackupManifest = serde_json::from_slice(&bytes).unwrap();
            manifest.schema_version = CURRENT_SCHEMA_VERSION + 1;
            Some((
                name.to_string(),
                serde_json::to_vec_pretty(&manifest).unwrap(),
            ))
        } else {
            Some((name.to_string(), bytes))
        }
    });
    let err_future = restore_backup_zip(&layout, &future_schema_zip).unwrap_err();
    assert!(
        matches!(
            err_future,
            BackupError::UnsupportedSchemaVersion(v) if v == CURRENT_SCHEMA_VERSION + 1
        ),
        "expected UnsupportedSchemaVersion, got {err_future:?}"
    );

    // Verify live DB & media remained completely untouched across (a), (b), (c)
    {
        let check_conn =
            open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
        let sentinel_count: i64 = check_conn
            .query_row(
                "SELECT COUNT(*) FROM flashcard_decks WHERE id = 'live-sentinel-deck'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(sentinel_count, 1);
    }
    assert!(sentinel_media_path.is_file());

    // Now inject an I/O fault AFTER the DB swap step -> SwapFailedRolledBack + 100% rollback
    let err_swap = restore_backup_zip_with_fault(&layout, &valid_zip, || {
        Err(io::Error::other("injected post-db-swap I/O fault"))
    })
    .unwrap_err();
    assert!(
        matches!(err_swap, BackupError::SwapFailedRolledBack(_)),
        "expected SwapFailedRolledBack, got {err_swap:?}"
    );

    let rolled_back_conn =
        open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    verify_database_integrity(&rolled_back_conn).unwrap();
    let sentinel_after_rollback: i64 = rolled_back_conn
        .query_row(
            "SELECT COUNT(*) FROM flashcard_decks WHERE id = 'live-sentinel-deck'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(sentinel_after_rollback, 1);

    let deck_before_count: i64 = rolled_back_conn
        .query_row(
            "SELECT COUNT(*) FROM flashcard_decks WHERE id = 'deck-before-backup'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(deck_before_count, 1);
    assert!(sentinel_media_path.is_file());
    assert!(layout.media_flashcards_dir.join(&flashcard_name).is_file());
    assert_eq!(
        fs::read_dir(&layout.tmp_dir).unwrap().count(),
        0,
        "staging and rollback temp dirs must be cleaned up"
    );
}

#[test]
fn prune_verified_backups_retains_latest_seven_only() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _flashcard_name, _book_name) = setup_populated_store(tmp.path());

    for day in 1..=10 {
        let name = format!("ash_backup_202612{day:02}.zip");
        let ts = format!("2026-12-{day:02}T08:00:00Z");
        create_backup_zip(
            &conn,
            &layout,
            &layout.backups_dir.join(name),
            BackupOptions::default(),
            &ts,
        )
        .unwrap();
    }

    // Non-backup SQLite snapshots in backups_dir must never be pruned
    let pre_migrate_file = layout.backups_dir.join("pre_migrate_v1_to_v1_keep.sqlite");
    fs::write(&pre_migrate_file, b"sqlite-pre-migrate").unwrap();

    let deleted = prune_verified_backups(&layout.backups_dir, 7).unwrap();
    assert_eq!(deleted, 3);

    for day in 1..=3 {
        let old_path = layout.backups_dir.join(format!("ash_backup_202612{day:02}.zip"));
        assert!(!old_path.exists(), "expected {old_path:?} to be pruned");
    }
    for day in 4..=10 {
        let kept_path = layout.backups_dir.join(format!("ash_backup_202612{day:02}.zip"));
        assert!(kept_path.is_file(), "expected {kept_path:?} to be retained");
    }
    assert!(pre_migrate_file.is_file());

    // Extra check: BackupManifestFile shape stays aligned
    let manifest = inspect_backup_zip(&layout.backups_dir.join("ash_backup_20261210.zip")).unwrap();
    let db_entry: &BackupManifestFile = manifest
        .files
        .iter()
        .find(|f| f.path == "db/anesthesia.sqlite")
        .unwrap();
    assert_eq!(db_entry.sha256.len(), 64);
    assert!(db_entry.size_bytes > 0);
}

#[test]
fn restore_accepts_high_compression_sparse_database_and_pdf_backup() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _flashcard_name, _book_name) = setup_populated_store(tmp.path());

    // Create a large zero-filled freelist in SQLite (>250:1 Deflate ratio) + sparse PDF (>250:1).
    conn.pragma_update(None, "secure_delete", "ON").unwrap();
    let book_sha = "1".repeat(64);
    conn.execute(
        "INSERT INTO library_books (
            id, title, file_rel_path, file_sha256, page_count, created_ms, updated_ms
        ) VALUES (
            'book-sparse', 'Sparse Reference', 'library/books/sparse-ref.pdf', ?1, 1, 1000, 1000
        )",
        [&book_sha],
    )
    .unwrap();
    let four_mib_spaces = " ".repeat(4 * 1024 * 1024);
    for idx in 0..5 {
        conn.execute(
            "INSERT INTO library_highlights (
                id, book_id, page_index, rects_json, color_key, quoted_text, note_text, created_ms, updated_ms
            ) VALUES (
                ?1, 'book-sparse', 0, '[]', 'amber', ?2, '', 1000, 1000
            )",
            rusqlite::params![format!("hl-sparse-{idx}"), &four_mib_spaces],
        )
        .unwrap();
    }
    conn.execute("DELETE FROM library_highlights WHERE book_id = 'book-sparse'", [])
        .unwrap();

    let sparse_pdf_name = format!("{}.pdf", Uuid::new_v4());
    let mut sparse_pdf_bytes = b"%PDF-1.7\n%".to_vec();
    sparse_pdf_bytes.extend(std::iter::repeat_n(b' ', 4 * 1024 * 1024));
    sparse_pdf_bytes.extend_from_slice(b"\n%%EOF\n");
    fs::write(
        layout.library_books_dir.join(&sparse_pdf_name),
        &sparse_pdf_bytes,
    )
    .unwrap();

    let sparse_zip = layout.backups_dir.join("sparse_backup.zip");
    create_backup_zip(
        &conn,
        &layout,
        &sparse_zip,
        BackupOptions { include_pdfs: true },
        "2026-12-09T14:00:00Z",
    )
    .unwrap();
    drop(conn);

    // Confirm both Database and PdfBook entries actually compressed >250:1 in the archive.
    let expected_pdf_entry = format!("library/books/{sparse_pdf_name}");
    {
        let mut archive = ZipArchive::new(File::open(&sparse_zip).unwrap()).unwrap();
        let db_entry = archive.by_name("db/anesthesia.sqlite").unwrap();
        let db_ratio = db_entry.size() / db_entry.compressed_size().max(1);
        assert!(
            db_ratio > 250,
            "expected sparse SQLite compression ratio > 250, got {db_ratio}"
        );
        drop(db_entry);

        let pdf_entry = archive.by_name(&expected_pdf_entry).unwrap();
        let pdf_ratio = pdf_entry.size() / pdf_entry.compressed_size().max(1);
        assert!(
            pdf_ratio > 250,
            "expected sparse PDF compression ratio > 250, got {pdf_ratio}"
        );
    }

    // Remove PDF and restore from the >250:1 backup archive.
    fs::remove_file(layout.library_books_dir.join(&sparse_pdf_name)).unwrap();
    let restored = restore_backup_zip(&layout, &sparse_zip).unwrap();
    assert_eq!(restored.schema_version, CURRENT_SCHEMA_VERSION);
    assert_eq!(
        fs::read(layout.library_books_dir.join(&sparse_pdf_name)).unwrap(),
        sparse_pdf_bytes
    );

    let reopened =
        open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    verify_database_integrity(&reopened).unwrap();
    let book_count: i64 = reopened
        .query_row(
            "SELECT COUNT(*) FROM library_books WHERE id = 'book-sparse'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(book_count, 1);
}

#[test]
fn restore_rejects_empty_sqlite_with_user_version_one() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _flashcard_name, _book_name) = setup_populated_store(tmp.path());

    let valid_zip = layout.backups_dir.join("valid_for_empty_db_test.zip");
    create_backup_zip(
        &conn,
        &layout,
        &valid_zip,
        BackupOptions::default(),
        "2026-12-09T14:30:00Z",
    )
    .unwrap();
    drop(conn);

    // 1. Empty SQLite database with PRAGMA user_version = 1 and matching SHA-256
    let empty_db_path = tmp.path().join("empty_v1.sqlite");
    {
        let empty_conn = rusqlite::Connection::open(&empty_db_path).unwrap();
        empty_conn
            .execute_batch("PRAGMA journal_mode = DELETE; PRAGMA user_version = 1;")
            .unwrap();
    }
    let empty_db_bytes = fs::read(&empty_db_path).unwrap();
    let empty_db_sha = sha256_bytes(&empty_db_bytes);
    let empty_db_len = empty_db_bytes.len() as u64;

    let empty_db_zip = tmp.path().join("empty_v1_backup.zip");
    rewrite_zip_with_transforms(&valid_zip, &empty_db_zip, |name, bytes| {
        if name == "db/anesthesia.sqlite" {
            Some((name.to_string(), empty_db_bytes.clone()))
        } else if name == "backup-manifest.json" {
            let mut manifest: BackupManifest = serde_json::from_slice(&bytes).unwrap();
            for f in &mut manifest.files {
                if f.path == "db/anesthesia.sqlite" {
                    f.sha256 = empty_db_sha.clone();
                    f.size_bytes = empty_db_len;
                }
            }
            Some((
                name.to_string(),
                serde_json::to_vec_pretty(&manifest).unwrap(),
            ))
        } else {
            Some((name.to_string(), bytes))
        }
    });

    let err_empty = restore_backup_zip(&layout, &empty_db_zip).unwrap_err();
    assert!(
        matches!(err_empty, BackupError::CorruptDatabase(_)),
        "expected CorruptDatabase for empty user_version=1 SQLite, got {err_empty:?}"
    );

    // 2. Partial schema missing search_fts virtual table must also be rejected
    let partial_db_path = tmp.path().join("partial_v1.sqlite");
    {
        let partial_conn = open_database(&partial_db_path, &layout.backups_dir).unwrap();
        partial_conn
            .execute_batch("PRAGMA journal_mode = DELETE; DROP TABLE search_fts;")
            .unwrap();
    }
    let partial_db_bytes = fs::read(&partial_db_path).unwrap();
    let partial_db_sha = sha256_bytes(&partial_db_bytes);
    let partial_db_len = partial_db_bytes.len() as u64;

    let partial_db_zip = tmp.path().join("partial_v1_backup.zip");
    rewrite_zip_with_transforms(&valid_zip, &partial_db_zip, |name, bytes| {
        if name == "db/anesthesia.sqlite" {
            Some((name.to_string(), partial_db_bytes.clone()))
        } else if name == "backup-manifest.json" {
            let mut manifest: BackupManifest = serde_json::from_slice(&bytes).unwrap();
            for f in &mut manifest.files {
                if f.path == "db/anesthesia.sqlite" {
                    f.sha256 = partial_db_sha.clone();
                    f.size_bytes = partial_db_len;
                }
            }
            Some((
                name.to_string(),
                serde_json::to_vec_pretty(&manifest).unwrap(),
            ))
        } else {
            Some((name.to_string(), bytes))
        }
    });

    let err_partial = restore_backup_zip(&layout, &partial_db_zip).unwrap_err();
    assert!(
        matches!(err_partial, BackupError::CorruptDatabase(_)),
        "expected CorruptDatabase for DB missing search_fts, got {err_partial:?}"
    );

    // Verify live database remained untouched
    let live_conn =
        open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let stats = query_qbank_stats(&live_conn).unwrap();
    assert_eq!(stats.question_count, 5);
}

#[test]
fn prune_verified_backups_orders_mixed_rfc3339_timestamps_and_mtime_before_filename() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _flashcard_name, _book_name) = setup_populated_store(tmp.path());

    // Adversarial filenames (old_* starts with 'z_', new_* starts with 'a_') and mixed RFC3339
    // formats (Z, .500Z, .999Z, +07:00, -05:00) where raw ASCII sorting fails completely.
    let cases = [
        ("z_old_01.zip", "2026-12-09T16:31:45.500+07:00", false), // 09:31:45.500Z -> prune
        ("z_old_02.zip", "2026-12-09T10:00:00Z", false),           // 10:00:00.000Z -> prune
        ("z_old_03.zip", "2026-12-09T10:00:00.500Z", false),       // 10:00:00.500Z -> prune
        ("a_new_04.zip", "2026-12-09T16:00:00+05:00", true),       // 11:00:00.000Z -> keep
        ("a_new_05.zip", "2026-12-09T11:30:00Z", true),            // 11:30:00.000Z -> keep
        ("a_new_06.zip", "2026-12-09T11:30:00.999Z", true),        // 11:30:00.999Z -> keep
        ("a_new_07.zip", "2026-12-09T07:00:00-05:00", true),       // 12:00:00.000Z -> keep
        ("a_new_08.zip", "2026-12-09T12:30:00Z", true),            // 12:30:00.000Z -> keep
        ("a_new_09.zip", "2026-12-09T19:30:00.125+07:00", true),   // 12:30:00.125Z -> keep
        ("a_new_10.zip", "2026-12-09T08:00:00-05:00", true),       // 13:00:00.000Z -> keep
    ];

    for (name, ts, _) in cases {
        create_backup_zip(
            &conn,
            &layout,
            &layout.backups_dir.join(name),
            BackupOptions::default(),
            ts,
        )
        .unwrap();
    }

    let deleted = prune_verified_backups(&layout.backups_dir, 7).unwrap();
    assert_eq!(deleted, 3);
    for (name, _, should_keep) in cases {
        let p = layout.backups_dir.join(name);
        assert_eq!(
            p.is_file(),
            should_keep,
            "unexpected retention state for {name} ({should_keep})"
        );
    }

    // Tie-break test: identical created_at_utc must prioritize modified_nanos over file_name.
    let tie_dir = tmp.path().join("tie_backups");
    fs::create_dir_all(&tie_dir).unwrap();
    let older_mtime_zip = tie_dir.join("z_older_mtime.zip");
    let newer_mtime_zip = tie_dir.join("a_newer_mtime.zip");
    create_backup_zip(
        &conn,
        &layout,
        &older_mtime_zip,
        BackupOptions::default(),
        "2026-12-09T15:00:00Z",
    )
    .unwrap();
    create_backup_zip(
        &conn,
        &layout,
        &newer_mtime_zip,
        BackupOptions::default(),
        "2026-12-09T15:00:00Z",
    )
    .unwrap();

    OpenOptions::new()
        .write(true)
        .open(&older_mtime_zip)
        .unwrap()
        .set_modified(UNIX_EPOCH + Duration::from_secs(1_700_000_000))
        .unwrap();
    OpenOptions::new()
        .write(true)
        .open(&newer_mtime_zip)
        .unwrap()
        .set_modified(UNIX_EPOCH + Duration::from_secs(1_700_001_000))
        .unwrap();

    let tie_deleted = prune_verified_backups(&tie_dir, 1).unwrap();
    assert_eq!(tie_deleted, 1);
    assert!(!older_mtime_zip.exists(), "older mtime must be pruned even with 'z_' prefix");
    assert!(newer_mtime_zip.is_file(), "newer mtime must be retained even with 'a_' prefix");
}

#[test]
fn auto_snapshot_restores_connection_settings_and_refuses_broken_foreign_keys() {
    use ash_core::backup::{ensure_daily_auto_backup_with_snapshot, snapshot_database_for_backup};
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _, _) = setup_populated_store(tmp.path());
    conn.execute_batch("PRAGMA mmap_size=4194304").unwrap();
    let mapping = || conn.query_row("PRAGMA mmap_size", [], |r| r.get::<_, i64>(0)).unwrap();
    let durability = || (
        conn.query_row("PRAGMA synchronous", [], |r| r.get::<_, i64>(0)).unwrap(),
        conn.query_row("PRAGMA journal_mode", [], |r| r.get::<_, String>(0)).unwrap(),
    );
    let before = (mapping(), durability());
    let run = |day| ensure_daily_auto_backup_with_snapshot(&layout, day, 7, |p| {
        snapshot_database_for_backup(&conn, p)
    });
    let zip = run(1_796_000_000_000).unwrap().backup.unwrap().archive_path;
    assert_eq!((mapping(), durability()), before);
    assert!(inspect_backup_zip(&zip).is_ok());
    conn.execute_batch("PRAGMA foreign_keys=OFF;
        CREATE TABLE invalid_child(id INTEGER REFERENCES library_books(id));
        INSERT INTO invalid_child VALUES(123);").unwrap();
    assert!(run(1_796_086_400_000).is_err());
    assert_eq!((mapping(), durability()), before);
    assert_eq!(list_verified_backups(&layout.backups_dir).unwrap().len(), 1);
    let backup_entries: Vec<String> = std::fs::read_dir(&layout.backups_dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(!backup_entries.iter().any(|n| n.starts_with(".ash_tmp_")));
    assert_eq!(
        backup_entries.iter().filter(|n| n.as_str() != ".managed").count(),
        1
    );
    assert_eq!(std::fs::read_dir(&layout.tmp_dir).unwrap().count(), 0);
}

#[test]
fn large_daily_snapshot_restores_with_matching_manifest_and_archive_hashes() {
    use ash_core::backup::{ensure_daily_auto_backup_with_snapshot, snapshot_database_for_backup};
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _, _) = setup_populated_store(tmp.path());
    // Populate >1.5 MiB payload inside a genuine Schema v1 table so stream_daily_snapshot runs
    // and the snapshot conforms 100% to the strict Schema v1 reference validator.
    let large_payload: String = (0..1_500_017)
        .map(|i| (b'a' + (i % 26) as u8) as char)
        .collect();
    conn.execute(
        "INSERT INTO study_resource_drafts (item, payload, updated) VALUES ('daily-probe', ?1, 1000)",
        [&large_payload],
    )
    .unwrap();
    let read_probe = |db: &rusqlite::Connection| {
        db.query_row(
            "SELECT payload FROM study_resource_drafts WHERE item = 'daily-probe'",
            [],
            |r| r.get::<_, String>(0),
        )
        .unwrap()
    };
    let before = read_probe(&conn);
    let backup = ensure_daily_auto_backup_with_snapshot(&layout, 1_796_000_000_000, 7, |p| {
        snapshot_database_for_backup(&conn, p)
    })
    .unwrap()
    .backup
    .unwrap();
    let bytes = fs::read(&backup.archive_path).unwrap();
    assert_eq!(backup.archive_bytes, bytes.len() as u64);
    assert_eq!(backup.archive_sha256, sha256_bytes(&bytes));
    let mut zip = ZipArchive::new(io::Cursor::new(&bytes)).unwrap();
    let db = zip.by_name("db/anesthesia.sqlite").unwrap();
    assert_eq!(db.compression(), CompressionMethod::Deflated);
    let dest = tempfile::tempdir().unwrap();
    let restored = resolve_windows_data_root(dest.path()).unwrap();
    restore_backup_zip(&restored, &backup.archive_path).unwrap();
    let db = open_database(
        &restored.db_dir.join("anesthesia.sqlite"),
        &restored.backups_dir,
    )
    .unwrap();
    assert_eq!(read_probe(&db), before);
}

#[test]
fn auto_backup_does_not_publish_if_connection_fails_before_snapshot() {
    use ash_core::backup::{BackupError, ensure_daily_auto_backup_with_snapshot};
    let tmp = tempfile::tempdir().unwrap();
    let (layout, _conn, _, _) = setup_populated_store(tmp.path());
    let result = ensure_daily_auto_backup_with_snapshot(&layout, 1_796_000_000_000, 7, |_| {
        Err(BackupError::CorruptDatabase("connection unavailable".into()))
    });
    assert!(matches!(result, Err(BackupError::CorruptDatabase(_))));
    assert_eq!(std::fs::read_dir(&layout.backups_dir).unwrap().count(), 0);
    assert_eq!(std::fs::read_dir(&layout.tmp_dir).unwrap().count(), 0);
}

#[test]
fn daily_auto_backup_is_idempotent_per_utc_day_and_retains_seven_newest_copies() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _flashcard_name, _book_name) = setup_populated_store(tmp.path());

    // Simulate 9 consecutive UTC days
    let base_ms = 1_796_000_000_000i64;
    let day_ms = 86_400_000i64;
    for day in 0..9 {
        let ts = base_ms + day * day_ms;
        let first = ensure_daily_auto_backup(&conn, &layout, ts, 7).unwrap();
        assert!(first.created, "expected backup created on day {day}");
        assert!(!first.backup.as_ref().unwrap().includes_pdfs);

        // Same UTC day must be a no-op
        let repeat = ensure_daily_auto_backup(&conn, &layout, ts + 3_600_000, 7).unwrap();
        assert!(!repeat.created, "repeat on same UTC day must not create duplicate");
    }

    let entries = list_verified_backups(&layout.backups_dir).unwrap();
    assert_eq!(entries.len(), 7);
    assert!(entries[0].created_at_utc > entries[6].created_at_utc);
    assert!(entries.iter().all(|e| !e.includes_pdfs));
}

#[test]
fn daily_auto_backup_with_snapshot_prunes_and_reports_exact_verified_count() {
    use ash_core::backup::{ensure_daily_auto_backup_with_snapshot, snapshot_database_for_backup};
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _, _) = setup_populated_store(tmp.path());

    let base_ms = 1_796_000_000_000i64;
    let day_ms = 86_400_000i64;
    for day in 0..9 {
        let ts = base_ms + day * day_ms;
        let first = ensure_daily_auto_backup_with_snapshot(&layout, ts, 7, |snap| {
            snapshot_database_for_backup(&conn, snap)
        })
        .unwrap();
        assert!(first.created, "expected backup created on day {day}");
        let expected_pruned = usize::from(day >= 7);
        let expected_verified = (day as usize + 1).min(7);
        assert_eq!(first.pruned_count, expected_pruned, "day {day} pruned_count");
        assert_eq!(first.verified_count, expected_verified, "day {day} verified_count");

        let repeat = ensure_daily_auto_backup_with_snapshot(&layout, ts + 3_600_000, 7, |snap| {
            snapshot_database_for_backup(&conn, snap)
        })
        .unwrap();
        assert!(!repeat.created, "repeat on day {day} must be a no-op");
        assert_eq!(repeat.pruned_count, 0);
        assert_eq!(repeat.verified_count, expected_verified);
    }

    let entries = list_verified_backups(&layout.backups_dir).unwrap();
    assert_eq!(entries.len(), 7);
    assert!(entries[0].created_at_utc > entries[6].created_at_utc);
}

#[test]
#[ignore = "manual benchmark reading ASH_BENCH_DATA_DIR"]
fn bench_daily_auto_backup_from_env() {
    use ash_core::backup::{ensure_daily_auto_backup_with_snapshot, snapshot_database_for_backup};
    use std::time::Instant;

    let root = std::env::var_os("ASH_BENCH_DATA_DIR")
        .expect("ASH_BENCH_DATA_DIR must point to isolated QA project root");
    let layout = resolve_windows_data_root(Path::new(&root)).unwrap();
    let conn = open_database(&layout.db_dir.join("anesthesia.sqlite"), &layout.backups_dir).unwrap();
    let clear_backups = || {
        for entry in fs::read_dir(&layout.backups_dir).unwrap() {
            let p = entry.unwrap().path();
            if p.is_file() {
                fs::remove_file(p).unwrap();
            }
        }
    };

    let base_ms = 1_796_000_000_000i64;
    let day_ms = 86_400_000i64;
    let mut zero_ms = Vec::with_capacity(3);
    let mut bytes = 0u64;
    let mut sha = String::new();
    for i in 0..3 {
        clear_backups();
        let t0 = Instant::now();
        let out = ensure_daily_auto_backup_with_snapshot(&layout, base_ms + i * day_ms, 7, |snap| {
            snapshot_database_for_backup(&conn, snap)
        })
        .unwrap();
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert!(out.created);
        assert_eq!(out.verified_count, 1);
        let b = out.backup.unwrap();
        assert!(inspect_backup_zip(&b.archive_path).is_ok());
        bytes = b.archive_bytes;
        sha = b.archive_sha256;
        zero_ms.push((elapsed_ms * 10.0).round() / 10.0);
    }

    clear_backups();
    for d in 10..17 {
        let out = ensure_daily_auto_backup_with_snapshot(&layout, base_ms + d * day_ms, 7, |snap| {
            snapshot_database_for_backup(&conn, snap)
        })
        .unwrap();
        assert!(out.created);
    }
    let mut seven_ms = Vec::with_capacity(3);
    for i in 0..3 {
        let t0 = Instant::now();
        let out = ensure_daily_auto_backup_with_snapshot(
            &layout,
            base_ms + (20 + i) * day_ms,
            7,
            |snap| snapshot_database_for_backup(&conn, snap),
        )
        .unwrap();
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert!(out.created);
        assert_eq!(out.pruned_count, 1);
        assert_eq!(out.verified_count, 7);
        let b = out.backup.unwrap();
        assert!(inspect_backup_zip(&b.archive_path).is_ok());
        bytes = b.archive_bytes;
        sha = b.archive_sha256;
        seven_ms.push((elapsed_ms * 10.0).round() / 10.0);
    }
    clear_backups();

    println!(
        "BENCH_RESULT {{\"zero_existing_ms\":{zero_ms:?},\"seven_existing_ms\":{seven_ms:?},\"bytes\":{bytes},\"sha256\":\"{sha}\"}}"
    );
}

fn replace_db_in_backup_zip(src_zip: &Path, dest_zip: &Path, new_db_bytes: &[u8]) {
    let new_sha = sha256_bytes(new_db_bytes);
    let new_len = new_db_bytes.len() as u64;
    rewrite_zip_with_transforms(src_zip, dest_zip, |name, bytes| {
        if name == "db/anesthesia.sqlite" {
            Some((name.to_string(), new_db_bytes.to_vec()))
        } else if name == "backup-manifest.json" {
            let mut manifest: BackupManifest = serde_json::from_slice(&bytes).unwrap();
            for f in &mut manifest.files {
                if f.path == "db/anesthesia.sqlite" {
                    f.sha256 = new_sha.clone();
                    f.size_bytes = new_len;
                }
            }
            Some((
                name.to_string(),
                serde_json::to_vec_pretty(&manifest).unwrap(),
            ))
        } else {
            Some((name.to_string(), bytes))
        }
    });
}

#[test]
fn t09_t29_t43_t44_t45_t52_sqlite_reference_validator_rules() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _, _) = setup_populated_store(tmp.path());

    // T43: DB created by app (with sqlite_sequence from resources AUTOINCREMENT + ANALYZE sqlite_stat1)
    conn.execute(
        "INSERT INTO study_resource_outbox (event, uploaded) VALUES ('{}', 0)",
        [],
    )
    .unwrap();
    conn.execute_batch("ANALYZE;").unwrap();

    let base_valid_zip = layout.backups_dir.join("t43_valid.zip");
    create_backup_zip(
        &conn,
        &layout,
        &base_valid_zip,
        BackupOptions::default(),
        "2026-12-17T08:00:00Z",
    )
    .unwrap();
    drop(conn);

    // T43 roundtrip succeeds cleanly and FTS5 + writes still work with trusted_schema=OFF
    let t43_dest_tmp = tempfile::tempdir().unwrap();
    let t43_layout = resolve_windows_data_root(t43_dest_tmp.path()).unwrap();
    restore_backup_zip(&t43_layout, &base_valid_zip).unwrap();
    let t43_conn = open_database(
        &t43_layout.db_dir.join("anesthesia.sqlite"),
        &t43_layout.backups_dir,
    )
    .unwrap();
    assert_eq!(
        fts::search_fts(&t43_conn, "mo hinh", Some("qbank_question"), 10)
            .unwrap()
            .len(),
        5
    );
    drop(t43_conn);

    // Helper: create a clean snapshot DB file for mutation tests
    let make_mutated_zip = |label: &str, mutate_sql: &str| -> std::path::PathBuf {
        let db_path = tmp.path().join(format!("{label}.sqlite"));
        let c = open_database(&db_path, &layout.backups_dir).unwrap();
        c.execute_batch("PRAGMA journal_mode = DELETE;").unwrap();
        c.execute_batch(mutate_sql).unwrap();
        drop(c);
        let db_bytes = fs::read(&db_path).unwrap();
        let out_zip = tmp.path().join(format!("{label}.zip"));
        replace_db_in_backup_zip(&base_valid_zip, &out_zip, &db_bytes);
        out_zip
    };

    // T29a: Altered immutable trigger (same name/table, missing RAISE(ABORT)) -> rejected
    let altered_trigger_zip = make_mutated_zip(
        "t29_altered_trigger",
        "DROP TRIGGER question_revisions_no_update;
         CREATE TRIGGER question_revisions_no_update BEFORE UPDATE ON question_revisions BEGIN SELECT 1; END;",
    );
    assert!(matches!(
        restore_backup_zip(&t43_layout, &altered_trigger_zip).unwrap_err(),
        BackupError::CorruptDatabase(_)
    ));

    // T29b: Extra 52nd trigger -> rejected
    let extra_trigger_zip = make_mutated_zip(
        "t29_extra_trigger",
        "CREATE TRIGGER sneaky_trigger AFTER INSERT ON flashcard_decks BEGIN SELECT 1; END;",
    );
    assert!(matches!(
        restore_backup_zip(&t43_layout, &extra_trigger_zip).unwrap_err(),
        BackupError::CorruptDatabase(_)
    ));

    // T09a: Malformed exam_item_insights column -> rejected
    let bad_insights_zip = make_mutated_zip(
        "t09_bad_insights",
        "ALTER TABLE exam_item_insights ADD COLUMN unexpected TEXT;",
    );
    assert!(matches!(
        restore_backup_zip(&t43_layout, &bad_insights_zip).unwrap_err(),
        BackupError::CorruptDatabase(_)
    ));

    // T09b: Path outside library/books/ and traversal crafted with ignore_check_constraints -> rejected
    let outside_book_rel_zip = make_mutated_zip(
        "t09_outside_book_rel",
        "INSERT INTO library_books (id, title, file_rel_path, file_sha256, page_count, created_ms, updated_ms)
         VALUES ('b1', 'Outside', 'secrets/token.pdf', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 1, 1, 1);",
    );
    assert!(matches!(
        restore_backup_zip(&t43_layout, &outside_book_rel_zip).unwrap_err(),
        BackupError::CorruptDatabase(_)
    ));

    let bad_book_rel_zip = make_mutated_zip(
        "t09_bad_book_rel",
        "PRAGMA ignore_check_constraints = ON;
         INSERT INTO library_books (id, title, file_rel_path, file_sha256, page_count, created_ms, updated_ms)
         VALUES ('b1', 'Escape', '../secrets/token.pdf', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 1, 1, 1);",
    );
    assert!(matches!(
        restore_backup_zip(&t43_layout, &bad_book_rel_zip).unwrap_err(),
        BackupError::CorruptDatabase(_)
    ));

    // T44a: Genuine pre-Wave-4 Schema v1 DB missing resources & insights extensions -> accepted & post-checked
    let pre_wave4_db = tmp.path().join("t44_pre_wave4.sqlite");
    {
        let c = ash_core::db::migrator::create_pre_wave4_schema_v1_database(&pre_wave4_db).unwrap();
        drop(c);
    }
    let pre_wave4_zip = tmp.path().join("t44_pre_wave4.zip");
    replace_db_in_backup_zip(&base_valid_zip, &pre_wave4_zip, &fs::read(&pre_wave4_db).unwrap());
    let pre_w4_tmp = tempfile::tempdir().unwrap();
    let pre_w4_layout = resolve_windows_data_root(pre_w4_tmp.path()).unwrap();
    restore_backup_zip(&pre_w4_layout, &pre_wave4_zip).unwrap();
    let pre_w4_conn = open_database(
        &pre_w4_layout.db_dir.join("anesthesia.sqlite"),
        &pre_w4_layout.backups_dir,
    )
    .unwrap();
    let has_osce_idx: i64 = pre_w4_conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'osce_single_run'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(has_osce_idx, 1, "post-restore open must recreate missing Wave 4 extensions");
    drop(pre_w4_conn);

    // T44b: Partial resources extension (missing osce_single_run index) -> rejected
    let bad_ext_zip = make_mutated_zip("t44_missing_osce_idx", "DROP INDEX osce_single_run;");
    assert!(matches!(
        restore_backup_zip(&t43_layout, &bad_ext_zip).unwrap_err(),
        BackupError::CorruptDatabase(_)
    ));

    // T45: user_version = 0 -> rejected
    let v0_zip = make_mutated_zip("t45_user_version_0", "PRAGMA user_version = 0;");
    assert!(matches!(
        restore_backup_zip(&t43_layout, &v0_zip).unwrap_err(),
        BackupError::CorruptDatabase(_)
    ));

    // T52 (manifest vs DB PDF hash mismatch when includes_pdfs = true) -> rejected before swap
    let t52_tmp = tempfile::tempdir().unwrap();
    let (t52_layout, t52_conn, _, t52_book_name) = setup_populated_store(t52_tmp.path());
    let wrong_sha = "f".repeat(64);
    t52_conn
        .execute(
            "INSERT INTO library_books (id, title, file_rel_path, file_sha256, page_count, created_ms, updated_ms)
             VALUES ('book-mismatch', 'Mismatch', ?1, ?2, 1, 1000, 1000)",
            rusqlite::params![format!("library/books/{t52_book_name}"), &wrong_sha],
        )
        .unwrap();
    let t52_zip = t52_layout.backups_dir.join("t52_pdf_hash_mismatch.zip");
    create_backup_zip(
        &t52_conn,
        &t52_layout,
        &t52_zip,
        BackupOptions { include_pdfs: true },
        "2026-12-17T08:10:00Z",
    )
    .unwrap();
    drop(t52_conn);
    assert!(matches!(
        restore_backup_zip(&t43_layout, &t52_zip).unwrap_err(),
        BackupError::CorruptDatabase(_)
    ));
}

#[test]
fn t54_classifies_gmhs_sync_backup_and_mixed_signature_zips() {
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _, _) = setup_populated_store(tmp.path());

    // 1. Real GMHS fixture ZIP -> NotBackupQbankZip
    let gmhs_zip = tmp.path().join("real_gmhs.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&gmhs_zip);
    assert!(matches!(
        inspect_backup_zip(&gmhs_zip).unwrap_err(),
        BackupError::NotBackupQbankZip
    ));

    // 2. Sync ZIP (sync-manifest.json with format ASH_SYNC_V1) -> NotBackupSyncZip
    let sync_zip = tmp.path().join("real_sync.zip");
    {
        let mut writer = ZipWriter::new(File::create(&sync_zip).unwrap());
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        writer.start_file("sync-manifest.json", opts).unwrap();
        writer
            .write_all(br#"{"format":"ASH_SYNC_V1","schemaVersion":1,"files":[]}"#)
            .unwrap();
        writer.finish().unwrap();
    }
    assert!(matches!(
        inspect_backup_zip(&sync_zip).unwrap_err(),
        BackupError::NotBackupSyncZip
    ));

    // 3. Valid backup ZIP -> Ok
    let backup_zip = tmp.path().join("real_backup.zip");
    create_backup_zip(
        &conn,
        &layout,
        &backup_zip,
        BackupOptions::default(),
        "2026-12-17T08:15:00Z",
    )
    .unwrap();
    assert!(inspect_backup_zip(&backup_zip).is_ok());

    // 4. Ambiguous mixed-signature ZIP (backup-manifest.json + sync-manifest.json) -> InvalidArchive
    let mixed_zip = tmp.path().join("mixed_signatures.zip");
    {
        let mut src = ZipArchive::new(File::open(&backup_zip).unwrap()).unwrap();
        let mut writer = ZipWriter::new(File::create(&mixed_zip).unwrap());
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for idx in 0..src.len() {
            let mut e = src.by_index(idx).unwrap();
            let name = e.name().unwrap().to_string();
            let mut data = Vec::new();
            e.read_to_end(&mut data).unwrap();
            writer.start_file(name, opts).unwrap();
            writer.write_all(&data).unwrap();
        }
        writer.start_file("sync-manifest.json", opts).unwrap();
        writer
            .write_all(br#"{"format":"ASH_SYNC_V1","schemaVersion":1,"files":[]}"#)
            .unwrap();
        writer.finish().unwrap();
    }
    assert!(matches!(
        inspect_backup_zip(&mixed_zip).unwrap_err(),
        BackupError::InvalidArchive(_)
    ));
}

#[test]
fn t01_t49_four_phase_disk_budget_and_edge_cases() {
    use ash_core::backup::{
        CommitPendingMarker, LiveDiskFootprint, RECOVERY_RESERVE_BYTES, RestoreDiskPhaseInput,
        SnapshotFileEntry, compute_restore_disk_budget, compute_rollback_disk_requirement,
        estimate_phase_a_saf_bytes, estimate_zip_archive_bytes,
    };

    const MIB: u64 = 1024 * 1024;
    let h = RECOVERY_RESERVE_BYTES;
    assert_eq!(h, 128 * MIB);

    // Phase A checked math + overflow detection
    assert_eq!(estimate_phase_a_saf_bytes(0), Some(h));
    assert_eq!(estimate_phase_a_saf_bytes(10 * MIB), Some(10 * MIB + h));
    assert_eq!(estimate_phase_a_saf_bytes(u64::MAX), None);

    // ZIP estimate Z checks path length + ZIP64 + 16 MiB floor + overflow
    let z = estimate_zip_archive_bytes(100 * MIB, 10, 500).unwrap();
    assert!(z > 100 * MIB + 16 * MIB);
    assert_eq!(estimate_zip_archive_bytes(u64::MAX, 1, 10), None);

    // T49: 512 MiB DB with 640 MiB free before copy MUST NOT report enough space!
    let fp_512 = LiveDiskFootprint {
        db_bytes: 512 * MIB,
        sidecars_bytes: 0,
        media_bytes: 0,
        media_file_count: 0,
        media_path_bytes: 0,
        pdf_bytes: 0,
        pdf_file_count: 0,
        pdf_path_bytes: 0,
    };
    let input_512 = RestoreDiskPhaseInput {
        staged_expanded_bytes: 512 * MIB,
        staged_file_count: 1,
        staged_db_bytes: 512 * MIB,
        staged_non_db_bytes: 0,
        needs_pre_restore_zip: true,
        pre_restore_include_pdfs: false,
        restore_includes_pdfs: false,
        rescue_mode: false,
        live_footprint: fp_512,
        verify_scratch_overlaps_work: false,
        safety_db_overlaps_verify: false,
    };
    let budget = compute_restore_disk_budget(&input_512).unwrap();
    // Phase B > Phase C > Phase D > Rollback (no double counting S in Phase C!)
    assert_eq!(budget.phase_b_before_staging - budget.phase_c_before_safety_zip, budget.s_bytes);
    assert!(budget.phase_c_before_safety_zip > budget.phase_d_before_snapshot);
    assert!(budget.phase_d_before_snapshot > budget.rollback_on_disk);
    // 640 MiB is strictly below Rollback (512 MiB + 16 MiB scratch + 128 MiB H = 656 MiB)
    // AND strictly below Phase D (R + max(V, W) + H >= 1168 MiB)!
    assert!(640 * MIB < budget.rollback_on_disk);
    assert!(640 * MIB < budget.phase_d_before_snapshot);
    assert_eq!(budget.rollback_on_disk, 512 * MIB + 16 * MIB + 128 * MIB);

    // Overlapping uncleaned verify scratch adds V + W instead of max(V, W)
    let mut overlap_input = input_512;
    overlap_input.verify_scratch_overlaps_work = true;
    let overlap_budget = compute_restore_disk_budget(&overlap_input).unwrap();
    assert_eq!(
        overlap_budget.rollback_on_disk,
        budget.v_bytes + budget.w_bytes + budget.h_bytes
    );

    // Shared rollback marker requirement matches exactly (below / exact / above threshold)
    let marker = CommitPendingMarker {
        version: 1,
        uuid: "00000000-0000-4000-8000-000000000049".into(),
        kind: "normal".into(),
        includes_pdfs: false,
        created_at_utc: "2026-12-17T09:00:00Z".into(),
        db_size_bytes: 512 * MIB,
        db_sha256: "a".repeat(64),
        scoped_trees: vec!["db".into()],
        entries: vec![SnapshotFileEntry {
            relative_path: "db/anesthesia.sqlite".into(),
            bytes: 512 * MIB,
            sha256: "a".repeat(64),
        }],
        inventory_sha256: "b".repeat(64),
    };
    let req_clean = compute_rollback_disk_requirement(&marker, false).unwrap();
    let req_overlap = compute_rollback_disk_requirement(&marker, true).unwrap();
    assert_eq!(req_clean, budget.rollback_on_disk);
    assert!(640 * MIB < req_clean);
    assert!(req_overlap > req_clean);
    assert_eq!(req_overlap, overlap_budget.rollback_on_disk);

    // No safety ZIP -> Z = P = 0
    let mut no_safety = input_512;
    no_safety.needs_pre_restore_zip = false;
    let no_safety_budget = compute_restore_disk_budget(&no_safety).unwrap();
    assert_eq!(no_safety_budget.z_bytes, 0);
    assert_eq!(no_safety_budget.p_bytes, 0);
    assert_eq!(
        no_safety_budget.phase_c_before_safety_zip,
        no_safety_budget.phase_d_before_snapshot
    );
}

#[test]
fn t24_pre_restore_corrupt_temp_zip_blocked_before_publish() {
    use ash_core::backup::{
        collect_strict_live_assets, create_and_verify_pre_restore_backup_with_fault,
        verify_safety_backup_recoverable,
    };

    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _flashcard, _book) = setup_populated_store(tmp.path());
    let live_db_sha_before = sha256_bytes(&fs::read(layout.db_dir.join("anesthesia.sqlite")).unwrap());

    // Inject a 1-byte flip in the unpublished `.ash_tmp_*.zip` compressed payload before verify.
    let err = create_and_verify_pre_restore_backup_with_fault(
        &conn,
        &layout,
        true,
        1_797_500_000_000,
        |tmp_zip| {
            let mut bytes = fs::read(tmp_zip)?;
            // Flip 1 byte in the first payload data region (well after the 30-byte local header)
            let target = 80.min(bytes.len().saturating_sub(1));
            bytes[target] ^= 0xFF;
            fs::write(tmp_zip, &bytes)?;
            Ok(())
        },
    )
    .unwrap_err();
    assert!(
        matches!(err, BackupError::PreRestoreBackupFailed(_)),
        "expected PreRestoreBackupFailed on corrupt temp ZIP, got {err:?}"
    );

    // Zero published or temp files remain in backups/ and live store is 100% untouched.
    assert_eq!(list_verified_backups(&layout.backups_dir).unwrap().len(), 0);
    let residual: Vec<_> = fs::read_dir(&layout.backups_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name() != ".managed")
        .collect();
    assert!(residual.is_empty(), "corrupt temp ZIP must be deleted before publish");
    assert_eq!(
        sha256_bytes(&fs::read(layout.db_dir.join("anesthesia.sqlite")).unwrap()),
        live_db_sha_before
    );

    // Direct call to `verify_safety_backup_recoverable` on a ZIP with 1-byte payload digest mismatch
    // yields DigestMismatch / InvalidArchive / CorruptDatabase directly.
    let valid_zip = tmp.path().join("ok_safety.zip");
    create_backup_zip(
        &conn,
        &layout,
        &valid_zip,
        BackupOptions { include_pdfs: true },
        "2026-12-17T09:00:00Z",
    )
    .unwrap();
    let assets = collect_strict_live_assets(&layout, true).unwrap();
    let mut expected_assets = std::collections::BTreeMap::new();
    for (rel, path) in assets {
        let bytes = fs::read(&path).unwrap();
        expected_assets.insert(rel, (bytes.len() as u64, sha256_bytes(&bytes)));
    }
    assert!(verify_safety_backup_recoverable(&layout, &valid_zip, true, &expected_assets).is_ok());

    // Mutate 1 byte of the SVG payload without updating manifest -> DigestMismatch
    let tampered_zip = tmp.path().join("tampered_safety.zip");
    rewrite_zip_with_transforms(&valid_zip, &tampered_zip, |name, mut data| {
        if name.starts_with("media/svg/") && !data.is_empty() {
            data[0] ^= 0x01;
        }
        Some((name.to_string(), data))
    });
    let direct_err =
        verify_safety_backup_recoverable(&layout, &tampered_zip, true, &expected_assets)
            .unwrap_err();
    assert!(
        matches!(
            direct_err,
            BackupError::DigestMismatch { .. } | BackupError::CorruptDatabase(_)
        ),
        "expected DigestMismatch/CorruptDatabase, got {direct_err:?}"
    );
}

#[test]
fn t07_t28_t51_managed_retention_pins_reserved_names_and_legacy_preservation() {
    use ash_core::backup::{
        AUTO_BACKUP_KEEP_COUNT, BackupKind, PRE_RESTORE_BACKUP_KEEP_COUNT,
        create_and_verify_pre_restore_backup, ensure_daily_auto_backup_with_snapshot_and_pins,
        is_reserved_managed_backup_name, prune_backups_by_kind, snapshot_database_for_backup,
    };
    use std::collections::HashSet;

    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _, _) = setup_populated_store(tmp.path());

    // T51: Reserved prefixes (mixed case) and `.managed` MUST be rejected for Manual backups!
    assert!(is_reserved_managed_backup_name("ash_backup_auto_2026.zip"));
    assert!(is_reserved_managed_backup_name("ASH_BACKUP_AUTO_2026.ZIP"));
    assert!(is_reserved_managed_backup_name("Ash_Backup_Pre_Restore_1.zip"));
    assert!(is_reserved_managed_backup_name(".managed"));
    assert!(!is_reserved_managed_backup_name("ash_backup_manual_1.zip"));

    for bad_rel in [
        "ash_backup_auto_manual_attempt.zip",
        "ASH_BACKUP_AUTO_UPPER.zip",
        "ash_backup_pre_restore_spoof.zip",
        "ASH_BACKUP_PRE_RESTORE_SPOOF.ZIP",
        ".managed/sneaky.zip",
    ] {
        let bad_path = layout.backups_dir.join(bad_rel);
        let err = create_backup_zip(
            &conn,
            &layout,
            &bad_path,
            BackupOptions::default(),
            "2026-12-17T09:00:00Z",
        )
        .unwrap_err();
        assert!(
            matches!(err, BackupError::ReservedBackupName(_)),
            "expected ReservedBackupName for '{bad_rel}', got {err:?}"
        );
    }

    // Create 3 Manual backups (never auto-pruned)
    for i in 1..=3 {
        let p = layout.backups_dir.join(format!("ash_backup_manual_{i}.zip"));
        create_backup_zip(
            &conn,
            &layout,
            &p,
            BackupOptions::default(),
            &format!("2026-12-0{i}T08:00:00Z"),
        )
        .unwrap();
    }

    // T51: Plant a legacy unreceipted `ash_backup_auto_legacy.zip` (old timestamp, NO `.managed` receipt)
    let legacy_auto_name = "ash_backup_auto_20261101T000000_000Z.zip";
    let legacy_auto_path = layout.backups_dir.join(legacy_auto_name);
    // Create outside backups_dir first then move into backups_dir to simulate legacy v0.2.1 file
    let tmp_legacy = tmp.path().join(legacy_auto_name);
    create_backup_zip(
        &conn,
        &layout,
        &tmp_legacy,
        BackupOptions::default(),
        "2026-11-01T00:00:00Z",
    )
    .unwrap();
    fs::rename(&tmp_legacy, &legacy_auto_path).unwrap();

    // T07 + T28: Create 7 owned Auto backups, then pin the OLDEST owned Auto backup (day 0)
    // and create day 7 (8th owned Auto) -> pinned day 0 MUST be skipped AND day 1 MUST NOT
    // be deleted to compensate!
    let base_ms = 1_796_000_000_000i64;
    let day_ms = 86_400_000i64;
    let mut owned_auto_names = Vec::new();
    for day in 0..7 {
        let out = ensure_daily_auto_backup_with_snapshot_and_pins(
            &layout,
            base_ms + day * day_ms,
            AUTO_BACKUP_KEEP_COUNT,
            &HashSet::new(),
            |snap| snapshot_database_for_backup(&conn, snap),
        )
        .unwrap();
        assert!(out.created);
        owned_auto_names.push(
            out.backup
                .unwrap()
                .archive_path
                .file_name()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
        );
    }

    let pinned_day0 = owned_auto_names[0].clone();
    let day1_name = owned_auto_names[1].clone();
    let mut pins = HashSet::new();
    pins.insert(pinned_day0.clone());

    let day7_out = ensure_daily_auto_backup_with_snapshot_and_pins(
        &layout,
        base_ms + 7 * day_ms,
        AUTO_BACKUP_KEEP_COUNT,
        &pins,
        |snap| snapshot_database_for_backup(&conn, snap),
    )
    .unwrap();
    assert!(day7_out.created);
    assert_eq!(day7_out.pruned_count, 0, "pinned day0 skipped without compensating delete");
    assert!(layout.backups_dir.join(&pinned_day0).is_file());
    assert!(layout.backups_dir.join(&day1_name).is_file(), "newer day1 must not be deleted to compensate");

    // Once unpinned, pruning Auto removes day 0 cleanly (leaving 7 owned Auto + 1 legacy untouched!)
    let unpinned_prune = prune_backups_by_kind(
        &layout.backups_dir,
        BackupKind::Auto,
        AUTO_BACKUP_KEEP_COUNT,
        &HashSet::new(),
    )
    .unwrap();
    assert_eq!(unpinned_prune.deleted_count, 1);
    assert!(!layout.backups_dir.join(&pinned_day0).exists());
    assert!(legacy_auto_path.is_file(), "legacy unreceipted auto backup must NEVER be deleted");

    // T51: Tampering 1 byte of an owned Auto ZIP invalidates its `.managed` SHA-256 ownership,
    // so retention refuses to delete it (re-zip with valid manifest so it stays a verified backup
    // whose ZIP SHA-256 differs from receipt).
    let tampered_auto_path = layout.backups_dir.join(&day1_name);
    let rewritten_auto = tmp.path().join("rewritten_auto.zip");
    rewrite_zip_with_transforms(&tampered_auto_path, &rewritten_auto, |name, data| {
        if name == "backup-manifest.json" {
            let mut txt = String::from_utf8(data).unwrap();
            txt.push('\n'); // valid JSON, changes ZIP SHA-256!
            Some((name.to_string(), txt.into_bytes()))
        } else {
            Some((name.to_string(), data))
        }
    });
    fs::copy(&rewritten_auto, &tampered_auto_path).unwrap();

    // T28 + T51 clock rollback: Create 4 PreRestore backups where the 4th has an OLDER timestamp
    // (simulating system clock rollback). Passing the freshly created 4th backup in `protected`
    // protects it from pruning while keeping the 3 newer copies (no compensating delete).
    let mut pre_names = Vec::new();
    for i in 0..3 {
        let out = create_and_verify_pre_restore_backup(
            &conn,
            &layout,
            false,
            base_ms + (20 + i) * day_ms,
        )
        .unwrap();
        assert!(out.receipt_written);
        pre_names.push(
            out.backup
                .archive_path
                .file_name()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
        );
    }
    let clock_rollback_out = create_and_verify_pre_restore_backup(
        &conn,
        &layout,
        false,
        base_ms - 10 * day_ms, // older timestamp due to clock rollback!
    )
    .unwrap();
    let clock_rollback_name = clock_rollback_out
        .backup
        .archive_path
        .file_name()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let mut protect_fresh = HashSet::new();
    protect_fresh.insert(clock_rollback_name.clone());
    let rb_prune = prune_backups_by_kind(
        &layout.backups_dir,
        BackupKind::PreRestore,
        PRE_RESTORE_BACKUP_KEEP_COUNT,
        &protect_fresh,
    )
    .unwrap();
    assert_eq!(rb_prune.deleted_count, 0);
    assert_eq!(rb_prune.skipped_pinned_count, 1);
    assert!(layout.backups_dir.join(&clock_rollback_name).is_file());

    // When no longer protected, prune PreRestore keeps 3 newest (prunes the oldest-timestamp one)
    let rb_prune2 = prune_backups_by_kind(
        &layout.backups_dir,
        BackupKind::PreRestore,
        PRE_RESTORE_BACKUP_KEEP_COUNT,
        &HashSet::new(),
    )
    .unwrap();
    assert_eq!(rb_prune2.deleted_count, 1);
    assert!(!layout.backups_dir.join(&clock_rollback_name).exists());

    // Create 4th Manual backup and confirm Manual prune is always a no-op -> all 4/4 Manual intact!
    create_backup_zip(
        &conn,
        &layout,
        &layout.backups_dir.join("ash_backup_manual_4.zip"),
        BackupOptions::default(),
        "2026-12-17T10:00:00Z",
    )
    .unwrap();
    let manual_prune =
        prune_backups_by_kind(&layout.backups_dir, BackupKind::Manual, 1, &HashSet::new()).unwrap();
    assert_eq!(manual_prune.deleted_count, 0);

    let listed = list_verified_backups(&layout.backups_dir).unwrap();
    let manual_count = listed.iter().filter(|e| e.backup_kind == BackupKind::Manual).count();
    let pre_count = listed.iter().filter(|e| e.backup_kind == BackupKind::PreRestore).count();
    assert_eq!(manual_count, 4, "all 4 Manual backups must remain intact");
    assert_eq!(pre_count, 3, "exactly 3 PreRestore backups retained");
    assert!(tampered_auto_path.is_file(), "modified auto ZIP must NOT be deleted without hash match");
    assert!(legacy_auto_path.is_file(), "legacy unreceipted auto ZIP must remain intact");
}

#[test]
fn t33_empty_pdf_flag_archive_protects_live_pdfs_via_pre_restore() {
    use ash_core::backup::{
        RestoreFaultInjector, RollbackTransaction, create_and_verify_pre_restore_backup,
        stage_verified_restore_archive,
    };

    let tmp_live = tempfile::tempdir().unwrap();
    let (layout_live, conn_live, _, book_a_name) = setup_populated_store(tmp_live.path());
    // Add second physical PDF (orphan on disk) B.pdf
    let book_b_path = layout_live.library_books_dir.join("orphan-b.pdf");
    fs::write(&book_b_path, b"%PDF-1.7\nBook B orphan content\n%%EOF\n").unwrap();
    let sha_a = sha256_bytes(&fs::read(layout_live.library_books_dir.join(&book_a_name)).unwrap());
    let sha_b = sha256_bytes(&fs::read(&book_b_path).unwrap());

    // Build an incoming backup with includes_pdfs = true and ZERO PDFs!
    let tmp_empty = tempfile::tempdir().unwrap();
    let layout_empty = resolve_windows_data_root(tmp_empty.path()).unwrap();
    let conn_empty = open_database(
        &layout_empty.db_dir.join("anesthesia.sqlite"),
        &layout_empty.backups_dir,
    )
    .unwrap();
    let incoming_zip = tmp_empty.path().join("includes_pdfs_empty.zip");
    create_backup_zip(
        &conn_empty,
        &layout_empty,
        &incoming_zip,
        BackupOptions { include_pdfs: true },
        "2026-12-17T09:10:00Z",
    )
    .unwrap();
    drop(conn_empty);
    let m = inspect_backup_zip(&incoming_zip).unwrap();
    assert!(m.includes_pdfs);
    assert!(!m.files.iter().any(|f| f.path.starts_with("library/books/")));

    // Create safety pre_restore WITH PDFs before replacing live store with the 0-PDF archive
    let pre =
        create_and_verify_pre_restore_backup(&conn_live, &layout_live, true, 1_797_500_100_000)
            .unwrap();
    drop(conn_live);

    // Swap in the 0-PDF archive -> wipes both live PDFs
    let staged_in = stage_verified_restore_archive(&layout_live, &incoming_zip, None).unwrap();
    let mut faults = RestoreFaultInjector::default();
    let mut tx1 = RollbackTransaction::prepare_and_arm(
        &layout_live,
        true,
        "2026-12-17T09:11:00Z",
        &mut faults,
    )
    .unwrap();
    tx1.install_staged(&layout_live, &staged_in, &mut faults).unwrap();
    let cleanup1 = tx1.commit_normal(&mut faults).unwrap();
    let _ = cleanup1.cleanup(Some(&mut faults));
    drop(staged_in);
    assert_eq!(fs::read_dir(&layout_live.library_books_dir).unwrap().count(), 0);

    // Undo from pre_restore -> both A.pdf and orphan-b.pdf restored with exact SHA-256!
    let staged_undo =
        stage_verified_restore_archive(&layout_live, &pre.backup.archive_path, None).unwrap();
    let mut tx2 = RollbackTransaction::prepare_and_arm(
        &layout_live,
        true,
        "2026-12-17T09:12:00Z",
        &mut faults,
    )
    .unwrap();
    tx2.install_staged(&layout_live, &staged_undo, &mut faults).unwrap();
    let cleanup2 = tx2.commit_normal(&mut faults).unwrap();
    let _ = cleanup2.cleanup(Some(&mut faults));
    drop(staged_undo);

    assert_eq!(
        sha256_bytes(&fs::read(layout_live.library_books_dir.join(&book_a_name)).unwrap()),
        sha_a
    );
    assert_eq!(sha256_bytes(&fs::read(&book_b_path).unwrap()), sha_b);
}

#[test]
fn t06_ac3_pre_restore_pdf_roundtrip_and_business_key_comparison() {
    use ash_core::backup::{
        RestoreFaultInjector, RollbackTransaction, create_and_verify_pre_restore_backup,
        stage_verified_restore_archive,
    };
    use ash_core::db::{
        mark_sync_paused_after_restore, open_existing_database, verify_database_integrity,
    };
    use ash_core::qbank::sweep_expired_exam_sessions;
    use ash_core::resources;

    let tmp_live = tempfile::tempdir().unwrap();
    let (layout_live, conn_live, flashcard_name, book_a_name) = setup_populated_store(tmp_live.path());

    // Seed B.pdf (registered in library_books) so live store has A.pdf, B.pdf, S.svg, F.webp
    let book_b_name = "book-b.pdf";
    let book_b_bytes = b"%PDF-1.7\nAnesthesia Book B\n%%EOF\n";
    let book_b_sha = sha256_bytes(book_b_bytes);
    fs::write(layout_live.library_books_dir.join(book_b_name), book_b_bytes).unwrap();
    conn_live
        .execute(
            "INSERT INTO library_books (
                id, title, file_rel_path, file_sha256, page_count, created_ms, updated_ms
             ) VALUES ('book-b', 'Book B', 'library/books/book-b.pdf', ?1, 20, 1000, 1000)",
            [&book_b_sha],
        )
        .unwrap();

    // Seed: study_resource_drafts, study_resource_outbox, active OSCE (paused=0) + already-paused OSCE (paused=1),
    // configured sync_device_state (active), unexpired Exam + expired Exam!
    let fixed_now = 2_000_000_000i64;
    conn_live
        .execute(
            "INSERT OR REPLACE INTO study_resource_identity (singleton, device) VALUES (1, 'orig-res-device-001')",
            [],
        )
        .unwrap();
    conn_live
        .execute(
            "INSERT INTO study_resource_drafts (item, payload, updated) VALUES ('draft-1', '{\"note\":\"giữ nguyên\"}', 1000)",
            [],
        )
        .unwrap();
    conn_live
        .execute(
            "INSERT INTO study_resource_outbox (event, uploaded) VALUES ('{\"kind\":\"draft\"}', 0)",
            [],
        )
        .unwrap();
    conn_live
        .execute(
            "INSERT INTO osce_runs (id, item, revision, scheduled, status, paused, seq, updated)
             VALUES ('osce-open', 'airway-1', 'rev-1', 0, 'open', 0, 3, 1000)",
            [],
        )
        .unwrap();
    conn_live
        .execute(
            "INSERT INTO osce_runs (id, item, revision, scheduled, status, paused, seq, updated)
             VALUES ('osce-done', 'shock-1', 'rev-2', 0, 'done', 1, 5, 1000)",
            [],
        )
        .unwrap();
    conn_live
        .execute(
            "INSERT OR REPLACE INTO sync_device_state (
                singleton_id, device_id, sync_status, drive_folder_id, last_outbox_seq, updated_ms
             ) VALUES (1, 'dev-live', 'ready', 'folder-123', 4, 1500)",
            [],
        )
        .unwrap();
    // Unexpired Exam (deadline > fixed_now) vs Expired Exam (deadline < fixed_now)
    let (first_q, first_rev): (i64, i64) = conn_live
        .query_row(
            "SELECT question_id, active_revision_id FROM question_heads ORDER BY question_id LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    conn_live
        .execute(
            "INSERT INTO study_sessions (
                id, mode, status, title, total_items, current_item_ordinal, time_limit_seconds,
                started_epoch_ms, deadline_epoch_ms, last_observed_epoch_ms,
                created_at_utc, updated_at_utc
             ) VALUES (
                'exam-expired', 'exam', 'in_progress', 'Expired', 1, 1, 60,
                1000, 1500, 1000, '2026-12-17T08:00:00Z', '2026-12-17T08:00:00Z'
             )",
            [],
        )
        .unwrap();
    conn_live
        .execute(
            "INSERT INTO study_session_items (
                session_id, mode, item_ordinal, question_id, question_revision_id, updated_at_utc
             ) VALUES ('exam-expired', 'exam', 1, ?1, ?2, '2026-12-17T08:00:00Z')",
            rusqlite::params![first_q, first_rev],
        )
        .unwrap();
    conn_live
        .execute(
            "INSERT INTO study_sessions (
                id, mode, status, title, total_items, current_item_ordinal, time_limit_seconds,
                started_epoch_ms, deadline_epoch_ms, last_observed_epoch_ms,
                created_at_utc, updated_at_utc
             ) VALUES (
                'exam-unexpired', 'exam', 'in_progress', 'Active', 1, 1, 600,
                1000, ?1, 1000, '2026-12-17T08:00:00Z', '2026-12-17T08:00:00Z'
             )",
            [fixed_now + 600_000],
        )
        .unwrap();
    conn_live
        .execute(
            "INSERT INTO study_session_items (
                session_id, mode, item_ordinal, question_id, question_revision_id, updated_at_utc
             ) VALUES ('exam-unexpired', 'exam', 1, ?1, ?2, '2026-12-17T08:00:00Z')",
            rusqlite::params![first_q, first_rev],
        )
        .unwrap();

    // Capture exact file SHA-256s + business-key snapshots BEFORE replacing store
    let sha_a = sha256_bytes(&fs::read(layout_live.library_books_dir.join(&book_a_name)).unwrap());
    let sha_b = sha256_bytes(&fs::read(layout_live.library_books_dir.join(book_b_name)).unwrap());
    let sha_f = sha256_bytes(&fs::read(layout_live.media_flashcards_dir.join(&flashcard_name)).unwrap());
    let svg_files_before: std::collections::BTreeMap<String, String> = fs::read_dir(&layout_live.media_svg_dir)
        .unwrap()
        .map(|e| {
            let e = e.unwrap();
            (
                e.file_name().to_string_lossy().into_owned(),
                sha256_bytes(&fs::read(e.path()).unwrap()),
            )
        })
        .collect();
    assert!(!svg_files_before.is_empty());

    let query_rows = |c: &rusqlite::Connection, sql: &str| -> Vec<String> {
        let mut stmt = c.prepare(sql).unwrap();
        let cols = stmt.column_count();
        stmt.query_map([], |row| {
            let mut parts = Vec::with_capacity(cols);
            for i in 0..cols {
                let val = row.get_ref(i)?;
                parts.push(format!("{val:?}"));
            }
            Ok(parts.join("|"))
        })
        .unwrap()
        .map(|r| r.unwrap())
        .collect()
    };

    let q_before = query_rows(&conn_live, "SELECT question_id, active_revision_id FROM question_heads ORDER BY question_id");
    let decks_before = query_rows(&conn_live, "SELECT id, name FROM flashcard_decks ORDER BY id");
    let cards_before = query_rows(&conn_live, "SELECT id, deck_id, front FROM flashcards ORDER BY id");
    let books_before = query_rows(&conn_live, "SELECT id, file_rel_path, file_sha256 FROM library_books ORDER BY id");
    let drafts_before = query_rows(&conn_live, "SELECT item, payload, updated FROM study_resource_drafts ORDER BY item");
    let res_outbox_before = query_rows(&conn_live, "SELECT seq, event, uploaded FROM study_resource_outbox ORDER BY seq");
    let orig_res_device: String = conn_live
        .query_row("SELECT device FROM study_resource_identity WHERE singleton = 1", [], |r| r.get(0))
        .unwrap();

    // Create deeply verified pre_restore backup INCLUDING PDFs
    let pre =
        create_and_verify_pre_restore_backup(&conn_live, &layout_live, true, 1_797_500_200_000)
            .unwrap();
    drop(conn_live);

    // Build incoming replacement store with C.pdf only
    let tmp_c = tempfile::tempdir().unwrap();
    let layout_c = resolve_windows_data_root(tmp_c.path()).unwrap();
    let conn_c = open_database(&layout_c.db_dir.join("anesthesia.sqlite"), &layout_c.backups_dir).unwrap();
    let c_pdf_bytes = b"%PDF-1.7\nReplacement Book C\n%%EOF\n";
    let c_pdf_sha = sha256_bytes(c_pdf_bytes);
    fs::write(layout_c.library_books_dir.join("book-c.pdf"), c_pdf_bytes).unwrap();
    conn_c
        .execute(
            "INSERT INTO library_books (
                id, title, file_rel_path, file_sha256, page_count, created_ms, updated_ms
             ) VALUES ('book-c', 'Book C', 'library/books/book-c.pdf', ?1, 5, 2000, 2000)",
            [&c_pdf_sha],
        )
        .unwrap();
    let zip_c = tmp_c.path().join("store_c.zip");
    create_backup_zip(
        &conn_c,
        &layout_c,
        &zip_c,
        BackupOptions { include_pdfs: true },
        "2026-12-17T09:15:00Z",
    )
    .unwrap();
    drop(conn_c);

    // Replace live store with Store C
    let mut faults = RestoreFaultInjector::default();
    let staged_c = stage_verified_restore_archive(&layout_live, &zip_c, None).unwrap();
    let mut tx_c = RollbackTransaction::prepare_and_arm(
        &layout_live,
        true,
        "2026-12-17T09:16:00Z",
        &mut faults,
    )
    .unwrap();
    tx_c.install_staged(&layout_live, &staged_c, &mut faults).unwrap();
    let c_clean = tx_c.commit_normal(&mut faults).unwrap();
    let _ = c_clean.cleanup(Some(&mut faults));
    drop(staged_c);
    assert!(layout_live.library_books_dir.join("book-c.pdf").is_file());
    assert!(!layout_live.library_books_dir.join(&book_a_name).exists());

    // Now Undo from pre_restore AND execute the exact 5.2 post-restore initialization with fixed clock!
    let staged_undo =
        stage_verified_restore_archive(&layout_live, &pre.backup.archive_path, None).unwrap();
    let mut tx_undo = RollbackTransaction::prepare_and_arm(
        &layout_live,
        true,
        "2026-12-17T09:17:00Z",
        &mut faults,
    )
    .unwrap();
    tx_undo.install_staged(&layout_live, &staged_undo, &mut faults).unwrap();
    let u_clean = tx_undo.commit_normal(&mut faults).unwrap();
    let _ = u_clean.cleanup(Some(&mut faults));
    drop(staged_undo);

    // Verify exact file restoration: A.pdf, B.pdf, S.svg, F.webp match SHA-256 and C.pdf is GONE!
    assert!(!layout_live.library_books_dir.join("book-c.pdf").exists());
    assert_eq!(
        sha256_bytes(&fs::read(layout_live.library_books_dir.join(&book_a_name)).unwrap()),
        sha_a
    );
    assert_eq!(
        sha256_bytes(&fs::read(layout_live.library_books_dir.join(book_b_name)).unwrap()),
        sha_b
    );
    assert_eq!(
        sha256_bytes(&fs::read(layout_live.media_flashcards_dir.join(&flashcard_name)).unwrap()),
        sha_f
    );
    let svg_files_after: std::collections::BTreeMap<String, String> = fs::read_dir(&layout_live.media_svg_dir)
        .unwrap()
        .map(|e| {
            let e = e.unwrap();
            (
                e.file_name().to_string_lossy().into_owned(),
                sha256_bytes(&fs::read(e.path()).unwrap()),
            )
        })
        .collect();
    assert_eq!(svg_files_after, svg_files_before);

    // Run 5.2 post-restore initialization under fixed clock `fixed_now`
    let mut restored_conn =
        open_existing_database(&layout_live.db_dir.join("anesthesia.sqlite")).unwrap();
    ash_core::insights::ensure(&mut restored_conn).unwrap();
    resources::ensure(&mut restored_conn).unwrap();
    verify_database_integrity(&restored_conn).unwrap();
    resources::pause_all(&restored_conn).unwrap();
    let swept = sweep_expired_exam_sessions(&mut restored_conn, fixed_now).unwrap();
    assert_eq!(
        swept,
        vec!["exam-expired".to_string()],
        "only the truly expired exam must be finalized"
    );
    let sync_paused = mark_sync_paused_after_restore(&restored_conn, fixed_now).unwrap();
    assert!(sync_paused);

    // Business-key equality checks across core tables (AC-3)
    assert_eq!(query_rows(&restored_conn, "SELECT question_id, active_revision_id FROM question_heads ORDER BY question_id"), q_before);
    assert_eq!(query_rows(&restored_conn, "SELECT id, name FROM flashcard_decks ORDER BY id"), decks_before);
    assert_eq!(query_rows(&restored_conn, "SELECT id, deck_id, front FROM flashcards ORDER BY id"), cards_before);
    assert_eq!(query_rows(&restored_conn, "SELECT id, file_rel_path, file_sha256 FROM library_books ORDER BY id"), books_before);
    assert_eq!(query_rows(&restored_conn, "SELECT item, payload, updated FROM study_resource_drafts ORDER BY item"), drafts_before);
    assert_eq!(query_rows(&restored_conn, "SELECT seq, event, uploaded FROM study_resource_outbox ORDER BY seq"), res_outbox_before);

    // Verify the exact 4 allowed post-restore metadata mutations (AC-3):
    // 1. study_resource_identity.device rotated
    let new_res_device: String = restored_conn
        .query_row("SELECT device FROM study_resource_identity WHERE singleton = 1", [], |r| r.get(0))
        .unwrap();
    assert_ne!(new_res_device, orig_res_device);

    // 2. sync_device_state paused with updated_ms = MAX(old, fixed_now)
    let (sync_st, sync_upd): (String, i64) = restored_conn
        .query_row(
            "SELECT sync_status, updated_ms FROM sync_device_state WHERE singleton_id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(sync_st, "paused_after_restore");
    assert_eq!(sync_upd, fixed_now);

    // 3. Only open OSCE with paused=0 transitioned to paused=1 and incremented seq; already-paused/done untouched!
    let (open_p, open_seq): (i64, i64) = restored_conn
        .query_row("SELECT paused, seq FROM osce_runs WHERE id = 'osce-open'", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap();
    assert_eq!((open_p, open_seq), (1, 4));
    // Re-running pause_all on now-paused open OSCE MUST leave seq untouched (AC-3 rule 3)!
    resources::pause_all(&restored_conn).unwrap();
    let (still_p, still_seq): (i64, i64) = restored_conn
        .query_row("SELECT paused, seq FROM osce_runs WHERE id = 'osce-open'", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap();
    assert_eq!((still_p, still_seq), (1, 4));
    let (done_p, done_seq): (i64, i64) = restored_conn
        .query_row("SELECT paused, seq FROM osce_runs WHERE id = 'osce-done'", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap();
    assert_eq!((done_p, done_seq), (1, 5));

    // 4. Expired exam finalized once (with missing attempt created); unexpired exam stays in_progress!
    let exp_status: String = restored_conn
        .query_row("SELECT status FROM study_sessions WHERE id = 'exam-expired'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(exp_status, "submitted");
    let exp_attempts: i64 = restored_conn
        .query_row("SELECT COUNT(*) FROM answer_attempts WHERE session_id = 'exam-expired'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(exp_attempts, 1);
    let act_status: String = restored_conn
        .query_row("SELECT status FROM study_sessions WHERE id = 'exam-unexpired'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(act_status, "in_progress");

    // Edge cases for AC-3 Sync rule: missing singleton & Disabled without folder MUST NOT pause
    let tmp_sync = tempfile::tempdir().unwrap();
    let layout_sync = resolve_windows_data_root(tmp_sync.path()).unwrap();
    let conn_sync = open_database(&layout_sync.db_dir.join("anesthesia.sqlite"), &layout_sync.backups_dir).unwrap();
    assert!(!mark_sync_paused_after_restore(&conn_sync, fixed_now).unwrap(), "missing singleton must not pause");
    conn_sync
        .execute(
            "INSERT INTO sync_device_state (singleton_id, device_id, sync_status, drive_folder_id, last_outbox_seq, updated_ms)
             VALUES (1, 'dev-disabled', 'disabled', NULL, 0, 5000)",
            [],
        )
        .unwrap();
    assert!(!mark_sync_paused_after_restore(&conn_sync, fixed_now).unwrap(), "disabled without folder must not pause");
    let (dis_st, dis_upd): (String, i64) = conn_sync
        .query_row("SELECT sync_status, updated_ms FROM sync_device_state WHERE singleton_id = 1", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap();
    assert_eq!((dis_st.as_str(), dis_upd), ("disabled", 5000));
}

#[test]
fn t08_t10_t43_t44_t54_preflight_readonly_pre_wave4_tamper_and_wrong_zip_classification() {
    use ash_core::backup::{inspect_backup_for_preflight, stage_verified_restore_archive};
    use ash_core::qbank::session::practice::PracticeStore;

    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _, book_a_name) = setup_populated_store(tmp.path());
    let book_a_sha = sha256_bytes(&fs::read(layout.library_books_dir.join(&book_a_name)).unwrap());
    conn.execute(
        "INSERT INTO library_books (
            id, title, file_rel_path, file_sha256, page_count, created_ms, updated_ms
         ) VALUES ('book-t08', 'Book T08', ?1, ?2, 10, 1000, 1000)",
        rusqlite::params![format!("library/books/{book_a_name}"), book_a_sha],
    )
    .unwrap();

    // T43: Live store has sqlite_sequence populated + ANALYZE sqlite_stat1
    conn.execute_batch(
        "INSERT INTO study_resource_outbox (event, uploaded) VALUES ('{\"e\":1}', 0);
         ANALYZE;",
    )
    .unwrap();

    // Seed an expired in-progress DB exam (deadline < now) for T08 read-only verification
    let (q_id, rev_id): (i64, i64) = conn
        .query_row(
            "SELECT question_id, active_revision_id FROM question_heads ORDER BY question_id LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    conn.execute(
        "INSERT INTO study_sessions (
            id, mode, status, title, total_items, current_item_ordinal, time_limit_seconds,
            started_epoch_ms, deadline_epoch_ms, last_observed_epoch_ms,
            created_at_utc, updated_at_utc
         ) VALUES (
            'expired-exam-t08', 'exam', 'in_progress', 'Expired T08', 1, 1, 60,
            1000, 1500, 1000, '2026-12-17T08:00:00Z', '2026-12-17T08:00:00Z'
         )",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO study_session_items (
            session_id, mode, item_ordinal, question_id, question_revision_id, updated_at_utc
         ) VALUES ('expired-exam-t08', 'exam', 1, ?1, ?2, '2026-12-17T08:00:00Z')",
        rusqlite::params![q_id, rev_id],
    )
    .unwrap();

    // Build incoming pre-Wave-4 backup (T44) with Schema v1 base only (no resources/insights tables)
    let tmp_pre_w4 = tempfile::tempdir().unwrap();
    let layout_pre_w4 = resolve_windows_data_root(tmp_pre_w4.path()).unwrap();
    let base_conn = ash_core::db::migrator::create_pre_wave4_schema_v1_database(
        &layout_pre_w4.db_dir.join("anesthesia.sqlite"),
    )
    .unwrap();
    let pre_w4_zip = tmp_pre_w4.path().join("pre_wave4.zip");
    create_backup_zip(
        &base_conn,
        &layout_pre_w4,
        &pre_w4_zip,
        BackupOptions::default(),
        "2026-12-17T09:00:00Z",
    )
    .unwrap();
    drop(base_conn);

    // Build incoming full Wave-4 backup with ANALYZE + sqlite_sequence (T43)
    let full_zip = tmp.path().join("full_w4.zip");
    create_backup_zip(
        &conn,
        &layout,
        &full_zip,
        BackupOptions { include_pdfs: false },
        "2026-12-17T09:05:00Z",
    )
    .unwrap();

    // Enforce query_only on live conn while calling inspect_backup_for_preflight -> 0 writes!
    conn.execute_batch("PRAGMA query_only = ON;").unwrap();
    let changes_before = conn.total_changes();
    let practice = PracticeStore::default();
    let now_ms = 2_000_000_000i64;

    let res_pre_w4 = inspect_backup_for_preflight(
        &layout,
        &pre_w4_zip,
        Some(&conn),
        &practice,
        1,
        false,
        now_ms,
    )
    .expect("T44: pre-Wave-4 Schema v1 backup must pass Preflight");
    assert_eq!(res_pre_w4.schema_version, 1);
    assert!(!res_pre_w4.is_live_store_empty);
    assert!(res_pre_w4.requires_overwrite_ack);
    assert_eq!(res_pre_w4.live_open_tutor_or_practice_count, Some(1));
    assert_eq!(res_pre_w4.live_pending_resource_outbox_count, Some(1));

    let res_full = inspect_backup_for_preflight(
        &layout,
        &full_zip,
        Some(&conn),
        &practice,
        1,
        false,
        now_ms,
    )
    .expect("T43: full Schema v1 with sqlite_sequence + ANALYZE must pass Preflight");
    assert_eq!(res_full.backup_counts.book_count, 1);
    assert_eq!(conn.total_changes(), changes_before, "T08: Preflight must perform 0 DB writes");
    assert_eq!(fs::read_dir(&layout.tmp_dir).unwrap().count(), 0, "T49: preflight_db temp must be cleaned");

    // T10: Flip 1 byte in full_zip after Preflight -> staging detects ArchiveChangedSincePreflight!
    let mut zip_bytes = fs::read(&full_zip).unwrap();
    let last_idx = zip_bytes.len() - 1;
    zip_bytes[last_idx] ^= 0xFF;
    fs::write(&full_zip, &zip_bytes).unwrap();
    let err = stage_verified_restore_archive(
        &layout,
        &full_zip,
        Some((&res_full.archive_sha256, res_full.archive_bytes)),
    )
    .unwrap_err();
    assert!(matches!(err, BackupError::ArchiveChangedSincePreflight), "T10 got {err:?}");

    // T54: Preflight also rejects Sync ZIP / GMHS ZIP cleanly
    let sync_zip = tmp.path().join("sync_only.zip");
    {
        use std::io::Write;
        let f = fs::File::create(&sync_zip).unwrap();
        let mut zw = zip::ZipWriter::new(f);
        let opts = zip::write::SimpleFileOptions::default();
        zw.start_file("sync-manifest.json", opts).unwrap();
        zw.write_all(br#"{"format":"ASH_SYNC_V1"}"#).unwrap();
        zw.finish().unwrap();
    }
    let sync_err = inspect_backup_for_preflight(&layout, &sync_zip, Some(&conn), &practice, 1, false, now_ms)
        .unwrap_err();
    assert!(matches!(sync_err, BackupError::NotBackupSyncZip));
}

#[test]
fn t27_t50_live_fingerprint_catches_draft_payload_outbox_uploaded_and_same_size_pdf_edits() {
    use ash_core::backup::{compute_live_store_fingerprint, inspect_backup_for_preflight};
    use ash_core::qbank::session::practice::PracticeStore;

    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _, book_a_name) = setup_populated_store(tmp.path());
    let now_ms = 2_000_000_000i64;
    let practice = PracticeStore::default();

    conn.execute(
        "INSERT INTO study_resource_drafts (item, payload, updated) VALUES ('item-1', '{\"v\":\"AAA\"}', 1000)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO study_resource_outbox (event, uploaded) VALUES ('{\"e\":1}', 0)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO sync_outbox (
            event_id, device_seq, namespace, event_type, entity_key, payload_json, payload_sha256,
            created_ms, uploaded_ms
         ) VALUES ('ev-1', 1, 'flashcards', 'upsert', 'k-1', '{}', ?1, 1000, NULL)",
        [&"a".repeat(64)],
    )
    .unwrap();

    let incoming_zip = tmp.path().join("in.zip");
    create_backup_zip(&conn, &layout, &incoming_zip, BackupOptions::default(), "2026-12-17T09:00:00Z").unwrap();

    let pre1 = inspect_backup_for_preflight(&layout, &incoming_zip, Some(&conn), &practice, 1, false, now_ms).unwrap();
    assert_eq!(pre1.live_pending_sync_outbox_count, Some(1));
    assert_eq!(pre1.live_pending_resource_outbox_count, Some(1));
    assert_eq!(pre1.live_resource_draft_count, Some(1));

    // T27: Edit draft payload keeping exact COUNT=1 and exact same updated=1000!
    conn.execute(
        "UPDATE study_resource_drafts SET payload = '{\"v\":\"BBB\"}' WHERE item = 'item-1'",
        [],
    )
    .unwrap();
    let fp2 = compute_live_store_fingerprint(Some(&conn), &practice, &layout, 1, false, now_ms).unwrap();
    assert_ne!(fp2.fingerprint, pre1.live_fingerprint, "T27: draft payload mutation MUST change fingerprint");

    // T50 (part 1): Mark study_resource_outbox.uploaded = 1 without changing COUNT or MAX(seq)
    conn.execute("UPDATE study_resource_outbox SET uploaded = 1 WHERE seq = 1", []).unwrap();
    let fp3 = compute_live_store_fingerprint(Some(&conn), &practice, &layout, 1, false, now_ms).unwrap();
    assert_ne!(fp3.fingerprint, fp2.fingerprint, "T50: resource outbox uploaded change MUST change fingerprint");
    assert_eq!(fp3.live_pending_resource_outbox_count, Some(0));

    // T50 (part 2): Mark sync_outbox.uploaded_ms non-NULL without changing COUNT or MAX(device_seq)
    conn.execute("UPDATE sync_outbox SET uploaded_ms = 5555 WHERE event_id = 'ev-1'", []).unwrap();
    let fp4 = compute_live_store_fingerprint(Some(&conn), &practice, &layout, 1, false, now_ms).unwrap();
    assert_ne!(fp4.fingerprint, fp3.fingerprint, "T50: sync_outbox uploaded_ms change MUST change fingerprint");
    assert_eq!(fp4.live_pending_sync_outbox_count, Some(0));

    // T50 (part 3): Edit physical PDF bytes keeping the EXACT same byte length!
    let pdf_path = layout.library_books_dir.join(&book_a_name);
    let mut pdf_bytes = fs::read(&pdf_path).unwrap();
    let mid = pdf_bytes.len() / 2;
    pdf_bytes[mid] ^= 0x01;
    fs::write(&pdf_path, &pdf_bytes).unwrap();
    let fp5 = compute_live_store_fingerprint(Some(&conn), &practice, &layout, 1, false, now_ms).unwrap();
    assert_ne!(fp5.fingerprint, fp4.fingerprint, "T50: same-size physical PDF edit MUST change fingerprint");

    // Also verify truly clean store reports is_live_store_empty = true
    let tmp_empty = tempfile::tempdir().unwrap();
    let layout_empty = resolve_windows_data_root(tmp_empty.path()).unwrap();
    let conn_empty = open_database(&layout_empty.db_dir.join("anesthesia.sqlite"), &layout_empty.backups_dir).unwrap();
    let fp_empty = compute_live_store_fingerprint(Some(&conn_empty), &practice, &layout_empty, 1, false, now_ms).unwrap();
    assert!(fp_empty.is_live_store_empty);
}

#[test]
fn t33_t34_t39_t52_preflight_pdf_impact_mismatch_rescue_and_manifest_db_binding() {
    use ash_core::backup::inspect_backup_for_preflight;
    use ash_core::qbank::session::practice::PracticeStore;

    let tmp_live = tempfile::tempdir().unwrap();
    let (layout_live, conn_live, _, book_a_name) = setup_populated_store(tmp_live.path());
    let now_ms = 2_000_000_000i64;
    let practice = PracticeStore::default();

    // Add second orphan PDF B on live
    fs::write(layout_live.library_books_dir.join("orphan-b.pdf"), b"%PDF-1.7\nB\n%%EOF\n").unwrap();

    // 1. T33 Preflight: empty PDF-enabled archive vs 2 live PDFs -> removes=2, pre_restore_will_include_pdfs=true
    let tmp_empty_pdf = tempfile::tempdir().unwrap();
    let layout_ep = resolve_windows_data_root(tmp_empty_pdf.path()).unwrap();
    let conn_ep = open_database(&layout_ep.db_dir.join("anesthesia.sqlite"), &layout_ep.backups_dir).unwrap();
    let empty_pdf_zip = tmp_empty_pdf.path().join("empty_pdf.zip");
    create_backup_zip(&conn_ep, &layout_ep, &empty_pdf_zip, BackupOptions { include_pdfs: true }, "2026-12-17T09:10:00Z").unwrap();
    let pre_t33 = inspect_backup_for_preflight(&layout_live, &empty_pdf_zip, Some(&conn_live), &practice, 1, false, now_ms).unwrap();
    assert!(pre_t33.includes_pdfs);
    assert_eq!(pre_t33.pdfs_removed_on_restore_count, 2);
    assert!(pre_t33.pre_restore_will_include_pdfs);

    // 2. T34 Preflight: incoming `includes_pdfs = false` archive referencing SAME relative path `book_a_name`
    //    with DIFFERENT SHA-256 -> `backup_books_mismatched_pdf_on_device_count = 1`!
    let tmp_b = tempfile::tempdir().unwrap();
    let layout_b = resolve_windows_data_root(tmp_b.path()).unwrap();
    let conn_b = open_database(&layout_b.db_dir.join("anesthesia.sqlite"), &layout_b.backups_dir).unwrap();
    let diff_bytes = b"%PDF-1.7\nCompletely Different PDF At Same Path\n%%EOF\n";
    let diff_sha = sha256_bytes(diff_bytes);
    fs::write(layout_b.library_books_dir.join(&book_a_name), diff_bytes).unwrap();
    conn_b
        .execute(
            "INSERT INTO library_books (
                id, title, file_rel_path, file_sha256, page_count, created_ms, updated_ms
             ) VALUES ('book-a-id', 'Different Book A', ?1, ?2, 12, 1000, 1000)",
            rusqlite::params![format!("library/books/{book_a_name}"), diff_sha],
        )
        .unwrap();
    let zip_b_data_only = tmp_b.path().join("data_only.zip");
    create_backup_zip(&conn_b, &layout_b, &zip_b_data_only, BackupOptions { include_pdfs: false }, "2026-12-17T09:12:00Z").unwrap();
    let pre_t34 = inspect_backup_for_preflight(&layout_live, &zip_b_data_only, Some(&conn_live), &practice, 1, false, now_ms).unwrap();
    assert!(!pre_t34.includes_pdfs);
    assert_eq!(pre_t34.backup_books_mismatched_pdf_on_device_count, 1);
    assert_eq!(pre_t34.backup_books_missing_pdf_on_device_count, 0);

    // 3. T52 Preflight: incoming `includes_pdfs = true` ZIP whose manifest SHA matches ZIP bytes,
    //    but library_books.file_sha256 disagrees -> CorruptDatabase BEFORE ticket mint!
    let wrong_sha = "f".repeat(64);
    conn_b.execute("UPDATE library_books SET file_sha256 = ?1", [&wrong_sha]).unwrap();
    let zip_b_bad_meta = tmp_b.path().join("bad_pdf_meta.zip");
    create_backup_zip(&conn_b, &layout_b, &zip_b_bad_meta, BackupOptions { include_pdfs: true }, "2026-12-17T09:14:00Z").unwrap();
    let err_t52 = inspect_backup_for_preflight(&layout_live, &zip_b_bad_meta, Some(&conn_live), &practice, 1, false, now_ms).unwrap_err();
    assert!(matches!(err_t52, BackupError::CorruptDatabase(_)), "T52 got {err_t52:?}");

    // 4. T39 Rescue Preflight: delete live DB keeping physical PDFs -> NULL DB counts + physical PDF impact reported!
    drop(conn_live);
    fs::remove_file(layout_live.db_dir.join("anesthesia.sqlite")).unwrap();
    let pre_t39 = inspect_backup_for_preflight(&layout_live, &empty_pdf_zip, None, &practice, 2, true, now_ms).unwrap();
    assert!(pre_t39.live_store_unavailable);
    assert!(pre_t39.live_counts.is_none());
    assert!(pre_t39.live_pending_sync_outbox_count.is_none());
    assert!(pre_t39.live_pending_resource_outbox_count.is_none());
    assert!(pre_t39.live_open_tutor_or_practice_count.is_none());
    assert!(pre_t39.live_resource_draft_count.is_none());
    assert!(!pre_t39.is_live_store_empty);
    assert!(pre_t39.requires_overwrite_ack);
    assert!(pre_t39.rescue_copy_required);
    assert!(!pre_t39.pre_restore_will_include_pdfs);
    assert_eq!(pre_t39.pdfs_removed_on_restore_count, 2);
}
