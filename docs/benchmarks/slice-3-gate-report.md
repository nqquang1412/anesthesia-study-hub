# Báo cáo Nghiệm thu Cổng Slice 3 (Dual-Platform Gate Verification)

> **Ngày đo đạc:** `2026-12-10` (cập nhật sau cụm vá Final Whole-Branch Review `14bec42`)
> **Nhánh & Commit đã kiểm chứng:** `feat/slice-3-workbench-clinical-fsrs-flashcards` · `14bec42` (`fix(slice3): address final review findings across flashcards, strict exam, and EXIF rotation`, tiếp nối bản kiểm chứng thực địa `ff13643` & `af88b5b`)
> **Môi trường phát triển đã xác minh:** `rustc 1.100.1 (20ddd0171 2026-11-25)`, `cargo 1.100.1 (3acc79c0c 2026-11-05)`, `Node v24.22.1`, `TypeScript 5.9.3`, `Vitest v5.1.2`, `Vite v8.4.2`, `Android NDK 28.2.13676358`, `Gradle 9.9.2`, `PDFium` (`win-x64/pdfium.dll`, `android-arm64/libpdfium.so`, `android-x64/libpdfium.so`), `rusqlite 0.35.0` (`SQLite` + `FTS5`, `Schema v1` `33` bảng `STRICT`), `aho-corasick 1.1.5`, `resvg 0.50.0` + font `Arimo`.

---

## 1. Bảng Tổng hợp Tiêu chí Cổng Slice 3

| Tiêu chí cổng (`Gate`) | Ngưỡng yêu cầu | Kết quả đo thực tế (`14bec42`) | Trạng thái |
|---|---|---|---|
| **Dung lượng Windows Release** (`ash-app.exe` + `pdfium.dll`) | `<= 23,068,672` B (`22 MiB`) | `18,202,112` B (`10,334,720` + `7,867,392`, `17.36 MiB`) | **PASS** |
| **Dung lượng Android `arm64-v8a` Release APK** | `<= 25,165,824` B (`24 MiB`) | `19,990,507` B (`19.06 MiB`, gồm `libash_app.so` `11,568,728` B + `libpdfium.so` `6,778,920` B) | **PASS** |
| **Căn chỉnh ELF `16 KiB` (`arm64-v8a`)** | `100%` segment `LOAD` `>= 0x4000` | `libash_app.so` (4 `LOAD`), `libpdfium.so` (3 `LOAD`) đều `>= 0x4000` (`ELF_16KB_PASS=True`) | **PASS** |
| **Android Manifest Hardening & Zero Permissions** | `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền Camera/Storage | `MANIFEST_HARDENING_PASS=True` (`0` quyền cấm; Photo Picker & `FileProvider` chạy live) | **PASS** |
| **Kiểm thử tự động & Đóng gói offline (`verify-slice3-release.ps1`)** | `0` lỗi test/clippy/tsc, `0` CDN ngoài | `126` Rust (`37` + `80` + `9`) + `6` Kotlin JUnit + `74` Vitest (`12` tệp) PASS; `clippy` `0` warning; `dist/` `11` tệp (`670,917` B, `8` `.woff2`, `0` CDN) | **PASS** |
| **FSRS-5 thuần Rust, `RatingAdvisor`, `QuestionFocusStopwatch` & Session Engine** | Benchmark `--release` sạch & không khóa sai | `srs_fsrs5_tests` (`5`, `0.07 s`), `qbank_session_tests` (`4`, `0.08 s`), `flashcards_store_tests` (`4`, `0.27 s`), `knowledge_index_tests` (`7`, `0.03 s`), `pdf_engine_tests` (`11`, `0.09 s`) | **PASS** |
| **Windows x64 Release E2E (`4-Pillar`, `CommandPalette`, `Split PDF`, `Strict Exam`, `Flashcards`)** | Khởi động nhanh, mọi luồng Tutor/Exam/Flashcards/`ashmedia://` thật PASS | Khởi động nguội trên `14bec42`: `795 ms`; `WIN_STRICT_EXAM_HIDDEN_COUNT=0`; `Split PDF` `Ctrl+\` + tự thu gọn sidebar + nhảy trích dẫn `tr. 5 -> Trang PDF 7`; `ashmedia://` + `Space` lật + `3` chấm; `WorkingSet64 = 87,769,088` B (`83.70 MiB`) | **PASS** |
| **Android AVD `gmhs_qa_pixel` (`Android 15 / API 35`)** | Khởi động ổn, `TOTAL PSS < 150,000 KB`, `0` crash `logcat`, `MobileEvidenceSheet`, Photo Picker, chạm lật + vuốt 4 hướng | Kiểm chứng E2E thực địa trên `ff13643`: `TotalTime: 278 ms` (`WaitTime: 291 ms`), `TOTAL PSS = 83,678 KB` (`TOTAL RSS = 220,124 KB`), `0` crash, Photo Picker `slice3_qa_image.png` + `ashmedia://`, chạm `<= 6 px` lật + vuốt phải thực thi FSRS `Đến hạn: 1 -> 0`. Trên `14bec42`: biên dịch lại APK `arm64-v8a` & `x86_64` khớp SHA-256 + `6` test Kotlin JUnit PASS + `SLICE3_VERIFY_PASS=True` | **PASS** |

---

## 2. Kết quả Kiểm thử Tự động & Kiểm tĩnh ([scripts/verify-slice3-release.ps1](../../scripts/verify-slice3-release.ps1))

Kịch bản [verify-slice3-release.ps1](../../scripts/verify-slice3-release.ps1) gọi `scripts/dev-env.ps1`, chạy toàn bộ bộ kiểm thử Rust, Clippy `-D warnings`, Vitest (`$env:CI` được tạm gỡ trong `try/finally`), `tsc --noEmit`, `vite build`, kiểm tra gói `dist/` 100% offline (`>= 1` `.woff2` và `0` tham chiếu CDN ngoài), `:ash-android-bridge:testDebugUnitTest` và [verify-slice0-release.ps1](../../scripts/verify-slice0-release.ps1):

| Bộ kiểm thử / Công cụ | Lệnh thực thi | Kết quả quan sát trên `14bec42` |
|---|---|---|
| `ash-app` (`protocols`, `commands::{slice1,library,study,flashcards}`, `win_dialog`, `desktop_root_tests`) | `cargo test --workspace` | `37 passed; 0 failed` (`0.62s`, gồm `strict_exam_blocks_qbank_fts_and_preview_ipc_until_exam_expires_or_submits`) |
| `ash-core` (`lib` + 12 tệp integration test gồm `srs_fsrs5_tests`, `qbank_session_tests`, `flashcards_store_tests`) | `cargo test --workspace` | `80 passed; 0 failed` (`20` unit `0.07s` + `7` `backup_restore_tests` `2.31s` + `4` `db_schema_and_fts_tests` `0.04s` + `4` `flashcards_store_tests` `0.41s` + `5` `gmhs_importer_tests` `1.01s` + `3` `gmhs_zip_validation_tests` `0.29s` + `7` `knowledge_index_tests` `0.04s` + `5` `library_store_tests` `0.10s` + `11` `pdf_engine_tests` `1.06s` + `2` `qbank_preview_tests` `0.18s` + `4` `qbank_session_tests` `0.30s` + `5` `srs_fsrs5_tests` `0.19s` + `3` `svg_renderer_tests` `4.55s`) |
| `ash-storage` (`secrets_and_atomic_tests`, `storage_guard_tests`) | `cargo test --workspace` | `9 passed; 0 failed` (`4` `0.03s` + `5` `0.00s`) |
| `ash-android-bridge` (Rust + Kotlin JVM JUnit) | `cargo test --workspace` & `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` | `0` Rust test; Kotlin JUnit `6 tests, 0 skipped, 0 failures` (`0.02s`, `TEST-app.anesthesiastudyhub.bridge.AshAndroidBridgeUnitTest.xml`, gồm `resolveExifTransform_mapsAllStandardExifOrientations`) |
| Frontend (`Vitest v5.1.2`) | `npm test -- --run` | `12` tệp, `74 passed (74)` (`2.25s`): `selectionRects.test.ts` (`2`), `keyboard.test.ts` (`8`), `protocol.test.ts` (`4`), `ClinicalText.test.tsx` (`2`), `useFocusStopwatch.test.ts` (`2`), `TermHighlightedText.test.tsx` (`2`), `InlineClozeDrawer.test.tsx` (`1`), `AppShellAndPalette.test.tsx` (`9`), `PdfReaderPane.test.tsx` (`16`), `WorkbenchView.test.tsx` (`11`), `cloze.test.ts` (`5`), `FlashcardsAndSwipeStack.test.tsx` (`12`) |
| Rust Linter | `cargo clippy --workspace --all-targets -- -D warnings` | `0` warnings (`4.25s`), exit `0` |
| TypeScript | `npx tsc --noEmit` | Exit `0` |
| Production Web Bundle | `npm run build` | `2236` modules (`342ms`), `DIST_OFFLINE_PASS=True files=11 woff2=8 totalBytes=670917` (`dist/index.html` `0.77 kB`, `index-JPypDhH8.css` `54.85 kB`, `index-8wK4CWAY.js` `484.71 kB`, `8` tệp `.woff2`, `0` CDN) |
| Benchmark `ash-core` biên dịch `--release` | `cargo test --release -p ash-core --test ...` | `srs_fsrs5_tests` (`5`, `0.07s`), `qbank_session_tests` (`4`, `0.08s`), `flashcards_store_tests` (`4`, `0.27s`), `knowledge_index_tests` (`7`, `0.03s`), `pdf_engine_tests` (`11`, `0.09s`) |

---

## 3. Kết quả Đóng gói Release & Xác minh Nhị phân (`14bec42`)

Kết quả raw từ `$env:CI = '1'; .\scripts\verify-slice3-release.ps1`:

```text
DIST_OFFLINE_PASS=True files=11 woff2=8 totalBytes=670917
ELF_OK lib/arm64-v8a/libash_app.so loads=4 align>=0x4000
ELF_OK lib/arm64-v8a/libpdfium.so loads=3 align>=0x4000
WIN_EXE_BYTES=10334720
WIN_PDFIUM_BYTES=7867392
WIN_BYTES=18202112 (limit=23068672)
APK_ARM64_PATH=D:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
APK_ARM64_BYTES=19990507 (limit=25165824)
ELF_16KB_PASS=True
MANIFEST_HARDENING_PASS=True
SLICE3_VERIFY_PASS=True
```

- **Windows x64 Release (`npm run tauri -- build --no-bundle`):**
  - `ash-app.exe`: **`10,334,720`** B + `pdfium.dll`: **`7,867,392`** B (`sha256: C77F05E64E9F096BF2F1259CB0223510463C895232E4AA4ECA210A4F5C972341`, khớp bản gốc trong `src-tauri/vendor/pdfium/win-x64/pdfium.dll`) = **`18,202,112`** B (`17.36 MiB`, dưới trần `22 MiB` = `23,068,672` B).
- **Android Release (`jniLibs` thay symlink bằng `.so` thật và đóng gói lại bằng `.\gradlew.bat :app:assembleArm64Release :app:assembleX86_64Release -x rustBuildArm64Release -x rustBuildX86_64Release --no-daemon`):**
  - `arm64-v8a`: `app-arm64-release.apk` = **`19,990,507`** B (`19.06 MiB`, dưới trần `24 MiB` = `25,165,824` B):
    - `lib/arm64-v8a/libash_app.so`: `11,568,728` B, `match=True` (`sha256: A924A01D258A64709A5115B6B24103926D5FB961294508A5A2CA029ED7B658BC`).
    - `lib/arm64-v8a/libpdfium.so`: `6,778,920` B, `match=True` (`sha256: B3F33D0B952BD6B666885A8F8E600BD8FDB58E9A4CF67D2E335ECB8FD20CF6FF`).
  - `x86_64` (cho AVD `gmhs_qa_pixel`): `app-x86_64-release.apk` = **`21,527,789`** B (`20.53 MiB`):
    - `lib/x86_64/libash_app.so`: `12,767,624` B, `match=True` (`sha256: 286CF25D5BA61367C6EC22BA943446F393340356A49E43EAF39319BB72D192E1`).
    - `lib/x86_64/libpdfium.so`: `7,120,176` B, `match=True` (`sha256: 3D5D6CA3DD658EC50B23DC0BD5C775CF1E2E80A8AFE07D9EE8137150BFBE71E4`).

---

## 4. Số liệu Thực nghiệm Hai Nền tảng với Bộ Kiểm thử Slice 3 Tổng hợp

- **Bộ dữ liệu kiểm thử (`data/tmp/`, gitignored):**
  - `gmhs_slice2_qa.zip` (`GMHS-SLICE2-QA`, `5` câu `SL2-Q1..SL2-Q5`, `1` case tuần tự 3 bước `SL2-CASE`, `2` SVG, `SL2-Q1` gắn `vitals` `EtCO2 = 78 mmHg` cờ `high` và `referenceSource = "Miller's Anesthesia, 9th ed., tr. 5"`).
  - `miller_slice2_qa.pdf` (`14` trang, `/Outlines` 4 chương, `/PageLabels` `i–ii` và `1–12`).
  - `slice3_qa_image.png` (`247` B PNG `<= 5 MiB`).

### 4.1 Windows x64 Release (`target\release\ash-app.exe --ash-project-root data\tmp\qa_slice3_win`, `14bec42`)

Kiểm chứng E2E trực tiếp sau cụm vá cuối `14bec42` qua Windows UI Automation (`UIAutomationClient`), `#32770` Win32 File Dialog và phím tắt Win32 `SendVk`:

- **Khởi động nguội tới 4 trụ cột sẵn sàng (`Bàn học`, `Thư viện PDF`, `Thẻ Cloze`, `Cài đặt`):** **`795 ms`** (`WIN_COLD_READY_MS=795`, `WIN_4PILLAR_SIDEBAR_OK=True`), `CommandPalette` (`Ctrl+K`) mở/đóng sạch (`WIN_COMMAND_PALETTE_OPEN=True`).
- **Nhập GMHS & PDF:** `gmhs_slice2_qa.zip` (`Sources: 1 · Releases: 1 · Modules: 2 · Lessons: 2 · Questions: 5 · Cases: 1 · SVG: 2`, `WIN_GMHS_IMPORT_OK=True`); `miller_slice2_qa.pdf` qua `#32770` (`WIN_PDF_IMPORT_OPEN_OK=True`).
- **Bàn học Tutor & Split PDF:** `Bedside Vitals` (`EtCO2 78 mmHg`, `WIN_TUTOR_VITALS_OK=True`), `Manh mối H` bôi sáng `4` thực thể (`WIN_TUTOR_KEY_CLUES_OK=True`), nộp đáp án đúng + chỉnh tay FSRS-5 `(Đã chỉnh tay)` (`WIN_TUTOR_FSRS_OVERRIDE_OK=True`), `Ctrl+\` mở Split PDF đồng thời tự thu gọn sidebar (`WIN_SPLIT_PDF_OPEN=True`, `SIDEBAR_AUTO_COLLAPSED=True`), bấm nút trích dẫn `Miller's Anesthesia, 9th ed., tr. 5` nhảy tới **`Trang PDF 7`** (`WIN_SPLIT_CITATION_JUMP_P7=True`), tạo & lưu `InlineClozeDrawer` (`WIN_INLINE_CLOZE_SAVED=True`).
- **Phòng thi nghiêm ngặt (`Strict Exam Isolation`) & Khóa ca tuần tự:** `WIN_STRICT_EXAM_HIDDEN_COUNT=0` (`Manh mối H`, `Chia đôi`, `Tạm dừng`, `Đánh giá FSRS`, `Khung tạo thẻ Cloze` bị ẩn/khóa hoàn toàn; `Thiết lập` và `CommandPalette`/`Ctrl+K` bị khóa sạch trong lúc thi), bấm bước `2/3` khi chưa khóa bước `1/3` hiển thị `Bước 2/3 đang khóa` (`WIN_EXAM_CASE_STEP2_LOCKED=True`), bấm `"Khóa bước & sang bước tiếp"` trên bước `1/3` mở khóa bước `2/3` (`WIN_EXAM_CASE_STEP2_UNLOCKED=True`), nộp bài thi chuyển sang `Exam · Xem lại` mở lại giải thích & FSRS-5 (`WIN_EXAM_REVIEW_UNLOCKED=True`, `WIN_EXAM_REVIEW_FSRS_VISIBLE=True`).
- **Flashcards, `ashmedia://` (`<= 5 MiB`) & Ôn tập bàn phím:** tạo thẻ Cloze gắn `slice3_qa_image.png` qua `"Chọn ảnh từ máy"` (`WIN_FLASHCARD_ASHMEDIA_PREVIEW=True`), tổng due lên `2` (`WIN_FLASHCARD_SAVED_DUE2=True`), nhấn `Space` lật thẻ (`WIN_FLASHCARD_SPACE_REVEAL=True`), nhấn `3` chấm `Tốt` (`WIN_FLASHCARD_RATE3_DUE1=True`) và lật thẻ thứ 2 xác nhận ảnh minh họa `ashmedia://` hiển thị trong màn ôn (`WIN_FLASHCARD_REVIEW_ASHMEDIA_IMG=True`).
- **RAM tiến trình đích (`Get-Process` cuối phiên QA):** `ash-app.exe`: **`WorkingSet64 = 87,769,088`** B (`83.70 MiB`), **`PrivateMemorySize64 = 23,277,568`** B (`22.20 MiB`) (ghi chú riêng toàn cục Windows: `18` tiến trình `msedgewebview2` dùng chung toàn hệ thống ghi nhận tổng `WorkingSet64 = 1,103,798,272` B).

### 4.2 Android AVD `gmhs_qa_pixel` (`x86_64`, `Android 15 / API 35`)

Kiểm chứng trực tiếp trên AVD `gmhs_qa_pixel` chạy ở bản `ff13643` (`app-x86_64-release.apk`), trong khi bản vá cuối `14bec42` được biên dịch lại APK đầy đủ cả hai ABI (`arm64-v8a` & `x86_64`) khớp SHA-256, vượt `6` Kotlin JUnit test (bao gồm `resolveExifTransform_mapsAllStandardExifOrientations`), `SLICE3_VERIFY_PASS=True` và kiểm chứng E2E đầy đủ trên Windows x64:

- **Khởi động nguội trên AVD (`am start -W`, `ff13643`):** **`TotalTime: 278 ms`**, `WaitTime: 291 ms`; `Floating Thumb Pill` 4 trụ cột (`Học · Thư viện · Thẻ · Cài đặt`) kích thước `49.1 dp >= 48 dp`, tách sạch vùng tai thỏ (`top = 136`, dưới `StatusBar` `Rect(0, 128 - 0, 0)`).
- **Tutor, `Bedside Vitals`, `Manh mối H`, `MobileEvidenceSheet` & `InlineClozeDrawer`:** nhập SAF `gmhs_slice2_qa.zip` (`24,319.8 ms`) & `miller_slice2_qa.pdf`; mở phiên Tutor trả lời `SL2-Q2` (`Chưa làm 5 -> 4`), bật `Manh mối H` tách span `Sevoflurane` / `EtCO2` / `Dantrolene`, xác nhận `SL2-CASE · Bước 1/3` với `Dải sinh hiệu lâm sàng` & mở khóa `Bước 2/3`; bấm `PDF` mở `MobileEvidenceSheet` chiều cao `72%` (`Miller's Anesthesia, 9th... · Trang 1`, `Thư viện`, `Đóng`), tạo và lưu `InlineClozeDrawer` vào `Bộ thẻ mặc định`.
- **Phòng thi nghiêm ngặt (`Strict Exam`) & Khóa ca tuần tự:** trong Exam (`Exam · 14:52`), `EXAM_PILL_VISIBLE=0`, `EXAM_FORBIDDEN_VISIBLE=0`; chạm bước `2/3` hiện `Bước 2/3 đang khóa · Hoàn thành bước trước để mở bước này`; nộp bài mở màn `Exam · Xem lại (0%)` hiển thị SVG `Phác đồ cấp cứu Dantrolene` và chỉnh tay 1 chạm FSRS-5 `3 · Tốt 1 ngày -> 3 · Tốt 4 ngày (Đã chỉnh tay)`.
- **Flashcards, Photo Picker `0` quyền Manifest & `SwipeableClozeStack` trên WebView thật:** mở `"Chọn từ thư viện ảnh"` gọi hệ thống Android Photo Picker (`This app can only access the photos you select`, `0` quyền Manifest), chọn `slice3_qa_image.png`, ảnh hiển thị qua `https://ashmedia.localhost/flashcard/<sha256>` ở danh sách thẻ (`[84,1890][296,2102]`) lẫn trong thẻ ôn; `4` nút chấm FSRS-5 đạt chiều cao `144 px` (`54.9 dp >= 48 dp`). Chạm `<= 6 px` lật thẻ đúng 1 lần (`Chạm thẻ để lật đáp án` -> `Thẻ đã lật đáp án, vuốt 4 hướng để chấm FSRS`) và thao tác **vuốt phải thực sự bằng chạm cảm ứng** `(542,1582 -> 882,1582)` chấm FSRS làm `Đến hạn: 1 -> 0` (`Ôn tập (0)`).
- **RAM & Độ ổn định cuối phiên AVD (`dumpsys meminfo app.anesthesiastudyhub.rs`):** **`TOTAL PSS = 83,678 KB`** (`Native Heap: 21,228 KB`, `TOTAL RSS: 220,124 KB`, `WebViews: 1`) — thấp hơn nhiều ngưỡng `< 150,000 KB`; `adb logcat -d -b crash`: **`0` crash**.

---

## 5. Điểm Sửa Lỗi Phát Hiện Trong Kiểm Thử Thực Địa & Kiểm Duyệt Toàn Nhánh

1. **Sửa lỗi vuốt 4 hướng `SwipeableClozeStack` trên Android WebView ([ff13643](../../src/features/flashcards/SwipeableClozeStack.tsx)):** Khi chạy kiểm thử chạm thực tế trên `gmhs_qa_pixel`, `.swipe-front-card` chưa khai báo `touch-action` nên Chromium WebView chiếm quyền cuộn và phát `pointercancel` khi vuốt. Bản vá đặt `touch-action: pan-y` trước khi lật, chuyển sang `touch-action: none; user-select: none` khi đã lật đáp án và giải phóng an toàn `releasePointerCapture` khi `hasPointerCapture` hợp lệ; đã xác nhận vuốt phải chấm FSRS thành công trên AVD.
2. **Đợt vá tổng hợp sau Final Whole-Branch Review ([14bec42](../../crates/ash-core/src/flashcards/store.rs)):**
   - **Cho phép sửa thẻ gắn highlight đã xóa mềm ([flashcards/store.rs](../../crates/ash-core/src/flashcards/store.rs)):** `update_flashcard` giữ nguyên `source_highlight_id` cũ dù `library_highlights.deleted_at_ms IS NOT NULL`, trong khi vẫn chặn gán `source_highlight_id` mới đã bị xóa mềm.
   - **Khép kín `Strict Exam Isolation` đa lớp ([qbank/session.rs](../../crates/ash-core/src/qbank/session.rs), [slice1.rs](../../src-tauri/src/commands/slice1.rs), [library.rs](../../src-tauri/src/commands/library.rs), [App.tsx](../../src/App.tsx), [AppShell.tsx](../../src/app/AppShell.tsx), [WorkbenchView.tsx](../../src/features/workbench/WorkbenchView.tsx)):** bổ sung `has_active_in_progress_exam` quét hết hạn trước khi kiểm tra, loại bỏ hit `qbank_question` khỏi `qbank_search_fts` và chặn `qbank_get_preview_question` khi đang thi; khóa `CommandPalette`/`Ctrl+K`, ẩn nút `Thiết lập`, ngăn `selectedQuestionId` xếp hàng redirect sau nộp bài và bổ sung chặn phím tắt khi `dialog[open]` đang mở.
   - **Bảo toàn hướng xoay EXIF ảnh camera Android `> 5 MiB` ([MediaCaptureValidators.kt](../../crates/ash-android-bridge/android/src/main/kotlin/app/anesthesiastudyhub/bridge/MediaCaptureValidators.kt), [AshMediaCapturePlugin.kt](../../crates/ash-android-bridge/android/src/main/kotlin/app/anesthesiastudyhub/bridge/AshMediaCapturePlugin.kt)):** đọc `ExifInterface.TAG_ORIENTATION` (`1..8`) và áp dụng `Matrix` xoay/lật trước khi nén lại JPEG.
   - **Phân trang duyệt thẻ Cloze & tự cuộn tới thẻ đích ([FlashcardsView.tsx](../../src/features/flashcards/FlashcardsView.tsx)):** thay giới hạn tĩnh `200` bằng phân trang lookahead `limit + 1` kèm nút `"Tải thêm thẻ"`, tự xóa lọc & mở rộng trang khi nhảy `initialCardId` vượt quá thẻ `#200` và cuộn tới `[data-focused-card="true"]`.
- **Trạng thái Cổng Slice 3:** **PASS toàn bộ** trên cả Windows x64 Release lẫn Android `arm64-v8a` / `x86_64`, sạch kiểm duyệt toàn nhánh và sẵn sàng kết thúc nhánh `feat/slice-3-workbench-clinical-fsrs-flashcards`.
