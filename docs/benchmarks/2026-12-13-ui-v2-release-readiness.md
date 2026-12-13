# UI v2 · Chuẩn bị phát hành ngày 13/12/2026

**Đạt cổng QA, chưa đủ điều kiện phân phối.** Mã `0a43e41` trên nhánh `codex/ui-v2-release-prep` kế thừa `c5246d0`. Bản phát hành hiện tại là Wave 0 ở `main` (`f841e41`). Giữ nguyên phiên bản cho đến khi PO chốt bản phân phối. Theo dõi tổng thể ở [HANDOFF](../HANDOFF.md).

## Việc có thể thực hiện trên kho QA

- [x] Đo lại ZIP Android khi tải đồng thời, kiểm tra dữ liệu trong ZIP. Theo dõi lượt 1.318,7 ms ở Chặng 4.
- [x] Thử sửa thẻ trên bản sao bằng mã cũ và kiểm tra khi mở lại. Thử lỗi giữa các giai đoạn reset Drive.
- [x] Chia upload PDF theo Content-Range, tiếp tục khi đứt mạng và hiển thị tiến trình.
- [x] Hủy chờ đăng nhập Windows và giải phóng listener.
- [x] Chụm hai ngón trong trình đọc PDF Android, kiểm tra phím tắt và bộ gõ.
- [x] Hướng dẫn chọn tệp cục bộ khi SAF từ chối nguồn.
- [x] Tự động hóa build Android, kiểm tra ABI, chữ ký, tài nguyên ngoại tuyến và dữ liệu nhạy cảm.
- [x] Kiểm thử tích hợp, đóng gói bản thử riêng, lưu bằng chứng và danh sách giới hạn.

## Việc cần hoàn tất trước phân phối

- [ ] Đo từng bước tạo ZIP trên đúng bản phát hành và máy thật, gồm lượt đầu và khi khởi động nguội. Xử lý nguyên nhân rồi chạy lại cổng dưới 1 giây. Không bỏ các lượt chậm.
- [ ] Duyệt chuyên môn và quyền sử dụng từng mẫu trước khi đưa vào gói. Giữ danh mục tích hợp trống khi chưa có duyệt.
- [ ] Kiểm tra Android thật ARM64, vùng chạm, thanh hệ thống, Telex/VNI và trình đọc màn hình. Không ràng buộc hãng máy.
- [ ] Kiểm tra Drive thật hai chiều, upload sách lớn bị gián đoạn và đăng nhập Windows với cấu hình phát hành.
- [ ] Chốt phiên bản, ký bản phân phối và đạt `SLICE4_VERIFY_PASS=True` trên đúng bản đó. Chỉ merge, gắn tag và phát hành khi đã được duyệt.

## Bằng chứng trên kho tách biệt

### Bộ thử 0.1.0 tại `target/ui-v2-qa-0a43e41/`

Hai APK dùng biến thể Gradle release, ký debug và có application ID riêng `app.anesthesiastudyhub.rs.w4qa`. Windows dùng marker UTF-8 không BOM trỏ tới `data/qa/ui-v2-0a43e41/`. Giữ nguyên đường dẫn marker khi thử trên máy này. Thư mục bộ thử cục bộ nằm ngoài Git, có thể mất khi dọn `target/`. Không chứa kho học, khóa ký hoặc tài khoản người dùng.

| Tệp | Byte | SHA-256 |
| --- | ---: | --- |
| `windows/ash-app.exe` | 12.717.056 | `ECEAA403925231D898479590E0918FB2C5F39D8DAFD52A90A2CD237319BF2C7D` |
| `windows/pdfium.dll` | 7.867.392 | `C77F05E64E9F096BF2F1259CB0223510463C895232E4AA4ECA210A4F5C972341` |
| `ui-v2-arm64-qa.apk` | 23.064.179 | `84ED64A05DD46E95E039698F88592969826B7252A915F1A7BA7728C448144D4A` |
| `ui-v2-x86_64-qa.apk` | 25.092.981 | `4D6B5108F85EFE25A077E52E3121CB6201C98C3C2DC5FF381D9E978C9FF52BB5` |

- `build-android-release.ps1 -Qa` và `verify-slice4-release.ps1 -Qa` đạt `ANDROID_QA_PASS=True` và `SLICE4_QA_PASS=True` trên bản sao sạch. Chưa chạy cổng ký phân phối. Chế độ phân phối từ chối chứng chỉ debug trong phép thử âm. Hai APK qua kiểm tra chữ ký v2, ZIP và ELF 16 KiB, quyền, cờ manifest, tên phiên bản, quét dấu hiệu bí mật trong thư viện. Phép quét tĩnh chỉ nhận diện mẫu đã biết.
- EXE và hai APK nhúng `index-CLsAUpHK.js` và `index-Bi8or0DP.css`. Vite tạo 11 tệp, gồm 8 WOFF2, kiểm tra ngoại tuyến đạt. Đã giới hạn Tailwind vào mã giao diện sau khi phát hiện đầu ra Gradle làm đổi CSS. Đã loại ký hiệu thừa trên bản sao thư viện Android sau khi lần đầu ARM64 đạt 33.746.547 byte. Giữ nguyên trần 24 MiB.
- Rust workspace 203 đạt. Chạy thêm 44 lượt test release của các nhóm chọn lọc. Bài thử 650 MiB chạy riêng và đạt. Clippy `-D warnings`, TypeScript và Android Bridge JUnit 9/9 đạt. Vitest 168/168 trong 22 tệp. Khi chạy chung với trình tối ưu Android, một lượt thử phân trang thẻ vượt 5 giây. Cổng cuối đạt với timeout giữ nguyên. Nhật ký cục bộ trong `target/w4-qa/` gồm `gate-locked.log`, `android-locked.log`, `large-pdf.log` và `install-locked.log`.
- Mở được Tổng quan và Cài đặt trên bộ Windows tách riêng. Lần chạy thứ hai thoát mã 0 và cửa sổ đầu vẫn tương tác được. Chưa tái hiện trường hợp tiến trình không có cửa sổ. Cài tại chỗ APK x86_64 trong bảng lên giả lập API 35, đối chiếu đúng SHA-256, khởi động nguội và xác nhận có Tổng quan, OSCE và QBank bằng UIAutomator. ARM64 chỉ kiểm tra tĩnh.
- Thử thao tác sâu trên Windows cùng EXE với kho `data/qa/w4-isolated/` và giả lập x86_64 với bản debug cho phép đo WebView, SHA-256 `E553C33F52A5BC77C52D5E5FFAD0B65A0725844B745760472ED70E5299E963B8`. Cả hai loại Exam ở mỗi nền tảng chặn đủ 20 lệnh học liệu và 5 lệnh tìm PDF. Android từ 100% lên 195,8% rồi về 100%, tọa độ cuộn trở lại như cũ, không tràn trang, một ngón cuộn được. Windows không thu phóng khi đang nhập, lặp phím, IME hay mã 229. Ngoài trường nhập, Ctrl+ tăng lên 115%.

### Hiệu năng và độ toàn vẹn

Kho QA có 6 PDF, 13.078 trang đã lập chỉ mục, 5 trang không chữ, 0 lỗi. Trong 8 truy vấn, p95 cao nhất trên Rust và qua IPC lần lượt là 6,418 và 8,4 ms trên Windows, 5,203 và 17,3 ms trên giả lập. Mỗi truy vấn bỏ 5 lượt làm nóng rồi đo 30 lượt. Thời gian ZIP dưới đây tính cả IPC, không cộng thời gian khởi động ứng dụng. Mọi lượt đều trả `created=true`.

| Điều kiện | Windows (ms) | Android giả lập (ms) |
| --- | --- | --- |
| Đo riêng khi đã lập chỉ mục | 933,7 / 794,7 / 782 | **1.296** / 765 / 769,7 |
| Sau khi khởi động nguội tiến trình Android | — | **1.062,4** / 876,3 / 859,8 |
| Hai nền tảng tạo ZIP đồng thời | 924,2 / 905,5 / 951,9 | 863,4 / 891,2 / 957,5 |
| Khởi động giả lập khi đang biên dịch, đo trên bản Windows trước khi cố định CSS | **1.425,4** / 967,5 / 997,9 | — |

**Chưa đạt ổn định mục tiêu dưới 1 giây.** Đã tái hiện hai lần vượt ngưỡng trên Android sau lượt 1.318,7 ms ở Chặng 4. Cả hai đều là lần đầu trong nhóm đo. Ba cặp chạy đồng thời đều đạt. Chưa đủ dữ liệu để kết luận nguyên nhân. Giữ nguyên xác minh SQLite, đồng bộ tệp và kiểm tra SHA-256. Hai ZIP cuối đều đủ 51 tệp theo manifest, khớp kích thước và SHA-256, đủ blob ảnh, thẻ liên kết OSCE và nháp, không có cache PDF. DB đạt `integrity_check`, `foreign_key_check` và `user_version=1`. Xem `bench-rc-*.log`, `zip-rc-*.log`, `rc-shared-*.log` và `rc1-avd-start.log` trong thư mục QA.

### Drive, đăng nhập và phục hồi

- Gửi từng khối 4 MiB, lấy vị trí tiếp theo từ phản hồi của máy chủ theo [hướng dẫn tải tệp của Google Drive](https://developers.google.com/workspace/drive/api/guides/manage-uploads). Khi mất phản hồi hoặc lỗi 5xx, gửi yêu cầu kiểm tra trạng thái. Dừng sau năm lần không tiến triển. Không ghi URL phiên ra đĩa. Đóng ứng dụng, hết phiên hoặc hết lượt thử thì phải bắt đầu lại.
- Mock Drive ngắt sau khi ghi 256 KiB đầu tiên. Đã thử tệp tổng hợp 5.000.000 byte và 650 MiB, đối chiếu từng byte trên máy chủ với bản gốc. Kiểm tra tiến trình tăng tới 100%, loại phản hồi sai, kiểm tra trước khi ghi kết quả nếu kho đã đổi. Bài thử lớn chạy riêng bằng `cargo test --release -p ash-sync --test google_drive_mock_tests drive_resumes -- --include-ignored --test-threads=1`. Không gửi sách ra mạng.
- Khi tải lại từ Drive, gây lỗi SQLite lúc xóa hàng đợi, đổi định danh, ghi sự kiện và cập nhật mốc đồng bộ cuối. Cả bốn lần giữ lại thẻ cục bộ, hàng đợi và định danh cũ. Gỡ lỗi giả lập rồi thử lại thành công. Chưa mô phỏng mất điện giữa thao tác thay kho.
- Kiểm tra Windows từ chối lệnh hủy của phiên cũ, hủy lặp và lệnh đến sau khi bắt đầu đổi mã. Vitest kiểm tra nút hủy khi bảng đang bận và thu hồi thanh tiến trình sau lỗi tải lên. Cần đối chiếu với trình duyệt thật và tài khoản thử trước phân phối.

### Tương thích và thao tác

- Mã `4591957` khôi phục ZIP Android Chặng 4, sửa thẻ Basic liên kết OSCE rồi tạo ZIP mới. UI v2 khôi phục được nội dung sửa, trạm, lịch sử và liên kết.
- Dùng giao diện Windows dựng từ `f841e41` trên bản sao riêng, sửa mặt trước một thẻ OSCE và một thẻ ảnh. Sáu trường `source_ref_json` giữ nguyên giá trị và SQLite đạt `quick_check`. Mở lại bằng UI v2, nhãn OSCE đã đổi vẫn mở đúng trạm. Thẻ ảnh mở được trình sửa nhóm hai vùng, câu hỏi hiển thị theo vùng do UI v2 tạo. Chưa kiểm thử sửa vùng, xóa hoặc đồng bộ chéo bản cũ. Tránh dùng xen kẽ để chỉnh nhóm ảnh.
- SAF giữ ba nguồn hệ thống được phép. Khi mở nhầm nguồn, thông báo SAF cho PDF đơn, nhiều PDF và ZIP hướng dẫn tải về **Bộ nhớ trong → Tải xuống**. Cần thử trình chọn tệp của hãng trên thiết bị thật.

### Hồ sơ kiểm duyệt nội dung

**0/7 mục được duyệt.** Không thêm dữ liệu y khoa vào bản cài. [Danh mục và nguồn cần đối chiếu](../specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md#21-danh-mục-đầu-tiên) là đầu vào cho người biên soạn. Từng mục phải có bằng chứng quyền sử dụng, mã revision, tên người duyệt, ngày duyệt và mã băm bản duyệt.

| Mục | Bằng chứng còn thiếu ngoài xác nhận chuyên môn và quyền sử dụng |
| --- | --- |
| LAST | Phiên bản checklist và câu hỏi biên soạn riêng |
| MH | Ngày truy cập, phiên bản và phạm vi trạm |
| Đường thở khó | Đối tượng, bối cảnh và từng nhánh theo phiên bản |
| Phản vệ chu phẫu | Ngày cập nhật và nguồn theo nhánh |
| IBW Devine | Ấn bản, chương, trang, kiểm thử quy đổi đơn vị và miền giá trị |
| Apfel rút gọn | Ấn bản, chương, trang, tiêu chí và bộ kiểm thử |
| Thẻ thuốc dự kiến | Giáo trình, chế phẩm, quốc gia, ngày sửa nhãn và đơn vị |

### Trình tự phân phối và hoàn tác

1. Chốt phiên bản và mốc mã nguồn. Đối chiếu `package.json`, Cargo, Tauri và phiên bản Android. Tạo ZIP sao lưu, xác minh trên bản sao riêng trước nâng cấp. Không ghi đè kho thật để thử tương thích.
2. Dựng Windows Portable và hai APK bằng [script Android](../../scripts/build-android-release.ps1) trong môi trường phát hành. Chạy [cổng hai nền tảng](../../scripts/verify-slice4-release.ps1) với đường dẫn EXE Portable, PDFium và hai APK vừa dựng. Kiểm tra chữ ký, kích thước, quyền, JS/CSS và SHA-256 đúng bộ tệp.
3. Cài nâng cấp tại chỗ trên Android ARM64 được mở khóa. Không xóa dữ liệu. Kiểm tra ngoại tuyến, bàn phím, giao diện, Drive hai chiều, gián đoạn mạng, khôi phục và tệp lớn. Chỉ phân phối sau khi các điều kiện đã được chốt.
4. Nếu lỗi, ngừng phân phối và giữ nguyên bản sao dữ liệu sau nâng cấp. Dùng bộ ba Wave 0 đã lưu và xác thực theo [mã băm lịch sử](../HANDOFF.md#mốc-đối-chiếu-lịch-sử-tại-thời-điểm-nghiệm-thu-wave-0). Trên Android cần dùng đường nâng cấp hợp lệ với cùng chứng chỉ. Không gỡ ứng dụng để hạ phiên bản. Khôi phục ZIP trước nâng cấp trên kho riêng và đối chiếu phần học mới trước khi quyết định thay kho.
