# Hệ thống Thiết kế UI v2 & Lộ trình Áp dụng Ít Rủi ro nhất — Anesthesia Study Hub RS

> **Ngày lập:** `2026-12-12`  
> **Trạng thái:** Đã duyệt hướng thiết kế (North Star) · **Bắt buộc hoàn tất `Wave 0` (Chặng 1 `P0`) trước khi đổi CSS/UI**  
> **Thư mục mockup tham chiếu:** [`./mockups-v2/README.md`](./mockups-v2/README.md)  
> **Tài liệu điều phối & TODO sống:** [`../HANDOFF.md`](../HANDOFF.md)

---

## 1. Ngữ pháp Thị giác & Hệ thống Token v2 (`Design Grammar & Tokens`)

UI v2 sử dụng **ngữ pháp 2 bề mặt có chủ đích** — kết hợp khung công cụ tối kiểu máy monitor phòng mổ với vùng đọc giấy ngà lưu trữ (*archival paper*) để giảm mỏi mắt khi học dài và phân tách rạch ròi khu vực đọc/làm bài với khu vực thống kê/điều hướng:

1. **Khung vỏ & Đo lường — `Obsidian Slate Chrome & Telemetry`:**
   - Thanh bên (`--bg-sidebar`): `#111317`
   - Nền trang/khung chính (`--bg-page`): `#161A20`
   - Thẻ tối nổi (`--bg-card-telemetry`): `#1D222B`
   - Dùng cho thanh điều hướng, thanh tiêu đề, bảng thống kê tiến độ (`Telemetry`), tóm tắt phiên (`Live Session Summary`) và thanh công cụ phụ trợ.
2. **Bề mặt Đọc & Hành động Chính — `Warm Archival Ivory Paper`:**
   - Mặt giấy chính (`--surface-paper-bg`): `#FBF9F5`
   - Mặt giấy chìm / thẻ con (`--surface-paper-recessed`): `#F3EFE6`
   - Mực chữ trên giấy (`--surface-paper-fg`): `#1F1B16`
   - Dùng cho thẻ hành động ưu tiên trên Home (*Hàng đợi FSRS*, *Đọc tiếp giáo trình*), bảng cấu hình đề thi, đề câu hỏi, giải thích, trang PDF và phần xem trước trích đoạn.
3. **Màu nhấn chính — `Surgical Terracotta`:**
   - Nút chính / viền chọn nổi bật: **`#C8553D`** (chữ trắng ngà `#FFFDF9`).
   - Chữ nhỏ / liên kết / nhãn nhấn trên nền giấy Ivory: biến thể đậm hơn **`#B84730`** để đảm bảo độ tương phản **WCAG AA `>= 4.5:1`**.
4. **Ngữ nghĩa Monitor Gây mê — `Anesthesia Monitor Semantics`:**
   - **ECG Green (`#4CA87A`):** Thành thạo, câu đúng, chuỗi ngày học đều, chỉ số ổn định.
   - **Capno Amber (`#E09F3E`):** Đến hạn ôn `FSRS-5`, cần chú ý, cảnh báo giới hạn câu hỏi.
   - **SpO2 Cyan (`#4AA3DF`):** Thuật ngữ y khoa, liên kết dẫn chứng giáo trình PDF, thông số hô hấp/oxy hóa.
   - **Arterial / Alert Red (`#D9534F`):** Câu sai, `Leeches`, cảnh báo khủng hoảng `OSCE` / mạch áp.
5. **Typography & Độc lập ngoại tuyến:**
   - Giữ **100% font cục bộ đóng gói trong repo** (`Inter` + `JetBrains Mono` cùng `.tabular-nums` cho mọi số liệu, liều lượng, tiến độ và đồng hồ). Tuyệt đối **0** CDN hay Google Fonts ngoài.
6. **Thanh bên thích ứng (`Adaptive Sidebar`):**
   - Mở rộng có nhãn chữ (`240px`) tại Tổng quan, Thiết lập phiên, Thư viện kệ sách, Cài đặt.
   - Tự thu gọn thành thanh icon (`52px`) khi mở Bàn học chia đôi (`Workbench Split View`) hoặc `Flashcard Studio` — tái sử dụng cơ chế `autoCollapseSidebar` đã nối sẵn trong [`src/app/AppShell.tsx`](../../src/app/AppShell.tsx).

---

## 2. Chiến lược Kiến trúc Ít Rủi ro (Không phá vỡ nền tảng hiện hữu)

Nguyên tắc cốt lõi là **nâng cấp lớp giao diện mà không làm gãy các hợp đồng nền tảng đã kiểm chứng ở Chặng 1**:

1. **Giữ nguyên hoàn toàn hợp đồng `theme` và Android System Bars:**
   - Giữ nguyên state `theme: 'dark' | 'light'`, khóa lưu `localStorage['ash-color-scheme']`, thuộc tính `data-theme="dark" | "light"` và lời gọi Tauri `set_system_bar_theme(theme)` trong [`src/App.tsx`](../../src/App.tsx) và [`crates/ash-android-bridge/src/lib.rs`](../../crates/ash-android-bridge/src/lib.rs).
   - **Ràng buộc test bắt buộc:** [`src/app/AppShellAndPalette.test.tsx`](../../src/app/AppShellAndPalette.test.tsx) (`#L471-L473`) kiểm tra [`src/styles/tokens.css`](../../src/styles/tokens.css) phải giữ nguyên khối `:where(:root:has(> head > meta[name="color-scheme"][content="dark"]))` / `light` và **tuyệt đối không** dùng selector `:root[data-theme=...]`. Mọi token bề mặt mới phải tuân thủ quy ước này.
2. **Bổ sung chế độ bề mặt cộng thêm `data-surface-mode="hybrid" | "uniform"`:**
   - Lưu riêng trong `localStorage` (`ash-surface-mode`), mặc định bật `hybrid` cho desktop UI v2 và cho phép người dùng đổi ngay trong `Cài đặt → Chung`.
   - Khai báo lớp ngữ nghĩa `.ash-paper-surface` qua biến CSS (`--surface-paper-bg`, `--surface-paper-recessed`, `--surface-paper-fg`, `--surface-paper-border`):
     - Khi `data-theme="dark"` + `data-surface-mode="hybrid"`: Khung vỏ & Telemetry dùng Obsidian Slate; vùng đọc/làm bài dùng Warm Archival Ivory (đúng theo Mockup `#1`, `#2`, `#3`, `#4`, `#6`, `#7`).
     - Khi `data-theme="dark"` + `data-surface-mode="uniform"`: Giữ toàn màn hình tối dịu mắt cho bác sĩ trực đêm tránh chói màn hình.
     - Khi `data-theme="light"`: Toàn bộ ứng dụng giữ nền giấy Ivory ấm đồng nhất từ thanh bên đến nội dung, khớp với giao diện Mobile ban ngày trong Mockup `#5`.
   - **Giá trị chống rủi ro:** Nếu có lỗi tương phản hoặc người dùng muốn quay về nền thuần tối, chỉ cần đổi một công tắc CSS/UI mà **không động tới Rust, SQLite hay Tauri IPC**.
3. **Tách bạch "Làm đẹp màn hình đang có" (`Wave 1–3`) khỏi "Làm tính năng mới" (`Wave 4`):**
   - Các đợt `Wave 1 → Wave 3` **chỉ sửa giao diện trên màn hình hiện có**, dùng `100%` dữ liệu SQLite và Tauri commands đang chạy — **0** thay đổi `SQLite Schema v1`, **0** command IPC mới, **0** tính năng bịa.
   - Các tính năng chưa xây dựng (*Cross-Book FTS5*, *Image Occlusion*, *Weak-Spot/Leeches*, *OSCE Crisis Flowcharts & Calculator*) được giữ nguyên cho **`Wave 4` (Chặng 2 → Chặng 4)** để làm **1 lần duy nhất đúng chuẩn UI v2**, tránh viết hai lần.

---

## 3. Danh sách Điều chỉnh Bắt buộc so với Mockup AI (`Clinical, Offline & Pedagogical Guardrails`)

Các ảnh mockup AI rất mạnh về bố cục và màu sắc nhưng chứa một số chi tiết minh họa "bịa" hoặc chưa đúng nghiệp vụ y khoa / offline-first. Khi chuyển sang code thật, **bắt buộc** thực hiện 5 nhóm chỉnh sửa sau:

### 3.1. Tính trung thực Ngoại tuyến (`Offline-first Integrity`)
- **Xóa mọi chỉ số cộng đồng/đám mây giả lập:** Loại bỏ `"78% Peer Accuracy"`, `"78% Average Peer Accuracy"`, cột `"Peer Avg"`. Thay bằng **Độ chính xác cá nhân (`Personal Accuracy %`)** hoặc số câu hay sai (**`Leeches`**) tính từ SQLite cục bộ.
- **Loại bỏ định dạng/UI chưa tồn tại:** Đổi `"IMPORT TEXTBOOK (PDF, EPUB, OCR)"` thành **Nhập giáo trình PDF**; xóa avatar/tài khoản giả `"Dr. E. Vance, MD"`, chuông thông báo, và đồng hồ `"Active Session: 01h 14m"` đứng im trên Home Dashboard — thay bằng thời gian học hôm nay (nếu có dữ liệu thật) và chỉ báo trạng thái **`Ngoại tuyến` / `Google Drive Sync`**.

### 3.2. An toàn Lâm sàng & Sư phạm Y khoa (`Clinical & Pedagogical Rules`)
- **Image Occlusion (`Mockup #3`):**
  - Vùng che đang kiểm tra phải **che kín 100% (`opaque`)**, không để lộ chữ giải phẫu bên dưới.
  - **Ẩn đáp án text và hộp `Clinical Pearl`** cho tới khi người học bấm `Hiện đáp án` (`Space`).
  - **Tách `Exam Weak-Spot Analytics` ra khỏi luồng ôn thẻ đang chạy** (đưa về tab thống kê/bộ thẻ riêng để không làm nhiễu trí nhớ chủ động khi lật thẻ).
- **OSCE Crisis Flowcharts & Calculator (`Mockup #4`):**
  - Luôn giữ cố định banner cảnh báo **`non-CDS`** (*Công cụ ôn tập — không dùng để ra quyết định lâm sàng*).
  - Công thức `Ideal Body Weight (Devine)` **bắt buộc dùng hệ mét (`cm`, `kg`)** cho chiều cao (ví dụ `178 cm`), không dùng đơn vị `5'10"`.
- **Bedside Monitor (`Mockup #1`):** Chỉ hiển thị dải thông số / dạng sóng từ dữ liệu lâm sàng thật đi kèm câu hỏi trong QBank; không bịa số monitor nếu câu hỏi không có dữ liệu.

### 3.3. Sửa logic Biểu đồ Dashboard (`Mockup #6`)
- **`12-Week Study Consistency Heatmap`:** Mockup AI vẽ nhầm trục 12 tháng (`Jan–Dec`) và tô **đỏ/cam** cho ngày làm `1–10` câu (gây tâm lý như báo lỗi). Khi code phải vẽ đúng **12 tuần gần nhất (`84` ngày)** với **thang đơn sắc xanh lá/xanh ngọc đậm dần** để mọi ngày duy trì học đều mang tín hiệu tích cực.
- **`7-Day FSRS Review Forecast`:** Cột cao chuyển màu Terracotta cần gắn **ngưỡng quá tải rõ ràng** (so với mục tiêu ôn mỗi ngày của người học) và dòng chú thích nhỏ ngay bên dưới biểu đồ.

### 3.4. Sửa UX Thiết lập Phiên học (`Mockup #7`)
- **Tách Preset và Chế độ thi/học:** Chọn preset (*HMU Residency*, *UMP Board Prep*, *ABA Applied*, *15-min Clinical Sprint*...) sẽ gợi ý sẵn chế độ mặc định, nhưng người học có thể chuyển tự do giữa **Thi thử (`Exam`)** và **Học giải thích ngay (`Tutor`)** mà không bị lẫn tab như mockup `#7`.
- **`Question Pool Availability` bấm lọc được:** Cho phép bấm chọn trực tiếp các nhóm nguồn (`Chưa làm`, `Đến hạn FSRS`, `Làm sai / Đánh dấu`, `Đã thành thạo`) ngay tại bảng tóm tắt; hiển thị cảnh báo mềm nếu số câu thỏa bộ lọc ít hơn `Question Count` đang chọn.
- **Độ khó & Số lượng câu linh hoạt:** Cho phép chọn **nhiều mức độ khó (`1–5`)** hoặc **`Tất cả`**, và có thêm tùy chọn số câu tùy chỉnh / **`Tất cả câu đến hạn`**.
- **`Session Parameters` là công tắc thật:** Biến 3 dòng tùy chọn thành checkbox/toggle tương tác được, và đổi `"FSRS-5 algorithm auto-sync"` thành **`Cập nhật lịch ôn FSRS-5 sau phiên`** để không gây nhầm lẫn với đồng bộ Google Drive (cho phép làm nháp nhanh mà không làm xáo trộn lịch FSRS).

### 3.5. Ràng buộc Nền tảng, PDFium & Bộ gõ Tiếng Việt (`Platform & IME`)
- **Mobile (`Mockup #5`):** Giữ Kệ sách Mobile ở **2 cột** (tuyệt đối không ép 3 cột trên chiều ngang `390px–412dp`) và đảm bảo mọi nút/tab/pill đạt tối thiểu **`48 × 48 dp`**.
- **PDFium Isolation:** Bảo toàn nguyên vẹn logic render canvas, chọn chữ (`text selection`), tính tọa độ highlight và `pdf-link-hotspot` trong [`src/features/library/PdfPageCanvas.tsx`](../../src/features/library/PdfPageCanvas.tsx).
- **An toàn `Telex`/`VNI`:** Mọi phím tắt điều hướng/ứng dụng mới tiếp tục kiểm tra `event.isComposing || event.keyCode === 229` và bỏ qua khi đang focus ô nhập liệu.

---

## 4. Lộ trình Triển khai 5 Đợt Ít Rủi ro nhất (`Wave 0 → Wave 4`)

### Wave 0 — Cổng chặn Bắt buộc: Chốt trọn Chặng 1 (`v1.0.x`)
- **Mục tiêu:** Đưa repo về một mốc phát hành sạch, đã kiểm chứng cả 2 nền tảng trước khi sửa 1 dòng CSS nào của UI v2.
- **Việc cần làm:** Hoàn tất toàn bộ mục `P0` trong [`../HANDOFF.md`](../HANDOFF.md) (sửa 3 bug `P0`, rebuild Windows Portable + Android Release APK trên `HEAD`, test đồng bộ Google Drive 2 chiều thực chiến giữa Windows và `Xiaomi M2012K11AG`, cập nhật gate report và `git push origin main`).
- **Cổng qua Wave:** `verify-slice4-release.ps1` đạt `SLICE4_VERIFY_PASS=True`, đồng bộ thực chiến PASS, `main` đồng bộ với `origin/main`.

### Wave 1 — Nền tảng Token, Lớp giấy Ivory & AppShell *(Rủi ro Rất Thấp)*
- **Phạm vi tệp:** [`src/styles/tokens.css`](../../src/styles/tokens.css), [`src/app/AppShell.tsx`](../../src/app/AppShell.tsx), [`src/App.tsx`](../../src/App.tsx), [`src/features/settings/SettingsView.tsx`](../../src/features/settings/SettingsView.tsx).
- **Nội dung:**
  - Cập nhật bảng màu Obsidian Slate (`#111317` / `#161A20` / `#1D222B`), accent Surgical Terracotta (`#C8553D` / `#B84730`) và nhóm màu Monitor (`#4CA87A`, `#E09F3E`, `#4AA3DF`, `#D9534F`).
  - Thêm thuộc tính `data-surface-mode="hybrid" | "uniform"` + `.ash-paper-surface` (`#FBF9F5` / `#F3EFE6`) và nút chuyển chế độ bề mặt trong tab `Chung` của `SettingsView`.
  - Làm gọn thanh trên cùng (`top-crumb`) hiển thị pill trạng thái ngoại tuyến / Google Drive Sync, đồng thời giữ nguyên cấu trúc selector mà `AppShellAndPalette.test.tsx` yêu cầu.
- **Cổng kiểm chứng:** `npx tsc --noEmit`, Vitest (`Remove-Item Env:CI ...; npm test -- --run` — `19/19` file pass), kiểm tra tương phản 5 màn hình chính ở cả `hybrid`, `uniform`, `light`, kiểm tra thanh hệ thống Android qua `set_system_bar_theme`.

### Wave 2 — Nâng cấp 2 Màn hình Cửa ngõ: Home Dashboard & Study Setup *(Rủi ro Thấp)*
- **Phạm vi tệp:** [`src/features/dashboard/DashboardView.tsx`](../../src/features/dashboard/DashboardView.tsx), [`src/features/dashboard/DashboardCharts.tsx`](../../src/features/dashboard/DashboardCharts.tsx), [`src/features/workbench/StudySetupPanel.tsx`](../../src/features/workbench/StudySetupPanel.tsx).
- **Nội dung:**
  - Áp dụng bố cục Mockup `#6` vào Dashboard: cặp thẻ Ivory ưu tiên phía trên (*Hàng đợi FSRS* + *Đọc tiếp giáo trình*), phần dưới là Heatmap 12 tuần xanh lá, dự báo 7 ngày có ngưỡng quá tải và bảng tiến độ từng module dùng số liệu SQLite thật.
  - Áp dụng bố cục Mockup `#7` vào Study Setup: lưới Preset + bộ lọc chủ đề/độ khó/số câu trên nền Ivory bên trái, `Live Session Summary` + 4 thanh phân bố kho câu hỏi bấm lọc được trên nền Obsidian bên phải.
- **Cổng kiểm chứng:** Test unit [`DashboardView.test.tsx`](../../src/features/dashboard/DashboardView.test.tsx), [`WorkbenchView.test.tsx`](../../src/features/workbench/WorkbenchView.test.tsx), test co giãn Desktop `1280px+` và xếp 1 cột Mobile `390px–412dp`.

### Wave 3 — Làm mới Bàn học, Monitor Sinh hiệu & Kệ sách PDF *(Rủi ro Trung bình)*
- **Phạm vi tệp:** [`src/features/workbench/WorkbenchQuestionPane.tsx`](../../src/features/workbench/WorkbenchQuestionPane.tsx), [`src/features/workbench/WorkbenchExplanationPanel.tsx`](../../src/features/workbench/WorkbenchExplanationPanel.tsx), [`src/features/workbench/BedsideVitalsBar.tsx`](../../src/features/workbench/BedsideVitalsBar.tsx), [`src/features/library/LibraryBookshelf.tsx`](../../src/features/library/LibraryBookshelf.tsx), [`src/features/library/PdfReaderToolbar.tsx`](../../src/features/library/PdfReaderToolbar.tsx), [`src/features/knowledge/MobileEvidenceSheet.tsx`](../../src/features/knowledge/MobileEvidenceSheet.tsx).
- **Giới hạn an toàn cứng:** **Tuyệt đối không sửa logic render, chọn chữ, highlight hay hotspot link trong [`src/features/library/PdfPageCanvas.tsx`](../../src/features/library/PdfPageCanvas.tsx)**; chỉ tinh chỉnh khung giấy xung quanh trang PDF và thanh công cụ đọc.
- **Nội dung:** Áp dụng khung đề câu hỏi + giải thích Ivory (`#1`), làm sắc nét pill thông số Monitor (`#1`, `#5`), tinh chỉnh Kệ sách PDF (`#5`, giữ 2 cột trên Mobile) và Mobile Bottom Evidence Sheet.
- **Cổng kiểm chứng:** Chạy đủ `cargo test --workspace`, `cargo clippy`, `npx tsc --noEmit`, Vitest, build Windows Portable smoke + cài APK lên máy thật `Xiaomi M2012K11AG` (`UIAutomator >= 48 dp`, `0` lỗi overflow, test thực tế bôi đen & highlight trên PDF).

### Wave 4 — Áp dụng Bản địa cho Tính năng Tương lai (`Chặng 2 → Chặng 4`) *(Rủi ro Kiểm soát theo từng Spec)*
Mỗi chặng chỉ mở khi đã hoàn tất bước brainstorming/spec riêng, code giao diện mới trực tiếp theo token & bố cục UI v2:
- **Chặng 2 (`v1.1` — Mockup [`02`](./mockups-v2/02-desktop-cross-book-search-modal.jpg) & [`05`](./mockups-v2/05-mobile-android-3screen-showcase.jpg)):** Nâng cấp [`src/app/CommandPalette.tsx`](../../src/app/CommandPalette.tsx) thành hộp thoại tìm kiếm xuyên 6 giáo trình (`Cross-Book FTS5`) kèm xem trước trang PDF trên nền giấy Ivory (`pdf_search_cache.sqlite`).
- **Chặng 3 (`v1.2` — Mockup [`03`](./mockups-v2/03-desktop-flashcard-image-occlusion.jpg)):** Xây dựng Flashcard **Image Occlusion** cắt từ PDF + màn hình phân tích `Weak-Spot / Leeches / Cram / Error Taxonomy` với đầy đủ các chốt chặn sư phạm tại Mục 3.2.
- **Chặng 4 (`v1.3` — Mockup [`04`](./mockups-v2/04-desktop-osce-crisis-calculator.jpg) & [`05`](./mockups-v2/05-mobile-android-3screen-showcase.jpg)):** Xây dựng **Lưu đồ xử trí khủng hoảng OSCE** & **Sổ tay Công thức/Thuốc (`non-CDS`, hệ mét)** tự chỉnh sửa và đồng bộ qua Drive.

---

## 5. Ma trận Rủi ro, Kiểm chứng & Rollback

| Rủi ro | Mức độ | Biện pháp phòng ngừa theo thiết kế | Kiểm chứng bắt buộc | Cách Rollback tức thì |
| :--- | :--- | :--- | :--- | :--- |
| Chói mắt khi bác sĩ học ca trực đêm do mảng giấy Ivory sáng | Trung bình | Cung cấp `data-surface-mode="uniform"` tách riêng trong Cài đặt (`Chung`) | Kiểm tra trực quan cả `hybrid`, `uniform` và `light` ở Desktop + Mobile | Đổi mặc định `ash-surface-mode` về `uniform` (1 dòng code/cấu hình, không đụng logic) |
| Vỡ bộ test CSS hoặc thanh trạng thái Android (`set_system_bar_theme`) | Trung bình | Giữ nguyên `data-theme="dark"\|"light"`, không dùng `:root[data-theme=...]`, tách riêng `data-surface-mode` | Chạy `AppShellAndPalette.test.tsx` + verify status/nav bar trên `Xiaomi M2012K11AG` | Giữ `App.tsx` gọi `set_system_bar_theme(theme)` theo `theme`, cô lập sửa đổi trong `tokens.css` |
| Hỏng cơ chế chọn chữ / hotspot link / highlight PDFium | Cao | **Cấm sửa logic `PdfPageCanvas.tsx`** trong `Wave 1–3`; chỉ bọc khung giấy ở component cha | `PdfReaderPane.test.tsx` + test bôi đen & tạo highlight trên PDF thật 649 MB | `git checkout` phạm vi CSS/container ngoài `PdfPageCanvas.tsx` |
| Chật chội hoặc vùng chạm `< 48 dp` trên màn hình Android `390px–412dp` | Trung bình | Giữ Kệ sách Mobile `2` cột, mọi card Setup/Dashboard xếp `1` cột dưới `768px`, nút/tab `min-height: 48px` | Quét layout `UIAutomator` trên `fc1221ce` kiểm tra `>= 132 px` (`48 dp`) và không tràn ngang | Thu hẹp rule responsive `@media (max-width: 767.98px)` cho riêng khối lỗi |
| Trượt phạm vi (làm nhầm tính năng v1.1–v1.3 trong khi đang restyle v1.0.x) | Cao | Khóa cứng `Wave 1–3` chỉ dùng dữ liệu/IPC sẵn có; tính năng mới chỉ đi qua `Wave 4` theo spec từng chặng | Rà soát `git diff` xác nhận `crates/` và `src-tauri/` không bị sửa trong `Wave 1–3` | Tách mỗi Wave thành nhánh/commit riêng sạch, revert gọn theo từng Wave |
