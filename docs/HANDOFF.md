# Handoff Sống — Anesthesia Study Hub RS

> **Theo dõi công việc:** [Issues của `anesthesia-study-hub`](https://github.com/nqquang1412/anesthesia-study-hub/issues) là nơi duy nhất cập nhật tiến độ. [TODO.md](../TODO.md) là danh sách kiểm tra cho từng PR.
>
> **Lưu ý quy ước (`PO-20`):** Tài liệu bàn giao ngắn gọn (`< 80` dòng). Không sao chép TODO hay nhật ký dài dòng vào đây; xem chi tiết kỹ thuật tại hệ thống `8` tài liệu sống hoặc kho tài liệu lịch sử bên dưới.

## 1. Release Baseline & Cách Đọc `HEAD` Thực tế
> Các liên kết phát hành và hồ sơ kế thừa chỉ dùng để đối chiếu lịch sử. Không ghi vào kho gốc hoặc đồng bộ hai kho.

- **Bản đã phát hành gần nhất:** [`v0.7.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0) (tag `v0.7.0` tại `ed94221d`, ngày `2027-01-01`; app `0.7.0`, Android `versionCode 7000`, bốn crate nội bộ `0.1.0`, `154` lệnh IPC, `51` mục tích hợp `non-CDS`, cache phụ `pdf_folio_cache.json` và `SQLite Schema v1`).
- **Mốc đối chiếu nâng cấp trước đó:** [`v0.6.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.6.0) (Android `versionCode 6000`, `152` IPC), [`v0.5.2`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.5.2) (Android `versionCode 5002`, `151` IPC), [`v0.5.1`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.5.1) (Android `versionCode 5001`), [`v0.5.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.5.0) (Android `versionCode 5000`), [`v0.4.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.4.0) (Android `versionCode 4000`), [`v0.3.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.3.0) (Android `versionCode 3000`) và mốc kế thừa `v0.2.1` tại [`d87642de`](https://github.com/nqquang1412/anesthesia-study-hub/commit/d87642def32bfd07f45ef3fce66693eebdfc6f1c).
- **Mã nguồn hiện tại (`main` sau phát hành `v0.7.0`):** app `0.7.0`, Android `versionCode 7000`, bốn crate nội bộ `0.1.0`, `154` lệnh IPC, `SQLite Schema v1`, kho tích hợp `51` mục `non-CDS` (đã hoàn tất 5/5 hướng lộ trình `v0.7.0` và nghiệm thu trực tiếp `88/88` ô `IME -AutoRotate` cùng nâng cấp đè `6000 → 7000` trên máy tính bảng thật `Red Magic Astra` `NP05J`, đóng cả [`#458`](https://github.com/nqquang1412/anesthesia-study-hub/issues/458), [`#486`](https://github.com/nqquang1412/anesthesia-study-hub/issues/486) và [`#517`](https://github.com/nqquang1412/anesthesia-study-hub/issues/517)). Xem [bản đồ theo màn hình](./ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình) và [kế hoạch đại tu](./plans/overhaul/README.md). Đối chiếu `git status -sb`, `git rev-parse HEAD` và `git log -n 5 --oneline` với [nhánh `main` của `anesthesia-study-hub`](https://github.com/nqquang1412/anesthesia-study-hub/tree/main).

## 2. Quy trình Đầu Phiên cho Kỹ sư & AI Agent
1. Xác minh cả đích đọc (`fetch`), đích ghi (`push`) và kho đích của PR đều là `nqquang1412/anesthesia-study-hub`. Nếu sai hoặc chưa rõ, dừng lại.
2. Chọn hoặc mở Issue trên `anesthesia-study-hub`. Tạo nhánh riêng từ `main` của `anesthesia-study-hub` và liên kết [PR](https://github.com/nqquang1412/anesthesia-study-hub/pulls) với Issue đó.
3. Đọc [Sổ tay Vận hành (`docs/RUNBOOK.md`)](./RUNBOOK.md) trước khi chạy `Vitest`, build Android (`--features tauri/custom-protocol`), chạm `adb` hoặc thao tác QA artifacts (`/artifacts/` ngoài Git).
4. Giữ **Zero-Secret** (`.env.local`, `keystore.properties`, `*.jks`), bảo toàn `data/` và `Schema v1`. Với [trường hợp cần PO](../README.md#quy-trình-phát-triển), phải có chấp thuận trước khi thực hiện.
5. Chỉ gộp thay đổi thông thường khi CI đạt, có đánh giá độc lập và trưởng nhóm đã duyệt đúng SHA cuối của PR. Không tự duyệt. Nếu `HEAD` đổi, kiểm tra và duyệt lại.

## 3. Bản đồ Hệ thống Tài liệu Sống (`8` tệp)
| Vai trò | Đường dẫn |
| :--- | :--- |
| Tổng quan kho mã nguồn & bản đồ tài liệu | [`README.md`](../README.md) |
| Lịch sử phát hành và cách đối chiếu SHA-256 | [`CHANGELOG.md`](../CHANGELOG.md) |
| Đặc tả sản phẩm sống (`non-CDS`, 4 trụ cột, UX) | [`docs/PRODUCT.md`](./PRODUCT.md) |
| Kiến trúc sống (`5` crates, `Schema v1`, lưu trữ, bảo mật) | [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) |
| Sổ quyết định PO & Kiến trúc | [`docs/DECISIONS.md`](./DECISIONS.md) |
| Build, test, phát hành, **chính sách QA mới** & bẫy kỹ thuật | [`docs/RUNBOOK.md`](./RUNBOOK.md) |
| Bản bàn giao ngắn đầu phiên *(tài liệu này)* | [`docs/HANDOFF.md`](./HANDOFF.md) |
| Điểm vào chuẩn hóa cho AI Agent & kỹ sư | [`AGENTS.md`](../AGENTS.md) |

## 4. Hồ sơ Lịch sử & Neo Tương thích Ngược *(Giữ nguyên tại chỗ)*
- **Bản `HANDOFF.md` đầy đủ trước tái tổ chức (`458` dòng tại `9f08b81a`):** [Xem permalink lịch sử trên GitHub](https://github.com/nqquang1412/anesthesia-study-hub/blob/9f08b81ae0df6585a0fcbd5c6219179db4633d73/docs/HANDOFF.md).
- **Đặc tả & Kế hoạch:** [Đặc tả gốc `2026-12-09`](./specs/2026-12-09-anesthesia-study-hub-rs-design.md) · [Lộ trình hậu-v1 `2026-12-11`](./specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md) · [Chặng 2 FTS5](./specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) · [Chặng 3 Studio](./specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md) · [Chặng 4 OSCE](./specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) · [Thiết kế UI v2](./design/2026-12-12-ui-v2-design-system-and-rollout-plan.md).
- **Biên bản kiểm chứng & Hướng dẫn:** [Gate v0.2.1](./benchmarks/2026-12-14-ui-v2.1-release.md) · [Gate v0.2.0](./benchmarks/2026-12-13-ui-v2-release-readiness.md) · [Content R1](./benchmarks/2026-12-13-ui-v2-content-review.md) · [Gate v1.0.x](./benchmarks/v1.0.x-hardening-gate-report.md) · [Bằng chứng Wave 6](./design/ui-v2.1/codex/wave-6/REPORT.md) · [Hướng dẫn OAuth](./guides/google-drive-oauth-setup.md).

<a id="mốc-đối-chiếu-lịch-sử-tại-thời-điểm-nghiệm-thu-wave-0"></a>
> **Mốc đối chiếu nhị phân Wave 0:** Toàn bộ SHA-256 lịch sử (`ash-app.exe`, `app-arm64-release.apk`, `app-x86_64-release.apk`) cho quy trình hoàn tác `0.2.0` được bảo toàn tại [`CHANGELOG.md#mốc-đối-chiếu-nhị-phân-wave-0-lịch-sử-hoàn-tác-trước-ui-v2`](../CHANGELOG.md#mốc-đối-chiếu-nhị-phân-wave-0-lịch-sử-hoàn-tác-trước-ui-v2) và [`v1.0.x-hardening-gate-report.md`](./benchmarks/v1.0.x-hardening-gate-report.md).
