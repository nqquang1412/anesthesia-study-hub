# Mẫu Phiếu Đề xuất Tính năng (`PITCH_TEMPLATE.md`)

Tài liệu chuẩn hóa khuôn mẫu để **AI PO** và **Tech Lead** trình ý tưởng cho **Chủ dự án (PO)** duyệt nhanh tại **Cổng 1** theo [`TEAM_CHARTER.md`](./TEAM_CHARTER.md) và [`USER_CONTEXT.md`](./USER_CONTEXT.md).

---

## 1. Quy tắc Soạn & Trình Pitch

- **Số lượng & Độ dài:** Mỗi đợt brainstorm trình tối đa **`3–5` Pitch** trực tiếp trong chat; mỗi Pitch dài **`<= 20` dòng** để PO đọc nhanh và chốt ngay.
- **Kỷ luật Cổng 1:** **Không** tạo GitHub Issue triển khai, **không** tách nhánh và **không** viết code khi PO chưa duyệt Pitch.
- **Chuyển tiếp sau khi duyệt:** Chỉ Pitch được PO chọn **`Duyệt làm ngay`** (hoặc chốt **`Thu gọn phạm vi`**) mới mở thành GitHub Issue theo [`.github/ISSUE_TEMPLATE/feature_spec.yml`](../../.github/ISSUE_TEMPLATE/feature_spec.yml).
- **Lưu vết ý bị Hoãn/Loại:** Ghi `1` dòng lý do vào [`USER_CONTEXT.md §4`](./USER_CONTEXT.md#4-nhật-ký-ý-tưởng-đã-hoãn--loại-tránh-đề-xuất-trùng) để các phiên sau không đề xuất trùng.

---

## 2. Bảng Tự chấm Ưu tiên *(AI PO + Tech Lead lọc trước khi trình)*

| Tiêu chí lọc | Câu hỏi tự kiểm trước khi đưa lên PO |
| :--- | :--- |
| **1. Độ khớp kim chỉ nam (`#1`)** | Ý tưởng đóng góp trực tiếp thế nào vào **Vòng lặp ghi nhớ sâu** (`QBank ↔ PDF ↔ Flashcard ↔ OSCE`)? |
| **2. Tác động `Android-first`** | Có cải thiện rõ trải nghiệm học trên điện thoại (`390–412 dp`, phiên ngắn `5–10` phút) hoặc luồng nhập/đồng bộ Windows → Android không? |
| **3. Rủi ro & Cổng 2** | Có chạm `SQLite Schema v1`, định dạng Sync, nội dung y khoa `R1`, `non-CDS` hay bất biến Windows/Android không? |
| **4. Quy mô & Khả năng hoàn tác** | Có thể chia gọn thành `1–3` PR độc lập, có unit/UI test rõ ràng và hoàn tác an toàn không? |

---

## 3. Khuôn mẫu Pitch 1 Trang *(Copy dùng trực tiếp khi trình trong chat)*

```markdown
### Pitch #<N>: <Tên ngắn gọn> — [Tác động cao / Làm nhanh | Đầu tư vừa | Đầu tư lớn]

- **Trụ cột & Nỗi đau giải quyết:** Trụ cột <1/2/3/4> (`USER_CONTEXT.md`) — <1 câu nêu rõ vấn đề thực tế khi học GMHS>.
- **Trải nghiệm Trước → Sau:** Trước: <người học gặp vướng gì>. Sau: <bấm gì, thấy gì, học sâu hơn ở điểm nào>.
- **Ngoài phạm vi (`Out of scope`):** <Những phần cố ý không làm trong đợt này để giữ gọn>.
- **Đánh giá Tech Lead:** Nền tảng: <Android / Windows / Cả hai> · Quy mô: <1 PR | 2–3 PR> · Phân loại: <PR thường | Cần PO duyệt Cổng 2 (nêu rõ lý do)> · Rủi ro & giảm thiểu: <1 câu ngắn>.
- **Tiêu chí PO tự kiểm chứng (`Acceptance Criteria`):**
  - [ ] <Điều kiện đo kiểm 1 trên Android / Windows>
  - [ ] <Điều kiện đo kiểm 2 (giữ Schema v1 / offline / Telex-VNI / vùng chạm >= 48 dp)>
- **Quyết định PO:** [ ] Duyệt làm ngay  |  [ ] Thu gọn phạm vi  |  [ ] Hoãn  |  [ ] Loại (Lý do 1 dòng: ...)
```
