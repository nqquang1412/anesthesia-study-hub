## Liên kết Issue
Closes #<ISSUE_ID>

- Phiếu gốc và liên kết quyết định Cổng 1 hợp lệ (hoặc lý do không áp dụng):
- Milestone, khóa `ASH-<phiếu>-<thứ tự>` và các phụ thuộc:
- Tóm tắt môi trường kiểm chứng (tách riêng Local, Cloud CI, Giả lập và Thiết bị thật):

## Tóm tắt thay đổi
- <!-- Mô tả ngắn gọn mục đích PR và phạm vi các tệp thay đổi -->

## Bằng chứng kiểm chứng (Cục bộ / CI)
> **Lưu ý:** Chỉ ghi nhận các kiểm tra đã thực sự chạy và quan sát kết quả đạt sau chỉnh sửa cuối cùng; **không** báo cáo CI PASS giả định khi chưa có workflow chạy thật trên GitHub Actions. Nếu có QA artifacts nặng (ảnh chụp hàng loạt, `.wav`, JSON dump), lưu ở `/artifacts/` hoặc thư mục ngoài Git sau khi quét nhạy cảm thay vì commit vào repo.

- [ ] Kiểm thử / kiểm tra cục bộ đã chạy (nêu rõ lệnh và kết quả):
  - `...`
- [ ] GitHub Actions CI (chỉ đánh dấu khi workflow chạy thật và PASS; ghi rõ job `skipped` theo `paths-filter`):
  - `...`

## Checklist 6 Bất biến Kiến trúc & An toàn
- [ ] **`SQLite Schema v1` & `question_revisions`:** Giữ nguyên tương thích ngược (`user_version = 1`) và tính bất biến lịch sử câu hỏi *(hoặc N/A nếu không chạm dữ liệu/storage)*.
- [ ] **`non-CDS`:** Bảo toàn định hướng học tập y khoa, không biến ứng dụng thành công cụ hỗ trợ quyết định lâm sàng.
- [ ] **Bộ gõ tiếng Việt (`Telex`/`VNI`):** Chặn phím tắt khi `event.isComposing || event.keyCode === 229` hoặc đang nhập liệu *(hoặc N/A nếu không chạm UI/input)*.
- [ ] **`0` CDN / `100%` Offline:** Không thêm font/CDN/network dependency ngoài vào `dist/` hoặc luồng học tập lõi.
- [ ] **Zero-Secret & Ranh giới dữ liệu:** Không đọc/in/commit `.env.local`, `keystore.properties`, `*.jks`, token OAuth hay chạm dữ liệu thật trong `data/`.
- [ ] **Windows Portable & Android Parity:** Bảo toàn `<project-root>/data/`, `<filesDir>/ash_data/`, cấu hình an toàn Android (`allowBackup="false"`, `extractNativeLibs="false"`, `16 KiB`), và không đổi version tùy tiện.

## Duyệt thay đổi & Đánh giá Độc lập

- SHA của HEAD đã kiểm tra (40 ký tự):
- Cách hoàn tác:
- Thanh tra Độc lập (`ash-reviewer`, `read-only`) & Thông tin Xác thực:
  - `Reviewer Model`:
  - `Chế độ review` *(chéo họ mô hình trên Antigravity / subagent độc lập cùng họ)*:
  - `Conversation / Subagent ID` *(nếu có)*:
  - Kết luận (`APPROVE` / `REQUEST_CHANGES`) & liên kết nhận xét:
- Các kiểm tra chưa chạy và rủi ro còn lại:

Không tự review code mình viết. Khi HEAD thay đổi, kiểm tra và review lại. Chỉ ghi nhận phê duyệt trên đúng SHA hiện tại.

## Quyết định gộp trên `anesthesia-study-hub`
- **Thông thường:** Tổng Quản (AI, tài khoản `nqquang1412`, dấu `🤖`) được gộp sau khi có Cổng 1 hợp lệ, không chạm Cổng 2, CI xanh trên `HEAD`, và Biên bản Đánh giá Độc lập kết luận `APPROVE` đúng SHA cuối. PR chạm Cổng 2 hoặc phát hành chờ Chủ dự án chấp thuận/gộp.
- **[Trường hợp cần PO (`Cổng 2`)](https://github.com/nqquang1412/anesthesia-study-hub/blob/main/README.md#quy-trình-phát-triển):** ghi lý do và liên kết chấp thuận của `nqquang1412` trước khi thực hiện/gộp; nếu không áp dụng, ghi `N/A`.
  - <!-- Ghi rõ phạm vi và quyết định, không tự đánh dấu đã duyệt. -->
