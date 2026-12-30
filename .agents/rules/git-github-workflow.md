---
trigger: model_decision
description: Apply when creating GitHub Issues, feature branches, commits, Pull Requests, code reviews, release tags, or handling QA artifacts in anesthesia-study-hub.
---

# Quy chuẩn Quản trị Git, GitHub & QA Artifacts (`anesthesia-study-hub`)

Với ý tưởng tính năng mới và thay đổi nhạy cảm Cổng 2, áp dụng [hiến chương đội 8 chuyên viên](../../docs/team/TEAM_CHARTER.md) và [sổ tay điều phối](../../docs/team/OPERATIONS.md). Phiếu `[Chờ duyệt]` chưa phải lệnh triển khai.

1. **Phạm vi Dots & Quy ước Danh tính:** Chỉ dùng `nqquang1412/anesthesia-study-hub`; xác thực đích của remote và PR. Tài khoản **`nqquang1412`** là Chủ dự án (duy nhất giữ quyền Cổng 1 & Cổng 2 qua Chat hoặc bình luận **không** có dấu `🤖`) đồng thời là tài khoản thao tác GitHub duy nhất của Đội AI (mọi Issue/PR/bình luận AI mở đầu bằng `🤖 AI soạn`, không đăng lệnh quyết định hay bấm Approve). [Issues](https://github.com/nqquang1412/anesthesia-study-hub/issues) ghi trạng thái; [TODO.md](../../TODO.md) chỉ là danh sách nghiệm thu, không thay thế Issue. Không tự gán trước số Issue hoặc PR.
2. **Nhánh, Commit & PR:** Issue thật → nhánh từ `main` của Dots (`feat/<id>-*`, `fix/<id>-*`, `chore/<id>-*`, `docs/<id>-*`) → [PR](../../.github/PULL_REQUEST_TEMPLATE.md) (`Closes #<ID>`). Với thay đổi thông thường đã có CI xanh và Biên bản Review Độc lập chéo mô hình (`APPROVE` kèm SHA + biên lai xác thực), Tổng Quản duyệt SHA cuối và gộp vào `main`. Không tự review phần mình viết; HEAD thay đổi phải kiểm tra và review lại. [Trường hợp cần PO](../../README.md#quy-trình-dots) phải có chấp thuận của `nqquang1412` trước. Không tự đồng bộ hoặc ghi vào kho gốc.
3. **Bảo vệ Lịch sử & Nhánh `main`:** Không commit/push trực tiếp vào `main`, không dùng `git push --force`, `git reset --hard`, `git gc --prune=now`, hoặc vượt qua hooks bằng `--no-verify`. Không tự tăng version ứng dụng/crates (`0.2.1` / `0.1.0`) hay tạo tag/Release khi chưa có phê duyệt rõ ràng của PO.
4. **Trung thực về Kiểm chứng & Hooks:** Chỉ báo cáo kiểm thử/CI PASS khi đã chạy thực tế trên commit `HEAD` mới nhất và quan sát đủ đầu ra. Phân biệt chi phí compute ước tính của GitHub Actions với billing thực tế, và không xem local Git hooks hay workspace hooks (`fail-open`) là tương đương server-side Branch Protection.
5. **Chính sách QA Artifacts:** Giữ nguyên toàn bộ bằng chứng lịch sử trong `docs/design/ui-v2.1/`. Mọi QA artifacts mới (`.png`, `.wav`, `.mp4`, JSON/log dump lớn) đặt ở `/artifacts/` (đã gitignored) hoặc thư mục lưu trữ ngoài Git; luôn chạy `gitleaks` và rà thủ công `PHI`/`PII`/bản quyền trước khi lưu trữ hoặc chia sẻ, và không đính kèm QA artifacts thô lên GitHub Releases.
