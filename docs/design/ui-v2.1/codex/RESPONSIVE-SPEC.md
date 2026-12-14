# Ngưỡng theo không gian làm việc

## Đo cái gì

**CSS px** là kích thước layout. **Physical px** gồm cả phần khung hệ điều hành trong ảnh Windows. Với 125%, 1280 × 820 CSS tương ứng khoảng 1600 × 1025 physical cho phần web. #35 là 1602 × 1064 tính cả khung. #120 2560 × 1380 là vùng tối đa theo audit, cần lấy lại innerHeight khi chạy thật. Android 1080 × 2400 ở 420 dpi cho 411,4 × 914,3 dp toàn màn hình theo hệ số 2,625. Thanh hệ thống, inset, zoom và IME làm thay đổi vùng ứng dụng. Log visualViewport, innerWidth/Height, DPR, insets, font scale và clientWidth của pane, không quy viewport từ tên ảnh.

[390 cấu hình Chrome](evidence/viewport.csv) dùng CDP desktop với DPR 1, kích thước CSS giả lập, 3 theme. Mỗi theme có A1/A2 × 12, B1/B2 × 8, C/D/E × 2 × 15. Không tràn ngang document ở các trạng thái ban đầu. Không phát hiện button có kích thước dương dưới 48 ở chế độ touch trong tập đó. Chỉ số này không kiểm được che khuất, tên, gesture, input hay mất nội dung bên trong toàn bộ pane.

## Desktop

Đề xuất **không áp minWidth 960 hay minHeight 640**. Giữ đường chọn Desktop bằng platform của host, kể cả khi hẹp. Prototype mô phỏng Desktop từ 650, B luôn là touch. 650 là giới hạn mô phỏng, không phải quy tắc phân nền tảng. Thu nhãn phụ trước, giữ phím tắt, tiêu đề phiên, lệnh và đường về. Không ẩn overflow của tài liệu để vượt bài kiểm tra.

| Viewport CSS | Bằng chứng v2 | A1 mặc định sau rail 52, cao main | C1 Reader, rộng | Cách dùng đề nghị |
|---|---|---|---|---|
| 700 × 600 | #104–108 | 648, cao 482 | 648 | Rail Desktop, sheet, mục lục tạm |
| 800 × 600 | #109–114 | 748, cao 482 | 748 | Giữ chế độ Desktop, cuộn một vùng |
| 960 × 640 | Không có ảnh tương ứng | 908, cao 522 | 660 | Mở nguồn theo yêu cầu, không ép chia |
| 1024 × 700 | #17–22 | 972, cao 582 | 724 | Giữ câu toàn chiều rộng và focus trở lại |
| 1280 × 720 | Không có ảnh tương ứng | 632 + 12 + 584, cao 602 | 980 | Hai pane độc lập, không mất dock |
| 1280 × 820 | #23–91 | 632 + 12 + 584, cao 702 | 980 | Cỡ đối chiếu mặc định |
| 1366 × 768 | #92–97 | 677 + 12 + 625, cao 650 | 1066 | Phân bổ theo nội dung |
| 1440 × 900 | #98–103 | 716 + 12 + 660, cao 782 | 1140 | Có chỗ cho giải thích khi yêu cầu |
| 1920 × 1080 | Không có ảnh tương ứng | 965 + 12 + 891, cao 962 | 1620 | Hạn chế độ dài dòng thay vì tăng cỡ panel |
| 2048 × 1104 | #115–120 | 1032 + 12 + 952, cao 986 | 1748 | Không tự mở pane hay thu phóng nội dung |

**Phép thử phản chứng**. [Ép 50/50](evidence/forced.csv) bằng probe tạm trong trang, không sửa file sản phẩm. Ở 960 còn 448 mỗi bên, vùng chữ 375, hình 343. Nhãn 17 đơn vị trên SVG rộng 560 chỉ tương đương 10,4 CSS px. Đáy D thấp hơn vùng nhìn 108 px, vẫn cuộn tới được. Tăng chữ 150% làm toolbar cao 94 thay vì 52. Ở 1024 nhãn còn 11,3 px. [Ảnh ép 960](screenshots/probe-960.png) và [mở nguồn 960](screenshots/A1-960.png). Không suy từ nhãn SVG ra cỡ chữ PDF thật.

**Ngưỡng thử tiếp**. Mục tiêu tạm khoảng 400 px văn bản cho đoạn tiếng Việt 16 px sau lề và scrollbar. Tại 1032 mỗi bên 484 cho 407 chữ nhưng nhãn hình chỉ 11,4. Chọn sàn câu 484. Để nhãn mẫu khoảng 12 cần hình ≥396. Cộng 32 lề, khoảng 15 scrollbar, đến 77 đệm trang quanh ngưỡng thử thành 520. Điều kiện A1 là host ≥ **1.016** = 484 + 12 + 520. [Đo biên](evidence/viewport.csv) tại 1067 màn đơn, 1068 dùng 484/520 khi rail 52. Sidebar mở 240 cần 1256. Sát ngưỡng không còn khoảng kéo. Production phải ẩn chức năng resize khi min=max, giữ nút phóng đại và mở rộng một pane, đo lại theo cỡ chữ, scrollbar, tỷ lệ trang, zoom và nhãn dài. Nếu rail đề còn ghim, trừ bề rộng đó trước khi so. Ở cỡ lớn giới hạn đệm để giữ chiều rộng hữu dụng.

- Dải kéo trong host W có đáy trái 484 và trần W − 12 − 520 khi đề bên trái. Đổi bên thì đảo hướng di chuyển, không đảo ý nghĩa giá trị. Giữ tỷ lệ người dùng, clamp khi resize, trả lại khi đủ chỗ. Auto-collapse 240 → 52 chỉ tạm thời, tôn trọng người đã ghim.
- C1 ghim TOC khi còn ít nhất 600 cho Reader + 248 cho TOC. Ngưỡng ban đầu 900/1088 tùy rail. Toolbar theo chính reader, hẹp đưa tác vụ phụ vào Thêm. Tại 320–480 cao 57, desktop 52 trên mẫu. D1 cần 268 + 580 nội dung, dưới đó chuyển danh mục thành màn riêng. E1 cần canvas đủ lớn để chọn vùng và bảng số 330, có bước trung gian 268 ở cỡ laptop nhỏ. Nếu hình hoặc input không đủ rộng, ưu tiên E2. Các ngưỡng C–E còn cần thử tiêu đề dài và scale.
- Mỗi panel có min-inline-size:0, min-block-size:0, vùng overflow:auto có nhãn và scroll-padding. Ngoại lệ cuộn ngang cho zoom ảnh, PDF và bảng không thể reflow. Bảo toàn cạnh và điểm đang đọc.

## Android

[Script đo các dải màu ảnh gốc](evidence/bands.py) dùng Pillow, chỉ đọc ba PNG và in tọa độ. Khoảng kết thúc loại trừ pixel ở biên cuối.

**Đo độc lập trên PNG gốc**. Dò đoạn màu liên tục dọc x=0 và đối chiếu thị giác ở #15 và #14. Mép dưới subbar y=582, dock bắt đầu khoảng y=1991 trước nộp và 1849 sau nộp trên ảnh 2400 px. Khoảng giữa lần lượt 1409 và 1267 physical px, tương đương 58,7% và 52,8% toàn ảnh. Phần ngoài gồm cả hệ thống và lề, lần lượt 41,3% và 47,2%. Đó không phải số đo riêng chrome của app. #6 tại x=46, header thẻ y=349–1016 đã chiếm khoảng 254 dp trước khung ảnh. Cần đo lại viewport WebView.

[48 phép thử dock](evidence/dock.csv) ở B1/B2 gồm thẻ trước, sau, Tutor trước, sau. Đo rect, cạnh nhỏ nhất và elementFromPoint ở tâm. 48/48 trạng thái có đủ các nút dock trong viewport và tâm nhận đúng đích, cạnh ≥48 CSS px. Không đo safe area phần cứng.

| Kích thước CSS | Main B1 khi ôn ảnh trước lật | B1 sau nộp Tutor | Lưu ý |
|---|---:|---:|---|
| 320 × 568 | 446 | 342 | Dock Tutor 169, cần chuyển thao tác phụ vào menu nếu hẹp |
| 360 × 640 | 518 | 466 | Với chữ 150%, sau nộp còn 414 |
| 390 × 844 | 722 | 670 | B2 chiếm thêm 59 cho nav ở chữ chuẩn |
| 412 × 914 | 792 | 740 | Không đối chiếu tuyệt đối với ảnh AVD có system bars |
| 480 × 960 | 838 | Xem vòng thử sau | Đã đo trạng thái đầu |
| 390 × 844, chữ 200% | 665 | 606 | [Ảnh](screenshots/B1-200.png). Cho xuống hàng, cần cuộn xem giải thích |
| 360 × 340 | Palette | — | [Giảm chiều cao](screenshots/B1-ime.png) mô phỏng vùng còn lại, không phải Gboard |

Trong phiên dành 57 đầu và 65 dưới cho thao tác đơn theo mẫu chuẩn. Sau nộp Tutor dành thêm một hàng FSRS khi cần. Giữ body cuộn, không ép 4 đáp án dài cùng hiện. Dùng env(safe-area-inset-*) một lần tại biên, đo visible-height/visible-top, khi IME mở ưu tiên ô nhập, chỉ đóng lớp sau khi IME đã đóng. Tăng chữ theo rem, thử riêng Android font scale và Windows 100/125/150/200%. Không chặn gesture Back của hệ thống. Đánh giá thao tác một tay bằng người dùng thuận trái/phải trước khi chốt.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [So sánh](comparisons/index.html) · [Cổng kiểm tra](ACCEPTANCE-CRITERIA.md)
