# UI v2.1 · Nghiệm thu Wave 1

**14/12/2026 · Bản QA trên cây làm việc của `main` tại `fdd4191`**. Đã thực hiện 1A–1C và chạy lại các luồng an toàn của Wave 0. Dừng trước Wave 2. Chưa tạo commit, push, tag hoặc phát hành. Gói Portable và APK đang phân phối vẫn là R1.

[Kế hoạch](../IMPLEMENTATION-PLAN.md) · [Quy ước thành phần](../COMPONENT-GOVERNANCE.md) · [Báo cáo Wave 0](../wave-0/REPORT.md) · [Cấu hình và SHA-256](run.json) · [Trình kiểm tra](check.py)

**Kết quả trên mỗi nền tảng** đạt 399/399 trường hợp trong bốn ma trận ở mục 3. Các luồng nghiệp vụ ở mục 4 được kiểm riêng. Trình kiểm tra đối chiếu 78 tệp bằng SHA-256, gồm 47 ảnh chụp. Không có lỗi chặn trong phạm vi đã kiểm.

## 1. Những gì được thay đổi

| Task | Kết quả triển khai | Kiểm chứng |
|---|---|---|
| **1A · Cỡ điều khiển, màu, trạng thái** | Tập trung kích thước, khoảng cách, màu nút, viền focus, trạng thái vô hiệu hóa, lớp phủ và màu mask biên tập trong `tokens.css`. Chuyển các kiểu dùng ở Settings, Dashboard, tìm trong PDF, OSCE, Studio và thẻ ảnh sang giá trị theo vai trò. Dùng Inter 400/500/600 và fallback Inter sau JetBrains Mono. | Đo các trạng thái thường, hover, focus và vô hiệu hóa trên ba nền. Windows có cả chuột và cảm ứng, Android có cảm ứng. Cả hai dùng mục tiêu chạm 48 CSS px. Khi tạm tắt riêng quy tắc cảm ứng trong WebView2, nút thường 36 px, nút thu gọn 32 px. Nút chấm ảnh và xác nhận vẫn giữ sàn 48 px. |
| **1B · Hộp thoại và thao tác** | Dùng chung vòng đời native `showModal`, Tab và trả focus cho xác nhận, Palette, sửa thẻ, bằng chứng PDF và sửa ảnh. Xử lý IME, Back và Esc theo lớp. Palette lấy icon từ cùng danh sách điều hướng, tách Xóa truy vấn và Đóng, đưa số kết quả lên đầu và ẩn gợi ý Enter khi rỗng. Bổ sung trạng thái chờ, lỗi và thử lại. | Mở tệp PDF từ nguồn của câu mẫu, mở tiếp trình sửa ảnh, đóng lần lượt từng lớp bằng Esc/Back. Duy trì đúng focus, không mất nguồn. Đã thử hủy picker thật, dán hai sự kiện ảnh liên tiếp và gỡ ảnh. Vitest kiểm riêng nhánh lỗi picker, chuyển sang tệp, hủy, loại bỏ kết quả cũ và thử lại. |
| **1C · Nền đọc và cỡ chữ** | Hybrid giữ khung, bảng điều khiển, bộ lọc và Cài đặt tối. Giấy ngà dành cho đề, lời giải, vùng đọc và nội dung chi tiết OSCE. Giữ lựa chọn sáng, tối đồng nhất, Hybrid và kiểu chữ đã lưu. Không tự thu sidebar chỉ vì chuyển tới thẻ ảnh. Đổi cỡ chữ của các phần liên quan sang rem. | So sánh ảnh trước và sau của ba chế độ. Tải lại WebView sau từng lựa chọn, đối chiếu nền, chữ và trạng thái. Đo đoạn đọc 16 px ở mức chuẩn, kiểm tra font cùng mẫu tiếng Việt, thử cỡ gốc CSS 100%, 150% và 200%. |

**Chọn ảnh** có một nút duyệt ảnh trên mỗi nền tảng. Nếu picker báo lỗi, cùng vị trí chuyển thành nút chọn tệp. Hủy giữ nguyên nội dung thẻ. Lệnh chụp mới trên Android là thao tác riêng, dùng cơ chế sẵn có. Dán ảnh vẫn hoạt động. Không thêm quyền. Các thay đổi chỉ liên quan UI và cách Android chuyển Back tới hộp thoại.

### Lỗi tìm được trong lượt nghiệm thu

- **Hai lớp đóng cùng lúc.** Khi sửa ảnh từ khung PDF, WebView2 phát hai sự kiện cancel cho một Escape. Android ban đầu cũng chọn nhầm lớp cha. Đã chặn Escape ngay trong trình sửa và ưu tiên hộp con khi chuyển Back. Nhật ký lượt cuối ghi `inner-back` chỉ còn khung PDF và `inner-focus` là nút tạo thẻ ảnh.
- **Mất focus sau khi chờ IPC.** Nút trích dẫn bị vô hiệu hóa trong lúc tra cứu khiến trình duyệt xóa focus trước khi mở PDF. Nút đang chờ nay giữ focus, báo bận và chặn kích hoạt lặp. Nút nguồn khác vẫn bị khóa. Đã thử lại với cả IPC thật và promise cố tình trì hoãn.
- **Bố cục.** Đã tránh thanh trạng thái Android ở đầu Palette và hộp sửa thẻ, ngăn hàng kết quả bị ép khi phóng chữ, giữ viền focus đủ dày sau khi WebView làm tròn theo DPI. Bộ kiểm tra đo lại trên bản cuối.

## 2. Hai môi trường độc lập

Windows chạy Tauri debug với WebView2 158 trên Windows NT 10.0.26200, khung 1280 × 820 CSS px ở 125%. Marker cạnh EXE trỏ vào `data/qa/ui21-w1`, dữ liệu nằm dưới `data` của kho QA. Android dùng AVD Android 15 API 35 x86_64, WebView 124, 1080 × 2400, 420 dpi, xấp xỉ 412 × 915 CSS px. Package thử `app.anesthesiastudyhub.rs.waveoneqa` có `files/ash_data` riêng. Đã đối chiếu APK đã cài với mã SHA-256 trên đĩa. Thiết bị vật lý không tham gia.

Hai kho dùng cùng bộ năm câu giả, một ca ba bước, một PDF và cùng tên gợi ý trích dẫn. Các thao tác chạy trên WebView của ứng dụng qua CDP, IPC qua Tauri. Công cụ kiểm tra SQLite đọc riêng từng kho. Bản Wave 0 có sẵn được chạy lại để lấy mốc nền Cài đặt. Số liệu thống kê trên ảnh Cài đặt có thể khác vì thời điểm nhập dữ liệu QA. So sánh ở đây dùng màu, cỡ và vai trò hiển thị.

| Bằng chứng | Windows | Android |
|---|---|---|
| Cài đặt Hybrid | [Trước](windows-before-hybrid.png) · [Sau](windows-after-hybrid.png) | [Trước](android-before-hybrid.png) · [Sau](android-after-hybrid.png) |
| Cài đặt sáng | [Trước](windows-before-light.png) · [Sau](windows-after-light.png) | [Trước](android-before-light.png) · [Sau](android-after-light.png) |
| Cài đặt thuần tối | [Trước](windows-before-uniform.png) · [Sau](windows-after-uniform.png) | [Trước](android-before-uniform.png) · [Sau](android-after-uniform.png) |
| Đọc chi tiết | [Hybrid](windows-reading-hybrid.png) · [Sáng](windows-reading-light.png) · [Thuần tối](windows-reading-uniform.png) | [Hybrid](android-reading-hybrid.png) · [Sáng](android-reading-light.png) · [Thuần tối](android-reading-uniform.png) |
| Bảng lệnh | [Ảnh](windows-palette.png) · [UI Automation](windows-palette-ax.json) | [Ảnh](android-palette.png) · [UIAutomator](android-palette-ax.json) |
| Hộp thoại | [Sửa thẻ](windows-editor.png) · [PDF](windows-sheet.png) · [Lớp con](windows-nested.png) | [Sửa thẻ](android-editor.png) · [PDF](android-sheet.png) · [Lớp con](android-nested.png) |
| Luồng thi | [Xác nhận](windows-confirm.png) · [Kết quả](windows-result.png) · [Hết giờ](windows-timeout.png) | [Xác nhận](android-confirm.png) · [Kết quả](android-result.png) · [Hết giờ](android-timeout.png) |
| Hồi quy khác | [Câu khóa](windows-locked.png) · [Khôi phục](windows-restore.png) · [Thẻ](windows-ratings.png) | [Câu khóa](android-locked.png) · [Khôi phục](android-restore.png) · [Thẻ](android-ratings.png) |
| Nhật ký độc lập | [Sự kiện](windows.jsonl) · [SQLite](windows-db.jsonl) | [Sự kiện](android.jsonl) · [SQLite](android-db.jsonl) |

Nhật ký lưu cả các lần phát hiện lỗi. Xem sau dòng `accepted-build` để tách lượt cuối. Lần khôi phục ở trạng thái chưa cấu hình Drive được thực hiện trước khi mô phỏng kho đã cấu hình. Không gửi dữ liệu lên Drive thật.


## 3. Kiểm tra hiển thị và tiếp cận

| Nhóm | Windows | Android | Điều kiện đã đo |
|---|---|---|---|
| Cài đặt, Palette và trình sửa thẻ | [108/108](windows-controls.json) | [108/108](android-controls.json) | 320, 412, 768 và 1280 px. Kiểm tra chiều cao nút, tràn ngang, hàng kết quả, vùng cuộn và nhãn. |
| Hai nút cuối thanh bên mở rộng | [48/48](windows-footer.json) | [48/48](android-footer.json) | 768, 769, 1024 và 1280 px. Bốn cặp nhãn Sáng/Tối với Sans/Serif, đo từng dòng chữ và điểm chạm. |
| Hộp khôi phục | [27/27](windows-dialog.json) | [27/27](android-dialog.json) | 320, 412 và 1280 px. Tab giữa hai nút, vị trí, nhãn và tương phản. |
| Mặt trước và bốn mức chấm thẻ ảnh | [216/216](windows-matrix.json) | [216/216](android-matrix.json) | 320, 360, 390, 412, 767, 768, 769, 1023, 1024, 1025, 1280 và 1440 px. Không tràn ngang trang, nhãn vừa nút, điểm giữa nhận chạm và cạnh dưới nằm trong vùng nhìn thấy. |

Mỗi nhóm chạy ở 100%, 150% và 200% cỡ chữ gốc CSS. Các phép đo thành phần, khôi phục và thẻ ảnh đều thử trên ba nền. Chân thanh bên đổi trực tiếp bằng nút giao diện. CDP thay đổi kích thước vùng nhìn trong WebView đang chạy, không đại diện cho số lượng thiết bị vật lý. Ở DPI 125%, WebView2 làm tròn chiều rộng yêu cầu 769 và 1025 thành 770 và 1026. [Windows ở 200%](windows-settings-200.png) · [Android ở 200%](android-settings-200.png).

**Hai lỗi thấy khi phóng chữ.** Ở 768–769 px, mức 200%, phần quản lý thẻ chiếm hết vùng thao tác trong 12/216 trường hợp trên [Windows](windows-pre-fix.json) và [Android](android-pre-fix.json). Nay phần này cuộn riêng, tối đa 32% chiều cao vùng nhìn ở bố cục rộng. Đã thử cuộn đến cuối và kiểm lại [nút lật](windows-768-prompt.png) cùng [bốn nút chấm](windows-768-ratings.png). Ở cùng kích thước, [nhãn Sans từng bị ngắt giữa từ](windows-768-before-footer.png). Hai nút nay chia chỗ theo nội dung và chuyển hàng khi cần.

**Màu và chữ.** Chữ #FFFDF9 trên nút #C35039 đạt 4,57∶1. Hover dùng #B84730. Các mẫu nút vô hiệu hóa đều có opacity 1. Tương phản thấp nhất đo trong hộp khôi phục là 5,83∶1 cho chữ và 13,63∶1 cho viền focus so với nền. Viền 3 CSS px hiển thị theo DPI, đo được 2,4 px và 2,67 px. Đã chuyển các mã màu trực tiếp trong bốn tệp CSS tính năng thuộc 1A về token, bỏ trọng lượng chữ trung gian ngoài các mức đã đóng gói. Không lọc màu bitmap.

**Phím và tiếp cận.** Đã đối chiếu tên và focus qua Windows UI Automation và UIAutomator khi [TalkBack bật](android-ax-service.txt). Xem [xác nhận Windows](windows-confirm-ax.json), [xác nhận Android](android-confirm-ax.json), [thẻ Windows](windows-ratings-ax.json) và [thẻ Android](android-ratings-ax.json). Mở Gboard trên AVD, gửi composition “gây” cùng keyCode 229 qua CDP, kiểm tra không chuyển màn và Back thu bàn phím trước. Đã tách các phép thử cỡ chữ có ghi đè DOM khỏi phép kiểm lưu sở thích bằng cách tải lại WebView trước khi đổi qua UI. Sau khi đóng và mở lại tiến trình trên cả hai nền tảng, nền sáng, tùy chọn Hybrid và chữ Serif được giữ đúng.

## 4. Hồi quy Wave 0 trên hai kho QA

| Luồng đã thực hiện trên cả hai bản | Kết quả |
|---|---|
| Exam | Kiểm tra bản tóm tắt 0/5, 1/5 có một cờ, 5/5 và tự nộp khi hết giờ. Mở, Tab, hủy, mở lại, tải lại WebView giữa phiên và bấm xác nhận liên tiếp. Hủy trả focus về nút nộp. Mỗi lần nộp hợp lệ tạo đúng 5 attempt, 5 review log và 6 sự kiện outbox. |
| Rời phiên, nháp và OSCE | Đã thử giữ và bỏ phiên luyện, chuyển từ bước bị khóa về đúng câu, chặn rời khi còn Cloze, xem đáp án Tutor, nhánh OSCE, giữ hoặc bỏ kết quả, tạm dừng, tiếp tục, bỏ lượt, lưu và xóa nháp. |
| Thẻ ảnh và Cloze | Cuộn không chấm. Kích hoạt hai lần liên tiếp trên cùng thẻ chỉ ghi một review log. Kiểm tra câu hỏi trước đáp án và thứ tự Lại, Khó, Tốt, Dễ trong cây tiếp cận. |
| Phím, Back và hộp thoại | Alt+1…6, chặn phím nền khi đang có hộp, phím trong khi nhập, hủy Esc/Back, focus ban đầu và khi chuyển giữa khung PDF với trình sửa ảnh. |
| Khôi phục | Hủy cảnh báo, hủy chọn ZIP, từ chối ZIP sai loại và khôi phục bản sao hợp lệ của kho thử. Giữ một sách mẫu, trạng thái Drive là `disabled` hoặc `pausedAfterRestore` theo cấu hình. Cảnh báo vẫn đứng trước picker. Theo IPC hiện tại, chọn ZIP hợp lệ bắt đầu khôi phục ngay. |

Trình kiểm tra SQLite mở kho chỉ đọc tại từng mốc. Đã xác nhận `quick_check` trả về `ok`, không có vi phạm khóa ngoại, `user_version = 1` và không trùng attempt theo `session_item_id`. Cả hai kho giữ nguyên mã băm tập 5 cặp `id` và `presentation_sha256` của `question_revisions`. Trước khi lặp lại kiểm tra giao diện, mỗi kho ghi 20 attempt, 22 review log và 30 sự kiện outbox. Tạo thêm thẻ ảnh và thử chấm hai lần đưa ba số này lên 20, 23 và 32.

**Lượt chạy bổ sung.** AVD chỉ đọc đã thoát sau lượt kiểm tra thẻ. Đã mở lại cùng AVD, cài đúng APK QA, lập lại kho bằng bộ mẫu và khai báo lại biệt danh PDF. [Sổ đo Windows](windows-smoke.jsonl) tiếp tục trên kho cũ. [Sổ đo Android](android-smoke.jsonl) bắt đầu lại ở 0. Hai sự kiện đầu của [kho Android mới](android-outbox.txt) là `book_metadata` và `deck_upsert`. Lần lặp trên kho đã chuẩn bị xác nhận mở hộp không ghi thêm sự kiện. Ở lượt kiểm tra cuối, một thẻ Cloze của kho Windows đến hạn trước thẻ ảnh. Kích hoạt nút Tốt hai lần liên tiếp trên thẻ này tạo đúng một review log, sau đó mới đo thẻ ảnh. Đã tách mốc tạo thẻ, xử lý hàng đợi và chấm ảnh trong từng kho.

Ma trận điều khiển, khôi phục và thẻ ảnh đã được chạy lại sau thay đổi cuối ở chân thanh bên. Quá trình đo chờ nút của thẻ tải xong trước khi đọc hình học. Lần đầu đo quá sớm ở 320 px trên Android từng trả về hai hàng thiếu nút. Đã kiểm lại đầy đủ cả hai mặt và giữ điều kiện bắt buộc có đủ số nút. Trên bản cuối, đã lặp lại phép thử lưu lựa chọn, khởi động tiến trình, đóng từng lớp PDF và nộp bài. Những kịch bản không liên quan như Drive mô phỏng, nhánh OSCE và timeout được kiểm trên lượt Wave 1 trước các chỉnh sửa bố cục cuối. [Mã băm bản ngay trước khi sửa nhãn](before-footer.json).

## 5. Kiểm thử tự động và đóng gói QA

| Kiểm tra | Kết quả |
|---|---|
| TypeScript và Vitest | `npx tsc --noEmit` đạt. [Runner](../evidence/check.mjs) dùng `envDir: false` và bỏ CI trong tiến trình kiểm thử. **188/188** đạt trên 22 tệp, tăng 6 so với Wave 0, stderr trống. |
| Rust và Clippy | `cargo test --workspace` đạt 214, 0 lỗi, 2 bỏ qua mặc định. Chạy riêng cả hai đều đạt. `cargo clippy --workspace --all-targets -- -D warnings` đạt. |
| Hai ca Rust chạy riêng | `drive_resumes_a_650_mib_book` dùng Drive mô phỏng. `bench_daily_auto_backup_from_env` dùng SQLite QA, ba lần đo khi chưa có bản sao mất 42,3–44,6 ms, khi đã có 7 bản mất 55,2–56,5 ms. Không suy rộng ra kho thật. |
| Frontend | `npm run build` đạt trên bản sao QA độc lập. Cả hai WebView nạp `index-CySoNAZC.js` và `index-46_PQkTZ.css`. 8 WOFF2 cục bộ, không thêm CDN hoặc font ngoài. Vite cảnh báo chunk JS 703,78 kB. |
| Windows | EXE Tauri debug với custom protocol và devtools. Kho dưới thư mục dự án QA xác định bằng marker cạnh EXE. Có cảnh báo trùng tên tệp PDB ở bản debug. |
| Android | Rust x86_64 tối ưu với `tauri/custom-protocol` và devtools, Gradle offline `assembleX86_64Debug` dùng khóa tạm cho QA. Đã xác minh APK Signature Scheme v2, zipalign 16 KiB, SHA-256 bản cài khớp. [Quyền, manifest và ELF](android-package.txt) xác nhận không có quyền Camera/Storage, `allowBackup=false`, `extractNativeLibs=false`. Bốn đoạn LOAD của thư viện ARM64 có alignment `0x4000`. Có cảnh báo công cụ Gradle/JDK. |

Đã đối chiếu byte 109 tệp trong `src` và `MainActivity.kt` với bản sao dùng để build. [Danh mục mã băm](run.json) lưu thông tin môi trường, tệp build, tài nguyên frontend và bằng chứng. Hai lệnh sau kiểm lại hồ sơ ngoại tuyến, không khởi chạy ứng dụng.

~~~powershell
python -X utf8 docs/design/ui-v2.1/codex/wave-0/check.py
if ($LASTEXITCODE -ne 0) { throw 'Wave 0' }
python -X utf8 docs/design/ui-v2.1/codex/wave-1/check.py
if ($LASTEXITCODE -ne 0) { throw 'Wave 1' }
~~~

## Kết luận và giới hạn

**Đạt phạm vi 1A–1C và các luồng hồi quy Wave 0 đã nêu trên Windows WebView2 và giả lập Android 15.** Cây tiếp cận và sự kiện composition chưa xác nhận được chất lượng giọng TalkBack hoặc bộ gõ Telex/VNI vật lý. ARM64 chỉ được biên dịch và kiểm tra ELF. Chưa kiểm Android thật, Drive thật, toàn bộ corpus ảnh và 26 ví dụ, hoặc chấm lại G6. Không thay đổi Rust, SQLite, FSRS, IPC nghiệp vụ, PDFium, đồng bộ, học liệu hay ranh giới non-CDS.

Đã đóng hai ứng dụng QA và AVD, gỡ chuyển tiếp ADB và xóa khóa ký thử tạm. Dừng trước Wave 2. Chưa chạy cổng phát hành, chưa thay gói phân phối, chưa commit, push, tạo tag hoặc release.
