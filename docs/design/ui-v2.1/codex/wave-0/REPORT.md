# UI v2.1 · Nghiệm thu Wave 0 trên Windows và Android

**14/12/2026 · Đã triển khai 0A–0F trên cây làm việc của `main` tại `fdd4191`. Dừng trước Wave 1.** Hai bản QA đạt các phép thử chức năng dưới đây, kể cả nộp bài thật qua Rust và kiểm tra trực tiếp SQLite. Kết quả Android áp dụng cho trình giả lập API 35. Chưa commit, push, gắn tag hoặc phát hành. Các gói đang phân phối vẫn là R1.

[Phạm vi duyệt](../IMPLEMENTATION-PLAN.md) · [Tiêu chí](../ACCEPTANCE-CRITERIA.md) · [Mã băm và cấu hình](run.json) · [Đối chiếu bằng chứng](check.py)

## Kết quả từng nền tảng

| Hạng mục | Windows | Android |
|---|---|---|
| Môi trường | Windows NT 10.0.26200, Tauri + WebView2 158, 1280 × 820 CSS px, DPI 125% | AVD Android 15 API 35 x86_64, WebView 124, 1080 × 2400, 420 dpi, khoảng 412 × 915 CSS px, điều hướng cử chỉ |
| Kho cô lập | Marker cạnh `ash-app.exe` trỏ vào `data/qa/ui21-w0`, DB nằm dưới thư mục `data` của kho QA | Riêng `app.anesthesiastudyhub.rs.wavezeroqa`, lưu trong `files/ash_data`, AVD khởi động chỉ đọc |
| Hủy thao tác | Esc, Tab, Shift+Tab, hủy hộp chọn tệp Windows | Phím Back Android, Tab, Shift+Tab, hủy DocumentsUI |
| Thi | [Xác nhận](windows-confirm.png) · [Kết quả](windows-result.png) · [Hết giờ](windows-timeout.png) · [Bước khóa](windows-locked.png) | [Xác nhận](android-confirm.png) · [Kết quả](android-result.png) · [Hết giờ](android-timeout.png) · [Bước khóa](android-locked.png) |
| Dữ liệu | [Cảnh báo](windows-restore.png) · [Tạm dừng](windows-paused.png) · [SQLite](windows-db.jsonl) | [Cảnh báo](android-restore.png) · [Tạm dừng](android-paused.png) · [SQLite](android-db.jsonl) |
| Thẻ | [Mặt trước](windows-prompt.png) · [Bốn mức](windows-ratings.png) · [216/216 tổ hợp](windows-matrix.json) | [Mặt trước](android-prompt.png) · [Bốn mức](android-ratings.png) · [216/216 tổ hợp](android-matrix.json) |
| Tiếp cận | [UI Automation](windows-confirm-ax.json) · [Nhãn thẻ](windows-ratings-ax.json) · [27/27 hộp thoại](windows-dialog.json) | [UIAutomator](android-confirm-ax.json) · [Nhãn thẻ](android-ratings-ax.json) · [27/27 hộp thoại](android-dialog.json) |
| Nhật ký thao tác | [Windows](windows.jsonl) | [Android](android.jsonl) |

Hai kho dùng cùng bộ dữ liệu giả với năm câu, một ca ba bước, một PDF, thẻ ảnh và Cloze dài. Mỗi bên chạy ứng dụng Tauri với frontend đóng gói tại chỗ, IPC thật và DB riêng. CDP gửi thao tác và đọc trạng thái WebView. Các kiểm tra DB dùng kết nối chỉ đọc độc lập với UI. Nhật ký giữ cả lượt trước khi sửa và lượt cuối sau dòng `recheck`. Các ảnh thể hiện trạng thái QA, thời gian còn lại có thể lệch vài giây so với lúc trích cây tiếp cận.

## Đối chiếu với kế hoạch

| Mục | Thay đổi và bằng chứng đạt trên cả hai nền tảng |
|---|---|
| **0A · Nộp thi** | Chờ hàng đợi ghi đáp án và cờ theo ID, đọc lại trạng thái, xác nhận số đã làm, bỏ trống và cờ. Kiểm tra lại khi chấp thuận. Hộp mở không dừng đồng hồ UTC. Đã thử 0/5, 1/5 với một cờ, 5/5, hủy, tải lại WebView giữa phiên, nhấp đúp và chờ hết 60 giây thật khi đang xác nhận. Mỗi lần kết thúc chỉ có một kết quả. Hủy đưa focus về nút nộp, kết thúc đưa focus vào phần xem lại. Khởi động lại kiểm tra phiên Exam và nháp trước khi mở điều hướng. Nếu IPC kiểm tra lỗi, UI cho thử lại. |
| **0B · Bỏ thay đổi** | Thay chín chỗ dùng `window.confirm`. Tách đóng kết quả và bỏ lượt luyện nháp. Đã kiểm tra hủy giữ nháp Tutor/Cloze, hủy rồi bỏ lượt nháp, hủy chọn lại nhánh OSCE, tạm dừng, tiếp tục, bỏ lượt, lưu nháp khi rời trình sửa và xác nhận xóa đúng nháp. Android xử lý hộp xác nhận trên cùng trước. |
| **0C · Khôi phục và Drive** | Cảnh báo trước lệnh mở picker kiêm khôi phục, bỏ ô đường dẫn QA khỏi UI, kiểm tra lại outbox trước reset. Hủy trước khi chọn và hủy trong picker đều giữ kho. Gọi IPC trong kho QA để thử từ chối ZIP sai loại và khôi phục thành công 5 tệp gồm 1 PDF. Kho chưa thiết lập Drive giữ `disabled`. Kho mô phỏng đã thiết lập chuyển sang `pausedAfterRestore`. Không dùng tài khoản thật. Test Rust kiểm tra rollback, test UI mô phỏng pending đổi và lỗi đọc trạng thái. |
| **0D · Điều hướng** | Sidebar, Palette và phím Alt+1…6 dùng chung danh sách đích. Alt+5 vào OSCE, Alt+6 vào Cài đặt. Đã kiểm tra sáu đích, khóa Exam, hộp thoại, ô nhập, sự kiện composition và mã 229. |
| **0E · Câu khóa và Cloze** | Khi đang ở bước khóa, vẫn có thể kết thúc phiên và trở về bước hợp lệ. Chặn lối đi làm lộ nguồn hoặc mất nháp. Bước 3 khóa quay về câu 1 trong app, ca Q4 kiểm tra riêng bằng Vitest. Rời về Thiết lập sau khi bỏ nháp rồi mở preview không còn nội dung Cloze cũ. |
| **0F · Thẻ và thao tác di động** | Đặt câu hỏi trước ảnh, tách vùng đọc khỏi các nút, chặn chấm khi ảnh thiếu hoặc lỗi, chỉ nhận vuốt ngang rõ hướng. Cuộn thẻ dài ở 320 × 640 được khoảng 526 px trên Windows và 541 px trên Android, không tự chấm. Nhấn đúp mức điểm chỉ ghi một lượt cho từng loại thẻ. Vẫn có đủ bốn nút sau khi lật. |

### Đo bố cục và tiếp cận

- Với thẻ ảnh, thử 12 chiều rộng 320, 360, 390, 412, 767, 768, 769, 1023, 1024, 1025, 1280, 1440 trên ba chế độ nền và ba cỡ chữ gốc CSS 100%, 150%, 200%, ở cả hai mặt. WebView2 tại 125% báo `innerWidth` 770 và 1026 cho hai đích 769 và 1025. Đo riêng `visualViewport.width` lần lượt được 769,6 và 1025,6. Android khớp các đích. Không có tràn ngang body/main quá 1 px. Nút hiện đáp án và từng nút chấm có cả hai chiều từ 48 CSS px, nhận chạm ở tâm và nhãn vừa chiều rộng.
- Với hộp khôi phục, thử ba chiều rộng 320, 412, 1280, ba nền, ba cỡ chữ. Tab và Shift+Tab chuyển đúng hai nút. Tính từ màu CSS đã kết xuất, tương phản chữ thấp nhất 5,92∶1 và viền focus với nền hộp 13,63∶1. Đây là phép đo trên hộp đã thử. Cỡ chữ CSS và kích thước do CDP đặt không đại diện cho mọi thiết lập phóng đại của hệ điều hành.
- UIA và cây tiếp cận của Android khi bật TalkBack đều cho thấy focus ở “Quay lại làm tiếp”, câu hỏi trước hình và bốn nút có kèm khoảng ôn. Chưa nghe trực tiếp giọng đọc. Gboard đã mở ở AVD. Khi dùng CDP gửi và chốt cả cụm “gây mê” trong một lần composition, WebView nhận “gây gây mê” ở cả ô HTML trống và Palette. Gửi từng từ cho kết quả đúng trên cả hai. Phím Alt trong ô nhập không chuyển màn. Chưa xác nhận được nhập Telex/VNI trực tiếp bằng phần cứng.

## Đối chiếu dữ liệu và kiểm thử tự động

Các bộ đếm dưới đây là giá trị tích lũy **trên từng kho**. Hai bên trùng ba cột này. Tổng `study_sessions` khác nhau do số phiên thao tác chuẩn bị khác nhau.

| Mốc | answer_attempts | srs_review_logs | sync_outbox |
|---|---:|---:|---:|
| Trước và khi mở xác nhận | 10 | 10 | 14 |
| Sau nộp 1/5, giữ nguyên sau luyện nháp | 15 | 15 | 20 |
| Chấm thẻ ảnh hai lần liên tiếp | 15 | 16 | 21 |
| Tạo và chấm Cloze hai lần liên tiếp | 15 | 17 | 23 |
| Hết giờ lần đầu đo, giữ nguyên sau khôi phục | 20 | 22 | 29 |
| Lượt tái kiểm sau sửa, qua nộp, tạo và chấm thẻ | 25 | 29 | 39 |
| Nộp đủ 5/5 | 30 | 34 | 45 |
| Hết giờ lần cuối, giữ nguyên sau hộp thoại và IME | 35 | 39 | 51 |

Mỗi lần đọc đều kiểm tra `quick_check`, khóa ngoại, `user_version = 1` và tính duy nhất của `session_item_id` trong các lượt trả lời. Cả 5 revision giữ nguyên mã băm tổng hợp của `id` và `presentation_sha256` theo thứ tự ID. Phép đo này chỉ bao phủ hai trường đó. Kiểm tra riêng lượt cuối thấy mỗi kho tăng một phiên `completed` và một phiên `timeout` ở đúng hai bước tương ứng.

| Phép thử | Kết quả |
|---|---|
| TypeScript và Vitest | `npx tsc --noEmit` đạt. [Trình chạy Vitest](../evidence/check.mjs) tắt đọc tệp môi trường và bỏ biến CI trong tiến trình thử. 22 bộ, 182/182 đạt, tăng 13 so với mốc 169. Có ca 0/20 và 20/20, ghi chậm/lỗi, thử lại, ID cũ, thay đáp án nhưng giữ nguyên số lượng, timeout trong khi ghi hoặc xác nhận, chấm ảnh thiếu blob và phím tắt. |
| Rust | `cargo test --workspace` đạt 214, không lỗi. Hai ca bỏ qua mặc định đã chạy riêng và đều đạt. `cargo clippy --workspace --all-targets -- -D warnings` đạt. |
| Sao lưu và Drive mô phỏng | `bench_daily_auto_backup_from_env` trên bản sao SQLite QA riêng dưới `data/qa` đạt 53,9–55,1 ms với thư mục trống, 58,3–62,7 ms khi có 7 bản. Lần cấu hình đầu bị từ chối do đặt kho dưới `target`. Đã giữ nguyên rào chắn đường dẫn. Đây là DB nhỏ, không suy ra hiệu năng của kho lớn. `drive_resumes_a_650_mib_book` vượt qua gián đoạn và tiếp tục tải trên mock. |
| Frontend và Windows | `npm run build` đạt, còn cảnh báo chunk trên 500 kB. Có 8 tệp WOFF2 cục bộ, không có tài nguyên mạng ngoài trong HTML/CSS. Windows dùng Tauri debug, custom protocol, devtools và PDFium tại chỗ. Không còn `window.confirm` trong mã ứng dụng. |
| Android | Build frontend trước Rust với `tauri/custom-protocol`. APK x86_64 Debug ký QA riêng, Gradle offline. Mã SHA-256 của APK đã cài khớp tệp QA. `apksigner verify` v2 và `zipalign -c -P 16 4` đạt. Manifest có `allowBackup=false`, `extractNativeLibs=false`, không có quyền Camera/Storage. Thư viện ARM64 biên dịch riêng có bốn đoạn LOAD căn 0x4000. Chưa chạy ARM64 trên thiết bị thật. |

### Kiểm tra lại các tệp bằng chứng

Tại root dự án, dùng Python chuẩn để kiểm tra mã băm, ma trận, màu, focus, cây tiếp cận, nhật ký thao tác và thay đổi số dòng. Trình kiểm chỉ đọc tệp trong thư mục báo cáo. Tái chạy ứng dụng cần hai kho QA tách biệt như trên.

~~~powershell
python -X utf8 docs/design/ui-v2.1/codex/wave-0/check.py
if ($LASTEXITCODE -ne 0) { throw 'Wave 0' }
~~~

Bản dùng để build nằm trong `target/ui21-w0` để tách cấu hình phát hành và dữ liệu thật. Đối chiếu byte của 108 tệp trong `src` và `MainActivity.kt` với bản QA đều khớp. Mã băm nguồn trong [run.json](run.json) tổng hợp từng dòng gồm đường dẫn tương đối dạng POSIX, một khoảng trắng, SHA-256 của tệp và LF, sắp theo đường dẫn trong `src` rồi thêm `MainActivity.kt`. Công cụ đo và nhật ký build cục bộ nằm ngoài bộ tệp bàn giao. Đã dừng tiến trình Windows QA, gỡ chuyển tiếp ADB, đóng AVD và xóa khóa ký thử tạm.

## Kết luận và giới hạn

Đạt các hành vi an toàn, bảo toàn dữ liệu và bố cục đã đo của 0A–0F trên hai môi trường trên. Các lỗi phát hiện khi chạy đã được sửa và thử lại, gồm focus không về đúng nút sau khi hủy, nút thẻ ảnh dưới vùng nhìn thấy, phần đầu thẻ bị che và mô tả chưa chính xác về trạng thái đồng bộ sau khôi phục.

- Hộp cảnh báo vẫn đứng **trước** picker. Chọn ZIP hợp lệ sẽ bắt đầu khôi phục ngay theo IPC hiện hữu. Chưa có bước xem trước tệp sau khi chọn.
- Chưa xác nhận đầy đủ G3 trên thiết bị thật, giọng TalkBack hoặc bộ gõ vật lý. Chưa dùng Drive thật. Không thay đổi Rust, schema, FSRS, PDFium, giao thức sync hay nội dung y khoa. Các bài kiểm tra toàn sản phẩm như so pixel toàn bộ corpus, đủ 26 ví dụ và chấm lại G6 thuộc đợt đánh giá sau.
- Dừng ở Wave 0. Chưa chạy cổng phát hành, chưa thay thế gói Portable/APK hiện hành và chưa bắt đầu Wave 1.
