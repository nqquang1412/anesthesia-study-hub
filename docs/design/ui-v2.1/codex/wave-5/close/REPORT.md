# Wave 5 · Nghiệm thu cho sử dụng cá nhân

**14/12/2026 · Đã chốt G3 và G5 theo phạm vi PO duyệt. G6 đạt theo hai phiếu nội bộ do Codex thực hiện theo yêu cầu PO. Sẵn sàng chuẩn bị Wave 6.**

Đối chiếu [tiêu chí gốc](../../ACCEPTANCE-CRITERIA.md), [hồ sơ ban đầu](../REPORT.md), [lượt sau vá bảo mật](../recheck/REPORT.md) và [bản tối ưu PDF](../pdf/REPORT.md). Không thay baseline, không sửa ứng dụng ở lượt chốt này. HEAD main fdd4191. Chưa triển khai Wave 6, chưa stage, commit, push hoặc phát hành.

## G3 · Phím, cảm ứng và tiếp cận

- PO loại yêu cầu phát âm TalkBack tiếng Việt cho mục đích cá nhân. Giữ hỗ trợ TalkBack, kết quả focus trên Android và UI Automation trên Windows. Không thay thiết lập của máy cá nhân.
- [Windows WebView2](evidence/ime-9592.json) và [Android WebView](evidence/ime-9593.json) đều chạy ngoại tuyến trong phép thử. Gõ chuỗi phím Telex và VNI vào tìm kiếm giữ nguyên văn bản khi chưa dùng bộ chuyển đổi. Trong khi ghép “Gây mê”, thử Shift+5 với mã 229, Shift+6, Ctrl+K và Enter mã 229. Cả hai giữ đúng trường, nội dung và màn hình, Escape đóng hộp. Dùng CDP để tạo phím và composition, sự kiện kết thúc composition do mô phỏng. [Gboard trên Xiaomi](../pdf/evidence/gboard-9594.json) đã chuyển đổi Telex thực. Không tuyên bố đã thử bàn phím vật lý Windows hay chuyển đổi VNI bản địa.
- Đối chiếu 108 cấu hình điều khiển mỗi nền tảng ở Cài đặt, tìm nhanh và trình sửa, 27 cấu hình hộp xác nhận mỗi nền tảng, cùng 324 lượt đo tương phản và vùng chạm Reader. [Windows](../windows-controls.json) và [Android](../android-controls.json) bao gồm cỡ chữ 100%, 150%, 200%. Vùng nhận chạm của checkbox gồm nhãn bao quanh. Không suy từ kích thước dấu chọn ra kích thước cả nhãn. Giới hạn kết luận ở các trạng thái đã đo, chưa đo từng chỉ báo toàn ứng dụng.

## G5 · Nền tảng và đồng bộ

- Giữ kết quả [QA kỹ thuật](../pdf/evidence/gate.txt), [PDF](../pdf/evidence/summary.json) và [Drive thật](../pdf/evidence/drive-db.json). Windows kiểm ngoại tuyến bằng WebView2 và chặn phân giải tên trong tiến trình, không cắt mạng toàn máy. AVD API 35 khởi động nguội khi không có mạng mặc định. PDF thay thế 530 trang và bốn trang tương ứng trên Xiaomi. Chưa chứng minh mốc 50 ms trên bộ gốc. Drive thật dùng hai kho Windows với phiên Gmail phụ QA vẫn được giữ lại. Android thử đường ZIP qua SAF, không đăng nhập Drive Android.
- Lượt mới dùng kho Windows QA riêng trống, gói wfpdf trên AVD không có mạng mặc định và học liệu giả. [Windows tạo bộ thẻ và xuất](evidence/create.json), [Android nhập qua bộ chọn tệp](evidence/receive-android.json), [đổi tên](evidence/rename.json) rồi [xuất ngược](evidence/send-android.json). [Windows nhận đúng một bộ thẻ mang tên mới](evidence/return.json). Hai mã SHA-256 khớp tại hai đầu.
- Tệp về có 167 sự kiện, gồm lịch sử QA của AVD. Lần đầu còn 164 sự kiện hoãn, lần lặp còn 163. [Bổ sung ngân hàng câu hỏi](evidence/dependencies.json) giúp áp dụng thêm 6 sự kiện. Hai PDF đúng SHA giúp [áp dụng 34 rồi 123 vị trí đọc](evidence/resume.json). Lần nhập cuối bỏ qua cả 167, không áp dụng trùng, không hoãn. [Đối chiếu SQLite](evidence/db.json) có đủ 167 bản ghi, schema 1, quick_check ok và 0 lỗi khóa ngoại. Đã đóng các ứng dụng QA, gỡ chuyển tiếp cổng và tắt AVD. Không thao tác Xiaomi trong lượt chốt.

## G6 · Hai phiếu và đối chiếu

[Phiếu 1 về giao diện](ASH-W5-1.json) và [phiếu 2 về tác vụ](ASH-W5-2.json) do cùng một trợ lý chấm. Đây là thay đổi phương pháp theo yêu cầu PO cho ứng dụng cá nhân. Hai lượt không độc lập về người chấm, không mù phiên bản, không có quan sát người học hoặc thời gian thực hiện của người dùng. Không dùng kết quả này để chứng nhận nghiên cứu người dùng theo tiêu chuẩn gốc.

Dùng [178 cặp ảnh](../cases.js) gồm 141 cặp Windows và 37 cặp Android. Lượt một xem bản thu nhỏ hai phiên bản theo nhóm, chú ý phân cấp, vùng đọc và lệnh. Lượt hai đối chiếu trạng thái, tọa độ và [nhật ký Windows](../recheck/windows.jsonl), [Android](../recheck/android.jsonl) cùng các phép thử bổ sung. Ảnh cặp thuộc lần chụp đầu Wave 5. Dùng bằng chứng sau vá và tối ưu để kiểm bổ sung, không coi đó là bộ 178 cặp mới. Khác biệt thời điểm, dữ liệu động và hộp thoại hệ thống được ghi ở [lượt đầu](../REPORT.md).

Mỗi phiếu gồm 11 nhóm, mỗi nhóm có R1 và ứng viên. Theo [thứ tự A/B](../review.html), phiếu 1 dùng B cho ứng viên Windows, A cho Android. Phiếu 2 đảo vị trí. Dùng thang 9 chiều, giữ 70/30 cho Tutor và Exam, rồi trọng số 25/20/15/15/10/10/5 cho Desktop. Ba trục cuối ngoài Desktop tính riêng. Không làm tròn trung gian. Điểm do người chấm ước lượng, phần trăm lẻ chỉ do phép tính.

| Nhóm | R1 P1 | W5 P1 | R1 P2 | W5 P2 | TB R1 | TB W5 | Chênh |
|---|---:|---:|---:|---:|---:|---:|---:|
| Tutor/Split | 70,50 | 90,50 | 72,00 | 92,50 | 71,25 | 91,50 | 20,25 |
| Exam/Review | 67,00 | 91,00 | 65,00 | 93,00 | 66,00 | 92,00 | 26,00 |
| PDF/Studio | 71,00 | 91,00 | 72,00 | 92,00 | 71,50 | 91,50 | 20,00 |
| Tổng quan/Setup | 72,00 | 87,50 | 72,00 | 89,50 | 72,00 | 88,50 | 16,50 |
| Thẻ | 69,00 | 93,00 | 67,00 | 92,50 | 68,00 | 92,75 | 24,75 |
| OSCE/Sổ tay | 66,00 | 88,50 | 70,00 | 91,50 | 68,00 | 90,00 | 22,00 |
| Shell/Palette | 74,00 | 91,50 | 75,00 | 92,50 | 74,50 | 92,00 | 17,50 |
| Cài đặt | 74,00 | 87,00 | 74,00 | 87,50 | 74,00 | 87,25 | 13,25 |
| Android riêng | 66,00 | 89,00 | 66,00 | 89,50 | 66,00 | 89,25 | 23,25 |
| Design System | 80,50 | 90,00 | 81,00 | 91,00 | 80,75 | 90,50 | 9,75 |
| Responsive | 69,00 | 89,50 | 71,00 | 91,50 | 70,00 | 90,50 | 20,50 |
| QBank | 69,45 | 90,65 | 69,90 | 92,65 | 69,68 | 91,65 | 21,98 |
| Desktop | 70,41 | 90,29 | 70,93 | 91,64 | 70,67 | 90,96 | 20,29 |

### Xử lý khác biệt

- Giữ cả hai điểm với trọng số bằng nhau. OSCE/Sổ tay lệch nhiều nhất ở cả R1 (4 điểm) và Wave 5 (3 điểm). Lượt giao diện trừ khoảng trống và chuyển vùng. Lượt tác vụ ghi nhận đủ 10 đường luyện của ứng viên qua [hồ sơ OSCE](../recheck/osce-9573.json). Hai kết luận cùng có bằng chứng.
- Ở các ảnh thẻ, số tâm lệnh lật và chấm nhận đúng đích tăng từ 35/45 lên 45/45 trên Windows, từ 0/5 lên 5/5 trên Android. Đây là số nút hiện tại vùng nhìn đầu tiên. Không suy ra người dùng không thể cuộn ở R1.
- Cả hai lượt riêng đều đạt ngưỡng Desktop 90, Android 85, Design System 82 và không giảm so với R1 chấm cặp. Responsive báo riêng so với mốc lịch sử 72. Desktop lượt một chỉ vượt 0,29 điểm. Cài đặt còn dài và nhiều nút cạnh nhau. Thiết lập phiên còn phải cuộn khi dùng bộ lọc. Ưu tiên kiểm hai màn này khi lên kế hoạch tiếp.

### Kiểm lại

Chạy `python -X utf8 docs/design/ui-v2.1/codex/wave-5/close/check.py` từ gốc dự án. [Bộ kiểm](check.py) xác thực hai phiếu, thứ tự hai phiên bản, điểm, các cặp thẻ, nhật ký IME, dấu vết nhập ZIP và [mã băm](hashes.json). Không truy cập tài khoản hoặc sửa dữ liệu.
