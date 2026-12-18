# QA giao diện v0.3.0 · RM-00

Chạy từ gốc worktree bằng Windows PowerShell 5.1, Node.js 24 và Git. Đóng app trước khi chạy. Dùng máy có WebView2, Android SDK với `adb.exe` và `emulator.exe` trong PATH. Cài phụ thuộc một lần bằng `npm ci --prefix scripts/qa`. Không cần tải trình duyệt Playwright.

## Chạy

```powershell
.\scripts\qa\run-qa.ps1 -Cases V2,V5,V9,V10,V11 -Targets win,avd -Baseline
```

Bỏ `-Baseline` để chỉ chạy năm ca. Cờ này bổ sung H-002, H-006, H-020 và ma trận. Có thể chọn riêng từng ca.

```powershell
.\scripts\qa\run-qa.ps1 -Cases V10 -Targets avd
.\scripts\qa\run-qa.ps1 -Cases V2 -Targets win -CdpViaPolicy
.\scripts\qa\run-qa.ps1 -Cases V9 -Targets avd -Repeat 20
.\scripts\qa\run-qa.ps1 -Cases V11 -Targets avd -Repeat 10
.\scripts\qa\run-qa.ps1 -Cases H-002 -Targets avd
.\scripts\qa\run-qa.ps1 -Cases H-020,Matrix -Targets win
npm test --prefix scripts/qa
```

`-Repeat` mặc định 1. Một vòng V9 gồm cả đổi nhanh và chờ 15 s. Một vòng V11 gồm năm ngữ cảnh. H-002 luôn lên lịch 10 lần mỗi loại. Bộ test Node chạy ngoại tuyến, dùng lại ảnh và XML audit nếu có. Đó là phép thử bộ đo, không được tính vào baseline.

## EXE Windows chỉ dùng cho QA

Khi WebView2 bỏ qua biến môi trường và policy, dùng bản có cổng CDP trong cấu hình Tauri. Đóng app trước khi chạy. Không phát hành hoặc mở trực tiếp EXE này.

```powershell
$builds = 'D:\Dev\ash-local-archives\ui-audit-20261217\qa-builds'
.\scripts\qa\build-qa-exe.ps1 -Ref c3bde5e
.\scripts\qa\build-qa-exe.ps1 -Ref fix/121-rm04-fsrs-preview
.\scripts\qa\run-qa.ps1 -Cases V2,V5 -Targets win -QaExe "$builds\c3bde5e-cdp"
.\scripts\qa\run-qa.ps1 -Cases V2,V5 -Targets win -QaExe "$builds\b9a98e9-cdp"
```

Với `-Ref`, script tạo worktree detached của clone cục bộ trong `artifacts/qa-cdp`, dọn worktree và overlay sau build, giữ cache Cargo riêng. Bỏ `-Ref` để dùng nguồn hiện tại kể cả thay đổi chưa commit, `refSha` khi đó là HEAD. Nếu có cấu hình OAuth cục bộ, dùng `-Ref HEAD`. Build lại cùng SHA thay bản QA trước. `build.json` lưu SHA đầy đủ, lệnh, nội dung overlay và SHA-256 của EXE cùng PDFium audit.

`-QaExe` nhận thư mục `qa-builds/<sha7>-cdp`. Harness kiểm marker nguồn, SHA-256 và marker của bản sao từng ca. Cổng được cố định khi build (mặc định 9333, đổi bằng `-Port`). Nếu cổng bận, ca dừng trước khi mở app. Không dùng chung với `-CdpViaPolicy`. Xem `exeKind`, `refSha`, `exeSha256`, `port` và `cdpMethod: tauri-config` trong `run.json`. Trường `sha` vẫn chỉ worktree chạy harness.

## Phạm vi an toàn

- Hồ sơ gốc là `D:\Dev\ash-local-archives\ui-audit-20261217`. Không đổi marker. Harness kiểm tra `app\ash-project-root.txt` trỏ đúng `qa-root`, kiểm SHA-256 của EXE, PDFium và `fixtures\ash_ui_audit_seed.zip`. Mỗi ca Windows mở một bản sao mới trong `rm00-<UUID>`, có marker riêng và dữ liệu synthetic. Các biến WebView2 chỉ truyền cho tiến trình con. Harness yêu cầu hồ sơ WebView riêng, kiểm PID, đường dẫn EXE, tiến trình WebView2 con, hồ sơ và cổng loopback trước khi gắn Playwright. Nếu runtime vẫn dùng hồ sơ chung `%LOCALAPPDATA%\app.anesthesiastudyhub.rs\EBWebView` thì kiểm tra hồ sơ có thể chặn ca đo. Cần quyền đọc Win32_Process và Get-NetTCPConnection. Hồ sơ và snapshot DB để riêng ngoài Git, không tự xóa.
- Mặc định CDP dùng `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`. Chỉ bật `-CdpViaPolicy` khi đã đóng mọi `ash-app.exe`. Không mở thêm bản khác trong lúc chạy. Harness kiểm tra tiến trình, tạm đặt giá trị `ash-app.exe` tại `HKCU:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments` và ghi `cdpMethod` là `policy-hkcu` trong `run.json`. PowerShell khôi phục giá trị và kiểu cũ khi kiểm tra xong cờ của WebView2, khi lỗi hoặc khi mất kết nối với Node. Không cưỡng bức dừng PowerShell đang giữ policy.
- Android chỉ khởi động `ash_audit_v030` tại `android-avd` trong cùng hồ sơ, API 35, cổng 5560 phải trống. Dùng `-read-only -no-snapshot -no-window` để giữ AVD. Cần app 0.3.0/3000 đã khôi phục seed như audit. Kiểm tra PID, tên AVD, API và sách QA synthetic. Thay đổi phoneL 1080×2400 @440, font 1.0 và thao tác lưu nằm trong phiên tạm. Kết thúc theo đúng tiến trình do harness mở. Không cài gói, gỡ gói hoặc xóa dữ liệu.
- **NP05J chưa sẵn sàng.** Lệnh mặc định không gọi adb đến máy thật. Chỉ sau khi PO xử lý bản cũ và xác nhận, đặt `ASH_QA_DEVICE` trong phiên cục bộ, chuẩn bị riêng gói `app.anesthesiastudyhub.rs.w4qa` có seed synthetic. Lệnh riêng là `.\scripts\qa\run-qa.ps1 -Cases H-002 -Targets device --device-confirmed`. Thiếu xác nhận, sai model, thiếu gói QA hoặc còn gói production thì dừng. Trên máy thật, H-002 tạo bản ghi QA và giữ lại. Không đặt serial trong file hoặc dòng lệnh. Tắt thông báo có PII trước khi chụp.
- `-OutDir` mặc định `D:\Dev\anesthesia-study-hub\artifacts`, cũng nhận thư mục `artifacts` ở gốc worktree. Không nhận đường dẫn con tùy ý hoặc junction. Mỗi lần tạo `<ngày>/baseline/<7 ký tự SHA của worktree>/<UUID>/`. SHA worktree có thể khác SHA của binary baseline `c3bde5e`.
- Khi GUI bị sandbox từ chối, có thể truyền lý do đã lọc vào biến phiên `ASH_QA_WIN_BLOCKED` để chỉ đo Win32. Tương tự, `ASH_QA_AVD_BLOCKED` chỉ ghi nhận lý do không chạy AVD. Không đặt hai biến này khi chạy nghiệm thu. Không điền đường dẫn hay thông tin cá nhân.

## Đọc kết quả

Nếu Windows dừng lúc khởi chạy, xem bước cuối và `reason` trong JSON. Harness ưu tiên cổng 9333, chọn cổng loopback khác nếu bận, chờ tối đa 15 giây để kiểm tra `--remote-debugging-port` trên WebView2 con rồi mới gọi `/json/list`. Thời hạn chờ trang `https://tauri.localhost/` là 45 giây. Lỗi ở bước HTTP ghi cổng, phản hồi HTTP hoặc lỗi kết nối gần nhất, stderr đã lọc và mã thoát nếu EXE dừng sớm.

AVD dùng dữ liệu đã cài khi cold boot như audit. Trước mỗi lần mở `app.anesthesiastudyhub.rs/.MainActivity`, harness kiểm tra danh sách gói chứa `anesthesiastudyhub`. Nếu thiếu đúng gói, `reason` ghi danh sách đã lọc hoặc `<trống>`. Không chuyển sang gói `.w4qa` trên AVD.

Android dùng `uiautomator dump` vào tệp riêng trên `/sdcard`, đọc bằng `exec-out cat` rồi xóa tệp tạm. Khi chưa idle hoặc chưa có cây UI đủ nội dung, harness thử tối đa 3 lần, cách nhau 1,5 giây. Xem stderr đã lọc trong `reason` khi hết lượt.

Mở `summary.md` để so với `ui-audit-2026-12-17/08_SCREENSHOTS`, `run.json` để xem metadata và `<ca>-<đích>.json` để kiểm từng bước. Ảnh nằm trong thư mục cùng tên ca. Đường dẫn Android trong ma trận tương đối với `08_SCREENSHOTS` của audit. Ô không có ảnh tương ứng ghi `NOT_TESTED`.

| Ca | Cách kiểm |
|---|---|
| V2 | Từ sidebar cùng mục, palette sau Tổng quan và BODY, ghi focus, lựa chọn sau phím 1, trạng thái sau Enter và độ trễ hoặc timeout 2 s. |
| V5 | Chuẩn bị QA-Q001 ở review qua UI, đối chứng QA-Q007 learning và Ôn thẻ. Chụp dock sau nộp và đổi mức 3/4. Chỉ mở bản sao SQLite kèm WAL/SHM bằng readOnly và query_only. So khớp row mới, nguồn, lịch thẻ và log. Khi so nhãn tháng dùng quy ước làm tròn 30 ngày, giữ số phút thực để rà lại. |
| V9 | Từ tối sang sáng, chụp trước, ngay sau đổi và sau mở lại. So độ sáng nền và đếm logcat theo PID/gói, không lưu log thô. Đo từ khi gửi thao tác đổi tới Back đầu tiên. |
| V10 | Giao theo trục dọc của các bounds có giao ngang. Đọc status bar từ dumpsys window. Thiếu node hoặc frame thì không suy đoán. |
| V11 | Reader, nháp highlight, menu sách, xác nhận xóa thẻ và Cài đặt từ Bàn học. Ghi ảnh trước/sau một Back, activity, lớp còn mở và khả năng nhìn thấy nháp. Không bấm xác nhận xóa. |
| H-002 | Highlight kèm thẻ thuật ngữ, ghi chú lề và thẻ Basic mang mã riêng. Tín hiệu UI gián tiếp là form đóng về màn nền sau Lưu. So ảnh nền, form và khung hình sau Lưu. `signalToBackMs` tính từ khi nhận khung hình đến khi lệnh Back trả về. Dùng thêm cận trên `tapToBackMs` từ lúc bấm Lưu, yêu cầu ≤ 1.000 ms, nhắm ≤ 500 ms. Mở lại, kiểm mã và số bản ghi. Thiếu tín hiệu, danh sách chưa đủ hoặc chưa thoát thì không kết luận mất. Dừng khi không kiểm chứng được bản ghi. Nếu xác nhận mất, báo cáo mở đầu bằng **ĐỀ XUẤT NÂNG ASH-UX-002 LÊN P0**. Báo PO ngay và giữ nguyên bằng chứng. |
| H-006 | Ghi work area, monitor, DPI thật. Giữ NOT_TESTED theo quyết định PO đến trước RM-06, không resize hay đổi DPR. |
| H-020 | Đọc SM_DIGITIZER và SM_MAXIMUMTOUCHES, media queries, nút và keycap trước/sau phím 1 trên WebView thật. PASS chỉ nói đã thu đủ mẫu PC hiện tại. Mẫu máy lai riêng còn mở. |
| Matrix | Chụp đủ 12 màn mỗi theme, bao gồm Sao lưu. Dùng ảnh phoneL dọc đã có để đối chiếu, không lấy ảnh màn trống thay trạng thái có seed. |

`PASS` và `PRODUCT_BUG_REPRODUCED` đều yêu cầu đủ chứng cứ cho ca, trừ khi phải dừng khẩn do mất bản ghi. Mã thoát 0 khi thu đủ kết quả, 1 khi còn `NOT_TESTED`, 2 khi có `HARNESS_ERROR` hoặc lỗi dọn tiến trình, 3 khi phát hiện mất nội dung đã xác nhận lưu. Vì H-006 và NP05J còn mở, chạy `-Baseline` có thể trả 1 ngay cả khi đủ năm ca chính.

Chạy `gitleaks dir --no-banner --redact <thư-mục-lượt>` rồi xem thủ công ảnh và JSON để loại PHI, PII, đường dẫn cá nhân và nội dung có bản quyền trước khi chia sẻ. Không commit DB, ảnh hay log. Nếu lỗi ở bước chạy, giữ nguyên thư mục lượt và chạy lại vào lượt mới.
