# Wave 6 · Thiết lập phiên học và Cài đặt

**14/12/2026 · Đạt phạm vi được PO chọn sau [Wave 5](../wave-5/close/REPORT.md).** Đã kiểm ứng dụng Windows và Android trên hai kho QA riêng. Cổng SLICE4_QA_PASS=True. Làm việc tại main fdd4191, chưa stage, commit, push hoặc phát hành.

## 6A · Thiết lập phiên học

Hai nút **Mẫu đề** và **Bộ lọc** cho phép chuyển trực tiếp giữa hai nhóm. Khi đổi nhóm, màn hình giữ số câu, độ khó, chế độ và lựa chọn hiện tại. Chọn loại mẫu Exam chỉ mở danh sách. Chọn một mẫu cụ thể mới áp dụng cấu hình. Trong nhóm bộ lọc có số câu khớp hoặc giới hạn trên tùy khả năng đếm. Tóm tắt có đường quay về chỉnh bộ lọc và báo khi số câu sai hoặc bài ngoài phạm vi. Màn hình hẹp vẫn có lối tới tóm tắt.

## 6B · Cài đặt

Bốn tab luôn hiện, chuyển thành hai cột trong khung hẹp. Phím trái, phải, Home và End đổi tab khi tab đang có focus. Bỏ qua tổ hợp phím, IME và mã 229. Trong Đồng bộ & Sao lưu, chọn **Drive**, **Gói ZIP** hoặc **Sao lưu** để hiện đúng nhóm lệnh. Giữ lựa chọn kèm PDF khi chuyển nhóm. Chặn đổi nhóm con trong lúc xử lý. Cảnh báo tạm dừng sau khôi phục nằm ngoài các nhóm. Khôi phục có hàng riêng cùng cảnh báo thay thế dữ liệu và vẫn cần xác nhận trước khi mở bộ chọn tệp.

## Đối chiếu trực tiếp

Mỗi số là khoảng cách dọc theo CSS px từ đầu khung tới danh sách chuyên đề hoặc nút khôi phục. Cùng bộ thử 5 câu, hai chuyên đề, giao diện sáng, chữ 100%. Bản trước là ứng dụng QA cuối Wave 5. Bản mới tính sau khi chọn Bộ lọc hoặc Sao lưu. Đổi lại việc giảm cuộn là thêm một lần chọn nhóm. Phép đo không xác định thời gian hoàn thành của người học.

| Nền tảng và khung | Chuyên đề trước → sau | Khôi phục trước → sau |
|---|---:|---:|
| Windows 1280 × 820 | 582 → 147 | 419 → 290 |
| Windows 412 × 915 | 1.151 → 207 | 635 → 482 |
| Android 412 × 915 | 1.007 → 208 | 542 → 446 |
| Android 1280 × 820 | 580 → 148 | 378 → 290 |

- Windows có [số liệu trước](evidence/windows-before.json), [sau](evidence/windows-after.json), ảnh [lọc trước](evidence/windows-before-setup-1280.png), [lọc sau](evidence/windows-after-setup-1280.png), [đồng bộ trước](evidence/windows-before-sync-1280.png) và [sao lưu sau](evidence/windows-after-sync-1280.png).
- Android có [số liệu trước](evidence/android-before.json), [sau](evidence/android-after.json), ảnh [lọc trước](evidence/android-before-setup-412.png), [lọc sau](evidence/android-after-setup-412.png), [đồng bộ trước](evidence/android-before-sync-412.png) và [sao lưu sau](evidence/android-after-sync-412.png).

Mỗi nền tảng có 144 cấu hình, gồm 2 màn × 8 kích thước từ 320 × 640 đến 1440 × 900 × 3 chế độ màu × 3 cỡ chữ 100, 150, 200%. Ép kích thước viewport và cỡ chữ qua CDP trên WebView native. Từng nền tảng có 1.074 lượt đo các nút điều hướng, bắt đầu phiên và sao lưu đã chọn. Không tràn khung ngang, tâm nút nhận đúng đích sau khi cuộn và kích thước tối thiểu 48 CSS px. Không suy rộng ra mọi điều khiển. Bản dựng thử đầu có ô số câu tràn khung Windows 46 px và 6 px tại 320 và 360 px khi chữ 200%. Đã giới hạn chiều rộng theo khung, dựng lại và chạy lại cả ma trận.

## Nghiệm thu hai nền tảng

- [Windows WebView2](evidence/windows-flow.json) nhận sự kiện chuột và phím, có [cây UI Automation cho thiết lập](evidence/windows-setup-ax.json) và [cài đặt](evidence/windows-sync-ax.json). [Android AVD API 35 x86_64](evidence/android-flow.json) nhận sự kiện chạm, phím và Back hệ thống, có [cây thiết lập](evidence/android-setup-ax.json) và [cài đặt](evidence/android-sync-ax.json). Kiểm bằng CDP, UI Automation và UI Automator. Hai lượt cùng do Codex thực hiện, không có người dùng độc lập.
- Cả hai giữ độ khó 2 và số câu 5 sau đổi nhóm. Chọn mẫu Exam áp dụng 90 phút. Chuyển nhóm không tạo phiên. Hủy [hộp Windows](evidence/windows-restore-warning.png) hoặc [hộp Android](evidence/android-restore-warning.png) trả focus về Khôi phục. Đã đi tiếp đến trình chọn tệp thật và hủy trên từng hệ điều hành. Không chọn tệp để ghi đè kho. Kiểm tra lỗi ZIP và rollback bằng test tự động.
- [Nhật ký Windows](evidence/windows.jsonl) và [Android](evidence/android.jsonl) ghi thêm Alt+1…6, Tutor/Cloze, luyện nháp, OSCE rẽ nhánh, tạm dừng, tiếp tục và hủy, bản nháp trình sửa, lịch 84/182 ngày, tìm trong PDF, đánh dấu và hoàn tác. [Reader Windows](evidence/windows-reader.json) và [Reader Android](evidence/android-reader.json) mỗi bên giữ trang 4 và 125% qua 20 kích thước. [Tài sản Windows](evidence/windows-assets.json) và [Android](evidence/android-assets.json) khớp bản dựng.
- Hồi quy Wave 0–5 gồm chạy lại các bộ kiểm hồ sơ, tái kiểm sau vá, PDF, hai phiếu và công cụ A/B. Điểm Wave 5 thuộc lượt cũ. Các ca chạy trực tiếp ở trên bổ sung cho hồ sơ, chưa chụp lại cả 178 cặp hay chấm lại G6.

## Kiểm thử kỹ thuật

[Nhật ký rút gọn](evidence/gate.txt) và [mã băm bản dựng](evidence/build.json) xác nhận 127 đầu vào frontend và tệp cấu hình trong bản sao QA khớp cây làm việc. Đã kiểm thư viện PDFium và ứng dụng trong hai cặp APK cùng ABI.

- Rust workspace đạt 215 bài. Hai bài bỏ qua mặc định đã chạy riêng, gồm tải gián đoạn 650 MiB qua Drive giả lập và sao lưu trên bản sao SQLite QA. Sáu lần sao lưu mất 14,4–17,6 ms. Kiểm thêm bộ Rust tối ưu của cổng QA, Clippy, TypeScript, Vitest 224/224 và Kotlin 9/9.
- Bốn APK QA xác thực chữ ký v2. ARM64 tối ưu 22.834.799 byte. ELF 16 KiB, manifest đạt. Windows EXE và PDFium 20.657.152 byte, chưa ký Authenticode. Gói ngoại tuyến có 11 tài sản, 8 font và 0 CDN. Không dựng gói phân phối.
- Quét 154 commit bằng Gitleaks theo cấu hình dự án không có phát hiện mới. npm không báo lỗ hổng. Cargo audit còn cảnh báo bảo trì RUSTSEC-2026-0543 của chrono trong lockfile, vắng ở cả ba cây dựng. Còn cảnh báo kích thước chunk Vite, trùng tên PDB và Vitest không dùng được bộ nhớ đệm trên đĩa.
- Windows thử mất mạng trong WebView2. AVD không có mạng mặc định. Không đăng nhập lại Drive thật, không cài bản Wave 6 lên Xiaomi. ARM64 được kiểm gói. Khóa ký QA tạm đã được xóa, nếu cần thử lại bằng khóa mới hãy dùng ID QA mới. Ứng dụng QA đã đóng, cổng chuyển tiếp đã gỡ.

## Kiểm lại và hoàn tác

Chạy `python -X utf8 docs/design/ui-v2.1/codex/wave-6/check.py` từ gốc dự án. [Bộ kiểm](check.py) so [mã băm](hashes.json), cấu hình, đích chạm, hành vi, cây hỗ trợ và kết quả QA. Không phụ thuộc thư mục build.

Có thể gỡ riêng điều hướng Mẫu đề/Bộ lọc trong StudySetupPanel và studySetup.css, hoặc nút nhóm đồng bộ và bố cục tab trong SettingsView, SyncAndBackupPanel và tokens.css. Giữ xác nhận khôi phục, chặn IME, cách tính số câu và các thay đổi Wave 0–5. Không cần đổi schema, dữ liệu hoặc giao thức đồng bộ.
