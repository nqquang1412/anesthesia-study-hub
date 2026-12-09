# Báo cáo Nghiệm thu Cổng Slice 1 (Dual-Platform Gate Verification)

> **Ngày đo đạc:** `2026-12-09`
> **Commit cơ sở trước báo cáo:** `181d9c9` (và đợt sửa cuối trên nhánh `feat/slice-1-sqlite-gmhs-resvg`)
> **Môi trường phát triển đã xác minh:** `rustc 1.100.1`, `cargo 1.100.1`, `Node v24.22.1`, `Android NDK 28.2.13676358`, `PDFium chromium/8193` (non-V8), `rusqlite 0.35.0` (`SQLite` + `FTS5`), `resvg 0.50.0` + font `Arimo` nhúng nội tuyến.

---

## 1. Bảng Tổng hợp Tiêu chí Cổng Slice 1

| Tiêu chí cổng (`Gate`) | Ngưỡng yêu cầu | Kết quả đo thực tế | Trạng thái |
|---|---|---|---|
| **Dung lượng Windows Release** (`.exe` + `pdfium.dll`) | `<= 23,068,672` B (`22 MiB`) | `16,788,480` B (`8,921,088` + `7,867,392`, `16.01 MiB`) | **PASS** |
| **Dung lượng Android `arm64-v8a` Release APK** | `<= 25,165,824` B (`24 MiB`) | `18,450,411` B (`17.60 MiB`, gồm `libash_app.so` `10,031,064` B + `libpdfium.so` `6,778,920` B) | **PASS** |
| **Căn chỉnh ELF `16 KiB` (`arm64-v8a`)** | `100%` segment `LOAD` `>= 0x4000` | `libash_app.so` (4 `LOAD`), `libpdfium.so` (3 `LOAD`) đều `>= 0x4000` | **PASS** |
| **Android Manifest Hardening** | `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền cấm | `MANIFEST_HARDENING_PASS=True` (`0` quyền Camera/Storage) | **PASS** |
| **Vẽ SVG nội tuyến `resvg + Arimo` qua `ashmedia://`** | Không Base64 qua IPC, hiển thị chữ Việt `<img>` thật | Windows: `resvg` `7.89 ms` / `5.80 ms`, `<img>` `13.3 ms` → `1.5 ms`; AVD: `resvg` `5.52 ms` / `4.64 ms`, `<img>` `19.8 ms` → `6.9 ms` | **PASS** |
| **Niêm phong bí mật (`DPAPI` / `AndroidKeyStore`)** | Round-trip thành công, cô lập trong `secrets/` / Keystore | Windows: `PASS (Windows DPAPI CRYPTPROTECT_UI_FORBIDDEN round-trip)`; AVD: `PASS (AndroidKeyStore AES-256-GCM round-trip)` | **PASS** |
| **Nhập gói GMHS v1 `.zip` nguyên tử & `QBankStats`** | Xác thực 6 vai trò + SHA-256 + idempotent replay | Windows: `43.9 ms` (lần 1 `new=5`) / `26.1 ms` (replay `replay=true`); AVD SAF: `23,204.0 ms` (gồm UI picker); `1/1/2/2/5/1/2` | **PASS** |
| **Tìm kiếm `FTS5` tiếng Việt có dấu / không dấu & `đ`/`Đ`** | Khớp đủ kết quả + an toàn phím tắt trong `<input>` | Khớp `4/4` câu hỏi trên cả hai nền tảng; Windows `5.90–9.50 ms`, AVD `4.70–57.10 ms`; `Hits: 0` trong `<input>` | **PASS** |
| **Sao lưu & Khôi phục `ash_backup_v1.zip`** | Mặc định không PDF & không `secrets/`, khôi phục bảo toàn DB | Windows: tạo `43,124` B (`61.9 ms`), khôi phục `69.6 ms`; AVD: tạo `43,029` B (`48.0 ms`), khôi phục `52.1 ms` | **PASS** |
| **Android AVD `gmhs_qa_pixel` RAM & Ổn định** | `< 150,000 KB` `TOTAL PSS`, `0` crash `logcat` | Cold start `491 ms`; `TOTAL PSS` `90,961 KB` → `97,201 KB` (`94.92 MiB`); `0` crash | **PASS** |

---

## 2. Kết quả Kiểm thử Tự động & Kiểm tĩnh (`scripts/verify-slice1-release.ps1`)

Toàn bộ lệnh trong `scripts/verify-slice1-release.ps1` được thực thi tuần tự sau chỉnh sửa mã cuối cùng và kết thúc với exit code `0` (`SLICE1_VERIFY_PASS=True`):

| Bộ kiểm thử / Công cụ | Lệnh thực thi | Kết quả |
|---|---|---|
| `ash-app` (`protocols` + `commands::slice1` + `desktop_root_tests`) | `cargo test --workspace` | `23 passed; 0 failed` |
| `ash-core` (`db`, `qbank`, `svg`, `backup`, `library`, `time`) | `cargo test --workspace` | `38 passed; 0 failed` (`11` unit + `7` `backup_restore_tests` + `4` `db_schema_and_fts_tests` + `5` `gmhs_importer_tests` + `3` `gmhs_zip_validation_tests` + `5` `pdf_engine_tests` + `3` `svg_renderer_tests`) |
| `ash-storage` (`secrets_and_atomic_tests` + `storage_guard_tests`) | `cargo test --workspace` | `8 passed; 0 failed` (`3` + `5`) |
| `ash-android-bridge` (Kotlin JVM JUnit) | `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` | `4 tests, 0 failed` (`TEST-app.anesthesiastudyhub.bridge.AshAndroidBridgeUnitTest.xml`) |
| Frontend (`protocol.test.ts` + `keyboard.test.ts`) | `npm test -- --run` | `5 passed (5)` (`2` + `3`) |
| Rust Linter | `cargo clippy --workspace --all-targets -- -D warnings` | `0` warnings, exit `0` |
| TypeScript | `npx tsc --noEmit` | Exit `0` |
| Production Web Bundle | `npm run build` | `dist/` sạch (`258,701` B JS, `29,242` B CSS, `8` `.woff2` `130,572` B, `0` CDN) |

---

## 3. Kết quả Script Kiểm chứng Release (`verify-slice1-release.ps1` / `verify-slice0-release.ps1`)

```text
ELF_OK lib/arm64-v8a/libash_app.so loads=4 align>=0x4000
ELF_OK lib/arm64-v8a/libpdfium.so loads=3 align>=0x4000
WIN_EXE_BYTES=8921088
WIN_PDFIUM_BYTES=7867392
WIN_BYTES=16788480 (limit=23068672)
APK_ARM64_PATH=D:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
APK_ARM64_BYTES=18450411 (limit=25165824)
ELF_16KB_PASS=True
MANIFEST_HARDENING_PASS=True
SLICE1_VERIFY_PASS=True
```

- Kích thước APK `x86_64` Release phục vụ AVD `gmhs_qa_pixel`: **`19,692,781` bytes** (`18.78 MiB`, chứa `libash_app.so` `10,935,496` bytes và `libpdfium.so` `7,120,176` bytes).
- Sau đợt sửa cuối (bảo vệ đường dẫn `TempZipCleanupGuard`, bỏ trần nén 200x cho SQLite/PDF thưa, kiểm tra đủ 33 bảng Schema v1 khi khôi phục, chuẩn hóa sắp xếp RFC3339 + mtime khi tỉa backup, kiểm tra scheme `content://` + giới hạn kích thước SAF trên Android, khóa `revision_changed` cho reset SRS, epoch cho `MediaTileCache`, so sánh đường dẫn không phân biệt hoa/thường trên Windows và polish UI/CI), gói Windows Release đạt **`16.01 MiB`** (dư `5.99 MiB` dưới trần `22 MiB`) và APK `arm64-v8a` đạt **`17.60 MiB`** (dư `6.40 MiB` dưới trần `24 MiB`).

---

## 4. Số liệu Thực nghiệm Hai Nền tảng với Gói GMHS v1 Tổng hợp

- **Gói kiểm thử (gitignored):** `data/tmp/gmhs_slice1_test.zip` (`7,533` bytes, `catalogId = GMHS-SLICE1-QA`, `catalogVersion = 1`)
- **Thành phần:** `2` module (`Kiểm soát đường thở`, `Dược lý gây mê hồi sức`), `2` lesson (`Đặt nội khí quản khó`, `Thuốc mê tĩnh mạch`), `5` câu hỏi (`LAB-Q1..LAB-Q5` với văn bản y khoa tiếng Việt có dấu + `đ`/`Đ`), `1` case group (`LAB-CASE` gồm 3 bước), `2` tệp SVG (`images/shape-1.svg` và `images/shape-2.svg`).

### 4.1 Windows x64 Release (`target\release\ash-app.exe --ash-project-root d:\Dev\anesthesia-study-hub-rs`)

Điều khiển trực tiếp cửa sổ WebView2 phát hành qua Windows UI Automation (`UIAutomationClient`):

- **Tự kiểm tra SVG `resvg + Arimo` (`svg_render_self_check` + `ashmedia://`):**
  - Ảnh PNG nội tuyến `480 x 180 px`, `9,408` bytes.
  - Lần 1 (chưa có cache `MediaTileCache`): `resvg` `7.89 ms`, nạp `<img onLoad>` qua `ashmedia://`: `13.3 ms`.
  - Lần 2 (cache nóng `ashmedia://`): `resvg` `5.80 ms`, nạp `<img onLoad>`: `1.5 ms` (nạp lại sau `backup_restore_archive`: `0.7 ms`).
- **Tự kiểm tra bảo mật (`secret_sealer_self_check`):** `PASS (Windows DPAPI CRYPTPROTECT_UI_FORBIDDEN round-trip)`.
- **Nhập gói GMHS v1 (`qbank_import_gmhs_zip`):**
  - Lần 1 (nhập mới trên DB trống): `43.9 ms` (`Release #1`, `replay=false`, `new=5`, `changed=0`, `unchanged=0`, `svg=2`, `srsReset=0`).
  - Lần 2 (idempotent replay): `26.1 ms` (`replay=true`).
  - `QBankStats` (`qbank_get_stats`): `Sources: 1 · Releases: 1 · Modules: 2 · Lessons: 2 · Questions: 5 · Cases: 1 · SVG: 2`.
- **Tìm kiếm `FTS5` tiếng Việt (`qbank_search_fts`):**
  - `"đường thở khó"` → `4` kết quả trong **`9.50 ms`**.
  - `"duong tho kho"` → `4` kết quả trong **`5.90 ms`**.
- **Sao lưu & Khôi phục (`backup_create_archive` / `backup_restore_archive`, `includePdfs=false`):**
  - Tạo backup `data/backups/ash_backup_20261209T170241_890Z.zip`: `43,124` B (`sha256: baf597e3b34b2f12dbb6a1fc0c700a76b094e8a0814b6fc9f288fcfcb25ace1b`), `fileCount=4`, `includesPdfs=false`, hoàn tất trong **`61.9 ms`**.
  - Khôi phục backup: `schema v1`, `restoredFiles=4`, `restoredPdfs=0`, hoàn tất trong **`69.6 ms`**, `QBankStats` giữ nguyên `1/1/2/2/5/1/2`.
- **RAM (`Get-Process` / `Win32_Process`):**
  - Nhàn rỗi: `ash-app.exe` `WorkingSet64 = 45,957,120` B (`43.83 MiB`), `PrivateMemorySize64 = 11,190,272` B (`10.67 MiB`); `6` tiến trình `msedgewebview2.exe`: `336,019,456` B WS (`320.45 MiB`) / `345,710,592` B Private (`329.70 MiB`).
  - Sau toàn bộ quy trình Slice 1: `ash-app.exe` `WorkingSet64 = 48,902,144` B (`46.64 MiB`), `PrivateMemorySize64 = 12,128,256` B (`11.57 MiB`); `6` tiến trình `msedgewebview2.exe`: `385,409,024` B WS (`367.55 MiB`) / `349,683,712` B Private (`333.48 MiB`).

### 4.2 Android AVD `gmhs_qa_pixel` (`x86_64`, Android 15 / API 35)

Kiểm chứng trực tiếp trên `app-x86_64-release.apk` (`19,692,781` bytes) bằng `adb` + `uiautomator`:

- **Khởi động nguội (`adb shell am start -W`):** `TotalTime: 491 ms`, `WaitTime: 500 ms`.
- **Tự kiểm tra SVG `resvg + Arimo` (`svg_render_self_check` + `ashmedia://` `<img>`):**
  - Ảnh `480 x 180 px`, `9,408` B.
  - Lần 1 (cold): `resvg` `5.52 ms`, `<img onLoad>`: `19.8 ms`.
  - Lần 2 (warm cache): `resvg` `4.64 ms`, `<img onLoad>`: `6.9 ms`.
- **Tự kiểm tra Keystore (`secret_sealer_self_check`):** `PASS (AndroidKeyStore AES-256-GCM round-trip)`.
- **Nhập GMHS v1 qua Android SAF (`qbank_pick_and_import_gmhs_zip_android`):** Chọn `/sdcard/Download/gmhs_slice1_test.zip` (`7,533` B) qua `com.google.android.documentsui`, hoàn tất end-to-end trong **`23,204.0 ms`** (gồm thao tác mở danh mục gốc `Downloads` trong hộp thoại SAF hệ thống, stream copy và commit SQLite), thu được `new=5`, `changed=0`, `unchanged=0`, `svg=2`, `srsReset=0`, `QBankStats = 1/1/2/2/5/1/2`.
- **Tìm kiếm `FTS5` tiếng Việt (`qbank_search_fts`):**
  - `"đường thở khó"` → `4` kết quả trong **`10.20 ms`**.
  - `"duong tho kho"` → `4` kết quả trong **`4.70 ms`**.
  - `"dat noi khi quan"` (gõ trực tiếp vào ô `#fts-query-input` bằng `adb shell input text`) → `4` kết quả trong **`57.10 ms`**, bộ đếm phím tắt giữ **`Hits: 0`**.
- **Sao lưu & Khôi phục (`backup_create_archive` / `backup_restore_archive`, `includePdfs=false`):**
  - Tạo `/data/user/0/app.anesthesiastudyhub.rs/files/ash_data/backups/ash_backup_20261209T170505_531Z.zip`: `43,029` B (`sha256: 25a2dbc85884a92e5c76b7d7870942a96c0fbd429a6e20cf4fe960281b23c09f`), `fileCount=4`, `includesPdfs=false`, `pruned=0`, hoàn tất trong **`48.0 ms`**.
  - Khôi phục từ tệp backup trên: `schema v1`, `restoredFiles=4`, `restoredPdfs=0`, hoàn tất trong **`52.1 ms`**, `QBankStats` bảo toàn `1/1/2/2/5/1/2`.
- **RAM (`adb shell dumpsys meminfo app.anesthesiastudyhub.rs`):**
  - Nhàn rỗi sau khởi động: `TOTAL PSS = 90,961 KB` (`Native Heap: 21,716 KB`, `Dalvik Heap: 4,040 KB`, `WebViews: 1`).
  - Sau toàn bộ luồng Slice 1: **`TOTAL PSS = 97,201 KB` (`94.92 MiB`)** (`Native Heap: 22,424 KB`, `Dalvik Heap: 3,048 KB`, `WebViews: 1`) — thấp hơn nhiều ngưỡng `150,000 KB`.
- **Logcat crash check (`adb logcat -d -b crash`):** `0` crash, `0` lỗi fatal.

---

## 5. Vấn đề Đã Phát hiện & Xử lý trong Đợt Sửa Cuối + Chờ Phê duyệt Cổng Slice 1

1. **Khắc phục triệt để 6 lỗ hổng trọng yếu & 2 cụm polish sau rà soát toàn nhánh:**
   - Chặn path traversal `..` trước khi so sánh tiền tố trong `TempZipCleanupGuard::new` và kiểm tra non-symlink trên thư mục cha và tệp khi `Drop`; dùng chung bộ so sánh tiền tố không phân biệt hoa/thường trên Windows (`path_is_strictly_inside_dir`) cho cả `TempZipCleanupGuard` và nhánh tỉa backup khi người dùng chỉ định `dest_path` trong `data/backups`.
   - Miễn giới hạn tỷ lệ nén `200x` cho `EntryKind::Database` và `EntryKind::PdfBook` trong `backup/service.rs` (vẫn giữ trần `2 GiB`/tệp, `16 GiB` tổng giải nén, stream copy 64 KiB, kiểm tra kích thước khai báo và SHA-256) để sao lưu SQLite thưa hoặc PDF nén >250:1 khôi phục thông suốt.
   - Bổ sung kiểm tra `sqlite_master` trong `verify_staged_sqlite` bắt buộc đủ 33 bảng Schema v1 (Groups A–E kèm `search_fts` kiểu `fts5`) trước khi hoán đổi trực tiếp.
   - Dùng chung bộ phân tích RFC3339 chuẩn UTC (`ash-core/src/time.rs`) giữa `gmhs_payload.rs` và `backup/service.rs`; sắp xếp `prune_verified_backups` theo `(UtcInstant, modified_nanos, file_name)`.
   - Kiểm tra `uri.scheme == "content"` cùng `isLocalDocumentAuthority` qua `SafValidators.isSupportedDocumentUri` và nối trực tiếp `SafValidators.isWithinZipSizeLimit` / `isWithinSizeLimit` vào `AshSafStoragePlugin.kt`.
   - Khóa reset `srs_cards` theo `outcome.revision_changed` trong `importer.rs`; thêm `epoch` cho `MediaTileCache` (`insert_if_epoch`) để hủy byte dựng hình cũ trước/trong khi khôi phục backup; thêm chống đua phản hồi FTS5 (`ftsReqSeqRef`), khóa nút khi đang thao tác (`isSlice1Busy`), trạng thái lỗi `qbankStatsError`, `min-h-11` và `aria-label` trong `src/App.tsx`; ưu tiên `$env:RUSTUP_HOME`/`$env:CARGO_HOME`/`$env:USERPROFILE` trong `scripts/verify-slice1-release.ps1`.
2. **Ghi nhận môi trường đóng gói APK trên Windows (`jniLibs` symlink):**
   - `tauri android build` tạo symlink Windows tại `src-tauri/gen/android/app/src/main/jniLibs/<abi>/libash_app.so`; sau `gradlew :app:clean`, Gradle dưới chính sách Windows RedirectionGuard có thể bỏ qua hoặc dùng bản đệm cũ của symlink này nếu không chép tệp thật `libash_app.so` từ `target/<triple>/release/` vào `jniLibs/<abi>/` trước khi chạy `gradlew :app:assemble*Release`. Cả hai APK phát hành cuối cùng (`arm64-v8a` và `x86_64`) đều được xác minh SHA-256 trùng khớp byte-for-byte với `libash_app.so` mới biên dịch.
3. **Trạng thái Cổng Slice 1:**
   - **Dừng toàn bộ tác vụ lập kế hoạch/triển khai Slice 2 tại đây** và trình **Product Owner** xem xét, phê duyệt **Cổng Slice 1** dựa trên toàn bộ số liệu kiểm thử và thực nghiệm hai nền tảng ở trên.
