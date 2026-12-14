# Nhật ký quyết định đề nghị

> [Wave 6 · 14/12/2026](wave-6/REPORT.md). Đã tối ưu Thiết lập phiên học và Cài đặt theo lựa chọn của PO. Đạt kiểm thử Windows, Android giả lập và hồi quy Wave 0–5. Chưa commit, push hay phát hành.

**14/12/2026 · PO chọn thử nút Thêm cạnh bốn tab ngoài phiên học.** Mở OSCE & Sổ tay hoặc Cài đặt từ nút này. Trong phiên dùng phương án B1. Đã kiểm trên [bản QA Wave 3](wave-3/REPORT.md) và kiểm lại trong [Wave 4](wave-4/REPORT.md). [Tái kiểm Wave 5 sau vá](wave-5/recheck/REPORT.md) đạt cổng QA, có thêm Xiaomi ARM64. [Chốt Wave 5 theo phạm vi cá nhân](wave-5/close/REPORT.md).

Các đề xuất dưới đây ghi lại thời điểm thiết kế trước triển khai. Xem [bảng so sánh](comparisons/index.html).

## Đề xuất ban đầu cho PO

| Quyết định | Khuyến nghị | Nếu chưa duyệt |
|---|---|---|
| Phạm vi bước tiếp | Chỉ cho phép Wave 0 sau khi duyệt, ưu tiên 0A và kiểm lại 0C. Xem lại kết quả gate trước khi mở Wave 1–5. | Dừng ở tài liệu và prototype. |
| Điều hướng và bề mặt | Cho phép thử B1 ẩn chrome trong phiên, thử Thêm cạnh 4 tab ngoài phiên, chuyển Hybrid sang vai trò đọc dài, bỏ giấy ở Settings. Đây là thay đổi so với [quyết định v2](../../mockups-v2/README.md). | Giữ bốn tab cũ, thêm đường qua menu hiện có. Chỉ xử lý khả năng tiếp cận nút và safety. |
| Phạm vi khôi phục | Cho lập đặc tả riêng về xác nhận đích ZIP giữa chọn và ghi nếu cần bảo vệ tới từng tệp. Trước mắt dùng cảnh báo trước picker và loại đường QA khỏi UI thường. | Không bổ sung IPC hoặc hành động khôi phục từng dòng. Nêu hạn chế chọn nhầm tệp trong hồ sơ nghiệm thu. |

Gắn cờ hồi cứu không nằm trong phạm vi đề nghị. Nếu muốn thay đổi ý nghĩa cờ hoặc lưu một loại dấu mới, cần quyết định sản phẩm riêng về lịch sử và đồng bộ. Không cần PO quyết kích thước icon, tên hook hoặc chi tiết CSS.

## Những gì nhóm kỹ thuật có thể tự xác minh

| ID | Quyết định và lý do | Tín hiệu cần xét lại |
|---|---|---|
| DD01 | Bảo toàn palette, typography và hệ token v2. 16 literal nhấn ngoài tokens là dấu phân mảnh cần sửa. | Nếu chữ không đạt tương phản ở trạng thái cụ thể, đổi token theo vai trò. |
| DD02 | Phân loại lại P0 dựa vào hậu quả và khả năng phục hồi. UX-09 được test trực tiếp bằng mock. | Nếu không thể tiếp cận dock sau cuộn/Back hoặc mất dữ liệu ở đường restore, nâng P0 và chặn. |
| DD03 | A1 khi vừa, A2 khi hẹp. Không khóa 960 và không ép chia. Mẫu ép chia có nhãn 10,4 px ở 960. | Nếu PDF thật đọc tốt ở pane nhỏ hơn, hạ ngưỡng khi không mất thao tác. Nếu kém, tăng hoặc đổi fit. |
| DD04 | B1 trong phiên, menu có nhãn. Tại 390, B2 tốn 59 px cho đích ngoài tác vụ. | Nếu người học không tìm được OSCE hoặc đường về, thử nút Thêm có chữ và đo lại. |
| DD05 | C1 có TOC tùy chọn, chỉ đưa công cụ annotation ra khi chọn. Tách Tạo ảnh khỏi sheet. | Nếu khó phát hiện công cụ, đưa vào menu có chữ, xem số lần mở nhầm. |
| DD06 | D1 tra cứu, D2 luyện nhớ. Không lấy tỷ lệ 31% làm chuẩn cố định, không đoán tổng bước ở nhánh mở. | Nếu cần đối chiếu nguồn liên tục trên màn rộng, cho ghim theo ý người học. |
| DD07 | E1 đi kèm E2. Phân quyền gesture theo tool, không dùng mask trong suốt hay filter. | Nếu thao tác trực tiếp làm hở vùng hay sai tọa độ, khóa đường kéo và giữ nhập số. |
| DD08 | Tách lời giải gốc khỏi nhãn UI. Giữ ngày thật trên heatmap, không suy ra xu hướng từ một điểm. | Chỉ thay dữ liệu khi có thay đổi hợp đồng đã duyệt. |
| DD09 | Chạy HTML/CSS/JS và CDP cục bộ để thử tương tác trước. Không phụ thuộc server, mạng hoặc plugin mới. | Khi qua cổng duyệt, thay fixture bằng component thật trên bản QA rồi mới chấm. |

Mỗi quyết định phải được nối với task và biên bản kiểm lại. Vùng số còn là giả thuyết gồm chiều rộng tối thiểu PDF thật, số thao tác tiết kiệm, thời gian học, sai chạm, tần suất sử dụng, óc định hướng và mức thoải mái khi học lâu.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Bằng chứng](AUDIT-VALIDATION.md) · [Wave](IMPLEMENTATION-PLAN.md)
