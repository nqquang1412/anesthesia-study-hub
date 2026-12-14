# Handoff, Quy trình Kỹ thuật & TODO List — Anesthesia Study Hub RS

> **Cập nhật ngày 14/12/2026** · Đã triển khai ba tính năng [sau Wave 3](./specs/2026-12-13-post-wave-3-study-filters-goals-and-practice-design.md) đến `6589a04`. [Đặc tả Cross-Book FTS5](./specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) của Wave 4, Chặng 2 đã đạt cổng QA khi đo riêng Windows và Android giả lập tại `1775b30`. Theo dõi một lượt Windows vượt ngưỡng khi chạy đồng thời. [Đặc tả Chặng 3](./specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md) đã được PO duyệt tại `33e34de` và triển khai đến `40dd30b` trên nhánh QA. [Đặc tả Chặng 4](./specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) được PO duyệt tại `52f119d` và đã có bản QA `2881d9a`. Bản phát hành hiện tại là [UI v2.1 · 0.2.1](https://github.com/jimmyngo1412-sv/anesthesia-study-hub-rs/releases/tag/v0.2.1).
> **Ngôn ngữ làm việc (`PO-20`):** Trao đổi & tài liệu tiếng Việt; giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh (`FSRS-5`, `SAF`, `PDFium`, `OAuth`, `non-CDS`, v.v.).  
> **Mục đích:** Tài liệu bàn giao sống để Codex hoặc bất kỳ AI agent / kỹ sư nào mở repo lên là nắm ngay hiện trạng, cách build/test an toàn, các bug đang mở và thứ tự việc cần làm.

---

## 1. Ảnh chụp Trạng thái Hiện tại (`2026-12-14`)

- **UI v2.1 · 0.2.1 · 14/12/2026.** Mã ứng dụng tại `f60bdeb`, hồ sơ Wave 0–6 tại `733538b`. [Kiểm chứng phát hành](./benchmarks/2026-12-14-ui-v2.1-release.md) · [Cài đặt và nâng cấp](./guides/2026-12-14-ui-v2.1-0.2.1.md). Windows x64 Portable, Android ARM64 và x86_64 có mã phiên bản 2001. Bản trước là [0.2.0 R1](https://github.com/jimmyngo1412-sv/anesthesia-study-hub-rs/releases/tag/v0.2.0).

### Nhật ký trước phát hành

Các trạng thái phê duyệt, commit và phát hành dưới đây được ghi tại thời điểm kiểm từng Wave.

- **UI v2.1 · Wave 6 · 14/12/2026.** [Thiết lập phiên học và Cài đặt](./design/ui-v2.1/codex/wave-6/REPORT.md) đã đạt cổng QA tại main fdd4191 với thay đổi cục bộ. Kiểm riêng Windows và Android AVD, 144 cấu hình mỗi nền tảng, hồi quy Wave 0–5. ARM64 kiểm gói. Giữ D1–D3 trong nhóm hoãn. Chưa commit, push hoặc phát hành.
- **UI v2.1 · Wave 5 · 14/12/2026.** [Đã chốt phạm vi cá nhân](./design/ui-v2.1/codex/wave-5/close/REPORT.md) theo quyết định PO. G3 và G5 đạt phạm vi QA đã duyệt. ZIP Windows ↔ Android hội tụ 167 sự kiện. G6 theo hai phiếu cùng do Codex chấm, không có đánh giá người học độc lập. Desktop 90,96, Android 89,25, Design System 90,50 và Responsive 90,50. Sẵn sàng chuẩn bị Wave 6. Chưa triển khai, chưa commit, push hay phát hành.
- **UI v2.1 · Wave 5 · G3/G5, 14/12/2026.** [Hiệu suất PDF và đồng bộ Drive thật](./design/ui-v2.1/codex/wave-5/pdf/REPORT.md). Trung vị mở trang đầu giảm 44,4% trên Windows và 53,8% trên AVD. Xiaomi giảm 56,1% ở phép đo ảnh riêng. Hai kho Windows đồng bộ hai chiều và giữ phiên QA. Cổng QA đạt. G3 còn giọng đọc và bộ gõ, G5 còn chuẩn PDF gốc, Drive Android và mở nguội Windows khi toàn máy mất mạng. G6 chưa xác minh. Chưa chuyển Wave 6, chưa commit, push hoặc phát hành.
- **UI v2.1 · Wave 5, 14/12/2026.** [Tái nghiệm thu sau vá](./design/ui-v2.1/codex/wave-5/recheck/REPORT.md) trên Windows, AVD API 35 và Xiaomi ARM64 API 37. Đạt SLICE4_QA_PASS=True. RustSec từ 7 lỗ hổng về 0. Còn cảnh báo bảo trì chrono trong lockfile, không có trong ba cây dựng. [Kiểm bảo mật](./design/ui-v2.1/codex/wave-5/recheck/security.ps1). G3, G5 còn giới hạn, G6 chưa xác minh theo PO. [178 cặp ảnh ban đầu](./design/ui-v2.1/codex/wave-5/REPORT.md). Dừng trước Wave 6. Chưa commit, push hay phát hành. R1 giữ nguyên.
- **UI v2.1 · Wave 4, 14/12/2026.** Đã triển khai 4A–4G trên cây làm việc cùng Wave 0–3 tại `main` · `fdd4191`. [Báo cáo Windows và Android giả lập](./design/ui-v2.1/codex/wave-4/REPORT.md). Đã kiểm hồi quy Wave 0–3. Dừng trước Wave 5, chưa commit, push hay phát hành. R1 giữ nguyên.
- **UI v2.1 · Wave 3, 14/12/2026.** Trên `main` tại `fdd4191`, đã triển khai 3A–3C cùng Wave 0–2 trong cây làm việc. PO chọn thử **Thêm** cạnh bốn tab Android để mở OSCE & Sổ tay hoặc Cài đặt. [Báo cáo và bằng chứng](./design/ui-v2.1/codex/wave-3/REPORT.md). Dừng trước Wave 4. Chưa commit, push, tạo tag hoặc phát hành. Giữ nguyên gói phân phối R1.
- **Kiểm chứng Wave 3.** TypeScript, 196/196 Vitest, 214 Rust cùng hai ca chạy riêng, Clippy và build đạt. Đã kiểm riêng trên Windows WebView2 và AVD API 35 với kho QA riêng, gồm Gboard, xoay ngang, lật và chấm thẻ, đối chiếu PNG, SQLite và hồi quy Wave 0–2. Chưa kiểm trên điện thoại thật hay đánh giá âm thanh TalkBack.
- **UI v2.1 · Wave 2, 14/12/2026.** HEAD `main` tại `fdd4191`. PO đã duyệt riêng Wave 2. Đã triển khai 2A–2D cùng Wave 0 và 1 trong cây làm việc. [Báo cáo và bằng chứng](./design/ui-v2.1/codex/wave-2/REPORT.md). Dừng trước Wave 3. Chưa commit, push, tag hoặc phát hành. Portable và APK phân phối vẫn ở R1.
- **Kiểm chứng Wave 2.** TypeScript, 191/191 Vitest, 214 Rust và hai ca chạy riêng, Clippy và build đạt. Hai bản QA ở `target/ui21-w2` dùng Windows WebView2 và AVD API 35. Mỗi nền tảng đã kiểm 15 lượt đổi kích thước khi tra nguồn, 20 kích thước Reader, 6 sách giả lập và 399 trường hợp hồi quy giao diện. Đã đối chiếu phiên Tutor, Exam, hàng đợi thẻ và SQLite riêng trên từng kho. ARM64 chỉ kiểm biên dịch và ELF.
- **UI v2.1 · Wave 1, 14/12/2026.** HEAD `main` tại `fdd4191`. PO đã duyệt riêng Wave 1. Đã triển khai 1A–1C cùng Wave 0 trong cây làm việc. [Báo cáo và bằng chứng](./design/ui-v2.1/codex/wave-1/REPORT.md). Dừng trước Wave 2. Chưa commit, push, tag hoặc phát hành.
- **Kiểm chứng Wave 1.** TypeScript, 188/188 Vitest, 214 Rust và hai ca chạy riêng, Clippy và build đạt. Mỗi bản Windows WebView2 và AVD API 35 đạt 108 trường hợp thành phần, 48 trường hợp chân thanh bên, 27 hộp khôi phục và 216 thẻ ảnh. Đã tái kiểm Wave 0 trên hai kho QA. Bản dùng kiểm tra ở `target/ui21-w1`. ARM64 chỉ kiểm biên dịch và ELF 16 KiB. Gói Portable và APK phân phối vẫn ở R1.
- **UI v2.1 · Wave 0, 14/12/2026.** HEAD `main` tại `fdd4191`. Đã triển khai 0A–0F trong cây làm việc, chưa commit, push, tag hoặc phát hành. [Báo cáo QA và bằng chứng từng nền tảng](./design/ui-v2.1/codex/wave-0/REPORT.md). Mốc P0 ở dòng kế tiếp thuộc đợt trước.
- **Kiểm chứng Wave 0.** TypeScript, 182/182 Vitest, 214 Rust mặc định và cả hai ca bỏ qua chạy riêng, Clippy và build đạt. Windows WebView2 và AVD Android 15 API 35 x86_64 dùng hai kho QA độc lập, mỗi bên đạt 216 tổ hợp thẻ và 27 tổ hợp hộp khôi phục. ARM64 chỉ biên dịch và kiểm ELF 16 KiB. Bản QA trong `target/ui21-w0` có mã mới. Portable và APK phân phối vẫn ở R1.

- **Mốc mã nguồn P0** trên nhánh `codex/wave-0-p0` là `62c5488`, tách từ `main` tại `26e6edb`. Bản build dùng mã nguồn của mốc này trước khi tạo commit.
- **Nhánh phát hành** là `main`. Bản Wave 0 trước khi đưa UI v2 lên nhánh này ở `f841e41`. Mã ứng dụng R1 được dựng tại `9b84ea3`, bộ phát hành `dist-portable/ASH-0.2.0-R1/` và `target/release/ash-app.exe` vẫn giữ nguyên vẹn (`check.py` khớp mọi SHA-256). Sau mốc phát hành `fd165ea`, nhánh đã hoàn tất toàn bộ hạng mục hậu-`v0.2.0`: theo dõi/tối ưu sao lưu (`crates/ash-core/src/backup/service.rs`), nghiệm thu cài mới sạch R1 ARM64 trên Xiaomi `fc1221ce` (`a28489e5...`), kiểm thử Google Drive thật trên hai kho Windows tách biệt bằng Gmail phụ (gồm PDF `120 MiB` gián đoạn mạng phục hồi trong cùng phiên `recoveredInSession=true` và khôi phục ZIP), 4 bài E2E Drive (`crates/ash-sync`), công cụ Windows Authenticode (`scripts/`, PO chốt không mua chứng chỉ cho kho riêng tư), đạt `214/214` Rust, `169/169` Vitest và `SLICE4_VERIFY_PASS=True`.
- **Phiên bản** [`v0.2.0`](https://github.com/jimmyngo1412-sv/anesthesia-study-hub-rs/releases/tag/v0.2.0) · UI v2 R1 · Android `versionCode=2000`. Giữ `v0.1.0` để đối chiếu.

### UI v2 · Bộ phân phối 0.2.0 ngày 14/12/2026

**Bộ phát hành 0.2.0 R1** tại `dist-portable/ASH-0.2.0-R1/`, mã ứng dụng `9b84ea3`. [Hướng dẫn](./guides/2026-12-14-ui-v2-0.2.0.md) · [Mã băm và kiểm chứng](./benchmarks/2026-12-13-ui-v2-release-readiness.md). Hai APK ký v2 đúng chứng chỉ, Windows Portable chưa ký Authenticode. Đạt `ANDROID_RELEASE_PASS=True` và `SLICE4_VERIFY_PASS=True`. Đã đối chiếu 7 tệp nhúng trên cả ba binary, chạy Windows hai lần và nâng cấp x86_64 trên giả lập API 35 cùng mã 2000. Giữ nguyên bộ cũ `dist-portable/ASH-0.2.0-candidate/` để đối chiếu. Kho GitHub vẫn riêng tư.

**PO duyệt 7 nội dung R1** ngày 14/12 và bỏ yêu cầu tên người duyệt cùng bằng chứng quyền sử dụng. [Hồ sơ](./benchmarks/2026-12-13-ui-v2-content-review.md) · [Phiếu](./review/2026-12-14-hoc-lieu-r1.html) · [Bản đọc](./review/2026-12-14-hoc-lieu-r1.md). Giữ mã băm từng payload. Hệ số Devine chỉ có hai lựa chọn, kiểm tra tại UI và Rust. Đã kiểm thử 26 ví dụ. Không gửi phiếu duyệt trong bộ cài.

### Đối chiếu trước R1 · `9f21581`

**Đã ký hai APK, chưa phát hành.** [Biên bản và SHA-256](./benchmarks/2026-12-13-ui-v2-release-readiness.md). Mã ứng dụng `9f21581`, sửa bước sao chép thư viện Android tại `c9d90f5`. Dùng `dist-portable/UI-v2-0.2.0-9f21581/` cùng `SHA256SUMS.txt`. Không trộn với tệp QA hoặc Portable Wave 0.

- Hai APK ARM64 và x86_64 có chữ ký v2 khớp chứng chỉ Wave 0. Android `versionCode=2000`, phiên bản 0.2.0. Cổng phân phối `ANDROID_RELEASE_PASS=True` và `SLICE4_VERIFY_PASS=True` đạt. EXE Windows chưa ký Authenticode do máy dựng thiếu chứng chỉ ký mã.
- **Xiaomi ARM64 API 37** đã nâng cấp tại chỗ 0.1.0 → 0.2.0. SHA-256 APK khớp, giữ nguyên lần cài đầu và dữ liệu đã đối chiếu. Đã thử ba chế độ, Telex, PDF, SAF và Back. Trên gói đo riêng dùng cùng thư viện ARM64, 9/9 lượt IPC tạo mới mất 706,6–833,6 ms. Cả 12 ZIP hợp lệ, gồm 3 bản từ mở nguội.
- **Google Drive thật** đã chuyển được dấu trang thử Windows → Android và thao tác xóa Android → Windows. Hai máy còn đúng dấu cũ và 0 thay đổi chờ gửi. Android còn 160 sự kiện tạm hoãn từ trước phép thử, gồm 95 sự kiện cần 5 sách và 65 sự kiện cần QBank. PO chỉ cho thử dấu có thể hoàn tác trên kho hiện tại. Không tải sách, nhập QBank hoặc xóa hàng đợi.
- [Biên bản máy thật và giới hạn](./benchmarks/2026-12-13-ui-v2-release-readiness.md#nghiệm-thu-trên-xiaomi-và-google-drive-ngày-14122026). Chưa đo trực tiếp tác vụ tự động tạo mới trên kho cá nhân của gói ký. Chưa thử TalkBack, VNI, ngắt mạng, đăng nhập lại hoặc chuyển thẻ và trạm thật trên kho riêng. Danh mục tích hợp trống. Chưa phát hành, merge, gắn tag hoặc gửi bản cài.

### UI v2 · 0.2.0 · `9f21581`

**Đạt kiểm chứng tự động QA, chưa phát hành.** [Năm việc, số đo và mã băm](./benchmarks/2026-12-13-ui-v2-release-readiness.md). Bộ thử mới nhất tại `target/ui-v2-qa-9f21581/` gồm Windows Portable và hai APK ký debug có ID riêng. Dùng đúng marker đi kèm. Không lấy tệp từ bộ trước để phân phối.

- `528906b` đồng bộ phiên bản, tối ưu sao lưu, chặn tệp học liệu ngoài danh sách duyệt. `9f21581` sửa trường hợp mở lần hai làm ẩn cửa sổ Windows. Đã thử mở lại từ cả ba trạng thái và đóng hẳn tiến trình.
- Rust 208 bài đạt, thêm 45 lượt release và bài Drive 650 MiB ngoại tuyến. Clippy, TypeScript, Vitest 168/168, JUnit 9/9, `ANDROID_QA_PASS=True` và `SLICE4_QA_PASS=True`. Đã thử nâng cấp gói riêng trên giả lập API 35. ARM64 chỉ kiểm tra tĩnh.
- **24/24 ZIP hợp lệ, 22/24 lượt dưới một giây.** Đo riêng đạt 9/9. Trong nhóm vừa khởi động toàn bộ giả lập, một lượt Android mất 1.496,3 ms và một lượt Windows mất 1.067,1 ms. Giữ cả hai số đo để theo dõi trước phân phối.
- Máy thật và Drive thật đã thử trên bộ cũ trước R1. Gói đo `.w4qa` đã gỡ theo yêu cầu, giữ nguyên ứng dụng chính và `.qa` trên Xiaomi.

### UI v2 · Đợt QA trước · `0a43e41`

[Danh sách việc, số đo và mã băm](./benchmarks/2026-12-13-ui-v2-release-readiness.md) trên `codex/ui-v2-release-prep`. Bản QA lịch sử 0.1.0, đã được thay thế trên nhánh chuẩn bị phát hành. Bộ thử riêng tại `target/ui-v2-qa-0a43e41/`. Không lấy tệp ở thư mục phát hành gốc để ghép với bộ này.

- Hoàn thành năm mục P1 về Drive, đăng nhập Windows, chụm hai ngón, SAF và build Android. Tách kiểm tra QA khỏi kiểm tra chứng chỉ phân phối. EXE và hai APK có cùng JS/CSS. Rust 203 đạt, thêm 44 lượt release và bài mock 650 MiB riêng. Clippy, TypeScript, Vitest 168/168, JUnit 9/9 và `SLICE4_QA_PASS=True` đạt.
- Trên API 35, hai trong chín lần sao lưu mất 1.296 và 1.062,4 ms. Hai ZIP kiểm tra đều đủ 51 tệp và DB v1 hợp lệ. Đây là số liệu trước khi tối ưu sao lưu cho 0.2.0. Không giới hạn hãng thiết bị.

### Wave 4 · Chặng 4 · OSCE và Sổ tay · `2881d9a`

PO duyệt [đặc tả](./specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) tại `52f119d`. Nhánh `codex/wave-4-osce-handbook` triển khai phần mềm trên kho QA riêng. Chưa merge hoặc phát hành. Danh mục của đợt QA này còn trống. Bộ R1 ở đầu tài liệu đã có 7 mục. Tạo trạm hoặc mục cá nhân từ **Tổng quan → OSCE & Sổ tay**, Tìm nhanh hoặc thanh bên Desktop.

- **Lưu đồ OSCE** có trình sửa, kiểm tra đường đi, nhánh, chế độ xem và luyện từng bước. Lượt đang mở ghim revision, có thể tiếp tục sau khi khởi động lại. Luyện tự do giữ nguyên lịch. Khi đăng ký ôn, mỗi trạm có một thẻ Basic liên kết. Chỉ tự chấm cả trạm sau khi hoàn thành lượt theo lịch.
- **Sổ tay** cho tạo công thức, thang điểm và thẻ thuốc. Xác nhận nguồn trước khi kích hoạt, kiểm tra ví dụ và đơn vị bằng Rust. Chỉ giữ dữ liệu nhập thử trong RAM. Nháp và thời gian theo bước ở máy, đi theo bản sao lưu DB. Gói đồng bộ ZIP v1 chỉ mang phần thẻ và lịch tương thích. Nội dung, ghi chú và đánh dấu đã lưu dùng kênh Drive `sync/study-resources-v1/`.
- [Kiểm chứng trên bản QA](./specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md#8-kiểm-chứng-trên-bản-qa) ngày 13/12/2026 gồm Rust **200/200**, Clippy, TypeScript, Vitest **165/165**, kiểm tra ngoại tuyến 11 tệp và 8 WOFF2. Giao diện đạt 15/15 tổ hợp, tương phản thấp nhất đo được 4,639:1. Cả hai loại Exam chặn đủ 20 lệnh trên mỗi nền tảng. Đã thử Drive giả lập hai máy. Chưa thử Drive thật.
- Trên 6 PDF và 13.078 trang, p95 Rust cao nhất là 5,249 ms trên Windows và 4,642 ms trên giả lập. Ba lượt ZIP Windows 662,9–712,3 ms. **Một trong 12 lượt ZIP Android mất 1.318,7 ms**, vượt cổng 1 giây. 11 lượt còn lại 663–722 ms, gồm ba lần chạy lại sau khởi động nguội. Chưa kết luận đạt toàn bộ cổng Chặng 4.
- Mốc lịch sử Chặng 4, các tệp dưới đây đã được thay bằng bản QA chuẩn bị phát hành. EXE `target/w4-qa/windows/ash-app.exe`, SHA-256 `751B67FC23C76458188DFF6159E95CCEF2B6BBEB497101A56F7BCF46EEEB19A9`. APK `target/w4-qa/w4.apk`, SHA-256 `48E7500468A92B7D5B0A5FC51F66C81DD2E78FB7E2679703D6C097F411495A87`, x86_64, chữ ký debug v2, package `app.anesthesiastudyhub.rs.w4qa`. Đã đối chiếu hash gói cài. Kho Windows tại `data/qa/w4-isolated/data/`. Chỉ dùng các bản này để QA.

### Wave 4 · Chặng 3 · Flashcard Studio · `40dd30b`

PO duyệt [đặc tả](./specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md) tại `33e34de`. Nhánh `codex/wave-4-flashcard-studio` đã triển khai năm phần theo thứ tự. Bản QA riêng, chưa merge hay phát hành. Kiểm thử bổ sung `e2e1344` và các cập nhật tài liệu sau `40dd30b` không thay đổi bản chạy.

- **Tổng quan → Điểm yếu** có Weak-Spot (`769d038`), Leeches (`cd84145`) và Ôn cấp tốc (`5cb19c7`). Chọn câu hoặc thẻ, kiểm tra số mục bị loại và bước ca được thêm trước khi ôn. Phiên tạm nằm trong RAM, mất khi kết thúc tiến trình hoặc khôi phục kho.
- **Xem lại Exam đã nộp → Phân tích bài thi** (`b45c36d`) hiển thị thống kê và nhãn lỗi theo thiết bị. Bảng phụ `exam_item_insights` nằm trong DB v1, đi theo bản sao lưu, không bổ sung sự kiện đồng bộ.
- **Thư viện PDF → Tạo thẻ ảnh** (`63a66c9`). Cắt trang, che vùng, chọn bộ thẻ và nhập đáp án. Mỗi vùng có lịch riêng, dùng chung blob ảnh. `40dd30b` bổ sung đối chiếu lại bộ lọc, lựa chọn của đúng revision, di chuyển ảnh và Android Back từng lớp.
- [Kết quả QA](./specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md#8-kiểm-chứng-trên-bản-qa) gồm Rust **192/192**, Clippy, TypeScript, Vitest **161/161**, tài nguyên ngoại tuyến đạt, bố cục ôn ảnh **15/15**. Đo lại trên 13.078 trang, p95 Rust tối đa 4,771 ms và 4,669 ms. Tạo ZIP tối đa 684,6 ms và 779,4 ms trên Windows và giả lập. Hai ZIP cuối có đủ 51 tệp theo manifest và DB hợp lệ.
- **Bản QA Chặng 3 thay thế các tệp QA Chặng 2 ở cùng đường dẫn.** Kho Windows riêng tại `data/qa/w4-isolated/data/` hiện có thêm thẻ và Exam tổng hợp. `target/w4-qa/windows/ash-app.exe` có SHA-256 `BD2C18BA3635B28769D130AC2CD14F92C4062CE076ED9658FBF1201920A989B9`. `target/w4-qa/w4.apk` có SHA-256 `F49BD37A9EE696D9B8E53BD56682BE8B3103485019D8C0E966E5FBB5DC106BE2`, package QA `app.anesthesiastudyhub.rs.w4qa`, x86_64, chữ ký debug v2. Không dùng hai tệp này để phân phối.

### Wave 4 · Chặng 2 · Cross-Book FTS5 · `1775b30`

PO duyệt [đặc tả](./specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) tại `0c93e3f` ngày 13/12/2026. Nhánh `codex/wave-4-cross-book` đã triển khai cache và checkpoint (`3b6343e`), PDFium (`a08390c`), IPC và Exam (`6c9bc49`), Tìm nhanh và trình đọc (`bdef420`), tối ưu sao lưu (`07aea05`, `317b748`) và sửa vòng đời WebView, trình đọc (`7797d46`, `b75b782`). Chưa merge, chưa phát hành.

- Dùng **Ctrl+K** hoặc kính lúp → **Trong giáo trình**. Tìm cụm có/không dấu, lọc theo sách, xem trước không ghi vị trí đọc, mở đúng trang và tô tạm vùng khớp. Cache `db/pdf_search_cache.sqlite` phiên bản 3 có thể tạo lại, tách khỏi DB học Schema v1. Worker tiếp tục từ checkpoint, tạm dừng khi vào nền hoặc thi.
- Đã lập đủ 13.078 trang trong 6 PDF trên mỗi nền tảng, gồm 5 trang không có chữ và 0 lỗi. Hai cách gõ trả đúng cùng tập 623 trang “tê tủy sống” và 2.630 trang “đường thở”. Số liệu Python trong Mục 6 của đặc tả dùng đường trích khác. Xem Mục 8 để đối chiếu.
- Trên bản `317b748`, p95 Rust cao nhất trong 8 truy vấn đã làm nóng là **4,913 ms trên Windows** và **5,306 ms trên Android**. ZIP tự động với cache đầy mất 590,1–603,5 ms và 715,9–773 ms. DB trong ZIP tự động dùng DEFLATE mức 1 nên ZIP tăng từ khoảng 21,95 lên 33,42 MB. Giữ kiểm tra toàn vẹn, khóa ngoại và SHA-256. Bốn ZIP mẫu đều đủ 49 tệp theo manifest, không kèm cache.
- **Nghiệm thu lại tại `1775b30`.** Đã xử lý bước tạo bản sao SQLite tạm (`3b85d52`) và chặn ảnh cũ ngay khi có yêu cầu thay kho (`1775b30`). Sau sửa, cả 17 lượt tạo ZIP khi đo riêng từng nền tảng đều dưới 1 giây. Windows 558,9–644,2 ms, giả lập API 35 634,7–732 ms, gồm 5 lần khởi động nguội với cache trống. p95 tìm kiếm Rust lớn nhất 6,164 và 5,684 ms. Xem Mục 9 của đặc tả về cách đo, cài đặt SQLite và ngoại lệ khi dùng chung máy chủ.
- **Tải đồng thời.** Một lượt Windows mất 1.063,8 ms khi đang thử chuỗi khởi động giả lập. Năm lượt tái hiện cùng tải mất 805,1–926,5 ms. Giữ theo dõi trước phát hành. Không suy rộng kết quả QA thành cam kết thời gian khi máy đang bận.
- Đã gọi trực tiếp cả 5 IPC dữ liệu khi Exam chính thức và nháp trên hai nền tảng, đều nhận `exam_active` kể cả sau khi tải lại WebView. Tìm lại được sau khi hết giờ. Đã thử dừng và mở lại khi đang lập chỉ mục. Ở 412 dp, chạm kết quả ẩn bàn phím ảo, Back về danh sách rồi đóng hộp thoại. Ma trận giao diện tại `7797d46` đạt 45/45 tổ hợp trên 390/412 dp và 768/1024/1280 CSS px, ba chế độ × ba trạng thái. Tương phản tối thiểu 4,566:1, vùng chạm mobile ≥ 48 dp, không tràn ngang. Sau sửa `b75b782` đã mở liên tiếp 6/6 sách trên mỗi nền tảng, thấy vùng tô trong khung đọc ở cả 12 lượt.
- Đã bắt đầu thi thật và nháp giữa lúc dựng ảnh trên cả hai nền tảng, cả 4 lần bị từ chối với `exam_active`. Khi khôi phục ZIP trong lúc xem trước, cả 2 ảnh cũ đều bị loại với `stale`. Sau khôi phục, đích cũ hết hiệu lực, truy vấn mới có cùng kết quả và mở được ảnh mới.
- Rust **179/179**, Clippy toàn workspace `-D warnings` đạt. Frontend giữ nguyên bản đã qua TypeScript và Vitest **159/159** trong 20 tệp. Kiểm tra offline đạt 11 tệp, 8 WOFF2. Vite cảnh báo JS 628,70 kB. Đã thử ZIP, rollback và Drive giả lập. Chưa chạy Drive thật, Android thật, ARM64 hay cổng phân phối cho nhánh này.
- Bản QA riêng ở `target/w4-qa/`, kho Windows tại `data/qa/w4-isolated/data/`. SHA-256 của `windows/ash-app.exe` là `5D60AB3F5E46333793B99658A3E0CF045FA8BEA33833551163AD7CF95739F755`. SHA-256 của `w4.apk` là `61526CC03AE55B179860C1B9DB8414DC3E8182872159787866CD6B332EA137FB`. APK x86_64 dùng Rust release, chữ ký debug v2 và package `app.anesthesiastudyhub.rs.w4qa` trên giả lập API 35. Đã xác minh chữ ký và đối chiếu SHA-256 bản cài. Bản phân phối Wave 0 không thay đổi.

### Sau Wave 3 · Mục tiêu ôn, bộ lọc và luyện nháp · `6589a04`

PO duyệt [đặc tả nghiệp vụ](./specs/2026-12-13-post-wave-3-study-filters-goals-and-practice-design.md) tại `15f5188`. Nhánh `codex/post-wave-3-study` kế thừa Wave 3. Ba tính năng đã triển khai theo thứ tự bên dưới. Giữ SQLite Schema v1, revision bất biến, FSRS-5 chính thức và định dạng sự kiện đồng bộ. Chưa merge hoặc phát hành.

| Commit | Thay đổi |
| --- | --- |
| `c912167` | Tổng quan lưu mục tiêu theo thiết bị. Chỉ báo vượt khi tổng dự báo của ngày lớn hơn mục tiêu. Hôm nay đã gồm mục quá hạn |
| `7fb034a` | Thiết lập phiên thêm chọn bài và nhóm “Đã thành thạo” theo hai lượt gần nhất trên revision hiện hành. Lệnh đếm và tạo phiên dùng chung điều kiện Rust. Số khớp tính trước giới hạn và gom ca. Mẫu có bài hoặc nhóm mới lưu riêng khỏi mẫu v1 |
| `6589a04` | Luyện nháp Tutor/Exam dùng ba IPC riêng và chỉ giữ một phiên trong bộ nhớ Rust. Chuyển màn hình hoặc tải lại WebView có thể mở lại phiên. Đóng tiến trình hoặc thay DB sẽ mất nháp. Tách màn hình xem lại khỏi thanh đánh giá FSRS |

**Kiểm tra ngày 13/12/2026**

- Rust **171/171** và Clippy toàn workspace với `-D warnings` đạt trên bản sao mã nguồn sạch và thư mục Cargo riêng. TypeScript đạt. Vitest **154/154** trong 19 tệp với `envDir: false`, bỏ `CI`. Build ngoại tuyến đạt `DIST_OFFLINE_PASS=True`, 11 tệp, 8 WOFF2. Vite cảnh báo JS khoảng 618 kB sau minify.
- Kiểm thử Rust bật SQLite `query_only` khi làm nháp, kiểm tra tổng số thay đổi không tăng, kể cả khi đã có thẻ thật. Đã thử chấm Tutor, khóa bước Exam, quay lùi đồng hồ, ưu tiên hết giờ khi bấm bỏ, chặn tìm kiếm và xem trước, khôi phục DB, backfill và nhập ZIP lặp. Thử thêm giữa mã Wave 3 `a3e86fa` và mã mới theo hai chiều. Mỗi bên nhập cùng gói hai lần, giữ đúng 3 phiên, 3 lượt làm và 3 nhật ký ôn. Bản cũ giữ nguyên snapshot `mastered`.
- Trên kho QA 6.741 câu, bài đầu có 187 câu khớp. Đo riêng 20 lần điều kiện SQL `mastered` bằng SQLite trong bộ nhớ với 134.820 lượt giả lập, đúng 3.370 câu, trung vị 65,85 ms. Phép đo này không bao gồm IPC hoặc render.
- Windows Portable 1280 px và Android giả lập API 35 ở 390/412 dp đạt **51/51** lượt kiểm tra bố cục, gồm ba chế độ bề mặt. Đo 8.653 mẫu chữ HTML, tương phản tối thiểu 4,541:1. Đo 2.476 lượt điều khiển trên mobile với vùng chạm nhỏ nhất 48 dp, tính cả nhãn bấm được của ô chọn. Không tràn ngang màn hình. Vùng kéo splitter nới 4 px ở hai lượt xem lời giải trên Windows như Wave 3.
- Cả hai nền tảng đã thử đặt và bỏ mục tiêu, chọn bài, đếm 6 nhóm, nộp Tutor/Exam nháp, bỏ nháp, tiếp tục sau khi tạm dừng và tải lại WebView. Đóng tiến trình rồi mở lại không còn nháp. Exam 1 giây tự nộp với một câu đã chọn, chặn danh sách xem trước khi thi. So sánh trước và sau cho cùng kết quả về mastery, điểm Tutor/Exam, heatmap, dự báo và hàng đợi.
- Bằng chứng ngoài Git trong `target/post3-qa/`, kho Windows ở `data/qa/post3-isolated/data/`. APK x86_64 QA tách biệt `app.anesthesiastudyhub.rs.post3qa`, chữ ký debug v2 hợp lệ, SHA-256 khớp gói đã cài. Hai ứng dụng QA và giả lập đã đóng. Bản QA không dùng cấu hình bí mật. Chưa thử Drive thật, ARM64, máy thật hay cổng phát hành. Không dùng EXE hoặc APK QA làm bản phân phối.

### Wave 3 · Bàn học, Monitor và Thư viện · `942d539`

Nhánh `codex/ui-v2-wave-3-workbench-library` tách từ Wave 2 tại `8f0dfa3`. PO bỏ yêu cầu Xiaomi ở cổng Wave 3, chọn Android giả lập API 35. Không thao tác trên máy thật. Giữ cổng Android thật trước phát hành UI v2. Chưa merge hoặc phát hành.

- Đề, giải thích và khung ngoài PDF dùng nền giấy theo lựa chọn của người học. Monitor bỏ đường sóng minh họa, ẩn khi tắt hoặc trống, giữ nguyên cờ xét nghiệm từ nguồn. Không đổi Rust, IPC, SQLite, cách chấm FSRS hay `PdfPageCanvas.tsx`.
- Trên điện thoại, bốn mức FSRS nằm cùng hàng. Bảng dẫn chứng phủ đúng thanh điều hướng, đóng xong không che đề. Kệ sách có hai cột. Khung PDF hẹp dùng danh sách tỷ lệ thu phóng. Ở 768–1023px, mở mục lục theo yêu cầu. Tại 768px, khung đọc tăng từ 172 lên 496 CSS px.
- Khởi động nguội với kho lớn trên giả lập từng báo `state not managed` vì Tổng quan gọi Tauri trước khi có AppState. Giao diện thử lại tối đa bốn lần chỉ khi đọc snapshot gặp lỗi này. Đã xác nhận bản cuối tải đủ 6.741 câu, đồng thời kiểm thử lỗi khác và hủy thử lại khi rời màn hình.

| Kiểm tra ngày 13/12 | Kết quả |
| --- | --- |
| Tự động | `cargo test --workspace` đạt **166/166**. `cargo clippy --workspace --all-targets -- -D warnings` và `npx tsc --noEmit` đạt. Vitest bỏ CI, dùng `envDir: false`, **151/151 trong 19 tệp**, có `PdfReaderPane.test.tsx`, Tutor/Exam, phím tắt Telex/VNI, sinh hiệu trống, tắt, một trường và chỉ có xét nghiệm |
| Windows Portable · WebView2 | **18/18** ở 1280px, ba chế độ × kệ, PDF, tìm kiếm, giải thích, đổi bên và câu kế tiếp. Sidebar 240 → 52 → 240px. Bấm trích dẫn mở trang 147 trong Split View. Thử thêm mục lục ở 768 và 1024px |
| Android giả lập · x86_64 | **42/42** ở 390dp (440 dpi) và 412dp (420 dpi), ba chế độ × kệ, PDF, tìm kiếm, giải thích, dẫn chứng, câu hỏi và Monitor. Đo 948 lượt điều khiển đang bật trong WebView, cạnh ngắn nhất 48dp (132/126px). Không tính liên kết và ghim theo tọa độ gốc bên trong trang PDF |
| Tương phản và bố cục | Tổng 60 lượt, 2.454 mẫu chữ HTML, thấp nhất **4,566:1**. Không tràn ngang màn hình. Vùng kéo splitter nới 4px mỗi phía, chiều rộng nội dung vẫn bằng khung. Phép đo không bao gồm chữ trong ảnh và trang PDF |
| Exam và Tutor | Trên giả lập, bước 2/4 bị khóa. Quay lại, chọn và chốt bước 1 mới mở bước 2. Không thể sửa bước đã chốt. Chỉ có giải thích sau khi nộp bài. Đã thử chọn, nộp Tutor, đổi mức FSRS và đóng bảng dẫn chứng |
| PDF thật 649,27 MiB · 2.171 trang | Cả hai nền tảng mở liên kết nội bộ trang 3 → 6, chọn chữ, tô sáng và quay lại trang 3. Windows kéo chọn 53 ký tự, Android nhấn giữ chọn 4 ký tự và chạm nút màu. Sai khác giữa hình chữ nhật chọn và highlight dưới 1 CSS px ở mẫu đo trên mỗi nền tảng |
| Build QA | `Assert-DistOfflineOnly` đạt, 11 tệp, 8 WOFF2, 0 CDN. Cả hai WebView tải `index-C6Y9thiy.js` và `index-BSkiTAAv.css`. Vite cảnh báo JS sau minify khoảng 609 kB. APK ký debug v2 hợp lệ, mã băm gói cài khớp tệp QA |

**Bằng chứng cục bộ ngoài Git.** Build, ảnh, `verified.json`, `windows-pdf.json` và log nằm trong `target/w3-qa/`. SHA-256 EXE `5754a986b50a9a71ff9bc7699559eb4b0de04a85c6563fe3a2ae3024a5e65dd4`, APK `256e8fba4775a3141d9c169fd6fb481d3efdbdb6e930bd58910f819cdfd64f7d`. Kiểm thử Rust và build trong bản sao mã nguồn sạch, không kèm cấu hình bí mật. Kho Windows riêng ở `data/qa/wave3-isolated/data/` có QBank và bản sao 6 sách. Giả lập dùng gói `app.anesthesiastudyhub.rs.wave3qa` và dữ liệu trong `<filesDir>/ash_data/`. Đã đóng cả hai phiên QA. Chưa chạy cổng phát hành, chưa build ARM64 Wave 3 hoặc thử Drive thật.

### Wave 2 · Tổng quan và Thiết lập phiên · `07b8fdd`

Nhánh `codex/ui-v2-wave-2-dashboard-setup` kế thừa Wave 1 tại `8686097`. Chưa merge lên `main`. Thay đổi giới hạn ở frontend và kiểm thử, giữ nguyên Rust, IPC, SQLite, cách chấm FSRS-5 và `PdfPageCanvas.tsx`.

| Kiểm tra ngày 13/12 | Kết quả |
| --- | --- |
| TypeScript và Vitest | `npx tsc --noEmit` đạt. Bỏ `CI`, dùng cấu hình Vite của dự án với `envDir: false`. **148/148 test trong 19 tệp** đạt |
| Tổng quan · 06 | Kiểm tra đúng 84/182 ngày kết thúc vào thứ Hai và Chủ nhật, 7 ngày có quá hạn, kho trống, lỗi và tải lại. Với 37 MCQ và 5 thẻ, hiển thị tổng 42 mục và ôn nhanh tối đa 20 MCQ. Kiểm tra callback mở lại phiên, chuyên đề, sách và trang |
| Thiết lập phiên · 07 | Kiểm tra đổi Exam sang Tutor sau khi áp dụng mẫu, nhiều độ khó, cả 5 lựa chọn nhóm, 2 công tắc, giới hạn trên và không có kết quả. Đã lưu và mở lại mẫu 17 câu và mẫu lấy tất cả câu đến hạn (`questionLimit: null`), thử số không hợp lệ và kho trống |
| Bố cục Edge trên Windows | **90/90** lượt với dữ liệu IPC mô phỏng. 5 chiều rộng 390, 412, 768, 1280, 1440 CSS px × 3 chế độ × 6 trạng thái (Tổng quan 12/26 tuần, thiết lập Tutor, Exam, tất cả câu đến hạn và thiếu câu). 12.051 lượt đo chữ HTML, thấp nhất 4,566:1. Không tràn ngang, nút, ô nhập, danh sách chọn và nhãn công tắc trên mobile đạt tối thiểu 48 × 48 CSS px |
| Build QA ngoại tuyến | `npm run build -- --config target/w2-qa/vite.config.mts` và `Assert-DistOfflineOnly` đạt. 11 tệp, 8 WOFF2, không CDN. Bundle `index-DGsaKVv8.js` và `index-1LbLaZcL.css`. Vite cảnh báo JS sau minify khoảng 608 kB, vượt ngưỡng 500 kB |

Ảnh, `run.mjs`, `results.json` và build QA nằm trong `target/w2-qa/` ngoài Git. Edge giả lập kích thước và thao tác chạm, dùng dữ liệu thử và kiểm tra trạng thái bìa PDF không tải được. Chưa thử Wave 2 với SQLite và bìa thật trong WebView2, APK hoặc Android thật. Chưa tạo bản phát hành. Giữ yêu cầu kiểm tra thiết bị thật và build đồng bộ trước phát hành.

### Nghiệm thu Wave 1 ngày 13/12 · `0084f62`

PO duyệt kiểm tra Windows Portable và Android giả lập API 35 cho Wave 1. **Trước khi phát hành, phải kiểm tra lại trên Android thật.** Xiaomi không kết nối và NP05J đang khóa. Không cài gói QA trên hai máy này.

| Kiểm tra | Kết quả |
| --- | --- |
| Frontend | TypeScript `--noEmit` đạt. Vitest bỏ `CI`, chạy với `envDir: false`, đạt **137/137 test trong 19 tệp**. Bao gồm hai phía mốc 768px, lưu và khôi phục bề mặt, bộ nhớ bị chặn, trạng thái Drive, Học liệu, Telex/VNI và phím tắt khi nhập văn bản |
| Windows Portable · WebView2 | 5 màn hình × 3 chế độ × 4 chiều rộng (1280, 768, 412, 390px) = **60/60**. Đo 1.308 lượt hiển thị chữ, thấp nhất 4,57:1, không tràn ngang. Thử tải lại, thu/mở sidebar 52/240px, đổi tab Đồng bộ và mở lại Học liệu qua Ctrl+K |
| Android giả lập | API 35, x86_64, 1080 × 2400, 420 dpi. **15/15** tổ hợp của 5 màn hình và 3 chế độ. UIAutomator đo 141 lượt điều khiển, cạnh ngắn nhất 126px (48dp). Cả `LIGHT_STATUS_BARS` và `LIGHT_NAVIGATION_BARS` bật khi sáng, tắt ở cả hai nền tối. Đổi riêng bề mặt không làm đổi hai cờ |
| Build QA | `npm run build` và `Assert-DistOfflineOnly` đạt, 13 tệp, 8 WOFF2. EXE và hai APK QA cùng nhúng `index-DOtL59M9.js` và `index-Bjok9_QV.css`. Cả hai APK có chữ ký debug v2 hợp lệ. SHA-256 gói đã cài trên giả lập khớp APK x86_64 |

Các lượt thử dùng kho QA trống tách biệt, không đăng nhập hoặc đồng bộ Drive thật. Windows dùng `data/qa/wave1-isolated/data/`, Android dùng gói `app.anesthesiastudyhub.rs.wave1qa`. Bản QA và ảnh kiểm tra cục bộ nằm dưới `target/w1-qa/` ngoài Git, có thể bị xóa khi dọn build. Chưa chạy cổng phát hành cho Wave 1. EXE và APK **phát hành** bên dưới vẫn thuộc Wave 0.

### Kết quả kiểm thử tự động đã xác minh trên mốc code `62c5488`

| Kiểm tra | Lệnh | Kết quả |
| :--- | :--- | :--- |
| Rust workspace tests | `cargo test --workspace` | **PASS — 166/166** (`ash-app`: 42, `ash-core`: 94, `ash-storage`: 9, `ash-sync`: 21) |
| Rust linter | `cargo clippy --workspace --all-targets -- -D warnings` | **PASS — 0 warnings** |
| TypeScript | `npx tsc --noEmit` | **PASS — 0 lỗi** |
| Frontend Vitest | `Remove-Item Env:CI -ErrorAction SilentlyContinue; npm test -- --run` | **PASS — 19/19 file, 120/120 tests** |
| Android Bridge JUnit | `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` | **PASS — 9/9** |
| Cổng phát hành | `.\scripts\verify-slice4-release.ps1` | **`SLICE4_VERIFY_PASS=True`** · 13 tệp ngoại tuyến, 8 font WOFF2 |

### Đối chiếu lịch sử ngày 13/12 trước khi dựng lại hai APK ngày 14/12

**Không phát hành trực tiếp bộ ba tệp hiện có trong thư mục gốc.** Khi đối chiếu ngày 13/12, EXE và APK x86_64 vẫn khớp mã băm Wave 0, cùng nhúng `index-DOJhaAME.js` và `index-DZEIKB9o.css`. APK ARM64 đã được ghi lúc 07:45:54 trước phiên QA Wave 1, có SHA-256 `1904ac20f70b14fa25317b9f7f90034bb5b5386cf4604d4cbcb8a135b7191bf5`. Chữ ký v2 khớp chứng chỉ release nhưng JS/CSS nhúng là `index-_RUyoXTL.js` và `index-BJ2sdcNA.css`, trùng `dist/` ở thư mục gốc và khác hai tệp còn lại. Cần build đồng bộ từ cùng một mốc rồi kiểm chứng lại trước phát hành.

### Mốc đối chiếu lịch sử tại thời điểm nghiệm thu Wave 0

| Tệp | Dung lượng (byte) | SHA-256 |
|---|---:|---|
| `dist-portable\AnesthesiaStudyHub\ash-app.exe` | 11.498.496 | `fed2204161776262329e04155f14ec6e2f5584edc2986507422bb742fa2eaefe` |
| `app-arm64-release.apk` | 21.525.503 | `38b923229ade5106b38a56489bfe7f9447ab92b10dfdc94867a659462b3377b5` |
| `app-x86_64-release.apk` | 23.259.393 | `88e68ff33a078e2902f374e52be15ab60378259e26c21b7fb7f88330262e00f8` |

- Hai APK nằm trong `src-tauri\gen\android\app\build\outputs\apk\<abi>\release\`. Chữ ký v2 và SHA-1 khớp chứng chỉ release, ELF và ZIP đạt 16 KiB. Bốn thư viện `.so` không có dấu hiệu Desktop Client Secret khi quét tĩnh.
- Đã đối chiếu tên JS/CSS nhúng trong cả ba bản build với `dist/` của Wave 0. Bản Portable trỏ về thư mục dự án gốc bằng `ash-project-root.txt` UTF-8 không BOM.
- Xiaomi `fc1221ce` đã cập nhật bằng `adb install -r` ngày 12/12. SHA-256 của `base.apk` trên máy trùng bản ARM64 ở trên. `firstInstallTime` vẫn là `2026-12-11 20:24:01`. Lần khởi động khi máy còn khóa báo `COLD`, `TotalTime=174 ms`, chưa dùng làm số đo giao diện.
- **Windows Portable ngày 13/12.** Tiến trình từ lần thử trước vẫn phản hồi nhưng tiêu đề cửa sổ trống. PO không mở được ứng dụng khi chạy lại EXE. Sau khi đóng tiến trình thử nghiệm và mở lại trong phiên desktop, Windows ghi nhận một cửa sổ mang tên `Anesthesia Study Hub` và WebView2 đang chạy. SQLite đạt `quick_check`, còn 6 sách và 170 sự kiện chờ gửi. Chưa xác minh trực tiếp hộp thoại chọn ZIP trên Windows.

### Kiểm tra giao diện Xiaomi ngày 13/12

- Đối chiếu lại SHA-256 của APK trên thiết bị với bản ARM64. Từ Tổng quan, bấm **Thêm bộ câu hỏi** để mở Học liệu. Sau khi chuyển sang tab khác, mở **Tìm nhanh**, tìm một chuỗi không có kết quả rồi bấm **Thêm bộ câu hỏi**. Cả hai lần đều vào đúng tab, có nút chọn ZIP qua SAF và không có ô nhập đường dẫn Windows.
- Khi chuyển từ tối sang sáng, Android bật cả `LIGHT_STATUS_BARS` và `LIGHT_NAVIGATION_BARS`. Sau khi chuyển về tối, cả hai cờ đều tắt. Đã trả ứng dụng về giao diện tối ban đầu.
- Trong Tìm nhanh, bàn phím chiếm 833 px cuối màn hình. WebView co từ 2400 xuống 1567 px, trùng mép trên bàn phím. Ô tìm kiếm nhận được văn bản. Khi đóng, WebView trở lại 2400 px và `mInputShown=false`.
- Cuối lượt kiểm tra, ứng dụng vẫn chạy cùng PID, `TOTAL PSS=119492 KB` tại tab Đồng bộ & Sao lưu. Không thực hiện đăng nhập, đăng xuất hay bấm đồng bộ thay PO.

---

## 2. Bối cảnh Dự án & Hiện trạng Cục bộ *(Không chứa Secret)*

- **Kiến trúc:** Tauri v2 + Rust (`crates/ash-core`, `crates/ash-storage`, `crates/ash-sync`, `crates/ash-android-bridge`, `src-tauri`) + React 19 + TypeScript 5.8 + Vite 8 + Tailwind CSS v4 + SQLite `Schema v1` (`user_version = 1`) + PDFium (`win-x64`, `android-arm64`, `android-x64`) + `resvg`.
- **Cấu hình cục bộ đã tạo (bị `.gitignore` chặn, TUYỆT ĐỐI không đọc/in giá trị bí mật):**
  - `.env.local`: Đã điền cấu hình Google Desktop OAuth Client #1 (`ASH_GOOGLE_DESKTOP_CLIENT_ID`, `ASH_GOOGLE_DESKTOP_CLIENT_SECRET`, `ASH_GOOGLE_DRIVE_FOLDER_NAME=AnesthesiaStudyHub`).
  - `src-tauri/gen/android/release-upload.jks` (`4,480` B, PKCS12, `RSA 4096`, alias `anesthesia-release`, hiệu lực đến `2054-04-28`) và `src-tauri/gen/android/keystore.properties` (`149` B, UTF-8 không BOM).
  - **Vân tay chứng chỉ công khai (`anesthesia-release`):**
    - `SHA-1`: `B2:9C:7E:34:E1:98:FE:58:5F:FD:20:80:D6:A8:04:6A:E6:2C:6D:06`
    - `SHA-256`: `B9:ED:65:10:69:E5:50:36:31:D8:6B:31:23:42:AC:3D:6B:77:3D:DD:9E:21:F6:AF:04:E1:EB:90:38:0C:09:03`
  - **Google Cloud Console:** PO đã tạo đủ OAuth Client #1 (`Desktop app`) và OAuth Client #2 (`Android`, package `app.anesthesiastudyhub.rs`, SHA-1 ở trên).
- **Kho học liệu cục bộ (`data/`):** Có full QBank và 6 cuốn giáo trình PDF tại `data/library/books/` (tổng `1,948,673,670` B ≈ `1.81 GiB`, cuốn lớn nhất `649.27 MB`).
- **Thiết bị test thật:** `Xiaomi M2012K11AG` (`fc1221ce`), ABI `arm64-v8a`, Android `17` (`SDK 37`), màn hình `1080×2400`, `440 dpi` (`48 dp = 132 px`).

---

## 3. Tiến trình Đã Hoàn tất (`Completed Milestones`)

1. **Nền tảng `Slice 0` → `Slice 4` (`v1.0.0`):** SQLite `Schema v1` + FTS5 tiếng Việt + trigger bất biến `question_revisions`, nhập gói GMHS v1 (`.zip`), render SVG `resvg`, PDFium đa luồng (`ashpdf://`), Workbench QBank Tutor/Exam + Strict Exam + FSRS-5 + Bedside Vitals, Thẻ Cloze/Q&A + `SwipeableClozeStack`, Dashboard, Sao lưu tự động 7 ngày, Đồng bộ Lớp 1 (`ash_sync_v1.zip`) và Lớp 2 (`Google Drive drive.file`).
2. **7 commit thực chiến hậu-Slice-4 (`db2f95f..1985d2c`):** Study Setup + Study Presets, Tutor/Exam 2 cột Split View, Citation Resolver đa nguồn, Kệ sách PDF có ảnh bìa, nâng độ nét & chọn chữ PDF, `Ctrl+Z`/`Ctrl+Y` undo/redo, Windows single-instance guard, link click được & jump-back history.
3. **Chặng 1 Hardening (`eddb836..8592405`, đã merge vào `main`):**
   - Nâng hạn mức tải sách streaming Drive lên **`2 GiB`** (`crates/ash-sync/src/http.rs`, `AshGoogleAuthPlugin.kt`).
   - Sửa semantics `updated_ms`: bản nhập PDF thô giữ `updated_ms = 0`, không đẩy `book_metadata` rỗng và bỏ qua `updated_ms <= 0` khi hợp nhất (`store.rs`, `drive.rs`, `merge.rs`, `backfill.rs`).
   - Thêm Android **Multi-PDF SAF** (`pickAndImportPdfs` + `library_pick_and_import_pdfs_android` + nút đồng bộ 1 chạm), mở liên kết ngoài Android qua `Intent.ACTION_VIEW` (`0` quyền thêm), và hỗ trợ `keystore.properties` tùy chọn trong `build.gradle.kts`.
   - Tinh chỉnh Mobile UX (`390px–412dp`), tách gọn `WorkbenchView.tsx` (`3,213 → 519` dòng) và `PdfReaderPane.tsx` (`3,127 → 531` dòng), thêm `scripts/package-windows-portable.ps1` và cập nhật `docs/guides/google-drive-oauth-setup.md`.
4. **Gia cố `.gitignore` (`cdd3548`) & Sinh Release Keystore + Build có OAuth thật (`2026-12-11`):**
   - Đã chạy `apksigner verify` (v2 scheme, SHA-1 khớp `release-upload.jks`), kiểm tra `ash-app.exe` chứa Client ID/Secret và `libash_app.so` (`arm64-v8a` & `x86_64`) **không chứa** Desktop Client Secret, Windows Portable Smoke (`53.65 MiB` working set, single-instance pass), và Live QA trên máy thật `Xiaomi M2012K11AG` (`456 ms` cold start, `130.6–132.6 MB` PSS, `0` crash, vùng chạm `>= 48 dp` trên 5 màn hình).
5. **Tinh chỉnh nền tảng & điều hướng UI (`9a04db4`, `2026-12-12 00:15`):** Thêm lệnh `set_system_bar_theme`, `android:windowSoftInputMode="adjustResize"`, gọn hóa copy điều hướng tiếng Việt, ẩn ô nhập đường dẫn tay GMHS trên Android và điều hướng tới tab `Học liệu`.

### Bản đồ tài liệu tham chiếu
- Đặc tả gốc: [`docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md`](./specs/2026-12-09-anesthesia-study-hub-rs-design.md)
- Lộ trình hậu-v1 & thiết kế Chặng 1: [`docs/specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md`](./specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md)
- Kế hoạch Chặng 1: [`docs/plans/2026-12-11-phase-1-hardening-win-android-refactor.md`](./plans/2026-12-11-phase-1-hardening-win-android-refactor.md)
- Hướng dẫn Google Drive OAuth & Keystore: [`docs/guides/google-drive-oauth-setup.md`](./guides/google-drive-oauth-setup.md)
- [Báo cáo nghiệm thu Chặng 1 ngày 13/12 và phụ lục kiểm tra ngoại tuyến](./benchmarks/v1.0.x-hardening-gate-report.md)
- Bộ mockup UI v2 (7 màn hình Desktop + Mobile): [`docs/design/mockups-v2/README.md`](./design/mockups-v2/README.md)
- Hệ thống thiết kế & Lộ trình áp dụng UI v2 ít rủi ro: [`docs/design/2026-12-12-ui-v2-design-system-and-rollout-plan.md`](./design/2026-12-12-ui-v2-design-system-and-rollout-plan.md)

---

## 4. Quy trình Build, Test, Kiểm chứng & Bẫy Kỹ thuật (`Engineering Process & Pitfalls`)

### Ràng buộc bất biến
1. **Non-CDS & Offline-first:** Không đưa tư vấn điều trị tự động; không thêm CDN ngoài hay font mạng trong `dist/`.
2. **SQLite `Schema v1`:** Không thay đổi `user_version = 1` ở Chặng 1 để giữ tương thích 100% với `data/db/anesthesia.sqlite` đang chứa full QBank và 6 sách thật.
3. **Ranh giới lưu trữ:** Windows bắt buộc đọc `<project-root>/data/` (qua `ash-project-root.txt` UTF-8 không BOM cạnh `ash-app.exe`), tuyệt đối không ghi DB/PDF vào `%LOCALAPPDATA%`. Android giữ `allowBackup="false"`, `extractNativeLibs="false"`, `16 KiB` ELF alignment, `0` quyền Camera/Storage cấm.
4. **An toàn dữ liệu người dùng & bí mật:**
   - **Zero-Secret Exposure:** Tuyệt đối không in nội dung `.env.local`, `keystore.properties` hay token ra terminal/log/commit.
   - **Không xóa dữ liệu app Android tự ý:** Không chạy `adb uninstall` hay `adb shell pm clear` nếu PO chưa xác nhận (hoặc chưa xuất sao lưu `.zip`).
5. **An toàn bộ gõ tiếng Việt (`Telex`/`VNI`):** Mọi phím tắt mới phải chặn khi `event.isComposing || event.keyCode === 229` hoặc đang focus phần tử nhập liệu.

### Lệnh chuẩn trên Windows PowerShell 5.1 *(dùng `;`, kiểm `$LASTEXITCODE`, không dùng `&&`)*

1. **Nạp môi trường Android (bắt buộc trước khi build Android / chạy Gradle / `apksigner`):**
   ```powershell
   . .\scripts\dev-env.ps1
   ```
2. **Chạy kiểm thử & kiểm tĩnh nhanh:**
   ```powershell
   cargo test --workspace
   cargo clippy --workspace --all-targets -- -D warnings
   npx tsc --noEmit
   Remove-Item Env:CI -ErrorAction SilentlyContinue; npm test -- --run
   Push-Location src-tauri\gen\android; .\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon; Pop-Location
   ```
   > [!IMPORTANT]
   > **Bẫy Vitest + `CI=1` trên Windows:** `Vitest v5.1.2` bị lỗi runner (`Vitest failed to find the runner`) nếu biến môi trường `CI=1` đang bật. Luôn xóa `Env:CI` khi chạy `npm test -- --run` (trong `scripts/verify-slice4-release.ps1` đã tự bọc xử lý này).
3. **Build Windows Release + Portable (KHÔNG tạo shortcut theo lựa chọn PO):**
   ```powershell
   .\scripts\package-windows-portable.ps1 -Build
   ```
   - Khi kiểm tra Portable, xác nhận người dùng thấy Tổng quan và có thể tương tác. Mở EXE lần hai để kiểm tra cửa sổ đầu quay lại trước màn hình. Chỉ thấy `Responding=True` và tiến trình thứ hai thoát mã 0 chưa đủ để kết luận giao diện hoạt động.
   - Nếu mở EXE mà không thấy cửa sổ, kiểm tra đường dẫn, thời điểm khởi chạy và tiêu đề của tiến trình `ash-app` cũ. Cơ chế single-instance đối chiếu tiêu đề `Anesthesia Study Hub` và lớp `Tauri Window`. Nếu tiến trình cũ giữ mutex nhưng không có cửa sổ khớp, lần mở mới vẫn thoát. Tránh để tiến trình thử nghiệm chạy nền khi bàn giao.
4. **Build Android Release APKs (`arm64-v8a` & `x86_64`) ký bằng `release-upload.jks`:**
   - Dùng `.\scripts\build-android-release.ps1` trên môi trường phát hành đã cấu hình. Script kiểm tra phiên bản npm, Cargo, Tauri, tên và mã phiên bản Android, hai ABI, chứng chỉ Wave 0, tài nguyên nhúng, quyền, ELF, ZIP và dấu hiệu bí mật. Các lệnh thủ công bên dưới để tham khảo, chưa gồm bước loại ký hiệu và kiểm tra cặp APK của script. Khi thay chứng chỉ phải xác minh việc nâng cấp trước khi cập nhật mã băm công khai trong script.
   - Chế độ `-Qa` chỉ dành cho bản sao có application ID `app.anesthesiastudyhub.rs.w4qa` và chữ ký debug. `verify-slice4-release.ps1 -Qa` chỉ in `SLICE4_QA_PASS` khi đạt. Bản phân phối cần chạy lại không có cờ này.
   > [!CAUTION]
   > **Bẫy `tauri/custom-protocol`:** Phải chạy `npm run build` cập nhật `dist/` trước và **bắt buộc** truyền `--features tauri/custom-protocol` khi gọi `cargo build` cho Android. Nếu thiếu cờ này, `libash_app.so` sẽ trỏ về `http://localhost:1420/` thay vì gói `../dist` ngoại tuyến.
   ```powershell
   . .\scripts\dev-env.ps1
   npm run build
   $llvmBin = Join-Path $env:NDK_HOME 'toolchains\llvm\prebuilt\windows-x86_64\bin'
   $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = Join-Path $llvmBin 'aarch64-linux-android26-clang.cmd'
   $env:CC_aarch64_linux_android = Join-Path $llvmBin 'aarch64-linux-android26-clang.cmd'
   $env:AR_aarch64_linux_android = Join-Path $llvmBin 'llvm-ar.exe'
   $env:CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER = Join-Path $llvmBin 'x86_64-linux-android26-clang.cmd'
   $env:CC_x86_64_linux_android = Join-Path $llvmBin 'x86_64-linux-android26-clang.cmd'
   $env:AR_x86_64_linux_android = Join-Path $llvmBin 'llvm-ar.exe'

   cargo build --manifest-path src-tauri\Cargo.toml --lib --release --features tauri/custom-protocol --target aarch64-linux-android
   cargo build --manifest-path src-tauri\Cargo.toml --lib --release --features tauri/custom-protocol --target x86_64-linux-android

   Copy-Item -LiteralPath 'target\aarch64-linux-android\release\libash_app.so' -Destination 'src-tauri\gen\android\app\src\main\jniLibs\arm64-v8a\libash_app.so' -Force
   Copy-Item -LiteralPath 'src-tauri\vendor\pdfium\android-arm64\libpdfium.so' -Destination 'src-tauri\gen\android\app\src\main\jniLibs\arm64-v8a\libpdfium.so' -Force
   Copy-Item -LiteralPath 'target\x86_64-linux-android\release\libash_app.so' -Destination 'src-tauri\gen\android\app\src\main\jniLibs\x86_64\libash_app.so' -Force
   Copy-Item -LiteralPath 'src-tauri\vendor\pdfium\android-x64\libpdfium.so' -Destination 'src-tauri\gen\android\app\src\main\jniLibs\x86_64\libpdfium.so' -Force

   Push-Location src-tauri\gen\android
   .\gradlew.bat :app:assembleArm64Release :app:assembleX86_64Release -x rustBuildArm64Release -x rustBuildX86_64Release --no-daemon
   Pop-Location
   ```
5. **Xác minh cổng phát hành & chữ ký APK:**
   ```powershell
   . .\scripts\dev-env.ps1
   .\scripts\verify-slice4-release.ps1
   & "$env:ANDROID_HOME\build-tools\35.0.0\apksigner.bat" verify --verbose --print-certs src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
   ```
6. **Ghi chú `adb` trên Windows:** Nếu chạy `adb` trong phiên shell ngắn bị thoát sớm dễ làm rớt kết nối xác thực USB; hãy giữ một phiên `adb nodaemon server` chạy nền suốt quá trình cài/kiểm thử qua `adb`.

---

## 5. Bug Đã Phát hiện & Hạn chế Hiện tại (`Known Bugs & Limitations`)

- **UI v2.1 · Đã sửa trong Wave 4.** Tách nguồn OSCE, liên kết kết quả Sổ tay với trường và đơn vị, chỉnh vùng ảnh và hoàn tác, giữ đúng trang tìm kiếm, đồng bộ thiết lập phiên, phân biệt ngày thiếu dữ liệu, tách chẩn đoán chỉ đọc và xử lý hủy SAF. Thêm chọn theo trang và phân biệt các bản trùng tên.
- **UI v2.1 · Đã sửa trong Wave 3.** Thu gọn điều hướng trong phiên, tách cuộn và vuốt thẻ, giữ tỷ lệ ảnh 1×–4× khi có thanh cuộn. Khung tra cứu PDF chỉ đọc hỗ trợ Back từng lớp. Dùng mép trên IME do Android cung cấp để tránh Gboard che kết quả dù visualViewport giữ nguyên.
- **UI v2.1 · Đã sửa trong Wave 2.** Cửa sổ Windows hẹp giữ sáu đích điều hướng. Bàn học quyết định chia khung dựa trên vùng thực có từ 1.016 px. Đã sửa trường hợp hiển thị trang 1 dù ô nhập trang 2 sau khi chuyển từ hộp thoại sang hai khung, thanh PDF xuống dòng khi có lịch sử và thanh điều hướng tràn khi xoay ngang Android.
- **Giới hạn QA Wave 2.** Android dùng AVD x86_64, kiểm cả xoay hệ điều hành. Chưa chạy máy thật, nghe TalkBack, gõ Telex/VNI bằng bàn phím vật lý, thử Drive thật, đo thời gian vẽ đủ trang trên sách thật hoặc chạy cổng phát hành.
- **UI v2.1 · Đã sửa trong Wave 1.** Back/Esc chỉ đóng lớp trên khi sửa ảnh từ PDF, trả focus cho trích dẫn khi IPC hoàn tất, tách xóa truy vấn và đóng Palette, thống nhất kích thước và vai trò nền. Đã khắc phục nút thẻ ra ngoài vùng nhìn ở 768–769 px và nhãn chân thanh bên ngắt giữa từ khi phóng chữ 200%.
- **Giới hạn QA Wave 1.** Kiểm tra cây tiếp cận với TalkBack bật, Gboard và sự kiện composition qua CDP. Chưa thử giọng đọc, bộ gõ vật lý, thiết bị Android thật hay Drive thật. Chưa chạy cổng phát hành. Vẫn phải kiểm các mục này trước khi kết luận toàn sản phẩm.
- **UI v2.1 · Đã sửa trong Wave 0.** Xác nhận nộp thi sau khi kiểm tra nháp và cờ, bảo vệ hủy/xóa/khôi phục, thống nhất Alt+1…6, xử lý bước khóa và nháp Cloze, chặn chấm trùng, giữ nút thẻ trong vùng thao tác. Đã tái kiểm focus khi hủy và thông báo Drive sau khôi phục.
- **Giới hạn QA Wave 0.** Chưa kiểm máy Android thật, Telex/VNI vật lý, âm thanh TalkBack hoặc Drive thật. CDP gửi cả cụm trong một composition có thể lặp từ trên Gboard ở cả input HTML đối chứng và Palette. Gửi từng từ hoạt động đúng. IPC chọn ZIP vẫn khôi phục ngay sau khi chọn. [Chi tiết](./design/ui-v2.1/codex/wave-0/REPORT.md).

### Wave 4 · Chặng 4

- Schema v1 giới hạn loại thẻ FSRS và bộ hợp nhất v1 từ chối sự kiện lạ. Đã dùng thẻ Basic liên kết và thư mục Drive riêng. Mã trước Chặng 4 đã mở, khôi phục và đóng gói lại bản sao ZIP mới. Đã sửa mặt trước thẻ OSCE bằng giao diện Wave 0 trên bản sao và xác nhận UI v2 mở đúng trạm.
- Các nguồn trong đặc tả mới là danh mục đối chiếu. Chưa xác nhận trang giáo trình, quyền sử dụng và nội dung chuyên môn của từng mẫu.

### Wave 4 · Chặng 3

- Đã sửa lỗi CSP chặn ảnh dạng `data:` bằng URL `blob:` được thu hồi khi đổi ảnh. Đã kiểm tra Back trên giả lập, chặn phản hồi ảnh cũ và chặn chấm nếu thiếu ảnh. Vite vẫn cảnh báo gói JS chính 650,95 kB.
- Wave 0 đã thử sửa mặt trước thẻ ảnh. Chưa thử sửa vùng, xóa hoặc đồng bộ chéo phiên bản. Tránh sửa xen kẽ hai phiên bản. Đã đo tương phản ở Điểm yếu, hai mặt ôn ảnh, trình chỉnh và báo cáo Exam trên hai nền tảng với ba chế độ nền. Thấp nhất trong các mẫu là 4,566:1. Khi thử đồng bộ mô phỏng, sự kiện thiếu blob được hoãn và xử lý khi nhận đủ dữ liệu. Android thật, ARM64 và cổng phát hành vẫn ở giai đoạn trước phân phối.

### Wave 4 · Chặng 2

- Đã sửa trích chữ bị cắt, cuộn lệch vùng khớp khi cập nhật kích thước trang, kết quả mở đến muộn và worker tạm dừng sau khi WebView tạo lại. Đã sửa việc còn giữ hai sách sau khi rời Thư viện làm mất xem trước ở sách thứ ba. Khi hai tài liệu thực sự đang dùng, vẫn hoãn việc nền và cho mở trực tiếp theo đặc tả.
- Đã kiểm chứng lại sao lưu khi khởi động nguội trên giả lập. Theo dõi thời gian tạo ZIP khi máy bận và độ trễ truy vấn đầu tiên. Xem Mục 1 và Mục 9 của đặc tả.

### Đã sửa và kiểm thử tự động tại `62c5488`

- `settingsTabSeq` giúp mở lại Học liệu sau khi đổi tab thủ công. Test đi từ Dashboard rồi mở lại bằng `Ctrl+K`.
- Báo cáo Drive và ZIP hiển thị `eventsDeferred`. Nếu có sự kiện tạm hoãn, ứng dụng nhắc nhập GMHS `.zip` hoặc bổ sung PDF rồi đồng bộ lại.
- Nhánh tìm thấy sách trùng `ashSha256` lưu `Some(found.id)`, giữ nguyên `updated_ms` và không tải lên thêm bản sao.
- Windows File Picker điền đường dẫn vào ô nhập GMHS. Bấm `Nhập gói` để nhập. Hủy chọn vẫn giữ đường dẫn cũ. Android tiếp tục dùng SAF.

### Nghiệm thu Wave 0 ngày 13/12/2026

- **Phạm vi PO duyệt** gồm thử cuốn lớn nhất trên Xiaomi và đối chiếu cả 6 sách trên Windows. Kệ Xiaomi có một PDF. Chưa thử nhập đồng thời 6 PDF qua Multi-SAF trên máy thật.
- **Chiều đi** lúc 07:23:21 (UTC+7), Windows đã gửi 170/170 sự kiện lên Drive. Mỗi sự kiện đều có `uploaded_ms` và `remote_file_id`. Xiaomi báo nhận 1 gói.
- **Chiều về** lúc 07:28:25, Windows áp dụng 9 sự kiện từ một thiết bị khác. Bookmark mới nằm trên đúng cuốn 649,27 MiB, 2.171 trang. SQLite ghi nhận 1 bookmark và 2 highlight còn hiệu lực, 0 sự kiện chờ gửi, `sync_status=ready` và không có mã lỗi. SHA-256 và metadata của cả 6 sách khớp mốc ban đầu.
- Mốc đối chiếu cục bộ trước khi thử Drive nằm tại `data/qa/wave-0-before-drive.json` trong dự án gốc, ngoài Git. Đã xác minh SHA-256 của 6 PDF khớp SQLite. Windows có 109 sự kiện chờ gửi, 0 sự kiện đã áp dụng, 0 bookmark và 2 highlight còn hiệu lực. Drive đang tắt tại thời điểm ghi mốc.
- Khi Portable khởi động, ứng dụng tự nộp một phiên Exam 60 câu đã quá hạn (`submission_reason=timeout`). Hàng đợi tăng lên 170 sự kiện, gồm thêm 60 `review_log` và 1 `session_completed`. Lần đối chiếu ngay sau đó ghi nhận 6/6 sách giữ nguyên metadata, chưa đồng bộ Drive.
- So sánh từng sách theo `file_sha256`. Kiểm tra `title`, `authors`, `citation_aliases_json`, `page_label_offset`, `page_count` và `updated_ms`. Cho phép `drive_file_id` và `last_opened_ms` thay đổi trong lúc đồng bộ và đọc sách.

### Tương phản Wave 1 và giới hạn dữ liệu Wave 2

- **Đã sửa trong Wave 1** — Nền nút chữ nhỏ đổi từ `#C8553D` sang `#C35039` với chữ `#FFFDF9`, nâng tương phản từ 4,29:1 lên 4,57:1. Giữ `#C8553D` cho viền chọn và `#B84730` cho chữ nhấn trên giấy hoặc nền hover. Đã kiểm tra cả hai trạng thái nút trong Vitest và WebView2.
- **Đã sửa trong Wave 2** — Lấy 84 hoặc 182 ngày cuối trước khi xếp theo tuần lịch. Giữ nguyên tổng dự báo hôm nay đã gồm số quá hạn. API tại Wave 2 chỉ cung cấp số đếm riêng theo nhóm và chuyên đề, chưa hỗ trợ đếm chính xác mọi tổ hợp hoặc tắt cập nhật FSRS.

- **Đã xử lý sau Wave 3** — Tách nháp ngay khi tạo để tránh ghi lượt làm vào thống kê và backfill khi bật đồng bộ muộn. Bổ sung phép đếm chính xác và tách số khớp khỏi số thực lấy khi giữ ca. Xem Mục 1.

### P1 đã xử lý trên nhánh chuẩn bị UI v2

- Drive xác nhận từng khối PDF 4 MiB trước khi tăng tiến trình. Khi mất phản hồi hoặc lỗi máy chủ, ứng dụng hỏi lại vị trí và thử tiếp trong phiên, giới hạn năm lần không tiến triển. Khi hết phiên, thoát ứng dụng hoặc hết lượt, người dùng cần tải lại. Chưa thử Drive thật.
- Windows có **Hủy chờ đăng nhập** trong thời gian chờ callback. Sau khi bắt đầu đổi mã, thao tác hủy hết hiệu lực. Không thể hủy đăng nhập Android từ nút này.

### Hạn chế UX / Nền tảng đã biết
- **Android SAF lọc 3 authority hệ thống** (`SafValidators.kt#L12-L24`: `externalstorage`, `downloads`, `media`): trên Xiaomi MIUI/HyperOS, phải chọn PDF/ZIP qua **Bộ nhớ trong / Tải xuống (Downloads)** chuẩn Android thay vì mục "Quản lý tệp" riêng của hãng hay mục Drive.
- **Trình đọc PDF** hỗ trợ chụm hai ngón trên vùng giấy. Kiểm tra lại chọn chữ, thu phóng và nhập tìm kiếm bằng Telex/VNI trên máy thật trước phát hành.
- **Windows single-instance** có thể không đưa được cửa sổ cũ lên nếu tiến trình giữ khóa nhưng không có cửa sổ khớp tiêu đề. Tại `9f21581` đã xử lý trường hợp còn cửa sổ Tauri nhưng bị ẩn. Không tự kết thúc tiến trình đang giữ khóa.

---

## 6. TODO List theo Ưu tiên (`P0` → `P1` → `P2`)

- [x] **UI v2.1 · Wave 0** hoàn thành 0A–0F, nghiệm thu riêng Windows và Android giả lập, lưu [báo cáo](./design/ui-v2.1/codex/wave-0/REPORT.md) và trình [đối chiếu bằng chứng](./design/ui-v2.1/codex/wave-0/check.py).
- [x] **UI v2.1 · Wave 1** đã được PO duyệt riêng. Hoàn thành 1A–1C và hồi quy Wave 0. [Kết quả Windows và Android](./design/ui-v2.1/codex/wave-1/REPORT.md) · [Kiểm tra bằng chứng](./design/ui-v2.1/codex/wave-1/check.py).
- [x] **UI v2.1 · Wave 2** đã được PO duyệt riêng. Hoàn thành 2A–2D và hồi quy Wave 0–1. [Kết quả Windows và Android](./design/ui-v2.1/codex/wave-2/REPORT.md) · [Kiểm tra bằng chứng](./design/ui-v2.1/codex/wave-2/check.py).
- [x] **UI v2.1 · Wave 3** hoàn thành 3A–3C và hồi quy Wave 0–2. [Kết quả Windows và Android](./design/ui-v2.1/codex/wave-3/REPORT.md) · [Kiểm tra bằng chứng](./design/ui-v2.1/codex/wave-3/check.py).
- [x] **UI v2.1 · Wave 4** hoàn thành 4A–4G và hồi quy Wave 0–3. [Báo cáo](./design/ui-v2.1/codex/wave-4/REPORT.md) · [Kiểm tra bằng chứng](./design/ui-v2.1/codex/wave-4/check.py) · [Kiểm tra ảnh](./design/ui-v2.1/codex/wave-4/verify_pixels.py).
- [ ] **Dừng trước Wave 5.** Chờ PO duyệt phạm vi tiếp theo. Chưa commit, push hoặc release.

### P0 — Chốt trọn Chặng 1 (`v1.0.x`)
- [x] **Sửa ba lỗi P0 và bổ sung File Picker theo phương án A.**
  - [x] Fix kẹt `initialTab` trong `SettingsView.tsx` / `App.tsx`.
  - [x] Hiển thị `eventsDeferred` trong `SyncAndBackupPanel.tsx` (`+ nhắc nhập GMHS .zip / 6 PDF nếu > 0`).
  - [x] Lưu `drive_file_id_to_persist: Some(found.id)` khi khử trùng upload sách ở `drive.rs`.
  - [x] Thêm nút `Chọn tệp .zip` qua Windows File Picker cho tab `Học liệu` ở `SettingsView.tsx`.
- [x] **Rebuild nhị phân sạch từ mã P0:** Chạy `.\scripts\package-windows-portable.ps1 -Build` và build lại 2 APK Release Android (`--features tauri/custom-protocol`, ký `release-upload.jks`).
- [x] **Kiểm chứng phát hành tự động:** Chạy `.\scripts\verify-slice4-release.ps1` (`SLICE4_VERIFY_PASS=True`), `apksigner verify` (SHA-1 khớp `B2:9C:7E:...`), và quét nhị phân xác nhận Desktop Client Secret không lọt vào Android `.so`.
- [x] **Cập nhật APK trên Xiaomi và thử Google Drive hai chiều qua mạng thật**
  - [x] Cài đè APK ARM64, kiểm tra SHA-256 bản đã cài và xác nhận thời điểm cài lần đầu không đổi.
  - [x] Kiểm chứng thanh trạng thái, thanh điều hướng sáng/tối và `adjustResize` trên Xiaomi.
  - [x] Kiểm chứng mở lại Học liệu qua Tìm nhanh trên Xiaomi sau khi đổi tab thủ công.
  - [x] Xác nhận Xiaomi hiển thị trạng thái đã đăng nhập Google Drive.
  - [x] Windows Portable đã đăng nhập và gửi 170/170 sự kiện lên Google Drive.
  - [x] Xiaomi nhận dữ liệu từ Drive và thử cuốn 649,27 MiB theo phương án PO chấp nhận.
  - [x] Windows nhận bookmark mới từ Xiaomi qua Drive và giữ nguyên metadata 6/6 sách.
- [x] **Phát hành trên `main`** gồm báo cáo nghiệm thu, HANDOFF và mã P0. Đã kiểm tra danh sách tệp được Git theo dõi và lịch sử commit gửi đi, không có tệp cấu hình bí mật hoặc keystore bị cấm.

### P1 — Đã triển khai trên nhánh QA, chờ kiểm chứng thực tế
- [x] Thêm cơ chế upload sách Google Drive dạng **chunked `Content-Range` nối tiếp + thanh tiến trình %** cho tệp `300–650 MB`.
- [x] Thêm nút **Hủy chờ đăng nhập Google** trên Windows Desktop (hủy TCP listener trước 180s).
- [x] Hỗ trợ **pinch-to-zoom** (2 ngón tay) mượt trên trình đọc PDF mobile.
- [x] Viết script 1 lệnh `scripts/build-android-release.ps1` tự động toàn bộ chuỗi `npm run build` → `cargo build --features tauri/custom-protocol` → `jniLibs` → `gradlew` → `apksigner` + check secret.
- [x] Gợi ý rõ trên UI Android SAF chọn từ **Bộ nhớ trong / Tải xuống** nếu người dùng mở nhầm nguồn không hợp lệ.

### UI v2 — Tiến độ và việc tiếp theo

Theo [hệ thống thiết kế và cổng nghiệm thu](./design/2026-12-12-ui-v2-design-system-and-rollout-plan.md) và [bảy mockup](./design/mockups-v2/README.md), Wave 1–3 chỉ sửa frontend. Giữ nguyên Rust, IPC, SQLite Schema v1 và `PdfPageCanvas.tsx`. Tách nhánh và commit theo Wave để có thể hoàn tác riêng mà vẫn bảo toàn phần đang sửa.

- [x] **Wave 0** — Nghiệm thu P0 và đưa lên `main`. Phạm vi thử sách trên Xiaomi và Windows ghi tại Mục 5.
- [x] **Wave 1 — Token và AppShell.** Đạt theo phạm vi PO duyệt tại Mục 1. Cài đặt → Chung cho chọn Giấy ngà hoặc Thuần tối. Nếu chưa lưu lựa chọn, mặc định `hybrid` từ 768px và `uniform` dưới 768px. Giao diện sáng luôn dùng Ivory.
- [x] Đã kiểm tra cả ba chế độ, vùng chạm ở Cài đặt, điều hướng Học liệu, Telex và hai cờ thanh hệ thống trên Xiaomi với bản trước R1. Bản R1 đã thử nâng cấp trên giả lập API 35.
- [x] **Wave 2 — Tổng quan và Thiết lập phiên (06, 07).** Đạt cổng frontend tại `07b8fdd` theo Mục 1. Heatmap xanh mặc định 84 ngày, tùy chọn 182 ngày. Dự báo 7 ngày không cộng lại số quá hạn. Ghi rõ ôn nhanh tối đa 20 MCQ. Tách preset khỏi Exam/Tutor. Dùng `unanswered`, `dueSrs`, `incorrect`, `flagged` và `all`, chọn nhiều độ khó, số câu tùy chỉnh hoặc tất cả câu đến hạn. Giữ `keepCaseOrder` và `shuffle`. Đã thử dữ liệu trống, thiếu câu và bố cục Desktop ≥ 1280px, Mobile 390–412 CSS px.
- [x] **Wave 3 — Bàn học, Monitor và Thư viện (01, 05).** Đạt tại `942d539` theo Mục 1. Windows Portable và Android giả lập đã thử trên kho riêng, gồm ca tuần tự và PDF 649,27 MiB. PO bỏ yêu cầu Xiaomi cho Wave 3.
- [x] **Sau Wave 3 — Soạn [đặc tả nghiệp vụ](./specs/2026-12-13-post-wave-3-study-filters-goals-and-practice-design.md).** Đã mô tả hợp đồng dữ liệu, tương thích ngược, tác động đến đồng bộ, tình huống kiểm thử và hoàn tác.
- [x] **Duyệt đặc tả sau Wave 3.** PO đã duyệt cách đếm, mục tiêu, vòng đời nháp và IPC.
- [x] **Triển khai và kiểm tra ba tính năng.** Đã hoàn thành mục tiêu ôn, lọc theo bài và “Đã thành thạo”, đếm tổ hợp, luyện nháp Tutor/Exam. Xem Mục 1 để biết phạm vi QA.
- [x] **Soạn [đặc tả Cross-Book FTS5](./specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md)** và thử truy vấn trên bản sao 6 giáo trình.
- [x] **PO duyệt và đã triển khai Chặng 2** trên nhánh QA.
- [x] **Kiểm tra lại Chặng 2** — Đã đo riêng từng bước sao lưu, thử đổi kho và bắt đầu thi giữa lúc dựng ảnh trên Windows và giả lập.
- [x] Đo lại sao lưu khi khởi động giả lập và biên dịch đồng thời. Có lượt quá 1 giây, xem báo cáo bên trên.
- [x] Theo dõi độ trễ sao lưu khi máy bận. Đã đo trực tiếp trên EXE Windows R1 (`9b84ea3`, 10/10 ZIP hợp lệ: `idle` 550,5–600,9 ms, `avd-boot` 564,3–605,7 ms, `cargo-stress` 1.411,4–2.752,3 ms) và tối ưu hậu-`v0.2.0` trong `crates/ash-core/src/backup/service.rs` (bỏ quét lặp lần 3, tái sử dụng 2 bộ đệm `256 KiB`, `BufWriter` `256 KiB`), giảm trung vị 7-backup dưới `cargo-stress` từ `1.957,3` xuống `1.257,2 ms` (-35,8%). Giữ lưu ý tải biên dịch toàn workspace vẫn có thể làm DEFLATE + `sync_all` vượt 1 giây. Trên Xiaomi trước R1, gói đo riêng đạt 9/9 lần dưới 1 giây.

### P2 — Wave 4 theo lộ trình hậu-v1

Mỗi chặng cần đặc tả và nghiệm thu riêng theo thứ tự sau.

- [x] **Nghiệm thu Chặng 2 (`v1.1`, ảnh 02 và 05)** — Cross-Book FTS5 qua `Ctrl+K` trên 6 giáo trình. Tìm tiếng Việt có/không dấu và mở đúng trang. Cache `pdf_search_cache.sqlite` tái tạo riêng trong thư mục DB cục bộ, loại khỏi sao lưu và Drive.
- [x] Soạn [đặc tả Chặng 3](./specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md) và đối chiếu ảnh 03 với ràng buộc Schema v1.
- [x] **PO duyệt đặc tả Chặng 3** tại `33e34de` ngày 13/12/2026.
- [x] **Triển khai Chặng 3 (`v1.2`, ảnh 03) trên nhánh QA** — Weak-Spot, Leeches, Cram Mode, Error Taxonomy và Image Occlusion. Che kín 100% vùng hỏi, ẩn đáp án và Clinical Pearl tới khi mở, tách phân tích khỏi phiên ôn và bảo toàn FSRS khi luyện Cram.
- [x] Kiểm tra bố cục, tương phản và xử lý blob đến muộn trên bản QA Chặng 3.
- [x] Sửa mặt trước một thẻ ảnh và một thẻ OSCE bằng giao diện Wave 0 trên kho sao chép rồi mở lại nhóm ảnh và trạm trong UI v2. Chưa xác minh sửa ảnh, đáp án, xóa hoặc đồng bộ chéo phiên bản.
- [x] Soạn [đặc tả Chặng 4](./specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) và đối chiếu ảnh 04–05 với mã hiện tại.
- [x] **PO duyệt thiết kế Chặng 4** tại `52f119d` ngày 13/12/2026.
- [x] Ứng viên trước R1 có 0 mẫu tích hợp. [Đã rà soát nguồn của 7 mục](./benchmarks/2026-12-13-ui-v2-content-review.md) và chặn tệp ngoài danh sách mã băm đã duyệt.
- [x] Soạn R1 và lập phiếu duyệt cho bốn trạm OSCE, IBW Devine, Apfel và thẻ propofol.
- [x] Ghi nhận ý kiến chung “Đồng ý nội dung” của PO cho bộ R1 tại `fd18b47`.
- [x] PO bỏ hai trường hồ sơ. Tích hợp 7 mẫu, giới hạn hệ số Devine, dựng và kiểm lại R1, ký cả hai APK và bảo toàn bộ trước.
- [x] **Triển khai phần mềm Chặng 4 (`v1.3`, ảnh 04 và 05) trên nhánh QA** — Lưu đồ OSCE và Sổ tay Công thức/Thuốc có nguồn trích dẫn, dùng hệ mét, cho chỉnh sửa và đồng bộ qua Drive. Luôn hiển thị banner `non-CDS`.
- [x] Mã cũ `4591957` khôi phục và tạo lại ZIP Chặng 4, mã mới mở lại đủ học liệu và thẻ liên kết trên bản sao.
- [x] Kiểm tra phục hồi khi gây lỗi ở bốn bước reset Drive và sửa thẻ bằng giao diện cũ trên kho sao chép.
- [x] Đối chiếu nguồn và 26 ví dụ của gói R1 với 7 payload đã chốt.
- [x] Ký APK ARM64 và x86_64, kiểm tra hai APK và Windows Portable bằng `verify-slice4-release.ps1` ngày 14/12.
- [x] Nâng cấp bản ký ARM64 trên Xiaomi, kiểm tra kho trước và sau, thử Drive thật bằng dấu trang hai chiều theo phạm vi PO chọn.
- [x] Đo 9 lượt IPC và xác minh 12 ZIP trên Xiaomi bằng gói tách biệt có cùng thư viện ARM64 với bản ký.
- [x] Nghiệm thu bổ sung R1 trên ARM64 thật, gồm TalkBack, VNI, ngoại tuyến và lần tạo mới tự động trên bản ký. *(Ngày 14/12, theo yêu cầu PO đã gỡ sạch bản cũ và cài mới `ASH-0.2.0-R1-android-arm64-v8a.apk` `a28489e5...` trên Xiaomi `fc1221ce`, `versionCode=2000`, `firstInstallTime=2026-12-14 06:51:48`, chứng chỉ v2 `b9ed6510...`. Chạy ngoại tuyến `wifi_on=0, mobile_data=0` mở nguội `134 ms`, tự tạo 2 bản sao lưu tự động trên APK ký qua mốc `00:00 UTC` (`ash_backup_auto_20261213T235322_102Z.zip` & `ash_backup_auto_20261214T000000_120Z.zip`), xuất ZIP qua SAF `31.573 B` đạt `Schema v1` + `7` revision R1, đủ 3 chế độ giao diện & cờ `LIGHT_STATUS_BARS`/`LIGHT_NAVIGATION_BARS`, đủ 7 mẫu R1 (`non-CDS`, LAST ẩn trước `Đối chiếu`, Devine `73,0 kg`), `61/61` vùng chạm `>= 48 dp` (`440 dpi`), `0` nút thiếu nhãn, bật sống `TalkBackService` không crash, IME `mInputShown=true` + `Devine123` không bị cướp phím + Back đóng bàn phím. Lưu ý: PO đã gõ thử trực tiếp VNI trên Xiaomi xác nhận hoạt động tốt; nghe đọc âm thanh TalkBack là kiểm tra cảm quan tùy chọn của PO.)*
- [x] Trên kho thử riêng, kiểm tra đăng nhập lại Drive, đồng bộ thẻ và trạm, chuyển PDF bị gián đoạn và khôi phục. Không thử thay kho hoặc ngắt mạng trên dữ liệu cá nhân. *(Đã chạy đủ cả 4 bài E2E mock trong `crates/ash-sync/tests/google_drive_mock_tests.rs` và kiểm thử trực tiếp trên Google Drive thật với tài khoản Gmail phụ qua hai kho Windows R1 tách biệt `data/qa/drive-live-test/{repo-a,repo-b}`: hủy chờ đăng nhập `0` token, đăng nhập → đăng xuất → đăng nhập lại, đồng bộ 2 chiều thẻ + lịch FSRS + trạm OSCE + ghi chú lặp lũy đẳng `0` nhân đôi (`CONVERGENCE_100_PERCENT_EXACT=True`), tải PDF `120 MiB` (`125.830.222 B`) bị ngắt mạng giữa chừng tự phục hồi nối tiếp trong cùng phiên (`recoveredInSession=true`, `32` mốc `0%→100%`, khoảng gián đoạn `16,8 s`) và tải về khớp từng byte + `SHA-256` `d9c23dd5...`, khôi phục ZIP → `pausedAfterRestore` chặn đồng bộ → cả `sync_resume_after_restore` và `sync_reset_from_drive` đều hội tụ sạch và đăng xuất `0` token. Kho cá nhân `data/` không bị đụng tới.)*
- [x] Ký Authenticode ở lần đóng gói tiếp theo nếu có chứng chỉ Windows phù hợp. Không thay âm thầm tệp đã phát hành. *(PO chốt phương án **không mua chứng chỉ Authenticode** cho giai đoạn phát hành nội bộ/kho riêng tư; vẫn giữ sẵn tùy chọn `-SignCertThumbprint`, `-TimestampUrl` và cổng `-RequireAuthenticode` đã kiểm thử âm/dương trong `scripts/package-windows-portable.ps1` và `scripts/verify-slice4-release.ps1` cho tương lai. Bộ `v0.2.0 R1` đã phát hành giữ nguyên vẹn.)*

---

## 7. Quy ước Bàn giao cho Codex / Agent Kế tiếp

1. **Khi bắt đầu phiên mới:** Đọc tệp `docs/HANDOFF.md` này và kiểm tra nhanh `git log -n 5 --oneline` + `git status -sb` để biết commit mới nhất so với bản build trên đĩa.
2. **Khi hoàn thành một chặng/đợt sửa:** Cập nhật lại Mục 1 (`HEAD`, trạng thái test & độ mới của file build), Mục 5 (bug đã đóng / phát sinh mới) và đánh dấu `[x]` ở Mục 6 trước khi kết thúc phiên.
