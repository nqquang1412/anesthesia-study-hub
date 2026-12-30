# Anesthesia Study Hub RS

> Ứng dụng học tập y khoa chuyên ngành **Gây mê Hồi sức (GMHS)** chạy **100% ngoại tuyến** trên **Windows x64 Portable** và **Android** (`app.anesthesiastudyhub.rs`), phát triển bằng **Tauri v2 + Rust + React 19 + TypeScript + Tailwind CSS v4**.
>
> **Nguyên tắc `non-CDS`:** Ứng dụng chỉ phục vụ học tập và ôn thi y khoa cá nhân, **không** thay thế phác đồ điều trị hay hỗ trợ quyết định lâm sàng trực tiếp trên bệnh nhân.

- **Bản đã phát hành gần nhất:** [`v0.5.2`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.5.2) (tag `603c8de6`, Android `versionCode 5002`; bản `v0.6.0` / `versionCode 6000` đang chuẩn bị phát hành theo [#477](https://github.com/nqquang1412/anesthesia-study-hub/issues/477)). Dots là kho phát triển độc lập, không tự đồng bộ với kho gốc.
- [Tra mã nguồn theo màn hình](./docs/ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình) để tìm nơi giữ trạng thái, lệnh IPC, mã Rust và kiểm thử cho từng thao tác.
- **Theo dõi công việc:** [Việc cần làm](./TODO.md) · [Issues](https://github.com/nqquang1412/anesthesia-study-hub/issues) · [Pull requests](https://github.com/nqquang1412/anesthesia-study-hub/pulls) · [Lịch sử thay đổi](./CHANGELOG.md).
- **Ngôn ngữ quy ước (`PO-20`):** Tài liệu và giao diện dùng **tiếng Việt**, giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh (`FSRS-5`, `PDFium`, `SAF`, `OAuth`, `non-CDS`, `Telex`/`VNI`).

## Quy trình Dots

Chỉ dùng `nqquang1412/anesthesia-study-hub`. Trước khi ghi, kiểm tra `git remote -v` và đích của PR. Nếu không đúng kho này, dừng lại. Các liên kết phát hành và hồ sơ cũ chỉ dùng để đối chiếu.

**Chủ dự án (`nqquang1412`)** duyệt ý tưởng tại [các quyết định đang chờ](https://github.com/nqquang1412/anesthesia-study-hub/issues?q=is%3Aissue%20is%3Aopen%20in%3Atitle%20%22Ch%E1%BB%9D%20duy%E1%BB%87t%22) hoặc trực tiếp qua Tổng Quản trong Chat theo [hiến chương đội 8 chuyên viên](./docs/team/TEAM_CHARTER.md). **Đội AI** (thao tác trên tài khoản `nqquang1412` kèm dấu `🤖 AI soạn`) dùng [sổ tay điều phối](./docs/team/OPERATIONS.md) để mở Chiến dịch Chuyên đề, tách Milestone/Issue và đánh giá độc lập qua các subagent/mô hình mặc định của Antigravity. Ý tưởng tính năng mới cần được duyệt trước khi mở việc triển khai.

1. Mở Issue mô tả vấn đề, cách tái hiện và điều kiện đạt. Tách một nhánh từ `main` của kho này cho mỗi thay đổi có thể kiểm tra và hoàn tác riêng.
2. Tạo PR theo [mẫu](./.github/PULL_REQUEST_TEMPLATE.md), liên kết Issue và ghi rõ kết quả kiểm tra trên commit mới nhất. Tách kết quả chạy trên cloud khỏi kết quả trên thiết bị thật.
3. Với thay đổi thông thường, trưởng nhóm được gộp PR vào `main` của Dots khi CI đạt, đã có đánh giá độc lập và trưởng nhóm đã duyệt đúng SHA cuối. Không tự duyệt PR của mình. Nếu HEAD đổi, kiểm tra và duyệt lại.

**Cần chủ dự án (PO) chấp thuận trước:** thay đổi nhạy cảm hoặc khó đảo ngược; kiến trúc; lược đồ hay lưu trữ dữ liệu; nội dung y khoa; các bất biến Windows, Android hoặc ngoại tuyến; phát hành. Không ghi vào kho gốc, không đưa bí mật hoặc dữ liệu đang sử dụng vào Dots.

---

## Tính năng cốt lõi

1. **Tổng quan & Theo dõi Tiến độ (`/dashboard`):** Hàng đợi ôn tập FSRS-5 hằng ngày, tách biệt chỉ số Gia sư (*Tutor*) và Phòng thi (*Exam*), mục tiêu ôn tập, dự báo 7 ngày và biểu đồ nhiệt 84/182 ngày.
2. **Bàn học QBank & Phòng thi (`Workbench`):**
   - Nhập gói ngân hàng câu hỏi `GMHS v1` (`.zip`) với lịch sử câu hỏi bất biến (`question_revisions`), hình ảnh SVG dựng nội tuyến bằng `resvg` + font `Arimo`.
   - Chế độ **Tutor** (manh mối lâm sàng `H`, giải thích, chấm FSRS-5) và **Exam** (đồng hồ UTC, khóa bước ca lâm sàng tuần tự, cô lập đáp án), cộng **Luyện nháp** (*Practice*) không ghi vào lịch ôn chính thức và phân tích điểm yếu (*Weak-Spot*, *Leeches*, *Cram Mode*).
   - Tích hợp **Split View** đặt câu hỏi cạnh trang giáo trình PDF gốc và **Tra cứu thuật ngữ cá nhân** (`aho-corasick`).
3. **Thư viện Giáo trình PDF & Tìm kiếm Toàn văn (`Library`):**
   - Đọc giáo trình PDF dung lượng lớn (`500–650+ MB`) ngoài heap bằng `PDFium` qua giao thức `ashpdf://`, lớp chữ trong suốt cho phép bôi chọn, tô sáng (`highlight`), đánh dấu (`bookmark`), lịch sử nhảy trang và trích dẫn chéo.
   - Tìm kiếm xuyên nhiều sách (`Cross-Book FTS5` qua `Ctrl+K`) có/không dấu tiếng Việt trên cache tái tạo riêng `pdf_search_cache.sqlite`.
4. **Flashcards, Che vùng ảnh & OSCE/Sổ tay (`Studio` & `Resources`):**
   - Thẻ *Basic*, *Cloze*, thẻ che vùng ảnh trực tiếp từ PDF (`Image Occlusion`) đồng bộ lịch `FSRS-5`.
   - Bản phát hành `v0.5.2` có `7` mục tích hợp R1 cùng khả năng tự tạo và chỉnh sửa cá nhân. Bản `v0.6.0` đang chuẩn bị tách riêng **OSCE** và **Sổ tay**, mở rộng kho tích hợp lên `51` mục (`7` R1 + `12` R2 + `32` R3; `21` thẻ thuốc ISO 26825 và `12` máy tính học tập MDCalc) cùng tính năng ghim học liệu (`resource_pin`). Xem chi tiết tại [`CHANGELOG.md`](./CHANGELOG.md).
5. **Sao lưu & Đồng bộ Hai lớp (`Backup` & `Sync`):**
   - Tự động sao lưu ZIP định kỳ hằng ngày (giữ 7 bản) kèm kiểm tra toàn vẹn SQLite.
   - Đồng bộ hai chiều qua gói cục bộ **Layer 1 (`ash_sync_v1.zip`)** hoặc **Layer 2 (Google Drive scope `drive.file`)** — dữ liệu PDF gốc và QBank tách riêng khỏi luồng sự kiện để gói đồng bộ luôn gọn nhẹ.

---

## Stack công nghệ

| Lớp | Công nghệ xác minh trong kho mã nguồn |
| :--- | :--- |
| **Desktop & Mobile Host** | Tauri v2 (`2.13.0`), `Rust` workspace gồm `5` crates (`ash-storage`, `ash-core`, `ash-sync`, `ash-android-bridge`, `src-tauri`) |
| **Frontend UI** | React `19.3.1`, TypeScript `5.9.3` (`package.json`: `^5.8.3`), Vite `8.4.2`, Tailwind CSS `4.3.5`, `lucide-react`, font tự đóng gói `@fontsource/inter` & `@fontsource/jetbrains-mono` (`0` CDN) |
| **Dữ liệu & Tìm kiếm** | SQLite `Schema v1` (`user_version = 1`, `STRICT`, `WAL`, `FTS5` qua `rusqlite 0.44` bundled), `pdfium-render` (`chromium/8193`), `resvg` |
| **Kiểm thử & Kiểm tĩnh** | `cargo test --workspace`, `cargo clippy`, `npx tsc --noEmit`, Vitest `5.1.2`, Android Gradle JUnit (`9` tests), `gitleaks`, `Verify` scripts PowerShell 5.1 |

---

## Khởi động nhanh (Phát triển cục bộ)

Yêu cầu môi trường chuẩn (Windows PowerShell 5.1, Node.js, Rust toolchain; với Android cần nạp `. .\scripts\dev-env.ps1` cho JDK/Android SDK/NDK `28.2.13676358`):

```powershell
# 1. Cài dependencies frontend và tải PDFium chuẩn phiên bản ghim trong scripts/pdfium.lock.json
npm ci
.\scripts\fetch-pdfium.ps1

# 2. Kiểm tra Rust, TypeScript và Frontend Tests
cargo test --workspace --locked
cargo clippy --workspace --locked --all-targets -- -D warnings
npx tsc --noEmit
npm test -- --run

# 3. Chạy phát triển hoặc đóng gói bản phát hành (xem chi tiết tại docs/RUNBOOK.md)
npm run build
```

> **Lưu ý:** Toàn bộ quy trình nạp OAuth tùy chọn (`.env.local`), build Android với `--features tauri/custom-protocol`, đóng gói Windows Portable và cổng phát hành nằm chi tiết tại [Sổ tay Vận hành (`docs/RUNBOOK.md`)](./docs/RUNBOOK.md).

---

## Bản đồ Hệ thống Tài liệu

Tám tài liệu dưới đây mô tả ứng dụng và lịch sử phát triển. Trong Dots, Issues là nơi ghi nhận trạng thái công việc; [TODO.md](./TODO.md) chỉ liệt kê các bước nghiệm thu.

| Tài liệu | Vai trò | Liên kết |
| :--- | :--- | :--- |
| **Tổng quan dự án** | Điểm vào kho mã nguồn, stack và bản đồ tài liệu | [README.md](./README.md) |
| **Lịch sử phát hành** | Thay đổi từ `v0.1.0` đến `v0.6.0` (đang chuẩn bị) và cách đối chiếu SHA-256 | [CHANGELOG.md](./CHANGELOG.md) |
| **Sản phẩm sống** | Yêu cầu chức năng, ràng buộc `non-CDS`/offline/UX và luồng Backlog | [docs/PRODUCT.md](./docs/PRODUCT.md) |
| **Kiến trúc sống** | 5 crates, `152` IPC commands, `Schema v1`, lưu trữ và bảo mật | [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) |
| **Quyết định PO & Kỹ thuật** | Sổ quyết định sản phẩm, kiến trúc và tái tổ chức đã chốt | [docs/DECISIONS.md](./docs/DECISIONS.md) |
| **Sổ tay Vận hành** | Build, test, đóng gói, phát hành, **chính sách QA mới** & bẫy kỹ thuật | [docs/RUNBOOK.md](./docs/RUNBOOK.md) |
| **Bàn giao phiên làm việc** | Tóm tắt ngắn `< 80` dòng cho đầu mỗi phiên *(không trùng lặp TODO)* | [docs/HANDOFF.md](./docs/HANDOFF.md) |
| **Hướng dẫn AI Agent** | Điểm vào chuẩn hóa (`<= 120` dòng) & bản đồ `.agents/` (`Rules`/`Skills`/`Hooks`) | [AGENTS.md](./AGENTS.md) |

- **Kho tài liệu lịch sử (giữ nguyên tại chỗ):** Đặc tả [`docs/specs/`](./docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md), kế hoạch từng lát cắt `docs/plans/`, báo cáo cổng kiểm chứng [`docs/benchmarks/`](./docs/benchmarks/v1.0.x-hardening-gate-report.md), hướng dẫn OAuth [`docs/guides/`](./docs/guides/google-drive-oauth-setup.md) và bằng chứng UI v2.1 tại `docs/design/ui-v2.1/`.

---

## Nguyên tắc An toàn & Đóng góp

- **Zero-Secret Exposure:** Tuyệt đối không đọc, in ra terminal/log hay commit `.env.local`, `src-tauri/gen/android/keystore.properties`, `*.jks`, `*.keystore`, hoặc token OAuth.
- **Bảo vệ dữ liệu học tập cục bộ:** `data/` được `.gitignore` loại trừ hoàn toàn; không chạy `adb uninstall` hoặc `adb shell pm clear` trên thiết bị thật khi chưa có sự đồng ý rõ ràng của Product Owner.
- **Quy trình thay đổi:** Issue → nhánh riêng → [PR](./.github/PULL_REQUEST_TEMPLATE.md) → CI và đánh giá độc lập → trưởng nhóm duyệt. Áp dụng điều kiện PO ở trên nếu thuộc nhóm cần chấp thuận.
