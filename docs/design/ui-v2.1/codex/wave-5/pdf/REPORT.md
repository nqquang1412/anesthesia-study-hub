# Wave 5 · G3 và G5 · PDF, tiếp cận và Drive thật

> [Chốt Wave 5 cho sử dụng cá nhân · 14/12/2026](../close/REPORT.md). G3, G5 đạt phạm vi PO duyệt. G6 đạt theo hai phiếu nội bộ cùng do Codex chấm. Không có hai người đánh giá độc lập hoặc quan sát người học. Sẵn sàng chuẩn bị Wave 6.

**14/12/2026 · Đạt cổng QA kỹ thuật. G3 và G5 còn giới hạn. G6 chưa xác minh theo yêu cầu PO.** HEAD main fdd4191. Không stage, commit, push, gắn tag hoặc phát hành. Dừng trước Wave 6. Giữ nguyên [báo cáo trước](../recheck/REPORT.md) và [hồ sơ 178 cặp ảnh](../REPORT.md).

## Kết quả PDF

| Nền tảng · phép đo | Trước | Sau | Giảm trung vị |
|---|---:|---:|---:|
| Windows · Reader mở trang 1 | 237,6 / 270,0 | 132,1 / 161,6 | 44,4% |
| Windows · Reader nhảy đến trang 450 | 321,4 / 368,0 | 144,9 / 172,0 | 54,9% |
| Windows · Reader sang trang 451 | 9,2 / 11,0 | 8,3 / 11,8 | 9,8% |
| Windows · Reader về trang 450 | 10,2 / 12,1 | 9,1 / 12,1 | 10,8% |
| Windows · ảnh đầu 150% | 124,1 / 146,6 | 46,8 / 49,9 | 62,3% |
| Windows · ảnh đầu lặp lại | 73,7 / 89,5 | 25,4 / 28,5 | 65,5% |
| Windows · ảnh trang 450 ở 100% | 86,7 / 136,2 | 29,7 / 35,0 | 65,7% |
| Windows · ảnh trang 450 ở 150% | 120,5 / 137,7 | 47,6 / 52,2 | 60,5% |
| AVD · Reader mở trang 1 | 748,1 / 1679,3 | 345,5 / 456,6 | 53,8% |
| AVD · Reader nhảy đến trang 450 | 1236,6 / 1743,4 | 440,8 / 661,6 | 64,4% |
| AVD · Reader sang trang 451 | 81,1 / 374,5 | 43,8 / 57,1 | 46,0% |
| AVD · Reader về trang 450 | 180,4 / 291,6 | 65,8 / 81,4 | 63,5% |
| AVD · ảnh đầu 150% | 239,9 / 344,5 | 98,2 / 110,9 | 59,1% |
| AVD · ảnh đầu lặp lại | 164,8 / 264,0 | 64,8 / 115,1 | 60,7% |
| AVD · ảnh trang 450 ở 100% | 175,9 / 309,6 | 63,5 / 164,9 | 63,9% |
| AVD · ảnh trang 450 ở 150% | 231,3 / 330,8 | 95,5 / 112,9 | 58,7% |
| Xiaomi · ảnh đầu 150% | 310,6 / 336,1 | 136,2 / 168,6 | 56,1% |
| Xiaomi · ảnh đầu lặp lại | 148,6 / 332,9 | 73,7 / 83,7 | 50,4% |
| Xiaomi · ảnh trang 450 ở 100% | 216,8 / 371,3 | 85,7 / 104,6 | 60,5% |
| Xiaomi · ảnh trang 450 ở 150% | 317,0 / 582,8 | 136,8 / 154,4 | 56,8% |

Mỗi ô là trung vị / p95, đơn vị ms. P95 là mẫu thứ 19 theo thứ tự tăng trong 20 mẫu. [Bảng đầy đủ, gồm giá trị lớn nhất](evidence/summary.json). Tách các phép đo để tránh cộng thời gian mở tệp vào thời gian từ thao tác người dùng.

- **Reader** tính từ khi chọn sách hoặc gửi số trang đến khi ảnh đích đã giải mã, đã qua hai callback requestAnimationFrame và kiểm tra số trang cùng phần giao với vùng đọc. Đây là thời gian sẵn sàng hiển thị ước tính. Không đo photon trên màn hình. Đã kiểm chuỗi 1 → 450 → 451 → 450 ở 150%, ảnh 2448 × 3168. Xóa cache WebView trước lượt mở. Kiểm tra vị trí lưu và đóng tài liệu sau mỗi lượt. Trang 451 đã có thể nạp trước trong cửa sổ ba trang.
- **Ảnh riêng** đo từ gán URL ashpdf tới Image.decode. Mỗi lượt dùng ID mới, tắt cache trình duyệt. Lần lặp dùng cùng khóa native, thay tham số phụ để bắt đi qua giao thức. Sau sáu khóa, cache Windows từ 31.723.325 xuống 734.599 byte, Android từ 31.724.911 xuống 737.267 byte. Đóng xong không còn tài liệu hoặc tile. Đối chiếu SHA-256 của RGBA giải mã tại bốn vị trí và tỷ lệ, trước và sau khớp trong từng nền tảng. Tách phép thử mở tệp bằng trường open. Hệ điều hành có thể còn cache tệp.
- **Đối chứng** là Wave 5 ngay sau vá bảo mật tại cùng HEAD, dùng bản tối ưu từng nền tảng. Tên thư mục windows-r1 trong [mã băm](evidence/build.json) chỉ là tên cục bộ của bản đối chứng. Không suy diễn kết quả này thành so sánh trực tiếp với bản phân phối R1. Windows chạy sau–trước–trước–sau, AVD chạy trước–sau–sau–trước, mỗi nhóm 10 lượt, Xiaomi chạy trước rồi sau 20 lượt. Không đo hai loạt Reader trên Windows và AVD cùng lúc. Máy chủ vẫn có tác vụ QA khác, gồm kiểm hồi quy trong lượt mở đầu AVD, không bỏ mẫu chậm.
- **Bộ thử** dùng [PDF 530 trang](../recheck/corpus.py), 534.519.459 byte, SHA-256 cc6f84badad8d2ecf3cfe977db2a555c08e33419cd763c2214b830977be4feeb. Trên Xiaomi dùng [bốn trang tương ứng 1, 449, 450, 451](pages.py), 4.034.387 byte. Ảnh có nhiều hàng lặp, thuận lợi cho bộ lọc Up. Không lấy tỷ lệ giảm kích thước này làm dự báo cho mọi sách hoặc phim chụp.
- **Mốc 50 ms** trong [Slice 0](../../../../../benchmarks/slice-0-gate-report.md) dùng bộ thử cũ, không còn tệp gốc. Trước thay đổi 2a88a5e, hàm tính kích thước dùng 96 DPI. Nay dùng 192 DPI. Các khóa equiv1 và equiv450 thử 750‰ thay 1500‰, equiv451 thử 500‰ thay 1000‰ để khớp số pixel cũ. Tốc độ trên corpus thay thế không chứng minh đạt chuẩn gốc. Ở độ nét hiện tại còn nhiều phép đo vượt 50 ms.

**Giới hạn đo trên Android.** Khi ép WebView giải mã cả ba ảnh cùng lúc, một số lượt thăm dò của cả hai bản dừng do Image.decode từ chối, kể cả khi ảnh báo đủ kích thước. Đã chạy lại toàn bộ chuỗi Reader trên AVD với cùng quy tắc cho hai bản. Chỉ buộc giải mã ảnh đích, hai ảnh bên cạnh được kiểm khi tải xong và đúng kích thước. Không cần thử lại ảnh đích trong 80 thao tác mỗi bản. Không dùng cột all để so sánh giữa Windows và Android. Phép đo ảnh riêng trên AVD có lần phải gọi lại decode trên cùng ảnh. Thời gian chờ và thử lại đã tính vào kết quả. Chưa xác định nguyên nhân. Trên AVD, p95 nhảy trang ở 100% giảm từ 309,6 xuống 164,9 ms nhưng vẫn cao hơn nhiều so với trung vị. Trên Windows, p95 sang trang 451 tăng nhẹ từ 11,0 lên 11,8 ms.

## Thay đổi và rủi ro

1. Reader tải ảnh trang hiện tại trước và giữ nguyên chữ, link, vùng chọn, kích thước trang cùng ảnh lân cận đã có. Bỏ lệnh IPC nạp trước trùng với hai trang đã dựng trong DOM. Sau khi đủ mảnh hoặc nhận lỗi, hai trang lân cận được tải. Phép thử bao gồm đổi đích sớm, phóng to, lỗi mảnh cuối và ảnh trả muộn.
2. Sau PDFium, thử mẫu theo hai trục của bitmap RGBA. Nếu nhiều pixel trùng hàng trên hơn pixel bên trái thì dùng PNG Up, còn lại dùng Sub. Ưu tiên tốc độ biên dịch cho png và fdeflate trong profile release. Giữ PDFium, DPI, khóa cache và đường mã hóa ảnh cắt, bìa, preview. Test Rust xác nhận cả alpha và byte ảnh cắt. Cơ chế chọn bộ lọc chỉ ước tính, không đảm bảo PNG nhỏ hơn trên mọi ảnh.
3. Dùng màu chữ phụ cho viền ô nhập và chọn tỷ lệ, màu nhấn cho trạng thái chọn. Rủi ro còn lại gồm nhiễu phép đo, áp lực RAM khi giải mã nhiều ảnh và thời gian chờ ảnh lân cận. Có thể hoàn tác độc lập phần nén trong pdf_engine.rs và profile Cargo, phần lên lịch trong PdfPageCanvas, PdfReaderPane và usePdfViewportScroll, hoặc viền trong PdfReaderToolbar và tokens.css. Không đảo các thay đổi Wave trước, sửa schema hoặc làm mới DB người dùng.

## G3 · Tiếp cận và tương tác

Mỗi dòng đo ba cấu hình màu (tối kết hợp, sáng kết hợp, tối đồng nhất) tại cỡ chữ 100%, 150%, 200%. Các tỷ lệ tương phản thấp nhất được tính từ màu CSS đã hòa trên nền thực. Cột viền chỉ xét ô nhập, ô chọn và nút tỷ lệ đang chọn. Trong 324 lần đo trên bản mới, tâm điều khiển đều nhận đúng đích và cả hai chiều đạt ít nhất 48 CSS px. Đây là phép đo trong WebView.

| Phạm vi | Lượt mỗi bản | Chữ | Vòng focus | Viền trước → sau |
|---|---:|---:|---:|---:|
| Windows [trước](evidence/actual-9596.json) · [sau](evidence/actual-9592.json) | 90 | 6,948 | 14,919 | 1,521 → 5,561 |
| Windows rộng [trước](evidence/wide-9596.json) · [sau](evidence/wide-9592.json) | 108 | 6,367 | 14,919 | 1,166 → 4,596 |
| AVD và menu [trước](evidence/actual-9573.json) · [sau](evidence/actual-9593.json) | 126 | 6,948 | 13,631 | 1,521 → 5,561 |

- [UI Automation Windows](evidence/windows-pdf-ax.json) nhận diện 9 điều khiển Reader. [Windows](evidence/windows-reader.json) và [AVD](evidence/android-reader.json) giữ trang 4 và 125% qua 20 kích thước mỗi nền tảng. Tìm, highlight và hoàn tác có kết quả trong [nhật ký Windows](evidence/windows.jsonl) và [nhật ký Android](evidence/android.jsonl). [Ctrl + cuộn](evidence/gesture-9592.json) đạt 200%, [chụm hai ngón qua CDP](evidence/gesture-9593.json) đạt 210%, giữ trang sau đóng, đủ 12 mảnh cho ba trang. Đã giải mã và kiểm mẫu màu trên [12 mảnh Android](evidence/tiles-9593.json).
- [Cây Android](evidence/android-confirm-ax.json) xác nhận focus bàn phím ở nút quay lại. 14 ảnh tb-0 đến tb-13 đối chiếu vòng focus TalkBack với tọa độ node, gồm [quay lại](evidence/tb-10.png), [xác nhận](evidence/tb-11.png), [quay lại lần nữa](evidence/tb-12.png). Đã nghe [hộp nộp thi](evidence/spoken.wav) và [hai nút](evidence/buttons.wav). Dịch vụ đọc vai trò heading, timer, button và gợi ý chạm hai lần. Giọng en-US đọc sai âm tiếng Việt, kể cả phân số 0/5. Ứng dụng khai báo lang=vi. Chưa đạt đánh giá giọng tiếng Việt. Không tự cài giọng hay thay bộ gõ.
- [Gboard Xiaomi](evidence/gboard-9594.json) gõ từng phím bằng chạm ADB trên bàn phím thật của hệ thống. gaay mee thành Gây mê, có mã 229. [Phím số](evidence/numeric-9594.json) giữ me6, hộp tìm kiếm và điều hướng nguyên trạng. Không xác nhận chuyển đổi VNI. Windows chỉ bật en-US, Telex và Number Key-Based đều tắt. Kiểm composition và 229 trên WebView2 và AVD đã đạt. Chưa kiểm bàn phím vật lý với hai bộ gõ tiếng Việt, chưa bao phủ mọi chỉ báo ngoài Reader.

## G5 · Drive thật, toàn vẹn và đóng gói

PO duyệt Drive thật và xác nhận cùng Gmail phụ QA. Hai kho hoàn toàn mới trong data/qa/ui21-w5p-drive-a và -b, hai device ID khác nhau. R1 đã đối chiếu SHA chỉ dùng lấy phiên OAuth qua trình duyệt do người dùng đăng nhập. Wave 5 chạy các lệnh IPC đồng bộ trong từng kho đã đăng nhập. Bản QA tách cấu hình OAuth, không tự đăng nhập mới hay kiểm refresh bằng Wave 5. Không đọc hay xuất token. Không kiểm Drive thật trên Android vì ID và chữ ký QA riêng.

- [A](evidence/drive-first-a.json) tạo bộ thẻ thử, [tải PDF](evidence/drive-upload-a.json) và đồng bộ. [B](evidence/drive-return-b.json) nhận sách và đổi tên bộ thẻ, [A nhận ngược](evidence/drive-verify-a.json). [B xác minh](evidence/drive-verify-b.json) và A đều mở ảnh trang 3 ở 2448 × 3168. [Đối chiếu tệp và SQLite](evidence/drive-db.json) khớp SHA-256, đúng một bộ thẻ mang tên mới, schema 1, quick_check ok, không lỗi khóa ngoại.
- Có sự kiện QA cũ trên Drive và có lượt đồng bộ tiếp phát sinh sự kiện. Hai lần lặp cuối ở [A](evidence/drive-repeat-a.json) và [B](evidence/drive-repeat-b.json) đều 0 gửi, 0 áp dụng mới, 0 tạm hoãn, 0 chờ gửi. Giữ dữ liệu giả trên Drive và phiên trong hai kho QA đã đóng. Không thu hồi quyền tài khoản. Chỉ thử gián đoạn tải 650 MiB trên mock.
- [Cổng QA](evidence/gate.txt) đạt SLICE4_QA_PASS=True. Rust 215 đạt, 2 bài bỏ qua mặc định đã chạy riêng. Benchmark sao lưu dùng bản sao SQLite QA, 58,0–95,5 ms trong debug. Clippy, TypeScript, 221 Vitest, 9 JUnit và bộ release của cổng QA đạt. 11 tài sản, 8 font, không CDN. Windows EXE + PDFium 20.656.640 byte, chưa ký Authenticode. ARM64 tối ưu 22.834.795 byte, ELF 16 KiB. [Bốn APK](evidence/android-package.json) đạt chữ ký v2 và kiểm manifest. Hai APK chạy thử có cùng thư viện native với bản QA tối ưu theo ABI. Giữ các gói QA trên Xiaomi đã dừng, không gỡ hay xóa dữ liệu. Đã xóa khóa ký tạm tạo riêng cho lượt thử. Nếu dựng APK với khóa khác, cần dùng ID QA mới để cài song song.
- Đã tái kiểm hồ sơ Wave 0–5, lượt vá bảo mật và phiếu A/B. Quét lịch sử Git 154 commit theo cấu hình hiện hành với sáu ngoại lệ dấu vân tay cũ không có phát hiện mới, npm và RustSec 0 lỗ hổng. Còn cảnh báo bảo trì chrono trong lockfile, không có trong ba cây dựng. Còn cảnh báo chunk Vite, Java/Gradle và tên PDB trùng lúc dựng Windows. Không thay gói phân phối R1, cả bốn SHA-256 khớp.

**Ngoại tuyến.** [WebView2](evidence/offline-9592.json) và [WebView Android](evidence/offline-9593.json) đều tải đủ font, hiện nội dung chính và đọc danh sách 7 sách khi giả lập mất mạng. Windows còn chặn phân giải tên trong tiến trình WebView2. Chưa ngắt mạng toàn máy Windows. [Khởi động nguội AVD API 35](evidence/cold.json) khi hệ thống không có mạng mặc định cả trước và sau, Android báo TotalTime 658 ms cho Activity. Reader mở lại trang 4, giải mã được ảnh 1360 × 1920 khi ngoại tuyến. Đã dừng gói QA, gỡ chuyển tiếp cổng và tắt AVD.

## Kiểm lại

Chạy `python -X utf8 docs/design/ui-v2.1/codex/wave-5/pdf/check.py` từ thư mục dự án với Pillow. [Bộ kiểm](check.py) tính lại thống kê từ dữ liệu thô và kiểm SHA-256 bằng [danh mục](evidence/hashes.json). Các script mjs mô tả phép đo trên bản QA đã chạy với CDP, chỉ cho phép đường dẫn dữ liệu thử. Không chạy trong ứng dụng cá nhân. Mọi kết luận giới hạn ở lượt kiểm đã nêu. G6 chưa có hai phiếu độc lập và quan sát người học, không chấm điểm.
