# Hướng dẫn Đóng góp (`CONTRIBUTING.md`)

Cảm ơn bạn đã quan tâm đến **Anesthesia Study Hub RS**. Kho phát triển chính thức và duy nhất là [`nqquang1412/anesthesia-study-hub`](https://github.com/nqquang1412/anesthesia-study-hub).

## 1. Quy ước chung
- **Ngôn ngữ (`PO-20`):** Trao đổi trên Issue/PR, tài liệu và giao diện ưu tiên **tiếng Việt**, giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh (`FSRS-5`, `PDFium`, `SAF`, `OAuth`, `non-CDS`, `Telex`/`VNI`).
- **Không chia sẻ dữ liệu nhạy cảm:** Tuyệt đối **không** đăng tệp bí mật (`.env.local`, `keystore.properties`, `*.jks`, token OAuth), dữ liệu học tập cục bộ (`data/`), giáo trình PDF có bản quyền hay thông tin bệnh nhân thực tế (*PHI/PII*).
- **Chính sách giấy phép:** Xem [`LICENSE`](./LICENSE) (sử dụng cá nhân & học tập phi thương mại, kèm miễn trừ `non-CDS`).

## 2. Báo lỗi & Đề xuất ý tưởng
Trước khi mở mới, hãy tìm kiếm xem đã có phản hồi tương tự trong [Issues](https://github.com/nqquang1412/anesthesia-study-hub/issues) hay chưa, sau đó chọn đúng biểu mẫu trong `.github/ISSUE_TEMPLATE/`:
- **Báo lỗi (`bug_report.yml`):** Ghi rõ nền tảng (Windows / Android), phiên bản (`v0.7.0`), các bước tái hiện, kết quả mong đợi và thực tế.
- **Đề xuất tính năng (`feature_spec.yml`):** Mọi ý tưởng tính năng mới cần được Chủ dự án (`nqquang1412`) phê duyệt phạm vi trước khi mở nhánh triển khai.
- **Rà soát nội dung y khoa (`medical_content_review.yml`):** Luôn trích dẫn nguồn y văn và ngày đối chiếu rõ ràng; giữ vững ranh giới `non-CDS`.
- **Nợ kỹ thuật (`tech_debt.yml`):** Nêu rõ phạm vi ảnh hưởng và điều kiện kiểm chứng hoàn tác.

## 3. Luồng thay đổi mã nguồn (`Issue → Branch → PR`)
1. Xác minh `git remote -v` trỏ đúng `nqquang1412/anesthesia-study-hub`.
2. Tách nhánh riêng từ `main` (`feat/<id>-*`, `fix/<id>-*`, `docs/<id>-*`, `chore/<id>-*`). Không đẩy commit trực tiếp lên `main`.
3. Chạy bộ kiểm chứng phù hợp trên **Windows PowerShell 5.1** (dùng `;` và kiểm `$LASTEXITCODE`, không dùng `&&` hoặc `||`):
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
4. Tạo Pull Request theo [mẫu PR](./.github/PULL_REQUEST_TEMPLATE.md), ghi `Closes #<ID>`, đính kèm kết quả kiểm chứng thực tế trên SHA cuối cùng (tách rõ kết quả chạy cục bộ, Cloud CI và thiết bị thật).
5. **Chờ đánh giá độc lập & CI xanh:** Thay đổi thông thường cần đạt đủ check bắt buộc (gồm `ASH Architecture`) và biên bản review độc lập trên đúng SHA cuối.

## 4. Thay đổi nhạy cảm cần Chủ dự án chấp thuận trước (`Cổng 2`)
Bắt buộc xin phép Chủ dự án (`nqquang1412`) trước khi triển khai hoặc gộp bất kỳ thay đổi nào chạm tới:
- Kiến trúc tổng thể, tệp giấy phép `LICENSE`, quyền tự động hóa hoặc thao tác khó đảo ngược;
- `SQLite Schema v1` (`user_version = 1`), triggers bất biến `question_revisions` / `srs_review_logs`, ranh giới lưu trữ (`data/`, `<filesDir>/ash_data/`) và định dạng đồng bộ;
- Nội dung y khoa (`OSCE`, Sổ tay, công thức), quy tắc `non-CDS`, `Zero-PHI`, `0` CDN hoặc an toàn bộ gõ `Telex`/`VNI`;
- Bất biến Windows Portable / Android (`allowBackup="false"`, `extractNativeLibs="false"`, căn chỉnh ELF `16 KiB`), tăng phiên bản hoặc phát hành (`Releases`).

## 5. Tài liệu tham chiếu cho kỹ sư & AI Agents
- [`AGENTS.md`](./AGENTS.md) — Điểm vào chuẩn hóa và `6` bất biến kiến trúc.
- [`docs/RUNBOOK.md`](./docs/RUNBOOK.md) — Build, test, đóng gói Windows/Android, Local Git Hooks và chính sách QA artifacts.
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — Kiến trúc `5` Rust crates, `154` IPC commands và [bản đồ tra mã nguồn theo màn hình](./docs/ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình).
