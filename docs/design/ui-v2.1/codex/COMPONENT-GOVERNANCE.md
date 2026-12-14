# Quản trị token và thành phần

## Hiện trạng định lượng

[Kiểm kê tái lập](evidence/inventory.py) đếm literal trong CSS sau khi loại comment. Không bao gồm inline style, utility TSX, giá trị runtime hay CSS sau minify. Mỗi lần xuất hiện chỉ là một chỗ cần xem xét.

| Tệp trong src | Mã hex | #C8553D hoặc #C35039 | min-height 48px | weight 550/650 | @media / @container |
|---|---:|---:|---:|---:|---:|
| styles/tokens.css | 40 | 2 | 23 | 0 | 17 / 5 |
| app/crossBook.css | 9 | 4 | 1 | 0 | 2 / 0 |
| features/resources/resources.css | 7 | 7 | 2 | 3 | 2 / 0 |
| features/studio/image.css | 5 | 2 | 1 | 1 | 1 / 0 |
| features/studio/studio.css | 4 | 3 | 3 | 2 | 1 / 0 |

Bốn tệp feature có 25 mã hex, 16 lần terracotta, 6 weight không bundle trực tiếp. Xem [CSV](evidence/css.csv). Đặc biệt .rs-root button 42 px/radius 9, .oc-create 48 px luôn, WorkbenchSubbar min-h-12 md:h-8 và lớp primary/secondary khác nhau. Đây là khác biệt về vai trò, selector và thứ tự cascade. Không thay thế hàng loạt 48 bằng 36.

## Hợp đồng đề nghị trên nền có sẵn

- Giữ [tokens.css](../../../../src/styles/tokens.css) là nguồn màu. Slate #161A20 + mực #EDEDED đo 14,914:1. Ivory #FBF9F5 + #1F1B16 đo 16,281:1. Nút nhỏ #C35039 + #FFFDF9 đo 4,566:1, dùng nguyên màu đặc, hover #B84730. #C8553D + #FFFDF9 chỉ 4,286:1 nên giới hạn nhận diện và chỉ báo, không dùng cặp này cho chữ nhỏ. Thử cả focus, hover, opacity và bề mặt cha.
- Light dùng Ivory. Dark Uniform dùng Slate cho UI và bài đọc. Hybrid dùng Slate bao quanh, Ivory cho đọc dài, đề/giải thích và bước chi tiết, trả Settings về bề mặt UI nếu PO duyệt. Không ép giấy lên mọi card. Tôn trọng cấu hình đã lưu, chỉ dùng mặc định hiện có hybrid từ 768 và uniform phía dưới khi thiếu cấu hình. PDF và ảnh giữ màu nguồn ở mọi mode.
- Dùng lại --bg-card, --border-strong, --text-primary/secondary, --ok, --warn, --info, --accent-soft, --btn-primary-bg/fg. Bổ sung tối thiểu --control-min, --control-gap, --focus-ring, --disabled-bg/fg, --dock-inset nếu chưa có token cùng vai trò. Không dùng --monitor-spo2 cho tỷ lệ Chưa làm. Tách token màu mask biên tập khỏi bitmap ôn từ Rust.
- Giữ Inter 400/500/600, số tabular, JetBrains Mono với fallback Inter cho dấu Việt khi không có glyph. Nhãn 13–14, văn bản 16/26, tiêu đề 20–24. Đổi sang rem theo cỡ gốc. Không nâng cấp font bên ngoài. Dùng khoảng 4/8/12/16/24/32, đường phân vùng 1px, radius 6–8 cho control, 12–16 cho modal. Chỉ nâng lớp khi overlay thật, giảm chuyển động theo prefers-reduced-motion.

## Trách nhiệm từng nhóm

| Nhóm và điểm tái sử dụng | Hợp đồng cần kiểm |
|---|---|
| Button, icon button · primary-btn, secondary-btn, ghost-btn | Native button type rõ ràng, 36 thường/32 dày Desktop, min 48 × 48 cho chạm kể cả máy rộng có touch. Tách hit và glyph 16–20. Một nhãn chính mỗi nhóm. Busy khóa lặp. Icon cần accessible name. |
| Input, select, textarea, checkbox · field và setup | Nhãn luôn thấy, đơn vị, aria-describedby, lỗi tại chỗ, native select và autofocus có chủ đích. Không xóa IME khi render. File input có một trigger, vẫn giữ fallback và thông báo hủy. |
| Dialog · cmd-dialog và các dialog feature | Một ConfirmDialog nhỏ quản lý safe focus, cancel, hậu quả, pending và lỗi. Native showModal, heading được gắn nhãn. Không lồng dialog mới nếu có thể thay nội dung. Nghiệp vụ và timeout ở owner. |
| Drawer, sheet · InlineClozeDrawer và MobileEvidenceSheet | Drawer liên kết nguồn, có đường đóng bằng nút/phím. Sheet chặn nền cần vòng focus và Back theo lớp. Sheet không modal phải cho chuyển focus về nội dung. Không dùng drag làm đường duy nhất. |
| Tooltip, phím, icon · Lucide và keycap | Cùng icon cho mỗi đích, một nét thống nhất. Nhãn ngắn và phím lấy từ registry. Tooltip có hover/focus, Esc, không che trigger, không chứa thông tin thiết yếu duy nhất. |
| Tabs, segmented, navigation | Dùng aria-current cho đích, aria-pressed cho toggle, radio cho một giá trị. Chỉ dùng tablist nếu có panel và phím mũi tên đúng. Một đích hiện hành, gắn nhãn Điều hướng chính. |
| Toolbar, separator | Nhóm theo nhiệm vụ, overflow menu giữ lệnh đang dùng và thứ tự focus. Nếu dùng role toolbar phải có keyboard tương ứng. Separator có value, phím, tỷ lệ đặt sẵn và nút đổi bên. |
| Panel, card, badge | Surface theo vai trò. Không bọc card nếu chỉ cần nhóm tiêu đề. Trạng thái gồm chữ + hình hoặc ký hiệu. Số 0 khác chưa đo. Label trạng thái không phủ bìa hay chữ nguồn. |
| Focus, keyboard, disabled | Ring 2–3 px tương phản ≥3:1 với nền liền kề, kiểm forced colors. Không dùng opacity toàn cụm làm chữ khó đọc. Disabled thực, nêu nguyên nhân gần nút. Kiểm Topbar, dock và Toast không che focus. |
| Loading, empty, error, success | Loading có aria-busy và nhãn. Giữ dữ liệu cũ có dấu đang tải nếu đúng generation. Empty kèm cách tạo/nhập. Lỗi giữ input và Retry. Success thông báo qua status, tránh xóa quá sớm. Không báo thành công trước promise. |

## Quy tắc đưa vào mã sau phê duyệt

Wave 0 tạo duy nhất dialog cần cho an toàn và bản đồ nav nếu phù hợp. Wave 1 hợp nhất CSS control theo vai trò, thử Settings và Studio trước. Dùng selector nhẹ, thuộc tính biến thể và token scoped theo bề mặt. Để hình học mask, cây trạm và layout PDF ở feature. Không thêm thư viện, không dựng framework overlay mới. Chỉ trích component khi có từ hai nơi cần cùng hành vi hoặc một quy tắc an toàn bắt buộc.

Mỗi thay đổi UI kèm ba theme, focus, busy, lỗi, dữ liệu dài và chế độ chạm. So diff literal qua inventory trên bản sao báo cáo, giải thích ngoại lệ cho source artwork, mask và màu học liệu. Không coi giảm số dòng CSS là đạt. Chủ sở hữu feature chịu trách nhiệm bằng chứng chức năng, người duyệt UI kiểm token và ảnh, người tái kiểm độc lập quyết định cổng [Wave 5](REGRESSION-STRATEGY.md).

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Đặc tả](DESIGN-SPEC.md) · [Tiêu chí](ACCEPTANCE-CRITERIA.md)
