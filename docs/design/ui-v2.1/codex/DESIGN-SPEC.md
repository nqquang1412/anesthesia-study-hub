# Đặc tả hành vi đề nghị

Phạm vi chờ duyệt. [Phòng thử](prototypes/index.html) minh họa thao tác bằng dữ liệu giả định. Các hợp đồng bất đồng bộ, lưu trữ và điều hướng dưới đây phải được kiểm riêng khi tích hợp.

## 1. Hợp đồng phiên và lớp tương tác

| Trạng thái | Hành động chính | Hành động phụ và đường về |
|---|---|---|
| Thiết lập | Bắt đầu kèm Tutor/Exam, thật/nháp, thời lượng và số dự kiến | Preset là mẫu, nhóm mẫu không tự đổi loại phiên. Báo số khớp, giới hạn và ảnh hưởng giữ ca. Không lưu nháp vào preset. |
| Tutor chưa nộp | 1–4 chọn, Enter nộp khi có lựa chọn và focus hợp lệ | Gắn cờ, gạch phương án, manh mối, Cloze, nguồn. Khóa lệnh khi đang gửi. |
| Tutor đã nộp | Xem giải thích, 1–4 sửa mức đã ghi nếu có lastLogId | Câu tiếp là lệnh riêng. Không dùng Enter lần hai tự chuyển. Hiện trạng thái cờ chỉ đọc. Không đổi review log qua UI. |
| Bước khóa | “Về bước đang mở” trỏ ordinal hợp lệ | Không tạo Cloze từ bước khóa. Giữ thao tác cấp phiên hợp lệ. Chỉ Tutor có tạm dừng nếu được hỗ trợ. |
| Exam đang thi | Chọn, gắn cờ, điều hướng theo luật ca, xem thời gian thật, mở kiểm tra nộp | Không mở Palette, giải thích, tìm kiếm, nguồn, Cloze, FSRS hay đổi phân hệ kể cả qua Back/shortcut, reload, IPC và phản hồi muộn. Nháp vẫn chịu isolation. |
| Exam đã nộp | Xem lại từng câu | Loại timer chạy. Insights riêng ở bài thật, không thay dữ liệu câu gốc. Nháp bỏ thanh chấm. |
| Thẻ | Space hoặc Hiện đáp án → bốn mức có khoảng ôn từ Rust | Khi thiếu blob có Bỏ qua và đường khôi phục, không cho chấm. Cram dùng Ôn lại/Đã nhớ, không ghi lịch. |

**Xác nhận thi**. Mở từ nút, Enter trên đúng nút hoặc thao tác tương đương đều qua một đường. Chốt ID phiên và generation. Chờ hàng ghi draft/cờ liên quan rồi đối chiếu state hiện hành. Không dùng mỗi answeredCount hoặc coi isSubmitted là đã chọn. Kiểm draftOptionOrdinal, hasDraft, lựa chọn đã chốt, bước khóa và cờ theo DTO, so với cách backend tính. Đảm bảo đã chọn + bỏ trống = tổng, cờ là tập giao. Nếu còn lệnh lỗi, không hiển thị số đoán, cho thử lại hoặc trở về. Giữ focus stopwatch và deadline đúng ngữ nghĩa cũ.

1. Hộp “Nộp bài thi?” có số đã làm, bỏ trống, cờ và thời gian còn lại. Đọc tiêu đề và hậu quả một lần. Không cập nhật live region mỗi giây. Focus “Quay lại làm tiếp”. Giữ nền inert và khóa shortcut bên dưới.
2. Esc, Back, Đóng hay Quay lại không gọi finish. Focus về trigger nếu còn hợp lệ. Không có submit mặc định của form. Chặn repeat, double click và pointer nhả xuyên nền.
3. “Xác nhận nộp bài” kiểm lại phiên, trạng thái, hạn. Chỉ một promise finish được phép đang chạy. Không đổi session từ callback cũ. Lỗi IPC giữ lựa chọn và báo rõ có thể thử lại sau khi đọc trạng thái.
4. Hết giờ khi dialog mở hoặc đang ghi phải theo cơ chế UTC của Rust. Không chờ quyết định. Đóng dialog, bỏ callback cũ, nạp kết quả một lần. Không tạo thêm review log, outbox hay FSRS. Chuyển focus sang tiêu đề kết quả. Mô phỏng [confirm](screenshots/confirm.png) chưa có race IPC.

**Bảo vệ hành động khác**. Chọn mức theo hậu quả, không bật hộp xác nhận cho mọi click.

| Hành động | Cơ chế |
|---|---|
| Kết thúc Tutor chưa xong, bỏ nháp, xóa mục/bộ, bỏ kết quả nhánh | Nêu tên, lượng bị ảnh hưởng và hậu quả. Tách Tạm dừng, Giữ nháp, Bỏ hẳn. Nút an toàn nhận focus. Giữ các bước xác nhận inline đang hoạt động tới khi thay thế đạt test. |
| Xóa vùng khi còn trong editor, xóa highlight hoặc dấu trang | Undo rõ ràng nếu đường phục hồi có thật và còn hiệu lực. Nếu không, xác nhận trước. Kiểm riêng LibrarySidebar xóa bookmark trực tiếp và history trong reader. |
| Restore ZIP, reset Drive | Nhắc thay kho và thay đổi chưa gửi trước mọi đường vào, kể cả QA. Kiểm pending mới, không coi lỗi đọc là 0. Không reset hàng đợi khi hủy. Giữ kiểm ZIP, rollback, pausedAfterRestore, cache invalidation và lựa chọn resume/reset. |
| Đề nghị khôi phục theo dòng | Chỉ sau khi kiểm được đích. Nếu tách pick/preview/commit, dùng handle tạm ràng buộc tệp, generation, hết hạn và cleanup khi hủy. Không cấp UI quyền truyền đường dẫn tùy ý mới. Trình PO riêng. |

## 2. Điều hướng và không gian học

Một danh sách đích có id, tên, icon, ordinal, điều kiện được mở, vị trí trực tiếp/Thêm. Alt+1…6 theo Tổng quan, Luyện câu hỏi, Thư viện PDF, Thẻ ghi nhớ, OSCE & Sổ tay, Cài đặt. Cùng nguồn cho nav, accessible name, tooltip và Palette. Dùng một điểm Ctrl+K trên topbar. Không làm xê dịch lệnh khi đồng bộ thay đổi. Palette giữ Xóa và Đóng tách nghĩa, số kết quả ngay sau ô tìm, chỉ gợi ý Enter khi có đích hợp lệ, không xử lý Enter trong composition. Giữ kết quả và focus khi đóng preview. Android Back ưu tiên IME, dialog con, sheet, drawer, rồi màn cha.

[Độ rộng pane](RESPONSIVE-SPEC.md) theo container. Không để đổi pane làm remount session, mất lịch sử trang hoặc reset thời gian. Bệnh sử hiển thị ban đầu, cho gấp thủ công với đường mở rõ. Monitor chỉ hiển thị giá trị nguồn, không suy diễn “bình thường” từ ngưỡng. Cột gợi ý không chiếm chỗ nếu rỗng. Drawer Cloze ràng buộc question, revision, trang và selection. Đổi sang preview hoặc ca khác hủy seed sạch, hỏi giữ/bỏ nội dung đã gõ khi cần. Không để drawer cũ hiện dưới nguồn mới.

## 3. Reader và học trên điện thoại

- Một thanh reader có mục lục, trang trước/sau, nhập trang, tỷ lệ và Thêm. Khi hẹp ưu tiên trang và truy cập zoom, chuyển nhập sách về kệ. Trong dẫn chứng gọn bỏ biên tập, giữ Mở trong thư viện khi được phép. Đổi chiều, TOC, PDF hoặc đóng sheet phải phục hồi book/page/anchor, focus và tỷ lệ đã chọn.
- Chọn chữ giữ text layer và quick highlight. Giữ pinch trên giấy, pan khi phóng đại và hai nút +/−. Không giành toàn bộ touch-action. Chỉ bật kéo khi đúng tool và pointer. Chạm nhầm không đổi mức. Cử chỉ chưa được kiểm chỉ là tùy chọn. Không sửa PdfPageCanvas.
- Thẻ ảnh đặt prompt trước, vừa khung ở 1×, nhìn được bốn góc của vùng gốc đã chọn. So kích thước blob, crop, natural và CSS theo cùng revision. Khi ảnh cao cho mở toàn khung có lối quay về. Không brightness, contrast, invert, đổi màu ảnh hay tự làm đầy phần thiếu. Mặt hỏi nhận bitmap đã che đục từ Rust. Không truyền đáp án, ảnh gốc, alt gợi ý hay Pearl đến DOM trước lật. Tách lỗi mạng/thiếu blob khỏi card rỗng.

## 4. OSCE, Sổ tay, Studio

**OSCE**. Danh mục → chi tiết → luyện. Trong luyện chỉ hiện câu nhắc của bước đang mở, Đối chiếu mới mở đáp án. Bỏ qua phân biệt với Đã làm. Trạm phân nhánh dùng “Bước hiện tại” và số đã qua, chỉ ghi X/Y nếu biết đường đi. Tạm dừng giữ revision, nhánh, thời gian đã ghi và nút tiếp tục. Không cho tự chấm cả trạm trước khi hoàn thành lượt theo lịch.

**Sổ tay**. Danh mục theo loại, tên, nguồn và phiên bản. Nguồn phụ mở khi cần mà vẫn có citation cạnh nội dung. Nhập và output song song nếu đủ chỗ, hẹp nối tiếp. Đơn vị hệ mét trong label, lỗi gần trường, vô hiệu output cũ khi dữ liệu không hợp lệ. Giữ dữ liệu thử trong RAM, validator và nguồn R1. Luôn hiện “Phục vụ học tập, không thay thế phác đồ lâm sàng”, liên kết mô tả này với output. Không tạo gợi ý điều trị.

**Studio**. Từ Reader chọn trang và crop có xác nhận → tạo vùng → chọn, kéo, sửa kích thước hoặc nhập số → nhập đáp án từng vùng, ghi chú và bộ → preview hai mặt → lưu → thử ôn. Một vùng một lịch, dùng chung blob. Hình học lưu theo hợp đồng có sẵn. Đổi pointer bằng rect thật của ảnh đã fit và zoom, bỏ lề letterbox, áp offset crop đúng một lần, clamp biên, giữ độ chính xác khi lưu. Không chỉnh tròn hình học theo px màn hình. Pointer cancel trả snapshot trước gesture. Undo/redo giới hạn trong editor, gộp một drag thành một bước, không giữ bản sao PNG cho mỗi chuyển động. Xóa vùng đã phát hành cần giải thích tác động thẻ liên kết. Chỉ đóng khi lệnh lưu thành công và đúng generation.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Thành phần](COMPONENT-GOVERNANCE.md) · [Kế hoạch](IMPLEMENTATION-PLAN.md)
