# Slice 4: Dashboard Phân tích Tổng quát, Đồng bộ Drive/ZIP, Backup Tự động 7 Bản & Đóng gói Hoàn chỉnh

> **Trạng thái:** Đang triển khai trên nhánh `feat/slice-4-dashboard-sync-release`
> **Đặc tả thiết kế:** [docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md](../specs/2026-12-09-anesthesia-study-hub-rs-design.md)
> **Cổng nghiệm thu Slice 3 đã đạt:** [docs/benchmarks/slice-3-gate-report.md](../benchmarks/slice-3-gate-report.md)
> **Bản mẫu 4 trụ cột đã khóa:** [docs/design/ash_rs_4pillar_prototype.html](../design/ash_rs_4pillar_prototype.html)

**Goal:** Hoàn thiện Trụ cột 1 (**Dashboard Phân tích Học tập Tổng quát** với hàng đợi FSRS hôm nay, độ chính xác Tutor vs Exam trung thực, phân bố Mastery 4 trạng thái theo `active_revision_id`, ma trận năng lực theo `qbank_modules`, biểu đồ SVG 30 ngày / heatmap 12–26 tuần / dự báo 7 ngày), phân hệ **Đồng bộ cá nhân 2 lớp (`ash-sync`)** (Google Drive 1 nút thư mục thật `AnesthesiaStudyHub/` + gói ngoại tuyến `ash_sync_v1.zip`, phát lại tất định FSRS-5, đồng bộ phiên QBank đã chốt, LWW + tombstone 180 ngày cho Highlight/Bookmark/Flashcard, tải sách PDF tùy chọn), **Sao lưu tự động hằng ngày 7 bản kiểm chứng**, hướng dẫn tạo OAuth 1 lần & `.env.local`, và vượt qua kiểm thử Release hai nền tảng Windows x64 + Android.

**Tech Stack:** Rust `1.100.1` (`ash-core`, `ash-storage`, `ash-sync`, `ash-android-bridge`, `src-tauri`), `rusqlite 0.35` (`STRICT`, `WAL`, `FTS5`, `Schema v1` `33` bảng bất biến), `WinHTTP` + `ShellExecuteW` + `DPAPI` (Windows), `play-services-auth:21.3.0` + `HttpsURLConnection` + `AndroidKeyStore` + `SAF` (Android), React `19.3`, TypeScript `5.8`, Tailwind CSS `v4`, Vitest `5.1`.

---

## Quyết định Kiến trúc Slice 4 Đã Chốt

1. **Giữ nguyên 100% `anesthesia.sqlite` Schema v1 (`user_version = 1`, `33` bảng `STRICT`):** Toàn bộ phân hệ Analytics (`ash-core::analytics`), Auto-Backup và Sync (`ash-sync`) chạy trực tiếp trên Schema v1 (`sync_device_state`, `sync_outbox`, `sync_applied_events`, `sync_tombstones`, `srs_cards`, `srs_review_logs`, `study_sessions`, `answer_attempts`, `qbank_modules`, `library_books`, `reading_positions`, `library_highlights`, `library_bookmarks`, `flashcard_decks`, `flashcards`, `flashcard_media_blobs`).
2. **HTTPS nền tảng thuần sau `pub trait SyncHttpClient`:** Dùng `WinHTTP` (`windows-sys`) trên Windows và `HttpsURLConnection` + `AshGoogleAuthPlugin` (`com.google.android.gms:play-services-auth:21.3.0`) trên Android để giữ dung lượng Windows Release `<= 22 MiB` và Android `arm64-v8a` APK `<= 24 MiB` không vướng cross-compile `ring`/`aws-lc-sys`.
3. **Nạp OAuth build-time từ `.env.local` (gitignored):** `src-tauri/build.rs` đọc `ASH_GOOGLE_DESKTOP_CLIENT_ID`, `ASH_GOOGLE_DESKTOP_CLIENT_SECRET`, `ASH_GOOGLE_DRIVE_FOLDER_NAME` lúc biên dịch; giao diện tuyệt đối không chứa ô nhập Client ID/Secret.
4. **Mastery Policy v1 & Điều hướng 4 Trụ cột hoàn chỉnh:** `mastered` (`2` lần đúng liên tiếp gần nhất trên `active_revision_id`), `learning` (`>= 1` lần trên `active_revision_id`, gần nhất đúng nhưng chưa đủ 2), `needsReview` (gần nhất sai hoặc bỏ trống trên `active_revision_id`), `unseen` (`0` lần trên `active_revision_id`). `Tổng quan` (`dashboard`) trở thành màn mặc định trên Desktop và tab đầu tiên trong `Floating Thumb Pill` (`Tổng quan · Học · Thư viện · Thẻ`); `Cài đặt` đặt trên `mobile-topbar` (`>= 48×48dp`).

---

## Ràng buộc & Điểm Kiểm tra Trọng tâm (`Global Constraints & Review Focus`)

- Không tự chèn `sync_device_state` trong `open_database()` để bảo toàn tương thích với các test Slice 1–3 đang chèn thẳng hàng `sync_device_state(singleton_id=1)`.
- Giữ `dist/` ngoại tuyến 100% (`0` URL ngoài trong HTML/JS/CSS; mọi URL Google chỉ nằm trong Rust/Kotlin).
- Giữ `0` quyền cấm (`CAMERA`, `READ_MEDIA_*`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, `MANAGE_EXTERNAL_STORAGE`) trong APK Android sau khi gộp `play-services-auth`.
- Bảo đảm căn chỉnh ELF `16 KiB` (`0x4000`), `allowBackup="false"`, `extractNativeLibs="false"`, Windows `<= 23,068,672` B (`22 MiB`), Android `arm64-v8a` `<= 25,165,824` B (`24 MiB`).

---

## Danh sách Bước Triển khai (`Steps Checklist`)

- [x] **Step 0:** Tạo nhánh `feat/slice-4-dashboard-sync-release` và chốt kế hoạch Slice 4.
- [ ] **Step 1:** Xây dựng `ash-core::analytics`, mở rộng `ash-core::time`, `recompute_srs_card_from_logs_in_tx` và `ensure_daily_auto_backup` / `list_verified_backups` + unit/integration tests.
- [ ] **Step 2:** Thêm transactional `sync_outbox` trong `ash-core` (`qbank`, `srs`, `library`, `flashcards`) và khởi tạo crate `crates/ash-sync` (`backfill`, `merge`, `local_zip`) + integration tests.
- [ ] **Step 3:** Triển khai lớp vận chuyển Google Drive trong `crates/ash-sync` (`http`, `winhttp`, `oauth` PKCE + DPAPI, `drive`) + mock Drive v3 tests.
- [ ] **Step 4:** Mở rộng `ash-android-bridge` (`AshGoogleAuthPlugin.kt`, `GoogleAuthValidators.kt`, `exportZipToSaf`) và nối toàn bộ IPC `analytics`, `sync`, `backup` + auto-backup nền vào `src-tauri`.
- [ ] **Step 5:** Xây dựng giao diện Trụ cột 1 `DashboardView` & biểu đồ SVG thuần (`DashboardCharts`, hero assets, `tokens.css`, `tauriApi.ts`) + Vitest.
- [ ] **Step 6:** Hoàn thiện điều hướng 4 trụ cột (`AppShell`, `CommandPalette`, `WorkbenchView` preset auto-start, `App.tsx`) + cập nhật test.
- [ ] **Step 7:** Xây dựng `SyncAndBackupPanel` và tích hợp vào `SettingsView` (1 nút Google Drive, Drive Books, Local ZIP Sync, 7 bản sao lưu tự động) + Vitest.
- [ ] **Step 8:** Bổ sung `.env.example`, hướng dẫn `docs/guides/google-drive-oauth-setup.md` và script `scripts/verify-slice4-release.ps1`.
- [ ] **Step 9:** Build Release Windows + Android (`arm64-v8a`, `x86_64`), kiểm thử E2E thực địa hai nền tảng và hoàn thiện `docs/benchmarks/slice-4-gate-report.md`.
