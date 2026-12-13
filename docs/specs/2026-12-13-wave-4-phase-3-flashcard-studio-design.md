# Wave 4 · Chặng 3 · Flashcard Studio và phân tích ôn thi

Ngày 13/12/2026 · Dự kiến `v1.2` · [Lộ trình hậu-v1](./2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md) · [UI v2](../design/2026-12-12-ui-v2-design-system-and-rollout-plan.md) · [Ảnh 03](../design/mockups-v2/03-desktop-flashcard-image-occlusion.jpg) · [Bàn giao](../HANDOFF.md)

**PO đã duyệt ngày 13/12/2026** tại `33e34de` trên cơ sở `ce67cb2` sau nghiệm thu Chặng 2. Theo dõi triển khai trong HANDOFF.

## 1. Người học sẽ làm gì?

Từ Tổng quan, mở **Điểm yếu** để chọn câu hay sai, câu đúng nhưng chậm hoặc thẻ khó nhớ. Xem bằng chứng theo bài rồi chọn **Ôn cấp tốc**. Sau một Exam chính thức, vào **Xem lại bài thi** để gắn nguyên nhân của từng lỗi và xem mình đã đổi đáp án ra sao. Khi đọc PDF, chọn **Tạo thẻ ảnh**, cắt hình, vẽ vùng che và lưu vào bộ thẻ. Thẻ mới dùng được ngoại tuyến ngay cả khi thiết bị nhận chưa có PDF.

| Phần đã duyệt | Phương án đã duyệt |
| --- | --- |
| Weak-Spot và Leeches | Dùng lịch sử thật trong 30 ngày cho câu hỏi, lấy đến 5 lần gần nhất mỗi câu. Thẻ khó nhớ dựa vào số lần quên khi ôn FSRS. Hiện số mẫu và lý do vào danh sách |
| Cram Mode | Phiên tạm trong Rust, chọn câu hỏi hoặc thẻ. Không ghi lịch sử, không đổi lịch FSRS. Muốn ghi lịch thì mở luồng học thông thường |
| Error Taxonomy | Ghi nhận thay đổi lựa chọn từ phiên Exam mới. Nhãn lỗi và thống kê đổi đáp án lưu trên thiết bị, đi cùng bản sao lưu DB. Chưa đồng bộ riêng qua Drive trong đợt này |
| Image Occlusion | Mỗi vùng hỏi là một thẻ có lịch riêng. Dùng ảnh cắt chung và vùng che đục hoàn toàn. Mặc định che tất cả, hỏi một |
| Tương thích | Giữ `user_version = 1`, giữ bảng cũ. Bổ sung một bảng phụ cho Exam. Lưu kiểu logic `image_occlusion` trong dữ liệu JSON của thẻ `basic` thay vì sửa ràng buộc kiểu thẻ |

## 2. Weak-Spot và Leeches

### 2.1 Nguồn dữ liệu và quy tắc tính

Rust đọc [Schema v1](../../crates/ash-core/src/db/schema_v1.rs) trong một giao dịch đọc nhất quán. Dùng mốc giờ Rust chụp khi mở danh sách. Cửa sổ 30 ngày là 30 × 24 giờ vừa qua. Lọc chuyên đề, bài và trạng thái hợp lệ trước phân trang. Chỉ dùng bài đã nộp, loại phiên bỏ dở, nháp, Cram và lượt chưa trả lời khỏi mẫu đúng/sai. Báo số bỏ trống riêng. Không tính lại điểm bằng đáp án mới.

| Nhóm | Điều kiện mặc định | Cách trình bày |
| --- | --- | --- |
| Chủ đề yếu | Ít nhất 5 câu khác nhau có đáp án. Mỗi câu chỉ lấy lần trả lời gần nhất trong cửa sổ. Tỷ lệ đúng dưới 70% | Hiện đúng/tổng, tỷ lệ và mốc thời gian. Xếp tỷ lệ thấp trước, rồi nhiều mẫu hơn. Dưới 5 câu ghi “Chưa đủ dữ liệu” |
| Câu hay sai | Sai ít nhất 3 lần trong tối đa 5 lần trả lời gần nhất của cùng phiên bản câu hỏi trong cửa sổ | Hiện “Sai 3/5 lần” theo số mẫu thực. Ưu tiên nhiều lần sai, rồi lần sai mới nhất |
| Đúng nhưng chậm | Lần trả lời gần nhất đúng và `active_focus_ms ≥ 90000`. Bỏ số 0 hoặc thời gian thiếu | Hiện thời gian đã ghi, xếp lâu trước. Đây là thời gian tập trung do ứng dụng ghi, không suy ra năng lực lâm sàng |
| Thẻ khó nhớ | Thẻ còn hoạt động, không tạm ngưng, `srs_cards.lapses ≥ 3` trong toàn bộ lịch sử | Hiện số lần quên. Theo [FSRS-5](../../crates/ash-core/src/srs/fsrs5.rs), chỉ tăng khi trạng thái trước là Review và đánh giá Again |
| Thẻ mới | Thẻ còn hoạt động tạo trong 7 × 24 giờ vừa qua | Dùng bộ lọc riêng cho Cram, không tự coi là thẻ yếu |

Giữ liên kết tới phiên bản đã làm khi xem lại. Nếu bản hiện hành khác, ghi “Câu đã cập nhật” và chỉ đưa bản hiện hành hợp lệ vào phiên mới. Không trộn số lần sai của hai phiên bản. Mỗi mục chỉ xuất hiện một lần khi chọn nhiều nhóm, giữ đủ lý do. Phá hòa bằng ID ổn định. Đếm giao bộ lọc trên toàn bộ tập, trả tối đa 50 dòng mỗi trang. Không cộng số lượng các nhóm có giao nhau. Không có dữ liệu thì chỉ rõ cần học hay bỏ bớt bộ lọc.

### 2.2 Bố cục

Tổng quan có lối vào **Điểm yếu**. Tại đó tách **Câu hỏi** và **Thẻ**, cho lọc theo chuyên đề/bài hoặc bộ thẻ. Mỗi hàng có lý do, số mẫu, hành động xem lại và ô chọn. Giữ lựa chọn theo ID khi chuyển trang. Khi dữ liệu vừa đổi, đối chiếu lại trước khi tạo phiên và thông báo số mục đã loại. Không đặt bảng phân tích cạnh đáp án đang ôn trong ảnh 03.

## 3. Cram Mode

- Dùng một loại nội dung cho mỗi phiên. Với MCQ, dùng lại [PracticeStore](../../crates/ash-core/src/qbank/session/practice.rs) ở chế độ Tutor, kiểm tra ID tại Rust và giữ thứ tự các bước của ca tuần tự. Nếu cần thêm thành viên ca, hiển thị tổng mới trước khi bắt đầu. Với thẻ, chụp danh sách ID trong RAM, không giới hạn theo ngày đến hạn.
- Hiện cố định **Ôn cấp tốc · Không cập nhật FSRS**. Không cho chuyển sang ghi lịch giữa phiên. Thẻ dùng **Ôn lại** hoặc **Đã nhớ** sau khi lật. Mỗi mục chọn Ôn lại được xếp cuối tối đa một lần. Báo riêng số mục và số lượt. Kết thúc hiển thị tóm tắt trong RAM, không có nút ghi ngược kết quả.
- Chỉ có một phiên tạm. Nếu đang có nháp thì cho quay lại hoặc chủ động kết thúc. Đóng WebView và mở lại trong cùng tiến trình có thể lấy lại phiên. Khi kết thúc tiến trình, khôi phục DB hoặc chủ động bỏ phiên, xóa trạng thái. Nếu thẻ bị xóa, tạm ngưng hoặc thay phiên bản giữa phiên, bỏ qua và thông báo.
- Mọi IPC Cram tách khỏi [review_flashcard](../../crates/ash-core/src/flashcards/store.rs). Không gọi ghi điểm, cập nhật lịch, tạo log hoặc outbox. Không cho bắt đầu hoặc tiếp tục Cram khi đang có Exam chính thức hay nháp. Không cho Exam mới bắt đầu chồng lên Cram.

## 4. Error Taxonomy và thay đổi đáp án

Khi xem lại Exam đã nộp, mỗi câu sai có một nhãn tùy chọn, đổi hoặc bỏ được. Danh sách gồm **Hổng kiến thức**, **Đọc sót dữ kiện**, **Nhầm liều/phác đồ**, **Đổi đúng thành sai** và **Khác**. Giữ “Chưa phân loại” và “Bỏ trống” riêng. Nhãn do người học chọn độc lập với thống kê tự động. Không suy đoán nguyên nhân từ thời gian.

**Ghi nhận.** Tạo bảng phụ `exam_item_insights` một lần theo giao dịch cho DB v1 mới hoặc đã có, kể cả sau khôi phục. Khóa là `study_session_items.id` trong kho, có khóa ngoại. Ghi một dòng cho từng câu ngay khi tạo Exam chính thức mới. Dòng chứa cờ `tracking_complete`, lựa chọn đầu, lựa chọn không rỗng gần nhất, số lần đổi, mã nhãn và thời điểm sửa. Đặt cờ theo dõi từ đầu cho phiên mới. Phiên cũ được gắn nhãn hồi cứu có cờ 0 và số lần đổi chưa xác định. Không sửa `answer_attempts`, `question_revisions` hoặc dữ liệu cũ. Bảng phụ phải có ràng buộc ordinal 1–4, bộ đếm không âm và danh sách nhãn hợp lệ. Do [migrator](../../crates/ash-core/src/db/migrator.rs) trả về ngay khi phiên bản là 1, đặt bước khởi tạo bảng phụ sau kiểm tra phiên bản, trên cả đường mở DB có sẵn và tạo mới. Nếu bảng có sẵn nhưng cấu trúc sai, báo lỗi rõ và không tự xóa.

- Ghi trong cùng giao dịch với [cập nhật đáp án](../../crates/ash-core/src/qbank/session.rs), kể cả khóa bước ca. Chọn lần đầu chưa tính đổi. Gửi trùng, đổi cờ, tải lại, xóa lựa chọn và chọn lại cùng đáp án không tăng đếm. A → B → A là hai lần đổi, kết quả đầu và cuối giống nhau.
- Tỷ lệ đổi = số câu đã đổi ít nhất một lần / số câu có theo dõi và có đáp án cuối. So lựa chọn đầu và đáp án nộp với đáp án đúng của phiên bản đã thi để phân nhóm đúng → sai, sai → đúng, sai → sai, đúng → đúng. Chỉ thống kê chuyển đổi trong nhóm từng đổi. Không chia cho 0. Thời gian theo chuyên đề chỉ dùng giá trị dương và ghi số mẫu có thời gian.
- Phiên cũ, phiên từ máy khác hoặc câu thiếu chuỗi theo dõi ghi “Không có dữ liệu đổi đáp án”. Cho gắn nhãn hồi cứu nhưng đánh dấu thiếu theo dõi. Tuyệt đối không lấy đáp án cuối giả làm đáp án đầu. Nháp không ghi bảng này.
- Lưu phần bổ sung theo thiết bị trong DB chính để sao lưu và khôi phục cùng phiên. Giữ nguyên sự kiện đồng bộ phiên v1. Hiện “Chỉ trên thiết bị này” cạnh nhãn và báo cáo. Nếu cần đồng bộ nhãn giữa máy, phải duyệt riêng khóa liên máy và cách hợp nhất sửa/xóa trước khi làm phần này.

## 5. Image Occlusion từ PDF

**Tạo thẻ.** Dùng thao tác chọn vùng trong trình đọc, kéo hoặc chỉnh bằng bàn phím, sau đó thêm hình chữ nhật che nhãn. Có hoàn tác, xóa, đánh số và xem thử. Mỗi vùng hỏi cần câu trả lời riêng, Clinical Pearl tùy chọn. Chọn bộ thẻ và báo số thẻ sẽ lưu. Chỉ tạo sau khi xác nhận. Hủy bỏ không sinh thẻ, tệp mồ côi hay sự kiện đồng bộ.

**Lưu ảnh.** Gửi cho Rust ID sách, phiên bản tệp, trang vật lý và vùng cắt chuẩn hóa. [PdfEngine](../../crates/ash-core/src/library/pdf_engine.rs) dựng trực tiếp vùng cần thiết từ PDF, có xét xoay trang. Không chụp màn hình hoặc lấy ảnh từ mạng. Kiểm tra số hữu hạn, kích thước dương và mọi cạnh trong [0, 1]. Vùng che tính theo ảnh đã cắt. Chặn ảnh vượt [giới hạn media](../../crates/ash-core/src/flashcards/media.rs) 5 MiB hoặc 8.192 px mỗi chiều, giới hạn thêm 8 triệu pixel cho vùng cắt đầu ra trước cấp phát. Cho thu nhỏ hoặc cắt lại khi vượt.

**Tương thích v1.** Cột `flashcards.card_type` chỉ nhận `basic` và `cloze`. Lưu thẻ ảnh dưới dạng `basic`, nguồn `manual`, ảnh gốc trong `image_refs_json` và `flashcard_media_blobs` theo SHA-256. Dùng `source_ref_json.occlusion` có phiên bản 1, loại logic `image_occlusion`, ID nhóm, ID vùng hỏi, danh sách hình chữ nhật có ID, chế độ che, SHA-256 ảnh, sách, trang và vùng cắt. Dùng `front` cho câu hỏi trung tính, `back` cho đáp án, `extra_note` cho Clinical Pearl. Không đưa đáp án vào chú thích ảnh, tên tệp hay JSON vùng che.

- Một vùng hỏi tương ứng một thẻ và một lịch FSRS. Nhiều thẻ dùng cùng blob. Lưu nhóm trong một giao dịch, kiểm tra trùng khi thử lại. Chỉnh hình học cập nhật nhóm theo ID ổn định. Vùng cũ giữ lịch, vùng thêm có lịch mới, xóa vùng phải xác nhận và dùng tombstone. Tránh xóa blob còn tham chiếu.
- Giữ luồng [ZIP](../../crates/ash-sync/src/local_zip.rs), [Drive](../../crates/ash-sync/src/drive.rs) và [merge](../../crates/ash-sync/src/merge.rs) của thẻ. Thử nhận thẻ trước blob, thiếu PDF, trùng sự kiện và xóa nhóm một phần. Khi thiếu hoặc sai ảnh, sai tọa độ hoặc phiên bản lạ, không hiện ảnh gốc, không cho chấm. Cho bỏ qua và chỉ cách khôi phục. Bản cũ có thể hiển thị thẻ dạng Basic và thiếu tính năng che. Cần xác minh sửa bằng bản cũ không làm mất metadata trước khi cho phép dùng hai phiên bản đồng thời.

**Ôn.** Mặc định che toàn bộ, hỏi một vùng đánh số. Tùy chọn chỉ che vùng đang hỏi. Rust tạo hình đã che bằng màu đặc 100%, làm tròn cạnh ra ngoài trước khi gửi ảnh câu hỏi. Không vẽ ảnh gốc rồi chờ lớp phủ tải. Trước khi lật, không đưa đáp án, Clinical Pearl hoặc ảnh gốc vào DOM, alt, nhãn truy cập hay phản hồi IPC của lượt hỏi. Sau **Hiện đáp án** hoặc Space mới trả ảnh gốc, đáp án và ghi chú. Vô hiệu phản hồi cũ khi đổi thẻ, phiên, kho hoặc bắt đầu thi. Bốn mức FSRS chỉ dùng cho ôn thường sau khi lật, khoảng thời gian lấy từ Rust.

## 6. Giao diện và tiêu chí chung

Theo [ảnh 03](../design/mockups-v2/03-desktop-flashcard-image-occlusion.jpg), từ 1024 CSS px thu sidebar còn 52 px bằng cơ chế hiện có và khôi phục khi thoát. Ảnh ở bên trái, câu hỏi và điều khiển ở bên phải. Từ 768 đến 1023 px và trên điện thoại, xếp ảnh trên câu hỏi, tránh đặt nút lên vùng ảnh. Zoom và pan không làm đổi tọa độ. Phân biệt rõ chế độ sửa với chế độ ôn. Trên 390–412 dp dành hàng riêng cho bốn mức FSRS.

Ba chế độ bề mặt, vùng chạm ≥ 48 dp, chữ thường ≥ 4,5:1. Nút chữ nhỏ dùng `#C35039`, viền và điểm nhấn dùng `#C8553D`. Chặn Space, số và phím tắt khi nhập liệu, `isComposing`, mã 229 hoặc có hộp thoại con. Tránh kích hoạt hai lần khi nút đang có tiêu điểm. Android Back đóng từng lớp, xác nhận khi có sửa chưa lưu. Giữ non-CDS, 100% ngoại tuyến và không thêm quyền Android.

## 7. Thứ tự triển khai sau khi duyệt

| Bước | Phần giao | Kiểm tra bắt buộc |
| --- | --- | --- |
| 1 | Weak-Spot | Dữ liệu rỗng, biên 30 ngày, 4/5 mẫu, đúng 70%, 89.999/90.000 ms, bản câu đã thay đổi, lọc và đếm không trùng |
| 2 | Leeches | Sai 2/3 lần và 3/5 lần, thẻ có 2/3 lapses, tạm ngưng, xóa, đánh giá bị thay thế và không cộng hai lần sau đồng bộ |
| 3 | Cram Mode | So toàn bộ trạng thái SRS, log, phiên, đáp án, thống kê và outbox trước/sau hoàn tất, bỏ dở, mở lại, hết hạn và khôi phục. Lịch sử phải không đổi |
| 4 | Error Taxonomy | Exam thường và ca tuần tự, đổi qua lại, nộp do hết giờ, sửa nhãn, thiếu dữ liệu cũ, ZIP v1 hai chiều và tải lại nháp |
| 5 | Image Occlusion | Cắt từ PDF 649,27 MiB, xoay, zoom, chồng vùng, so từng pixel vùng che trước khi lật, kiểm tra DOM và IPC, sửa nhóm, khôi phục, nhận qua ZIP và Drive giả lập khi thiếu PDF |

Trước khi triển khai, kho QA có 6 sách, không có thẻ, chỉ có một lượt trả lời và không có thời gian tập trung dương. Dùng bộ dữ liệu kiểm thử tổng hợp riêng cho các ngưỡng và lịch sử thẻ, giữ kho 6 sách để thử cắt hình và đo hồi quy. Mỗi bước có commit và kiểm thử riêng. Kết thúc chạy Rust toàn workspace, Clippy `-D warnings`, TypeScript, Vitest, kiểm tra tài nguyên offline, Windows Portable và giả lập API 35 trên kho QA riêng. Chạy lại cổng tìm kiếm và sao lưu Chặng 2. Ghi bằng chứng và giới hạn vào HANDOFF. Trước phát hành còn cổng Android thật và bản phân phối.

**Hoàn tác.** Dừng ghi tính năng mới rồi hoàn tác commit theo thứ tự ngược. Không xóa bảng phụ, thẻ, blob, lịch FSRS hoặc dữ liệu người học. Kiểm tra bản v1 mở được bản sao DB và bản sao lưu trước khi phát hành. Chặng 4 cần đặc tả và phê duyệt riêng sau nghiệm thu Chặng 3.

## 8. Kiểm chứng trên bản QA

Ngày 13/12/2026, nhánh `codex/wave-4-flashcard-studio` có mã ứng dụng tại `40dd30b` và kiểm thử bổ sung tại `e2e1344`. Đã triển khai trên bản QA riêng. Chưa phát hành, chưa mở Chặng 4.

| Hạng mục | Bằng chứng |
| --- | --- |
| Phân tích và Leeches | `769d038`, `cd84145`. Kiểm thử sáu lượt, lấy năm lần gần nhất, mốc 30 ngày, ngưỡng 4/5, 70%, 89.999/90.000 ms và 2/3 lần quên. Một câu đúng chậm đồng thời hay sai chỉ xuất hiện một lần. Kiểm lại 51 thẻ trước phân trang, còn 49 sau khi xóa một và tạm ngưng một. Mỗi lần lên kế hoạch và bắt đầu ôn đều lọc lại toàn tập. |
| Ôn cấp tốc | `5cb19c7`. Thử SQLite chỉ đọc cho ca tuần tự và hàng đợi thẻ. Xác nhận lại nếu kế hoạch thay đổi. Trên cả hai nền tảng, thu rồi mở lại một thẻ, chọn Ôn lại rồi Đã nhớ cho kết quả một mục, hai lượt. Chấm ở luồng ôn thường giảm hàng đợi từ 5 xuống 4. Khi có Cram, tạo Exam bị từ chối. |
| Exam | `b45c36d`. A → B → A có hai lần đổi, thử gửi lặp, đổi cờ, khóa ca, hết giờ, sửa và bỏ nhãn. Khôi phục ZIP của DB v1 có và chưa có bảng phụ, giữ trạng thái thiếu theo dõi của phiên cũ. Bảng sai cấu trúc bị từ chối. Gọi các IPC phân tích, Cram, ảnh và sửa nhóm trong Exam chính thức và nháp đều bị chặn. |
| Thẻ ảnh | `63a66c9`. Cắt PDF 649,27 MiB trên hai nền tảng. Kiểm tra pixel hình chữ nhật chồng nhau và biên lẻ. So phần cắt với trang dựng đầy đủ tại 0°, 90°, 180°, 270° và hai mức thu phóng. Lưu lặp không nhân đôi thẻ. Sửa vùng giữ ID và số lần quên, xóa cần xác nhận. Thử lỗi lưu, ảnh thiếu, sai SHA, phiên bản lạ, chuyển qua Drive giả lập rồi nhập ZIP hai lần khi thiếu PDF. |
| Giao diện | `40dd30b`. Mặt hỏi không có đáp án, Clinical Pearl hoặc ảnh gốc trong DOM hay IPC. Sau khi lật có bốn khoảng ôn FSRS. Đo 15 tổ hợp ở 390/412 dp trên giả lập và 768/1024/1280 CSS px trên Windows với ba chế độ nền. Không tràn ngang, chiều cao nút ôn ảnh tối thiểu 48 px. Android Back lần lượt rời xem thử, hỏi bỏ thay đổi, quay lại sửa hoặc đóng. Ở màn xác nhận Cram, Back giữ lựa chọn. |
| Xây dựng | Rust workspace 192/192, Clippy `-D warnings`, TypeScript, Vitest 161/161 trong 21 tệp. Kiểm tra ngoại tuyến đạt 11 tệp, 8 WOFF2. Vite cảnh báo gói JS chính 650,95 kB. APK x86_64 ký debug v2, SHA-256 khớp bản cài trên giả lập API 35. |

### Đo lại Chặng 2

Đo lần lượt trên kho QA đã lập chỉ mục 13.078 trang của 6 sách, 5 trang không chữ, 0 lỗi. Với từng truy vấn trong bộ 8 truy vấn của Chặng 2, bỏ 5 lượt làm nóng rồi lấy p95 của 30 lượt tiếp theo. Mỗi lần đo ZIP đều xác nhận đã tạo bản mới.

| Nền tảng | p95 Rust cao nhất | p95 qua IPC cao nhất | Ba lần tạo ZIP tự động |
| --- | ---: | ---: | --- |
| Windows Portable | 4,771 ms | 6,0 ms | 684,6 / 645,4 / 665,3 ms |
| Android giả lập API 35 | 4,669 ms | 11,9 ms | 779,4 / 739,3 / 706,7 ms |

ZIP cuối mỗi nền tảng có 51 tệp theo manifest, đúng kích thước và SHA-256, không chứa cache PDF. SQLite đạt kiểm tra toàn vẹn và khóa ngoại, `user_version = 1`. Có 5 thẻ với đủ blob và 8 dòng theo dõi đã đổi hai lần ở mỗi kho. Số đo này áp dụng khi đo riêng từng nền tảng, cache đầy.

### Giới hạn và bước tiếp theo

- Đợt này dùng tối đa 100 vùng cho một nhóm và lưu tối đa 50 trạng thái hoàn tác trong trình chỉnh. Các giới hạn này là lựa chọn triển khai. Khi sửa nhóm, dùng lại ảnh đã cắt để không phụ thuộc PDF cũ.
- Đã kiểm tra khôi phục dữ liệu v1 trong bản mới. Chưa xác minh chiều ngược bằng tệp thực thi v1 cũ, nhất là khi bản cũ chỉnh thẻ ảnh. Tránh sửa cùng nhóm bằng hai phiên bản trước khi xác minh.
- Truyền thẻ qua Drive giả lập rồi nhận sự kiện trước blob ở máy thứ ba. Sự kiện được hoãn, chưa hiện thẻ. Nhập ZIP có blob hai lần chỉ tạo một thẻ và ôn được khi không có PDF. Chưa thử trên Drive thật.
- Đã đo màu chữ và nền ở Điểm yếu, mặt hỏi, mặt trả lời, trình chỉnh thẻ ảnh và báo cáo Exam trên hai nền tảng với ba chế độ nền. Tỷ lệ thấp nhất trong các mẫu là 4,566:1.
- Trước phát hành còn Android thật, ARM64, Drive thật và cổng phân phối. Giữ kiểm tra tải đồng thời của Chặng 2. Chặng 4 cần quyết định riêng.
