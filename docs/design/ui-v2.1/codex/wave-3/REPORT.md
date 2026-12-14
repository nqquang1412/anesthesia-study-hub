# UI v2.1 · Nghiệm thu Wave 3

**14/12/2026 · Đã triển khai 3A–3C và kiểm hồi quy Wave 0–2 trên Windows và Android giả lập.** Các phép kiểm kỹ thuật dưới đây đều đạt. Dừng trước Wave 4. Cây làm việc vẫn ở `main` tại `fdd4191`. Chưa commit, push, tạo tag hay phát hành. Gói R1 đang phân phối giữ nguyên.

[Ảnh bốn tab và nút Thêm](android-nav.png) · [Khi mở Thêm](android-more.png) · [Bàn học](android-tutor-front-412.png) · [Thẻ ảnh](android-ratings.png) · [PDF khi bật bàn phím](android-sheet-ime.png) · [Kế hoạch](../IMPLEMENTATION-PLAN.md)

## 1. Thay đổi và kết quả

### 3A · Điều hướng ngoài phiên và trong phiên

PO chọn thử **Thêm** sau bốn tab **Tổng quan, Học, Thư viện, Thẻ**. Trên màn hình dọc, chạm Thêm sẽ mở **OSCE & Sổ tay** và **Cài đặt**. Focus vào OSCE khi mở và về Thêm khi dùng Back. Trên màn hình ngang rộng, thanh bên giữ cả sáu đích.

- Đã mở cả sáu đích. [12 tổ hợp điều hướng](android-nav.json) gồm chiều rộng 320, 360, 390, 412 CSS px và cỡ chữ 100%, 150%, 200%. Mỗi nút có vùng chạm ít nhất 48 × 48 CSS px và không chồng vùng nội dung. [Cây tiếp cận Android](android-more-ax.json) xác nhận tên, kích thước và focus khi chạm Thêm. [Xoay màn hình AVD sang ngang](android-avd-rotation.png) cho vùng 915 × 412 CSS px. Sáu nút thanh bên đều lấy được focus và cuộn tới được.
- Khi duyệt câu, học Tutor hoặc ôn thẻ, ẩn điều hướng chung trên điện thoại. Gom công cụ Tutor vào [Thao tác học](android-tools.png), giữ riêng thao tác chính và giữ giới hạn của Exam. Thanh trên của Tutor thu từ 109 xuống 57 px ở chiều rộng 320 px với bộ câu mẫu. Các nút trả lời và chấm giữ khoảng trống ít nhất 20 px ở đáy.
- Đã đo sáu kích thước cho từng trạng thái [Tutor trước nộp](android-tutor-front.json), [sau nộp](android-tutor-back.json), [thẻ trước lật](android-image-front.json) và [sau lật](android-image-back.json). Cả 24 lượt đều còn chỗ đọc, không tràn ngang và nút chính nhận được thao tác. Trên Windows, [thanh bên](windows-rail-915.png) vẫn truy cập đủ sáu đích.

### 3B · Thẻ ảnh, Cloze và lịch ôn

- Ảnh vừa khung theo cả chiều ngang lẫn chiều dọc. Có nút mở toàn khung, thu phóng theo bước 50%, về 100% và đóng. Đã sửa sai lệch khi thanh cuộn xuất hiện ở mức phóng lớn. Ảnh mẫu 2.040 × 2.880 px hiển thị ở 4× với chiều rộng bằng bốn lần mức vừa khung, sai số dưới 1 CSS px trên cả hai nền tảng. Đã cuộn đến bốn góc, trở về vừa khung và kiểm focus sau khi đóng. Xem [Windows 1×](windows-fit.png), [4×](windows-zoom.png), [Android 1×](android-fit.png), [4×](android-zoom.png).
- Kiểm thêm ảnh cắt ngang 2.040 × 1.728 px, lần lượt hỏi ở bốn góc. Mỗi mặt hỏi nhận PNG không kèm lời giải. Sau khi lật, PNG trùng ảnh gốc do trình sửa trả về. Đối chiếu toàn bộ **3.525.120 pixel** mỗi mặt hỏi, gồm 220.320 pixel trong các vùng che. **0 pixel sai ở cả 8 ảnh**. Kết quả [Windows](windows-pixels.json) và [Android](android-pixels.json) dùng ảnh gốc của chính nền tảng đó. Hai bản PDFium có thể raster hóa khác nhau. Không suy ra hai ảnh gốc giống nhau.
- Cuộn dọc Cloze không chấm. Có nút thay cho vuốt. Hủy cử chỉ, mất pointer, phản hồi ảnh đến trễ, lỗi tải, lật đúp và IME có kiểm thử riêng. Nút **Quản lý thẻ này** mở kho tại đúng thẻ, bỏ bộ lọc đang che thẻ. Kiểm nút lật và bốn mức chấm ở **216/216** tổ hợp mỗi bên, gồm 12 chiều rộng × 3 cỡ chữ × 3 giao diện × 2 mặt thẻ. [Windows](windows-matrix.json) · [Android](android-matrix.json).
- Bấm chấm hai lần chỉ sinh một bản ghi trên từng thẻ. Thẻ ảnh được chấm Tốt hẹn lại sau 3 ngày, Cloze được chấm Lại hẹn sau 10 phút với dữ liệu mẫu. Phiên ôn cấp tốc thẻ ảnh giữ nguyên giá trị băm của toàn bảng `srs_cards` và số dòng `srs_review_logs`, `answer_attempts`, `sync_outbox` trước và sau phiên. [Windows](windows-cram.png) · [Android](android-cram.png).

### 3C · Bằng chứng PDF và bàn phím

Khung PDF trên Android dành cho tra cứu, có nút chuyển trang và thu phóng, tìm kiếm, đóng và đường mở sang Thư viện. Đã tách các lệnh chỉnh sửa và phím tắt ghi dữ liệu ra khỏi khung này. Với [năm lượt đổi kích thước](android-evidence.json) gồm 320 px và ngang 915 px, vẫn giữ đúng trang và mức 125%. Back lần lượt ẩn bàn phím, đóng tìm kiếm, đóng khung và trả focus về trích dẫn. Trên Windows, Esc đóng [trình sửa ảnh](windows-nested.png) trước khi đóng khung nguồn.

Khi Gboard mở, Android vẫn báo `visualViewport.height` khoảng 915 px. Lần thử đầu, bảng tìm nhanh kéo dài đến 891 px trong khi mép trên bàn phím ở 578 px. `MainActivity.kt` nay chuyển giới hạn thực do IME cung cấp cho WebView. Giao diện lấy chiều cao nhỏ hơn giữa hai số đo để tránh trừ hai lần. Trên bản sửa, [kết quả cuối](android-gboard-last.png) nằm ở 545 px, bảng kết thúc ở 554 px. [Khung PDF](android-sheet-ime.png) vẫn có 328 px chiều cao để đọc và trở lại 583 px sau khi ẩn bàn phím.

## 2. Hồi quy và toàn vẹn dữ liệu

Hai ứng dụng chạy với kho riêng và dữ liệu tổng hợp. Mỗi bên có nhật ký sự kiện, ảnh và truy vấn SQLite chỉ đọc riêng. Bảng sau ghi kết quả của các lượt thử trong Wave 3.

| Phạm vi | Windows | Android |
|---|---|---|
| Wave 0 · Nộp thi, tải lại nháp, câu khóa, hủy thao tác | [Sự kiện](windows.jsonl) · [xác nhận](windows-confirm.png) · [hết giờ](windows-timeout.png) | [Sự kiện](android.jsonl) · [xác nhận](android-confirm.png) · [hết giờ](android-timeout.png) |
| Wave 1 · Hộp thoại, điều khiển, chân thanh bên | [27/27](windows-dialog.json) · [108/108](windows-controls.json) · [48/48](windows-footer.json) | [27/27](android-dialog.json) · [108/108](android-controls.json) · [48/48](android-footer.json) |
| Wave 2 · Đổi bố cục khi tra nguồn, Tutor, Reader | [15/15](windows-adaptive.json) và [3 biên thanh ghim](windows-pinned.json) · [9/9](windows-tutor.json) · [20/20](windows-reader.json) | [15/15](android-adaptive.json) · [5/5](android-tutor.json) · [20/20](android-reader.json) |
| SQLite · kiểm tra sau từng thao tác | [17 lần](windows-db.jsonl) | [17 lần](android-db.jsonl) |
| Cây tiếp cận · xác nhận và chấm thẻ | [UI Automation](windows-confirm-ax.json) · [bốn mức](windows-ratings-ax.json) | [UIAutomator](android-confirm-ax.json) · [bốn mức](android-ratings-ax.json) |

- Hủy xác nhận không ghi lượt làm. Ba phiên thi nộp thủ công 1/5, làm đủ 5/5 và hết giờ 0/5 đều ghi đúng 5 lượt làm và 5 lượt ôn mỗi phiên. Không trùng lượt làm theo `session_item_id`. Sau các lượt thử, mỗi kho có 17 lượt làm và 19 lượt ôn. `quick_check` luôn trả `ok`, không lỗi khóa ngoại, `user_version = 1`. Băm danh sách ID và `presentation_sha256` của năm `question_revisions` không đổi.
- Đã thử tạo Cloze, giữ nháp, hủy chọn tệp, dán ảnh, tạm dừng và tiếp tục OSCE, bỏ phiên luyện nháp, hủy khôi phục, từ chối ZIP sai, sao lưu và khôi phục lại sáu PDF. Đồng bộ mô phỏng về `pausedAfterRestore` sau khôi phục. Kiểm lại Ctrl+F, đánh dấu và bỏ đánh dấu, vị trí trang khi mở lại. Kiểm cả trang thực tế nhìn thấy và số trang trong ô nhập.
- Đã kiểm 3 giao diện, lưu tùy chọn qua khởi động lại, Alt+1…6, Tab, Shift+Tab và sự kiện composition với mã 229. Với hộp xác nhận khôi phục, tỷ lệ tương phản nhỏ nhất đo được là 5,83:1 cho chữ và 13,63:1 cho vòng focus.

## 3. Bản chạy và cách kiểm lại

- **Windows** dùng WebView2 158 trên NT 10.0.26200, 1280 × 820 CSS px, DPI 125%. **Android** dùng AVD Android 15 API 35 x86_64, WebView 124, màn hình 1080 × 2400, DPR 2,625. Các độ rộng bổ sung và cỡ chữ 100–200% được đặt trong WebView bằng công cụ kiểm thử. Ảnh AVD giữ độ phân giải màn hình, số đo CSS nằm trong JSON.
- [Danh mục và SHA-256](run.json) ghi cả hai lượt build QA. Lượt đầu chạy các luồng dữ liệu và hồi quy, phát hiện lỗi bàn phím và tỷ lệ phóng. Sau khi sửa, đã build lại hai nền tảng, kiểm lại điều hướng, khung nguồn, IME, kích thước nút, ảnh, ôn cấp tốc, Tutor và bố cục Bàn học. Những luồng như nộp thi, sao lưu và khôi phục dùng bằng chứng lượt đầu. Nhật ký giữ cả hai lượt, dùng sự kiện cuối khi lặp cùng tên.
- Đối chiếu 112 tệp trong `src` và `MainActivity.kt` với bản sao build cô lập tại `target/ui21-w3/app`. Có 22 tệp khác bản Wave 2. Hai ứng dụng tải cùng JS và CSS, có tám WOFF2 cục bộ. TypeScript đạt. [Vitest](../evidence/check.mjs) đạt **196/196** trên 22 tệp. `cargo test --workspace` đạt 214 ca, 0 lỗi. Hai ca bỏ qua mặc định về Drive mô phỏng và benchmark sao lưu đều đạt khi chạy riêng. Clippy toàn workspace, mọi target với `-D warnings` đạt.
- Bản QA dùng `tauri/custom-protocol`. APK x86_64 có ID riêng `app.anesthesiastudyhub.rs.wavethreeqa`, ký thử, [chữ ký v2 và zipalign](android-signature.txt) đạt. SHA-256 APK trên AVD khớp tệp đã dựng. [Manifest và ELF](android-package.txt) giữ `allowBackup=false`, `extractNativeLibs=false`, không có quyền Camera/Storage bị cấm. Bốn đoạn LOAD của thư viện ARM64 có căn chỉnh `0x4000`. ARM64 chỉ được biên dịch và kiểm tra tĩnh.
- Đã tắt ứng dụng QA, dừng AVD và xóa khóa ký thử. Không thay đổi Rust, IPC, schema, PDFium, thuật toán FSRS, giao thức đồng bộ hay nội dung y khoa. Không dùng dữ liệu học thật.

Chạy từ thư mục gốc dự án với PowerShell. Lệnh đầu kiểm tra tính toàn vẹn và các điều kiện nghiệm thu của bằng chứng lưu sẵn. Lệnh sau cần Pillow để đối chiếu trực tiếp PNG. Cả hai đều không mở ứng dụng hay kho dữ liệu.

```powershell
python -X utf8 docs/design/ui-v2.1/codex/wave-3/check.py
if ($LASTEXITCODE) { throw "Bằng chứng Wave 3" }
python -X utf8 docs/design/ui-v2.1/codex/wave-3/verify_pixels.py
if ($LASTEXITCODE) { throw "Kiểm tra vùng che" }
```

**Giới hạn.** Nghiệm thu riêng từng nền tảng do cùng một tác nhân thực hiện. Chưa đo thao tác một tay trên điện thoại thật, nghe TalkBack, thử Telex/VNI vật lý, Drive thật hoặc thư viện sách thật. Chưa chấm lại điểm UX, chưa chạy cổng phát hành. Lựa chọn **Thêm** vẫn ở mức thử nghiệm theo quyết định của PO. Chưa triển khai Wave 4.
