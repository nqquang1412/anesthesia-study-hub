# ASH UI v2.1 · Báo cáo quyết định cho Product Owner

> [Wave 6 · 14/12/2026](wave-6/REPORT.md). Đã tối ưu Thiết lập phiên học và Cài đặt theo lựa chọn của PO. Đạt kiểm thử Windows, Android giả lập và hồi quy Wave 0–5. Chưa commit, push hay phát hành.

> [Chốt Wave 5 cho sử dụng cá nhân · 14/12/2026](wave-5/close/REPORT.md). G3, G5 đạt phạm vi PO duyệt. G6 đạt theo hai phiếu nội bộ cùng do Codex chấm. Không có hai người đánh giá độc lập hoặc quan sát người học. Đây là mốc trước Wave 6.

14/12/2026 · R1 0.2.0 đối chiếu với main fdd4191 · **Đã kiểm [Wave 0](wave-0/REPORT.md), [Wave 1](wave-1/REPORT.md), [Wave 2](wave-2/REPORT.md), [Wave 3](wave-3/REPORT.md) và [Wave 4](wave-4/REPORT.md) trên Windows và Android giả lập. [Tái kiểm Wave 5 sau vá](wave-5/recheck/REPORT.md) đạt cổng QA, có thêm Xiaomi ARM64. Xem kết quả chốt ở trên.**

**Đã triển khai Wave 0–3 trên cây làm việc.** Trên Windows, Bàn học giữ thanh điều hướng khi thu cửa sổ và tự chọn cách mở nguồn theo phần diện tích còn lại. Trình đọc PDF giữ trang khi đổi bố cục. Android giữ bốn tab và thử nút **Thêm** để mở OSCE hoặc Cài đặt. Trong phiên học, vùng nội dung dành chỗ cho nút lật và chấm. Khung PDF gọn hơn và thu lại theo bàn phím. Đã thống nhất cỡ điều khiển, hành vi hộp thoại, nền đọc và màu theo vai trò. Ưu tiên bảo vệ lần nộp thi, bỏ nháp, khôi phục và thao tác khi học trên điện thoại. Giữ ba chế độ giao diện, Ivory, Slate, Terracotta, Inter, JetBrains Mono, luồng học ngoại tuyến và các ranh giới non-CDS. Có đủ bằng chứng để thay đổi cấu trúc một số màn hình. Chưa có cơ sở thay toàn bộ UI v2.

**[Xem ảnh gốc cạnh phương án mới](comparisons/index.html)** · **[Mở phòng thử](prototypes/index.html)** · [Danh mục mười phương án](DESIGN-CONCEPTS.md)

Mở các tệp HTML bằng Chrome hoặc Edge từ thư mục dự án. Bấm **ASH A1** để đổi màn hoặc giao diện. Để thử lỗi quan trọng nhất, vào **Thi thử**, chọn một đáp án, bấm **Nộp bài**, nhấn **Esc**, rồi kiểm tra đáp án và đồng hồ. Để thử thẻ ảnh, chọn **B1** rồi **Hiện đáp án**. Dữ liệu và thao tác ghi đều mô phỏng, không cần đăng nhập hay kết nối mạng.

## Phát hiện trước khi triển khai

| Phát hiện | Hậu quả và lựa chọn |
|---|---|
| **Một P0 xác nhận.** Nút nộp Exam đi thẳng đến lệnh kết thúc. Test hiện hành cũng mong đợi một click gọi IPC đúng một lần. | Lỡ bấm thì không còn tiếp tục thi. Thêm [xác nhận có số bỏ trống, gắn cờ và giờ còn lại](screenshots/confirm.png). Mặc định trở về bài, đồng hồ vẫn chạy, hết giờ tự nộp theo Rust. |
| Bỏ nháp trực tiếp, khôi phục ZIP sau khi chọn, có cả đường khôi phục trong công cụ QA. | Đưa vào cùng Wave 0. Bảo vệ trước thao tác, tách chẩn đoán. Cần xác nhận riêng nếu muốn xem đúng tệp trước khi thay kho. Chưa thử mất dữ liệu thật. |
| Nút lật/chấm không xuất hiện ở khung đầu của ảnh Android. Tutor có hai tầng điều hướng. | Sửa ngay vì tác vụ lặp liên tục. Xếp P1 vì chưa chứng minh không thể cuộn tới nút. Nếu không tiếp cận được trong luồng hỗ trợ thì chặn phát hành. |
| Alt+5 sai, Alt+6 thiếu, Cloze còn sau chuyển màn và bước khóa thiếu đường về. | P1 có đường vòng. Dùng chung một bản đồ điều hướng, giữ đúng nguồn nháp và đưa về bước hợp lệ. |
| Nút 32/36/42/48 lẫn nhau, toolbar xuống hàng, OSCE bị chia ba cột. | Đồng bộ theo vai trò và phương thức nhập. Tách nguồn khỏi nội dung chính và chỉ ghim khi đủ diện tích. |

**Điều chỉnh audit cũ**. Chín window.confirm đang có bước bảo vệ, cần Việt hóa và quản lý focus. Ở 800/1024, PDF không thấy ngay nhưng mã có đường cuộn. Không ép minWidth 960. Ảnh mất chữ ở mép cần kiểm khâu crop và blob, chưa đủ căn cứ quy cho CSS. Không giảm sáng hoặc đảo màu ảnh. Rust chặn cờ sau nộp, nên hoãn đổi nghiệp vụ. Giữ dữ liệu và văn bản gốc kể cả khi nhãn giải thích bị lặp.

## Phương án nên chọn

| Nhóm | Phương án ưu tiên | Phần đánh đổi và lựa chọn thay thế |
|---|---|---|
| A · Bàn học | [A1 · Đề cạnh nguồn](screenshots/A1.png) khi đủ rộng và người học cần tra. | [A2 · Nguồn theo yêu cầu](screenshots/A2-open.png) thêm một thao tác nhưng dành trọn chiều rộng cho đề. Chọn A2 ở 960. |
| B · Điện thoại | [B1 · Focus](screenshots/B1.png) trong phiên, prompt trước ảnh và dock dưới. | [B2 · Điều hướng liên tục](screenshots/B2.png) dễ thấy đích hơn, tốn thêm 59 CSS px ở 390 × 844. Giữ điều hướng đầy đủ ngoài phiên. |
| C · PDF | [C1 · Mục lục tùy chọn](screenshots/C1.png), toolbar chính một hàng. | [C2 · Đọc toàn trang](screenshots/C2.png) dành nhiều chỗ cho sách nhưng thanh nổi có thể che chữ. |
| D · OSCE và Sổ tay | [D1 · Danh mục và chi tiết](screenshots/D1.png) để tra. | [D2 · Từng bước](screenshots/D2.png) giảm gợi ý khi luyện, thêm thao tác về danh mục. Giữ nguồn và cảnh báo. |
| E · Studio | [E1 · Kéo trực tiếp](screenshots/E1.png) và luôn có [E2 · Tọa độ](screenshots/E2.png). | Chi phí kiểm zoom, hủy kéo, độ kín mask cao hơn. Bảng số cho độ chính xác và đường thao tác không cần kéo. |

## Điều đã đo và điều chưa thể kết luận

- Kiểm kê 120 PNG gốc, 116 SHA-256 riêng biệt. Hai ảnh mang tên Reader tối là kệ sách. Đã rà mã và chạy TypeScript, Vitest **169/169 đạt**. Đây là mốc trước khi triển khai. Bản Wave 0 đạt **182/182**. Bản Wave 1 đạt **188/188**.
- Prototype thực chạy Chrome, **10 phương án, 22 ảnh, 26 kiểm tra tương tác, 390 cấu hình bố cục**. Không thấy tràn ngang ở document trong tập đo. **48/48** trạng thái dock có tâm nút nhận đúng đích và cạnh ít nhất 48 CSS px. Ở 390 × 844, thẻ B1 còn 722 px cho nội dung, B2 còn 663. Ở 960 × 640, [ép chia đôi](screenshots/probe-960.png) làm nhãn hình mẫu còn 10,4 px. [Mở nguồn riêng](screenshots/A1-960.png) thuận lợi hơn về diện tích.
- Kỳ vọng giảm nộp nhầm, cuộn tìm nút và chuyển ngữ cảnh. Chưa đo tốc độ học, mệt mỏi, lỗi chạm thực hay cải thiện điểm. Không dùng số liệu của fixture để tuyên bố mức tăng so với R1.
- Trong đợt thiết kế QEMU thoát 0xC0000135. Đã khắc phục trong môi trường QA cô lập và chạy ứng dụng trên Windows và AVD Android 15. [Kết quả và giới hạn sau Wave 0](wave-0/REPORT.md) gồm kiểm tra DB, sao lưu, Drive mô phỏng, Gboard và cây tiếp cận. Chưa thử trên thiết bị Android thật.

| Chỉ số | Mốc audit R1 | Mục tiêu | Kết quả sản phẩm mới |
|---|---:|---:|---|
| Desktop | 70,4 | ≥90 | Chưa chấm |
| Android | 66,0 | ≥85 | Chưa chấm |
| Design System | 82,0 | ≥82 và không giảm khi chấm cặp | Chưa chấm |
| Responsive Desktop | 72,0 | So riêng, không mất đường thao tác | Chưa chấm |

## Trình tự và nội dung cần PO quyết

**Wave 0** bảo vệ thao tác → **1** thành phần chung → **2** Desktop và Reader → **3** phiên mobile → **4** OSCE, Studio và phần còn lại → **5** tái kiểm độc lập. Mỗi task có test hành vi, ảnh, tiếp cận và đường hoàn tác riêng. Giữ R1 nguyên vẹn. Hồi quy nghiêm trọng phải dừng, không dùng điểm tốt bù rủi ro.

1. **Hoàn tất 0A–0F, 1A–1C, 2A–2D và 3A–3C.** Xem [kết quả Wave 3 và hồi quy](wave-3/REPORT.md) trước khi quyết định về Wave 4.
2. **PO đã chọn thử nút Thêm bên cạnh bốn tab Android ngoài phiên học.** Đã kiểm tra sáu đích, Back và focus. Việc người học có dễ tìm thấy các đích này cần được đánh giá khi dùng thực tế.
3. **Có cần đặc tả riêng cho bước xem và xác nhận tệp ZIP trước khi ghi không.** Khuyến nghị có. Thay đổi IPC cần duyệt riêng, chưa thuộc quyền triển khai hiện tại.

## Hồ sơ kỹ thuật

[Hiện trạng repo](REPOSITORY-ANALYSIS.md) · [Kiểm chứng từng lỗi](AUDIT-VALIDATION.md) · [Nghiên cứu nguồn](DESIGN-RESEARCH.md) · [Phương án và chi phí](DESIGN-CONCEPTS.md) · [Đặc tả luồng](DESIGN-SPEC.md) · [Responsive](RESPONSIVE-SPEC.md) · [Quản trị component](COMPONENT-GOVERNANCE.md) · [Task theo Wave](IMPLEMENTATION-PLAN.md) · [Rubric và cổng nghiệm thu](ACCEPTANCE-CRITERIA.md) · [Hồi quy](REGRESSION-STRATEGY.md) · [Nhật ký quyết định](DESIGN-DECISIONS.md)
