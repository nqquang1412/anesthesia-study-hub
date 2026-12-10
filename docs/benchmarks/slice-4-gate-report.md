# Báo cáo Nghiệm thu Cổng Slice 4 (Analytics Dashboard, 2-Layer Sync, Daily Auto-Backup & Release Verification)

> **Ngày đo đạc:** `2026-12-10`
> **Nhánh & Commit đã kiểm chứng:** `feat/slice-4-dashboard-sync-release` · `0ee26a2` (`fix(android): use ash_core::db::Connection and tuple params in sync commands`, tiếp nối chuỗi `347cb88`, `18bb0d4`, `c57e46a`, `ffb642d`, `d57790c`, `221a286`, `f7e47d7`, `df9764c`)
> **Môi trường phát triển đã xác minh:** `rustc 1.100.1 (20ddd0171 2026-11-25)`, `cargo 1.100.1 (3acc79c0c 2026-11-05)`, `Node v24.22.1`, `TypeScript 5.9.3`, `Vitest v5.1.2`, `Vite v8.4.2`, `Android SDK 36`, `Android NDK 28.2.13676358`, `Gradle 9.9.2`, `PDFium` (`win-x64/pdfium.dll`, `android-arm64/libpdfium.so`, `android-x64/libpdfium.so`), `SQLite Schema v1` (`user_version = 1`, `33` bảng `STRICT`).

---

## 1. Bảng Tổng hợp Tiêu chí Cổng Slice 4

| Tiêu chí cổng (`Gate`) | Ngưỡng yêu cầu | Kết quả đo thực tế (`0ee26a2`) | Trạng thái |
|---|---|---|---|
| **Dung lượng Windows Release** (`ash-app.exe` + `pdfium.dll`) | `<= 23,068,672` B (`22 MiB`) | `19,867,648` B (`12,000,256` + `7,867,392`, `18.95 MiB`) | **PASS** |
| **Dung lượng Android `arm64-v8a` Release APK** | `<= 25,165,824` B (`24 MiB`) | `21,869,543` B (`20.86 MiB`, gồm `libash_app.so` `13,225,040` B + `libpdfium.so` `6,778,920` B) | **PASS** |
| **Căn chỉnh ELF `16 KiB` (`arm64-v8a`)** | `100%` segment `LOAD >= 0x4000` | `libash_app.so` (`4` `LOAD`), `libpdfium.so` (`3` `LOAD`) đều `>= 0x4000` (`ELF_16KB_PASS=True`) | **PASS** |
| **Android Manifest Hardening & Play Services Permissions** | `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền Camera/Storage cấm | `MANIFEST_HARDENING_PASS=True`; `aapt2 dump permissions` chỉ có `INTERNET`, `ACCESS_NETWORK_STATE`, `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` (`0` quyền cấm dù đã tích hợp `play-services-auth:21.3.0`) | **PASS** |
| **Kiểm thử tự động & Đóng gói offline (`verify-slice4-release.ps1`)** | `0` lỗi test/clippy/tsc, `0` URL/CDN ngoài ngoài allowlist | `143` Rust (`38` + `85` + `9` + `11`) + `7` Kotlin JUnit + `79` Vitest (`14` tệp) PASS; `clippy` `0` warning; `tsc --noEmit` exit `0`; `dist/` `13` tệp (`1,588,477` B, `8` `.woff2`, `0` CDN) | **PASS** |
| **Benchmark `--release` Analytics, Daily Backup, FSRS-5 & Sync** | Toàn bộ integration suite `--release` PASS sạch | `analytics_dashboard_tests` (`2`, `0.08 s`), `backup_restore_tests` (`8`, `0.97 s`), `srs_fsrs5_tests` (`6`, `0.08 s`), `google_drive_mock_tests` (`5`, `0.10 s`), `sync_merge_and_zip_tests` (`6`, `0.20 s`) | **PASS** |
| **Windows x64 Release Smoke (`target\release\ash-app.exe`)** | Khởi chạy sạch với dữ liệu tách biệt & tạo auto-backup hằng ngày | `PID 23584` `RESPONDING=True`, `WorkingSet64 = 46,665,728` B (`44.50 MiB`), `PrivateMemorySize64 = 11,771,904` B (`11.23 MiB`); tự khởi tạo `data/db/anesthesia.sqlite` và `data/backups/ash_backup_auto_20261210T092946_275Z.zip` (`17,767` B) | **PASS** |
| **Android AVD `gmhs_qa_pixel` (`x86_64`, API 35)** | Khởi động lạnh ổn, `TOTAL PSS < 150,000 KB`, `0` crash, Dashboard mặc định + 4 trụ cột + `SyncAndBackupPanel` | `TotalTime: 482 ms` (`WaitTime: 485 ms`), `TOTAL PSS = 90,778 KB` (Home) / `95,274 KB` (Settings), `0` crash (`CRASH_LEN=0`, `FATAL_OR_PANIC_LINES=0`); UIAutomator xác nhận `Tổng quan`, 4 nút pill + icon `Cài đặt`, và `SyncAndBackupPanel` kèm `ash_backup_auto_20261210T093103_138Z.zip` (`50.7 KiB`) | **PASS** |

---

## 2. Kết quả Kiểm thử Tự động & Kiểm tĩnh ([scripts/verify-slice4-release.ps1](../../scripts/verify-slice4-release.ps1))

Toàn bộ lệnh dưới đây được thực thi thông qua `$env:CI = '1'; .\scripts\verify-slice4-release.ps1` ở commit `0ee26a2` (Windows x64 & Android APK Release đều đã biên dịch lại ở đúng commit `0ee26a2`):

| Bộ kiểm thử / Công cụ | Lệnh thực thi | Kết quả quan sát trên `0ee26a2` |
|---|---|---|
| `ash-app` (`protocols`, `commands::*`, `win_dialog`, `desktop_root_tests`) | `cargo test --workspace` | `38 passed; 0 failed` (`0.64s`) |
| `ash-core` (`lib` + 13 integration suites) | `cargo test --workspace` | `85 passed; 0 failed`: `21` unit (`0.06s`) + `2` `analytics_dashboard_tests` (`0.30s`) + `8` `backup_restore_tests` (`2.53s`) + `4` `db_schema_and_fts_tests` (`0.04s`) + `4` `flashcards_store_tests` (`0.44s`) + `5` `gmhs_importer_tests` (`1.00s`) + `3` `gmhs_zip_validation_tests` (`0.33s`) + `7` `knowledge_index_tests` (`0.03s`) + `5` `library_store_tests` (`0.11s`) + `11` `pdf_engine_tests` (`1.12s`) + `2` `qbank_preview_tests` (`0.16s`) + `4` `qbank_session_tests` (`0.29s`) + `6` `srs_fsrs5_tests` (`0.19s`) + `3` `svg_renderer_tests` (`4.60s`) |
| `ash-storage` (`secrets_and_atomic_tests`, `storage_guard_tests`) | `cargo test --workspace` | `9 passed; 0 failed` (`4` `0.02s` + `5` `0.00s`) |
| `ash-sync` (`google_drive_mock_tests`, `sync_merge_and_zip_tests`) | `cargo test --workspace` | `11 passed; 0 failed` (`5` `0.14s` + `6` `0.49s`) |
| `ash-android-bridge` (Kotlin JVM JUnit) | `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` | `7 tests, 0 skipped, 0 failures, 0 errors` (`0.029s`, `AshAndroidBridgeUnitTest`, gồm `googleAuthValidators_enforces_strict_google_hosts_methods_and_internal_paths`) |
| Frontend (`Vitest v5.1.2`) | `npm test -- --run` (tạm gỡ `Env:CI`) | `14` tệp, `79 passed (79)` (`2.74s`): `keyboard.test.ts` (`8`), `useFocusStopwatch.test.ts` (`2`), `TermHighlightedText.test.tsx` (`2`), `ClinicalText.test.tsx` (`2`), `InlineClozeDrawer.test.tsx` (`1`), `DashboardView.test.tsx` (`2`), `SyncAndBackupPanel.test.tsx` (`3`), `AppShellAndPalette.test.tsx` (`9`), `PdfReaderPane.test.tsx` (`16`), `WorkbenchView.test.tsx` (`11`), `protocol.test.ts` (`4`), `cloze.test.ts` (`5`), `selectionRects.test.ts` (`2`), `FlashcardsAndSwipeStack.test.tsx` (`12`) |
| Rust Linter | `cargo clippy --workspace --all-targets -- -D warnings` | `0` warnings (`2.05s`), exit `0` |
| TypeScript | `npx tsc --noEmit` | Exit `0` |
| Production Web Bundle & Offline Audit | `npm run build` & `Assert-DistOfflineOnly` | `2241` modules (`350ms`), `DIST_OFFLINE_PASS=True files=13 woff2=8 totalBytes=1588477` (gồm 2 ảnh hero offline `anesthesia_hero_light` `423.85 kB` & `anesthesia_hero_dark` `443.59 kB`, `0` CDN ngoài) |
| Benchmark `--release` `ash-core` & `ash-sync` | `cargo test --release -p ash-core ...` & `-p ash-sync ...` | `analytics_dashboard_tests` (`2`, `0.08s`), `backup_restore_tests` (`8`, `0.97s`), `srs_fsrs5_tests` (`6`, `0.08s`), `google_drive_mock_tests` (`5`, `0.10s`), `sync_merge_and_zip_tests` (`6`, `0.20s`) |

---

## 3. Kết quả Đóng gói Release & Xác minh Nhị phân (`0ee26a2`)

Output trực tiếp từ `$env:CI = '1'; .\scripts\verify-slice4-release.ps1`:

```text
DIST_OFFLINE_PASS=True files=13 woff2=8 totalBytes=1588477
ELF_OK lib/arm64-v8a/libash_app.so loads=4 align>=0x4000
ELF_OK lib/arm64-v8a/libpdfium.so loads=3 align>=0x4000
WIN_EXE_BYTES=12000256
WIN_PDFIUM_BYTES=7867392
WIN_BYTES=19867648 (limit=23068672)
APK_ARM64_PATH=D:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
APK_ARM64_BYTES=21869543 (limit=25165824)
ELF_16KB_PASS=True
MANIFEST_HARDENING_PASS=True
SLICE4_VERIFY_PASS=True
```

- **Windows x64 Release (`npm run tauri -- build --no-bundle`):**
  - `ash-app.exe`: **`12,000,256`** B (`sha256: ADC3FF0710EBD877D63D021FDCC8498B43EBD61FE4AF8C2251C4926B8375F13B`)
  - `pdfium.dll`: **`7,867,392`** B (`sha256: C77F05E64E9F096BF2F1259CB0223510463C895232E4AA4ECA210A4F5C972341`, khớp `src-tauri/vendor/pdfium/win-x64/pdfium.dll`)
  - Tổng hợp: **`19,867,648`** B (`18.95 MiB`, đạt ngưỡng `<= 23,068,672` B = `22 MiB`).
- **Android Release APKs (`arm64-v8a` & `x86_64` sau đồng bộ `.so` thật vào `jniLibs` và `.\gradlew.bat :app:assembleArm64Release :app:assembleX86_64Release -x rustBuildArm64Release -x rustBuildX86_64Release --no-daemon`):**
  - `app-arm64-release.apk`: **`21,869,543`** B (`20.86 MiB`, đạt ngưỡng `<= 25,165,824` B = `24 MiB`, `sha256: 224FBD769B34F4F81F7D3DE4DD8227EFB29060ACBB5C506A8C0F58E88D4580C7`):
    - `lib/arm64-v8a/libash_app.so`: `13,225,040` B (`sha256: 8ED7BFDD47B9117DB165963662264BEE740F2D426423A6C02E16D7A61ABDCFA3`)
    - `lib/arm64-v8a/libpdfium.so`: `6,778,920` B (`sha256: B3F33D0B952BD6B666885A8F8E600BD8FDB58E9A4CF67D2E335ECB8FD20CF6FF`)
  - `app-x86_64-release.apk`: **`23,570,665`** B (`22.48 MiB`, `sha256: 03DCD8FA1175DFE869E34EB481A610915F1DB4B53720311CA8F3E9E5F66EA13B`):
    - `lib/x86_64/libash_app.so`: `14,592,792` B (`sha256: 570C1EBA040326C676758F086F47AC72910E0B82F106A0994AEA416043216FCC`)
    - `lib/x86_64/libpdfium.so`: `7,120,176` B (`sha256: 3D5D6CA3DD658EC50B23DC0BD5C775CF1E2E80A8AFE07D9EE8137150BFBE71E4`)
- **Kiểm tra quyền Manifest APK qua `aapt2 dump permissions`:** Chỉ khai báo `android.permission.INTERNET`, `android.permission.ACCESS_NETWORK_STATE` và `app.anesthesiastudyhub.rs.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`; không phát sinh thêm quyền nguy hiểm nào từ `com.google.android.gms:play-services-auth:21.3.0`.

---

## 4. Kết quả Kiểm chứng Thực địa (Live E2E QA)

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

- **OAuth Google Drive thực tế:** Bản phát hành kiểm nghiệm được biên dịch không nhúng thông số bí mật riêng trong `.env.local`; luồng OAuth PKCE Desktop (`WinHTTP` + `127.0.0.1:0` + `DPAPI`), xử lý lỗi HTTP 401 `authRequired`, khóa an toàn `pausedAfterRestore`, hợp nhất 2 thiết bị và tải/kiểm tra SHA-256 thư mục Drive `books/` được kiểm chứng tự động qua `google_drive_mock_tests` (`5 passed`) cùng JUnit `googleAuthValidators_enforces_strict_google_hosts_methods_and_internal_paths`. Để kích hoạt đồng bộ Google Drive trực tiếp với tài khoản cá nhân, cấu hình `.env.local` và Google Cloud Console theo [hướng dẫn OAuth](../guides/google-drive-oauth-setup.md).
- **Trạng thái Cổng Slice 4:** **PASS toàn diện** trên Windows x64 Release và Android `arm64-v8a` / `x86_64`, sạch cảnh báo tĩnh và sẵn sàng hoàn tất nhánh `feat/slice-4-dashboard-sync-release`.
