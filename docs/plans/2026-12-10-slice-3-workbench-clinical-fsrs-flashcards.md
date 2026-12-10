# Slice 3: Bàn học Chia đôi, Clinical Desk & Unified FSRS-5 + Flashcards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng hoàn chỉnh **Bàn học Chia đôi Desktop 50/50** (`Split View`, `Ctrl+\`, `Alt+S`), **Clinical Desk** (Tutor & Exam bền vững theo UTC deadline với **Phòng thi nghiêm ngặt**, `Bedside Vitals`, manh mối `H`, ca lâm sàng tuần tự khóa bước, tra cứu thuật ngữ `aho-corasick` + **Superhuman Bottom Dock**), và phân hệ **Unified FSRS-5 + Flashcards** (thuật toán FSRS-5 thuần Rust 19 trọng số + `FsrsEngine::replay`, `QuestionFocusStopwatch`, `RatingAdvisor`, bộ thẻ `Basic`/`Cloze`, tạo Cloze tại chỗ từ highlight PDF, gắn ảnh `<= 5 MiB` qua `ashmedia://` + `AshMediaCapturePlugin` 0 quyền Manifest trên Android + chồng thẻ Cloze vuốt 4 hướng trên Mobile), hợp nhất vào vỏ **4 Trụ cột** và vượt qua toàn bộ tiêu chí Cổng Slice 3 trên cả Windows x64 và Android.

**Architecture:** Mở rộng `ash-core` thêm 2 phân hệ thuần Rust (`srs` và `flashcards`) cùng `qbank::session` mà **không thêm bất kỳ crate hay thư viện npm nặng nào** và **giữ nguyên 100% Schema v1 (`anesthesia.sqlite` `user_version = 1`, `33` bảng `STRICT`)**. Động cơ `FsrsEngine` lưu lịch sử bất biến trong `srs_review_logs` (hỗ trợ `supersedes_log_id` dạng chuỗi nối 1-1 tương thích chỉ mục `uq_srs_review_logs_supersedes`), `qbank::session` kiểm soát trạng thái Tutor/Exam và áp dụng **Phòng thi nghiêm ngặt** ở cấp backend trước khi trả payload về UI, `flashcards` kiểm tra magic-byte/kích thước PNG/JPEG/WebP thuần Rust (`<= 5 MiB`, `1..=8192 px`) và đồng bộ tức thì vào `search_fts` + `KnowledgeIndex` + `sync_tombstones` 180 ngày. Trên Android, `AshMediaCapturePlugin.kt` dùng Photo Picker & `ACTION_IMAGE_CAPTURE` qua `FileProvider` với `0` quyền Camera/Storage trong `AndroidManifest.xml`; trên Frontend, `WorkbenchView` thay `QBankPreviewView` làm trục học tập trung tâm kết hợp `PdfReaderPane` và `FlashcardsView`.

**Tech Stack:** Rust `1.100.1` (edition 2024), `rusqlite 0.35` (`bundled` + `FTS5`), `aho-corasick 1.1.5`, `sha2 0.11`, `unicode-normalization 0.1`, `uuid 1`, `windows-sys 0.61` (`Win32_UI_Controls_Dialogs`), `tauri 2`, Kotlin (`androidx.activity:activity-ktx`, `FileProvider`), React `19.3`, TypeScript `5.8`, Tailwind CSS `v4`, `lucide-react`, Vitest `5.1` + jsdom.

**Spec:** [docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md](../specs/2026-12-09-anesthesia-study-hub-rs-design.md)
**Slice 2 Approved Gate:** [docs/benchmarks/slice-2-gate-report.md](../benchmarks/slice-2-gate-report.md)
**Locked UI Prototype:** [docs/design/ash_rs_4pillar_prototype.html](../design/ash_rs_4pillar_prototype.html)

---

## Quyết định Thiết kế Slice 3 Đã Chốt (Approaches)

1. **Phòng thi nghiêm ngặt (`Strict Exam Isolation`, PO chọn Phương án 1):** Khi `mode == 'exam' && status == 'in_progress'`, backend **lược bỏ hoàn toàn** `key_info_phrases`, `stem_term_spans`, `key_learning_term_spans`, `is_correct`, `rationale`, `attending_tip`, `key_learning_point`, `reference_source` và `srs`; UI **khóa/ẩn** Split PDF, Term Popover, Mobile Evidence Sheet và `Floating Thumb Pill` cho tới màn **Xem lại sau khi nộp**. Với ca lâm sàng tuần tự trong Exam, bước `k > 1` bị khóa cho tới khi người dùng bấm `"Khóa bước & sang bước tiếp"` (`lock_exam_case_step`) trên bước `k - 1` (và không quay lại sửa bước đã khóa).
2. **Thuật toán FSRS-5 & Bộ kiểm tra ảnh thuần Rust (`0` crate mới):** Cài trực tiếp FSRS-5 19 trọng số + `FsrsEngine::replay` và bộ đọc header PNG/JPEG/WebP trong `ash-core` để giữ chặt ngưỡng dung lượng phát hành Windows (`<= 22 MiB`) và Android `arm64-v8a` APK (`<= 24 MiB`, hiện `18.38 MiB`).
3. **Chọn/chụp ảnh Flashcard Android `0` quyền Manifest (`AshMediaCapturePlugin.kt`):** Photo Picker (`ACTION_PICK_IMAGES` trên API 33+, fallback `ACTION_OPEN_DOCUMENT`) + Camera (`MediaStore.ACTION_IMAGE_CAPTURE` qua `FileProvider` đã cấu hình sẵn, tự giảm cỡ/nén JPEG về `<= 5 MiB`), không khai báo `CAMERA`/`READ_MEDIA_*` trong `AndroidManifest.xml`; Windows dùng Win32 `GetOpenFileNameW` + dán ảnh từ clipboard.
4. **Cấu trúc điều hướng AppShell Slice 3:** Thay `QBank Preview` bằng `Bàn học` (`workbench`); thanh `Floating Thumb Pill` di động hiển thị **`Học · Thư viện · Thẻ · Cài đặt`** (`>= 48×48dp`), tự ẩn khi đọc PDF toàn màn hình và khi đang thi `Exam`.

---

## Global Constraints

- Công cụ đã xác minh: `rustc 1.100.1`, `cargo 1.100.1`, `Node v24.22.1`, `JDK 25`, `Android SDK 36.0.0`, `NDK 28.2.13676358` (luôn dot-source `scripts/dev-env.ps1` trước mọi lệnh Android; tạm gỡ `$env:CI` quanh `npm test -- --run` cho Vitest `5.1.2`).
- Duy trì 100% ngưỡng phát hành: Windows Release (`.exe` + `pdfium.dll`) `<= 23,068,672` bytes (`22 MiB`); Android `arm64-v8a` Release APK `<= 25,165,824` bytes (`24 MiB`); `100%` segment `LOAD` của mọi `.so` đạt `Align >= 0x4000` (`16 KiB`); `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền Camera/Storage trong `AndroidManifest.xml`; Android AVD `TOTAL PSS < 150,000 KB`, `0` crash `logcat`.
- Không thay đổi cấu trúc `anesthesia.sqlite` Schema v1 (`user_version = 1`, `33` bảng `STRICT`, `WAL`, `PRAGMA foreign_keys = ON`). Chú ý các ràng buộc `STRICT`/trigger: `study_sessions.started_epoch_ms > 0`, `study_sessions.status` không được `'paused'` khi `mode = 'exam'`, `last_observed_epoch_ms` không lùi giờ, `answer_attempts` không cho phép `is_unanswered = 1` ở `mode = 'tutor'`, `flashcards.front` luôn `>= 1` ký tự (kể cả Cloze), `uq_srs_review_logs_supersedes` là 1-1 nên chuỗi override nối tiếp (`L2 -> L1`, `L3 -> L2`).
- Chống bịa đặt (`§2.3`, `§3.1`, `§5.3`): `Bedside Vitals` chỉ hiển thị đúng giá trị scalar nguồn cung cấp, không tự suy đoán ngưỡng bệnh lý người lớn/nhi khoa, chỉ tô cảnh báo trên dòng `abgOrLabs` có `flag` do nguồn cung cấp; nút `H` chỉ bôi sáng `keyInfoPhrases` của nguồn (tự ẩn khi rỗng, cấm hoàn toàn ở Exam); `TermInspectorCard` chỉ hiển thị nguyên văn trích đoạn/ghi chú/thẻ/bookmark cá nhân.
- Không truyền ảnh SVG/PDF/Flashcard bằng Base64 qua IPC JSON khi hiển thị; mọi ảnh hiển thị đều qua `https://ashpdf.localhost/...` hoặc `https://ashmedia.localhost/{svg|flashcard}/<sha256>`.
- Kỷ luật giao diện `§6.5`: `Matte Obsidian` Dark & `Warm Archival Ivory` Light, lưới `4px`, trọng lượng chữ chỉ `400`/`500`/`600`, `tabular-nums`, `0` emoji/neon glow/gradient text/dấu chấm than, vùng chạm mobile `>= 48×48dp`, mọi phím tắt (`1–4`, `H`, `C`, `Space`, `Enter`, `Ctrl+\`, `Alt+S`, `Ctrl+K`, `Ctrl+F`) tự nhường quyền khi đang gõ IME (`Telex`/`VNI`: `isComposing === true`, `keyCode === 229`, chu kỳ `compositionstart` → `compositionend`) hoặc trong `INPUT`/`TEXTAREA`/`SELECT`/`contentEditable`.
- Mọi tệp nguồn/tài liệu lưu `UTF-8 without BOM`, kết thúc dòng `LF`; tuyệt đối không tạo git worktree trên Windows cho kho `data/`.

---

## Review Focus

1. **Nối chuỗi `supersedes_log_id` tất định trong `FsrsEngine::replay` & chặn `Easy < 1.500 ms` trong `RatingAdvisor`:** Chuỗi ghi đè nhiều lần (`L1 -> L2 -> L3`) phải nối đuôi 1-1 hợp lệ với `uq_srs_review_logs_supersedes` và `replay` tính khớp trạng thái cuối cùng; `RatingAdvisor` chặn `Easy` dưới `1.500 ms` và `QuestionFocusStopwatch` chặn trần `300.000 ms`. -> Pinned by `fsrs5_replay_handles_chained_supersedes_and_advisor_blocks_fast_easy` (Task 1).
2. **Phòng thi nghiêm ngặt (`Strict Exam Isolation`), tự nộp quá hạn UTC & khóa bước ca lâm sàng tuần tự:** Exam đang chạy phải lược bỏ mọi manh mối/thuật ngữ/đáp án/FSRS ngay ở backend, từ chối tạm dừng, khóa bước ca lâm sàng tiếp theo cho tới khi `lock_exam_case_step` (không cho sửa lùi), và tự động chấm + tạo FSRS log hàng loạt khi vượt `deadline_epoch_ms`. -> Pinned by `exam_enforces_strict_isolation_utc_timeout_and_sequential_case_lock` (Task 2).
3. **Kiểm tra header ảnh thuần Rust (`<= 5 MiB`), ràng buộc Cloze, tombstone 180 ngày & đồng bộ `KnowledgeIndex`:** Ảnh giả mạo hoặc `> 5 MiB` / `> 8192 px` bị từ chối sạch; thẻ Cloze/Basic tự động lập chỉ mục vào `search_fts` và `KnowledgeIndex`, bị xóa sạch khi soft-delete kèm tombstone 180 ngày; endpoint `ashmedia://localhost/flashcard/<sha256>` trả HTTP `200` sau khi nhập. -> Pinned by `flashcard_media_validation_cloze_crud_tombstones_and_knowledge_sync` (Task 3) & `flashcard_ipc_refreshes_knowledge_index_and_serves_media` (Task 4).
4. **Ghép tô sáng manh mối `H` (`<mark class="clue-mark">`) + thuật ngữ `aho-corasick` trên tiếng Việt NFC/NFD & an toàn IME `Telex`/`VNI`:** Không dùng `dangerouslySetInnerHTML`, xử lý an toàn trường hợp span chồng lấn, tắt sạch `<mark>` khi `showClues = false`, và mọi phím tắt `1–4`, `H`, `C`, `Space`, `Enter`, `Ctrl+\`, `Alt+S` im lặng khi `isComposing` hoặc đang focus ô nhập. -> Pinned by `ClinicalText.test.tsx` (Task 6) & `keyboard.test.ts` (Task 5).
5. **Chồng thẻ Cloze vuốt 4 hướng trên Mobile (phân biệt chạm lật `<= 6 px` với vuốt `>= 56 px`), `AshMediaCapturePlugin` 0 quyền & Cổng phát hành hai nền tảng:** -> Pinned by `FlashcardsAndSwipeStack.test.tsx` (Task 7), `AshAndroidBridgeUnitTest.kt` (Task 4) & `scripts/verify-slice3-release.ps1` (Task 9).

---

## File Structure

```text
d:\Dev\anesthesia-study-hub-rs\
├── crates/
│   ├── ash-storage/
│   │   ├── src/atomic.rs                                 # + write_flashcard_blob() nguyên tử không symlink
│   │   └── tests/secrets_and_atomic_tests.rs             # + test write_flashcard_blob
│   ├── ash-core/
│   │   ├── src/
│   │   │   ├── lib.rs                                    # + pub mod srs; pub mod flashcards;
│   │   │   ├── time.rs                                   # + pub(crate) fn format_epoch_ms_utc() dùng chung
│   │   │   ├── db/mod.rs                                 # + helper dùng chung resolve_local_device_id & write_sync_tombstone
│   │   │   ├── srs/
│   │   │   │   ├── mod.rs                                # Export FSRS-5, Advisor, Stopwatch, Store
│   │   │   │   ├── fsrs5.rs                              # 19 trọng số FSRS-5, step(), preview_intervals(), replay()
│   │   │   │   ├── advisor.rs                            # QuestionFocusStopwatch (<=300s) & RatingAdvisor (chặn Easy <1.5s)
│   │   │   │   └── store.rs                              # srs_cards & append-only srs_review_logs CRUD + override chain
│   │   │   ├── qbank/
│   │   │   │   ├── mod.rs                                # + pub mod session;
│   │   │   │   ├── importer.rs                           # Dùng chung crate::time::format_epoch_ms_utc
│   │   │   │   └── session.rs                            # Tutor/Exam engine, Strict Exam Isolation, UTC sweep, Case lock
│   │   │   └── flashcards/
│   │   │       ├── mod.rs                                # Export Cloze, Media, Store
│   │   │       ├── cloze.rs                              # Parser {{cN::answer::hint}} & derive_cloze_front_text
│   │   │       ├── media.rs                              # Validator magic/dims PNG/JPEG/WebP (<= 5 MiB) & blob ingest
│   │   │       └── store.rs                              # Decks + Flashcards CRUD + FTS5 + Tombstones + Due Queue + Review
│   │   └── tests/
│   │       ├── srs_fsrs5_tests.rs                        # Unit & integration tests FSRS-5, replay chain, advisor, store
│   │       ├── qbank_session_tests.rs                    # Test Tutor, Strict Exam, UTC timeout sweep, Case lock, Vitals
│   │       └── flashcards_store_tests.rs                 # Test image validator, Cloze/Basic CRUD, FTS5, Tombstones, KnowledgeIndex
│   └── ash-android-bridge/
│       ├── src/lib.rs                                    # + init_media_capture(), pick_flashcard_image(), capture_flashcard_image()
│       └── android/src/main/kotlin/.../
│           ├── MediaCaptureValidators.kt                 # Kiểm tra magic PNG/JPEG/WebP & giới hạn 5 MiB
│           └── AshMediaCapturePlugin.kt                  # Photo Picker + Camera FileProvider (0 quyền Manifest) + nén JPEG
│       └── android/src/test/kotlin/.../AshAndroidBridgeUnitTest.kt
├── src-tauri/
│   └── src/
│       ├── lib.rs                                        # Init media plugin + sweep_expired_exam_sessions + lệnh Slice 3
│       ├── platform/win_dialog.rs                        # + pick_image_file_dialog() chọn PNG/JPG/WebP trên Windows
│       └── commands/
│           ├── mod.rs                                    # + pub mod study; pub mod flashcards;
│           ├── study.rs                                  # Typed IPC Tutor/Exam, Case lock, Filter catalog, SRS override
│           └── flashcards.rs                             # Typed IPC Decks, Cards, Due queue, Image ingest + KnowledgeIndex sync
├── src/
│   ├── styles/tokens.css                                 # Token Workbench Split, Vitals, Options, Dock, Inline Cloze, Swipe Stack
│   ├── lib/
│   │   ├── protocol.ts                                   # + buildFlashcardMediaUrl
│   │   ├── protocol.test.ts
│   │   ├── keyboard.ts                                   # + isSingleKeyShortcut, isAltChordShortcut, isSplitToggleShortcut
│   │   ├── keyboard.test.ts
│   │   └── tauriApi.ts                                   # Typed DTO & invoke wrappers cho Study, SRS, Flashcards
│   ├── app/
│   │   ├── AppShell.tsx                                  # Cập nhật nav: Bàn học, Thư viện, Thẻ Cloze, Cài đặt (+ Pill Học/Thư viện/Thẻ/Cài đặt)
│   │   ├── CommandPalette.tsx                            # Thêm nhảy tới Bàn học, Thẻ Cloze & hit flashcard FTS5
│   │   └── AppShellAndPalette.test.tsx
│   ├── features/
│   │   ├── workbench/
│   │   │   ├── useFocusStopwatch.ts (+ .test.ts)         # Đồng hồ tập trung an toàn visibilitychange/pause (<= 300.000 ms)
│   │   │   ├── BedsideVitalsBar.tsx                      # Dải sinh hiệu monospace trung thực + chỉ đánh dấu flag nguồn
│   │   │   ├── ClinicalText.tsx (+ .test.tsx)            # Kết hợp highlight manh mối H + TermHighlightedText (0 innerHTML)
│   │   │   ├── StudySetupPanel.tsx                       # Bộ lọc module/pool/chế độ Tutor vs Exam + danh sách phiên gần đây
│   │   │   ├── WorkbenchView.tsx                         # Bàn học 50/50 Split, Strict Exam, Case Lock, Split PDF/Inspector, Dock
│   │   │   └── WorkbenchView.test.tsx
│   │   ├── flashcards/
│   │   │   ├── cloze.ts (+ .test.ts)                     # Render Cloze che/hiện chỗ trống & bọc {{c1::...}} an toàn
│   │   │   ├── InlineClozeDrawer.tsx                     # Soạn nhanh Cloze từ highlight PDF/thuật ngữ
│   │   │   ├── FlashcardEditorModal.tsx                  # Tạo/sửa thẻ Basic/Cloze + đính kèm ảnh Win32/Clipboard/Android
│   │   │   ├── SwipeableClozeStack.tsx                   # Chồng thẻ Cloze vuốt 4 hướng + 4 nút FSRS >= 48dp
│   │   │   ├── FlashcardsView.tsx                        # Quản lý bộ thẻ, danh sách thẻ & phiên ôn FSRS-5
│   │   │   └── FlashcardsAndSwipeStack.test.tsx
│   │   ├── library/
│   │   │   ├── PdfReaderPane.tsx                         # Thêm nút "Tạo thẻ Cloze" trên popover highlight
│   │   │   └── LibraryView.tsx                           # Gắn InlineClozeDrawer trực tiếp trong Thư viện
│   │   └── knowledge/
│   │       └── TermInspectorCard.tsx                     # Thêm nút "Tạo Flashcard" từ thẻ tri thức thuật ngữ
│   └── App.tsx                                           # Ghép Workbench, Library, Flashcards, Settings & khóa Pill khi Exam
├── scripts/
│   └── verify-slice3-release.ps1                         # Gate tự động đa ngôn ngữ + Release size + 16 KiB + Manifest
└── docs/benchmarks/
    └── slice-3-gate-report.md                            # Báo cáo nghiệm thu thực nghiệm hai nền tảng Slice 3
```

---

### Task 1: `crates/ash-core::srs` — Động cơ FSRS-5 Thuần Rust, `RatingAdvisor`, `QuestionFocusStopwatch` & Lưu trữ SRS

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\srs\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\srs\fsrs5.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\srs\advisor.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\srs\store.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\lib.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\srs_fsrs5_tests.rs`

**Interfaces:**
- Consumes: `crate::db::DbError`, `rusqlite`, `serde`, `thiserror`, `uuid::Uuid`.
- Produces:
  - `fsrs5.rs`:
    - `pub const FSRS5_SCHEDULER_VERSION: &str = "fsrs-5";`
    - `pub const DEFAULT_FSRS5_WEIGHTS: [f64; 19] = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];`
    - `pub const DEFAULT_DESIRED_RETENTION: f64 = 0.9;`
    - `pub const MAX_INTERVAL_DAYS: i64 = 36_500;`
    - `pub const RELEARN_DELAY_MS: i64 = 10 * 60 * 1000;`
    - `pub enum SrsRating { Again = 1, Hard = 2, Good = 3, Easy = 4 }` (`from_i32(i32) -> Option<Self>`, `as_i32(self) -> i32`)
    - `pub enum SrsCardStateKind { New, Learning, Review, Relearning }` (`as_db_str`, `from_db_str`)
    - `pub struct FsrsState { pub state: SrsCardStateKind, pub stability: f64, pub difficulty: f64, pub elapsed_days: f64, pub scheduled_days: i64, pub due_epoch_ms: i64, pub last_review_epoch_ms: Option<i64>, pub reps: i64, pub lapses: i64 }`
    - `pub struct FsrsStepOutcome { pub before: FsrsState, pub after: FsrsState, pub rating: SrsRating, pub elapsed_days: f64, pub scheduled_days: i64, pub due_epoch_ms: i64 }`
    - `pub struct RatingIntervalPreview { pub rating: i32, pub scheduled_days: i64, pub due_epoch_ms: i64, pub label_vi: String }`
    - `pub struct ReplayLogEntry { pub id: String, pub supersedes_log_id: Option<String>, pub rating: SrsRating, pub review_epoch_ms: i64 }`
    - `pub struct FsrsEngine` (`default_v5()`, `step(&self, current: &FsrsState, rating: SrsRating, review_epoch_ms: i64) -> FsrsStepOutcome`, `preview_intervals(&self, current: &FsrsState, now_epoch_ms: i64) -> [RatingIntervalPreview; 4]`, `replay(&self, initial_created_ms: i64, logs: &[ReplayLogEntry]) -> FsrsState`)
  - `advisor.rs`:
    - `pub const MAX_ACTIVE_FOCUS_MS: i64 = 300_000;`
    - `pub const MIN_EASY_FOCUS_MS: i64 = 1_500;`
    - `pub fn clamp_active_focus_ms(raw_ms: i64) -> i64`
    - `pub struct QuestionFocusStopwatch` (`new()`, `start(now_ms)`, `pause(now_ms)`, `elapsed_ms(now_ms) -> i64`, `reset()`)
    - `pub struct RatingAdvisorInput { pub is_correct: bool, pub is_unanswered: bool, pub was_flagged: bool, pub active_focus_ms: i64, pub stem_char_len: usize }`
    - `pub struct RatingAdvice { pub rating: SrsRating, pub reason_code: &'static str }`
    - `pub fn advise_qbank_rating(input: RatingAdvisorInput) -> RatingAdvice`
  - `store.rs`:
    - `pub enum SrsError { InvalidInput(&'static str), CardNotFound(String), LogNotFound(String), Db(DbError) }`
    - `pub enum SrsCardKind { QBank, Flashcard }`
    - `pub enum RatingSource { Auto, UserOverride, Manual }`
    - `pub struct SrsCardRecord`, `pub struct SrsReviewLogRecord`, `pub struct SrsReviewOutcome`, `pub struct SrsQueueCounts`, `pub struct RecordSrsReviewInput` (`#[serde(rename_all = "camelCase")]`)
    - `pub fn qbank_card_id(source_id: i64, external_id: &str) -> String`
    - `pub fn flashcard_card_id(flashcard_id: &str) -> String`
    - `pub fn ensure_qbank_srs_card(conn: &Connection, question_id: i64, revision_id: i64, now_ms: i64) -> Result<SrsCardRecord, SrsError>`
    - `pub fn ensure_flashcard_srs_card(conn: &Connection, flashcard_id: &str, now_ms: i64) -> Result<SrsCardRecord, SrsError>`
    - `pub fn get_srs_card(conn: &Connection, card_id: &str) -> Result<Option<SrsCardRecord>, SrsError>`
    - `pub fn preview_srs_card_intervals(conn: &Connection, card_id: &str, now_ms: i64) -> Result<[RatingIntervalPreview; 4], SrsError>`
    - `pub fn record_srs_review_in_tx(conn: &Connection, input: RecordSrsReviewInput) -> Result<SrsReviewOutcome, SrsError>`
    - `pub fn record_srs_review(conn: &mut Connection, input: RecordSrsReviewInput) -> Result<SrsReviewOutcome, SrsError>`
    - `pub fn override_srs_review(conn: &mut Connection, target_log_id: &str, new_rating: SrsRating, idempotency_key: &str, now_ms: i64) -> Result<SrsReviewOutcome, SrsError>`
    - `pub fn set_srs_card_suspended(conn: &mut Connection, card_id: &str, is_suspended: bool, now_ms: i64) -> Result<SrsCardRecord, SrsError>`
    - `pub fn query_srs_queue_counts(conn: &Connection, now_ms: i64) -> Result<SrsQueueCounts, SrsError>`

- [ ] **Step 1: Viết 3 bài test thất bại trước trong `crates/ash-core/tests/srs_fsrs5_tests.rs` (`TDD`)**

Các test bắt buộc:
1. `fsrs5_step_matches_monotonic_intervals_and_state_transitions`: kiểm tra thẻ `New` chấm `Again`/`Hard`/`Good`/`Easy` giữ thứ tự đơn điệu `iv(Again) <= iv(Hard) <= iv(Good) < iv(Easy)`, trạng thái `Review` khi chấm `Again` tăng `lapses` sang `Relearning` với `scheduled_days = 0`, khi chấm `Good` quay lại `Review`, và ôn cùng ngày (`elapsed_days < 1.0`) dùng công thức ổn định ngắn hạn.
2. `fsrs5_replay_handles_chained_supersedes_and_advisor_blocks_fast_easy`: trên 1 thẻ ghi nhận lượt `L1` (`Good`), ghi đè thành `L2` (`Hard`, `supersedes_log_id = Some(L1)`), rồi ghi đè tiếp bằng `target_log_id = L1` (hoặc `L2`) thành `L3` (`Again`), khẳng định nối đuôi `L3.supersedes_log_id == Some(L2)`, tổng 3 dòng append-only trong `srs_review_logs`, và `FsrsEngine::default_v5().replay(...)` trùng khít trạng thái cuối; đồng thời khẳng định `advise_qbank_rating` trả `Good` (chặn `Easy`) tại `800 ms` và `1499 ms`, trả `Easy` tại `2500 ms`, trả `Again` khi sai/bỏ trống, trả `Hard` khi gắn cờ, và `QuestionFocusStopwatch` chặn trần tại `300_000 ms`.
3. `srs_review_is_idempotent_by_idempotency_key_and_respects_immutability_triggers`: gọi `record_srs_review` hai lần cùng `idempotency_key` chỉ tạo đúng 1 dòng `srs_review_logs` và lần hai trả `idempotent_replay == true`; thử `UPDATE`/`DELETE` trực tiếp trên `srs_review_logs` bị trigger SQLite chặn.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test srs_fsrs5_tests`
Expected: FAIL vì chưa có module `ash_core::srs`.

- [ ] **Step 3: Triển khai `srs/fsrs5.rs`, `srs/advisor.rs`, `srs/store.rs`, `srs/mod.rs` và đăng ký trong `lib.rs`**

Quy tắc triển khai:
- Trong `override_srs_review`: đi theo chuỗi `supersedes_log_id` từ `target_log_id` tới bản ghi mới nhất chưa bị superseded (`let mut tip_id = target_log_id; while let Some(next_id) = find_superseding_log(tx, &tip_id)? { tip_id = next_id; }`), đảm bảo tương thích chỉ mục `UNIQUE` `uq_srs_review_logs_supersedes`, chèn bản ghi mới `rating_source = 'user_override'` cùng `review_epoch_ms` gốc của lượt ôn đó, chạy `FsrsEngine::default_v5().replay(...)` trên toàn bộ `srs_review_logs` của `card_id`, và cập nhật `srs_cards` trong 1 transaction `IMMEDIATE`.
- Định dạng `label_vi` thân thiện lâm sàng: `0` ngày -> `"10 phút"`, `< 30` ngày -> `"{d} ngày"`, `< 365` ngày -> `"{m} tháng"`, `>= 365` ngày -> `"{y} năm"`.

- [ ] **Step 4: Chạy test & clippy `ash-core`**

Run: `cargo test -p ash-core --test srs_fsrs5_tests; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS 3/3 test và `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 1**

```powershell
git add crates/ash-core/src/lib.rs crates/ash-core/src/srs crates/ash-core/tests/srs_fsrs5_tests.rs
git commit -m "feat(srs): add pure Rust FSRS-5 engine, RatingAdvisor, stopwatch, and SQLite SRS store"
```

---

### Task 2: `crates/ash-core::qbank::session` — Động cơ Tutor/Exam Bền vững, Phòng thi Nghiêm ngặt, Ca Lâm sàng Tuần tự & Hết giờ UTC

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\time.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\importer.rs` (dùng chung `crate::time::format_epoch_ms_utc`)
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\session.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\qbank_session_tests.rs`

**Interfaces:**
- Consumes: `crate::time::format_epoch_ms_utc`, `crate::knowledge::{KnowledgeIndex, MatchedTermSpan}`, `crate::qbank::preview::QBankPreviewMedia`, `crate::srs::{FsrsEngine, RatingIntervalPreview, RatingSource, RecordSrsReviewInput, SrsError, advise_qbank_rating, clamp_active_focus_ms, ensure_qbank_srs_card, record_srs_review_in_tx}`.
- Produces (`session.rs`):
  - `pub enum StudySessionError` (`InvalidInput`, `NoMatchingQuestions`, `SessionNotFound`, `SessionNotActive`, `ExamCannotPause`, `ItemNotFound`, `ItemLocked`, `ItemAlreadySubmitted`, `InvalidOption`, `ClockMovedBackward`, `Srs`, `Db`)
  - `pub enum StudyMode { Tutor, Exam }`, `pub enum StudySessionStatus { InProgress, Paused, Submitted, Abandoned }`, `pub enum QuestionPoolFilter { All, Unanswered, DueSrs, Incorrect, Flagged }`
  - `pub struct QBankFilterCatalog`, `pub struct CreateStudySessionInput`, `pub struct BedsideVitals`, `pub struct VitalsLabRow`, `pub struct ClinicalCaseStepContext`, `pub struct StudySessionOptionDto`, `pub struct StudySessionSrsStateDto`, `pub struct StudySessionItemDetailDto`, `pub struct StudySessionSummaryDto`, `pub struct StudySessionStateDto` (`#[serde(rename_all = "camelCase")]`).
  - Các hàm:
    - `pub fn get_qbank_filter_catalog(conn: &Connection, now_ms: i64) -> Result<QBankFilterCatalog, StudySessionError>`
    - `pub fn list_study_sessions(conn: &Connection, limit: u32) -> Result<Vec<StudySessionSummaryDto>, StudySessionError>`
    - `pub fn sweep_expired_exam_sessions(conn: &mut Connection, now_ms: i64) -> Result<Vec<String>, StudySessionError>`
    - `pub fn create_study_session(conn: &mut Connection, input: CreateStudySessionInput, knowledge: &KnowledgeIndex, now_ms: i64) -> Result<StudySessionStateDto, StudySessionError>`
    - `pub fn get_study_session_state(conn: &mut Connection, session_id: &str, item_ordinal: Option<i32>, knowledge: &KnowledgeIndex, now_ms: i64) -> Result<StudySessionStateDto, StudySessionError>`
    - `pub fn observe_session_clock(conn: &mut Connection, session_id: &str, knowledge: &KnowledgeIndex, now_ms: i64) -> Result<StudySessionStateDto, StudySessionError>`
    - `pub fn update_session_item_draft(conn: &mut Connection, session_id: &str, item_ordinal: i32, draft_option_ordinal: Option<i32>, is_flagged: Option<bool>, now_ms: i64) -> Result<(), StudySessionError>`
    - `pub fn lock_exam_case_step(conn: &mut Connection, session_id: &str, item_ordinal: i32, selected_option_ordinal: i32, knowledge: &KnowledgeIndex, now_ms: i64) -> Result<StudySessionStateDto, StudySessionError>`
    - `pub fn submit_tutor_item(conn: &mut Connection, session_id: &str, item_ordinal: i32, selected_option_ordinal: i32, active_focus_ms: i64, knowledge: &KnowledgeIndex, now_ms: i64) -> Result<StudySessionStateDto, StudySessionError>`
    - `pub fn pause_tutor_session(conn: &mut Connection, session_id: &str, now_ms: i64) -> Result<StudySessionSummaryDto, StudySessionError>`
    - `pub fn resume_tutor_session(conn: &mut Connection, session_id: &str, knowledge: &KnowledgeIndex, now_ms: i64) -> Result<StudySessionStateDto, StudySessionError>`
    - `pub fn finish_or_abandon_session(conn: &mut Connection, session_id: &str, abandon: bool, focus_ms_by_item: &BTreeMap<i32, i64>, knowledge: &KnowledgeIndex, now_ms: i64) -> Result<StudySessionStateDto, StudySessionError>`

- [ ] **Step 1: Viết 3 bài test thất bại trước trong `crates/ash-core/tests/qbank_session_tests.rs` (`TDD`)**

Các test bắt buộc (dùng fixture GMHS từ `common::gmhs_fixture` + highlight tạo `KnowledgeIndex`):
1. `tutor_session_grades_items_runs_fsrs_advisor_supports_pause_resume_and_rating_override`: tạo phiên Tutor, kiểm tra `BedsideVitals` hiển thị đúng các trường từ `vitals_json` (và `None` khi `vitals_json` null), `key_info_phrases` + `stem_term_spans` có mặt trước và sau nộp, `options[*].is_correct/rationale/srs` là `None` trước nộp, nộp từng câu tạo `answer_attempts` + `srs_review_logs`, hỗ trợ `pause_tutor_session` -> `resume_tutor_session`, đổi mức FSRS 1 chạm qua `override_srs_review`, và nộp nốt câu cuối tự chuyển phiên sang `Submitted`.
2. `exam_enforces_strict_isolation_utc_timeout_and_sequential_case_lock`: tạo phiên Exam có câu trong `clinical_case` 3 bước + giới hạn `600s`; khẳng định:
   - Khi đang thi (`InProgress`), payload trả về có `key_info_phrases.is_empty()`, `stem_term_spans.is_empty()`, `key_learning_term_spans.is_empty()`, `attending_tip.is_none()`, `key_learning_point.is_none()`, `reference_source.is_none()`, `srs.is_none()`, mọi `options[*].is_correct/rationale` là `None`.
   - `pause_tutor_session` trên Exam trả `Err(StudySessionError::ExamCannotPause)`.
   - Bước 2 của ca lâm sàng trả `is_locked == true` (stem rỗng, options rỗng) cho tới khi gọi `lock_exam_case_step` trên bước 1; sau khi khóa bước 1 không thể gọi `update_session_item_draft` hoặc `lock_exam_case_step` lại trên bước 1.
   - Tiến đồng hồ vượt `deadline_epoch_ms` (`now_ms = started + 601_000`) -> `sweep_expired_exam_sessions` / `observe_session_clock` tự động nộp phiên với `submission_reason == Some("timeout")`, chấm câu bỏ trống là `is_unanswered = true, is_correct = false`, tạo đầy đủ `answer_attempts` + `srs_review_logs`, và màn Xem lại mở lại toàn bộ giải thích, thuật ngữ `aho-corasick` và đánh giá FSRS.
3. `keep_case_order_never_splits_clinical_case_and_pins_immutable_revisions`: xác nhận `keep_case_order = true` giữ nguyên cụm 3 bước `step_ordinal 1..=3` liên tiếp nhau kể cả khi `question_limit` nhỏ.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test qbank_session_tests`
Expected: FAIL vì chưa có `qbank::session`.

- [ ] **Step 3: Triển khai `time.rs`, `importer.rs` (dùng chung UTC formatter) và `qbank/session.rs`**

Quy tắc bắt buộc:
- `now_ms > 0` cho mọi phiên mới (`started_epoch_ms > 0` trong `schema_v1.rs`).
- Khi cập nhật `last_observed_epoch_ms`, luôn dùng `effective_now = now_ms.max(existing_last_observed_epoch_ms)` trừ khi đầu vào tường minh cố đẩy thời gian trước `started_epoch_ms`.
- Trong `finish_or_abandon_session` cho `mode == Exam`: chấm tất cả `study_session_items` chưa có dòng trong `answer_attempts` theo `draft_option_ordinal`, ghi `srs_review_logs`, cập nhật counters và `status = 'submitted'` trong cùng 1 transaction `IMMEDIATE`.

- [ ] **Step 4: Chạy test & clippy `ash-core`**

Run: `cargo test -p ash-core --test qbank_session_tests --test gmhs_importer_tests; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS toàn bộ và `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 2**

```powershell
git add crates/ash-core/src/time.rs crates/ash-core/src/qbank crates/ash-core/tests/qbank_session_tests.rs
git commit -m "feat(qbank): implement persistent Tutor and strict Exam session engine with UTC timeout and sequential cases"
```

---

### Task 3: `crates/ash-storage` + `crates/ash-core::flashcards` — Trình phân tích Cloze, Kiểm tra ảnh (`<= 5 MiB`), CRUD Bộ thẻ/Thẻ, `FTS5` & Tombstones

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\src\atomic.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\tests\secrets_and_atomic_tests.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\db\mod.rs` (hoặc thêm helper `resolve_local_device_id` & `write_sync_tombstone` vào `db/mod.rs` để `library/store.rs` & `flashcards/store.rs` dùng chung không trùng lặp code)
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\store.rs` (dùng chung helper tombstone/device_id từ `crate::db`)
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\flashcards\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\flashcards\cloze.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\flashcards\media.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\flashcards\store.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\lib.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\flashcards_store_tests.rs`

**Interfaces:**
- Consumes: `ash_storage::{StorageError, StorageLayout, atomic::{validate_sha256_hex, write_flashcard_blob}}`, `crate::db::{DbError, fts, resolve_local_device_id, write_sync_tombstone}`, `crate::srs::{FsrsEngine, RatingIntervalPreview, RatingSource, RecordSrsReviewInput, SrsError, SrsRating, ensure_flashcard_srs_card, flashcard_card_id, record_srs_review_in_tx}`.
- Produces:
  - `atomic.rs`: `pub fn write_flashcard_blob(layout: &StorageLayout, expected_sha256: &str, file_ext: &str, bytes: &[u8]) -> Result<PathBuf, StorageError>` (chỉ chấp nhận `file_ext` trong `["png", "jpg", "webp"]`, dùng chung helper với `write_svg_blob`).
  - `cloze.rs`: `pub struct ClozeBlank`, `pub fn parse_cloze_blanks(template: &str) -> Result<Vec<ClozeBlank>, FlashcardError>`, `pub fn derive_cloze_front_text(template: &str) -> String`.
  - `media.rs`: `pub const MAX_FLASHCARD_IMAGE_BYTES: usize = 5 * 1024 * 1024;`, `pub const MAX_IMAGE_DIMENSION: u32 = 8192;`, `pub struct ValidatedImageHeader`, `pub struct FlashcardMediaBlobRecord`, `pub fn inspect_and_validate_image_bytes(bytes: &[u8]) -> Result<ValidatedImageHeader, FlashcardError>`, `pub fn ingest_flashcard_image_bytes(...) -> Result<FlashcardMediaBlobRecord, FlashcardError>`, `pub fn ingest_flashcard_image_from_path(...) -> Result<FlashcardMediaBlobRecord, FlashcardError>`.
  - `store.rs`: `pub const DEFAULT_DECK_ID`, `pub const FLASHCARD_FTS_ENTITY_KIND`, `FlashcardError`, `FlashcardDeckRecord`, `FlashcardImageRef`, `FlashcardRecord`, `FlashcardReviewItem`, `CreateFlashcardInput`, `UpdateFlashcardInput`, `ensure_default_deck`, `list_decks`, `create_deck`, `update_deck`, `delete_deck`, `create_flashcard`, `update_flashcard`, `delete_flashcard`, `list_flashcards`, `get_due_flashcard_queue`, `review_flashcard`.

- [ ] **Step 1: Viết test thất bại trước trong `secrets_and_atomic_tests.rs` và `flashcards_store_tests.rs` (`TDD`)**

Trong `flashcards_store_tests.rs`, kiểm tra:
1. `flashcard_media_validation_cloze_crud_tombstones_and_knowledge_sync`:
   - Kiểm tra nhận đúng PNG IHDR, JPEG SOF0, WebP VP8L/VP8X thật; từ chối buffer `> 5_242_880` byte, dữ liệu giả mạo (`"not an image"`), hoặc kích thước `> 8192 px`; ghi tệp vào `media/flashcards/<sha256>.<ext>` và `flashcard_media_blobs`.
   - Tạo thẻ `cloze` gắn ảnh + liên kết highlight + tạo thẻ `basic`, kiểm tra `list_flashcards`, `search_fts` (cả tiếng Việt có dấu & bỏ dấu), `KnowledgeIndex::rebuild_from_db` tự gạch chân đáp án Cloze (`>= 3` ký tự) và mặt trước Basic (`<= 60` ký tự), và trả liên kết `book_id`/`page_index` nếu nối từ `source_highlight_id`.
   - Xóa mềm thẻ (`delete_flashcard`) -> `srs_cards.is_suspended == 1`, biến mất khỏi `search_fts` & `KnowledgeIndex`, ghi `sync_tombstones` (`entity_kind = 'flashcard'`, `expires_at_ms = deleted_at_ms + 180d`).
2. `flashcard_due_queue_and_fsrs5_review_and_deck_guards`:
   - Chặn xóa `deck-default` (`CannotDeleteDefaultDeck`) và bộ thẻ còn thẻ active (`DeckNotEmpty`); sau khi xóa/chuyển thẻ cho phép xóa bộ thẻ kèm tombstone `'flashcard_deck'`.
   - `get_due_flashcard_queue` trả thẻ đến hạn kèm 4 preview FSRS-5; `review_flashcard` dời `due_epoch_ms` theo lịch FSRS-5.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-storage; cargo test -p ash-core --test flashcards_store_tests`
Expected: FAIL vì chưa có `write_flashcard_blob` và module `flashcards`.

- [ ] **Step 3: Triển khai `atomic.rs`, helper tombstone trong `db/mod.rs` (tái sử dụng cho `library/store.rs`), và `flashcards/{mod,cloze,media,store}.rs`**

- [ ] **Step 4: Chạy toàn bộ test `ash-storage` và `ash-core` + clippy**

Run: `cargo test -p ash-storage; cargo test -p ash-core --test flashcards_store_tests --test library_store_tests --test knowledge_index_tests; cargo clippy --workspace --all-targets -- -D warnings`
Expected: PASS toàn bộ và `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 3**

```powershell
git add crates/ash-storage crates/ash-core/src crates/ash-core/tests/flashcards_store_tests.rs
git commit -m "feat(flashcards): add media validator, Cloze/Deck store, FTS5 sync, tombstones, and FSRS due queue"
```

---

### Task 4: Android `AshMediaCapturePlugin` (`0` quyền Manifest) + `src-tauri` Win32 Image Picker & Lệnh IPC Slice 3

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\src\main\kotlin\app\anesthesiastudyhub\bridge\MediaCaptureValidators.kt`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\src\main\kotlin\app\anesthesiastudyhub\bridge\AshMediaCapturePlugin.kt`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\src\test\kotlin\app\anesthesiastudyhub\bridge\AshAndroidBridgeUnitTest.kt`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\src\lib.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\platform\win_dialog.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\study.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\flashcards.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\mod.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\lib.rs`

**Interfaces:**
- `ash_android_bridge`: `PickedImageResult { dest_path: String, mime_type: String, byte_length: u64 }`, `init_media_capture<R: Runtime>()`, `pick_flashcard_image<R: Runtime>(&AppHandle<R>)`, `capture_flashcard_image<R: Runtime>(&AppHandle<R>)`.
- `win_dialog.rs`: `pub fn pick_image_file_dialog() -> Result<Option<PathBuf>, String>` (lọc `*.png;*.jpg;*.jpeg;*.webp`).
- `commands/study.rs`: `qbank_get_filter_catalog`, `study_list_sessions`, `study_create_session`, `study_get_session_state`, `study_observe_clock`, `study_update_item_draft`, `study_lock_exam_case_step`, `study_submit_tutor_item`, `study_pause_tutor_session`, `study_resume_tutor_session`, `study_finish_or_abandon_session`, `srs_override_review`, `srs_get_queue_counts`.
- `commands/flashcards.rs`: `flashcard_list_decks`, `flashcard_create_deck`, `flashcard_update_deck`, `flashcard_delete_deck`, `flashcard_list_cards`, `flashcard_create_card`, `flashcard_update_card`, `flashcard_delete_card`, `flashcard_get_due_queue`, `flashcard_review_card`, `flashcard_set_suspended`, `flashcard_pick_image_file`, `flashcard_import_image_path`, `flashcard_import_image_bytes`, `flashcard_pick_image_android`, `flashcard_capture_image_android`.

- [ ] **Step 1: Viết test thất bại trước trong `AshAndroidBridgeUnitTest.kt`, `win_dialog.rs`, `commands/study.rs` và `commands/flashcards.rs` (`TDD`)**

Các test bắt buộc:
- Kotlin `AshAndroidBridgeUnitTest.kt`: kiểm tra `MediaCaptureValidators.MAX_FLASHCARD_IMAGE_BYTES == 5 MiB`, `detectImageExtension` cho PNG/JPEG/WebP, từ chối magic giả, `computeSampleSize` giảm cỡ ảnh lớn giữ giới hạn cạnh `<= 2048`.
- `win_dialog.rs`: test `IMAGE_FILTER_SPEC` UTF-16 kết thúc bằng `\0\0`.
- `commands/study.rs`: test `sweep_expired_exam_sessions` chạy lúc khởi động & Exam isolation qua lớp command.
- `commands/flashcards.rs`: `flashcard_ipc_refreshes_knowledge_index_and_serves_media` — tạo thẻ Cloze đính kèm PNG qua `ingest_flashcard_image_bytes`, xác nhận `KnowledgeIndex` quét được ngay đáp án Cloze và `handle_ashmedia_request(..., "/flashcard/<sha256>", None)` trả HTTP `200` `image/png`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test --workspace` và `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` (sau khi dot-source `scripts/dev-env.ps1`).
Expected: FAIL do chưa triển khai các module/hàm mới.

- [ ] **Step 3: Triển khai `AshMediaCapturePlugin.kt`, `ash-android-bridge`, `win_dialog.rs`, `commands/study.rs`, `commands/flashcards.rs`, và `src-tauri/src/lib.rs`**

Quy tắc bắt buộc:
- Đảm bảo **0** quyền Camera/Storage mới trong `AndroidManifest.xml` (Photo Picker + `ACTION_IMAGE_CAPTURE` qua `FileProvider` `${applicationId}.fileprovider` không cần `CAMERA` permission; ảnh chụp tạm lưu ở `activity.cacheDir` khớp `<cache-path name="my_cache_images" path="." />` trong `file_paths.xml`, rồi nén về `<= 5 MiB` chép sang `ash_data/tmp/` trước khi Rust đưa vào `media/flashcards/` và `ScopedDirFileCleanupGuard` dọn tệp tạm!).
- Mọi lệnh thêm/sửa/xóa flashcard hoặc deck phải gọi `refresh_knowledge_index` sau commit.

- [ ] **Step 4: Chạy toàn bộ Rust tests, Clippy & Kotlin unit tests**

Run:
```powershell
. .\scripts\dev-env.ps1
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
Push-Location src-tauri\gen\android; .\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon; Pop-Location
```
Expected: PASS toàn bộ, `0` cảnh báo clippy, Kotlin JUnit PASS.

- [ ] **Step 5: Commit Task 4**

```powershell
git add crates/ash-android-bridge src-tauri/src
git commit -m "feat(host): add Android zero-perm MediaCapture plugin, Win32 image picker, and Slice 3 study/flashcard IPC"
```

---

### Task 5: Tiện ích Frontend, Typed IPC, Đồng hồ Tập trung, Bộ Cloze & Token Giao diện Slice 3

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\protocol.ts`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\protocol.test.ts`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\keyboard.ts`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\keyboard.test.ts`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\tauriApi.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\flashcards\cloze.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\flashcards\cloze.test.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\workbench\useFocusStopwatch.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\workbench\useFocusStopwatch.test.ts`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\styles\tokens.css`

**Interfaces:**
- `protocol.ts`: `+ export function buildFlashcardMediaUrl(sha256: string): string` (`https://ashmedia.localhost/flashcard/<sha256>`, validate `^[0-9a-f]{64}$`).
- `keyboard.ts`: `+ isSingleKeyShortcut(event, expectedKey, activeElement, isExplicitlyComposing)`, `isAltChordShortcut(...)`, `isSplitToggleShortcut(...)` (hỗ trợ `Ctrl+\` / `Cmd+\`, `Alt+S`, `1–4`, `H`, `C`, `Space`, `Enter`, luôn trả `false` khi `shouldIgnoreGlobalShortcut`).
- `cloze.ts`: `parseClozeSegments(template: string)` -> mảng `{ kind: 'text' | 'blank'; text: string; index?: number; answer?: string; hint?: string }`, `wrapSelectionAsCloze(source: string, start: number, end: number, index?: number) -> string`.
- `useFocusStopwatch.ts`: hook theo dõi `activeFocusMs` (kẹp `0..=300_000`, tự tạm dừng khi `document.hidden` hoặc đổi sang `Exam` inactive).

- [ ] **Step 1: Viết các unit test thất bại trước (`protocol.test.ts`, `keyboard.test.ts`, `cloze.test.ts`, `useFocusStopwatch.test.ts`) (`TDD`)**
- [ ] **Step 2: Chạy Vitest xác nhận thất bại ban đầu (`$env:CI=''; npm test -- --run`)**
- [ ] **Step 3: Triển khai `protocol.ts`, `keyboard.ts`, `tauriApi.ts`, `cloze.ts`, `useFocusStopwatch.ts` và CSS tokens trong `tokens.css`**
- [ ] **Step 4: Chạy Vitest & `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 5**

```powershell
git add src/lib src/styles/tokens.css src/features/flashcards/cloze.ts src/features/flashcards/cloze.test.ts src/features/workbench/useFocusStopwatch.ts src/features/workbench/useFocusStopwatch.test.ts
git commit -m "feat(ui-core): add Slice 3 protocol, IME-safe shortcuts, typed IPC, Cloze parser, stopwatch, and CSS tokens"
```

---

### Task 6: Giao diện Trụ cột 2 & 3 — Bàn học Chia đôi (`Split View`), Clinical Desk (`Bedside Vitals`, Manh mối `H`, Ca Tuần tự) & Tạo Cloze tại chỗ trên PDF

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\workbench\BedsideVitalsBar.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\workbench\ClinicalText.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\workbench\ClinicalText.test.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\flashcards\InlineClozeDrawer.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\workbench\StudySetupPanel.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\workbench\WorkbenchView.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\workbench\WorkbenchView.test.tsx`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\features\library\PdfReaderPane.tsx`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\features\library\LibraryView.tsx`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\features\knowledge\TermInspectorCard.tsx`

- [ ] **Step 1: Viết các test thất bại trước trong `ClinicalText.test.tsx` và `WorkbenchView.test.tsx` (`TDD`)**

Kiểm tra:
- `ClinicalText.test.tsx` (Review Focus #4): văn bản tiếng Việt NFC/NFD với cụm `keyInfoPhrases` chồng lấn cùng `MatchedTermSpan`; xác nhận 0 `dangerouslySetInnerHTML`, khi `showClues = true` có `<mark class="clue-mark">` và `<button class="term-link">` đầy đủ không mất ký tự, khi `showClues = false` không có `<mark>`.
- `WorkbenchView.test.tsx`:
  - Luồng **Tutor**: hiện `BedsideVitalsBar` với `flag` gốc (không tự thêm cảnh báo trên scalar), bật/tắt `H` (`Manh mối`), chọn đáp án `1–4`, nhấn `Enter` nộp -> hiện giải thích + `RatingAdvisor` + 4 nút FSRS-5, bấm ghi đè 1 chạm (`srsOverrideReview`), bấm thuật ngữ -> mở `TermInspectorCard`, bấm `Mở trang PDF bên cạnh` hoặc `Ctrl+\` -> mở Split PDF (`PdfReaderPane`) + `Alt+S` đổi bên, bấm `C` hoặc chọn highlight -> hiện `InlineClozeDrawer` lưu vào FSRS-5.
  - Luồng **Exam nghiêm ngặt**: khi `mode === 'exam' && status === 'in_progress'`, nút `H`, Split PDF, `TermInspectorCard`, `MobileEvidenceSheet` và FSRS bị ẩn/khóa; bước 2 ca lâm sàng bị khóa cho tới khi bấm `"Khóa bước & sang bước tiếp"`; đồng hồ hết giờ tự gọi `studyObserveClock`; sau khi nộp, màn Xem lại mở khóa giải thích + PDF + 1 chạm FSRS.
  - Kiểm tra **IME Telex/VNI**: khi `isComposing = true` hoặc focus trong ô `InlineClozeDrawer`, nhấn `1–4`, `h`, `c`, `Enter` hoàn toàn không kích hoạt phím tắt.

- [ ] **Step 2: Chạy Vitest xác nhận thất bại ban đầu**
- [ ] **Step 3: Triển khai `BedsideVitalsBar`, `ClinicalText`, `InlineClozeDrawer`, `StudySetupPanel`, `WorkbenchView` và nối callback `Tạo thẻ Cloze` vào `PdfReaderPane`, `LibraryView`, `TermInspectorCard`**
- [ ] **Step 4: Chạy toàn bộ Vitest & `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 6**

```powershell
git add src/features/workbench src/features/flashcards/InlineClozeDrawer.tsx src/features/library src/features/knowledge/TermInspectorCard.tsx
git commit -m "feat(workbench): build 50/50 Split Study Workbench, Clinical Desk, strict Exam mode, and inline PDF Cloze"
```

---

### Task 7: Giao diện Trụ cột 4 — Unified FSRS-5 Flashcards, Đính kèm ảnh (`<= 5 MiB`) & Chồng thẻ Cloze Vuốt 4 Hướng

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\flashcards\SwipeableClozeStack.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\flashcards\FlashcardEditorModal.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\flashcards\FlashcardsView.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\flashcards\FlashcardsAndSwipeStack.test.tsx`

- [ ] **Step 1: Viết các test thất bại trước trong `FlashcardsAndSwipeStack.test.tsx` (`TDD`)**

Kiểm tra (Review Focus #5):
- Tạo/sửa bộ thẻ & tạo thẻ Basic/Cloze (`Bọc {{c1::...}}`), đính kèm ảnh từ picker & dán clipboard (`<= 5 MiB`, hiện ảnh qua `https://ashmedia.localhost/flashcard/<sha256>`), từ chối tệp `> 5 MiB` ở UI.
- Desktop: `Space` lật thẻ, `1–4` chấm FSRS-5, đồng thời chặn hoàn toàn phím tắt khi `isComposing === true` hoặc đang soạn trong modal/ô tìm kiếm.
- Mobile Swipe Stack: chạm (`<= 6 px`) lật đáp án Cloze, vuốt 4 hướng (`dx <= -56` -> `1 Lại`, `dx >= 56` -> `3 Tốt`, `dy <= -56` -> `4 Dễ`, `dy >= 56` -> `2 Khó`) sau khi lật, cùng 4 nút bấm `>= 48dp` bên dưới.
- Nhảy từ nguồn thẻ (`sourceQuestionId` / `sourceHighlightId`) sang Bàn học hoặc Thư viện PDF.

- [ ] **Step 2: Chạy Vitest xác nhận thất bại ban đầu**
- [ ] **Step 3: Triển khai `SwipeableClozeStack.tsx`, `FlashcardEditorModal.tsx`, `FlashcardsView.tsx`**
- [ ] **Step 4: Chạy Vitest & `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 7**

```powershell
git add src/features/flashcards
git commit -m "feat(flashcards-ui): implement FSRS-5 Flashcards view, <=5MiB image attach, and 4-way Swipeable Cloze Stack"
```

---

### Task 8: Tích hợp Vỏ 4 Trụ cột (`AppShell`, `CommandPalette`, `App.tsx`) & Dọn Preview Cũ

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\app\AppShell.tsx`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\app\CommandPalette.tsx`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\App.tsx`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\app\AppShellAndPalette.test.tsx`
- Remove: `d:\Dev\anesthesia-study-hub-rs\src\features\qbank-preview\QBankPreviewView.tsx` & `QBankPreviewAndEvidence.test.tsx` (thay thế hoàn toàn bằng `WorkbenchView` + `WorkbenchView.test.tsx`)

- [ ] **Step 1: Cập nhật test `AppShellAndPalette.test.tsx` theo điều hướng Slice 3 (`workbench`, `library`, `flashcards`, `settings`, `dashboard`, cùng hit `flashcard` trong `CommandPalette`) (`TDD`)**
- [ ] **Step 2: Chạy Vitest xác nhận test mới fail trước khi sửa `AppShell`/`CommandPalette`/`App.tsx`**
- [ ] **Step 3: Cập nhật `AppShell.tsx`, `CommandPalette.tsx`, `App.tsx` và gỡ `qbank-preview` thừa**
- [ ] **Step 4: Chạy toàn bộ Vitest, `tsc --noEmit` và `npm run build`**
- [ ] **Step 5: Commit Task 8**

```powershell
git add -A src
git commit -m "feat(shell): wire Workbench and Flashcards into 4-pillar AppShell, CommandPalette, and App"
```

---

### Task 9: Kiểm chứng Cổng Slice 3 Hai Nền tảng, Báo cáo Nghiệm thu & Kiểm duyệt Toàn nhánh

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\scripts\verify-slice3-release.ps1`
- Create: `d:\Dev\anesthesia-study-hub-rs\docs\benchmarks\slice-3-gate-report.md`

- [ ] **Step 1: Viết `scripts/verify-slice3-release.ps1`** (dựa trên `verify-slice2-release.ps1`, kiểm tra đủ Rust workspace tests, Clippy `-D warnings`, Vitest, `tsc --noEmit`, `npm run build`, `Assert-DistOfflineOnly`, Kotlin JUnit, và `verify-slice0-release.ps1` -> in `SLICE3_VERIFY_PASS=True`).
- [ ] **Step 2: Build Release Windows x64 + Android `arm64-v8a` / `x86_64` APKs (bảo đảm `jniLibs` chứa `.so` thật khớp SHA-256) và chạy `scripts/verify-slice3-release.ps1`.**
- [ ] **Step 3: Chạy kiểm thử thực nghiệm E2E trên Windows Release (`target\release\ash-app.exe --ash-project-root data\tmp\qa_slice3_win`) và Android AVD `gmhs_qa_pixel` (`app-x86_64-release.apk`)** — xác minh Tutor, Exam nghiêm ngặt + ca lâm sàng tuần tự, Split View 50/50 + tạo Cloze trên PDF, Flashcards + ảnh `<= 5 MiB` + Swipe 4 hướng, `dumpsys meminfo` `< 150,000 KB` và `0` crash `logcat`.
- [ ] **Step 4: Ghi số liệu thực nghiệm vào `docs/benchmarks/slice-3-gate-report.md` và commit.**
- [ ] **Step 5: Thực hiện Final Whole-Branch Review (`references/final-review.md`) với subagent `pro`, xử lý 1 đợt sửa duy nhất nếu có phát hiện Critical/Important, chạy lại `scripts/verify-slice3-release.ps1`, dọn `.superpowers/sdd/slice-3/`, và trình bày kết quả nghiệm thu.**
