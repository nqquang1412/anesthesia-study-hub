# Phiếu tra cứu Qiaomu UI Learn

Nguồn cài cục bộ thuộc Antigravity tại `%USERPROFILE%/.gemini/config/plugins/qiaomu-ui-learn/`. Đã đọc [mô tả công khai](https://github.com/joeseesun/qiaomu-ui-learn-agy), LICENSE (MIT), THIRD_PARTY_NOTICES.md, skills/qiaomu-ui-learn/SKILL.md và cấu trúc công cụ ui_learn_search. Phiên Codex không expose công cụ này. Dùng truy vấn JSON chỉ đọc qua Python vào data/learnui.json ngày 14/12/2026. Không chạy MCP Antigravity, không port, không mở gallery hay dùng ảnh CDN. data/catalog.json là chỉ mục metadata bên thứ ba. Có data/demos.json, đã đối chiếu tên mẫu nhưng không chạy demo gốc. Không thấy ghi chú trong plugin_data/qiaomu-ui-learn/notes.

Từ điển sinh 06/10/2026 có 62 entries và 44 styles. Các slug đã lọc cùng hướng áp dụng được ghi dưới đây. Không cần nhập thư viện mới.

| Slug | Ý nghĩa dùng được | Điều chỉnh và giới hạn |
|---|---|---|
| split-view | Có divider thao tác được khi thay tỷ lệ. | A1 kết hợp phím và click đặt lại, giới hạn chiều rộng theo tài liệu. |
| inspector | Thuộc tính theo vùng chọn. | E1 đồng bộ bảng số với vùng đang chọn, không chứa thêm ảnh gốc ở mặt hỏi. |
| toolbar | Điều khiển chính một hàng với phần dư. | C1 ưu tiên trang và zoom. Không sao chép title bar macOS. |
| dialog-drawer-sheet | Chọn mức chặn nền theo độ dài tác vụ. | Nộp thi dùng dialog. Tra cứu nhanh mở sheet có nút quay về. |
| command-palette | Tìm lệnh, đích và đối tượng trong một lớp. | Giữ Ctrl+K ngoài thi. Enter phụ thuộc kết quả hợp lệ và guard IME. |
| sticky-fixed | Phân biệt phần còn chiếm chỗ trong flow và lớp nổi. | B1 dùng grid/flex phân bổ chỗ trước khi vẽ dock. |
| focus-ring-web | Dấu focus thể hiện đích nhận phím tiếp theo. | Thử ring trên nền giấy, Slate và nút màu, gồm khi cuộn sát mép. |

[Trở về nghiên cứu](../DESIGN-RESEARCH.md)
