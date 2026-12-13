# Wave 4 · Chặng 2 · Tìm xuyên giáo trình PDF

Ngày 13/12/2026 · Mục tiêu `v1.1` · [Lộ trình hậu-v1](./2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md) · [UI v2](../design/2026-12-12-ui-v2-design-system-and-rollout-plan.md) · [Bàn giao](../HANDOFF.md)

**PO duyệt ngày 13/12/2026** tại `0c93e3f`, dựa trên mã nguồn `7b3a98e`. Đã triển khai trên `codex/wave-4-cross-book` đến `1775b30`. Đã đạt cổng QA khi đo riêng từng nền tảng. Mục 9 ghi kết quả cuối và một ngoại lệ khi chạy đồng thời. Phạm vi lần này gồm Rust, IPC, React và cache cục bộ. Giữ `anesthesia.sqlite` ở Schema v1, toàn bộ dữ liệu học, quy tắc Exam, FSRS-5 và hợp đồng đồng bộ hiện tại.

## 1. Trải nghiệm đã duyệt

Người học mở **Tìm nhanh**, gõ `te tuy song`, đọc trích đoạn có dấu từ nhiều sách, xem trang gốc rồi mở ngay vùng chứa cụm từ. Mọi thao tác hoạt động khi mất mạng. Sáu sách là bộ kiểm thử, số sách thực tế lấy từ Thư viện.

| Thao tác | Hành vi |
| --- | --- |
| Mở `Ctrl+K` hoặc chạm kính lúp | Giữ [bảng lệnh hiện có](../../src/app/CommandPalette.tsx). Khi chưa gõ, giữ lệnh, điều hướng và sách. Khi có truy vấn, **Tất cả** hiển thị thêm tối đa ba trang PDF và lối vào **Trong giáo trình**. Giữ tìm tên sách, tác giả, bí danh, QBank và thẻ độc lập với cache |
| Chọn **Trong giáo trình** | Giữ truy vấn. Hiện tên sách, nhãn trang, trích đoạn có đánh dấu và tiến độ chỉ mục. Cho lọc theo một sách hoặc tất cả. Mỗi kết quả là một trang, kể cả khi cụm từ xuất hiện nhiều lần. Số hiển thị là số trang đã tải, có **Xem thêm** khi còn kết quả |
| Dùng Windows, khung từ 1024 CSS px | Theo [ảnh 02](../design/mockups-v2/02-desktop-cross-book-search-modal.jpg), bên trái là kết quả theo sách, bên phải là bản xem trước trang PDF. Chọn bằng chuột hoặc ↑/↓ để xem, Enter hoặc **Mở trang** để đọc. Esc đóng và trả tiêu điểm về nút gọi |
| Dùng khung hẹp hoặc Android | Theo [ảnh 05](../design/mockups-v2/05-mobile-android-3screen-showcase.jpg), dùng nút Tìm nhanh của [AppShell](../../src/app/AppShell.tsx). Chạm kết quả để xem trước trong cùng hộp thoại. Quay lại về danh sách, giữ truy vấn, bộ lọc, lựa chọn và vị trí cuộn. Quay lại lần nữa đóng hộp thoại. Giữ ô lọc tên trên kệ sách |
| Xem trước | Chỉ dựng trang đang chọn, vừa chiều ngang, cuộn tới cụm khớp đầu tiên. Giữ chữ và màu gốc của PDF. Chưa cập nhật sách đọc gần đây, lịch sử nhảy trang, tiến độ, highlight hoặc outbox. Nếu xem trước lỗi, vẫn cho mở trang khi sách còn hợp lệ |
| Mở trang | Kiểm tra lại sách và quyền truy cập. Dùng `handleJumpToLibrary` trong [App](../../src/App.tsx) và mở rộng `LibraryJumpTarget` của [Thư viện](../../src/features/library/LibraryView.tsx) với vùng đánh dấu tạm. Tăng `seq` cả khi mở lại cùng trang. Chỉ từ đây mới dùng luồng lưu vị trí đọc hiện tại |

Tìm **cụm từ liền nhau** theo thứ tự gõ, bỏ qua khác biệt hoa thường và khoảng trắng. Không yêu cầu người học gõ dấu ngoặc kép. Từ có dấu phân biệt dấu, truy vấn hoàn toàn không dấu khớp cả hai dạng. Xem số liệu so sánh ở Mục 6. Chưa hỗ trợ OCR, EPUB, tìm các từ nằm rải rác, toán tử FTS, lưu trích dẫn, tạo ghi chú hay tìm toàn văn ghi chú từ ảnh 02. Giữ nguyên tìm trong một PDF và mọi đường mở dẫn chứng cũ.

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
6. Chỉ khi xem hoặc mở mới lấy layout trang. Ánh xạ token đã chuẩn hóa về span gốc và gộp hình chữ nhật chuẩn hóa theo dòng như [tìm trong sách](../../crates/ash-core/src/library/search.rs). Kiểm tra ranh giới token và dấu câu khi tính vùng khớp để tránh tô nhầm. Dùng lớp phủ tạm tách biệt với ghi chú, xóa khi đổi trang, đóng hoặc tìm lại. Nếu không tái tạo được vùng khớp, mở đúng trang và báo “Không định vị được cụm từ trên trang này”.

## 3. Cache và vòng đời sách

[Thư viện](../../crates/ash-core/src/library/store.rs) và PDF cục bộ là nguồn dữ liệu gốc. Dùng kết nối SQLite riêng tại `StorageLayout.db_dir/pdf_search_cache.sqlite`, tương ứng `<project-root>/data/db/` trên Windows và `<filesDir>/ash_data/db/` trên Android. Không gắn cache vào kết nối chính. Đặt tệp tạm SQLite trong RAM, WAL và SHM cùng thư mục cache. Một tiến trình ghi, kết nối đọc riêng. Không lưu truy vấn, trích đoạn hoặc đường dẫn tuyệt đối vào log.

| Thành phần | Dữ liệu và bất biến |
| --- | --- |
| `index_books` | Khóa `book_id`, `file_sha256`, `page_count`, phiên bản thuật toán trích chữ, `indexed_page_count`, trạng thái, mã lỗi. Checkpoint là số trang liên tiếp đã xử lý từ đầu sách, cũng là chỉ số kế tiếp cần đọc |
| `index_pages` | `rowid` số nguyên duy nhất, `UNIQUE(book_id, page_index)`, nhãn PDF nếu có, trạng thái `text`, `empty` hoặc `error`. Chỉ trang có chữ mới có bản ghi tương ứng trong FTS |
| `page_fts` | FTS5 chứa `nfc` và `folded`, dùng cùng `rowid` với trang. Không lưu bitmap hoặc tọa độ mọi ký tự. Thêm, thay và xóa FTS trong cùng giao dịch với bảng trang và checkpoint |
| Phiên bản | Định dạng cache riêng phiên bản 3, độc lập với Schema v1 của dữ liệu học. Mỗi thay đổi tập trang đã commit tăng bộ đếm dùng cho phân trang. Mỗi lần thay kho hoặc đặt lại cache tạo mã thế hệ mới để từ chối tác vụ cũ |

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

DTO dùng camelCase, mã lỗi ổn định để UI dịch sang tiếng Việt. Client không truyền SQL, đường dẫn tệp hoặc thời gian quyết định kết thúc Exam.

| IPC | Đầu vào | Kết quả |
| --- | --- | --- |
| `library_pdf_index_status` | Không có | Thế hệ, các sách bị chặn hoặc thiếu tệp và tiến độ từng sách. UI cộng số trang đã xử lý, trống, lỗi và tổng số trang. Chỉ hỏi khi hộp thoại đang mở, tối đa mỗi giây trong lúc lập chỉ mục |
| `library_search_pdf_pages` | `query`, `bookId?`, `cursor?`, `requestId` | `requestId`, `generation`, `hits[]`, `nextCursor?`, `partial`, `replace` để phân biệt làm mới với nối thêm. `elapsedUs` đo thời gian Rust bằng micro giây. Mỗi hit có `bookId`, phiên bản sách, `pageIndex`, nhãn trang và các phần trích đoạn |
| `library_preview_pdf_hit` | Thế hệ, phiên bản sách, `bookId`, `pageIndex`, `query`, `requestId` | Ảnh trang giới hạn kích thước qua phản hồi nhị phân và thông tin vùng khớp chuẩn hóa. Dùng một gói có độ dài phần đầu JSON và dữ liệu PNG. Không tạo URL tệp hoặc ghi ảnh ra đĩa |
| `library_resolve_pdf_hit` | Cùng định danh kết quả và truy vấn | Xác minh lại trước khi mở, trả đích nhảy và các vùng khớp, không yêu cầu dựng ảnh xem trước |
| `library_retry_pdf_index` | `bookId?` | Xếp lại trang lỗi hoặc thử mở lại cache đang tạm dừng, trả xác nhận `()`. UI hỏi lại tiến độ. Không xóa chỉ mục lành của sách khác |
| `library_pdf_index_visibility` | `visible` | Tín hiệu nội bộ từ WebView khi tạo lại, lấy tiêu điểm hoặc đổi trạng thái hiển thị. Chỉ điều khiển tạm dừng, không trả dữ liệu sách và không bỏ qua kiểm tra Exam |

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

## 7. Thứ tự triển khai và nghiệm thu

| Bước | Phạm vi | Bằng chứng cần lưu |
| --- | --- | --- |
| 1. Cache và FTS5 trong `ash-core` | Giao dịch, checkpoint, lọc, phân trang và trích đoạn | Test NFC/NFD, Đ/đ, hoa thường, xuống dòng, dấu câu, chuỗi giống cú pháp FTS, giới hạn, không trùng hoặc mất trang khi hòa điểm. So sánh tập trang của hai cặp tiếng Việt ở Mục 6 trên kho cố định |
| 2. Worker và vòng đời tệp | Tích hợp PDFium, nhập, xóa, thay tệp, khôi phục và đồng bộ | Dừng giữa lô rồi mở lại, so với lập mới. Thử trang trống, thiếu PDF, lỗi một trang, cache hỏng, hết chỗ, restore thành công và rollback. Mở hai sách rồi đổi trang lúc lập chỉ mục. Đo thời gian, RAM đỉnh, dung lượng cache và độ trễ render so với khi tắt worker |
| 3. IPC và Exam | Tìm, trạng thái, xem trước, mở trang, thử lại | Gọi thẳng từng IPC trong Exam thật và nháp, kể cả sau reload, khi bắt đầu thi giữa truy vấn và sau hết hạn. Kiểm tra phản hồi cũ, ID giả, trang vượt biên, đổi DB giữa xem và mở. So `last_opened_ms`, `reading_positions`, highlight và outbox trước/sau xem trước |
| 4. Tìm nhanh và trình đọc | Desktop hai cột, mobile từng bước, lớp tô tạm | Vitest cho IME/229, phím điều hướng, Android Back, hủy và đổi nhanh kết quả. Kiểm thử tên sách, QBank, thẻ, tìm nội bộ, trích dẫn, tô sáng, liên kết, quay lại và nhảy lặp cùng trang |
| 5. QA tích hợp | Windows Portable từ 1280 px, Android giả lập API 35 ở 390/412 dp, thử thêm 768/1024 px | Ba chế độ bề mặt, mở đúng vùng trên cả 6 sách, kiểm tra nhãn La Mã và offset khác 0, PDF 649,27 MiB, không tràn ngang, bàn phím ảo, tương phản, vùng chạm, khởi động lại khi ngoại tuyến |

**Cách đo cổng hiệu năng của lộ trình.** Chạy bản release trên từng nền tảng với cache trên đĩa đã hoàn chỉnh. Đo từ lúc Rust nhận lệnh đến khi có danh sách 20 kết quả đầu kèm trích đoạn, gồm kiểm tra Exam và danh mục. Yêu cầu p95 **dưới 15 ms** cho từng truy vấn ở Mục 6 và một truy vấn không khớp, 5 lần làm nóng rồi 30 lần đo. Báo riêng lần nguội, khi đang lập chỉ mục, thời gian qua IPC đến khi hiện danh sách và thời gian xem trước. Không gộp 120 ms chờ gõ vào phép đo Rust. Nếu vượt, ghi rõ phép đo và tối ưu trước khi nghiệm thu.

Chạy sao lưu tự động thực sự tạo ZIP trên cùng kho với cache trống và đầy, kiểm tra mục tiêu **dưới 1 giây** của lộ trình. Kiểm tra manifest và nội dung ZIP, gói đồng bộ và Drive giả lập đều không có cache hoặc tệp phụ. Chạy `cargo test --workspace`, Clippy toàn workspace với `-D warnings`, `npx tsc --noEmit`, Vitest bỏ CI và kiểm tra build ngoại tuyến. Ghi số liệu, mốc và giới hạn vào HANDOFF. Android thật vẫn thuộc cổng trước phát hành.

**Hoàn tác.** Tách commit theo từng bước. Nếu có hồi quy, dừng worker, đóng handle, hoàn tác các commit phụ thuộc theo thứ tự ngược. Bản cũ bỏ qua cache. Không cần hạ schema hoặc khôi phục dữ liệu học. Chỉ bắt đầu Chặng 3 sau khi Chặng 2 đạt nghiệm thu và có đặc tả riêng được duyệt.

## 8. Kết quả trước tối ưu sao lưu ngày 13/12/2026

**Phạm vi.** Nhánh `codex/wave-4-cross-book`, Windows Portable và giả lập API 35 x86_64 với Rust release, tài nguyên đóng gói và kho QA riêng. Đã đo bản `317b748` và sửa vòng đời trình đọc tại `b75b782`. Mốc build cuối và phần còn mở ở [HANDOFF](../HANDOFF.md). Các log trong `target/w4-qa/` chỉ có trên máy QA.

**Lập chỉ mục.** Từ 0 trang sau khi đối chiếu tệp đến 13.078 trang của 6 sách mất khoảng 105,4 giây trên Windows và 125,4 giây trên giả lập, lấy mẫu mỗi giây khi hai ứng dụng cùng chạy. Cả hai có 5 trang trống, 0 trang lỗi. Tệp cache chính 172.785.664 byte, WAL 6.019.352 byte và SHM 32.768 byte mỗi nền tảng tại lần đo. Đỉnh bộ nhớ tiến trình ứng dụng lần lượt là 350,6 MiB (PeakWorkingSet) và 567,0 MiB (VmHWM). Đây là đỉnh toàn tiến trình, có cả thao tác sao lưu trước khi đo. Không suy ra riêng RAM của worker từ hai số này.

**Tìm kiếm.** Duyệt hết các trang kết quả qua IPC, đối chiếu từng cặp sách và chỉ số trang. Có dấu và không dấu trả cùng 623 trang cho “tê tủy sống” và cùng 2.630 trang cho “đường thở”, không trùng. Mục 6 dùng `get_text_bounded()` trong Python. Ứng dụng dùng PDFium từ Rust và đọc lại từng ký tự khi kết quả trích hàng loạt bị cắt. Hai đường trích khác nhau nên giữ riêng kết quả thử nghiệm và kết quả trong ứng dụng.

| Truy vấn | p95 Rust Windows (ms) | p95 Rust Android (ms) |
| --- | ---: | ---: |
| `te tuy song` | 3,357 | 3,572 |
| `tê tủy sống` | 3,147 | 3,181 |
| `duong tho` | 4,592 | 5,306 |
| `đường thở` | 4,913 | 4,813 |
| `malignant hyperthermia` | 1,266 | 1,313 |
| `local anesthetic systemic toxicity` | 1,551 | 1,719 |
| `rocuronium` | 1,807 | 1,622 |
| `xqznevermatch` | 0,747 | 0,717 |

Đo theo Mục 7, lấy mẫu thứ 29 sau sắp xếp. p95 cao nhất qua IPC đến khi WebView nhận dữ liệu là 6,4 và 10,7 ms. Lượt Rust đầu cho `te tuy song` sau khi hoàn tất chỉ mục là 4,753 và 24,621 ms, tách khỏi p95 đã làm nóng. Trong lúc lập chỉ mục, p95 Rust cao nhất của lượt lấy mẫu là 3,025 và 6,161 ms. Khi có thêm tải biên dịch đã quan sát truy vấn vượt 15 ms. Với cùng ảnh PNG 989.411 byte, trung vị của 12 lượt xem trước sau lần đầu là 66,4 và 85,5 ms qua IPC, chưa gồm khoảng đợi chọn 100 ms và giải mã ảnh.

**Sao lưu tự động.** DB 104.271.872 byte. Mỗi lần đo tách ZIP ngày hiện hành khỏi thư mục sao lưu QA rồi gọi `backup_run_daily_auto_check`, xác nhận `created=true`. Thời gian gồm IPC. Không dùng lượt bỏ qua vì đã có ZIP cùng ngày.

| Nền tảng | Cache trống (ms) | Cache đầy (ms) |
| --- | --- | --- |
| Windows | 652 / 590,1 / 602 | 596,6 / 590,1 / 603,5 |
| Android giả lập | 1.234,6 / 738,6 / 719,1 và 704,9 / 707,8 / 726,6 | 754,5 / 715,9 / 773 |

Đã bỏ thời gian ngủ giữa các lô bình thường, giữ chờ khi SQLite bận, tạm đặt `mmap_size` 128 MiB rồi khôi phục và nén bản sao khi kiểm tra toàn vẹn cùng khóa ngoại trên hai DB. Chỉ đổi tên ZIP tạm sau khi tất cả thành công. DEFLATE mức 1 cho DB trong ZIP tự động làm ZIP tăng từ khoảng 21,95 lên 33,42 MB. Kiểm tra manifest, kích thước và SHA-256 của 49 tệp trong mỗi ZIP mẫu ở bốn tổ hợp. Không có cache hay tệp phụ. Test ZIP thủ công có/không PDF và Drive giả lập cũng loại cache.

**Tại `b75b782` chưa đạt ổn định ngưỡng sao lưu dưới 1 giây.** Lần đầu trên Android với cache trống vượt 234,6 ms. Thử thêm ba lần khởi động nguội ứng dụng tại `b75b782`, giữ chỉ mục ở 0 trang. Thời gian lần lượt là 1.380,3 / 746 / 730,8 ms. Xem kết quả đo từng bước ở Mục 9.

**Điều hướng.** Tại `b75b782`, đã lọc và mở liên tiếp sáu sách từ kết quả “te tuy song” trên mỗi nền tảng. Tất cả 12 lượt đều xem trước được và vùng khớp nằm trong khung đọc. Từ lúc nhập đến khi phát hiện kết quả đầu tiên trên giao diện mất khoảng 141–204 ms trên Windows và 162–222 ms trên Android, riêng lượt Android đầu là 861 ms. Đo qua WebView với chu kỳ dò 60 ms, gồm 120 ms đợi gõ. Vitest kiểm tra nhãn La Mã, độ lệch trang khác 0, IME và mở lại cùng sách khi đang đóng.

## 9. Nghiệm thu lại trên Windows Portable và giả lập API 35 ngày 13/12/2026

**Sao lưu tự động tại `3b85d52`.** Bản QA có đo từng bước cho thấy lượt Android 1.212,5 ms mất 647,1 ms để tạo bản sao SQLite. Ba lượt kế tiếp chỉ mất 176,4–191,9 ms ở bước này. Nén và tính mã băm trong bốn lượt mất 470,9–496,6 ms. Số đo xác định bước chậm, chưa đủ để quy nguyên nhân cho thiết bị lưu trữ.

Với bản sao tạm riêng của ZIP tự động, SQLite dùng journal trong RAM và `synchronous=OFF` trên kết nối đích. Sau khi ghi xong, ứng dụng gọi `sync_all()` tường minh trên tệp đó song song với nén rồi kiểm tra integrity và khóa ngoại. Chỉ công bố ZIP khi kiểm tra cả hai DB, đồng bộ tệp tạm, ghi ZIP, đồng bộ ZIP và tính SHA-256 đều thành công. Không thay đổi chế độ bền vững của DB học hay bản thủ công. Thử cả đường thành công và lỗi khóa ngoại đã xác nhận `journal_mode`, `synchronous` và `mmap_size` của kết nối nguồn không đổi. Bốn lượt Android có gắn đo sau sửa mất 623,1–658,4 ms qua IPC, riêng tạo bản sao mất 93,3–100,2 ms và đồng bộ tệp tạm mất 69,4–87,3 ms.

**Bản QA cuối tại `1775b30`.** Đã gỡ mã đo từng bước khỏi APK, kiểm tra chữ ký v2 và đối chiếu SHA-256 bản cài. Dùng cùng phương pháp Mục 8, xác nhận từng lượt tạo ZIP mới. Đo riêng mỗi nền tảng trên cùng máy chủ để tránh hai ứng dụng tranh tài nguyên. Với Android cache trống, mỗi lượt khởi động nguội tiến trình, tạm dừng worker và kiểm tra 0 trang trước/sau khi tạo ZIP. Thời gian tính từ gọi IPC đến nhận kết quả, không cộng thời gian mở ứng dụng. Cache đầy trên giả lập dùng bản sao cache đã lập đủ trên cùng bộ PDF, được kiểm tra lại với danh mục và SHA-256.

| Nền tảng | Cache trống (ms) | Cache đủ 13.078 trang (ms) | p95 Rust cao nhất, 8 truy vấn |
| --- | --- | --- | --- |
| Windows | 578,2 / 559,5 / 558,9 | 644,2 / 573,1 / 566,5 / 563,2 / 567,5 / 559,3 | 6,164 ms |
| Android x86_64 | 700 / 675,3 / 634,7 / 732 / 661 | 651,8 / 643,5 / 664,6 | 5,684 ms |

Tất cả 17 lượt đo riêng dưới 1 giây. Cả bốn ZIP mẫu có 49 tệp đúng kích thước và SHA-256 theo manifest, không có cache hoặc tệp phụ. **Ngoại lệ khi đo đồng thời** — khi còn chạy chuỗi khởi động giả lập, Windows ghi nhận 616,9 / 580,2 / 767,1 / 1.063,8 ms. Chủ động khởi động lại ứng dụng giả lập cùng lúc với từng lần tạo ZIP trên Windows cho 829 / 872,4 / 871,6 / 805,1 / 926,5 ms. Giữ ngoại lệ này để theo dõi trước phát hành. Kết quả đo riêng không đảm bảo giới hạn cứng dưới mọi mức tải.

**Thay kho và Exam giữa lúc dựng ảnh.** Trên mỗi nền tảng, gửi yêu cầu xem trước rồi sau 5 ms yêu cầu tạo Exam nháp, Exam chính thức hoặc khôi phục ZIP riêng vừa tạo. Cả bốn lượt thi trả `exam_active` cho yêu cầu ảnh. Cả hai lần khôi phục trả `stale` cho ảnh cũ, mở lại DB v1, đổi thế hệ, từ chối đích cũ và dựng được ảnh mới 989.411 byte. Đã bổ sung test đồng thời khi tác vụ đổi kho đang chờ khóa ghi. Test Rust 179/179 và Clippy đạt. Không thay đổi frontend so với bản Vitest 159/159 tại Mục 1 của [HANDOFF](../HANDOFF.md).

Bằng chứng cục bộ ở `target/w4-qa/` gồm `profile-durations.log`, `closed.log`, `finalfull-a.log`, `idlefull1.log`, `idlefull2.log`, `closedzero.log`, `finalfull-w.log`, `shared-load.log`, `accepted-{w,a}.log` và `race-{w,a}.log`. Các kho QA tách biệt với kho người dùng. Android thật, kiểm chứng bản phân phối và đồng bộ Drive thật vẫn thuộc đợt trước phát hành.
