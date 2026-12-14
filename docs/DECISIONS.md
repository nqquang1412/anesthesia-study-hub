# Sổ Quyết định Product Owner & Kiến trúc (`DECISIONS.md`)

Tài liệu hợp nhất các quyết định chiến lược đã được **Product Owner (PO)** và đội kỹ thuật phê duyệt xuyên suốt từ `v0.1.0` đến kế hoạch tái tổ chức dự án (Revision 2).

---

## 1. Quyết định Sản phẩm & Nội dung Y khoa (`v0.1.0` → `v0.2.1`)

| Mã / Chủ đề | Quyết định đã chốt | Lý do & Ràng buộc giữ nguyên | Nguồn |
| :--- | :--- | :--- | :--- |
| **`PO-20` Ngôn ngữ** | Tài liệu, trao đổi và UI dùng **tiếng Việt**; giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh (`FSRS-5`, `SAF`, `PDFium`, `OAuth`, `non-CDS`, `Telex`/`VNI`). | Bảo đảm tính chính xác chuyên ngành Gây mê Hồi sức và nhất quán kỹ thuật. | [Spec gốc](./specs/2026-12-09-anesthesia-study-hub-rs-design.md) |
| **`non-CDS` & `Zero-PHI`** | Ứng dụng chỉ phục vụ học tập y khoa cá nhân (`non-CDS`), không thay thế phác đồ lâm sàng và không lưu hồ sơ bệnh nhân thực tế. | Bắt buộc hiển thị ngữ cảnh học tập trên mọi lưu đồ OSCE, công thức Sổ tay và tài liệu phân phối. | [PRODUCT.md](./PRODUCT.md) |
| **`PO-08` Mastery 4 trạng thái** | Định nghĩa *Thành thạo* là **2 lần đúng gần nhất liên tiếp trên revision hiện hành**, tách khỏi *Đang học*, *Cần ôn lại*, *Chưa học*. | Ngăn sai lệch mức độ nắm vững khi ngân hàng câu hỏi cập nhật revision mới. | [Spec 2026-12-09 (Mục 6.1)](./specs/2026-12-09-anesthesia-study-hub-rs-design.md) |
| **Gói học liệu `R1` (`7` mục)** | Phê duyệt `7` mục tích hợp (`LAST`, `MH`, `DAS`, `RCUK`, `IBW Devine`, `Apfel`, `Propofol`) theo allowlist SHA-256; **bỏ** yêu cầu tên người duyệt và bằng chứng quyền sử dụng khỏi hồ sơ/phiếu R1. | Giữ đủ nguồn y văn, ngày đối chiếu và hệ số `IBW Devine` chỉ nhận `45,5` hoặc `50 kg` trong Rust + UI. | [Content Review R1](./benchmarks/2026-12-13-ui-v2-content-review.md) |
| **Phạm vi cá nhân (`Wave 5` — `G3`, `G5`, `G6`)** | Bỏ yêu cầu phát âm TalkBack tiếng Việt cho mục đích cá nhân; giữ hỗ trợ cây tiếp cận (`UI Automation`/`TalkBack`); chấp nhận đánh giá `G6` bằng 2 phiếu nội bộ do trợ lý chấm. | Phù hợp ứng dụng sử dụng cá nhân; ghi nhận rõ giới hạn chưa có đánh giá người học độc lập. | [Wave 5 Close](./design/ui-v2.1/codex/wave-5/close/REPORT.md) |
| **Điều hướng Mobile (`UI v2.1`)** | Giữ `4` tab chính ngoài phiên + nút **Thêm** để mở OSCE/Sổ tay hoặc Cài đặt; trong phiên học ẩn thanh điều hướng (`B1`). | Tiết kiệm diện tích màn hình nhỏ (`390–412 dp`) khi đang làm QBank/Cloze. | [DESIGN-DECISIONS](./design/ui-v2.1/codex/DESIGN-DECISIONS.md) |

---

## 2. Quyết định Kiến trúc & Bảo mật Nền tảng

| Chủ đề | Quyết định đã chốt | Lý do & Ràng buộc giữ nguyên |
| :--- | :--- | :--- |
| **Thuần Rust + Tauri v2 + PDFium + `resvg`** | Dựng trên Tauri v2 + React 19 + `rusqlite` + `pdfium-render` + `resvg` thay cho Flutter/PDF.js. | Loại trừ rủi ro WebView OOM với PDF `650 MB`, giữ 1 codebase UI và giảm mạnh dung lượng APK/EXE. |
| **Giữ `SQLite Schema v1` (`user_version = 1`)** | Bảo toàn tương thích ngược `Schema v1` và trigger bất biến `question_revisions` / `srs_review_logs`; tính năng tìm xuyên sách dùng cache tách riêng `pdf_search_cache.sqlite` (`v3`). | Bảo vệ kho `data/db/anesthesia.sqlite` hiện có (`6.741` câu hỏi, `6` sách); không phá dữ liệu người học. |
| **Ranh giới lưu trữ & PDF thuần** | Windows chỉ dùng `<project-root>/data/` (cấm `%LOCALAPPDATA%`), Android dùng `<filesDir>/ash_data/` (`allowBackup="false"`, `extractNativeLibs="false"`, `16 KiB` ELF); bỏ mã hóa `.ashpdf`. | Mở PDF tốc độ gốc, tách hoàn toàn dữ liệu học tập khỏi Git và khỏi Android Auto Backup. |
| **Sửa `updated_ms` cho sách** | `updated_ms = 0` khi nhập PDF thô, chỉ tăng khi người dùng chủ động sửa metadata (`merge.rs` bỏ qua `updated_ms <= 0`). | Ngăn đồng bộ đa thiết bị từ Android ghi đè xóa metadata đã biên tập trên Windows. |
| **Không mua chứng chỉ Authenticode** | PO chốt **không** mua chứng chỉ ký mã Windows cho phân phối kho riêng tư; vẫn giữ sẵn cờ `-SignCertThumbprint` và `-RequireAuthenticode` trong scripts. | Tối ưu chi phí; người nhận Windows đối chiếu SHA-256 từ `SHA256SUMS.txt` trên Release. |
| **Launcher chuẩn hóa `cwd` cho `Vitest v5.1.2` (`Phase 4A`)** | Chạy `npm test` qua [`scripts/run-vitest.mjs`](../scripts/run-vitest.mjs) để chuẩn hóa chữ hoa/thường `cwd` và đường dẫn entrypoint trên Windows qua `realpathSync.native`, giữ nguyên nguyên vẹn biến môi trường `CI`. | Khắc phục lỗi nạp kép module ESM của Node.js với nhánh `relativeRoot` trong `vitest@5.1.2` khi `cwd` dùng ổ đĩa thường (`d:\...`) mà không xóa `CI`, không đổi test pool sang `vmThreads` làm thay đổi cô lập VM, và không nâng cấp lên bản tiền phát hành `5.2.0-beta.2`. |
| **GitHub Actions CI tinh gọn trên Free Private (`Phase 4B`)** | Dựng workflow [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) với `changes`, `security` ([`scripts/check-tracked-secrets.mjs`](../scripts/check-tracked-secrets.mjs) dùng `git ls-files -z` + `gitleaks` SHA-256), `frontend`, `kotlin-android-bridge` trên `ubuntu-latest` và chỉ giữ `rust-windows` trên `windows-latest`; pin `15/15` actions theo SHA, `permissions: contents: read`, không đưa secrets/keystore/`data/` lên CI. | Phù hợp hạn mức **`$12` compute usage/tháng** của GitHub Free (`$0.006`/phút Linux 2-core, `$0.010`/phút Windows 2-core, làm tròn lên từng phút/job; **phân biệt chi phí ước tính với billing thực tế**), tránh cần `GITLEAKS_LICENSE`; bảo đảm Vitest (`CI=true`), `dist/` offline, Kotlin tests và Windows Rust tests; `dependency vulnerability audit` (`cargo audit`/`npm audit`/Dependabot) chưa bật trong CI và chuyển vào backlog **Phase 6** (không báo cáo quét lỗ hổng từ Gitleaks); đóng gói & ký phát hành giữ cục bộ. |
| **Local Git Hooks tinh gọn (`.githooks/`, `Phase 4C`)** | Thiết lập [`.githooks/pre-commit`](../.githooks/pre-commit), [`.githooks/pre-push`](../.githooks/pre-push), [`.gitattributes`](../.gitattributes) (`.githooks/* text eol=lf`, không renormalize toàn kho) gọi [`scripts/git-hooks.mjs`](../scripts/git-hooks.mjs) (tái sử dụng [`scripts/check-tracked-secrets.mjs`](../scripts/check-tracked-secrets.mjs)) kèm [`scripts/manage-git-hooks.ps1`](../scripts/manage-git-hooks.ps1) (`install`/`status`/`rollback` có `-Force`, sao lưu & xác minh effective config), xác minh phạm vi `pre-push` trực tiếp trên remote đích (`stdin` + `git ls-remote`, không dùng `--remotes`), và kiểm tra merge commit theo từng parent (`diff-tree -m`). | Chặn sớm bí mật, `data/**`, keystore, QA artifacts mới sai chính sách, vi phạm kế thừa qua merge và push trực tiếp vào `main`, đồng thời giữ nguyên blob lịch sử `docs/design/` (`v0.2.1`), giữ `LF` dưới `core.autocrlf=true`, không ép chạy bộ test nặng ở mỗi commit; **ghi nhận rõ local hooks có thể bị bypass (`--no-verify`) và không tương đương server-side Branch Protection**. |
| **Tích hợp Antigravity tinh gọn (`Phase 5`)** | Chuẩn hóa [`AGENTS.md`](../AGENTS.md) (`<= 120` dòng), hoàn thiện `3` conditional rules (`.agents/rules/*.md`), `4` on-demand skills (`.agents/skills/*/SKILL.md`) và [`.agents/hooks.json`](../.agents/hooks.json) → [`scripts/agent-hooks.mjs`](../scripts/agent-hooks.mjs) (`SessionStart` + `PreToolUse` tái sử dụng `isForbiddenTrackedPath`, xuất protojson chuẩn via `node`, không sửa `~/.gemini/*` và không tạo scheduled automation). | Giảm context nạp cứng đầu phiên nhờ progressive disclosure, chặn sớm đọc/ghi bí mật/dữ liệu `data/`, `git push main`/`--force`/`--hard`/`--no-verify`, giữ cổng `force_ask` cho PO với `adb uninstall`/`pm clear`/`gh release`/`gh pr merge`/`git tag`; **ghi nhận đặc tính `fail-open` của workspace hooks Antigravity**. |

---

## 3. Hạng mục Loại trừ, Tạm hoãn (`D1–D3`) & Rủi ro Đã Chấp nhận *(Nguồn nhập Phase 6)*

- **Loại bỏ vĩnh viễn khỏi thiết kế** *(xem [IMPLEMENTATION-PLAN.md (Mục Deferred)](./design/ui-v2.1/codex/IMPLEMENTATION-PLAN.md))* **:** lọc màu ảnh/bìa PDF tự động, ép cứng `minWidth = 960` trên Desktop, và dùng regex sửa chuỗi nội dung y khoa tự động. Không đưa các hạng mục này vào backlog.
- **Nhóm tạm hoãn (`D1`–`D3`, mở GitHub Issue với nhãn `status:needs-po-approval` khi xem xét lại tại Phase 6+):**
  - **`D1`:** Gắn cờ câu hỏi sau khi đã nộp bài (đụng `session.rs`, history và sync; phải giữ bất biến attempt/revision).
  - **`D2`:** Khôi phục từng dòng/mục từ bản sao (chỉ xét nếu có kiểm chứng đích ghi, hủy, rollback, SAF và keyboard).
  - **`D3`:** Phím tự động chuyển câu tiếp và chỉnh cỡ chữ cục bộ riêng trong Workbench (cần đo thực tế tránh xung đột phím tắt/reflow).
- **Rủi ro đã chấp nhận (`Accepted Risks` — nguồn nhập GitHub Issues nhãn `status:accepted-risk` tại Phase 6):**

| Rủi ro đã PO xem xét / chấp nhận | Phạm vi & Lý do giữ nguyên hiện tại | Nguồn đối chiếu |
| :--- | :--- | :--- |
| **`RUSTSEC-2026-0543` (`chrono 0.4.45`)** | Cảnh báo unmaintained trong `Cargo.lock`, không có trong cây phụ thuộc thực thi của 3 mục tiêu dựng (`0` lỗ hổng bảo mật). | [Wave 6 Report](./design/ui-v2.1/codex/wave-6/REPORT.md) · [Gate v0.2.1](./benchmarks/2026-12-14-ui-v2.1-release.md) |
| **Windows Portable EXE chưa ký Authenticode** | PO chốt không mua chứng chỉ cho kho riêng tư; người nhận đối chiếu `SHA256SUMS.txt` và giữ cờ `-RequireAuthenticode` cho tương lai. | Mục 2 · [Gate v0.2.1](./benchmarks/2026-12-14-ui-v2.1-release.md) |
| **Server-side Branch Protection `HTTP 403`** | Giới hạn gói GitHub Free trên kho Private (`4A`); bù đắp một phần bằng local `.githooks/` (`Phase 4C`, có thể bypass cục bộ), GitHub Actions CI (`Phase 4B`) và Antigravity hooks (`Phase 5`, workspace hooks mặc định `fail-open`) — không thay thế hoàn toàn bảo vệ phía server. | Mục 2 & Mục 4 (`4A`) |
| **Đánh giá `Wave 5 G6` từ 2 phiếu nội bộ** | Chấp nhận cho sử dụng cá nhân; không dùng thay nghiên cứu người học độc lập hoặc đánh giá mù hai người. | [Wave 5 Close](./design/ui-v2.1/codex/wave-5/close/REPORT.md) |
| **Độ trễ tạo ZIP `> 1s` khi biên dịch nặng đồng thời** | Đã giảm `35,8%` trung vị hậu-`v0.2.0` (`1.257,2 ms` dưới `cargo-stress`); giữ theo dõi khi máy đang chạy tải biên dịch toàn workspace. | [Cross-Book FTS5 Spec](./specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) · [HANDOFF trước tái tổ chức (`9f08b81a`)](https://github.com/jimmyngo1412-sv/anesthesia-study-hub-rs/blob/9f08b81ae0df6585a0fcbd5c6219179db4633d73/docs/HANDOFF.md) |

---

## 4. Quyết định Tái tổ chức Quản trị Dự án (`2026-12-14`, Revision 2)

| Mã | Quyết định đã phê duyệt bởi PO | Chi tiết áp dụng |
| :---: | :--- | :--- |
| **`1B`** | **Giữ nguyên bằng chứng `docs/design/ui-v2.1/` trong `HEAD`** | Không rewrite Git history, không `git gc --prune=now`, không làm gãy liên kết/script kiểm chứng lịch sử; áp dụng chính sách không commit QA artifacts nặng cho nhiệm vụ mới. |
| **`2A`** *(điều chỉnh)* | **Lưu trữ QA untracked ngoài Git, không upload Release** | Di chuyển `ui-ux-audit` ra `D:\Dev\ash-local-archives\2026-12-14-ui-ux-audit-v0.2.0-r1\` (đối chiếu SHA-256 + quét `gitleaks`), không chia sẻ hay gắn lên GitHub Release. |
| **`3A`** | **Chuyển skill bên thứ ba `unslop` sang global** | Đặt tại thư mục global của Antigravity (`~/.agents/skills/unslop`), giữ `.agents/` trong repo gọn đúng tài sản dự án. |
| **`4A`** | **Giữ Repository & Project `Private` trên GitHub Free** | Ghi nhận giới hạn `HTTP 403` của server-side Branch Protection; bù đắp bằng bộ local Git hooks + Antigravity hooks + review độc lập (triển khai ở Phase 4–5). |
| **`5B`** | **Xóa đúng `6` thư mục `target/ui21-*`, bảo toàn `data/qa/` và `dist-portable/`** | Giải phóng dung lượng `target/` an toàn (tháo NTFS junctions trước khi xóa), giữ nguyên 4 thư mục build lõi và dữ liệu PO cần đối chiếu. |
| **`6A`** | **Tiếng Việt (`PO-20`) xuyên suốt tài liệu & templates GitHub** | Áp dụng cho `README.md`, `CHANGELOG.md`, `docs/*` sống và `.github/ISSUE_TEMPLATE/*` + `PULL_REQUEST_TEMPLATE.md`. |
| **`7B`** | **Không tạo Antigravity Scheduled Automation** | Chỉ sử dụng quy trình kích hoạt theo nhiệm vụ thực tế và hooks cục bộ ở Phase 5. |
| **Bổ sung Rev 2** | **Chốt cấu trúc tài liệu, board 6 cột & sửa gốc Vitest CI** | Hệ thống tài liệu tinh gọn `8` tệp (`HANDOFF.md` rút gọn tại chỗ `< 80` dòng); Project Board đúng `6` cột (`Backlog`, `Ready`, `In Progress`, `Review/Testing`, `PO Acceptance`, `Done`); không tạo `ROADMAP.md` hay TODO trùng lặp; không tăng version (`0.2.1`/`0.1.0`) hoặc refactor chỉ vì số dòng code; điều tra nguyên nhân gốc lỗi Vitest với `CI=1` ở Phase 4A. |
