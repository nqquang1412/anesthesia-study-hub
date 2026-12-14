# UI v2.1 · Wave 5 · Tái kiểm độc lập

> [Chốt Wave 5 cho sử dụng cá nhân · 14/12/2026](close/REPORT.md). G3, G5 đạt phạm vi PO duyệt. G6 đạt theo hai phiếu nội bộ cùng do Codex chấm. Không có hai người đánh giá độc lập hoặc quan sát người học. Sẵn sàng chuẩn bị Wave 6.

> **[Kết quả sau vá bảo mật](recheck/REPORT.md)** có thêm Xiaomi ARM64, kiểm đủ nhánh OSCE và thứ tự focus TalkBack. Các kết quả bên dưới thuộc lượt đầu trước khi nâng SQLite và ZIP.

**14/12/2026 · Đạt cổng kỹ thuật QA. Chưa đủ điều kiện nghiệm thu toàn bộ G0–G6. Dừng trước Wave 6.**

Đã chạy lại hai ứng dụng native, so với giao diện R1 và kiểm hồi quy Wave 0–4 trên cây làm việc `main` tại `fdd4191`. Wave 5 bổ sung công cụ đánh giá, bộ dữ liệu thử và bằng chứng. Không thay mã ứng dụng, thuật toán, dữ liệu người dùng hay học liệu. Không stage, commit, push, gắn tag hoặc phát hành. Bốn tệp phân phối R1 vẫn khớp `SHA256SUMS.txt`.

[Phiếu A/B ngoại tuyến](review.html) · [Đối chiếu 120 vị trí](baseline-map.csv) · [Nhật ký cổng QA](gate.txt) · [Kết quả quét](scans.txt) · [Mã băm](run.json) · [Tiêu chí](../ACCEPTANCE-CRITERIA.md)

## 5A · So sánh trước và sau

Có 141 cặp Windows và 37 cặp Android, mỗi cặp có ảnh gốc, thời điểm, viewport, DPR, chế độ hiển thị, phiên bản WebView, focus, nhãn, khung điều khiển và kết quả thử điểm giữa. Trường inset trống nếu biến CSS tương ứng không được đặt. Tệp JSON nằm cạnh PNG cùng tên. [Bản đồ](baseline-map.csv) đối chiếu 120 dòng cũ theo tác vụ. Nhiều tên cũ chỉ cùng trạng thái. R1 ở đây dùng frontend và MainActivity khớp mã `9b84ea3`, dựng lại từ HEAD với backend hiện tại để tách ảnh hưởng của giao diện. Dữ liệu đều là dữ liệu thử.

| Quan sát | R1 | Ứng viên |
|---|---|---|
| Bấm nộp sau khi trả lời 1/5 | Chuyển ngay sang [xem lại](pairs/windows/r1/1280x820-light-exam-submit.png) | [Xác nhận trên Windows](pairs/windows/app/1280x820-light-exam-submit.png) và [Android](pairs/android/app/412x915-light-exam-submit.png). Có thể hủy và tiếp tục |
| Android 412 × 915, thẻ ảnh sau lật | [0/4 tâm nút trong tầm chạm](pairs/android/r1/412x915-light-ratings.png) ở vị trí ban đầu | [4/4](pairs/android/app/412x915-light-ratings.png), cả nút lật cũng trong tầm chạm ở mặt hỏi |
| Windows 700 × 600 và 800 × 600 | [Cần cuộn để chấm](pairs/windows/r1/700x600-light-ratings.png) | [Cả bốn mức trong khung](pairs/windows/app/700x600-light-ratings.png). Từ 1024 px trong các khung đã ghép, hai bản đều đạt 4/4 |
| Tra nguồn Windows | Khi đổi về 700 px từ cửa sổ rộng, [R1](pairs/windows/r1/700x600-light-source.png) không còn ô trang PDF | [Ứng viên](pairs/windows/app/700x600-light-source.png) giữ trang 1. Đo riêng 1067, 1068 và 1069 px xác nhận chuyển từ hộp thoại sang chia đôi khi vùng làm việc đạt 1016 px |
| Bỏ lượt OSCE | [Trước thao tác](pairs/windows/r1/1280x820-light-osce-before-discard.png) và [sự kiện confirm của hệ thống](pairs/windows/r1/discard-dialog.json) | [Trước thao tác](pairs/windows/app/1280x820-light-osce-before-discard.png) và [hộp xác nhận trong ứng dụng](pairs/windows/app/1280x820-light-osce-native-confirm.png) |

**Giới hạn ghép cặp.** Riêng xác nhận OSCE, ảnh ghép dừng ngay trước khi mở hộp vì WebView không chụp được hộp hệ thống của R1. Các cặp khi bấm nộp hoặc đổi kích thước cho thấy kết quả khác nhau của cùng thao tác. Đồng hồ chạy thật, ID và thứ tự vùng che có thể khác. Các cặp thẻ dùng để so khả năng tiếp cận lệnh, kiểm pixel dùng ảnh nguồn riêng của từng máy. Khi mở trình sửa Studio, trường `pdf` của R1 có thể phản ánh ô tọa độ đầu tiên. Loại trường đó khỏi phép so số trang. Các cửa sổ chính dùng cùng dữ liệu thử theo tác vụ, không suy ra khác biệt hiệu suất hay điểm từ tổng pixel thay đổi. Màu theo theme của loạt ảnh được đặt qua DOM. Lưu và nạp lại tùy chọn được kiểm riêng qua UI.

### Phiếu chấm độc lập

Mở [review.html](review.html) từ thư mục này. Hai người dùng hai lượt riêng, không đọc kết quả của nhau. Thứ tự A/B đổi theo người và nền tảng. Đây là cách giấu tên hiển thị, đường dẫn ảnh vẫn có thể tiết lộ phiên bản. Chấm chín chiều theo [rubric](../ACCEPTANCE-CRITERIA.md), ghi ID ảnh, mức trừ và lý do. Tải từng phiếu JSON trước khi đóng. Để trống ô thiếu bằng chứng. Thực hiện hủy nộp, tra trang rồi quay lại, lật và chấm, tìm trạm và chỉnh hai vùng trên ứng dụng. Ghi thời gian, cuộn, chọn nhầm và khả năng hoàn thành vào [mẫu tác vụ](../evidence/retest.csv). Lưu riêng hai phiếu và xử lý chênh lệch trước khi tổng hợp.

Chưa có hai phiếu độc lập, biên bản bất đồng hay phiên đối chiếu với người học. Không tự điền điểm. Các mốc 70,4 Desktop, 66 Android, 82 Design System và 72 Responsive thuộc audit cũ. **G6 chưa xác minh** cho mục tiêu Desktop ≥90, Android ≥85 và Design System ≥82, không giảm so với R1 đo cặp.

## 5B · Kiểm chứng native và hồi quy

[Windows](windows.jsonl) · [Android](android.jsonl) · [SQLite Windows](windows-db.jsonl) · [SQLite Android](android-db.jsonl) · [APK](android-package.json)

| Phạm vi | Windows | Android |
|---|---|---|
| Nền tảng | Windows 11, WebView2 158. Tổng quan qua 4 mức hệ số WebView 1, 1,25, 1,5 và 2 | AVD Android 15 API 35 x86_64, WebView 124. Xoay thật 915 × 412, 6 đích nhận focus. Cỡ chữ hệ thống 100, 150 và 200%, thân chữ 16, 24 và 32 px |
| Wave 0 | 27 tổ hợp xác nhận, focus an toàn qua [UIA](windows-confirm-ax.json), Exam, hủy chọn ZIP và bản nháp | 27 tổ hợp, focus qua [UIAutomator](android-confirm-ax.json), Back và SAF |
| Wave 1 | 108 điều khiển, 48 chân thanh bên, 3 chế độ nạp lại, Alt+1…6, Ctrl+K, IME 229 | Cùng ma trận, Gboard mở và đóng, Back trả vùng nhìn cho bảng lệnh |
| Wave 2 | 15 lượt đổi kích thước khi tra nguồn, 20 lượt Reader, 6 PDF, tìm trang 4, tô sáng và hoàn tác, kéo và đổi bên | 15 lượt tra nguồn, 20 lượt Reader, 6 PDF, tìm trang 4, tô sáng và hoàn tác |
| Wave 3 | [216/216 tổ hợp](windows-matrix.json) lật và chấm. Cuộn và bấm đúp chỉ ghi 1 lượt | [216/216 tổ hợp](android-matrix.json), [Thêm](android-more-ax.json) trả focus đúng sau khi đóng, đủ 6 đích |
| Wave 4 | 26 ví dụ, OSCE rẽ nhánh và mở lại, 24 trường hợp tìm liên sách, 7 kích thước thiết lập, 84/182 ô lịch, chọn 5 thẻ, chỉnh ảnh bằng chuột | Cùng ma trận, chỉnh ảnh bằng chạm và hủy SAF đúng thông báo |
| SQLite | 12 mốc, 41 lượt trả lời, 42 lượt ôn, 66 sự kiện chờ | 12 mốc, cùng số lượng, cùng hash 20 revision cuối |
| ZIP | [3 ZIP CRC hợp lệ](windows-zip.json), gồm tự động và thủ công có hoặc không có PDF | [3 ZIP CRC hợp lệ](android-zip.json), khôi phục đúng 6 PDF |

**Exam và dữ liệu.** Đã kiểm hủy, tải lại khi đang thi, nộp thiếu, nộp đủ, hết 60 giây khi hộp đang mở. Với [bộ 20 câu](qa_twenty.rs), cả hai bên giữ 19 câu đã làm và một cờ sau khi hủy và tải lại. [Windows 19/20](windows-nineteen.png) · [Android 19/20](android-nineteen.png) · [Android 20/20](android-full20.png). Xác nhận kép chỉ thêm 20 lượt trả lời, 20 lượt ôn và 21 sự kiện. Không trùng session item. Mỗi lần kiểm đều có `quick_check=ok`, schema v1 và 0 lỗi khóa ngoại. Năm revision ban đầu giữ nguyên hash sau khi thêm 15 câu. [Ca bốn bước](qa_four.rs) trong kho phụ cho phép kiểm bước 2–4 bị khóa. Hai IPC tìm và kiểm trạng thái chỉ mục bị chặn bằng `exam_active` trên cả hai phiên bản. Ôn cấp tốc giữ nguyên hash FSRS và outbox. Bản nháp không ghi thêm lượt ôn.

**Ảnh và học liệu.** Mỗi nền tảng có 4 mặt hỏi 2040 × 1728 khớp từng pixel với ảnh nguồn đã áp mặt nạ kỳ vọng. Đã kiểm khung cắt, hủy kéo, kéo vùng, sửa góc, hoàn tác, làm lại, nhập X = 32%, lưu và mở lại. [Windows](windows-formula.json) và [Android](android-formula.json) đều khớp 26 ví dụ mẫu về giá trị và đơn vị sau chuẩn hóa số 0 thập phân. Kiểm nhất quán học liệu, không thẩm định y khoa.

**Kết quả kỹ thuật.** [Cổng QA](gate.txt) trả `SLICE4_QA_PASS=True`. Rust 214 đạt, 2 ca bỏ qua theo mặc định đã chạy riêng. Clippy, TypeScript, build, Vitest 219/219 trong 25 tệp và Kotlin 9/9 đạt. Bộ Rust gồm ZIP hỏng, rollback khi đổi kho lỗi, dừng sau khôi phục, tiếp tục hoặc reset, thử upload gián đoạn 650 MiB bằng Drive giả lập. Benchmark sao lưu trên bản sao SQLite QA mất 16,0–25,4 ms khi chưa có ZIP và 20,9–30,7 ms khi có 7 ZIP. Đây là phép đo thư viện trên máy dựng.

Frontend của ứng viên khớp 11 tệp dist Wave 4 gồm 8 font cục bộ, không phát hiện CDN. EXE và PDFium cộng 20.571.648 byte. Hai APK QA tối ưu có ID riêng `w4qa` theo quy định của script. ARM64 22.785.651 byte, ELF 16 KiB. Hai bản Android dùng điều khiển WebView có hậu tố `wavefiveqa` và `wavefiveaux`, thư viện native khớp từng byte gói QA x86_64 tối ưu. Hai gói so sánh dùng `refvfive` và `refvaux`. Cả bốn APK đã cài khớp SHA-256. Đã kiểm chữ ký v2, zipalign, cờ backup, trích thư viện, cleartext và quyền cấm. Windows dùng marker riêng dưới `data/qa/`. Không chạy cổng phát hành.

**Hiệu suất thăm dò.** Với 22 yêu cầu liên tiếp trên chỉ mục sẵn có, 5 kết quả đầy đủ mỗi lần, p95 đo từ phía bộ điều khiển qua IPC là 7,48 → 4,99 ms trên Windows và 6,25 → 8,45 ms trên Android. [Windows R1](pairs/windows/r1/index-times.json) · [Windows ứng viên](pairs/windows/app/index-times.json) · [Android R1](pairs/android/r1/index-times.json) · [Android ứng viên](pairs/android/app/index-times.json). Có tác vụ build nền và khác profile Windows. Không kết luận nhanh hơn hay chậm hơn từ mẫu này. Chưa đủ TTFR và p95 nguội/nóng với corpus chuẩn.

## Quyết định nghiệm thu

| Cổng | Kết luận |
|---|---|
| G0–G1 | Đạt các kịch bản an toàn và nghiệp vụ đã chạy. Không phát hiện P0 mới trong các luồng này. Chưa mô phỏng mọi thứ tự lỗi ghi và sleep/resume thật |
| G2 | Đạt các ma trận định lượng đã ghi. Không thấy document tràn ngang trong 178 cặp. Không suy rộng ra mọi thiết bị |
| G3 | Một phần. Tương phản nhỏ nhất trong hộp xác nhận là 5,83 cho chữ và 13,63 cho vòng focus. [TalkBack](android-talkback.json) có dịch vụ hoạt động và touch exploration. Ba lượt vuốt chưa xác nhận focus chuyển đúng giữa các nút. Chưa nghe đọc, chưa kiểm Telex/VNI vật lý hoặc đủ các màu và chỉ báo trên mọi màn hình |
| G4 | Đạt các phép kiểm ảnh và ví dụ đã nêu. Chưa chạy mọi nhánh của cả bốn trạm trên từng nền tảng |
| G5 | Cổng QA đạt. Chưa chạy ARM64 trên máy thật, Drive thật, đủ thử nghiệm cold start khi ngắt mạng hoặc benchmark chuẩn. Còn kết quả quét cần xử lý |
| G6 | Chưa xác minh. Giữ nguyên baseline |

**Kết quả quét riêng.** [cargo audit](scans.txt) trả mã lỗi, ghi 7 cảnh báo lỗ hổng trong lockfile hiện có, gồm 1 ở `libsqlite3-sys 0.33.0` và 6 ở `zip 2.6.1`, cùng cảnh báo bảo trì `chrono`. Gitleaks báo 6 vị trí `generic-api-key` trên lịch sử, 5 ở fixture `e9bb25e` và 1 ở `spike.rs` tại `69601f7`. Chỉ lưu đường dẫn, ID và vị trí. Chưa xác nhận rò rỉ hay khả năng khai thác. Không bỏ qua cảnh báo, không sửa lịch sử Git hoặc nâng dependency trong đợt kiểm UI.

**Ghi chú tái lập.** Chạy trên hai kho mới cho mỗi lượt so sánh. Chỉ nạp fixture tổng hợp. Lần đầu tra nguồn còn thiếu bí danh nên đã thêm cùng bí danh cho tài liệu 7 trang và chụp lại. Bộ kiểm IME ban đầu nối chuỗi vào truy vấn cũ, đã xóa truy vấn trước khi đo lại. R1 không tự mở lại Exam sau reload, đã dùng Mở phiên để vào cùng tác vụ. Đã kiểm độc lập hash các tệp sau đợt đo và nạp lại các bộ kiểm Wave 0–4. Dữ liệu phụ trợ trong `target/ui21-w5` chỉ dành cho QA. Đã dừng ứng dụng, trả cỡ chữ và xoay màn hình giả lập về ban đầu, tắt AVD và xóa khóa ký thử. Không gỡ app trên máy thật.

Chạy tại root với Python 3, Pillow, Node và Chrome hoặc Edge. Các lệnh này kiểm hồ sơ đã lưu và phiếu A/B ngoại tuyến. Mã băm văn bản Wave 5 dùng LF.

~~~powershell
foreach ($wave in 0..5) {
    python -X utf8 "docs/design/ui-v2.1/codex/wave-$wave/check.py"
    if ($LASTEXITCODE) { throw "Wave $wave" }
}
node docs/design/ui-v2.1/codex/wave-5/review-test.mjs
if ($LASTEXITCODE) { throw 'Phiếu A/B' }
~~~

Dừng ở Wave 5. Chưa đủ bằng chứng để thay baseline hoặc phê duyệt phân phối.
