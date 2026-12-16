---
name: ash-campaign
description: Mở Chiến dịch Chuyên đề khám phá ý tưởng theo 1 trong 3 trọng tâm (Tính năng Vòng lặp ghi nhớ sâu, Đại tu Giao diện Tablet Astra, hoặc Săn Điểm yếu/Hiệu năng/Bảo mật) cho đội 8 chuyên viên.
---

# Quy trình Chiến dịch Chuyên đề (`ash-campaign`)

Sử dụng kỹ năng này khi Chủ dự án phát lệnh mở một đợt tìm ý tưởng hoặc cải tiến sản phẩm theo đúng **1 chuyên đề trọng tâm** mỗi đợt.

## 1. Ba Chuyên đề & Đội hình Quét Song Song

| Chuyên đề | Trọng tâm đào sâu | Chuyên viên chủ lực (chạy song song) | Yêu cầu bắt buộc của đầu ra |
| :--- | :--- | :--- | :--- |
| **1. Tính năng (*Vòng lặp ghi nhớ sâu*)** | Nối liền `QBank ↔ PDF ↔ Flashcard ↔ OSCE`, phiên `5–10` phút trên tablet Astra (`USER_CONTEXT.md`). | `ash-po` + `ash-ui-ux` + phản biện từ `ash-rust-engineer` (chế độ đọc) | Nêu rõ bước học **Trước → Sau**, lợi ích ghi nhớ sâu và dấu hiệu Cổng 2 (nếu chạm DB/y khoa). |
| **2. Đại tu Giao diện (*UI/UX Tablet Astra*)** | Công thái học dọc (`< 768 px`) & ngang (`> 1024 px`), vùng chạm `>= 48 dp`, tương phản UI v2, bỏ dấu hiệu giao diện thô. | `ash-ui-ux` + `ash-frontend-engineer` (chế độ đọc) | **Bắt buộc** kèm đặc tả **Trước → Sau** và bản xem trước UI trực quan (`generative_ui` / wireframe) trước khi duyệt code. |
| **3. Săn Điểm yếu (*Kỹ thuật, Hiệu năng & Độ bền*)** | Rò rỉ trạng thái xoay màn hình, hiệu năng `PDFium`/`Sync`, bundle JS, thiếu test, nợ kỹ thuật `RUNBOOK.md §5`. | `ash-auditor` (`gpt-6.1-sol` `read-only`) + `ash-qa-ci` | Nêu rõ tệp/dòng bằng chứng, mức độ ảnh hưởng thực tế và cách vá gọn `1–2` PR. |

## 2. Quy trình `5` Bước Thực thi Chiến dịch

1. **Lập danh sách cấm đề xuất trùng:**
   - Đọc [`docs/team/USER_CONTEXT.md`](../../../docs/team/USER_CONTEXT.md) (đặc biệt Mục 4), [`docs/DECISIONS.md`](../../../docs/DECISIONS.md) (Mục 3: loại trừ vĩnh viễn và `D1–D3`) và tra GitHub Issues đã đóng/đang mở (`gh issue list --state all --limit 40`).
2. **Quạt chạy song song các chuyên viên:**
   - Gọi `invoke_subagent` song song cho các chuyên viên tương ứng của chuyên đề (nếu chạy `gpt-6.1-sol` cho `ash-auditor`, viết prompt ra tệp tạm trong scratch).
   - Truyền danh sách cấm trùng + phạm vi mã nguồn cần soi để các chuyên viên trả về bằng chứng tệp/dòng thật.
3. **Tổng Quản phản biện & gạn lọc:**
   - Đối chiếu với `6` bất biến (`AGENTS.md §3`) và ranh giới Cổng 2.
   - Loại bỏ đề xuất mơ hồ, không đo kiểm được hoặc làm phình kiến trúc; giữ **`3–5` đề xuất sắc bén nhất** đúng chuyên đề, xếp **Khuyến nghị `#1`** lên đầu.
4. **Đóng gói chuẩn [`PITCH_TEMPLATE.md`](../../../docs/team/PITCH_TEMPLATE.md):**
   - Mỗi Pitch `<= 20` dòng, có **Phương án nhỏ hơn**, **Ngoài phạm vi**, ước lượng `1–3` PR, đánh giá Cổng 2 và `2` tiêu chí tự kiểm (kèm ca lỗi / xoay màn hình).
   - Nếu là chuyên đề **Đại tu Giao diện**, trình kèm bản phác UI trực quan để Chủ dự án phản hồi ngay trên thiết kế.
5. **Trình Cổng 1 & đồng bộ GitHub:**
   - Trình danh sách `3–5` Pitch ngay trong khung Chat **và** mở phiếu `[Chờ duyệt] [Ý tưởng] v1 · ...` trên GitHub bằng tài khoản `jimmyngo1412-sv` (theo `.github/ISSUE_TEMPLATE/decision.yml`).
   - Dừng tuyệt đối ở Cổng 1 — không tạo Issue thực thi, không tách nhánh, không viết code trước khi `nqquanggmhs-boop` chốt chọn.
