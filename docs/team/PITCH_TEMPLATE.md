# Viết phiếu để chủ dự án quyết định ngay trên GitHub

AI PO đọc [hồ sơ người học](./USER_CONTEXT.md), [giới hạn sản phẩm](../PRODUCT.md), [quyết định cũ](../DECISIONS.md), Issue và mã liên quan. UX xác nhận luồng hiện tại. Tech Lead ước lượng và phân loại [hai cổng](./TEAM_CHARTER.md). Chọn tối đa ba ý nổi bật, mỗi ý một [Issue quyết định](../../.github/ISSUE_TEMPLATE/decision.yml), tối đa 20 dòng nội dung khi tạo bằng API.

Xếp trước những ý giúp khép vòng **QBank → PDF → thẻ nhớ → ôn lại**, có bằng chứng cụ thể, có thể thử trên Astra dọc và ngang, ít rủi ro và dễ hoàn tác. Nêu rõ giả thuyết. Không hứa mức cải thiện chưa đo. Tìm cả phiếu hoãn, loại và việc đã gộp để tránh lặp.

## Mẫu dùng qua API hoặc khi tạo thủ công

```markdown
[Chờ duyệt] [Ý tưởng] v1 · <kết quả người học nhận được>

**Đề nghị** <chọn gì, vì sao đáng làm bây giờ>.
**Hiện tại** <tình huống và liên kết đến bằng chứng>.
**Sau thay đổi** <thao tác và kết quả trên thiết bị>.
**Phương án nhỏ hơn** <đánh đổi>.
**Giới hạn** <loại trừ> · <1–3 PR> · <Cổng 2 và lý do> · <hoàn tác>.
**Đội tự kiểm** <tiêu chí quan sát được> và <ca lỗi>.
**Quyết định** Bình luận /duyet v1, /sua v1 <ý muốn sửa>, /hoan v1 hoặc /loai v1.
```

Dùng dòng đầu làm tiêu đề. Khi xin ngoại lệ, đổi `[Ý tưởng]` thành `[Ngoại lệ]` và thay `/duyet` bằng `/chap-thuan`. Ghi hành động cụ thể, rủi ro, phương án giữ nguyên hiện trạng, cách phục hồi và liên kết phiếu gốc. Khi xin phát hành, ghi cả SHA và phiên bản. Chỉ dùng tiền tố `[Chờ duyệt]` khi thật sự cần quyết định.

## Ví dụ giả định · Ghi chú PDF chưa thành thẻ

**Đề nghị** Thêm bộ lọc “Chưa có thẻ” cho sách đang mở để chọn nhanh một đoạn cần ôn.

**Hiện tại** [Thanh bên](../../src/features/library/LibrarySidebar.tsx) đã hiện số thẻ theo đoạn. Người học vẫn phải dò toàn bộ danh sách.

**Sau thay đổi** Chạm bộ lọc, tạo Cloze như hiện tại. Sau khi lưu thành công, đoạn vừa xử lý rời danh sách đã lọc. Hủy thì giữ nguyên.

**Phương án nhỏ hơn** Chỉ hiện số đoạn chưa có thẻ. Vẫn phải cuộn tìm.

**Giới hạn** Một PR giao diện, không đổi lưu trữ hay FSRS. Hoàn tác bằng revert PR. Xét lại Cổng 2 nếu cần thay dữ liệu.

**Đội tự kiểm** Xoay Astra vẫn giữ bộ lọc. Khi [truy vấn số thẻ](../../src/features/library/LibraryView.tsx) lỗi, báo chưa xác định, không coi mọi đoạn là chưa có thẻ.

**Quyết định** Bình luận `/duyet v1`, `/sua v1 <ý muốn sửa>`, `/hoan v1` hoặc `/loai v1`.
