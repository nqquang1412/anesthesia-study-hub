# Sổ tay Hướng dẫn Người học GMHS (`v0.7.0`)

Hướng dẫn từng bước dành cho **bác sĩ và học viên Gây mê Hồi sức (GMHS)** cài đặt, nạp giáo trình, luyện câu hỏi và đồng bộ dữ liệu trên **Windows x64 Portable** và **Android** (`app.anesthesiastudyhub.rs`).

> [!IMPORTANT]
> **Nguyên tắc an toàn y khoa (`non-CDS` & `Zero-PHI`):** Ứng dụng chỉ phục vụ học tập và ôn thi cá nhân, **không** thay thế phác đồ điều trị hay hỗ trợ quyết định lâm sàng trực tiếp trên bệnh nhân. Không lưu hồ sơ bệnh nhân thực tế (*PHI*) trong ứng dụng. Bộ cài phát hành **không** đính kèm giáo trình PDF có bản quyền hay ngân hàng câu hỏi sẵn.

---

## 1. Tải, cài đặt & bảo quản dữ liệu an toàn

### Windows 10 / 11 (`x64 Portable`)
1. Vào trang [Releases `v0.7.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0), tải **`ASH-0.7.0-windows-x64.zip`** và **`SHA256SUMS.txt`**.
2. *(Khuyến nghị)* Kiểm tra mã băm `SHA-256` bằng PowerShell trước khi mở:
   ```powershell
   Get-FileHash .\ASH-0.7.0-windows-x64.zip -Algorithm SHA256
   Get-Content .\SHA256SUMS.txt
   ```
3. Giải nén toàn bộ vào một thư mục cố định (ví dụ `D:\Apps\AnesthesiaStudyHub\`) rồi mở **`ash-app.exe`**.
   - **Nếu hiện thông báo Windows SmartScreen:** Do bản Portable cá nhân không mua chứng chỉ ký mã thương mại (Authenticode), Windows có thể hiện cảnh báo *Windows protected your PC*. Sau khi đã đối chiếu khớp `SHA-256`, bấm **More info** → **Run anyway**.
   - **Cách nâng cấp không mất bài học:** Toàn bộ dữ liệu của bạn nằm gọn trong thư mục `data/` cạnh ứng dụng (không ghi vào `%LOCALAPPDATA%`). Khi lên phiên bản mới, chỉ cần **sao lưu hoặc giữ nguyên thư mục `data/`** và thay các tệp chạy mới.

### Android (`Phone & Tablet arm64`)
1. Trên điện thoại hoặc máy tính bảng Android thực tế, tải **`ASH-0.7.0-android-arm64-v8a.apk`** từ trang [Releases `v0.7.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0) *(bản `ASH-0.7.0-android-x86_64.apk` chỉ dùng cho máy ảo x86_64)*.
2. Cho phép trình duyệt / quản lý tệp cài đặt APK từ nguồn này và hoàn tất cài đặt.
3. Dữ liệu được cô lập tại vùng nhớ riêng của ứng dụng (`allowBackup="false"`), **không** gỡ cài đặt hay xóa dữ liệu ứng dụng trước khi đã xuất bản sao lưu.

---

## 2. Nạp giáo trình PDF & tìm kiếm xuyên sách (`Ctrl+K`)

1. Chuyển sang mục **Thư viện** (`Alt+3` trên máy tính).
2. Chọn **Thêm / Nhập PDF** để nạp các giáo trình GMHS cá nhân của bạn (hỗ trợ tệp dung lượng lớn **`500–650+ MB`** mượt mà ngoài bộ nhớ WebView nhờ `PDFium`). Trên Android, bạn có thể dùng **Nhập nhiều PDF (SAF)** để chọn nhiều sách cùng lúc.
3. Khi đọc sách:
   - Bôi chọn chữ để **tô sáng (`highlight`) 5 màu** (hoặc phím `1`–`5`), **đánh dấu trang** (`B`), thêm ghi chú và quay lại vị trí đọc trước/sau (`Alt+←` / `Alt+→`).
   - Nhấn **`Ctrl+F`** để tìm trong cuốn sách hiện tại, hoặc **`Ctrl+K`** để mở **tìm kiếm toàn văn xuyên nhiều giáo trình** (hỗ trợ cả tiếng Việt **có dấu và không dấu**).
   - Trên màn hình cảm ứng, dùng **chụm/mở 2 ngón** để phóng to/thu nhỏ trang đọc.

---

## 3. Nhập gói câu hỏi QBank (`GMHS v1 .zip`) & 3 chế độ học

1. Mở mục **Bàn học / Luyện câu hỏi** (`Alt+2`) hoặc **Cài đặt** để nhập gói ngân hàng câu hỏi định dạng **`GMHS v1 (.zip)`**.
2. Khi thiết lập phiên học, bạn chọn một trong **3 chế độ**:
   - **Tutor (*Gia sư*):** Xem manh mối lâm sàng (`H`), giải thích chi tiết ngay sau khi trả lời và chấm mức nhớ **`FSRS-5`** (`1`–`4`).
   - **Exam (*Phòng thi*):** Đồng hồ đếm giờ theo UTC, khóa thứ tự ca lâm sàng tuần tự và cô lập đáp án cho tới khi nộp bài.
   - **Luyện nháp (*Practice*):** Chạy hoàn toàn trong bộ nhớ tạm (RAM) — thoải mái thử sức theo chuyên đề hoặc câu yếu (*Weak-Spot / Leeches*) mà **không** làm xáo trộn lịch ôn chính thức.
3. **Bật `Split View` trên Desktop:** Nhấn **`Ctrl+\`** trong phiên học để đặt câu hỏi cạnh đúng trang giáo trình PDF gốc có trích dẫn; nhấn **`Alt+S`** để hoán đổi trái/phải.

---

## 4. Flashcards (`Cloze` / `Image Occlusion`) & `51` học liệu `OSCE / Sổ tay`

- **Flashcards (`Alt+4`):**
  - Tự tạo thẻ *Basic* hoặc *Cloze* (`{{c1::...}}`) — có thể tạo thẳng thẻ **Cloze** từ đoạn chữ vừa bôi sáng trong PDF hoặc nhấn **`C`** tại Bàn học.
  - Tạo thẻ **che vùng ảnh (`Image Occlusion`)** trực tiếp từ trang hình giải phẫu/lưu đồ trong PDF; mỗi vùng che có lịch ôn **`FSRS-5`** riêng biệt.
- **OSCE & Sổ tay:**
  - Tra cứu ngoại tuyến **`51` học liệu tích hợp** (`21` thẻ thuốc dải màu chuẩn **`ISO 26825:2020`** và `12` máy tính học tập tham chiếu kiểu `MDCalc`), tách riêng mục **OSCE** và **Sổ tay** trên thanh điều hướng.
  - **Ghim học liệu** thường dùng để mở nhanh trên Tổng quan, hoặc chỉnh sửa ghi chú cá nhân phục vụ ôn thi.

---

## 5. Sao lưu tự động & đồng bộ Windows ↔ Android

Mở **Cài đặt** → **Đồng bộ & Sao lưu** để quản lý dữ liệu theo 3 nhóm tách biệt (**Drive**, **Gói ZIP**, **Sao lưu**):

| Phương thức | Khi nào nên dùng | Cách thực hiện ngắn gọn |
| :--- | :--- | :--- |
| **Sao lưu tự động** | Phòng rủi ro hằng ngày | Ứng dụng tự tạo bản sao lưu ZIP định kỳ hằng ngày và giữ **`7` bản** gần nhất kèm kiểm tra toàn vẹn SQLite. |
| **Gói ZIP (`ash_sync_v1.zip`)** | **100% ngoại tuyến**, không cần Google | Trên máy nguồn bấm **Xuất gói đồng bộ** → chuyển tệp qua cáp USB/chia sẻ cục bộ → trên máy đích bấm **Nhập gói đồng bộ**. |
| **Google Drive (`drive.file`)** | Đồng bộ tiện lợi giữa Windows & Android | Nạp sẵn sách PDF gốc lên từng máy (hỗ trợ truyền sách tới `2 GiB`), đăng nhập Google Drive trong Cài đặt để đồng bộ lịch ôn `FSRS-5`, highlight và bookmark *(tự cấu hình OAuth xem [hướng dẫn OAuth](./google-drive-oauth-setup.md))*. |

> [!TIP]
> Nếu bạn vừa **khôi phục từ bản sao lưu `.zip`**, đồng bộ đám mây sẽ tự tạm dừng (`pausedAfterRestore`) để tránh ghi đè nhầm dữ liệu sang thiết bị còn lại. Vào **Cài đặt → Đồng bộ & Sao lưu** để chọn **Tiếp tục từ bản hiện tại** hoặc **Tải lại từ Drive**.

---

## 6. Bảng phím tắt nhanh *(an toàn với bộ gõ `Telex` / `VNI`)*

Tất cả phím tắt tự động tạm dừng khi bạn đang focus ô nhập liệu hoặc đang gõ dấu tiếng Việt (`isComposing` / `keyCode === 229`). Bạn có thể xem lại bất kỳ lúc nào bằng **`Ctrl+/`** hoặc tắt các phím một ký tự trong **Cài đặt**.

| Nhóm | Phím tắt | Tác dụng |
| :--- | :--- | :--- |
| **Chung** | `Ctrl+K` | Tìm nhanh (xuyên sách, OSCE, thuốc, công thức, thang điểm) |
| **Chung** | `Alt+1` đến `Alt+7` | Chuyển mục trên thanh điều hướng |
| **Chung** | `F6` / `Shift+F6` · `Esc` | Chuyển vùng · Đóng hộp thoại hoặc quay lại |
| **Chung** | `Ctrl++` / `Ctrl+-` / `Ctrl+0` | Chỉnh cỡ chữ giao diện *(Windows)* |
| **Bàn học** | `1`–`4` · `Enter` | Chọn đáp án / chấm mức nhớ · Kiểm tra đáp án |
| **Bàn học** | `H` · `C` | Bật/tắt manh mối · Tạo thẻ Cloze |
| **Bàn học** | `Ctrl+\` · `Alt+S` | Mở sách PDF cạnh câu hỏi · Đổi bên Split View |
| **Đọc sách** | `Ctrl+F` · `Ctrl+Z` / `Ctrl+Y` | Tìm trong sách · Hoàn tác / Làm lại |
| **Đọc sách** | `Alt+←` / `Alt+→` · `B` · `1`–`5` | Vị trí đọc trước/sau · Đánh dấu trang · Màu đánh dấu |
| **Thẻ ghi nhớ** | `Space` · `1`–`4` | Lật thẻ · Chấm mức nhớ |
| **OSCE** | `Space` | Đối chiếu |
| **Danh sách thẻ** | `↑`/`↓` · `Shift+↑`/`↓` · `Ctrl+A` · `Delete` | Chọn thẻ · Chọn nhiều · Chọn tất cả · Xóa thẻ *(Desktop)* |

---

Quay lại [Trang chủ `README.md`](../../README.md) · [Báo lỗi hoặc góp ý trên GitHub Issues](https://github.com/nqquang1412/anesthesia-study-hub/issues).
