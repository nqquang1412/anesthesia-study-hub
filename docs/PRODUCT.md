# Đặc tả Sản phẩm Sống (`PRODUCT.md`) — Anesthesia Study Hub RS

> Tài liệu mô tả bản phát hành chính thức [`v0.7.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0) (tag `v0.7.0` tại `ed94221d`, ngày `2027-01-01`; bản trước đó là [`v0.6.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.6.0)). Nguồn đối chiếu gồm đặc tả kiến trúc gốc ([2026-12-09](./specs/2026-12-09-anesthesia-study-hub-rs-design.md)), lộ trình hậu-v1 ([2026-12-11](./specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md)), các đặc tả sau Wave 3 / Wave 4 ([2026-12-13](./specs/2026-12-13-post-wave-3-study-filters-goals-and-practice-design.md)) và hệ thống thiết kế [UI v2](./design/2026-12-12-ui-v2-design-system-and-rollout-plan.md).

---

## 1. Sứ mệnh, Đối tượng & Ranh giới Sản phẩm

- **Bản chất sản phẩm:** Ứng dụng học tập y khoa chuyên ngành **Gây mê Hồi sức (GMHS)** dùng cho **nhu cầu cá nhân** trên **Windows x64 Portable** và **Android**, vận hành **100% ngoại tuyến (*offline-first*)** ở mọi luồng học tập lõi.
- **Ràng buộc an toàn y khoa (`non-CDS` & `Zero-PHI`):**
  - Mọi câu hỏi QBank, manh mối, lưu đồ OSCE và công thức/thẻ thuốc Sổ tay chỉ phục vụ học tập và ôn thi. Luôn hiển thị banner/ngữ cảnh cảnh báo *"Phục vụ học tập, không thay thế phác đồ lâm sàng"*; **không** tự suy diễn ngưỡng bệnh lý ngoài dữ liệu nguồn đã nhập.
  - Không lưu trữ hồ sơ bệnh nhân thực tế (*PHI*) và không phân phối kèm PDF giáo trình có bản quyền hay ngân hàng câu hỏi trong bộ cài phát hành.
- **Không nằm trong phạm vi hiện tại (`Non-Goals`):** Đa người dùng, máy chủ đám mây tự dựng, cộng tác thời gian thực, AI sinh tự động/sửa nội dung y khoa, OCR cho PDF scan thô, hay nhập/xuất Anki `.apkg`/CSV.

---

## 2. Bốn Trụ cột Sản phẩm & Các Phân hệ Hiện có (`v0.7.0`)

| Trụ cột / Phân hệ | Năng lực cốt lõi đã xác minh trong mã nguồn |
| :--- | :--- |
| **1. Tổng quan & Thiết lập phiên** (`dashboard`, `study`) | Hàng đợi `FSRS-5` đến hạn (tách riêng MCQ & Flashcards), nối lại phiên học/sách đang mở, mục tiêu ôn tập theo thiết bị, biểu đồ xu hướng 30 ngày, dự báo 7 ngày, heatmap `84`/`182` ngày, ma trận chuyên đề, thanh Mastery 4 trạng thái (`PO-08`). Thiết lập phiên tách nhóm **Mẫu đề** (Exam/Tutor/Cá nhân) và **Bộ lọc** (chuyên đề, bài học, độ khó, nhóm `Đã thành thạo` theo 2 lượt gần nhất). |
| **2. Bàn học QBank & Phòng thi** (`workbench`, `knowledge`, `studio`) | Nhập gói `GMHS v1` (`.zip`) với `question_revisions` bất biến; 2 chế độ chính thức (**Tutor** có manh mối `H`, giải thích, chấm FSRS; **Exam** đồng hồ UTC, khóa ca lâm sàng tuần tự, xác nhận nộp bài) và **Luyện nháp** (*Practice* trong RAM, `query_only` không đổi lịch FSRS). **Phân tích điểm yếu** (`Weak-Spot`, `Leeches`, `Cram Mode`, `exam_item_insights`). **Desktop Split View** đặt câu hỏi cạnh trang PDF gốc + chỉ mục thuật ngữ cá nhân `aho-corasick`. |
| **3. Thư viện PDF & Tìm xuyên sách** (`library`, `crossBook`) | Đọc PDF nặng (`500–650+ MB`) qua `PDFium` (`ashpdf://`), lớp chữ HTML trong suốt hỗ trợ chọn chữ, bôi sáng đa dòng, bookmark, ghi chú, lịch sử nhảy trang, hoàn tác `Ctrl+Z`/`Ctrl+Y`, phóng to/thu nhỏ và chụm 2 ngón trên mobile. Tìm kiếm toàn văn **xuyên nhiều giáo trình** (`Ctrl+K`, có/không dấu tiếng Việt) trên cache tách riêng `pdf_search_cache.sqlite`. |
| **4. Flashcards, Che vùng ảnh, OSCE & Sổ tay** (`flashcards`, `resources`) | Thẻ *Basic* & *Cloze* (`{{c1::...}}`), tạo Cloze trực tiếp từ highlight PDF, thẻ **che vùng ảnh (`Image Occlusion`)** cắt từ trang PDF với lịch FSRS riêng cho từng vùng. Tách riêng **OSCE** và **Sổ tay** trên thanh điều hướng với `51` mục tích hợp (`7` `R1` + `12` `R2` + `32` `R3`; tổng `21` thẻ thuốc ISO 26825 và `12` máy tính học tập MDCalc), ghim học liệu (`resource_pin`) cùng trình sửa/luyện cá nhân. |
| **5. Cài đặt, Sao lưu & Đồng bộ** (`settings`, `sync`) | Tách rõ 3 nhóm thao tác **Drive**, **Gói ZIP** và **Sao lưu**; tự động sao lưu hằng ngày giữ `7` bản; xuất/khôi phục ZIP kèm xác nhận hai bước tránh ghi đè nhầm kho; đồng bộ 2 lớp (**Layer 1** `ash_sync_v1.zip` qua cáp/chia sẻ tệp, **Layer 2** Google Drive scope `drive.file` hỗ trợ truyền sách streaming tới `2 GiB`). |

---

## 3. Quy chuẩn Trải nghiệm Người dùng & Phi chức năng

- **Độ chính xác số liệu (`Truth-telling UI`):** Tách biệt độ chính xác *Tutor* (câu đã chấm) và điểm *Exam* (tính câu bỏ trống = `0`); luôn hiện phân số tường minh (`0/0` hiển thị `'—'`, không suy ra xu hướng từ 1 điểm dữ liệu).
- **Ngôn ngữ & Bộ gõ (`PO-20`, `Telex`/`VNI`):** UI tiếng Việt giữ nguyên thuật ngữ chuyên môn tiếng Anh; mọi phím tắt (`1–4`, `H`, `C`, `Enter`, `Alt+1..6`, `Ctrl+K`, `Ctrl+\`) phải bỏ qua khi `event.isComposing || event.keyCode === 229` hoặc khi đang focus phần tử nhập liệu.
- **Hệ thống Giao diện & Tiếp cận (`UI v2.1`):**
  - Giá trị màu, cỡ chữ và khoảng cách đang dùng: [danh mục token](./design/TOKENS.md), sinh từ mã nguồn.
  - Ba chế độ nền **Sáng (`Ivory`)**, **Tối lai (`Hybrid`)** và **Thuần tối (`Obsidian`)**; độ tương phản chữ đo kiểm tối thiểu `>= 4,5:1`; giữ vùng chạm mobile `>= 48×48 dp` và hỗ trợ cỡ chữ phóng đại đến `200%`.
  - Hỗ trợ cây tiếp cận (`UI Automation`, `TalkBack`) không crash và không làm rối focus; tự bật tắt cờ thanh trạng thái/điều hướng sáng tối trên Android (`LIGHT_STATUS_BARS`, `LIGHT_NAVIGATION_BARS`).
  - Điều hướng mobile ngoài phiên dùng `4` tab chính + nút **Thêm** để truy cập OSCE/Sổ tay và Cài đặt; trong phiên học tập trung ẩn thanh điều hướng dưới đáy.

---

## 4. Quản lý Yêu cầu, Lộ trình & Backlog

- Ghi đề xuất tính năng, lỗi, nợ kỹ thuật và yêu cầu rà soát y khoa vào [Issues của `anesthesia-study-hub`](https://github.com/nqquang1412/anesthesia-study-hub/issues) theo [các mẫu yêu cầu](../.github/ISSUE_TEMPLATE/). Đây là nơi duy nhất cập nhật tiến độ.
- [Phiếu quyết định](./team/PITCH_TEMPLATE.md) dùng để chốt ý tưởng và ngoại lệ. [Đội AI](./team/OPERATIONS.md) chỉ lập milestone và Issue thực thi tính năng sau khi xác minh phê duyệt hợp lệ.
- Mỗi thay đổi có một nhánh riêng từ `main` của `anesthesia-study-hub` và một [PR](https://github.com/nqquang1412/anesthesia-study-hub/pulls) liên kết với Issue tương ứng. [TODO.md](../TODO.md) là danh sách kiểm tra cho từng PR, không phải bảng tiến độ.
- Áp dụng [quy trình phát triển](../README.md#quy-trình-phát-triển) khi kiểm thử, đánh giá độc lập và xác định trường hợp cần chủ dự án chấp thuận trước.
- **Hồ sơ đặc tả gốc & lịch sử (giữ nguyên tại chỗ để tham chiếu):**
  - [Đặc tả gốc (`2026-12-09`)](./specs/2026-12-09-anesthesia-study-hub-rs-design.md)
  - [Lộ trình hậu-v1 & Chặng 1 (`2026-12-11`)](./specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md)
  - [Sau Wave 3: Bộ lọc, Mục tiêu & Luyện nháp (`2026-12-13`)](./specs/2026-12-13-post-wave-3-study-filters-goals-and-practice-design.md)
  - [Wave 4 Chặng 2: Cross-Book FTS5 (`2026-12-13`)](./specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md)
  - [Wave 4 Chặng 3: Flashcard Studio & Image Occlusion (`2026-12-13`)](./specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md)
  - [Wave 4 Chặng 4: OSCE & Sổ tay (`2026-12-13`)](./specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md)
  - [Hệ thống thiết kế & Lộ trình UI v2 (`2026-12-12`)](./design/2026-12-12-ui-v2-design-system-and-rollout-plan.md)
