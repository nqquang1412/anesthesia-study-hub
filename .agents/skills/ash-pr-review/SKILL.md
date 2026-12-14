---
name: ash-pr-review
description: Perform an independent, read-only code and security review of a Pull Request or branch diff against main in anesthesia-study-hub-rs. Use before moving a PR to PO Acceptance or after new commits are pushed to a PR.
---

# Quy trình Đánh giá Độc lập Pull Request (`anesthesia-study-hub-rs`)

Thực hiện với tâm thế chỉ đọc (không tự sửa code nguồn trong lúc review):

1. **Xác định phạm vi diff:**
   - Chạy `git status -sb` và `git diff --stat main..HEAD` để kiểm tra không trôi tệp ngoài phạm vi Issue hoặc chạm vào `data/`, `.env*`, keystore hay bằng chứng lịch sử `docs/design/ui-v2.1/`.
2. **Rà soát `6` Bất biến Kiến trúc & An toàn:**
   - **Zero-Secret:** Không lộ/đọc/commit bí mật; nếu có script/test mới, không hardcode token thật.
   - **Lưu trữ & Platform:** Giữ `<project-root>/data/` (Windows), `<filesDir>/ash_data/` & `allowBackup="false"` / `16 KiB` / `tauri/custom-protocol` (Android).
   - **SQLite & Y khoa:** Không phá `Schema v1` (`user_version = 1`), triggers bất biến `question_revisions` / `srs_review_logs`, `non-CDS`, `Truth-telling UI`, và chặn phím tắt `Telex`/`VNI` (`isComposing || keyCode === 229`).
   - **Offline & QA Policy:** `0` CDN ngoài trong `dist/`; không commit QA screenshots/recordings/dumps mới sai chính sách.
3. **Kiểm chứng Độ tin cậy & Bằng chứng:**
   - Đối chiếu regression tests bao phủ các ca biên và lỗi dễ gặp (Unicode/khoảng trắng, Windows paths, PowerShell 5.1, `CI=true`).
   - Xác minh mọi lệnh test/CI báo cáo trong PR khớp chính xác commit `HEAD` hiện tại (không chấp nhận số liệu cũ hoặc CI giả định).
4. **Xuất báo cáo phân loại:**
   - Kết luận rõ **`APPROVE`** hoặc **`REQUEST_CHANGES`**.
   - Phân loại phát hiện theo **`Blocker`**, **`Major`**, **`Minor`**, **`Note`** kèm đường dẫn tệp, số dòng và bằng chứng đã trực tiếp kiểm tra.
