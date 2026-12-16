# Mẫu Phiếu Đề xuất Chiến dịch Chuyên đề (`PITCH_TEMPLATE.md`)

**AI PO (`ash-po`)** đọc [`USER_CONTEXT.md`](./USER_CONTEXT.md), [`PRODUCT.md`](../PRODUCT.md), [`DECISIONS.md`](../DECISIONS.md), các Issue đã đóng và mã nguồn thực tế; **UX (`ash-ui-ux`)** xác nhận luồng thao tác trên `Red Magic Astra`; **Tổng Quản (`ash-team-lead`)** phản biện kỹ thuật và phân loại Cổng 2.

Mỗi **Chiến dịch Chuyên đề** (Tính năng *Vòng lặp ghi nhớ sâu* · Đại tu Giao diện Tablet Astra · Săn Điểm yếu/Hiệu năng/Độ bền) trình **`3–5` Pitch nổi bật nhất** đúng chuyên đề, xếp **Khuyến nghị `#1`** lên đầu, mỗi Pitch **`<= 20` dòng** cả trong Chat lẫn trên [Issue quyết định GitHub](../../.github/ISSUE_TEMPLATE/decision.yml). Riêng chuyên đề **Giao diện**, bắt buộc kèm **bản xem trước trực quan Trước → Sau** trước khi xin duyệt code.

---

## 1. Khuôn mẫu Chuẩn *(Dùng trong Chat & GitHub API)*

```markdown
[Chờ duyệt] [Ý tưởng] v1 · <Kết quả cụ thể người học / ứng dụng nhận được>

**Đề nghị** <chọn gì, vì sao đáng làm ngay trong chuyên đề này>.
**Hiện tại** <tình huống thực tế + đường dẫn tệp/dòng bằng chứng>.
**Sau thay đổi** <thao tác Trước → Sau trên Astra dọc/ngang hoặc Windows + kết quả>.
**Phương án nhỏ hơn** <phương án gọn hơn & đánh đổi>.
**Giới hạn** <ngoài phạm vi> · <1–3 PR> · <Cổng 2: Không / Có (lý do)> · <hoàn tác>.
**Đội tự kiểm** <tiêu chí đo kiểm chính> và <ca lỗi / xoay màn hình>.
**Quyết định** Chọn trong Chat hoặc bình luận GitHub: `/duyet v1`, `/sua v1 <ý muốn sửa>`, `/hoan v1` hoặc `/loai v1`.
```

- Khi xin ngoại lệ **Cổng 2**, đổi `[Ý tưởng]` → `[Ngoại lệ]`, thay `/duyet` → `/chap-thuan`, nêu rõ phương án ít rủi ro nhất, tác động, cách khôi phục, liên kết phiếu gốc (và version + SHA nếu xin phát hành).
- Chỉ dùng tiền tố `[Chờ duyệt]` khi thật sự chờ Chủ dự án (`nqquanggmhs-boop`) chốt; tuyệt đối không hứa mức cải thiện chưa đo kiểm.

---

## 2. Ví dụ Minh họa · Ghi chú PDF chưa thành thẻ *(Issue #80)*

**Đề nghị** Thêm bộ lọc “Chưa có thẻ” trong tab Ghi chú của sách đang mở để chọn nhanh đoạn tạo Cloze trong phiên 5–10 phút.

**Hiện tại** [LibrarySidebar.tsx](../../src/features/library/LibrarySidebar.tsx) đã hiển thị số thẻ liên kết nhưng vẫn liệt kê toàn bộ đoạn, buộc người học tự dò trên sách dài.

**Sau thay đổi** Chạm “Chưa có thẻ”, chọn 1 đoạn và tạo Cloze như hiện có; lưu thành công thì đoạn rời danh sách lọc, hủy thì giữ nguyên.

**Phương án nhỏ hơn** Chỉ hiện bộ đếm tổng số đoạn chưa có thẻ (ít sửa hơn nhưng vẫn phải cuộn dò).

**Giới hạn** 1 PR Frontend (`ash-frontend-engineer`), không đổi SQLite Schema v1 hay FSRS · Cổng 2: Không · Hoàn tác bằng `git revert`.

**Đội tự kiểm** Xoay `Red Magic Astra` Dọc ↔ Ngang vẫn giữ trạng thái lọc; khi [truy vấn số thẻ](../../src/features/library/LibraryView.tsx) lỗi, báo chưa xác định thay vì coi mọi đoạn đều chưa có thẻ.

**Quyết định** `/duyet v1`, `/sua v1 <ý muốn sửa>`, `/hoan v1` hoặc `/loai v1`.
