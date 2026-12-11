# Đặc tả Lộ trình Hậu-v1 & Thiết kế Chi tiết Chặng 1 (`v1.0.x` — Hardening Win ↔ Android, Đồng bộ 6 Sách Lớn, Portable Windows & Refactor Nền)

> **Trạng thái:** **Đã phê duyệt bởi Product Owner (`2026-12-11`)** — Đã hoàn tất phỏng vấn định hướng, chốt **Phương án A**, qua lượt rà soát `builder-check` trực tiếp trên mã nguồn và chuyển sang lập kế hoạch triển khai Chặng 1 ([2026-12-11-phase-1-hardening-win-android-refactor.md](../plans/2026-12-11-phase-1-hardening-win-android-refactor.md)).
> **Mốc cơ sở:** Nhánh `main` · commit `1985d2c` (`feat(library): add clickable PDF links, external URI launch, and jump-back history`), nối tiếp cổng phát hành `v1.0.0` ([slice-4-gate-report.md](../benchmarks/slice-4-gate-report.md)).
> **Tài liệu nền:** Kế thừa toàn bộ ràng buộc kiến trúc từ [2026-12-09-anesthesia-study-hub-rs-design.md](./2026-12-09-anesthesia-study-hub-rs-design.md).
> **Ngôn ngữ tài liệu (`PO-20`):** Tiếng Việt, giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh.

---

## 1. Động lực & Bối cảnh (`Intent & Why`)

Sau khi vượt qua cổng phát hành `v1.0.0` (`Slice 0` → `Slice 4`, Windows `18,99 MiB` / Android `arm64-v8a` `20,89 MiB`), ứng dụng đã được bồi thêm **7 commit thực chiến** (`db2f95f` → `1985d2c`) gồm: thiết kế lại Study Setup & Study Presets, bố cục Tutor/Exam 2 cột, bộ giải mã trích dẫn đa nguồn, kệ sách PDF có ảnh bìa, nâng độ nét & chọn chữ PDF, `Ctrl+Z` undo/redo, Windows single-instance guard và liên kết click được + lịch sử nhảy trang trong PDF.

Hiện tại Product Owner đã nạp bộ dữ liệu thật gồm **full QBank** và **6 cuốn giáo trình Gây mê Hồi sức** (tổng dung lượng **`~1,86 GB`**: `20,87 MB`, `30,36 MB`, `298,54 MB`, `387,99 MB`, `471,37 MB`, và cuốn lớn nhất **`649,27 MB`**), với 3 mục tiêu sử dụng song song trong `1–3` tháng tới:
1. **Ôn thi QBank cường độ cao:** Lấp lỗ hổng kiến thức, làm đề Exam và giữ nhớ qua FSRS-5.
2. **Đọc sâu 6 giáo trình PDF:** Tra cứu và đối chiếu nhanh giữa sách giáo khoa với câu hỏi / tình huống lâm sàng.
3. **Học hằng ngày song song Windows ↔ Android:** Đồng bộ hai chiều qua Google Drive cá nhân (kèm Local ZIP dự phòng).

Qua rà soát trực tiếp mã nguồn, có **4 vấn đề kỹ thuật thực tế** cần chốt sạch ở **Chặng 1 (`v1.0.x`)** trước khi bước sang các chặng tính năng mới (`Chặng 2` → `Chặng 4`):
1. **Hạn mức tải sách từ Google Drive bị khóa ở `512 MiB`:** `MAX_REMOTE_BOOK_DOWNLOAD_BYTES` trong `crates/ash-sync/src/http.rs` và fallback `maxBytes` trong `AshGoogleAuthPlugin.kt` đang chặn ở `512 MiB` — tải cuốn giáo trình `649,27 MB` về Android sẽ thất bại ngay.
2. **Nguy cơ ghi đè trắng metadata 6 cuốn sách khi đồng bộ đa thiết bị:** `persist_imported_book` (`crates/ash-core/src/library/store.rs`) hiện gán `updated_ms = now_ms` và đẩy ngay `book_metadata` rỗng vào `sync_outbox` ngay khi nhập PDF thô (và `commit_book_upload` trong `crates/ash-sync/src/drive.rs` cũng tăng `updated_ms`). Nếu Android nhập 6 tệp PDF ở thời điểm `T2 > T1` rồi đồng bộ, bản nhập thô trên Android sẽ có `updated_ms` mới hơn và **ghi đè xóa sạch** `title`, `authors`, `citation_aliases`, `page_label_offset` đã biên tập kỹ trên Windows. Ngoài ra, Android SAF hiện mới chọn được `1` PDF mỗi lần và chưa lấy `DISPLAY_NAME`.
3. **Chênh lệch tính năng & kiểm chứng trên Android sau 7 commit mới:** `library_open_external_url` (`src-tauri/src/commands/library.rs`) hiện chỉ chạy `ShellExecuteW` trên Windows và trả lỗi trên Android; 7 commit mới chưa được rà soát UX mobile (`390px–412dp`) và chưa chạy lại cổng kiểm chứng phát hành 2 nền tảng; chưa có `.env.local` để kiểm thử Google Drive OAuth thực chiến.
4. **Độ lớn 2 tệp giao diện lõi:** `WorkbenchView.tsx` (`3.213` dòng) và `PdfReaderPane.tsx` (`> 3.000` dòng) đã quá cồng kềnh, dễ sinh lỗi hồi quy khi mở rộng Cross-Book FTS5, Weak-Spot/Error Taxonomy và Image Occlusion ở Chặng 2–3.

---

## 2. Mục tiêu (`Goals`), Ngoài phạm vi (`Non-Goals`) & Điều tránh tuyệt đối (`Anti-Goals`)

### 2.1 Mục tiêu Chặng 1 (`v1.0.x`)
1. **Đồng bộ 2 chiều Windows ↔ Android an toàn với trọn bộ 6 giáo trình (`~1,86 GB`):** Hỗ trợ tải sách tới `2 GiB` dạng streaming đĩa trên Google Drive, hỗ trợ nhập nhiều PDF cùng lúc qua Android SAF, sửa triệt để cơ chế `updated_ms` để metadata sách đã biên tập không bao giờ bị bản nhập thô ghi đè, và kiểm chứng thực chiến Google Drive OAuth thật (`.env.local` + Android SHA-1) cùng Local ZIP dự phòng.
2. **Hoàn thiện Android Parity cho PDF links:** Mở liên kết ngoài (`http://`, `https://`, `mailto:`) từ PDF trên Android qua `Intent.ACTION_VIEW` với `0` quyền Manifest thêm.
3. **Tối ưu & xác minh UX điện thoại (`390px–412dp`):** Đảm bảo Bookshelf cover, Study Presets, 2-pane Workbench và thanh nhảy trang/xác nhận link PDF thao tác mượt một tay, vùng chạm `>= 48×48dp`, không tràn ngang, không bị `Floating Thumb Pill` che khuất.
4. **Refactor có kiểm soát 2 màn hình lõi:** Tách gọn `WorkbenchView.tsx` và `PdfReaderPane.tsx` xuống dưới `~1.100` dòng mỗi tệp container theo ranh giới hành vi rõ ràng, giữ `100%` hành vi, public props, `data-testid` và bộ kiểm thử Vitest.
5. **Đóng gói bản chạy Windows Portable hằng ngày:** Script xuất thư mục Portable gọn nhẹ (`ash-app.exe` + `pdfium.dll` + `ash-project-root.txt` + shortcut Desktop/Start Menu) giúp mở app bằng 1 cú nhấp chuột không qua terminal.
6. **Vượt qua cổng phát hành 2 nền tảng (`v1.0.x Hardening Gate`):** Tái kiểm chứng toàn bộ kiểm thử tự động, kiểm tĩnh, kích thước nhị phân, ELF `16 KiB`, Manifest hardening và Live QA trên Windows Portable + Android AVD/máy thật.

### 2.2 Ngoài phạm vi Chặng 1 (`Non-Goals`)
- Chưa triển khai các tính năng thuộc **Chặng 2** (Cross-Book PDF FTS5), **Chặng 3** (Weak-Spot/Cram/Error Taxonomy & Image Occlusion) và **Chặng 4** (Lưu đồ OSCE & Sổ tay công thức/thuốc).
- Không dùng bộ cài Windows NSIS/MSI ghi dữ liệu vào `%LOCALAPPDATA%` hoặc `Program Files`.
- Không tự tạo tài khoản/dự án Google Cloud thay Product Owner; không commit `.env.local`, `keystore.properties`, keystore ký APK hay token OAuth vào Git.
- Không thay đổi thư viện quản lý state frontend (không đưa thêm Redux/Zustand hay thay đổi hệ thống thiết kế hiện hữu).

### 2.3 Điều tránh tuyệt đối (`Anti-Goals`)
- **Không bao giờ để bản nhập PDF thô ghi đè metadata đã biên tập** trên máy khác (qua Drive hay Local ZIP).
- **Không nạp toàn bộ tệp PDF (`649 MB`+) vào RAM** khi upload/download Drive hoặc sao chép SAF trên Android.
- **Không thêm quyền nhạy cảm/bị cấm trên Android** (`MANAGE_EXTERNAL_STORAGE`, `READ_MEDIA_*`, `QUERY_ALL_PACKAGES`, `CAMERA`).
- **Không vượt ngân sách dung lượng & tương thích nhị phân:** Windows Release `<= 22 MiB`, Android `arm64-v8a` APK `<= 24 MiB`, `100%` ELF `LOAD >= 0x4000` (`16 KiB`), `0` CDN ngoài.

---

## 3. Ràng buộc Hệ thống (`Constraints`)

1. **Ranh giới lưu trữ cục bộ:**
   - Windows: `<designated-project-root>/data/` xác định qua `--ash-project-root` hoặc tệp `ash-project-root.txt` đặt cạnh `ash-app.exe` (đã có sẵn trong `src-tauri/src/lib.rs`); tuyệt đối không dùng `%LOCALAPPDATA%` để chứa DB/sách.
   - Android: `<Context.filesDir>/ash_data/`, giữ nguyên `android:allowBackup="false"`, `android:extractNativeLibs="false"`, loại trừ hoàn toàn khỏi Android Auto Backup.
2. **Toàn vẹn lâm sàng & ngoại tuyến:** Giữ nguyên nguyên tắc `non-CDS`, bất biến `question_revisions`, 100% offline-first và bảo vệ bộ gõ tiếng Việt (`Telex`/`VNI`) ở mọi phím tắt sau refactor.
3. **Ổn định lược đồ SQLite:** Toàn bộ thay đổi Chặng 1 giữ nguyên **`SQLite Schema v1` (`user_version = 1`)** — không cần nâng cấp schema hay di trú bảng, bảo đảm tương thích ngược 100% với tệp `data/db/anesthesia.sqlite` đang chứa full QBank và 6 cuốn sách hiện tại.
4. **An toàn bí mật biên dịch:** Cổng kiểm thử tự động (`verify-slice4-release.ps1`) bắt buộc chạy xanh cả khi có lẫn khi chưa có `.env.local`; `src-tauri/build.rs` tiếp tục đảm bảo Android không bao giờ nhúng Desktop Client Secret.

---

## 4. Bản đồ Lộ trình Hậu-v1 (`Chặng 1` → `Chặng 4`)

Lộ trình hậu-v1 gồm **4 dự án độc lập nối tiếp**; mỗi chặng sau (`Chặng 2`, `Chặng 3`, `Chặng 4`) sẽ được brainstorm và chốt tài liệu thiết kế chi tiết riêng sau khi chặng liền trước hoàn tất cổng nghiệm thu:

| Chặng | Phiên bản dự kiến | Tên chặng & Trọng tâm giá trị | Định hướng kiến trúc & Quyết định PO đã chốt sớm |
| :--- | :--- | :--- | :--- |
| **Chặng 1** | `v1.0.x` | **Hardening Win ↔ Android, Đồng bộ 6 Sách, Portable Windows & Refactor Nền** | Thiết kế chi tiết đầy đủ tại **§6** tài liệu này (theo **Phương án A**). |
| **Chặng 2** | `v1.1` | **Tìm kiếm Toàn văn Xuyên Thư viện PDF (`Cross-Book FTS5` qua `Ctrl+K`)** | Chỉ mục toàn văn lưu trong **CSDL cache tái tạo riêng (`data/db/pdf_search_cache.sqlite`)** tách hẳn khỏi `anesthesia.sqlite`, loại trừ khỏi auto-backup hằng ngày và đồng bộ Drive để giữ backup `< 1 giây`; worker nền PDFium trích chữ từng trang lúc rảnh có checkpoint (`indexed_page_count`), tìm tiếng Việt có/không dấu `< 15 ms` và nhảy thẳng tới đúng trang + vùng từ khóa. |
| **Chặng 3** | `v1.2` | **Ôn thi Sâu (`Weak-Spot / Cram / Error Taxonomy`) & Thẻ Ảnh Che Khuyết (`Image Occlusion`)** | Hàng đợi lỗ hổng (*Leeches*, đúng nhưng chậm, `Cram Mode` không làm lệch FSRS), phân tích nguyên nhân sai & tỷ lệ đổi đáp án trong Exam review, và thẻ `image_occlusion` cắt vùng trực tiếp từ trang PDF qua `PdfEngine` + `flashcard_media_blobs`. |
| **Chặng 4** | `v1.3` | **Đặc thù Gây mê Hồi sức (`non-CDS` nghiêm ngặt): Lưu đồ OSCE & Sổ tay Công thức/Thuốc** | **Quyết định nguồn nội dung đã chốt với PO:** Tích hợp sẵn khung mẫu lưu đồ khủng hoảng (LAST, tăng thân nhiệt ác tính, đường thở khó, phản vệ...) và công thức/thang điểm chuẩn sách giáo khoa có trích dẫn nguồn cố định, **đồng thời cho phép bác sĩ tự chỉnh sửa/bổ sung**; luôn hiển thị nhãn cố định `"Phục vụ học tập, không thay thế phác đồ lâm sàng"`. |

---

## 5. Các Phương án Đã Cân nhắc cho Chặng 1 (`Approaches`)

| Phương án | Mô tả ngắn | Đánh đổi chính | Trạng thái |
| :--- | :--- | :--- | :--- |
| **Phương án A** *(Đề xuất)* | **Trọn gói 1 chặng sạch sẽ:** Nâng hạn mức streaming Drive `2 GiB`, sửa triệt để semantics `updated_ms` trên `sync_outbox`/`merge` (dùng chung cho cả Drive & Local ZIP), thêm Multi-PDF SAF khớp `file_sha256` trên Android, nối `ACTION_VIEW` Android, tối ưu Mobile UX 7 commit mới, tách gọn `WorkbenchView.tsx` & `PdfReaderPane.tsx` theo ranh giới hành vi, đóng gói Windows Portable và chạy 1 lượt Release Gate 2 nền tảng. | Dài hơn đợt 1A của Phương án C khoảng `1–2` ngày, nhưng xử lý tận gốc lỗi mất metadata/lệch sách cho kho `1,86 GB` qua cả Drive lẫn cáp USB, dọn sạch nền trước Chặng 2 và chỉ chạy Release Gate `1` lần. | **Đã chọn bởi PO** |
| **Phương án B** | **Tối giản Sync qua Drive `books/catalog.json` + NSIS Installer + Refactor nhẹ.** | Chuyển `1,86 GB` thuần qua Drive chậm; Local ZIP không đồng bộ metadata sách; NSIS dễ lệch triết lý kho `data/` cá nhân; refactor nông khiến Chặng 2–3 vẫn phải sửa file `> 2.500` dòng. | Đã loại |
| **Phương án C** | **Tách Chặng 1 làm 2 đợt nối tiếp (`1A` ra bản dùng sớm → `1B` Catalog Sync + Multi-SAF + Refactor sâu).** | Có bản chạy hằng ngày sớm hơn `1–2` ngày và cô lập rủi ro refactor, nhưng phải biên dịch & chạy cổng kiểm thử Release Win + Android `2` lần. | Đã loại |

---

## 6. Thiết kế Chi tiết Chặng 1 (`v1.0.x`)

### 6.1 Đồng bộ 6 Sách Lớn (`1,86 GB`), Sửa Lỗi `updated_ms` Metadata & Multi-PDF SAF trên Android

1. **Nâng hạn mức truyền tệp sách lớn (`<= 2 GiB`) dạng streaming đĩa:**
   - Nâng `MAX_REMOTE_BOOK_DOWNLOAD_BYTES` trong `crates/ash-sync/src/http.rs` từ `512 MiB` lên **`2 GiB` (`2 * 1024 * 1024 * 1024` B)**.
   - Nâng fallback `maxBytes` trong `crates/ash-android-bridge/android/.../AshGoogleAuthPlugin.kt` từ `512 MiB` lên **`2 GiB` (`2L * 1024L * 1024L * 1024L`)**.
   - Giữ nguyên cơ chế streaming đĩa trên cả 2 nền tảng (`WinHttpTransport` dùng `HttpBody::FilePath` + `ResponseTarget::File` theo chunk; Android `HttpURLConnection` dùng `setFixedLengthStreamingMode(len: Long)` + ghi tệp tạm `.part_<uuid>` rồi `fd.sync()` + rename nguyên tử), đảm bảo RAM không tăng theo kích thước tệp `649,27 MB`.
   - Kiểm tra timeout từng lượt đọc/ghi của WinHTTP (`WinHttpSetTimeouts`) và Android (`connectTimeout`/`readTimeout`) để không bị ngắt sớm trong quá trình truyền tệp lớn qua mạng thật nhưng vẫn thoát lỗi rõ khi mất mạng.

2. **Sửa triệt để cơ chế `updated_ms` cho `library_books` (giữ nguyên `Schema v1`):**
   - **Nguyên tắc phân tách:** `created_ms` ghi nhận thời điểm nhập PDF vào máy (`now_ms`), còn `updated_ms` biểu thị **thời điểm người dùng chủ động biên tập metadata** (`0` = bản nhập thô chưa biên tập tay).
   - Trong `crates/ash-core/src/library/store.rs`:
     - `persist_imported_book`: khi chèn bản ghi sách mới, ghi `created_ms = now_ms`, **`updated_ms = 0`**, và **không** gọi `enqueue_book_metadata_by_id`. *(Sắp xếp mặc định của `list_library_books` đã ưu tiên `COALESCE(lb.last_opened_ms, lb.created_ms) DESC`, nên `updated_ms = 0` không làm đảo thứ tự kệ sách.)*
     - `update_library_book_metadata` (được dùng bởi UI sửa metadata và CLI `import_books.rs` khi truyền cờ metadata): giữ nguyên ghi `updated_ms = now_ms` (`> 0`) và gọi `enqueue_book_metadata_by_id`.
   - Trong `crates/ash-sync/src/drive.rs`:
     - `commit_book_upload`: chỉ cập nhật `drive_file_id = ?1` cho `library_books`, **bỏ** phần `updated_ms = MAX(updated_ms, ?2)` để việc đẩy tệp PDF lên Drive không vô tình đánh dấu metadata chưa sửa thành "đã biên tập".
   - Trong `crates/ash-sync/src/merge.rs`:
     - `apply_book_metadata`: bỏ qua (`ApplyOutcome::Skipped`) nếu `p.updated_ms <= 0` hoặc `existing_updated >= p.updated_ms`. Khi `p.updated_ms > existing_updated`, cập nhật `title`, `authors`, `citation_aliases_json`, `page_label_offset`, `updated_ms = p.updated_ms` và cập nhật FTS5 sách (`upsert_book_fts`).
   - Trong `crates/ash-sync/src/backfill.rs`:
     - Chỉ enqueue `book_metadata` cho các bản ghi `library_books` có `updated_ms > 0`.
   - **Tác dụng thực tế trên kho 6 sách hiện tại của PO:** 6 cuốn đã có sẵn trên Windows đang có `updated_ms > 0` → Windows đẩy đầy đủ metadata (`title`, `authors`, `citation_aliases`, `page_label_offset`). Khi Android nhập cùng 6 tệp PDF (qua Drive hoặc USB + SAF), bản mới trên Android có `updated_ms = 0` → không bao giờ phát sự kiện trắng ghi đè ngược Windows, và khi Android chạy đồng bộ lại, toàn bộ metadata từ Windows thắng sạch `100%` (khớp qua `book_id` hoặc `file_sha256` nhờ `resolve_local_book_id`).

3. **Nhập nhiều PDF một lượt qua Android SAF (`Multi-PDF SAF`) & Khớp `file_sha256`:**
   - Trong `crates/ash-android-bridge/android/.../AshSafStoragePlugin.kt` và `crates/ash-android-bridge/src/lib.rs`:
     - Thêm command `pickAndImportPdfs` dùng `Intent.ACTION_OPEN_DOCUMENT` với `Intent.EXTRA_ALLOW_MULTIPLE = true` và `type = "application/pdf"`.
     - Đọc danh sách URI từ cả `result.data?.clipData` (nhiều tệp) lẫn `result.data?.data` (1 tệp); xác thực `SafValidators.isSupportedDocumentUri` cho từng URI; truy vấn `OpenableColumns.DISPLAY_NAME` để truyền `displayName` về Rust làm tên hiển thị dự phòng thay vì UUID.
     - Sao chép tuần tự từng tệp trên `copyExecutor` (streaming `64 KiB` vào `ash_data/library/books/<uuid>.pdf`, không chạy song song nhiều luồng tránh tranh chấp I/O/RAM với `1,86 GB`) và trả mảng kết quả từng mục (`items` thành công + `errors` nếu có tệp không hợp lệ để 1 tệp lỗi không hủy cả lô).
   - Trong `src-tauri/src/commands/library.rs` & Frontend (`LibraryView.tsx` / `LibraryBookshelf.tsx` / `SyncAndBackupPanel.tsx`):
     - Thêm command `library_pick_and_import_pdfs_android` đăng ký lần lượt từng tệp qua `register_imported_pdf_in_library` (truyền `displayName`, tự động khử trùng theo `file_sha256` và dọn tệp tạm nếu trùng), trả về DTO báo cáo tổng hợp (`imported`, `deduplicated`, `failed`); giữ nguyên command đơn `library_pick_and_import_pdf_android` để tránh gãy tương thích.
     - Hiển thị trạng thái đang nhập lô rõ ràng trên UI Android trong lúc sao chép tệp lớn.
     - **Hồi phục nhanh sự kiện `Deferred` sau khi sách xuất hiện trên Android:** Vì `merge.rs` không ghi sự kiện `Deferred` vào `sync_applied_events`, sau khi tải sách từ Drive trong `SyncAndBackupPanel.tsx` (nếu đã đăng nhập và không ở trạng thái `pausedAfterRestore`), tự động kích hoạt 1 lượt `sync_google_run_now` nhẹ (hoặc hiện thanh nhắc 1 chạm *"Đồng bộ ngay để áp dụng metadata & ghi chú cho sách vừa nhập"* ngay sau Multi-SAF trong `LibraryView.tsx`) để kéo áp dụng ngay `book_metadata`, `reading_position`, `bookmark_upsert` và `highlight_upsert`.

4. **Thiết lập Google Drive OAuth thực chiến (`.env.local`) & Khóa ký APK Android ổn định:**
   - Trong `src-tauri/gen/android/app/build.gradle.kts`: bổ sung hỗ trợ tùy chọn tệp `keystore.properties` (bị `.gitignore` loại trừ) cho `signingConfigs.create("release")`; khi chưa có `keystore.properties`, tiếp tục fallback an toàn về `signingConfigs.getByName("debug")` để không làm hỏng build sạch hay CI.
   - Cập nhật bổ sung mục ngắn trong `docs/guides/google-drive-oauth-setup.md` hướng dẫn tùy chọn dùng keystore phát hành cố định (`keystore.properties`) hoặc dùng cố định `debug.keystore` cục bộ cùng cách xuất SHA-1 gắn lên Google Cloud Console.
   - Khi thực thi Chặng 1 có **1 checkpoint rõ ràng** để PO điền `.env.local` (Desktop Client ID/Secret) và gắn SHA-1 của keystore ký APK vào Google Cloud Console trước bước kiểm thử đồng bộ thật giữa 2 máy.

### 6.2 Android Feature Parity — Mở Liên kết Ngoài từ PDF (`Intent.ACTION_VIEW`)

- `crates/ash-android-bridge/android/.../SafValidators.kt`: bổ sung hàm thuần `isAllowedExternalUrl(rawUrl: String): Boolean` chỉ chấp nhận `http://`, `https://`, `mailto:` (không phân biệt hoa/thường phần scheme), từ chối control chars, whitespace, `javascript:`, `file:`, `content:`, `intent:`.
- `crates/ash-android-bridge/android/.../AshSafStoragePlugin.kt`: bổ sung `@Command fun openExternalUrl(invoke: Invoke)` xác thực URL bằng `SafValidators.isAllowedExternalUrl`, khởi chạy `Intent(Intent.ACTION_VIEW, Uri.parse(validUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)` trên `activity.startActivity`, bắt `ActivityNotFoundException` và trả thông báo tiếng Việt thân thiện.
- `crates/ash-android-bridge/src/lib.rs`: bổ sung `pub async fn open_external_url<R: Runtime>(app: &AppHandle<R>, url: &str) -> Result<(), BridgeError>`.
- `src-tauri/src/commands/library.rs`: nối nhánh `#[cfg(target_os = "android")]` trong `library_open_external_url(app: tauri::AppHandle, url: String)` gọi `ash_android_bridge::open_external_url(&app, &safe_url).await` (sau khi đã qua lớp lọc `sanitize_pdf_external_url` của Rust).
- Kiểm chứng `aapt2 dump permissions` vẫn giữ `0` quyền Android mới.

### 6.3 Rà soát & Tối ưu Mobile UX cho 7 Commit Hậu-Slice-4 (`390px–412dp`)

Kiểm tra trực tiếp trên khung nhìn `390×844` và Android AVD API 35 (xác minh `scrollWidth <= clientWidth`, vùng chạm `>= 48×48dp`, không che khuất bởi `Floating Thumb Pill`, không tràn chữ/cắt nhãn) ở 4 khu vực:
1. **Kệ sách PDF (`LibraryBookshelf.tsx`):** Lưới bìa sách thích ứng màn hình hẹp (2 cột cân đối hoặc 1 cột rộng), cụm nút mở/sửa metadata/xóa đủ vùng chạm `48dp` không đè chữ, form sửa metadata không tràn mép, nút nhập nhiều sách PDF rõ ràng trên Android.
2. **Thiết lập phiên học (`StudySetupPanel.tsx`):** Tab phân loại Preset (`Thi thử`/`Gia sư`/`Tùy chỉnh`), lưới preset, các dải phân đoạn 4–5 lựa chọn (`Số lượng câu`, `Độ khó`) và lưới chuyên đề (`setup-module-grid`) hiển thị gọn gàng không cắt nhãn ở `390px`.
3. **Bàn học QBank (`WorkbenchView.tsx`):** Bảo đảm trên mobile (`< 1024px`) luôn hiển thị 1 cột dọc sạch, trích dẫn đa nguồn mở mượt `MobileEvidenceSheet` (`72%` chiều cao), thanh dock đáy / nút Nộp / nút Manh mối `H` có khoảng đệm an toàn phía trên thanh điều hướng nổi.
4. **Trình đọc PDF (`PdfReaderPane.tsx`):** Thanh công cụ thu gọn hợp lý trên mobile, nút lịch sử nhảy trang (`jump-back`) dễ bấm bằng 1 tay, hộp thoại xác nhận mở liên kết ngoài và quick highlight pill nằm gọn trong viewport không tràn mép.

### 6.4 Refactor có Kiểm soát `WorkbenchView.tsx` & `PdfReaderPane.tsx`

- **Nguyên tắc:** Tách theo ranh giới hành vi rõ ràng; giữ nguyên `100%` public props, hành vi sản phẩm, `data-testid`, `aria-label` và bộ test Vitest hiện hữu. Không thay đổi thư viện quản lý state; chạy `npx tsc --noEmit` và `npm test -- --run` sau mỗi bước tách.
- **Đích kích thước:** Mỗi tệp điều phối chính (`WorkbenchView.tsx`, `PdfReaderPane.tsx`) gọn dưới **`~1.100` dòng** (giảm `> 65%` so với `3.213` / `> 3.000` dòng hiện tại).
- **Lát cắt dự kiến cho `src/features/workbench/`:**
  - `workbenchHelpers.ts`: các hàm thuần (`formatOptionLetter`, `splitCitationSources`, `splitDiscrepancyNote`, `ratingToCode`/`codeToRating`, `describeAdvisedReason`, `formatCountdownMs`, `safeBuildSvgUrl`, `makeOverrideIdempotencyKey`, media query helpers).
  - `WorkbenchExplanationPanel.tsx`: khối giải thích, nhận định chuyên gia, danh sách SVG và trích dẫn đa nguồn click được.
  - `WorkbenchFsrsBar.tsx`: thanh chấm & đổi mức FSRS `1–4`.
  - `WorkbenchSplitRightPane.tsx`: khung phải của Desktop Split View (PDF reader, Term Inspector, Inline Cloze Drawer).
  - `useWorkbenchKeyboard.ts`: phím tắt `1–4`, `H`, `C`, `Enter`, `Alt+S`, `Ctrl+\` an toàn bộ gõ tiếng Việt.
- **Lát cắt dự kiến cho `src/features/library/`:**
  - `PdfReaderToolbar.tsx`: điều hướng trang, zoom, lịch sử nhảy trang (`jump-back`), Undo/Redo, nút TOC/Search/Bookmark.
  - `PdfSearchBar.tsx`: hộp tìm kiếm `Ctrl+F` trong sách & điều hướng kết quả.
  - `PdfAnnotationSidebar.tsx`: danh sách highlight, ghi chú lề, term tags và bookmark.
  - `PdfQuickHighlightPill.tsx`: pill chọn màu highlight nhanh, nút tạo Cloze và hộp thoại xác nhận mở liên kết ngoài.
  - `usePdfReaderShortcuts.ts`: phím tắt PDF (`Ctrl+Z`/`Ctrl+Y`, `Ctrl+F`, zoom, điều hướng trang) an toàn IME.

### 6.5 Đóng gói Bản chạy Windows Hằng ngày (`Portable Packager`)

- Tạo script PowerShell 5.1 `scripts/package-windows-portable.ps1` hỗ trợ các tham số:
  - `-OutputDir` (mặc định `dist-portable\AnesthesiaStudyHub`)
  - `-ProjectRoot` (mặc định chính thư mục gốc repo `d:\Dev\anesthesia-study-hub-rs` để nối thẳng tới kho `data/` đang chứa full QBank + 6 sách; người dùng có thể chỉ định thư mục khác nếu muốn bản tự chứa độc lập)
  - `-Build` (tùy chọn biên dịch `npm run tauri -- build --no-bundle` trước khi đóng gói)
  - `-CreateDesktopShortcut` và `-CreateStartMenuShortcut` (tạo `.lnk` trỏ tới `ash-app.exe` kèm biểu tượng ứng dụng, tận dụng sẵn `win_single_instance` guard khi nhấp đúp nhiều lần).
- Hành vi xác minh của script:
  - Sao chép `target\release\ash-app.exe` và `target\release\pdfium.dll`; xác minh SHA-256 của `pdfium.dll` khớp `src-tauri\vendor\pdfium\win-x64\pdfium.dll`.
  - Ghi tệp `ash-project-root.txt` (UTF-8 không BOM) cạnh `ash-app.exe` chứa đường dẫn tuyệt đối `-ProjectRoot` (tận dụng trực tiếp `resolve_desktop_project_root_from` trong `src-tauri/src/lib.rs`, không dùng `%LOCALAPPDATA%`).
  - In tổng dung lượng, đường dẫn chạy và trạng thái có/không gắn OAuth `.env.local` (tuyệt đối không in giá trị secret).
- Thêm `/dist-portable/` (và `src-tauri/gen/android/keystore.properties` nếu chưa có) vào `.gitignore`.

### 6.6 Cổng Nghiệm thu Chặng 1 (`v1.0.x Hardening Gate`)

1. **Kiểm thử tự động & kiểm tĩnh:**
   - `cargo test --workspace` (bổ sung test: `persist_imported_book` gán `updated_ms = 0` và không enqueue outbox; `commit_book_upload` không nâng `updated_ms`; chuỗi 2 máy Win edit → sync → Android nhập PDF cùng `file_sha256` → sync 2 chiều không ghi đè metadata Win và áp dụng sạch sự kiện `Deferred`; hạn mức `MAX_REMOTE_BOOK_DOWNLOAD_BYTES` nhận `>= 650 MiB`; `sanitize_pdf_external_url` / Android bridge command).
   - `cargo clippy --workspace --all-targets -- -D warnings`.
   - `cargo test --release -p ash-core` & `-p ash-sync`.
   - `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` (bổ sung unit test cho `SafValidators.isAllowedExternalUrl` và kiểm chứng danh sách URI Multi-SAF).
   - `npx tsc --noEmit`, `npm test -- --run` (pass `100%` sau refactor + test Mobile UX / Multi-SAF), `npm run build` + `Assert-DistOfflineOnly`.
2. **Đóng gói & Xác minh nhị phân 2 nền tảng:**
   - Biên dịch lại Windows Release (`<= 22 MiB`) và Android Release APKs (`arm64-v8a <= 24 MiB`, `x86_64`) sau khi đồng bộ `.so` thật vào `jniLibs`.
   - Chạy `scripts/verify-slice4-release.ps1` xác nhận `ELF_16KB_PASS=True`, `MANIFEST_HARDENING_PASS=True`, `DIST_OFFLINE_PASS=True`, `0` quyền cấm Android.
   - Chạy `scripts/package-windows-portable.ps1` và kiểm thử mở độc lập từ thư mục Portable (đọc đúng `data/db/anesthesia.sqlite` + 6 sách, single-instance guard, RAM `< 100 MiB`).
3. **Kiểm chứng thực địa trên Android (AVD API 35 + thiết bị thật sau checkpoint OAuth):**
   - Cold start `< 900 ms`, `TOTAL PSS < 150,000 KB`, `0` crash.
   - Xác minh trực quan 4 màn hình Mobile UX mới, mở liên kết ngoài từ PDF qua `ACTION_VIEW` và nhập nhiều PDF một lượt qua SAF.
   - Sau checkpoint PO điền `.env.local` + gắn SHA-1 keystore: kiểm thử đồng bộ Google Drive 2 chiều Win ↔ Android + tải thành công cuốn PDF `649,27 MB` (hoặc nhập Multi-SAF + sync) và xác nhận giữ nguyên metadata, bookmark và highlight trên cả 2 máy.
4. **Lưu báo cáo nghiệm thu:** Ghi toàn bộ số đo thực tế vào `docs/benchmarks/v1.0.x-hardening-gate-report.md`.

---

## 7. Quyết định Kỹ thuật Đã Tự Chốt qua Rà soát `Builder-Check`

*(Lượt rà soát `builder-check` được thực hiện trực tiếp đối chiếu mã nguồn vì subagent đọc ngoài gặp giới hạn hạn mức `429`. Các quyết định kỹ thuật nhỏ dưới đây được ghi minh bạch để PO kiểm tra khi duyệt:)*

1. **Bỏ nâng `updated_ms` trong `commit_book_upload` (`crates/ash-sync/src/drive.rs`):** Chỉ cập nhật `drive_file_id` khi tải PDF lên Drive, tránh vô tình đánh dấu metadata chưa biên tập thành "mới hơn".
2. **Sao chép tuần tự trong Multi-PDF SAF trên Android:** Các tệp PDF trong lô `1,86 GB` được chép tuần tự trên `copyExecutor` thay vì song song để tránh nghẽn bộ nhớ/I/O và luôn hiển thị trạng thái bận rõ ràng trên UI.
3. **Cơ chế kích hoạt đồng bộ lại sự kiện `Deferred`:** Trong `SyncAndBackupPanel.tsx`, tải sách từ Drive xong sẽ tự chạy 1 lượt đồng bộ nhẹ (nếu đã đăng nhập & không `pausedAfterRestore`); còn sau Multi-SAF trong `LibraryView.tsx` sẽ hiện thanh gợi ý 1 chạm *"Đồng bộ ngay"* để không tự gọi mạng ngoài ý muốn khi đang dùng thư viện ngoại tuyến.
4. **Ký APK Release linh hoạt qua `keystore.properties` tùy chọn:** `build.gradle.kts` hỗ trợ nạp keystore phát hành cố định từ tệp gitignored `keystore.properties` nếu tồn tại, và tự fallback sang `debug` signing khi vắng mặt để không làm gãy quy trình build/CI sạch.
5. **Đích mặc định `-ProjectRoot` của bản Windows Portable:** Trỏ mặc định về `d:\Dev\anesthesia-study-hub-rs` để dùng ngay kho `data/` hiện có (full QBank + 6 sách), đồng thời cho phép ghi đè bằng tham số `-ProjectRoot` khi muốn tách bản độc lập.

---

## 8. Phần Trao quyền cho Kỹ sư Triển khai (`What's Left to the Builder`)

- Đặt tên cụ thể các props/interface nội bộ của sub-component và custom hook khi tách `WorkbenchView.tsx` và `PdfReaderPane.tsx`, miễn giữ nguyên public props, `data-testid`, `aria-label` và pass `100%` Vitest.
- Điều chỉnh chi tiết từng breakpoint CSS/padding cho Mobile UX miễn đạt vùng chạm `>= 48×48dp` và `scrollWidth <= clientWidth` ở `390px`.
- Cập nhật các test đơn vị/tích hợp cũ trong `ash-core` hoặc `ash-sync` nếu có test đang kiểm tra hành vi cũ "fresh import đặt `updated_ms = now_ms` và đẩy `book_metadata` outbox", thay bằng kịch bản mới đã thiết kế tại `§6.1`.
- Chọn cách tạo `.lnk` trong PowerShell (`WScript.Shell` COM object) và quyết định cập nhật phiên bản (`version` trong `tauri.conf.json` / `Cargo.toml`) lên `1.0.1` nếu phù hợp.
- Giữ nguyên tên `scripts/verify-slice4-release.ps1` hoặc bổ sung wrapper `scripts/verify-v1-release.ps1` gọi lại nó.
