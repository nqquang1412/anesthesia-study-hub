# Kiến trúc Hệ thống Sống (`ARCHITECTURE.md`) — Anesthesia Study Hub RS

> Tài liệu này mô tả kiến trúc của bản [`v0.5.2`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.5.2) (Android `versionCode 5002`).

---

## 1. Kiến trúc Tổng thể (`Cargo Workspace` + `Tauri v2`)

Ứng dụng tách biệt hoàn toàn nghiệp vụ thuần Rust (không phụ thuộc WebView/Tauri) khỏi lớp Host Tauri và cầu nối Android Kotlin để bảo đảm kiểm thử lõi nhanh và cô lập ranh giới bảo mật:

```mermaid
flowchart TB
    UI["Frontend React 19 + TypeScript + Tailwind v4<br/>8 miền feature trong src/features/"]
    IPC["Tauri v2 IPC (154 commands) + Async Protocols<br/>ashpdf:// (PDF tiles) & ashmedia:// (SVG / Flashcard blobs)"]
    APP["src-tauri (crate ash-app 0.5.2)<br/>commands/, protocols/, platform/"]
    CORE["crates/ash-core (0.1.0)<br/>db, qbank, analytics, srs, flashcards, library, knowledge, svg, backup, resources, studio, cram, insights"]
    STOR["crates/ash-storage (0.1.0)<br/>StorageLayout, Windows DPAPI, path/symlink guards"]
    SYNC["crates/ash-sync (0.1.0)<br/>Layer 1 Local ZIP & Layer 2 Google Drive"]
    AND["crates/ash-android-bridge (0.1.0)<br/>Kotlin plugins: SAF, KeySealer, GoogleAuth, MediaCapture"]
    DB[("anesthesia.sqlite (Schema v1, WAL, STRICT, FTS5)<br/>+ pdf_search_cache.sqlite (v3, tái tạo riêng)")]

    UI -->|invoke| IPC --> APP
    UI -->|asset URL| IPC
    APP --> CORE
    APP --> STOR
    APP --> SYNC
    APP -.->|target_os = android| AND
    CORE --> DB
    SYNC --> DB
    AND -->|SAF / KeyStore AES-256-GCM / Drive HTTP| SYNC
```

---

## 2. Cấu trúc Workspace & Các Thành phần Xác minh

| Crate / Thư mục | Phiên bản | Vai trò chính & Điểm neo trong mã nguồn |
| :--- | :---: | :--- |
| [`crates/ash-core`](../crates/ash-core/Cargo.toml) | `0.1.0` | Nghiệp vụ thuần Rust (`67` tệp `.rs`): SQLite `Schema v1` (`schema_v1.rs`), `qbank/`, `srs/` (FSRS-5), `analytics/`, `flashcards/` (Cloze & media `<= 5 MiB`), `library/` (`PdfEngine` + `cross_book.rs`), `knowledge/` (`aho-corasick`), `svg/` (`resvg` + font `Arimo`), `backup/`, `resources/` (`R1` pack & OSCE/Handbook), `cram.rs`, `insights.rs`, `studio.rs`. |
| [`crates/ash-storage`](../crates/ash-storage/Cargo.toml) | `0.1.0` | Ranh giới kho dữ liệu fail-closed ([`lib.rs`](../crates/ash-storage/src/lib.rs)): từ chối UNC paths, `..`, junction/symlink/reparse point, và nhánh chứa `target`, `build`, `worktrees` hoặc tệp `.git` worktree. Niêm phong bí mật Windows qua DPAPI `CryptProtectData` với cờ `CRYPTPROTECT_UI_FORBIDDEN` và tiền tố `ash-dpapi-v1:` ([`secrets.rs`](../crates/ash-storage/src/secrets.rs)). |
| [`crates/ash-sync`](../crates/ash-sync/Cargo.toml) | `0.1.0` | Đồng bộ 2 lớp: `local_zip.rs` (`ash_sync_v1.zip`), `drive.rs` + `http.rs` + `winhttp.rs` (streaming đĩa tới `2 GiB`, nối tiếp khi rớt mạng), `oauth.rs`, `merge.rs`, `backfill.rs`. |
| [`crates/ash-android-bridge`](../crates/ash-android-bridge/Cargo.toml) | `0.1.0` | Cầu nối Rust ↔ Kotlin gồm 4 plugin: `AshSafStoragePlugin.kt` (lọc `3` authority hệ thống + `openExternalUrl` qua `Intent.ACTION_VIEW`), `AshKeySealerPlugin.kt` (`AndroidKeyStore` AES-256-GCM), `AshGoogleAuthPlugin.kt`, `AshMediaCapturePlugin.kt`. |
| [`src-tauri`](../src-tauri/Cargo.toml) | `0.5.2` | Host `ash-app` khởi tạo `AppState`, quét quá hạn Exam khi khởi động, sao lưu tự động hằng ngày và lập chỉ mục nền `cross_book`. [`lib.rs`](../src-tauri/src/lib.rs) đăng ký `154` lệnh IPC trong `tauri::generate_handler!` và hai giao thức bất đồng bộ `ashpdf://`, `ashmedia://`. Lệnh `set_window_title` đặt tiêu đề cửa sổ. Ba lệnh `ui_prefs_get`, `ui_prefs_set` và `ui_prefs_reset` đọc, ghi và khôi phục tùy chọn giao diện Windows và Android trong `ui-prefs.json` ở gốc dữ liệu. |
| [`src/`](../package.json) | `0.5.2` | Shell lai tại `src/app/` (`AppShell`, `CommandPalette`, `CrossBookSearch`, `ConfirmDialog`) và `8` miền trong `src/features/` gồm `dashboard`, `workbench`, `library`, `flashcards`, `knowledge`, `studio`, `resources`, `settings`. |

---

## 3. Tầng Dữ liệu SQLite (`Schema v1` & Cache Ngoại vi)

### 3.1 CSDL Chính `anesthesia.sqlite` (`user_version = 1`)
Khởi tạo với `STRICT`, `WAL`, `FOREIGN KEY` và `FTS5` ([`schema_v1.rs`](../crates/ash-core/src/db/schema_v1.rs)):
- **Nhóm A — QBank & Bất biến Lịch sử (16 bảng):** `qbank_sources`, `qbank_releases`, `qbank_modules`, `qbank_lessons`, `clinical_cases`, `clinical_case_revisions`, `clinical_case_members`, `questions`, `question_revisions`, `answer_options`, `question_heads`, `media_assets`, `question_revision_media`, `qbank_release_questions`, `qbank_release_question_media`, `import_runs`. Áp dụng trigger `*_no_update` / `*_no_delete`, `qbank_releases_only_seal`, `question_heads_published_*` bảo đảm mọi `answer_attempts` luôn gắn chặt với revision đã công bố.
- **Nhóm B — Phiên học & Kết quả (3 bảng + phụ trợ):** `study_sessions`, `study_session_items`, `answer_attempts` (cấm thay đổi khi trạng thái là `submitted`/`abandoned` và chặn đồng hồ lùi qua `study_sessions_guard_update`). Bảng [`exam_item_insights`](../crates/ash-core/src/insights.rs) lưu phân tích lỗi trên máy (đi theo bản sao lưu, không phát sự kiện đồng bộ). Khi tổng hợp chuyên đề cho Thi thử đã nộp (`exam_modules` trong [`session.rs`](../crates/ash-core/src/qbank/session.rs)), truy vấn cố ý dùng `INNER JOIN qbank_modules` theo `origin_release_id`: câu thiếu chuyên đề sẽ có `exam_topic = None` để UI ẩn toàn bộ bảng chuyên đề thay vì báo tỷ lệ thiếu phần.
- **Nhóm C — Thư viện PDF & Ghi chú (4 bảng):** `library_books` (`created_ms` ghi nhận nhập tệp, `updated_ms` chỉ cập nhật khi sửa metadata hoặc `> 0`), `reading_positions`, `library_bookmarks`, `library_highlights`.
- **Nhóm D — FSRS-5 & Flashcards (5 bảng):** `flashcard_decks`, `flashcards`, `flashcard_media_blobs` (`PNG`/`JPEG`/`WebP` tối đa `5 MiB`), `srs_cards` (`scheduler_version = 'fsrs-5'`), `srs_review_logs` (chỉ thêm mới, bất biến với `no_update`/`no_delete`).
- **Nhóm E — Tìm kiếm & Đồng bộ (5 bảng):** `search_fts` (`unicode61 remove_diacritics 0`), `sync_device_state`, `sync_outbox`, `sync_applied_events`, `sync_tombstones`.
- **Phân hệ Học liệu & OSCE (9 bảng trong [`schema.sql`](../crates/ash-core/src/resources/schema.sql)):** `study_resource_revisions`, `study_resource_heads`, `study_resource_drafts`, `study_resource_outbox`, `study_resource_applied`, `resource_receipts`, `osce_runs`, `osce_run_steps`, `study_resource_identity`. Bộ học liệu **`R1`** tích hợp qua `crates/ash-core/src/resources/pack.rs` được ghim allowlist `7` mã SHA-256 toàn tệp.

### 3.2 CSDL Cache Tìm Xuyên Sách (`pdf_search_cache.sqlite`, `user_version = 3`)
- Định nghĩa tại [`crates/ash-core/src/library/cross_book.rs`](../crates/ash-core/src/library/cross_book.rs) (`index_books`, `index_pages`, `page_fts`, `changeset`).
- Hoàn toàn **tách khỏi** `anesthesia.sqlite`, **không** đưa vào bản sao lưu ZIP hay đồng bộ Drive; khi hỏng có thể xóa và lập lại chỉ mục nền từ checkpoint (`indexed_page_count`).

---

## 4. PDFium, Custom URI Protocols & Ngoại tuyến 100%

- **PDFium ngoài heap:** Thư viện gốc được ghim phiên bản **`chromium/8193`** kèm checksum SHA-256 cho `win-x64`, `android-arm64` và `android-x64` trong [`scripts/pdfium.lock.json`](../scripts/pdfium.lock.json). Worker nền chỉ giữ tối đa pool sách đang đọc, đọc trực tiếp từng trang từ đĩa.
- **Kênh phát ảnh nhị phân:** `ashpdf://` (render trang/tile) và `ashmedia://` (SVG câu hỏi từ `resvg`, ảnh thẻ) trả HTTP response bất đồng bộ có cache nội bộ; CSP trong [`tauri.conf.json`](../src-tauri/tauri.conf.json) giới hạn chặt nguồn ảnh/kết nối vào `self`, `ashpdf:`, `ashmedia:` và `blob:`.
- **Gói frontend ngoại tuyến:** Toàn bộ CSS/JS và `8` font `.woff2` nằm trong `dist/` không gọi bất kỳ CDN ngoài nào (kiểm tra tự động bằng [`assert-dist-offline.ps1`](../scripts/assert-dist-offline.ps1)).

### Tra nhanh trong OSCE & Sổ tay

Ba [lệnh Tra nhanh](../src-tauri/src/commands/quick.rs) đọc [gói đã kiểm](../crates/ash-core/src/resources/quick.rs) và kho hiện hành. `quick_list` trả danh sách tìm kiếm và số mục lỗi. `quick_get(itemId, revisionId)` trả nội dung và trích dẫn, chỉ kèm liên kết R1 khi đúng revision, băm và đầu hiện hành. Gói mặc định rỗng nên giao diện vẫn giữ hai tab cũ.

- Khi gói có mục hợp lệ, [Tra nhanh](../src/features/resources/quick/QuickBrowser.tsx) đứng đầu và mở mặc định, trừ khi có đích học liệu cụ thể. Nếu có lượt tạm dừng, `quick_list` kèm `pausedRun` để mở lại mà không truy vấn danh mục trạm. Trong lúc đợi `quick_list` vẫn chọn được hai tab cũ. Sau 500 ms chưa có kết quả thì mở OSCE, phản hồi muộn không đổi tab đang dùng. Tab và Ctrl+K lọc tên, tên khác và nhóm trên máy. Chỉ tải chi tiết theo ID và revision, không đưa nội dung vào chỉ mục tìm sách.
- Bảng ghép các ô theo `displayGroup` và đối tượng, giữ nguyên bối cảnh từng nguồn. Chuỗi liều chỉ tách số và đơn vị khi gói có `unit`. Trên màn rộng, lọc danh mục giữ nguyên bảng đang đọc. Back lần lượt đóng lớp con, khung đọc, chi tiết rồi trở về nơi gọi. Công thức, thang điểm và lưu đồ chỉ để đọc. Khi chuyển sang Sổ tay hoặc OSCE, giao diện đối chiếu lại ID, revision, băm và loại R1. Xem mục không tự chạy bài tập hay ghi lịch.
- `quick_get` kèm nhãn trang theo từng `anchorId` và ấn bản từ danh mục đã duyệt, kể cả khi kho chưa có sách. Mỗi nút gửi khóa ấn bản và mốc nguồn tới `quick_source`, sau đó đối chiếu trang được chọn trong kết quả đã xác minh. Mặc định hiện bản Việt nếu có ánh xạ. Chuyển sang bản Anh dùng trang và khung riêng của chính mốc đó. Khung đọc bên cạnh, bên dưới hoặc toàn màn hình dùng chung một reader khi xoay.
- “Mở trong Thư viện” chuyển UUID sách và trang đang đọc. Chỉ chuyển khung còn hiệu lực trên trang nguồn. Khi không xác minh được tệp, chỉ mở kệ. “Về Tra nhanh” và Back qua chốt nháp, khôi phục mục, revision, từ khóa, nhóm đã mở, vị trí và tiêu điểm từ RAM.

- `quick_source(itemId, revisionId, anchorId)` trả riêng từng bản và từng trang đã duyệt. Chỉ `verified` có `bookId`, băm, số trang, trang PDF từ 1, chỉ số từ 0 và khung riêng của trang đó. Nhiều đích thì để người học chọn. Thiếu bản, khác băm hoặc sai trang thì giữ trích dẫn để tự tìm. Không cộng độ lệch trang in hay suy ra vị trí ở bản dịch.
- Đối chiếu SHA-256 và số trang với `library_books`. Băm ngoài luồng giao diện và khóa DB, gộp các lượt đọc cùng UUID. Chỉ dùng lại băm trong cùng thế hệ kho khi định danh tệp, kích thước, thời điểm ghi và thời điểm thay đổi trên handle đều khớp. Android bỏ qua bộ đệm nếu tệp vừa thay đổi trong một giây. Windows chỉ dùng lại băm trên NTFS. Dấu thời gian không chống được tiến trình cùng quyền cố ý ghi đè và khôi phục cả `LastWriteTime` lẫn `ChangeTime`.
- Khi truyền tùy chọn `preview`, `quick_source` hủy lượt xem trước giữa các khối băm. PDFium kiểm trang rồi mở từ bản sao của chính handle đã kiểm. Phiên đọc tạm dùng UUID riêng, tách khỏi UUID sách của Thư viện. Nhiều đích thì chờ người học chọn. Có thể gửi lại khóa ấn bản và sách để giới hạn lượt kiểm tiếp theo. Không nhận đường dẫn, băm hay số trang từ giao diện.
- Kiểm tra Exam chính thức và nháp, trạm chưa tạm dừng, `image_epoch` và thế hệ kho. Trước khi trả đích, kiểm lại quyền, bản ghi và tệp. [Khung đọc tạm](../src/features/resources/quick/QuickSourcePane.tsx) đối chiếu thế hệ kho, UUID sách, SHA-256 và số trang trước khi vẽ. Dùng lại phiên cùng sách khi PDFium còn giữ đúng `handleId`, thế hệ kho và băm. Đóng cả phiên trả muộn qua `library_close_book(handleId)`. Không gọi `library_open_book`, ghi vị trí, cập nhật thứ tự đọc hay nạp chú thích. Khung tô theo tỷ lệ trang hiển thị sau CropBox và xoay, gốc trên trái.

---

## 5. Ranh giới Lưu trữ & Kiến trúc Bảo mật

| Nền tảng | Đường dẫn lưu trữ dữ liệu (`StorageLayout`) | Lớp bảo mật & Cấu hình xác minh |
| :--- | :--- | :--- |
| **Windows Portable** | `<project-root>/data/` gồm `db/`, `library/{books,covers}`, `media/{svg,flashcards}`, `secrets/`, `backups/`, `tmp/`, `webview/` (hồ sơ WebView2), `ui-prefs.json` (tùy chọn giao diện) và `window-state.json` (khung cửa sổ chính). | Định vị qua `--ash-project-root` hoặc tệp `ash-project-root.txt` (UTF-8 không BOM) cạnh `ash-app.exe`. Cửa sổ chính không lưu dữ liệu tại `%LOCALAPPDATA%`. Guard single-instance đối chiếu tiêu đề `Anesthesia Study Hub` hoặc hậu tố ` — Anesthesia Study Hub` (bỏ qua cửa sổ ẩn `legacy-prefs`). Token OAuth niêm phong DPAPI trong `secrets/*.dpapi`. |
| **Android** | `<Context.filesDir>/ash_data/` (cấu trúc thư mục con đồng nhất qua `resolve_android_data_root`). | [`AndroidManifest.xml`](../src-tauri/gen/android/app/src/main/AndroidManifest.xml): chỉ 2 quyền (`INTERNET`, `ACCESS_NETWORK_STATE`), `0` quyền Camera/Storage, `allowBackup="false"`, `extractNativeLibs="false"`, `windowSoftInputMode="adjustResize"`, `usesCleartextTraffic="false"` cho bản release. [`build.gradle.kts`](../src-tauri/gen/android/app/build.gradle.kts): `minSdk 26`, `targetSdk 36`, `useLegacyPackaging = false` (căn chỉnh ELF `16 KiB`). |
| **Biên dịch OAuth** | Biến môi trường lúc build hoặc `.env.local` (bị `.gitignore` chặn). | [`src-tauri/build.rs`](../src-tauri/build.rs) chủ động xóa `ASH_GOOGLE_DESKTOP_CLIENT_SECRET` thành rỗng khi `CARGO_CFG_TARGET_OS == "android"`; `assert-android-packages.ps1` quét nhị phân `.so` cấm chuỗi `GOCSPX-` và khóa bí mật. |

Trên Windows, [`setup`](../src-tauri/src/lib.rs) tạo `data/webview/` dưới gốc đã xác thực, rồi đặt `data_directory`, theme thanh tiêu đề và tắt phím tắt trình duyệt bản release trên cửa sổ `main` dựng từ cấu hình Tauri. Nếu đường dẫn là tệp, symlink, junction hoặc không tạo được thư mục, ứng dụng dừng khởi động để tránh dùng hồ sơ mặc định của Windows.

[`ui-prefs.json` v1](../src-tauri/src/commands/ui_prefs.rs) được ghi nguyên tử. Windows và Android dùng chung các trường màu, nền, phông đọc và mục tiêu ôn. Windows lưu thêm tông PDF, kiểu xem OSCE và mẫu phiên tự tạo (gộp hai khóa preset v1/v2). Khi `ui-prefs.json` bị hỏng trên Windows, ứng dụng giữ nguyên tệp và chặn ghi đè cho đến khi người dùng xác nhận đặt lại qua `ui_prefs_reset`: tệp hỏng được đổi tên thành `ui-prefs.json.<uuid>.corrupt` trong `data/` (giữ tối đa 3 bản mới nhất qua hàm dùng chung với `window_state.rs`) và thay bằng bản v1 mặc định có cờ `webview2LegacyMigration: "empty"` để không kéo lại tùy chọn cũ. Hồ sơ WebView2 và tệp tùy chọn nằm ngoài SQLite, gói sao lưu và đồng bộ.

Sau bước di trú, [Windows](../src-tauri/src/platform/window_state.rs) đặt khung `main` trước khi hiện cửa sổ. `data/window-state.json` lưu khung ngoài ở chế độ thường (`x`, `y`, `width`, `height` theo pixel vật lý), vùng làm việc `workArea` và cờ `maximized`. Khi vùng làm việc không đổi, ứng dụng giữ cả phần viền vô hình của Windows Snap. Nếu không màn hình nào còn giao với khung ít nhất 64×32 px logic, ứng dụng căn giữa và giới hạn khung trong vùng làm việc chính.

Tệp được ghi nguyên tử sau 300 ms ngừng di chuyển hoặc đổi kích thước và khi đóng. Thu nhỏ xuống thanh tác vụ giữ nguyên trạng thái trước đó. Tệp hỏng được giữ riêng với đuôi `.corrupt`. Trạng thái này chỉ thuộc gốc portable đang dùng, nằm ngoài SQLite, sao lưu và đồng bộ.

#### Di trú một lần trên Windows (#123)

1. [Rust](../src-tauri/src/commands/ui_prefs/legacy.rs) kiểm tra `webview2LegacyMigration` trước khi mở `main`. Nếu đã có cờ thì bỏ qua cả bước dò hồ sơ cũ. Nếu tệp hỏng hoặc không đọc được, ứng dụng giữ nguyên tệp và báo lỗi. Nếu chưa có cờ và không có thư mục `%LOCALAPPDATA%\<identifier Tauri>\EBWebView`, Rust ghi `empty` và mở thẳng `main`.
2. Khi có thư mục cũ, Rust mở `legacy-prefs` ẩn với thư mục mặc định của Tauri và cùng `useHttpsScheme` để truy cập đúng origin. Với `ashLegacyPrefsExport=1`, [điểm vào frontend](../src/main.tsx) chỉ [đọc tám khóa tùy chọn](../src/lib/uiPrefs.ts) và gửi `ui_prefs_set` một lần để báo kết quả. Cửa sổ này không nạp `App`, không có quyền plugin, không được dùng `ashpdf` hoặc `ashmedia`. Bộ điều phối Rust chỉ cho phép lệnh SET này vì ACL plugin không giới hạn các lệnh ứng dụng cục bộ khi chưa có app manifest. Bước di trú dùng lại lệnh IPC có sẵn.
3. Luồng chờ kiểm tra dữ liệu, đọc lại tệp dưới mutex, chỉ bổ sung trường còn thiếu và ghi cùng cờ `done` hoặc `empty`. Lỗi mở, đọc hoặc hết 8 giây chờ IPC dẫn đến `failed`. Kết quả đến muộn không thể ghi tệp. Rust chỉ dựng `main` sau khi xử lý kết quả rồi hủy cửa sổ ẩn để tránh thoát khi không còn cửa sổ. Lần đọc đầu tiên của `main` nhận thông báo nếu vừa có lỗi. Cờ lưu trên đĩa ngăn di trú lại ở lần mở sau.

Ứng dụng không tự xóa hồ sơ cũ. Trong lần mở tạm, chính WebView2 có thể cập nhật tệp nội bộ của hồ sơ đó. Ứng dụng không sao chép cả hồ sơ hay đọc trực tiếp cơ sở dữ liệu của WebView2.

---

## 6. Đồng bộ Hai lớp (`Layer 1` & `Layer 2`)

- **Layer 1 (`ash_sync_v1.zip`):** Xuất/nhập gói sự kiện giữa Windows và Android (SAF) với danh sách `required_blob_sha256s_json`. Nếu máy nhận thiếu sách PDF hoặc thiếu gói QBank, sự kiện liên quan được giữ ở trạng thái **hoãn (`Deferred`)** cho đến khi sách/QBank có mặt, **không** mất dữ liệu và **không** áp dụng trùng (`sync_applied_events` theo `(source_device_id, source_device_seq)`).
- **Layer 2 (Google Drive scope `drive.file`):** Đồng bộ sự kiện học tập theo thư mục cấu hình (`AnesthesiaStudyHub`), đồng thời hỗ trợ tải lên/tải xuống sách PDF dung lượng lớn (`<= 2 GiB`) dạng streaming đĩa và phục hồi khi ngắt mạng; trạng thái `paused_after_restore` yêu cầu người dùng chọn tiếp tục hoặc đặt lại từ Drive sau khi khôi phục ZIP cục bộ.

---

## 7. Tra mã nguồn theo màn hình

Trên Windows và Android, [AppShell](../src/app/AppShell.tsx) dùng nhãn ngắn khi màn hình hẹp. [App.tsx](../src/App.tsx) điều phối chuyển màn hình. Bảng dưới đây chọn một thao tác cho mỗi nhóm nghiệp vụ. Hai nhóm `studio` và `knowledge` mở ngay trong màn hình khác.

| Mở từ giao diện | Nơi giữ trạng thái | Lệnh IPC → Rust trong Tauri → nghiệp vụ trong `ash-core` | Kiểm thử |
| --- | --- | --- | --- |
| Hôm nay | [DashboardView](../src/features/dashboard/DashboardView.tsx) · `snapshot` | `dashboard_get_snapshot` → [analytics.rs](../src-tauri/src/commands/analytics.rs) → [dashboard.rs](../crates/ash-core/src/analytics/dashboard.rs) | [Tổng quan](../src/features/dashboard/DashboardView.test.tsx) |
| Bàn học / Học | [useWorkbenchSession](../src/features/workbench/useWorkbenchSession.ts) · `sessionState` | `study_create_session` → [study.rs](../src-tauri/src/commands/study.rs) → [qbank/session.rs](../crates/ash-core/src/qbank/session.rs) | [Phiên học](../src/features/workbench/WorkbenchView.test.tsx) |
| Thư viện | [LibraryView](../src/features/library/LibraryView.tsx) · `books` | `library_list_books` → [library.rs](../src-tauri/src/commands/library.rs) → [library/store.rs](../crates/ash-core/src/library/store.rs) | [Danh sách sách](../src/features/library/LibraryView.test.tsx) |
| Thẻ ghi nhớ / Thẻ | [useFlashcardQueue](../src/features/flashcards/useFlashcardQueue.ts) · `dueQueue` | `flashcard_get_due_queue` → [flashcards.rs](../src-tauri/src/commands/flashcards.rs) → [flashcards/store.rs](../crates/ash-core/src/flashcards/store.rs) | [Hàng đợi ôn](../src/features/flashcards/FlashcardsAndSwipeStack.test.tsx) |
| OSCE hoặc Sổ tay | [Resources](../src/features/resources/Resources.tsx) · `catalog` | `resource_list` → [resources.rs](../src-tauri/src/commands/resources.rs) → [resources/mod.rs](../crates/ash-core/src/resources/mod.rs) | [Danh mục](../src/features/resources/ResourcesCatalog.test.tsx) |
| Cài đặt → Bộ câu hỏi | [SettingsView](../src/features/settings/SettingsView.tsx) · `qbankStats` | `qbank_get_stats` → [qbank/read.rs](../src-tauri/src/commands/qbank/read.rs) → [qbank/importer.rs](../crates/ash-core/src/qbank/importer.rs) | [Cài đặt](../src/features/settings/SettingsControls.test.tsx) |
| Hôm nay → Điểm yếu | [Studio](../src/features/studio/Studio.tsx) · `page` | `studio_report` → [commands/studio.rs](../src-tauri/src/commands/studio.rs) → [studio.rs](../crates/ash-core/src/studio.rs) | [Điểm yếu](../src/features/studio/Studio.test.tsx) |
| Bàn học → chọn thuật ngữ | [useWorkbenchEvidence](../src/features/workbench/useWorkbenchEvidence.ts) · `termEvidence` | `knowledge_lookup_term` → [library.rs](../src-tauri/src/commands/library.rs) → [knowledge/term_index.rs](../crates/ash-core/src/knowledge/term_index.rs) | [Tra thuật ngữ](../src/features/workbench/WorkbenchView.test.tsx) |

Tìm tên lệnh trong [tauriApi.ts](../src/lib/tauriApi.ts) và đối chiếu với `generate_handler!` trong [lib.rs](../src-tauri/src/lib.rs). Riêng `resource_list` đi qua [request](../src/features/resources/model.ts), còn `Studio` gọi `invoke` trực tiếp.

### Ba thao tác thường gặp

1. **Tạo phiên từ [Bàn học](../src/features/workbench/WorkbenchView.tsx).** `useWorkbenchSession` gọi `studyCreateSession` khi tạo phiên học chính thức, dùng `study_get_session_state` khi mở lại. Luyện nháp có cặp lệnh riêng `practice_create_session` và `practice_get_session` trong cùng [study.rs](../src-tauri/src/commands/study.rs). Xem [xử lý phiên nháp](../crates/ash-core/src/qbank/session/practice.rs) và [kiểm thử phiên học](../crates/ash-core/tests/qbank_session_tests.rs).
2. **Lấy thẻ đến hạn.** [FlashcardsView](../src/features/flashcards/FlashcardsView.tsx) hiển thị thẻ đầu hàng đợi. Nếu ôn hết 100 thẻ mà vẫn còn thẻ đến hạn, kiểm tra lần tải lô tiếp theo trong [useFlashcardQueue](../src/features/flashcards/useFlashcardQueue.ts), rồi đối chiếu với [kiểm thử hàng đợi Rust](../crates/ash-core/tests/flashcards_store_tests.rs). Nếu chỉ thiếu thẻ khi duyệt hoặc tìm kiếm, xem [cách đọc từng trang](../src/features/flashcards/flashcardPages.ts).
3. **Tra thuật ngữ.** `useWorkbenchEvidence` gọi `knowledgeLookupTerm` với tên chuẩn. Rust tra `KnowledgeIndex` rồi trả kết quả để [TermInspectorCard](../src/features/knowledge/TermInspectorCard.tsx) hiển thị. Khi thiếu kết quả, xem [kiểm thử chỉ mục](../crates/ash-core/tests/knowledge_index_tests.rs).

Khi có dữ liệu nhưng thiếu hình, lần theo [URL tài nguyên](../src/lib/protocol.ts) đến hai giao thức riêng. [`ashpdf`](../src-tauri/src/protocols/ashpdf.rs) phục vụ ảnh bìa và trang PDF. [`ashmedia`](../src-tauri/src/protocols/ashmedia.rs) phục vụ SVG và ảnh thẻ.
