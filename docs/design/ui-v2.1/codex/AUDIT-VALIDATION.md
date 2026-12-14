# Thẩm định độc lập UI v2 R1

**Kết luận để xếp việc**. Xác nhận một P0 do đường nộp Exam chủ động. Ưu tiên ngay cả hai đường khôi phục và bỏ nháp. Mức mất dữ liệu thực của chúng chưa được tái hiện. Ba nhóm P0 khác của báo cáo cũ gộp nhiều hậu quả khác nhau, cần tách trước khi giao việc.

## Cách đọc bằng chứng

Tham chiếu số ảnh theo thứ tự từ 1 của [bảng SHA-256](evidence/baseline.csv), bỏ hàng tiêu đề. Có thể mở trực tiếp [1–16](evidence/mobile.png), [17–46](evidence/wide.png), [47–76](evidence/flows.png), [77–101](evidence/sizes.png), [102–120](evidence/small.png) rồi xem [ảnh gốc](../../../review/ui-ux-audit/). Đã xem 5 bảng ảnh thu nhỏ, kiểm metadata, đọc báo cáo gốc và đối chiếu source. 120 PNG, 104 Windows thuộc 7 kích thước và 16 Android, **116 SHA-256 khác nhau**. Cặp 32/35, 43/44, 53/54, 77/80 trùng byte. #25, #30 là kệ sách. #41 đã vào xem lại, tên tệp chứa “confirm” không phải bằng chứng modal. Không có file dump UIA độc lập trong thư mục. Không suy ra hành vi bàn phím từ ảnh tĩnh trùng nhau.

P0 chặn phát hành khi một thao tác thường gặp có thể kết thúc không thể tiếp tục hoặc không có đường phục hồi đã biết. P1 gây chậm hay nhầm đáng kể ở luồng chính, hoặc rủi ro cao nhưng còn bước chủ động/đường vòng. P2 cục bộ có đường thay thế rõ. P3 tùy chọn. Độ thường gặp dưới đây dựa trên điều kiện kích hoạt trong mã, chưa có telemetry. Nếu không có xác minh riêng, các tuyên bố về tỷ lệ người dùng, mỏi mắt, tốc độ học, khả năng bấm một tay và mức đáp ứng WCAG toàn ứng dụng đều là **Unverified**.

Ký hiệu **F** lỗi hành vi, **U** trở ngại nhìn thấy, **A** rủi ro tiếp cận, **T** thẩm mỹ, **H** giả thuyết, **K** ràng buộc kỹ thuật. “Một phần” giới hạn kết luận ở phần có bằng chứng. Đường dẫn dưới đây tính từ [src](../../../../src/), tên feature nằm trong features. Dùng mã UX của [báo cáo](../../../review/ui-ux-audit.md). Mục Điểm yếu không mang mã UX-08, gán **AG-W** để truy vết.

## Đối chiếu từng mục Desktop

| ID | Mức mới · loại | Kết luận, căn cứ và tác động |
|---|---|---|
| UX-01 | P1 F/A | Xác nhận. App:191–219 gán 5 cho settings, thiếu 6. AppShell:47,266,299 sinh tooltip theo vị trí và nhãn “4”. Lặp mỗi lần dùng Alt, có thể đi bằng click. |
| UX-02 | P2 U/A | #33,64,65 và CommandPalette:455–535 xác nhận fallback Settings, meta sau kết quả và lời mời Enter khi rỗng. Xóa và Đóng có hai chức năng, cần tên khác nhau. |
| UX-03 | P2 U/T | #35,70,72 và AppShell:201,407 xác nhận chữ viết gọn, tìm lặp, bỏ SyncStatusPill. Chưa đo độ giật. Không kết luận bị cắt do CSS. |
| UX-04 | P2 T/U | #34, crossBook.css .cb-label/.cb-page. Giảm tầng meta, tách nhãn và trích đoạn. Thêm bóng đổ là sở thích. |
| UX-05 | P2 U | #35, DashboardView header và tokens .forecast-goal. Khác 48/36 gây lệch. Không bỏ lối vào OSCE trên mobile trước khi có lối tương đương. |
| UX-06 | P2 U/A | #35–36, DashboardCharts, .dash-sessions. Một điểm/0 là dữ liệu thật. Ghi rõ n=1, tách 0 và thiếu, thêm nhãn cột. Không nối đường tạo xu hướng giả. Hàng lẻ chỉ là thẩm mỹ. |
| UX-07 | P1 F/U | #75–77, StudySetupPanel:99,137,658. Không có initialPreset thì mode Tutor, category Exam. Category là bộ lọc preset. Chưa thấy tạo sai loại thi. Nhấn mạnh mode cuối, due-all, sticky khi đủ cao. |
| AG-W | P3 H | #37–38, Studio.tsx. Chọn tất cả trên trang có ích khi chọn nhiều. Chưa đo nhu cầu, phải loại mục không đủ điều kiện. |
| UX-09 | **P0 F** | #79→41. WorkbenchSubbar:265 → WorkbenchView:369 → useWorkbenchSession:632 gọi finish(false). WorkbenchView.test:1589–1596 trực tiếp click một lần kỳ vọng một IPC mock, suite đạt. Bài đã nộp không tiếp tục thi được. Không áp modal cho timeout. |
| UX-10 | P2 K/H | #85,87, WorkbenchActionBar:116, useWorkbenchSession:475 và [Rust](../../../../crates/ash-core/src/qbank/session.rs) khoảng 1290 cùng cấm sửa sau nộp. Ghi nhận nhu cầu, hoãn đổi semantics cờ. |
| UX-11 | P2 U | #40,52,85 và WorkbenchExplanationPanel. Nhãn và rationale chen dòng. Dùng cột riêng, giữ nguyên cả chuỗi gốc có “Sai.”. Không dùng regex xóa nội dung. |
| UX-12 | P1 F | #81,66. useWorkbenchEvidence:505–525 giữ seed khi reset preview, WorkbenchView:342–350 không xóa, InlineClozeDrawer:256 xử lý Esc cục bộ. Có nguy cơ gắn nhầm nguồn. Phân biệt nháp đã nhập và seed sạch. |
| UX-13 | P1 F | #88–90, WorkbenchSubbar:236 khóa cả nhóm thao tác. WorkbenchQuestionPane:180 và useWorkbenchEvidence:443. Ca còn nhiều bước khóa có thể quay vào bước khóa khác. Phải có đích mở hợp lệ. |
| UX-14 | P2 U | #91. Bệnh sử, stem và monitor có phần lặp. BedsideVitalsBar giữ flag gốc dù nhận diện normal. Chỉ dịch nhãn trạng thái đã định danh, giữ dữ liệu, không mặc định bỏ bối cảnh đầu ca. |
| UX-15 | P2 U | #39, WorkbenchView:320–326. Insights đứng trên subbar làm dời đề. Chỉ mở trong Review chính thức theo yêu cầu. |
| UX-16 | P2 H | #40,51–53,87, useWorkbenchKeyboard:157. Tách số vị trí khỏi số đã làm. Enter đi tiếp sau nộp là đề nghị mới, rủi ro double Enter và tranh phím với nút FSRS. |
| UX-17 | P1 A/U | #82,85,97. Có kéo thật, clamp 35–65%, nét 1 px có pseudo inset −4. WorkbenchSplitRightPane:124 gắn pointer và role nhưng thiếu tabIndex và phím. Không thể chỉnh trực tiếp bằng bàn phím tại separator. |
| UX-18 | P3 T | #87 và .desk-content 76ch. Cân cột trạng thái khi chưa chấm. Không kéo dài dòng chỉ để lấp đầy 2048. |
| UX-19 | P2 A/H | #53–54,84. Chỉ chứng minh bitmap bất biến một lần. Ctrl+= trên mọi máy **Unverified**. Không có font 550/650 cục bộ, browser có thể ánh xạ weight. Term rỗng cần hướng dẫn trước khi thêm danh sách. |
| UX-20 | P1 U | #19,55–57,94, image.css .oc-create và tokens:987. Trộn cỡ và chiều ngang sau 240 + 312 cùng làm toolbar xuống hàng. Chỉ giảm TOC không bảo đảm đủ chỗ. |
| UX-21 | P2 U | #56, LibrarySidebar/LibraryView. Kệ và nhập cạnh TOC. Đưa nhập về kệ, giữ một đường quay về. |
| UX-22 | P1 U/A | #73–74. ImageEditor:239–251 đã vẽ bằng pointer ở phần tử cha. CSS chặn con. Thiếu chọn/kéo sửa trực tiếp sau vẽ, có ô số thay thế. Nút lưu 0 có vẻ hoạt động cần kiểm disabled thực và trạng thái. |
| UX-23 | P3 T | #58. Badge đè hình, hàng lẻ hợp lệ. 6 × 164 + 5 × 16 = 1.064 > 1.280 − 240 ngay cả trước padding. Không ép 6 cột. |
| UX-24 | P1 U/K | #24,29,43–46. Xác nhận khó đọc mép, mask đục và khác cỡ Mở trạm. ImageReview đặt width=zoom×100%, ở 1× đã là 100%. max-width:none riêng lẻ chưa chứng minh crop. Đo crop nguồn → PNG Rust → naturalWidth/clientWidth trước sửa. Mask phải đục. |
| UX-25 | P2 A | #42, FlashcardEditorModal. Hai đường chọn tệp. sr-only trong cây hỗ trợ là hợp lệ nếu label có focus thấy được. Con số 2×2 do audit ghi, chưa xác nhận vi phạm. Giữ fallback khi gộp. |
| UX-26 | P2 T | #44,45, App:431 ép thu theo imageReview. Xác nhận điều kiện thay đổi, chưa đo giật giữa hai thẻ liên tiếp. |
| UX-27 | P1 U/A | #60–62. 9 window.confirm gồm Editor:340, Practice:207/220/310/377, Resources:279/357/590, SyncAndBackupPanel:329. Đã có bảo vệ ở các điểm đó. Đồng bộ nhãn/focus, phân biệt tạm dừng và bỏ. Không giả định mọi nhánh OSCE biết tổng bước. |
| UX-28 | P1 U | #20,48–50,59,63 và resources.css. Nguồn chen trước bước, URL nhiều dòng, editor lệch nhãn. Giữ truy cập nguồn một thao tác, đưa form và kết quả lên trước. |
| UX-29 | P1 U/K | #49, resources.css:46–58 và Practice output. Nút 42px, cảnh báo ở đầu đã có. Bổ sung quan hệ output–đơn vị–non-CDS tại chỗ. |
| UX-30 | P2 U/K | #68–70, SettingsView và SyncAndBackupPanel. Thiếu thao tác theo dòng, hiển thị số chưa đồng nhất. Nút nhập rỗng trông khả dụng không chứng minh import rỗng thành công. Rủi ro restore xét riêng X2. |
| UX-31 | P1 U | #71, SettingsView:418–423,1028–1058. QA gồm cả khôi phục qua đường dẫn. Tách hành động ghi khỏi chẩn đoán chỉ đọc. Dùng details không đủ bảo vệ. |

## Android và đối chiếu đa nền tảng

| ID | Mức mới · loại | Điều đã biết và giới hạn |
|---|---|---|
| UX-AND-01 | P1 U/A | #5–6. Không thấy prompt, Reveal hoặc FSRS ở vị trí đầu. 0×0 trước cuộn theo audit chưa chứng minh không cuộn tới. Hai mặt ảnh khác nhau. Nâng P0 nếu không thể lật hoặc chấm bằng chạm và TalkBack trong luồng hỗ trợ. |
| UX-AND-02 | P1 U | #14–15, App:416. Chỉ Library và Exam ẩn chrome. D ngoài khung đầu ở mẫu dài. Số 41,6% là ước lượng gộp nhiều trạng thái. [Đo riêng](RESPONSIVE-SPEC.md). |
| UX-AND-03 | P1 U | #2,10,13. Khe chân và nội dung sát pill có thật. 4 tab là thiết kế đã duyệt, OSCE còn Dashboard và Palette. Không coi là mất phân hệ. Khả năng cuộn cuối **Unverified**. |
| UX-AND-04 | P1 U | #3,8, PdfReaderPane và MobileEvidenceSheet. Tạo ảnh trong khung đọc nhanh, nhiều hàng. Trang kế tiếp của cuộn liên tục không chứng minh lỗi render trắng. |
| UX-AND-05 | P2 U/A | #11. Hai ký hiệu gần giống. Giữ Xóa truy vấn và Đóng độc lập. Gboard trong mẫu không phủ ô nhập, không suy rộng mọi IME. |
| UX-AND-06 | P1 A/H | SwipeableClozeStack:284 đổi sang touchAction none sau lật. Rủi ro vuốt chấm khi cuộn, chưa tái hiện. DashboardView:180 thiếu skeleton là P3 riêng. |
| UX-AND-07 | P2 U | #2,13,16. Tiêu đề lặp, Bắt đầu sâu. Giữ heading trong cây truy cập, CTA theo luồng khi IME mở. |
| UX-AND-08 | P3 T | #1,13. 84 ngày có thể phủ 13 tuần lịch. Không cắt mất ngày để đủ 12 cột. Đổi tỷ lệ Hôm nay cần đo đọc nhãn và quá hạn. |
| UX-AND-09 | P2 U | #4,15. Nhóm hành động chen thẻ, disabled mờ. Kiểm tên truy cập trước khi kết luận icon mất nghĩa. |
| UX-AND-10 | P3 T | #7,9,10. Tên QA giống nhau chưa đại diện kho thật. Dùng metadata có thật. Không lọc màu bìa hay ảnh. |
| R1 | P1 U | #104–108,114,22. Windows 700 chuyển layout theo width. 800/1024 không thấy PDF lúc đầu. tokens:1860 cho cuộn dọc, min-height 480. Không đủ chứng cứ mất PDF hoàn toàn. |
| DS | P2 K | #23–31, [thống kê](evidence/css.csv). Hybrid ở Settings và các feature chưa cùng vai trò. 4 CSS riêng có 16 literal terracotta. Không có bằng chứng AA toàn ứng dụng từ một cặp màu. |

## Ba phát hiện ngoài checklist

- **X1 · P1 F.** WorkbenchView:310–318 gọi handleFinishSession(true) trực tiếp cho “Bỏ phiên nháp”. Phân biệt hủy phiên đang làm với đóng kết quả. Không dùng đường thoát chung.
- **X2 · P1 K, đưa vào Wave 0.** SyncAndBackupPanel:453–463 gọi backupRestoreZipDialog. [slice1.rs:616–680](../../../../src-tauri/src/commands/slice1.rs) chọn tệp rồi execute_backup_restore trong cùng IPC. SettingsView có thêm đường backupRestoreArchive. Chưa thử ghi đè và rollback, không khẳng định mất dữ liệu thực. Một dialog trước picker không cho biết đúng tệp đã chọn.
- **X3 · P1 H.** useWorkbenchSession:438–507 gửi draft chính thức bằng promise không đợi tại handler. Cờ cập nhật lạc quan. Cần test đảo thứ tự trả lời, thất bại và xác nhận ngay sau click. Chưa xác nhận mất draft. Không tính số bỏ trống từ answeredCount tổng hợp khi draft cuối chưa được xác nhận.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Rubric](ACCEPTANCE-CRITERIA.md) · [Kế hoạch](IMPLEMENTATION-PLAN.md)
