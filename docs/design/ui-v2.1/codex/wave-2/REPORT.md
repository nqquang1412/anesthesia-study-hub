# UI v2.1 · Nghiệm thu Wave 2

**14/12/2026 · Hoàn tất 2A–2D trên cây làm việc tại `main` / `fdd4191`.** Đã kiểm riêng Windows và Android giả lập, chạy hồi quy Wave 0–1. Dừng trước Wave 3. Chưa commit, push, tạo tag hay phát hành. Các gói R1 đang phân phối giữ nguyên.

[Kế hoạch](../IMPLEMENTATION-PLAN.md) · [Tiêu chí](../ACCEPTANCE-CRITERIA.md) · [Hồi quy Wave 0](../wave-0/REPORT.md) · [Hồi quy Wave 1](../wave-1/REPORT.md) · [Cấu hình và SHA-256](run.json) · [Trình kiểm tra](check.py)

## 1. Kết quả theo nền tảng

| Phép thử | Windows | Android |
|---|---|---|
| Môi trường | Windows NT 10.0.26200, WebView2 158, 1280 × 820 CSS px, DPI 125% | AVD Android 15 API 35 x86_64, WebView 124, 1080 × 2400, DPR 2,625, vùng 412 × 915 CSS px |
| Bàn học, tra nguồn khi đổi kích thước | [15/15](windows-adaptive.json), thêm [3 biên khi ghim](windows-pinned.json) | [15/15](android-adaptive.json), tiếp tục dùng khung nguồn Android |
| Tutor giữ lựa chọn và đúng trang 2 | [9/9](windows-tutor.json) | [5/5](android-tutor.json) gồm 915 × 412 |
| Kệ sách và Reader | [6/6 sách](windows-books.json), [20/20 chiều rộng](windows-reader.json) | [6/6 sách](android-books.json), [20/20 chiều rộng](android-reader.json) |
| Hồi quy bố cục Wave 0–1 | 399/399 | 399/399 |
| Trạng thái, focus, hành vi và dữ liệu | [Sự kiện](windows.jsonl) · [SQLite](windows-db.jsonl) | [Sự kiện](android.jsonl) · [SQLite](android-db.jsonl) |

Hai ứng dụng QA có kho riêng và chạy Tauri với tài nguyên nhúng. Trình kiểm thử điều khiển từng WebView qua CDP, đối chiếu từng nền tảng với cùng tiêu chí. Các kích thước thử dùng ghi đè viewport, có thêm lượt xoay ở cấp hệ điều hành Android. Lượt kiểm độc lập dùng ảnh, hình học, điểm nhận thao tác, cây tiếp cận và truy vấn SQLite chỉ đọc. Không có người đánh giá thứ hai.

## 2. Phạm vi triển khai và kiểm tra

### 2A · Khung ứng dụng

Windows nhận diện máy chủ qua nền tảng và giữ sáu đích điều hướng khi thu cửa sổ tới 700 px. Thanh bên tự thu còn 52 px dưới 960 px hoặc khi mở Reader hay chia đôi. Có thể chọn mở rộng 240 px từ 640 px, lựa chọn của người dùng được ưu tiên. Kiểm phím Alt+1…6, Ctrl+K, trả focus, chuyển mục và đổi kích thước tới 2048 px rồi thu lại. Android giữ cách mở nguồn của Android khi xoay ngang. Không thay luồng điều hướng phiên học của Wave 3.

[Windows 700 px](windows-source-700.png) · [Windows 960 px](windows-source-960.png) · [Xoay hệ điều hành Android](android-avd-rotation.png)

### 2B · Bàn học và nguồn PDF

Đo chiều rộng thực của vùng chia sau khi trừ thanh ứng dụng và danh sách câu. Từ **1.016 px** có đủ 484 px cho câu hỏi, 12 px phân cách, 520 px cho nguồn. Dưới mức này Windows dùng hộp thoại. Mỗi khung cuộn riêng, giữ cùng trình đọc khi chuyển bố cục. Tỷ lệ khởi đầu 52/48 được giới hạn theo kích thước tối thiểu.

| Tình huống Windows | Hiện hộp thoại | Hiện hai khung |
|---|---:|---:|
| Duyệt nhanh, thanh bên 52 px | 1067 | 1068 |
| Tutor có thêm danh sách câu 58 px | 1125 | 1126 |
| Duyệt nhanh, ghim thanh bên 240 px | 1255 | 1256 |

Đúng ngưỡng, vạch chia chưa thể di chuyển nên không nhận focus. Ở 1280 px, thử kéo tới 558 px, tăng bằng mũi tên tới 574 px, đổi bên và dùng cùng phím về 558 px. Home và End tới 484 và 696 px. Chọn 608 px, thu hẹp rồi mở rộng lại vẫn được 608 px. Android kiểm nút đóng, Back và đường trả focus về nguồn. Bài thi nghiêm ngặt vẫn chặn tra cứu.

[Biên 1068](windows-source-1068.png) · [Hai khung](windows-source-1280.png) · [Tutor Windows](windows-tutor.png) · [Tutor Android](android-tutor.png) · [Khung nguồn Android](android-sheet.png)

### 2C · Nội dung câu hỏi và xem lại

- Bệnh sử có nút gấp/mở với `aria-expanded`. Mở lại giữ nguyên văn bản. Dải sinh hiệu hiển thị nhãn tiếng Việt cho high, low, normal và giữ dữ kiện nguồn. Không tự tính cờ từ giá trị.
- Tách số câu đang xem và số câu Tutor đã làm. Nhãn lựa chọn và kết quả có cột riêng. Đối chiếu đủ bốn lời giải mẫu, không tràn ngang. Nhấn Enter thêm sau khi đã trả lời không chuyển sang bước khác trong phép thử.
- Sau khi nộp Exam, mở Phân tích trong hộp thoại riêng từ thanh tác vụ. Đóng xong vùng câu hỏi giữ nguyên tọa độ và kích thước. Kiểm lại khóa bước, nháp, cờ và ẩn đáp án trước khi nộp.

[Ca Windows](windows-case.png) · [Ca Android](android-case.png) · [Giải thích Windows](windows-rationale.png) · [Giải thích Android](android-rationale.png) · [Phân tích Windows](windows-insights.png) · [Phân tích Android](android-insights.png)

### 2D · Thư viện PDF

Giữ nhập sách trên kệ và chuyển thông tin trang ra ngoài bìa. Mục lục ghim rộng 248 px khi vùng đọc có từ 848 px, mở tạm ở vùng hẹp. Thanh PDF giữ một hàng tại cỡ chữ chuẩn, nhóm lệnh ít dùng vào **Thêm**. Kể cả khi lịch sử đã có dữ liệu, các điều khiển đo được đạt ít nhất 48 × 48 CSS px trong môi trường cảm ứng đã thử.

Mỗi kho có một PDF mẫu và năm PDF tạo cho QA. Mở lần lượt sáu sách, chuyển trang 2, phóng tới 125%, đóng/mở mục lục, Ctrl+F tìm `Locator4` tới trang 4. Kiểm đúng trang thực sự xuất hiện và cùng trình đọc qua 20 chiều rộng từ 320 đến 2048 px. Dùng Range chọn dòng mẫu trên lớp chữ, phát sự kiện chuột, tô nhanh và hoàn tác qua **Thêm**. Số ghi dấu lần lượt 0 → 1 → 0. Đã kiểm riêng việc nhảy trực tiếp tới trang 4, đóng về kệ rồi mở lại. Cả hai nền tảng giữ 125% và đúng tọa độ trang 4 trước và sau, theo sự kiện `reopen-anchor`. Thời gian ở tệp books dừng khi phần tử ảnh hoặc canvas đã gắn vào trang, chưa đo thời gian vẽ đủ bitmap trên sách thật.

[Kệ Windows](windows-shelf.png) · [Kệ Android](android-shelf.png) · [Reader 700](windows-reader-700.png) · [Reader 900](windows-reader-900.png) · [Mục lục Android](android-toc.png) · [Tìm kiếm](windows-search.png) · [Tô sáng Android](android-highlight.png) · [Thêm](android-tools.png)

## 3. Lỗi phát hiện và kiểm lại

| Tình huống | Điều quan sát được | Kết quả sau sửa |
|---|---|---|
| Windows chuyển từ hộp thoại sang hai khung | Ô trang ghi 2 nhưng vùng cuộn cao 5.327 px ở cửa sổ 1280 px và trở lại đầu trang 1. [Số đo trước](windows-position-before.json) | Ràng buộc chiều cao khung theo vùng làm việc. [Windows](windows-position.json) và [Android](android-position.json) kiểm cả tọa độ canvas, tâm vùng nhìn và giá trị ô nhập. |
| Thanh PDF hẹp hoặc có lịch sử | [Windows 320 px](windows-reader-first.json) thiếu chỗ sau khi trừ thanh 52 px. Lịch sử làm thanh xuống hàng ở [900 và 901 px trên Windows](windows-reader-before.json) và [Android](android-reader-before.json). | Khi vùng đọc dưới 304 px, chuyển đường về kệ vào Thêm. Điều chỉnh thời điểm đưa lịch sử vào Thêm theo vùng thật. Kiểm lại đủ 40 tổ hợp nền tảng và chiều rộng. |
| Android xoay ngang qua hệ điều hành | [Trước sửa](before-rail.json), WebView giữ chỗ cho thanh cuộn, còn 46 px và tràn ngang 3 px trong thanh điều hướng. | Giữ cuộn dọc, bỏ phần chiếm chỗ của thanh cuộn ở chế độ thu gọn. Sau khi xoay lại, vùng trong rộng 51 px, sáu nút 48 × 48 px đều nhận focus và điểm chạm giữa nút. Document và main không tràn ngang. |

## 4. Hồi quy Wave 0 và Wave 1

**Bốn ma trận trên mỗi nền tảng** được chạy trên bản cuối. Mỗi trường hợp kiểm kích thước, vùng nhìn, khả năng nhận thao tác và các điều kiện riêng theo thành phần. Không cộng các thao tác nghiệp vụ vào 399 trường hợp.

| Ma trận | Số ca mỗi nền tảng | Windows | Android |
|---|---:|---|---|
| Thẻ ảnh trước và sau lật, 12 chiều rộng, 3 cỡ chữ, 3 nền | 216 | [Đo](windows-matrix.json) | [Đo](android-matrix.json) |
| Cài đặt, biên tập và bảng lệnh, 4 chiều rộng, 3 cỡ chữ, 3 nền | 108 | [Đo](windows-controls.json) | [Đo](android-controls.json) |
| Chân thanh bên mở rộng, 960/1024/1280/1440 px, cỡ chữ 100/150/200%, 2 nền × 2 kiểu chữ | 48 | [Đo](windows-footer.json) | [Đo](android-footer.json) |
| Xác nhận khôi phục, 3 chiều rộng, 3 cỡ chữ, 3 nền | 27 | [Đo](windows-dialog.json) | [Đo](android-dialog.json) |

Các mốc 768/769 px nay thuộc chế độ thanh bên thu gọn. Ma trận thẻ ảnh vẫn kiểm hai mốc này. Độ tương phản nhỏ nhất trên hộp xác nhận khôi phục là 5,83:1 cho chữ và 13,63:1 cho viền focus. Đã kiểm giao diện Sáng, Tối đồng nhất, Hybrid, phông chữ và lưu tùy chọn sau khi khởi động lại. Trên máy Windows có khả năng cảm ứng, ca con trỏ chính xác được mô phỏng bằng cách tạm vô hiệu hóa quy tắc cho con trỏ thô.

**Các luồng và bất biến đã đối chiếu**

- Exam 0/5, hủy, tải lại, 1/5 kèm một cờ, hoàn thành 5/5 và hết giờ. Nút an toàn nhận focus. Hủy không sinh lần trả lời hay lịch ôn. Xác nhận liên tiếp chỉ nộp một lần. Mỗi bài 5 câu thêm đúng 5 lượt trả lời, 5 nhật ký ôn và 6 sự kiện đồng bộ. Mã trình bày của cả 5 revision không đổi, không trùng lần trả lời theo mục, `quick_check` đạt, 0 lỗi khóa ngoại, schema v1. So chênh lệch theo hành động vì số sự kiện vị trí đọc giữa hai kho khác nhau.
- Tutor và tạo Cloze, hủy/bỏ nháp luyện tập, OSCE rẽ nhánh/tạm dừng/tiếp tục/hủy, biên tập, hủy chọn tệp, dán ảnh, hủy khôi phục, từ chối ZIP sai, sao lưu và khôi phục lại 6 sách ở kho QA. Kiểm trạng thái Drive tạm dừng sau khôi phục.
- Back/Esc xử lý lớp trên cùng khi mở tạo thẻ ảnh từ **Thêm** rồi quay lại trích dẫn. Đối chiếu Tab trong hộp thoại, Alt+1…6, Ctrl+K, Ctrl+F, composition và mã phím 229. Có thử Gboard và Back trên AVD. Đọc cây UIA và UIAutomator khi TalkBack bật cho [xác nhận Windows](windows-confirm-ax.json), [Android](android-confirm-ax.json), [bốn mức chấm](android-ratings-ax.json) và [bảng lệnh](android-palette-ax.json).
- Chấm đúp thẻ ảnh và Cloze, cuộn dọc không chấm. Ở lượt lặp, phép kiểm ban đầu giả định thẻ mới tạo đứng đầu hàng đợi. Thẻ cũ vừa đến hạn sau 600 giây đã được chấm trước ở cả hai kho. Đối chiếu theo ID và thời điểm cho thấy hai lần ôn của thẻ cũ cách nhau hơn 602 giây. Chạy lại với đúng thẻ còn lại đưa số thẻ đến hạn từ 1 về 0 và chỉ thêm một nhật ký.

## 5. Build, tính toàn vẹn và giới hạn

- `npx tsc --noEmit` đạt. Vitest qua [trình chạy không nạp tệp môi trường](../evidence/check.mjs) đạt **191/191** trên 22 tệp. `cargo test --workspace` có **214 đạt, 0 lỗi, 2 bỏ qua theo mặc định**. Chạy riêng hai ca Drive mock 650 MiB và benchmark sao lưu đều đạt. Clippy toàn workspace, toàn bộ target với `-D warnings` đạt.
- Bản QA dùng bản sao cô lập trong `target/ui21-w2/app`. Đối chiếu 111 tệp gồm cây src và MainActivity với cây làm việc. Kiểm SHA-256 hai bản nền Wave 1. Windows chạy WebView2 với custom protocol và DevTools. Android x86_64 dùng thư viện tối ưu hóa, custom protocol và DevTools, Gradle offline, gói QA riêng `app.anesthesiastudyhub.rs.wavetwoqa`. Không dùng khóa phát hành. Windows lưu ở `data/qa/ui21-w2/data`, Android ở `files/ash_data` của gói QA.
- [APK cài trên AVD](android-package.txt) khớp SHA-256, [chữ ký v2 và zipalign](android-signature.txt) đạt. Hai cờ allowBackup và extractNativeLibs đều false. Không có quyền Camera hoặc Storage bị cấm. Biên dịch riêng ARM64 với custom protocol, cả bốn đoạn LOAD đều căn 16 KiB. Tài nguyên nhúng có 8 WOFF2 cục bộ, HTML và CSS không tham chiếu máy chủ ngoài.
- Có cảnh báo kích thước gói JavaScript khoảng 704 kB sau rút gọn, tên tệp PDB trong bản debug và quyền truy cập native của JDK khi kiểm APK. Các lệnh hoàn thành thành công.
- Bằng chứng bao gồm các lượt trước và sau sửa. Lượt cuối nhận diện bằng `last-build` và `loaded-final` trùng tài nguyên trong `run.json`. Sau thay đổi cuối chỉ tác động thanh cuộn, đã chạy lại các ma trận, tra nguồn, Tutor, Reader, xoay hệ điều hành, nộp Exam và xem Phân tích. Các lượt trước của cùng Wave cung cấp bằng chứng về timeout, sao lưu, khôi phục, chấm đúp thẻ và cây tiếp cận của thẻ ảnh, bảng lệnh. Hai bộ bằng chứng Wave 0 và 1 được đối chiếu riêng.
- Chưa kiểm máy Android thật, âm thanh TalkBack, bàn phím vật lý Telex/VNI, Drive thật hay bộ sách thực tế. Chưa có cơ sở xác nhận điểm G6, chưa chạy cổng phát hành. Không thay đổi IPC, cấu trúc dữ liệu, thuật toán FSRS, PDFium hoặc nội dung y khoa.

## 6. Đối chiếu lại bằng chứng

Chạy từ thư mục dự án. Ba lệnh chỉ đọc hồ sơ đã lưu, không khởi động ứng dụng hoặc truy cập dữ liệu học.

```powershell
python -X utf8 docs/design/ui-v2.1/codex/wave-2/check.py
if ($LASTEXITCODE) { throw 'Wave 2' }
python -X utf8 docs/design/ui-v2.1/codex/wave-1/check.py
if ($LASTEXITCODE) { throw 'Wave 1' }
python -X utf8 docs/design/ui-v2.1/codex/wave-0/check.py
if ($LASTEXITCODE) { throw 'Wave 0' }
```

**Dừng tại Wave 2.** Chưa triển khai Wave 3.
