# Tái tổ chức toàn diện Anesthesia Study Hub

> Hồ sơ thiết kế ngày 29/12/2026. Các SHA, đường dẫn và trạng thái PR dưới đây thuộc thời điểm khảo sát. Xem [bản đồ hiện hành](../../ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình) và [bằng chứng nghiệm thu](https://github.com/nqquang1412/anesthesia-study-hub/issues/444).

## Đối chiếu sau triển khai

Các đợt 0–6 đã được tích hợp đến `e6cefe5`. [#386](https://github.com/nqquang1412/anesthesia-study-hub/pull/386) gỡ Tra nhanh, [#388](https://github.com/nqquang1412/anesthesia-study-hub/pull/388) bổ sung lệnh ghim. [#422](https://github.com/nqquang1412/anesthesia-study-hub/issues/422) ghi cấu hình bảo vệ nhánh. Đợt 7 [sửa công cụ](https://github.com/nqquang1412/anesthesia-study-hub/issues/443) và kiểm tra lại Windows, giả lập và máy thật trên hồ sơ QA riêng. Các đề xuất tùy chọn trong bản thiết kế không tự động trở thành yêu cầu thay đổi sản phẩm.

## Mục tiêu ban đầu

Mục tiêu là giúp chủ dự án và người mới tìm đúng chỗ sửa từ tên trên màn hình, biết nhóm nào sở hữu chức năng và chọn được kiểm thử cần chạy. Đội phát triển có thể lần theo một thao tác từ giao diện qua IPC tới Rust và nền tảng.

## Quyết định và phạm vi

**Thiết kế toàn diện trước khi chuyển tệp.** Chủ dự án đã chọn lập phương án cho toàn bộ frontend, Rust, Tauri, Android, script, kiểm thử, CI, tài liệu và hệ thống AI Agent ngay từ đầu. Đây là quyết định về phạm vi thiết kế. Việc triển khai cần yêu cầu riêng.

**Tổ chức frontend theo nghiệp vụ và tra cứu theo màn hình.** Giữ 8 nhóm trong `src/features/`. OSCE và Sổ tay cùng thuộc `resources/`, kể cả khi menu tách đôi. `studio/` và `knowledge/` vẫn có nơi riêng. Bản đồ theo màn hình nối tên người dùng nhìn thấy với nơi gọi lệnh, nơi giữ trạng thái, mã xử lý và kiểm thử.

**Cảnh báo trước, sau đó tự động chặn vi phạm mới.** Ban đầu CI báo kết quả để đội rà từng trường hợp. Chỉ chuyển luật đã kiểm chứng sang bắt buộc. Các phụ thuộc cũ và cảnh báo chỉ xuất hiện khi tính cả kiểu TypeScript được ghi riêng.

**Giữ các bất biến của dự án.** Duy trì dữ liệu, Schema v1, đồng bộ, an toàn y khoa, hoạt động ngoại tuyến, Telex/VNI, đóng gói Windows và Android. Bảo toàn bằng chứng UI lịch sử và quyền phê duyệt của chủ dự án.

**Vấn đề chính.** Tại `308c320`, hồ sơ UI lịch sử chiếm 1.861 trong 2.672 tệp Git. Có thể ẩn khỏi cây làm việc để dễ tìm mã và giữ nguyên bằng chứng. Trong frontend có 26 import giá trị giữa các nhóm và 0 vòng import giá trị ở cấp tệp. Ưu tiên gỡ các phụ thuộc gây khó sửa.

## Hướng thiết kế đề xuất

Giữ 5 crate và các đường dẫn gắn với công cụ. Đặt bản đồ trong `docs/ARCHITECTURE.md` và liên kết từ README. Bảng dưới minh họa ba đường đi tại `308c320`, tính từ `src/features/` và `src-tauri/src/commands/`.

| Thao tác | Nơi tìm trong frontend | Lệnh IPC → tệp Rust hiện tại |
| - | - | - |
| Tạo phiên học | `workbench/useWorkbenchSession.ts` | `study_create_session` → `study.rs` |
| Lấy thẻ đến hạn | `flashcards/FlashcardsView.tsx` | `flashcard_get_due_queue` → `flashcards.rs` |
| Tra thuật ngữ từ Bàn học | `workbench/useWorkbenchEvidence.ts` gọi và `knowledge/TermInspectorCard.tsx` hiển thị | `knowledge_lookup_term` → `library.rs` |

**Nghiệm thu.** Người mới tìm được UI, lệnh IPC, hàm xử lý và test cho cả ba thao tác. Mỗi PR cập nhật các dòng bị ảnh hưởng và kiểm tra hành vi liên quan trên Windows và Android. Thử một PR có vi phạm mới và một PR hợp lệ để chứng minh luật đã bật chặn đúng trường hợp.

## Lộ trình đề xuất

| Thứ tự đề xuất | Kết quả cần đạt |
| - | - |
| 0 và 0B · Tìm mã, kiểm tra đường dẫn | Có bản đồ theo màn hình, mốc đo tin cậy và cảnh báo CI thử nghiệm sau khi được phép. |
| 1–2B · Tách phần dùng chung | Giảm số import giá trị từ `flashcards` sang `workbench` từ 3 xuống 2 rồi 0 nếu nền giữ nguyên. Bảo toàn thời gian học, chấm thẻ và tùy chọn. |
| 3–3B · Chia nhỏ bên trong nghiệp vụ | Thử với hàng đợi ôn thẻ, phiên học và học liệu. Mỗi trạng thái chỉ có một nơi quản lý. |
| 4–4B · Rust, Tauri, Android | Thử hai lệnh QBank chỉ đọc. Mở rộng khi hợp đồng IPC và hành vi trên hai nền tảng ổn định. |
| 5 · Công cụ và tài liệu | Gom script theo chức năng, giữ lệnh gọi hiện có, kiểm liên kết của tài liệu và AI Agent. |
| 6 · Áp dụng luật đã kiểm chứng | Bắt buộc từng luật đạt tiêu chí. Đo lại, xác minh cách ngăn gộp và diễn tập hoàn tác. |

## Tài liệu chi tiết

- [Bản thiết kế và nơi đặt từng loại tệp](design.md)
- [Số đo gốc và hai PR phụ thuộc](baseline.md)
- [Chia đợt, kiểm thử và hoàn tác](rollout.md)

## Điều kiện triển khai

**Phiên bản thực thi.** Máy ở `308c320`, sau `main` của `anesthesia-study-hub` tại `4102885` tám commit khi kiểm tra. #386 và #388 còn mở. Trước mỗi đợt, xác nhận lại nền, đo trên cùng SHA và tránh vùng đang sửa. Không cố định số IPC hay số mục menu. Giữ nguyên thay đổi cục bộ của chủ dự án.

**Quyền và điểm dừng.** Khi khảo sát, `main` chưa được bảo vệ. Quy trình hiện yêu cầu CI xanh. Để GitHub ngăn gộp, cần thử và cấu hình [kiểm tra bắt buộc](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) cho `main`. Hành động đổi kiến trúc tổng thể hoặc quyền tự động hóa cần chủ dự án duyệt đúng phạm vi theo Cổng 2. Kế hoạch này chưa thay đổi mã hay cấu hình GitHub.
