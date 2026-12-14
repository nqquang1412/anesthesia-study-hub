# Điều kiện nghiệm thu và thang điểm

> [Wave 6 · 14/12/2026](wave-6/REPORT.md). Đã tối ưu Thiết lập phiên học và Cài đặt theo lựa chọn của PO. Đạt kiểm thử Windows, Android giả lập và hồi quy Wave 0–5. Chưa commit, push hay phát hành.

> [Chốt Wave 5 cho sử dụng cá nhân · 14/12/2026](wave-5/close/REPORT.md). G3, G5 đạt phạm vi PO duyệt. G6 đạt theo hai phiếu nội bộ cùng do Codex chấm. Không có hai người đánh giá độc lập hoặc quan sát người học. Đây là mốc trước Wave 6.

**[Kết quả Wave 5 sau vá](wave-5/recheck/REPORT.md) · Mốc trước khi chấm nội bộ.** [Phiếu A/B](wave-5/review.html) dành cho hai lượt độc lập. Điểm nội bộ được báo riêng và giữ nguyên mốc lịch sử. Giữ nguyên [rubric gốc, mục 2.4, 3 và 8.1](../../../review/ui-ux-audit.md). Không đổi trọng số theo kết quả. Rubric 9 chiều đã có cả Desktop và Android nên không cần gộp thêm thang phụ. Tiêu chí an toàn, khả năng tiếp cận và hiệu suất được theo dõi độc lập. Các số về prototype là bằng chứng khả thi, không phải điểm sản phẩm.

## Sổ điểm trước can thiệp

Cột lần lượt là bố cục (15), hierarchy (15), chữ (10), spacing/căn hàng (10), màu/tương phản (10), mật độ (10), nhất quán (10), workflow (15), bản sắc học tập (5). Dấu phẩy là dấu thập phân.

| Nhóm | Bố cục | Cấp | Chữ | Căn | Màu | Mật | Nhất quán | Luồng | Bản sắc | Tổng | Trọng số |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| QBank/Exam |9,7|10,7|8|6,7|8,5|6,7|7|8,4|4,5|70,2|25%|
| PDF/Studio |10|11|9|6|8|7|7|9|4|71|20%|
| Tổng quan/Setup |10|10|8|7|8|7|6|10|4|70|15%|
| Thẻ |10|11|8|7|8|7|7|10|4|72|15%|
| OSCE/Sổ tay |9|9|8|6|8|7|6|8|4|65|10%|
| Shell/Palette |11|10|8|7|8|8|6|10|4|72|10%|
| Cài đặt |12|10|8|8|9|7|7|9|3|73|5%|
| Android riêng |9|10|8|6|8|6|7|8|4|66|—|

QBank giữ 70% Tutor/Split (71,5) và 30% Exam/Review (67). Dùng quy tắc làm tròn bảng cũ để so. Tổng đóng góp hiển thị 17,55 + 14,20 + 10,50 + 10,80 + 6,50 + 7,20 + 3,65 = **70,40**. Không coi tỷ lệ Tutor/Exam là telemetry. Design System 82 và Responsive 72 là hai mốc riêng, thiếu breakdown. Lần sau chấm lại R1 và ứng viên bằng cùng rubric cho hai trục này, ghi riêng chênh với lần chấm cặp và mốc công bố cũ. Không suy ra điểm từng chiều bị thiếu.

Khi chấm lại ghi mỗi tiêu chí bằng số trong trần, mô tả mức trừ, ID task và cặp ảnh/traces. Bố cục dựa trên diện tích hữu dụng, cấp bậc dựa trên việc tìm đúng CTA, chữ dựa trên glyph, scale và độ dài dòng, căn theo lưới, màu theo tỷ lệ đo, mật độ theo lượng nội dung đọc được, nhất quán theo trạng thái và token, luồng theo hoàn thành và sai thao tác, bản sắc theo việc giữ ngôn ngữ ASH. Thiếu bằng chứng ghi **Unverified** và để trống tổng thay vì tự điền. Hai lượt đánh giá độc lập với cùng ma trận. Lưu điểm riêng và biên bản xử lý bất đồng trước tổng hợp.

## Cổng chặn độc lập với điểm

| ID | Đòi hỏi trên ứng viên | Bằng chứng tối thiểu |
|---|---|---|
| G0 An toàn | 0 P0 xác nhận còn mở. Không kết thúc chủ động bằng một click, không xóa/khôi phục/reset thiếu bảo vệ đúng mức. Hủy không ghi nghiệp vụ ngoài các thao tác đã hoàn tất. | Chuỗi trước, mở, hủy, mở lại, xác nhận và timeout. Nhật ký số IPC và so dữ liệu kho QA. |
| G1 Hành vi | Không mất tính năng quan trọng hoặc regression nghiêm trọng. Exam thật/nháp cách ly đầy đủ, 0 ghi lịch khi Cram/nháp, 0 chấm trùng. | Test functional, log đã lọc, so số bản ghi và nguyên vẹn question_revisions. |
| G2 Không gian | Không mất nội dung hoặc hành động mà thiếu đường tiếp cận. Không có cuộn ngang document. Không cắt nhãn quan trọng. Reveal và bốn mức ở trong vùng dùng được tại cỡ chuẩn. Khi IME hoặc zoom lớn, focus và đường tới lệnh phải cuộn tới được. | Ảnh kèm rect, điểm nhận chạm và thao tác tới cuối bài dài. Gồm 3 theme và biên ±1 px. |
| G3 Tiếp cận | Phím tắt đúng đích, Tab không kẹt, focus không bị che, IME và input không kích shortcut, có đường không kéo. Chữ thường ≥4,5:1, chữ lớn ≥3:1, chỉ báo điều khiển quan trọng ≥3:1. Touch ≥48 dp theo chuẩn dự án. | UIA và TalkBack, màu đo trên nền thực, Back/IME thật, cỡ chữ 100/150/200%. [Tiêu chuẩn tham chiếu](DESIGN-RESEARCH.md). |
| G4 Học liệu | Không sửa ảnh, không hở vùng hỏi hoặc đáp án qua DOM, AX hay IPC. Không sửa câu, nguồn hay thuật toán. OSCE giữ revision, đơn vị và non-CDS. | Kiểm pixel biên PNG, payload R1, 26 ví dụ, đường rẽ nhánh và lượt tiếp tục. |
| G5 Nền tảng | Ngoại tuyến đủ font và chức năng học. PDFium, backup, restore, sync, schema, quyền và package không hồi quy. | Ma trận [hồi quy](REGRESSION-STRATEGY.md), báo cáo build Windows/Android cùng source. |
| G6 Điểm | Mục tiêu Desktop ≥90, Android ≥85, Design System ≥82 và không giảm so với R1 đo cặp. Responsive báo riêng với mốc 72. | Điểm có nguồn, ma trận đủ, đối chiếu người dùng và kết quả native. Thiếu dữ liệu không xác nhận đạt. |

Mỗi Wave cần F/V/A của từng task, G0–G5 liên quan, test hồi quy phần đã qua và lý do với ca không áp dụng. Wave 5 kiểm đầy đủ G0–G6. P0, dữ liệu, lộ đáp án và tính toàn vẹn học liệu luôn chặn dù đủ điểm. Mục tiêu điểm chưa đạt thì không báo hoàn thành mục tiêu, ghi rõ phần thiếu để PO xem xét. Phát hành còn cần cổng phân phối của repo và duyệt riêng.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Kế hoạch](IMPLEMENTATION-PLAN.md) · [Tái kiểm](REGRESSION-STRATEGY.md)
