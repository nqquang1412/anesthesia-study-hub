---
name: ash-feature-delivery
description: Guide end-to-end delivery of a feature, bugfix, or engineering task in anesthesia-study-hub-rs following the Issue -> Feature Branch -> Local Checks -> PR -> CI -> Independent Review -> PO Acceptance workflow. Use when starting a planned task from GitHub Issues.
---

# Quy trình Giao nhận Tính năng & Sửa lỗi (`Issue → PR → PO Acceptance`)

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
5. **Dừng tại `PO Acceptance`:**
   - Chỉ khi CI đạt, đã có đánh giá độc lập và người phụ trách đã duyệt đúng SHA cuối mới chuyển PR sang `PO Acceptance` kèm đường dẫn PR, `HEAD` SHA, kết quả CI thật và các giới hạn còn tồn tại. **Không** tự merge PR vào `main`.
