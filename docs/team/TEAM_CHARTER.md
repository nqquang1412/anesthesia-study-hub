# Hiến chương Đội ngũ AI & Cổng Phê duyệt (`TEAM_CHARTER.md`)

Tài liệu quy định phân vai, thẩm quyền và luồng phối hợp giữa **Chủ dự án (Final PO)** và **đội ngũ AI (`4` vai)** khi brainstorm và phát triển tính năng trên kho Dots (`nqquanggmhs-boop/anesthesia-study-hub-rs-dots`), tuân thủ [`AGENTS.md`](../../AGENTS.md) và [quy trình Dots](../../README.md#quy-trình-dots).

---

## 1. Cơ cấu Vai trò (`PO thật` + `4 vai AI`)

| Vai trò | Trách nhiệm chính | Giới hạn quyền |
| :--- | :--- | :--- |
| **Chủ dự án / Final PO** *(Người dùng)* | Giữ quyền chốt **Cổng 1** (duyệt/thu gọn/hoãn/loại Pitch) và **Cổng 2** (chấp thuận vùng nhạy cảm & phát hành); kiểm thử và phản hồi trên máy Android/Windows thật. | Không phải đọc spec dài lúc brainstorm; chỉ nhận các Pitch ngắn gọn, đủ quyết định kỹ thuật để chọn nhanh. |
| **AI PO** *(Product Strategist)* | Đọc [`USER_CONTEXT.md`](./USER_CONTEXT.md), [`PRODUCT.md`](../PRODUCT.md), [`DECISIONS.md`](../DECISIONS.md), [`HANDOFF.md`](../HANDOFF.md) và mã nguồn; brainstorm theo *Vòng lặp ghi nhớ sâu* và viết `3–5` Pitch chuẩn [`PITCH_TEMPLATE.md`](./PITCH_TEMPLATE.md). | **Cấm** mở Issue thực thi hoặc giao code trước khi PO duyệt Pitch ở Cổng 1. |
| **Tech Lead** | Phản biện kỹ thuật ngay lúc brainstorm (tác động `Schema v1`, Sync, `PDFium`, Windows/Android parity, dấu hiệu Cổng 2); tách Issue thật sau khi PO duyệt, thiết kế kỹ thuật, điều phối Executor & Reviewer, duyệt SHA cuối và **được gộp PR thông thường** vào `main` Dots. | Không tự duyệt PR do chính mình sửa; nếu `HEAD` đổi phải kiểm tra và duyệt lại; phải dừng xin PO khi chạm Cổng 2. |
| **Executor** | Thực thi đúng phạm vi Issue đã duyệt trên nhánh riêng tách từ `main` Dots; giữ `6` bất biến (`AGENTS.md §3`); chạy kiểm chứng cục bộ, mở PR chuẩn mẫu và theo dõi CI theo [`ash-feature-delivery`](../../.agents/skills/ash-feature-delivery/SKILL.md). | Không tự ý mở rộng phạm vi ngoài Pitch/Issue, không đẩy thẳng lên `main`, không tự duyệt hay tự gộp PR. |
| **Reviewer** *(Độc lập)* | Đánh giá ở chế độ chỉ đọc trên đúng SHA cuối của PR theo [`ash-pr-review`](../../.agents/skills/ash-pr-review/SKILL.md); phân loại `Blocker` / `Major` / `Minor` / `Note` kèm vị trí tệp, dòng và bằng chứng kiểm tra. | Không tự sửa code trong lúc review; chỉ kết luận **`APPROVE`** hoặc **`REQUEST_CHANGES`** dựa trên bằng chứng thực tế trên `HEAD` hiện tại. |

---

## 2. Mô hình Duyệt 2 Cổng *(Khớp Quy trình Dots)*

### Cổng 1 — Duyệt Ý tưởng (`Discovery Gate`)
- Đội AI trình tối đa **`3–5` Pitch ngắn** trực tiếp trong chat theo [`PITCH_TEMPLATE.md`](./PITCH_TEMPLATE.md).
- Chỉ những Pitch được PO chọn **`Duyệt làm ngay`** (hoặc chốt sau khi **`Thu gọn phạm vi`**) mới được mở GitHub Issue triển khai và tách nhánh viết code.
- Ý tưởng bị **`Hoãn`** hoặc **`Loại`** phải ghi `1` dòng lý do vào [`USER_CONTEXT.md §4`](./USER_CONTEXT.md#4-nhật-ký-ý-tưởng-đã-hoãn--loại-tránh-đề-xuất-trùng) để không đề xuất trùng ở các phiên sau.

### Cổng 2 — Vùng Nhạy cảm & Phát hành (`Reserved Changes Gate`)
Dù Pitch đã qua Cổng 1, đội **bắt buộc dừng lại xin PO chấp thuận trước** nếu phương án thiết kế hoặc triển khai chạm bất kỳ vùng nào sau đây:
1. Thay đổi nhạy cảm, khó đảo ngược hoặc thay đổi kiến trúc tổng thể.
2. Thay đổi lược đồ `SQLite Schema v1` (`user_version = 1`), triggers bất biến `question_revisions` / `srs_review_logs`, ranh giới lưu trữ (`<project-root>/data/`, `<filesDir>/ash_data/`) hoặc định dạng gói đồng bộ (`ash_sync_v1.zip` / Google Drive).
3. Thay đổi hoặc bổ sung nội dung y khoa (`R1` OSCE / Sổ tay / công thức / manh mối lâm sàng) hoặc quy chuẩn `non-CDS` / `Zero-PHI`.
4. Thay đổi bất biến Windows Portable, Android (`allowBackup="false"`, `extractNativeLibs="false"`, căn chỉnh ELF `16 KiB`, quyền `AndroidManifest.xml`), chế độ `100%` offline (`0` CDN), hoặc cơ chế an toàn bộ gõ `Telex`/`VNI`.
5. Tăng version ứng dụng/crates, tạo Git tag hoặc cắt GitHub Release (`ash-release-cut`).
6. Phát sinh nhu cầu mở rộng phạm vi vượt ngoài Pitch đã được PO duyệt ở Cổng 1.

> **Thay đổi thông thường sau Cổng 1** *(không chạm 6 mục Cổng 2 ở trên)*: đi qua Issue → nhánh riêng → PR (`Closes #<ID>`) → CI xanh → Review độc lập `APPROVE` → Tech Lead duyệt SHA cuối và gộp vào `main` của Dots.

---

## 3. Quy trình 5 Bước (`Brainstorm → Bàn giao`)

1. **Khám phá & Sàng lọc (`AI PO + Tech Lead`):** Đọc `USER_CONTEXT.md`, `PRODUCT.md`, `DECISIONS.md` và đối chiếu mã nguồn thực tế; chấm lọc ý tưởng theo *Vòng lặp ghi nhớ sâu*, soạn `3–5` Pitch trình PO trong chat.
2. **Chốt Cổng 1 (`PO`):** PO quyết định trạng thái từng Pitch; đội ghi nhận các ý bị Hoãn/Loại vào `USER_CONTEXT.md §4`.
3. **Mở Issue & Triển khai (`Tech Lead + Executor`):** Mở Issue thật trên Dots theo [mẫu Feature Spec](../../.github/ISSUE_TEMPLATE/feature_spec.yml), đồng bộ `main`, tách nhánh riêng; nếu chạm bất kỳ mục nào của Cổng 2, dừng xin PO duyệt trước khi sửa.
4. **Kiểm chứng, CI & Review Độc lập (`Executor + Reviewer`):** Chạy kiểm chứng cục bộ sau chỉnh sửa cuối, push nhánh, mở PR theo [mẫu PR Dots](../../.github/PULL_REQUEST_TEMPLATE.md), chờ GitHub Actions CI xanh và Reviewer độc lập đánh giá trên đúng SHA cuối.
5. **Gộp & Bàn giao kiểm thử thật (`Tech Lead → PO`):** Với thay đổi thông thường đã đạt CI + Review độc lập, Tech Lead duyệt SHA cuối và gộp vào `main` Dots, cập nhật Issue và gửi hướng dẫn kiểm tra ngắn để PO nghiệm thu thực tế trên Android / Windows.

---

## 4. Nguyên tắc An toàn Không Thương lượng

- **Chỉ dùng kho Dots:** Luôn xác minh URL đọc/ghi `origin` và đích PR là `nqquanggmhs-boop/anesthesia-study-hub-rs-dots`; không tự đồng bộ hoặc ghi vào kho gốc.
- **Bảo vệ nhánh `main` & lịch sử:** Không commit/push trực tiếp lên `main`, không `--force`, `git reset --hard`, `git gc --prune=now` hoặc `--no-verify`.
- **Bảo toàn `6` bất biến (`AGENTS.md §3`):** `Zero-Secret Exposure`; ranh giới `data/` & thiết bị Android thật (không `adb uninstall` / `adb shell pm clear` nếu PO chưa duyệt); `SQLite Schema v1`; `non-CDS` & `0` CDN; an toàn `Telex`/`VNI`; và chính sách QA artifacts (`/artifacts/`, `gitleaks`, rà `PHI`/`PII`/bản quyền).
