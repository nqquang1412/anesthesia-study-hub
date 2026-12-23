# Bảy mockup UI v2 — Anesthesia Study Hub RS

Cập nhật ngày 13/12/2026 · [Hệ thống thiết kế và lộ trình UI v2](../2026-12-12-ui-v2-design-system-and-rollout-plan.md) · [Tiến độ và nghiệm thu](../../HANDOFF.md)

Bảy ảnh dưới đây là mẫu bố cục đã duyệt. [Nguyên mẫu cũ](../ash_rs_4pillar_prototype.html) được giữ để đối chiếu. Khi triển khai, dùng nhãn tiếng Việt và dữ liệu có thật của người học. Bỏ chỉ số so sánh cộng đồng, hồ sơ giả, chuông và đồng hồ tĩnh trong ảnh.

Hai ảnh nét vẽ [tối](../assets/anesthesia_hero_lineart_dark.jpg) và [sáng](../assets/anesthesia_hero_lineart_light.jpg) từng nằm ở `src/assets`, chuyển về đây vì ứng dụng không còn dùng; hai ảnh `anesthesia_hero_*` cùng thư mục thuộc nguyên mẫu cũ.

## Cách đọc mockup

- **Wave 1** đặt nền tảng chung cho các ảnh. Khung Obsidian Slate và vùng đọc Warm Archival Ivory dùng cùng hệ token. Khi chưa có lựa chọn hợp lệ, mặc định `hybrid` từ 768px và `uniform` dưới 768px. Giao diện sáng luôn dùng Ivory.
- **Surgical Terracotta** dùng `#C8553D` cho nhận diện và viền chọn. Nút chữ nhỏ dùng nền `#C35039` với chữ `#FFFDF9` (4,57:1). Dùng `#B84730` cho chữ nhấn trên giấy và nền nút khi hover.
- **Wave 2** đã triển khai ảnh 06 và 07 tại `07b8fdd`. Edge đã kiểm tra ba chế độ với dữ liệu thử ở 390, 412, 768, 1280 và 1440 CSS px. Xem [phạm vi nghiệm thu](../../HANDOFF.md) trước khi thử trên ứng dụng đóng gói.
- **Wave 3** đã triển khai ảnh 01 và phần Bàn học, Thư viện của ảnh 05 tại `942d539`. Đã kiểm tra Windows Portable và Android giả lập API 35 theo quyết định PO, gồm chọn chữ, tô sáng, mở liên kết và quay lại trên sách 649,27 MiB. Xem [bằng chứng nghiệm thu](../../HANDOFF.md).
- **Wave 1–3** chỉ thay đổi frontend, giữ nguyên Rust, IPC và SQLite Schema v1. Trên Mobile, vùng chạm tối thiểu 48 × 48 dp. Giữ an toàn bộ gõ Telex/VNI khi dùng phím tắt.
- **Wave 4** triển khai từng tính năng theo đặc tả riêng. [Chặng 2](../../specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) cho ảnh 02 và phần tìm kiếm của ảnh 05 đã đạt QA trên Windows và giả lập tại `1775b30`. Theo dõi sao lưu khi máy bận trước phát hành. Xem [bàn giao](../../HANDOFF.md).
- **[Chuẩn bị phát hành UI v2 0.2.0](../../benchmarks/2026-12-13-ui-v2-release-readiness.md)** bổ sung chụm hai ngón trên giấy ở ảnh 05. Trong Cài đặt → Đồng bộ, tiến trình tải sách dựa trên số byte Drive đã nhận. Nút hủy chờ đăng nhập chỉ hiện trên Windows. Ảnh 04 minh họa bố cục. Bản 0.2.0 giữ trống danh mục tích hợp vì [chưa có mẫu được duyệt](../../benchmarks/2026-12-13-ui-v2-content-review.md). Học liệu cá nhân vẫn dùng được ngoại tuyến.

## Đối chiếu theo thứ tự triển khai

| Ảnh | Đợt | Bố cục giữ lại | Điều chỉnh khi triển khai |
| --- | --- | --- | --- |
| [06 · Tổng quan](./06-desktop-home-dashboard.jpg) | Wave 2 | Hai thẻ Ivory cho Hàng đợi FSRS và Đọc tiếp giáo trình, thống kê theo chuyên đề bên dưới | Giữ lối vào phiên đang dở. Ôn nhanh tối đa 20 MCQ. Heatmap xanh mặc định 84 ngày, tùy chọn 182 ngày. Dự báo 7 ngày đã tính các mục QBank và thẻ quá hạn vào hôm nay. Chưa tô màu quá tải khi chưa có mục tiêu |
| [07 · Thiết lập phiên](./07-desktop-study-session-setup.jpg) | Wave 2 | Preset và bộ lọc bên trái, tóm tắt phiên và nhóm câu hỏi bên phải. Cả ảnh 06 và 07 dùng một cột dưới 768px | Tách preset khỏi Exam/Tutor. Chọn một trong Chưa làm, Đến hạn FSRS-5, Làm sai gần nhất, Đã gắn cờ hoặc trở về Tất cả. Hỗ trợ nhiều độ khó, số câu tùy chỉnh và Tất cả câu đến hạn. Chỉ có hai công tắc giữ thứ tự ca và trộn câu |
| [01 · Bàn học và PDF](./01-desktop-workbench-pdf-split.jpg) | Wave 3 | Sidebar 52px khi chia đôi, vùng câu hỏi và khung đọc trên giấy, dải sinh hiệu | Chỉ hiện dữ liệu có trong `BedsideVitals`, không tạo sóng giả. Giữ Strict Exam Isolation và toàn bộ logic render, chọn chữ, highlight, liên kết của `PdfPageCanvas.tsx` |
| [05 · Android](./05-mobile-android-3screen-showcase.jpg) | Wave 3 và Wave 4 | Kệ sách, QBank, bảng dẫn chứng và thanh điều hướng dưới | Wave 3 giữ hai cột ở 390–412dp, dùng “Nhập giáo trình PDF” và dành một hàng riêng cho bốn mức FSRS. Bảng dẫn chứng mở trên thanh điều hướng dưới. Tìm xuyên giáo trình thuộc Chặng 2, OSCE thuộc Chặng 4 |
| [02 · Tìm xuyên giáo trình](./02-desktop-cross-book-search-modal.jpg) | Wave 4 · Chặng 2 · `v1.1` | Tìm nhanh `Ctrl+K` với danh sách trích đoạn và xem trước trang PDF | Cross-Book FTS5 tìm tiếng Việt có/không dấu, mở đúng trang. Cache `pdf_search_cache.sqlite` tái tạo riêng, loại khỏi sao lưu và Drive |
| [03 · Flashcard Studio](./03-desktop-flashcard-image-occlusion.jpg) | Wave 4 · Chặng 3 · `v1.2` | Sidebar thu gọn, ảnh trên giấy, điều khiển ôn tập bên phải | Image Occlusion che kín 100% (`opaque`). Ẩn đáp án và Clinical Pearl tới khi bấm Hiện đáp án hoặc Space. Tách Weak-Spot, Leeches và Error Taxonomy khỏi luồng ôn. Cram giữ nguyên lịch FSRS |
| [04 · OSCE và Công thức](./04-desktop-osce-crisis-calculator.jpg) | Wave 4 · Chặng 4 · `v1.3` | Danh mục, lưu đồ, công thức và banner `non-CDS` cố định | Hiển thị nguồn, cho chỉnh sửa và đồng bộ qua Drive. Dùng hệ mét (`cm`, `kg`), kể cả Devine IBW. Luôn ghi “Phục vụ học tập, không thay thế phác đồ lâm sàng” |

Cài đặt, Đồng bộ & Sao lưu và Nhập học liệu dùng lại quy chuẩn bề mặt của ảnh 07. Wave 1 áp dụng trước cho nhóm Hiển thị trong Cài đặt → Chung.

## Chặng 2 đã triển khai theo ảnh 02 và 05

- **Ảnh 02** — Từ 1024 CSS px, danh sách trích đoạn bên trái và trang PDF bên phải. Chọn để xem trước, Enter hoặc **Mở trang** để chuyển sang trình đọc và tô tạm cụm khớp. Hiện số trang đã tải và tiến độ thực tế. Không dùng số đếm mẫu, nút lưu trích dẫn hoặc tạo ghi chú trong ảnh.
- **Ảnh 05** — Mở Tìm nhanh bằng kính lúp. Khi khung hẹp, chuyển giữa danh sách và xem trước, giữ vị trí khi quay lại. Tách thao tác này khỏi lọc tên sách trên kệ. Không thêm OCR, EPUB hay OSCE ở Chặng 2.

## Chặng 4 · Ảnh 04 và 05 · Bản QA `2881d9a`

Mở **OSCE & Sổ tay** từ thanh bên Desktop, Tổng quan hoặc Tìm nhanh. Chọn **Tạo trạm** hoặc **Sổ tay → Thêm mục**. Mục cá nhân cần xác nhận nguồn. Bộ 0.2.0 R1 có 4 lưu đồ và 3 mục Sổ tay trong bộ lọc **Mẫu tích hợp**. Bản trước R1 để trống. Xem [kết quả QA](../../specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md#8-kiểm-chứng-trên-bản-qa).

[Đặc tả OSCE và Sổ tay](../../specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) được duyệt tại `52f119d` ngày 13/12/2026. Dùng ảnh 04 để bố trí danh mục, lưu đồ và khung tham khảo. Ảnh 05 minh họa cách đọc từng bước trên điện thoại. Giữ bốn tab Android, mở từ Tổng quan hoặc Tìm nhanh. Banner **“Phục vụ học tập, không thay thế phác đồ lâm sàng”** luôn hiện trong công cụ, kể cả khi sửa hoặc xem kết quả.

- Khi luyện nhớ, chỉ mở nội dung đối chiếu sau thao tác của người học. Tự chấm theo FSRS sau khi hoàn tất lượt theo lịch. Bỏ các nút đặt trạng thái thành thạo hoặc hẹn giờ cố định trong ảnh 05.
- Dùng hệ mét và dữ liệu giả định. Không lấy số liệu, liều hay tài liệu tham khảo từ ảnh để đóng gói học liệu. Không nối kết quả công thức với chỉ dẫn điều trị.

## Chặng 3 đã triển khai trên nhánh QA cho ảnh 03

[Đặc tả Flashcard Studio đã duyệt](../../specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md) giữ bố cục ảnh và điều khiển từ 1024 CSS px, xếp dọc ở khung hẹp. Khi ôn, che đục toàn bộ vùng hỏi. Ẩn đáp án, Clinical Pearl và các mức đánh giá đến khi lật thẻ. Đặt phân tích ở màn hình riêng. Lấy số liệu và khoảng ôn từ ứng dụng, không dùng số mẫu trong ảnh.

Mở **Tổng quan → Điểm yếu** để lọc câu hay sai, câu đúng chậm hoặc thẻ khó nhớ và bắt đầu Ôn cấp tốc. Mở **Phân tích bài thi** sau khi nộp Exam chính thức để gắn nhãn lỗi. Trong trình đọc, chọn **Tạo thẻ ảnh**, cắt hình, nhập đáp án cho từng vùng rồi xác nhận. Sửa hình học từ danh sách thẻ. Khi thiếu ảnh, bỏ qua và khôi phục trước khi chấm. Xem [kết quả QA và giới hạn](../../HANDOFF.md).

## Đã triển khai sau Wave 3

[Đặc tả nghiệp vụ](../../specs/2026-12-13-post-wave-3-study-filters-goals-and-practice-design.md) đã được PO duyệt. Bảng trên ghi nhận hành vi ở mỗi Wave. Ba thay đổi sau đã có trên nhánh QA, chưa phát hành.

- **Ảnh 06** — Đặt mục tiêu theo thiết bị ngay cạnh dự báo 7 ngày. Ghi “Vượt N mục” khi tổng của ngày lớn hơn mục tiêu. Chưa đặt thì giữ biểu đồ hiện tại.
- **Ảnh 07** — Thêm “Đã thành thạo” theo hai lượt đúng gần nhất trên revision hiện hành và cho chọn bài. Tách số câu khớp bộ lọc khỏi số yêu cầu vì giữ ca có thể làm thay đổi số thực lấy.
- **Ảnh 07 và 01** — Cho chọn “Luyện nháp” khi bắt đầu Tutor hoặc Exam. Báo rõ kết quả mất khi thoát ứng dụng, ẩn thanh đổi mức FSRS và tách khỏi thống kê, đồng bộ.
