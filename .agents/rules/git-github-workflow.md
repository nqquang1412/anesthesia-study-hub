---
trigger: model_decision
description: Apply when creating GitHub Issues, feature branches, commits, Pull Requests, code reviews, release tags, or handling QA artifacts in anesthesia-study-hub-rs.
---

# Quy chuẩn Quản trị Git, GitHub & QA Artifacts (`anesthesia-study-hub-rs`)

1. **Phạm vi Dots:** Chỉ dùng `nqquanggmhs-boop/anesthesia-study-hub-rs-dots`; xác thực đích của remote và PR. [Issues](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues) ghi trạng thái; [TODO.md](../../TODO.md) chỉ là danh sách nghiệm thu, không thay thế Issue. Không tự gán trước số Issue hoặc PR.
2. **Nhánh, Commit & PR:** Mọi thay đổi thực hiện từ **Issue thực tế → nhánh tính năng từ `main`** (`feat/<id>-*`, `fix/<id>-*`, `chore/<id>-*`, `docs/<id>-*`) → mở PR điền đủ [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) (`Closes #<ID>`). Sau CI đạt, đánh giá độc lập và người phụ trách duyệt SHA cuối, chuyển PR sang **`PO Acceptance`** và **dừng** chờ PO phê duyệt trước khi merge.
3. **Bảo vệ Lịch sử & Nhánh `main`:** Không commit/push trực tiếp vào `main`, không dùng `git push --force`, `git reset --hard`, `git gc --prune=now`, hoặc vượt qua hooks bằng `--no-verify`. Không tự tăng version ứng dụng/crates (`0.2.1` / `0.1.0`) hay tạo tag/Release khi chưa có phê duyệt rõ ràng của PO.
4. **Trung thực về Kiểm chứng & Hooks:** Chỉ báo cáo kiểm thử/CI PASS khi đã chạy thực tế trên commit `HEAD` mới nhất và quan sát đủ đầu ra. Phân biệt chi phí compute ước tính của GitHub Actions với billing thực tế, và không xem local Git hooks hay workspace hooks (`fail-open`) là tương đương server-side Branch Protection.
5. **Chính sách QA Artifacts:** Giữ nguyên toàn bộ bằng chứng lịch sử trong `docs/design/ui-v2.1/`. Mọi QA artifacts mới (`.png`, `.wav`, `.mp4`, JSON/log dump lớn) đặt ở `/artifacts/` (đã gitignored) hoặc thư mục lưu trữ ngoài Git; luôn chạy `gitleaks` và rà thủ công `PHI`/`PII`/bản quyền trước khi lưu trữ hoặc chia sẻ, và không đính kèm QA artifacts thô lên GitHub Releases.
