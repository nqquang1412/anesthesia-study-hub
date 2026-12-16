---
name: ash-feature-delivery
description: Deliver a change in anesthesia-study-hub-rs-dots using an Issue, branch, PR, green CI, independent review and lead approval. Obtain PO approval for reserved changes.
---

# Quy trình giao nhận thay đổi tại Dots

Đối với tính năng, xác minh liên kết quyết định và phiên bản theo [hiến chương](../../../docs/team/TEAM_CHARTER.md). Chỉ nhận Issue thực thi do Lead phân công. Kiểm tra lại trước khi sửa và khi đề nghị gộp. Dừng phần việc bị thu hồi hoặc cần duyệt thêm.

1. **Khởi đầu từ Issue & đồng bộ `main`:**
   - Kiểm tra URL đọc/ghi của `origin` và đích GitHub trùng `nqquanggmhs-boop/anesthesia-study-hub-rs-dots` trước khi đồng bộ. Nếu khác, dừng. Xác nhận Issue thật tại kho này.
   - Đồng bộ `main` (`git checkout main; git fetch origin --prune; git merge --ff-only origin/main`) rồi tách nhánh (`feat/<id>-*`, `fix/<id>-*`, `chore/<id>-*`).
2. **Triển khai theo phạm vi Issue:**
   - Tuân thủ nghiêm `6` bất biến trong [`AGENTS.md`](../../../AGENTS.md): Zero-Secret, ranh giới `data/` & Android, `SQLite Schema v1`, `non-CDS` & `0` CDN, an toàn `Telex`/`VNI`, và chính sách QA artifacts (`/artifacts/`).
   - Không sửa ngoài phạm vi, không tăng version `0.2.1`/`0.1.0` hay refactor tùy tiện.
3. **Kiểm chứng cục bộ sau chỉnh sửa cuối cùng:**
   - Chạy kiểm tra tương ứng miền thay đổi (`npx tsc --noEmit`, `npm test -- --run`, `npm run build` + `Assert-DistOfflineOnly`, `cargo test --workspace --locked`, `cargo clippy --workspace --locked --all-targets -- -D warnings`, `node scripts/check-tracked-secrets.mjs`, `gitleaks git --redact --no-banner`).
4. **Mở Pull Request & Chạy CI:**
   - Commit (qua `.githooks/pre-commit`) và push nhánh (qua `.githooks/pre-push`).
   - Tạo PR liên kết `Closes #<ISSUE_ID>` theo [PULL_REQUEST_TEMPLATE.md](../../../.github/PULL_REQUEST_TEMPLATE.md). Ghi trạng thái kiểm thử trên PR.
   - Theo dõi GitHub Actions (`gh run watch --exit-status`) và kích hoạt review độc lập (`ash-pr-review`) trên commit `HEAD` mới nhất.
5. **Duyệt và gộp trên Dots:**
   - Sau khi CI đạt và đã có đánh giá độc lập, trưởng nhóm ghi kết luận theo SHA cuối và được gộp thay đổi thông thường. Không tự duyệt. Nếu HEAD đổi, kiểm tra và duyệt lại. [Trường hợp cần PO](../../../README.md#quy-trình-dots) phải có chấp thuận trước. Không tự đồng bộ hoặc ghi vào kho gốc.
