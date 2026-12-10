# Báo cáo Nghiệm thu Cổng Slice 2 (Dual-Platform Gate Verification)

> **Ngày đo đạc:** `2026-12-10` (cập nhật sau cụm vá tổng lực hậu kiểm duyệt nhánh Slice 2)
> **Nhánh & Commit cơ sở trước cụm vá cuối:** `feat/slice-2-pdf-library-knowledge` · `d3a022c` (`docs(benchmarks): record Slice 2 dual-platform gate verification`)
> **Môi trường phát triển đã xác minh:** `rustc 1.100.1 (20ddd0171 2026-11-25)`, `cargo 1.100.1 (3acc79c0c 2026-11-05)`, `Node v24.22.1`, `TypeScript 5.9.3`, `Vitest v5.1.2`, `Vite v8.4.2`, `Android NDK 28.2.13676358`, `PDFium` (`win-x64/pdfium.dll`, `android-arm64/libpdfium.so`, `android-x64/libpdfium.so`), `rusqlite 0.35.0` (`SQLite` + `FTS5`), `aho-corasick 1.1.5`, `resvg 0.50.0` + font `Arimo`.

---

## 1. Bảng Tổng hợp Tiêu chí Cổng Slice 2

| Tiêu chí cổng (`Gate`) | Ngưỡng yêu cầu | Kết quả đo thực tế | Trạng thái |
|---|---|---|---|
| **Dung lượng Windows Release** (`.exe` + `pdfium.dll`) | `<= 23,068,672` B (`22 MiB`) | `17,554,432` B (`9,687,040` + `7,867,392`, `16.74 MiB`) | **PASS** |
| **Dung lượng Android `arm64-v8a` Release APK** | `<= 25,165,824` B (`24 MiB`) | `19,269,611` B (`18.38 MiB`, gồm `libash_app.so` `10,856,216` B + `libpdfium.so` `6,778,920` B) | **PASS** |
| **Căn chỉnh ELF `16 KiB` (`arm64-v8a`)** | `100%` segment `LOAD` `>= 0x4000` | `libash_app.so` (4 `LOAD`), `libpdfium.so` (3 `LOAD`) đều `>= 0x4000` | **PASS** |
| **Android Manifest Hardening** | `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền cấm | `MANIFEST_HARDENING_PASS=True` (`0` quyền Camera/Storage) | **PASS** |
| **Kiểm thử tự động & Đóng gói offline (`verify-slice2-release.ps1`)** | `0` lỗi test/clippy/tsc, `0` CDN ngoài | `105` Rust (`31` + `66` + `8`) + `4` Kotlin JUnit + `42` Vitest PASS; `clippy` 0 warning; `dist/` `11` tệp (`561,552` B, `0` CDN) | **PASS** |
| **Nhập PDF đa trang, mục lục, trang in & Quad-Tile `>= 175%`** | Win32 dialog / Android SAF; cuộn ảo hóa + quad-tile `200%` | Benchmark cô lập `11` test [`pdf_engine_tests`](../../crates/ash-core/tests/pdf_engine_tests.rs) `--release` (`0.10 s`, Mục 2) + E2E sau vá: Windows Win32 `#32770` + trang 1 (`2,807 ms`), `0` lỗi pre-open, TOC + nhãn `ii`/`5`, `200%` Quad `2×2` `4` mảnh; AVD `gmhs_qa_pixel`: `0` lỗi `book is not open`, mục lục khôi phục ngay sau khởi động nguội, chạm Chương 1 cuộn ngay `Trang PDF 3`, nhãn `5` cuộn ngay `Trang PDF 7`, `.mobile-topbar` tách sạch `StatusBar` | **PASS** |
| **Highlight 5 màu, ghi chú Việt, `term_tags`, Bookmark & `FTS5`** | Highlight + note + tag + bookmark + tìm `FTS5` Việt + `0` misfire phím tắt | Windows sau vá: kéo chuột tạo highlight trang 7 (`Xanh ngọc`, ghi chú Việt, `term_tags` `Dantrolene`, `Đường thở khó`), `FTS5` `4` kết quả (`2.20 ms`), `Hits: 0 (—)`; Android AVD sau vá: long-press (`selectionchange`) bật nút `"Tạo highlight"` -> mở modal 5 màu unclipped -> lưu ghi chú `"Dantrolene cap cuu"` + tag `"Dantrolene"` -> đồng bộ `KnowledgeIndex` (`1 thuật ngữ \| 1 dẫn chứng`) & `FTS5` (`4` kết quả trong `2.40 ms`) | **PASS** |
| **Tìm trong sách `Ctrl+F` & Hủy batch gõ nhanh** | Có dấu / không dấu + hủy batch cũ không nghẽn UI | Windows sau vá: `"duong tho kho"` trả `2 / 10` (submit sau debounce), đóng sạch qua `closeSearchBar()` (`Escape`/toggle); kiểm thử đơn vị mới cho `onCompositionEnd` IME & `Escape`; kết hợp kiểm chứng AVD nền tảng (`"duong tho kho"` `1 / 10`, gõ nhanh chốt `"sevoflurane"` `1 / 11`) | **PASS** |
| **QBank Preview + `aho-corasick` + Evidence Split / 72% Bottom Sheet** | Gạch chân `< 1 ms`, đọc dẫn chứng, mở trang PDF & nhảy trích dẫn | Benchmark cô lập `7` test [`knowledge_index_tests`](../../crates/ash-core/tests/knowledge_index_tests.rs) `--release` (`0.03 s`, stem `< 1 ms`, Mục 2) + Windows Split Pane sau vá (`SL2-Q1` gạch chân `Dantrolene` -> `"Mở trang PDF · tr. 7"` -> `Trang PDF 7`); AVD sau vá (`SL2-Q1` gạch chân `Dantrolene` từ touch highlight -> popover -> `"Mở trang PDF · tr. 7"` mở 72% Bottom Sheet `[0,672][1080,2400]` tự cuộn thẳng tới `Trang PDF 7` `[76,1414][1005,2400]` -> `"Mở sách trong Thư viện"` nhảy tới trang 7) | **PASS** |
| **Android AVD `gmhs_qa_pixel` RAM & Ổn định** | `< 150,000 KB` `TOTAL PSS`, `0` crash `logcat` | `Android 15 / API 35` (`WebView 124.0.6367.219`); khởi động nguội sau vá `349 ms` (`WaitTime: 358 ms`); `TOTAL PSS = 97,320 KB` (`Native Heap: 23,648 KB`, `TOTAL RSS: 224,488 KB`, `WebViews: 1`); `0` crash `logcat` | **PASS** |

---

## 2. Kết quả Kiểm thử Tự động & Kiểm tĩnh (`scripts/verify-slice2-release.ps1`)

Kịch bản [verify-slice2-release.ps1](../../scripts/verify-slice2-release.ps1) kiểm tra rõ công cụ `cargo` / `rustc`, tự động tạm gỡ `Env:CI` quanh `npm test -- --run` (và khôi phục trong `finally` để tương thích `Vitest v5.1.2`), bắt buộc `dist/` có ít nhất `1` tệp `.woff2` và `0` CDN ngoài, chạy toàn bộ unit/integration test đa ngôn ngữ và gọi [verify-slice0-release.ps1](../../scripts/verify-slice0-release.ps1):

| Bộ kiểm thử / Công cụ | Lệnh thực thi | Kết quả |
|---|---|---|
| `ash-app` (`protocols` + `commands::slice1` + `commands::library` + `win_dialog` + `desktop_root_tests`) | `cargo test --workspace` | `31 passed; 0 failed` (`0.59s`) |
| `ash-core` (`db`, `qbank`, `svg`, `backup`, `library`, `knowledge`, `time`) | `cargo test --workspace` | `66 passed; 0 failed` (`19` unit `0.08s` + `7` `backup_restore_tests` `2.28s` + `4` `db_schema_and_fts_tests` `0.04s` + `5` `gmhs_importer_tests` `1.01s` + `3` `gmhs_zip_validation_tests` `0.31s` + `7` `knowledge_index_tests` `0.04s` + `5` `library_store_tests` `0.09s` + `11` `pdf_engine_tests` `1.13s` + `2` `qbank_preview_tests` `0.17s` + `3` `svg_renderer_tests` `4.54s`) |
| `ash-storage` (`secrets_and_atomic_tests` + `storage_guard_tests`) | `cargo test --workspace` | `8 passed; 0 failed` (`3` `0.02s` + `5` `0.00s`) |
| `ash-android-bridge` (Rust + Kotlin JVM JUnit) | `cargo test --workspace` & `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --rerun-tasks --no-daemon` | `0` Rust test; Kotlin JUnit `4 tests, 0 skipped, 0 failures` (`TEST-app.anesthesiastudyhub.bridge.AshAndroidBridgeUnitTest.xml`, `BUILD SUCCESSFUL`) |
| Frontend (`Vitest v5.1.2`) | `npm test -- --run` | `7` tệp, `42 passed (42)` (`1.57s`): `protocol.test.ts` (`3`), `selectionRects.test.ts` (`2`), `keyboard.test.ts` (`4`), `TermHighlightedText.test.tsx` (`2`), `AppShellAndPalette.test.tsx` (`5`), `QBankPreviewAndEvidence.test.tsx` (`10`), `PdfReaderPane.test.tsx` (`16`) |
| Rust Linter | `cargo clippy --workspace --all-targets -- -D warnings` | `0` warnings, exit `0` |
| TypeScript | `npx tsc --noEmit` | Exit `0` |
| Production Web Bundle | `npm run build` | `DIST_OFFLINE_PASS=True files=11 woff2=8 totalBytes=561552` (`dist/index.html` `0.77 kB`, `index-Cf56qzM0.css` `48.11 kB`, `index-B93owwfj.js` `382.08 kB`, `8` `.woff2`, `0` CDN) |
| Benchmark PDFium biên dịch Release | `cargo test --release -p ash-core --test pdf_engine_tests -- --nocapture` | `11 passed; 0 failed` trong **`0.10 s`** |
| Benchmark `aho-corasick` biên dịch Release | `cargo test --release -p ash-core --test knowledge_index_tests -- --nocapture` | `7 passed; 0 failed` trong **`0.03 s`** (`scans_medical_stem_in_under_1ms_and_returns_verbatim_evidence_only` `< 1 ms`) |

---

## 3. Kết quả Script Kiểm chứng Release (`verify-slice2-release.ps1` / `verify-slice0-release.ps1`)

Kết quả raw từ lần chạy sau cùng với `$env:CI = '1'; .\scripts\verify-slice2-release.ps1`:

```text
DIST_OFFLINE_PASS=True files=11 woff2=8 totalBytes=561552
ELF_OK lib/arm64-v8a/libash_app.so loads=4 align>=0x4000
ELF_OK lib/arm64-v8a/libpdfium.so loads=3 align>=0x4000
WIN_EXE_BYTES=9687040
WIN_PDFIUM_BYTES=7867392
WIN_BYTES=17554432 (limit=23068672)
APK_ARM64_PATH=D:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
APK_ARM64_BYTES=19269611 (limit=25165824)
ELF_16KB_PASS=True
MANIFEST_HARDENING_PASS=True
SLICE2_VERIFY_PASS=True
```

- **Xác minh SHA-256 `jniLibs` sau đóng gói APK Release (đã thay symlink bằng tệp `.so` thật và chạy `gradlew :app:assembleArm64Release :app:assembleX86_64Release -x rustBuildArm64Release -x rustBuildX86_64Release --no-daemon`):**
  - `arm64-v8a`: `app-arm64-release.apk` = **`19,269,611`** bytes (`18.38 MiB`, dư `5.62 MiB` dưới trần `24 MiB`):
    - `lib/arm64-v8a/libash_app.so`: `10,856,216` B, `MATCH=True` (`sha256: 393c11994d2018f26c0a9da69eccd5cc6ef3903e42492aa90824672ed318cd52`).
    - `lib/arm64-v8a/libpdfium.so`: `6,778,920` B, `MATCH=True` (`sha256: b3f33d0b952bd6b666885a8f8e600bd8fdb58e9a4cf67d2e335ecb8fd20cf6ff`).
  - `x86_64` (phục vụ AVD `gmhs_qa_pixel`): `app-x86_64-release.apk` = **`20,692,205`** bytes (`19.73 MiB`):
    - `lib/x86_64/libash_app.so`: `11,931,576` B, `MATCH=True` (`sha256: 272c5242f64b0caa73b9fbc64b349dddee12a086db6d670ca8b552aa41e156a1`).
    - `lib/x86_64/libpdfium.so`: `7,120,176` B, `MATCH=True` (`sha256: 3d5d6ca3dd658ec50b23dc0bd5c775cf1e2e80a8afe07d9ee8137150bfbe71e4`).
- **Windows x64 Release:** `ash-app.exe` (`9,687,040` B) + `pdfium.dll` (`7,867,392` B) = **`17,554,432`** bytes (`16.74 MiB`, dư `5.26 MiB` dưới trần `22 MiB`).

---

## 4. Số liệu Thực nghiệm Hai Nền tảng với Bộ Kiểm thử Slice 2 Tổng hợp

- **Bộ PDF & GMHS kiểm thử (gitignored dưới `data/tmp/`):**
  - `data/tmp/miller_slice2_qa.pdf` (`14` trang, font nhúng `Arimo-Regular.ttf` Type0 + `ToUnicode`, `/PageLabels` `i–ii` và `1–12`, `/Outlines` 4 chương, chứa các đoạn văn lâm sàng `"Dantrolene"`, `"Đường thở khó"`, `"Propofol"`, `"Sevoflurane"`).
  - `data/tmp/gmhs_slice2_qa.zip` (`catalogId = GMHS-SLICE2-QA`, `5` câu hỏi `SL2-Q1..SL2-Q5`, `1` case `SL2-CASE` 3 bước, `2` tệp SVG; `SL2-Q1` gắn `referenceSource = "Miller's Anesthesia, 9th ed., tr. 5"`, `SL2-Q3` gắn `tr. 6`, `SL2-Q2` gắn `tr. 1`).

### 4.1 Windows x64 Release (`target\release\ash-app.exe --ash-project-root data\tmp\qa_win_root`)

Kiểm chứng lại sau cụm vá trên cửa sổ WebView2 phát hành qua Windows UI Automation (`UIAutomationClient`) và sự kiện Win32 thật (`#32770` `GetOpenFileNameW`, `WM_LBUTTONDOWN/WM_MOUSEMOVE/WM_LBUTTONUP`, `WM_KEYDOWN`):

- **Khởi động nguội tới giao diện sẵn sàng:** **`522 ms`** (`WIN_COLD_READY_MS=522`).
- **Nhập PDF qua Win32 `#32770` & mở trang đầu:**
  - Nhập `miller_slice2_qa.pdf`, sao chép SHA-256 + SQLite + mở PDFium + dựng `Trang PDF 1`: **`2,807 ms`** (`WIN_IMPORT_OPEN_MS=2807`), **`0` lỗi `book is not open`** (`WIN_ZERO_PREOPEN_ERRORS=True`).
  - Nhảy mục lục `Chương 3: Tăng thân nhiệt ác tính` -> hiển thị `Trang PDF 7` (`WIN_TOC_JUMP_OK=True`).
  - Nhảy nhãn trang in `"ii"` -> `Trang PDF 2` và `"5"` -> `Trang PDF 7` (`WIN_PRINTED_LABELS_OK=True`).
  - Phóng to **`200%`** -> chế độ **`Quad 2×2`** hiển thị `Trang 7 góc 1-1` (`WIN_QUAD_200_OK=True`).
- **Highlight chuột + Ghi chú Việt + `term_tags` + Tìm trong sách `Ctrl+F`:**
  - Kéo chuột chọn văn bản trên `Trang PDF 7` -> mở modal highlight -> chọn `Xanh ngọc`, nhập ghi chú `"Phác đồ cấp cứu tăng thân nhiệt ác tính đường thở khó với Dantrolene 2.5 mg/kg"`, gắn `term_tags` `["Dantrolene", "Đường thở khó"]` -> lưu thành công (`Ghi chú (1)`, `WIN_HIGHLIGHT_OK=True`).
  - Bật `Tìm trong sách (Ctrl+F)` với `"duong tho kho"` -> `WIN_BOOK_SEARCH_HITS=2 / 10` và đóng thanh tìm kiếm sạch sẽ (`WIN_BOOK_SEARCH_OK=True`). (Kiểm thử nền tảng trước vá cũng đã xác nhận truy vấn có dấu `"Đường thở khó"` `1 / 10` và gõ nhanh `35 ms` chốt `1 / 13`.)
- **Cài đặt, `GMHS v1`, `FTS5`, An toàn phím tắt & QBank Split Pane:**
  - Nhập `gmhs_slice2_qa.zip` -> `Questions: 5` (`WIN_GMHS_IMPORT_OK=True`).
  - Tìm `FTS5` `"đường thở khó"` -> **`FTS5 trả 4 kết quả trong 2.20 ms`**.
  - Kiểm tra an toàn phím tắt trong `#settings-telex-input` với `WM_KEYDOWN` (`1,2,h,c`): **`Hits: 0 (—)`** (`WIN_TELEX_GUARD_OK=Hits: 0 (—)`).
  - Mở `QBank Preview` (`SL2-Q1`) -> bấm nút thuật ngữ gạch chân `"Dantrolene"` -> bấm `"Mở trang PDF · tr. 7"` -> mở Desktop Split Pane hiển thị `Trang PDF 7` (`WIN_QBANK_SPLIT_OK=True`).
  - Tự kiểm tra `SVG Arimo` và `Windows DPAPI` được bao phủ tự động trong 31 unit test `ash-app` (và đã kiểm thử E2E trực tiếp tại đợt đo `d3a022c`: `SVG Arimo OK: 480x180 px, 9408 B`, `DPAPI PASS`, `Backup 48644 B trong 50.6 ms`).
- **RAM tiến trình đích (`Get-Process` cuối phiên QA):**
  - `ash-app.exe`: **`WorkingSet64 = 85,069,824` B (`81.13 MiB`)**, **`PrivateMemorySize64 = 21,266,432` B (`20.28 MiB`)** (tương đương mức nền `d3a022c`; các tiến trình `msedgewebview2` dùng chung toàn hệ thống ghi nhận `18` tiến trình tổng hợp trên máy trạm phát triển).

### 4.2 Android AVD `gmhs_qa_pixel` (`x86_64`, `Android 15 / API 35`, `WebView 124.0.6367.219`)

Kiểm chứng lại trực tiếp trên `app-x86_64-release.apk` (`20,692,205` bytes) sau cụm vá bằng `adb` + `uiautomator dump`:

- **Khởi động nguội sau vá (`adb shell am start -W`):** **`TotalTime: 349 ms`**, `WaitTime: 358 ms`; **`0` thông báo lỗi `book is not open`**.
- **An toàn vùng tai thỏ / `StatusBar` & Khung cuộn `< 768px`:**
  - `.mobile-topbar` sử dụng `env(safe-area-inset-top, 0px)` dưới `enableEdgeToEdge()`: các nút đầu trang nằm gọn tại tọa độ `[651,136][779,267]`, `[787,136][916,267]`, `[924,136][1052,267]` (`top = 136`, nằm hoàn toàn dưới `StatusBar` `y = 0..128`).
  - Các nút thao tác chạm hẹp trên di động đạt chuẩn `>= 48x48dp`: nút tìm kiếm `[346,782][475,910]` (`49.1×48.8dp`), nút xóa `[840,855][984,987]` (`54.8×48.8dp`).
  - Mục lục khôi phục ngay sau khởi động nguội (`Chương 1..4` qua `onBookOpened` -> `libraryGetToc`); chạm `Chương 1` tự đóng drawer và cuộn thẳng tới `Trang PDF 3` (`[76,971][1005,2173]`); nhập nhãn trang in `"5"` cuộn thẳng tới `Trang PDF 7` (`[76,1115][1005,2320]`).
- **Tạo Highlight 5 màu bằng chạm (`selectionchange`) -> `KnowledgeIndex` -> `FTS5` -> Mobile 72% Bottom Sheet:**
  - Long-press văn bản trên trang PDF kích hoạt `selectionchange` và hiển thị nút nổi **`"Tạo highlight"`** tại `[677,955][1008,1086]`.
  - Chạm `"Tạo highlight"` mở hộp thoại tạo highlight `[31,934][1050,2010]` đầy đủ 5 màu với nút `Hủy` (`[73,1921][204,2050]`) và `Lưu highlight` (`[223,1921][522,2050]`) hiển thị trọn vẹn không bị cắt dưới mép màn hình.
  - Lưu ghi chú `"Dantrolene cap cuu"` gắn thẻ `"Dantrolene"` -> tự động cập nhật `KnowledgeIndex` (`1 thuật ngữ | 1 dẫn chứng`) và `FTS5` trả **`4 kết quả trong 2.40 ms`**.
  - Mở `QBank Preview` (`SL2-Q1`) -> thuật ngữ `"Dantrolene"` từ touch highlight được gạch chân -> chạm `"Dantrolene"` mở Mobile Bottom Popover -> chạm `"Mở trang PDF · tr. 7"` mở **Mobile 72% Bottom Evidence Sheet** (`[0,672][1080,2400]`) cuộn thẳng tới **`Trang PDF 7`** (`[76,1414][1005,2400]`) -> chạm `"Mở sách trong Thư viện"` nhảy về Thư viện đúng `Trang PDF 7` (`[76,968][1005,2173]`).
  - Các hạng mục ổn định bổ sung (`200%` Quad-tile `0-0..1-1`, hủy batch `Ctrl+F` `"sevoflurane"` `1 / 11`, `AndroidKeyStore AES-256-GCM`, `Backup` ZIP, `SVG Arimo`) đã được xác nhận ở đợt đo nền tảng `d3a022c` trên cùng thiết bị.
- **RAM (`adb shell dumpsys meminfo app.anesthesiastudyhub.rs`) & Logcat sau vá:**
  - Cuối phiên QA sau vá: **`TOTAL PSS = 97,320 KB`** (`Native Heap: 23,648 KB`, `TOTAL RSS: 224,488 KB`, `WebViews: 1`) — thấp hơn nhiều dưới ngưỡng `150,000 KB`.
  - `adb logcat -d -b crash`: **`0` crash**.

---

## 5. Tổng kết Các Điểm Đã Xử lý Sau Kiểm duyệt & Trạng thái Cổng Slice 2

Toàn bộ `4` phát hiện Android WebView ở đợt đo `d3a022c` cùng các góp ý kiểm duyệt toàn nhánh đã được vá dứt điểm và kiểm chứng lại trên thiết bị thật lẫn bộ test tự động:

1. **Tạo Highlight bằng thao tác chạm & chọn nội trang ([PdfPageCanvas.tsx](../../src/features/library/PdfPageCanvas.tsx), [PdfReaderPane.tsx](../../src/features/library/PdfReaderPane.tsx)):**
   - Sửa `extractPageSelectionPayload` yêu cầu cả `startContainer` lẫn `endContainer` thuộc cùng `textLayer`; lắng nghe `selectionchange` / `touchend` trên di động để hiện nút `"Tạo highlight"` phía trên vùng cuộn và bắt payload tại `onPointerDown` trước khi Android WebView thu gọn vùng chọn; tự động xóa `window.getSelection()` khi mở/đóng/lưu hộp thoại highlight.
2. **Loại bỏ race condition `book is not open` & `libraryGetToc` ([PdfReaderPane.tsx](../../src/features/library/PdfReaderPane.tsx), [LibraryView.tsx](../../src/features/library/LibraryView.tsx), [MobileEvidenceSheet.tsx](../../src/features/knowledge/MobileEvidenceSheet.tsx), [QBankPreviewView.tsx](../../src/features/qbank-preview/QBankPreviewView.tsx)):**
   - Chặn mount `<PdfPageCanvas>` cho tới khi `openedBookKey === book.id`, kích hoạt `onBookOpened` để tải mục lục sau khi `libraryOpenBook` hoàn tất, và bỏ gỡ mount `<PdfReaderPane>` khi gặp lỗi đọc trang không nghiêm trọng.
3. **Đệm `StatusBar` trên `.mobile-topbar` & Khóa chiều cao khung cuộn `< 768px` ([tokens.css](../../src/styles/tokens.css), [LibraryView.tsx](../../src/features/library/LibraryView.tsx)):**
   - Thêm `env(safe-area-inset-top, 0px)` cho `.mobile-topbar`, đặt `height: 100dvh; overflow: hidden` cho `.ash-shell` và `min-height: 0` cho `.main-stage`, đưa `.keycap`/button base vào `@layer components` để ẩn gọn phần tử desktop-only trên mobile và giúp các thao tác nhảy TOC / trang in / Evidence Sheet cuộn thẳng tới trang đích.
4. **Sửa IME `Ctrl+F`, kích thước chạm `>= 48dp`, truy cập ẩn chrome & khóa đồng bộ `KnowledgeIndex` ([PdfReaderPane.tsx](../../src/features/library/PdfReaderPane.tsx), [LibrarySidebar.tsx](../../src/features/library/LibrarySidebar.tsx), [AppShell.tsx](../../src/app/AppShell.tsx), [library.rs](../../src-tauri/src/commands/library.rs)):**
   - Gọi lại debounce tìm kiếm trong `onCompositionEnd`, thống nhất `closeSearchBar()` qua `Escape`/nút đóng, đảm bảo `min-w-12 min-h-12` và nút `"Hủy"` khi đổi tên bookmark, bổ sung `visibility: hidden` + `aria-hidden`/`inert` khi ẩn thanh điều hướng di động, và thêm `knowledge_refresh_lock: Arc<Mutex<()>>` chống ghi đè đồng thời khi dựng lại `KnowledgeIndex`.
5. **Trạng thái Cổng Slice 2:**
   - **PASS toàn bộ** trên cả Windows x64 Release lẫn Android `arm64-v8a` / `x86_64` (`Android 15 / API 35`), sẵn sàng hợp nhất nhánh `feat/slice-2-pdf-library-knowledge`.
