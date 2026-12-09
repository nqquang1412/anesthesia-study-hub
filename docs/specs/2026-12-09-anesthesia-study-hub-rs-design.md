# Đặc tả Thiết kế Kiến trúc — Anesthesia Study Hub (Phiên bản Thuần Rust + Tauri v2)

> **Trạng thái:** **Đã phê duyệt bởi Product Owner (`2026-12-09`)** — Đã qua rà soát độc lập `builder-check`, chốt đủ quyết định PO, bổ sung lộ trình chức năng dự kiến hậu v1 (`§10`) và chuyển sang lập kế hoạch triển khai theo lát cắt (`docs/plans/`).
> **Repository mới (độc lập):** `d:\Dev\anesthesia-study-hub-rs` *(giữ nguyên `d:\Dev\anesthesia-study-hub` ở trạng thái đóng băng tham chiếu)*
> **Ngôn ngữ tài liệu (`PO-20`):** Tiếng Việt, giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh.

---

## 1. Tổng quan, Động lực & Quy mô Dự án (`Intent, Why & Sizing`)

### 1.1 Động lực xây dựng lại từ đầu (`Clean-Slate`)
Phiên bản Flutter trước (`d:\Dev\anesthesia-study-hub`) đã chứng minh đầy đủ giá trị nghiệp vụ qua 4 giai đoạn (QBank, Tutor/Exam, Learning Analytics, Medical Library PDF, FSRS-5 & Flashcards, Sync & Backup), nhưng bộc lộ ba giới hạn lớn khi vận hành cá nhân lâu dài trên cả Windows x64 và Android:
1. **Chi phí runtime và dung lượng phân phối:** Qua đo đạc thực tế trên bản build Release hiện có, gói Flutter chiếm **`101,6 MB`** APK 3-ABI (`~36,6 MB` riêng `arm64-v8a`, trong đó `libapp.so` + `libflutter.so` đã chiếm `23,75 MB` ~ `65%`) và **`50,6 MB`** trên Windows (`flutter_windows.dll` + `app.so` chiếm `34,14 MB` ~ `67,5%`).
2. **Nút thắt FFI/Isolate đa lớp:** Bản Flutter phải gánh thêm tiến trình con `resvg.exe` trên Windows, thư viện `ash_resvg_ffi` riêng cho Android, lớp CNG/JCA giải mã `.ashpdf`, và truyền dữ liệu qua cầu Isolate.
3. **Bố cục UX tách mảnh:** QBank, PDF Reader và Flashcards bị chia thành các màn hình riêng kiểu dashboard hành chính; bản Android mang cảm giác desktop thu nhỏ thay vì tối ưu thao tác một tay và cử chỉ chạm.

Phiên bản **Anesthesia Study Hub v2 (`anesthesia-study-hub-rs`)** đặt mục tiêu tận dụng hiệu năng gốc của **Rust** cho toàn bộ lõi dữ liệu, PDF, SVG, FSRS, lập chỉ mục và đồng bộ; đồng thời tái thiết kế toàn bộ giao diện theo mô hình **lai 4 trụ cột** trên nền **Tauri v2 + React 19 + TypeScript + Tailwind CSS v4** để đạt:
- **Dung lượng gọn nhẹ:** Mục tiêu APK tách kiến trúc `arm64-v8a` khoảng **`16–24 MB`** (đã bao gồm `libpdfium.so` `~6,4 MB`, nhẹ hơn `4–6×` so với `101,6 MB` hiện tại) và bản Windows khoảng **`14–20 MB`**.
- **Hiệu năng & bộ nhớ:** Khởi động nguội Windows **`150–400 ms`**, Android **`400–900 ms`**, RAM nhàn rỗi **`~40–70 MB`**, mở sách PDF `500+ MB` gần như tức thì (`< 5 ms` phân tích cấu trúc trang đầu qua `PDFium` truy cập tệp trực tiếp không qua giải mã block).
- **Trải nghiệm học liền mạch:** Vừa làm câu hỏi QBank vừa mở trang sách PDF tham chiếu ngay bên cạnh, tra cứu thuật ngữ cá nhân một chạm và vuốt thẻ Cloze mượt mà trên điện thoại.

### 1.2 Quy mô dự án (`Project Sizing`)
Đây là một **dự án quy mô lớn (`Project`)** tái xây dựng trọn vẹn 4 phân hệ nghiệp vụ trên kiến trúc clean-slate, được chia thành **5 lát cắt dọc (`Slice 0` → `Slice 4`)** để luôn kiểm chứng sớm rủi ro kỹ thuật trên thiết bị thật trước khi mở rộng tính năng.

---

## 2. Mục tiêu (`Goals`), Ngoài phạm vi (`Non-Goals`) & Điều tránh tuyệt đối (`Anti-Goals`)

### 2.1 Mục tiêu cốt lõi (`Goals`)
1. **Đủ 100% giá trị học tập của 4 giai đoạn:** QBank (nhập gói GMHS v1, lọc đa nguồn, ca lâm sàng tuần tự, SVG ngoại tuyến), Tutor & Exam Mode bền vững, Analytics & Mastery v1 + Ma trận năng lực theo chuyên khoa, Medical Library PDF (`500+ MB`, chọn chữ, bôi sáng, ghi chú, tìm kiếm), Unified FSRS-5 & Flashcards (Basic/Cloze + ảnh), Đồng bộ cá nhân (Google Drive + Local ZIP) và Sao lưu/Khôi phục cục bộ an toàn.
2. **Kiến trúc UX mới hoàn toàn ("4 Trụ cột Lai"):** Tách hẳn bố cục quản trị cũ, kết hợp Dashboard phân tích học tập, Bàn học chia đôi Desktop, Tra cứu thuật ngữ & manh mối lâm sàng kiểu AMBOSS, và UX cử chỉ trên Android.
3. **100% Offline-first:** Toàn bộ luồng học, đọc PDF, chấm FSRS, tạo/ôn Flashcard, tìm kiếm tiếng Việt và Sao lưu/Khôi phục vận hành trọn vẹn không cần Internet.
4. **Đơn giản hóa hợp lý cho máy cá nhân:** Bỏ mã hóa `.ashpdf`/Master KEK để đọc PDF trực tiếp tốc độ gốc; bỏ `approved_release_receipts.json` để nhập gói QBank trực tiếp; hợp nhất 1 CSDL SQLite duy nhất (`anesthesia.sqlite`).
5. **Gõ tiếng Việt tự nhiên (`Telex`/`VNI`):** Tương thích mượt mà với UniKey/EVKey trên Windows và Gboard/Laban Key trên Android ở mọi ô tìm kiếm, soạn Flashcard và ghi chú PDF.

### 2.2 Ngoài phạm vi (`Non-Goals`)
- Không hỗ trợ screen reader (`Windows Narrator`, `Android TalkBack`) — cắt giảm chi phí kiểm thử WCAG AT theo quyết định cá nhân của Product Owner.
- Không tương thích ngược nhị phân với định dạng cũ của bản Flutter (`Schema v5`, `ash_library.sqlite v2`, `.ashpdf v1`, `backup_v3`, `SyncDeltaEnvelope v1`).
- Không hỗ trợ đa người dùng, máy chủ đám mây tự dựng, cộng tác thời gian thực hay nhập/xuất Anki `.apkg` / CSV trong phạm vi đợt xây dựng này (có thể bổ sung sau qua schema sạch).
- Không dùng AI sinh tự động hay sửa chữa nội dung y khoa, không dùng nhận diện chữ OCR cho PDF scan thô.

### 2.3 Điều tránh tuyệt đối (`Anti-Goals`)
- **Không dùng `PDF.js` cho sách nặng:** Tránh tuyệt đối rủi ro phình JS heap và sập WebView OOM trên Android khi mở sách `500 MB`.
- **Không truyền ảnh trang PDF hay ảnh Flashcard bằng chuỗi Base64 qua IPC JSON:** Bắt buộc phát qua Custom URI Protocol bất đồng bộ của Tauri để tránh nghẽn luồng chính và nhân đôi RAM.
- **Không tự bịa kiến thức lâm sàng:** Popover tra cứu thuật ngữ và manh mối lâm sàng tuyệt đối không tự suy diễn nội dung y khoa ngoài dữ liệu nguồn đã nhập hoặc ghi chú/highlight của chính người dùng.
- **Không tái tạo bố cục Flutter cũ:** Không dùng sidebar 7 mục cố định kiểu hành chính hay thanh 5 tab cứng trên Android.

---

## 3. Ràng buộc Sản phẩm, Dữ liệu & An toàn Cá nhân (`Constraints`)

1. **Tính toàn vẹn nội dung lâm sàng (`Clinical & Source Integrity`):**
   - Nội dung câu hỏi, đáp án, giải thích, ca lâm sàng, hình SVG và tài liệu tham khảo nhập từ nguồn được lưu **bất biến (`immutable`)** theo từng `question_revision` và `clinical_case_revision`.
   - Mọi lượt làm bài (`answer_attempts`) ghim chặt vào `question_revision_id` tại thời điểm trả lời để không sai lệch lịch sử khi cập nhật ngân hàng câu hỏi.
   - **Quy tắc chống bịa đặt & kế thừa chuẩn `GMHS v1` cho tính năng kiểu AMBOSS:**
     - **Manh mối lâm sàng (`H` — High-Yield Key Clues):** Chỉ kích hoạt ở chế độ **Tutor** (bị khóa và lược bỏ hoàn toàn khỏi payload trả về UI ở chế độ **Exam**). Bôi sáng đúng các cụm từ `keyInfoPhrases` (1–5 cụm) đã có sẵn trong schema chuẩn `GMHS v1`; khi gói câu hỏi chưa có `keyInfoPhrases`, nút `H` tự ẩn sạch.
     - **Dải sinh hiệu lâm sàng (`Bedside Vitals`) & Ca lâm sàng tuần tự:** Chỉ hiển thị khi câu hỏi có `vitals.enabled == true`. Các chỉ số scalar (`rr`, `bp`, `temp`, `hr`, `spo2`, `etco2`) hiển thị trung thực theo nguồn **không tự suy đoán ngưỡng bệnh lý người lớn/nhi khoa**; chỉ đánh dấu cảnh báo trên các dòng `abgOrLabs` có `flag` do chính nguồn cung cấp. Ca lâm sàng tuần tự khóa không lộ câu/đáp án bước sau trước khi hoàn thành bước trước.
     - **Tra cứu thuật ngữ cá nhân (`Term Cross-Reference`):** Tự động lập chỉ mục từ từ khóa tuyển chọn trong highlight, ghi chú, Flashcard và bookmark của chính người dùng; khi bấm vào thuật ngữ được gạch chân trong đề bài, chỉ hiển thị nguyên văn trích đoạn/ghi chú/thẻ của chính người dùng kèm liên kết nhảy thẳng tới trang PDF tương ứng.
2. **Bảo mật & ranh giới lưu trữ cục bộ:**
   - **Windows Desktop x64:** Kho dữ liệu nằm tại `<designated-project-root>/data/` (loại trừ hoàn toàn khỏi Git qua `/data/` trong `.gitignore`; xác định bằng tham số `--ash-project-root` hoặc tệp cấu hình cạnh exe cho bản đóng gói cá nhân, tuyệt đối không dùng `%LOCALAPPDATA%` để chứa DB/sách; dùng `windows-rs` DPAPI `CryptProtectData` với `CRYPTPROTECT_UI_FORBIDDEN` để niêm phong `OAuth Client/Token` trong `data/secrets/`).
   - **Android:** Toàn bộ CSDL, sách PDF, ảnh Flashcard và token nằm trong kho nội bộ cô lập `<Context.filesDir>/ash_data/`. Cấu hình `android:allowBackup="false"`, `android:dataExtractionRules`, `android:fullBackupContent` để loại trừ hoàn toàn khỏi Android Auto Backup. Không xin quyền bộ nhớ ngoài diện rộng (`MANAGE_EXTERNAL_STORAGE`, `READ_MEDIA_*`); mọi thao tác chọn/xuất tệp đi qua Android SAF (`ACTION_OPEN_DOCUMENT` / `ACTION_CREATE_DOCUMENT`); chụp/chọn ảnh thẻ đi qua `Photo Picker` / `MediaStore` + `FileProvider` (`0` quyền Camera/Storage trong Manifest). Token OAuth niêm phong qua `AndroidKeyStore` AES-256-GCM.
   - **Sách PDF thuần (`Plain Managed PDF`):** Theo quyết định tối giản của PO, sách PDF lưu trực tiếp dưới `library/books/<book_uuid>.pdf` (không mã hóa `.ashpdf`), giúp mở tức thì và sao chép dễ dàng khi cần; vẫn loại trừ toàn bộ thư mục sách khỏi Git và khỏi bản sao lưu tự động hằng ngày để giữ tệp backup gọn nhẹ.
3. **Chuẩn build & công cụ sẵn có trên máy phát triển:**
   - Đã xác minh môi trường hiện tại: `rustc 1.100.1`, `cargo 1.100.1`, đủ 4 target (`x86_64-pc-windows-msvc`, `aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`), `Node v24.22.1`, `npm 11.19.1`, `JDK 25`, `Android SDK 36.0.0`, `NDK 28.2.13676358`.
   - `Android APK` bắt buộc bật `extractNativeLibs="false"` và kiểm tra căn chỉnh trang bộ nhớ **`16 KiB` (`0x4000` ELF `LOAD`)** qua NDK `llvm-readelf -l` trên mọi thư viện `.so` (`libash_app.so`, `libpdfium.so`).
   - Toàn bộ font (`Inter v4.1`, `JetBrains Mono`, `Arimo` cho SVG) và icon (`Lucide`) đóng gói offline `100%` trong bundle, không gọi Google Fonts hay CDN ngoài.

---

## 4. Các Phương án Kiến trúc đã Cân nhắc & Quyết định Chọn (`Approaches`)

| Thành phần | Phương án đã chọn | Phương án thay thế đã loại & Lý do | Tham chiếu thực tế |
|---|---|---|---|
| **Khung ứng dụng & UI đa nền tảng** | **Tauri v2 + React 19 + TypeScript + Tailwind CSS v4** | **Loại `Slint` / `Makepad` / `Iced`:** `Iced` không hỗ trợ Android chính thức; `Slint` và `Makepad` buộc tự dựng bộ chọn chữ PDF trên GPU canvas, bảng phân tích, Cloze rich-text và tiềm ẩn lỗi vặt với bàn phím ảo Gboard. **Loại `Rust Core + GPUI (Win) + Jetpack Compose (Android)`:** Tuy nhẹ hơn ~20 MB RAM nhưng đòi hỏi viết và duy trì 2 codebase UI hoàn toàn khác nhau. **Loại `Dioxus 0.7`:** Hệ mobile plugin, custom protocol và `Back`/keyboard lifecycle trên Android còn non hơn Tauri v2 (`8,4/10` thực dụng tổng thể, 1 codebase UI duy nhất, hệ sinh thái React 19 mạnh nhất cho Split Workbench, PDF text-layer và ma trận phân tích). | `Spacedrive` (Rust core + Tauri), `Tauri v2 Mobile` |
| **Động cơ đọc & dựng PDF (`500+ MB`)** | **`pdfium-render` (Rust FFI tới `PDFium` C++ off-heap)** | **Loại `PDF.js` trong WebView:** Ngốn JS heap, giật GC và dễ chết OOM trên Android WebView khi mở sách y khoa `500 MB`. **Loại `hayro` (thuần Rust):** Ở thời điểm 2026 chưa hỗ trợ đầy đủ chọn chữ/tọa độ ký tự tương tác và các edge case font/scan phức tạp như PDFium. `PDFium` chỉ tốn `~6,4 MB` (`arm64-v8a`) / `~7,2 MB` (Windows), quản lý bitmap ngoài heap và cung cấp chính xác bounding box từng ký tự. | Chrome PDF viewer, `pdfrx`, `Sioyek` |
| **Động cơ SVG ngoại tuyến** | **Crate `resvg` nhúng trực tiếp trong Rust (`ash-core`)** | **Loại gọi tiến trình con `resvg.exe` như bản Flutter:** Tốn chi phí khởi tạo tiến trình + Win32 Job Object. Nhúng thẳng `resvg` + font `Arimo` tĩnh vào Rust chạy trong bộ nhớ chỉ mất vài mili-giây trên cả Windows và Android. | Chính `ash_resvg_ffi` của repo cũ, nay hợp nhất hẳn vào lõi |
| **Lưu trữ quan hệ & Tìm kiếm** | **1 CSDL duy nhất `anesthesia.sqlite` qua `rusqlite` (`bundled` + `FTS5`)** | **Loại tách 2 DB QBank & Library như Flutter:** Không cần giao thức đồng bộ hóa restore/reconcile giữa 2 file SQLite hay KEK reconciliation; cho phép JOIN trực tiếp `QBank ↔ Library ↔ Flashcards` trong một transaction ACID duy nhất. | `Anki` (`rslib` + SQLite), `Obsidian` local index |

---

## 5. Kiến trúc Hệ thống & Rust Workspace (`d:\Dev\anesthesia-study-hub-rs`)

### 5.1 Cấu trúc thư mục & Cargo Workspace
Tách biệt hoàn toàn nghiệp vụ thuần Rust (không phụ thuộc Tauri) khỏi vỏ Tauri/WebView để dễ viết unit/integration test tốc độ cao bằng `cargo test`:

```text
d:\Dev\anesthesia-study-hub-rs\
├── Cargo.toml                         # Cargo Workspace root
├── package.json                       # React 19, TypeScript, Tailwind CSS v4, Vite, lucide-react
├── crates/
│   ├── ash-core/                      # Nghiệp vụ thuần Rust (0 phụ thuộc Tauri/WebView):
│   │   ├── src/db/                    # SQLite schema v1 (STRICT), migrator, integrity verifier, FTS5
│   │   ├── src/qbank/                 # GMHS v1 ZIP importer, immutable revisions, Tutor/Exam engine
│   │   ├── src/analytics/             # Mastery Policy v1, Exam/Tutor aggregations, Module/Specialty Matrix
│   │   ├── src/srs/                   # Thuần Rust FSRS-5 (19 weights), QuestionFocusStopwatch, RatingAdvisor
│   │   ├── src/flashcards/            # Cloze parser, image header/magic validator (<=5 MiB), media store
│   │   ├── src/library/               # PDFium tile + char-bbox engine, highlights/bookmarks/notes CRUD
│   │   ├── src/knowledge/             # Chỉ mục thuật ngữ cá nhân aho-corasick (Term Cross-Ref) & Key Clues
│   │   ├── src/svg/                   # resvg in-process renderer + Arimo font resolver + strict XML guard
│   │   └── src/backup/                # Streaming Backup/Restore ZIP + integrity_check + safety rollback
│   ├── ash-storage/                   # Ranh giới kho dữ liệu Win32/POSIX, DPAPI sealer, path/symlink guards
│   └── ash-sync/                      # 2-Layer Sync (SyncEngine + GoogleDrive thư mục thật + LocalZipTransport)
├── src-tauri/                         # Tauri v2 Host + Custom URI Protocols + Commands + Android Kotlin Plugins
│   ├── src/
│   │   ├── commands/                  # Typed Tauri IPC commands (tách nhóm qbank, study, pdf, srs, sync, backup)
│   │   ├── protocols/                 # ashpdf:// (PDF tiles) & ashmedia:// (QBank SVG, Flashcard images)
│   │   └── platform/                  # Win32 DPAPI/WIC/OpenSave + cầu JNI tới Kotlin plugins trên Android
│   └── gen/android/app/src/main/kotlin/.../
│       ├── AshSafStoragePlugin.kt     # Android SAF Open/Create document & local-target check
│       ├── AshKeySealerPlugin.kt      # AndroidKeyStore AES-256-GCM cho OAuth tokens
│       ├── AshGoogleAuthPlugin.kt     # Google Play Services Identity OAuth (drive.file + optional drive.readonly)
│       └── AshMediaCapturePlugin.kt   # Photo Picker + Camera FileProvider (0 quyền Manifest)
└── src/                               # React 19 + TypeScript + Tailwind v4 Frontend
    ├── app/                           # Shell lai 4 trụ cột, Command Palette Ctrl+K, Keyboard Manager (IME-safe)
    ├── design-system/                 # Tokens (Obsidian Dark / Ivory Light), Inter v4.1, Lucide, Chart SVG
    └── features/                      # dashboard, workbench (split QBank+PDF), clinical-desk, reader, flashcards, sync-settings
```

### 5.2 Thiết kế Luồng PDFium & Custom URI Protocol (`ashpdf://` & `ashmedia://`)
Để đảm bảo mở sách `500+ MB` mượt trên cả `WebView2` (Windows) và `Android WebView`:
1. **Truy cập tệp trực tiếp ngoài heap:** `ash-core::library::PdfEngine` quản lý một pool tối đa `2` tài liệu `PDFium` đang mở đồng thời qua `pdfium-render` (`Pdfium::bind_to_library`), chỉ đọc trang được yêu cầu từ ổ đĩa mà không nạp toàn tệp vào RAM.
2. **Phân lớp Tile Bitmap + Lớp chữ trong suốt (`Transparent Text Layer`):**
   - Frontend gửi yêu cầu vẽ trang qua URL bất đồng bộ `ashpdf://localhost/render/{book_id}/{page_index}?scale={dpr_scale}` (trên Windows/Android WebView cần cấu hình `use_https_scheme` thống nhất và khai báo rõ trong `tauri.conf.json` `security.csp`: `img-src 'self' asset: http://ashpdf.localhost https://ashpdf.localhost http://ashmedia.localhost https://ashmedia.localhost blob:`).
   - Backend cô lập mọi lời gọi `PDFium` (`!Send`) trên một luồng OS chuyên biệt (`ash-pdfium-worker`) giao tiếp qua kênh bất đồng bộ để tránh tranh chấp bộ nhớ C++, sau đó chuyển buffer RGBA sang pool `tokio::task::spawn_blocking`/`rayon` để mã hóa **PNG/WebP nhanh** (hoặc chia tile khi zoom `>= 150%`), gắn `Content-Type`, `Content-Length`, `Cache-Control: private, max-age=300` và lưu trong LRU cache giới hạn cứng **`<= 96 MiB` RAM** (tự giải phóng khi chuyển trang xa hoặc đóng sách).
   - Song song đó, command IPC `get_pdf_page_text_layout(book_id, page_index)` trả về mảng ký tự/từ kèm tọa độ chuẩn hóa `[0.0..1.0]` (`x, y, w, h`) được cache nhẹ. React vẽ một lớp chữ HTML trong suốt (`user-select: text`) đè khít lên ảnh trang PDF → người dùng bôi đen chọn chữ, sao chép, tìm kiếm `Ctrl+F` và tô highlight chính xác tuyệt đối mà không phụ thuộc PDF.js.
3. **Bôi sáng nhiều hình chữ nhật (`Normalized Rects`):** Khi người dùng kéo bôi chọn chữ trên PDF, tọa độ chuẩn hóa từng dòng (`rects_json`) được lưu kèm `quoted_text` và `page_index` vào SQLite trong `< 2 ms`, kích hoạt ngay cập nhật chỉ mục thuật ngữ cá nhân và cho phép bấm tạo thẻ Cloze tại chỗ.

### 5.3 Chỉ mục Thuật ngữ Cá nhân (`aho-corasick`) & Ánh xạ Trích dẫn PDF
- `[Đề xuất kỹ thuật]` **Nguồn từ khóa tuyển chọn cho `aho-corasick` (tránh nhiễu):** Chỉ nạp từ các nguồn có chủ đích: (1) `term_tags_json` trên `library_highlights` (hộp thoại highlight gợi ý sẵn các cụm danh từ/thuật ngữ để chọn 1 chạm hoặc tự gõ tag), (2) phần đáp án `{{cN::answer}}` độ dài `>= 3` ký tự của Flashcard Cloze, (3) mặt trước Flashcard Basic `<= 60` ký tự, và (4) tiêu đề `library_bookmarks` cá nhân `>= 4` ký tự (loại bỏ các nhãn chung chung như `Chapter/Chương/Part/Mục/Index`). Rust xây dựng bất đồng bộ Aho-Corasick automaton (không phân biệt hoa/thường, khớp ranh giới từ Unicode tiếng Việt + Anh), quét đề bài + giải thích trong **`< 1 ms`** và trả về `matched_term_spans` mà không sửa văn bản gốc trong DB.
- `[Đề xuất kỹ thuật]` **Liên kết trích dẫn QBank (`referenceSource`) → Trang sách PDF cục bộ:** Vì `GMHS v1` lưu `referenceSource` dạng chuỗi tự do (ví dụ `"Miller's Anesthesia, 9th ed., Ch. 35"`), bảng `library_books` lưu thêm `citation_aliases_json` và `page_label_offset`. Khi người dùng bấm vào trích dẫn, bộ khớp tên sách/alias định vị tệp PDF tương ứng và ánh xạ số trang in sang `page_index` thực qua `FPDF_GetPageLabel` của PDFium (kèm nút chỉnh nhanh độ lệch trang đầu sách đánh số La Mã khi cần).

---

## 6. Kiến trúc UI/UX Lai 4 Trụ cột & Hệ thống Thiết kế

Giao diện được xây dựng đúng theo **4 trụ cột phối hợp** đã được Product Owner duyệt từ buổi UX Architecture Studio v2:

### 6.1 Trụ cột 1 — Dashboard Phân tích Học tập Tổng quát (`/dashboard`)
- **Mục tiêu:** Cung cấp góc nhìn trung thực về tiến độ và lỗ hổng kiến thức mà không biến thành dashboard hành chính nặng nề:
  1. **Hàng đợi ôn tập FSRS hôm nay (trung tâm phía trên):** Hiển thị tách rõ 2 nút hành động: **`Ôn N câu MCQ đến hạn`** (mở thẳng Bàn học/Desk) và **`Ôn M thẻ Flashcard đến hạn`** (mở luồng ôn Cloze/Swipe), kèm thẻ nối lại phiên Tutor/Exam đang tạm dừng và thẻ **Sách đang đọc gần nhất** (bấm vào nhảy thẳng tới đúng trang đang đọc).
  2. **Chỉ số cốt lõi chuẩn xác:** Tách biệt **Độ chính xác Tutor** (theo câu đã chấm) và **Điểm Exam** (tính cả câu bỏ trống = 0), luôn kèm phân số `tử số / mẫu số` tường minh (`0 / 0` hiển thị `'—'`, không dùng số giả lập).
  3. **Biểu đồ xu hướng 30 ngày & Heatmap 12/26 tuần:** Vẽ bằng SVG mảnh nhẹ dùng dữ liệu thật trong 1 giao dịch đọc SQLite nhất quán.
  4. **Thanh phân bố Mastery 4 trạng thái (`PO-08`):** *Thành thạo* (`2 lần đúng gần nhất liên tiếp trên bản hiện hành`), *Đang học*, *Cần ôn lại*, *Chưa học*.
  5. **Ma trận năng lực theo Module / Chuyên khoa (`[Đề xuất kỹ thuật]`):** Sinh động trực tiếp từ `qbank_modules` đã nhập (giữ nguyên phân loại nguồn GMHS thay vì cố định 8 chuyên khoa cứng), hiển thị thanh nắm vững và số câu đến hạn từng module; bấm vào ô bất kỳ để mở thẳng phiên ôn đúng module đó.
  6. **Dự báo tải ôn tập FSRS 7 ngày tới:** Biểu đồ cột nhẹ giúp bác sĩ chủ động điều tiết số câu mới mỗi ngày.

### 6.2 Trụ cột 2 — Bàn học Chia đôi Desktop (`Split Study Workbench`, từ Concept 1)
- **Khung điều hướng tối giản:** Thanh icon dọc mảnh **`48px`** bên trái (Dashboard, Bàn học/QBank, Phòng thi, Thư viện PDF, Flashcards, Cài đặt) + **Tab làm việc trên đỉnh** kiểu trình duyệt (mở đồng thời *Tổng quan*, *QBank · Phiên hiện tại*, *Miller's tr. 1142*, *Cloze*) + **Command Palette `Ctrl+K`** nhảy tức thì tới mọi câu hỏi, tên sách, chương PDF hoặc lệnh.
- **Chia đôi 50/50 trực tiếp (`Split View`):** Cho phép đặt **QBank Tutor** (hoặc **Flashcard Review**) cạnh **trang sách PDFium gốc** ngay trong cùng một khung nhìn, có nút **Đổi bên Trái/Phải (`Alt+S`)** và **Bật/Tắt chia đôi (`Ctrl+\`)**.
- **Tạo Cloze tại chỗ:** Khi bấm vào đoạn highlight trên khung PDF bên cạnh, ô soạn nhanh **Cloze `{{c1::...}}`** hiện ngay dưới đoạn văn bản (nạp sẵn `quoted_text`, `book_id`, `page_index`), lưu thẳng vào bộ thẻ chỉ với 1 lần bấm mà không mất mạch câu hỏi đang làm.

### 6.3 Trụ cột 3 — Bàn lâm sàng & Tra cứu Thuật ngữ kiểu AMBOSS (từ Concept 3)
- **Dải sinh hiệu lâm sàng (`Bedside Vitals`) & Thanh lệnh đáy (`Superhuman Dock`):** Sinh hiệu (`HR`, `BP`, `SpO2`, `EtCO2`, `T°`, `pH/ABG`) trình bày gọn bằng font monospace thẳng hàng; thanh dock đáy nhắc phím tắt thực dụng (`1–4` Chọn · `H` Manh mối · `C` Tạo thẻ · `Enter` Nộp · `Ctrl+\` Chia đôi PDF).
- **Chế độ Gợi ý Manh mối (`H` — Tutor Only):** Bật/tắt tô sáng mềm bằng màu Clinical Amber lên các cụm từ khóa chẩn đoán/thông số lệch chuẩn ngay trong thân đề; **tuyệt đối tắt và chặn ở Exam Mode**.
- **Tra cứu Thuật ngữ Cá nhân (`Term Cross-Reference`):** Bấm vào các thuật ngữ y khoa được gạch chân chấm mảnh trong đề bài hoặc giải thích:
  - Trên **Desktop**: Mở ngay **Thẻ tri thức ngữ cảnh** ở cột Inspector bên phải (hiển thị trích đoạn highlight + ghi chú của chính bạn từ sách PDF, thẻ Flashcard liên quan và nút *"Mở trang PDF bên cạnh"* hoặc *"Tạo Flashcard từ mục này"*).
  - Trên **Android Mobile**: Bật **Bottom Popover Card** gọn ngay tầm ngón cái.

### 6.4 Trụ cột 4 — Trải nghiệm Cử chỉ Android Mobile (`390px–600dp`, từ Concept 1 + Concept 2)
- **Không dùng thanh 5 tab cố định gò bó:** Dùng **viên thuốc điều hướng nổi ở đáy (`Floating Thumb Pill`)** cho các màn chính (`Tổng quan` · `Học` · `Thư viện` · `Thẻ`) với vùng chạm `>= 48×48dp` và tự ẩn hoàn toàn khi vào phiên đọc PDF hay làm bài thi tập trung.
- **Bottom Evidence Sheet (72% chiều cao):** Trong QBank Mobile, bấm vào trích dẫn sách (ví dụ `Miller's tr. 1142`) sẽ kéo tấm bảng sách PDF mượt từ dưới lên để xem nguyên trang sách + highlight ngay phía trên câu hỏi rồi vuốt đóng lại để làm tiếp.
- **Chồng thẻ Cloze vuốt 4 hướng (`Swipeable Stack`):** Chạm thẻ để lật đáp án Cloze, hỗ trợ **vuốt cử chỉ thực** kèm hoạt ảnh nghiêng thẻ (`← Lại`, `→ Tốt`, `↑ Dễ`, `↓ Khó`) và vẫn giữ 4 nút bấm rõ bên dưới cho người dùng thao tác một tay hoặc khi nằm.

### 6.5 Hệ thống Thị giác & Quy tắc Phím tắt An toàn Tiếng Việt
- **Hai cực Sáng/Tối phối hợp tự nhiên:**
  - **Chế độ Tối mặc định (`Matte Obsidian`):** Nền `#0C0E12`, bề mặt `#13161C` / `#1A1E26`, chữ `#F1F5F9` / `#A6B4C4`, viền hairline `rgba(226,232,240,0.08)`, nhấn **Surgical Teal `#14B8A6`**.
  - **Chế độ Sáng (`Warm Archival Ivory`):** Nền giấy ngà `#FAF7F2`, bề mặt `#FFFDF9` / `#F2EDE3`, chữ `#1F1C17` / `#51493D`, nhấn **Surgical Teal `#0D9488`** — tối ưu đọc sách y khoa ban ngày không chói mắt. Hỗ trợ thêm tùy chọn font `Serif` (`Georgia`) ngay trong cột đọc PDF/QBank.
  - **Màu ngữ nghĩa nhất quán:** Clinical Emerald (`#34D399`/`#047857`) cho đúng & thành thạo; Medical Cobalt (`#60A5FA`/`#1D4ED8`) cho thuật ngữ tra cứu; Clinical Amber (`#FBBF24`/`#B45309`) cho highlight, gắn cờ & manh mối; Đỏ san hô (`#F87171`/`#B91C1C`) cho sai/xóa.
- **Kỷ luật giao diện:** Lưới `4px`, trọng lượng chữ chỉ `400`/`500`/`600`, `font-variant-numeric: tabular-nums` cho mọi con số, zero emoji/neon glow/gradient text/exclamation marks.
- **Bảo vệ bộ gõ tiếng Việt (`Telex`/`VNI`):** Mọi phím tắt đơn (`1–4`, `H`, `C`, `Space`, `Enter`) tự động nhường quyền hoàn toàn khi `document.activeElement` là `INPUT`/`TEXTAREA`/`contentEditable` hoặc `KeyboardEvent.isComposing === true` / đang trong chu kỳ `compositionstart` → `compositionend`.

---

## 7. Mô hình Dữ liệu Clean-Slate (`anesthesia.sqlite` v1), Nhập liệu, Sync & Backup

### 7.1 Thiết kế 1 CSDL SQLite Thống nhất (`anesthesia.sqlite`, `STRICT`, `WAL`, `PRAGMA foreign_keys = ON`)
Áp dụng `user_version` và migrator nguyên tử trong `ash-core::db` (lưu ảnh chụp an toàn trước mọi bước nâng cấp schema):

1. **Nhóm A — QBank & Phiên bản Bất biến:** `qbank_sources`, `qbank_releases`, `qbank_modules`, `qbank_lessons`, `questions` (`UNIQUE(source_id, external_id)`), `question_revisions` (chuỗi `predecessor_id`, `vitals_json`, `key_info_phrases_json`, `attending_tip`, `reference_source`, bất biến via trigger), `question_heads` (`active_revision_id`), `answer_options` (`(revision_id, ordinal)`), `clinical_cases`, `clinical_case_revisions`, `clinical_case_members`, `media_assets` (`sha256` PK cho SVG), `import_runs`.
2. **Nhóm B — Phiên học & Kết quả (`Tutor` + `Exam`):** `study_sessions` (`mode IN ('tutor','exam')`, `status IN ('in_progress','paused','submitted','abandoned')` — **chỉ `Tutor` cho phép `paused`**, còn **`Exam` chạy chặt theo mốc `deadline_epoch_ms` UTC** không đóng băng đồng hồ khi tắt app và tự động chấm khi quá hạn, `last_observed_epoch_ms`), `study_session_items` (ghim `question_revision_id`, `draft_option_ordinal`, `is_flagged`), `answer_attempts` (bảng append-only gắn `question_revision_id`, `active_focus_ms`, `is_unanswered`).
3. **Nhóm C — Thư viện PDF Thuần & Ghi chú:** `library_books` (`id`, `title`, `authors`, `citation_aliases_json`, `page_label_offset`, `file_rel_path`, `file_sha256`, `page_count`, `drive_file_id`, `last_opened_ms`), `reading_positions` (`book_id` PK, `page_index`, `scroll_offset_permille`, `zoom_permille`, `updated_ms`), `library_bookmarks`, `library_highlights` (`book_id`, `page_index`, `rects_json`, `color_key`, `quoted_text`, `note_text`, `term_tags_json`, `updated_ms`, `deleted_at_ms`).
4. **Nhóm D — Unified FSRS-5 & Flashcards:**
   - **Quy tắc chấm QBank → FSRS-5:** `QuestionFocusStopwatch` đo thời gian tập trung (trần `300.000 ms`) kết hợp `RatingAdvisor` (đúng/sai, bỏ trống, gắn cờ, độ dài đề, chặn `Easy` nhầm `< 1.500 ms`) để **tự chọn sẵn mức gợi ý** khi bấm `Submit` ở **Tutor** (hiển thị thanh `1–4` `Lại/Khó/Tốt/Dễ` để đổi nhanh 1 chạm); ở **Exam** ẩn hoàn toàn chỉ báo SRS khi thi, tự chấm hàng loạt lúc nộp và cho chỉnh 1 chạm ở màn Xem lại.
   - `[Đề xuất kỹ thuật]` **Số lượng thẻ Cloze:** Giữ quy tắc `1 Flashcard = 1 thẻ SRS` (`card_id` = `fc:<uuid>`, che/hiện các chỗ trống `{{cN::...}}` trong cùng một câu như Stage 4 cũ và bản mockup đã duyệt).
   - Bảng dữ liệu: `srs_cards` (`card_id` PK dạng `qbank:<source>:<ext_id>` hoặc `fc:<uuid>`, `state`, `stability`, `difficulty`, `reps`, `lapses`, `due_epoch_ms`, `pinned_revision_id`, `is_suspended`), `srs_review_logs` (append-only, `idempotency_key`, `supersedes_log_id`, pre/post `stability`/`difficulty`, `rating`, `elapsed_days`, `scheduled_days`, `review_epoch_ms`), `flashcard_decks`, `flashcards` (`deck_id`, `card_type` `'basic'|'cloze'`, `front`, `back`, `cloze_template`, `extra_note`, `image_refs_json`, `source_kind` `'manual'|'qbank'|'library_highlight'`, `source_ref_json`, `updated_ms`, `deleted_at_ms`), `flashcard_media_blobs` (`sha256` PK, `mime_type`, `byte_length <= 5 MiB`).
5. **Nhóm E — Tìm kiếm & Đồng bộ:** `search_fts` (bảng ảo **`FTS5`** lập chỉ mục cả bản UTF-8 NFC có dấu và bản chuẩn hóa bỏ dấu tiếng Việt cho câu hỏi, ghi chú sách và flashcard), `sync_device_state`, `sync_outbox` (transactional outbox), `sync_applied_events` (chống trùng lặp theo `event_id` deterministic UUIDv5), `sync_tombstones` (lưu dấu xóa 180 ngày tránh hồi sinh bản cũ khi sync lệch giờ).

### 7.2 Nhập gói QBank GMHS v1, Đồng bộ & Sao lưu
- **Nhập gói QBank trực tiếp (bỏ `approved_release_receipts.json`):** Rust đọc file `.zip` ngoại tuyến qua crate `zip` với đầy đủ chốt chống Zip-Slip, decompression bomb, giới hạn byte và kiểm tra XML SVG tuyến tính trước khi xuất bản trong 1 transaction duy nhất. Nếu phát hiện `active_revision_id` của câu hỏi đã tồn tại trong `srs_cards` bị thay đổi, hệ thống tự động đặt `due_epoch_ms = now` và cập nhật `pinned_revision_id`.
- **Đồng bộ 2 lớp gọn nhẹ (`ash-sync`):**
  - **Vận chuyển:** Google Drive cá nhân với trải nghiệm **1 nút "Đăng nhập Google"** (cấu hình OAuth Client ID cho Windows PKCE và Android được tạo 1 lần ~5 phút ở chế độ Testing cho Gmail cá nhân theo hướng dẫn trong `Slice 4`, nhúng sẵn lúc build từ tệp `.env.local` bị `.gitignore` loại trừ để người dùng không bao giờ phải nhập key trong app; phạm vi `drive.file` + tùy chọn `drive.readonly` để liên kết **1 thư mục thật `AnesthesiaStudyHub/`** trên Drive chứa `sync/envelopes/`, `sync/blobs/` và tùy chọn `books/` tải sách PDF), kết hợp fallback ngoại tuyến `ash_sync_v1.zip`. Token truy cập vẫn được niêm phong cục bộ qua Windows DPAPI / Android Keystore (`data/secrets/` loại trừ khỏi Git và mọi Backup ZIP).
  - **Quy tắc gộp xung đột đa thiết bị (`Sync Conflict Semantics`):**
    1. **Lịch sử FSRS:** Gộp toàn bộ `srs_review_logs` theo thứ tự thời gian (`review_epoch_ms`, xử lý `supersedes_log_id` cho thao tác Undo/đổi mức) và phát lại tất định qua `FsrsEngine.replay` để tái tính trạng thái `srs_cards` không mất lượt ôn ngoại tuyến.
    2. **Phiên học QBank:** Chỉ đồng bộ các phiên đã chốt (`submitted` / `abandoned` + `answer_attempts`); không đồng bộ bản nháp hoặc đồng hồ phiên đang làm dở giữa 2 máy.
    3. **Highlight, Ghi chú & Flashcards:** Áp dụng Last-Write-Wins theo `updated_ms` kèm `sync_tombstones` lưu 180 ngày (`deleted_at_ms >= updated_ms` thì xóa thắng; chỉnh sửa mới hơn `deleted_at_ms` thì giữ bản sửa).
  - **An toàn dữ liệu đồng bộ:** Tuyệt đối không đồng bộ tệp `.sqlite`, `-wal`/`-shm`, khóa bí mật/token hay đường dẫn OS; hỗ trợ đồng bộ đầy đủ `quoted_text`, trích đoạn QBank và ảnh Flashcard trên kho Drive cá nhân của chính bạn.
- **Sao lưu & Khôi phục cục bộ (`ash_backup_v1.zip`):**
  - Tự động sao lưu mỗi ngày khi đang mở app (giữ 7 bản đã kiểm chứng `PRAGMA integrity_check` + `foreign_key_check`), đóng gói `anesthesia.sqlite` (chụp qua SQLite Online Backup API ở chế độ `DELETE`), ảnh Flashcard và SVG QBank.
  - Mặc định **không đóng gói các tệp `.pdf` hàng trăm MB** vào bản backup tự động hằng ngày để sao lưu diễn ra trong `< 1 giây`, nhưng cho phép tick chọn **"Bao gồm cả sách PDF"** khi người dùng xuất Backup thủ công để chuyển máy.

### 7.3 Các Quyết định Đã Chốt sau Builder Check
1. **Khởi tạo sạch 100% (không viết công cụ di trú từ Flutter):** Nhập mới trực tiếp từ tệp PDF thô và gói `GMHS v1` gốc; không xây công cụ đọc/giải mã `.ashpdf` hay `Schema v5` từ bản Flutter cũ (`d:\Dev\anesthesia-study-hub\data/` giữ nguyên tách biệt).
2. **Đồng bộ Google Drive 1 nút + Thư mục thật (`AnesthesiaStudyHub/`):** Nhúng cấu hình OAuth cá nhân lúc build từ `.env.local` (Git-ignored); trong app không hiện ô nhập Client ID/key; người dùng chỉ bấm **"Đăng nhập Google"** và chọn/tạo 1 thư mục thật trên Drive (`AnesthesiaStudyHub/`) cho cả đồng bộ delta/ảnh lẫn tải sách PDF tùy chọn, kèm gói fallback ngoại tuyến `ash_sync_v1.zip`.

---

## 8. Lộ trình 5 Lát cắt Dọc (`Slice 0` → `Slice 4`) & Tiêu chí Nghiệm thu

| Chặng | Tên lát cắt dọc | Phạm vi triển khai | Tiêu chí kiểm chứng bắt buộc (`Gate`) |
|---|---|---|---|
| **Slice 0** | **Nền tảng Tauri v2 + Spike Kiểm chứng Rủi ro 2 Nền tảng** | Dựng Cargo workspace (`ash-core`, `ash-storage`, `src-tauri`) + React 19 + Tailwind v4; tích hợp `PDFium` + custom protocol `ashpdf://`; vỏ Android Kotlin tối thiểu (`SAF`, `Keystore`, `16 KiB`). | Mở thử PDF `~500 MB` trên Windows & Android AVD (`TTFR < 50 ms`, RAM đỉnh `< 150 MB`, chọn chữ chính xác); test gõ `Telex` bằng `UniKey` & `Gboard`; đo kích thước thực tế APK `arm64-v8a` (`<= 24 MB`) và Windows (`<= 22 MB`). **Chốt đạt Slice 0 mới đi tiếp.** |
| **Slice 1** | **Lưu trữ, SQLite Schema v1, Nhập GMHS & `resvg` nội tuyến** | Hoàn thiện `anesthesia.sqlite` + `FTS5` tìm kiếm tiếng Việt có/không dấu; trình nhập GMHS v1 `.zip`; `resvg` + `Arimo` chạy trong Rust; DPAPI/Keystore sealing; Backup/Restore cơ bản. | `cargo test` toàn bộ các chốt bất biến DB, rollback, nhập gói QBank thật/tổng hợp và kiểm tra `resvg` trên Windows + Android. |
| **Slice 2** | **Thư viện PDF Thuần, Highlight & Chỉ mục Thuật ngữ Cá nhân** | Đọc PDFium mượt (tile + text-layer chọn chữ), highlight nhiều màu + ghi chú lề, tìm kiếm `Ctrl+F` trong sách, Mobile 72% Bottom Evidence Sheet, bộ lập chỉ mục `aho-corasick`. | Mở sách y khoa thật đa trang trên Windows & Android không giật/OOM; tạo highlight và tìm lại được ngay qua `aho-corasick`. |
| **Slice 3** | **Bàn học Chia đôi, Clinical Desk & Unified FSRS-5 + Flashcards** | Tutor/Exam bền vững (UTC timeout, tách biệt Exam), Split View 50/50 + tạo Cloze tại chỗ trên PDF, AMBOSS Term Popover + manh mối `H`, Android Swipeable Cloze Stack + chèn ảnh `<= 5 MiB`. | Đạt trải nghiệm 4 trụ cột trên cả 2 kích thước màn hình; kiểm thử đơn vị FSRS-5 tất định và an toàn IME với mọi phím tắt `1–4`, `H`, `C`, `Space`, `Enter`. |
| **Slice 4** | **Dashboard Phân tích Tổng quát, Sync Drive/ZIP & Đóng gói Hoàn chỉnh** | Dashboard FSRS Queue + Mastery 4 trạng thái + Biểu đồ 30 ngày/Heatmap + Ma trận theo Module/Chuyên khoa + Dự báo 7 ngày; Google Drive 1 nút (thư mục `AnesthesiaStudyHub/`) + Local ZIP Sync; hướng dẫn tạo OAuth 1 lần & `.env.local`; Backup tự động 7 bản & kiểm thử Release toàn diện. | Đạt `0` cảnh báo clippy/tsc; đo `arm64-v8a` APK alignment `16 KiB`; kiểm thử thủ công đầy đủ trên Windows Release EXE và máy/AVD Android trước khi chuyển sang dùng hằng ngày. |

---

## 9. Phần Trao quyền cho Kỹ sư Triển khai (`What's Left to the Builder`)

Khi lập kế hoạch triển khai chi tiết từ tài liệu này, kỹ sư thực thi được chủ động lựa chọn và tinh chỉnh các chi tiết kỹ thuật không làm thay đổi sản phẩm sau:
- Chọn phiên bản crate cụ thể tương thích tốt với Rust `1.100.1` (`tauri`, `rusqlite`, `pdfium-render`, `resvg`, `fsrs`, `aho-corasick`, `zip`, `reqwest`, `tokio`) và cách tổ chức trait/module bên trong từng crate.
- Chọn công cụ đóng gói frontend (`Vite`, `pnpm` hoặc `npm`) và thư viện component hỗ trợ nhẹ cho Command Palette / popover không làm tăng bloat bundle (hoặc tự viết bằng Tailwind v4 + React primitives).
- Chi tiết thuật toán chia tile/cache PDFium (`page-level` vs `quad-tile` ở zoom `>= 150%`), kích thước pool thread giải mã ảnh và chiến lược prefetch `page ± 1` tối ưu theo RAM thiết bị.
- Lựa chọn tên bảng, tên cột chi tiết và chỉ mục SQL cụ thể miễn đáp ứng đủ 5 nhóm thực thể, khóa ngoại `STRICT`, tính bất biến nội dung gốc và yêu cầu FTS5 không dấu/có dấu.
- Chi tiết đóng gói Release (`nsis`/`msi` hoặc bản portable cho Windows; cấu hình ProGuard/R8 cho Android APK tách ABI).

---

## 10. Đề xuất Chức năng Dự kiến trong Tương lai (Post-v1 Roadmap — Hậu 4 Trụ cột)

> **Ranh giới phạm vi (`Out of Scope for v1`):** Toàn bộ các hạng mục dưới đây nằm **ngoài phạm vi v1 (`Slice 0` → `Slice 4`)**, chỉ cân nhắc triển khai theo từng đợt độc lập sau khi 4 trụ cột hiện tại đã hoàn thành và ứng dụng vận hành ổn định hằng ngày trên Windows + Android. Mọi tính năng mới vẫn giữ nguyên ranh giới **ứng dụng học tập cá nhân (`non-CDS`)**, không bịa đặt hay ghi đè nội dung nguồn bất biến (`C05`–`C07`).

### 10.1 Nhóm A — Năng suất Học tập & Tính mở Dữ liệu (`v1.1`)

1. **Nhập/Xuất Anki `.apkg` & CSV/TSV hai chiều (`Anki & CSV Portability`)**
   - *Mục tiêu học tập:* Cho phép bác sĩ tận dụng các bộ thẻ gây mê/y khoa sẵn có từ cộng đồng Anki hoặc bảng tính ôn tập cá nhân, đồng thời bảo đảm quyền thoát dữ liệu (`data portability`) sang định dạng chuẩn mở bất kỳ lúc nào.
   - *Tương thích kiến trúc Rust:* Crate `zip` + `rusqlite` đọc/ghi trực tiếp gói `.apkg` (CSDL SQLite + media) ở tốc độ gốc, tự động ánh xạ sang `{{cN::...}}` Cloze và định danh ảnh theo `SHA-256` trong `flashcard_media_blobs` mà không phá vỡ lược đồ `anesthesia.sqlite` hiện hữu.

2. **Hàng đợi Ôn tập Lỗ hổng (`Weak-Spot Smart Queue` & `Filtered Cram Deck`)**
   - *Mục tiêu học tập:* Gom nhanh phiên luyện tập có chủ đích trước các đợt trực hoặc kỳ thi: *Câu hay sai lặp lại (`Leeches`)*, *Câu trả lời đúng nhưng thời gian phản xạ chậm*, *Thẻ mới tạo 7 ngày qua*, hoặc lọc sâu một chuyên đề đang yếu.
   - *Tương thích kiến trúc Rust:* Truy vấn lọc trực tiếp trên `answer_attempts`, `srs_cards` và `study_session_items`; kèm công tắc tường minh **Cập nhật lịch FSRS gốc** hoặc **Chế độ Nhồi trước thi (`Cram Only` — không làm lệch stability/interval của FSRS)**.

3. **Bộ tối ưu Tham số FSRS Cá nhân (`Local FSRS-5 Optimizer` thuần Rust)**
   - *Mục tiêu học tập:* Khi lịch sử ôn tập tích lũy đủ lớn (`>= 400` lượt đánh giá thật trong `srs_review_logs`), cá nhân hóa 19 trọng số `w0..w18` theo đúng đường cong ghi nhớ thực tế của chính bác sĩ đối với kiến thức Gây mê Hồi sức.
   - *Tương thích kiến trúc Rust:* Thực thi thuật toán tối ưu `fsrs` thuần Rust hoàn toàn ngoại tuyến (`rayon`), đi kèm bước **mô phỏng tải ôn tập 30 ngày** so sánh trước/sau để bác sĩ duyệt trước khi lưu bộ trọng số cá nhân mới.

4. **Tự soạn Ca lâm sàng & Bản đính chính Cá nhân (`Personal Case Authoring & Local Errata Overlay`)**
   - *Mục tiêu học tập:* Ghi chép các ca lâm sàng hay gặp tại phòng mổ (đã ẩn danh hóa hoàn toàn thông tin bệnh nhân) thành câu hỏi/ca tuần tự riêng, hoặc bổ sung đính chính/cập nhật guideline mới bên cạnh câu QBank cũ.
   - *Tương thích kiến trúc Rust:* Lưu bản đính chính ở bảng lớp phủ tách biệt (`personal_errata_overlays`) tham chiếu `question_revision_id` và xuất bản bộ câu hỏi tự soạn dưới một `qbank_source` riêng, giữ bất biến 100% `question_revisions` nguồn (`C05`–`C07`).

### 10.2 Nhóm B — Thư viện PDF Y khoa Chuyên sâu & Tri thức Liên kết (`v1.2`)

5. **Thẻ Ảnh Che Khuyết (`Image Occlusion`)**
   - *Mục tiêu học tập:* Học trực quan giải phẫu đường thở, mặt cắt siêu âm gây tê đám rối/thần kinh ngoại biên, vòng lặp áp lực-thể tích (`P-V loop`), biểu đồ capnography và lưu đồ xử trí bằng cách cắt vùng trực tiếp từ trang PDF đang mở (hoặc ảnh cục bộ) rồi vẽ khung che nhãn.
   - *Tương thích kiến trúc Rust:* Cắt vùng bitmap chất lượng cao ngay trong `PdfEngine` (`PDFium`), lưu ảnh nền gốc qua `SHA-256` và lưu danh sách tọa độ khung che chuẩn hóa `[0.0..1.0]` dưới dạng JSON trong `flashcards` (`card_type = 'image_occlusion'`).

6. **Tìm kiếm Toàn văn Xuyên Toàn bộ Thư viện PDF (`Cross-Book Full-Text Index`)**
   - *Mục tiêu học tập:* Nhấn `Ctrl+K` gõ một thuật ngữ (ví dụ: `"malignant hyperthermia"`, `"rocuronium"`, `"tê tủy sống"`) để xem ngay các đoạn trích khớp đồng thời trên toàn bộ kho sách giáo khoa (`Miller's`, `Barash`, `Morgan & Mikhail`, `Stoelting`) mà không cần mở từng cuốn.
   - *Tương thích kiến trúc Rust:* Worker nền `PDFium` đọc dần văn bản từng trang theo lịch rảnh (`background idle indexing`) nạp vào bảng `FTS5` (cả bản NFC có dấu và bản chuẩn hóa bỏ dấu), đảm bảo tốc độ tìm `< 15 ms` mà không làm khựng UI hay ngốn RAM.

7. **Ghi chú Bút vẽ & Đối chiếu 2 Sách Song song (`Vector Ink & Dual-PDF Compare`)**
   - *Mục tiêu học tập:* Hỗ trợ khoanh tròn, vẽ mũi tên và ghi chú nhanh bằng bút cảm ứng trên tablet/Windows ink; đồng thời mở song song 2 cuốn sách hoặc 2 chương khác nhau ngay trong Split View Desktop để đối chiếu phác đồ giữa các giáo trình.
   - *Tương thích kiến trúc Rust:* Lưu nét vẽ dưới dạng đường polyline tọa độ chuẩn hóa `[0.0..1.0]` siêu nhẹ trong `library_ink_strokes`; tận dụng sẵn pool `<= 2` tài liệu mở đồng thời của `PdfEngine` và kiến trúc Split Workbench để hiển thị 2 khung PDF độc lập.

8. **Xuất Tóm tắt Chuyên đề ra Markdown / PDF (`Study Digest Export`)**
   - *Mục tiêu học tập:* Gom toàn bộ đoạn highlight, ghi chú lề, thẻ Flashcard liên quan và các câu QBank hay sai thuộc một chuyên đề thành một tệp Markdown sạch (dùng được ngay trong Obsidian/Notion hoặc in PDF lưu trữ) kèm deep-link quay lại đúng trang sách trong ứng dụng.
   - *Tương thích kiến trúc Rust:* Truy vấn tổng hợp 1 giao dịch từ `anesthesia.sqlite` và xuất luồng tệp trực tiếp qua cổng lưu tệp an toàn (`ash-storage` / Android SAF).

### 10.3 Nhóm C — Công cụ Ôn luyện Đặc thù Gây mê Hồi sức (`v1.3`, `non-CDS` nghiêm ngặt)

9. **Sổ tay Công thức & Thẻ Thuốc Gây mê Học thuật (`Personal Drug & Formula Reference Sandbox`)**
   - *Mục tiêu học tập:* Thực hành tính toán phục vụ học tập trên các công thức bác sĩ tự nạp và xác nhận từ sách giáo khoa (IBW/LBW/TBW, liều khởi mê/duy trì, độ thanh thải, các thang điểm ASA/Mallampati/Apfel/STOP-BANG/RASS).
   - *Tương thích kiến trúc Rust & Ranh giới an toàn:* Thực thi bằng hàm tính toán thuần Rust có unit test kiểm chứng công thức; **bắt buộc hiển thị nguồn trích dẫn sách giáo khoa và nhãn cố định `"Phục vụ học tập, không thay thế phác đồ lâm sàng"`**, tuyệt đối không tự sinh ngưỡng cảnh báo lâm sàng (`non-CDS`).

10. **Luyện Phản xạ Lưu đồ Khủng hoảng (`Emergency Cognitive Aid Drills`)**
    - *Mục tiêu học tập:* Luyện ghi nhớ theo trình tự bước đối với các tình huống cấp cứu kinh điển trong gây mê (ngộ độc thuốc tê LAST, tăng thân nhiệt ác tính, đường thở khó, sốc phản vệ, co thắt thanh quản...) phục vụ ôn thi vấn đáp và OSCE.
    - *Tương thích kiến trúc Rust:* Chỉ chạy trên dữ liệu checklist/cây quyết định do chính bác sĩ nhập hoặc từ gói học liệu nguồn được xác nhận; ghi nhận thời gian phản xạ từng bước và đồng bộ độ thuộc vào `srs_cards`.

11. **Phân tích Lỗi Làm bài Thi (`Exam Error Taxonomy & Answer-Change Analytics`)**
    - *Mục tiêu học tập:* Khi xem lại đề Exam, gắn nhanh nguyên nhân sai (*Hổng kiến thức*, *Đọc sót dữ kiện*, *Nhầm liều/phác đồ*, *Đổi đáp án đúng thành sai*), từ đó thống kê tỷ lệ đổi đáp án và phân bổ thời gian theo từng chuyên đề để tối ưu chiến thuật thi chứng chỉ.
    - *Tương thích kiến trúc Rust:* Mở rộng nhẹ bảng `answer_attempts` (`error_tag`, `answer_change_count`, `first_choice_ordinal`) và bổ sung biểu đồ SVG phân tích ngay trong Trụ cột 1 Dashboard.

### 10.4 Nhóm D — Hệ sinh thái Mobile & Mở rộng Tùy chọn (`v2.0`)

12. **Widget Màn hình chính Android & Nhắc ôn Cục bộ (`Home Screen Widget & Local Reminder`)**
    - *Mục tiêu học tập:* Xem nhanh số câu MCQ/Flashcard đến hạn trong ngày và chuỗi ngày học đều đặn ngay trên màn hình chính Android, chạm 1 lần để mở thẳng phiên ôn, kèm nhắc lịch học theo giờ cố định.
    - *Tương thích kiến trúc Rust:* Kotlin `AppWidgetProvider` + `WorkManager` đọc số đếm tổng hợp nhẹ từ một tệp JSON tóm tắt cục bộ do Rust cập nhật sau mỗi phiên học — 100% ngoại tuyến, không dùng push server ngoài và không đưa CSDL `anesthesia.sqlite` ra ngoài sandbox.

13. **Ôn thẻ Rảnh tay bằng Giọng đọc Ngoại tuyến (`Offline TTS Commute Review`)**
    - *Mục tiêu học tập:* Nghe đọc câu hỏi/đáp án Flashcard và các đoạn highlight đã ghim qua giọng đọc hệ thống khi đang di chuyển hoặc nghỉ giữa ca.
    - *Tương thích kiến trúc Rust:* Gọi trực tiếp `Android TextToSpeech` API (Kotlin bridge) và `Windows WinRT SpeechSynthesizer` (`windows-rs`) không qua Internet, kết hợp các nút điều khiển đơn giản/tai nghe.

14. **Trợ lý AI 100% Tùy chọn (`Opt-in BYOK / Local Ollama`)**
    - *Mục tiêu học tập:* Khi bác sĩ chủ động cần gợi ý tạo nhanh câu Cloze từ một đoạn PDF dài hoặc muốn tóm tắt cấu trúc câu hỏi tự soạn, có thể gọi mô hình AI cục bộ (`Ollama`) hoặc API key cá nhân (`BYOK`).
    - *Tương thích kiến trúc Rust & Ranh giới an toàn:* **Tắt mặc định (`disabled by default`)**; chỉ gửi duy nhất đoạn văn bản bác sĩ chủ động bôi chọn sau khi xác nhận; mọi đầu ra gắn nhãn cố định **`"Gợi ý AI — cần đối chiếu sách gốc"`**, không bao giờ tự động ghi vào `question_revisions` và không gửi hàng loạt dữ liệu từ kho cá nhân.
