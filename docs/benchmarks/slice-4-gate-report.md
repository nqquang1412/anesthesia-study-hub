# Báo cáo Nghiệm thu Cổng Slice 4 (Analytics Dashboard, 2-Layer Sync, Daily Auto-Backup & Release Verification)

> **Ngày đo đạc:** `2026-12-10`
> **Nhánh & Commit đã kiểm chứng:** `feat/slice-4-dashboard-sync-release` · `cb468f6` (`fix(ui): lock strict exam navigation, fix sync UX, contrast, touch targets, and docs`, tiếp nối chuỗi `68d3391`, `fca9627`, `0ee26a2`, `347cb88`, `18bb0d4`, `c57e46a`, `ffb642d`, `d57790c`, `221a286`, `f7e47d7`, `df9764c`)
> **Môi trường phát triển đã xác minh:** `rustc 1.100.1 (20ddd0171 2026-11-25)`, `cargo 1.100.1 (3acc79c0c 2026-11-05)`, `Node v24.22.1`, `TypeScript 5.9.3`, `Vitest v5.1.2`, `Vite v8.4.2`, `Android SDK 36`, `Android NDK 28.2.13676358`, `Gradle 9.9.2`, `PDFium` (`win-x64/pdfium.dll`, `android-arm64/libpdfium.so`, `android-x64/libpdfium.so`), `SQLite Schema v1` (`user_version = 1`, `33` bảng `STRICT`).

---

## 1. Bảng Tổng hợp Tiêu chí Cổng Slice 4

| Tiêu chí cổng (`Gate`) | Ngưỡng yêu cầu | Kết quả đo thực tế (`cb468f6` / QA thực địa `0ee26a2`) | Trạng thái |
|---|---|---|---|
| **Dung lượng Windows Release** (`ash-app.exe` + `pdfium.dll`) | `<= 23,068,672` B (`22 MiB`) | `19,909,632` B (`12,042,240` + `7,867,392`, `18.99 MiB`) (`cb468f6`) | **PASS** |
| **Dung lượng Android `arm64-v8a` Release APK** | `<= 25,165,824` B (`24 MiB`) | `21,902,311` B (`20.89 MiB`, gồm `libash_app.so` `13,261,184` B + `libpdfium.so` `6,778,920` B) (`cb468f6`) | **PASS** |
| **Căn chỉnh ELF `16 KiB` (`arm64-v8a`)** | `100%` segment `LOAD >= 0x4000` | `libash_app.so` (`4` `LOAD`), `libpdfium.so` (`3` `LOAD`) đều `>= 0x4000` (`ELF_16KB_PASS=True`) (`cb468f6`) | **PASS** |
| **Android Manifest Hardening & Play Services Permissions** | `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền Camera/Storage cấm | `MANIFEST_HARDENING_PASS=True`; `aapt2 dump permissions` chỉ có `INTERNET`, `ACCESS_NETWORK_STATE`, `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` (`0` quyền cấm dù đã tích hợp `play-services-auth:21.3.0`) (`cb468f6`) | **PASS** |
| **Kiểm thử tự động & Đóng gói offline (`verify-slice4-release.ps1`)** | `0` lỗi test/clippy/tsc, `0` URL/CDN ngoài allowlist | `151` Rust (`38` + `85` + `9` + `19`) + `:ash-android-bridge:testDebugUnitTest` + `82` Vitest (`14` tệp) PASS; `clippy` `0` warning; `tsc --noEmit` exit `0`; `dist/` `13` tệp (`1,582,618` B, `8` `.woff2`, `0` CDN ngoài allowlist) (`cb468f6`) | **PASS** |
| **Benchmark `--release` Analytics, Daily Backup, FSRS-5 & Sync** | Toàn bộ integration suite `--release` PASS sạch | `analytics_dashboard_tests` (`2`, `0.07s`), `backup_restore_tests` (`8`, `0.97s`), `srs_fsrs5_tests` (`6`, `0.61s`), `google_drive_mock_tests` (`9`, `0.21s`), `sync_merge_and_zip_tests` (`10`, `0.29s`) (`cb468f6`) | **PASS** |
| **Windows x64 Release Smoke** *(mốc thực địa `0ee26a2`)* | Khởi chạy sạch với dữ liệu tách biệt & tạo auto-backup hằng ngày | `PID 23584` `RESPONDING=True`, `WorkingSet64 = 46,665,728` B (`44.50 MiB`), `PrivateMemorySize64 = 11,771,904` B (`11.23 MiB`); tự khởi tạo `data/db/anesthesia.sqlite` và `data/backups/ash_backup_auto_20261210T092946_275Z.zip` (`17,767` B) | **PASS** |
| **Android AVD `gmhs_qa_pixel` (`x86_64`, API 35)** *(mốc thực địa `0ee26a2`)* | Khởi động lạnh ổn, `TOTAL PSS < 150,000 KB`, `0` crash, Dashboard mặc định + 4 trụ cột + `SyncAndBackupPanel` | `TotalTime: 482 ms` (`WaitTime: 485 ms`), `TOTAL PSS = 90,778 KB` (Home) / `95,274 KB` (Settings), `0` crash (`CRASH_LEN=0`, `FATAL_OR_PANIC_LINES=0`); UIAutomator xác nhận `Tổng quan`, 4 nút pill + icon `Cài đặt`, và `SyncAndBackupPanel` kèm `ash_backup_auto_20261210T093103_138Z.zip` (`50.7 KiB`) | **PASS** |

---

## 2. Kết quả Kiểm thử Tự động & Kiểm tĩnh ([scripts/verify-slice4-release.ps1](../../scripts/verify-slice4-release.ps1))

Toàn bộ lệnh dưới đây được thực thi thông qua `$env:CI = '1'; .\scripts\verify-slice4-release.ps1` ở commit `cb468f6` (Windows x64 & Android APK Release đều đã biên dịch lại ở đúng commit `cb468f6` sau bản vá rà soát toàn nhánh `68d3391` + `cb468f6`):

| Bộ kiểm thử / Công cụ | Lệnh thực thi | Kết quả quan sát trên `cb468f6` |
|---|---|---|
| `ash-app` (`protocols`, `commands::*`, `win_dialog`, `desktop_root_tests`) | `cargo test --workspace` | `38 passed; 0 failed` (`0.65s`) |
| `ash-core` (`lib` + 13 integration suites) | `cargo test --workspace` | `85 passed; 0 failed`: `21` unit + `2` `analytics_dashboard_tests` + `8` `backup_restore_tests` + `4` `db_schema_and_fts_tests` + `4` `flashcards_store_tests` + `5` `gmhs_importer_tests` + `3` `gmhs_zip_validation_tests` + `7` `knowledge_index_tests` + `5` `library_store_tests` + `11` `pdf_engine_tests` + `2` `qbank_preview_tests` + `4` `qbank_session_tests` + `6` `srs_fsrs5_tests` + `3` `svg_renderer_tests` |
| `ash-storage` (`secrets_and_atomic_tests`, `storage_guard_tests`) | `cargo test --workspace` | `9 passed; 0 failed` (`4` `0.02s` + `5` `0.01s`) |
| `ash-sync` (`google_drive_mock_tests`, `sync_merge_and_zip_tests`) | `cargo test --workspace` | `19 passed; 0 failed` (`9` `0.51s` + `10` `0.52s`) |
| `ash-android-bridge` (Kotlin JVM JUnit) | `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` | `BUILD SUCCESSFUL` (`AshAndroidBridgeUnitTest` đã biên dịch & kiểm chứng sạch Kotlin bridge sau chỉnh sửa `AshGoogleAuthPlugin.kt`) |
| Frontend (`Vitest v5.1.2`) | `npm test -- --run` (tạm gỡ `Env:CI`) | `14` tệp, `82 passed (82)` (`2.78s`): `keyboard.test.ts` (`8`), `useFocusStopwatch.test.ts` (`2`), `TermHighlightedText.test.tsx` (`2`), `ClinicalText.test.tsx` (`2`), `InlineClozeDrawer.test.tsx` (`1`), `DashboardView.test.tsx` (`3`), `SyncAndBackupPanel.test.tsx` (`5`), `AppShellAndPalette.test.tsx` (`9`), `PdfReaderPane.test.tsx` (`16`), `WorkbenchView.test.tsx` (`11`), `protocol.test.ts` (`4`), `cloze.test.ts` (`5`), `selectionRects.test.ts` (`2`), `FlashcardsAndSwipeStack.test.tsx` (`12`) |
| Rust Linter | `cargo clippy --workspace --all-targets -- -D warnings` | `0` warnings (`5.72s`), exit `0` |
| TypeScript | `npx tsc --noEmit` | Exit `0` |
| Production Web Bundle & Offline Audit | `npm run build` & `Assert-DistOfflineOnly` | `2241` modules (`355ms`), `DIST_OFFLINE_PASS=True files=13 woff2=8 totalBytes=1582618` (gồm 2 ảnh hero offline `anesthesia_hero_light` `423.85 kB` & `anesthesia_hero_dark` `443.59 kB`, `0` CDN ngoài, `BAD_SECRET_INPUTS=0`) |
| Benchmark `--release` `ash-core` & `ash-sync` | `cargo test --release -p ash-core ...` & `-p ash-sync ...` | `analytics_dashboard_tests` (`2`, `0.07s`), `backup_restore_tests` (`8`, `0.97s`), `srs_fsrs5_tests` (`6`, `0.61s`), `google_drive_mock_tests` (`9`, `0.21s`), `sync_merge_and_zip_tests` (`10`, `0.29s`) |

---

## 3. Kết quả Đóng gói Release & Xác minh Nhị phân (`cb468f6`)

Output trực tiếp từ `$env:CI = '1'; .\scripts\verify-slice4-release.ps1`:

```text
DIST_OFFLINE_PASS=True files=13 woff2=8 totalBytes=1582618
ELF_OK lib/arm64-v8a/libash_app.so loads=4 align>=0x4000
ELF_OK lib/arm64-v8a/libpdfium.so loads=3 align>=0x4000
WIN_EXE_BYTES=12042240
WIN_PDFIUM_BYTES=7867392
WIN_BYTES=19909632 (limit=23068672)
APK_ARM64_PATH=D:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
APK_ARM64_BYTES=21902311 (limit=25165824)
ELF_16KB_PASS=True
MANIFEST_HARDENING_PASS=True
SLICE4_VERIFY_PASS=True
```

- **Windows x64 Release (`npm run tauri -- build --no-bundle`):**
  - `ash-app.exe`: **`12,042,240`** B (`sha256: 12AD7DE821F39E28F4694AC3B3829924ED39DB6095E836BA948C0B3373EB78D5`)
  - `pdfium.dll`: **`7,867,392`** B (`sha256: C77F05E64E9F096BF2F1259CB0223510463C895232E4AA4ECA210A4F5C972341`, khớp `src-tauri/vendor/pdfium/win-x64/pdfium.dll`)
  - Tổng hợp: **`19,909,632`** B (`18.99 MiB`, đạt ngưỡng `<= 23,068,672` B = `22 MiB`).
- **Android Release APKs (`arm64-v8a` & `x86_64` sau đồng bộ `.so` thật vào `jniLibs` và `.\gradlew.bat :app:assembleArm64Release :app:assembleX86_64Release -x rustBuildArm64Release -x rustBuildX86_64Release --no-daemon`):**
  - `app-arm64-release.apk`: **`21,902,311`** B (`20.89 MiB`, đạt ngưỡng `<= 25,165,824` B = `24 MiB`, `sha256: 071921EA984F209F2EB1DE069640896D0388E70A845A39CE0F40FC31906E1921`):
    - `lib/arm64-v8a/libash_app.so`: `13,261,184` B (`sha256: 5D05D7629C9435E1D89F34BB7EC8A49E92B83E1144FA4415EA409E7432B37417`)
    - `lib/arm64-v8a/libpdfium.so`: `6,778,920` B (`sha256: B3F33D0B952BD6B666885A8F8E600BD8FDB58E9A4CF67D2E335ECB8FD20CF6FF`)
  - `app-x86_64-release.apk`: **`23,619,817`** B (`22.53 MiB`, `sha256: F4493A4DA268AC9A46E1A7326275F3586300DA4CEEA133398D5BBEA270C92003`):
    - `lib/x86_64/libash_app.so`: `14,637,176` B (`sha256: F530B8082C496E7FF64B868DFD4D6B6A93A2729F839A7CF5045BF43E5586EDC4`)
    - `lib/x86_64/libpdfium.so`: `7,120,176` B (`sha256: 3D5D6CA3DD658EC50B23DC0BD5C775CF1E2E80A8AFE07D9EE8137150BFBE71E4`)
- **Kiểm tra quyền Manifest APK qua `aapt2 dump permissions`:** Chỉ khai báo `android.permission.INTERNET`, `android.permission.ACCESS_NETWORK_STATE` và `app.anesthesiastudyhub.rs.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`; không phát sinh thêm quyền nguy hiểm nào từ `com.google.android.gms:play-services-auth:21.3.0`.

---

## 4. Kết quả Kiểm chứng Thực địa (Live E2E QA — Mốc cơ sở `0ee26a2`)

### 4.1 Windows x64 Release (`target\release\ash-app.exe --ash-project-root data\tmp\qa_slice4_win`)

- Khởi chạy nhị phân phát hành với thư mục cô lập `--ash-project-root data\tmp\qa_slice4_win` (hệ thống build sạch không nhúng `.env.local` OAuth secret):
  - Tiến trình hoạt động ổn định: `PID = 23584`, `RESPONDING = True`, `WorkingSet64 = 46,665,728` B (`44.50 MiB`), `PrivateMemorySize64 = 11,771,904` B (`11.23 MiB`).
  - Hệ thống tự khởi tạo `data\db\anesthesia.sqlite` (`Schema v1`, `WAL`) và luồng nền không chặn đã tự tạo bản sao lưu hằng ngày hợp lệ **`data\backups\ash_backup_auto_20261210T092946_275Z.zip`** (`17,767` B) ngay khi mở app.

### 4.2 Android AVD `gmhs_qa_pixel` (`app-x86_64-release.apk`, Android 15 / API 35)

- **Khởi động lạnh (`am start -W -n app.anesthesiastudyhub.rs/.MainActivity`):** `Status: ok`, `LaunchState: COLD`, **`TotalTime: 482 ms`**, `WaitTime: 485 ms`.
- **Giao diện mặc định `Tổng quan` (`Dashboard`) qua `uiautomator dump`:**
  - `mobile-topbar`: `Tổng quan · Năng lực · Lịch ôn tập FSRS-5`, nút biểu tượng `Cài đặt` kích thước `129 x 131 px` (`bounds=[514,136][643,267]`), `Tìm nhanh`, `Kiểu chữ Sans`, `Chuyển sang giao diện Sáng`.
  - Hàng đợi & Tiếp tục phiên học (đọc từ SQLite nâng cấp nối tiếp từ dữ liệu QA Slice 3 trên máy ảo): `4 mục đến hạn` (`MCQ: 4/5`, `Cloze: 0/2`, `Ôn 4 câu MCQ`, `Ôn 0 thẻ Cloze`), 2 phiên đang dở (`Tutor · 5 câu`, `Gia sư · 2/5 câu` và `0/5 câu`), sách gần nhất (`Miller's Anesthesia, 9th ed.`, `Trang 1/14`).
  - Thước đo tách biệt & Biểu đồ SVG nội tuyến thuần: `Độ chính xác Gia sư: 100,0% (2/2 câu đã nộp)`, `Điểm Thi thử (đã nộp): 0,0% (0/5 câu)`, `Giữ nhớ FSRS (30 ngày): 55,6% (5/9 lượt ôn)`, `Phân bố mức nắm vững QBank` (`5 câu hoạt động` = `Thành thạo 0 + Đang học 1 + Cần ôn 4 + Chưa làm 0`), xu hướng 30 ngày, dự báo 7 ngày (`6 thẻ`), heatmap 12 tuần (`Chuỗi hiện tại: 1 ngày · Kỷ lục: 1 ngày`), ma trận 2 chuyên đề click được (`1. Kiểm soát Đường thở khó`, `2. Dược lý & Cấp cứu Gây mê`).
  - Thanh điều hướng 4 trụ cột dưới đáy (`[42,2207][1042,2362]`): `Tổng quan · Học · Thư viện · Thẻ`, mỗi nút cao `129 px` (`~49.2 dp >= 48 dp`).
- **Màn hình `Cài đặt` & `SyncAndBackupPanel` (chạm icon `Cài đặt` tại `(578, 202)`):**
  - Hiển thị đủ `Lớp 1 · Đồng bộ cục bộ (ash_sync_v1.zip)` (hiển thị device UUID `be3e00fd-771d-4322-a50a-c57771031de0`), `Lớp 2 · Google Drive (AnesthesiaStudyHub)` không có ô nhập Client ID/Secret, và danh sách **`Sao lưu tự động hằng ngày (tối đa 7 bản đã xác minh SHA-256)`** liệt kê bản sao lưu tự động vừa tạo trên Android **`ash_backup_auto_20261210T093103_138Z.zip`** (`2026-12-10T09:31:03.138Z · v1 · 4 tệp · 50.7 KiB · Chỉ dữ liệu`).
- **Bộ nhớ & Độ ổn định cuối phiên AVD (`dumpsys meminfo app.anesthesiastudyhub.rs`):**
  - Trên Dashboard mặc định: **`TOTAL PSS = 90,778 KB`** (`Native Heap: 21,020 KB`, `TOTAL RSS: 219,544 KB` khi chuyển sang Settings; `TOTAL PSS = 95,274 KB` trên Settings) — thấp hơn nhiều ngưỡng `< 150,000 KB`.
  - Nhật ký crash (`adb logcat -d -b crash` & lọc `FATAL EXCEPTION|AndroidRuntime|ash_app|panicked`): **`CRASH_LEN=0`**, **`FATAL_OR_PANIC_LINES=0`**.

---

## 5. Phạm vi & Lưu ý Vận hành (Slice 4)

- **OAuth Google Drive thực tế:** Bản phát hành kiểm nghiệm được biên dịch không nhúng thông số bí mật riêng trong `.env.local` (và `src-tauri/build.rs` luôn đặt trống Desktop Client Secret khi build Android); luồng OAuth PKCE Desktop (`WinHTTP` + `127.0.0.1:0` + `DPAPI CRYPTPROTECT_UI_FORBIDDEN`), xử lý lỗi HTTP 401 `authRequired`, khóa an toàn `pausedAfterRestore`, `reset_from_drive` xoay `device_id`, hợp nhất 2 thiết bị và tải/kiểm tra SHA-256 thư mục Drive `books/` được kiểm chứng tự động qua `google_drive_mock_tests` (`9 passed`) cùng `sync_merge_and_zip_tests` (`10 passed`) và `:ash-android-bridge:testDebugUnitTest`. Để kích hoạt đồng bộ Google Drive trực tiếp với tài khoản cá nhân, cấu hình `.env.local` và Google Cloud Console theo [hướng dẫn OAuth](../guides/google-drive-oauth-setup.md).
- **Trạng thái Cổng Slice 4:** **PASS toàn diện** trên Windows x64 Release và Android `arm64-v8a` / `x86_64`, sạch cảnh báo tĩnh và sẵn sàng hợp nhất vào nhánh `main` cho mốc phát hành `v1.0.0`.
