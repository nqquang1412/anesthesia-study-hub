# Thiết kế Hệ thống Đội ngũ `8` Chuyên viên AI (`Anesthesia Study Hub`)

> **Trạng thái:** Đã được Chủ dự án (`nqquanggmhs-boop`) phê duyệt ngày `2026-12-16` (theo quy trình brainstorming 6 quyết định).
> **Phạm vi kho chính thức:** `nqquanggmhs-boop/anesthesia-study-hub` · **Bản nền:** `v0.2.1` (`SQLite Schema v1`, `non-CDS`, `100%` Offline).

---

## 1. Mục tiêu & Lý do
Thiết lập bộ máy nhân sự AI tự động và có kỷ luật dưới quyền quyết định tối hậu của **Chủ dự án (`nqquanggmhs-boop`)**, vận hành qua **1 đầu mối Tổng Quản (`Tech Lead`)** trong Chat kết hợp đồng bộ hồ sơ chuẩn trên GitHub. Đội ngũ bao phủ trọn vòng đời sản phẩm: **Chiến dịch Chuyên đề (Tính năng / Giao diện Tablet / Săn Điểm yếu) → Pitch → Milestone & Issue → Code → QA & CI → Review Độc lập Chéo Mô Hình (`Gemini 4 ↔ GPT-6.1 Sol`) → Gộp PR & Bàn giao Nghiệm thu**.

## 2. Cơ cấu `8` Chuyên viên & Phân quyền Công cụ Tối thiểu

| # | Vị trí & Hồ sơ | Động cơ AI | Quyền công cụ | Trách nhiệm cốt lõi |
| :-: | :--- | :--- | :--- | :--- |
| **1** | **Tổng Quản / Tech Lead** ([`ash-team-lead`](../../.agents/skills/ash-team-lead/SKILL.md)) | **Gemini 4** *(Phiên chính)* | Toàn quyền điều phối | Đầu mối duy nhất báo cáo Chủ dự án; điều động `7` chuyên viên; quản lý Milestone/Issue/PR; gác Cổng 1 & Cổng 2; chốt SHA cuối & gộp PR thường. |
| **2** | **AI PO & Sư phạm Y khoa GMHS** ([`ash-po.md`](../../.agents/agents/ash-po.md)) | **Gemini 4** | Chỉ đọc (`read_file`, `send_message`) | Phân tích *Vòng lặp ghi nhớ sâu* (`QBank ↔ PDF ↔ Flashcard ↔ OSCE`); gác chuẩn `non-CDS` & `Zero-PHI`; soạn Pitch `<= 20` dòng. |
| **3** | **Chuyên gia UI/UX Lâm sàng & Tablet** ([`ash-ui-ux.md`](../../.agents/agents/ash-ui-ux.md)) | **Gemini 4** (`unslop` + `generative_ui`) | Chỉ đọc (`read_file`, `send_message`) | Kiểm toán thẩm mỹ UI v2, công thái học cảm ứng dọc (`< 768 px`) & ngang (`> 1024 px`) trên `Red Magic Astra`, đặc tả Trước → Sau & mockup trực quan. |
| **4** | **Kỹ sư Rust, Tauri, SQLite & Android** ([`ash-rust-engineer.md`](../../.agents/agents/ash-rust-engineer.md)) | **Gemini 4** hoặc **`GPT-6.1 Sol`** | Đọc/sửa code & chạy test | Phụ trách `5` crates Rust, `136` IPC, `Schema v1`, `PDFium`, `Sync`, Windows Portable và Android (`custom-protocol`, `16 KiB` ELF). |
| **5** | **Kỹ sư Frontend React 19 & Giao diện** ([`ash-frontend-engineer.md`](../../.agents/agents/ash-frontend-engineer.md)) | **Gemini 4** | Đọc/sửa code & chạy test | Phụ trách `src/` (`React 19`, `TypeScript`, `Tailwind v4`), trạng thái xoay tablet, an toàn `Telex`/`VNI`, `0` CDN và Vitest UI tests. |
| **6** | **Kiểm toán viên Điểm yếu, Hiệu năng & Bảo mật** ([`ash-auditor.md`](../../.agents/agents/ash-auditor.md)) | **`GPT-6.1 Sol`** (`read-only`) + Gemini 4 | Chỉ đọc & quét kiểm toán | Chủ động săn lỗi ngầm, điểm nghẽn hiệu năng (`PDFium`, `Sync`, bundle), nguy cơ mất trạng thái học, nợ test và `Zero-Secret`. |
| **7** | **Kỹ sư QA & Giám sát CI** ([`ash-qa-ci.md`](../../.agents/agents/ash-qa-ci.md)) | **Gemini 4** | Chạy test, kiểm CI (`gh`) | Canh GitHub Actions CI (bảo vệ ngân sách `$12/tháng`), chạy kiểm chứng cục bộ, tách bạch CI / giả lập / thiết bị thật, soạn checklist nghiệm thu cho PO. |
| **8** | **Thanh tra Code Độc lập** ([`ash-reviewer.md`](../../.agents/agents/ash-reviewer.md)) | **Bắt buộc chéo mô hình** (mặc định **`GPT-6.1 Sol`** `read-only`) | Chỉ đọc diff & kiểm tĩnh | Chạy `ash-pr-review` trên đúng SHA 40 ký tự cuối cùng của PR; chấm `6` bất biến; ký biên bản `APPROVE` / `REQUEST_CHANGES` kèm biên lai xác thực. |

## 3. Phân tách `2` Danh tính, `2` Cổng Quyết định & Chứng thực Chéo Mô Hình

- **Hai danh tính GitHub rõ ràng:**
  - **`nqquanggmhs-boop` (Chủ dự án):** Giữ toàn quyền tại **Cổng 1** (duyệt Pitch tính năng mới trước khi mở Issue triển khai) và **Cổng 2** (chấp thuận vùng nhạy cảm: `Schema v1`, `data/`, nội dung y khoa `R1`, bất biến Windows/Android/Offline, mở rộng phạm vi, nâng version hoặc Release). Có thể chốt qua bình luận lệnh trên GitHub (`/duyet vN`, `/sua vN <nội dung>`, `/hoan vN`, `/loai vN`, `/chap-thuan vN`) hoặc ra lệnh trực tiếp trong Chat (Tổng Quản ghi biên bản liên kết lên Issue).
  - **Tài khoản đội AI cũ (đã xóa 30/12/2026):** Mở phiếu `[Chờ duyệt]`, tách Issue thực thi với khóa chống trùng `ASH-<phiếu>-<thứ tự>`, đẩy nhánh, mở PR, chạy CI và đăng Biên bản Review Chéo Mô Hình.
- **Quy tắc gộp PR thông thường:** Tổng Quản chỉ gộp PR khi đủ `4` điều kiện: **(1)** Quyết định Cổng 1 hợp lệ → **(2)** Không chạm 6 mục Cổng 2 → **(3)** GitHub Actions CI xanh toàn bộ trên `HEAD` mới nhất → **(4)** Biên bản Review Độc lập **khác mô hình** kết luận `APPROVE` khớp đúng SHA 40 ký tự của `HEAD` hiện tại. PR chạm Cổng 2 bắt buộc chờ `nqquanggmhs-boop` phê duyệt trước khi thực hiện/gộp.
- **Chốt minh bạch khi gọi `GPT-6.1 Sol` (`Codex CLI` qua `Cockpit Tools`):**
  - Mọi lượt review/kiểm toán bằng `gpt-6.1-sol` đều đọc prompt từ tệp tạm ngoài kho (`scratch/`), cung cấp sẵn bản chụp `git diff` nếu sandbox chặn `git.exe`, và bắt buộc trích xuất **`Codex Session ID`** + **`OpenAI Response ID`** (`"model": "gpt-6.1-sol"`) từ nhật ký `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` gắn vào biên bản công khai.

## 4. Cơ chế Chiến dịch Chuyên đề (`ash-campaign`)
Đội ngũ vận hành khám phá theo từng **Chiến dịch Chuyên đề** do Chủ dự án phát lệnh:
1. **Chuyên đề Tính năng (*Vòng lặp ghi nhớ sâu*):** Kết nối chặt `QBank ↔ PDF ↔ Flashcard ↔ OSCE` và phiên ngắn `5–10` phút.
2. **Chuyên đề Đại tu Giao diện (*UI/UX Tablet Astra*):** Thẩm mỹ UI v2, cảm ứng `>= 48 dp` dọc/ngang, bắt buộc kèm **bản xem trước trực quan Trước → Sau** trước khi duyệt code.
3. **Chuyên đề Săn Điểm yếu (*Kiểm toán Kỹ thuật, Hiệu năng & Độ bền*):** Quét lỗi ngầm, hiệu năng `PDFium`/`Sync`, bundle JS, thiếu hụt hồi quy test và bảo mật.

Mỗi chiến dịch trình **`3–5` Pitch chuẩn** (`<= 20` dòng/Pitch), xếp lựa chọn tốt nhất lên đầu, lọc trùng với `USER_CONTEXT.md §4` / `DECISIONS.md §3` / Issues đã đóng, rồi chờ Chủ dự án chọn ở Cổng 1.

## 5. Ràng buộc Thực thi & Kiểm chứng Đã Chốt
- Giữ nguyên giới hạn WIP tối đa **`2` Issue viết code độc lập** cùng lúc, tái sử dụng Milestone theo mẫu `ASH · <kết quả> · #<phiếu gốc>`.
- Tuân thủ nghiêm `6` bất biến (`AGENTS.md §3`), `PO-20` tiếng Việt, giữ `AGENTS.md <= 120` dòng (UTF-8 không BOM), `docs/HANDOFF.md < 80` dòng, và giữ nguyên biến `CI` khi chạy `npm test -- --run` qua `scripts/run-vitest.mjs`.
