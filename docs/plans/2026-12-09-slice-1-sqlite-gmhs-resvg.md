# Slice 1: Lưu trữ, SQLite Schema v1, Nhập GMHS & `resvg` Nội tuyến Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hoàn thiện toàn bộ tầng lõi dữ liệu và bảo mật cục bộ cho `anesthesia-study-hub-rs` — bao gồm CSDL thống nhất `anesthesia.sqlite` (`STRICT`, `WAL`, `PRAGMA foreign_keys = ON`, đầy đủ 5 nhóm bảng + chốt bất biến + `FTS5` tìm kiếm tiếng Việt có/không dấu), bộ lọc XML `gmhs-svg-v1` + trình vẽ `resvg` nội tuyến nhúng font `Arimo`, trình nhập trực tiếp gói `GMHS v1` `.zip` nguyên tử, niêm phong bí mật `Windows DPAPI` + `AndroidKeyStore`, sao lưu/khôi phục streaming `ash_backup_v1.zip` có rollback an toàn và giao thức bất đồng bộ `ashmedia://` — vượt qua đầy đủ tiêu chí cổng Slice 1 trên cả Windows x64 và Android.

**Architecture:** Toàn bộ nghiệp vụ dữ liệu, SVG, GMHS v1 và Backup nằm trong crate thuần Rust không phụ thuộc Tauri (`crates/ash-core::{db, svg, qbank, backup}`) kết hợp lớp bảo mật/lưu trữ hệ điều hành (`crates/ash-storage::{atomic, secrets}`) để kiểm thử nhanh bằng `cargo test`. Tầng host `src-tauri` quản lý `DbManager` (`Arc<Mutex<Option<Connection>>>` để nhả file lock sạch trên Windows khi restore), `AshSvgRenderer` dùng chung và giao thức `ashmedia://` (`https://ashmedia.localhost/svg/{sha256}?scale=...`) phục vụ ảnh PNG vẽ nội tuyến có LRU cache `<= 32 MiB` mà không truyền Base64 qua IPC JSON; trên Android mở rộng `AshSafStoragePlugin` thêm chọn `.zip` qua `ACTION_OPEN_DOCUMENT` (`0` quyền bộ nhớ).

**Tech Stack:** Rust `1.100.1` (edition 2024), `rusqlite` (`bundled` + `backup` + `FTS5`), `resvg` (`default-features = false`, `features = ["text"]`) + `roxmltree` + font tĩnh `Arimo-Regular.ttf` (400) & `Arimo-Bold.ttf` (700), `zip` (`deflate`), `sha2`, `base64`, `unicode-normalization`, `serde_json`, `lru`, `windows-sys` (`Win32_Security_Cryptography` DPAPI trên Windows), `tauri 2`, `http`, Kotlin (`AshSafStoragePlugin`), Vitest.

**Spec:** [docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md](../specs/2026-12-09-anesthesia-study-hub-rs-design.md)
**Slice 0 Approved Gate:** [docs/benchmarks/slice-0-gate-report.md](../benchmarks/slice-0-gate-report.md)
**Locked UI Prototype (for Slices 2–4):** [docs/design/ash_rs_4pillar_prototype.html](../design/ash_rs_4pillar_prototype.html)

## Global Constraints

- Công cụ đã xác minh: `rustc 1.100.1`, `cargo 1.100.1`, target `x86_64-pc-windows-msvc` / `aarch64-linux-android` / `x86_64-linux-android`, `Node v24.22.1`, `JDK 25`, `Android SDK 36.0.0`, `NDK 28.2.13676358` (luôn dot-source `scripts/dev-env.ps1` trước mọi lệnh Android).
- Duy trì 100% các chốt cổng Slice 0 sau khi thêm `rusqlite` (`bundled`), `resvg` và 2 font `Arimo`: Windows Release (`.exe` + `pdfium.dll`) `<= 23,068,672` bytes (`22 MiB`), Android `arm64-v8a` Release APK `<= 25,165,824` bytes (`24 MiB`), `100%` segment `LOAD` của mọi `.so` đạt `Align >= 0x4000` (`16 KiB`), `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền Camera/Storage trong `AndroidManifest.xml`.
- Lưu trữ cục bộ tuyệt đối: Windows tại `<designated-project-root>/data/` (dùng `CryptProtectData` với `CRYPTPROTECT_UI_FORBIDDEN` cho `data/secrets/`); Android tại `<Context.filesDir>/ash_data/` (dùng `AndroidKeyStore` AES-256-GCM qua `AshKeySealerPlugin`). Tuyệt đối loại trừ `secrets/` khỏi Git và mọi tệp Backup ZIP.
- Đơn giản hóa v2 theo đặc tả `§2.1` & `§7.2`: **1 CSDL duy nhất `anesthesia.sqlite`** (`STRICT`, `WAL`, `PRAGMA foreign_keys = ON`, `user_version = 1`), **bỏ `approved_release_receipts.json`** (nhập gói GMHS v1 `.zip` trực tiếp sau khi xác thực cấu trúc & mật mã nội tại), **bỏ mã hóa `.ashpdf`**, không phụ thuộc runtime/binary của bản Flutter cũ (`d:\Dev\anesthesia-study-hub` chỉ tham chiếu đóng băng, chỉ chép duy nhất 2 tệp font nguồn mở `Arimo-Regular.ttf` và `Arimo-Bold.ttf`).
- Không truyền ảnh SVG/PNG hay ảnh Flashcard bằng chuỗi Base64 qua IPC JSON; phát toàn bộ qua async custom URI protocol `ashmedia` (`https://ashmedia.localhost/...`) khớp `security.csp` trong `src-tauri/tauri.conf.json`.
- `AshSvgRenderer` chỉ nạp `Arimo-Regular.ttf` (400) và `Arimo-Bold.ttf` (700) trong bộ nhớ, **tuyệt đối không gọi `load_system_fonts()`**, tắt hoàn toàn DTD (`allow_dtd: false`) và từ chối mọi `ImageHrefResolver`.
- Mọi tệp nguồn/tài liệu lưu `UTF-8 without BOM`, kết thúc dòng `LF`; tài liệu tiếng Việt (`PO-20`) giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh.

## Review Focus

1. **Tìm kiếm tiếng Việt `FTS5` với chữ `đ`/`Đ`, chuẩn hóa `NFC`/`NFD` & thoát ký tự đặc biệt (Task 2):** Tokenizer `unicode61 remove_diacritics 2` của SQLite không gấp chữ `đ`/`Đ` (`U+0111`/`U+0110`) thành `d` và không phân biệt được truy vấn cố tình gõ có dấu. `search_fts` phải dùng `tokenize='unicode61 remove_diacritics 0'` với cặp cột tách biệt `*_nfc` và `*_folded` (tự gấp `đ`/`Đ` -> `d` và loại dấu tổ hợp trong Rust), đồng thời escape an toàn mọi toán tử FTS5 (`"`, `*`, `-`, `:`, `<`, `>`, `NEAR`) để chuỗi lâm sàng như `"C-MAC"`, `"SpO2 < 90%"`, `"duong tho"`, `"đường thở"` không bao giờ lỗi cú pháp. -> Pinned by `fts5_matches_vietnamese_diacritics_d_stroke_and_escapes_punctuation` (Task 2).
2. **Chống `Zip-Slip`, decompression bomb khai báo gian dối & XML DTD/XXE/external-href trước `resvg` (Task 3 & Task 4):** Một tệp ZIP độc hại có thể khai báo `uncompressed_size` nhỏ trong header trong khi stream Deflate giải nén vượt ngưỡng, trùng tên khác hoa/thường (`Images/a.svg` vs `images/a.svg`), hoặc chứa SVG có `<!DOCTYPE`/`<!ENTITY`, `<script>`, `<image href="file://...">`, hoặc kích thước `width`/`height` lệch với `media-manifest.json`. Phải giới hạn byte đọc thực tế bằng `Read::take(limit + 1)`, chạy `validate_strict_svg_profile` (`gmhs-svg-v1`) trước `resvg`, kiểm tra kích thước thực khớp khai báo và render kiểm chứng trong bộ nhớ. -> Pinned by `rejects_dtd_entities_external_href_script_and_oversized_svg` (Task 3) & `rejects_zip_slip_decompression_bomb_duplicate_case_and_bad_svg` (Task 4).
3. **Tính bất biến lịch sử QBank, idempotent replay, đặt lại `srs_cards` khi đổi revision & rollback sạch 100% (Task 5):** Nhập lại đúng bản `catalogVersion` giống hệt phải trả `replay = true` (`0` bản ghi trùng); nhập cùng `catalogVersion` khác nội dung hoặc hạ `catalogVersion` phải bị chặn; nhập bản mới sửa câu hỏi đang có trong `srs_cards` phải nối chuỗi `predecessor_id`, giữ nguyên revision cũ bất biến, cập nhật `question_heads.active_revision_id`, đặt `srs_cards.due_epoch_ms = now` + `pinned_revision_id = new_revision_id`, đồng thời cập nhật `search_fts` trong cùng 1 transaction; mọi lỗi giữa chừng phải rollback sạch không để lại draft `is_published = 0` hay mảnh FTS mồ côi. -> Pinned by `reimporting_identical_v1_is_idempotent_replay_and_rejects_conflict_or_downgrade`, `imports_v2_update_resets_srs_due_updates_fts_and_keeps_v1_immutable` & `rolls_back_atomically_on_injected_failure_before_commit` (Task 5).
4. **An toàn Backup/Restore & giải phóng khóa tệp SQLite trên Windows (Task 6 & Task 7):** `create_backup_zip` tuyệt đối không đóng gói `secrets/`, `-wal`/`-shm` hay tệp `.pdf` (trừ khi `include_pdfs = true`), chụp DB qua SQLite Online Backup API ở chế độ `DELETE`. `restore_backup_zip` phải kiểm tra toàn vẹn SHA-256 + `PRAGMA integrity_check` + `PRAGMA foreign_key_check` trên bản tạm trước khi đụng dữ liệu thật, `DbManager` phải đóng `Connection` trước khi hoán đổi tệp trên Windows, và nếu hoán đổi gặp lỗi I/O phải tự động khôi phục từ `pre_restore_rollback`. -> Pinned by `backup_excludes_secrets_wal_and_default_pdfs_while_optional_flag_includes_pdfs`, `restore_rejects_corrupt_or_tampered_zip_and_rolls_back_on_swap_fault` (Task 6) & `DbManager` đóng/mở an toàn (Task 7).
5. **Tác động dung lượng & căn chỉnh `16 KiB` của `libsqlite3-sys` (`bundled`) + `resvg` + `Arimo` trên Android NDK 28 (Task 7 & Task 8):** Biên dịch C SQLite nhúng + `resvg` + 2 font `Arimo` (~622 KiB) vào `libash_app.so` phải giữ nguyên căn chỉnh ELF `>= 0x4000`, tổng kích thước vẫn dưới ngưỡng `22 MiB` (Windows) / `24 MiB` (APK `arm64-v8a`), và chạy xác thực thực nghiệm trên cả Windows Release EXE lẫn Android AVD `gmhs_qa_pixel`. -> Pinned by Task 8 (`verify-slice1-release.ps1` + `docs/benchmarks/slice-1-gate-report.md`).

---

## File Structure

```text
d:\Dev\anesthesia-study-hub-rs\
├── crates/
│   ├── ash-storage/
│   │   ├── Cargo.toml                                # + base64, sha2, windows-sys (target windows: DPAPI)
│   │   ├── src/
│   │   │   ├── lib.rs                                # Export atomic, secrets + mở rộng StorageError
│   │   │   ├── atomic.rs                             # atomic_write_bytes, validate_sha256_hex, write_svg_blob
│   │   │   └── secrets.rs                            # Windows DPAPI (CRYPTPROTECT_UI_FORBIDDEN) + secret file store
│   │   └── tests/
│   │       └── secrets_and_atomic_tests.rs           # Unit/integration test DPAPI, secret aliases & atomic SVG blobs
│   ├── ash-core/
│   │   ├── Cargo.toml                                # + rusqlite (bundled, backup), resvg (text), zip (deflate), sha2, unicode-normalization, serde_json
│   │   ├── assets/fonts/svg/
│   │   │   ├── Arimo-Regular.ttf                     # Font tĩnh 400 (chép từ repo tham chiếu đóng băng)
│   │   │   └── Arimo-Bold.ttf                        # Font tĩnh 700 (chép từ repo tham chiếu đóng băng)
│   │   ├── src/
│   │   │   ├── lib.rs                                # Export db, svg, qbank, backup, library
│   │   │   ├── db/
│   │   │   │   ├── mod.rs                            # Public exports & DbError
│   │   │   │   ├── schema_v1.rs                      # Toàn bộ DDL STRICT 5 nhóm bảng + triggers bất biến + search_fts
│   │   │   │   ├── migrator.rs                       # open_database, pre-migration snapshot, verify_database_integrity
│   │   │   │   └── fts.rs                            # normalize_vietnamese_nfc, fold_vietnamese_search_text, FTS5 CRUD/query
│   │   │   ├── svg/
│   │   │   │   ├── mod.rs                            # Public exports & SvgError
│   │   │   │   ├── validator.rs                      # validate_strict_svg_profile (gmhs-svg-v1) qua roxmltree
│   │   │   │   └── renderer.rs                       # AshSvgRenderer (resvg + bundled Arimo, reject hrefs, allow_dtd=false)
│   │   │   ├── qbank/
│   │   │   │   ├── mod.rs                            # Public exports & QBankImportError
│   │   │   │   ├── canonical_json.rs                 # Strict JSON parser (chặn duplicate keys) + canonicalizer + SHA-256
│   │   │   │   ├── gmhs_payload.rs                   # 6-role GMHS v1 logical validator & immutable DTOs
│   │   │   │   ├── gmhs_zip.rs                       # Hardened ZIP reader (Zip-Slip, bomb ratio, bounded take, SVG check)
│   │   │   │   └── importer.rs                       # Atomic SQLite importer, revision chain, SRS reset & FTS5 indexing
│   │   │   └── backup/
│   │   │       ├── mod.rs                            # Public exports & BackupError
│   │   │       └── service.rs                        # Streaming ash_backup_v1.zip export, inspect, rollback restore, prune 7
│   │   └── tests/
│   │       ├── common/gmhs_fixture.rs                # Synthetic GMHS v1 ZIP generator (v1/v2/tampered cases)
│   │       ├── db_schema_and_fts_tests.rs
│   │       ├── svg_renderer_tests.rs
│   │       ├── gmhs_zip_validation_tests.rs
│   │       ├── gmhs_importer_tests.rs
│   │       └── backup_restore_tests.rs
│   └── ash-android-bridge/
│       ├── src/lib.rs                                # + PickZipResult, pick_and_import_zip
│       └── android/src/main/kotlin/app/anesthesiastudyhub/bridge/
│           └── AshSafStoragePlugin.kt                # + @Command pickAndImportZip (ACTION_OPEN_DOCUMENT application/zip -> ash_data/tmp)
├── src-tauri/
│   └── src/
│       ├── lib.rs                                    # Init DbManager + AshSvgRenderer + register ashmedia:// + Slice 1 commands
│       ├── protocols/
│       │   ├── mod.rs                                # + pub mod ashmedia;
│       │   └── ashmedia.rs                           # Async ashmedia:// (SVG resvg + LRU <= 32 MiB + flashcard media)
│       └── commands/
│           ├── mod.rs                                # + pub mod slice1;
│           ├── spike.rs                              # Cập nhật AppState dùng DbManager + AshSvgRenderer + MediaTileCache
│           └── slice1.rs                             # Typed IPC: import GMHS, stats, FTS5 search, SVG/DPAPI self-check, backup/restore
├── src/
│   ├── lib/
│   │   ├── protocol.ts                               # + buildSvgMediaUrl(sha256, scalePermille)
│   │   └── protocol.test.ts                          # + tests cho https://ashmedia.localhost/svg/...
│   └── App.tsx                                       # Thêm panel kiểm chứng Slice 1 tối giản cho Win + Android AVD gate
├── scripts/
│   └── verify-slice1-release.ps1                     # Kiểm thử tự động toàn bộ workspace + size/16 KiB/manifest gate
└── docs/
    └── benchmarks/
        └── slice-1-gate-report.md                    # Báo cáo số liệu thực nghiệm cổng Slice 1 (Windows + Android AVD)
```

---

### Task 1: `crates/ash-storage` — Windows DPAPI Secret Sealer, Secret File Store & Atomic Content-Addressed Media Helpers

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\src\atomic.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\src\secrets.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\src\lib.rs`
- Test: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\tests\secrets_and_atomic_tests.rs`

**Interfaces:**
- Consumes: `StorageLayout`, `StorageError`, `is_symlink_or_reparse` (từ `crates/ash-storage/src/lib.rs`), `base64 = "0.23"`, `sha2 = "0.11"`, `windows-sys = { version = "0.61", features = ["Win32_Foundation", "Win32_Security_Cryptography", "Win32_System_Memory"] }` (chỉ trên `cfg(windows)`).
- Produces:
  - Mở rộng `StorageError`: `InvalidSecretAlias(String)`, `InvalidSha256(String)`, `DigestMismatch { expected: String, actual: String }`, `SecretSealFailed(String)`, `SecretUnsealFailed(String)`.
  - `pub mod atomic`:
    - `pub fn validate_sha256_hex(raw: &str) -> Result<String, StorageError>` (đúng 64 ký tự hex chữ thường `[0-9a-f]`)
    - `pub fn atomic_write_bytes(dest: &Path, bytes: &[u8]) -> Result<(), StorageError>` (ghi tệp `.tmp.<uuid>` cùng thư mục -> `sync_all()` -> đổi tên nguyên tử; từ chối nếu đích hoặc thư mục cha là symlink/reparse point)
    - `pub fn write_svg_blob(layout: &StorageLayout, expected_sha256: &str, svg_bytes: &[u8]) -> Result<PathBuf, StorageError>` (kiểm tra `sha256(svg_bytes) == expected_sha256`, ghi nguyên tử vào `layout.media_svg_dir.join(format!("{sha}.svg"))`, tái sử dụng idempotent nếu tệp đã tồn tại và khớp digest)
  - `pub mod secrets`:
    - `pub const DPAPI_ENVELOPE_PREFIX: &str = "ash-dpapi-v1:";`
    - `pub fn validate_secret_alias(alias: &str) -> Result<&str, StorageError>` (`^[a-z0-9][a-z0-9_-]{0,63}$`)
    - `#[cfg(windows)] pub fn dpapi_seal(plaintext: &[u8], entropy: &[u8]) -> Result<String, StorageError>`
    - `#[cfg(windows)] pub fn dpapi_unseal(envelope: &str, entropy: &[u8]) -> Result<Vec<u8>, StorageError>`
    - `#[cfg(windows)] pub fn write_sealed_secret(layout: &StorageLayout, alias: &str, plaintext: &[u8]) -> Result<PathBuf, StorageError>`
    - `#[cfg(windows)] pub fn read_sealed_secret(layout: &StorageLayout, alias: &str) -> Result<Vec<u8>, StorageError>`
    - `pub fn delete_sealed_secret(layout: &StorageLayout, alias: &str) -> Result<(), StorageError>`

- [ ] **Step 1: Khai báo dependency mới trong `crates/ash-storage/Cargo.toml` và viết bộ test thất bại trước (`TDD`)**

Cập nhật `crates/ash-storage/Cargo.toml` thêm `base64 = "0.23"`, `sha2 = "0.11"` và `[target.'cfg(windows)'.dependencies]` cho `windows-sys`.
Tạo `crates/ash-storage/tests/secrets_and_atomic_tests.rs` với 3 test:
```rust
use ash_storage::atomic::{atomic_write_bytes, validate_sha256_hex, write_svg_blob};
use ash_storage::secrets::{delete_sealed_secret, validate_secret_alias, DPAPI_ENVELOPE_PREFIX};
use ash_storage::{resolve_windows_data_root, StorageError};
use sha2::{Digest, Sha256};

#[cfg(windows)]
#[test]
fn dpapi_round_trip_seals_and_unseals_with_entropy_and_rejects_tampering() {
    use ash_storage::secrets::{dpapi_seal, dpapi_unseal};
    let secret = br#"{"refresh_token":"tok_abc_123","scope":"drive.file"}"#;
    let entropy = b"ash-rs:secret:oauth_v1";
    let envelope = dpapi_seal(secret, entropy).unwrap();
    assert!(envelope.starts_with(DPAPI_ENVELOPE_PREFIX));
    assert!(!envelope.contains("tok_abc_123"));

    let unsealed = dpapi_unseal(&envelope, entropy).unwrap();
    assert_eq!(unsealed, secret);
    assert!(matches!(
        dpapi_unseal(&envelope, b"wrong-entropy").unwrap_err(),
        StorageError::SecretUnsealFailed(_)
    ));

    let mut tampered = envelope.into_bytes();
    let last = tampered.len() - 2;
    tampered[last] = if tampered[last] == b'A' { b'B' } else { b'A' };
    let tampered_str = String::from_utf8(tampered).unwrap();
    assert!(matches!(
        dpapi_unseal(&tampered_str, entropy).unwrap_err(),
        StorageError::SecretUnsealFailed(_)
    ));
}

#[test]
fn secret_file_store_round_trip_and_rejects_bad_aliases() {
    for bad in ["", "../escape", "UPPER", "a/b", "a\\b", "-leading", "space name"] {
        assert!(matches!(
            validate_secret_alias(bad).unwrap_err(),
            StorageError::InvalidSecretAlias(_)
        ));
    }
    assert_eq!(validate_secret_alias("google_oauth_token-v1").unwrap(), "google_oauth_token-v1");

    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    #[cfg(windows)]
    {
        use ash_storage::secrets::{read_sealed_secret, write_sealed_secret};
        let path = write_sealed_secret(&layout, "google_oauth_token", b"secret-payload").unwrap();
        assert!(path.starts_with(&layout.secrets_dir));
        let raw_on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(raw_on_disk.starts_with(DPAPI_ENVELOPE_PREFIX));
        assert_eq!(read_sealed_secret(&layout, "google_oauth_token").unwrap(), b"secret-payload");
        delete_sealed_secret(&layout, "google_oauth_token").unwrap();
        assert!(!path.exists());
    }
    let _ = (layout, delete_sealed_secret);
}

#[test]
fn atomic_write_and_svg_blob_store_verify_sha256_and_reject_symlinks() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"></svg>"#;
    let digest = format!("{:x}", Sha256::digest(svg));

    assert!(matches!(
        validate_sha256_hex("ABCD").unwrap_err(),
        StorageError::InvalidSha256(_)
    ));
    assert!(matches!(
        write_svg_blob(&layout, &"0".repeat(64), svg).unwrap_err(),
        StorageError::DigestMismatch { .. }
    ));

    let p1 = write_svg_blob(&layout, &digest, svg).unwrap();
    let p2 = write_svg_blob(&layout, &digest, svg).unwrap();
    assert_eq!(p1, p2);
    assert_eq!(std::fs::read(&p1).unwrap(), svg);

    let dest = layout.tmp_dir.join("atomic_test.bin");
    atomic_write_bytes(&dest, b"v1").unwrap();
    atomic_write_bytes(&dest, b"v2").unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), b"v2");
}
```

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-storage --tests`
Expected: FAIL vì chưa có module `atomic` và `secrets`.

- [ ] **Step 3: Triển khai `atomic.rs`, `secrets.rs` và export trong `crates/ash-storage/src/lib.rs`**

Quy tắc triển khai bắt buộc:
- `dpapi_seal` / `dpapi_unseal`: gọi `CryptProtectData` / `CryptUnprotectData` với cờ `CRYPTPROTECT_UI_FORBIDDEN`; truyền `CRYPT_INTEGER_BLOB` entropy gắn với alias (`format!("ash-rs:dpapi-v1:{alias}")` ở `write_sealed_secret`/`read_sealed_secret`); **bắt buộc gọi `LocalFree(out_blob.pbData as _)`** trong mọi nhánh (dùng RAII guard struct) để không rò rỉ bộ nhớ Win32; mã hóa/giải mã Base64 chuẩn không xuống dòng kèm tiền tố `ash-dpapi-v1:`.
- `atomic_write_bytes`: kiểm tra thư mục cha và đường dẫn đích không phải symlink/reparse point; ghi vào `.ash_tmp_<uuid>` trong cùng thư mục đích, gọi `file.sync_all()`, đóng tệp rồi `fs::rename` (trên Windows nếu đích đã tồn tại là tệp thường không phải symlink thì thay thế an toàn không để lại tệp tạm khi lỗi).

- [ ] **Step 4: Chạy toàn bộ test và clippy của `ash-storage`**

Run: `cargo test -p ash-storage; cargo clippy -p ash-storage --all-targets -- -D warnings`
Expected: `8 passed; 0 failed` (5 test cũ + 3 test mới), `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 1**

```powershell
git add crates/ash-storage Cargo.lock
git commit -m "feat(storage): add Windows DPAPI secret sealer and atomic content-addressed blob helpers"
```

---

### Task 2: `crates/ash-core::db` — Unified `anesthesia.sqlite` Schema v1 (`STRICT`, `WAL`, `FK`), Immutability Triggers, Migrator & Vietnamese `FTS5`

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\db\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\db\schema_v1.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\db\migrator.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\db\fts.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\lib.rs`
- Test: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\db_schema_and_fts_tests.rs`

**Interfaces:**
- Consumes: `rusqlite` (`features = ["bundled", "backup"]`), `unicode-normalization = "0.1"`, `serde_json = "1"`, `thiserror = "2"`, `ash-storage` (chỉ qua đường dẫn `Path` hoặc dev-dependency cho test).
- Produces:
  - `pub const CURRENT_SCHEMA_VERSION: i32 = 1;`
  - `pub enum DbError { Sqlite(rusqlite::Error), UnsupportedFutureSchema { found: i32, supported: i32 }, IntegrityFailed(String), ForeignKeyViolation(String), Io(std::io::Error) }`
  - `pub struct FtsSearchHit { pub entity_kind: String, pub entity_id: String, pub title_nfc: String, pub snippet: String, pub rank: f64 }`
  - `pub fn open_database(db_path: &Path, backup_dir: &Path) -> Result<rusqlite::Connection, DbError>`
  - `pub fn open_in_memory_database() -> Result<rusqlite::Connection, DbError>`
  - `pub fn verify_database_integrity(conn: &rusqlite::Connection) -> Result<(), DbError>`
  - `pub fn fts::normalize_vietnamese_nfc(input: &str) -> String`
  - `pub fn fts::fold_vietnamese_search_text(input: &str) -> String`
  - `pub fn fts::build_fts5_match_query(raw_query: &str) -> Option<String>`
  - `pub fn fts::upsert_search_document(conn: &rusqlite::Connection, entity_kind: &str, entity_id: &str, title: &str, body: &str) -> Result<(), DbError>`
  - `pub fn fts::delete_search_document(conn: &rusqlite::Connection, entity_kind: &str, entity_id: &str) -> Result<(), DbError>`
  - `pub fn fts::search_fts(conn: &rusqlite::Connection, raw_query: &str, entity_kind: Option<&str>, limit: u32) -> Result<Vec<FtsSearchHit>, DbError>`

- [ ] **Step 1: Khai báo dependency SQLite/Unicode trong `crates/ash-core/Cargo.toml` và viết bộ test thất bại trước (`TDD`)**

Thêm vào `crates/ash-core/Cargo.toml`: `rusqlite = { version = "0.35", features = ["bundled", "backup"] }` (hoặc bản tương thích mới nhất hỗ trợ `bundled` + `backup` trên Rust `1.100.1`), `serde_json = "1"`, `unicode-normalization = "0.1"`.
Tạo `crates/ash-core/tests/db_schema_and_fts_tests.rs` với 4 test:
1. `migrator_initializes_strict_wal_fk_fts5_and_passes_integrity_check`: mở DB thật trên đĩa bằng `open_database`, kiểm tra `user_version == 1`, `PRAGMA foreign_keys == 1`, `PRAGMA journal_mode == "wal"`, `sqlite_compileoption_used('ENABLE_FTS5') == 1`, đủ bảng của cả 5 nhóm (`qbank_sources`, `qbank_releases`, `qbank_modules`, `qbank_lessons`, `questions`, `question_revisions`, `question_heads`, `answer_options`, `clinical_cases`, `clinical_case_revisions`, `clinical_case_members`, `media_assets`, `question_revision_media`, `qbank_release_questions`, `qbank_release_question_media`, `import_runs`, `study_sessions`, `study_session_items`, `answer_attempts`, `library_books`, `reading_positions`, `library_bookmarks`, `library_highlights`, `srs_cards`, `srs_review_logs`, `flashcard_decks`, `flashcards`, `flashcard_media_blobs`, `search_fts`, `sync_device_state`, `sync_outbox`, `sync_applied_events`, `sync_tombstones`), `verify_database_integrity` trả `Ok`, mở lại lần 2 idempotent, đặt `PRAGMA user_version = 99` rồi mở lại phải trả `Err(DbError::UnsupportedFutureSchema { found: 99, supported: 1 })`.
2. `immutability_triggers_block_update_delete_on_qbank_and_append_only_logs`: chèn nguồn + release hợp lệ tối thiểu (1 câu 4 đáp án), seal `is_published = 1`, sau đó xác nhận `UPDATE` và `DELETE` trên `qbank_sources`, `question_revisions`, `answer_options`, `media_assets`, `qbank_releases`, `answer_attempts`, `srs_review_logs` đều bị chặn bằng SQLite trigger error; đồng thời xác nhận `study_sessions` chặn `(mode='exam', status='paused')` và `(mode='exam', deadline_epoch_ms=NULL)` còn `(mode='tutor', status='paused')` được chấp nhận; xác nhận `flashcard_media_blobs` chặn `byte_length > 5_242_880`.
3. `release_seal_trigger_rejects_incomplete_question_or_case_aggregate`: chèn draft `qbank_releases` + 1 `question_revisions` chỉ có 3 `answer_options` (thiếu đáp án D) -> `UPDATE qbank_releases SET is_published = 1` phải thất bại với lỗi trigger `'QBank question aggregate incomplete'`; chèn đủ 4 đáp án nhưng `0` đáp án `is_correct = 1` -> vẫn thất bại; sửa thành 1 đáp án `is_correct = 1` -> seal thành công; thử sửa `is_published` lần 2 -> thất bại `'QBank release can only be sealed once'`.
4. `fts5_matches_vietnamese_diacritics_d_stroke_and_escapes_punctuation`: gọi `upsert_search_document` cho 3 mục (`qbank:1` `"Quản lý đường thở khó — C-MAC & SpO2 < 90%"`, `qbank:2` `"Đặt nội khí quản tỉnh bằng ống soi mềm"`, `qbank:3` `"Dương tính giả trên capnography"`). Kiểm tra:
   - `search_fts(conn, "duong tho", None, 10)` tìm thấy `qbank:1` (chứng minh gấp `đ -> d` hoạt động).
   - `search_fts(conn, "đường thở", None, 10)` tìm thấy `qbank:1` và **không** trả về `qbank:3` (`"Dương tính"`).
   - `search_fts(conn, "dat noi khi quan", None, 10)` tìm thấy `qbank:2`.
   - Truy vấn bằng chuỗi NFD tách dấu (`"e\u{0302}"` tìm `"gây mê"` đã nạp NFC) vẫn khớp chuẩn.
   - Các chuỗi chứa ký tự đặc biệt FTS5 (`"C-MAC"`, `"SpO2 < 90%"`, `""`, `"   "`, `"\"unclosed"`, `"a* OR NOT : ("`) đều trả `Ok(...)` không bao giờ lỗi cú pháp SQLite.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test db_schema_and_fts_tests`
Expected: FAIL vì chưa có module `ash_core::db`.

- [ ] **Step 3: Triển khai `schema_v1.rs`, `migrator.rs`, `fts.rs` và `mod.rs`**

Quyết định thiết kế cố định:
- `schema_v1.rs`: toàn bộ 32 bảng chính dùng `STRICT`, `FOREIGN KEY ... ON DELETE RESTRICT`, `CHECK` đầy đủ cho digest 64 hex, `json_valid(...)`, `study_sessions` (`CHECK (mode = 'tutor' OR status <> 'paused')`, `CHECK (mode <> 'exam' OR deadline_epoch_ms IS NOT NULL)`), `answer_attempts` (`active_focus_ms BETWEEN 0 AND 300000`), `flashcard_media_blobs` (`byte_length BETWEEN 1 AND 5242880`), partial unique index `uq_answer_one_correct ON answer_options(revision_id) WHERE is_correct = 1`, đầy đủ triggers `*_no_update` / `*_no_delete` cho Nhóm A + `answer_attempts` + `srs_review_logs`, trigger `qbank_releases_start_draft`, `qbank_releases_only_seal` (kiểm tra đủ 4 options, 1 đáp án đúng, đủ bước case 3..4, khớp observation/media) và deferred self-FK `qbank_releases(id, publication_requirement) -> qbank_releases(id, is_published)` chặn hoàn toàn release draft lọt qua commit.
- `search_fts`: `CREATE VIRTUAL TABLE search_fts USING fts5(entity_kind UNINDEXED, entity_id UNINDEXED, title_nfc, body_nfc, title_folded, body_folded, tokenize='unicode61 remove_diacritics 0');`.
- `fts.rs`:
  - `normalize_vietnamese_nfc(s)` dùng `s.nfc().collect::<String>()`.
  - `fold_vietnamese_search_text(s)`: duyệt ký tự sau `nfd()`, thay `'đ' | 'Đ'` -> `'d'`, bỏ toàn bộ dấu tổ hợp (`unicode_normalization::char::is_combining_mark` / `Mn`), đổi lowercase.
  - `build_fts5_match_query(raw)`: tách token chữ/số Unicode (bỏ dấu câu/toán tử FTS5 như `-`, `<`, `>`, `"`, `*`, `:`, `(`, `)`), nếu không có token -> `None`. Kiểm tra người dùng có gõ ký tự tiếng Việt có dấu (hoặc `đ`/`Đ`) hay không: nếu có -> tìm trên `(title_nfc OR body_nfc)` theo từng token bọc nháy kép `"tok"*`; nếu thuần không dấu -> tìm trên `(title_folded OR body_folded)` theo từng token gấp `"tok"*`. Nhờ vậy `"đường thở"` chỉ khớp chính xác có dấu, còn `"duong tho"` khớp cả `"đường thở"` lẫn `"Đường thở"`.
- `migrator.rs`: luôn thiết lập `PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON; PRAGMA temp_store = MEMORY; PRAGMA busy_timeout = 5000;` (và `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;` với DB trên đĩa). Nếu `0 < current_version < CURRENT_SCHEMA_VERSION`, chụp bản dự phòng bằng `rusqlite::backup::Backup` vào `backup_dir` trước khi chạy `EXCLUSIVE` transaction migration.

- [ ] **Step 4: Chạy toàn bộ test & clippy `ash-core`**

Run: `cargo test -p ash-core; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS toàn bộ (`5` test PDF cũ + `4` test DB/FTS5 mới = `9 passed`), `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 2**

```powershell
git add crates/ash-core Cargo.lock
git commit -m "feat(db): add unified STRICT SQLite schema v1, immutability triggers, migrator, and Vietnamese FTS5"
```

---

### Task 3: `crates/ash-core::svg` — Bộ lọc XML `gmhs-svg-v1` & Trình vẽ `resvg` Nội tuyến + Font `Arimo`

**Files:**
- Create (copy từ repo tham chiếu đóng băng): `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\assets\fonts\svg\Arimo-Regular.ttf`
- Create (copy từ repo tham chiếu đóng băng): `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\assets\fonts\svg\Arimo-Bold.ttf`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\svg\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\svg\validator.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\svg\renderer.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\lib.rs`
- Test: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\svg_renderer_tests.rs`

**Interfaces:**
- Consumes: `resvg = { version = "0.50", default-features = false, features = ["text"] }` (kèm `resvg::usvg::roxmltree`, `resvg::tiny_skia`, `resvg::usvg::fontdb`).
- Produces:
  - `pub const STRICT_SVG_PROFILE_ID: &str = "gmhs-svg-v1";`
  - `pub const RENDERER_PROFILE_ID: &str = "resvg-inproc-arimo-gmhs-svg-v1";`
  - `pub struct StrictSvgLimits { pub max_bytes: usize, pub max_depth: usize, pub max_nodes: usize, pub max_attributes: usize, pub max_path_tokens: usize, pub max_references: usize, pub max_dimension: u32 }` (`Default`: `128 KiB`, `24`, `2048`, `24`, `4096`, `128`, `4096`)
  - `pub struct ValidatedSvgDocument { pub width: u32, pub height: u32, pub aria_label: Option<String>, pub has_text_elements: bool }`
  - `pub struct RenderedSvgPng { pub png_bytes: Vec<u8>, pub width: u32, pub height: u32 }`
  - `pub enum SvgError { Validation(&'static str), InvalidFontData(&'static str), InvalidDimensions, ParseFailed, PixmapAllocFailed, EncodeFailed, OutputTooLarge }`
  - `pub fn validate_strict_svg_profile(bytes: &[u8], limits: &StrictSvgLimits) -> Result<ValidatedSvgDocument, SvgError>`
  - `pub struct AshSvgRenderer` (`Send + Sync`, giữ `Arc<fontdb::Database>` cô lập):
    - `pub fn new_with_bundled_arimo() -> Result<Self, SvgError>`
    - `pub fn from_font_bytes(regular_ttf: &[u8], bold_ttf: &[u8]) -> Result<Self, SvgError>`
    - `pub fn render_svg_to_png(&self, svg_bytes: &[u8], scale_permille: u32) -> Result<RenderedSvgPng, SvgError>`

- [ ] **Step 1: Sao chép 2 tệp font `Arimo`, thêm `resvg` vào `crates/ash-core/Cargo.toml` và viết bộ test thất bại trước (`TDD`)**

Sao chép:
- `d:\Dev\anesthesia-study-hub\assets\fonts\svg\Arimo-Regular.ttf` -> `crates/ash-core/assets/fonts/svg/Arimo-Regular.ttf`
- `d:\Dev\anesthesia-study-hub\assets\fonts\svg\Arimo-Bold.ttf` -> `crates/ash-core/assets/fonts/svg/Arimo-Bold.ttf`

Tạo `crates/ash-core/tests/svg_renderer_tests.rs` với 3 test:
1. `validates_and_renders_static_svg_with_vietnamese_arial_text_via_arimo`: xác thực và vẽ SVG `320x120` chứa `<rect>` + `<text font-family="Arial" font-weight="400">Đường thở khó</text>` + `<text font-family="Arial" font-weight="700">EtCO2 35 mmHg</text>` tại `scale_permille = 1500`; kiểm tra `ValidatedSvgDocument { width: 320, height: 120, has_text_elements: true }`, PNG bắt đầu bằng `\x89PNG\r\n\x1a\n`, giải mã bằng `image::load_from_memory` xác nhận kích thước `480x180` và tồn tại pixel chữ không trong suốt trên vùng chứa `<text>` (chứng minh `Arimo` vẽ thực tế mà không cần font hệ thống).
2. `rejects_dtd_entities_external_href_script_and_oversized_svg`: kiểm tra lần lượt các mẫu độc hại bị từ chối bằng `Err(SvgError::Validation(_))`:
   - `<!DOCTYPE svg [...]><svg .../>` (`markup-declaration`)
   - `<!ENTITY xxe ...>` (`markup-declaration`)
   - `<script>alert(1)</script>` (`element`)
   - `<foreignObject .../>`, `<image href="file:///etc/passwd"/>`, `<use href="#g1"/>` (`element`)
   - `fill="url(#missing)"` (`paint-reference`)
   - UTF-8 BOM `\xEF\xBB\xBF<svg...` (`xml-character`)
   - Vượt `128 KiB` (`byte-limit`)
   - Độ sâu lồng `<g>` > `24` (`depth-limit`)
   - `font-family="Times New Roman"` (`attribute-value`)
   - `width="12.5"` (không phải số nguyên) (`dimension`)
3. `renderer_rejects_mismatched_font_buffers_and_enforces_pixel_caps`: gọi `AshSvgRenderer::from_font_bytes(b"", b"")` và `from_font_bytes(b"not-a-ttf", b"not-a-ttf")` -> trả `Err(SvgError::InvalidFontData(_))`; vẽ SVG `4000x4000` với `scale_permille = 3000` -> kiểm tra bị clamp hoặc từ chối an toàn theo giới hạn `MAX_DIMENSION = 4096` / `MAX_PIXELS = 16_777_216` không panic/OOM.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test svg_renderer_tests`
Expected: FAIL vì chưa có module `ash_core::svg`.

- [ ] **Step 3: Triển khai `validator.rs`, `renderer.rs` và `mod.rs`**

Quy tắc triển khai bắt buộc:
- `validator.rs`:
  - Kiểm tra kích thước (`1..=limits.max_bytes`), UTF-8 chuẩn, cấm BOM, kiểm tra ký tự XML 1.0 hợp lệ, cho phép tối đa 1 XML declaration ở đầu chuỗi, **từ chối tuyệt đối mọi `<!`, mọi `<?` sau declaration, mọi `]]>`** trước khi gọi `roxmltree::Document::parse_with_options(text, ParsingOptions { allow_dtd: false, .. })`.
  - Allowlist chặt chẽ 14 thẻ (`svg`, `defs`, `g`, `rect`, `circle`, `ellipse`, `path`, `line`, `polygon`, `polyline`, `text`, `linearGradient`, `radialGradient`, `pattern`, `stop` — đúng quan hệ cha-con của `gmhs-svg-v1`), allowlist thuộc tính từng thẻ, chỉ chấp nhận namespace `http://www.w3.org/2000/svg`, kiểm tra `width`/`height` nguyên dương trên `<svg>`, `viewBox` 4 số hợp lệ, kiểm tra toàn bộ `url(#id)` đều khớp `id` đã khai báo trong `<defs>`, kiểm tra `font-family == "Arial"`, `font-weight IN ("400", "700")`, giới hạn số node (`<= 2048`), độ sâu (`<= 24`), số token path (`<= 4096`), số tham chiếu sơn (`<= 128`).
- `renderer.rs`:
  - Nhúng tĩnh `include_bytes!("../../assets/fonts/svg/Arimo-Regular.ttf")` và `Arimo-Bold.ttf` trong `new_with_bundled_arimo()`.
  - Xác minh trong `fontdb::Database` có đúng mặt chữ `"Arimo"` trọng lượng `400` và `700`; thiết lập `set_sans_serif_family("Arimo")` (+ serif/monospace/cursive/fantasy); **tuyệt đối không gọi `load_system_fonts()`**.
  - Ánh xạ `FontFamily::Named("Arial")` và `FontFamily::SansSerif` -> `fontdb::Family::Name("Arimo")` trong `usvg::FontResolver`; chặn tuyệt đối `ImageHrefResolver` (`resolve_data` -> `None`, `resolve_string` -> `None`).
  - Trong `render_svg_to_png`: luôn chạy `validate_strict_svg_profile` trước, clamp `scale_permille` vào `[500, 3000]`, tính `(target_w, target_h)` bảo đảm `1..=4096` và `target_w * target_h <= 16_777_216`, dựng `tiny_skia::Pixmap`, mã hóa PNG kiểm tra `<= 16 MiB`.

- [ ] **Step 4: Chạy toàn bộ test & clippy `ash-core`**

Run: `cargo test -p ash-core; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS (`12 passed; 0 failed`), `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 3**

```powershell
git add crates/ash-core Cargo.lock
git commit -m "feat(svg): add strict gmhs-svg-v1 XML guard and in-process resvg Arimo renderer"
```

---

### Task 4: `crates/ash-core::qbank` (Phần 1) — Bộ đọc `.zip` GMHS v1 Gia cố & Xác thực 6 Vai trò

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\canonical_json.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\gmhs_payload.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\gmhs_zip.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\lib.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\common\gmhs_fixture.rs`
- Test: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\gmhs_zip_validation_tests.rs`

**Interfaces:**
- Consumes: `zip = { version = "2", default-features = false, features = ["deflate"] }`, `sha2 = "0.11"`, `crate::svg::{AshSvgRenderer, StrictSvgLimits, validate_strict_svg_profile}`.
- Produces:
  - `pub enum QBankImportError { InvalidArchive(&'static str), InvalidJson(&'static str), InvalidPayload(&'static str), InvalidSvg(String), EditionConflict(String), EditionDowngrade { latest: i64, candidate: i64 }, Db(crate::db::DbError), Storage(ash_storage::StorageError), Io(std::io::Error) }`
  - `pub enum StrictJsonValue { Null, Bool(bool), Int(i64), String(String), Array(Vec<StrictJsonValue>), Object(BTreeMap<String, StrictJsonValue>) }`
  - `pub fn canonical_json::parse_strict_json_object(text: &str, max_nodes: usize) -> Result<BTreeMap<String, StrictJsonValue>, QBankImportError>`
  - `pub fn canonical_json::canonical_import_json(value: &StrictJsonValue) -> Result<String, QBankImportError>`
  - `pub struct ValidatedGmhsPayload { pub release: ImportRelease, pub modules: BTreeMap<String, ImportModule>, pub lessons: BTreeMap<String, ImportLesson>, pub cases: BTreeMap<String, ImportCase>, pub questions: Vec<ImportQuestion>, pub assets: BTreeMap<String, ImportMediaAsset>, pub canonical_release_projection: String }`
  - `pub struct VerifiedGmhsArchive { pub archive_sha256: String, pub payload: ValidatedGmhsPayload, pub svg_bytes_by_asset_id: BTreeMap<String, Vec<u8>> }`
  - `pub fn gmhs_zip::read_and_verify_gmhs_zip(zip_path: &Path, renderer: &AshSvgRenderer) -> Result<VerifiedGmhsArchive, QBankImportError>`

- [ ] **Step 1: Thêm crate `zip` (`deflate`), viết fixture builder `tests/common/gmhs_fixture.rs` và bộ test thất bại trước (`TDD`)**

`tests/common/gmhs_fixture.rs`: dựng bộ sinh gói `GMHS_MASTER_QBANK_PACKAGE_V1` sạch trong bộ nhớ (đủ 6 JSON roles `manifest.json`, `sync-bundle.json`, `case-registry.json`, `media-manifest.json`, `revisions-index.json`, `taxonomy.json`, 1 `.md`, 1 `.txt`, 2 SVG `images/shape-1.svg` & `images/shape-2.svg`, 2 modules, 2 lessons, 5 câu hỏi gồm cả stem tiếng Việt NFC/NFD, `vitals` scalar + `abgOrLabs`, ca lâm sàng 3 bước, binding `explicit` + `v12-fallback`) kèm hàm `refresh_digests_and_counts()` và `write_zip(&Path)` cho các test sửa đổi v1 -> v2.

Tạo `crates/ash-core/tests/gmhs_zip_validation_tests.rs` với 3 test:
1. `verifies_valid_synthetic_gmhs_v1_zip_without_approval_receipt`: sinh ZIP tổng hợp hợp lệ, gọi `read_and_verify_gmhs_zip` (không có bất kỳ tệp `approved_release_receipts.json` nào); kiểm tra `payload.modules.len() == 2`, `lessons.len() == 2`, `questions.len() == 5`, `cases.len() == 1`, `assets.len() == 2`, `svg_bytes_by_asset_id.len() == 2`, câu hỏi có `vitals_json` giữ nguyên `abgOrLabs`, mọi `key_info_phrases` đầy đủ `1..=5`.
2. `rejects_zip_slip_decompression_bomb_duplicate_case_and_bad_svg`: kiểm tra từ chối từng trường hợp:
   - Entry tên `../evil.json` hoặc `images/../../a.svg` -> `InvalidArchive("zip_slip")`
   - Entry JSON nén vượt tỷ lệ `30x` (ví dụ 2 MiB toàn byte `' '` nén xuống vài KiB) -> `InvalidArchive("decompression_bomb")`
   - Hai entry trùng tên khác hoa/thường (`manifest.json` + `Manifest.json`) -> `InvalidArchive("duplicate_member")`
   - Sửa 1 byte trong `sync-bundle.json` làm lệch `manifest.digests.syncBundleSha256` -> `InvalidArchive("manifest_digest_mismatch")`
   - Chèn `<script>x</script>` vào `stem` câu hỏi -> `InvalidPayload("active_markup")`
   - Thay `images/shape-1.svg` bằng SVG hợp lệ có kích thước `100x100` thay vì `720x360` đã khai báo -> `InvalidArchive("svg_dimensions_mismatch")`, và SVG chứa `<!DOCTYPE ...>` -> `InvalidSvg(_)`.
3. `rejects_duplicate_json_keys_invalid_options_and_broken_case_sequence`:
   - JSON có key trùng (`{"a":1,"a":2}`) -> `InvalidJson("duplicate_key")`
   - Câu hỏi có `3` đáp án hoặc `2` đáp án `isCorrect: true` -> `InvalidPayload(_)`
   - `vitals.enabled == false` -> `InvalidPayload(_)`
   - Ca lâm sàng có `2` bước (dưới ngưỡng `3..=4`) hoặc thiếu `caseStep` liên tiếp -> `InvalidPayload(_)`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test gmhs_zip_validation_tests`
Expected: FAIL vì chưa có module `ash_core::qbank`.

- [ ] **Step 3: Triển khai `canonical_json.rs`, `gmhs_payload.rs`, `gmhs_zip.rs` và `mod.rs`**

Quy tắc triển khai bắt buộc:
- `canonical_json.rs`: parser JSON tự viết gọn nhẹ (kiểu đệ quy giới hạn độ sâu `<= 32`, ngân sách `<= 3_000_000` node, chặn UTF-8 BOM, chặn khóa trùng ngay khi chèn vào `BTreeMap`, chặn số thực ở trường số nguyên, dùng `BTreeMap` có thứ tự chuẩn Unicode scalar value để xuất JSON chuẩn tắc khớp 100% SHA-256 của gói GMHS v1 thật).
- `gmhs_zip.rs`:
  - Giới hạn cứng: kích thước ZIP `<= 64 MiB`, số entry `8..=512`, tên entry `<= 64` byte khớp `^[A-Za-z0-9_][.A-Za-z0-9_-]*$` (chặn Windows device names `CON/PRN/AUX/NUL/COM*/LPT*`, chặn `\`, `:`, `..`, symlink Unix mode), tổng giải nén `<= 128 MiB`, tổng media `<= 32 MiB`, 1 JSON `<= 40 MiB`, 1 SVG `<= 128 KiB`, tỷ lệ nén `<= 30x`.
  - Đọc từng entry qua `entry.take(limit + 1)` — nếu đọc được `limit + 1` byte thì từ chối ngay (`decompression_bomb`) mà không cấp phát quá giới hạn ngay cả khi header ZIP khai báo sai!
  - Xác nhận đúng `6` `.json`, `1` `.md`, `1` `.txt`, còn lại đều `images/*.svg`; khớp toàn bộ `manifest.files` (`sizeBytes`, `sha256`, `mimeType`) và `manifest.digests`.
  - Xác thực mọi SVG qua `validate_strict_svg_profile` + kiểm tra `(width, height)` khớp `media-manifest.json` + gọi `renderer.render_svg_to_png(&svg_bytes, 1000)` xác nhận `resvg` dựng thành công trước khi chấp nhận gói.
- `gmhs_payload.rs`: đối chiếu đầy đủ 6 vai trò (`format`, `payload`, `cases`, `assets`, `entries`, `taxonomyDigest`), `format == "GMHS_MASTER_QBANK_PACKAGE_V1"`, `packageVersion == "1.0.0"`, `scope == "active-only"`, không chấp nhận `mediaBlobs`/`attempts`/`sessions` khác rỗng trong `syncBundle.payload`, xác thực `taxonomyDigest`, `caseRegistryDigest`, `contentDigest`, từng `sourceRecordDigest`, chặn active HTML/XML markup và ký tự điều khiển nguy hiểm, tạo `canonical_projection` và `presentation_sha256` tất định cho từng câu hỏi và từng ca lâm sàng.

- [ ] **Step 4: Chạy toàn bộ test & clippy `ash-core`**

Run: `cargo test -p ash-core; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS (`15 passed; 0 failed`), `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 4**

```powershell
git add crates/ash-core Cargo.lock
git commit -m "feat(qbank): add hardened GMHS v1 ZIP reader, strict JSON canonicalizer, and 6-role validator"
```

---

### Task 5: `crates/ash-core::qbank` (Phần 2) — Trình nhập SQLite Nguyên tử, Chuỗi Revision Bất biến, Chỉ mục `FTS5` & Đặt lại `srs_cards`

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\importer.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\mod.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\Cargo.toml` (thêm `ash-storage = { path = "../ash-storage" }`)
- Test: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\gmhs_importer_tests.rs`

**Interfaces:**
- Consumes: `ash_storage::{StorageLayout, atomic::write_svg_blob}`, `crate::db::{fts, verify_database_integrity}`, `crate::svg::{AshSvgRenderer, RENDERER_PROFILE_ID}`, `crate::qbank::gmhs_zip::read_and_verify_gmhs_zip`.
- Produces:
  - `pub struct ImportSummary { pub run_id: String, pub release_id: i64, pub catalog_id: String, pub catalog_version: i64, pub replay: bool, pub new_count: usize, pub changed_count: usize, pub unchanged_count: usize, pub svg_asset_count: usize, pub srs_cards_reset: usize }`
  - `pub struct QBankStats { pub source_count: i64, pub release_count: i64, pub module_count: i64, pub lesson_count: i64, pub question_count: i64, pub case_count: i64, pub svg_asset_count: i64 }`
  - `pub fn import_gmhs_zip(conn: &mut rusqlite::Connection, layout: &StorageLayout, renderer: &AshSvgRenderer, zip_path: &Path, now_epoch_ms: i64) -> Result<ImportSummary, QBankImportError>`
  - `pub fn query_qbank_stats(conn: &rusqlite::Connection) -> Result<QBankStats, QBankImportError>`

- [ ] **Step 1: Viết bộ test tích hợp thất bại trước trong `crates/ash-core/tests/gmhs_importer_tests.rs` (`TDD`)**

Viết 4 test:
1. `imports_v1_atomically_writes_svg_blobs_and_indexes_vietnamese_fts`: chạy `import_gmhs_zip` với gói tổng hợp v1; kiểm tra `ImportSummary { replay: false, new_count: 5, changed_count: 0, unchanged_count: 0, svg_asset_count: 2, srs_cards_reset: 0 }`, `query_qbank_stats` khớp `2 modules, 2 lessons, 5 questions, 1 case, 2 svg`, cả 2 tệp SVG tồn tại tại `layout.media_svg_dir/<sha256>.svg`, `verify_database_integrity` đạt `Ok`, và `fts::search_fts(conn, "mo hinh", Some("qbank_question"), 10)` tìm ra đầy đủ các câu tiếng Việt vừa nhập.
2. `reimporting_identical_v1_is_idempotent_replay_and_rejects_conflict_or_downgrade`:
   - Nhập lại đúng tệp ZIP v1 lần 2 -> trả `ImportSummary { replay: true, new_count: 0, changed_count: 0, unchanged_count: 5, .. }`, tổng số dòng `qbank_releases` vẫn là `1` và `question_revisions` vẫn là `5`.
   - Sửa stem của `LAB-Q1` nhưng giữ nguyên `catalogVersion = 1` -> trả `Err(QBankImportError::EditionConflict(_))`.
   - Nâng lên `catalogVersion = 2` nhập thành công, rồi thử nhập lại `catalogVersion = 1` (khác/cũ hơn bản mới nhất nếu kiểm tra hạ cấp cho bản chưa có hoặc khác replay; cụ thể thử nhập v2 rồi tạo bản v1 chưa từng thấy hoặc v3 -> v2 mới) -> trả `Err(QBankImportError::EditionDowngrade { .. })`.
3. `imports_v2_update_resets_srs_due_updates_fts_and_keeps_v1_immutable`:
   - Sau khi nhập v1, chèn trực tiếp 1 bản ghi `srs_cards` (`card_id = 'qbank:gmhs:LAB-CATALOG:LAB-Q1'`, `card_kind = 'qbank'`, `question_id = q1_id`, `due_epoch_ms = now + 86_400_000`, `pinned_revision_id = rev1_id`) và 1 bản ghi cho `LAB-Q2` (không đổi ở v2).
   - Tạo gói v2 (`catalogVersion = 2`) sửa nội dung `stem` của `LAB-Q1` thành `"Cập nhật gây mê đường thở đặc biệt"` (giữ nguyên `LAB-Q2..Q5`), gọi `import_gmhs_zip(..., now_v2)`.
   - Khẳng định: `new_count == 0, changed_count == 1, unchanged_count == 4, srs_cards_reset == 1`; `LAB-Q1` có bản ghi `revision_number = 2`, `origin_kind = 'source_update'`, `predecessor_id = Some(rev1_id)`; bản ghi `rev1_id` trong `question_revisions` vẫn giữ nguyên stem cũ; `question_heads.active_revision_id == rev2_id`; `srs_cards` của `LAB-Q1` có `due_epoch_ms == now_v2` và `pinned_revision_id == rev2_id`, còn `LAB-Q2` giữ nguyên `due_epoch_ms` tương lai; `fts::search_fts(conn, "duong tho dac biet", ...)` tìm ra `LAB-Q1`.
4. `rolls_back_atomically_on_injected_failure_before_commit`: dùng helper nội bộ `import_verified_archive_with_hook` ném lỗi ngay trước lệnh `tx.commit()`; xác nhận CSDL giữ nguyên `0` `qbank_releases`, `0` `questions`, `0` `question_revisions`, `0` dòng trong `search_fts` và `verify_database_integrity` trả `Ok`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test gmhs_importer_tests`
Expected: FAIL vì chưa có `importer.rs`.

- [ ] **Step 3: Triển khai `crates/ash-core/src/qbank/importer.rs`**

Trình tự thực thi bắt buộc:
1. Gọi `read_and_verify_gmhs_zip(zip_path, renderer)` hoàn tất toàn bộ xác thực trước khi mở transaction DB.
2. Ghi toàn bộ SVG đã xác thực vào `layout.media_svg_dir/<sha256>.svg` bằng `ash_storage::atomic::write_svg_blob`.
3. Mở một `conn.transaction_with_behavior(TransactionBehavior::Immediate)` duy nhất:
   - Tra cứu `qbank_sources(provider_key, catalog_external_id)` và kiểm tra `qbank_releases` cho `(source_id, catalog_version, declared_scope)`:
     - Đã xuất bản + `logical_projection_json` giống hệt -> ghi nhận `import_runs` (`replay = true`), commit và trả `ImportSummary { replay: true, .. }`.
     - Đã xuất bản + `logical_projection_json` khác -> trả `Err(EditionConflict)`.
     - Chưa có nhưng `catalog_version < MAX(catalog_version)` -> trả `Err(EditionDowngrade)`.
   - Chèn `qbank_releases` ở trạng thái draft (`is_published = 0`), `qbank_modules`, `qbank_lessons`, `media_assets` (với `render_profile = RENDERER_PROFILE_ID`), `questions`, `clinical_cases`, `clinical_case_revisions`, `clinical_case_members`.
   - Với từng câu hỏi: so sánh `presentation_sha256` với `upstream_revision_id` hiện tại trong `question_heads`; nếu giống -> dùng lại revision cũ (`unchanged_count += 1`); nếu mới -> chèn `revision_number = 1`, `origin_kind = 'original_import'`; nếu thay đổi -> chèn `revision_number = prev + 1`, `origin_kind = 'source_update'`, `predecessor_id = Some(prev_id)` cùng `answer_options` (4 dòng) và `question_revision_media`.
   - Chèn `qbank_release_questions` và `qbank_release_question_media`.
   - Chốt phát hành: `UPDATE qbank_releases SET is_published = 1 WHERE id = ?` (kích hoạt trigger kiểm tra tính đầy đủ của toàn bộ aggregate).
   - Cập nhật `question_heads` cho các câu mới/đổi; với mỗi câu có `previous_active_revision_id != new_revision_id`, thực thi:
     `UPDATE srs_cards SET due_epoch_ms = ?1, pinned_revision_id = ?2, updated_ms = ?1 WHERE card_kind = 'qbank' AND question_id = ?3` và đếm `srs_cards_reset`.
   - Gọi `fts::upsert_search_document` (entity_kind `"qbank_question"`, entity_id `question_id.to_string()`, title = `external_id + module_name + lesson_name`, body = `stem + options + attending_tip + key_learning_point + reference_source`) cho mọi câu mới hoặc có revision mới.
   - Ghi nhận `import_runs` (`state = 'committed'`, `report_json` tổng kết) và `tx.commit()`.

- [ ] **Step 4: Chạy toàn bộ test & clippy `ash-core`**

Run: `cargo test -p ash-core; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS (`19 passed; 0 failed`), `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 5**

```powershell
git add crates/ash-core Cargo.lock
git commit -m "feat(qbank): add atomic GMHS v1 SQLite importer, revision chain, FTS5 indexing, and SRS reset"
```

---

### Task 6: `crates/ash-core::backup` — Sao lưu & Khôi phục Streaming `ash_backup_v1.zip` với Rollback An toàn

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\backup\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\backup\service.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\lib.rs`
- Test: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\backup_restore_tests.rs`

**Interfaces:**
- Consumes: `ash_storage::{StorageLayout, validate_safe_rel_path, atomic::atomic_write_bytes}`, `crate::db::{CURRENT_SCHEMA_VERSION, open_database, verify_database_integrity}`, `rusqlite::backup::Backup`, `zip`, `sha2`, `serde_json`.
- Produces:
  - `pub const BACKUP_FORMAT_V1: &str = "ASH_BACKUP_V1";`
  - `pub struct BackupOptions { pub include_pdfs: bool }` (`Default`: `include_pdfs = false`)
  - `pub struct BackupManifestFile { pub path: String, pub sha256: String, pub size_bytes: u64 }`
  - `pub struct BackupManifest { pub format: String, pub schema_version: i32, pub created_at_utc: String, pub includes_pdfs: bool, pub files: Vec<BackupManifestFile> }`
  - `pub struct BackupResult { pub archive_path: PathBuf, pub archive_sha256: String, pub archive_bytes: u64, pub file_count: usize, pub includes_pdfs: bool }`
  - `pub struct RestoreResult { pub schema_version: i32, pub restored_files: usize, pub restored_pdfs: usize }`
  - `pub enum BackupError { InvalidArchive(String), ForbiddenEntry(String), DigestMismatch { path: String }, CorruptDatabase(String), UnsupportedSchemaVersion(i32), SwapFailedRolledBack(String), Db(crate::db::DbError), Storage(ash_storage::StorageError), Io(std::io::Error) }`
  - `pub fn create_backup_zip(conn: &rusqlite::Connection, layout: &StorageLayout, dest_zip: &Path, options: BackupOptions, now_rfc3339: &str) -> Result<BackupResult, BackupError>`
  - `pub fn inspect_backup_zip(zip_path: &Path) -> Result<BackupManifest, BackupError>`
  - `pub fn restore_backup_zip(layout: &StorageLayout, zip_path: &Path) -> Result<RestoreResult, BackupError>`
  - `pub fn prune_verified_backups(backups_dir: &Path, keep_count: usize) -> Result<usize, BackupError>`

- [ ] **Step 1: Viết bộ test sao lưu/khôi phục thất bại trước trong `crates/ash-core/tests/backup_restore_tests.rs` (`TDD`)**

Viết 4 test:
1. `backup_excludes_secrets_wal_and_default_pdfs_while_optional_flag_includes_pdfs`:
   - Tạo kho dữ liệu thật, nhập GMHS v1, thêm 1 blob ảnh trong `media/flashcards/`, 1 tệp bí mật trong `secrets/google_oauth.sealed`, 1 tệp PDF trong `library/books/<uuid>.pdf`.
   - Gọi `create_backup_zip(..., BackupOptions { include_pdfs: false }, ...)`: kiểm tra `inspect_backup_zip` có `format == "ASH_BACKUP_V1"`, `includes_pdfs == false`, chứa `db/anesthesia.sqlite`, mọi `media/svg/*.svg`, `media/flashcards/*`; **tuyệt đối không có** entry nào bắt đầu bằng `secrets/`, không có `-wal`/`-shm`, không có `.pdf`.
   - Gọi `create_backup_zip(..., BackupOptions { include_pdfs: true }, ...)`: xác nhận `includes_pdfs == true` và `library/books/<uuid>.pdf` có mặt cùng đúng `sha256` & `size_bytes`.
2. `backup_and_restore_round_trips_database_and_media_cleanly`:
   - Tạo backup, đóng kết nối DB, xóa sạch SVG + sửa đổi dữ liệu trong DB sống (chèn thêm 1 `flashcard_decks` mới sau thời điểm backup), đóng kết nối, chạy `restore_backup_zip(&layout, &backup_zip)`.
   - Mở lại DB qua `open_database`, chạy `verify_database_integrity`, xác nhận dữ liệu GMHS v1 + kết quả `fts::search_fts` + tệp SVG/flashcard khôi phục nguyên vẹn, deck thêm sau backup biến mất, không còn `-wal`/`-shm` cũ.
3. `restore_rejects_corrupt_or_tampered_zip_and_rolls_back_on_swap_fault`:
   - Tạo 3 ZIP lỗi: (a) sửa 1 byte trong `db/anesthesia.sqlite` làm lệch `sha256` -> `DigestMismatch`; (b) đóng gói tệp SQLite rác cùng manifest hợp lệ -> `CorruptDatabase`; (c) thêm entry `secrets/leak.txt` hoặc `../escape.txt` -> `ForbiddenEntry`. Cả 3 đều bị từ chối trước khi chạm vào DB sống.
   - Dùng helper nội bộ `restore_backup_zip_with_fault` kích hoạt lỗi I/O sau bước thay DB -> xác nhận trả `Err(BackupError::SwapFailedRolledBack(_))` nhưng DB sống và dữ liệu cũ trước restore vẫn còn nguyên vẹn `100%` (khôi phục tự động từ `pre_restore_rollback`).
4. `prune_verified_backups_retains_latest_seven_only`: tạo 10 tệp `ash_backup_20261201..10.zip`, gọi `prune_verified_backups(&layout.backups_dir, 7)` -> trả `Ok(3)`, còn đúng 7 tệp mới nhất.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test backup_restore_tests`
Expected: FAIL vì chưa có module `ash_core::backup`.

- [ ] **Step 3: Triển khai `crates/ash-core/src/backup/service.rs` và `mod.rs`**

Quy tắc triển khai bắt buộc:
- `create_backup_zip`:
  1. Kiểm tra `verify_database_integrity(conn)` trên DB nguồn trước khi chụp.
  2. Dùng `rusqlite::backup::Backup::new(conn, &mut snap_conn)` sao chép trực tuyến vào tệp tạm trong `layout.tmp_dir/backup_stage_<uuid>/anesthesia.sqlite`, chuyển `PRAGMA journal_mode = DELETE;` + `PRAGMA wal_checkpoint(TRUNCATE);`, chạy `verify_database_integrity(&snap_conn)` rồi đóng kết nối snapshot.
  3. Stream ghi từng tệp vào tệp ZIP tạm cùng thư mục đích (không nạp cả sách PDF vào RAM, sao chép theo buffer `64 KiB` vừa tính `Sha256`), bỏ qua mọi symlink, chỉ chấp nhận 3 tiền tố hợp lệ (`db/anesthesia.sqlite`, `media/svg/...`, `media/flashcards/...`, và `library/books/...` khi `include_pdfs == true`), ghi `backup-manifest.json` cuối cùng, `sync_all()` và đổi tên nguyên tử sang `dest_zip`; dọn sạch `backup_stage_<uuid>`.
- `restore_backup_zip`:
  1. Kiểm tra toàn bộ entry trong ZIP (chặn Zip-Slip, cấm `secrets/`, cấm `-wal`/`-shm`, cấm trùng tên khác hoa/thường, giới hạn tỷ lệ nén/dung lượng cho metadata & DB).
  2. Giải nén ra `layout.tmp_dir/restore_stage_<uuid>/`, xác minh từng tệp khớp `sha256` + `size_bytes` trong `backup-manifest.json`, mở tệp DB staging kiểm tra `user_version <= CURRENT_SCHEMA_VERSION`, `PRAGMA integrity_check == 'ok'`, `PRAGMA foreign_key_check` rỗng, rồi đóng kết nối staging.
  3. Tạo bản sao an toàn `layout.tmp_dir/pre_restore_rollback_<uuid>/` cho `anesthesia.sqlite` (nếu đang tồn tại) và danh mục media hiện có.
  4. Hoán đổi tệp vào kho sống (xóa `-wal`/`-shm` cũ, đặt `anesthesia.sqlite` mới, đồng bộ media mới); nếu bất kỳ bước hoán đổi nào lỗi -> tự động hoàn nguyên từ `pre_restore_rollback_<uuid>/` trước khi trả `Err(BackupError::SwapFailedRolledBack(_))`.

- [ ] **Step 4: Chạy toàn bộ test & clippy `ash-core`**

Run: `cargo test -p ash-core; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS (`23 passed; 0 failed`), `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 6**

```powershell
git add crates/ash-core
git commit -m "feat(backup): add streaming ash_backup_v1.zip export, verification, and rollback-safe restore"
```

---

### Task 7: `src-tauri`, `ash-android-bridge` & `src/lib/protocol.ts` — Giao thức `ashmedia://`, Typed IPC Commands Slice 1 & Chọn ZIP qua Android SAF

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\src\main\kotlin\app\anesthesiastudyhub\bridge\AshSafStoragePlugin.kt`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\src\lib.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\protocols\ashmedia.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\protocols\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\slice1.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\mod.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\spike.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\lib.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\protocol.ts`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\protocol.test.ts`

**Interfaces:**
- Consumes: `ash_storage::{StorageLayout, atomic, secrets}`, `ash_core::{db, svg, qbank, backup}`, `ash_android_bridge::{pick_and_import_zip, seal_secret, unseal_secret}`.
- Produces:
  - `ash_android_bridge`: `pub struct PickZipResult { pub dest_path: String, pub byte_length: u64 }`, `pub async fn pick_and_import_zip<R: Runtime>(app: &AppHandle<R>) -> Result<PickZipResult, BridgeError>` (Kotlin `AshSafStoragePlugin.pickAndImportZip` lọc `application/zip`, kiểm tra `SafValidators.isLocalDocumentAuthority`, chép streaming 64 KiB vào `<filesDir>/ash_data/tmp/<uuid>.zip` với giới hạn `<= 64 MiB`).
  - `src-tauri/src/protocols/ashmedia.rs`:
    - `pub const DEFAULT_MEDIA_CACHE_MAX_BYTES: usize = 32 * 1024 * 1024;`
    - `pub enum MediaAssetKind { Svg, Flashcard }`
    - `pub struct ParsedMediaUri { pub kind: MediaAssetKind, pub sha256: String, pub scale_permille: u32 }`
    - `pub struct MediaTileCache` (LRU giới hạn cứng `<= 32 MiB`)
    - `pub fn parse_media_uri(uri_path: &str, query: Option<&str>) -> Result<ParsedMediaUri, ProtocolError>`
    - `pub fn handle_ashmedia_request(layout: &StorageLayout, renderer: &AshSvgRenderer, cache: &Mutex<MediaTileCache>, uri_path: &str, query: Option<&str>) -> http::Response<Vec<u8>>`
  - `src-tauri/src/commands/spike.rs`: `DbManager` (`Mutex<Option<Connection>>` + `db_path` + `backups_dir`) có `with_conn`, `with_conn_mut`, `run_with_closed_db` (đóng kết nối giải phóng file lock Windows trước khi `restore_backup_zip` rồi luôn mở lại).
  - `src-tauri/src/commands/slice1.rs` (`#[tauri::command]`):
    - `qbank_import_gmhs_zip(path: String) -> Result<ImportSummary, String>`
    - `qbank_pick_and_import_gmhs_zip_android(app: AppHandle) -> Result<ImportSummary, String>`
    - `qbank_get_stats() -> Result<QBankStats, String>`
    - `qbank_search_fts(query: String, entity_kind: Option<String>, limit: Option<u32>) -> Result<Vec<FtsSearchHit>, String>`
    - `svg_render_self_check() -> Result<SvgSelfCheckResult, String>` (ghi 1 SVG mẫu tiếng Việt vào `media/svg/<sha256>.svg` và trả `sha256`, `width`, `height`, `png_bytes`, `render_ms` để UI tải trực tiếp qua `https://ashmedia.localhost/svg/<sha256>?scale=1500`)
    - `secret_sealer_self_check(app: AppHandle) -> Result<String, String>` (chạy DPAPI round-trip trên Windows và `AndroidKeyStore` AES-256-GCM round-trip trên Android)
    - `backup_create_archive(dest_path: Option<String>, include_pdfs: bool) -> Result<BackupResultDto, String>`
    - `backup_restore_archive(zip_path: String) -> Result<RestoreResultDto, String>`
  - `src/lib/protocol.ts`:
    - `export function buildSvgMediaUrl(sha256: string, scalePermille?: number): string` (xác nhận `/^[0-9a-f]{64}$/`, clamp `scale` về `[500, 3000]`, trả `https://ashmedia.localhost/svg/${sha256}?scale=${scale}`)

- [ ] **Step 1: Viết unit tests thất bại trước cho `ashmedia.rs`, `slice1.rs` và `src/lib/protocol.test.ts` (`TDD`)**

- Trong `src-tauri/src/protocols/ashmedia.rs` (`#[cfg(test)]`), viết 4 unit test:
  1. `parses_valid_svg_and_flashcard_media_uris_and_clamps_scale`: kiểm tra `/svg/<64-hex>?scale=1500`, clamp `scale=9000 -> 3000`, `scale=100 -> 500`, và `/flashcard/<64-hex>`.
  2. `rejects_bad_sha256_uppercase_and_path_traversal_with_400`: từ chối `/svg/../../secret`, `/svg/ABCDEF...` (chữ hoa), `/svg/not-a-hash` với status `400`.
  3. `returns_404_for_missing_svg_asset`: `<64-hex>` hợp lệ nhưng không có tệp trong `layout.media_svg_dir` -> status `404`.
  4. `renders_stored_svg_in_process_and_returns_200_png_with_cache_header`: ghi SVG hợp lệ vào `layout.media_svg_dir/<sha>.svg`, gọi `handle_ashmedia_request` -> status `200`, `Content-Type == "image/png"`, `Cache-Control == "private, max-age=3600"`, body bắt đầu bằng `\x89PNG\r\n\x1a\n`, gọi lần 2 hit LRU cache.
- Trong `src-tauri/src/commands/slice1.rs` (`#[cfg(test)]`), viết 2 unit test:
  1. `svg_render_self_check_produces_valid_arimo_png_metrics`
  2. `windows_dpapi_self_check_round_trips_in_secrets_dir` (`#[cfg(windows)]`)
- Trong `src/lib/protocol.test.ts`, thêm test `builds_https_ashmedia_localhost_svg_url_and_rejects_bad_sha256`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run:
```powershell
cargo test -p ash-app protocols::ashmedia; npm test -- --run
```
Expected: FAIL vì chưa có `ashmedia.rs`, `slice1.rs` và `buildSvgMediaUrl`.

- [ ] **Step 3: Triển khai `AshSafStoragePlugin.kt`, `ash-android-bridge`, `ashmedia.rs`, `DbManager`, `slice1.rs`, `lib.rs` và `protocol.ts`**

Điểm chốt bắt buộc:
- Trong `src-tauri/src/lib.rs`: khởi tạo `DbManager::open(&storage_layout.db_dir.join("anesthesia.sqlite"), &storage_layout.backups_dir)` và `AshSvgRenderer::new_with_bundled_arimo()` ngay trong `.setup(...)`, đăng ký `.register_asynchronous_uri_scheme_protocol("ashmedia", ...)` chạy trên `tauri::async_runtime::spawn_blocking` (hỗ trợ cả `OPTIONS` preflight tương tự `ashpdf`), đăng ký đầy đủ các command `commands::slice1::*`.
- Trong `backup_restore_archive`: sử dụng `db_manager.run_with_closed_db(|| restore_backup_zip(&layout, &zip_path))` để đảm bảo đóng hẳn SQLite handle trước khi thay thế `anesthesia.sqlite` trên Windows rồi mở lại DB trong mọi nhánh.
- Trong `src-tauri/tauri.conf.json`: rà soát lại `security.csp` đã cho phép `https://ashmedia.localhost` ở `img-src` và `connect-src` (đã có từ Slice 0; thêm `http://ashmedia.localhost` nếu cần tương thích tương đương `ashpdf`).

- [ ] **Step 4: Chạy toàn bộ test Rust, Kotlin JVM và Frontend**

Run:
```powershell
. .\scripts\dev-env.ps1
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
npm test -- --run
npx tsc --noEmit
Push-Location src-tauri\gen\android; .\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon; Pop-Location
```
Expected: Mọi suite `PASS`, `0` cảnh báo clippy, `tsc` exit `0`, Kotlin Gradle unit tests `BUILD SUCCESSFUL`.

- [ ] **Step 5: Commit Task 7**

```powershell
git add crates/ash-android-bridge src-tauri src Cargo.lock
git commit -m "feat(host): add async ashmedia:// SVG protocol, DbManager, Slice 1 IPC commands, and Android ZIP picker"
```

---

### Task 8: Kiểm chứng Cổng Slice 1 Hai Nền tảng (Windows Release + Android `arm64-v8a` / AVD `gmhs_qa_pixel`) & Báo cáo Nghiệm thu

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\App.tsx` (thêm khối tự kiểm tra Slice 1 gọn trong giao diện Spike hiện tại để thao tác bấm thử trên Windows Release & Android AVD: tự kiểm tra `resvg + Arimo` hiển thị `<img>` thật qua `https://ashmedia.localhost/svg/...`, `DPAPI/Keystore` self-check, nhập GMHS v1 `.zip`, tìm kiếm `FTS5` tiếng Việt có/không dấu, và tạo/khôi phục Backup)
- Create: `d:\Dev\anesthesia-study-hub-rs\scripts\verify-slice1-release.ps1`
- Create: `d:\Dev\anesthesia-study-hub-rs\docs\benchmarks\slice-1-gate-report.md`

**Interfaces:**
- Produces: Script kiểm chứng phát hành tự động `scripts/verify-slice1-release.ps1` và báo cáo thực nghiệm `docs/benchmarks/slice-1-gate-report.md` xác nhận toàn bộ tiêu chí cổng Slice 1 trên cả Windows x64 và Android trước khi mở khóa Slice 2.

- [ ] **Step 1: Bổ sung panel tự kiểm tra Slice 1 tối giản vào `src/App.tsx` và viết `scripts/verify-slice1-release.ps1`**

`scripts/verify-slice1-release.ps1` chạy tuần tự (dừng ngay với exit code `1` nếu có lỗi):
1. `cargo test --workspace`
2. `cargo clippy --workspace --all-targets -- -D warnings`
3. `npm test -- --run`, `npx tsc --noEmit`, `npm run build`
4. Kotlin unit tests `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon`
5. Gọi lại `scripts/verify-slice0-release.ps1` trên artifact Release mới build để xác nhận sau khi tích hợp `rusqlite` + `resvg` + `Arimo`: Windows `<= 22 MiB`, APK `arm64-v8a <= 24 MiB`, `100%` ELF `>= 0x4000` (`16 KiB`), `MANIFEST_HARDENING_PASS=True`.

- [ ] **Step 2: Build Release Windows x64, Android `arm64-v8a` APK và chạy `scripts/verify-slice1-release.ps1`**

Run:
```powershell
. .\scripts\dev-env.ps1
npx tauri build --no-bundle
npx tauri android build --target aarch64 --apk --split-per-abi
.\scripts\verify-slice1-release.ps1
```
Expected: Toàn bộ kiểm thử & kiểm tra Release trả exit `0`; ghi nhận chính xác dung lượng mới của `ash-app.exe` (+ `pdfium.dll`) và `app-arm64-release.apk`.

- [ ] **Step 3: Kiểm chứng thực nghiệm trên Windows Release EXE và Android AVD `gmhs_qa_pixel` (`x86_64` APK)**

Build APK `x86_64` (`npx tauri android build --target x86_64 --apk --split-per-abi`) và cài lên AVD `gmhs_qa_pixel`.
Trên cả Windows Release và Android AVD xác nhận trực tiếp:
- `svg_render_self_check` + thẻ `<img src="https://ashmedia.localhost/svg/...">` hiển thị hình SVG có chữ tiếng Việt vẽ bằng `Arimo` nội tuyến (đo thời gian render `ms`).
- `secret_sealer_self_check` trả `PASS` (`Windows DPAPI` trên Windows, `AndroidKeyStore AES-256-GCM` trên Android).
- Nhập một gói GMHS v1 `.zip` (tổng hợp hoặc gói thật từ kho cục bộ ngoài Git), xác nhận số lượng module/lesson/question/case/SVG, chạy tìm kiếm `FTS5` bằng cả từ có dấu lẫn không dấu (kể cả chữ `đ`/`Đ`).
- Tạo Backup `ash_backup_v1.zip` (mặc định không chứa PDF và không chứa `secrets/`) và khôi phục thành công không lỗi `logcat` / crash.

- [ ] **Step 4: Lập báo cáo `docs/benchmarks/slice-1-gate-report.md` và DỪNG xin phê duyệt Cổng Slice 1**

Ghi nguyên văn số đo thực tế từ hai nền tảng (`WIN_BYTES`, `APK_ARM64_BYTES`, `ELF_16KB_PASS`, `MANIFEST_HARDENING_PASS`, thời gian nhập GMHS, thời gian vẽ `resvg + Arimo`, thời gian truy vấn `FTS5`, kết quả DPAPI/Keystore & Backup/Restore). **Dừng toàn bộ tác vụ mới và báo cáo Product Owner duyệt cổng Slice 1 trước khi lập kế hoạch Slice 2.**

- [ ] **Step 5: Commit kiểm chứng & báo cáo Cổng Slice 1**

```powershell
git add src/App.tsx scripts/verify-slice1-release.ps1 docs/benchmarks/slice-1-gate-report.md
git commit -m "docs(benchmarks): record Slice 1 dual-platform gate verification"
```

---

## Lộ trình Các Kế hoạch Lát cắt Tiếp theo (Mở khóa sau Cổng Slice 1)

| Chặng | Tên bản kế hoạch kế tiếp (`docs/plans/`) | Điều kiện mở khóa bắt buộc |
|---|---|---|
| **Slice 2** | `docs/plans/YYYY-MM-DD-slice-2-pdf-library-aho-corasick.md` | **Slice 1 Gate đạt 100%** (PO phê duyệt số liệu DB + GMHS v1 + `resvg` + DPAPI/Keystore + Backup trên Win64 & Android) |
| **Slice 3** | `docs/plans/YYYY-MM-DD-slice-3-workbench-desk-fsrs-flashcards.md` | Slice 2 pass đọc sách thật + highlight + chỉ mục `aho-corasick` + khung 4 trụ cột theo `docs/design/ash_rs_4pillar_prototype.html` |
| **Slice 4** | `docs/plans/YYYY-MM-DD-slice-4-dashboard-sync-release.md` | Slice 3 pass 4 trụ cột + FSRS-5 tất định + an toàn IME toàn hệ thống |
