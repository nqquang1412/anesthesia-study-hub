# Thử nghiệm Android: kiểm tra phiên thi khi khởi động

Theo dõi tại [#49](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/49). Kịch bản này không phải thay đổi luồng khởi động hay sửa lỗi.

1. Ghi SHA-256 APK, commit dựng APK, phiên bản ứng dụng, Android và trình cung cấp WebView. Trước hết xác nhận có tìm được đúng bản QA 0.2.0 từng báo lỗi hay không. Không dùng tên phiên bản để suy ra commit.
2. Chỉ sử dụng thiết bị/hồ sơ thử riêng, không cài đè lên hồ sơ đang học. Dùng dữ liệu tổng hợp và tuân thủ [luồng QA trong RUNBOOK](RUNBOOK.md) với application ID riêng. Dựng APK thử nghiệm với `VITE_ASH_QA_EXAM_BOOT_TRACE=1` được truyền vào tiến trình frontend build. Không dùng cờ này cho bản phân phối. Nếu không kiểm tra được WebView của APK đã cài, ghi là không quan sát được thay vì bật kiểm tra trên bản production.
3. Mở lạnh ít nhất 10 lần với cùng APK và hồ sơ thử; tách ca chưa có bài thi, bài thi đang làm, bài thi hết hạn. Làm thêm ca tạo lại WebView và ghi riêng. Nếu cảnh báo xuất hiện, ghi kết quả trước và sau khi bấm Thử lại.
4. Trên bản thử cho phép kiểm tra WebView bằng [Chrome DevTools](https://developer.android.com/develop/ui/views/layout/webapps/debug-chrome-devtools), lọc Console theo `[ash-exam-boot]`. Thu các dòng có hai tên lệnh cố định, mã kết quả và thời gian tính bằng ms. Không xuất toàn bộ console, logcat, giá trị IPC, đường dẫn hoặc nội dung học. Nếu không có dòng của lượt mở lạnh, không coi log của lượt Thử lại là kết quả mở lạnh.

- `ok`: promise đã trả về. Không xác nhận dữ liệu trả về hợp lệ hoặc đã khôi phục đúng bài.
- `state_unmanaged`: đúng thông báo Tauri 2.13.0 cho lệnh chưa thấy state đăng ký. Chỉ khi bắt được trên APK thật mới dùng làm bằng chứng cho giả thuyết IPC tới sớm.
- `rejected`: lỗi chưa được phân loại. Không suy ra hỏng SQLite hoặc không có bài thi.
- Thiếu dòng: chưa kết luận được (có thể chưa gọi, chưa trả về, log không được lưu hoặc cờ không được bật).

Nghiệm thu riêng việc khôi phục đúng/sai bài thi, khóa điều hướng khi cần, và trạng thái học không đổi ngoài hành vi hết hạn đã định. Chỉ báo cáo bằng chứng đã thực hiện.
