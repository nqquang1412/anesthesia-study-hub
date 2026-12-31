# AGENTS.md — Điểm vào Chính cho AI Agent & Kỹ sư

> **Khởi đầu phiên:** Hook `SessionStart` trong [`.agents/hooks.json`](./.agents/hooks.json) tự tóm tắt nhánh Git, Issue đang mở và tài liệu cần đọc; luôn đối chiếu [`docs/HANDOFF.md`](./docs/HANDOFF.md) và [`docs/RUNBOOK.md`](./docs/RUNBOOK.md) trước khi hành động.

## 1. Tổng quan & Quy ước Ngôn ngữ
- **Anesthesia Study Hub RS** (`app.anesthesiastudyhub.rs`): ứng dụng học tập y khoa chuyên ngành Gây mê Hồi sức chạy **100% ngoại tuyến** trên **Windows x64 Portable** và **Android** (`Tauri v2` + `5` Rust crates `ash-storage`, `ash-core`, `ash-sync`, `ash-android-bridge`, `src-tauri` + React 19 / TypeScript / Tailwind v4).
- **Ngôn ngữ (`PO-20`):** Trao đổi, tài liệu và UI dùng **tiếng Việt**; giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh (`FSRS-5`, `PDFium`, `SAF`, `OAuth`, `non-CDS`, `Telex`/`VNI`).

## 2. Quy trình Đầu Phiên & Quản trị GitHub
- **Phạm vi kho chính thức:** Chỉ thao tác với `nqquang1412/anesthesia-study-hub`. Đối chiếu cả URL đọc và ghi của remote trước khi đồng bộ. Nếu không khớp, dừng. [Issues](https://github.com/nqquang1412/anesthesia-study-hub/issues) ghi trạng thái; [TODO.md](./TODO.md) là danh sách nghiệm thu dùng lại. Mọi tham chiếu Project, Milestone và Release kế thừa chỉ có giá trị lịch sử.
- **Điều phối Đội ngũ AI:** Đọc [hiến chương](./docs/team/TEAM_CHARTER.md) và [sổ tay điều phối](./docs/team/OPERATIONS.md). Phân biệt phiếu quyết định với Issue thực thi. Chỉ nhận tính năng có quyết định Cổng 1 hợp lệ. Thiếu bằng chứng thì dừng phần liên quan.
- **Luồng thay đổi:** Issue thật → nhánh riêng từ `main` của `anesthesia-study-hub` → [PR](./.github/PULL_REQUEST_TEMPLATE.md) (`Closes #<ID>`) → CI đạt và đánh giá độc lập → trưởng nhóm duyệt SHA cuối và có thể gộp thay đổi thông thường. Không tự duyệt. Nếu HEAD đổi phải kiểm tra và duyệt lại. [Trường hợp cần PO](./README.md#quy-trình-phát-triển) phải có chấp thuận trước. Không tự đồng bộ hoặc ghi vào kho gốc.

## 3. 6 Bất biến Kiến trúc & An toàn Bắt buộc
1. **Zero-Secret Exposure:** Tuyệt đối **không** đọc, in ra log hay commit `.env.local`, `src-tauri/gen/android/keystore.properties`, `*.jks`, `*.keystore`, `data/secrets/*`, hoặc token OAuth; Android `libash_app.so` luôn ép rỗng Desktop Client Secret.
2. **Ranh giới dữ liệu & Thiết bị thật:** Windows chỉ lưu tại `<project-root>/data/` (qua `ash-project-root.txt` UTF-8 không BOM cạnh `ash-app.exe`, cấm `%LOCALAPPDATA%`); Android lưu tại `<filesDir>/ash_data/` (`allowBackup="false"`, `extractNativeLibs="false"`, căn chỉnh ELF `16 KiB`, `0` quyền cấm). Không xóa `data/`, `dist-portable/`, và không chạy `adb uninstall` / `adb shell pm clear` nếu PO chưa phê duyệt.
3. **Ổn định dữ liệu:** Giữ nguyên tương thích ngược `SQLite Schema v1` (`user_version = 1`), triggers bất biến `question_revisions` / `srs_review_logs`, và định dạng đồng bộ.
4. **An toàn y khoa & Offline 100%:** Bảo toàn `non-CDS`, `Zero-PHI`, *Truth-telling UI* và `0` CDN/font ngoài trong `dist/`.
5. **Bộ gõ tiếng Việt (`Telex`/`VNI`):** Bỏ qua mọi phím tắt khi `event.isComposing || event.keyCode === 229` hoặc đang focus phần tử nhập liệu.
6. **Chính sách QA Artifacts & Kỷ luật Thư mục (`3` vùng duy nhất):** Giữ nguyên bằng chứng lịch sử [`docs/design/ui-v2.1/`](./docs/design/ui-v2.1/codex/EXECUTIVE-SUMMARY.md) và [`docs/design/ui-v2.1/codex/`](./docs/design/ui-v2.1/codex/DESIGN-DECISIONS.md). Cấm tạo thư mục thử nghiệm/QA ở gốc ổ đĩa (`D:\ASH-*`) hoặc ngang hàng `D:\Dev\ash-wt-*`; mọi `git worktree` (tối đa `2` song song) và sandbox ngoài kho chỉ đặt trong `..\_ash-worktrees\` (tái sử dụng `CARGO_TARGET_DIR` của kho chính với worktree thường và **bắt buộc gỡ ngay sau khi gộp PR**); QA artifacts mới đặt trong `/artifacts/` (gitignored, có TTL) hoặc `..\ash-local-archives\` sau khi quét `gitleaks` và rà thủ công `PHI`/`PII`/bản quyền.

## 4. Lệnh Kiểm chứng Nhanh (Windows PowerShell 5.1)
*(Shell là Windows PowerShell 5.1 — dùng `;` và kiểm `$LASTEXITCODE`, **không** dùng `&&` hoặc `||`.)*

```powershell
cargo test --workspace --locked; if ($LASTEXITCODE -ne 0) { throw "cargo test failed" }
cargo clippy --workspace --locked --all-targets -- -D warnings; if ($LASTEXITCODE -ne 0) { throw "clippy failed" }
npx tsc --noEmit; if ($LASTEXITCODE -ne 0) { throw "tsc failed" }
npm test -- --run; if ($LASTEXITCODE -ne 0) { throw "vitest failed" }
npm run build; if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
. .\scripts\assert-dist-offline.ps1; Assert-DistOfflineOnly -DistDir .\dist
node scripts/check-tracked-secrets.mjs; if ($LASTEXITCODE -ne 0) { throw "tracked secrets guard failed" }
gitleaks git --redact --no-banner; if ($LASTEXITCODE -ne 0) { throw "gitleaks failed" }
```
- `npm test -- --run` chạy qua [`scripts/run-vitest.mjs`](./scripts/run-vitest.mjs) chuẩn hóa chữ hoa/thường `cwd` trên Windows và giữ nguyên biến `CI` *(không xóa `CI`)*.
- Build Android (`--features tauri/custom-protocol`), Windows Portable (`.\scripts\package-windows-portable.ps1 -Build`), cổng phát hành `verify-slice4-release.ps1`, Local Git Hooks (`manage-git-hooks.ps1`) và kiểm tra vệ sinh thư mục (`manage-workspace-hygiene.ps1`) xem [`docs/RUNBOOK.md`](./docs/RUNBOOK.md).

## 5. Bản đồ Tài liệu Sống (`8` tệp) & Tùy biến `.agents/`
| Tài liệu / Cấu hình | Vai trò chính |
| :--- | :--- |
| [`README.md`](./README.md) · [`CHANGELOG.md`](./CHANGELOG.md) | Tổng quan repo, stack, khởi động nhanh và thay đổi từ `v0.1.0` đến `v0.7.0` (đang chuẩn bị) |
| [`docs/HANDOFF.md`](./docs/HANDOFF.md) · [`docs/RUNBOOK.md`](./docs/RUNBOOK.md) | Bàn giao ngắn đầu phiên (`< 80` dòng), lệnh build/test/release, hooks & bẫy kỹ thuật |
| [`docs/PRODUCT.md`](./docs/PRODUCT.md) · [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Đặc tả sản phẩm sống (`non-CDS`, 4 trụ cột) và kiến trúc `5` crates / `154` IPC / `Schema v1` |
| [`docs/DECISIONS.md`](./docs/DECISIONS.md) · [`AGENTS.md`](./AGENTS.md) | Sổ quyết định PO & kỹ thuật (`1B..7B`) và điểm vào chuẩn hóa cho AI Agent *(tệp này)* |

- **Rules (`.agents/rules/`, `model_decision`):** [`medical-ui-vietnamese.md`](./.agents/rules/medical-ui-vietnamese.md) · [`rust-tauri-android.md`](./.agents/rules/rust-tauri-android.md) · [`git-github-workflow.md`](./.agents/rules/git-github-workflow.md).
- **Skills (`.agents/skills/`, on-demand):** `ash-team-lead` · `ash-campaign` · `ash-feature-delivery` · `ash-pr-review` · `ash-archify` · `ash-release-verify` · `ash-release-cut`.
- **Chuyên viên (`.agents/agents/`):** `ash-po` · `ash-ui-ux` · `ash-rust-engineer` · `ash-frontend-engineer` · `ash-auditor` · `ash-qa-ci` · `ash-reviewer`.
- **Lifecycle Hooks:** [`.agents/hooks.json`](./.agents/hooks.json) → [`scripts/agent-hooks.mjs`](./scripts/agent-hooks.mjs) (`SessionStart` + `PreToolUse` bảo vệ bí mật, `main` và cổng phê duyệt PO; bổ trợ cho `.githooks/` và CI).
- **Khám phá & Điều phối Đội ngũ (`docs/team/`):** [`USER_CONTEXT.md`](./docs/team/USER_CONTEXT.md) · [`TEAM_CHARTER.md`](./docs/team/TEAM_CHARTER.md) · [`OPERATIONS.md`](./docs/team/OPERATIONS.md) · [`PITCH_TEMPLATE.md`](./docs/team/PITCH_TEMPLATE.md) *(không thuộc 8 tệp sống lõi)*.
