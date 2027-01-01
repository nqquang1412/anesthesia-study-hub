# Chính sách Bảo mật & An toàn Dữ liệu (`SECURITY.md`)

**Anesthesia Study Hub RS** là ứng dụng học tập y khoa cá nhân vận hành theo mô hình **100% ngoại tuyến (`offline-first`)** trên **Windows x64 Portable** và **Android**.

## 1. Các phiên bản được hỗ trợ

| Phiên bản | Trạng thái hỗ trợ bảo mật |
| :--- | :--- |
| **`v0.7.x`** | ✅ Được hỗ trợ (bản hiện hành: [`v0.7.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0)) |
| **`<= v0.6.x`** | ❌ Đã dừng cập nhật — khuyến nghị nâng cấp lên `v0.7.0` |

## 2. Bốn cam kết an toàn cốt lõi
1. **`Zero-Secret Exposure`:** Không lưu khóa ký, `.env.local`, `keystore.properties`, `*.jks`, `*.keystore` hay token OAuth trong mã nguồn hoặc gói phát hành. Trên Android, thư viện `libash_app.so` luôn ép rỗng Desktop Client Secret; xác thực Drive dùng Play Services và bọc token bằng **AndroidKeyStore AES-256-GCM**. Trên Windows, phiên OAuth được bảo vệ bởi **DPAPI**.
2. **`Zero-PHI` & Cô lập dữ liệu:** Không lưu hồ sơ bệnh nhân thực tế. Dữ liệu học tập Windows chỉ nằm tại `<project-root>/data/` (không ghi vào `%LOCALAPPDATA%`); Android cô lập trong `<filesDir>/ash_data/` với `allowBackup="false"`, `extractNativeLibs="false"` và căn chỉnh ELF `16 KiB`.
3. **`100% Offline` (`0` CDN):** Toàn bộ font chữ (`Inter`, `JetBrains Mono`, `Literata`) và tài nguyên giao diện đều tự đóng gói bên trong ứng dụng; mỗi bản build được kiểm tĩnh bằng `scripts/assert-dist-offline.ps1`.
4. **`non-CDS`:** Ứng dụng chỉ phục vụ học tập và ôn thi y khoa cá nhân, không phải hệ thống hỗ trợ quyết định lâm sàng trực tiếp trên bệnh nhân.

## 3. Xác minh tính toàn vẹn khi tải bộ cài
Vì dự án cá nhân không mua chứng chỉ ký mã thương mại (Authenticode), người dùng Windows nên đối chiếu mã băm `SHA-256` của tệp tải về với tệp `SHA256SUMS.txt` đính kèm trên trang [Releases](https://github.com/nqquang1412/anesthesia-study-hub/releases/latest):

```powershell
Get-FileHash .\ASH-0.7.0-windows-x64.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

## 4. Cách báo cáo lỗ hổng bảo mật
Nếu bạn phát hiện lỗ hổng bảo mật hoặc rủi ro rò rỉ dữ liệu:
1. **Không** đăng chi tiết khai thác, token, hoặc dữ liệu nhạy cảm lên Issue/PR công khai.
2. Nếu kho đã bật **GitHub Private Vulnerability Reporting**, gửi báo cáo riêng tư qua **Security → Advisories → Report a vulnerability** trên [`nqquang1412/anesthesia-study-hub`](https://github.com/nqquang1412/anesthesia-study-hub/security). *(Hiện tại nếu nút này chưa bật, hãy mở một [Issue](https://github.com/nqquang1412/anesthesia-study-hub/issues) ngắn gọn **không kèm chi tiết khai thác, token hay dữ liệu nhạy cảm** để yêu cầu kênh liên hệ riêng với `@nqquang1412`.)*
3. Vui lòng kèm mô tả ngắn gọn: phiên bản bị ảnh hưởng, nền tảng (Windows / Android), các bước tái hiện và tác động ước lượng.

Chủ dự án sẽ xem xét báo cáo và phản hồi sớm nhất có thể khi xác nhận được mức độ ảnh hưởng.

## 5. Lớp kiểm soát tự động trong kho
- **GitHub Actions CI (`.github/workflows/ci.yml`):** Kiểm tra `scripts/check-tracked-secrets.mjs`, quét lịch sử bằng `gitleaks` (pin SHA-256), xác minh `dist/` offline và cổng kiến trúc `ASH Architecture`.
- **Local Git Hooks (`.githooks/`):** Chặn sớm commit tệp bí mật, thư mục `data/`, ảnh chụp QA rác ngoài allowlist và thao tác đẩy thẳng vào `main` *(hỗ trợ song song với server-side Branch Protection trên `main`)*.
