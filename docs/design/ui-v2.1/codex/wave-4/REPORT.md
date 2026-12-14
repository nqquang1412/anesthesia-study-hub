# UI v2.1 · Nghiệm thu Wave 4

**14/12/2026 · Hoàn thành 4A–4G và kiểm hồi quy Wave 0–3 trên Windows và Android giả lập.** Dừng trước Wave 5. Cây làm việc ở `main` tại `fdd4191`, còn giữ các thay đổi từ Wave 0–3. Chưa commit, push, tạo tag hay phát hành. Bản R1 đang phân phối giữ nguyên.

[Kế hoạch](../IMPLEMENTATION-PLAN.md) · [Nhật ký Windows](windows.jsonl) · [Nhật ký Android](android.jsonl) · [Danh sách tệp và SHA-256](run.json)

## 1. Kết quả theo hạng mục

### 4A · OSCE và Sổ tay

- Chuyển tài liệu nguồn sang hộp thoại theo yêu cầu. Khi đóng, focus trở lại **Xem nguồn**. Ở chiều rộng 1024 CSS px, bước đầu nằm trong khung nhìn trên [Windows](windows-osce-1024.png) và [Android](android-osce-1024.png). Cảnh báo non-CDS vẫn hiện. Đã kiểm sáu chiều rộng từ 320 tới 1440 px.
- Trong phiên luyện, chỉ hiện bước đang làm. Đã thử chọn nhánh, đối chiếu, quay lại, giữ hoặc bỏ kết quả, tạm dừng, mở lại, bỏ lượt và xử lý bản nháp trên cả hai nền tảng. Kho QA Windows có sẵn một lượt theo lịch dở dang. Đã bỏ lượt qua UI, chạy lại từ đầu bằng **Luyện tự do** và tạm ngưng lịch thử trước khi đo hàng đợi thẻ.
- [Bài tập](android-exercise-412.png) đặt kết quả gần dữ liệu nhập, liên kết đơn vị và cảnh báo, chỉ lỗi theo trường. Đã chạy 26 ví dụ R1 trên [Windows](windows-formula.json) và [Android](android-formula.json). Khớp 16 Apfel, 6 IBW và 4 ví dụ nhóm `pro` về giá trị và đơn vị. Bốn chuỗi mỗi nền tảng khác cách viết số 0 cuối phần thập phân. Phép so sánh chỉ chuẩn hóa các số 0 này. Đây là kiểm tra tính nhất quán với dữ liệu mẫu đã có, không phải thẩm định y khoa.

### 4B · Thẻ ảnh

Có thể vẽ, chọn, kéo vùng, kéo góc, di chuyển khung nhìn hoặc nhập số. Lịch sử hình học giữ tối đa 50 bước. Đã thử bằng chuột trên [Windows](windows-edited.png) và thao tác chạm trên [Android](android-edited.png). Hủy khi đang kéo không tạo vùng. Đã cắt hình, dịch vùng, chỉnh góc, hoàn tác, làm lại, nhập X = 32%, xóa rồi hoàn tác. Sau khi lưu và [mở lại](android-reopened.png), các ô tọa độ khớp. Sai lệch giữa số hiển thị và dữ liệu lưu dưới 0,15 điểm phần trăm cho cả khung cắt và vùng che. Kiểm thử thành phần bao gồm phản hồi cũ, lỗi phiên bản, đổi nhóm và cắt mất mép.

[Mặt hỏi bản nháp Windows](windows-draft-hidden.png) và [Android](android-draft-hidden.png) dùng bitmap đã che. WebView chặn đọc trực tiếp canvas có ảnh khác origin. Đã lấy mẫu trên ảnh chụp thực tế và đối chiếu với màu nút cùng khung để tính đến khác biệt màu hiển thị. Với thẻ ôn đã lưu, [bộ kiểm độc lập](verify_pixels.py) dựng ảnh kỳ vọng từ PNG gốc và so toàn bộ pixel trên bốn mặt hỏi 2040 × 1728 mỗi nền tảng. Cả tám ảnh đều khớp, kể cả mép dưới và phải. Đã kiểm tra lại ảnh 1×–4×, cuộn không tự chấm và bấm đúp chỉ ghi một lượt.

### 4C · Bảng lệnh và tìm liên sách

Sáu đích dùng sáu biểu tượng tương ứng. Trạng thái trống thông báo số kết quả, không gợi ý Enter khi không có mục. **Ctrl+K** và `cai dat` tìm được Cài đặt. Đổi nhanh `Locator1` sang `Locator4` mở đúng trang 4. [Windows](windows-cross.json) và [Android](android-cross.json) đều qua 24 tổ hợp gồm tám khung nhìn và ba cỡ chữ. Nhãn trang tách khỏi trích đoạn, danh sách còn ít nhất 140 px chiều cao. Kiểm thử tự động bao gồm kết quả đến muộn, sai sách, sai trang và IME.

### 4D · Thiết lập phiên

[Windows](windows-setup-1280.png) và [Android](android-setup-412.png) mặc định **Luyện Tutor**. Lọc danh sách mẫu sang **Đề thi Exam** vẫn giữ Tutor cho tới khi chọn mẫu. Mẫu Exam 90 phút ghi rõ yêu cầu 100, khớp 3, dự kiến 3 cùng lưu ý giữ ca. Nút bắt đầu bấm được ở cả bảy chiều rộng đã đo. Đã kiểm thêm giao bộ lọc rỗng, luyện nháp, nạp mẫu cũ và các bước khóa.

### 4E · Tổng quan

Phân biệt ngày không có dữ liệu với giá trị bằng 0. Khi chỉ có một ngày, phần xu hướng giải thích vì sao chưa vẽ đường. Cột dự báo và bảng theo học phần có nhãn. Chín chiều rộng trên [Windows](windows-dashboard.json) và [Android](android-dashboard.json) không tràn ngang. Hai khoảng lịch có đủ 84 và 182 ô riêng biệt, không bị cắt. [Kho trống](android-empty-dashboard.png) · [Kho có dữ liệu](windows-dashboard-1280.png).

### 4F · Cài đặt

[Chẩn đoán](windows-diagnostics.png) chỉ đọc, có một nút làm mới và không có trường nhập. Các số dùng định dạng `vi-VN`. Windows chặn đường dẫn trắng, giữ đường dẫn hiện có khi hủy chọn và nhập được gói mẫu. Android dùng SAF. Lần đầu hủy, plugin trả thông báo kỹ thuật. Đã xử lý riêng thông báo hủy, giữ lỗi đọc tệp, bổ sung kiểm thử và dựng lại cả hai bản QA. Lần chạy lại hiện **Đã hủy chọn tệp.** và không có cảnh báo lỗi. [Chọn ZIP hợp lệ trên Android](android-saf-import.png) nhập lại thành công cùng gói mẫu qua trình chọn hệ thống. Không đổi năm revision, số phiên, lượt trả lời, lịch ôn hoặc outbox.

### 4G · Chọn theo trang và phân biệt tài liệu

Đã chọn cả trang, bỏ chọn, chọn một rồi chọn cả trang, mở kế hoạch **Ôn cấp tốc** với đúng bảy thẻ và đổi sang Câu hỏi để xác nhận xóa lựa chọn. Kiểm thử thành phần bao gồm đổi trang, loại ID trùng, giữ lựa chọn ngoài trang và đổi bộ lọc. Đã kiểm tủ 1, 5, 6 và 7 cuốn ở 320, 412, 900, 1280 và 1440 px. Hai cuốn trùng tên có mã bản riêng trong nhãn đọc trên [Windows](windows-shelf-same.png) và [Android](android-shelf-same.png). Dấu trang hiện ngoài bìa sau khi chuyển trang. Mục OSCE và Sổ tay trùng tên có thêm thông tin phân biệt.

## 2. Hồi quy Wave 0–3

Đã chạy các luồng trong hai ứng dụng native, dùng dữ liệu mẫu riêng và đối chiếu lại bằng chứng lưu của bốn Wave trước. Số lượng dưới đây tính riêng từng nền tảng.

| Phép kiểm trên Wave 4 | Windows | Android 15 API 35 |
|---|---|---|
| Wave 0 · Xác nhận, quay lại, phím tắt, Exam và bảo vệ dữ liệu | 27 tổ hợp hộp thoại, 3 cách nộp đạt | 27 tổ hợp hộp thoại, 3 cách nộp đạt |
| Wave 1 · Giao diện, nhập liệu, focus, palette | 108 tổ hợp điều khiển và 48 tổ hợp chân thanh bên đạt | 108 tổ hợp điều khiển và 48 tổ hợp chân thanh bên đạt |
| Wave 2 · Bàn học, tra nguồn và đọc PDF | 15 lượt tra nguồn, 9 cỡ Tutor, 20 lượt Reader đạt | 15 lượt tra nguồn, 5 cỡ Tutor, 20 lượt Reader đạt |
| Wave 3 · Mặt hỏi và nút chấm qua 12 chiều rộng, 3 cỡ chữ, 3 giao diện | [216/216](windows-matrix.json) | [216/216](android-matrix.json) |
| SQLite · kiểm tra sau từng mốc | [18 mốc](windows-db.jsonl) | [19 mốc](android-db.jsonl) |

- Exam nộp chủ động khi mới trả lời 1/5, nộp đủ 5/5 và hết 60 giây khi còn hộp xác nhận. Mỗi phiên thêm đúng 5 lượt trả lời, 5 bản ghi ôn và 6 sự kiện chờ đồng bộ. Không trùng lượt. Cả hai lượt ôn cấp tốc giữ nguyên số lần trả lời, lịch ôn và outbox. Cả hai kho kết thúc với 17 lượt trả lời và 19 bản ghi ôn.
- Trên Android, lần đầu mở Thẻ trên kho mới phát sinh [một sự kiện tạo bộ mặc định](android-deck.txt). Bộ kiểm đối chiếu loại và khóa sự kiện. Trên Windows, lịch OSCE thử có sẵn vẫn có 0 lượt chấm. Cả hai kho có `quick_check=ok`, 0 lỗi khóa ngoại, `user_version=1` và cùng mã băm năm `question_revisions` qua các mốc.
- Hai ứng dụng từ chối bản ZIP sai loại, khôi phục bản sao gồm 6 sách, kiểm trạng thái đồng bộ tắt và tạm dừng sau khôi phục bằng dữ liệu QA. Đã thử điều hướng Android **Thêm**, xoay ngang, thao tác Back trước và sau khi đóng Gboard, focus, cây tiếp cận và phím 229. Tỷ lệ tương phản thấp nhất đo cho chữ và vòng focus trong nhóm hộp xác nhận lần lượt là 5,83 và 13,63.

## 3. Môi trường, cách tái kiểm và giới hạn

- Windows 11 build 26200, WebView2 158, khung gốc 1280 × 820 CSS px, DPI 125%. Dữ liệu dưới `data/qa/ui21-w4/data`. Android giả lập x86_64, WebView 124, khung gốc 412 × 915 CSS px, ứng dụng `app.anesthesiastudyhub.rs.wavefourqa`. Các chiều rộng bổ sung được mô phỏng trong WebView. Kiểm tra tương tác bằng WebView, UI Automation, UIAutomator và kiểm tra SQLite chỉ đọc tại các mốc.
- Các bản QA tách khỏi bản người dùng. [Manifest](run.json) ghi hai lượt build. Lượt đầu thu các bằng chứng bố cục, OSCE, tìm kiếm và phát hiện lỗi hủy SAF. Đã dựng lại sau khi sửa. Nhật ký nối tiếp giữ cả lần lỗi và lần kiểm lại. Bộ kiểm đối chiếu trạng thái cuối và JS/CSS đã nạp. Khi mở lại AVD, không còn gói QA lúc đầu. Đã cài lại bản mới, tạo lại dữ liệu mẫu và chạy lại chuỗi đo Android từ đầu. [Ba mốc Android cũ](android-db-initial.jsonl) tách khỏi 19 mốc chính. Không trộn kết quả hai kho.
- 121 tệp frontend và MainActivity trong bản dựng QA khớp cây làm việc. So với Wave 3 có 32 tệp thay đổi, gồm 8 tệp kiểm thử. Không đổi Rust, Kotlin, SQLite, PDFium, thuật toán FSRS hoặc giao thức đồng bộ trong Wave 4. Tám tệp font cục bộ, không thấy tham chiếu CDN hoặc font ngoài trong phép quét dist.
- `npx tsc --noEmit` và `npm run build` đạt. Vitest đạt **219/219** trong 25 tệp. `cargo test --workspace` đạt **214**, 0 lỗi, 2 bài mặc định bỏ qua đều đạt khi chạy riêng với Drive giả lập và benchmark sao lưu. `cargo clippy --workspace --all-targets -- -D warnings` đạt.
- [Chữ ký APK QA v2 và zipalign](android-signature.txt) đạt. SHA-256 của APK đã cài khớp tệp QA. [Manifest và ELF](android-package.txt) xác nhận hai cờ sao lưu và trích thư viện đều tắt, không có quyền Camera, Storage hoặc Read Media, bốn đoạn LOAD của thư viện ARM64 căn 16 KiB.
- Chưa chạy trên điện thoại thật hay thực thi ARM64. Chưa kiểm âm thanh TalkBack, bộ gõ Telex/VNI thật hoặc Drive thật. Không suy ra điểm UX, mức an toàn y khoa hay điều kiện phát hành từ các phép kiểm này. Wave 5 vẫn chờ PO.

Có thể kiểm lại bằng chứng tại thư mục gốc bằng Python và Pillow. Các lệnh chỉ đọc hồ sơ đã lưu, không mở ứng dụng hoặc dữ liệu người dùng.

```powershell
foreach ($wave in 4,3,2,1,0) {
    python -X utf8 "docs/design/ui-v2.1/codex/wave-$wave/check.py"
    if ($LASTEXITCODE) { throw "Wave $wave" }
}
python -X utf8 docs/design/ui-v2.1/codex/wave-4/verify_pixels.py
if ($LASTEXITCODE) { throw 'Kiểm tra ảnh' }
```
