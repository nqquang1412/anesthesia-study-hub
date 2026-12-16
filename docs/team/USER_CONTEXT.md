# Hồ sơ Bối cảnh Người học & Ưu tiên Sản phẩm (`USER_CONTEXT.md`)

> [!IMPORTANT]
> **Ranh giới an toàn (`non-CDS` · `Zero-PHI` · `Zero-PII` · `100%` Offline):** Tài liệu này chỉ mô tả bối cảnh sử dụng tổng quát phục vụ học tập y khoa cá nhân chuyên ngành Gây mê Hồi sức (GMHS). **Không** ghi thông tin định danh cá nhân (`PII`), hồ sơ bệnh nhân (`PHI`), tên đơn vị công tác, dữ liệu học liệu hay đường dẫn chứa tên tài khoản máy cá nhân.

---

## 1. Hồ sơ Sử dụng Thực tế (`Android Tablet-first` · `Windows-companion`)

| Thiết bị | Vai trò trong thói quen học | Bối cảnh & Yêu cầu trải nghiệm cốt lõi |
| :--- | :--- | :--- |
| **Android Tablet** *(Thiết bị học chính — `Red Magic Astra`, `arm64-v8a`, `9,06"` OLED `2400×1504 px`, `~313 PPI` / `320 dpi`, Android 15)* | Làm `QBank` (`Tutor` / `Exam` / `Luyện nháp`), lật thẻ `FSRS-5`, đọc giáo trình PDF và ôn nhanh `OSCE` / `Sổ tay` mọi lúc. | Phiên học linh hoạt gồm cả các quãng ngắn `5–10` phút; dùng cả **chế độ dọc (`~752×1200 dp`, dưới ngưỡng `768 px`)** lẫn **chế độ ngang (`~1200×752 dp`, vượt ngưỡng `1024 px`)**. Ưu tiên thao tác cảm ứng thoải mái (`>= 48 dp`, `coarse pointer`), xoay Dọc ↔ Ngang mượt không mất trạng thái phiên học và tận dụng không gian màn hình tablet ở chế độ ngang (đối chiếu `QBank ↔ PDF`, tìm xuyên sách, mật độ `OSCE` / `Sổ tay`). |
| **Windows x64 Portable** *(Thiết bị phụ trợ)* | Nhập gói học liệu (`GMHS v1` `.zip`, giáo trình PDF), sắp xếp dữ liệu, sao lưu định kỳ và đồng bộ sang tablet Android. | Quy trình chuẩn bị và chuyển dữ liệu sang tablet Android phải gọn nhẹ, ít thao tác thủ công dễ nhầm, hiển thị trạng thái trung thực (*Truth-telling UI*) và giữ nguyên vẹn tiến độ học đã có. |

---

## 2. Kim chỉ nam Xếp hạng Ý tưởng (`#1`): Vòng lặp Ghi nhớ Sâu

Khi đội AI phải đánh đổi hoặc xếp hạng các đề xuất tính năng, **Vòng lặp ghi nhớ sâu** là tiêu chí ưu tiên cao nhất:

- **Liên kết chặt `QBank ↔ PDF ↔ Flashcard ↔ OSCE`:** Ưu tiên mọi cải tiến giúp biến câu hỏi làm sai, manh mối lâm sàng và đoạn `highlight` giáo trình thành thẻ ôn `FSRS-5` bền vững, hoặc nối liền mạch giữa luyện câu hỏi, đọc sách gốc và củng cố lưu đồ `OSCE` / công thức `Sổ tay`.
- **Chấp nhận thêm bước hợp lý vì chiều sâu:** Có thể chấp nhận thêm thao tác chủ động khi thật sự giúp hiểu bản chất và ghi nhớ lâu hơn, miễn giữ giao diện gọn rõ và thuận tay khi thao tác cảm ứng trên tablet Android (cả dọc và ngang).
- **Tiêu chí loại nhanh (`Red Flags`):**
  - Gamification, hiệu ứng thị giác rườm rà hoặc thông báo gây xao nhãng việc học.
  - Tính năng chỉ tối ưu cho chuột/bàn phím desktop mà bỏ quên hoặc khó thao tác cảm ứng trên tablet Android (dọc & ngang).
  - Đề xuất phá tương thích ngược `SQLite Schema v1` (`user_version = 1`), làm thay đổi lịch sử bất biến `question_revisions` / `srs_review_logs`, đòi hỏi mạng cho luồng học lõi, hoặc vi phạm `non-CDS` / `Zero-PHI` / bộ gõ `Telex`/`VNI`.

---

## 3. Bốn Trụ cột Ưu tiên (`1–3` Tháng Tới)

1. **Vòng lặp học sâu & ôn điểm yếu:** Chuyển câu sai `QBank`, giải thích và đoạn `highlight` PDF thành Flashcard (`Basic` / `Cloze` / `Image Occlusion`), kết hợp khai thác *Weak-Spot* / *Leeches* và luyện nhanh `OSCE` / `Sổ tay` trong phiên `5–10` phút.
2. **Trải nghiệm `QBank` & `FSRS-5` trên Android Tablet (dọc & ngang):** Mở phiên ôn tức thì, điều hướng mượt với câu hỏi dài và ca lâm sàng nhiều bước, giữ tiêu điểm ổn định khi chấm/lật thẻ, xoay Dọc ↔ Ngang không mất trạng thái và khôi phục tin cậy phiên đang làm dở.
3. **Đọc giáo trình PDF, xem song song & tra cứu trên Android Tablet:** Tận dụng màn hình `~9"` (đặc biệt chế độ ngang `~1200×752 dp` cho đối chiếu `QBank ↔ PDF` và `Cross-Book FTS5`), thu phóng cảm ứng mượt, `highlight` thuận tay và nhảy qua lại giữa câu hỏi ↔ trang trích dẫn mà không mất ngữ cảnh.
4. **Chuyển học liệu & đồng bộ Windows → Android Tablet:** Nhập `QBank`/PDF và sao lưu trên Windows rồi đồng bộ sang tablet Android (`Layer 1` ZIP / `Layer 2` Google Drive) gọn nhẹ, tin cậy, không mất tiến độ hay ghi đè nhầm dữ liệu.

---

## 4. Nhật ký Ý tưởng đã Hoãn / Loại *(Tránh đề xuất trùng)*

- Mọi ý tưởng bị PO **Hoãn** hoặc **Loại** tại Cổng 1 phải được ghi lại `1` dòng lý do tại bảng dưới đây; AI PO và Tech Lead bắt buộc đọc mục này trước mỗi đợt brainstorm mới.
- Các hạng mục loại bỏ vĩnh viễn và nhóm tạm hoãn `D1–D3` đã chốt ở cấp hệ thống xem tại [Sổ Quyết định (`docs/DECISIONS.md`)](../DECISIONS.md#3-hạng-mục-loại-trừ-tạm-hoãn-d1d3--rủi-ro-đã-chấp-nhận-nguồn-nhập-phase-6) *(không sao chép trùng)*.

| Ngày | Ý tưởng | Trạng thái (`Hoãn` / `Loại`) | Lý do 1 dòng |
| :--- | :--- | :--- | :--- |
| *Chưa có* | *Ghi sau đợt chốt Pitch đầu tiên* | — | — |
