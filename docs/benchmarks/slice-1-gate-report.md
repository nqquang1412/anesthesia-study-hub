# Báo cáo Nghiệm thu Cổng Slice 1 (Dual-Platform Gate Verification)

> **Ngày đo đạc:** `2026-12-09`
> **Commit tham chiếu trước báo cáo:** `abdcb0e` (trên nhánh `feat/slice-1-sqlite-gmhs-resvg`)
> **Môi trường phát triển đã xác minh:** `rustc 1.100.1`, `cargo 1.100.1`, `Node v24.22.1`, `Android NDK 28.2.13676358`, `PDFium chromium/8193` (non-V8), `rusqlite 0.35.0` (`SQLite` + `FTS5`), `resvg 0.50.0` + font `Arimo` nhúng nội tuyến.

---

## 1. Bảng Tổng hợp Tiêu chí Cổng Slice 1

| Tiêu chí cổng (`Gate`) | Ngưỡng yêu cầu | Kết quả đo thực tế | Trạng thái |
|---|---|---|---|
| **Dung lượng Windows Release** (`.exe` + `pdfium.dll`) | `<= 23,068,672` B (`22 MiB`) | `16,775,680` B (`8,908,288` + `7,867,392`, `16.00 MiB`) | **PASS** |
| **Dung lượng Android `arm64-v8a` Release APK** | `<= 25,165,824` B (`24 MiB`) | `18,417,643` B (`17.56 MiB`, gồm `libash_app.so` `10,018,952` B + `libpdfium.so` `6,778,920` B) | **PASS** |
| **Căn chỉnh ELF `16 KiB` (`arm64-v8a`)** | `100%` segment `LOAD` `>= 0x4000` | `libash_app.so` (4 `LOAD`), `libpdfium.so` (3 `LOAD`) đều `>= 0x4000` | **PASS** |
| **Android Manifest Hardening** | `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền cấm | `MANIFEST_HARDENING_PASS=True` (`0` quyền Camera/Storage) | **PASS** |
| **Vẽ SVG nội tuyến `resvg + Arimo` qua `ashmedia://`** | Không Base64 qua IPC, hiển thị chữ Việt `<img>` thật | Windows: `resvg` `6.46 ms` / `4.72 ms`, `<img>` `9.8 ms` → `1.8 ms`; AVD: `resvg` `6.61 ms` / `6.24 ms`, `<img>` `17.5 ms` → `5.1 ms` | **PASS** |
| **Niêm phong bí mật (`DPAPI` / `AndroidKeyStore`)** | Round-trip thành công, cô lập trong `secrets/` / Keystore | Windows: `PASS (Windows DPAPI CRYPTPROTECT_UI_FORBIDDEN round-trip)`; AVD: `PASS (AndroidKeyStore AES-256-GCM round-trip)` | **PASS** |
| **Nhập gói GMHS v1 `.zip` nguyên tử & `QBankStats`** | Xác thực 6 vai trò + SHA-256 + idempotent replay | Windows: `32.7 ms` (lần 1 `new=5`) / `21.6 ms` (replay `unchanged=5`); AVD SAF: `4,717.4 ms` (gồm UI picker); `1/1/2/2/5/1/2` | **PASS** |
| **Tìm kiếm `FTS5` tiếng Việt có dấu / không dấu & `đ`/`Đ`** | Khớp đủ kết quả + an toàn phím tắt trong `<input>` | Khớp `4/4` câu hỏi trên cả hai nền tảng; Windows `3.70–6.70 ms`, AVD `3.30–7.40 ms`; `Hits: 0` trong `<input>` | **PASS** |
| **Sao lưu & Khôi phục `ash_backup_v1.zip`** | Mặc định không PDF & không `secrets/`, khôi phục bảo toàn DB | Windows: tạo `44,681` B (`55.9 ms`), khôi phục `65.6 ms`; AVD: tạo `44,584` B (`53.4 ms`), khôi phục `55.5 ms` | **PASS** |
| **Android AVD `gmhs_qa_pixel` RAM & Ổn định** | `< 150,000 KB` `TOTAL PSS`, `0` crash `logcat` | Cold start `657 ms`; `TOTAL PSS` `88,568 KB` → `97,418 KB` (`95.13 MiB`); `0` crash | **PASS** |

---

## 2. Kết quả Kiểm thử Tự động & Kiểm tĩnh (`scripts/verify-slice1-release.ps1`)

Toàn bộ lệnh trong `scripts/verify-slice1-release.ps1` được thực thi tuần tự sau chỉnh sửa mã cuối cùng và kết thúc với exit code `0` (`SLICE1_VERIFY_PASS=True`):

| Bộ kiểm thử / Công cụ | Lệnh thực thi | Kết quả |
|---|---|---|
| `ash-app` (`protocols` + `commands::slice1` + `desktop_root_tests`) | `cargo test --workspace` | `20 passed; 0 failed` |
| `ash-core` (`db`, `qbank`, `svg`, `backup`, `library`) | `cargo test --workspace` | `32 passed; 0 failed` (`9` unit + `4` `backup_restore_tests` + `4` `db_schema_and_fts_tests` + `4` `gmhs_importer_tests` + `3` `gmhs_zip_validation_tests` + `5` `pdf_engine_tests` + `3` `svg_renderer_tests`) |
| `ash-storage` (`secrets_and_atomic_tests` + `storage_guard_tests`) | `cargo test --workspace` | `8 passed; 0 failed` (`3` + `5`) |
| `ash-android-bridge` (Kotlin JVM JUnit) | `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` | `3 tests, 0 failed` (`TEST-app.anesthesiastudyhub.bridge.AshAndroidBridgeUnitTest.xml`) |
| Frontend (`protocol.test.ts` + `keyboard.test.ts`) | `npm test -- --run` | `5 passed (5)` (`2` + `3`) |
| Rust Linter | `cargo clippy --workspace --all-targets -- -D warnings` | `0` warnings, exit `0` |
| TypeScript | `npx tsc --noEmit` | Exit `0` |
| Production Web Bundle | `npm run build` | `dist/` sạch (`257,834` B JS, `29,245` B CSS, `8` `.woff2` `130,572` B, `0` CDN) |

---

## 3. Kết quả Script Kiểm chứng Release (`verify-slice1-release.ps1` / `verify-slice0-release.ps1`)

```text
ELF_OK lib/arm64-v8a/libash_app.so loads=4 align>=0x4000
ELF_OK lib/arm64-v8a/libpdfium.so loads=3 align>=0x4000
WIN_EXE_BYTES=8908288
WIN_PDFIUM_BYTES=7867392
WIN_BYTES=16775680 (limit=23068672)
APK_ARM64_PATH=D:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
APK_ARM64_BYTES=18417643 (limit=25165824)
ELF_16KB_PASS=True
MANIFEST_HARDENING_PASS=True
SLICE1_VERIFY_PASS=True
```

- Kích thước APK `x86_64` Release phục vụ AVD `gmhs_qa_pixel`: **`19,660,013` bytes** (`18.75 MiB`, chứa `libash_app.so` `10,921,960` bytes).
- Sau khi tích hợp `rusqlite` (kèm `SQLite` + `FTS5`), `resvg 0.50.0` + font `Arimo`, trình nhập `GMHS v1`, `DPAPI`/`Keystore` và `ash_backup_v1.zip`, gói Windows Release đạt **`16.00 MiB`** (dư `6.00 MiB` dưới trần `22 MiB`) và APK `arm64-v8a` đạt **`17.56 MiB`** (dư `6.44 MiB` dưới trần `24 MiB`).

---

## 4. Số liệu Thực nghiệm Hai Nền tảng với Gói GMHS v1 Tổng hợp

- **Gói kiểm thử (gitignored):** `data/tmp/gmhs_slice1_test.zip` (`8,112` bytes, `catalogId = GMHS-SLICE1-QA`, `catalogVersion = 1`)
- **Thành phần:** `2` module (`Kiểm soát đường thở`, `Dược lý gây mê hồi sức`), `2` lesson, `5` câu hỏi (`LAB-Q1..LAB-Q5` với văn bản y khoa tiếng Việt có dấu + `đ`/`Đ`), `1` case group (`LAB-CASE` gồm 3 bước), `2` tệp SVG (`images/shape-1.svg` chứa nhãn tiếng Việt vẽ bằng `Arial`/`Arimo` và `images/shape-2.svg`).

### 4.1 Windows x64 Release (`target\release\ash-app.exe --ash-project-root d:\Dev\anesthesia-study-hub-rs`)

Điều khiển trực tiếp cửa sổ WebView2 phát hành qua Windows UI Automation (`UIAutomationClient`):

- **Tự kiểm tra SVG `resvg + Arimo` (`svg_render_self_check` + `https://ashmedia.localhost/svg/240d39c896a81d60d464ebd2b3ae2f4a8d6d3529e1f74472c96734a99951ece3?scale=1500`):**
  - Ảnh PNG nội tuyến `480 x 180 px`, `9,408` bytes, hiển thị thực trên thẻ `<img>` với vùng bố cục `630 x 239` px.
  - Lần 1 (chưa có cache `MediaTileCache`): `resvg` `6.46 ms`, nạp `<img onLoad>` qua `ashmedia://`: `9.8 ms`.
  - Lần 2 (cache nóng `ashmedia://`): `resvg` `4.72 ms`, nạp `<img onLoad>`: `1.8 ms`.
- **Tự kiểm tra bảo mật (`secret_sealer_self_check`):** `PASS (Windows DPAPI CRYPTPROTECT_UI_FORBIDDEN round-trip)`.
- **Nhập gói GMHS v1 (`qbank_import_gmhs_zip`):**
  - Lần 1 (nhập mới trên DB trống): `32.7 ms` (`Release #1`, `replay=false`, `new=5`, `changed=0`, `unchanged=0`, `svg=2`, `srsReset=0`).
  - Lần 2 (idempotent replay): `21.6 ms` (`replay=true`, `new=0`, `changed=0`, `unchanged=5`, `svg=2`, `srsReset=0`).
  - `QBankStats` (`qbank_get_stats`): `Sources: 1 · Releases: 1 · Modules: 2 · Lessons: 2 · Questions: 5 · Cases: 1 · SVG: 2`.
- **Tìm kiếm `FTS5` tiếng Việt (`qbank_search_fts`):**
  - `"đường thở khó"` → `4` kết quả (`LAB-Q1`, `LAB-Q4`, `LAB-Q2`, `LAB-Q3`) trong **`6.70 ms`**.
  - `"duong tho kho"` → `4` kết quả (`LAB-Q1`, `LAB-Q4`, `LAB-Q2`, `LAB-Q3`) trong **`3.70 ms`**.
  - `"gây mê hồi sức"` → `4` kết quả (`LAB-Q5`, `LAB-Q1`, `LAB-Q3`, `LAB-Q2`) trong **`6.00 ms`**.
  - `"gay me hoi suc"` → `4` kết quả (`LAB-Q5`, `LAB-Q1`, `LAB-Q3`, `LAB-Q2`) trong **`5.60 ms`**.
  - `"đặt nội khí quản"` → `4` kết quả (`LAB-Q2`, `LAB-Q3`, `LAB-Q4`, `LAB-Q1`) trong **`6.60 ms`**.
  - `"dat noi khi quan"` → `4` kết quả (`LAB-Q2`, `LAB-Q3`, `LAB-Q4`, `LAB-Q1`) trong **`5.60 ms`**.
- **Sao lưu & Khôi phục (`backup_create_archive` / `backup_restore_archive`, `includePdfs=false`):**
  - Tạo backup `data/backups/ash_backup_20261209T163145_267Z.zip`: `44,681` B (`sha256: c7b678968ffb7a4527df1350606c97939ec499af36874480aca052699382c873`), `fileCount=4` (+ `backup-manifest.json` `950` B = `5` mục trong ZIP: `db/anesthesia.sqlite` `626,688` B + `3` tệp `.svg`; `0` PDF, `0` `secrets/`), hoàn tất trong **`55.9 ms`**.
  - Khôi phục backup: `schema v1`, `restoredFiles=4`, `restoredPdfs=0`, hoàn tất trong **`65.6 ms`**, `QBankStats` giữ nguyên `1/1/2/2/5/1/2`.
- **RAM (`Get-Process` / `Win32_Process`):**
  - Nhàn rỗi: `ash-app.exe` `WorkingSet64 = 45,809,664` B (`43.69 MiB`), `PrivateMemorySize64 = 11,218,944` B (`10.70 MiB`); `6` tiến trình `msedgewebview2.exe`: `338,632,704` B WS (`322.95 MiB`) / `348,241,920` B Private (`332.11 MiB`).
  - Sau toàn bộ quy trình Slice 1: `ash-app.exe` `WorkingSet64 = 49,446,912` B (`47.16 MiB`), `PrivateMemorySize64 = 12,922,880` B (`12.32 MiB`); `6` tiến trình `msedgewebview2.exe`: `395,513,856` B WS (`377.19 MiB`) / `283,955,200` B Private (`270.80 MiB`).

### 4.2 Android AVD `gmhs_qa_pixel` (`x86_64`, Android 15 / API 35)

Kiểm chứng trực tiếp trên `app-x86_64-release.apk` (`19,660,013` bytes) bằng `adb` + `uiautomator`:

- **Khởi động nguội (`adb shell am start -W`):** `TotalTime: 657 ms`, `WaitTime: 662 ms`.
- **Tự kiểm tra SVG `resvg + Arimo` (`svg_render_self_check` + `ashmedia://` `<img>`):**
  - Ảnh `480 x 180 px`, `9,408` B, hiển thị trên `Image` (`bounds=[147,2113][937,2400]`).
  - Lần 1 (cold): `resvg` `6.61 ms`, `<img onLoad>`: `17.5 ms`.
  - Lần 2 (warm cache): `resvg` `6.24 ms`, `<img onLoad>`: `5.1 ms`.
- **Tự kiểm tra Keystore (`secret_sealer_self_check`):** `PASS (AndroidKeyStore AES-256-GCM round-trip)`.
- **Nhập GMHS v1 qua Android SAF (`qbank_pick_and_import_gmhs_zip_android`):** Chọn `/sdcard/Download/gmhs_slice1_test.zip` (`8.11 kB`) qua `com.google.android.documentsui`, hoàn tất end-to-end trong **`4,717.4 ms`** (gồm thời gian mở/chọn hộp thoại SAF hệ thống, stream copy và commit SQLite), thu được `new=5`, `svg=2`, `QBankStats = 1/1/2/2/5/1/2`.
- **Tìm kiếm `FTS5` tiếng Việt (`qbank_search_fts`):**
  - `"đường thở khó"` → `4` kết quả trong **`7.40 ms`**.
  - `"gây mê hồi sức"` → `4` kết quả trong **`5.00 ms`**.
  - `"duong tho kho"` → `4` kết quả trong **`3.70 ms`**.
  - `"dat noi khi quan"` (gõ trực tiếp vào ô `<input>` bằng `adb shell input text`) → `4` kết quả trong **`3.30 ms`**, bộ đếm phím tắt giữ **`Hits: 0`**.
- **Sao lưu & Khôi phục (`backup_create_archive` / `backup_restore_archive`, `includePdfs=false`):**
  - Tạo `/data/user/0/app.anesthesiastudyhub.rs/files/ash_data/backups/ash_backup_20261209T163312_096Z.zip`: `44,584` B (`sha256: 43d7a6281d3032503da4d7685cd343a250d18b6c4b782eb0e6ab9ef141ead18e`), `fileCount=4`, `includesPdfs=false`, `pruned=0`, hoàn tất trong **`53.4 ms`**.
  - Khôi phục từ tệp backup trên: `schema v1`, `restoredFiles=4`, `restoredPdfs=0`, hoàn tất trong **`55.5 ms`**, `QBankStats` bảo toàn `1/1/2/2/5/1/2`.
- **RAM (`adb shell dumpsys meminfo app.anesthesiastudyhub.rs`):**
  - Nhàn rỗi sau khởi động: `TOTAL PSS = 88,568 KB` (`Native Heap: 21,864 KB`, `Dalvik Heap: 4,040 KB`, `WebViews: 1`).
  - Sau toàn bộ luồng Slice 1: **`TOTAL PSS = 97,418 KB` (`95.13 MiB`)** (`Native Heap: 22,472 KB`, `Dalvik Heap: 2,736 KB`, `WebViews: 1`) — thấp hơn nhiều ngưỡng `150,000 KB`.
- **Logcat crash check (`adb logcat -d -b crash`):** `0` crash, `0` lỗi fatal.

---

## 5. Vấn đề Đã Phát hiện & Xử lý trong Task 8 + Chờ Phê duyệt Cổng Slice 1

1. **Lỗi tràn bố cục di động trên `src/App.tsx` (đã sửa và kiểm chứng lại):**
   - Trong lần chạy đầu trên AVD `1080x2400`, chuỗi `sha256` dài 64 ký tự thiếu `break-all` và các `<input className="flex-1">` thiếu `min-w-0` khiến cột CSS Grid giãn rộng hơn khung nhìn di động, đẩy nút `Tìm FTS5` và `Tạo Backup` ra ngoài cạnh phải. Đã bổ sung `min-w-0`, `break-all`/`break-words` và `basis-48` trong `src/App.tsx` rồi build lại cả hai nền tảng và xác nhận toàn bộ nút bấm nằm gọn trong `[0..1080]`.
2. **Ghi nhận môi trường đóng gói APK trên Windows (`jniLibs` symlink):**
   - `tauri android build` tạo symlink Windows tại `src-tauri/gen/android/app/src/main/jniLibs/<abi>/libash_app.so`; sau `gradlew clean`, Gradle dưới chính sách Windows RedirectionGuard bỏ qua tệp symlink này nếu không chép bản thật của `libash_app.so` từ `target/<triple>/release/` vào `jniLibs/<abi>/` trước khi chạy `gradlew :app:assemble*Release`. Các APK phát hành dùng để kiểm chứng đã được đóng gói từ bản `libash_app.so` biên dịch mới nhất và xác minh có đủ symbol Slice 1 (`svg_render_self_check`, `qbank_import_gmhs_zip`).
3. **Đồng bộ JSON `FtsSearchHit` (`crates/ash-core/src/db/mod.rs`):**
   - `FtsSearchHit` tuần tự hóa theo `snake_case` (`entity_kind`, `entity_id`, `title_nfc`, `snippet`, `rank`) nên `src/App.tsx` ánh xạ trực tiếp theo các khóa thực tế này (tương tự `PdfMemoryStats` ở Slice 0).
4. **Trạng thái Cổng Slice 1:**
   - **Dừng toàn bộ tác vụ lập kế hoạch/triển khai Slice 2 tại đây** và trình **Product Owner** xem xét, phê duyệt **Cổng Slice 1** dựa trên toàn bộ số liệu thực nghiệm hai nền tảng ở trên.
