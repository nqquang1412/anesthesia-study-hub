---
name: ash-feature-delivery
description: Deliver a change in anesthesia-study-hub using an Issue, branch, PR, green CI, independent review via native Antigravity agents/models, and lead approval. Obtain PO approval for reserved changes.
---

# Quy trình giao nhận thay đổi tại `anesthesia-study-hub` (`ash-feature-delivery`)

Đối với tính năng mới, xác minh liên kết quyết định Cổng 1 (`nqquang1412`) và phiên bản theo [hiến chương](../../../docs/team/TEAM_CHARTER.md). Chỉ nhận Issue thực thi (`ASH-<phiếu>-<thứ tự>`) do Tổng Quản (`ash-team-lead`) phân công. Kiểm tra lại trước khi sửa và trước khi gộp. Dừng phần việc bị thu hồi hoặc chạm Cổng 2.

1. **Khởi đầu từ Issue & đồng bộ `main`:**
   - Kiểm tra URL đọc/ghi của `origin` và đích GitHub trùng `nqquang1412/anesthesia-study-hub` trước khi đồng bộ. Nếu khác, dừng. Xác nhận Issue thật tại kho này.
   - Đồng bộ `main` (`git checkout main; git fetch origin --prune; git merge --ff-only origin/main`) rồi tách nhánh (`feat/<id>-*`, `fix/<id>-*`, `chore/<id>-*`, `docs/<id>-*`). Khi cần tách `git worktree`, **bắt buộc** đặt trong `..\_ash-worktrees\wt-<id>-<slug>` (tối đa `2` worktree song song; với lệnh Rust trên worktree thường, đặt `$env:CARGO_TARGET_DIR = '<repo-chính>\target'` để tránh nhân bản `target/`).
2. **Triển khai theo phạm vi Issue:**
   - Tuân thủ nghiêm `6` bất biến trong [`AGENTS.md`](../../../AGENTS.md): Zero-Secret, ranh giới `data/` & Android, `SQLite Schema v1`, `non-CDS` & `0` CDN, an toàn `Telex`/`VNI`, và chính sách QA artifacts (`/artifacts/`).
   - Không sửa ngoài phạm vi, không tăng version `0.2.1`/`0.1.0` hay refactor tùy tiện.
3. **Kiểm chứng cục bộ sau chỉnh sửa cuối cùng (PowerShell 5.1):**
   - Chạy kiểm tra tương ứng miền thay đổi (`npx tsc --noEmit`, `npm test -- --run` giữ nguyên biến `CI`, `npm run build` + `Assert-DistOfflineOnly`, `cargo test --workspace --locked`, `cargo clippy --workspace --locked --all-targets -- -D warnings`, `node scripts/check-tracked-secrets.mjs`, `gitleaks git --redact --no-banner`).
4. **Mở Pull Request, Chạy CI & Đánh giá Độc lập:**
   - Commit và push nhánh riêng lên `origin` (không `--force`, không `--no-verify`).
   - Tạo PR liên kết `Closes #<ISSUE_ID>` theo [PULL_REQUEST_TEMPLATE.md](../../../.github/PULL_REQUEST_TEMPLATE.md). Ghi rõ kết quả kiểm thử cục bộ, tách riêng CI / giả lập / thiết bị thật.
   - Theo dõi GitHub Actions CI (`gh pr checks <PR> --watch`) và kích hoạt [`ash-pr-review`](../ash-pr-review/SKILL.md) qua `ash-reviewer` ở chế độ chỉ đọc trên đúng SHA `HEAD` mới nhất (ưu tiên khác họ mô hình trên Antigravity hoặc ghi rõ chế độ subagent độc lập).
5. **Duyệt và gộp trên `anesthesia-study-hub`:**
   - Sau khi CI xanh và có Biên bản Đánh giá Độc lập `APPROVE` ghi rõ `Reviewer Model` cùng `Chế độ review` khớp đúng SHA cuối, Tổng Quản (AI, tài khoản `nqquang1412`, dấu `🤖`) chốt duyệt và gộp thay đổi thông thường vào `main`.
   - Nếu chạm Cổng 2 hoặc thiếu chấp thuận từ Chủ dự án (`nqquang1412`), dừng chờ phê duyệt trước khi thực hiện/gộp. Không tự đồng bộ hay ghi vào kho gốc.
6. **Dọn dẹp Worktree & Nhánh sau khi Gộp (Bắt buộc):**
   - Ngay khi PR đã gộp (hoặc hủy nhánh), gỡ worktree tạm (`git worktree remove <path>`), xóa nhánh cục bộ đã gộp bằng `git branch -d <branch>` (không dùng `-D`) và chạy `git worktree prune`; không để sót thư mục `qa-work` hay worktree cũ.
