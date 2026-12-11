# Phase 1 (`v1.0.x`): Hardening Win ↔ Android, Đồng bộ 6 Sách Lớn, Portable Windows & Refactor Nền — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended when fresh subagent quota is available) or `superpowers:executing-plans` (native in-session execution) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chốt vận hành hằng ngày ổn định trên cả Windows x64 và Android (`arm64-v8a` / `x86_64`) sau 7 commit hậu-Slice-4 với trọn bộ 6 giáo trình (`~1,86 GB`, có cuốn `649,27 MB`), sửa triệt để lỗi ghi đè metadata sách khi đồng bộ đa máy, hoàn thiện Android parity (Multi-PDF SAF + `ACTION_VIEW` mở link PDF + UX mobile `390px`), tách gọn `WorkbenchView.tsx` & `PdfReaderPane.tsx` xuống `< 1.100` dòng mỗi tệp, bổ sung Windows Portable Packager và vượt qua đầy đủ cổng phát hành 2 nền tảng.

**Architecture:** Giữ nguyên 100% `SQLite Schema v1` (`user_version = 1`), streaming tệp lớn trực tiếp qua đĩa (không nạp RAM) với hạn mức `2 GiB`, tách ngữ nghĩa `created_ms` (lúc nhập PDF) khỏi `updated_ms` (lúc biên tập metadata tay, `0` cho bản nhập thô), mở rộng `AshSafStoragePlugin` qua `ash-android-bridge` không thêm quyền Manifest, tách 2 view React lớn theo ranh giới hành vi thuần (helpers + sub-components + keyboard hooks) giữ nguyên public props/`data-testid`, và dùng sẵn cơ chế `ash-project-root.txt` cho bản Windows Portable.

**Tech Stack:** Rust `1.100.1` (`ash-core`, `ash-storage`, `ash-sync`, `ash-android-bridge`, `src-tauri`), `rusqlite 0.35` (`STRICT`, `WAL`, `FTS5`), WinHTTP + `ShellExecuteW` + DPAPI (Windows), Kotlin Android (`play-services-auth:21.3.0`, `HttpsURLConnection`, SAF, `AndroidKeyStore`), React `19`, TypeScript `5.9`, Tailwind CSS `v4`, Vitest `5.1`, PowerShell `5.1`.

**Spec:** [docs/specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md](../specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md)

## Global Constraints

- Giữ nguyên **`SQLite Schema v1` (`user_version = 1`)** tương thích 100% với `data/db/anesthesia.sqlite` hiện hữu.
- Ranh giới lưu trữ cục bộ: Windows tại `<designated-project-root>/data/` (qua `--ash-project-root` hoặc `ash-project-root.txt`, tuyệt đối không dùng `%LOCALAPPDATA%`); Android tại `<Context.filesDir>/ash_data/` với `allowBackup="false"`, `extractNativeLibs="false"`.
- Giữ `0` quyền cấm trên Android (`MANAGE_EXTERNAL_STORAGE`, `READ_MEDIA_*`, `QUERY_ALL_PACKAGES`, `CAMERA`).
- Ngân sách nhị phân & tương thích: Windows Release `<= 23,068,672` B (`22 MiB`), Android `arm64-v8a` APK `<= 25,165,824` B (`24 MiB`), `100%` ELF `LOAD >= 0x4000` (`16 KiB`), `0` URL/CDN ngoài trong `dist/`.
- Toàn bộ kiểm thử tự động phải pass cả khi có lẫn khi chưa có `.env.local`; Android tuyệt đối không nhúng Desktop Client Secret; tuyệt đối không commit `.env.local`, `keystore.properties`, keystore ký APK hay token OAuth.
- Bảo toàn 100% an toàn bộ gõ tiếng Việt (`Telex`/`VNI`, `isComposing`) và mọi `data-testid` / `aria-label` sau refactor.

## Review Focus

1. **Bản nhập PDF thô / tải PDF lên Drive trên máy thứ 2 ghi đè metadata đã biên tập trên Windows:** Nhập mới PDF (`persist_imported_book`) hoặc upload lên Drive (`commit_book_upload`) trên Android tại `T2 > T1` phải giữ `updated_ms = 0`, không enqueue `book_metadata`, nhận sạch metadata `T1 > 0` từ Windows khi sync và không ghi đè ngược Windows. *(Kiểm chứng tại Task 1)*
2. **Lỗi từng phần và tệp trùng lặp trong lô Multi-PDF SAF (`~1,86 GB`) trên Android:** Chọn lô gồm tệp hợp lệ + tệp trùng `file_sha256` + URI không hợp lệ/tệp hỏng phải nhập đúng tệp hợp lệ với `DISPLAY_NAME`, khử trùng và dọn tệp tạm cho bản trùng, báo lỗi riêng cho tệp hỏng mà không hủy cả lô hay để lại tệp rác. *(Kiểm chứng tại Task 2 & Task 3)*
3. **Liên kết PDF độc hại hoặc sai định dạng trên Android (`ACTION_VIEW`):** URI `javascript:`, `file:`, `content:`, `intent:`, chứa khoảng trắng/ký tự điều khiển hoặc `mailto:` thiếu `@` phải bị chặn ở cả Rust lẫn Kotlin; liên kết hợp lệ không có ứng dụng mở phải bắt `ActivityNotFoundException` không sập app. *(Kiểm chứng tại Task 2)*
4. **Hồi quy phím tắt & bộ gõ tiếng Việt (`Telex`/`VNI`) sau khi tách `WorkbenchView.tsx` và `PdfReaderPane.tsx`:** Khi `isComposing === true` hoặc con trỏ đang trong `<input>`/`<textarea>`, phím `1–4`, `H`, `C`, `Enter`, `Ctrl+Z`, `Ctrl+F` tuyệt đối không cướp sự kiện gõ. *(Kiểm chứng tại Task 5 & Task 6)*
5. **Đóng gói Windows Portable sai `pdfium.dll` hoặc có BOM / lộ bí mật `.env.local`:** Script phải dừng lỗi ngay nếu SHA-256 `pdfium.dll` lệch bản vendor, ghi `ash-project-root.txt` dạng UTF-8 không BOM, chỉ in trạng thái có/không có `.env.local` (tuyệt đối không in giá trị secret). *(Kiểm chứng tại Task 7 & Task 8)*

---

## Bản đồ Tệp & Cấu trúc Mô-đun

| Nhóm | Tệp tạo mới | Tệp chỉnh sửa | Trách nhiệm chính |
| :--- | :--- | :--- | :--- |
| **Core & Sync (Rust)** | — | `crates/ash-sync/src/http.rs`, `crates/ash-core/src/library/store.rs`, `crates/ash-sync/src/drive.rs`, `crates/ash-sync/src/merge.rs`, `crates/ash-sync/src/backfill.rs` | Nâng hạn mức streaming `2 GiB`, sửa `updated_ms` semantics không ghi đè metadata sách |
| **Android Bridge (Kotlin + Rust + Gradle)** | — | `crates/ash-android-bridge/android/.../SafValidators.kt`, `AshSafStoragePlugin.kt`, `AshGoogleAuthPlugin.kt`, `crates/ash-android-bridge/src/lib.rs`, `src-tauri/gen/android/app/build.gradle.kts`, `.gitignore` | Multi-PDF SAF (`DISPLAY_NAME`), `openExternalUrl` (`ACTION_VIEW`), fallback `2 GiB`, optional `keystore.properties` |
| **Tauri Host & Sync/Import UI** | `src/features/library/LibraryView.test.tsx` | `src-tauri/src/commands/library.rs`, `src-tauri/src/lib.rs`, `src/lib/tauriApi.ts`, `src/features/library/LibraryView.tsx`, `src/features/settings/SyncAndBackupPanel.tsx` | IPC Multi-PDF Android + Android `ACTION_VIEW` + tự kích hoạt/gợi ý đồng bộ lại sự kiện `Deferred` |
| **Mobile UX (`390px–412dp`)** | — | `src/styles/tokens.css`, `src/features/library/LibraryBookshelf.tsx`, `src/features/workbench/StudySetupPanel.tsx`, `src/features/workbench/WorkbenchView.tsx`, `src/features/library/PdfReaderPane.tsx` | Chuẩn hóa vùng chạm `>= 48dp`, chống tràn ngang ở `390px`, khoảng đệm trên `Floating Thumb Pill` |
| **Refactor `WorkbenchView`** | `src/features/workbench/workbenchHelpers.ts`, `workbenchHelpers.test.ts`, `WorkbenchExplanationPanel.tsx`, `WorkbenchFsrsBar.tsx`, `WorkbenchSplitRightPane.tsx`, `useWorkbenchKeyboard.ts` | `src/features/workbench/WorkbenchView.tsx`, `WorkbenchView.test.tsx` | Tách gọn `WorkbenchView.tsx` từ `3.213` dòng xuống `< 1.100` dòng |
| **Refactor `PdfReaderPane`** | `src/features/library/PdfReaderToolbar.tsx`, `PdfSearchBar.tsx`, `PdfAnnotationSidebar.tsx`, `PdfQuickHighlightPill.tsx`, `usePdfReaderShortcuts.ts` | `src/features/library/PdfReaderPane.tsx`, `PdfReaderPane.test.tsx` | Tách gọn `PdfReaderPane.tsx` từ `> 3.000` dòng xuống `< 1.100` dòng |
| **Packaging, Docs & Gate** | `scripts/package-windows-portable.ps1`, `docs/benchmarks/v1.0.x-hardening-gate-report.md` | `docs/guides/google-drive-oauth-setup.md` | Đóng gói Windows Portable + shortcut, hướng dẫn keystore/OAuth, báo cáo cổng phát hành `v1.0.x` |

---

### Task 1: Hạn mức Streaming `2 GiB` & Ngữ nghĩa `updated_ms` cho Metadata Sách (`ash-core` + `ash-sync`)

**Files:**
- Modify: `crates/ash-sync/src/http.rs:6-10`
- Modify: `crates/ash-core/src/library/store.rs:582-646`
- Modify: `crates/ash-sync/src/drive.rs:917-935`
- Modify: `crates/ash-sync/src/merge.rs:1009-1050`
- Modify: `crates/ash-sync/src/backfill.rs:42-49`
- Test: `crates/ash-core/tests/library_store_tests.rs`
- Test: `crates/ash-sync/tests/sync_merge_and_zip_tests.rs`
- Test: `crates/ash-sync/tests/google_drive_mock_tests.rs`

**Interfaces:**
- Consumes: `register_imported_pdf_in_library`, `import_pdf_book_from_path`, `update_library_book_metadata`, `apply_sync_envelope`, `backfill_local_state_to_outbox`, `GoogleDriveSyncClient::upload_book_pdf`
- Produces:
  - `ash_sync::http::MAX_REMOTE_BOOK_DOWNLOAD_BYTES: u64 = 2 * 1024 * 1024 * 1024`
  - Hợp đồng bất biến: `persist_imported_book` ghi `created_ms = now_ms`, `updated_ms = 0`, không enqueue `book_metadata`; `commit_book_upload` chỉ ghi `drive_file_id`; `apply_book_metadata` bỏ qua khi `p.updated_ms <= 0 || existing_updated >= p.updated_ms`; `backfill_local_state_to_outbox` chỉ enqueue `book_metadata` khi `updated_ms > 0`.

- [ ] **Step 1: Viết các test thất bại trước (TDD)**
  - Trong `crates/ash-core/tests/library_store_tests.rs`, thêm test `fresh_import_sets_updated_ms_zero_and_skips_book_metadata_outbox`: nhập PDF mới tại `now_ms = 1_700_000_000_000`, khẳng định `book.created_ms == 1_700_000_000_000`, `book.updated_ms == 0`, và truy vấn `SELECT COUNT(*) FROM sync_outbox WHERE event_type = 'book_metadata'` bằng `0`; sau đó gọi `update_library_book_metadata` tại `1_700_000_050_000`, khẳng định `updated.updated_ms == 1_700_000_050_000` và `sync_outbox` có đúng `1` sự kiện `book_metadata`.
  - Trong `crates/ash-sync/tests/sync_merge_and_zip_tests.rs`, thêm test `raw_import_on_second_device_does_not_overwrite_curated_book_metadata_and_applies_deferred_on_resync`:
    1. Máy A (Windows) nhập PDF tại `T1 = 1_700_000_010_000`, sửa metadata (`title = "Miller's Anesthesia 9e"`, `authors = "Gropper"`, `citation_aliases = ["Miller 9e"]`, `page_label_offset = 18`) tại `T1_edit = 1_700_000_020_000`, tạo 1 highlight, xuất gói sync A.
    2. Máy B (Android) áp dụng gói sync A khi **chưa có PDF** → khẳng định `book_metadata` và `highlight_upsert` trả `deferred_events >= 2`.
    3. Máy B nhập cùng tệp PDF (cùng `file_sha256`, `book_id` mới) tại `T2 = 1_700_000_999_000` (`T2 > T1_edit`) → khẳng định máy B có `updated_ms == 0` và `sync_outbox` không có `book_metadata`.
    4. Máy B áp dụng lại gói sync A → khẳng định máy B nhận đủ `title`, `authors`, `citation_aliases`, `page_label_offset = 18` và highlight từ máy A.
    5. Máy B xuất gói sync ngược về máy A → khẳng định metadata trên máy A **không thay đổi** và không bị ghi đè trắng.
  - Trong `crates/ash-sync/tests/google_drive_mock_tests.rs`, thêm test `remote_book_limit_allows_650mb_and_commit_upload_preserves_updated_ms`: khẳng định `ash_sync::http::MAX_REMOTE_BOOK_DOWNLOAD_BYTES >= 2 * 1024 * 1024 * 1024` (chứa dư `650 MiB`), và khi upload một cuốn sách mới nhập (`updated_ms == 0`) qua `upload_book_pdf`, `library_books.drive_file_id` được ghi nhưng `library_books.updated_ms` vẫn bằng `0`.

- [ ] **Step 2: Chạy test xác nhận thất bại đúng nguyên nhân**
  - Run: `cargo test -p ash-core --test library_store_tests fresh_import_sets_updated_ms_zero; cargo test -p ash-sync --test sync_merge_and_zip_tests raw_import_on_second_device; cargo test -p ash-sync --test google_drive_mock_tests remote_book_limit_allows_650mb`
  - Expected: FAIL trên cả 3 test mới (`updated_ms` hiện đang bằng `now_ms`, outbox đang có `book_metadata`, limit đang là `512 MiB`).

- [ ] **Step 3: Cài đặt tối giản theo đúng hợp đồng**
  - `crates/ash-sync/src/http.rs`: đổi `MAX_REMOTE_BOOK_DOWNLOAD_BYTES` thành `2 * 1024 * 1024 * 1024`.
  - `crates/ash-core/src/library/store.rs` (`persist_imported_book`): đổi cột `updated_ms` trong `INSERT INTO library_books` thành `0`, đặt `book.updated_ms = 0`, bỏ lệnh `enqueue_book_metadata_by_id(&tx, &book.id, now_ms)?;`.
  - `crates/ash-sync/src/drive.rs` (`commit_book_upload`): đổi câu SQL thành `UPDATE library_books SET drive_file_id = ?1 WHERE id = ?2` (không sửa `updated_ms`).
  - `crates/ash-sync/src/merge.rs` (`apply_book_metadata`): thêm chốt `if p.updated_ms <= 0 || existing_updated >= p.updated_ms { return Ok(ApplyOutcome::Skipped); }`.
  - `crates/ash-sync/src/backfill.rs`: đổi truy vấn lấy `book_ids` sang `SELECT id FROM library_books WHERE updated_ms > 0 ORDER BY created_ms ASC, id ASC`.
  - Rà soát nếu có test cũ nào trong `crates/ash-core/tests/` hoặc `crates/ash-sync/tests/` từng giả định bản nhập PDF thô tự phát `book_metadata` thì cập nhật gọi `update_library_book_metadata` rõ ràng.

- [ ] **Step 4: Chạy toàn bộ test Rust & clippy**
  - Run: `cargo test --workspace; cargo clippy --workspace --all-targets -- -D warnings`
  - Expected: `100%` PASS, `0` warnings.

- [ ] **Step 5: Commit**
  - Run: `git add crates/ash-core crates/ash-sync; git commit -m "fix(sync,library): raise Drive book cap to 2 GiB and protect curated book metadata on raw import"`

---

### Task 2: Android Bridge — Multi-PDF SAF (`DISPLAY_NAME`), `ACTION_VIEW` External URL, `2 GiB` Fallback & Optional Release Keystore

**Files:**
- Modify: `crates/ash-android-bridge/android/src/main/kotlin/app/anesthesiastudyhub/bridge/SafValidators.kt`
- Modify: `crates/ash-android-bridge/android/src/main/kotlin/app/anesthesiastudyhub/bridge/AshSafStoragePlugin.kt`
- Modify: `crates/ash-android-bridge/android/src/main/kotlin/app/anesthesiastudyhub/bridge/AshGoogleAuthPlugin.kt:238-245`
- Modify: `crates/ash-android-bridge/src/lib.rs`
- Modify: `src-tauri/gen/android/app/build.gradle.kts:41-53`
- Modify: `.gitignore`
- Test: `crates/ash-android-bridge/android/src/test/kotlin/app/anesthesiastudyhub/bridge/AshAndroidBridgeUnitTest.kt`

**Interfaces:**
- Consumes: `SafValidators.isSupportedDocumentUri`, `AshSafStoragePlugin.copyUriStreamToPrivateFile`
- Produces:
  - Kotlin `SafValidators`:
    - `const val MAX_EXTERNAL_URL_BYTES: Int = 2048`
    - `fun isAllowedExternalUrl(rawUrl: String?): Boolean`
    - `fun sanitizeDisplayName(rawName: String?): String?`
  - Kotlin `AshSafStoragePlugin`:
    - `@Command fun pickAndImportPdfs(invoke: Invoke)` → `{ items: [{ bookId, destPath, byteLength, displayName }], errors: [{ displayName?, reason }] }`
    - `@Command fun openExternalUrl(invoke: Invoke)` (arg `{ url: String }`) → `{}`
  - Rust `ash_android_bridge`:
    - `pub struct PickedPdfBatchItem { pub book_id: String, pub dest_path: String, pub byte_length: u64, pub display_name: Option<String> }`
    - `pub struct PickedPdfBatchError { pub display_name: Option<String>, pub reason: String }`
    - `pub struct PickAndImportPdfsResult { pub items: Vec<PickedPdfBatchItem>, pub errors: Vec<PickedPdfBatchError> }`
    - `pub async fn pick_and_import_pdfs<R: Runtime>(app: &AppHandle<R>) -> Result<PickAndImportPdfsResult, BridgeError>`
    - `pub async fn open_external_url<R: Runtime>(app: &AppHandle<R>, url: &str) -> Result<(), BridgeError>`

- [ ] **Step 1: Viết Kotlin JUnit test thất bại trước**
  - Trong `AshAndroidBridgeUnitTest.kt`, thêm 2 test:
    - `safValidators_isAllowedExternalUrl_matchesRustAllowlistAndBlocksUnsafeSchemes`: khẳng định chấp nhận `https://example.org/ref?id=1`, `HTTP://pubmed.ncbi.nlm.nih.gov/123`, `mailto:doctor@example.org`; từ chối `""`, `javascript:alert(1)`, `file:///etc/passwd`, `content://com.android.externalstorage.documents/1`, `intent:#Intent;end`, URL có `\n`/`\r`/` ` / `"` / `<`, `https:///relative`, `mailto:no-at-sign`, và URL dài `> 2048` byte.
    - `safValidators_sanitizeDisplayName_stripsPathsAndBlankValues`: khẳng định `"Miller 9e.pdf"` giữ nguyên, `"folder/sub\\Barash.pdf"` rút còn `"Barash.pdf"`, `""` / `"   "` / `".."` trả `null`.

- [ ] **Step 2: Chạy Gradle JUnit xác nhận thất bại**
  - Run (từ `src-tauri/gen/android`): `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon`
  - Expected: FAIL do chưa có `isAllowedExternalUrl` / `sanitizeDisplayName`.

- [ ] **Step 3: Triển khai Kotlin bridge, Rust wrapper, Gradle keystore & `.gitignore`**
  - `SafValidators.kt`: cài đặt `isAllowedExternalUrl` khớp chặt `sanitize_pdf_external_url` của Rust và `sanitizeDisplayName`.
  - `AshSafStoragePlugin.kt`:
    - Thêm `OpenExternalUrlArgs { var url: String? = null }` và `@Command fun openExternalUrl(invoke: Invoke)`: kiểm tra `SafValidators.isAllowedExternalUrl`, khởi chạy `Intent(Intent.ACTION_VIEW, Uri.parse(trimmed)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)` bằng `activity.startActivity(intent)`, bắt `ActivityNotFoundException` và reject thông báo tiếng Việt rõ ràng.
    - Thêm `@Command fun pickAndImportPdfs(invoke: Invoke)` đặt `Intent.EXTRA_ALLOW_MULTIPLE = true`, callback `handlePdfsPicked`: thu danh sách URI từ `clipData` (hoặc `data`), chạy **tuần tự** trên `copyExecutor`, lấy `OpenableColumns.DISPLAY_NAME` (qua `SafValidators.sanitizeDisplayName`), kiểm tra `SafValidators.isSupportedDocumentUri` cho từng URI, sao chép streaming vào `ash_data/library/books/<uuid>.pdf`; URI lỗi đưa vào mảng `errors` và tiếp tục các URI còn lại. Đồng thời bổ sung `displayName` tùy chọn vào `handlePdfPicked` đơn cũ nếu sẵn có.
  - `AshGoogleAuthPlugin.kt`: đổi fallback `maxBytes` từ `512L * 1024L * 1024L` thành `2L * 1024L * 1024L * 1024L`.
  - `crates/ash-android-bridge/src/lib.rs`: khai báo DTO + `pick_and_import_pdfs` + `open_external_url` (`UnsupportedPlatform` ngoài Android).
  - `src-tauri/gen/android/app/build.gradle.kts`: đọc tùy chọn `file("../keystore.properties")` (chứa `storeFile`, `storePassword`, `keyAlias`, `keyPassword`); nếu tồn tại đầy đủ thì cấu hình `signingConfigs.create("release")` cho `buildTypes.release`, ngược lại giữ fallback `signingConfigs.getByName("debug")`.
  - `.gitignore`: bổ sung `/dist-portable/` và `src-tauri/gen/android/keystore.properties`.

- [ ] **Step 4: Chạy kiểm thử Kotlin + Rust**
  - Run: `Push-Location src-tauri\gen\android; .\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon; Pop-Location; cargo test --workspace; cargo clippy --workspace --all-targets -- -D warnings`
  - Expected: Kotlin `BUILD SUCCESSFUL`, Rust `100%` PASS, `0` warnings.

- [ ] **Step 5: Commit**
  - Run: `git add crates/ash-android-bridge src-tauri/gen/android/app/build.gradle.kts .gitignore; git commit -m "feat(android): add multi-PDF SAF import, ACTION_VIEW external URLs, 2 GiB cap, and optional release keystore"`

---

### Task 3: Nối Tauri IPC & Luồng Frontend cho Multi-PDF Android, External URL Android và Đồng bộ Lại `Deferred`

**Files:**
- Modify: `src-tauri/src/commands/library.rs:115-275, 713-751`
- Modify: `src-tauri/src/lib.rs:320-350`
- Modify: `src/lib/tauriApi.ts:905-990`
- Modify: `src/features/library/LibraryView.tsx:215-270` và khu vực banner trạng thái
- Modify: `src/features/settings/SyncAndBackupPanel.tsx:339-369`
- Create: `src/features/library/LibraryView.test.tsx`
- Test: `src/features/settings/SyncAndBackupPanel.test.tsx`

**Interfaces:**
- Consumes: `ash_android_bridge::pick_and_import_pdfs`, `ash_android_bridge::open_external_url`, `register_imported_pdf_in_library`, `ashApi.syncGoogleRunNow`, `ashApi.syncGetStatus`
- Produces:
  - Tauri commands:
    - `library_pick_and_import_pdfs_android(app, state) -> Result<LibraryBatchImportResultDto, String>`
    - `library_open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String>` (chạy cả Windows lẫn Android)
  - TypeScript `ashApi`:
    - `LibraryBatchImportFailure { displayName: string | null; reason: string }`
    - `LibraryBatchImportResult { imported: BookImportResult[]; deduplicated: BookImportResult[]; failed: LibraryBatchImportFailure[] }`
    - `ashApi.libraryPickAndImportPdfsAndroid(): Promise<LibraryBatchImportResult>`

- [ ] **Step 1: Viết test thất bại trước (Rust + Vitest)**
  - Trong `src-tauri/src/commands/library.rs` (`#[cfg(test)]`), thêm unit test `register_android_picked_batch_handles_valid_duplicate_and_invalid_without_leaking_files`: kiểm chứng lô 3 mục (1 PDF hợp lệ kèm `display_name`, 1 bản trùng `file_sha256`, 1 tệp lỗi không có header `%PDF-`) trả đúng `imported.len() == 1`, `deduplicated.len() == 1`, `failed.len() == 1`, dùng `display_name` khi PDF thiếu title metadata, và tệp tạm của mục trùng/lỗi đều bị xóa sạch khỏi `library/books/`.
  - Trong `src/features/settings/SyncAndBackupPanel.test.tsx`, thêm 2 test:
    - `auto_runs_google_sync_after_downloading_remote_book_when_signed_in_and_active`: bấm nút tải sách Drive → khẳng định sau `syncDriveDownloadBook`, `syncGoogleRunNow` được gọi tự động 1 lần và trạng thái hiển thị đã tải + đồng bộ metadata/ghi chú.
    - `does_not_auto_sync_after_book_download_when_paused_after_restore`: khi `status.pausedAfterRestore === true`, không gọi `syncGoogleRunNow`.
  - Tạo `src/features/library/LibraryView.test.tsx`, viết test `android_multi_pdf_import_shows_batch_summary_and_one_tap_sync_banner`: giả lập `platform = 'android'`, `libraryPickAndImportPdfsAndroid` trả 2 imported + 1 deduplicated + 1 failed, `syncGetStatus` trả `signedIn: true, pausedAfterRestore: false` → khẳng định hiện tóm tắt lô đầy đủ và nút 1 chạm `[data-testid="library-post-import-sync-btn"]`; bấm nút đó gọi `syncGoogleRunNow` và tải lại danh sách sách (`libraryListBooks`).

- [ ] **Step 2: Chạy test xác nhận thất bại**
  - Run: `cargo test -p ash-app register_android_picked_batch; npx vitest run src/features/settings/SyncAndBackupPanel.test.tsx src/features/library/LibraryView.test.tsx`
  - Expected: FAIL do chưa có helper batch, command mới, hoặc UI banner.

- [ ] **Step 3: Triển khai Rust host + TypeScript API + UI**
  - `src-tauri/src/commands/library.rs`:
    - Cập nhật `register_android_picked_pdf_blocking` nhận thêm `display_name: Option<&str>` truyền vào `register_imported_pdf_in_library`.
    - Thêm `LibraryBatchImportFailureDto`, `LibraryBatchImportResultDto`, helper thuần `register_android_picked_batch_blocking(...)` và command `library_pick_and_import_pdfs_android` (đăng ký trong `src-tauri/src/lib.rs`).
    - Cập nhật `library_open_external_url(app: tauri::AppHandle, url: String)`: giữ `#[cfg(windows)]` dùng `ShellExecuteW`, thêm `#[cfg(target_os = "android")]` gọi `ash_android_bridge::open_external_url(&app, &safe_url).await.map_err(|e| e.to_string())`, nhánh còn lại giữ thông báo fallback.
  - `src/lib/tauriApi.ts`: thêm interface `LibraryBatchImportFailure`, `LibraryBatchImportResult` và `libraryPickAndImportPdfsAndroid`.
  - `src/features/library/LibraryView.tsx`:
    - Trong `handleImportPdf`: trên Android gọi `ashApi.libraryPickAndImportPdfsAndroid()`, cập nhật `books`, giữ ở `bookshelf` nếu nhập nhiều sách (`> 1` cuốn) hoặc mở luôn nếu nhập `1` cuốn mới; hiển thị thông báo tóm tắt (`Đã nhập X · Trùng Y · Lỗi Z`); kiểm tra nhẹ `ashApi.syncGetStatus()` — nếu `signedIn && !pausedAfterRestore && (imported.length + deduplicated.length > 0)`, hiện banner 1 chạm `[data-testid="library-post-import-sync-btn"]` ("Đồng bộ ngay để áp dụng metadata & ghi chú") gọi `ashApi.syncGoogleRunNow()` rồi gọi lại `loadBooks(...)`.
  - `src/features/settings/SyncAndBackupPanel.tsx`:
    - Trong `handleDownloadRemoteBook`: sau khi tải sách thành công, nếu `syncStatus?.signedIn && !syncStatus.pausedAfterRestore`, chạy thêm 1 lượt `ashApi.syncGoogleRunNow()` trong `try/catch` riêng (lỗi sync nếu có hiển thị cảnh báo nhẹ, không ghi đè mất thông báo tải sách thành công), sau đó `refreshPanelState` và `onDataChanged?.()`.

- [ ] **Step 4: Xác minh toàn bộ test Rust, TypeScript & Vitest**
  - Run: `cargo test --workspace; cargo clippy --workspace --all-targets -- -D warnings; npx tsc --noEmit; npm test -- --run`
  - Expected: `100%` PASS, `0` warnings.

- [ ] **Step 5: Commit**
  - Run: `git add src-tauri/src src/lib/tauriApi.ts src/features/library src/features/settings; git commit -m "feat(library,sync): wire Android multi-PDF SAF, ACTION_VIEW links, and deferred sync replay"`

---

### Task 4: Rà soát & Tối ưu Mobile UX (`390px–412dp`) cho 7 Commit Hậu-Slice-4

**Files:**
- Modify: `src/styles/tokens.css:950-1045, 2484-2620` (và các khối `@media (max-width: 767.98px)` liên quan)
- Modify: `src/features/library/LibraryBookshelf.tsx`
- Modify: `src/features/workbench/StudySetupPanel.tsx`
- Modify: `src/features/workbench/WorkbenchView.tsx`
- Modify: `src/features/library/PdfReaderPane.tsx`
- Test: `src/features/library/LibraryView.test.tsx`, `src/features/workbench/WorkbenchView.test.tsx`, `src/features/library/PdfReaderPane.test.tsx`

**Interfaces:**
- Consumes: `LibraryBookshelf`, `StudySetupPanel`, `WorkbenchView`, `PdfReaderPane`, `tokens.css`
- Produces: Bố cục responsive sạch ở `390×844` / `412dp` với mọi nút tương tác trên mobile đạt `min-height: 48px` (`>= 48dp`), `0` tràn ngang (`scrollWidth <= clientWidth`), khoảng đệm đáy an toàn trên `Floating Thumb Pill`.

- [ ] **Step 1: Bổ sung kiểm chứng cấu trúc Mobile UX trong Vitest**
  - Thêm test vào `src/features/library/LibraryView.test.tsx` xác nhận trên Android nút nhập sách trên Bookshelf ghi rõ khả năng chọn nhiều sách (`Nhập sách PDF` / hint hỗ trợ nhiều tệp) và thanh nút trên thẻ sách cho phép xuống dòng gọn (`flex-wrap`) không cắt chữ.
  - Thêm test vào `src/features/workbench/WorkbenchView.test.tsx` xác nhận ở chế độ mobile (`window.innerWidth = 390`) không dựng Desktop Split Right Pane và các nút lựa chọn trong `StudySetupPanel` giữ đủ nhãn không mất `aria-pressed`.
  - Thêm test vào `src/features/library/PdfReaderPane.test.tsx` xác nhận nút nhảy ngược (`jump-back`) và modal xác nhận liên kết ngoài có vùng chạm an toàn và lớp giới hạn chiều rộng viewport (`max-w-[calc(100vw-2rem)]`).

- [ ] **Step 2: Sửa các điểm nghẽn Mobile UX đã soi thấy ở `tokens.css` và 4 màn hình**
  - `src/styles/tokens.css`:
    - Dưới `@media (max-width: 767.98px)`: nâng `.setup-seg-btn` và `.setup-module-row` lên `min-height: 48px` (đạt chuẩn `>= 48dp`), cho phép `.setup-seg-track` tự co giãn gọn hoặc xuống 2 hàng cân đối ở `<= 420px` để 5 nút Độ khó và 4 nút Số câu không bị cắt chữ.
    - Dưới `@media (max-width: 479.98px)`: chỉnh `.bookshelf-grid` (`grid-template-columns: repeat(2, minmax(0, 1fr))` với padding thẻ gọn hơn hoặc `1` cột khi `<= 360px`) và bảo đảm thanh nút hành động thẻ sách dùng `flex-wrap` + `min-h-12` không làm phình quá chiều rộng thẻ.
  - `LibraryBookshelf.tsx`: nhóm nút hành động trên thẻ sách gọn gàng (`flex-wrap gap-1.5`), form sửa metadata xếp 1 cột gọn trên mobile với `pb-24` chừa `Floating Thumb Pill`.
  - `StudySetupPanel.tsx`: đảm bảo dải phân loại Preset (`Thi thử`/`Gia sư`/`Tùy chỉnh`), thanh Số câu (`grid-cols-2 sm:grid-cols-4`), thanh Độ khó (`grid-cols-3 sm:grid-cols-5`) và khoảng đệm đáy `pb-28 md:pb-6` không tràn ngang ở `390px`.
  - `WorkbenchView.tsx` & `PdfReaderPane.tsx`: kiểm tra khoảng đệm đáy trên `Floating Thumb Pill`, thanh công cụ PDF thu gọn 1 tay trên mobile, nút `jump-back`, `PdfQuickHighlightPill` và modal xác nhận liên kết ngoài không tràn khỏi cạnh `390px`.

- [ ] **Step 3: Chạy `tsc`, Vitest & production build**
  - Run: `npx tsc --noEmit; npm test -- --run; npm run build`
  - Expected: Exit `0`, `100%` Vitest PASS, build sạch.

- [ ] **Step 4: Commit**
  - Run: `git add src/styles/tokens.css src/features/library src/features/workbench; git commit -m "fix(ui): polish mobile 390px touch targets and responsive layout for bookshelf, presets, workbench, and PDF reader"`

---

### Task 5: Refactor có Kiểm soát `WorkbenchView.tsx` (`3.213` dòng → `< 1.100` dòng)

**Files:**
- Create: `src/features/workbench/workbenchHelpers.ts`
- Create: `src/features/workbench/workbenchHelpers.test.ts`
- Create: `src/features/workbench/WorkbenchExplanationPanel.tsx`
- Create: `src/features/workbench/WorkbenchFsrsBar.tsx`
- Create: `src/features/workbench/WorkbenchSplitRightPane.tsx`
- Create: `src/features/workbench/useWorkbenchKeyboard.ts`
- Modify: `src/features/workbench/WorkbenchView.tsx`
- Test: `src/features/workbench/WorkbenchView.test.tsx`

**Interfaces:**
- Consumes: `ashApi`, `PdfReaderPane`, `TermInspectorCard`, `InlineClozeDrawer`, `ClinicalText`, `TermHighlightedText`, `BedsideVitalsBar`, `StudySetupPanel`, `MobileEvidenceSheet`
- Produces:
  - Giữ nguyên `100%` public export `WorkbenchView`, `WorkbenchLaunchPreset`, `WorkbenchViewProps` và mọi `data-testid` / `aria-label`.
  - `workbenchHelpers.ts`: export thuần `formatOptionLetter`, `splitCitationSources`, `splitDiscrepancyNote`, `ratingToCode`, `codeToRating`, `describeAdvisedReason`, `queryIsDesktop`, `queryIsWideSplit`, `closeBookSafely`, `safeBuildSvgUrl`, `formatCountdownMs`, `makeOverrideIdempotencyKey`.
  - `useWorkbenchKeyboard(options)`: hook xử lý phím tắt `1–4`, `H`, `C`, `Enter`, `Alt+S`, `Ctrl+\` có chặn `isComposing` & input focus (dùng chung helper `src/lib/keyboard.ts`).

- [ ] **Step 1: Viết unit test cho `workbenchHelpers` & chốt test IME cho phím tắt Workbench**
  - Tạo `src/features/workbench/workbenchHelpers.test.ts` kiểm thử `splitCitationSources`, `splitDiscrepancyNote`, `formatCountdownMs`, `ratingToCode`/`codeToRating`, `safeBuildSvgUrl`.
  - Kiểm tra trong `src/features/workbench/WorkbenchView.test.tsx`: bổ sung test phát sự kiện `KeyboardEvent` với `isComposing: true` (và focus đang nằm trong `<input>`) cho phím `1`, `h`, `c`, `Enter` → khẳng định không chọn đáp án, không bật manh mối `H`, không mở Cloze, không nộp bài.

- [ ] **Step 2: Tách tuần tự từng mô-đun (kiểm tra xanh sau mỗi bước tách)**
  - Tách `workbenchHelpers.ts` từ `WorkbenchView.tsx` → chạy `npx tsc --noEmit; npx vitest run src/features/workbench/`.
  - Tách `WorkbenchExplanationPanel.tsx` (khối giải thích, attending tip, SVG media list, trích dẫn đa nguồn) → chạy `npx tsc --noEmit; npx vitest run src/features/workbench/`.
  - Tách `WorkbenchFsrsBar.tsx` (thanh chấm & đổi mức FSRS `1–4`) → chạy `npx tsc --noEmit; npx vitest run src/features/workbench/`.
  - Tách `WorkbenchSplitRightPane.tsx` (khung phải Desktop Split View: PDF, Term Inspector, Inline Cloze) → chạy `npx tsc --noEmit; npx vitest run src/features/workbench/`.
  - Tách `useWorkbenchKeyboard.ts` (toàn bộ listener phím tắt an toàn IME) → chạy `npx tsc --noEmit; npx vitest run src/features/workbench/`.

- [ ] **Step 3: Kiểm tra kích thước tệp & toàn bộ Vitest**
  - Run: `(Get-Content src\features\workbench\WorkbenchView.tsx).Count; npx tsc --noEmit; npm test -- --run`
  - Expected: Số dòng `WorkbenchView.tsx` `< 1100`, `tsc` exit `0`, toàn bộ Vitest PASS `100%`.

- [ ] **Step 4: Commit**
  - Run: `git add src/features/workbench; git commit -m "refactor(workbench): extract helpers, panels, split right pane, and IME-safe keyboard hook"`

---

### Task 6: Refactor có Kiểm soát `PdfReaderPane.tsx` (`> 3.000` dòng → `< 1.100` dòng)

**Files:**
- Create: `src/features/library/PdfReaderToolbar.tsx`
- Create: `src/features/library/PdfSearchBar.tsx`
- Create: `src/features/library/PdfAnnotationSidebar.tsx`
- Create: `src/features/library/PdfQuickHighlightPill.tsx`
- Create: `src/features/library/usePdfReaderShortcuts.ts`
- Modify: `src/features/library/PdfReaderPane.tsx`
- Test: `src/features/library/PdfReaderPane.test.tsx`

**Interfaces:**
- Consumes: `PdfPageCanvas`, `pdfHistory.ts`, `selectionRects.ts`, `textLayerLines.ts`, `InlineClozeDrawer`, `ashApi`
- Produces:
  - Giữ nguyên `100%` public export `PdfReaderPane`, props và mọi `data-testid` / `aria-label`.
  - `usePdfReaderShortcuts(options)`: hook phím tắt `Ctrl+Z`, `Ctrl+Y`/`Ctrl+Shift+Z`, `Ctrl+F`, zoom, điều hướng trang an toàn IME (`isComposing` + input focus).

- [ ] **Step 1: Chốt test IME cho phím tắt PDF trong `PdfReaderPane.test.tsx`**
  - Thêm test xác nhận khi người dùng đang gõ trong ô tìm kiếm (`Ctrl+F`) hoặc ô ghi chú highlight với `isComposing: true` / focus trong `<textarea>`, bấm `Ctrl+Z`, mũi tên trái/phải hay `Escape` không kích hoạt sai hành động Undo highlight toàn cục hay nhảy trang ngoài ý muốn.

- [ ] **Step 2: Tách tuần tự từng mô-đun (kiểm tra xanh sau mỗi bước tách)**
  - Tách `PdfReaderToolbar.tsx` → chạy `npx tsc --noEmit; npx vitest run src/features/library/`.
  - Tách `PdfSearchBar.tsx` → chạy `npx tsc --noEmit; npx vitest run src/features/library/`.
  - Tách `PdfAnnotationSidebar.tsx` (highlight list, ghi chú lề, term tags, bookmark) → chạy `npx tsc --noEmit; npx vitest run src/features/library/`.
  - Tách `PdfQuickHighlightPill.tsx` (pill chọn màu highlight + tạo Cloze + modal xác nhận mở link ngoài) → chạy `npx tsc --noEmit; npx vitest run src/features/library/`.
  - Tách `usePdfReaderShortcuts.ts` → chạy `npx tsc --noEmit; npx vitest run src/features/library/`.

- [ ] **Step 3: Kiểm tra kích thước tệp & toàn bộ Vitest**
  - Run: `(Get-Content src\features\library\PdfReaderPane.tsx).Count; npx tsc --noEmit; npm test -- --run`
  - Expected: Số dòng `PdfReaderPane.tsx` `< 1100`, `tsc` exit `0`, toàn bộ Vitest PASS `100%`.

- [ ] **Step 4: Commit**
  - Run: `git add src/features/library; git commit -m "refactor(library): extract PDF toolbar, search bar, annotation sidebar, highlight pill, and shortcuts hook"`

---

### Task 7: Windows Portable Packager Script & Cập nhật Hướng dẫn OAuth/Keystore

**Files:**
- Create: `scripts/package-windows-portable.ps1`
- Modify: `docs/guides/google-drive-oauth-setup.md`

**Interfaces:**
- Consumes: `target\release\ash-app.exe`, `target\release\pdfium.dll`, `src-tauri\vendor\pdfium\win-x64\pdfium.dll`, cơ chế `ash-project-root.txt` của `src-tauri/src/lib.rs:101-110`
- Produces:
  - `scripts/package-windows-portable.ps1` hỗ trợ tham số:
    - `-OutputDir` (mặc định `dist-portable\AnesthesiaStudyHub`)
    - `-ProjectRoot` (mặc định chính repo root `d:\Dev\anesthesia-study-hub-rs`)
    - `-Build` (`[switch]`, chạy `npm run tauri -- build --no-bundle` trước khi đóng gói)
    - `-CreateDesktopShortcut` (`[switch]`)
    - `-CreateStartMenuShortcut` (`[switch]`)

- [ ] **Step 1: Viết `scripts/package-windows-portable.ps1` (PowerShell 5.1 strict mode)**
  - Nếu có `-Build`, nạp `scripts/dev-env.ps1` và chạy `npm run tauri -- build --no-bundle` (kiểm `$LASTEXITCODE -eq 0`).
  - Xác minh tồn tại `target\release\ash-app.exe`, `target\release\pdfium.dll`, `src-tauri\vendor\pdfium\win-x64\pdfium.dll`.
  - Tính SHA-256 của `target\release\pdfium.dll` và đối chiếu với bản vendor; nếu lệch thì `throw` ngay lập tức.
  - Tạo `-OutputDir`, sao chép `ash-app.exe` và `pdfium.dll`, ghi `ash-project-root.txt` bằng `[System.IO.File]::WriteAllText($path, $resolvedRoot, [System.Text.UTF8Encoding]::new($false))` (**UTF-8 không BOM**).
  - Nếu truyền `-CreateDesktopShortcut` hoặc `-CreateStartMenuShortcut`, tạo tệp `.lnk` qua COM `WScript.Shell` (`TargetPath = ash-app.exe`, `WorkingDirectory = OutputDir`, `IconLocation = "$exePath,0"`).
  - In báo cáo gọn: `PORTABLE_DIR`, `PROJECT_ROOT`, `TOTAL_BYTES`, `OAUTH_ENV_LOCAL_PRESENT=(True|False)` (tuyệt đối không đọc hay in nội dung `.env.local`).

- [ ] **Step 2: Cập nhật `docs/guides/google-drive-oauth-setup.md`**
  - Thêm mục hướng dẫn ngắn về `src-tauri/gen/android/keystore.properties` tùy chọn cho khóa ký phát hành cố định (kèm mẫu khóa `storeFile`/`storePassword`/`keyAlias`/`keyPassword`, cảnh báo không commit vào Git và giữ dự phòng keystore để không mất dữ liệu nâng cấp APK).
  - Ghi rõ hạn mức đồng bộ sách Drive đã nâng lên `2 GiB` streaming và hướng dẫn luồng nhanh đưa 6 cuốn sách sang Android (Multi-PDF SAF + 1 chạm đồng bộ để hồi phục metadata/highlight mà không ghi đè Windows).

- [ ] **Step 3: Kiểm thử script Portable (cả tình huống thành công lẫn kiểm tra không BOM & lỗi SHA-256)**
  - Run: kiểm tra cú pháp PowerShell `[System.Management.Automation.Language.Parser]::ParseFile(...)` và chạy thử `.\scripts\package-windows-portable.ps1 -OutputDir data\tmp\portable_smoke` (sau khi có bản build release ở Task 8 hoặc bản release hiện có), xác nhận `ash-project-root.txt` không có 3 byte BOM (`EF BB BF`) và dọn thư mục smoke `data\tmp\portable_smoke`.

- [ ] **Step 4: Commit**
  - Run: `git add scripts/package-windows-portable.ps1 docs/guides/google-drive-oauth-setup.md; git commit -m "feat(release): add Windows portable packager script and update Android OAuth/keystore guide"`

---

### Task 8: Cổng Nghiệm thu 2 Nền tảng `v1.0.x`, Checkpoint OAuth Thực chiến & Báo cáo Gate

**Files:**
- Create: `docs/benchmarks/v1.0.x-hardening-gate-report.md`
- Optional Modify: `src-tauri/tauri.conf.json` & `src-tauri/Cargo.toml` (nếu bump version lên `1.0.1`)

**Interfaces:**
- Consumes: Toàn bộ kết quả Task 1–7, `scripts/verify-slice4-release.ps1`, `scripts/package-windows-portable.ps1`
- Produces: Bản phát hành Windows Portable + APK Android `arm64-v8a` & `x86_64` đã kiểm chứng và báo cáo `docs/benchmarks/v1.0.x-hardening-gate-report.md`.

- [ ] **Step 1: Chạy toàn bộ kiểm thử tự động & kiểm tĩnh offline**
  - Run: `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon`, `npx tsc --noEmit`, `npm test -- --run`, `npm run build`.
  - Expected: `100%` PASS, `0` warnings.

- [ ] **Step 2: Checkpoint PO — Cấu hình Google Drive OAuth thật (`.env.local`) & SHA-1 Keystore Android**
  - Dừng ngắn hỏi PO xác nhận đã điền `.env.local` (Desktop OAuth Client ID/Secret) và gắn SHA-1 của keystore ký APK (`debug.keystore` hoặc `keystore.properties`) lên Google Cloud Console theo `docs/guides/google-drive-oauth-setup.md` hay muốn build kiểm chứng offline trước rồi gắn `.env.local` ngay sau đó.
  - Tuyệt đối không in hay lưu giá trị bí mật vào log/báo cáo.

- [ ] **Step 3: Biên dịch Release Windows x64 + Android (`arm64-v8a`, `x86_64`) & Chạy `verify-slice4-release.ps1`**
  - Biên dịch Windows Release: `npm run tauri -- build --no-bundle`.
  - Biên dịch Android native libraries (`aarch64-linux-android`, `x86_64-linux-android`), đồng bộ `libash_app.so` + `libpdfium.so` vào `jniLibs`, chạy `.\gradlew.bat :app:assembleArm64Release :app:assembleX86_64Release -x rustBuildArm64Release -x rustBuildX86_64Release --no-daemon`.
  - Chạy `$env:CI = '1'; .\scripts\verify-slice4-release.ps1`.
  - Expected: `WIN_BYTES <= 23068672`, `APK_ARM64_BYTES <= 25165824`, `ELF_16KB_PASS=True`, `MANIFEST_HARDENING_PASS=True`, `DIST_OFFLINE_PASS=True`, `SLICE4_VERIFY_PASS=True`, `0` quyền cấm từ `aapt2 dump permissions`.

- [ ] **Step 4: Chạy Windows Portable Smoke & Android AVD API 35 Live QA**
  - Chạy `.\scripts\package-windows-portable.ps1` (tạo bản dùng hằng ngày tại `dist-portable\AnesthesiaStudyHub` và shortcut nếu PO muốn), khởi chạy độc lập `ash-app.exe`, xác nhận `RESPONDING=True`, đọc đúng `data/db/anesthesia.sqlite` + 6 sách PDF, single-instance guard chặn cửa sổ thứ 2, `WorkingSet64 < 100 MiB`.
  - Cài `app-x86_64-release.apk` lên Android AVD (`gmhs_qa_pixel`, API 35): đo cold start `< 900 ms`, `TOTAL PSS < 150,000 KB`, `0` crash (`adb logcat -d -b crash`), xác minh UIAutomator trên 4 màn hình Mobile UX mới (Bookshelf, Study Presets, Workbench, PDF Reader) và kiểm thử nút mở link ngoài PDF + Multi-SAF.
  - Nếu PO hoàn tất Checkpoint OAuth ở Step 2: kiểm thử thực chiến đồng bộ Google Drive 2 chiều Win ↔ Android (tải/nhập cuốn `649,27 MB`, xác nhận giữ nguyên metadata 6 sách + highlight).

- [ ] **Step 5: Ghi báo cáo nghiệm thu & Commit**
  - Ghi đầy đủ số liệu đo thực tế, SHA-256 nhị phân, kích thước tệp sau refactor (`WorkbenchView.tsx`, `PdfReaderPane.tsx`) và kết quả Live QA vào `docs/benchmarks/v1.0.x-hardening-gate-report.md`.
  - Run: `git add docs/benchmarks/v1.0.x-hardening-gate-report.md; git commit -m "docs(release): add v1.0.x Phase 1 hardening dual-platform gate report"`
