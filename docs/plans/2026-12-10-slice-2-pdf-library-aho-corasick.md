# Slice 2: Thư viện PDF Thuần, Highlight & Chỉ mục Thuật ngữ Cá nhân Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng hoàn chỉnh phân hệ Thư viện PDF thuần (`library_books`, `reading_positions`, `library_bookmarks`, `library_highlights`), nâng cấp lõi `PDFium` để đọc sách y khoa `500+ MB` mượt đa trang (worker 2 mức ưu tiên, quad-tile `>= 175%`, mục lục TOC, `FPDF_GetPageLabel`, tìm `Ctrl+F` phân lô hủy được hỗ trợ tiếng Việt có/không dấu), bộ lập chỉ mục thuật ngữ cá nhân `aho-corasick` + ánh xạ trích dẫn `referenceSource` → trang sách PDF, chuyển vỏ giao diện sang kiến trúc **4 Trụ cột** (`48px` icon rail Desktop + `Floating Thumb Pill` Mobile + **Mobile 72% Bottom Evidence Sheet** + màn Xem trước QBank tra cứu thuật ngữ + mục Cài đặt gom công cụ Slice 1), và vượt qua toàn bộ tiêu chí Cổng Slice 2 trên cả Windows x64 và Android.

**Architecture:** Áp dụng **Phương án A** đã được Product Owner phê duyệt (`2026-12-10`): giữ `anesthesia.sqlite` siêu gọn theo Schema v1 (`33` bảng `STRICT`, `WAL`, `PRAGMA foreign_keys = ON`) và thời gian sao lưu hằng ngày `< 1 giây` bằng cách không đổ toàn văn PDF vào SQLite; thay vào đó nâng cấp `ash-pdfium-worker` thành hàng đợi 2 mức ưu tiên (`crossbeam_channel::select_biased!`) để dựng trang/text luôn chen trước prefetch `page ± 1` và tìm `Ctrl+F` phân lô có `AtomicU64` hủy tức thì, dựng quad-tile 2×2 qua `PdfBitmap::empty` + `PdfRenderConfig::set_origin` ở zoom `>= 175%`, duy trì `KnowledgeIndex` (`aho-corasick 1.1.5`) trong `RwLock` tự rebuild sau mọi thay đổi highlight/bookmark/restore, dùng Win32 `GetOpenFileNameW` (`windows-sys`, `OFN_NOCHANGEDIR`) trên Windows kết hợp `AshSafStoragePlugin.pickAndImportPdf` trên Android, và dựng vỏ `AppShell` 4 Trụ cột theo [ash_rs_4pillar_prototype.html](../design/ash_rs_4pillar_prototype.html).

**Tech Stack:** Rust `1.100.1` (edition 2024), `pdfium-render 0.9.7`, `aho-corasick 1.1.5` (đã khóa trong `Cargo.lock`), `rusqlite 0.35` (`bundled` + `FTS5`), `crossbeam-channel 0.5`, `lru 0.19`, `sha2 0.11`, `unicode-normalization 0.1`, `windows-sys 0.61` (`Win32_UI_Controls_Dialogs` trên Windows), `tauri 2`, React `19.3`, TypeScript `5.8`, Tailwind CSS `v4`, `lucide-react`, Vitest `5.1` + jsdom.

**Spec:** [docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md](../specs/2026-12-09-anesthesia-study-hub-rs-design.md)
**Slice 1 Approved Gate:** [docs/benchmarks/slice-1-gate-report.md](../benchmarks/slice-1-gate-report.md)
**Locked UI Prototype:** [docs/design/ash_rs_4pillar_prototype.html](../design/ash_rs_4pillar_prototype.html)

---

## Quyết định Thiết kế Slice 2 Đã Chốt (Approaches)

1. **Chuyển luôn sang Vỏ 4 Trụ cột (`AppShell`, PO chọn Phương án 1):** Thay màn kiểm chứng Slice 0–1 trong `src/App.tsx` bằng `AppShell` hoàn chỉnh (`48px`/`240px` sidebar Desktop, `Floating Thumb Pill` tự ẩn trên Mobile, Tối/Sáng/Serif, `Ctrl+K`), triển khai **Thư viện PDF** đầy đủ, bổ sung màn **Xem trước QBank & Tra cứu thuật ngữ** đọc dữ liệu thật từ DB Slice 1 để bấm trực tiếp vào thuật ngữ `aho-corasick` và kéo **Mobile 72% Bottom Evidence Sheet**, đồng thời gom các công cụ nhập GMHS/Backup/tự kiểm tra Slice 1 vào mục **Cài đặt**.
2. **Kiến trúc PDF, Tìm `Ctrl+F` & Chỉ mục `aho-corasick` (PO chọn Phương án A):**
   - **Chọn Phương án A:** Worker `PDFium` 2 mức ưu tiên + Quad-Tile 2×2 khi zoom `>= 175%` + quét `Ctrl+F` theo từng lô hủy được quanh trang hiện tại + `KnowledgeIndex` trong RAM + `GetOpenFileNameW` trên Windows. Bảo toàn nguyên vẹn kích thước nhỏ gọn của `anesthesia.sqlite`, sao lưu `< 1 giây`, ngân sách RAM `< 150 MiB` và dung lượng phát hành.
   - **Loại Phương án B (Pre-index toàn văn PDF vào SQLite `FTS5`):** Đổ 3–5 bộ sách y khoa ~10.000 trang vào `search_fts` (cả NFC + folded) khiến `anesthesia.sqlite` phình thêm `80–200 MB`, làm chậm nhập sách, hao pin Android và phá vỡ cam kết sao lưu hằng ngày `< 1 giây` (`§7.2`).
   - **Loại `PDF.js` trong WebView:** Vi phạm Anti-Goal `§2.3` vì rủi ro phình JS heap và sập OOM khi mở sách `500+ MB` trên Android WebView.

---

## Global Constraints

- Công cụ đã xác minh: `rustc 1.100.1`, `cargo 1.100.1`, `Node v24.22.1`, `JDK 25`, `Android SDK 36.0.0`, `NDK 28.2.13676358` (luôn dot-source `scripts/dev-env.ps1` trước mọi lệnh Android).
- Duy trì 100% ngưỡng phát hành đã chốt: Windows Release (`.exe` + `pdfium.dll`) `<= 23,068,672` bytes (`22 MiB`); Android `arm64-v8a` Release APK `<= 25,165,824` bytes (`24 MiB`); `100%` segment `LOAD` của mọi `.so` đạt `Align >= 0x4000` (`16 KiB`); `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền Camera/Storage trong `AndroidManifest.xml`; Android AVD `TOTAL PSS < 150,000 KB` (`150 MiB`), `0` crash `logcat`.
- Không thay đổi cấu trúc `anesthesia.sqlite` Schema v1 (`user_version = 1`, `33` bảng `STRICT`, `WAL`, `PRAGMA foreign_keys = ON`). Sách PDF thuần lưu trực tiếp tại `library/books/<book_uuid>.pdf` (không mã hóa `.ashpdf`, loại trừ khỏi backup tự động hằng ngày trừ khi người dùng bật `include_pdfs`).
- Chống bịa đặt (`§2.3`, `§3.1`, `§5.3`): `KnowledgeIndex` chỉ lập chỉ mục từ 4 nguồn tuyển chọn của chính người dùng (`library_highlights.term_tags_json`, Cloze `{{cN::...}} >= 3`, Basic `front <= 60`, `library_bookmarks.label >= 4` đã lọc nhãn chung), luôn hiển thị nguyên văn trích đoạn/ghi chú/bookmark kèm liên kết trang PDF, tuyệt đối không tự sinh nội dung y khoa; `qbank::preview` chỉ đọc từ `question_heads -> question_revisions` bất biến.
- Không truyền ảnh trang PDF hay ảnh SVG/Flashcard bằng Base64 qua IPC JSON; toàn bộ qua custom URI protocol bất đồng bộ `https://ashpdf.localhost/...` và `https://ashmedia.localhost/...`.
- Kỷ luật giao diện `§6.5`: hai cực `Matte Obsidian` Dark & `Warm Archival Ivory` Light, lưới `4px`, trọng lượng chữ chỉ `400`/`500`/`600`, `font-variant-numeric: tabular-nums` cho mọi con số, `0` emoji/neon glow/gradient text/dấu chấm than, vùng chạm mobile `>= 48×48dp`, mọi phím tắt đơn và `Ctrl+K`/`Ctrl+F` tự nhường quyền khi đang gõ IME (`Telex`/`VNI`: `isComposing === true`, `keyCode === 229`, chu kỳ `compositionstart` → `compositionend`) hoặc trong `INPUT`/`TEXTAREA`/`SELECT`/`contentEditable`.
- Mọi tệp nguồn/tài liệu lưu `UTF-8 without BOM`, kết thúc dòng `LF`; không tạo git worktree trên Windows cho kho `data/`.

---

## Review Focus

1. **Tránh đói luồng `ash-pdfium-worker` & hủy `Ctrl+F` tức thì trên sách 2.000–3.000 trang (Task 1):** Dùng 2 kênh ưu tiên (`select_biased!`) để lệnh dựng trang/trích xuất text/TOC luôn chen trước prefetch `page ± 1` và quét tìm kiếm; `search_book_batch` kiểm tra `AtomicU64` `search_seq` giữa từng trang để dừng ngay khi người dùng gõ tiếp hoặc đổi sách, đồng thời `open_book` chỉ đọc metadata + kích thước trang 0 (`< 5 ms`) còn kích thước/nhãn trang đọc theo cửa sổ `get_page_metrics_window`. -> Pinned by `high_priority_render_preempts_low_priority_and_search_seq_cancels_batch` (Task 1).
2. **Toán học tọa độ Quad-Tile `PdfBitmap::empty` + `set_origin` ở zoom `>= 175%` & trần `96 MiB` (Task 1 & Task 5):** Vẽ từng góc phần tư `(row, col) ∈ {0,1}²` bằng `PdfBitmap::empty(tile_w, tile_h, PdfBitmapFormat::BGRA)` + `PdfRenderConfig::new().set_fixed_size(full_w, full_h).set_origin(-tile_x, -tile_y)` + `page.render_into_bitmap_with_config` phải tạo PNG khớp kích thước, không tràn `TileLruCache <= 96 MiB`, và `ashpdf://` từ chối mọi tham số `tile` sai định dạng với HTTP `400`. -> Pinned by `quad_tile_renders_all_four_quadrants_within_cache_cap` (Task 1) & `parses_quad_tile_query_and_rejects_malformed_tile_with_400` (Task 5).
3. **Khóa ngoại `ON DELETE RESTRICT` & giải phóng khóa tệp Windows khi xóa sách hoặc khôi phục Backup (Task 2 & Task 5):** Xóa sách phải kiểm tra tham chiếu `flashcards.source_highlight_id`, điền `source_device_id` an toàn vào `sync_tombstones` 180 ngày cho mọi highlight/bookmark của sách, dọn `search_fts` và xóa theo thứ tự con trước cha trước khi gỡ `.pdf` sau commit; `backup_restore_archive` phải gọi `pdf_engine.close_all_books()` trước khi hoán đổi tệp và rebuild `KnowledgeIndex` sau khi mở lại DB. -> Pinned by `delete_book_tombstones_annotations_cleans_fts_and_respects_fk` (Task 2) & `backup_restore_closes_open_pdfs_and_rebuilds_knowledge_index` (Task 5).
4. **Ranh giới từ Unicode tiếng Việt, lọc nhãn bookmark chung & chỉ số `UTF-16` cho React trong `aho-corasick` (Task 3 & Task 8):** `"MAC"` không được khớp bên trong `"stomach"`, `"đặt nội khí quản"` phải khớp bất kể NFC/NFD hay hoa/thường, nhãn bookmark chung (`"Chapter 1"`, `"Chương 2"`, `"Mục lục"`) bị loại, và `MatchedTermSpan` trả `start_utf16`/`end_utf16` để React cắt chuỗi chính xác không dùng `dangerouslySetInnerHTML`. -> Pinned by `aho_corasick_enforces_vietnamese_boundaries_excludes_generic_bookmarks_and_emits_utf16_offsets` (Task 3) & `TermHighlightedText.test.tsx` (Task 8).
5. **Chuẩn hóa hộp chọn chữ đa dòng, an toàn IME `Telex`/`VNI` & chốt phát hành Release (Task 6, Task 7 & Task 9):** `Range.getClientRects()` trên WebView2/Android WebView có thể sinh hộp rỗng, chồng lấn hoặc tràn `[0..1]`; `selectionRects.ts` phải chuẩn hóa, cắt biên `[0..1]` và gộp hộp cùng dòng; mọi ô ghi chú lề/`Ctrl+F`/tag phải chặn phím tắt toàn cục khi `isComposing`; và toàn bộ nâng cấp vẫn giữ vững `<= 22 MiB` Win / `<= 24 MiB` arm64 APK / `16 KiB` ELF / `< 150 MiB` AVD PSS. -> Pinned by `selectionRects.test.ts` (Task 7), `keyboard.test.ts` (Task 6) & `scripts/verify-slice2-release.ps1` (Task 9).

---

## File Structure

```text
d:\Dev\anesthesia-study-hub-rs\
├── crates/ash-core/
│   ├── Cargo.toml                                    # + aho-corasick = "1.1"
│   ├── src/
│   │   ├── lib.rs                                    # + pub mod knowledge;
│   │   ├── knowledge/
│   │   │   ├── mod.rs                                # Export KnowledgeIndex, CitationResolver & KnowledgeError
│   │   │   ├── term_index.rs                         # aho-corasick 4 nguồn tuyển chọn, ranh giới Unicode, UTF-16 spans
│   │   │   └── citation_resolver.rs                  # Phân tích referenceSource + ánh xạ trang in/offset -> page_index
│   │   ├── library/
│   │   │   ├── mod.rs                                # Export search, store, tile_cache, pdf_engine
│   │   │   ├── tile_cache.rs                         # + TileRegion::{Full, Quad { row, col }} trong TileCacheKey
│   │   │   ├── search.rs                             # Tìm text có/không dấu tiếng Việt trên trang PDF + tọa độ [0..1]
│   │   │   ├── pdf_engine.rs                         # Worker 2 ưu tiên, quad-tile, TextLayoutLruCache, TOC, page labels, Ctrl+F batch
│   │   │   └── store.rs                              # CRUD library_books, reading_positions, bookmarks, highlights, FTS5, tombstones
│   │   └── qbank/
│   │       ├── mod.rs                                # + pub mod preview;
│   │       └── preview.rs                            # Truy vấn đọc-chỉ câu hỏi active + MatchedTermSpan + SVG bindings
│   └── tests/
│       ├── pdf_engine_tests.rs                       # Mở rộng test quad-tile, TOC, page_label, priority & search_seq cancel
│       ├── library_store_tests.rs                    # Test nhập streaming, dedup sha256, highlights/bookmarks, FTS5, delete + tombstones
│       ├── knowledge_index_tests.rs                  # Test 4 nguồn aho-corasick, Unicode boundaries, generic bookmark filter, citations
│       └── qbank_preview_tests.rs                    # Test đọc-chỉ QBank preview + term spans + SVG media
├── src-tauri/
│   ├── Cargo.toml                                    # + windows-sys Win32_UI_Controls_Dialogs trên cfg(windows)
│   └── src/
│       ├── lib.rs                                    # Init KnowledgeIndex + pdf_search_seq + đăng ký commands::library::* & preview
│       ├── platform/
│       │   ├── mod.rs                                # Export desktop picker helpers
│       │   └── win_dialog.rs                         # Win32 GetOpenFileNameW chọn PDF đa ký tự Unicode (OFN_NOCHANGEDIR)
│       ├── protocols/
│       │   └── ashpdf.rs                             # Hỗ trợ ?scale=...&tile=r_c (quad-tile 0..=1) + validate chặt trả 400
│       └── commands/
│           ├── mod.rs                                # + pub mod library;
│           ├── spike.rs                              # Mở rộng AppState (+ knowledge_index: RwLock, pdf_search_seq: AtomicU64)
│           ├── slice1.rs                             # Đóng hết PDF đang mở khi restore + rebuild KnowledgeIndex sau restore
│           └── library.rs                            # Typed IPC Slice 2: library_*, knowledge_*, qbank_*_preview_*
├── src/
│   ├── styles/tokens.css                             # Token Obsidian Dark / Warm Archival Ivory, Serif, 5 màu highlight, 72% sheet, pill
│   ├── lib/
│   │   ├── protocol.ts                               # + tham số tile?: { row: 0 | 1; col: 0 | 1 } cho buildPdfTileUrl
│   │   ├── protocol.test.ts                          # + test URL quad-tile & clamp
│   │   ├── keyboard.ts                               # + helper isPaletteOrFindShortcut an toàn IME Telex/VNI
│   │   ├── keyboard.test.ts                          # + test phím tắt Ctrl+K / Ctrl+F với composition
│   │   └── tauriApi.ts                               # Typed invoke wrappers + DTO TypeScript khớp 1-1 backend camelCase
│   ├── app/
│   │   ├── AppShell.tsx                              # Khung 4 Trụ cột (48px/240px Desktop rail, Floating Thumb Pill Mobile, Tối/Sáng/Serif)
│   │   └── CommandPalette.tsx                        # <dialog> Ctrl+K tìm nhanh sách, bookmark, highlight, QBank (FTS5)
│   ├── features/
│   │   ├── settings/
│   │   │   └── SettingsView.tsx                      # Toàn bộ công cụ Slice 1 (GMHS, FTS5, SVG Arimo, DPAPI/Keystore, Backup/Restore, telemetry)
│   │   ├── library/
│   │   │   ├── selectionRects.ts                     # Chuẩn hóa Range.getClientRects() -> [0..1] + gộp hộp cùng dòng
│   │   │   ├── selectionRects.test.ts                # Unit tests gộp/cắt biên rects & loại hộp rỗng
│   │   │   ├── PdfPageCanvas.tsx                     # Lớp ảnh ashpdf:// (full hoặc 2x2 quad-tile) + highlight/search overlay + text layer
│   │   │   ├── PdfReaderPane.tsx                     # Cuộn ảo hóa visible ± 1, prefetch ±1, Ctrl+F phân lô, popover 5 màu + note + tags
│   │   │   ├── PdfReaderPane.test.tsx                # Unit/component tests Ctrl+F, IME composition guard, highlight & page jump
│   │   │   ├── LibrarySidebar.tsx                    # Tủ sách + nhập PDF + alias/offset, TOC, Bookmarks, Highlights
│   │   │   └── LibraryView.tsx                       # Ghép Sidebar + PdfReaderPane + chế độ đọc toàn màn hình Mobile
│   │   ├── knowledge/
│   │   │   ├── TermHighlightedText.tsx               # Render text + nút thuật ngữ gạch chân theo startUtf16/endUtf16 (0 innerHTML)
│   │   │   ├── TermHighlightedText.test.tsx          # Test Unicode tiếng Việt + multi-span + click handler
│   │   │   ├── TermInspectorCard.tsx                 # Thẻ tri thức ngữ cảnh hiển thị trích đoạn/ghi chú/bookmark cá nhân
│   │   │   └── MobileEvidenceSheet.tsx               # Bottom Evidence Sheet cao 72% cho Android Mobile nhúng PdfReaderPane gọn
│   │   └── qbank-preview/
│   │       └── QBankPreviewView.tsx                  # Danh sách & xem trước câu hỏi QBank thật + SVG + tra cứu thuật ngữ + Evidence Sheet/Split
│   └── App.tsx                                       # Kết nối AppShell với LibraryView, QBankPreviewView, SettingsView & placeholder Slice 3/4
├── scripts/
│   └── verify-slice2-release.ps1                     # Gate tự động toàn workspace + Kotlin + sizes + 16 KiB + Manifest
└── docs/benchmarks/
    └── slice-2-gate-report.md                        # Báo cáo thực nghiệm Cổng Slice 2 (Windows Release + Android arm64 / AVD)
```

---

### Task 1: `crates/ash-core::library` (Phần 1) — Worker `PDFium` 2 Mức Ưu tiên, Quad-Tile `>= 175%`, `TextLayoutLruCache`, TOC, `page_label` & Tìm `Ctrl+F` Phân lô Hủy được

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\tile_cache.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\search.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\pdf_engine.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\mod.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\pdf_engine_tests.rs`

**Interfaces:**
- Consumes: `pdfium_render 0.9`, `crossbeam_channel::{bounded, unbounded, select_biased}`, `lru::LruCache`, `image`, `uuid::Uuid`, `crate::db::fts::{normalize_vietnamese_nfc, fold_vietnamese_search_text}`.
- Produces:
  - `tile_cache.rs`:
    - `#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)] pub enum TileRegion { Full, Quad { row: u8, col: u8 } }`
    - `pub struct TileCacheKey { pub book_id: Uuid, pub page_index: u32, pub scale_permille: u32, pub tile: TileRegion }`
  - `search.rs`:
    - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct NormalizedRect { pub x: f32, pub y: f32, pub w: f32, pub h: f32 }`
    - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct PdfSearchHit { pub page_index: u32, pub page_label: Option<String>, pub snippet: String, pub rects: Vec<NormalizedRect> }`
    - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct PdfSearchBatchResult { pub query: String, pub scanned_pages: u32, pub next_page_index: Option<u32>, pub done: bool, pub cancelled: bool, pub hits: Vec<PdfSearchHit> }`
    - `pub(crate) fn search_page_layout_with_boxes(layout: &PdfPageTextLayout, page_label: Option<&str>, query: &str) -> Vec<PdfSearchHit>`
  - `pdf_engine.rs`:
    - Mở rộng `PdfError`: thêm `InvalidTile { row: u8, col: u8 }`.
    - Mở rộng `PdfBookMetadata`: thêm `pub title: Option<String>`, `pub author: Option<String>`.
    - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct PdfPageMetrics { pub page_index: u32, pub width_pt: f32, pub height_pt: f32, pub label: Option<String> }`
    - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct PdfTocItem { pub title: String, pub page_index: Option<u32>, pub depth: u8, pub children: Vec<PdfTocItem> }`
    - `pub const DEFAULT_TEXT_LAYOUT_CACHE_PAGES: usize = 16;`
    - `pub const MAX_TOC_ITEMS: usize = 4000;`
    - `pub const MAX_TOC_DEPTH: u8 = 12;`
    - Phương thức trên `PdfEngine`:
      - Giữ nguyên chữ ký `render_page_png(&self, book_id: Uuid, page_index: u32, scale_permille: u32) -> Result<Vec<u8>, PdfError>` (ủy quyền sang `render_page_tile_png(..., TileRegion::Full)`).
      - `pub fn render_page_tile_png(&self, book_id: Uuid, page_index: u32, scale_permille: u32, tile: TileRegion) -> Result<Vec<u8>, PdfError>`
      - `pub fn prefetch_adjacent_pages(&self, book_id: Uuid, center_page: u32, scale_permille: u32)` (gửi kênh ưu tiên thấp `low_tx`, bỏ qua im lặng nếu kênh đầy hoặc ngoài biên trang)
      - `pub fn get_page_metrics_window(&self, book_id: Uuid, start_page: u32, count: u32) -> Result<Vec<PdfPageMetrics>, PdfError>` (giới hạn tối đa `200` trang/lần)
      - `pub fn extract_toc(&self, book_id: Uuid) -> Result<Vec<PdfTocItem>, PdfError>`
      - `pub fn resolve_printed_page_label(&self, book_id: Uuid, printed_label: &str, page_label_offset: i32) -> Result<Option<u32>, PdfError>`
      - `pub fn search_book_batch(&self, book_id: Uuid, query: &str, start_page: u32, max_pages: u32, search_seq: &AtomicU64, expected_seq: u64) -> Result<PdfSearchBatchResult, PdfError>`
      - `pub fn close_all_books(&self) -> Result<(), PdfError>`

- [ ] **Step 1: Cập nhật các test cũ trong `pdf_engine_tests.rs` theo `TileRegion::Full` và viết 3 bài test thất bại mới (`TDD`)**

Trong `crates/ash-core/tests/pdf_engine_tests.rs`:
1. Sửa các `TileCacheKey` cũ thêm `tile: TileRegion::Full` và tạo helper tạo PDF có `/PageLabels` (`0..2` La Mã chữ thường `/r`, `2..4` thập phân `/D`) và `/Outlines` 2 cấp để dùng chung cho test.
2. `quad_tile_renders_all_four_quadrants_within_cache_cap`: mở PDF 1 trang, gọi `engine.render_page_tile_png(book_id, 0, 2000, TileRegion::Quad { row, col })` cho đủ 4 ô `(0,0)`, `(0,1)`, `(1,0)`, `(1,1)` và khẳng định cả 4 đều bắt đầu bằng `\x89PNG\r\n\x1a\n`, giải mã PNG có tổng `width` và `height` khớp trang `2000‰`, không có ô nào toàn rỗng khi trang có chữ trải rộng, và `engine.memory_stats().tile_cache_bytes <= max_cache_bytes`; đồng thời khẳng định `TileRegion::Quad { row: 2, col: 0 }` trả `Err(PdfError::InvalidTile { row: 2, col: 0 })`.
3. `extracts_pdf_toc_and_resolves_printed_page_labels_with_offset`: xác nhận `extract_toc(book_id)` trả cây mục lục có tiêu đề và `page_index` đúng, `get_page_metrics_window(book_id, 0, 4)` trả đủ 4 trang kèm `label` (`"i"`, `"ii"`, `"1"`, `"2"`), và `resolve_printed_page_label(book_id, "ii", 0)` trả `Some(1)`, `resolve_printed_page_label(book_id, "2", 0)` trả `Some(3)`, còn với PDF không có `/PageLabels` thì `"10"` với `page_label_offset = 4` trả `Some(13)` (kẹp không vượt quá biên trang).
4. `high_priority_render_preempts_low_priority_and_search_seq_cancels_batch`: trên PDF 6 trang chứa `"Đặt nội khí quản khó"`, gọi `search_book_batch(book_id, "dat noi khi quan", 0, 6, &seq, 1)` trả khớp có `rects` nằm trong `[0..1]`; khi đổi `seq.store(2, Ordering::Release)` thì `search_book_batch(..., expected_seq = 1)` trả ngay `cancelled == true` và `done == false`; gọi song song `prefetch_adjacent_pages` cùng `render_page_tile_png` trả kết quả đầy đủ không lỗi kênh.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test pdf_engine_tests`
Expected: FAIL vì chưa có `TileRegion`, `search.rs`, và các phương thức mới trên `PdfEngine`.

- [ ] **Step 3: Triển khai `tile_cache.rs`, `search.rs`, `pdf_engine.rs` và `mod.rs`**

Quy tắc triển khai bắt buộc:
- Trong `pdf_engine.rs`:
  - Tạo hàm dùng chung `compute_target_page_size(width_pt: f32, height_pt: f32, scale_permille: u32) -> (i32, i32)`: `target_w = ((width_pt * scale_factor * (96.0 / 72.0)).round() as i32).clamp(160, 3600)` và `target_h = ((target_w as f32 * (height_pt / width_pt)).round() as i32).max(1)`.
  - Với `TileRegion::Full`: dùng `page.render_with_config(&PdfRenderConfig::new().set_fixed_size(full_w, full_h))`.
  - Với `TileRegion::Quad { row, col }` (`row <= 1 && col <= 1`): tính `mid_x = full_w / 2`, `mid_y = full_h / 2`, `(tile_x, tile_w)` và `(tile_y, tile_h)`; cấp `PdfBitmap::empty(tile_w, tile_h, PdfBitmapFormat::BGRA)` rồi gọi `page.render_into_bitmap_with_config(&mut bmp, &PdfRenderConfig::new().set_fixed_size(full_w, full_h).set_origin(-tile_x, -tile_y).set_clear_color(PdfColor::WHITE))`.
  - Chia 2 kênh vào worker (`high_tx` unbounded/bounded cho dựng trang, text layout, metrics, TOC, page label, close; `low_tx` bounded `32` cho prefetch và từng lượt đọc text phục vụ `search_book_batch`), vòng lặp worker dùng `crossbeam_channel::select_biased! { recv(high_rx) -> ... , recv(low_rx) -> ... }` để đảm bảo tác vụ nền không bao giờ làm đơ trang đang xem.
  - Thêm `TextLayoutLruCache` (`LruCache< (Uuid, u32), Arc<PdfPageTextLayout> >`, cap `16`) gắn generation của `book_id` và xóa theo sách khi đóng/mở lại hoặc bị eviction.
  - Trong `extract_toc`: duyệt `doc.bookmarks().root()` đệ quy tối đa `depth <= MAX_TOC_DEPTH` và tổng `items <= MAX_TOC_ITEMS` (tránh treo vô hạn với cây bookmark vòng lặp trong PDF hỏng), lấy trang đích qua `bookmark.destination().or_else(|| bookmark.action().and_then(|a| a.as_local_destination_action()).and_then(|l| l.destination().ok()))`.
  - Trong `search_book_batch`: quét tối đa `max_pages.clamp(1, 32)` trang mỗi lần gọi bắt đầu từ `start_page` (vòng tròn hết tổng số trang nếu cần hoặc báo `next_page_index`), kiểm tra `search_seq.load(Ordering::Acquire) != expected_seq` trước mỗi trang; sử dụng `search_page_layout_with_boxes` dùng chung bộ chuẩn hóa NFC + gấp chữ `đ`/`Đ` của `crates/ash-core/src/db/fts.rs` và ghép các hộp từ khớp thành `NormalizedRect`.

- [ ] **Step 4: Chạy toàn bộ test & clippy `ash-core`**

Run: `cargo test -p ash-core --test pdf_engine_tests; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS toàn bộ `pdf_engine_tests`, `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 1**

```powershell
git add crates/ash-core/src/library crates/ash-core/tests/pdf_engine_tests.rs
git commit -m "feat(pdf): add 2-tier priority PDFium worker, quad-tile rendering, TOC, page labels, and cancellable Ctrl+F search"
```

---

### Task 2: `crates/ash-core::library::store` — Quản lý Thư viện SQLite (`library_books`, `reading_positions`, `library_bookmarks`, `library_highlights`), Nhập PDF Thuần, `FTS5` & Tombstone 180 ngày

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\store.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\library_store_tests.rs`

**Interfaces:**
- Consumes: `ash_storage::{StorageLayout, StorageError, validate_book_uuid, validate_safe_rel_path}`, `crate::db::{DbError, fts}`, `crate::library::pdf_engine::PdfEngine`, `rusqlite`, `sha2`, `serde_json`, `uuid::Uuid`.
- Produces (`store.rs`):
  - Hằng số:
    - `pub const LIBRARY_BOOK_FTS_ENTITY_KIND: &str = "library_book";`
    - `pub const LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND: &str = "library_highlight";`
    - `pub const LIBRARY_BOOKMARK_FTS_ENTITY_KIND: &str = "library_bookmark";`
    - `pub const TOMBSTONE_TTL_MS: i64 = 180 * 24 * 60 * 60 * 1000;`
    - `pub const HIGHLIGHT_COLORS: &[&str] = &["amber", "teal", "emerald", "cobalt", "rose"];`
  - Lỗi & DTO (`#[serde(rename_all = "camelCase")]`):
    - `pub enum LibraryStoreError { InvalidInput(&'static str), InvalidPdfHeader, BookNotFound(String), HighlightNotFound(String), BookmarkNotFound(String), BookReferencedByFlashcards(usize), Db(DbError), Storage(StorageError), Pdf(PdfError), Io(std::io::Error) }`
    - `pub struct LibraryBookRecord { pub id: String, pub title: String, pub authors: String, pub citation_aliases: Vec<String>, pub page_label_offset: i32, pub file_rel_path: String, pub file_sha256: String, pub page_count: u32, pub file_size_bytes: u64, pub last_opened_ms: Option<i64>, pub created_ms: i64, pub updated_ms: i64 }`
    - `pub struct BookImportResult { pub book: LibraryBookRecord, pub deduplicated: bool }`
    - `pub struct ReadingPositionRecord { pub book_id: String, pub page_index: u32, pub scroll_offset_permille: i32, pub zoom_permille: i32, pub updated_ms: i64 }`
    - `pub struct LibraryBookmarkRecord { pub id: String, pub book_id: String, pub page_index: u32, pub label: String, pub created_ms: i64, pub updated_ms: i64 }`
    - `pub struct NormalizedHighlightRect { pub x: f32, pub y: f32, pub w: f32, pub h: f32 }`
    - `pub struct LibraryHighlightRecord { pub id: String, pub book_id: String, pub page_index: u32, pub rects: Vec<NormalizedHighlightRect>, pub color_key: String, pub quoted_text: String, pub note_text: String, pub term_tags: Vec<String>, pub created_ms: i64, pub updated_ms: i64 }`
    - `pub struct UpdateBookMetadataInput { pub title: String, pub authors: String, pub citation_aliases: Vec<String>, pub page_label_offset: i32 }`
    - `pub struct CreateHighlightInput { pub book_id: String, pub page_index: u32, pub rects: Vec<NormalizedHighlightRect>, pub color_key: String, pub quoted_text: String, pub note_text: String, pub term_tags: Vec<String> }`
    - `pub struct UpdateHighlightInput { pub color_key: String, pub note_text: String, pub term_tags: Vec<String> }`
  - Hàm nghiệp vụ:
    - `pub fn import_pdf_book_from_path(conn: &mut Connection, layout: &StorageLayout, pdf_engine: &PdfEngine, source_path: &Path, now_ms: i64) -> Result<BookImportResult, LibraryStoreError>`
    - `pub fn register_imported_pdf_in_library(conn: &mut Connection, layout: &StorageLayout, pdf_engine: &PdfEngine, book_id: Uuid, staged_pdf_path: &Path, display_filename: Option<&str>, now_ms: i64) -> Result<BookImportResult, LibraryStoreError>`
    - `pub fn list_library_books(conn: &Connection) -> Result<Vec<LibraryBookRecord>, LibraryStoreError>`
    - `pub fn get_library_book(conn: &Connection, book_id: &str) -> Result<Option<LibraryBookRecord>, LibraryStoreError>`
    - `pub fn update_library_book_metadata(conn: &mut Connection, book_id: &str, input: UpdateBookMetadataInput, now_ms: i64) -> Result<LibraryBookRecord, LibraryStoreError>`
    - `pub fn delete_library_book(conn: &mut Connection, layout: &StorageLayout, pdf_engine: &PdfEngine, book_id: &str, now_ms: i64) -> Result<(), LibraryStoreError>`
    - `pub fn upsert_reading_position(conn: &Connection, book_id: &str, page_index: u32, scroll_offset_permille: i32, zoom_permille: i32, now_ms: i64) -> Result<ReadingPositionRecord, LibraryStoreError>`
    - `pub fn get_reading_position(conn: &Connection, book_id: &str) -> Result<Option<ReadingPositionRecord>, LibraryStoreError>`
    - `pub fn create_bookmark(conn: &mut Connection, book_id: &str, page_index: u32, label: &str, now_ms: i64) -> Result<LibraryBookmarkRecord, LibraryStoreError>`
    - `pub fn list_bookmarks(conn: &Connection, book_id: &str) -> Result<Vec<LibraryBookmarkRecord>, LibraryStoreError>`
    - `pub fn update_bookmark(conn: &mut Connection, bookmark_id: &str, label: &str, now_ms: i64) -> Result<LibraryBookmarkRecord, LibraryStoreError>`
    - `pub fn delete_bookmark(conn: &mut Connection, bookmark_id: &str, now_ms: i64) -> Result<(), LibraryStoreError>`
    - `pub fn create_highlight(conn: &mut Connection, input: CreateHighlightInput, now_ms: i64) -> Result<LibraryHighlightRecord, LibraryStoreError>`
    - `pub fn list_highlights(conn: &Connection, book_id: &str, page_index: Option<u32>) -> Result<Vec<LibraryHighlightRecord>, LibraryStoreError>`
    - `pub fn update_highlight(conn: &mut Connection, highlight_id: &str, input: UpdateHighlightInput, now_ms: i64) -> Result<LibraryHighlightRecord, LibraryStoreError>`
    - `pub fn delete_highlight(conn: &mut Connection, highlight_id: &str, now_ms: i64) -> Result<(), LibraryStoreError>`
    - `pub fn suggest_highlight_term_tags(quoted_text: &str) -> Vec<String>`

- [ ] **Step 1: Viết 5 bài test thất bại trước trong `crates/ash-core/tests/library_store_tests.rs` (`TDD`)**

1. `imports_pdf_streaming_deduplicates_by_sha256_and_rolls_back_invalid_file`:
   - Nhập PDF 3 trang từ tệp nguồn -> `deduplicated == false`, tệp tồn tại ở `layout.library_books_dir/<book_id>.pdf`, `file_rel_path == "library/books/<book_id>.pdf"`, `page_count == 3`, tìm thấy qua `fts::search_fts(..., Some("library_book"), 10)`.
   - Nhập lại chính tệp đó (kể cả qua `register_imported_pdf_in_library` với `book_id` mới như Android SAF vừa chép vào `library/books/`) -> trả `deduplicated == true`, giữ nguyên bản ghi ban đầu, và xóa bản dư mới tạo trên đĩa.
   - Nhập tệp không có header `%PDF-` -> trả `Err(LibraryStoreError::InvalidPdfHeader)`, không để lại tệp rác trong `library/books/` và không có bản ghi DB.
2. `persists_reading_position_and_clamps_page_index`:
   - Gọi `upsert_reading_position` với `page_index = 999`, `scroll_offset_permille = 1500`, `zoom_permille = 9999` -> tự kẹp vào `[0..page_count-1]`, `[0..1000]`, `[250..5000]`; ghi nhận `last_opened_ms` trên `library_books`.
3. `crud_highlights_and_bookmarks_sync_fts5_and_write_180_day_tombstones`:
   - Tạo highlight màu `"amber"` có `quoted_text = "Đặt nội khí quản thức tỉnh bằng ống soi mềm"`, `note_text = "Kiểm tra tê thanh quản"`, `term_tags = ["ống soi mềm", "Đặt nội khí quản"]` -> tìm lại ngay bằng `fts::search_fts(conn, "ong soi mem", Some("library_highlight"), 10)`.
   - Cập nhật `color_key = "teal"` và sửa `note_text` -> tìm theo nội dung mới, không còn nội dung cũ.
   - Xóa mềm highlight và bookmark -> `list_highlights`/`list_bookmarks` không còn trả về, `search_fts` không còn kết quả, đồng thời `sync_tombstones` có bản ghi hợp lệ với `expires_at_ms == deleted_at_ms + TOMBSTONE_TTL_MS` và `source_device_id` khác rỗng.
4. `delete_book_tombstones_annotations_cleans_fts_and_respects_fk`:
   - Khi có 1 flashcard chưa xóa có `source_highlight_id` trỏ vào highlight của sách -> `delete_library_book` trả `Err(LibraryStoreError::BookReferencedByFlashcards(1))` và giữ nguyên sách + tệp `.pdf`.
   - Khi xóa flashcard hoặc dùng sách chưa có flashcard -> `delete_library_book` đóng sách qua `PdfEngine`, ghi `sync_tombstones` cho mọi highlight/bookmark còn lại, xóa sạch `reading_positions`, `library_bookmarks`, `library_highlights`, `search_fts`, `library_books` hợp lệ theo khóa ngoại, xóa tệp `.pdf` trên đĩa sau commit và `verify_database_integrity` trả `Ok`.
5. `suggests_deterministic_clinical_term_tags_strictly_from_quote`:
   - Kiểm tra `suggest_highlight_term_tags` chỉ trích xuất cụm danh từ/thuật ngữ (`3..=48` ký tự, tối đa `6` gợi ý, loại từ nối thông thường) từ chính `quoted_text`, tuyệt đối không sinh từ không xuất hiện trong `quoted_text`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test library_store_tests`
Expected: FAIL vì chưa có `store.rs`.

- [ ] **Step 3: Triển khai `crates/ash-core/src/library/store.rs`**

Quy tắc triển khai bắt buộc:
- Kiểm tra header `%PDF-` trong 1024 byte đầu và vừa stream buffer `64 KiB` vừa tính `Sha256` để xử lý sách `500+ MB` với `< 1 MiB` RAM (tuyệt đối không dùng `std::fs::read`).
- Ghi tệp qua `.tmp.<uuid>` trong `layout.library_books_dir` -> `sync_all()` -> `fs::rename` (kiểm tra non-symlink trên thư mục đích); nếu mở thử qua `PdfEngine::open_book` để lấy `page_count`/metadata thất bại hoặc SQLite transaction lỗi -> xóa ngay tệp mới chép bằng RAII guard.
- Hàm `resolve_local_device_id(conn)`: đọc `SELECT device_id FROM sync_device_state WHERE singleton_id = 1`; nếu chưa khởi tạo bảng đồng bộ ở Slice 2 thì dùng `"local-device"` để thỏa ràng buộc `NOT NULL` + `length(trim(source_device_id)) > 0` của `sync_tombstones`.
- Mọi thao tác chuẩn hóa `rects` xác minh không rỗng và tọa độ hữu hạn trong `[0.0..=1.0]`, chuẩn hóa `color_key` theo `HIGHLIGHT_COLORS`, kiểm tra `term_tags` hợp lệ trước khi tuần tự hóa JSON và đồng bộ `search_fts`.

- [ ] **Step 4: Chạy toàn bộ test & clippy `ash-core`**

Run: `cargo test -p ash-core --test library_store_tests; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS toàn bộ `library_store_tests`, `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 2**

```powershell
git add crates/ash-core/src/library crates/ash-core/tests/library_store_tests.rs
git commit -m "feat(library): add SQLite pure PDF library store, highlights, bookmarks, FTS5 sync, and tombstones"
```

---

### Task 3: `crates/ash-core::knowledge` — Chỉ mục Thuật ngữ Cá nhân `aho-corasick` & Bộ Giải mã Trích dẫn `referenceSource` → Trang PDF

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\knowledge\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\knowledge\term_index.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\knowledge\citation_resolver.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\lib.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\knowledge_index_tests.rs`

**Interfaces:**
- Consumes: `aho-corasick = "1.1"` (`AhoCorasickBuilder`, `MatchKind::LeftmostLongest`), `unicode-normalization`, `rusqlite`, `serde_json`, `crate::db::{DbError, fts::normalize_vietnamese_nfc}`, `crate::library::{PdfEngine, store::LibraryBookRecord}`.
- Produces (`crates/ash-core::knowledge`):
  - `#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)] #[serde(rename_all = "camelCase")] pub enum TermSourceKind { HighlightTag, ClozeAnswer, BasicCardFront, Bookmark }`
  - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct TermEvidenceItem { pub source_kind: TermSourceKind, pub source_id: String, pub book_id: Option<String>, pub book_title: Option<String>, pub page_index: Option<u32>, pub highlight_id: Option<String>, pub quote_text: String, pub note_text: String, pub extra_context: Option<String>, pub updated_ms: i64 }`
  - `#[derive(Debug, Clone, PartialEq, Eq, Serialize)] #[serde(rename_all = "camelCase")] pub struct MatchedTermSpan { pub start_utf16: usize, pub end_utf16: usize, pub matched_text: String, pub canonical_term: String, pub evidence_count: usize }`
  - `#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)] #[serde(rename_all = "camelCase")] pub struct KnowledgeIndexStats { pub unique_term_count: usize, pub evidence_count: usize, pub build_ms: u64 }`
  - `pub struct KnowledgeIndex` (`Send + Sync`):
    - `pub fn empty() -> Self`
    - `pub fn rebuild_from_db(conn: &Connection) -> Result<Self, KnowledgeError>`
    - `pub fn scan_text(&self, text: &str) -> Vec<MatchedTermSpan>`
    - `pub fn lookup_term(&self, term: &str) -> Vec<TermEvidenceItem>`
    - `pub fn stats(&self) -> KnowledgeIndexStats`
  - `citation_resolver.rs`:
    - `#[derive(Debug, Clone, PartialEq, Eq, Serialize)] #[serde(rename_all = "camelCase")] pub struct ParsedCitation { pub raw: String, pub book_hint: String, pub printed_page: Option<String>, pub chapter_hint: Option<String> }`
    - `#[derive(Debug, Clone, PartialEq, Eq, Serialize)] #[serde(rename_all = "camelCase")] pub struct ResolvedCitation { pub book_id: String, pub book_title: String, pub page_index: u32, pub printed_page: Option<String>, pub confidence: &'static str }`
    - `pub fn parse_reference_source(raw: &str) -> ParsedCitation`
    - `pub fn resolve_citation_against_books(raw_reference: &str, books: &[LibraryBookRecord], pdf_engine: Option<&PdfEngine>) -> Option<ResolvedCitation>`

- [ ] **Step 1: Khai báo `aho-corasick = "1.1"` trong `crates/ash-core/Cargo.toml` và viết 4 bài test thất bại trước trong `crates/ash-core/tests/knowledge_index_tests.rs` (`TDD`)**

1. `aho_corasick_enforces_vietnamese_boundaries_excludes_generic_bookmarks_and_emits_utf16_offsets`:
   - Nạp từ khóa `"MAC"`, `"đặt nội khí quản"`, các nhãn chung `"Chapter 1"`, `"Chương 2"`, `"Mục lục"`, `"Part IV"`.
   - Quét chuỗi `"Bệnh nhân có tiền sử stomach pain, nồng độ MAC 1.2, chỉ định Đặt nội khí quản thức tỉnh."`:
     - Không khớp `"MAC"` trong `"stomach"`, chỉ khớp đúng `"MAC"` sau `"nồng độ "`.
     - Khớp `"Đặt nội khí quản"` dù viết hoa chữ đầu và khi đầu vào là NFD tách dấu (`scan_text` trả `start_utf16`/`end_utf16` khớp chính xác chỉ số UTF-16 trên chuỗi gốc theo quy tắc `text.encode_utf16()`).
     - Các nhãn chung `"Chapter 1"`, `"Chương 2"`, `"Mục lục"`, `"Part IV"` không nằm trong chỉ mục.
2. `extracts_curated_terms_from_all_four_sources_and_ignores_soft_deleted_rows`:
   - Chèn dữ liệu thật vào DB: highlight active có `term_tags_json = '["Dantrolene"]'`, highlight đã soft-delete (`deleted_at_ms IS NOT NULL`) có tag `"SecretDeleted"`, flashcard Cloze có `{{c1::Succinylcholine}}` và `{{c2::Ok}}` (bị loại vì `< 3`), flashcard Basic có `front = "Sugammadex"` (`<= 60`) và thẻ dài `> 60` (bị loại), bookmark active `"Phản vệ chu phẫu"` (`>= 4`).
   - Gọi `KnowledgeIndex::rebuild_from_db(conn)`: xác nhận khớp đủ 4 nguồn hợp lệ, loại thẻ `< 3` hoặc `> 60` và bản ghi đã xóa mềm.
3. `scans_medical_stem_in_under_1ms_and_returns_verbatim_evidence_only`:
   - Nạp `500` thuật ngữ mẫu vào chỉ mục, quét đề bài QBank 800 ký tự và khẳng định `lookup_term` trả đúng nguyên văn `quote_text`, `note_text`, `book_id`, `page_index`, `highlight_id` từ dữ liệu đã chèn.
4. `parses_and_resolves_english_and_vietnamese_citations_against_aliases_and_page_labels`:
   - Kiểm tra `parse_reference_source("Miller's Anesthesia, 9th ed., Ch. 35, p. 1142")` -> `book_hint` khớp `"Miller's Anesthesia"`, `printed_page = Some("1142")`.
   - Kiểm tra `"Bài giảng Gây mê Hồi sức, Chương 4, tr. xiv"` -> `printed_page = Some("xiv")`.
   - Kiểm tra `resolve_citation_against_books` khớp alias không dấu/có dấu vào `library_books.citation_aliases_json` và trả `page_index` đúng khi có `page_label_offset` hoặc `PdfEngine::resolve_printed_page_label`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test knowledge_index_tests`
Expected: FAIL vì chưa có module `ash_core::knowledge`.

- [ ] **Step 3: Triển khai `term_index.rs`, `citation_resolver.rs`, `mod.rs` và export trong `crates/ash-core/src/lib.rs`**

Quy tắc triển khai bắt buộc:
- Xây chỉ mục bằng cách chuẩn hóa NFC + lowercase từng ký tự nguồn khi tạo key chuẩn; khi `scan_text(input)` chuyển ánh xạ byte offset của chuỗi lowercase về byte offset chuỗi gốc (xử lý cẩn thận trường hợp 1-char-to-many hoặc ưu tiên đối chiếu 1-1 trên ký tự Unicode thông thường của tiếng Việt/Anh kèm ánh xạ byte -> UTF-16 offset chính xác của `input` để `start_utf16..end_utf16` cắt chuẩn trong JavaScript `String.prototype.slice`).
- Ranh giới từ Unicode: một match `[start..end)` chỉ hợp lệ khi ký tự liền trước `start` (nếu có) không phải `is_alphanumeric()` (và không phải combining mark), và ký tự liền sau `end` (nếu có) không phải `is_alphanumeric()` (và không phải combining mark).
- Bộ lọc nhãn bookmark chung chuẩn hóa không dấu: loại các tiêu đề rỗng, độ dài `< 4` ký tự Unicode, hoặc bắt đầu/trùng mẫu `"chapter"`, `"chuong"`, `"part"`, `"phan"`, `"muc"`, `"muc luc"`, `"index"`, `"appendix"`, `"phu luc"`, `"preface"`, `"loi noi dau"`, `"table of contents"`, `"references"`, `"tai lieu tham khao"`, `"page"`, `"trang"` chỉ kèm số/La Mã.

- [ ] **Step 4: Chạy toàn bộ test & clippy `ash-core`**

Run: `cargo test -p ash-core --test knowledge_index_tests; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS toàn bộ `knowledge_index_tests`, `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 3**

```powershell
git add crates/ash-core Cargo.lock
git commit -m "feat(knowledge): add aho-corasick personal term index and PDF citation resolver"
```

---

### Task 4: `crates/ash-core::qbank::preview` — Truy vấn Đọc-chỉ Câu hỏi QBank cho Xem trước & Tra cứu Thuật ngữ

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\preview.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\qbank\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\qbank_preview_tests.rs`

**Interfaces:**
- Consumes: `rusqlite`, `serde::Serialize`, `crate::db::DbError`, `crate::knowledge::{KnowledgeIndex, MatchedTermSpan}`.
- Produces (`crates/ash-core::qbank::preview`):
  - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct QBankPreviewListItem { pub question_id: i64, pub external_id: String, pub module_name: String, pub lesson_name: String, pub stem_excerpt: String, pub reference_source: String, pub has_svg: bool }`
  - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct QBankPreviewOption { pub ordinal: i32, pub option_label: String, pub option_text: String, pub is_correct: bool, pub rationale: String }`
  - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct QBankPreviewMedia { pub ordinal: i32, pub asset_sha256: String, pub width: u32, pub height: u32, pub caption: String }`
  - `#[derive(Debug, Clone, PartialEq, Serialize)] #[serde(rename_all = "camelCase")] pub struct QBankPreviewDetail { pub question_id: i64, pub revision_id: i64, pub external_id: String, pub module_name: String, pub lesson_name: String, pub difficulty: i32, pub stem: String, pub stem_term_spans: Vec<MatchedTermSpan>, pub options: Vec<QBankPreviewOption>, pub attending_tip: String, pub key_learning_point: String, pub key_learning_term_spans: Vec<MatchedTermSpan>, pub reference_source: String, pub media: Vec<QBankPreviewMedia> }`
  - `pub fn list_active_questions_preview(conn: &Connection, limit: u32, offset: u32) -> Result<Vec<QBankPreviewListItem>, DbError>`
  - `pub fn get_active_question_preview(conn: &Connection, question_id: i64, knowledge: &KnowledgeIndex) -> Result<Option<QBankPreviewDetail>, DbError>`

- [ ] **Step 1: Viết 2 bài test thất bại trước trong `crates/ash-core/tests/qbank_preview_tests.rs` (`TDD`)**

1. `lists_and_loads_active_qbank_questions_with_matched_personal_terms_and_svg_media`:
   - Nhập gói GMHS v1 fixture (từ `common/gmhs_fixture.rs`), tạo highlight có `term_tags` khớp cụm từ trong `stem` câu hỏi và `KnowledgeIndex::rebuild_from_db`.
   - Xác nhận `list_active_questions_preview(conn, 20, 0)` trả đủ `5` câu theo thứ tự ổn định, có `module_name`, `lesson_name`, `reference_source`, `has_svg`; gọi `get_active_question_preview` trả đầy đủ `4` đáp án, `media` SVG (`asset_sha256` 64-hex + `width`/`height`), và `stem_term_spans` chứa `MatchedTermSpan` khớp với cụm từ vừa đánh dấu.
2. `excludes_archived_questions_and_never_mutates_immutable_revisions`:
   - Đánh dấu 1 câu `question_heads.availability = 'archived'`; xác nhận `list_active_questions_preview` còn `4` câu và `get_active_question_preview` với câu bị archived trả `Ok(None)`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --test qbank_preview_tests`
Expected: FAIL vì chưa có `preview.rs`.

- [ ] **Step 3: Triển khai `crates/ash-core/src/qbank/preview.rs` và export trong `mod.rs`**

Quy tắc triển khai bắt buộc:
- Chỉ `SELECT` từ `question_heads` (`availability = 'active'`) nối `question_revisions`, `qbank_modules`, `qbank_lessons`, `answer_options`, `question_revision_media`, `media_assets` (hoàn toàn không đọc/ghi `study_sessions` hay `answer_attempts` để dành trọn phần phiên làm bài cho Slice 3).
- Dùng `knowledge.scan_text(&stem)` và `knowledge.scan_text(&key_learning_point)` mà không sửa nội dung gốc bất biến trong DB.

- [ ] **Step 4: Chạy toàn bộ test & clippy `ash-core`**

Run: `cargo test -p ash-core; cargo clippy -p ash-core --all-targets -- -D warnings`
Expected: PASS toàn bộ `ash-core`, `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 4**

```powershell
git add crates/ash-core/src/qbank crates/ash-core/tests/qbank_preview_tests.rs
git commit -m "feat(qbank): add read-only active question preview with personal term spans"
```

---

### Task 5: `src-tauri` & `src/lib/protocol.ts` — Quad-Tile `ashpdf://`, Win32 `GetOpenFileNameW`, Quản lý `KnowledgeIndex` & Typed IPC Slice 2

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\platform\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\platform\win_dialog.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\protocols\ashpdf.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\library.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\spike.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\slice1.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\mod.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\lib.rs`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\protocol.ts`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\protocol.test.ts`

**Interfaces:**
- Consumes: `ash_core::{knowledge::*, library::*, qbank::preview::*}`, `ash_android_bridge::pick_and_import_pdf`, `windows-sys` (`Win32_Foundation`, `Win32_UI_Controls_Dialogs` trên `cfg(windows)`).
- Produces:
  - `src-tauri/src/protocols/ashpdf.rs`: mở rộng `ParsedPdfTileUri` thêm `pub tile: TileRegion`; `parse_pdf_tile_uri` đọc query `&tile=0_0 | 0_1 | 1_0 | 1_1`, từ chối mọi giá trị khác (kể cả `tile=2_0`, `tile=abc`, trùng `tile=`) bằng `ProtocolError::BadRequest` -> HTTP `400`; `handle_ashpdf_request` gọi `engine.render_page_tile_png(...)`.
  - `src-tauri/src/platform/win_dialog.rs`: `#[cfg(windows)] pub fn pick_pdf_file_dialog() -> Result<Option<PathBuf>, String>` gọi `GetOpenFileNameW` với `OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR`, bộ lọc `"Tài liệu PDF (*.pdf)\0*.pdf\0\0"`.
  - `src-tauri/src/commands/spike.rs`: `AppState` bổ sung `pub knowledge_index: Arc<RwLock<KnowledgeIndex>>`, `pub pdf_search_seq: Arc<AtomicU64>`.
  - `src-tauri/src/commands/slice1.rs`: trong `backup_restore_archive`, đóng toàn bộ sách đang mở (`pdf_engine.close_all_books()`) trước khi hoán đổi tệp và rebuild `KnowledgeIndex` từ DB ngay sau `run_with_closed_db`.
  - `src-tauri/src/commands/library.rs` (`#[tauri::command]` với `camelCase` DTOs):
    - `library_pick_pdf_file() -> Result<Option<String>, String>`
    - `library_import_pdf_path(path: String) -> Result<BookImportResult, String>`
    - `library_pick_and_import_pdf_android(app: AppHandle) -> Result<BookImportResult, String>`
    - `library_list_books() -> Result<Vec<LibraryBookRecord>, String>`
    - `library_get_book(book_id: String) -> Result<Option<LibraryBookRecord>, String>`
    - `library_update_book_metadata(book_id: String, input: UpdateBookMetadataInput) -> Result<LibraryBookRecord, String>`
    - `library_delete_book(book_id: String) -> Result<(), String>`
    - `library_open_book(book_id: String) -> Result<LibraryOpenBookDto, String>` (trả `{ book, metadata, position }`)
    - `library_close_book(book_id: String) -> Result<(), String>`
    - `library_get_page_metrics_window(book_id: String, start_page: u32, count: u32) -> Result<Vec<PdfPageMetrics>, String>`
    - `library_get_page_text_layout(book_id: String, page_index: u32) -> Result<PdfPageTextLayout, String>`
    - `library_get_toc(book_id: String) -> Result<Vec<PdfTocItem>, String>`
    - `library_resolve_printed_page(book_id: String, printed_label: String) -> Result<Option<u32>, String>`
    - `library_prefetch_pages(book_id: String, center_page: u32, scale_permille: u32) -> Result<(), String>`
    - `library_begin_book_search() -> u64`
    - `library_cancel_book_search() -> u64`
    - `library_search_book_batch(book_id: String, query: String, start_page: u32, max_pages: u32, search_seq: u64) -> Result<PdfSearchBatchResult, String>`
    - `library_get_reading_position(book_id: String) -> Result<Option<ReadingPositionRecord>, String>`
    - `library_save_reading_position(book_id: String, page_index: u32, scroll_offset_permille: i32, zoom_permille: i32) -> Result<ReadingPositionRecord, String>`
    - `library_list_bookmarks(book_id: String) -> Result<Vec<LibraryBookmarkRecord>, String>`
    - `library_create_bookmark(book_id: String, page_index: u32, label: String) -> Result<LibraryBookmarkRecord, String>`
    - `library_update_bookmark(bookmark_id: String, label: String) -> Result<LibraryBookmarkRecord, String>`
    - `library_delete_bookmark(bookmark_id: String) -> Result<(), String>`
    - `library_list_highlights(book_id: String, page_index: Option<u32>) -> Result<Vec<LibraryHighlightRecord>, String>`
    - `library_create_highlight(input: CreateHighlightInput) -> Result<LibraryHighlightRecord, String>`
    - `library_update_highlight(highlight_id: String, input: UpdateHighlightInput) -> Result<LibraryHighlightRecord, String>`
    - `library_delete_highlight(highlight_id: String) -> Result<(), String>`
    - `library_suggest_term_tags(quoted_text: String) -> Vec<String>`
    - `knowledge_get_stats() -> Result<KnowledgeIndexStats, String>`
    - `knowledge_scan_text(text: String) -> Result<Vec<MatchedTermSpan>, String>`
    - `knowledge_lookup_term(term: String) -> Result<Vec<TermEvidenceItem>, String>`
    - `knowledge_resolve_citation(reference_source: String) -> Result<Option<ResolvedCitation>, String>`
    - `qbank_list_preview_questions(limit: Option<u32>, offset: Option<u32>) -> Result<Vec<QBankPreviewListItem>, String>`
    - `qbank_get_preview_question(question_id: i64) -> Result<Option<QBankPreviewDetail>, String>`
  - `src/lib/protocol.ts`: mở rộng `buildPdfTileUrl(bookId: string, pageIndex: number, scalePermille: number, tile?: { row: 0 | 1; col: 0 | 1 }): string`.

- [ ] **Step 1: Viết các unit test thất bại trước cho `ashpdf.rs`, `slice1.rs`/`library.rs` và `protocol.test.ts` (`TDD`)**

1. Trong `src-tauri/src/protocols/ashpdf.rs`:
   - `parses_quad_tile_query_and_rejects_malformed_tile_with_400`: kiểm tra `?scale=2000&tile=1_0` -> `TileRegion::Quad { row: 1, col: 0 }`; từ chối `tile=2_0`, `tile=0_2`, `tile=bad`, `tile=0_0&tile=0_1` với status `400`.
   - `returns_200_png_for_quad_tile_endpoint`: mở PDF test và gọi `/render/{id}/0?scale=2000&tile=1_1` -> status `200`, PNG hợp lệ.
2. Trong `src-tauri/src/commands/library.rs` (`#[cfg(test)]`):
   - `backup_restore_closes_open_pdfs_and_rebuilds_knowledge_index`: mở sách vào `PdfEngine`, thêm highlight + backup, sau đó đổi highlight, chạy trình phục hồi qua helper dùng chung của `backup_restore_archive` -> xác nhận `open_doc_count == 0` sau restore và `knowledge_index` phản ánh đúng highlight của bản sao lưu.
3. Trong `src/lib/protocol.test.ts`:
   - `builds_quad_tile_ashpdf_url_and_clamps_scale`: kiểm tra `buildPdfTileUrl(id, 4, 2000, { row: 1, col: 0 }) === "https://ashpdf.localhost/render/<id>/4?scale=2000&tile=1_0"`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-app; npm test -- --run`
Expected: FAIL vì chưa có trường `tile`, module `platform`, `commands::library` và tham số `tile` ở `buildPdfTileUrl`.

- [ ] **Step 3: Triển khai `platform/win_dialog.rs`, `ashpdf.rs`, `commands/library.rs`, `spike.rs`, `slice1.rs`, `lib.rs` và `protocol.ts`**

Quy tắc triển khai bắt buộc:
- Khởi tạo `KnowledgeIndex::rebuild_from_db` ngay trong `.setup(...)` của `src-tauri/src/lib.rs` để thuật ngữ đã lưu sẵn từ phiên trước hoạt động tức thì khi mở app.
- Mọi command thay đổi bookmark hoặc highlight đều cập nhật `KnowledgeIndex` (thông qua một helper dùng chung `refresh_knowledge_index(&db_manager, &knowledge_index)`) sau khi commit SQLite.
- Trong `library_import_pdf_path`: xác thực đường dẫn qua `super::validate_input_file_path(&path, Some(&state.storage_layout.root))` (trên Windows cho phép chọn bất kỳ tệp cục bộ không phải symlink/UNC/traversal ngoài sandbox Android).
- Trong `library_pick_and_import_pdf_android`: gọi `ash_android_bridge::pick_and_import_pdf`, kiểm tra tệp đích nằm trong `state.storage_layout.library_books_dir`, gọi `register_imported_pdf_in_library` (tự động xóa tệp mới chép nếu trùng `file_sha256` hoặc lỗi header `%PDF-`).
- Đăng ký đầy đủ các command Slice 2 vào `tauri::generate_handler![...]`.

- [ ] **Step 4: Chạy toàn bộ test Rust, Clippy và Frontend unit tests**

Run: `cargo test --workspace; cargo clippy --workspace --all-targets -- -D warnings; npm test -- --run`
Expected: PASS toàn bộ workspace Rust & Vitest, `0` cảnh báo clippy.

- [ ] **Step 5: Commit Task 5**

```powershell
git add src-tauri src/lib/protocol.ts src/lib/protocol.test.ts Cargo.lock
git commit -m "feat(host): add quad-tile ashpdf protocol, Win32 PDF picker, KnowledgeIndex state, and Slice 2 IPC commands"
```

---

### Task 6: Frontend Shell 4 Trụ cột (`src/app/`, `src/styles/tokens.css`, `src/features/settings/`) — `AppShell`, Theme Tối/Sáng/Serif, `Ctrl+K` Command Palette & Cài đặt Slice 1

**Files:**
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\styles\tokens.css`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\keyboard.ts`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\lib\keyboard.test.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\lib\tauriApi.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\app\CommandPalette.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\app\AppShell.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\settings\SettingsView.tsx`

**Interfaces:**
- Consumes: `src/lib/protocol.ts` (`buildPdfTileUrl`, `buildSvgMediaUrl`), `src/lib/keyboard.ts`, `@tauri-apps/api/core` (`invoke`), `lucide-react`.
- Produces:
  - `src/lib/keyboard.ts`: thêm `export function isGlobalChordShortcut(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'key' | 'isComposing' | 'keyCode'>, expectedKey: string, isExplicitlyComposing: boolean): boolean` (bỏ qua nếu `isComposing || keyCode === 229 || isExplicitlyComposing`, hỗ trợ `Ctrl`/`Cmd` + `expectedKey`).
  - `src/lib/tauriApi.ts`: xuất đủ kiểu TypeScript `LibraryBook`, `BookImportResult`, `LibraryOpenBookDto`, `PdfPageMetrics`, `PdfTocItem`, `PdfSearchHit`, `PdfSearchBatchResult`, `ReadingPosition`, `LibraryBookmark`, `LibraryHighlight`, `NormalizedRect`, `MatchedTermSpan`, `TermEvidenceItem`, `KnowledgeIndexStats`, `ResolvedCitation`, `QBankPreviewListItem`, `QBankPreviewDetail`, `SpikeRuntimeInfo`, `PdfMemoryStats`, `ImportSummary`, `QBankStats`, `FtsSearchHit`, `SvgSelfCheckResult`, `BackupResult`, `RestoreResult` và object `ashApi` bọc có kiểu mọi lời gọi `invoke`.
  - `src/app/AppShell.tsx`:
    - `export type AppSection = 'library' | 'qbank-preview' | 'settings' | 'dashboard' | 'flashcards';`
    - `export interface AppShellProps { activeSection: AppSection; onSelectSection: (s: AppSection) => void; theme: 'dark' | 'light'; onToggleTheme: () => void; serifReading: boolean; onToggleSerif: () => void; hideMobileChrome?: boolean; onOpenCommandPalette: () => void; breadcrumbTitle: string; breadcrumbSub?: string; children: ReactNode }`
    - Desktop (`>= 768px`): thanh bên `240px` thu gọn thành `52px`/`48px` icon rail, nút mở `Ctrl+K`, nút chuyển Tối/Sáng (`Matte Obsidian` / `Warm Archival Ivory`) và Serif/Sans.
    - Mobile (`< 768px`): **Floating Thumb Pill** 4 mục (`Thư viện`, `QBank`, `Cài đặt`, `Sắp mở`) với nút chạm `min-h-12` (`>= 48px`), hỗ trợ ẩn mượt khi `hideMobileChrome === true`.
  - `src/app/CommandPalette.tsx`: sử dụng thẻ `<dialog>` chuẩn (`showModal()` / `close()`), gõ tìm gộp đồng thời sách PDF + kết quả `qbank_search_fts` (mở thẳng sách hoặc câu hỏi QBank), chặn hoàn toàn phím tắt khi đang gõ IME (`compositionstart` → `compositionend`).
  - `src/features/settings/SettingsView.tsx`: gom toàn bộ thao tác nhập/tự kiểm tra Slice 1 từ `App.tsx` (nhập GMHS v1 `.zip` đường dẫn + Android SAF, `QBankStats`, tìm kiếm `FTS5`, `resvg + Arimo`, `DPAPI/Keystore` self-check, Backup/Restore `ash_backup_v1.zip`, đo `PdfMemoryStats`, `KnowledgeIndexStats`, và bảng test an toàn `Telex` / bộ đếm phím tắt).

- [ ] **Step 1: Viết test thất bại trước trong `src/lib/keyboard.test.ts` (`TDD`)**

Thêm test `detects_ctrl_k_and_ctrl_f_only_when_not_composing`: khẳng định `Ctrl+K` / `Meta+K` và `Ctrl+F` khớp đúng khi không composing (kể cả khi `activeElement` là ô đọc) và trả `false` khi `isComposing === true`, `keyCode === 229`, hoặc `isExplicitlyComposing === true`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `npm test -- --run`
Expected: FAIL vì chưa có `isGlobalChordShortcut`.

- [ ] **Step 3: Triển khai `tokens.css`, `keyboard.ts`, `tauriApi.ts`, `CommandPalette.tsx`, `AppShell.tsx` và `SettingsView.tsx`**

Quy tắc triển khai bắt buộc:
- `tokens.css` cập nhật đồng bộ hệ màu `Matte Obsidian` Dark & `Warm Archival Ivory` Light theo đúng `docs/design/ash_rs_4pillar_prototype.html` (`--bg-sidebar`, `--bg-page`, `--bg-card`, `--bg-raised`, `--bg-paper`, `--accent`, `--warn`, `--info`, `--ok`, `--danger`), giữ alias tương thích cho biến `--ash-*` cũ, bổ sung lớp `.reading-serif`, `.term-link`, `.floating-pill`, `.bottom-sheet` (`height: 72%`), `.sheet-backdrop`, trọng lượng chữ chỉ `400`/`500`/`600`, `tabular-nums`, không emoji/glow/gradient text.
- `AppShell.tsx` không có cảnh báo `tsc`, mọi nút tương tác trên mobile đạt tối thiểu `min-h-12` (`48px`).

- [ ] **Step 4: Chạy Vitest và kiểm tra kiểu TypeScript**

Run: `npm test -- --run; npx tsc --noEmit`
Expected: PASS toàn bộ Vitest, `tsc --noEmit` exit `0`.

- [ ] **Step 5: Commit Task 6**

```powershell
git add src/styles/tokens.css src/lib/keyboard.ts src/lib/keyboard.test.ts src/lib/tauriApi.ts src/app src/features/settings
git commit -m "feat(ui): build 4-pillar AppShell, Obsidian/Ivory tokens, Ctrl+K command palette, and Settings view"
```

---

### Task 7: Frontend Thư viện PDF Thuần (`src/features/library/`) — Tủ sách, Bộ đọc Đa trang Ảo hóa, Quad-Tile Zoom, Highlight Nhiều màu, Ghi chú lề & Tìm `Ctrl+F`

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\library\selectionRects.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\library\selectionRects.test.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\library\PdfPageCanvas.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\library\PdfReaderPane.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\library\PdfReaderPane.test.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\library\LibrarySidebar.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\library\LibraryView.tsx`

**Interfaces:**
- Consumes: `src/lib/tauriApi.ts` (`ashApi`), `src/lib/protocol.ts` (`buildPdfTileUrl`), `src/lib/keyboard.ts`.
- Produces:
  - `selectionRects.ts`:
    - `export interface RectLike { left: number; top: number; right: number; bottom: number; width: number; height: number }`
    - `export function normalizeSelectionRects(clientRects: readonly RectLike[], pageBounds: RectLike): NormalizedRect[]` (chuyển tọa độ màn hình về `[0..1]`, loại hộp `<= 0`, kẹp biên `[0..1]`, gộp các hộp cùng dòng có sai số trục dọc nhỏ và khoảng ngang khít để lưu `rects_json` gọn).
  - `PdfPageCanvas.tsx`:
    - Nhận `bookId`, `metrics` (`PdfPageMetrics`), `scalePermille`, `highlights`, `activeHighlightId`, `searchRects`, `onSelectHighlight`, `onTextSelection(pageIndex, quotedText, rects)`.
    - Khi `scalePermille >= 1750`: dựng lưới CSS 2×2 các ảnh `buildPdfTileUrl(bookId, pageIndex, scalePermille, { row, col })` khít trang; khi `< 1750`: dựng 1 ảnh `buildPdfTileUrl(bookId, pageIndex, scalePermille)`.
    - Đặt lớp phủ highlight 5 màu (`amber`, `teal`, `emerald`, `cobalt`, `rose`) + lớp phủ khớp `Ctrl+F` + lớp chữ trong suốt `user-select: text` tải lười qua `ashApi.libraryGetPageTextLayout` (hủy khi unmount/chuyển sách).
  - `PdfReaderPane.tsx`:
    - Hỗ trợ 2 chế độ: đầy đủ (`compact = false`) và chế độ nhúng gọn (`compact = true` cho **Mobile 72% Bottom Evidence Sheet** hoặc Split View).
    - Cuộn đa trang ảo hóa chỉ mount `PdfPageCanvas` trong cửa sổ `[visiblePage - 1 .. visiblePage + 1]` (các trang ngoài cửa sổ giữ đúng khung chiều cao theo `PdfPageMetrics` để thanh cuộn không nhảy giật) và gọi `ashApi.libraryPrefetchPages(bookId, visiblePage, scalePermille)`.
    - Debounce (`350ms`) lưu `ashApi.librarySaveReadingPosition`, hỗ trợ nhảy trang theo số trang gốc hoặc nhãn trang in (`ashApi.libraryResolvePrintedPage`), nút gắn/gỡ bookmark tại trang đang xem, thanh tìm `Ctrl+F` (gọi `libraryBeginBookSearch` rồi lặp lô `librarySearchBookBatch` 15 trang/lượt bắt đầu từ trang hiện tại, nút Tiếp/Trước & đóng `Esc`, tự hủy lô đang chạy khi gõ mới hoặc đóng), và popover tạo/sửa highlight 5 màu + ô nhập ghi chú lề + chip `termTags` gợi ý từ `librarySuggestTermTags` (tôn trọng hoàn toàn `isComposing` / `Telex`).
  - `LibrarySidebar.tsx` & `LibraryView.tsx`:
    - Danh sách sách trong tủ sách, nút nhập PDF (`libraryPickPdfFile` + `libraryImportPdfPath` trên Windows, `libraryPickAndImportPdfAndroid` trên Android), ô sửa `title` / `authors` / `citationAliases` / `pageLabelOffset`, nút xóa sách kèm xác nhận, 3 tab điều hướng nội bộ (**Mục lục TOC**, **Bookmark**, **Highlight & Ghi chú**), và hỗ trợ chạm trang để ẩn/hiện chrome khi đọc toàn màn hình trên Mobile.

- [ ] **Step 1: Viết bộ test thất bại trước trong `selectionRects.test.ts` và `PdfReaderPane.test.tsx` (`TDD`)**

1. `selectionRects.test.ts`:
   - `normalizes_clamps_filters_empty_and_merges_same_line_rects`: truyền mảng `RectLike` gồm hộp rỗng `width: 0`, hộp hơi tràn mép trái `-4`, và 3 hộp cạnh nhau trên cùng một dòng lệch `1px` -> khẳng định trả về mảng chuẩn hóa `[0..1]`, gộp thành 1 hộp duy nhất cho dòng đó và vẫn tách riêng 2 dòng khác nhau.
2. `PdfReaderPane.test.tsx`:
   - Mock `ashApi` (không gọi native Tauri), render `PdfReaderPane` với sách 10 trang tại trang `0`:
     - Chỉ mount tối đa 3 trang (`0`, `1`) trong DOM (cửa sổ ảo hóa `±1`), không mount trang `9`.
     - Nhấn `Ctrl+F` mở thanh tìm kiếm; gõ đang trong trạng thái `compositionstart` (`isComposing = true`) phím `h`/`1` không kích hoạt phím tắt ngoài; gửi truy vấn `"Propofol"` gọi `libraryBeginBookSearch` + `librarySearchBookBatch` và hiển thị kết quả khớp.
     - Đổi `scalePermille` lên `2000` chuyển `PdfPageCanvas` sang render 4 ảnh quad-tile `&tile=0_0..1_1`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `npm test -- --run`
Expected: FAIL vì chưa có các module trong `src/features/library/`.

- [ ] **Step 3: Triển khai toàn bộ `src/features/library/`**

Quy tắc triển khai bắt buộc:
- Mọi lời gọi IPC tìm kiếm `Ctrl+F` trong `PdfReaderPane` phải dùng `searchSeq` trả từ `libraryBeginBookSearch()` và dừng vòng lặp ngay khi `res.cancelled || res.done || componentUnmounted || searchSeqRef.current !== seq`.
- Không dùng `dangerouslySetInnerHTML`; toàn bộ văn bản highlight, ghi chú, nhãn bookmark và TOC thoát tự nhiên qua JSX.
- Hỗ trợ chuyển `jumpToPage` + `activeHighlightId` từ bên ngoài để cả `CommandPalette`, `QBankPreviewView` và `MobileEvidenceSheet` nhảy tới đúng trang & tô viền highlight đang trích dẫn.

- [ ] **Step 4: Chạy Vitest và `tsc --noEmit`**

Run: `npm test -- --run; npx tsc --noEmit`
Expected: PASS toàn bộ tests, `tsc --noEmit` exit `0`.

- [ ] **Step 5: Commit Task 7**

```powershell
git add src/features/library
git commit -m "feat(library-ui): implement windowed PDFium reader, quad-tile zoom, multi-color highlights, margin notes, and Ctrl+F"
```

---

### Task 8: Frontend Tra cứu Thuật ngữ `aho-corasick`, Xem trước QBank & Mobile 72% Bottom Evidence Sheet (`src/features/knowledge/`, `src/features/qbank-preview/`, `src/App.tsx`)

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\knowledge\TermHighlightedText.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\knowledge\TermHighlightedText.test.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\knowledge\TermInspectorCard.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\knowledge\MobileEvidenceSheet.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\features\qbank-preview\QBankPreviewView.tsx`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src\App.tsx`

**Interfaces:**
- Consumes: `src/lib/tauriApi.ts` (`ashApi`, `MatchedTermSpan`, `TermEvidenceItem`, `QBankPreviewDetail`, `ResolvedCitation`), `src/lib/protocol.ts` (`buildSvgMediaUrl`), `src/features/library/PdfReaderPane.tsx`, `src/app/AppShell.tsx`, `src/app/CommandPalette.tsx`, `src/features/library/LibraryView.tsx`, `src/features/settings/SettingsView.tsx`.
- Produces:
  - `TermHighlightedText.tsx`:
    - `export interface TermHighlightedTextProps { text: string; spans: MatchedTermSpan[]; selectedTerm?: string | null; onSelectTerm: (canonicalTerm: string) => void; className?: string }`
    - Sắp xếp và lọc `spans` không chồng lấn trong `[0..text.length]`, cắt chuỗi trực tiếp bằng `text.slice(cursor, span.startUtf16)` và `text.slice(span.startUtf16, span.endUtf16)` thành `<button type="button" className="term-link">...</button>`.
  - `TermInspectorCard.tsx`: hiển thị thuật ngữ đang chọn và danh sách `TermEvidenceItem` nguyên văn (quote, note, nguồn Cloze/Basic/Bookmark/Highlight) kèm nút `"Mở trang PDF"` kích hoạt callback nhảy tới đúng `bookId`, `pageIndex`, `highlightId`.
  - `MobileEvidenceSheet.tsx`: render `.sheet-backdrop` + `.bottom-sheet` cao `72%` từ dưới lên (hỗ trợ kéo đóng / bấm nền / nút `Đóng` `>= 48px`), bên trong gắn `PdfReaderPane` ở chế độ `compact = true` mở thẳng `bookId` + `pageIndex` + `highlightId` đang trích dẫn.
  - `QBankPreviewView.tsx`: tải danh sách câu hỏi active (`ashApi.qbankListPreviewQuestions`), hiển thị chi tiết câu hỏi thật (`stem` + `keyLearningPoint` bọc qua `TermHighlightedText`, SVG từ `buildSvgMediaUrl`, nút trích dẫn `referenceSource` gọi `ashApi.knowledgeResolveCitation`):
    - Trên Desktop (`>= 768px`): mở Inspector (`TermInspectorCard`) ở cột phải hoặc mở thẳng khung đọc `PdfReaderPane` chia cạnh khi bấm `"Mở trang PDF"` / trích dẫn `referenceSource`.
    - Trên Mobile (`< 768px`): bấm thuật ngữ hiện Bottom Popover Card gọn; bấm trích dẫn hoặc `"Mở trang PDF"` kéo **Mobile 72% Bottom Evidence Sheet** ngay trên câu hỏi.
  - `src/App.tsx`: hợp nhất điều hướng `AppShell` (`library`, `qbank-preview`, `settings` + màn thông báo lộ trình Slice 3–4 gọn gàng cho `dashboard`/`flashcards`), quản lý trạng thái đồng bộ `theme`, `serifReading`, `jumpTarget { bookId, pageIndex, highlightId }` và `CommandPalette`.

- [ ] **Step 1: Viết test thất bại trước trong `src/features/knowledge/TermHighlightedText.test.tsx` (`TDD`)**

Kiểm tra:
1. `renders_vietnamese_utf16_spans_without_innerhtml_and_invokes_onSelectTerm`: truyền văn bản `"Bệnh nhân có tiền sử Đường thở khó và tăng thân nhiệt ác tính — dùng Dantrolene."` kèm 2 `MatchedTermSpan` trả về đúng UTF-16 offsets; khẳng định văn bản đầy đủ không bị mất ký tự hay lệch dấu tiếng Việt, đúng 2 `<button class="term-link">` được dựng ra, không dùng HTML raw injection, và bấm vào từng nút gọi `onSelectTerm` với đúng `canonicalTerm`.
2. `skips_out_of_bounds_or_overlapping_spans_safely`: truyền span trùng lặp hoặc `endUtf16 > text.length` vẫn render an toàn không throw/crash.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `npm test -- --run`
Expected: FAIL vì chưa có `TermHighlightedText.tsx`.

- [ ] **Step 3: Triển khai `TermHighlightedText.tsx`, `TermInspectorCard.tsx`, `MobileEvidenceSheet.tsx`, `QBankPreviewView.tsx` và cập nhật `src/App.tsx`**

Quy tắc triển khai bắt buộc:
- Không giữ lại phần code spike cũ trong `App.tsx` ngoại trừ khi nó đã chuyển gọn vào `SettingsView.tsx` (bảo đảm toàn bộ nút tự kiểm tra Slice 1 vẫn dùng được trong Cài đặt).
- Đảm bảo `onOpenEvidence(bookId, pageIndex, highlightId)` tự nhận diện kích thước màn hình (`window.matchMedia('(min-width: 768px)')` hoặc breakpoint tương ứng) để mở split side-panel trên Desktop và `MobileEvidenceSheet` (`72%`) trên Android Mobile; luôn gọi `libraryCloseBook` sạch khi đóng sheet nếu đổi sách vượt trần 2 tài liệu.

- [ ] **Step 4: Chạy Vitest, `tsc --noEmit` và `npm run build`**

Run: `npm test -- --run; npx tsc --noEmit; npm run build`
Expected: PASS toàn bộ test frontend, `tsc --noEmit` exit `0`, Vite `dist/` sạch không lỗi và `0` CDN.

- [ ] **Step 5: Commit Task 8**

```powershell
git add src/features/knowledge src/features/qbank-preview src/App.tsx
git commit -m "feat(knowledge-ui): add TermHighlightedText, QBank term preview, inspector card, and Mobile 72% Bottom Evidence Sheet"
```

---

### Task 9: Kiểm chứng Cổng Slice 2 Hai Nền tảng (Windows Release + Android `arm64-v8a` / AVD `gmhs_qa_pixel`) & Báo cáo Nghiệm thu

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\scripts\verify-slice2-release.ps1`
- Create: `d:\Dev\anesthesia-study-hub-rs\docs\benchmarks\slice-2-gate-report.md`

**Interfaces:**
- Consumes: `scripts/dev-env.ps1`, `scripts/verify-slice0-release.ps1`, `target/release/ash-app.exe`, `src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk`, AVD `gmhs_qa_pixel`.
- Produces: Script kiểm chứng phát hành tự động `scripts/verify-slice2-release.ps1` (in `SLICE2_VERIFY_PASS=True`) và báo cáo nghiệm thu thực nghiệm hai nền tảng `docs/benchmarks/slice-2-gate-report.md`.

- [ ] **Step 1: Viết `scripts/verify-slice2-release.ps1`**

`scripts/verify-slice2-release.ps1` tuân thủ PowerShell 5.1 (`Set-StrictMode -Version Latest`, an toàn mảng `@(...)`, exit `1` sạch khi lỗi), thực thi tuần tự:
1. Nạp `scripts/dev-env.ps1` và bảo đảm `cargo` / `rustc` trên `PATH`.
2. `cargo test --workspace`
3. `cargo clippy --workspace --all-targets -- -D warnings`
4. `npm test -- --run`
5. `npx tsc --noEmit`
6. `npm run build`
7. `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon`
8. Gọi `scripts/verify-slice0-release.ps1` xác nhận Windows `<= 22 MiB`, APK `arm64-v8a <= 24 MiB`, `100%` ELF `>= 0x4000` (`16 KiB`), `MANIFEST_HARDENING_PASS=True`.
9. In `SLICE2_VERIFY_PASS=True`.

- [ ] **Step 2: Build Release Windows x64, Android `arm64-v8a` APK và chạy `scripts/verify-slice2-release.ps1`**

*(Lưu ý môi trường đã ghi nhận ở Slice 1: kiểm tra SHA-256 `libash_app.so` trong APK khớp tệp vừa biên dịch tại `target/<triple>/release/libash_app.so`, chép tệp thật vào `src-tauri/gen/android/app/src/main/jniLibs/<abi>/` trước khi đóng gói APK nếu symlink Windows bị RedirectionGuard chặn.)*

Run:
```powershell
. .\scripts\dev-env.ps1
npx tauri build --no-bundle
npx tauri android build --target aarch64 --apk --split-per-abi
.\scripts\verify-slice2-release.ps1
```
Expected: Mọi kiểm thử tự động và kiểm tra Release đều PASS với exit `0`.

- [ ] **Step 3: Kiểm chứng thực nghiệm trên Windows Release EXE và Android AVD `gmhs_qa_pixel` (`x86_64` APK)**

Build APK `x86_64` và cài lên AVD `gmhs_qa_pixel`, đo và ghi nhận đầy đủ trên **cả hai nền tảng**:
1. Nhập sách PDF y khoa đa trang (`Win32 GetOpenFileNameW` / đường dẫn trên Windows; Android SAF `ACTION_OPEN_DOCUMENT` trên AVD) -> đo thời gian mở trang đầu (`TTFR < 50 ms`), cuộn đa trang ảo hóa + zoom quad-tile `>= 175%` mượt không giật/OOM.
2. Tạo highlight 5 màu + ghi chú lề tiếng Việt (`UniKey` trên Windows, `Gboard` trên AVD, xác nhận `0` phím tắt bắn nhầm) + gắn `term_tags` + tạo bookmark -> tìm lại ngay qua `FTS5` (cả có dấu & không dấu + `đ`/`Đ`).
3. Chạy `Ctrl+F` trong sách (cả tiếng Việt có/không dấu), gõ liên tục xác nhận hủy lô cũ không nghẽn dựng trang.
4. Mở màn Xem trước QBank (đã nhập gói GMHS v1 ở mục Cài đặt) -> xác nhận thuật ngữ vừa gắn từ highlight/bookmark tự gạch chân live qua `aho-corasick` (`< 1 ms`), bấm vào thuật ngữ mở đúng trích đoạn cá nhân, bấm vào trích dẫn `referenceSource` mở đúng trang sách + highlight (cột bên cạnh trên Desktop; kéo **Mobile 72% Bottom Evidence Sheet** trên Android AVD).
5. Đo `WorkingSet64` / `PrivateMemorySize64` trên Windows và `adb shell dumpsys meminfo` trên AVD (`TOTAL PSS < 150,000 KB`, `0` crash `adb logcat -d -b crash`).

- [ ] **Step 4: Lập báo cáo `docs/benchmarks/slice-2-gate-report.md` và DỪNG xin phê duyệt Cổng Slice 2**

Ghi toàn bộ số đo thực tế từ hai nền tảng vào `docs/benchmarks/slice-2-gate-report.md`. **Dừng toàn bộ tác vụ mới và báo cáo Product Owner duyệt Cổng Slice 2 trước khi lập kế hoạch Slice 3.**

- [ ] **Step 5: Commit kiểm chứng & báo cáo Cổng Slice 2**

```powershell
git add scripts/verify-slice2-release.ps1 docs/benchmarks/slice-2-gate-report.md
git commit -m "docs(benchmarks): record Slice 2 dual-platform gate verification"
```

---

## Lộ trình Các Kế hoạch Lát cắt Tiếp theo (Mở khóa sau Cổng Slice 2)

| Chặng | Tên bản kế hoạch kế tiếp (`docs/plans/`) | Điều kiện mở khóa bắt buộc |
|---|---|---|
| **Slice 3** | `docs/plans/YYYY-MM-DD-slice-3-workbench-desk-fsrs-flashcards.md` | **Slice 2 Gate đạt 100%** (PO phê duyệt đọc sách PDF mượt, highlight + ghi chú lề, `Ctrl+F`, `aho-corasick`, Mobile 72% Bottom Evidence Sheet trên Win64 & Android) |
| **Slice 4** | `docs/plans/YYYY-MM-DD-slice-4-dashboard-sync-release.md` | Slice 3 pass Bàn học Chia đôi + Tutor/Exam UTC + FSRS-5 tất định + Flashcards Cloze/Swipe + an toàn IME |
