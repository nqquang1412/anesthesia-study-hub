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
        assert!(archive.files.iter().all(|file| !file.path.contains("pdf_search_cache")));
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
    assert_eq!(std::fs::read_dir(&layout.backups_dir).unwrap().count(), 1);
    assert_eq!(std::fs::read_dir(&layout.tmp_dir).unwrap().count(), 0);
}

#[test]
fn large_daily_snapshot_restores_with_matching_manifest_and_archive_hashes() {
    use ash_core::backup::{ensure_daily_auto_backup_with_snapshot, snapshot_database_for_backup};
    let tmp = tempfile::tempdir().unwrap();
    let (layout, conn, _, _) = setup_populated_store(tmp.path());
    conn.execute_batch(
        "CREATE TABLE daily_probe(payload BLOB);
         INSERT INTO daily_probe VALUES(randomblob(1500017));",
    )
    .unwrap();
    let read_probe = |db: &rusqlite::Connection| {
        db.query_row("SELECT payload FROM daily_probe", [], |r| {
            r.get::<_, Vec<u8>>(0)
        })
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
