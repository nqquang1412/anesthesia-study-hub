# UI v2 — Hệ thống thiết kế và lộ trình triển khai

Lập ngày 12/12/2026 · Rà soát ngày 13/12/2026 · Anesthesia Study Hub RS

**Wave 0–3 đã đạt các cổng tương ứng. [Đặc tả nghiệp vụ sau Wave 3](../specs/2026-12-13-post-wave-3-study-filters-goals-and-practice-design.md) đã được duyệt và triển khai.** Mốc phát hành, kết quả test và việc còn lại được cập nhật trong [HANDOFF](../HANDOFF.md). [Bảy mockup đã duyệt](./mockups-v2/README.md) định hướng bố cục. Khi chi tiết trong ảnh khác với dữ liệu hoặc hành vi của ứng dụng, áp dụng quy tắc trong tài liệu này.

| Đợt | Trạng thái ngày 13/12 | Kết quả cần đạt |
| --- | --- | --- |
| Wave 0 | Đã đạt theo phạm vi PO duyệt | Có bản Windows và Android đã thử đồng bộ hai chiều |
| Wave 1 | Đạt trên Windows và Android giả lập tại `0084f62` | Token màu, chế độ bề mặt và AppShell. Kiểm tra máy thật trước phát hành |
| Wave 2 | Đạt cổng frontend tại `07b8fdd` | Tổng quan và Thiết lập phiên dùng đúng dữ liệu hiện có |
| Wave 3 | Đạt trên Windows Portable và Android giả lập tại `942d539` | Bàn học, Monitor và Thư viện giữ nguyên hành vi học và đọc PDF |
| Sau Wave 3 | Đã triển khai trên nhánh QA | Mục tiêu ôn theo thiết bị, đếm giao bộ lọc và luyện nháp không ghi lịch sử |
| Wave 4 | [Chặng 2 đạt QA tại `1775b30`](../specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) → [Chặng 3 đã triển khai trên nhánh QA](../specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md) → [Chặng 4 đã triển khai trên nhánh QA](../specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) | Từng chặng có đặc tả và nghiệm thu riêng theo [lộ trình hậu-v1](../specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md) |

## 1. Quy chuẩn hiển thị

> **Phần lịch sử (từ W3, 12/2026):** bảng màu và mô tả Sidebar Desktop trong tài liệu này không còn đúng với app. Màu nhấn hiện là xanh mực, điều hướng Desktop là thanh ngang trên cùng. Giá trị màu, cỡ chữ và khoảng cách đang dùng xem [danh mục token](./TOKENS.md).

### Bề mặt và màu sắc

Khung Obsidian Slate dành cho điều hướng, thanh công cụ và thống kê. Giấy Warm Archival Ivory dành cho nội dung đọc và hành động ưu tiên. Trong chế độ tối, người trực đêm có thể tắt nền giấy sáng ở **Cài đặt → Chung**.

| Vai trò | Token hoặc mã màu | Cách dùng |
| --- | --- | --- |
| Obsidian Slate | `--bg-sidebar` `#111317`, `--bg-page` `#161A20`, `--bg-card-telemetry` `#1D222B` | Thanh bên, nền trang và thẻ thống kê |
| Warm Archival Ivory | `--surface-paper-bg` `#FBF9F5`, `--surface-paper-recessed` `#F3EFE6`, `--surface-paper-fg` `#1F1B16` | Mặt giấy, vùng chìm và mực chữ. Viền dùng `--surface-paper-border` |
| Surgical Terracotta | `#C8553D` | Nhận diện, viền chọn và điểm nhấn đồ họa |
| Nút chính có chữ nhỏ | `--btn-primary-bg` `#C35039`, `--btn-primary-fg` `#FFFDF9` | Chữ 13px đạt 4,57:1. Cặp màu cũ `#C8553D` và `#FFFDF9` chỉ đạt 4,29:1 |
| Chữ nhấn trên giấy và nền nút khi hover | `--terracotta-ink` `#B84730` | Chữ đạt 5,02:1 trên giấy chính và 4,60:1 trên giấy chìm. Nút hover giữ chữ `#FFFDF9` |
| ECG Green | `#4CA87A` | Câu đúng, thành thạo, chuỗi học |
| Capno Amber | `#E09F3E` | Đến hạn FSRS-5, cảnh báo |
| SpO₂ Cyan | `#4AA3DF` | Dẫn chứng, thuật ngữ, hô hấp và oxy hóa |
| Arterial Red | `#D9534F` | Câu sai và cảnh báo lỗi |

Đo tương phản **≥ 4,5:1** cho chữ thường trên nền hiển thị thực tế, kể cả khi hover hoặc được chọn. Dùng biến thể đậm cho chữ nhỏ trên nền giấy nếu màu Monitor gốc không đạt. Kèm nhãn hoặc biểu tượng để người học nhận biết trạng thái ngoài màu sắc. Dùng Inter và JetBrains Mono đóng gói cục bộ, `tabular-nums` cho số liệu, liều lượng, tiến độ và đồng hồ. Không tải font hay tài nguyên từ CDN.

### Chế độ hiển thị và điều hướng

| `theme` | `surfaceMode` | Khung và thống kê | Vùng `.ash-paper-surface` |
| --- | --- | --- | --- |
| `dark` | `hybrid` | Obsidian Slate | Ivory, chữ tối |
| `dark` | `uniform` | Obsidian Slate | Nền tối, chữ sáng |
| `light` | Cả hai | Ivory | Ivory. Giữ lựa chọn bề mặt cho lần chuyển về tối |

- Giữ `ash-color-scheme`, `data-theme`, meta `color-scheme` và `set_system_bar_theme(theme)`. Chỉ gọi lệnh Android khi khởi tạo hoặc đổi theme. Giữ các selector `:where(:root:has(> head > meta[name="color-scheme"][content="dark"]))` và dạng `light` tương ứng. Không dùng `:root[data-theme=...]`.
- Lưu riêng `ash-surface-mode` và áp dụng `data-surface-mode` trên phần tử gốc và AppShell. Ưu tiên lựa chọn hợp lệ đã lưu. Nếu thiếu hoặc sai, lúc khởi tạo dùng `hybrid` từ 768px trở lên và `uniform` dưới 768px. Nếu bị chặn lưu trữ, vẫn cho đổi trong phiên.
- Sidebar Desktop rộng 240px khi mở và 52px khi thu gọn. Dùng `autoCollapseSidebar` khi vào Workbench Split View và khôi phục lựa chọn trước đó khi thoát. Ở Chặng 3, ôn thẻ ảnh dùng cùng cơ chế thu gọn.
- Trên Mobile, vùng chạm của nút, tab và điều khiển tương tác tối thiểu **48 × 48 dp**. Kiểm tra nhãn tiếng Việt dài, safe area, bàn phím và thanh điều hướng dưới. Phím tắt phải bỏ qua `event.isComposing`, `event.keyCode === 229` và vùng đang nhập liệu, kể cả `contenteditable`.

### Trạng thái tương tác

| Trạng thái | Hành vi cần kiểm tra |
| --- | --- |
| Focus và hover | Focus bàn phím có viền rõ trên cả nền tối và giấy. Hành động dùng được bằng chạm và bàn phím ngay cả khi không có hover |
| Đang chọn và vô hiệu hóa | Thể hiện lựa chọn bằng nhãn, viền và thuộc tính phù hợp như `aria-pressed`. Điều khiển bị khóa không nhận thao tác hoặc hiệu ứng hover |
| Đang tải | Hiển thị tiến trình phù hợp, chặn gửi lặp. Không báo số 0 hoặc trạng thái thành công khi dữ liệu chưa về |
| Lỗi | Nêu rõ phần chưa đọc được, giữ lựa chọn và cho thử lại khi có thao tác tương ứng |
| Dữ liệu trống | Phân biệt chưa nhập học liệu, đã ôn hết, chưa đọc sách và bộ lọc không có kết quả. Đưa ra hành động kế tiếp phù hợp |

## 2. Phạm vi triển khai

**Wave 1–3 chỉ sửa giao diện và kiểm thử frontend.** Dùng các DTO và lệnh Tauri hiện có. Giữ nguyên Rust, IPC, SQLite Schema v1 (`user_version = 1`), tính bất biến của `question_revisions`, lịch FSRS-5, đồng bộ và ranh giới lưu trữ. Không sửa logic của [PdfPageCanvas](../../src/features/library/PdfPageCanvas.tsx).

Chỉ hiển thị dữ liệu cá nhân có nguồn xác định. Bỏ `Peer Accuracy`, `Peer Avg`, avatar, chuông và đồng hồ phiên giả trong mockup. Dùng “Nhập giáo trình PDF” cho thao tác nhập sách. Không quảng bá EPUB, OCR hoặc chức năng chưa có. Ứng dụng phục vụ học tập, luôn tuân thủ `non-CDS`.

### Wave 0 — Mốc đối chiếu đã nghiệm thu

Mã P0 `62c5488` đã có trong `f841e41`. [Báo cáo nghiệm thu ngày 13/12](../benchmarks/v1.0.x-hardening-gate-report.md) ghi nhận `SLICE4_VERIFY_PASS=True`, Windows gửi 170 sự kiện và nhận lại 9 sự kiện qua Drive. Windows đối chiếu metadata 6/6 sách. Xiaomi M2012K11AG thử một sách 649,27 MiB. Chưa kiểm chứng nhập đồng thời cả 6 PDF qua Multi-SAF trên Xiaomi.

### Wave 1 — Token, AppShell và Cài đặt

- Phạm vi gồm [tokens.css](../../src/styles/tokens.css), [App](../../src/App.tsx), [AppShell](../../src/app/AppShell.tsx), [SettingsView](../../src/features/settings/SettingsView.tsx) và [kiểm thử AppShell](../../src/app/AppShellAndPalette.test.tsx). Giữ các sửa lỗi P0, đặc biệt việc mở lại Học liệu sau khi đổi tab và chọn ZIP theo nền tảng.
- Áp dụng bảng màu mới, gồm nền nút `#C35039` và viền chọn `#C8553D` độc lập. Dùng nhóm Hiển thị trong Cài đặt → Chung để thử **Giấy ngà / Thuần tối**. Khi giao diện sáng, giải thích lựa chọn sẽ có hiệu lực lúc chuyển về tối.
- Trên `top-crumb`, giữ Tìm nhanh và hiển thị trạng thái từ `sync_get_status`. Ánh xạ `disabled` → Ngoại tuyến, `ready` → Google Drive khi đã cấu hình và còn phiên đăng nhập, `pausedAfterRestore` → Drive tạm dừng, `authRequired` → Drive cần đăng nhập, `error` → Lỗi đồng bộ Drive. Nếu `ready` thiếu cấu hình, hiện Ngoại tuyến. Nếu có cấu hình nhưng thiếu phiên, yêu cầu đăng nhập.
- Trong lúc chờ, hiện “Đang kiểm tra Drive…”. Nếu truy vấn thất bại, hiện “Chưa rõ trạng thái Drive”. Tại tab Đồng bộ & Sao lưu, dùng trạng thái của chính tab và đọc lại khi rời tab. Bỏ kết quả cũ trả về muộn. Trạng thái sẵn sàng không xác nhận vừa đồng bộ thành công hay đang có mạng.

### Wave 2 — Tổng quan và Thiết lập phiên

Đã kiểm tra ngày 13/12 trên bản build frontend bằng Edge với dữ liệu mô phỏng. [HANDOFF](../HANDOFF.md) ghi phạm vi kiểm thử, phiên bản bundle và các bước còn lại trên ứng dụng đóng gói.

**[Tổng quan](../../src/features/dashboard/DashboardView.tsx) và [biểu đồ](../../src/features/dashboard/DashboardCharts.tsx) · [Mockup 06](./mockups-v2/06-desktop-home-dashboard.jpg)**

- Đặt Hàng đợi FSRS và Đọc tiếp giáo trình trên hai thẻ Ivory. Mở đúng sách, đúng trang. Giữ các lối vào phiên đang dở, Thẻ ghi nhớ, Học liệu và tiến độ từng chuyên đề từ `DashboardSnapshot`.
- Tách tổng số MCQ đến hạn khỏi số câu của lượt ôn nhanh. Nút khởi tạo Tutor với `pool: 'dueSrs'` và `questionLimit: 20`. Nếu có hơn 20 câu, nhãn nút chỉ hứa ôn tối đa 20 câu.
- Heatmap mặc định 12 tuần trên mọi màn hình. Lấy 84 ngày cuối của `heatmap26w` theo ngày địa phương đến hết hôm nay, giữ tùy chọn 26 tuần (182 ngày). Chỉ dùng `weekIndex` và `weekdayMon0` để đặt ô sau khi chọn ngày. Lọc trước theo số tuần lịch có thể mất ngày ở tuần đầu. Dùng nền trung tính cho ngày trống và thang xanh đơn sắc đậm dần cho ngày có hoạt động.
- Dùng 7 phần tử `forecast7d`, phân biệt QBank và thẻ. `totalDue` của hôm nay đã gồm `forecastOverdueCount`. Chú thích số quá hạn như một phần của tổng. Chưa có mục tiêu cá nhân nên không tô Terracotta để báo quá tải.

**[Thiết lập phiên](../../src/features/workbench/StudySetupPanel.tsx) · [Mockup 07](./mockups-v2/07-desktop-study-session-setup.jpg)**

- Desktop đặt preset và bộ lọc trên giấy bên trái, tóm tắt phiên và các nhóm câu hỏi trên nền Obsidian bên phải. Dưới 768px, xếp các thẻ của cả hai màn hình Wave 2 thành một cột.
- Preset điền giá trị gợi ý. Người học vẫn đổi được Exam/Tutor, chọn nhiều độ khó 1–5 hoặc Tất cả, đặt số câu nguyên dương tùy chỉnh và lưu lại preset. “Tất cả câu đến hạn” dùng `pool: 'dueSrs'` và `questionLimit: null`. Giữ giá trị `null` khi mở lại preset.
- Dùng [hợp đồng frontend](../../src/lib/tauriApi.ts) cho bốn nhóm bấm chọn bên dưới. Chọn một nhóm tại một thời điểm, dùng `all` để trở về Tất cả. Các nhóm có thể giao nhau, không cộng các số đếm thành tổng.

| Nhãn | `QuestionPoolFilter` | Số câu từ `QBankFilterCatalog` |
| --- | --- | --- |
| Chưa làm | `unanswered` | `unansweredCount` |
| Đến hạn FSRS-5 | `dueSrs` | `dueSrsCount` |
| Làm sai gần nhất | `incorrect` | `incorrectCount` |
| Đã gắn cờ | `flagged` | `flaggedCount` |

- Ghi rõ số đếm theo nhóm hoặc chuyên đề. Khi kết hợp bộ lọc, chỉ cảnh báo thiếu nếu giới hạn trên đã biết thấp hơn số câu muốn lấy. Ví dụ, nhóm có 12 câu thì không thể đáp ứng yêu cầu 20 câu. Không coi số theo nhóm là số khớp chính xác sau khi lọc thêm độ khó. Khi giữ trọn ca, số câu thực tế có thể khác giới hạn yêu cầu.
- Giữ hai công tắc `keepCaseOrder` và `shuffle`. Giữ cách chấm của [phiên học hiện tại](../../crates/ash-core/src/qbank/session.rs), Tutor cập nhật FSRS khi chấm từng câu, Exam cập nhật khi nộp. Không hiển thị công tắc tắt FSRS trong Wave 2.

### Wave 3 — Bàn học, Monitor và Thư viện

- **[Mockup 01](./mockups-v2/01-desktop-workbench-pdf-split.jpg)** · Áp dụng nền giấy cho [đề](../../src/features/workbench/WorkbenchQuestionPane.tsx), [giải thích](../../src/features/workbench/WorkbenchExplanationPanel.tsx) và khung ngoài trang PDF. Giữ Strict Exam Isolation, khóa bước ca tuần tự, chấm FSRS và phím tắt. Không để lộ đáp án, gợi ý hay giải thích trước khi được phép.
- **[Monitor](../../src/features/workbench/BedsideVitalsBar.tsx)** · Chỉ hiển thị trường có dữ liệu từ `BedsideVitals` của câu hỏi. Ẩn dải nếu tắt hoặc không có giá trị. Không suy diễn số liệu hay dựng dạng sóng từ các giá trị rời rạc.
- **[Mockup 05](./mockups-v2/05-mobile-android-3screen-showcase.jpg)** · Giữ [Kệ sách](../../src/features/library/LibraryBookshelf.tsx) hai cột ở 390–412dp. Tinh chỉnh [thanh công cụ PDF](../../src/features/library/PdfReaderToolbar.tsx) và [bảng dẫn chứng Mobile](../../src/features/knowledge/MobileEvidenceSheet.tsx). Giữ nguyên render canvas, chọn chữ, tọa độ highlight và `pdf-link-hotspot` của PDFium.

**Nghiệm thu ngày 13/12 tại `942d539`.** PO chọn Android giả lập API 35 thay Xiaomi cho Wave 3. Đã thử hai cột sách ở 390 và 412 dp, ba chế độ bề mặt, đổi bên và khôi phục sidebar khi đóng Split View. Từ 768 đến 1023px, mục lục mở theo yêu cầu để giữ chỗ cho trang PDF. Thanh công cụ dùng danh sách tỷ lệ khi khung đọc rộng tối đa 700px. Dải Monitor chỉ trình bày dữ liệu nguồn, kể cả khi câu hỏi chỉ có xét nghiệm. Xem [kết quả và giới hạn kiểm thử](../HANDOFF.md).

### Sau Wave 3 — Mục tiêu ôn, bộ lọc và luyện nháp

[Đặc tả ngày 13/12](../specs/2026-12-13-post-wave-3-study-filters-goals-and-practice-design.md) mô tả hợp đồng dữ liệu, tương thích ngược, tác động đến đồng bộ và kiểm thử. PO đã duyệt đặc tả riêng. Các thay đổi sau Wave 3 bổ sung IPC cho đếm câu và luyện nháp, giữ SQLite Schema v1. Xem [phạm vi kiểm thử](../HANDOFF.md).

| Yêu cầu | Hành vi đã triển khai |
| --- | --- |
| Mục tiêu ôn hằng ngày | Lưu riêng trên thiết bị. Báo khi tổng dự báo từng ngày vượt mục tiêu, đã gồm quá hạn trong hôm nay. Chưa đặt thì không cảnh báo |
| Lọc “Đã thành thạo” và đếm tổ hợp | Hai lượt gần nhất đều đúng trên revision hiện hành. Đếm giao của nhóm, chuyên đề, bài và độ khó trước giới hạn. Chỉ gom những bước ca đã khớp |
| Luyện nháp không cập nhật FSRS | Giữ nháp trong bộ nhớ Rust, mất khi tiến trình kết thúc. Cách ly lịch sử, thống kê và đồng bộ ngay cả khi Exam tự nộp. Cram ở Chặng 3 dùng lại quy tắc cách ly |

### Wave 4 — Tính năng mới theo từng chặng

Mỗi chặng chỉ bắt đầu khi chặng trước đạt nghiệm thu và đặc tả riêng đã được duyệt. Giữ các yêu cầu chi tiết của [lộ trình hậu-v1](../specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md).

[Chặng 2 đã được PO duyệt](../specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) dùng tìm theo cụm, xem trước không ghi vị trí đọc và mở đúng vùng khớp. Chặn cả Exam chính thức và Exam nháp. Đã thử trên 13.078 trang với cache trên đĩa của Windows Portable và Android giả lập API 35. Đạt ngưỡng tìm kiếm và sao lưu khi đo riêng từng nền tảng. Theo dõi một lượt Windows vượt 1 giây khi chạy đồng thời với giả lập. Xem [kết quả và giới hạn](../HANDOFF.md).

[Đặc tả Chặng 3 đã duyệt](../specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md) tách phân tích khỏi phiên ôn. Cram dùng phiên tạm. Thẻ ảnh có lịch riêng cho từng vùng và chỉ hiện đáp án sau khi lật. Nhãn lỗi chỉ lưu theo thiết bị. Thẻ ảnh dùng Basic và JSON phiên bản 1, giữ nguyên Schema v1. Xem [kiểm chứng trên bản QA](../specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md#8-kiểm-chứng-trên-bản-qa).

[Thiết kế Chặng 4 đã được PO duyệt tại `52f119d`](../specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) giữ banner học tập trên cả lưu đồ, bài tính và trình sửa. Người học tự chọn nhánh OSCE, đối chiếu từng bước rồi tự chấm nếu ôn theo lịch. Bản cá nhân giữ liên kết tới mẫu gốc. Giao diện chỉ hiển thị kết quả tính trên dữ liệu giả định và nguồn đã xác nhận. Bản QA `2881d9a` cho tạo học liệu cá nhân. Chưa phân phối mẫu y khoa. [Kết quả và hạng mục còn mở](../HANDOFF.md) ghi riêng một lượt tạo ZIP Android vượt ngưỡng.

| Chặng và mockup | Phạm vi | Bằng chứng nghiệm thu cần có |
| --- | --- | --- |
| Chặng 2 · `v1.1` · [02](./mockups-v2/02-desktop-cross-book-search-modal.jpg), [05](./mockups-v2/05-mobile-android-3screen-showcase.jpg) | Mở rộng [Tìm nhanh](../../src/app/CommandPalette.tsx) với Cross-Book FTS5, xem trước và mở đúng trang trong 6 giáo trình | Tìm tiếng Việt có và không dấu, tiếp tục lập chỉ mục sau gián đoạn. Cache `pdf_search_cache.sqlite` tái tạo riêng trong thư mục DB cục bộ, loại khỏi sao lưu và Drive |
| Chặng 3 · `v1.2` · [03](./mockups-v2/03-desktop-flashcard-image-occlusion.jpg) | Image Occlusion từ PDF, Weak-Spot, Leeches, Cram và Error Taxonomy | Vùng hỏi che kín 100% (`opaque`), ẩn đáp án và Clinical Pearl tới khi bấm Hiện đáp án hoặc Space. Tách phân tích khỏi phiên ôn, kiểm tra Cram không làm lệch FSRS |
| Chặng 4 · `v1.3` · [04](./mockups-v2/04-desktop-osce-crisis-calculator.jpg), [05](./mockups-v2/05-mobile-android-3screen-showcase.jpg) | Lưu đồ OSCE và Sổ tay Công thức/Thuốc có mẫu trích dẫn nguồn, cho chỉnh sửa và đồng bộ qua Drive | Banner `non-CDS` luôn hiện “Phục vụ học tập, không thay thế phác đồ lâm sàng”. Dùng hệ mét (`cm`, `kg`), kể cả Devine IBW. Kiểm tra nguồn, chỉnh sửa và đồng bộ trên cả hai nền tảng |

## 3. Nghiệm thu và khôi phục

Mỗi Wave dùng nhánh riêng và các commit tách biệt. Ghi kết quả, mốc mã nguồn, bản build đã dùng và phần chưa thử vào [HANDOFF](../HANDOFF.md). Chỉ đánh dấu hoàn thành khi đạt các kiểm tra của đợt đó.

| Cổng | Kiểm tra bắt buộc |
| --- | --- |
| Wave 1 | `npx tsc --noEmit` và toàn bộ Vitest. Kiểm tra tương phản chữ và nút ở ba chế độ trên Tổng quan, Bàn học, Thư viện, Thẻ ghi nhớ và Cài đặt. Thử lưu, tải lại, bộ nhớ bị chặn, đổi tab Đồng bộ, mở lại Học liệu và phím tắt khi gõ Telex/VNI. PO duyệt Windows Portable và Android giả lập API 35 ngày 13/12. Chỉ đổi theme mới làm đổi cờ status/navigation bar |
| Wave 2 | Chạy lại TypeScript, Vitest, tập trung `DashboardView.test.tsx` và `WorkbenchView.test.tsx`. Thử heatmap 84/182 ngày khi hôm nay là thứ Hai và Chủ nhật, 7 ngày có quá hạn, kho trống, hơn 20 MCQ đến hạn, preset tùy chỉnh, lọc thiếu câu và không có kết quả. Kiểm tra Desktop ≥ 1280px và Mobile 390–412dp |
| Wave 3 | `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, TypeScript và Vitest gồm `PdfReaderPane.test.tsx`. Thử Tutor, Exam, ca tuần tự và câu có/không có sinh hiệu. Mở và tương tác Windows Portable, kiểm tra APK trên Android giả lập API 35 theo quyết định PO, không tràn ngang, vùng chạm điều khiển ≥ 48 dp (132 px ở 440 dpi, 126 px ở 420 dpi). Trên PDF 649,27 MiB thử chọn chữ, highlight, mở liên kết và quay lại |
| Wave 4 · Chặng 2 | Theo [Mục 7 của đặc tả](../specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md), đo p95 Rust dưới 15 ms gồm trích đoạn, sao lưu tự động dưới 1 giây, thử tiếp tục lập chỉ mục, thay kho, cách ly Exam, mở đúng vùng và kiểm tra cache không vào ZIP hoặc Drive trên kho 6 sách |
| Wave 4 · Chặng 3 (nhánh QA) | Theo [Mục 7](../specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md), kiểm tra ngưỡng, cách ly Cram, lịch sử đổi đáp án, từng pixel vùng che, ZIP và Drive giả lập, tương thích DB v1 và hiệu năng Chặng 2 |
| Wave 4 · Chặng 4 (QA `2881d9a`) | Theo [Mục 7](../specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md#7-kế-hoạch-triển-khai-và-nghiệm-thu-sau-khi-duyệt), kiểm tra nguồn, banner, thời gian từng bước, FSRS, đơn vị, cách ly Exam, xung đột Drive và phục hồi trên cả hai nền tảng |
| Chuẩn bị UI v2 0.2.0 | [Danh sách việc và kết quả kiểm tra](../benchmarks/2026-12-13-ui-v2-release-readiness.md). Kiểm tra chụm hai ngón, cuộn một ngón, nhập liệu trong trình đọc, chọn tệp SAF, tiến trình tải sách và hủy chờ đăng nhập Windows. Đối chiếu JS/CSS, phiên bản 0.2.0 và mã Android 2000 giữa các tệp. Bộ 0.2.0 R1 có đủ 7 mục theo [hồ sơ duyệt](../benchmarks/2026-12-13-ui-v2-content-review.md). |
| Trước phát hành | Đã thử ARM64 và Drive thật trên bộ trước R1. R1 đã nâng cấp trên giả lập cùng mã 2000. Kiểm tra ba chế độ, hai thanh hệ thống, vùng chạm, Học liệu, bộ gõ, trình đọc màn hình và thời gian sao lưu trên thiết bị. Làm theo quy trình build trong HANDOFF, chạy `verify-slice4-release.ps1` đạt `SLICE4_VERIFY_PASS=True`. Kiểm tra APK cả hai ABI bằng `apksigner verify`, căn chỉnh 16 KiB, quyền Android, không lộ Desktop Client Secret, không có CDN/font ngoài. Thử học và đọc khi mất mạng |

**Khi có lỗi**

- Nếu nền giấy gây chói, chọn **Thuần tối**. Nếu sai màu hoặc cờ hệ thống, kiểm tra riêng token bề mặt và hợp đồng theme.
- Nếu lỗi vùng chạm hoặc tràn ngang, thu hẹp sửa đổi vào component và breakpoint gây lỗi. Nếu chọn chữ hoặc liên kết PDF bị lệch, hoàn tác thay đổi khung ngoài và kiểm tra lại trên sách thật.
- Nếu có hồi quy chức năng, dừng chuyển Wave và dùng `git revert` cho commit gây lỗi. Bảo toàn thay đổi chưa commit và dữ liệu người dùng. Kiểm tra diff từng Wave 1–3 để phát hiện thay đổi ngoài phạm vi trong `crates/`, `src-tauri/` và `PdfPageCanvas.tsx`.
