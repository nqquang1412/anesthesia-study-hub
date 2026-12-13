# Wave 4 · Chặng 4 · Lưu đồ OSCE và Sổ tay Công thức/Thuốc

**PO đã duyệt thiết kế v1.3 ngày 13/12/2026** tại `52f119d` trên nền mã `1eb5dfb` sau QA Chặng 3. Phạm vi phê duyệt gồm bốn quyết định ở Mục 1 và kế hoạch triển khai ở Mục 7. Theo dõi tiến độ tại [HANDOFF](../HANDOFF.md).

[Đặc tả gốc, mục 10.3](./2026-12-09-anesthesia-study-hub-rs-design.md) · [Lộ trình hậu-v1, mục 4](./2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md) · [UI v2](../design/2026-12-12-ui-v2-design-system-and-rollout-plan.md) · [Desktop 04](../design/mockups-v2/04-desktop-osce-crisis-calculator.jpg) · [Android 05](../design/mockups-v2/05-mobile-android-3screen-showcase.jpg) · [HANDOFF](../HANDOFF.md)

## 1. Mục tiêu và quyết định đã duyệt

Người học có thể tự kể lại một lưu đồ OSCE, đối chiếu từng bước với tài liệu, luyện tính trên số liệu giả định và lưu bản ghi chú của mình. Cả hai phần dùng được khi tắt mạng và chưa đăng nhập Google.

**Đã chốt theo lộ trình.** Có mẫu tích hợp với nguồn cố định, cho chỉnh sửa và bổ sung, đồng bộ qua Drive, dùng hệ mét kể cả Devine IBW. Ghi thời gian từng bước OSCE và đưa độ thuộc vào FSRS. Mọi màn hình của hai phần luôn hiện nguyên văn **“Phục vụ học tập, không thay thế phác đồ lâm sàng”**.

| Quyết định cho v1.3 | Phương án đã duyệt | Hệ quả người học nhìn thấy |
| --- | --- | --- |
| Phạm vi học liệu đầu tiên | Bốn chủ đề OSCE, Devine IBW, một thang điểm và một mẫu thẻ thuốc theo mục 2 | Chỉ hiện nội dung đã kiểm tra nguồn. Bản cá nhân có nhãn riêng |
| Cách luyện OSCE | Xem tự do hoặc nhớ từng bước. Một lịch FSRS cho cả lưu đồ khi người học chọn đưa vào lịch | Thời gian và lượt bỏ qua chỉ phục vụ tự xem lại. Người học tự chấm sau khi hoàn thành |
| Công thức và thuốc | Hàm Rust đã kiểm chứng cho mẫu tích hợp. Trình tạo biểu thức có kiểm tra đơn vị cho bản cá nhân. Thẻ thuốc để tra cứu và làm bài tập giả định | Sửa mẫu tạo bản riêng. Kết quả không tự điền sang lưu đồ hay đề xuất điều trị |
| Lưu trữ và đồng bộ | Bảng phụ trong SQLite v1, nội dung cá nhân có phiên bản, kênh Drive riêng cho học liệu. Lịch ôn dùng thẻ Basic tương thích v1 | Đồng bộ nội dung, ghi chú đã lưu và lịch ôn. Không gửi bản nháp, thời gian từng bước hoặc số liệu nhập thử |

**Duyệt thiết kế và duyệt nội dung là hai việc riêng.** PO đã cho phép xây chức năng và kiểm thử bằng dữ liệu giả định. Chưa có mẫu y khoa nào được phê duyệt để phân phối. Trước khi phân phối từng mẫu y khoa, cần đối chiếu bản nguồn cụ thể, điều kiện sử dụng và nội dung tiếng Việt với người phụ trách chuyên môn. Không coi chữ, số, liều hoặc trích dẫn trong ảnh 04–05 là dữ liệu chuẩn.

## 2. Học liệu và nguồn

**Cập nhật theo PO ngày 14/12/2026.** Bộ 0.2.0 R1 tích hợp 7 mục theo [hồ sơ R1](../benchmarks/2026-12-13-ui-v2-content-review.md). Bỏ yêu cầu tên người duyệt và bằng chứng quyền sử dụng trong hồ sơ. Giữ ngày duyệt, nguồn, vị trí giáo trình, trạng thái nguồn, kiểm thử và mã băm. Nội dung về danh mục trống bên dưới mô tả giai đoạn trước R1.

### 2.1. Danh mục đầu tiên

Các liên kết dưới đây dành cho người biên soạn đối chiếu. Ứng dụng đóng gói văn bản đã biên soạn, metadata và bộ kiểm thử phiên bản ngay trong bản cài. Không tải các trang này lúc chạy.

| Mục học được đề xuất | Nguồn đối chiếu ban đầu | Phần phải xác nhận trước khi đóng gói |
| --- | --- | --- |
| Ngộ độc thuốc tê toàn thân (LAST) | [ASRA, checklist 2020](https://asra.com/news-publications/asra-updates/blog-landing/guidelines/2020/11/01/checklist-for-treatment-of-local-anesthetic-systemic-toxicity) | Phiên bản, phạm vi và quyền sử dụng hình hoặc checklist. Biên soạn câu hỏi nhớ lại riêng |
| Tăng thân nhiệt ác tính (MH) | [MHAUS, Managing a Crisis](https://www.mhaus.org/healthcare-professionals/managing-a-crisis/) | Chốt ngày truy cập, phiên bản và các nhóm bước được dùng cho trạm |
| Đặt nội khí quản khó ngoài dự kiến ở người lớn | [DAS 2025, Ahmad và cộng sự, BJA 2026](https://pubmed.ncbi.nlm.nih.gov/41203471/) | Giữ đúng đối tượng và nhánh của phiên bản đã chọn. Tách các bối cảnh khác thành mục riêng |
| Phản vệ chu phẫu | [Resuscitation Council UK, Peri-operative anaphylaxis](https://www.resus.org.uk/sites/default/files/2024-01/2526%20AAP%20RCUK%20periop%20anaphylaxis-8C.pdf) | Tên bản, ngày cập nhật, đối tượng và nguồn cho từng nhánh |
| IBW theo Devine | [Ideal body weight: a commentary, bảng so sánh công thức](https://pmc.ncbi.nlm.nih.gov/articles/PMC8646317/) và [nguồn gốc các phương trình IBW](https://pubmed.ncbi.nlm.nih.gov/10981254/) | Đối chiếu hệ số, miền áp dụng, giới hạn và bản quy đổi hệ mét với giáo trình |
| Apfel rút gọn | [Apfel và cộng sự, Anesthesiology 1999](https://pubmed.ncbi.nlm.nih.gov/10485781/) | Đối chiếu tiêu chí, cách tính điểm và phạm vi với giáo trình. Chỉ luyện cộng điểm |
| Thẻ thuốc mẫu, dự kiến propofol | [Ví dụ nhãn chế phẩm trên DailyMed](https://www.dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=548d5192-2e5e-4c1b-8f17-940b6e791ae5) | Xác nhận giáo trình, chế phẩm, quốc gia, ngày sửa nhãn và đơn vị. Không suy rộng giữa các chế phẩm |

Mỗi công thức, thang điểm và thẻ thuốc tích hợp phải có thêm **giáo trình, ấn bản, chương và trang hoặc bảng cụ thể**. Các bài báo và nhãn trên là điểm đối chiếu. Chưa có trang sách xác nhận thì chưa đạt điều kiện xuất bản. Các chủ đề tiếp theo gồm co thắt thanh quản, phong bế tủy sống cao, truyền máu khối lượng lớn, LBW/TBW, độ thanh thải, MAC theo tuổi, ASA, Mallampati, STOP-BANG và RASS. Phân loại mô tả dùng bài tập nhận biết, không ép thành phép cộng điểm. Mỗi lần bổ sung đi qua cùng quy trình duyệt.

### 2.2. Hợp đồng nguồn và phiên bản

- Một nguồn có `sourceId`, tác giả hoặc tổ chức, tên, năm hoặc ngày phiên bản, ấn bản, vị trí tra cứu, DOI/URL nếu có, ngày đối chiếu và tình trạng quyền sử dụng. Trang web không có số trang dùng tiêu đề mục và ngày truy cập. Một mục học có ít nhất một nguồn, mỗi bước, hằng số và trường thuốc truy được về nguồn tương ứng.
- Gói tích hợp có `packVersion`, `itemId` ổn định, `revisionId`, ngôn ngữ, loại, phạm vi áp dụng, nguồn, ngày duyệt và SHA-256 nội dung chuẩn hóa. Kiểm tra khi build và khi nạp. Lỗi một mẫu thì cô lập mẫu đó, báo rõ nguyên nhân, vẫn dùng được các mẫu hợp lệ. Không gắn nhãn “đã duyệt” dựa vào dữ liệu tự khai từ Drive.
- Ngay dưới tiêu đề có tên nguồn ngắn và phiên bản. **Xem nguồn** mở chi tiết ngoại tuyến. Nếu đã có sách trong kho, dùng [bộ phân giải trích dẫn](../../crates/ash-core/src/knowledge/citation_resolver.rs), phân biệt trang in và trang PDF. Chỉ mở tự động khi khớp duy nhất và trang hợp lệ. Nhiều kết quả thì cho chọn, thiếu sách giữ nguyên trích dẫn. Không tải PDF, gửi đường dẫn máy hay tự mở web.
- **Tạo bản riêng** giữ nguồn gốc và revision gốc ở chế độ chỉ đọc. Người học có thể sửa, bổ sung nguồn, xem khác biệt, lưu, nhân bản hoặc xóa bản riêng. Nội dung sửa có nhãn **Cá nhân · Chưa được thẩm định**. Với mục tạo từ đầu, người học khai báo nguồn và xác nhận đã đối chiếu trước khi kích hoạt. Mọi sửa đổi làm mất xác nhận trước đó. Nháp được thiếu nguồn, chưa được luyện, tính hay đồng bộ. Khi mẫu gốc thay đổi, hiện hai phiên bản và cho chọn cập nhật bản sao. Không ghi đè ghi chú hoặc sửa ngược lịch sử.

## 3. Lưu đồ OSCE

### 3.1. Từ danh mục đến hoàn thành

1. Mở **OSCE & Sổ tay → Lưu đồ OSCE**. Tìm có dấu hoặc không dấu theo tên, viết tắt và thẻ chủ đề. Lọc Mẫu tích hợp, Cá nhân, Đã lưu và Đến hạn. Mỗi dòng hiện nguồn, phiên bản, trạng thái lịch ôn và lần luyện gần nhất nếu có.
2. **Xem lưu đồ** hiện toàn bộ bước, mối nối, nhánh và giải thích có nguồn. Có thể đọc dạng danh sách theo thứ tự bằng bàn phím hoặc trình đọc màn hình. Xem, tìm, ghi chú và xem nguồn không tạo phiên hay đổi lịch.
3. **Luyện từng bước** chốt phiên bản và tình huống giả định. Hiện câu dẫn và bước hiện tại. Người học tự kể lại rồi chọn **Đối chiếu** để xem ý cần nhớ và nguồn. Đánh dấu **Nhớ đủ**, **Cần ôn** hoặc **Bỏ qua**. Bỏ qua được ghi riêng. Không đưa đáp án bước sau vào DOM, nhãn trợ năng hoặc phản hồi IPC trước khi mở.
4. Với nút rẽ nhánh, người học chọn tình tiết do tác giả viết sẵn và thấy lý do của nhánh sau đối chiếu. Không lấy dữ liệu từ máy tính, cảm biến, hồ sơ, điểm số hoặc thời gian để quyết định nhánh. Cho quay lại trong lượt luyện tự do. Nếu đổi nhánh, loại các bước sau điểm rẽ khỏi kết quả và yêu cầu xác nhận. Không tính bước không đi qua vào mẫu số.
5. Khi đến nút kết thúc, hiện tên nhánh, số bước thực đi qua, số nhớ đủ, cần ôn, bỏ qua và thời gian từng bước. Khi còn nhánh chưa chọn, chỉ ghi “Bước N”, không đoán tổng. Cho xem lại nguồn hoặc luyện lại. Thời gian không được diễn giải thành năng lực lâm sàng.

**Tình huống nghiệm thu giả lập.** Trạm có bước A, rồi chọn B hoặc C, cùng kết thúc ở D. Người học đi A → C → D, bỏ qua C và nhớ đủ hai bước còn lại. Kết quả là 2/3 nhớ đủ, một bỏ qua, B không có thời gian. Mở lại kết quả không phát sinh lượt ôn mới.

**Hai chế độ độc lập.** Với trạm chưa đăng ký, nút chính là **Luyện tự do**. Khi đến hạn, ưu tiên **Ôn theo lịch** và vẫn cho luyện tự do. Ở cả hai chế độ, chỉ tính kết quả tự đánh dấu. Không đếm ngược hoặc phát tín hiệu thúc giục xử trí. Lượt tự do có thể dùng tình huống khác khi luyện lại.

### 3.2. Biên soạn, đồng hồ và phục hồi

- Trình sửa gồm danh sách bước và khung xem thử. Mỗi nút có ID bền vững, loại `step | branch | end`, câu dẫn, nội dung đối chiếu, nguồn và các cạnh có nhãn. Có thêm, nhân bản, sắp xếp, nối, hoàn tác và xem thử. Khi xóa nút đang được trỏ tới, liệt kê các liên kết phải sửa.
- Rust kiểm tra một điểm bắt đầu, đích tồn tại, mọi nút tới được, bước thường có một đích, nhánh có ít nhất hai lựa chọn phân biệt, nút kết thúc không có cạnh ra. Mọi đường phải kết thúc. Bản đầu không cho vòng lặp. Lỗi chỉ đúng nút và giữ nháp. Giới hạn tối đa 100 nút và 8 lựa chọn mỗi nhánh.
- Dùng đồng hồ đơn điệu trong tiến trình. Thời gian nhớ lại bắt đầu khi bước hiện rõ và dừng ở lần đối chiếu hoặc bỏ qua đầu tiên. Tạm dừng khi mất tiêu điểm, vào nền, mở nguồn, mở hộp thoại hoặc người học bấm dừng. Không tính thời gian đọc đáp án hay khoảng ứng dụng đã tắt. Mẫu thiếu ghi “Chưa ghi nhận”, không thay bằng 0.
- Lưu checkpoint cùng thao tác chuyển bước, gồm revision, đường đi, câu đã mở, đánh dấu và thời gian tích lũy. Một lượt đang luyện trên mỗi thiết bị. Mở lại ở trạng thái tạm dừng. Mẫu thay đổi vẫn dùng revision đã chốt. Nếu thiếu revision, giữ lịch sử và cho bắt đầu lượt mới. Bỏ dở cần xác nhận và không ghi FSRS.

### 3.3. Lịch ôn tương thích Schema v1

[Schema hiện tại](../../crates/ash-core/src/db/schema_v1.rs) chỉ nhận `qbank` và `flashcard` trong `srs_cards.card_kind`. Dùng **một thẻ Basic liên kết cho mỗi lưu đồ đã đăng ký ôn**, với ID xác định từ UUID của lưu đồ. Bản riêng có UUID khác. Không tạo thẻ cho từng bước hoặc tạo hàng loạt khi cài đặt.

- **Đưa vào lịch ôn** tạo thẻ và lịch trong cùng giao dịch. Dùng UUIDv5 với namespace cố định của ứng dụng và tên `osce/<itemId>`. Bổ sung đường tạo ID xác định trong [kho thẻ](../../crates/ash-core/src/flashcards/store.rs), giữ cách cấp ID hiện tại cho các thẻ khác. Nếu trùng ID mà metadata khác, dừng và báo xung đột. Dùng `source_kind=manual`, `source_ref_json.osce` chứa phiên bản định dạng, ID lưu đồ và revision tham chiếu. Mặt trước là tên trạm, mặt sau là hướng dẫn mở trạm và trích dẫn ngắn kèm nhãn học tập. Không nhúng nội dung xử trí vào thẻ tương thích. Hai máy cùng đăng ký phải hội tụ về một ID.
- Hàng đợi thẻ có lối **Mở trạm**. Đếm đúng một lần trong tổng đến hạn. Tách thẻ liên kết khỏi trình sửa Basic, lượt Cram thẻ và thao tác chấm trực tiếp. Khi thiếu lưu đồ hoặc phiên bản, báo đang thiếu học liệu, cho bỏ qua, không ghi điểm. Đưa ra khỏi lịch bằng tạm ngưng. Xóa bản riêng cũng tạm ngưng thẻ và giữ lịch sử.
- Lượt **Luyện tự do** chỉ lưu kết quả tại máy. Lượt **Ôn theo lịch** hoàn thành hiển thị bốn mức FSRS-5 và khoảng ôn từ [Rust](../../crates/ash-core/src/srs/store.rs). Cho kết thúc mà không chấm. Không tự chọn mức, không gán “đã thành thạo” hoặc hẹn cố định 10 phút như ảnh 05. Ghi mức tự chấm, log, trạng thái lượt và outbox trong một giao dịch với khóa `osce:<runId>`. Bấm hai lần hoặc thử lại sau khi mất phản hồi không tăng số lượt.
- Chỉnh sửa giữ lịch theo ID. Nếu revision thay đổi giữa lượt, lưu kết quả trên bản cũ và yêu cầu luyện lại bản mới trước khi chấm. Khi có hai máy ôn độc lập, dùng cơ chế hợp nhất log hiện có. Không dùng thời gian để sửa rating.

## 4. Sổ tay Công thức/Thuốc

### 4.1. Tra cứu và luyện tính

| Loại | Nội dung và thao tác | Kết quả |
| --- | --- | --- |
| Công thức | Tên, ký hiệu, biến, đơn vị, giả thiết, miền áp dụng, biểu thức và nguồn. Chọn ví dụ hoặc nhập dữ liệu giả định | Hiện từng phép thế số, đơn vị và kết quả đã làm tròn. Xóa toàn bộ dữ liệu thử bằng một thao tác |
| Thang điểm | Tình huống học tập, tiêu chí theo nguồn, lựa chọn chưa trả lời tách khỏi “Không” | Chỉ tính khi đủ trường. Hiện điểm thành phần và tổng, không tự đề xuất xử trí |
| Thẻ thuốc | Tên hoạt chất, dạng và hàm lượng, nhóm, cơ chế, điểm cần nhớ, thông tin liều học thuật theo từng bối cảnh có nguồn, ghi chú cá nhân | Tra cứu tĩnh. Bài tập quy đổi chỉ dùng các đại lượng do đề bài hoặc người học cung cấp, không chọn thuốc hay tự suy ra liều |

**Ranh giới non-CDS.** Gọi vùng nhập **Bài tập giả định**. Không có hồ sơ bệnh nhân, danh tính, kết nối thiết bị, cảnh báo điều trị, phân loại an toàn, đề nghị dùng thuốc, chỉ định, đơn thuốc hoặc xuất lệnh. Không tự chuyển IBW sang một liều hay tốc độ truyền. Dữ liệu thử và kết quả chỉ ở RAM, xóa khi đổi bài, rời màn, mở Exam hoặc thay kho. Không đưa vào URL, nhật ký, clipboard tự động, sao lưu hay Drive.

### 4.2. Hợp đồng tính toán

- Hàm thuần Rust nhận `itemId`, `revisionId` và các biến có kiểu. Tra biểu thức đã xác nhận theo revision trong kho. Mẫu tích hợp dùng hàm có mã phiên bản và bộ giá trị chuẩn độc lập. React chỉ định dạng kết quả. Không gửi mã thực thi, SQL, HTML hay JavaScript từ học liệu.
- Dùng `cm`, `kg`, `mL`, `mg`, `µg`, `phút` và `giờ` theo khai báo. Hiển thị đơn vị sát trường và ở mọi bước quy đổi. Chỉ cho quy đổi tường minh giữa các đại lượng tương thích. Không tự đổi mg thành mL nếu thiếu nồng độ. Không nhầm khối lượng thực, lý tưởng và nạc. Dùng số thập phân, giữ độ chính xác trung gian, chỉ làm tròn khi hiển thị theo quy tắc của từng mẫu. Với bài tập giả định, 1 mg phải đổi thành 1.000 µg. Phép cộng mg với mL phải trả lỗi đơn vị.
- Chấp nhận `12,5` hoặc `12.5`. Từ chối chuỗi trộn dấu phân cách, khoảng trắng ngăn hàng nghìn, giá trị không hữu hạn, thiếu trường, sai đơn vị, mẫu số bằng 0, tràn số và đầu vào ngoài miền nguồn. Nêu lỗi cạnh trường, xóa kết quả cũ ngay khi sửa. Không dùng màu báo mức nguy hiểm. Phản hồi tới muộn phải khớp revision và lần tính hiện tại.
- **Ví dụ kiểm thử Devine IBW** theo [bảng hệ số của Devine](https://pmc.ncbi.nlm.nih.gov/articles/PMC8646317/). Giao diện chỉ nhận chiều cao `h` theo cm và lựa chọn hệ số nam hoặc nữ theo nguồn, không chọn sẵn. Dạng quy đổi `IBW_kg = b + 2,3 × (h_cm − 152,4) / 2,54` với `b` lần lượt là 50 hoặc 45,5. Tại 152,4 cm kỳ vọng 50,0 hoặc 45,5 kg. Tại 177,8 cm kỳ vọng 73,0 hoặc 68,5 kg. Hiển thị một chữ số thập phân. Bản mẫu không ngoại suy dưới 152,4 cm. Đây là kiểm thử phép đổi đơn vị, chưa phải phê duyệt nội dung.
- **Bản cá nhân** có trình tạo bằng biến, hằng số có đơn vị, ngoặc, cộng, trừ, nhân và chia. Lưu cây biểu thức có phiên bản. Rust kiểm tra thứ nguyên, giới hạn 64 nút, sâu 12 mức và tối đa 16 biến. Không có vòng lặp, gọi hàm tùy ý, truy cập mạng hay hệ thống tệp. Bản có phép toán chưa hỗ trợ vẫn đọc được dưới dạng ghi chú. Muốn bật tính phải có nguồn và ít nhất hai ví dụ kèm kết quả mong đợi, kiểm lại sau mỗi lần sửa và sau nhập từ thiết bị khác.

## 5. Giao diện và cách ly Exam

- **Điều hướng.** Thêm mục **OSCE & Sổ tay** vào [AppShell](../../src/app/AppShell.tsx) trên Desktop. Android giữ bốn tab hiện tại, thêm lối vào rõ ở Tổng quan và Tìm nhanh. Bên trong có hai tab **Lưu đồ OSCE** và **Sổ tay**, giữ bộ lọc và vị trí khi quay lại. Không thay tab Thẻ hoặc ghép kết quả vào chỉ mục PDF.
- **Từ 1280 CSS px** dùng danh mục, nội dung chính và khung tham khảo có thể đóng như ảnh 04. Từ 1024 đến 1279 px dùng hai cột, khung tham khảo mở theo yêu cầu. Từ 768 đến 1023 px và trên điện thoại dùng một cột, chuyển danh sách → chi tiết → luyện hoặc sửa. Lúc tự nhớ, ẩn khung tham khảo và ghi chú có thể lộ đáp án. Ảnh 05 định hướng danh sách bước, không dùng văn bản chỉ dẫn hoặc nút hành động lâm sàng trong ảnh.
- **Banner cố định** nằm ngoài vùng cuộn, dưới safe area, không cho đóng. Hộp thoại toàn màn hình, trình sửa, xem nguồn, kết quả và xử lý xung đột phải giữ hoặc lặp lại nguyên văn banner. Khi mở sách ở Thư viện, rời màn công cụ, tạm dừng đồng hồ và có đường quay lại đúng bước.
- Ba chế độ sáng, tối kết hợp và tối đồng nhất. Chữ thường ≥ 4,5:1. Nút chữ nhỏ dùng `#C35039`, viền và điểm nhấn `#C8553D`. Điều khiển mobile ≥ 48 × 48 dp. Không tràn ngang hoặc che trường đang nhập khi mở bàn phím. Dùng nhãn chữ kèm trạng thái, focus rõ, thứ tự đọc theo bước. Không phụ thuộc kéo thả, màu hay hover.
- **Back/Escape** đóng lớp trên cùng, trả focus, hỏi trước khi bỏ nháp hoặc thoát lượt đang luyện. Tránh chấm hai lần khi nút giữ focus. Chặn phím tắt lúc nhập, `contenteditable`, `isComposing`, mã 229, lặp phím hoặc có hộp thoại con. Kiểm tra cả [Android Back](../../src-tauri/gen/android/app/src/main/java/app/anesthesiastudyhub/rs/MainActivity.kt).
- [App](../../src/App.tsx) khóa điều hướng khi thi. Dùng cùng thứ tự khóa DB → PracticeStore và kiểm tra Exam chính thức lẫn nháp như [Cross-Book](../../src-tauri/src/commands/cross_book.rs). Kiểm tại mọi IPC đọc, tìm, sửa, tính, luyện, chấm và mở nguồn, kể cả sau reload. Xử lý hết giờ theo luồng hiện có. Chặn đường vòng qua Tìm nhanh, thẻ liên kết và điều hướng trở lại. Khi Exam bắt đầu hoặc thay kho, hủy phản hồi cũ, ẩn nội dung và tạm dừng lượt OSCE. Kiểm lại trạng thái trước trả kết quả và trước commit.

## 6. Dữ liệu và đồng bộ

### 6.1. Lưu cục bộ và IPC

Giữ `PRAGMA user_version = 1`, không sửa `question_revisions`, `answer_attempts` hoặc ràng buộc của bảng cũ. Dùng [migrator](../../crates/ash-core/src/db/migrator.rs) với bước khởi tạo sau kiểm tra phiên bản, tương tự [bảng phụ Exam](../../crates/ash-core/src/insights.rs). Áp dụng cho DB mới, DB cũ, in-memory và sau restore. Tạo bảng, chỉ mục và ràng buộc trong giao dịch. Nếu cấu trúc sai, báo lỗi rõ và giữ dữ liệu.

| Bảng phụ | Khóa và dữ liệu | Phạm vi |
| --- | --- | --- |
| `study_resource_revisions` | `(item_id, revision_id)`, loại, revision cha, nguồn gốc mẫu, payload chuẩn hóa, digest, thiết bị, thời điểm, cờ xóa | Bản cá nhân bất biến theo revision. Lưu cả bản mẫu đã dùng khi cần tái hiện lịch sử |
| `study_resource_heads` | `item_id`, revision đang dùng, trạng thái xung đột, liên kết thẻ OSCE nếu đã đăng ký | Dựng từ revision hợp lệ. Không tạo hai lịch cho một mục |
| `study_resource_drafts` | ID nháp, revision nền, nội dung, thời điểm sửa | Chỉ tại máy, phục hồi sau gián đoạn. Nháp không vào chỉ mục tìm kiếm |
| `osce_runs` và `osce_run_steps` | ID lượt, revision, chế độ, trạng thái, đường đi, thứ tự, tự đánh dấu, thời gian, ID log nếu đã chấm | Lịch sử cục bộ. Cấm thời gian âm, trùng thứ tự và hai lần hoàn tất |
| `study_resource_outbox` và `study_resource_applied` | ID sự kiện duy nhất, thiết bị, số thứ tự, loại, revision và digest | Gửi lại an toàn, chống lặp. Ghi chú và đánh dấu đã lưu là đối tượng riêng theo `item_id` |

- Dùng IPC `resource_list/get/save/delete/resolve_conflict`, `resource_validate/calculate` và `osce_start/resume/step/pause/finish/rate`. Tên có dấu gạch chéo biểu thị nhóm lệnh. Rust là nơi xác thực. Danh sách trả tổng chính xác sau lọc và tối đa 50 dòng mỗi trang, phá hòa bằng ID. Ghi cần revision nền và khóa chống gửi lặp. Bước luyện cần số thứ tự mong đợi. Trả mã lỗi ổn định như `exam_active`, `stale_revision`, `invalid_graph`, `invalid_unit`, `missing_source` và `conflict`. UI giữ nội dung nhập, đưa người học tới trường cần sửa.
- Bản sao lưu DB hiện có chứa bảng phụ, nháp và lịch sử cục bộ. Loại dữ liệu nhập thử, chỉ mục tái tạo và thông tin xác thực. Lưu đúng `<project-root>/data/` trên Windows và `<filesDir>/ash_data/` trên Android. Không thêm quyền, dịch vụ nền hoặc tài nguyên mạng.

**Các lệnh IPC chính.** Rust tra trạng thái, nguồn và revision đã chốt theo ID của lượt luyện. Trong lúc luyện, lệnh đọc chi tiết cùng trạm chỉ trả phần đã mở. Muốn xem toàn bộ, người học phải tạm dừng và chuyển sang chế độ xem.

| Lệnh IPC | Đầu vào chính | Phản hồi và điều kiện |
| --- | --- | --- |
| `osce_start` | `itemId, revisionId, mode, requestId` | `runId, stepId, ordinal, prompt, sourceLabel`. Chỉ trả câu dẫn đầu tiên |
| `osce_step` | `runId, expectedSeq, action, requestId` | `reveal` trả nội dung đối chiếu của bước hiện tại. `advance` kèm tự đánh dấu và lựa chọn nhánh hợp lệ mới trả bước tiếp. Gửi lại cùng yêu cầu trả cùng kết quả |
| `osce_rate` | `runId, rating, requestId` | Chỉ nhận lượt theo lịch đã hoàn tất, rating 1–4. Trả ID log và hạn ôn mới. Nếu cùng khóa nhưng khác rating thì trả lỗi |
| `resource_calculate` | `itemId, revisionId, inputs, requestId` | Mỗi biến có mã, số thập phân dạng chuỗi và mã đơn vị. Trả giá trị, đơn vị, các bước thế số, nguồn và phiên bản. Lỗi gồm mã và trường tương ứng, không có kết quả |
| `resource_save` | `itemId, baseRevisionId, payload, requestId` | Tạo revision mới khi đã kiểm tra đủ điều kiện. Nếu có thay đổi đồng thời, trả ID các bản cần so sánh và giữ nháp |

### 6.2. Drive, mất mạng và xung đột

[Bộ hợp nhất hiện tại](../../crates/ash-sync/src/merge.rs) từ chối loại sự kiện lạ. [Drive v1](../../crates/ash-sync/src/drive.rs) đọc các tệp JSON trong thư mục envelope hiện hành. **Không chèn sự kiện học liệu mới vào `ASH_SYNC_V1`.**

1. Dùng thư mục `sync/study-resources-v1/` dưới thư mục ứng dụng trên Drive, cùng cấp với `sync/envelopes/` và `sync/blobs/`. Mỗi lô bất biến có định dạng `ASH_STUDY_RESOURCES_V1`, ID thiết bị, dải số thứ tự và SHA-256. Chỉ đồng bộ khi người học đã bật Drive. Tái sử dụng quy trình chuẩn bị snapshot → HTTP ngoài khóa DB → kiểm tra kho và commit. Không gửi PDF, tài liệu nguồn nguyên bản hay dữ liệu làm bài thử.
2. Lưu revision, cập nhật đầu hiện hành và ghi outbox cùng giao dịch. Khóa chống lặp gồm thiết bị và số thứ tự, kiểm thêm ID và digest. Mất mạng giữa chừng giữ trạng thái chờ. Chỉ xác nhận lô đã gửi thành công. Khởi động lại không bỏ qua thay đổi tiếp theo. Hiển thị trạng thái học liệu riêng nếu phần đồng bộ v1 thành công nhưng phần này lỗi.
3. Khi nhận, kiểm định dạng, giới hạn kích thước, ID, digest, nguồn, cây biểu thức và đồ thị trước khi áp dụng. Thiếu revision cha thì hoãn, không đánh dấu đã áp dụng. Cùng ID khác digest hoặc phiên bản không hỗ trợ thì cách ly và báo lỗi. Thẻ liên kết v1 có thể đến trước học liệu hoặc ngược lại, không tự tạo bản trùng.
4. Sửa nối tiếp thì dùng revision mới. Hai máy cùng sửa từ một bản, hoặc một bên sửa trong khi bên kia xóa, giữ cả hai nhánh. Cho **So sánh**, **Giữ bản này**, **Giữ cả hai** hoặc **Xác nhận xóa**. Không ghép từng bước, hệ số hay nội dung thuốc bằng thời gian máy. Chặn luyện và tính trên mục chưa giải quyết. Ghi quyết định thành revision có cả hai cha. Chọn **Giữ cả hai** tạo ID mới cho bản thứ hai, chưa có lịch. Xóa dùng tombstone để máy cũ không làm sống lại nội dung.
5. Phân biệt **ZIP sao lưu** chứa DB với **ZIP đồng bộ v1** chỉ mang sự kiện v1 và thẻ liên kết. Hiện rõ giới hạn khi xuất. Khôi phục DB phải giữ `paused_after_restore`, vô hiệu phiên cũ, không tự đẩy nháp hoặc lô cũ. Khi tiếp tục, đối chiếu dữ liệu từ xa và dùng ID thiết bị phù hợp. Reset từ Drive phải báo trước thay đổi cục bộ chưa gửi, xác minh đủ cả hai tập trước khi thay kho và có đường khôi phục khi lỗi.

## 7. Kế hoạch triển khai và nghiệm thu sau khi duyệt

| Thứ tự | Phần giao | Điều kiện đạt |
| --- | --- | --- |
| 1 | Khung điều hướng, banner, nguồn, DB và khóa Exam | DB v1 mới/cũ/restore, mở đồng thời, bảng sai cấu trúc. Thiếu nguồn, thiếu sách, sai trang, gói lỗi. Gọi trực tiếp IPC trong cả hai loại Exam, kể cả sau tải lại và khi đang tính |
| 2 | Lưu đồ, trình sửa và luyện theo bước | Kiểm tra nhánh, vòng lặp, nút mồ côi, đường hội tụ, đổi nhánh và bỏ qua. Đo thời gian khi mở nguồn, khóa màn hình và khởi động lại. Không lộ bước chưa mở |
| 3 | Thẻ liên kết OSCE và FSRS | Một lịch trên hai máy, không đếm đôi. Luyện tự do không đổi lịch hoặc sinh log. Tự chấm lặp, đóng giữa lúc lưu, thay revision và thiếu học liệu. Kiểm lại Cram, hàng đợi thường và dự báo |
| 4 | Công thức, thang điểm và thẻ thuốc | Bộ kiểm thử độc lập cho từng mẫu và đơn vị. Kiểm tra dấu phẩy, số 0, thiếu biến, biên miền nguồn, sai thứ nguyên, biểu thức quá sâu, phản hồi cũ. Không phát sinh khuyến nghị hoặc lưu số liệu thử |
| 5 | Đồng bộ, sao lưu và phục hồi | Drive giả lập hai chiều Windows ↔ Android, mất mạng trước/sau upload, lô trùng, thiếu cha, sai digest, sửa đồng thời, sửa/xóa, bản cũ và reset. Đối chiếu DB, lịch ôn, nguồn và nội dung sau phục hồi |
| 6 | Kiểm duyệt học liệu và QA tích hợp | Mỗi mẫu đạt mục 2. Mọi đường vào đều có banner. Kiểm tra ma trận giao diện, hiệu năng và hồi quy trước khi đề nghị nghiệm thu |

**Cổng chung.** Chạy `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `npx tsc --noEmit`, toàn bộ Vitest và kiểm tra `dist/` ngoại tuyến. Dùng bản QA tách biệt Windows Portable và Android giả lập API 35. Đo 390/412 dp, 768/1024/1280 CSS px × ba chế độ nền trên các trạng thái danh mục, trạm đang luyện, chỉnh sửa, bài tính, thẻ thuốc và xung đột. Kiểm tra Telex/VNI, Back, bàn phím, safe area, khả năng đọc banner và focus. Thử từ khởi động nguội khi mất mạng.

Chạy lại [cổng tìm kiếm và sao lưu Chặng 2](./2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) với kho 6 sách, 13.078 trang, thêm dữ liệu OSCE và Sổ tay tổng hợp. Đo riêng từng nền tảng, p95 tìm kiếm Rust dưới 15 ms và tạo ZIP tự động dưới 1 giây. Kiểm tra lại [Chặng 3](./2026-12-13-wave-4-phase-3-flashcard-studio-design.md) với thẻ liên kết, thẻ ảnh, Cram và Exam. Ghi commit, hash bản QA, bộ mẫu đã duyệt, phiên bản nguồn và kết quả thực đo vào HANDOFF. Android thật, ARM64, Drive thật và `verify-slice4-release.ps1` thuộc cổng trước phát hành.

**Hoàn tác.** Dừng gửi học liệu mới, ẩn lối vào và vô hiệu lịch liên kết có thể dẫn đến nội dung thiếu. Giữ nguyên revision, bản cá nhân, outbox, lịch sử và blob. Thử bản cũ trên bản sao DB và ZIP trước khi cho dùng xen kẽ. Không hạ `user_version`, không tự xóa dữ liệu và không thay bản phân phối Wave 0 trong đợt thiết kế này.

## 8. Kiểm chứng trên bản QA

Ngày 13/12/2026 · Mã `2881d9a` trên `codex/wave-4-osce-handbook`. [HANDOFF](../HANDOFF.md) ghi đường dẫn, SHA-256 và những việc còn mở. Dùng kho QA tách biệt, không thay đổi bản phân phối Wave 0.

### Phạm vi đã kiểm tra

| Nhóm | Kết quả |
| --- | --- |
| Build và kiểm thử | Rust 200/200, Clippy toàn workspace với `-D warnings`, TypeScript và Vitest 165/165 trong 22 tệp đạt. Kiểm tra ngoại tuyến đạt 11 tệp, 8 WOFF2. Vite cảnh báo JS 688,21 kB sau minify |
| Bố cục | Windows 768/1024/1280 CSS px, Android giả lập API 35 ở 390/412 dp, mỗi kích thước thử ba chế độ nền. 15 tổ hợp × 7 trạng thái gồm danh mục, chi tiết, sửa, luyện, bài tính, thẻ thuốc và so sánh xung đột. Banner đúng nguyên văn, không tràn ngang ở các vùng đo. Mẫu chữ HTML thấp nhất 4,639:1. Điều khiển mobile đo theo nút, trường và nhãn chọn đạt tối thiểu 48 dp |
| Lưu đồ | Dùng trạm tổng hợp A → B hoặc C → D. Chọn C, bỏ qua C, kết quả nhớ đủ 2/3. Kiểm tra thông tin trả về trước đối chiếu, gửi lại yêu cầu, cộng thời gian, ghim revision, lịch sử và tự chấm. Đóng tiến trình ở C rồi mở lại trên cả hai nền tảng, đúng bước 2 và tạm dừng. Android Back từ chi tiết về danh mục. Tạo và kích hoạt một trạm mới bằng trình sửa trên cả hai nền tảng, chèn sự kiện Escape khi đang soạn với mã 229 |
| FSRS và cách ly | Hai máy giả lập đồng bộ đăng ký cùng trạm hội tụ về một thẻ. Bấm chấm lặp giữ một log. Chạy lại Cram thẻ ảnh trên hai nền tảng, ôn hai lượt trong Cram, sau đó chấm một lần chính thức làm hàng đợi giảm từ 4 xuống 3. Khi thi chính thức và khi thi nháp, gọi trực tiếp 20 IPC học liệu trên từng nền tảng đều trả `exam_active` |
| Sổ tay | Kiểm tra dấu phẩy và dấu chấm, 0, sai đơn vị, ngoài miền, chia 0, độ sâu, xóa kết quả và loại phản hồi đến muộn. Kiểm thử số học theo các cặp dữ liệu Devine ở Mục 4.2 và bốn biến nhị phân tổng hợp. Đối chiếu tổng số thay đổi SQLite trước và sau tính |
| Đồng bộ | Drive giả lập hai máy, mất phản hồi sau upload, thử lại, ghi chú, một ID thẻ, nháp không đi theo. Kiểm tra lô lặp, sai digest, thiếu revision cha, xung đột sửa/xóa, tombstone và đổi định danh luồng sau restore. Dùng dữ liệu tổng hợp trong kho QA để kiểm tra màn so sánh và **Giữ cả hai** trên cả hai nền tảng |
| ZIP | Kiểm tra hai ZIP mẫu sau ôn và giải quyết xung đột. Mỗi manifest có 51 tệp, đúng dung lượng và SHA-256. SQLite v1 đạt kiểm tra toàn vẹn và khóa ngoại, còn nháp, bước, revision, một thẻ liên kết, một lượt đã chấm và hàng đợi học liệu. Không có cache PDF |

**Thử tương thích trên bản sao.** Dùng `ash-core` của `4591957` để khôi phục ZIP Android của Chặng 4, mở DB, đọc thẻ và tạo lại ZIP. Dùng `ash-core` của `2881d9a` khôi phục gói do mã cũ tạo. Giữ 5 mục học liệu, trong đó có 3 lưu đồ, một thẻ liên kết và một lượt đã chấm. Thử nghiệm này chưa bao gồm chỉnh sửa thẻ liên kết trên giao diện cũ.

### Hiệu năng trên 6 PDF, 13.078 trang

Đo riêng từng nền tảng. Mỗi truy vấn chạy 35 lần, bỏ 5 lượt làm nóng, lấy p95 thời gian Rust của 30 lượt còn lại. Báo số lớn nhất trong tám truy vấn. Thời gian ZIP tính từ lúc gọi IPC đến lúc nhận kết quả.

| Nền tảng | p95 tìm kiếm cao nhất | Tạo ZIP tự động |
| --- | ---: | --- |
| Windows Portable | 5,249 ms | 712,3 / 669 / 662,9 ms |
| Android giả lập API 35 | 4,642 ms | 1.318,7 / 672,8 / 666,8 ms. Đo tiếp 666,1 / 663 / 686,5 / 682 / 671,2 / 670,5 ms. Sau ba lần khởi động lại tiến trình 722 / 663,5 / 667,6 ms |

Một lượt Android vượt 1 giây. Chưa xác định nguyên nhân. Ba lần khởi động lại chưa tái hiện độ trễ này. Giữ cổng hiệu năng mở.

### Giới hạn và điều kiện phân phối

- **Ở vòng QA ban đầu, 0 mẫu y khoa được duyệt**, chưa có phiên bản giáo trình được phép đóng gói. Danh sách tài nguyên nhúng trong [pack.rs](../../crates/ash-core/src/resources/pack.rs) đang rỗng. Dữ liệu Devine và điểm số tổng hợp chỉ nằm trong kiểm thử. Cần kiểm duyệt nguồn, quyền sử dụng, nội dung, bộ giá trị chuẩn và cách cập nhật bản sao khi có gói thật.
- Chưa kiểm chứng đầy đủ việc dùng xen kẽ bản cũ với bản mới, phục hồi sau lỗi ở mọi giai đoạn reset, bàn phím Telex/VNI thực tế và đọc màn hình trên máy thật. Chưa thử ARM64, Drive thật hoặc chạy cổng phát hành. Không dùng kết quả QA để phê duyệt chuyên môn.
