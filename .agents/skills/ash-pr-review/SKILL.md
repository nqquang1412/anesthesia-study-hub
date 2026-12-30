---
name: ash-pr-review
description: Independently review each current anesthesia-study-hub PR head in read-only mode using native Antigravity models/subagents before lead approval. Require PO approval for reserved changes.
---

# Quy trình Đánh giá Độc lập Pull Request (`anesthesia-study-hub`)

Thực hiện với tâm thế **chỉ đọc** (không tự sửa code nguồn trong lúc review), ưu tiên **khác họ mô hình với tác giả code** qua bộ chọn mô hình mặc định của Antigravity (ví dụ `Claude Sonnet 5.5` ↔ `Gemini 4`) hoặc dùng subagent độc lập ngữ cảnh sạch tích hợp sẵn của Antigravity:

1. **Xác định đúng SHA, phạm vi diff & bán kính ảnh hưởng (`Graphify`):**
   - Kiểm tra trực tiếp `HEAD` 40 ký tự của PR, đối chiếu `git diff --stat origin/main..HEAD`, `git diff origin/main..HEAD` (**cấm dùng `rtk` nén `git diff`** để không bỏ sót dòng thay đổi nào) và nội dung PR trên GitHub.
   - Dùng các công cụ chỉ đọc của `Graphify` (`get_node`, `get_neighbors`, `affected`, `shortest_path`) để kiểm tra các hàm gọi/bảng SQLite/lệnh IPC ngoài diff có bị phá vỡ hợp đồng không.
   - Xác minh không trôi tệp ngoài phạm vi Issue hoặc chạm vào `data/`, `.env*`, keystore hay bằng chứng lịch sử `docs/design/ui-v2.1/`.
2. **Rà soát `6` Bất biến Kiến trúc & An toàn:**
   - **Zero-Secret:** Không lộ/đọc/commit bí mật; không hardcode token thật.
   - **Lưu trữ & Platform:** Giữ `<project-root>/data/` (Windows), `<filesDir>/ash_data/` & `allowBackup="false"` / `16 KiB` / `tauri/custom-protocol` (Android).
   - **SQLite & Y khoa:** Không phá `Schema v1` (`user_version = 1`), triggers bất biến `question_revisions` / `srs_review_logs`, `non-CDS`, `Truth-telling UI`, và chặn phím tắt `Telex`/`VNI` (`isComposing || keyCode === 229`).
   - **Offline & QA Policy:** `0` CDN ngoài trong `dist/`; không commit QA screenshots/recordings/dumps mới sai chính sách.
   - **Chuẩn Cổng 1 & Cổng 2:** Đối chiếu quyết định Cổng 1 của `nqquang1412` và xác nhận PR không lén chạm 6 mục Cổng 2.
3. **Kiểm chứng Độ tin cậy & Bằng chứng:**
   - Đối chiếu regression tests bao phủ các ca biên và lỗi dễ gặp (Unicode/khoảng trắng, xoay Dọc ↔ Ngang tablet, Windows paths, PowerShell 5.1, `CI=true`).
   - Xác minh mọi lệnh test/CI báo cáo trong PR khớp chính xác SHA `HEAD` hiện tại (không chấp nhận số liệu cũ hoặc CI giả định).
4. **Xuất báo cáo phân loại, `PR Delta Walkthrough` & Thông tin Xác thực Trung thực:**
   - Kết luận rõ **`APPROVE`** hoặc **`REQUEST_CHANGES`** kèm mã **SHA `HEAD` 40 ký tự**.
   - Với PR chạm `crates/`, `src-tauri/`, hợp đồng Tauri IPC, `SQLite Schema v1` hoặc Cổng 2: áp dụng [`ash-archify`](../ash-archify/SKILL.md) đính kèm sơ đồ Mermaid và bảng **PR Delta Walkthrough** có dẫn chứng `file:line`.
   - Ghi rõ **`Reviewer Model`**, **`Chế độ review`** (`chéo họ mô hình trên Antigravity / Codex` hoặc `subagent độc lập cùng họ mô hình`) và **`Conversation / Subagent ID`** *(nếu có)*.
   - Phân loại phát hiện theo **`Blocker`**, **`Major`**, **`Minor`**, **`Note`** kèm đường dẫn tệp, số dòng và bằng chứng đã trực tiếp kiểm tra.
