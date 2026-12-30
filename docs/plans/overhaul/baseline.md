# Kết quả đo và ảnh hưởng của hai PR đang mở

> Hồ sơ thiết kế ngày 29/12/2026. Các SHA, đường dẫn và trạng thái PR dưới đây thuộc thời điểm khảo sát. Xem [bản đồ hiện hành](../../ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình) và [bằng chứng nghiệm thu](https://github.com/nqquang1412/anesthesia-study-hub/issues/444).

Đợt đo đầu dùng mã của `308c320`. Hai công cụ phân tích TypeScript còn được chạy lại trên `4102885` và hai nhánh PR để phân biệt các thay đổi sắp tới với vấn đề cần tổ chức lại. Kết quả dưới đây là phân tích tĩnh.

## Kết quả trên mã tại máy

Bản sao chọn lọc từ Git có 535 tệp mã, kiểm thử, script và cấu hình. Các công cụ cài riêng ngoài repo. Không đưa dữ liệu học tập, kho dữ liệu thật, cấu hình riêng hay hồ sơ ký vào bản sao.

**CodeCharta Shell 2.5.0 và Visualization 2.12.0.** Đọc được 433 tệp, tổng 237.635 dòng vật lý gồm cả test và script. Bộ phân tích phụ thuộc có 325 tệp, 1.422 cạnh. Đã kiểm bằng `ccsh check` và mở thành công cả hai bản đồ trong giao diện web cục bộ của bản phát hành. Bản Windows x64 đã giải nén riêng. 102 tệp ngoài phạm vi gồm CSS, PowerShell, TOML, JSON và tệp khóa.

Bản đồ chỉ gồm 130 tệp frontend đã loại kiểm thử và tệp khai báo. Ba tệp có chỉ số độ phức tạp cao nhất là `FlashcardsView.tsx` (646), `useWorkbenchSession.ts` (539) và `SyncAndBackupPanel.tsx` (521). Bản đồ toàn dự án có một số tệp kiểm thử lớn che khuất các điểm này.

**Archify 3.5.0.** Đã chạy `doctor` và `code-analysis prepare` riêng cho TypeScript, Rust và Kotlin. Có thể mở các bản HTML ngoại tuyến. Không cấu hình luật phân tầng riêng. Kết quả chưa phân giải được hết tham chiếu, nhất là Rust. Không suy ra một lệnh Tauri không được gọi chỉ vì không có cạnh nối giữa hai ngôn ngữ.

| Ngôn ngữ | Tệp phân tích | Mức lỗi của công cụ | Cảnh báo | Thông tin |
| - | -: | -: | -: | -: |
| TypeScript | 130 | 1 | 84 | 76 |
| Rust | 99 | 0 | 41 | 76 |
| Kotlin | 13 | 0 | 3 | 6 |

Archify xếp một nhóm 10 module phụ thuộc lẫn nhau ở mức lỗi. Ví dụ `app/CommandPalette.tsx` dùng `resources/quick/catalog.ts`, trong khi các tệp khác trong `resources` dùng `app/backStack.ts` và `app/ConfirmDialog.ts`. Gộp theo thư mục cho ra vòng, dù các tệp riêng lẻ không quay lại chính chúng. Phía Rust có 12 nhóm vòng cấu trúc ở mức thông tin, bao gồm khai báo module và tái xuất. Cần đọc từng quan hệ trước khi sửa.

Archify tính độ phức tạp theo hàm. `useWorkbenchSession` đạt 362 và `FlashcardsView` đạt 310. Hai hàm này cùng nằm trong nhóm đầu của CodeCharta. Hai thang đo khác nhau, không cộng, trừ hoặc so trực tiếp điểm theo hàm với điểm theo tệp.

**dependency-cruiser 18.9.1 với TypeScript 5.9.3.** Phạm vi là quan hệ giữa các tệp TS và TSX nội bộ. Tệp `vite-env.d.ts` giải thích chênh lệch một tệp so với Archify. Bản chỉ giữ import giá trị có 474 cạnh và 0 vòng cấp tệp. Tính cả kiểu có 564 cạnh và 7 cảnh báo vòng, cả 7 đều đi qua kiểu bị loại khi biên dịch. Bản gồm cả kiểm thử có 200 tệp, 673 cạnh giá trị và 0 vòng. Không đo npm bên ngoài, CSS, SVG hay IPC bằng công cụ này.

## Tác động của hai PR đang mở

| Mốc đo | Tệp TS ngoài test¹ | Import giá trị chéo tính năng | Cộng cả kiểu | Vòng giá trị cấp tệp | Tên IPC |
| - | -: | -: | -: | -: | -: |
| Máy · 308c320 | 131 | 26 | 36 | 0 | 154 |
| Nền của hai PR · 4102885 | 132 | 26 | 36 | 0 | 154 |
| PR #386 · a795c1b | 117 | 25 | 33 | 0 | 151 |
| PR #388 · 81501c9 | 121 | 30 | 43 | 0 | 152 |

¹ Theo dependency-cruiser, gồm tệp khai báo. Cột cộng cả kiểu là tổng mọi liên kết chéo, không cộng lại với cột trước. Bốn mốc có ba import giá trị từ `flashcards` sang `workbench` và 7 cảnh báo vòng khi tính cả kiểu.

[PR #386](https://github.com/nqquang1412/anesthesia-study-hub/pull/386) gỡ Tra nhanh và ba lệnh tương ứng. [PR #388](https://github.com/nqquang1412/anesthesia-study-hub/pull/388) bao gồm thay đổi của #386, thêm `resource_pin`. Tại thời điểm khảo sát cả hai PR cùng nhắm `main`, vẫn mở và CI thành công. Đây là hai trạng thái mã có quan hệ kế tiếp, không cộng hai bản diff.

So với #386, #388 thêm năm import giá trị từ `workbench` và `knowledge` sang `resources` để dùng `drugMatcher`, `DrugMonograph` và `model`. Archify không còn báo nhóm vòng module ở #386 nhưng báo lại ở #388 qua `app` và `settings`. Dùng tiêu chí cấm tất cả import chéo sẽ chặn cả luồng được chủ dự án yêu cầu.

## Cách đọc lại bằng chứng

Thư mục phân tích trên máy là `ash-lab-308c320/ (ngoài Git)`. Tệp `README.md` liệt kê đường dẫn báo cáo, lệnh chạy và giới hạn. Chỉ mở báo cáo HTML ở nơi riêng tư vì Archify có trích đoạn mã. Không gắn báo cáo thô vào PR.

[CodeCharta và giới hạn phân tích phụ thuộc](https://codecharta.com/docs/parser/dependency/) · [Archify Code Analysis](https://github.com/tt-a1i/archify/blob/main/archify/modules/code-analysis/docs/USAGE.md) · [dependency-cruiser](https://github.com/sverweij/dependency-cruiser).
