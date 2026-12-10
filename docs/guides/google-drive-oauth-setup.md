# Hướng dẫn cấu hình Google Drive OAuth cho Anesthesia Study Hub RS

Ứng dụng sử dụng phạm vi tối thiểu `https://www.googleapis.com/auth/drive.file` để lưu lịch sử ôn tập FSRS-5, nhật ký QBank, thẻ Cloze, chú thích PDF và tệp sách PDF tùy chọn vào thư mục riêng trên Google Drive của người dùng (`AnesthesiaStudyHub`).

> [!IMPORTANT]
> Thông tin OAuth Desktop **không** được nhập trong giao diện UI và **không** được commit vào Git. Với Windows Desktop, biến cấu hình được gắn lúc biên dịch qua tệp `.env.local` (đã nằm trong `.gitignore`). Nếu không có `.env.local`, ứng dụng vẫn biên dịch bình thường ở chế độ ngoại tuyến hoàn toàn và hỗ trợ đồng bộ Lớp 1 qua tệp `ash_sync_v1.zip`.

---

## 1. Tạo Google Cloud Project và bật Google Drive API

1. Mở Google Cloud Console và tạo hoặc chọn một Project dành riêng cho ứng dụng.
2. Vào **APIs & Services -> Library**, tìm **Google Drive API** và nhấn **Enable**.
3. Vào **APIs & Services -> OAuth consent screen**:
   - Chọn **External** (nếu dùng tài khoản Gmail cá nhân) và điền thông tin ứng dụng cơ bản.
   - Thêm Scope: `https://www.googleapis.com/auth/drive.file`.
   - Khi ứng dụng ở trạng thái **Testing**, thêm email các tài khoản Google của bạn vào danh sách **Test users**.

---

## 2. Cấu hình OAuth Client cho Windows Desktop (PKCE + Loopback)

Windows sử dụng transport `WinHTTP` kết hợp máy chủ loopback tạm `http://127.0.0.1:<port>/oauth2/callback` và PKCE (S256), mã phiên được mã hóa bằng **Windows DPAPI** (`CRYPTPROTECT_UI_FORBIDDEN`, kèm `ASH_SYNC_DPAPI_v1` context).

1. Trong Google Cloud Console, vào **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**.
2. Chọn **Application type: Desktop app**, đặt tên ví dụ `Anesthesia Study Hub Desktop`.
3. Sao chép **Client ID** và **Client Secret**.
4. Tại thư mục gốc của repo, tạo tệp `.env.local` từ mẫu [`.env.example`](../../.env.example):

```dotenv
ASH_GOOGLE_DESKTOP_CLIENT_ID=1234567890-xxxxxxxx.apps.googleusercontent.com
ASH_GOOGLE_DESKTOP_CLIENT_SECRET=GOCSPX-xxxxxxxxxxxxxxxxxxxx
ASH_GOOGLE_DRIVE_FOLDER_NAME=AnesthesiaStudyHub
```

5. Biên dịch lại (`src-tauri/build.rs` tự đọc `../.env.local` hoặc biến môi trường cùng tên và nhúng qua `cargo:rustc-env`):

```powershell
npm run tauri -- build --no-bundle
```

> [!NOTE]
> `src-tauri/build.rs` có khai báo `cargo:rerun-if-changed=../.env.local`, vì vậy chỉnh sửa `.env.local` sẽ tự động kích hoạt biên dịch lại crate host.

---

## 3. Cấu hình OAuth Client cho Android (`app.anesthesiastudyhub.rs`)

Android không nhúng Desktop Client Secret vào APK. Thay vào đó, `AshGoogleAuthPlugin` gọi `Identity.getAuthorizationClient(activity)` của Google Play Services (`play-services-auth:21.3.0`) với phạm vi `https://www.googleapis.com/auth/drive.file`, xác thực danh tính qua package ID và mã băm SHA-1 của chứng chỉ ký APK; access token được bọc bằng **AndroidKeyStore AES-256-GCM** thông qua `AshKeySealerPlugin`.

1. Lấy SHA-1 của keystore đang dùng ký APK (trong bản debug hoặc release):
   ```powershell
   keytool -list -v -keystore "$env:USERPROFILE\.android\debug.keystore" -alias androiddebugkey -storepass android -keypass android
   ```
   *(Với keystore phát hành riêng, thay đường dẫn và alias bằng keystore phát hành của bạn.)*
2. Trong Google Cloud Console, vào **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**.
3. Chọn **Application type: Android**:
   - **Package name:** `app.anesthesiastudyhub.rs` (khớp `applicationId` trong [`src-tauri/gen/android/app/build.gradle.kts`](../../src-tauri/gen/android/app/build.gradle.kts)).
   - **SHA-1 certificate fingerprint:** dán chuỗi SHA-1 vừa trích xuất.
4. *(Tùy chọn)* Nếu muốn đổi tên thư mục Drive trên Android (mặc định `AnesthesiaStudyHub`), đặt biến `ASH_GOOGLE_DRIVE_FOLDER_NAME` trong `.env.local` trước khi build APK.

---

## 4. Xử lý sự cố thường gặp

| Triệu chứng | Nguyên nhân & Cách khắc phục |
| :--- | :--- |
| Windows hiển thị `"Chưa gắn cấu hình OAuth Google Drive trong .env.local lúc biên dịch"` | Kiểm tra tệp `.env.local` tại thư mục gốc có `ASH_GOOGLE_DESKTOP_CLIENT_ID` hợp lệ và đã biên dịch lại sau khi tạo tệp. |
| Android trả lỗi `DEVELOPER_ERROR` hoặc status code `10` | Kiểm tra lại **Package name** phải đúng `app.anesthesiastudyhub.rs` và SHA-1 trong Google Cloud Console khớp đúng keystore đang ký APK (debug vs release). |
| Trạng thái hiển thị `pausedAfterRestore` | Sau khi khôi phục bản sao lưu `.zip`, đồng bộ đám mây tự động tạm dừng để bảo vệ dữ liệu trên thiết bị khác. Chọn **Tiếp tục từ bản hiện tại** hoặc **Tải lại từ Drive** trong **Cài đặt -> Đồng bộ & Sao lưu**. |
| `invalid_grant` hoặc hết hạn token | Nhấn **Đăng xuất** rồi **Đăng nhập Google** lại để cấp lại refresh token / Play Services authorization. |
