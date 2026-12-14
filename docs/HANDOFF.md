# Handoff Sống — Anesthesia Study Hub RS

> **Nguồn quản lý tiến độ duy nhất:** [GitHub Issues](https://github.com/jimmyngo1412-sv/anesthesia-study-hub-rs/issues) · [Project `ASH RS — Development`](https://github.com/users/jimmyngo1412-sv/projects/1) · [Milestone #1](https://github.com/jimmyngo1412-sv/anesthesia-study-hub-rs/milestone/1)
> **Lưu ý quy ước (`PO-20`):** Tài liệu bàn giao ngắn gọn (`< 80` dòng). Không sao chép TODO hay nhật ký dài dòng vào đây; xem chi tiết kỹ thuật tại hệ thống `8` tài liệu sống hoặc kho tài liệu lịch sử bên dưới.

## 1. Release Baseline & Cách Đọc `HEAD` Thực tế
- **Release baseline gần nhất:** [`v0.2.1`](https://github.com/jimmyngo1412-sv/anesthesia-study-hub-rs/releases/tag/v0.2.1) (`UI v2.1`, tag `v0.2.1` → `d87642de`, app `0.2.1`, crates `0.1.0`, Android `versionCode 2001`).
- **`HEAD` thực tế & công việc đang mở:** Không ghi cứng SHA hay trạng thái công việc trong tệp này để tránh lỗi thời sau khi merge. Luôn kiểm tra trực tiếp bằng `git rev-parse --short HEAD` / `git log -n 5 --oneline` trên nhánh `main` và xem thẻ `Ready` / `In Progress` / `PO Acceptance` tại [Project `ASH RS — Development`](https://github.com/users/jimmyngo1412-sv/projects/1) (theo lộ trình tái tổ chức Revision 2 gồm Phase 4 CI/Vitest RCA/Git Hooks → Phase 5 `AGENTS.md` & Antigravity Hooks → Phase 6 nạp Backlog).

## 2. Quy trình Đầu Phiên cho Kỹ sư & AI Agent
1. Kiểm tra nhanh `git status -sb` và `git log -n 5 --oneline`.
2. Kiểm tra Issue đang giao hoặc cột `Ready` / `In Progress` trên [`ASH RS — Development`](https://github.com/users/jimmyngo1412-sv/projects/1).
3. Đọc [Sổ tay Vận hành (`docs/RUNBOOK.md`)](./RUNBOOK.md) trước khi chạy `Vitest`, build Android (`--features tauri/custom-protocol`), chạm `adb` hoặc thao tác QA artifacts (`/artifacts/` ngoài Git).
4. Tuân thủ nghiêm: **Zero-Secret** (`.env.local`, `keystore.properties`, `*.jks`), bảo toàn `data/` & `Schema v1`, làm việc theo **Issue → Branch → PR (`PO Acceptance`)**.

## 3. Bản đồ Hệ thống Tài liệu Sống (`8` tệp)
| Vai trò | Đường dẫn |
| :--- | :--- |
| Tổng quan kho mã nguồn & bản đồ tài liệu | [`README.md`](../README.md) |
| Lịch sử phát hành & bảng SHA-256 phát hành | [`CHANGELOG.md`](../CHANGELOG.md) |
| Đặc tả sản phẩm sống (`non-CDS`, 4 trụ cột, UX) | [`docs/PRODUCT.md`](./PRODUCT.md) |
| Kiến trúc sống (`5` crates, `Schema v1`, lưu trữ, bảo mật) | [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) |
| Sổ quyết định PO & Kiến trúc | [`docs/DECISIONS.md`](./DECISIONS.md) |
| Build, test, phát hành, **chính sách QA mới** & bẫy kỹ thuật | [`docs/RUNBOOK.md`](./RUNBOOK.md) |
| Bản bàn giao ngắn đầu phiên *(tài liệu này)* | [`docs/HANDOFF.md`](./HANDOFF.md) |
| Hướng dẫn Agent *(chuẩn hóa ở Phase 5)* | [`AGENTS.md`](../AGENTS.md) |

## 4. Hồ sơ Lịch sử & Neo Tương thích Ngược *(Giữ nguyên tại chỗ)*
- **Bản `HANDOFF.md` đầy đủ trước tái tổ chức (`458` dòng tại `9f08b81a`):** [Xem permalink lịch sử trên GitHub](https://github.com/jimmyngo1412-sv/anesthesia-study-hub-rs/blob/9f08b81ae0df6585a0fcbd5c6219179db4633d73/docs/HANDOFF.md).
- **Đặc tả & Kế hoạch:** [Đặc tả gốc `2026-12-09`](./specs/2026-12-09-anesthesia-study-hub-rs-design.md) · [Lộ trình hậu-v1 `2026-12-11`](./specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md) · [Chặng 2 FTS5](./specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) · [Chặng 3 Studio](./specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md) · [Chặng 4 OSCE](./specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) · [Thiết kế UI v2](./design/2026-12-12-ui-v2-design-system-and-rollout-plan.md).
- **Biên bản kiểm chứng & Hướng dẫn:** [Gate v0.2.1](./benchmarks/2026-12-14-ui-v2.1-release.md) · [Gate v0.2.0](./benchmarks/2026-12-13-ui-v2-release-readiness.md) · [Content R1](./benchmarks/2026-12-13-ui-v2-content-review.md) · [Gate v1.0.x](./benchmarks/v1.0.x-hardening-gate-report.md) · [Bằng chứng Wave 6](./design/ui-v2.1/codex/wave-6/REPORT.md) · [Hướng dẫn OAuth](./guides/google-drive-oauth-setup.md).

<a id="mốc-đối-chiếu-lịch-sử-tại-thời-điểm-nghiệm-thu-wave-0"></a>
> **Mốc đối chiếu nhị phân Wave 0:** Toàn bộ SHA-256 lịch sử (`ash-app.exe`, `app-arm64-release.apk`, `app-x86_64-release.apk`) cho quy trình hoàn tác `0.2.0` được bảo toàn tại [`CHANGELOG.md#mốc-đối-chiếu-nhị-phân-wave-0-lịch-sử-hoàn-tác-trước-ui-v2`](../CHANGELOG.md#mốc-đối-chiếu-nhị-phân-wave-0-lịch-sử-hoàn-tác-trước-ui-v2) và [`v1.0.x-hardening-gate-report.md`](./benchmarks/v1.0.x-hardening-gate-report.md).
