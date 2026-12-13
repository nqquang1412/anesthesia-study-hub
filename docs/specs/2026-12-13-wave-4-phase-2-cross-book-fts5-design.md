# Wave 4 · Chặng 2 · Tìm xuyên giáo trình PDF

Ngày 13/12/2026 · Mục tiêu `v1.1` · [Lộ trình hậu-v1](./2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md) · [UI v2](../design/2026-12-12-ui-v2-design-system-and-rollout-plan.md) · [Bàn giao](../HANDOFF.md)

**Bản đề xuất chờ PO duyệt.** Đối chiếu mã nguồn tại `7b3a98e`. Chưa triển khai trong ứng dụng. Phạm vi lần này gồm Rust, IPC, React và cache cục bộ. Giữ `anesthesia.sqlite` ở Schema v1, toàn bộ dữ liệu học, quy tắc Exam, FSRS-5 và hợp đồng đồng bộ hiện tại.

## 1. Trải nghiệm cần duyệt

Người học mở **Tìm nhanh**, gõ `te tuy song`, đọc trích đoạn có dấu từ nhiều sách, xem trang gốc rồi mở ngay vùng chứa cụm từ. Mọi thao tác hoạt động khi mất mạng. Sáu sách là bộ kiểm thử, số sách thực tế lấy từ Thư viện.

| Thao tác | Hành vi đề xuất |
| --- | --- |
| Mở `Ctrl+K` hoặc chạm kính lúp | Giữ [bảng lệnh hiện có](../../src/app/CommandPalette.tsx). Khi chưa gõ, giữ lệnh, điều hướng và sách. Khi có truy vấn, **Tất cả** hiển thị thêm tối đa ba trang PDF và lối vào **Trong giáo trình**. Giữ tìm tên sách, tác giả, bí danh, QBank và thẻ độc lập với cache |
| Chọn **Trong giáo trình** | Giữ truy vấn. Hiện tên sách, nhãn trang, trích đoạn có đánh dấu và tiến độ chỉ mục. Cho lọc theo một sách hoặc tất cả. Mỗi kết quả là một trang, kể cả khi cụm từ xuất hiện nhiều lần. Số hiển thị là số trang đã tải, có **Xem thêm** khi còn kết quả |
| Dùng Windows, khung từ 1024 CSS px | Theo [ảnh 02](../design/mockups-v2/02-desktop-cross-book-search-modal.jpg), bên trái là kết quả theo sách, bên phải là bản xem trước trang PDF. Chọn bằng chuột hoặc ↑/↓ để xem, Enter hoặc **Mở trang** để đọc. Esc đóng và trả tiêu điểm về nút gọi |
| Dùng khung hẹp hoặc Android | Theo [ảnh 05](../design/mockups-v2/05-mobile-android-3screen-showcase.jpg), dùng nút Tìm nhanh của [AppShell](../../src/app/AppShell.tsx). Chạm kết quả để xem trước trong cùng hộp thoại. Quay lại về danh sách, giữ truy vấn, bộ lọc, lựa chọn và vị trí cuộn. Quay lại lần nữa đóng hộp thoại. Giữ ô lọc tên trên kệ sách |
| Xem trước | Chỉ dựng trang đang chọn, vừa chiều ngang, cuộn tới cụm khớp đầu tiên. Giữ chữ và màu gốc của PDF. Chưa cập nhật sách đọc gần đây, lịch sử nhảy trang, tiến độ, highlight hoặc outbox. Nếu xem trước lỗi, vẫn cho mở trang khi sách còn hợp lệ |
| Mở trang | Kiểm tra lại sách và quyền truy cập. Dùng `handleJumpToLibrary` trong [App](../../src/App.tsx) và mở rộng `LibraryJumpTarget` của [Thư viện](../../src/features/library/LibraryView.tsx) với vùng đánh dấu tạm. Tăng `seq` cả khi mở lại cùng trang. Chỉ từ đây mới dùng luồng lưu vị trí đọc hiện tại |

Đề xuất tìm **cụm từ liền nhau** theo thứ tự gõ, bỏ qua khác biệt hoa thường và khoảng trắng. Không yêu cầu người học gõ dấu ngoặc kép. Từ có dấu phân biệt dấu, truy vấn hoàn toàn không dấu khớp cả hai dạng. Xem số liệu so sánh ở Mục 6. Chưa hỗ trợ OCR, EPUB, tìm các từ nằm rải rác, toán tử FTS, lưu trích dẫn, tạo ghi chú hay tìm toàn văn ghi chú từ ảnh 02. Giữ nguyên tìm trong một PDF và mọi đường mở dẫn chứng cũ.

### Trạng thái và khả năng truy cập

- Đang lập chỉ mục vẫn tìm được các trang đã ghi. Ghi “Đã xử lý X/Y trang · N/M sách hoàn tất”. Nếu chưa khớp, dùng “Chưa tìm thấy trong phần đã lập chỉ mục”. Chỉ báo không có kết quả toàn thư viện khi đã xử lý hết và không còn lỗi. Phân biệt kho trống, sách thiếu tệp, trang không có lớp chữ và lỗi đọc.
- Tôn trọng ba chế độ bề mặt, tương phản chữ thường ≥ 4,5:1 và vùng chạm ≥ 48 × 48 dp. Nút chữ nhỏ dùng `#C35039` với `#FFFDF9`. Dùng `#C8553D` cho viền và điểm nhấn. Đánh dấu lựa chọn bằng trạng thái truy cập và đường viền. Giữ nhãn cho nút biểu tượng, thông báo tiến độ qua vùng đọc lịch sự, tránh đọc lại sau từng trang.
- Giữ chặn phím tắt toàn cục khi nhập liệu. Trong ô tìm, chỉ xử lý phím điều hướng của hộp thoại ngoài lúc ghép chữ. Bỏ qua `isComposing`, `keyCode === 229` và cờ composition nội bộ. Chờ kết thúc Telex/VNI rồi mới tìm sau 120 ms. Bỏ phản hồi cũ khi sửa, xóa truy vấn, đổi phạm vi, đóng hộp thoại hoặc bắt đầu Exam.

## 2. Quy tắc tìm và định vị

1. Chuẩn hóa NFC và bỏ dấu bằng [hàm Rust hiện có](../../crates/ash-core/src/db/fts.rs), bao gồm `đ/Đ → d`. Sau NFC, nếu truy vấn chứa dấu hoặc `đ/Đ`, chọn cột `nfc` cho cả cụm. Trường hợp còn lại chọn `folded`. Dùng FTS5 `unicode61 remove_diacritics 0` trên cả hai cột. Không thay đổi truy vấn tiền tố của QBank.
2. Rust giới hạn 256 ký tự Unicode và 24 token, báo rõ khi vượt. Bỏ qua truy vấn trống hoặc chỉ có dấu câu. Tạo một cụm token được trích dẫn an toàn, bind biểu thức `MATCH` và tham số SQL. Dấu câu phân tách token, các chữ `OR`, `NEAR` là nội dung. Ví dụ `local anesthetic` phải liền nhau trên cùng trang, có thể qua xuống dòng. Không tự ghép hai trang hoặc suy đoán từ bị ngắt bằng gạch nối.
3. Lọc sách hợp lệ trước giới hạn. Xếp theo `rank` FTS5 tăng dần rồi `rowid` để phá hòa. Đọc 21 dòng để trả tối đa 20 và xác định còn trang. Khi trình bày, nhóm theo sách có kết quả tốt nhất trước, giữ thứ tự khớp trong nhóm. **Xem thêm** nối theo khóa `(bookId, pageIndex)`, không làm đổi lựa chọn. Con trỏ gắn với truy vấn, bộ lọc và phiên bản tập kết quả. Nếu có lô mới khi bấm **Xem thêm**, lấy lại từ đầu tới giới hạn mới trong cùng một lần đọc, giữ trang đang chọn và vị trí cuộn nếu còn. Khi người học đang đọc, chỉ cập nhật tiến độ và cho **Làm mới**. Xóa ngay kết quả của sách đã mất hiệu lực.
4. Trả trích đoạn ngắn quanh lần khớp đầu, tối đa 240 ký tự, ở dạng các phần `{text, matched}` lấy từ văn bản NFC. Kết xuất bằng React và `<mark>`. Không trả HTML, byte offset Rust hoặc nguyên văn cả trang qua IPC tìm kiếm.
5. Định tuyến bằng `pageIndex` vật lý bắt đầu từ 0, kiểm tra nhỏ hơn `pageCount`. Ưu tiên nhãn PDF, nếu thiếu dùng số in dương `pageIndex + 1 - pageLabelOffset`, nếu không hợp lệ ghi “PDF trang N” với N bắt đầu từ 1. Khi nhãn khác số PDF, hiện cả hai. Không đảo nhãn thành chỉ số khi nhảy.
6. Chỉ khi xem hoặc mở mới lấy layout trang. Ánh xạ token đã chuẩn hóa về span gốc và gộp hình chữ nhật chuẩn hóa theo dòng như [tìm trong sách](../../crates/ash-core/src/library/search.rs). Hàm hiện tại so chuỗi con, cần kiểm tra lại ranh giới token và dấu câu để tránh tô nhầm. Dùng lớp phủ tạm tách biệt với ghi chú, xóa khi đổi trang, đóng hoặc tìm lại. Nếu không tái tạo được vùng khớp, mở đúng trang và báo “Không định vị được cụm từ trên trang này”.

## 3. Cache và vòng đời sách

[Thư viện](../../crates/ash-core/src/library/store.rs) và PDF cục bộ là nguồn dữ liệu gốc. Dùng kết nối SQLite riêng tại `StorageLayout.db_dir/pdf_search_cache.sqlite`, tương ứng `<project-root>/data/db/` trên Windows và `<filesDir>/ash_data/db/` trên Android. Không gắn cache vào kết nối chính. Đặt tệp tạm SQLite trong RAM, WAL và SHM cùng thư mục cache. Một tiến trình ghi, kết nối đọc riêng. Không lưu truy vấn, trích đoạn hoặc đường dẫn tuyệt đối vào log.

| Thành phần đề xuất | Dữ liệu và bất biến |
| --- | --- |
| `index_books` | Khóa `book_id`, `file_sha256`, `page_count`, phiên bản thuật toán trích chữ, `indexed_page_count`, trạng thái, mã lỗi. Checkpoint là số trang liên tiếp đã xử lý từ đầu sách, cũng là chỉ số kế tiếp cần đọc |
| `index_pages` | `rowid` số nguyên duy nhất, `UNIQUE(book_id, page_index)`, nhãn PDF nếu có, trạng thái `text`, `empty` hoặc `error`. Chỉ trang có chữ mới có bản ghi tương ứng trong FTS |
| `page_fts` | FTS5 chứa `nfc` và `folded`, dùng cùng `rowid` với trang. Không lưu bitmap hoặc tọa độ mọi ký tự. Thêm, thay và xóa FTS trong cùng giao dịch với bảng trang và checkpoint |
| Phiên bản | Phiên bản định dạng cache riêng. Mỗi thay đổi tập trang đã commit tăng bộ đếm dùng cho phân trang. Mỗi lần thay kho hoặc đặt lại cache tạo mã thế hệ mới để từ chối tác vụ cũ |

- **Khởi động, nhập sách, nhận qua ZIP/Drive/SAF.** Đối chiếu danh mục sau khi nghiệp vụ chính commit. Chỉ đọc đường dẫn do Rust lấy từ sách hợp lệ, nằm trong thư mục sách, không symlink hoặc reparse. Dùng mã băm lúc nhập, xác minh lại khi tệp thay đổi hoặc vừa khôi phục. Không băm lại toàn bộ kho mỗi lần mở Tìm nhanh. Tệp thiếu hoặc sai mã băm bị loại khỏi truy vấn ngay, hiển thị trạng thái cần bổ sung đúng PDF.
- **Sửa metadata.** Đọc tên, tác giả và độ lệch trang hiện hành từ DB chính. Đổi tên hoặc độ lệch không gây trích chữ lại. Đổi nội dung, số trang hoặc phiên bản trích chữ làm mất hiệu lực các trang cũ của sách và đặt lại checkpoint. Xóa sách phải hủy việc đang chạy, giải phóng handle trước khi xóa tệp trên Windows và dọn cả dòng FTS. Nếu xóa thất bại, đối chiếu lại danh mục.
- **Khôi phục hoặc thay DB.** Trước `close_all_books` trong [luồng restore](../../src-tauri/src/commands/slice1.rs), chặn yêu cầu mới, đổi thế hệ, dừng worker và chờ nhả handle ngoài khóa DB. Đóng kết nối cache. Sau thành công hoặc rollback, mở lại đúng kho, đối chiếu tệp rồi mới phục vụ. Tác vụ thế hệ cũ không được ghi dữ liệu hay trả ảnh.
- **Sao lưu và đồng bộ.** Giữ danh sách tệp cho phép của [dịch vụ sao lưu](../../crates/ash-core/src/backup/service.rs). Loại cache, `-wal`, `-shm` và `-journal` khỏi bản tự động, ZIP thủ công có hoặc không PDF, rollback, gói đồng bộ và Drive. Không tạo sự kiện đồng bộ. Máy nhận tự lập chỉ mục từ PDF đã có.
- **Hỏng cache hoặc thiếu chỗ.** Đóng handle trước khi tạo lại đúng nhóm tệp cache đã kiểm tra đường dẫn. Hỏng cấu trúc hoặc sai phiên bản chỉ thử tự tạo lại một lần. Khi hết dung lượng hay không có quyền ghi, dừng, nêu nguyên nhân và cho **Thử lại**. Không lặp ghi, xóa sách hoặc chặn mở ứng dụng. Tìm tên sách, QBank, thẻ và đọc PDF vẫn dùng được.

## 4. Lập chỉ mục lúc rảnh

1. Khởi động sau khi AppState đã sẵn sàng và nhường tác vụ sao lưu đầu ngày. Điều phối trên luồng nền, gửi tối đa một yêu cầu trích chữ mỗi lần qua hàng đợi ưu tiên thấp của [PdfEngine](../../crates/ash-core/src/library/pdf_engine.rs). Dùng chung worker PDFium. Ưu tiên đọc, chọn chữ, render và tìm trong sách đang mở. Không dùng chung `pdf_search_seq` với tìm trong một sách.
2. `MAX_OPEN_DOCUMENTS` hiện bằng 2. Mượn tài liệu đã mở mà không chiếm quyền đóng. Khi cần, mở một tài liệu tạm trong hạn mức, nhả trước khi xử lý yêu cầu mở sách tương tác. Nếu cả hai chỗ đều đang phục vụ người đọc, hoãn lập chỉ mục. Không đẩy sách người dùng khỏi LRU. Xem trước một sách khác khi hết chỗ có thể hoãn và cho **Mở trang** trực tiếp.
3. Lấy văn bản và nhãn từng trang, tránh dựng ảnh và tọa độ khi lập chỉ mục. Giới hạn bộ đệm ở 16 trang hoặc 1 MiB văn bản, ghi khi chạm ngưỡng đầu tiên, hết sách hoặc tạm dừng. Không giữ transaction hay khóa DB chính trong lúc đợi PDFium. Trước khi ghi, kiểm tra lại thế hệ và danh tính sách. Luân phiên sách theo lô để có kết quả từ nhiều nguồn sớm.
4. Cam kết cả lô và checkpoint trong một transaction. Nếu ứng dụng bị đóng đột ngột, mở lại từ checkpoint gần nhất. Trang trống vẫn tiến checkpoint. Nếu một trang lỗi, ghi trạng thái lỗi, đi tiếp và cho thử lại riêng trang đó. Sách có lỗi chưa được tính hoàn tất. PDF toàn ảnh ghi “Không có lớp chữ để tìm”. Lỗi mở cả sách tạm dừng riêng sách đó.
5. Khi ứng dụng vào nền trên Android hoặc đang thi, tạm dừng sau trang hiện tại, giải phóng tài liệu tạm. Khi quay lại, tiếp tục sau khi đối chiếu trạng thái. Không dùng dịch vụ Android thường trực hoặc thêm quyền.

## 5. IPC và cách ly Exam

Các tên sau là đề xuất mới. DTO dùng camelCase, mã lỗi ổn định để UI dịch sang tiếng Việt. Client không truyền SQL, đường dẫn tệp hoặc thời gian quyết định kết thúc Exam.

| IPC | Đầu vào | Kết quả |
| --- | --- | --- |
| `library_pdf_index_status` | Không có | Thế hệ, tình trạng từng sách, tổng số trang đã xử lý, trống, lỗi và tổng số trang. Chỉ hỏi khi hộp thoại đang mở, tối đa mỗi giây trong lúc lập chỉ mục |
| `library_search_pdf_pages` | `query`, `bookId?`, `cursor?`, `requestId` | `requestId`, `generation`, `hits[]`, `nextCursor?`, `partial`, `replace` để phân biệt làm mới với nối thêm. Mỗi hit có `bookId`, phiên bản sách, `pageIndex`, nhãn trang và các phần trích đoạn |
| `library_preview_pdf_hit` | Thế hệ, phiên bản sách, `bookId`, `pageIndex`, `query`, `requestId` | Ảnh trang giới hạn kích thước qua phản hồi nhị phân và thông tin vùng khớp chuẩn hóa. Dùng một gói có độ dài phần đầu JSON và dữ liệu PNG. Không tạo URL tệp hoặc ghi ảnh ra đĩa |
| `library_resolve_pdf_hit` | Cùng định danh kết quả và truy vấn | Xác minh lại trước khi mở, trả đích nhảy và các vùng khớp, không yêu cầu dựng ảnh xem trước |
| `library_retry_pdf_index` | `bookId?` | Xếp lại trang lỗi hoặc thử mở lại cache đang tạm dừng, trả trạng thái. Không xóa chỉ mục lành của sách khác |

**Chặn ở cả Rust và giao diện.** Dùng [DbManager.with_practice](../../src-tauri/src/commands/spike.rs) theo thứ tự DB → nháp, kiểm tra cả `practice.exam_active` và `has_active_in_progress_exam` với giờ Rust như [tìm QBank](../../src-tauri/src/commands/slice1.rs). Kiểm tra trước khi chạy và trước khi trả dữ liệu, kể cả sau reload WebView. Nhả hai khóa trước mọi thao tác cache, chờ worker hoặc render. Khi lỗi kiểm tra, từ chối trả kết quả. Không dựa riêng vào `isExamFocused`. Giữ nguyên chính sách của IPC cũ.

Nếu bắt đầu Exam khi đang tìm, xóa ngay danh sách, truy vấn, vùng tô và ảnh tạm, hủy yêu cầu chờ và vô hiệu hóa phản hồi đến muộn. Không cho lấy lại ảnh qua giao thức PDF cũ bằng handle xem trước. Sau khi nộp, bỏ hoặc hết giờ theo máy trạng thái hiện có, người học có thể tìm lại. Tutor và xem lại sau thi vẫn hoạt động.

## 6. Thử khả thi ngày 13/12/2026

Đã đọc bản sao QA của 6 PDF trong `data/qa/wave3-isolated/data/` trên Windows. Tổng cộng 1.948.673.670 byte và 13.078 trang. Có 5 trang không trích được ký tự chữ hoặc số. Cơ sở dữ liệu FTS5 thử nghiệm trong RAM chiếm 184.651.776 byte sau `optimize`. Không ghi vào kho QA, không đưa sách hay văn bản trích ra vào Git.

| Truy vấn | Trang chứa đủ các từ, bất kỳ vị trí | Trang chứa cụm liên tiếp | Số sách có cụm | p95 tìm cụm |
| --- | ---: | ---: | ---: | ---: |
| `te tuy song` | 2.105 | 622 | 6 | 2,14 ms |
| `tê tủy sống` | 873 | 622 | 6 | 1,79 ms |
| `duong tho` | 4.039 | 2.628 | 6 | 3,71 ms |
| `đường thở` | 3.665 | 2.628 | 6 | 3,44 ms |
| `malignant hyperthermia` | 43 | 41 | 6 | 0,34 ms |
| `local anesthetic systemic toxicity` | 28 | 23 | 4 | 0,19 ms |
| `rocuronium` | 429 | 429 | 6 | 0,77 ms |

**Cách đo.** Dùng Python 3.12, PDFium 156.0.8076.0 qua pypdfium2 và SQLite 3.49.1. Dùng `get_text_bounded()`, chuẩn hóa NFC, tạo bản bỏ dấu, ghi mỗi trang có chữ vào một dòng FTS5 với hai cột văn bản, mã sách và số trang không lập chỉ mục. So sánh `AND` giữa các token nguyên vẹn với một cụm có ngoặc kép trên cùng cột. Chạy 5 lượt làm nóng và 30 lượt đo mỗi biến thể. Tính p95 theo mẫu thứ 29 sau sắp xếp. Đo lấy tối đa 21 dòng theo `ORDER BY rank, rowid`, gồm văn bản NFC. Đếm trang và sách riêng ngoài khoảng đo. Script và log cục bộ ở `target/w4-spec/phrases.py` và `phrases-utf8.log`.

**Đối chiếu từng trang.** Lượt chạy độc lập `target/w4-spec/compare.py` ghi kết quả trong `compare.log`. So sánh tập cặp (sách, chỉ số trang) cho từng cụm có dấu, không dấu và dạng NFD chuẩn hóa lại về NFC. Chênh lệch bằng 0 ở cả 622 trang của “tê tủy sống” và 2.628 trang của “đường thở”.

**Giới hạn.** Đây là thử nghiệm SQL trong RAM. Chưa tính đọc đĩa, đối chiếu danh mục, tạo trích đoạn, IPC hay dựng ảnh. Cần kiểm tra lại tập trang và vị trí tô trong ứng dụng. Không dùng số đo này để đánh dấu đạt cổng 15 ms.

## 7. Thứ tự triển khai và nghiệm thu sau khi duyệt

| Bước | Phạm vi | Bằng chứng cần lưu |
| --- | --- | --- |
| 1. Cache và FTS5 trong `ash-core` | Giao dịch, checkpoint, lọc, phân trang và trích đoạn | Test NFC/NFD, Đ/đ, hoa thường, xuống dòng, dấu câu, chuỗi giống cú pháp FTS, giới hạn, không trùng hoặc mất trang khi hòa điểm. So sánh tập trang của hai cặp tiếng Việt ở Mục 6 trên kho cố định |
| 2. Worker và vòng đời tệp | Tích hợp PDFium, nhập, xóa, thay tệp, khôi phục và đồng bộ | Dừng giữa lô rồi mở lại, so với lập mới. Thử trang trống, thiếu PDF, lỗi một trang, cache hỏng, hết chỗ, restore thành công và rollback. Mở hai sách rồi đổi trang lúc lập chỉ mục. Đo thời gian, RAM đỉnh, dung lượng cache và độ trễ render so với khi tắt worker |
| 3. IPC và Exam | Tìm, trạng thái, xem trước, mở trang, thử lại | Gọi thẳng từng IPC trong Exam thật và nháp, kể cả sau reload, khi bắt đầu thi giữa truy vấn và sau hết hạn. Kiểm tra phản hồi cũ, ID giả, trang vượt biên, đổi DB giữa xem và mở. So `last_opened_ms`, `reading_positions`, highlight và outbox trước/sau xem trước |
| 4. Tìm nhanh và trình đọc | Desktop hai cột, mobile từng bước, lớp tô tạm | Vitest cho IME/229, phím điều hướng, Android Back, hủy và đổi nhanh kết quả. Kiểm thử tên sách, QBank, thẻ, tìm nội bộ, trích dẫn, tô sáng, liên kết, quay lại và nhảy lặp cùng trang |
| 5. QA tích hợp | Windows Portable từ 1280 px, Android giả lập API 35 ở 390/412 dp, thử thêm 768/1024 px | Ba chế độ bề mặt, mở đúng vùng trên cả 6 sách, kiểm tra nhãn La Mã và offset khác 0, PDF 649,27 MiB, không tràn ngang, bàn phím ảo, tương phản, vùng chạm, khởi động lại khi ngoại tuyến |

**Đề xuất đo cổng hiệu năng của lộ trình.** Chạy bản release trên từng nền tảng với cache trên đĩa đã hoàn chỉnh. Đo từ lúc Rust nhận lệnh đến khi có danh sách 20 kết quả đầu kèm trích đoạn, gồm kiểm tra Exam và danh mục. Yêu cầu p95 **dưới 15 ms** cho từng truy vấn ở Mục 6 và một truy vấn không khớp, 5 lần làm nóng rồi 30 lần đo. Báo riêng lần nguội, khi đang lập chỉ mục, thời gian qua IPC đến khi hiện danh sách và thời gian xem trước. Không gộp 120 ms chờ gõ vào phép đo Rust. Nếu vượt, ghi rõ phép đo và tối ưu trước khi nghiệm thu.

Chạy sao lưu tự động thực sự tạo ZIP trên cùng kho với cache trống và đầy, kiểm tra mục tiêu **dưới 1 giây** của lộ trình. Kiểm tra manifest và nội dung ZIP, gói đồng bộ và Drive giả lập đều không có cache hoặc tệp phụ. Chạy `cargo test --workspace`, Clippy toàn workspace với `-D warnings`, `npx tsc --noEmit`, Vitest bỏ CI và kiểm tra build ngoại tuyến. Ghi số liệu, mốc và giới hạn vào HANDOFF. Android thật vẫn thuộc cổng trước phát hành.

**Hoàn tác.** Tách commit theo từng bước. Nếu có hồi quy, dừng worker, đóng handle, hoàn tác các commit phụ thuộc theo thứ tự ngược. Bản cũ bỏ qua cache. Không cần hạ schema hoặc khôi phục dữ liệu học. Chỉ bắt đầu Chặng 3 sau khi Chặng 2 đạt nghiệm thu và có đặc tả riêng được duyệt.
