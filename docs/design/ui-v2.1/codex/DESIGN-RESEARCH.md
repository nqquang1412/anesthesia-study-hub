# Nghiên cứu mẫu tương tác

Ngày 14/12/2026. Đọc mô tả, hướng dẫn sản phẩm và tiêu chuẩn công khai. Không thử đăng nhập dịch vụ, sao chép màn hình hay đưa học liệu lên mạng. Đây là bằng chứng về cách tổ chức tương tác. Giá trị với ASH là giả thuyết cần thử bằng các tác vụ bên dưới.

## Nguồn và khả năng áp dụng

| Sản phẩm hoặc tài liệu | Pattern và giá trị | Giới hạn | Cách áp dụng cho ASH |
|---|---|---|---|
| [VS Code · Custom Layout](https://code.visualstudio.com/docs/configure/custom-layout) | Zen Mode giảm điều hướng khi tập trung vào editor. | Ẩn mọi thứ có thể làm mất mốc thời gian. | Cao, A/B. Giữ thời gian Exam, đường ra an toàn, tình trạng lưu và dock, nhớ lựa chọn trước khi vào phiên. |
| [Obsidian · Tabs](https://help.obsidian.md/tabs) | Nhóm tab, mép resize sáng khi trỏ, thay đổi tỷ lệ để đối chiếu. | Cho kéo tùy ý gây mất hướng và khó truy cập bằng phím. | Cao, A1. Hai vùng là đủ. Có nhãn đích, đổi bên, nút tỷ lệ và phím. Không mở cửa sổ tài liệu thoát khỏi isolation. |
| [Zotero · PDF Reader & Note Editor](https://www.zotero.org/support/pdf_reader) | Ghi chú từ annotation giữ liên kết ngược về trang. Hạn chế phải tìm lại bằng mắt. | Mô hình lưu ghi chú khác ASH và có thể cạnh tranh diện tích. | Cao, A/C. Giữ book, trang, anchor cho Cloze, preview không ghi vị trí. Trở về đúng dòng đề. |
| [AMBOSS · Study Mode & Exam Mode](https://support.amboss.com/hc/en-us/articles/360036038991-Using-Study-Mode-Exam-Mode) | Tách học có trợ giúp và mô phỏng thi, đánh dấu để xem lại. | Quy tắc đề và các chế độ khác nhau. | Cao, A. Preset chỉ là mẫu, nhắc loại phiên ngay trước Bắt đầu. Rust kiểm Exam thật và nháp. Không mở lời giải giữa bài. |
| [Anki · Studying](https://docs.ankiweb.net/studying.html) | Gợi nhớ → Space mở đáp án → bốn mức 1–4. Dùng lại trí nhớ thao tác. | Thẻ và QBank không có cùng vòng đời điểm. | Cao, B. Không chấm ở mặt hỏi, lấy khoảng ôn từ Rust. Tutor chỉ override mức đã ghi. |
| [AnkiDroid · Reviewer và gestures](https://docs.ankidroid.org/manual.html) | Có thể dùng cử chỉ để tăng tốc bên cạnh nút chấm và dùng toàn màn hình. | Dễ xung đột vuốt dọc, zoom và Back ở mép. | Có điều kiện, B. Nút luôn dùng được. Chỉ thử vuốt ngang ngoài ảnh sau khi lật. Mặc định giữ cuộn dọc. |
| [Android · Canonical layouts](https://developer.android.com/develop/adaptive-apps/guides/canonical-layouts) | List–detail và supporting pane thay đổi số pane theo chỗ trống. | Hướng dẫn cho app adaptive, code Compose không chuyển trực tiếp sang WebView. | Cao, C/D. Tách danh mục độc lập khỏi nguồn phụ thuộc bước. Hẹp thì Back khôi phục vị trí danh mục. |
| [Android · Insets](https://developer.android.com/develop/ui/compose/system/insets) | Phân biệt bàn phím, thanh điều hướng và phần hệ thống che. | WebView có thể đã resize trước CSS. | Cao, B. Đo visualViewport và adjustResize cùng nhau, không trừ IME hai lần. |
| [Android · Make apps more accessible](https://developer.android.com/guide/topics/ui/accessibility/apps) | Mục tiêu chạm 48 dp, nhãn hành động rõ cho trình đọc màn hình. | Không thể quy đổi dp chỉ từ ảnh PNG khi thiếu density. | Cao, B/E. Dùng 48 CSS px làm kiểm tra sớm, đo lại vùng chạm native và thứ tự TalkBack. |
| [WHO · Surgical Safety Checklist, tài liệu triển khai](https://www.who.int/teams/integrated-health-services/patient-safety/research/safe-surgery/tool-and-resources) | Checklist có thời điểm dừng để cùng đối chiếu và tài liệu hướng dẫn thích nghi. | Bối cảnh thực hành lâm sàng khác OSCE. Không dùng làm nguồn nội dung mẫu. | Hạn chế, D. Mượn nhịp dừng, nhớ lại, đối chiếu, chuyển bước. Không thêm chỉ định, protocol hay tuyên bố hiệu quả. |
| [CVAT · Annotation with rectangles](https://docs.cvat.ai/docs/annotation/manual-annotation/shapes/annotation-with-rectangles/) | Chế độ vẽ hình chữ nhật rõ ràng, có nhiều cách xác định biên. | Xoay và track đối tượng vượt hợp đồng mask. | Cao, E. Vẽ riêng với sửa, phản hồi chọn, kèm tọa độ và Undo. Không thêm dạng hình học. |
| [WAI APG · Modal Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) | Focus ban đầu an toàn, vòng Tab bên trong, Escape và trả focus. | Ví dụ web cần thử với Android Back, IME và timeout bất đồng bộ. | Cao, Wave 0. Focus “Quay lại làm tiếp”, tự đóng khi server báo hết giờ. |
| [WAI APG · Window Splitter](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/) | Separator có giá trị và phím mũi tên. | Pattern đang phát triển, cần thử công nghệ hỗ trợ. | Cao, A1. aria-controls trỏ đúng pane, min/max theo chiều rộng, có lựa chọn không kéo. |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Kiểm keyboard, reflow, contrast, focus không bị che và thao tác không kéo ở 2.5.7. | 48 dp là mục tiêu sản phẩm riêng. Không chứng nhận bằng score tổng. | Cao, mọi nhóm. Dùng test hành vi và kiểm thủ công, giữ phương án số cho mask. |
| [Qiaomu UI Learn](https://github.com/joeseesun/qiaomu-ui-learn-agy) | Từ điển giúp chọn dialog cho quyết định ngắn, inspector cho thuộc tính, sheet cho ngữ cảnh hẹp. | Nhiều pattern thiên macOS, gallery bên thứ ba. | Chọn lọc, A–E. Dịch sang semantics Windows/Android trong [phiếu tra cứu](references/qiaomu.md). |
| [Unslop · Damir Sokolovsky](https://heydamir.design/unslop) và skill cục bộ design-taste-frontend, tệp SKILL.md | Kiểm cạnh, cấp chữ, mục đích mỗi màu và focus bằng trình duyệt. | Phần dành cho trang tiếp thị không phù hợp bài học. | Chọn lọc. Dùng dấu chọn, dữ liệu rời rạc và nội dung trang làm trọng tâm. Giữ token ASH, bỏ hiệu ứng trình diễn. |

## Giả thuyết có thể bác bỏ

- A1 chỉ đáng dùng khi người học đọc đồng thời hai phía mà không liên tục zoom và thu sidebar. Đếm lần chuyển vùng, zoom và câu đọc sai. Ở 960, so với A2 mở theo yêu cầu.
- B1 chỉ tốt hơn B2 nếu bớt cuộn mà vẫn tìm được OSCE, tạm dừng và thoát. Đếm lần mở menu sai, bấm nhầm mức và cuộn trước Reveal.
- C1 ưu tiên đổi chương nhanh. C2 phù hợp đọc liên tục nếu người học tìm được ghi chú và quay lại trang mà không mất điểm đọc.
- D1 cho so sánh nhiều trạm, D2 thử che bước tương lai. Nếu nhớ nhầm nhánh hoặc không tìm được nguồn, sửa cách giữ bối cảnh.
- E1 giảm số lần nhập tọa độ. Nếu thời gian tạo nhanh hơn nhưng tỷ lệ hở vùng cao hơn E2, không chấp nhận.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Phương án](DESIGN-CONCEPTS.md) · [Thử nghiệm lại](REGRESSION-STRATEGY.md)
