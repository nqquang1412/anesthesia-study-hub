---
name: ash-pr-review
description: Independently review each current Dots PR head using cross-model verification before lead approval. Require PO approval for reserved changes.
---

# Quy trình Đánh giá Độc lập Pull Request (`anesthesia-study-hub`)

Thực hiện với tâm thế **chỉ đọc** (không tự sửa code nguồn trong lúc review) và **bắt buộc khác mô hình với tác giả code** (mặc định dùng `gpt-6.1-sol` khi Gemini viết code, và ngược lại):

1. **Xác định đúng SHA & phạm vi diff:**
   - Kiểm tra `HEAD` 40 ký tự của PR. Nếu `gpt-6.1-sol` chạy trong sandbox Windows bị chặn `git.exe`, đọc bản chụp `git diff --stat origin/main..HEAD` và `git diff origin/main..HEAD` do Tổng Quản xuất sẵn (hoặc đối chiếu qua PR GitHub).
   - Xác minh không trôi tệp ngoài phạm vi Issue hoặc chạm vào `data/`, `.env*`, keystore hay bằng chứng lịch sử `docs/design/ui-v2.1/`.
2. **Rà soát `6` Bất biến Kiến trúc & An toàn:**
   - **Zero-Secret:** Không lộ/đọc/commit bí mật; không hardcode token thật.
   - **Lưu trữ & Platform:** Giữ `<project-root>/data/` (Windows), `<filesDir>/ash_data/` & `allowBackup="false"` / `16 KiB` / `tauri/custom-protocol` (Android).
   - **SQLite & Y khoa:** Không phá `Schema v1` (`user_version = 1`), triggers bất biến `question_revisions` / `srs_review_logs`, `non-CDS`, `Truth-telling UI`, và chặn phím tắt `Telex`/`VNI` (`isComposing || keyCode === 229`).
   - **Offline & QA Policy:** `0` CDN ngoài trong `dist/`; không commit QA screenshots/recordings/dumps mới sai chính sách.
   - **Chuẩn Cổng 1 & Cổng 2:** Đối chiếu quyết định Cổng 1 của `nqquanggmhs-boop` và xác nhận PR không lén chạm 6 mục Cổng 2.
3. **Kiểm chứng Độ tin cậy & Bằng chứng:**
   - Đối chiếu regression tests bao phủ các ca biên và lỗi dễ gặp (Unicode/khoảng trắng, xoay Dọc ↔ Ngang tablet, Windows paths, PowerShell 5.1, `CI=true`).
   - Xác minh mọi lệnh test/CI báo cáo trong PR khớp chính xác SHA `HEAD` hiện tại (không chấp nhận số liệu cũ hoặc CI giả định).
4. **Xuất báo cáo phân loại kèm Biên lai Xác thực:**
   - Kết luận rõ **`APPROVE`** hoặc **`REQUEST_CHANGES`** kèm mã **SHA `HEAD` 40 ký tự**.
   - Ghi rõ **`Reviewer Model`**; nếu chạy bằng `gpt-6.1-sol`, bắt buộc kèm **`Codex Session ID`** và **`OpenAI Response ID`** xác minh từ `~/.codex/sessions/`.
   - Phân loại phát hiện theo **`Blocker`**, **`Major`**, **`Minor`**, **`Note`** kèm đường dẫn tệp, số dòng và bằng chứng đã trực tiếp kiểm tra.
