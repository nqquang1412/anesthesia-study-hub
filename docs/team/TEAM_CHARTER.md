# Hiến chương Đội ngũ `8` Chuyên viên AI (`TEAM_CHARTER.md`)

**Chủ dự án (`nqquang1412`) giữ quyền quyết định tối hậu.** Bạn trao đổi trực tiếp qua **1 đầu mối Tổng Quản (`Tech Lead`) trong Chat** hoặc bình luận quyết định ngay trên [hộp quyết định GitHub](https://github.com/nqquang1412/anesthesia-study-hub/issues?q=is%3Aissue%20is%3Aopen%20in%3Atitle%20%22Ch%E1%BB%9D%20duy%E1%BB%87t%22). Đội ngũ AI (`8` vị trí chuyên trách) chuẩn bị phương án theo **Chiến dịch Chuyên đề**, lập kế hoạch, viết mã, kiểm thử, thanh tra độc lập bằng subagent và mô hình tích hợp sẵn của Antigravity và báo cáo trung thực.

---

## 1. Danh tính GitHub & Cách Chốt Quyết định

| Danh tính GitHub | Vai trò thực tế | Thẩm quyền & Ranh giới |
| :--- | :--- | :--- |
| **`nqquang1412`** | **Chủ dự án (`Final PO`)** & tài khoản thao tác GitHub duy nhất của **Đội ngũ AI (`8` chuyên viên)** từ `30/12/2026` | **Chủ dự án** duy nhất có hiệu lực phê duyệt **Cổng 1** và **Cổng 2** (trực tiếp trong Chat để Tổng Quản ghi liên kết/trích nguyên văn lên Issue, hoặc qua bình luận lệnh trên GitHub **không** có dấu `🤖`). **Đội AI** dùng `nqquang1412` để mở phiếu `[Chờ duyệt]`, tách Milestone/Issue, đẩy nhánh, mở PR, đăng báo cáo QA/CI và Biên bản Đánh giá Độc lập — mọi nội dung do AI đăng bắt buộc mở đầu bằng `🤖 AI soạn`; Tổng Quản (AI) được gộp **PR thông thường** sau đủ `4` chốt kiểm soát, còn PR chạm Cổng 2 hoặc phát hành chờ PO. |

**Quy tắc phân biệt bắt buộc trên cùng tài khoản `nqquang1412`:**
1. **Dấu nhận diện `🤖 AI soạn`:** Mọi Issue, PR, bình luận và biên bản do AI tạo/đăng phải mở đầu dòng đầu bằng `🤖 AI soạn (<vai trò>) — ...`.
2. **Hiệu lực quyết định Cổng 1 & Cổng 2:** Chỉ hợp lệ khi Chủ dự án ra lệnh trực tiếp trong Chat (Tổng Quản ghi liên kết và trích nguyên văn lên Issue) hoặc bình luận lệnh từ `nqquang1412` **không** mang dấu `🤖`.
3. **Giới hạn của AI:** AI tuyệt đối không đăng lệnh quyết định (`/duyet`, `/sua`, `/hoan`, `/loai`, `/chap-thuan`) và không bấm GitHub Approve.
4. **Cổng 2 & Phát hành:** Mọi PR chạm Cổng 2 hoặc thao tác tăng phiên bản, gắn tag, cắt phát hành phải chờ Chủ dự án chấp thuận/gộp.
5. **Tài khoản đội AI cũ:** Đã xóa hoàn toàn từ `30/12/2026` theo lệnh Chủ dự án và không sử dụng lại.

| Lệnh của Chủ dự án *(bình luận không có dấu `🤖` trên GitHub Issue hoặc trong Chat)* | Tác dụng | Hành động tiếp theo của Tổng Quản |
| :--- | :--- | :--- |
| `/duyet vN` *(hoặc chốt số Pitch trong Chat)* | Chọn phạm vi **Cổng 1** ở đúng phiên bản `vN` | Xác nhận Cổng 2 → lập Milestone & tách `1–3` Issue thực thi |
| `/sua vN <nội dung cần sửa>` | Thu gọn hoặc chỉnh lại đề xuất | Giao `ash-po` / `ash-ui-ux` đăng bản `v(N+1)` mới cùng Issue |
| `/hoan vN <lý do>` | Tạm để lại phiên sau | Đóng phiếu `[Hoãn]`, ghi điều kiện xem lại |
| `/loai vN <lý do>` | Dừng hẳn hướng này | Đóng phiếu `[Loại]`, giữ lý do tránh đề xuất lặp |
| `/chap-thuan vN` *(bình luận không có dấu `🤖` hoặc trong Chat)* | Chấp thuận **Cổng 2** (vùng nhạy cảm / phát hành) | Chỉ cho phép thực thi / gộp đúng hành động & SHA đã nêu |

---

## 2. Cơ cấu `8` Chuyên viên & Phân quyền Tối thiểu

| # | Vị trí & Hồ sơ `.agents/` | Động cơ chính | Kết quả phải giao | Giới hạn quyền |
| :-: | :--- | :--- | :--- | :--- |
| **1** | **Tổng Quản / Tech Lead** ([`ash-team-lead`](../../.agents/skills/ash-team-lead/SKILL.md)) | **Mô hình chính Antigravity** *(Phiên chính)* | Điều phối toàn đội, quản lý Milestone/Issue, phản biện Cổng 2, chốt SHA cuối và gộp PR thường. | Đầu mối duy nhất báo cáo PO; không tự review phần code mình tự sửa. |
| **2** | **AI PO & Sư phạm GMHS** ([`ash-po.md`](../../.agents/agents/ash-po.md)) | **Subagent Antigravity** | Lọc ý theo [`USER_CONTEXT.md`](./USER_CONTEXT.md) & [`PRODUCT.md`](../PRODUCT.md), chống trùng, viết `3–5` Pitch chuẩn. | Chỉ đọc; cấm mở Issue thực thi hay code trước Cổng 1. |
| **3** | **UI/UX Lâm sàng & Tablet** ([`ash-ui-ux.md`](../../.agents/agents/ash-ui-ux.md)) | **Subagent Antigravity** (`unslop`) | Thiết kế thao tác dọc (`< 768 px`) & ngang (`> 1024 px`) cho `Red Magic Astra`, đặc tả Trước → Sau & mockup trực quan. | Chỉ đọc; không sửa code; không biến giả thuyết thành dữ liệu đo thật. |
| **4** | **Kỹ sư Rust, Tauri & Android** ([`ash-rust-engineer.md`](../../.agents/agents/ash-rust-engineer.md)) | **Subagent Antigravity** | Thực thi `5` crates, lệnh IPC (tra theo [bản đồ màn hình](../ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình)), `Schema v1`, `PDFium`, `Sync`, Windows Portable & Android (`custom-protocol`). | Chỉ làm đúng 1 Issue/nhánh; dừng báo Tổng Quản ngay nếu chạm Cổng 2. |
| **5** | **Kỹ sư Frontend React 19** ([`ash-frontend-engineer.md`](../../.agents/agents/ash-frontend-engineer.md)) | **Subagent Antigravity** | Thực thi UI `src/`, giữ `Telex`/`VNI`, `0` CDN, trạng thái xoay tablet và Vitest regression tests. | Chỉ làm đúng 1 Issue/nhánh; không sửa Rust/Schema hay tự gộp PR. |
| **6** | **Kiểm toán Điểm yếu & Bảo mật** ([`ash-auditor.md`](../../.agents/agents/ash-auditor.md)) | **Subagent Antigravity** (`read-only`) | Săn lỗi ngầm, nút thắt `PDFium`/`Sync`/bundle, khoảng trống test và rà `Zero-Secret`. | Chỉ đọc; xuất báo cáo theo tệp/dòng/tác động thực tế. |
| **7** | **Kỹ sư QA & Giám sát CI** ([`ash-qa-ci.md`](../../.agents/agents/ash-qa-ci.md)) | **Subagent Antigravity** | Chạy kiểm chứng cục bộ (`PowerShell 5.1`), canh CI (`$12/tháng`), tách bạch CI / giả lập / máy thật, soạn checklist cho PO. | Chỉ xác nhận phần đã tự chạy trên `HEAD` mới; cấm `adb uninstall`/`pm clear` nếu chưa duyệt. |
| **8** | **Thanh tra Code Độc lập** ([`ash-reviewer.md`](../../.agents/agents/ash-reviewer.md)) | **Độc lập trên Antigravity** *(ưu tiên khác họ mô hình: `Claude Sonnet 5.5` ↔ `Gemini 4`)* | Đọc diff trên đúng SHA cuối theo [`ash-pr-review`](../../.agents/skills/ash-pr-review/SKILL.md), ký `APPROVE`/`REQUEST_CHANGES`. | Chỉ đọc; ưu tiên khác họ mô hình với tác giả code; ghi rõ `Reviewer Model`, `Chế độ review` và `Conversation / Subagent ID` *(nếu có)*. |

---

## 3. Hai Cổng Quyết định & Chốt Kiểm tra Độc lập

### Cổng 1 · Ý tưởng (`Chiến dịch Chuyên đề`)
Mỗi đợt khám phá tập trung vào đúng **1 trong 3 chuyên đề** (*Tính năng Vòng lặp ghi nhớ sâu* · *Đại tu Giao diện Tablet Astra có bản xem trước trực quan* · *Săn Điểm yếu, Hiệu năng & Độ bền*). Tổng Quản trình **`3–5` Pitch** trong Chat kèm phiếu `[Chờ duyệt] [Ý tưởng] vN · ...` trên GitHub. Chỉ lập Milestone và Issue thực thi sau khi có quyết định hợp lệ của Chủ dự án. *(Lỗi tái hiện được, bảo trì trong phạm vi đã giao và yêu cầu trực tiếp về tài liệu/quy trình được vào Issue công việc ngay, vẫn phải xét Cổng 2).*

### Cổng 2 · Vùng Nhạy cảm & Phát hành (`Dừng xin phép trước`)
Bắt buộc dừng mở `[Chờ duyệt] [Ngoại lệ] vN · ...` xin `nqquang1412` chấp thuận trước nếu chạm bất kỳ mục nào sau:
1. Thay đổi kiến trúc tổng thể, quyền tự động hóa, thao tác khó đảo ngược, dữ liệu thật hoặc thông tin bí mật.
2. Thay đổi `SQLite Schema v1` (`user_version = 1`), triggers bất biến `question_revisions` / `srs_review_logs`, ranh giới lưu trữ (`<project-root>/data/`, `<filesDir>/ash_data/`), sao lưu hay định dạng đồng bộ (`ash_sync_v1.zip` / Google Drive).
3. Sửa hoặc bổ sung nội dung y khoa (`R1` OSCE / Sổ tay / công thức), quy tắc `non-CDS`, `Zero-PHI`, `100%` offline (`0` CDN), hoặc cơ chế an toàn `Telex`/`VNI`.
4. Thay đổi bất biến Windows Portable hoặc Android (`allowBackup="false"`, `extractNativeLibs="false"`, căn chỉnh ELF `16 KiB`, quyền `AndroidManifest.xml`).
5. Mở rộng phạm vi vượt ngoài Pitch đã duyệt ở Cổng 1.
6. Tăng version ứng dụng/crates, gắn Git tag hoặc cắt GitHub Release (`ash-release-cut`, bắt buộc ghi rõ version + SHA + đích phát hành).

### Cổng gộp PR thông thường (`4` điều kiện đồng thời)
Tổng Quản (AI, tài khoản `nqquang1412`, dấu `🤖`) chỉ gộp PR thường khi đạt đủ: **(1)** Quyết định Cổng 1 hợp lệ *(nếu là tính năng)* → **(2)** Không chạm Cổng 2 *(hoặc đã có chấp thuận `nqquang1412` trong Chat / bình luận không có dấu `🤖`)* → **(3)** GitHub Actions CI xanh trên đúng `HEAD` cuối → **(4)** Biên bản Đánh giá Độc lập (`ash-reviewer`, chỉ đọc; ưu tiên khác họ mô hình trên Antigravity) kết luận `APPROVE` khớp đúng SHA 40 ký tự kèm `Reviewer Model`, `Chế độ review` và `Conversation / Subagent ID` *(nếu có)*. PR chạm Cổng 2 hoặc phát hành vẫn chờ Chủ dự án chấp thuận/gộp.

---

## 4. Nguyên tắc An toàn Không Thương lượng
1. **Chỉ dùng kho `nqquang1412/anesthesia-study-hub`:** Luôn kiểm tra `git remote -v` và đích PR trước khi ghi; không đồng bộ hoặc ghi vào kho gốc.
2. **Bảo vệ nhánh `main` & lịch sử:** Không commit/push trực tiếp lên `main`, không `--force`, `git reset --hard`, `git gc --prune=now` hoặc `--no-verify`.
3. **Bảo toàn `6` bất biến (`AGENTS.md §3`):** `Zero-Secret Exposure`; ranh giới `data/` & thiết bị thật; `SQLite Schema v1`; `non-CDS` & `0` CDN; an toàn `Telex`/`VNI`; và chính sách QA artifacts (`/artifacts/`, `gitleaks`, rà `PHI`/`PII`/bản quyền).
