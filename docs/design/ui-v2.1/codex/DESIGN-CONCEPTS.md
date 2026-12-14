# Năm quyết định bố cục, mười phương án chạy được

Mở [phòng thử](prototypes/index.html) trực tiếp trong Chrome hoặc Edge tại checkout này. Nút **ASH A1** ở góc trên mở lựa chọn nhóm và Sáng/Tối/Hybrid. Chọn phương án mới tải lại dữ liệu ban đầu. B mô phỏng điện thoại tối đa 480 CSS px khi mở trên máy tính. Dùng menu để thử QBank, thẻ, Cloze, OSCE, tìm nhanh và thi thử. Mọi số chỉ dùng cho mô phỏng. Không nhập thông tin thật.

**Điều kiện chung**. Cùng bảng giả định 08:05, 08:10, 08:15 và hình 2.2, cùng bài tập và trạng thái gốc giữa hai phương án mỗi nhóm. Chữ Inter 16/26 cho câu, tiêu đề 24/33 hoặc 20/27 trên phone, nhãn 14, số JetBrains Mono. Mọi cặp có focus thấy được, button thay cho cử chỉ, ô cuộn riêng, stylesheet ba mặt. [Quy tắc chi tiết](DESIGN-SPEC.md) và [kích thước đo được](RESPONSIVE-SPEC.md) áp dụng cho cả mười. Ước tính là ngày công frontend gồm test component, chưa gồm QA native, backend hoặc thời gian duyệt. Hai phương án chung thành phần, không cộng thẳng.

## A · Đối chiếu ngay khi giải đề

**Thử** chọn B → Nộp đáp án → tự chấm → Cloze. Thử Thi thử → gắn cờ → Nộp bài → Esc → nộp lại. [Mặt đã chấm](screenshots/A1-answer.png) · [Xác nhận](screenshots/confirm.png). Xử lý UX-09, 11–18, R1. Hai phương án giữ đồng hồ, đề và nút, loại nguồn trợ giúp trong Exam.

| Quyết định | [A1 · Chia đôi](prototypes/index.html?case=A1&theme=hybrid) · [ảnh](screenshots/A1.png) | [A2 · Tập trung](prototypes/index.html?case=A2&theme=hybrid) · [ảnh](screenshots/A2.png) |
|---|---|---|
| Cấu trúc và diện tích | 1280 × 820 còn 632 câu, 12 tay nắm, 584 nguồn sau rail 52. Dữ liệu trước câu hỏi, nhãn đáp án riêng, nguồn cuộn độc lập. | Một bài giữa trang, không để dành cột phải. [Mở lớp nguồn](screenshots/A2-open.png) tối đa 780 px, quay lại giữ đáp án. |
| Tương tác và thích ứng | Kéo, phím mũi tên, Home/End, đổi bên, thu PDF. Hẹp dùng đường mở A2. | Focus vào dialog, Esc trả nút. Tốn thêm lượt mở và che ngữ cảnh khi tra thường xuyên. |
| Chi phí và rủi ro | Cao, 6–9 ngày. Resize gây vẽ lại PDF hoặc dời highlight. Giữ anchor, kiểm clamp và isolation. | Vừa, 3–5 ngày. Dễ mất vị trí hoặc hai lớp focus nếu mở Cloze từ dẫn chứng. |

**Chọn A1 khi có nhu cầu đối chiếu và đủ rộng, A2 khi đọc đơn hoặc hẹp**. Không tự bật nguồn chỉ vì màn hình rộng. Prototype A1 mở sẵn để so sánh. Bản tích hợp giữ lựa chọn người học.

## B · Tập trung khi học trên điện thoại

**Thử** lật thẻ, chấm, chuyển Cloze, mở menu → Luyện câu hỏi → Dẫn chứng. [Đáp án](screenshots/B1-answer.png) · [Tutor](screenshots/B1-tutor.png) · [Evidence Sheet](screenshots/B1-sheet.png) · [Tìm khi thiếu chiều cao](screenshots/B1-ime.png). Xử lý AND-01–07, UX-24, 26.

| Quyết định | [B1 · Một thanh tác vụ](prototypes/index.html?case=B1&theme=dark) · [ảnh](screenshots/B1.png) | [B2 · Duy trì các đích](prototypes/index.html?case=B2&theme=dark) · [ảnh](screenshots/B2.png) |
|---|---|---|
| Cấu trúc và diện tích | Prompt trước hình, ảnh fit, zoom riêng. 390 × 844 giữ 722 px cho main. Dock đổi Reveal thành 4 mức. | Đặt điều hướng 4+Thêm bên dưới dock. Còn 663 px, có thể chuyển phân hệ ngay. |
| Tương tác và thích ứng | Menu có đủ 6 đích, sheet có nút về. Ưu tiên ngón cái cho thao tác lặp. Trả giá bằng một bước mở menu. | Đích dễ thấy nhưng tăng nguy cơ chạm nhầm. Tại 200% hàng điều hướng cao 114 px. Ẩn khi IME làm viewport thấp. |
| Chi phí và rủi ro | Cao, 5–8 ngày. Back, focus và cuộn dài cần kiểm sau đổi mặt, tránh chấm hai lần. | Vừa, 3–5 ngày. Phải quản lý active tab của đích gián tiếp và phục hồi phiên khi chuyển nhanh. |

**Chọn B1 trong phiên**. Dùng ý tưởng Thêm của B2 khi ngoài phiên, chờ PO duyệt thay đổi bốn tab. Chưa đề xuất tắt điều hướng khi chỉ duyệt kệ.

## C · Đọc và tra nguồn

**Thử** đổi trang 17–19, đánh dấu, tô đoạn mẫu, chỉnh zoom, mở công cụ → tạo thẻ. Xử lý UX-20–23, AND-04. Bản thử là trang HTML có kích thước đo được, không thay PDFium.

| Quyết định | [C1 · Mục lục ghim](prototypes/index.html?case=C1&theme=light) · [ảnh](screenshots/C1.png) | [C2 · Đọc toàn trang](prototypes/index.html?case=C2&theme=light) · [ảnh](screenshots/C2.png) |
|---|---|---|
| Cấu trúc và diện tích | Rail 52, TOC 248, Reader 980 ở 1280. Toolbar 52. Tiêu đề chương rồi hình, chú thích và đường nguồn. | Trang giữa, Reader 1228 ở 1280. TOC theo yêu cầu. Thanh ngữ cảnh nổi gần vùng đọc. |
| Tương tác và thích ứng | Có thể tắt TOC, hẹp dùng dialog. Trang trước/sau và số trang trên cùng. Tên nút thay icon cho screen reader. | Có ngay lệnh tạo thẻ và tô. Tốn thêm thao tác khi đổi chương, thanh nổi có thể che đoạn cuối. |
| Chi phí và rủi ro | Vừa, 4–7 ngày. Cần giữ điểm đọc khi đóng TOC và đổi chiều. | Vừa, 4–6 ngày. Xung đột chọn chữ, focus cuộn và bàn phím. |

**Chọn C1 mặc định**, cho ẩn TOC như C2. Chỉ hiện công cụ annotation khi chọn. Không duy trì thanh nổi cố định của C2.

## D · Luyện và tra Sổ tay

**Thử** xem nguồn, tạm dừng, tiếp tục, đối chiếu, chuyển bước rồi mở [Sổ tay](screenshots/D1-handbook.png). UX-27–29, AND-03. Cả hai đều có non-CDS, nguồn riêng và đối chiếu do người học chủ động.

| Quyết định | [D1 · Danh mục và bước](prototypes/index.html?case=D1&theme=hybrid) · [ảnh](screenshots/D1.png) | [D2 · Từng bước](prototypes/index.html?case=D2&theme=hybrid) · [ảnh](screenshots/D2.png) |
|---|---|---|
| Cấu trúc và diện tích | Danh mục 268 cạnh nội dung 960 ở 1280. Liệt kê tên bước, nhấn bước hiện thời. Nguồn mở riêng. | Một dòng tiến độ, một tiêu đề bước, câu nhắc và hai hành động. 1228 khả dụng, chữ giới hạn 76ch. |
| Tương tác và thích ứng | Chuyển trạm nhanh, dưới 900 mở danh mục riêng. Không báo kết quả trước khi đối chiếu. Tên bước tương lai có thể gợi ý. | Hạn chế gợi ý, dễ chạm khi hẹp. Thiếu toàn cảnh và thêm một lần mở danh mục. Focus cần theo tiêu đề bước. |
| Chi phí và rủi ro | Vừa, 4–6 ngày. Đổi trạm có thể mất ghi chú chưa lưu. | Vừa, 3–5 ngày. Không được đoán số bước nếu có rẽ nhánh hoặc thay revision của lượt đang chạy. |

**Chọn D1 để xem và tra, D2 khi luyện nhớ**. Checklist ba bước cố định chỉ dành cho thử nghiệm, không suy rộng thành tiến độ phần trăm cho mọi trạm.

## E · Biên tập và ôn ảnh

**Thử** chọn Vẽ rồi kéo vùng, kéo vị trí/góc, nhập đáp án, Undo/Redo, Lưu thử → Ôn vùng đã chọn → [mặt hỏi](screenshots/E1-review.png). Trong E2 dùng Thêm vùng và chỉnh bốn số. Xử lý UX-22,24–25, AND-01.

| Quyết định | [E1 · Trực tiếp](prototypes/index.html?case=E1&theme=hybrid) · [ảnh](screenshots/E1.png) | [E2 · Theo tọa độ](prototypes/index.html?case=E2&theme=hybrid) · [ảnh](screenshots/E2.png) |
|---|---|---|
| Cấu trúc và diện tích | Khung hình 898, inspector 330 tại 1280. Số vùng lớn trên mask, điều khiển tọa độ và lưu ở cạnh. | Hình trên, form dưới, cột tối đa 880. Thứ tự đọc tuyến tính, không phải kéo để chọn. |
| Tương tác và thích ứng | Chọn/vẽ tách biệt, kéo một góc, sửa số bằng phím, zoom rồi cuộn để pan. Phone đưa form xuống dưới. | Bấm số vùng và chỉnh bốn giá trị. Dùng với phím, chạm hoặc công nghệ hỗ trợ. Chậm khi nhiều vùng và phải cuộn xem kết quả. |
| Chi phí và rủi ro | Cao, 7–11 ngày. Sai hệ tọa độ, mất pointer, thay blob, che hở. Cần thử hủy khi đa chạm. | Vừa, 3–5 ngày. Lỗi làm tròn, ô số nhỏ, IME che preview. |

**Chọn E1 với đường nhập số E2 luôn có**. Giữ E2 là đường quay về khi khóa kéo. Không dùng cơ chế che JS của phòng thử trong production.

## Giới hạn mô phỏng

Chỉ lưu state trong tab. Chọn bố cục hoặc đường dẫn sang nhóm khác có thể đặt lại phiên. Ctrl+K lọc danh sách mẫu, không chạy FTS. Tổng quan/Cài đặt là lối chọn thử. Không có thuật toán lịch, dữ liệu cá nhân, ảnh y khoa thật, crop trang bất kỳ, sửa trạm, công thức điều trị, đồng bộ, restore, xác thực hay IPC. Thử một tay, swipe thực, tuyển người dùng và mức mỏi mắt còn **Unverified**.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Bảng ảnh so sánh](comparisons/index.html) · [Quyết định](DESIGN-DECISIONS.md)
