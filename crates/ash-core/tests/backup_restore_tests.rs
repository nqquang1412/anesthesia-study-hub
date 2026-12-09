mod common;

use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::Path;

use ash_core::backup::service::restore_backup_zip_with_fault;
use ash_core::backup::{
    BACKUP_FORMAT_V1, BackupError, BackupManifest, BackupManifestFile, BackupOptions,
    create_backup_zip, inspect_backup_zip, prune_verified_backups, restore_backup_zip,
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
        let name = entry.name().to_string();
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
    for idx in 0..archive.len() {
        let name = archive.name_for_index(idx).unwrap();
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
            let entry_name = entry.name().to_string();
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
