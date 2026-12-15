# TODO · Nghiệm thu thay đổi ASH

Dùng lại danh sách này trong từng PR. Cập nhật trạng thái ở [Issues](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues), không đánh dấu tiến độ ngay trong tệp mẫu.

## Trước khi sửa

- [ ] Xác nhận kho `nqquanggmhs-boop/anesthesia-study-hub-rs-dots`, nhánh nền và SHA. Không đẩy trực tiếp lên `main`.
- [ ] Mở Issue: tình huống, kết quả mong đợi, việc ngoài phạm vi và cách kiểm tra.
- [ ] Tách nhánh `fix/<id>-<ten>`, `feat/<id>-<ten>`, `docs/<id>-<ten>` hoặc `chore/<id>-<ten>` theo số Issue thật. Mỗi commit chỉ giải quyết một việc.

## Trước khi đề nghị duyệt

- [ ] Liên kết Issue trong [PR](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/pulls). Ghi khác biệt trước/sau, lệnh đã chạy, SHA, kết quả và cách hoàn tác. Nêu rõ phần chưa kiểm được.
- [ ] Nếu sửa UI, kiểm ở 1440, 780 và 390 px với cùng dữ liệu mẫu. Thử bàn phím, Telex/VNI và chế độ giảm chuyển động. Không lấy kết quả giả lập thay cho kiểm thử Windows hoặc Android.
- [ ] Nếu thử học liệu thật, dùng bản sao ngoại tuyến với cơ sở dữ liệu riêng. Không đưa nội dung học liệu, hồ sơ cá nhân, khóa hoặc ảnh chưa rà soát lên GitHub.

## Trước và sau khi gộp

- [ ] Đối chiếu CI và đánh giá độc lập trên SHA cuối. Người phụ trách ghi nhận xét, kết luận và SHA; nếu là tác giả, cần người duyệt khác. Bình luận không thay thế trạng thái duyệt bắt buộc của GitHub.
- [ ] Trưởng nhóm chỉ gộp PR thông thường trên Dots khi CI đạt và đã duyệt đúng SHA sau đánh giá độc lập. Với [trường hợp cần PO](./README.md#quy-trình-dots), chờ chấp thuận trước. Nếu HEAD đổi, chạy lại kiểm tra và duyệt lại.
- [ ] Sau khi gộp, đối chiếu commit trên `main`, kiểm tra lại luồng vừa sửa và cập nhật Issue. Ghi thay đổi đáng chú ý vào [Changelog](./CHANGELOG.md); không tự tạo bản phát hành.
