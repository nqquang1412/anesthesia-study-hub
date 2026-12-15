## Liên kết Issue
Closes #<ISSUE_ID>

## Tóm tắt thay đổi
- <!-- Mô tả ngắn gọn mục đích PR và phạm vi các tệp thay đổi -->

## Bằng chứng kiểm chứng (Cục bộ / CI)
> **Lưu ý:** Chỉ ghi nhận các kiểm tra đã thực sự chạy và quan sát kết quả đạt sau chỉnh sửa cuối cùng; **không** báo cáo CI PASS giả định khi chưa có workflow chạy thật trên GitHub Actions. Nếu có QA artifacts nặng (ảnh chụp hàng loạt, `.wav`, JSON dump), lưu ở thư mục ngoài Git sau khi quét nhạy cảm thay vì commit vào repo.

- [ ] Kiểm thử / kiểm tra cục bộ đã chạy (nêu rõ lệnh và kết quả):
  - `...`
- [ ] GitHub Actions CI (chỉ đánh dấu khi workflow chạy thật và PASS; đánh dấu `N/A` nếu PR chỉ sửa quy trình trước khi thiết lập CI):
  - `...`

## Checklist 6 Bất biến Kiến trúc & An toàn
- [ ] **`SQLite Schema v1` & `question_revisions`:** Giữ nguyên tương thích ngược (`user_version = 1`) và tính bất biến lịch sử câu hỏi *(hoặc N/A nếu không chạm dữ liệu/storage)*.
- [ ] **`non-CDS`:** Bảo toàn định hướng học tập y khoa, không biến ứng dụng thành công cụ hỗ trợ quyết định lâm sàng.
- [ ] **Bộ gõ tiếng Việt (`Telex`/`VNI`):** Chặn phím tắt khi `event.isComposing || event.keyCode === 229` hoặc đang nhập liệu *(hoặc N/A nếu không chạm UI/input)*.
- [ ] **`0` CDN / `100%` Offline:** Không thêm font/CDN/network dependency ngoài vào `dist/` hoặc luồng học tập lõi.
- [ ] **Zero-Secret & Ranh giới dữ liệu:** Không đọc/in/commit `.env.local`, `keystore.properties`, `*.jks`, token OAuth hay chạm dữ liệu thật trong `data/`.
- [ ] **Windows Portable & Android Parity:** Bảo toàn `<project-root>/data/`, `<filesDir>/ash_data/`, cấu hình an toàn Android (`allowBackup="false"`, `extractNativeLibs="false"`, `16 KiB`), và không đổi version tùy tiện.

## Duyệt thay đổi

- SHA của HEAD đã kiểm tra:
- Cách hoàn tác:
- Kết quả đánh giá độc lập và liên kết nhận xét của người phụ trách:
- Các kiểm tra chưa chạy và rủi ro còn lại:

Không tự duyệt. Khi HEAD thay đổi, kiểm tra và duyệt lại. Chỉ ghi nhận GitHub đã phê duyệt nếu có review tương ứng trên chính PR này.

## Ghi chú PO Acceptance
- **Chỉ chuyển sang khi kiểm tra và duyệt đã đạt:** `PO Acceptance` (người thực hiện **không** tự merge vào `main` và **không** tự chuyển Issue sang `Done` trước khi PO phê duyệt).
- **Điểm cần PO lưu ý / nghiệm thu:**
  - <!-- Nêu rõ giới hạn, rủi ro còn tồn tại hoặc bước PO cần thực hiện sau merge (nếu có) -->
