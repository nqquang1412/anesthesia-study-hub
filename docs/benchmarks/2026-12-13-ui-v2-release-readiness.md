# UI v2 · Biên bản phát hành 0.2.0 R1

**[GitHub Release v0.2.0](https://github.com/jimmyngo1412-sv/anesthesia-study-hub-rs/releases/tag/v0.2.0)** · 14/12/2026. Bộ R1 được dựng từ `9b84ea3` và giữ nguyên mã phiên bản Android 2000. Xem [HANDOFF](../HANDOFF.md).

## Bộ phân phối 0.2.0 R1 · 14/12/2026 · `9b84ea3`

**Dùng `dist-portable/ASH-0.2.0-R1/` và SHA256SUMS.txt đi kèm.** Bộ mới gồm [7 học liệu R1](./2026-12-13-ui-v2-content-review.md) theo quyết định của PO. Đã xác minh chữ ký v2 của cả hai APK, cùng chứng chỉ SHA-256 `B9ED651069E5503631D86B312342AC3D6B773DDD9E21F6AF04E1EB90380C0903` với Wave 0. Máy dựng chưa có chứng chỉ Authenticode phù hợp, EXE Windows chưa ký. Bản phát hành dành cho người có quyền truy cập kho riêng tư.

| Tệp | Byte | SHA-256 |
| --- | ---: | --- |
| `ASH-0.2.0-R1-android-arm64-v8a.apk` | 22.770.687 | `a28489e5b364b4c4d73fca9371990231b8c35983aa2fb97b78804837e9d01410` |
| `ASH-0.2.0-R1-android-x86_64.apk` | 24.717.569 | `dc2a6146e4099d6c4591e5921ac623b2aabc16babcfb4ab5f3fbb8755a4dfea3` |
| `ASH-0.2.0-R1-windows-x64.zip` | 9.314.736 | `1591ff63f0af61d61110dc71aa82058702015d19f2225b84e6ca8274b632fb52` |
| `HUONG-DAN.md` | 4.113 | `49f3d5895679d8b9648a41ac1d114006aa127845268226d71a70fc5d56e14ef2` |

### Kiểm chứng riêng cho R1

- Mã ứng dụng `9b84ea3`, bộ gốc ngoài Git tại `dist-portable/UI-v2-0.2.0-9b84ea3/`. Tệp EXE 12.678.656 byte, SHA-256 `5dc91f96779f91c5839134e729e3a224e081a3519c1ee0bbfdf485197fa50112`. PDFium giữ nguyên. ZIP chỉ chứa EXE, DLL, trình khởi động và hướng dẫn. Đã so từng byte của cả 7 JSON đã duyệt trong EXE và trong `libash_app.so` của từng APK, kiểm tra CRC, mã băm tệp và chữ ký sau khi đóng gói.
- Đạt `ANDROID_RELEASE_PASS=True` và `SLICE4_VERIFY_PASS=True` ở chế độ phân phối. Rust 209 bài, thêm 45 lượt release và bài mock Drive 650 MiB. Clippy, TypeScript, Vitest 169/169, tác vụ JUnit của Android, kiểm tra ngoại tuyến, ELF 16 KiB và manifest đều đạt. Nhật ký cục bộ trong `target/r1-020/`.
- Trên kho Windows riêng, giải nén vào đường dẫn có dấu, mở và đóng hai lần. Marker đúng và giữ nguyên. 7 revision khớp từng payload, không trùng, 0 sự kiện học liệu chờ gửi. SQLite v1, toàn vẹn và khóa ngoại đạt.
- Giả lập API 35 x86_64 ở chế độ tạm thời. Cài bộ trống trước, xác nhận 0 trạm và 0 mục Sổ tay rồi cập nhật tại chỗ lên APK ký R1. Giữ nguyên lần cài đầu và mã 2000. Mã băm gói đã cài khớp. Danh mục hiện 4 trạm và 3 mục Sổ tay. Mở LAST, đáp án chỉ hiện sau **Đối chiếu**. Ví dụ Devine thứ ba trả 73,0 kg. Nhãn gói hiện R1 và ngày duyệt. Đã tắt giả lập.
- Xiaomi và Drive thật đã thử với bộ trước R1. Không cài thay trên điện thoại ở lượt dựng R1. Chưa xác minh nâng cấp cùng mã 2000 trên mọi hãng. Giữ nguyên hai bộ cũ `ASH-0.2.0-candidate/` và `UI-v2-0.2.0-9f21581/`, đối chiếu đủ mã băm. Phân biệt theo R1 và SHA-256, tránh ghép lẫn vì phiên bản hiển thị đều là 0.2.0.

## Theo dõi và củng cố sau phát hành `v0.2.0 R1` · 14/12/2026

**Bộ phát hành `v0.2.0 R1` (`9b84ea3`) tại `dist-portable/ASH-0.2.0-R1/` và `target/release/ash-app.exe` giữ nguyên vẹn, không thay đổi âm thầm.** Phép đối chiếu bằng `target/r1-020/check.py` xác nhận toàn bộ SHA-256 trong `ASH-0.2.0-R1`, `ASH-0.2.0-candidate`, `UI-v2-0.2.0-9b84ea3` và `UI-v2-0.2.0-9f21581` khớp nguyên bản, đồng thời đủ 7 JSON R1 nhúng chính xác từng byte trong EXE Windows và cả hai `.so` Android.

### 1. Độ trễ sao lưu khi máy bận và tối ưu hậu-`v0.2.0`

Đo trực tiếp IPC `backup_run_daily_auto_check` trên EXE Windows R1 (`9b84ea3`, SHA-256 `5dc91f96...`) với bản sao kho QA tách biệt (`data/qa/post-release-qa/r1-bench/`, 6.741 câu và 50 media, bỏ PDF khỏi ZIP tự động):

| Kịch bản trên EXE R1 (`9b84ea3`) | Lượt 1 (ms) | Lượt 2 (ms) | Lượt 3 (ms) | Kích thước ZIP (byte) |
| --- | ---: | ---: | ---: | ---: |
| `idle` (0 bản sao sẵn trong `backups/`) | 574,9 | 550,5 | 600,9 | 36.122.572–36.122.573 |
| `avd-boot` (vừa khởi động giả lập API 35) | 598,5 | 564,3 | 605,7 | 36.122.572–36.122.573 |
| `cargo-stress` (`cargo check --workspace` song song) | **1.411,4** | **2.752,3** | **1.999,8** | 36.122.573 |

Cả `10/10` ZIP (`1` khởi động nguội + `9` lượt đo) đều đạt `testzip()=None`, đủ 51 tệp (50 media + DB), khớp SHA-256 từng mục và toàn tệp, `user_version=1`, `integrity_check=ok`, `foreign_key_check` rỗng và 6.741 câu/revision.

Để giảm tải I/O và cấp phát bộ nhớ cho lần đóng gói kế tiếp, `crates/ash-core/src/backup/service.rs` được cập nhật ba điểm mà vẫn giữ nguyên `ASH_BACKUP_V1`, `Schema v1`, `integrity_check`, `foreign_key_check`, `sync_all` và SHA-256:
1. Tách `prune_verified_backups_with_count` để loại bỏ lần quét lại toàn bộ thư mục ZIP thứ ba trong `ensure_daily_auto_backup_with_snapshot` và `ensure_daily_auto_backup`.
2. `stream_daily_snapshot` tái sử dụng cố định 2 bộ đệm `256 KiB` qua cặp kênh hữu hạn chống deadlock thay vì cấp phát `Vec` mỗi khối.
3. Tăng `BufWriter` của `prepare_backup_zip` từ `64 KiB` lên `256 KiB`.

Đo đối chiếu bằng bài kiểm thử release `bench_daily_auto_backup_from_env` trên bản sao tách biệt (`data/qa/post-release-qa/rust-bench/`, DB `104,5 MiB` + 50 media, chưa gồm thời gian khởi động WebView):

| Phiên bản / Điều kiện | 0 bản sao sẵn (ms) | 7 bản sao sẵn (ms) | Tổng thời gian bài đo |
| --- | --- | --- | ---: |
| Trước tối ưu · `idle` | 695,2 / 589,8 / 528,6 | 592,2 / 581,2 / 565,4 | 7,81 s |
| Trước tối ưu · `cargo-stress` | 1.034,9 / 1.014,8 / 1.446,0 | **1.957,3 / 2.392,3 / 1.676,5** | 24,23 s |
| Sau tối ưu · `idle` | 625,6 / 622,6 / 575,0 | 592,7 / 584,4 / 616,1 | 8,36 s |
| Sau tối ưu · `cargo-stress` | 1.192,6 / 1.045,2 / 1.098,9 | **1.465,6 / 1.257,2 / 1.205,4** | 16,60 s |

Với `7` bản sao sẵn dưới tải biên dịch song song nặng, trung vị giảm từ `1.957,3 ms` xuống `1.257,2 ms` (**-35,8%**) và cực đại giảm từ `2.392,3 ms` xuống `1.465,6 ms` (**-38,7%**). Khi `rustc` toàn workspace chiếm bão hòa CPU và NVMe, bước nén DEFLATE + `sync_all` vẫn có thể vượt 1 giây.

### 2. Kiểm tra bổ sung R1 ngoại tuyến trên giả lập API 35 (tạm thời)

- Chạy `ASH-0.2.0-R1-android-x86_64.apk` (`dc2a6146...`, `versionCode=2000`) trên `StudyHub_QA_API35_20261212` sau khi tắt Wi-Fi và dữ liệu di động (`wifi_on=0`, `mobile_data=0`). Mở nguội ngoại tuyến đạt `LaunchState: COLD`, `TotalTime: 1532 ms`.
- **Cài đặt → Đồng bộ & Sao lưu** hiển thị bản tự động tạo ngoại tuyến `ash_backup_auto_20261213T185052_282Z.zip` (`40,7 KiB · Chỉ dữ liệu`) và nút **Sao lưu ngay** trả trạng thái `Hôm nay:`.
- **OSCE & Sổ tay**: hiện banner `non-CDS`, đủ 4 trạm OSCE (LAST ẩn đáp án trước **Đối chiếu**, chỉ hiện `nhũ tương lipid 20%` và **Nhớ đủ** sau khi bấm) và đủ 3 mục Sổ tay (Devine `Ví dụ 3` trả `73,0 kg`).
- **Tìm nhanh**: bàn phím hiện (`mInputShown=true`), nhập `Devine123` giữ đủ ký tự số không bị phím tắt cướp phím.
- **Tiếp cận (`420 dpi`, ngưỡng `48 dp = 124 px`):** Kiểm tra 4 màn hình (`Tổng quan`, `Cài đặt`, `OSCE & Sổ tay`, `Tìm nhanh`) với **47/47** vùng chạm clickable đạt `>= 48 dp`, `0` nút bấm thiếu nhãn; 2 ô `EditText` tìm kiếm có `<label>` / `aria-labelledby` trong DOM. Bật thử `com.google.android.marvin.talkback/.TalkBackService` xác nhận dịch vụ kích hoạt và ứng dụng không crash (đã khôi phục tắt sau kiểm tra).
- **Giới hạn máy thật:** Xiaomi `M2012K11AG` (`fc1221ce`) đang khóa màn hình (`isKeyguardShowing=true`) và vẫn cài bản trước R1 (`a4face3f...`); giữ nguyên trạng thái để PO mở khóa và sao lưu trước khi cài R1.

### 3. Kiểm thử E2E vòng đời Drive trên kho thử tách biệt (`crates/ash-sync`)

- Tách điểm kiểm thử `sign_in_desktop_cancelable_with_launcher` (`#[doc(hidden)]`, giữ nguyên `ShellExecuteW` trên bản phát hành) và bổ sung 4 bài kiểm thử trong `crates/ash-sync/tests/google_drive_mock_tests.rs`:
  1. `desktop_cancel_loopback_sign_in_then_relogin_and_sync`: lắng nghe loopback TCP thật, xử lý 404, hủy giữa chừng (`OAuthCancelled`, 0 token, đóng cổng), đăng nhập lại qua HTTP GET callback nhận trang 200 tiếng Việt, đổi mã PKCE và `sync_now` thành công.
  2. `drive_two_way_flashcard_and_osce_station_sync_is_idempotent`: đồng bộ 2 chiều thẻ cá nhân + trạm OSCE cá nhân + thẻ Basic liên kết, chấm FSRS qua `osce_start/osce_step/osce_rate`, ghi chú trạm và lặp thêm 2 vòng đồng bộ — hội tụ tuyệt đối, `0` nhân đôi.
  3. `drive_interrupted_pdf_upload_resumes_and_downloads_with_matching_sha256`: tải PDF hợp lệ `>= 5 MiB` bị ngắt sau `256 KiB`, tự thăm dò vị trí (`probes >= 1`) và hoàn tất 100%, máy nhận tải xuống khớp từng byte và SHA-256.
  4. `backup_restore_pauses_drive_then_resumes_or_resets_cleanly`: sau `restore_backup_zip` + `pausedAfterRestore`, `sync_now` và `list_remote_books` bị chặn với `0` HTTP request; xác minh cả hai nhánh `resume_after_restore` và `reset_from_drive` đều hội tụ dữ liệu từ Drive với `0` nhân đôi.
- Vẫn chờ kiểm chứng tương tác trên tài khoản Google Drive thử thật tách biệt.

### 4. Công cụ ký và kiểm tra Windows Authenticode (`scripts/`)

- `scripts/package-windows-portable.ps1` hỗ trợ `-SignCertThumbprint`, `-TimestampUrl` và `-RequireAuthenticode` (chỉ ký `ash-app.exe`, không sửa `pdfium.dll`, chỉ in `AUTHENTICODE_STATUS` và thumbprint công khai).
- `scripts/verify-slice4-release.ps1` bổ sung `-RequireAuthenticode` và luôn in `WINDOWS_AUTHENTICODE_STATUS`.
- Đã kiểm thử âm (từ chối thumbprint không tồn tại; từ chối `-RequireAuthenticode` trên EXE R1 chưa ký với `Status=NotSigned`) và dương (`AUTHENTICODE_STATUS=NotSigned` khi không truyền cờ ký) trong thư mục tạm `target/post-release-qa/sign-test/` rồi dọn sạch. Máy dựng hiện chưa có chứng chỉ ký mã Windows trong kho chứng chỉ.

### 5. Cổng xác minh sau cập nhật

- `cargo test --workspace --locked`: **214/214 PASS** (`ash-app`: 48, `ash-core`: 127 + 1 ignored benchmark, `ash-storage`: 9, `ash-sync`: 30 + 1 ignored 650 MiB).
- `cargo clippy --workspace --locked --all-targets -- -D warnings`: **PASS — 0 warnings**.
- Bộ release `ash-core` (`analytics_dashboard_tests` 3, `backup_restore_tests` 12 + 1 ignored, `srs_fsrs5_tests` 6) và `ash-sync` (`google_drive_mock_tests` 17 + 1 ignored, `sync_merge_and_zip_tests` 12, `drive_resumes_a_650_mib_book` PASS trong `2,59 s`) đều đạt.
- `npx tsc --noEmit` (0 lỗi), Vitest (`22` tệp, **169/169 PASS**), `npm run build` + `Assert-DistOfflineOnly` (`DIST_OFFLINE_PASS=True`, 11 tệp, 8 WOFF2, `926.046` byte), Gradle `:ash-android-bridge:testDebugUnitTest` (BUILD SUCCESSFUL), `Assert-AndroidBuildPair` + `verify-slice0-release.ps1`: `WINDOWS_AUTHENTICODE_STATUS=NotSigned`, **`SLICE4_VERIFY_PASS=True`**.

### 6. Nghiệm thu sạch R1 trên Xiaomi ARM64, Google Drive thật (kho thử riêng) và chốt Authenticode · 14/12/2026

- **Xiaomi `M2012K11AG` (`fc1221ce`, ARM64, Android 17, `1080×2400`, `440 dpi`):**
  - Theo xác nhận của PO, đã gỡ sạch gói `app.anesthesiastudyhub.rs` cũ và cài mới `ASH-0.2.0-R1-android-arm64-v8a.apk` (`versionCode=2000`, `versionName=0.2.0`, `firstInstallTime=2026-12-14 06:51:48`, chứng chỉ v2 `b9ed6510...`, `SHA-256` trên máy khớp `a28489e5b364b4c4d73fca9371990231b8c35983aa2fb97b78804837e9d01410`). Không đụng gói `.qa`.
  - **Ngoại tuyến & tự tạo sao lưu trên bản ký:** `wifi_on=0`, `mobile_data=0`; mở nguội đạt `LaunchState: COLD`, `TotalTime: 134 ms`. Bản ký tự tạo mới sao lưu ngoại tuyến qua cả hai ngày UTC (`ash_backup_auto_20261213T235322_102Z.zip` và `ash_backup_auto_20261214T000000_120Z.zip`). Xuất thủ công qua SAF (`ash_backup_20261214T000029_086Z.zip`, `31.573` byte, `SHA-256` `a4087b3b...`) xác minh trên máy chủ đạt `testzip()=None`, `Schema v1`, `integrity_check=ok`, `foreign_key_check=ok` và đủ `7` revision học liệu R1.
  - **Giao diện, 7 mẫu R1, tiếp cận, IME & TalkBack:** Kiểm tra cả 3 chế độ (`Giấy ngà`, `Thuần tối`, `Sáng`) xác nhận `LIGHT_STATUS_BARS` và `LIGHT_NAVIGATION_BARS` chỉ bật ở nền sáng và tắt ở cả hai nền tối; đủ `non-CDS`, 4 trạm OSCE (LAST chỉ hiện `nhũ tương lipid 20%` và `Nhớ đủ` sau `Đối chiếu`, `Bỏ lượt` sạch) và 3 mục Sổ tay (Devine `Ví dụ 3` = `73,0 kg`). Kiểm tra 5 màn hình (`440 dpi`, ngưỡng `48 dp = 130 px`) đạt **61/61** điều khiển clickable `>= 48 dp` và `0` nút thiếu nhãn. `Tìm nhanh` hiện bàn phím (`mInputShown=true`), nhập `Devine123` giữ đủ phím số, Back ẩn bàn phím (`mInputShown=false`) và đóng hộp thoại. Bật sống `TalkBackService` xác nhận dịch vụ kết nối và tiến trình ứng dụng sống ổn định (đã khôi phục tắt sau kiểm tra). PO đã gõ thử trực tiếp VNI trên Xiaomi xác nhận hoạt động tốt; nghe đọc âm thanh TalkBack là kiểm tra cảm quan tùy chọn của PO. Nhật ký đã làm sạch tại `target/post-release-qa/xiaomi-r1-qa.json`.
- **Google Drive thật trên kho thử tách biệt (`data/qa/drive-live-test/{repo-a,repo-b}` + tài khoản Gmail phụ, không đụng kho cá nhân `data/`):**
  - Chạy trực tiếp bản phát hành Windows Portable R1 (`5dc91f96...`) trên hai kho riêng biệt `repo-a` và `repo-b` (token DPAPI cô lập trong `data/secrets/` của từng kho).
  - **Vòng đời OAuth:** Hủy chờ đăng nhập giữa chừng trả `"Đã hủy đăng nhập Google."`, `syncStatus=disabled`, `0` tệp token; đăng nhập lần 1 → đăng xuất (`0` tệp token) → đăng nhập lại lần 2 thành công.
  - **Đồng bộ hai chiều & lũy đẳng:** Tạo bộ thẻ + thẻ cá nhân + chấm FSRS + trạm OSCE cá nhân + thẻ Basic liên kết + chấm `osce_start/osce_step/osce_rate` + ghi chú trên `repo-a` (`uploadedEvents=9`, `pendingOutboxCount=0`); `repo-b` kéo đủ không nhân đôi, sửa mặt trước thẻ và ghi chú OSCE đẩy ngược lên Drive; `repo-a` kéo hội tụ và chạy đồng bộ lặp `0` nhân đôi.
  - **PDF lớn bị gián đoạn mạng:** Nhập tệp PDF hợp lệ `120 MiB` (`125.830.222` byte, `2` trang, `SHA-256` `d9c23dd506b6867d28cbb3f43f25a960f77de2c706d17da2caf338d085dc2ae8`) trên `repo-a`; ngắt mạng giữa lúc tải lên Google Drive thật, quá trình tải tự thăm dò `Content-Range` và phục hồi hoàn tất trong cùng phiên (**`recoveredInSession=true`**, `32` mốc tiến độ `0% → 100%`, khoảng gián đoạn lớn nhất `16,8 s`). `repo-b` tải xuống từ Drive khớp chính xác `125.830.222` byte và khớp `SHA-256` `d9c23dd506b6867d28cbb3f43f25a960f77de2c706d17da2caf338d085dc2ae8`.
  - **Phục hồi sau khôi phục ZIP & đối chiếu cuối:** Khôi phục `repo-b-pre-edit.zip` (`34.657` byte) đưa trạng thái về `pausedAfterRestore` và chặn `sync_google_run_now`; kiểm chứng thành công cả hai nhánh `sync_resume_after_restore` (nhận tiếp thay đổi mới từ `repo-a`) và `sync_reset_from_drive` (xoay `device_id` mới, tái hiện toàn bộ dữ liệu từ Drive với `0` nhân đôi). Xác minh `CONVERGENCE_100_PERCENT_EXACT=True` giữa SQLite hai kho (`Schema v1`, `integrity_check=ok`, `foreign_key_check` rỗng, `0` outbox chờ gửi) và đăng xuất sạch cả hai kho (`0` tệp secret còn lại trên đĩa; xác nhận thực tế lệnh đăng xuất thu hồi token trên `oauth2.googleapis.com/revoke`). Không ghi email, token hay URL phiên vào báo cáo.
- **Quyết định PO về Windows Authenticode:** PO chọn phương án **không mua chứng chỉ Authenticode** cho giai đoạn phát hành nội bộ/kho riêng tư; giữ nguyên công cụ ký và cổng `-RequireAuthenticode` trong `scripts/` sẵn sàng cho chu kỳ phân phối công khai nếu cần sau này.

## Đối chiếu lịch sử · 0.2.0 trước R1 · `9f21581`

Giữ `dist-portable/ASH-0.2.0-candidate/` để đối chiếu. [Hướng dẫn hiện tại](../guides/2026-12-14-ui-v2-0.2.0.md) áp dụng cho R1. Đã chạy lại cổng trên tệp gốc với `SLICE4_VERIFY_PASS=True`. Đã so lại mã băm sau đóng gói và kiểm chữ ký v2 của cả hai APK ở thư mục ứng viên. Chưa gắn tag, merge hoặc công bố. Windows chưa ký Authenticode.

| Tệp | Byte | SHA-256 |
| --- | ---: | --- |
| `ASH-0.2.0-android-arm64-v8a.apk` | 22.721.535 | `a4face3f21938fd0050b3ea27a68399e53db627a67250508aafe0d29702ee08c` |
| `ASH-0.2.0-android-x86_64.apk` | 24.668.417 | `c5e2cddf2a8c5095c774492668b10b73486260924fcb4bc1070480c62d584b73` |
| `ASH-0.2.0-windows-x64.zip` | 9.301.678 | `b33fa8e65a34dc89dca589bec91e306530580c3901a34913ee2efb490d23e44b` |
| `HUONG-DAN.md` | 3.327 | `1d65ebf758921792277bc344d355f7987315da2b6afe75c2ebb417c28da2da19` |

- ZIP Windows chỉ gồm EXE và PDFium đúng SHA-256 đã qua cổng, hướng dẫn và `Khoi-dong.cmd`. Không gửi marker chứa đường dẫn của máy dựng. Khi cài mới, trình khởi động chỉ tạo marker nếu chưa có, bằng UTF-8 không BOM trỏ đến thư mục giải nén. Khi nâng cấp giữ marker cũ. Đã kiểm CRC, giải nén vào thư mục riêng có dấu tiếng Việt trong `data/qa/`, mở và đóng thành công hai lần, không ghi lại marker lần hai. Kho mới có 0 câu, SQLite v1, `integrity_check=ok`.
- Đã gỡ đúng gói đo `.w4qa` trên Xiaomi theo xác nhận của PO sau khi đối chiếu SHA-256. Gói chính 0.2.0 (2000) giữ lần cài đầu, gói `.qa` cũ vẫn có mặt.
- Bộ cũ có danh mục tích hợp trống. Xem [hồ sơ R1](./2026-12-13-ui-v2-content-review.md) cho các thay đổi sau đó.

## Bộ phân phối 0.2.0 ký ngày 14/12/2026

**Hai APK đã ký và đạt `ANDROID_RELEASE_PASS=True`. Cả bộ đạt `SLICE4_VERIFY_PASS=True` khi chạy không có `-Qa`. Chưa phát hành.** Mã ứng dụng `9f21581`, script đóng gói `c9d90f5`. Dùng đúng thư mục `dist-portable/UI-v2-0.2.0-9f21581/` và kiểm tra `SHA256SUMS.txt` kèm theo. Thư mục này nằm ngoài Git.

| Tệp | Byte | SHA-256 |
| --- | ---: | --- |
| `android/app-arm64-release.apk` | 22.721.535 | `A4FACE3F21938FD0050B3EA27A68399E53DB627A67250508AAFE0D29702EE08C` |
| `android/app-x86_64-release.apk` | 24.668.417 | `C5E2CDDF2A8C5095C774492668B10B73486260924FCB4BC1070480C62D584B73` |
| `windows/ash-app.exe` | 12.630.016 | `808081645709C264BDEC1C1D47D0396676B981B0981236AFF8EB477ECBE5D4ED` |
| `windows/pdfium.dll` | 7.867.392 | `C77F05E64E9F096BF2F1259CB0223510463C895232E4AA4ECA210A4F5C972341` |
| `windows/ash-project-root.txt` | 30 | `B6EA9BCAF6A9E7F34390FF6D312DAC9AAE3ACC703033604FE11744F497BCF360` |

- Android dùng ID `app.anesthesiastudyhub.rs`, tên phiên bản `0.2.0` và mã `2000`. Kiểm tra lại bằng `apksigner verify --verbose --print-certs` cho thấy mỗi APK có một người ký, chữ ký v2 hợp lệ. SHA-256 chứng chỉ công khai `B9ED651069E5503631D86B312342AC3D6B773DDD9E21F6AF04E1EB90380C0903` khớp cả hai APK trước có mã `1000` và mốc Wave 0. Đã nâng cấp tại chỗ trên Xiaomi theo biên bản bên dưới.
- Lần đầu gặp liên kết từ `jniLibs/arm64-v8a/libash_app.so` về đầu ra Cargo. Script đã tạo bản sao riêng trước khi loại ký hiệu. SHA-256 bản gốc ARM64 không đổi. Đã đối chiếu thư viện trong mỗi APK với hai tệp đóng gói tương ứng, kiểm tra CRC, ABI, căn chỉnh ELF và ZIP 16 KiB, cờ manifest, quyền cấm, dấu hiệu bí mật và tên tài nguyên frontend.
- Windows Portable **chưa ký Authenticode**. Máy dựng không có chứng chỉ ký mã còn hiệu lực kèm khóa riêng trong hai kho Personal. Cổng dự án kiểm tra tệp EXE, PDFium, tài nguyên và kích thước, không xác thực chữ ký Windows. Marker UTF-8 không BOM trỏ về thư mục dự án trên máy dựng. Giữ EXE, DLL và marker cùng thư mục. Khi chuyển máy cần cấu hình lại đường dẫn gốc và kiểm tra lại mã băm marker.
- Rust 208 bài đạt, thêm 45 lượt release và bài Drive 650 MiB riêng. Clippy, TypeScript, Vitest 168/168, JUnit 9/9 đạt. Lần đầu Vitest phát hiện 41 bản sao ngoài 22 tệp nguồn. Tại `d140aa3` đã loại thư mục `target/` khỏi phạm vi tìm test. Đã đối chiếu đủ 22 tệp với Git và kiểm tra lại SHA-256 của cả 11 tệp giao diện trước và sau khi đổi cấu hình. Nội dung không đổi.
- Đã thử mở bản sao EXE có cùng SHA-256 với kho Windows riêng, mở lần thứ hai rồi đóng tiến trình. Không mở kho học thật. Bằng chứng cục bộ đã lọc nằm ở `target/sign-ui-v2-9f21581/` trong `android.log`, `windows.log` và `gate-final.log`. Hai APK cũ trong `previous-outputs/` từng có tài nguyên khác nhau nên không dùng chung làm bộ hoàn tác.
- Đã thử ARM64 và Drive thật trên kho hiện tại. Phạm vi và giới hạn được ghi bên dưới. Chưa merge, tạo tag, tải lên hay gửi bản cài. Danh mục y khoa tích hợp vẫn trống.

## Năm việc của bản 0.2.0

| Việc | Kết quả và phần chờ |
| --- | --- |
| 1. Sao lưu dưới một giây | Đã tối ưu nén và băm. 24/24 ZIP hợp lệ, 22/24 lượt dưới một giây, gồm 9/9 khi đo riêng. Hai ngoại lệ trong nhóm vừa khởi động lại giả lập. Đo riêng trên Xiaomi với thư viện của APK ký đạt 9/9, thêm 3 ZIP hợp lệ từ khởi động nguội. |
| 2. Nội dung tích hợp | Tại `9f21581` chưa có mẫu. Đã tích hợp 7/7 mục trong R1 tại `9b84ea3`, giữ danh sách mã băm, ngày duyệt và nguồn. |
| 3. Android ARM64 thật | Đã nâng cấp tại chỗ Xiaomi API 37, đối chiếu dữ liệu, thử ba chế độ, Telex, Back, PDF và SAF. Xem giới hạn bên dưới. |
| 4. Drive thật | Đạt thử dấu trang hai chiều. 0 chờ gửi ở hai đầu. 160 sự kiện trên Android chờ sách hoặc QBank. Tải lại sau gián đoạn với 5.000.000 byte và 650 MiB mới thử trên máy chủ giả lập. |
| 5. Phiên bản và ký phân phối | Đã đồng bộ 0.2.0, Android `versionCode=2000` thay cho 1000. Cổng kiểm tra từ chối EXE, APK 0.1.0 và chữ ký QA ở chế độ phân phối. Đã ký hai APK và đạt `SLICE4_VERIFY_PASS=True` ngày 14/12. Windows chưa có Authenticode. |

## Nghiệm thu trên Xiaomi và Google Drive ngày 14/12/2026

**Đã nâng cấp gói phân phối tại chỗ và thử dấu trang hai chiều trên kho hiện tại.** Theo phạm vi PO chọn, chỉ tạo một dấu có thể hoàn tác. Không tải thêm sách, nhập QBank, đăng xuất, ngắt mạng hay thay kho. Đo lặp sao lưu bằng thư viện ARM64 của gói phân phối trong ứng dụng đo riêng.

### Nâng cấp và dữ liệu

- Xiaomi M2012K11AG, ARM64, API 37, 1080 × 2400, 440 dpi. APK cũ có SHA-256 `38B923229ADE5106B38A56489BFE7F9447AB92B10DFDC94867A659462B3377B5`. Đã kiểm tra chứng chỉ, xuất ZIP không kèm PDF bằng SAF, xác minh trên bản sao rồi cài đè bằng `adb install -r`. Gói `app.anesthesiastudyhub.rs` đổi từ 0.1.0 (1000) lên 0.2.0 (2000). SHA-256 APK đang cài khớp nguyên tệp ARM64 trong bảng. Thời điểm cài đầu giữ nguyên 11/12/2026 20:24:01, giờ Việt Nam.
- Hai ZIP Android xuất qua Tải xuống trước nâng cấp và sau thử Drive có kích thước 25.862 và 29.592 byte. Đã kiểm SHA-256 và độ dài từng mục theo manifest, CRC, `integrity_check`, `foreign_key_check` và `user_version=1`. Bản sao SQLite Windows trước khi mở ứng dụng và ZIP Windows trước đồng bộ đều qua kiểm tra. ZIP thủ công Windows 50.127.085 byte mất 3.845,4 ms, đo bằng `backup_create_archive` trên kho thật. Cổng một giây dành cho tác vụ tự động.
- Đối chiếu trước và sau trên từng máy, giữ nguyên định danh và mã băm sách trong DB, tập dấu trang đang hoạt động, ID thẻ và toàn bộ dòng `question_revisions`. Windows có 6 sách, 6.741 câu, 1 thẻ. Android có 1 sách, 0 câu, 1 thẻ. Cả hai vẫn mở cùng sách ở trang 3/2.171. Không đưa bản sao cá nhân vào Git.
- Trên bản ký, kiểm tra Tối với Giấy ngà, Thuần tối và Sáng rồi trả về Thuần tối. Màu hai thanh hệ thống đổi theo nền và hai cờ `LIGHT_STATUS_BARS`, `LIGHT_NAVIGATION_BARS` bật ở nền sáng. 16 nút trên màn hình Chung ở từng chế độ có cạnh nhỏ nhất 132 px (48 dp). Gboard gõ Telex `soor` trong Tìm nhanh ra “Sổ”. Mở OSCE & Sổ tay từ Tìm nhanh, Back về Tổng quan. PDF phóng từ 100% lên 125% rồi trả về 100%. Đã kiểm tra nhãn qua UIAutomator. Chưa nghe TalkBack, thử VNI hoặc ngắt kết nối trên Xiaomi.

### Google Drive hai chiều

1. Windows Portable và Android dùng đúng hai tệp phân phối ở trên. Đồng bộ lần đầu trên kho hiện tại, Android đã báo 160 sự kiện tạm hoãn trước khi tạo dấu thử.
2. Dấu trang 3 có sẵn. Windows tạo đúng một dấu ở trang 4 đang trống, gửi 1 sự kiện và 0 media. Android áp dụng 1 sự kiện và hiện hai dấu, trong đó có đúng nhãn thử.
3. Trên Android, xóa riêng dấu có nhãn thử rồi gửi thay đổi. Windows nhận 3 sự kiện, còn đúng dấu cũ ở trang 3. Đồng bộ lại ở cả hai đầu. Kiểm tra bằng IPC và bản sao DB cho thấy mỗi máy còn 1 dấu hoạt động, 0 dấu thử hoạt động, 0 sự kiện chờ gửi. Có lịch sử tạo và xóa trong nhật ký đồng bộ.
4. Đối chiếu `sync_outbox` của máy gửi với `sync_applied_events` bên nhận theo ID. Windows đã nhận đủ từ Android. Android còn đúng 160 sự kiện từ Windows. 83 vị trí đọc, 10 cập nhật metadata và 2 vùng tô sáng thuộc 5 mã băm sách chưa có trên điện thoại. 62 lượt ôn và 3 phiên học tham chiếu QBank đang trống. Giữ nguyên các sự kiện để thử lại khi có dữ liệu nguồn. Kết quả này xác nhận đường đi hai chiều của dấu trang, chưa xác nhận hội tụ toàn bộ kho.

### Hiệu năng sao lưu ARM64

Không đổi ngày hệ thống hoặc di chuyển ZIP của kho cá nhân để ép tạo bản mới. Gói đo `app.anesthesiastudyhub.rs.w4qa` cho phép quan sát WebView, có SHA-256 `E7B3F8D6BDA887109A5DED3C3207F695F47E933B95A192247F1BE4EA7C717607`. Đã so khớp từng byte qua SHA-256 của `libash_app.so` với gói ký, cùng giá trị `22BFB7F4C507DB61C3A38ADE19D6D867A5FAC763278F35FC260642CF965B5065`. Chỉ dùng DB và 50 tệp media từ bộ đo QA, tổng 107.045.772 byte. Không chép PDF. Tất cả thao tác di chuyển ZIP để đo lặp đều nằm trong kho riêng này.

| Lần mở nguội tiến trình | Từ lệnh mở đến lúc ADB thấy ZIP (ms) | Từ tạo đến dọn thư mục tạm qua inotify (ms) | Ba lần IPC tạo ZIP mới sau khi mở (ms) |
| --- | ---: | ---: | --- |
| 1 | 2.492,7 | Chưa gắn bộ quan sát | 833,6 / 764,4 / 727,9 |
| 2 | 2.183,2 | 809 | 795,7 / 706,6 / 825,6 |
| 3 | 2.141,6 | 815 | 784,3 / 799 / 711,2 |

**9/9 lần IPC dưới một giây**, trung vị 784,3 ms. Tính từ khi gọi `backup_run_daily_auto_check` đến khi nhận `created=true`, có đối chiếu số byte và mã băm trả về. Cột ADB bao gồm khởi động ứng dụng và thời gian quan sát. Khoảng inotify chỉ phản ánh vòng đời thư mục tạm. Cả hai không được tính vào 9 lần IPC.

**12/12 ZIP hợp lệ**, gồm 3 bản tự tạo lúc mở nguội. Mỗi ZIP dài 36.111.275–36.111.276 byte. Đã xác minh manifest, SHA-256 từng mục, DB v1, toàn vẹn, khóa ngoại, 6.741 câu và revision, 50 media, tham chiếu ảnh, lịch sử OSCE và nháp. Không có PDF, cache tìm kiếm hay tệp phụ SQLite. Nhật ký đo tại `target/device-v020-1214/real-9356.jsonl`, bản sao kiểm tra tại `data/qa/device-v020-1214/` ngoài Git.

### Giới hạn trước phân phối

- Đã kiểm tra gói ký trên máy thật và hiệu năng thư viện phát hành trên kho đo riêng. Chưa đo IPC tạo mới trực tiếp trong gói ký trên kho cá nhân. Không tính lần đã có bản sao cùng ngày UTC.
- Các ca cần tài khoản thử riêng gồm hủy rồi đăng nhập lại, đồng bộ thẻ và trạm OSCE, ngắt mạng khi chuyển PDF lớn và đối chiếu sau khôi phục. Không thay thế bằng kết quả thử dấu trang. Các ca máy chủ giả lập vẫn có giá trị riêng.
- Phạm vi kiểm tra trên Xiaomi lúc này là bộ cũ **0 mẫu**. Bản R1 được kiểm tra riêng như ghi ở đầu báo cáo.

## Kết quả lịch sử trên bộ QA

### Bộ QA 0.2.0 tại `target/ui-v2-qa-9f21581/`

**`ANDROID_QA_PASS=True` và `SLICE4_QA_PASS=True`. Bộ QA này tách riêng khỏi bộ phân phối ngày 14/12.** Hai APK biến thể release ký debug, application ID `app.anesthesiastudyhub.rs.w4qa`. Windows Portable dùng marker riêng trong bộ thử, trỏ đến `data/qa/ui-v2-9f21581/`. Thư mục QA nằm ngoài Git. Giữ nguyên các gói Wave 0. Không merge, gắn tag hoặc phân phối bản thử.

| Tệp | Byte | SHA-256 |
| --- | ---: | --- |
| `windows/ash-app.exe` | 12.859.904 | `79323091ADD436783B699562E1753500CDB17D3BC0BE6FD97C02CB44619B7A04` |
| `windows/pdfium.dll` | 7.867.392 | `C77F05E64E9F096BF2F1259CB0223510463C895232E4AA4ECA210A4F5C972341` |
| `ui-v2-arm64-qa.apk` | 23.277.171 | `D8F195AA4B8E62CD1D4701A03A25681A874EF9066A0FADB9C31671989A6CDE29` |
| `ui-v2-x86_64-qa.apk` | 25.256.821 | `6FD9182E1CE8FBA030C5174CE78D2F17F4A0F4914E818E26C1A8C4DC69F05025` |

- Đã đối chiếu `SHA256SUMS.txt`. Cổng kiểm tra cả EXE, PDFium, hai APK, chứng chỉ theo chế độ, phiên bản, ABI, ELF và ZIP 16 KiB, cờ manifest và quyền cấm. Cả ba nhúng `index-CLsAUpHK.js` và `index-Bi8or0DP.css`. Ngoại tuyến đạt 11 tệp, 8 WOFF2. Vite cảnh báo JS 692,34 kB sau minify.
- Rust workspace 208 bài đạt, thêm 45 lượt release và bài Drive 650 MiB. Clippy, TypeScript, Vitest 168/168 trong 22 tệp và JUnit 9/9 đạt. Xem `target/w4-qa/gate-v020-final.log` và `android-v020.log`. Đã thử âm với EXE, APK cũ và chữ ký debug. Kiểm tra Windows PowerShell 5.1 đọc đúng phiên bản 0.2.0 và mã 2000.
- Cài nâng cấp tại chỗ APK x86_64 trong bảng lên giả lập API 35. SHA-256 gói đã cài khớp, thời điểm cài lần đầu không đổi, UIAutomator thấy Tổng quan, OSCE và QBank. ARM64 chỉ kiểm tra tĩnh. Không tác động máy thật.
- Đo Exam và PDF bằng EXE `528906b` với kho `data/qa/w4-isolated/` và APK cho phép quan sát WebView, dùng thư viện Rust release từ cùng lần dựng, SHA-256 `5BED3D68BCEBA24D613D9AA44FDD7B2DBBD3D9D3875CB75E940675274F96F32B`. Mỗi bên có 4 trạm và 2 mục cá nhân, 0 mẫu tích hợp, 0 lỗi gói. Exam nháp và chính thức đều chặn 20 lệnh học liệu và 5 lệnh tìm PDF. Cử chỉ hai ngón mô phỏng cho 100% → 195,8% → 100%, một ngón vẫn cuộn được. Một lần lấy mẫu sớm chưa thấy ảnh xem trước Android. Thử lại chờ ảnh và vùng tô sẵn sàng, cả hai nền tảng hiện ảnh rộng 960 px và mở được vùng khớp.

### Mở lại Windows Portable

Tại `528906b`, khi chạy từ PowerShell với `-WindowStyle Hidden`, gọi EXE lần hai có thể ẩn cửa sổ Tauri đang hiện. Lúc này `CloseMainWindow()` chọn nhầm cửa sổ sự kiện Tao. Đã tái hiện khi bật và tắt công cụ gỡ lỗi. Chỉ dừng các tiến trình thử trên kho riêng. Không suy rộng sang mọi cách khởi chạy Windows.

Mốc `9f21581` giữ nguyên cửa sổ đang hiện, nhận diện theo tiêu đề và lớp cửa sổ Tauri, khôi phục nếu bị ẩn hoặc thu nhỏ. Bốn lượt mở lại từ trạng thái hiện, thu nhỏ, ẩn và hiện giữ đúng cùng cửa sổ, chuyển được Tổng quan → Cài đặt → Tổng quan, cuối cùng đóng hẳn tiến trình. Trên bộ Portable với kho mới đã thử thêm mở lần hai, phiên thứ hai thoát mã 0, phiên đầu tương tác và đóng bình thường. Chỉ tệp Rust dành cho Windows thay đổi so với `528906b`. Hai APK và mã băm giữ nguyên. Không sử dụng bộ Portable cũ trong `target/ui-v2-qa-528906b/`.

### Kết quả sao lưu và tìm kiếm trên 0.2.0

Mỗi lượt tính từ khi gọi IPC đến khi có `created=true`. Trước mỗi lần gọi, chuyển ZIP hiện có sang thư mục riêng của kho QA. Khi đo lại độc lập, đóng Windows QA trước khi thử Android và tắt hẳn giả lập trước khi thử Windows. Không loại lần đầu hoặc lượt chậm.

| Điều kiện | Windows (ms) | Android giả lập (ms) |
| --- | --- | --- |
| Vừa khởi động lại toàn bộ giả lập, đo Android rồi đến Windows trên cùng máy chủ | **1.067,1** / 660 / 644,6 | **1.496,3** / 976 / 600,1 |
| Khởi động nguội riêng tiến trình Android ba lần | — | 767 / 554,7 / 575,5 |
| Hai nền tảng tạo ZIP đồng thời | 808,3 / 823,8 / 810,1 | 619,4 / 593,1 / 646,4 |
| Chỉ chạy ứng dụng của nền tảng đang đo | 677,7 / 729,8 / 724,6 | 599,4 / 613,3 / 636,9 |

**22/24 lượt dưới một giây.** Bảng ghi 21 lượt tại `528906b`. Sau sửa cửa sổ, EXE `9f21581` được đo riêng thêm 3 lượt, lần lượt 623 / 586,8 / 679,9 ms. Cả chín lượt đo riêng đều đạt. Hai ngoại lệ cùng xuất hiện trong nhóm vừa khởi động lại hệ điều hành giả lập. Chưa đủ dữ liệu để khẳng định nguyên nhân hoặc bảo đảm dưới một giây khi máy bận. Số đo ARM64 thật nằm trong biên bản ngày 14/12 ở trên.

**24/24 ZIP hợp lệ.** Đã đọc lại từng ZIP, đối chiếu độ dài và SHA-256 toàn tệp với kết quả IPC, xác minh đúng 51 mục theo manifest, kiểm tra SHA-256 từng mục, ảnh, thẻ OSCE, lịch sử và nháp. Không có cache PDF hay tệp phụ SQLite. Mọi DB đều qua `integrity_check`, `foreign_key_check` và `user_version=1`. ZIP khoảng 36,11 MB, tăng gần 1,19 MB so với lần trước. Nhật ký ngoài Git trong `target/w4-qa/` gồm `v020-{9337,9338}.jsonl`, `v020-all-win2.log`, `v020-all-android.log` và `p2-profile.log`.

Kho 6 sách có 13.078 trang, 5 trang không chữ và 0 lỗi. Với 8 truy vấn, mỗi truy vấn bỏ 5 lần làm nóng rồi đo 30 lần, p95 cao nhất của Rust là 6,667 ms trên Windows và 6,922 ms trên giả lập. Qua IPC tương ứng 9 và 22,6 ms. Đo lại trên EXE `9f21581`, p95 cao nhất là 7,513 ms trên Rust và 10,6 ms qua IPC. Cổng 15 ms áp dụng cho Rust.

### Quy trình đầy đủ nếu có tài khoản và kho thử riêng

1. Trên thiết bị ARM64 đã mở khóa, lưu và kiểm tra bản sao trước nâng cấp. Ghi SHA-256 gói, phiên bản, chứng chỉ và thời điểm cài đầu tiên trước và sau khi nâng cấp tại chỗ. Kiểm tra dữ liệu cũ, không gỡ ứng dụng hoặc xóa kho.
2. Mở ngoại tuyến, thử ba chế độ nền, cả hai thanh hệ thống, vùng chạm ≥ 48 dp, Telex/VNI, TalkBack, Học liệu, điều hướng Back, chọn tệp SAF và thu phóng PDF. Đo từ khi gọi sao lưu đến khi nhận kết quả, gồm lần đầu và khởi động nguội. Chỉ tính lượt tạo mới. Giữ toàn bộ số đo và xác minh ZIP trên bản sao.
3. Dùng tài khoản và kho thử riêng. Hủy một lần đăng nhập Windows rồi đăng nhập lại. Đồng bộ hai chiều một thẻ và một trạm cá nhân, kiểm tra lịch ôn và thử lặp để phát hiện nhân đôi. Ngắt mạng khi tải PDF thử lớn, kết nối lại trong phiên và đối chiếu SHA-256 ở máy nhận. Không ghi token hoặc URL phiên vào biên bản.
4. Ghi kết quả theo mã băm từng tệp. Nếu còn lỗi hoặc thiếu bằng chứng, chưa phân phối. Xem trình tự hoàn tác cuối tài liệu.

### Đo trước khi chốt bộ thử

Với bản đo tạm từ `0a43e41`, lượt đầu trên Android mất 1.038,4 ms qua IPC, trong đó tạo bản sao SQLite mất 339,9 ms. Năm lượt sau mất 110,6–142,8 ms riêng ở bước sao chép. Nén và tính SHA-256 trong cả sáu lượt mất 625,1–688,9 ms. Đồng bộ tệp tạm và kiểm tra hai DB chạy song song với nén nên không cộng các thời gian thành phần. Chưa kết luận nguyên nhân phần cứng.

Bản chỉ tách băm và nén vẫn ghi nhận 1.087,6 / 775,6 / 753,4 ms và 994,4 / 765,2 / 859,5 ms khi khởi động nguội. Sau khi dùng `zlib-rs` cho DEFLATE, sáu lượt thử lần lượt là 730,2 / 657,2 / 589,7 và 543,6 / 537,9 / 557,4 ms. Các số này thuộc bản thử trung gian. Đã gỡ mã đo từng bước khỏi bản dựng cuối.

Bản sao tự động từ 1 MiB trở lên truyền các khối 256 KiB qua hàng đợi có sức chứa một khối. SHA-256 và DEFLATE dùng chính các byte của cùng lần đọc. Giữ định dạng `ASH_BACKUP_V1`, kiểm tra hai DB, khóa ngoại, `sync_all` và SHA-256 toàn ZIP. Thử đọc thiếu, lỗi đọc, lỗi ghi và khôi phục dữ liệu ngẫu nhiên 1.500.017 byte. Không thay đổi SQLite Schema v1, dữ liệu cá nhân hoặc chính sách lưu bảy bản.

## Đợt QA trước · 0.1.0 tại `0a43e41`

Các số đo và mã băm dưới đây lưu để đối chiếu. Không dùng bộ 0.1.0 cho 0.2.0.

### Đã hoàn tất trên kho QA

- [x] Đo lại ZIP Android khi tải đồng thời, kiểm tra dữ liệu trong ZIP. Theo dõi lượt 1.318,7 ms ở Chặng 4.
- [x] Thử sửa thẻ trên bản sao bằng mã cũ và kiểm tra khi mở lại. Thử lỗi giữa các giai đoạn reset Drive.
- [x] Chia upload PDF theo Content-Range, tiếp tục khi đứt mạng và hiển thị tiến trình.
- [x] Hủy chờ đăng nhập Windows và giải phóng listener.
- [x] Chụm hai ngón trong trình đọc PDF Android, kiểm tra phím tắt và bộ gõ.
- [x] Hướng dẫn chọn tệp cục bộ khi SAF từ chối nguồn.
- [x] Tự động hóa build Android, kiểm tra ABI, chữ ký, tài nguyên ngoại tuyến và dữ liệu nhạy cảm.
- [x] Kiểm thử tích hợp, đóng gói bản thử riêng, lưu bằng chứng và danh sách giới hạn.

### Bộ thử 0.1.0 tại `target/ui-v2-qa-0a43e41/`

Hai APK dùng biến thể Gradle release, ký debug và có application ID riêng `app.anesthesiastudyhub.rs.w4qa`. Windows dùng marker UTF-8 không BOM trỏ tới `data/qa/ui-v2-0a43e41/`. Giữ nguyên đường dẫn marker khi thử trên máy này. Thư mục bộ thử cục bộ nằm ngoài Git, có thể mất khi dọn `target/`. Không chứa kho học, khóa ký hoặc tài khoản người dùng.

| Tệp | Byte | SHA-256 |
| --- | ---: | --- |
| `windows/ash-app.exe` | 12.717.056 | `ECEAA403925231D898479590E0918FB2C5F39D8DAFD52A90A2CD237319BF2C7D` |
| `windows/pdfium.dll` | 7.867.392 | `C77F05E64E9F096BF2F1259CB0223510463C895232E4AA4ECA210A4F5C972341` |
| `ui-v2-arm64-qa.apk` | 23.064.179 | `84ED64A05DD46E95E039698F88592969826B7252A915F1A7BA7728C448144D4A` |
| `ui-v2-x86_64-qa.apk` | 25.092.981 | `4D6B5108F85EFE25A077E52E3121CB6201C98C3C2DC5FF381D9E978C9FF52BB5` |

- `build-android-release.ps1 -Qa` và `verify-slice4-release.ps1 -Qa` đạt `ANDROID_QA_PASS=True` và `SLICE4_QA_PASS=True` trên bản sao sạch. Chưa chạy cổng ký phân phối. Chế độ phân phối từ chối chứng chỉ debug trong phép thử âm. Hai APK qua kiểm tra chữ ký v2, ZIP và ELF 16 KiB, quyền, cờ manifest, tên phiên bản, quét dấu hiệu bí mật trong thư viện. Phép quét tĩnh chỉ nhận diện mẫu đã biết.
- EXE và hai APK nhúng `index-CLsAUpHK.js` và `index-Bi8or0DP.css`. Vite tạo 11 tệp, gồm 8 WOFF2, kiểm tra ngoại tuyến đạt. Đã giới hạn Tailwind vào mã giao diện sau khi phát hiện đầu ra Gradle làm đổi CSS. Đã loại ký hiệu thừa trên bản sao thư viện Android sau khi lần đầu ARM64 đạt 33.746.547 byte. Giữ nguyên trần 24 MiB.
- Rust workspace 203 đạt. Chạy thêm 44 lượt test release của các nhóm chọn lọc. Bài thử 650 MiB chạy riêng và đạt. Clippy `-D warnings`, TypeScript và Android Bridge JUnit 9/9 đạt. Vitest 168/168 trong 22 tệp. Khi chạy chung với trình tối ưu Android, một lượt thử phân trang thẻ vượt 5 giây. Cổng cuối đạt với timeout giữ nguyên. Nhật ký cục bộ trong `target/w4-qa/` gồm `gate-locked.log`, `android-locked.log`, `large-pdf.log` và `install-locked.log`.
- Mở được Tổng quan và Cài đặt trên bộ Windows tách riêng. Lần chạy thứ hai thoát mã 0 và cửa sổ đầu vẫn tương tác được. Chưa tái hiện trường hợp tiến trình không có cửa sổ. Cài tại chỗ APK x86_64 trong bảng lên giả lập API 35, đối chiếu đúng SHA-256, khởi động nguội và xác nhận có Tổng quan, OSCE và QBank bằng UIAutomator. ARM64 chỉ kiểm tra tĩnh.
- Thử thao tác sâu trên Windows cùng EXE với kho `data/qa/w4-isolated/` và giả lập x86_64 với bản debug cho phép đo WebView, SHA-256 `E553C33F52A5BC77C52D5E5FFAD0B65A0725844B745760472ED70E5299E963B8`. Cả hai loại Exam ở mỗi nền tảng chặn đủ 20 lệnh học liệu và 5 lệnh tìm PDF. Android từ 100% lên 195,8% rồi về 100%, tọa độ cuộn trở lại như cũ, không tràn trang, một ngón cuộn được. Windows không thu phóng khi đang nhập, lặp phím, IME hay mã 229. Ngoài trường nhập, Ctrl+ tăng lên 115%.

### Hiệu năng và độ toàn vẹn

Kho QA có 6 PDF, 13.078 trang đã lập chỉ mục, 5 trang không chữ, 0 lỗi. Trong 8 truy vấn, p95 cao nhất trên Rust và qua IPC lần lượt là 6,418 và 8,4 ms trên Windows, 5,203 và 17,3 ms trên giả lập. Mỗi truy vấn bỏ 5 lượt làm nóng rồi đo 30 lượt. Thời gian ZIP dưới đây tính cả IPC, không cộng thời gian khởi động ứng dụng. Mọi lượt đều trả `created=true`.

| Điều kiện | Windows (ms) | Android giả lập (ms) |
| --- | --- | --- |
| Đo riêng khi đã lập chỉ mục | 933,7 / 794,7 / 782 | **1.296** / 765 / 769,7 |
| Sau khi khởi động nguội tiến trình Android | — | **1.062,4** / 876,3 / 859,8 |
| Hai nền tảng tạo ZIP đồng thời | 924,2 / 905,5 / 951,9 | 863,4 / 891,2 / 957,5 |
| Khởi động giả lập khi đang biên dịch, đo trên bản Windows trước khi cố định CSS | **1.425,4** / 967,5 / 997,9 | — |

**Tại `0a43e41` chưa ổn định dưới 1 giây.** Đã tái hiện hai lần vượt ngưỡng trên Android sau lượt 1.318,7 ms ở Chặng 4. Cả hai đều là lần đầu trong nhóm đo. Ba cặp chạy đồng thời đều đạt. Chưa đủ dữ liệu để kết luận nguyên nhân. Giữ nguyên xác minh SQLite, đồng bộ tệp và kiểm tra SHA-256. Hai ZIP cuối đều đủ 51 tệp theo manifest, khớp kích thước và SHA-256, đủ blob ảnh, thẻ liên kết OSCE và nháp, không có cache PDF. DB đạt `integrity_check`, `foreign_key_check` và `user_version=1`. Xem `bench-rc-*.log`, `zip-rc-*.log`, `rc-shared-*.log` và `rc1-avd-start.log` trong thư mục QA.

### Drive, đăng nhập và phục hồi

- Gửi từng khối 4 MiB, lấy vị trí tiếp theo từ phản hồi của máy chủ theo [hướng dẫn tải tệp của Google Drive](https://developers.google.com/workspace/drive/api/guides/manage-uploads). Khi mất phản hồi hoặc lỗi 5xx, gửi yêu cầu kiểm tra trạng thái. Dừng sau năm lần không tiến triển. Không ghi URL phiên ra đĩa. Đóng ứng dụng, hết phiên hoặc hết lượt thử thì phải bắt đầu lại.
- Mock Drive ngắt sau khi ghi 256 KiB đầu tiên. Đã thử tệp tổng hợp 5.000.000 byte và 650 MiB, đối chiếu từng byte trên máy chủ với bản gốc. Kiểm tra tiến trình tăng tới 100%, loại phản hồi sai, kiểm tra trước khi ghi kết quả nếu kho đã đổi. Bài thử lớn chạy riêng bằng `cargo test --release -p ash-sync --test google_drive_mock_tests drive_resumes -- --include-ignored --test-threads=1`. Không gửi sách ra mạng.
- Khi tải lại từ Drive, gây lỗi SQLite lúc xóa hàng đợi, đổi định danh, ghi sự kiện và cập nhật mốc đồng bộ cuối. Cả bốn lần giữ lại thẻ cục bộ, hàng đợi và định danh cũ. Gỡ lỗi giả lập rồi thử lại thành công. Chưa mô phỏng mất điện giữa thao tác thay kho.
- Kiểm tra Windows từ chối lệnh hủy của phiên cũ, hủy lặp và lệnh đến sau khi bắt đầu đổi mã. Vitest kiểm tra nút hủy khi bảng đang bận và thu hồi thanh tiến trình sau lỗi tải lên. Cần đối chiếu với trình duyệt thật và tài khoản thử trước phân phối.

### Tương thích và thao tác

- Mã `4591957` khôi phục ZIP Android Chặng 4, sửa thẻ Basic liên kết OSCE rồi tạo ZIP mới. UI v2 khôi phục được nội dung sửa, trạm, lịch sử và liên kết.
- Dùng giao diện Windows dựng từ `f841e41` trên bản sao riêng, sửa mặt trước một thẻ OSCE và một thẻ ảnh. Sáu trường `source_ref_json` giữ nguyên giá trị và SQLite đạt `quick_check`. Mở lại bằng UI v2, nhãn OSCE đã đổi vẫn mở đúng trạm. Thẻ ảnh mở được trình sửa nhóm hai vùng, câu hỏi hiển thị theo vùng do UI v2 tạo. Chưa kiểm thử sửa vùng, xóa hoặc đồng bộ chéo bản cũ. Tránh dùng xen kẽ để chỉnh nhóm ảnh.
- SAF giữ ba nguồn hệ thống được phép. Khi mở nhầm nguồn, thông báo SAF cho PDF đơn, nhiều PDF và ZIP hướng dẫn tải về **Bộ nhớ trong → Tải xuống**. Ngày 14/12 đã thử xuất ZIP qua trình chọn tệp trên Xiaomi. Chưa thử chọn nhầm nguồn trên máy thật.

### Hồ sơ kiểm duyệt nội dung

Xem [hồ sơ R1 và các mã băm](./2026-12-13-ui-v2-content-review.md). Ngày 14/12, PO bỏ hai trường tên người duyệt và bằng chứng quyền sử dụng. Giữ thông tin nguồn đã ghi theo từng mục.

## Trình tự phân phối và hoàn tác

1. Kiểm tra mốc ứng viên 0.2.0 đã chốt. Đối chiếu `package.json`, Cargo, Tauri và phiên bản Android. Tạo ZIP sao lưu, xác minh trên bản sao riêng trước nâng cấp. Không ghi đè kho thật để thử tương thích.
2. Dựng Windows Portable và hai APK bằng [script Android](../../scripts/build-android-release.ps1) trong môi trường phát hành. Chạy [cổng hai nền tảng](../../scripts/verify-slice4-release.ps1) với đường dẫn EXE Portable, PDFium và hai APK vừa dựng. Kiểm tra chữ ký, kích thước, quyền, JS/CSS và SHA-256 đúng bộ tệp.
3. Cài nâng cấp tại chỗ trên Android ARM64 được mở khóa. Không xóa dữ liệu. Kiểm tra ngoại tuyến, bàn phím, giao diện, Drive hai chiều, gián đoạn mạng, khôi phục và tệp lớn. Chỉ phân phối sau khi các điều kiện đã được chốt.
4. Nếu lỗi, ngừng phân phối và giữ nguyên bản sao dữ liệu sau nâng cấp. Dùng bộ ba Wave 0 đã lưu và xác thực theo [mã băm lịch sử](../HANDOFF.md#mốc-đối-chiếu-lịch-sử-tại-thời-điểm-nghiệm-thu-wave-0). Trên Android cần dùng đường nâng cấp hợp lệ với cùng chứng chỉ. Không gỡ ứng dụng để hạ phiên bản. Khôi phục ZIP trước nâng cấp trên kho riêng và đối chiếu phần học mới trước khi quyết định thay kho.
