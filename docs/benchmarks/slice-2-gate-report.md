# Báo cáo Nghiệm thu Cổng Slice 2 (Dual-Platform Gate Verification)

> **Ngày đo đạc:** `2026-12-10`
> **Nhánh & Commit cơ sở trước báo cáo:** `feat/slice-2-pdf-library-knowledge` · `e41adec` (`fix(pdf-tests): share process-global PdfEngine binding across pdf_engine_tests`)
> **Môi trường phát triển đã xác minh:** `rustc 1.100.1 (20ddd0171 2026-11-25)`, `cargo 1.100.1 (3acc79c0c 2026-11-05)`, `Node v24.22.1`, `TypeScript 5.9.3`, `Vitest v5.1.2`, `Vite v8.4.2`, `Android NDK 28.2.13676358`, `PDFium` (`win-x64/pdfium.dll`, `android-arm64/libpdfium.so`, `android-x64/libpdfium.so`), `rusqlite 0.35.0` (`SQLite` + `FTS5`), `aho-corasick 1.1.5`, `resvg 0.50.0` + font `Arimo`.

---

## 1. Bảng Tổng hợp Tiêu chí Cổng Slice 2

| Tiêu chí cổng (`Gate`) | Ngưỡng yêu cầu | Kết quả đo thực tế | Trạng thái |
|---|---|---|---|
| **Dung lượng Windows Release** (`.exe` + `pdfium.dll`) | `<= 23,068,672` B (`22 MiB`) | `17,551,872` B (`9,684,480` + `7,867,392`, `16.74 MiB`) | **PASS** |
| **Dung lượng Android `arm64-v8a` Release APK** | `<= 25,165,824` B (`24 MiB`) | `19,269,611` B (`18.38 MiB`, gồm `libash_app.so` `10,853,592` B + `libpdfium.so` `6,778,920` B) | **PASS** |
| **Căn chỉnh ELF `16 KiB` (`arm64-v8a`)** | `100%` segment `LOAD` `>= 0x4000` | `libash_app.so` (4 `LOAD`), `libpdfium.so` (3 `LOAD`) đều `>= 0x4000` | **PASS** |
| **Android Manifest Hardening** | `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền cấm | `MANIFEST_HARDENING_PASS=True` (`0` quyền Camera/Storage) | **PASS** |
| **Kiểm thử tự động & Đóng gói offline (`verify-slice2-release.ps1`)** | `0` lỗi test/clippy/tsc, `0` CDN ngoài | `104` Rust + `4` Kotlin JUnit + `35` Vitest PASS; `clippy` 0 warning; `dist/` `11` tệp (`554,747` B, `0` CDN) | **PASS** |
| **Nhập PDF đa trang, mục lục, trang in & Quad-Tile `>= 175%`** | Win32 dialog / Android SAF; cuộn ảo hóa + quad-tile `200%` | Windows: Win32 dialog + trang 1 (`314 ms` E2E), `11` test PDFium `--release` trong `0.10 s`, TOC + nhãn `ii`/`5`, cuộn ảo hóa trang 9, `200%` `4` mảnh (`489 ms`); AVD: SAF + nhãn `1`/`5` + `200%` quad-tile `0-0..1-1` + `hideMobileChrome` | **PASS** |
| **Highlight 5 màu, ghi chú Việt, `term_tags`, Bookmark & `FTS5`** | Highlight + note + tag + bookmark + tìm `FTS5` Việt + `0` misfire phím tắt | Windows: đủ `5` màu, note Việt + `term_tags` (`Dantrolene`, `Đường thở khó`), bookmark, `FTS5` `3.80–4.50 ms`, `Hits: 0`; AVD: bookmark (`Dantrolene`), `FTS5` `3.10–6.00 ms`, `Hits` giữ nguyên; **Ghi chú:** long-press trên Android WebView không kích hoạt `onMouseUp` tạo highlight (xem Mục 5.1) | **PARTIAL (Android Touch)** |
| **Tìm trong sách `Ctrl+F` & Hủy batch gõ nhanh** | Có dấu / không dấu + hủy batch cũ không nghẽn UI | Windows: có dấu `1 / 10`, không dấu `1 / 10`, gõ nhanh chốt `1 / 13`; AVD: không dấu `1 / 10`, gõ nhanh chốt `sevoflurane` `1 / 11` | **PASS** |
| **QBank Preview + `aho-corasick` + Evidence Split / 72% Bottom Sheet** | Gạch chân `< 1 ms`, đọc dẫn chứng, mở trang PDF & nhảy trích dẫn | Windows: gạch chân `Dantrolene` & `Đường thở khó`, split pane `Trang PDF 7` + `Sách PDF · tr. 7`; AVD: gạch chân `Dantrolene` (từ bookmark), popover + Mobile 72% Bottom Sheet (`[0,672][1080,2400]`), kéo xuống đóng sheet, nhảy sang Thư viện, trích dẫn `tr. 6` -> `Trang 8` | **PASS** |
| **Android AVD `gmhs_qa_pixel` RAM & Ổn định** | `< 150,000 KB` `TOTAL PSS`, `0` crash `logcat` | Cold start `694 ms` (`221 ms` warm); `TOTAL PSS` `90,902 KB` (idle) → `88,803 KB` (mở 72% Sheet) → `99,448 KB` (sau đóng); `0` crash | **PASS** |

---

## 2. Kết quả Kiểm thử Tự động & Kiểm tĩnh (`scripts/verify-slice2-release.ps1`)

Kịch bản `scripts/verify-slice2-release.ps1` tự động tạm gỡ `Env:CI` quanh `npm test -- --run` (và khôi phục trong `finally` để tương thích `vitest 5.1.2`), kiểm tra toàn bộ `dist/` không chứa CDN ngoài, chạy unit/integration test đa ngôn ngữ và gọi `scripts/verify-slice0-release.ps1`:

| Bộ kiểm thử / Công cụ | Lệnh thực thi | Kết quả |
|---|---|---|
| `ash-app` (`protocols` + `commands::slice1` + `commands::library` + `win_dialog` + `desktop_root_tests`) | `cargo test --workspace` | `30 passed; 0 failed` (`0.58s`) |
| `ash-core` (`db`, `qbank`, `svg`, `backup`, `library`, `knowledge`, `time`) | `cargo test --workspace` | `66 passed; 0 failed` (`19` unit `0.06s` + `7` `backup_restore_tests` `2.26s` + `4` `db_schema_and_fts_tests` `0.05s` + `5` `gmhs_importer_tests` `1.05s` + `3` `gmhs_zip_validation_tests` `0.32s` + `7` `knowledge_index_tests` `0.04s` + `5` `library_store_tests` `0.09s` + `11` `pdf_engine_tests` `1.07s` + `2` `qbank_preview_tests` `0.18s` + `3` `svg_renderer_tests` `4.59s`) |
| `ash-storage` (`secrets_and_atomic_tests` + `storage_guard_tests`) | `cargo test --workspace` | `8 passed; 0 failed` (`3` `0.02s` + `5` `0.00s`) |
| `ash-android-bridge` (Rust + Kotlin JVM JUnit) | `cargo test --workspace` & `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` | `0` Rust test; Kotlin JUnit `4 tests, 0 failed` (`TEST-app.anesthesiastudyhub.bridge.AshAndroidBridgeUnitTest.xml`, `BUILD SUCCESSFUL`) |
| Frontend (`Vitest v5.1.2`) | `npm test -- --run` | `7` tệp, `35 passed (35)` (`1.52s`): `protocol.test.ts` (`3`), `selectionRects.test.ts` (`2`), `keyboard.test.ts` (`4`), `TermHighlightedText.test.tsx` (`2`), `AppShellAndPalette.test.tsx` (`5`), `PdfReaderPane.test.tsx` (`11`), `QBankPreviewAndEvidence.test.tsx` (`8`) |
| Rust Linter | `cargo clippy --workspace --all-targets -- -D warnings` | `0` warnings, exit `0` |
| TypeScript | `npx tsc --noEmit` | Exit `0` |
| Production Web Bundle | `npm run build` | `DIST_OFFLINE_PASS=True files=11 woff2=8 totalBytes=554747` (`dist/index.html` `0.77 kB`, `index-tlDx8TyA.css` `46.86 kB`, `index-BqQjX5nD.js` `376.53 kB`, `8` `.woff2`, `0` CDN) |
| Kiểm chứng `pdf_engine_tests` biên dịch Release | `cargo test --release -p ash-core --test pdf_engine_tests -- --nocapture` | `11 passed; 0 failed` trong **`0.10 s`** |

---

## 3. Kết quả Script Kiểm chứng Release (`verify-slice2-release.ps1` / `verify-slice0-release.ps1`)

Kết quả raw từ lần chạy cuối với `$env:CI = '1'; .\scripts\verify-slice2-release.ps1`:

```text
ELF_OK lib/arm64-v8a/libash_app.so loads=4 align>=0x4000
ELF_OK lib/arm64-v8a/libpdfium.so loads=3 align>=0x4000
WIN_EXE_BYTES=9684480
WIN_PDFIUM_BYTES=7867392
WIN_BYTES=17551872 (limit=23068672)
APK_ARM64_PATH=D:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
APK_ARM64_BYTES=19269611 (limit=25165824)
ELF_16KB_PASS=True
MANIFEST_HARDENING_PASS=True
SLICE2_VERIFY_PASS=True
```

- **Xác minh SHA-256 `jniLibs` sau đóng gói APK Release (tránh bẫy symlink Windows RedirectionGuard):**
  - `arm64-v8a`: `app-arm64-release.apk` = **`19,269,611`** bytes (`18.38 MiB`, dư `5.62 MiB` dưới trần `24 MiB`):
    - `lib/arm64-v8a/libash_app.so`: `10,853,592` B, `MATCH=True` (`sha256: 21f3bc5d2613f544c27ce0354e16811aa49be849440a3df6de7154458010e0e8`).
    - `lib/arm64-v8a/libpdfium.so`: `6,778,920` B, `MATCH=True` (`sha256: b3f33d0b952bd6b666885a8f8e600bd8fdb58e9a4cf67d2e335ecb8fd20cf6ff`).
  - `x86_64` (phục vụ AVD `gmhs_qa_pixel`): `app-x86_64-release.apk` = **`20,692,205`** bytes (`19.73 MiB`):
    - `lib/x86_64/libash_app.so`: `11,928,968` B, `MATCH=True` (`sha256: 5fc75a33120ed5722108bd464d5e7b4ae61a1a3d766dcd969cbed41ec1387f8d`).
    - `lib/x86_64/libpdfium.so`: `7,120,176` B, `MATCH=True` (`sha256: 3d5d6ca3dd658ec50b23dc0bd5c775cf1e2e80a8afe07d9ee8137150bfbe71e4`).
- **Windows x64 Release:** `ash-app.exe` (`9,684,480` B) + `pdfium.dll` (`7,867,392` B) = **`17,551,872`** bytes (`16.74 MiB`, dư `5.26 MiB` dưới trần `22 MiB`).

---

## 4. Số liệu Thực nghiệm Hai Nền tảng với Bộ Kiểm thử Slice 2 Tổng hợp

- **Bộ PDF & GMHS kiểm thử (gitignored dưới `data/tmp/`):**
  - `data/tmp/miller_slice2_qa.pdf` (`224,862` bytes, `14` trang, font nhúng `Arimo-Regular.ttf` Type0 + `ToUnicode`, `/PageLabels` `i–ii` và `1–12`, `/Outlines` mục lục nhiều chương, chứa các đoạn văn lâm sàng `"Dantrolene"`, `"Đường thở khó"`, `"Propofol"`, `"Sevoflurane"`).
  - `data/tmp/gmhs_slice2_qa.zip` (`8,632` bytes, `catalogId = GMHS-SLICE2-QA`, `5` câu hỏi `SL2-Q1..SL2-Q5`, `1` case `SL2-CASE` 3 bước, `2` tệp SVG; `SL2-Q1` gắn `referenceSource = "Miller's Anesthesia, 9th ed., tr. 5"`, `SL2-Q3` gắn `tr. 6`, `SL2-Q2` gắn `tr. 1`).

### 4.1 Windows x64 Release (`target\release\ash-app.exe --ash-project-root data\tmp\qa_win_root`)

Điều khiển trực tiếp cửa sổ WebView2 phát hành qua Windows UI Automation (`UIAutomationClient`) và sự kiện Win32 thật (`GetOpenFileNameW` `#32770`, `WM_LBUTTONDOWN/WM_MOUSEMOVE/WM_LBUTTONUP`, `WM_KEYDOWN`/`WM_CHAR`):

- **Khởi động nguội tới giao diện sẵn sàng:** **`480 ms`** (`WIN_COLD_READY_MS=480`).
- **Nhập PDF qua Win32 `GetOpenFileNameW` & mở trang đầu:**
  - Từ lúc bấm `Open` trên hộp thoại `#32770` tới lúc sao chép tệp + SHA-256 + SQLite + mở PDFium + nạp `Trang PDF 1` và lớp chữ chọn văn bản hoàn tất (gồm cả vòng lặp poll UIA): **`314 ms`**.
  - Nhảy mục lục `Chương 3: Tăng thân nhiệt ác tính` (trang vật lý `7`, nhãn in `5`): **`2,491 ms`** (bao gồm chu kỳ poll UIA).
  - Nhảy theo nhãn trang in: nhập `"ii"` → nhảy tới trang vật lý `2` (`PRINTED_LABEL_II_OK=True pageInput=2`); nhập `"5"` → nhảy tới trang vật lý `7` (`PRINTED_LABEL_5_OK=True pageInput=7`).
  - Cuộn ảo hóa đa trang (`Trang sau` x2 → trang `9`) hiển thị ổn định `Trang PDF 9`.
  - Phóng to **`200%`** (`>= 175%`): kích hoạt chế độ **`Quad 2×2`** với đủ `4` mảnh (`Trang 7 góc 0-0` .. `1-1`) hoàn tất trong **`489 ms`** (bao gồm poll UIA).
- **Highlight 5 màu + Ghi chú tiếng Việt + `term_tags` + Bookmark:**
  - Kéo chuột chọn từ `"Dantrolene"` trên trang 7 → mở hộp thoại highlight với đủ **`5` màu** (`Vàng hổ phách`, `Xanh ngọc`, `Lục bảo`, `Xanh lam`, `San hô`).
  - Chọn `Xanh ngọc`, nhập ghi chú tiếng Việt `"Phác đồ cấp cứu tăng thân nhiệt ác tính đường thở khó với Dantrolene 2.5 mg/kg"`, gắn `term_tags` `["Dantrolene", "Đường thở khó"]` → lưu thành công (`Ghi chú (1)`).
  - Tạo bookmark `"Tăng thân nhiệt ác tính Dantrolene"` tại trang 7 (`Dấu (1)`).
- **Tìm kiếm trong sách (`Ctrl+F`):**
  - `"Đường thở khó"` (có dấu) → **`1 / 10`** (`2,799 ms` gồm debounce/UIA poll).
  - `"duong tho kho"` (không dấu) → **`1 / 10`** (`2,752 ms` gồm debounce/UIA poll).
  - Gõ nhanh liên tiếp (`Prop` → `Sevofl` → `Capnog` → `Dantrolene`, cách `35 ms`) → hủy các batch cũ sạch sẽ, kết thúc ở **`1 / 13`** với đoạn trích chứa `Dantrolene` (`snippetMatch=True`).
- **Cài đặt, `KnowledgeIndex`, `GMHS v1`, `FTS5`, An toàn phím tắt & Tự kiểm tra:**
  - `KnowledgeIndex` trước khi nhập QBank: **`3 thuật ngữ | 3 dẫn chứng · 0 ms`**.
  - Nhập `gmhs_slice2_qa.zip`: `Đã nhập GMHS GMHS-SLICE2-QA v1 trong 36.5 ms`; `QBankStats`: `Sources: 1 · Releases: 1 · Modules: 2 · Lessons: 2 · Questions: 5 · Cases: 1 · SVG: 2`.
  - Tìm kiếm `FTS5`:
    - `"đường thở khó"` → **`4` kết quả trong `4.40 ms`** (`qbank_question` #2, #5, #1 + `library_highlight`).
    - `"duong tho kho"` → **`6` kết quả trong `3.80 ms`** (`qbank_question` #2, #5, #1, #3, #4 + `library_highlight`).
    - `"dantrolene"` → **`5` kết quả trong `4.50 ms`** (`qbank_question` #4, #1, #3 + `library_highlight` + `library_bookmark`).
  - Kiểm tra an toàn phím tắt trong `#settings-telex-input` bằng chuỗi `WM_KEYDOWN` (`1,2,3,4,h,c,Space`): **`Hits: 0 (—)`**.
  - `SVG Arimo OK: 480x180 px, 9408 B (4.33 ms) | ashmedia:// PNG (8.0 ms)`.
  - `DPAPI`: `PASS (Windows DPAPI CRYPTPROTECT_UI_FORBIDDEN round-trip)`.
  - `Backup`: `Đã tạo backup 4 tệp (48644 B) trong 50.6 ms`.
- **QBank Preview + `aho-corasick` + Desktop Split Pane:**
  - Mở `SL2-Q1`: gạch chân tức thì hai thuật ngữ cá nhân `"Dantrolene"` và `"Đường thở khó"`.
  - Bấm `"Dantrolene"` → mở `TermInspectorCard` hiển thị nguyên văn ghi chú `"Phác đồ cấp cứu tăng thân nhiệt ác tính..."` và nút `"Mở trang PDF · tr. 7"`.
  - Bấm `"Mở trang PDF · tr. 7"` → mở Desktop Right Split Pane hiển thị `Trang PDF 7`.
  - Đóng khung bên rồi bấm nút trích dẫn `"Miller's Anesthesia, 9th ed., tr. 5"` → mở `Sách PDF · tr. 7` kèm `Trang PDF 7`.
- **RAM (`Get-Process` / `Win32_Process`):**
  - Nhàn rỗi: `ash-app.exe` `WorkingSet64 = 46,321,664` B (`44.18 MiB`), `PrivateMemorySize64 = 11,395,072` B (`10.87 MiB`); `6` tiến trình WebView2: `363,565,056` B WS (`346.72 MiB`) / `405,651,456` B Private (`386.86 MiB`).
  - Cuối phiên QA: `ash-app.exe` `WorkingSet64 = 85,782,528` B (`81.81 MiB`), `PrivateMemorySize64 = 22,708,224` B (`21.66 MiB`); `6` tiến trình WebView2: `541,208,576` B WS (`516.14 MiB`) / `572,100,608` B Private (`545.60 MiB`).

### 4.2 Android AVD `gmhs_qa_pixel` (`x86_64`, API 34/35)

Kiểm chứng trực tiếp trên `app-x86_64-release.apk` (`20,692,205` bytes) qua `adb` + `uiautomator`:

- **Khởi động nguội (`adb shell am start -W`):** `TotalTime: 694 ms`, `WaitTime: 701 ms` (khởi động lại khi đã nạp: `TotalTime: 221 ms`, `WaitTime: 222 ms`).
- **Nhập PDF qua Android SAF (`DocumentsUI`) & Trình đọc PDF:**
  - Chọn `/sdcard/Download/miller_slice2_qa.pdf` qua `ACTION_OPEN_DOCUMENT` (`DocumentsUI`), hiển thị sách `Miller's Anesthesia, 9th ed.`.
  - Nhảy trang theo nhãn in (`1` → trang `3 (1)`), nhảy mục lục Chương 3 → trang `7 (5)`, phóng to **`200%`** hiển thị 4 mảnh `Trang 7 góc 0-0..1-1`, bấm lên trang bật/tắt `hideMobileChrome` (`Đọc toàn màn hình` / `Hiện thanh điều hướng`).
  - Long-press văn bản trên trang PDF mở lựa chọn văn bản gốc của Android (`PopupWindow` + `translate Chương1 from Vietnamese`), **tuy nhiên không tự mở hộp thoại tạo highlight** (xem Mục 5.1).
  - Tạo bookmark thành công trên trang 3 (`Dantrolene Bookmark`) và trang 7 (`Dantrolene`).
- **Tìm trong sách (`Tìm trong sách (Ctrl+F)`):**
  - `"duong tho kho"` (không dấu) → **`1 / 10`**.
  - Gõ nhanh chuyển từ `"propofol"` sang `"sevoflurane"` → không treo render, chốt **`1 / 11`** ở trang `6 (4)`.
- **Cài đặt, GMHS SAF, `FTS5` & Tự kiểm tra:**
  - Nhập `gmhs_slice2_qa.zip` qua `"Chọn GMHS qua SAF"` (`DocumentsUI`): `Catalog: GMHS-SLICE2-QA v1 · Release #1 · replay=false · 7169.9 ms` (gồm thao tác picker UI), `new=5 · changed=0 · unchanged=0 · svg=2`, `QBankStats = 1/1/2/2/5/1/2`.
  - `FTS5` tiếng Việt:
    - `"đường thở khó"` → **`3` kết quả trong `3.70 ms`**.
    - `"duong tho kho"` → **`5` kết quả trong `3.10 ms`**.
    - `"dantrolene"` → **`4` kết quả trong `6.00 ms`** (`3` `qbank_question` + `1` `library_bookmark`).
  - `SVG Arimo`: `480 x 180 px · 9408 B · resvg 5.01 ms · ashmedia:// PNG (9.5 ms)` (`sha256: 240d39c896a81d60d464ebd2b3ae2f4a8d6d3529e1f74472c96734a99951ece3`).
  - `AndroidKeyStore`: `Secret Sealer PASS (AndroidKeyStore AES-256-GCM round-trip)` & `Bridge PASS (AES-256-GCM round-trip)`.
  - `Backup`: `47,577` B (`files=4 · includesPdfs=false · pruned=0 · 38.8 ms`).
  - Kiểm tra an toàn phím tắt trong ô kiểm tra Gboard (`1234hc `): bộ đếm `Hits` giữ nguyên (không tăng thêm hit nào khi focus trong `<input>`).
- **QBank Preview + `aho-corasick` + Mobile 72% Bottom Evidence Sheet:**
  - Mở `SL2-Q1` (`3 / 5`), SVG phác đồ hiển thị và từ `"Dantrolene"` tự động gạch chân (`ToggleButton text='Dantrolene'`).
  - Chạm `"Dantrolene"` → mở **Mobile Bottom Popover Card** (`Chi tiết thuật ngữ cá nhân`, `1 dẫn chứng nguyên văn`, `Dấu trang PDF · Miller's Anesthesia, 9th ed. · tr. 7`).
  - Chạm `"Mở trang PDF · tr. 7"` → mở **Mobile 72% Bottom Evidence Sheet** (`Dialog bounds=[0,672][1080,2400]`, chiều cao `1,728 px = 72%` của `2,400 px`), hiển thị `Trang 7` (`(5)`).
  - Vuốt xuống trên tay nắm header (`540,710 → 540,1150`) đóng sheet mượt mà về popover; mở lại rồi chạm `"Mở sách trong Thư viện"` nhảy về `Thư viện PDF` đúng trang `7`.
  - Chạm nút trích dẫn `"Miller's Anesthesia, 9th ed., tr. 6"` trên QBank → mở **Mobile 72% Bottom Evidence Sheet** đúng tại **`Trang 8`** (`EditText=8`, trang in `(6)`).
- **RAM (`adb shell dumpsys meminfo app.anesthesiastudyhub.rs`) & Logcat:**
  - Nhàn rỗi sau khởi động: **`TOTAL PSS = 90,902 KB`** (`Native Heap: 21,912 KB`, `Dalvik Heap: 4,084 KB`, `WebViews: 1`).
  - Khi đang mở **Mobile 72% Bottom Evidence Sheet** + QBank + SVG + 2 trình đọc PDF: **`TOTAL PSS = 88,803 KB`** (`Native Heap: 26,204 KB`, `Dalvik Heap: 3,348 KB`, `TOTAL RSS: 236,768 KB`).
  - Sau khi đóng Evidence Sheet (cuối phiên QA): **`TOTAL PSS = 99,448 KB` (`97.12 MiB`)** (`Native Heap: 28,099 KB`, `Dalvik Heap: 9,846 KB`, `TOTAL RSS: 248,280 KB`) — dưới ngưỡng `150,000 KB`.
  - `adb logcat -d -b crash`: **`0` crash**.

---

## 5. Khuyến nghị Sửa lỗi Mobile & Trạng thái Chờ Phê duyệt Cổng Slice 2

Trong quá trình kiểm chứng thực nghiệm trên AVD `gmhs_qa_pixel` (không sửa mã nguồn ứng dụng theo đúng phạm vi Task 9), đã ghi nhận **4 điểm cần lưu ý trên giao diện Android WebView cảm ứng** để Product Owner xem xét trước hoặc ngay sau khi chốt Cổng Slice 2:

1. **Tạo Highlight 5 màu bằng thao tác chạm trên Android WebView ([`PdfPageCanvas.tsx`](file:///D:/Dev/anesthesia-study-hub-rs/src/features/library/PdfPageCanvas.tsx#L206)):**
   - Hiện tại `PdfPageCanvas` chỉ gắn sự kiện `onMouseUp={handleSurfaceMouseUp}`. Trên Android WebView, giữ lâu (long-press) chọn chữ bằng tay chỉ mở tay nắm chọn gốc + thanh công cụ nổi Android (`Copy | Share | Select all | Translate`) mà **không phát sự kiện `mouseup`**, khiến hộp thoại tạo highlight không tự mở qua cảm ứng (cần bổ sung listener `selectionchange` kèm nút nổi `"Tạo highlight"` khi `window.getSelection()` nằm trong `textLayerRef`).
2. **Thông báo thoáng qua `book is not open: <uuid>` lúc khởi động / mới nhập SAF ([`PdfReaderPane.tsx`](file:///D:/Dev/anesthesia-study-hub-rs/src/features/library/PdfReaderPane.tsx#L427-L458)):**
   - Khi mở sách mới hoặc khôi phục sách gần nhất, `<PdfPageCanvas>` mount và gọi `libraryGetPageTextLayout` trước khi `libraryOpenBook` hoàn tất bất đồng bộ, gây hiện banner lỗi tạm thời cho tới khi đóng hoặc chuyển trang.
3. **Thanh tiêu đề di động `.mobile-topbar` chạm vùng `StatusBar` dưới `enableEdgeToEdge()` ([`MainActivity.kt`](file:///D:/Dev/anesthesia-study-hub-rs/src-tauri/gen/android/app/src/main/java/app/anesthesiastudyhub/rs/MainActivity.kt#L8), [`tokens.css`](file:///D:/Dev/anesthesia-study-hub-rs/src/styles/tokens.css#L392-L405)):**
   - `MainActivity.kt` bật `enableEdgeToEdge()` trong khi `.mobile-topbar` chưa đệm `padding-top: env(safe-area-inset-top, 0px)`, khiến phần trên (`y = 0..128`) của các nút header di động bị `StatusBar` che vùng chạm (chỉ mép dưới `y = 129..139` bấm được; phím tắt `Ctrl+K` hoạt động bình thường).
4. **Chiều cao khung cuộn PDF trên màn hình `< 768px` ([`tokens.css`](file:///D:/Dev/anesthesia-study-hub-rs/src/styles/tokens.css#L353-L359), [`LibraryView.tsx`](file:///D:/Dev/anesthesia-study-hub-rs/src/features/library/LibraryView.tsx#L413-L427)):**
   - Trên mobile, `.ash-shell` dùng `min-height: 100vh` thay vì khóa `height: 100dvh; overflow: hidden`, làm danh sách trang ảo hóa giãn dài theo chiều cao tài liệu nên lệnh nhảy trang `scrollContainerRef.scrollTop` không cuộn trang đích vào khung nhìn ngay mà cần vuốt tay theo tài liệu.
5. **Trạng thái Cổng Slice 2:**
   - Toàn bộ ngưỡng định lượng (dung lượng Windows/APK, 16 KiB ELF, Manifest, `verify-slice2-release.ps1`, Windows Release E2E, AVD `TOTAL PSS < 150,000 KB` & `0` crash) đều **ĐẠT**, đồng thời đã gắn kèm 4 phát hiện Android WebView ở trên. **Dừng toàn bộ tác vụ lập kế hoạch/triển khai Slice 3 tại đây** và trình **Product Owner** xem xét quyết định **Phê duyệt Cổng Slice 2** hoặc yêu cầu xử lý dứt điểm cụm vá Android WebView (đặc biệt mục 1 `selectionchange` highlight cảm ứng) trước khi khóa nhánh.
