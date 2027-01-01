<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/design/github/wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./docs/design/github/wordmark-light.svg">
    <img alt="Anesthesia Study Hub RS" src="./docs/design/github/wordmark-light.svg" height="76">
  </picture>

  <p><strong>Không gian học tập và ôn thi Gây mê Hồi sức 100% ngoại tuyến trên Windows Portable &amp; Android</strong></p>

  <p>
    <strong>Tiếng Việt</strong> · <a href="./docs/README.en.md">English</a>
    &nbsp;|&nbsp;
    <a href="https://github.com/nqquang1412/anesthesia-study-hub/releases/latest">Tải bản phát hành</a> ·
    <a href="./docs/guides/huong-dan-nguoi-hoc.md">Hướng dẫn người học</a> ·
    <a href="#dành-cho-kỹ-sư--ai-agents">Tài liệu kỹ thuật</a>
  </p>

  <p>
    <a href="https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0"><img src="https://img.shields.io/badge/release-v0.7.0-1F4AA8?style=flat" alt="Release v0.7.0"></a>
    <a href="https://github.com/nqquang1412/anesthesia-study-hub/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/CI-GitHub%20Actions-287951?style=flat" alt="CI"></a>
    <img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Android%20arm64-1D4E6E?style=flat" alt="Nền tảng hỗ trợ">
    <img src="https://img.shields.io/badge/stack-Tauri%20v2%20%C2%B7%20Rust%20%C2%B7%20PDFium-18202B?style=flat" alt="Stack công nghệ">
    <img src="https://img.shields.io/badge/safety-100%25%20Offline%20%C2%B7%20non--CDS-8A4A10?style=flat" alt="100% Offline non-CDS">
  </p>
</div>

## Tổng quan

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/design/github/overview-vi.svg">
  <source media="(prefers-color-scheme: light)" srcset="./docs/design/github/overview-vi.svg">
  <img alt="Tổng quan Anesthesia Study Hub RS v0.7.0" src="./docs/design/github/overview-vi.svg" width="100%">
</picture>

**Anesthesia Study Hub RS** (`app.anesthesiastudyhub.rs`) hợp nhất **ngân hàng câu hỏi QBank (`FSRS-5`)**, **trình đọc giáo trình PDF nặng (`500–650+ MB` qua `PDFium`)**, **tìm kiếm xuyên sách `FTS5`**, **thẻ che vùng ảnh (`Image Occlusion`)** và **`51` học liệu OSCE / Sổ tay** trong một ứng dụng cá nhân gọn nhẹ, vận hành không cần máy chủ đám mây.

> [!IMPORTANT]
> **Nguyên tắc an toàn y khoa (`non-CDS` & `Zero-PHI`):** Ứng dụng chỉ phục vụ học tập và ôn thi y khoa cá nhân, **không** thay thế phác đồ điều trị hay hỗ trợ quyết định lâm sàng trực tiếp trên bệnh nhân, không lưu dữ liệu bệnh nhân thực tế và không phân phối kèm giáo trình PDF có bản quyền hay gói câu hỏi sẵn.

## Điểm nổi bật ở phiên bản `v0.7.0`

- **Đọc giáo trình `650+ MB` chuẩn Editorial `10/10` cạnh câu hỏi (`Split View`):** Dựng trang PDF ngoài bộ nhớ WebView bằng `PDFium` (`ashpdf://`), ngăn ghi chú highlight biên phải trên tablet ngang, lưu bền chỉ mục trang in `BookFolioCache` và tìm kiếm toàn văn xuyên nhiều sách (`Ctrl+K`, hỗ trợ tiếng Việt có/không dấu) trên cache tách riêng.
- **Khép kín vòng lặp ghi nhớ `FSRS-5` trung thực số liệu (`Truth-telling UI`):** Tách bạch **Tutor**, **Exam** và **Luyện nháp** (*Practice* trong RAM), nối hai chiều **Kết quả Thi thử / Điểm yếu / OSCE `"Cần ôn"` ↔ Thẻ ghi nhớ `FSRS-5`** (huy hiệu **Đã có N thẻ**, bộ lọc **Chưa có thẻ**, mở ngược câu hỏi và trang PDF nguồn).
- **Kho `51` học liệu `OSCE` & Sổ tay chuẩn hóa:** Tích hợp `21` thẻ thuốc dải màu **`ISO 26825:2020`**, `12` máy tính học tập kiểu `MDCalc`, ghim học liệu nhanh và bộ thẻ *Basic / Cloze / Image Occlusion* cắt trực tiếp từ trang sách PDF.
- **Khởi động nhanh (`React.lazy < 500 kB`), an toàn bộ gõ & Đồng bộ 2 lớp:** Mọi phím tắt đều bỏ qua khi đang gõ **`Telex` / `VNI`**; tự sao lưu ZIP hằng ngày (giữ `7` bản), chống rò rỉ tệp ảnh tạm Android và đồng bộ hai chiều qua tệp **`ash_sync_v1.zip`** hoặc **Google Drive (`drive.file`)**.

## Tải & Chạy nhanh

> [!TIP]
> Xem hướng dẫn từng bước cách nạp giáo trình PDF, nhập gói câu hỏi `GMHS v1 (.zip)`, xử lý Windows SmartScreen và đồng bộ Windows ↔ Android tại **[Sổ tay Hướng dẫn Người học](./docs/guides/huong-dan-nguoi-hoc.md)**.

- **Windows 10 / 11 (`x64 Portable`):** Tải **`ASH-0.7.0-windows-x64.zip`** và **`SHA256SUMS.txt`** tại [Releases `v0.7.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0), giải nén vào thư mục cố định và mở **`ash-app.exe`** (hoặc `Khoi-dong.cmd` ở lần mở đầu). Toàn bộ dữ liệu nằm gọn tại `data/` cạnh ứng dụng (không ghi vào `%LOCALAPPDATA%`).
- **Android (`arm64-v8a`):** Tải và cài đặt **`ASH-0.7.0-android-arm64-v8a.apk`** từ [Releases `v0.7.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0) trên điện thoại hoặc máy tính bảng *(bản `x86_64` chỉ dành cho máy ảo)*.

```powershell
# Đối chiếu mã băm SHA-256 trước khi giải nén trên Windows (khuyến nghị)
Get-FileHash .\ASH-0.7.0-windows-x64.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

## Dành cho Kỹ sư & AI Agents

<details>
<summary><strong>Phát triển cùng Đội ngũ 8 Chuyên viên AI (<code>.agents/</code>), Stack &amp; Build cục bộ</strong></summary>

Kho tích hợp sẵn hệ điều phối `8` chuyên viên AI (`ash-team-lead` + `7` subagent trong `.agents/agents/`), `7` Skills và Lifecycle Hooks tại [`AGENTS.md`](./AGENTS.md). Gõ đoạn prompt sau để khởi động phiên AI:

```text
Đọc AGENTS.md, docs/HANDOFF.md và docs/RUNBOOK.md để nắm trạng thái v0.7.0,
6 bất biến kiến trúc (Zero-Secret, Schema v1, non-CDS, Telex/VNI) và kiểm tra các Issue đang mở.
```

| Lớp | Công nghệ xác minh trong kho mã nguồn |
| :--- | :--- |
| **Desktop & Mobile Host** | Tauri v2 (`2.13.0`), Rust workspace gồm `5` crates (`ash-storage`, `ash-core`, `ash-sync`, `ash-android-bridge`, `src-tauri`) |
| **Frontend UI** | React `19.3.1`, TypeScript `5.9.3` (`package.json`: `^5.8.3`), Vite `8.4.2`, Tailwind CSS `4.3.5`, `lucide-react`, font tự đóng gói `Inter` (`@fontsource/inter`), `JetBrains Mono` (`@fontsource/jetbrains-mono`) & `Literata` (`src/assets/fonts/`) (`0` CDN) |
| **Dữ liệu & Tìm kiếm** | `SQLite Schema v1` (`user_version = 1`, `STRICT`, `WAL`, `FTS5` qua `rusqlite 0.44` bundled), `pdfium-render` (`chromium/8193`), `resvg` |
| **Kiểm thử & Kiểm tĩnh** | `cargo test --workspace`, `cargo clippy`, `npx tsc --noEmit`, Vitest `5.1.2`, Android Gradle JUnit, `gitleaks`, scripts kiểm offline PowerShell 5.1 |

Khởi động phát triển cục bộ trên **Windows PowerShell 5.1** *(dùng `;` và kiểm `$LASTEXITCODE`; build Android/Portable chi tiết xem [`docs/RUNBOOK.md`](./docs/RUNBOOK.md))*:

```powershell
npm ci
.\scripts\fetch-pdfium.ps1
cargo test --workspace --locked; if ($LASTEXITCODE -ne 0) { throw "cargo test failed" }
cargo clippy --workspace --locked --all-targets -- -D warnings; if ($LASTEXITCODE -ne 0) { throw "clippy failed" }
npx tsc --noEmit; if ($LASTEXITCODE -ne 0) { throw "tsc failed" }
npm test -- --run; if ($LASTEXITCODE -ne 0) { throw "vitest failed" }
npm run build; if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
```

</details>

<details>
<summary><strong>Bản đồ Hệ thống 8 Tài liệu Sống &amp; Hồ sơ Lịch sử</strong></summary>

Tra cứu nhanh: [Tra mã nguồn theo màn hình](./docs/ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình) · [Việc cần làm (`TODO.md`)](./TODO.md) · [Issues](https://github.com/nqquang1412/anesthesia-study-hub/issues) · [Pull requests](https://github.com/nqquang1412/anesthesia-study-hub/pulls) · [Lịch sử thay đổi](./CHANGELOG.md).

| Tài liệu | Vai trò | Liên kết |
| :--- | :--- | :--- |
| **Tổng quan dự án** | Điểm vào kho mã nguồn, bản phát hành và điều hướng tài liệu | [README.md](./README.md) |
| **Lịch sử phát hành** | Thay đổi từ `v0.1.0` đến `v0.7.0` và đối chiếu `SHA-256` | [CHANGELOG.md](./CHANGELOG.md) |
| **Sản phẩm sống** | Đặc tả chức năng, ràng buộc `non-CDS`/offline/UX và luồng Backlog | [docs/PRODUCT.md](./docs/PRODUCT.md) |
| **Kiến trúc sống** | `5` crates, `154` IPC commands, `Schema v1`, lưu trữ và bảo mật | [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) |
| **Quyết định PO & Kỹ thuật** | Sổ quyết định sản phẩm, kiến trúc và quản trị đã chốt | [docs/DECISIONS.md](./docs/DECISIONS.md) |
| **Sổ tay Vận hành** | Build, test, đóng gói, phát hành, chính sách QA & bẫy kỹ thuật | [docs/RUNBOOK.md](./docs/RUNBOOK.md) |
| **Bàn giao phiên làm việc** | Tóm tắt ngắn `< 80` dòng cho đầu mỗi phiên | [docs/HANDOFF.md](./docs/HANDOFF.md) |
| **Hướng dẫn AI Agent** | Điểm vào chuẩn hóa & bản đồ `.agents/` (`Rules`/`Skills`/`Hooks`) | [AGENTS.md](./AGENTS.md) |

- **Kho tài liệu lịch sử & hướng dẫn chuyên biệt:** Đặc tả [`docs/specs/`](./docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md) · Báo cáo cổng kiểm chứng [`docs/benchmarks/`](./docs/benchmarks/v1.0.x-hardening-gate-report.md) · Cấu hình OAuth [`docs/guides/google-drive-oauth-setup.md`](./docs/guides/google-drive-oauth-setup.md) · Bằng chứng UI v2.1 tại `docs/design/ui-v2.1/`.

</details>

## Quy trình phát triển

<details>
<summary><strong>Xem quy trình Issue → PR, Cổng phê duyệt PO &amp; Nguyên tắc An toàn Dữ liệu</strong></summary>

Chỉ thao tác trên kho chính thức **`nqquang1412/anesthesia-study-hub`** (kiểm tra `git remote -v` và đích PR trước khi ghi; ngôn ngữ quy ước **`PO-20`** dùng tiếng Việt kèm thuật ngữ y khoa và định danh kỹ thuật tiếng Anh).

- **Cổng 1 (Ý tưởng & Tính năng):** Chủ dự án (`nqquang1412`) duyệt ý tưởng tại [các quyết định đang chờ](https://github.com/nqquang1412/anesthesia-study-hub/issues?q=is%3Aissue%20is%3Aopen%20in%3Atitle%20%22Ch%E1%BB%9D%20duy%E1%BB%87t%22) hoặc trực tiếp qua Tổng Quản trong Chat theo [hiến chương đội 8 chuyên viên](./docs/team/TEAM_CHARTER.md). Đội AI (đăng bằng dấu `🤖 AI soạn`) điều phối theo [sổ tay điều phối](./docs/team/OPERATIONS.md).
- **Luồng thay đổi:** Issue thật → nhánh riêng từ `main` → PR theo [mẫu](./.github/PULL_REQUEST_TEMPLATE.md) (`Closes #<ID>`, tách riêng kết quả Local, Cloud CI và thiết bị thật) → CI xanh và đánh giá độc lập đúng SHA cuối. Không tự duyệt; nếu `HEAD` đổi phải kiểm tra và duyệt lại.
- **Cần Chủ dự án (PO) chấp thuận trước (`Cổng 2`):** thay đổi nhạy cảm/khó đảo ngược; giấy phép `LICENSE`; kiến trúc; `SQLite Schema v1`/lưu trữ; nội dung y khoa; các bất biến Windows, Android hoặc offline; tăng phiên bản và phát hành.
- **An toàn tuyệt đối:** Giữ **Zero-Secret** (không đọc/in/commit `.env.local`, `keystore.properties`, `*.jks`, token OAuth), bảo vệ `data/` (`.gitignore`) và không chạy `adb uninstall` / `adb shell pm clear` trên thiết bị thật khi chưa có sự đồng ý của PO. Xem thêm [`CONTRIBUTING.md`](./CONTRIBUTING.md) và [`SECURITY.md`](./SECURITY.md).

</details>

## Theo dõi dự án

<p align="center">
  <a href="https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0">Tải v0.7.0</a> ·
  <a href="./docs/guides/huong-dan-nguoi-hoc.md">Hướng dẫn người học</a> ·
  <a href="./docs/PRODUCT.md">Đặc tả sản phẩm</a> ·
  <a href="./docs/ARCHITECTURE.md">Kiến trúc</a> ·
  <a href="./docs/RUNBOOK.md">Sổ tay vận hành</a> ·
  <a href="./CHANGELOG.md">Lịch sử thay đổi</a>
</p>

Nếu **Anesthesia Study Hub RS** hữu ích cho việc học tập và ôn thi Gây mê Hồi sức của bạn, hãy bấm **Star** để theo dõi các bản cập nhật tiếp theo.

<div align="center">
  <a href="https://github.com/nqquang1412/anesthesia-study-hub">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/design/github/star-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="./docs/design/github/star-light.svg">
      <img alt="Star Anesthesia Study Hub RS trên GitHub" src="./docs/design/github/star-light.svg" width="540">
    </picture>
  </a>
</div>
