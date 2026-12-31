# Sổ tay Vận hành & Quy trình Kỹ thuật (`RUNBOOK.md`)

Tài liệu hướng dẫn build, kiểm thử, đóng gói, phát hành, quản lý QA artifacts và các bẫy kỹ thuật đã xác minh trên **Windows PowerShell 5.1** và **Android**.

---

## 1. Cấu hình Cục bộ, Chứng chỉ Công khai & Thiết bị Kiểm thử `[Đã xác minh]`

### 1.1 Tệp cấu hình cục bộ (đã loại trừ bởi `.gitignore`)
> **Zero-Secret Exposure:** Tuyệt đối **không** đọc, in ra terminal/log hay commit nội dung các tệp bí mật dưới đây.

- **`.env.local`** *(tùy chọn cho Desktop Google OAuth; tham khảo biến mẫu tại [`.env.example`](../.env.example))* **:** Chứa `ASH_GOOGLE_DESKTOP_CLIENT_ID`, `ASH_GOOGLE_DESKTOP_CLIENT_SECRET`, `ASH_GOOGLE_DRIVE_FOLDER_NAME`. Khi vắng `.env.local`, ứng dụng vẫn biên dịch bình thường với Layer 1 Local ZIP và tắt nút OAuth Drive; khi build Android, [`src-tauri/build.rs`](../src-tauri/build.rs#L46-L56) luôn ép rỗng `ASH_GOOGLE_DESKTOP_CLIENT_SECRET`.
- **`src-tauri/gen/android/keystore.properties` & `release-upload.jks`:** Cấu hình ký phát hành APK Android đọc tùy chọn trong [`build.gradle.kts`](../src-tauri/gen/android/app/build.gradle.kts#L15-L30) *(fallback về debug keystore nếu thiếu để không gãy CI/build sạch)*. Hướng dẫn thiết lập OAuth & Keystore chi tiết xem tại [google-drive-oauth-setup.md](./guides/google-drive-oauth-setup.md).
- **Vân tay công khai chứng chỉ phát hành Android (`anesthesia-release`, `RSA 4096`, đối chiếu trong [`assert-android-packages.ps1`](../scripts/assert-android-packages.ps1#L6)):**
  - `SHA-1`: `B2:9C:7E:34:E1:98:FE:58:5F:FD:20:80:D6:A8:04:6A:E6:2C:6D:06`
  - `SHA-256`: `B9:ED:65:10:69:E5:50:36:31:D8:6B:31:23:42:AC:3D:6B:77:3D:DD:9E:21:F6:AF:04:E1:EB:90:38:0C:09:03`

### 1.2 Kho dữ liệu & Thiết bị kiểm thử thực tế
- **Kho học liệu cục bộ (`data/`):** CSDL thật nằm tại `data/db/anesthesia.sqlite` cùng `6` giáo trình PDF chuẩn tại `data/library/books/`. Tuyệt đối không xóa hoặc ghi đè bằng kho QA thử nghiệm.
- **Thiết bị Android thật dùng đối chiếu:** `Xiaomi M2012K11AG` (`fc1221ce`), ABI `arm64-v8a`, Android `17` (`SDK 37`), độ phân giải `1080×2400`, `440 dpi` (`48 dp = 132 px`).

---

## 2. Lệnh Kiểm thử & Build Chuẩn (Windows PowerShell 5.1)

> **Lưu ý cú pháp PowerShell 5.1:** Dùng dấu `;` và kiểm tra `$LASTEXITCODE`, **không** dùng `&&` hoặc `||`.

### 2.1 Chuẩn bị Toolchain & Thư viện PDFium
```powershell
# Nạp JAVA_HOME, ANDROID_HOME, NDK_HOME=28.2.13676358 (bắt buộc trước mọi tác vụ Android)
. .\scripts\dev-env.ps1

# Tải và đối chiếu SHA-256 PDFium (chromium/8193) cho win-x64, android-arm64, android-x64
.\scripts\fetch-pdfium.ps1
```

### 2.2 Bộ kiểm thử & kiểm tĩnh phát triển
```powershell
# Rust workspace tests & clippy nghiêm ngặt
cargo test --workspace --locked
cargo clippy --workspace --locked --all-targets -- -D warnings

# TypeScript & Frontend Vitest
npx tsc --noEmit
npm test -- --run

# Android Bridge Kotlin unit tests
Push-Location src-tauri\gen\android; .\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon; Pop-Location

# Quét bí mật lịch sử Git
gitleaks git --redact --no-banner
```

> [!IMPORTANT]
> **Nguyên nhân gốc lỗi `Vitest v5.1.2` trên Windows (`Phase 4A`):** Biến `CI=1` / `CI=true` **không** phải nguyên nhân lỗi. Khi `Vitest v5.1.2` chạy trên Windows từ `cwd` mang chữ ổ đĩa thường (`d:\...`), Node.js nạp trước chunk của Vitest dưới `file:///d:/...`, trong khi nhánh `relativeRoot` của Vite module runner ghép `root` chuẩn hóa chữ hoa (`D:/...`) để externalize `/node_modules/vitest/dist/index.js` thành `file:///D:/...`. Vì bộ nhớ đệm ESM của Node.js phân biệt hoa/thường URL, Vitest bị nạp hai lần khiến state runner bị `undefined` (`Vitest failed to find the runner` / `Cannot read properties of undefined (reading 'config')`). Script `npm test` hiện chạy qua [`scripts/run-vitest.mjs`](../scripts/run-vitest.mjs) để chuẩn hóa chữ hoa/thường `cwd` và đường dẫn entrypoint trên Windows mà **giữ nguyên hoàn toàn biến môi trường `CI`**. Nếu gọi trực tiếp `npx vitest` (bỏ qua `npm test`), cần chạy từ `cwd` có chữ ổ đĩa in hoa chuẩn của hệ điều hành (`D:\...`).

### 2.2.1 Baseline giao diện QA (#117)

Chuẩn bị hồ sơ riêng và cài phụ thuộc theo [hướng dẫn QA](../scripts/qa/README.md). Chạy từ gốc worktree bằng PowerShell 5.1. Dùng thư mục EXE QA có CDP do `build-qa-exe.ps1` tạo. Nếu đã có bản được kiểm chứng, bỏ qua bước build.

```powershell
. .\scripts\dev-env.ps1
$env:Path = "$env:ANDROID_HOME\emulator;$env:Path"
$audit = 'D:\Dev\ash-local-archives\ui-audit-20261217'
$exe = "$audit\qa-builds\2ead82c-cdp"
$avd = @{ Targets='avd'; AppId='app.anesthesiastudyhub.rs.w4qa'; Seed=$true; Apk="$audit\qa-apks\2ead82c-w4qa-x86_64.apk" }
if (!(Test-Path -LiteralPath "$exe\build.json")) { .\scripts\qa\build-qa-exe.ps1 -Ref 2ead82c }
.\scripts\qa\run-qa.ps1 -Cases V2,V5 -Targets win -QaExe $exe
if ($LASTEXITCODE -gt 1) { throw 'Lỗi QA Windows' }
.\scripts\qa\run-qa.ps1 @avd -Cases V9 -ValidTarget 20 -V9Ops theme,highlight,fsrs
if ($LASTEXITCODE -gt 1) { throw 'Baseline QA gặp lỗi hoặc phát hiện mất dữ liệu' }
```

Bản W2 `2ead82c` dùng EXE CDP và APK QA tương ứng. Chạy riêng từng đích. AVD `-read-only` cần nạp lại seed mỗi lượt. `V9`, `V10`, `V11`, `SYSBAR`, `RM08`, `H-002`, `IME` và `Axe` thiếu `-Seed` sẽ dừng trước khi mở AVD. Chạy `@avd -Cases V5,V10` để kiểm chuyển ca. Harness kiểm tra đích và dừng riêng tiến trình `.w4qa` còn chạy giữa hai ca. Mã 1 báo còn ca `NOT_TESTED` hoặc Axe phát hiện vi phạm A. Đọc `summary.md` và JSON kể cả khi mã thoát là 0.

**Ảnh nền Matrix (#173).** [Hướng dẫn chụp, so và đóng băng](../scripts/qa/README.md#ảnh-nền-matrix-và-δe2000-173). Chạy `node scripts/qa/baseline.mjs verify --dir "$audit\baselines\7bc9f36-r2"` để kiểm ngoại tuyến. Dùng `$out = & .\scripts\qa\run-stability.ps1 -Ref 7bc9f36` cho hai lượt Windows và hai lượt AVD, không dùng NP05J. Kiểm mã thoát rồi chạy `& .\scripts\qa\compare-stability.ps1 -Base "$audit\baselines\7bc9f36-r2" -Runs $out -Out $out` để so đủ bốn lượt với mốc và in mã từng lượt. Dừng nếu `$LASTEXITCODE -ne 0`. Kiểm 36 ảnh mỗi báo cáo, từng ảnh ≤ 0,1% pixel có ΔE ≥ 2 sau khi hợp vùng che. `MASK_CHANGED` làm trượt ảnh khi không ghép được mask cùng loại trong dung sai (IoU ≥ 0,9 và mỗi cạnh lệch ≤ 4 px). Ở màn Giải thích trên AVD phoneL cùng seed, WebView và theme, `FSRS_LINE_WRAP` báo lịch ôn đổi một dòng (44 px), dải nút dịch theo, giữ nguyên kích thước và đáy trạng thái. `same-build` (cùng ref và APK) không giới hạn vị trí pixel lệch. `cross-commit` (khác ref hoặc APK) cần mask đo trực tiếp, `ratio ≤ max-ratio` và mọi pixel ΔE ≥ 2 ngoài hợp mask nằm trong 17 cột phải, phía trên cả hai dock. Rà PNG gốc và đối chứng bằng `--no-masks` khi có cảnh báo. Che kín ảnh trả `NO_UNMASKED_PIXELS` (mã 3). Rà `MASK_LARGE` (che > 10%) và `SCROLL_UNSTABLE` (cuộn, focus hoặc bố cục Palette chưa ổn định, xem `paletteLayout` trong manifest Windows). **RM-15 phải soát bằng mắt thanh chấm FSRS và Palette/IME trên PNG gốc vì hai vùng này bị che.** Kiểm SystemUI 12:00 và các cờ khôi phục AVD. Sau khi rà theo mục 4, dùng `node scripts/qa/baseline.mjs freeze` với bốn lượt, hai báo cáo và đích mới theo hướng dẫn trên. Ghi SHA-256 của manifest và báo cáo vào PR. Giữ nguyên mốc cũ.

**Axe (#172).** [Hướng dẫn Axe và giới hạn](../scripts/qa/README.md#axe--windows-webview2-và-avd-172). Cài `axe-core@4.14.1` bằng `npm ci --prefix scripts/qa --include=dev`. Đóng `ash-app.exe` và để trống CDP 9333. Chạy từng lượt riêng. AVD `ash_audit_v030` API 35 cần cổng 5560 và 5561 trống, APK QA x86_64 kèm `build-7bc9f36.json`, WebView có CDP và quyền root adbd tạm trên overlay để đặt ZIP seed. **NP05J: NOT_TESTED (allowlist không có CDP)**.

```powershell
$audit = 'D:\Dev\ash-local-archives\ui-audit-20261217'
$exe = "$audit\qa-builds\7bc9f36-cdp"
& .\scripts\qa\run-qa.ps1 -Cases Axe -Targets win -QaExe $exe
if ($LASTEXITCODE -ne 0) { throw "Kiểm tra Axe-win, mã $LASTEXITCODE" }

# Lượt Windows có thêm preflight kho trống
& .\scripts\qa\run-qa.ps1 -Cases Axe -Targets win -QaExe $exe -AxeEmptyPreflight
if ($LASTEXITCODE -ne 0) { throw "Kiểm tra Axe-win và preflight, mã $LASTEXITCODE" }

# Lượt AVD
. .\scripts\dev-env.ps1
$env:Path = "$env:ANDROID_HOME\emulator;$env:Path"
$env:ANDROID_AVD_HOME = "$audit\android-avd"
& .\scripts\qa\run-qa.ps1 -Cases Axe -Targets avd -AppId app.anesthesiastudyhub.rs.w4qa -Apk "$audit\qa-apks\7bc9f36-w4qa-x86_64.apk" -Seed
if ($LASTEXITCODE -ne 0) { throw "Kiểm tra Axe-avd, mã $LASTEXITCODE" }
```

Trong thư mục lượt, đọc `summary.md` và `Axe-<đích>/summary.csv` theo **A / AA / best-practice / incomplete**, đối chiếu 36 tệp `<theme>-<màn>.json`. Vi phạm A hoặc thiếu ô trả mã khác 0. Rà thủ công các mục incomplete. Kiểm `run.json` để xác nhận không có `cleanupError`. Trên AVD kiểm thêm `seedRestored`, `themeRestored`, `avdDisplay.restored` và UID adbd đã trả về 2000.

`-AxeEmptyPreflight` dùng bản sao riêng trong `artifacts/qa-work/`. Harness chờ ứng dụng tạo DB rồi mới chép ZIP nội bộ để tránh vào chế độ cứu hộ. Sau phép đo, harness chọn **Giữ dữ liệu hiện tại**. Khi gặp `NOT_TESTED`, xem bước lỗi và số đo trong `reason` cùng `steps` của `Axe-win.json`. Xem `Axe-win/empty-preflight-ivory.json` ngoài 36 ô, xác nhận `scrollHeight > clientHeight` và đọc kết quả `scrollable-region-focusable`. Không tràn hoặc thiếu bằng chứng thì ghi `NOT_TESTED` và trả mã khác 0.

**V9 nghiêm và RM08 (#174).** Xem [năm lệnh cho bản 7bc9f36](../scripts/qa/README.md#v9-nghiêm-và-rm08-174). `-V9Strict` đo từ chạm đến khi rời foreground bằng `topResumedActivity` trên cả AVD và NP05J. Loại vòng thoát sớm giữa chuỗi Back, thiếu mốc hoặc `lastActionToExitMs > 500` và bù đúng thao tác, tối đa 2× mục tiêu. Với `-V9ForceStop`, helper kiểm PID và dừng riêng `.w4qa` ngay khi xác nhận rời foreground. Yêu cầu `exitToForceStopMs ≤ 200` từ mẫu thoát đầu tiên đến khi gửi lệnh và PID mới khi mở lạnh. Báo Lead dải đo và các vòng vượt ngưỡng trong `summary.md`. Log phủ cả lần mở lại. Chỉ tách sự kiện chết do dừng chủ động của đúng PID cũ từ `forceStopEpochMs` trở đi.

`RM08` kiểm Kết quả Thi thử trên ba theme. Đối chiếu 6 ô DOM Windows và 3 ô mỗi đích Android. Kiểm `rm08.themeRestore.restored` cùng trạng thái khôi phục của đích trong `run.json`. Trong RM08, `rm08.axe` trên Windows và `aria-sort` trên Android ghi riêng `NOT_TESTED`. Ca Axe (#172) có báo cáo riêng cho 36 ô Matrix.

**RM-07 (#166).** Để so với hai lượt harness `369859c`, dùng đúng APK QA `63ce0b2` ghi trong `run.json`. Chạy riêng từng đích, harness tự đưa SYSBAR lên đầu lượt Android. `-Seed` thay kho thử của `.w4qa`. Những lần mở preflight tiếp theo chỉ kiểm tra ZIP seed và chọn giữ dữ liệu.

```powershell
. .\scripts\dev-env.ps1
$env:Path = "$env:ANDROID_HOME\emulator;$env:Path"
$apkDir = 'D:\Dev\ash-local-archives\ui-audit-20261217\qa-apks'
$qaId = 'app.anesthesiastudyhub.rs.w4qa'

# Lượt AVD
& .\scripts\qa\run-qa.ps1 -Cases SYSBAR,V10 -Targets avd -AppId $qaId -Apk "$apkDir\63ce0b2-w4qa-x86_64.apk" -Seed
if ($LASTEXITCODE -gt 1) { throw 'Kiểm tra lỗi và khôi phục AVD' }
```

Sau khi kiểm xong lượt AVD, dùng lại các biến trên. Mở khóa NP05J, giữ máy dọc, chọn Gboard English và nạp `ASH_QA_DEVICE` từ môi trường riêng.

```powershell
& .\scripts\qa\run-qa.ps1 -Cases SYSBAR,V10 -Targets device -DeviceConfirmed -AppId $qaId -Apk "$apkDir\63ce0b2-w4qa-arm64-v8a.apk" -Seed
if ($LASTEXITCODE -gt 1) { throw 'Kiểm tra lỗi và khôi phục NP05J' }
```

Đọc [ma trận và cách đọc JSON](../scripts/qa/README.md#rm-07--sysbar-và-v10-166) và `summary.md` sau mỗi lượt, kể cả khi mã thoát là 0.

- **SYSBAR** đo Obsidian và Ivory ở Bước 0, tách lần đổi đầu sau cài mới khỏi cài đè. Khi chính đích đó đã xuất cờ sáng `apr/name` trong lượt, harness xét lại cả mẫu Obsidian. Chỉ khi đúng cửa sổ QA có frame toàn màn hình và không có trường cờ, cả hai thanh mới nhận `isLight=false` với `flagSource=apr-omitted-zero`. Thiếu bằng chứng thì cờ vẫn `NOT_TESTED`. Lỗi điểm ảnh hiện `FAIL` và cho kết quả `PRODUCT_BUG_REPRODUCED`. Kiểm 36 ô Matrix, 12 ô RM-07 và ba ảnh sau đóng palette.
- **V10** đo bốn cấu hình AVD (360 và 393 dp × fs100 và fs130) cùng NP05J dọc riêng. Kiểm khe Studio/Điểm yếu và preflight ≥ 8 dp. Dưới 400 dp, xem `preflight.widths.method`. Với `cdp-dom`, cả dialog và body phải có `scrollWidth ≤ clientWidth`. Khi không xác định được một preflight qua CDP, `uiautomator-bounds` kiểm các node con hiển thị nằm trong dialog và dấu hiệu cuộn ngang. Xem `cdpReason`, các bộ đếm `cdp`, `outside` và `horizontal`. Phát hiện tràn thì báo `PRODUCT_BUG_REPRODUCED`. Không thấy tràn vẫn là `NOT_TESTED` vì bounds không đo được `scrollWidth`. NP05J rộng 668 dp nên `required=false` và không dùng CDP.

Kiểm khôi phục Obsidian, `run.avdDisplay.restored` hoặc `run.device.restored`. Không lưu dump thô hay serial.

Trong `V2-win.json`, kiểm ba lượt `1` → `Enter` từ sidebar, palette và BODY trước các ca âm. So `start.focus`, `selected.focus`, `ready.focus` và `event.sameFocus`. Theo AC 005 (`07_CONFIRMED_FINDINGS.md` dòng 97, RM-05), từ `keydown` đến lúc mọi đáp án bị vô hiệu hóa trong WebView phải ≤ 200 ms và vẫn ở Bàn học. Ba ca âm gồm Enter chưa chọn, mã 229 qua CDP và `isComposing=true` mô phỏng trong DOM với mã 13. Cả ba phải giữ Bàn học và không nộp. Gõ Telex/VNI thật trên Windows vẫn là `NOT_TESTED`. H-006 chỉ ghi Win32, phép đo màn vật lý của RM-06 (#144) được lưu riêng.

Chỉ nhận `win`, `avd` và `device`. Trên AVD, harness chỉ dùng `adb -s emulator-5560` với `ash_audit_v030` API 35. Nếu PID giữ cổng, tên AVD hoặc API thay đổi, dừng cấu hình và khôi phục màn hình.

Chạy riêng `-Targets device` (#132) trên **NP05J** (Android 16 · API 36 · `arm64-v8a`) với gói QA cài song song `app.anesthesiastudyhub.rs.w4qa`, `-DeviceConfirmed` và `$env:ASH_QA_DEVICE` khớp mã băm SHA-256. `assertDeviceCommand` chặn `uninstall`, `pm clear`, `root`, ghi `wm`, thao tác lên gói production và `settings put` ngoài ba khóa `system` gồm `font_scale`, `accelerometer_rotation` (0–1) và `user_rotation` (0–3). Xem [checklist QA](../scripts/qa/README.md#checklist-chuẩn-bị-của-po-trước-khi-chạy) để nạp seed qua SAF không cần root. Giữ màn hình sáng suốt lượt đo vì NP05J có mật khẩu khóa màn hình.

Trước khởi tạo và từng ca NP05J, harness kiểm thiết bị, đọc PID rồi chỉ `am force-stop app.anesthesiastudyhub.rs.w4qa` khi gói QA còn chạy. Lưu nháp cần giữ trước khi chạy. `-Seed` thay dữ liệu kho QA. Trên WebView 159, `AxDump` đọc cả nhãn container và pane. Preflight nhận nhãn “Tôi đã đối chiếu…” tách khỏi checkbox, kiểm lại ZIP, SHA-256 và nút xác nhận. Kiểm `run.seedRestored` và `seedMode`. Xem [bẫy kỹ thuật NP05J](../scripts/qa/README.md#bẫy-kỹ-thuật-trên-np05j).

V9 thường trên máy thật thăm dò `topResumedActivity` trong 800 ms sau từng Back và xét ngưỡng 500 ms từ Back cuối. V9 nghiêm gửi liền các Back và chỉ thăm dò sau phím cuối. `backs[].poll.periodMs` tính cả đoạn từ nhả phím đến mẫu đầu. Không trừ sai số lấy mẫu. Xem nguồn log theo đích tại `v9.logSources` và trong `summary.md`. Khi `main` rỗng, chỉ nhận `EVENTS_ONLY` nếu `steps[].logcat.events.anchors > 0` của chính gói QA trong cửa sổ đo. Thiếu đối chứng thì giữ `DEVICE_LOGD_DISABLED_NOT_TESTED`, kể cả khi DropBox sạch. Vẫn kiểm chỉ mục DropBox, PID và `exit-info`. FORTIFY và fatal chưa đo giữ `null`. IME giữ ngưỡng 96 dp và so cả nền dịch chuyển lẫn nội dung sát mép dưới dải.

Khi Node nhận `SIGINT` hoặc `SIGTERM`, chờ runner dừng thao tác và chạy `finally`. Tín hiệu lần hai yêu cầu thoát ngay sau khi xác nhận khôi phục cài đặt, ghi báo cáo và xả stdout/stderr qua pipe. Xem `run.json` ở các trường `interrupted`, `forceExitRequested`, `cleanupError`, `device.restored` và `device.rotationSettings.restored`. Nếu mất USB hoặc tiến trình bị kết thúc cưỡng bức, đối chiếu font và hai khóa xoay với giá trị gốc trước lượt sau. `settings get` trên máy thật chỉ cho phép ba khóa system nêu trên và ba khóa secure gồm `default_input_method`, `selected_input_method_subtype`, `navigation_mode`.

Dùng Gboard **English** cho `V5`, `V9`–`V11`, `H-002`, `COLD-START`, `IME`, `PBACK` và `Matrix`. Riêng `IME-VI`, chọn trước **Tiếng Việt QWERTY (Telex)**. Hai cờ sau mặc định tắt và chỉ dùng với `-Targets device`.

- `-ImeAutoType` (`--ime-auto-type`) cần `IME-VI` và `-ImeLayout telex|vni`. Trên NP05J dùng `telex` vì Gboard của máy không có VNI (`vni` vẫn là `NOT_TESTED`). Harness chạm phím Gboard bằng `input tap` theo hồ sơ `np05j-gboard-qwerty-portrait` (dọc 1504×2400 @360 dpi, `imeTopPx = 1743 ± 24`, đúng ô trống đang focus). Xem `inputMode` và subtype trước/sau trong `IME-VI-device.json` và `IME-VI-prompts.md`. Nếu cả hai lượt đều lệch chữ, ô ghi `NOT_TESTED` kể cả khi hình học lệch, trừ khi có bằng chứng riêng về phím tắt hoặc đổi IME. Cần PO gõ tay xác nhận.
- `-AutoRotate` (`--auto-rotate`) cho phép phiên có `IME`, `Matrix` hoặc `RM08` (chỉ dọc) tạm khóa cảm biến và tự xoay dọc/ngang. Harness đợi kích thước thực tế, khôi phục cả hai khóa xoay trong `finally` rồi đọc lại. Kiểm tra `run.json` → `device.rotationSettings` để đối chiếu `original`, `after`, `restored`. Nếu khôi phục lỗi, dừng lượt và kiểm tra máy theo giá trị gốc. Không truyền cờ thì xoay theo lời nhắc.

```powershell
# Chọn Gboard English và nạp ASH_QA_DEVICE từ môi trường riêng.
$dev = @{ Targets='device'; DeviceConfirmed=$true; AppId='app.anesthesiastudyhub.rs.w4qa' }
& .\scripts\qa\run-qa.ps1 @dev -Cases V5 -Apk "$audit\qa-apks\2ead82c-w4qa-arm64-v8a.apk" -Seed
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra seed và V5 trước khi tiếp tục' }
& .\scripts\qa\run-qa.ps1 @dev -Cases V9 -Repeat 20 -V9Ops theme,highlight,fsrs
if ($LASTEXITCODE -gt 1) { throw 'Kiểm tra kết quả V9' }
& .\scripts\qa\run-qa.ps1 @dev -Cases IME -AutoRotate
if ($LASTEXITCODE -gt 1) { throw 'Kiểm tra kết quả IME và khôi phục thiết bị' }
# Chạy riêng sau khi chuyển sang Gboard tiếng Việt.
& .\scripts\qa\run-qa.ps1 @dev -Cases IME-VI -ImeLayout telex -ImeAutoType
# Chuyển lại English trước Matrix.
& .\scripts\qa\run-qa.ps1 @dev -Cases Matrix -AutoRotate
```

### 2.3 GitHub Actions CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml))
- **Cơ chế billing GitHub Free & kiểm soát ngân sách:** Theo mô hình billing hiện hành của GitHub Free cho repo Private, tài khoản có hạn mức **`$12` compute usage/tháng** (làm tròn lên theo từng phút cho mỗi job; đơn giá chuẩn tham khảo `$0.006`/phút cho Linux 2-core và `$0.010`/phút cho Windows 2-core). Các con số tính từ thời lượng job trong báo cáo là **chi phí ước tính**, khác với **billing thực tế** hiển thị trên `GitHub Settings → Billing` (chỉ có trên giao diện GitHub hoặc API quyền `user` mà workflow/CLI không tự mở rộng). Workflow kiểm soát chi phí bằng `concurrency` (tự hủy lượt chạy cũ trên nhánh/PR, bảo toàn lượt chạy trên `main`), `timeout-minutes` chặt (`5–25` phút), cache `npm`, `gitleaks`, `Cargo`/target, `Gradle`, `PDFium`, và `dorny/paths-filter` để bỏ qua job không liên quan.
- **Phạm vi của 7 job**
  1. `changes` (`ubuntu-latest`): lọc phạm vi thay đổi `frontend`, `kotlin`, `rust`, `architecture` và `qa`.
  2. `security` (`ubuntu-latest`): kiểm tra danh sách `git ls-files -z` qua [`scripts/check-tracked-secrets.mjs`](../scripts/check-tracked-secrets.mjs) (chặn `.env*` trừ `.env.example`, `data/**`, `keystore.properties`, `*.jks`/`*.keystore`, `*.sqlite*`) và quét bí mật toàn lịch sử bằng `gitleaks` (`v8.30.1`, đối chiếu SHA-256). **Lưu ý:** Job này chỉ kiểm tra bí mật và tệp bị cấm, **không** thay thế quét lỗ hổng phụ thuộc (`dependency vulnerability audit`).
  3. `frontend` (`ubuntu-latest`): `npm ci`, `npx tsc --noEmit`, `npm test -- --run` với **`CI=true`** (không gỡ biến `CI`), `npm run build` và `Assert-DistOfflineOnly`.
  4. `kotlin-android-bridge` (`ubuntu-latest`): kiểm tra `AndroidManifest.xml` (`allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền cấm), sinh cấu hình Gradle tạm từ `cargo metadata --locked` và chạy `./gradlew :ash-android-bridge:testDebugUnitTest`.
  5. `rust-windows` (`windows-latest`): tải & đối chiếu SHA-256 `PDFium`, dựng `dist/index.html` tối thiểu cho `tauri::generate_context!()`, chạy `cargo clippy --workspace --locked --all-targets -- -D warnings` và `cargo test --workspace --locked`.
  6. `architecture` (Ubuntu) chặn vi phạm luật bắt buộc khi sửa nguồn frontend, cấu hình, gói npm hoặc script phân tích: vòng import giá trị mới, import mới từ Thẻ ghi nhớ sang Bàn học (`flashcards → workbench`), PR thiếu SHA nền (`ARCH_REQUIRE_BASE=true`), hoặc lỗi phân tích; PR được so theo `merge-base` với nhánh nền, còn import chéo hợp lệ khác chỉ liệt kê để rà soát. Đổi riêng hồ sơ chuyên viên hoặc tài liệu đội cũng kích hoạt kiểm thử frontend.
  7. `qa` (Windows) chạy `npm ci --prefix scripts/qa --ignore-scripts --include=dev` rồi `npm test --prefix scripts/qa` khi sửa bộ công cụ QA hoặc workflow. Không cần thiết bị. Các ca đối chiếu bản dựng lịch sử chỉ chạy khi có EXE tương ứng. Kết quả bỏ qua không chứng minh bản dựng đạt.
- **Nguyên tắc tối giản & giới hạn Phase 4B:** Toàn bộ action bên thứ ba đều pin theo commit SHA đầy đủ, `permissions: contents: read` ở cấp workflow, và **0** secrets/signing keystore/`data/` trên GitHub Actions. Kiểm tra lỗ hổng phụ thuộc (`cargo audit`, `npm audit`, Dependabot) **chưa** triển khai trong CI ở Phase 4B và được đưa vào backlog **Phase 6**. Đóng gói Windows Portable (`.exe`), build Android Release APK, kiểm thử trên thiết bị thật và bài test mock `650 MiB` (`--ignored`) tiếp tục chạy cục bộ qua [`verify-slice4-release.ps1`](../scripts/verify-slice4-release.ps1).

#### Đọc báo cáo phụ thuộc

Job `qa` vẫn ở chế độ cảnh báo; riêng **ASH Architecture** đã chuyển sang chế độ chặn cho 3 luật bắt buộc (vòng import giá trị mới, import mới `flashcards → workbench`, PR thiếu SHA nền khi `ARCH_REQUIRE_BASE=true` trên sự kiện `pull_request`) và khi phân tích lỗi. `architecture:report` so sánh theo `merge-base` giữa SHA nền và SHA đầu nhánh, thoát mã `2` khi vi phạm luật và mã `1` khi lỗi phân tích; trên sự kiện `push` hoặc `workflow_dispatch` (`ARCH_REQUIRE_BASE=false`), thiếu SHA nền chỉ cảnh báo và ghi số đo hiện tại. Trên nhánh `main`, `ASH Architecture` đã được đặt làm required status check qua Classic Branch Protection (`strict: false`, `enforce_admins: true`); PR cũ mở trước khi có job này cần một sự kiện `pull_request` mới (push, `Update branch` hoặc đóng/mở lại PR) để chạy và báo cáo check. Nếu luật báo sai, lưu ca tái hiện rồi đưa lại `continue-on-error: true` cấp job trong `.github/workflows/ci.yml` qua PR theo quy trình review chuẩn.

Tại máy, dùng Node 24 và `npm ci`. Chạy từ gốc kho trong PowerShell. Lệnh đo các blob đã commit, bỏ qua thay đổi chưa commit. Thay `origin/main` bằng commit nền cần so khi cần.

```powershell
npm run architecture:test
if ($LASTEXITCODE -ne 0) { throw 'Kiểm thử kiến trúc lỗi' }
$env:ARCH_BASE_SHA = git rev-parse --verify origin/main
if ($LASTEXITCODE -ne 0) { throw 'Không tìm thấy mốc nền' }
$env:ARCH_HEAD_SHA = git rev-parse --verify HEAD
if ($LASTEXITCODE -ne 0) { throw 'Không tìm thấy HEAD' }
npm run architecture:report
if ($LASTEXITCODE -eq 2) { throw 'Vi phạm luật bắt buộc ASH Architecture' }
if ($LASTEXITCODE -ne 0) { throw 'Không tạo được báo cáo' }
```

[dependency-cruiser](../scripts/architecture/scan.mjs) xét import nội bộ TS/TSX dưới `src/`, bỏ tệp `*.test.ts(x)`. So hai cột vòng phụ thuộc riêng. Cột có kiểu bao gồm cả quan hệ bị loại khi biên dịch. Không dùng số này để kết luận có vòng khi chạy. CSS, IPC và package ngoài nằm ngoài phép đo.

[Báo cáo](../scripts/architecture/report.mjs) liệt kê tối đa 20 cạnh mỗi nhóm. Rà các cạnh mới tham gia vòng và chiều `flashcards → workbench` trước. Import chéo có thể cần thiết. Kiểm tra kỹ phần đổi tên hoặc tách tệp vì Git chỉ nhận diện được một số trường hợp. Trên nhánh `main`, chỉ riêng `ASH Architecture` là điều kiện gộp bắt buộc (required status check); các job CI khác hiện chưa đặt làm điều kiện gộp phía máy chủ.

### 2.4 Local Git Hooks ([`.githooks/`](../.githooks/pre-commit), [`.gitattributes`](../.gitattributes) & [`scripts/manage-git-hooks.ps1`](../scripts/manage-git-hooks.ps1))
```powershell
# Cài đặt (không tự ghi đè core.hooksPath có sẵn; thêm -Force để sao lưu và tạm ghi đè)
.\scripts\manage-git-hooks.ps1 -Action install

# Kiểm tra trạng thái effective config (scope/origin/value) & toolchain (Node.js / Gitleaks)
.\scripts\manage-git-hooks.ps1 -Action status

# Gỡ cài đặt an toàn (khôi phục cấu hình cũ nếu đã sao lưu, hoặc gỡ .githooks)
.\scripts\manage-git-hooks.ps1 -Action rollback
```
- **Trên Linux/macOS/Git Bash thủ công:** `git config --local core.hooksPath .githooks` (rollback: `git config --local --unset core.hooksPath`). Quy tắc `.githooks/* text eol=lf` trong [`.gitattributes`](../.gitattributes) giữ nguyên `LF` cho hook scripts khi clone mới trên Windows với `core.autocrlf=true` mà không ép renormalize toàn kho.
- **Bảo toàn cấu hình khi `install`/`rollback`:** [`scripts/manage-git-hooks.ps1`](../scripts/manage-git-hooks.ps1) luôn kiểm tra cấu hình thực thi hiệu lực (`git config --show-scope --show-origin --get core.hooksPath`): không ghi đè `core.hooksPath` có sẵn nếu thiếu `-Force`, từ chối cài đặt giả nếu `worktree`/`command` đang chi phối cao hơn, và chỉ khôi phục hoặc gỡ đúng `.githooks` khi `-Action rollback` (không xóa cấu hình tùy biến khác).
- **Phạm vi kiểm tra gọn & nhanh (không chạy bộ test nặng ở mỗi commit):**
  - [`.githooks/pre-commit`](../.githooks/pre-commit) → [`scripts/git-hooks.mjs`](../scripts/git-hooks.mjs): tái sử dụng [`scripts/check-tracked-secrets.mjs`](../scripts/check-tracked-secrets.mjs) trên Git index (`git ls-files -z`), đối chiếu metadata blob (`git cat-file --batch-check`) trên tệp đang staged `ACMR`, thực thi chính sách QA artifacts (`/artifacts/`, `.wav`/`.pdf`/`.zip`/`.apk`/`.exe`, ảnh chụp ngoài allowlist asset ứng dụng, dump văn bản/JSON `> 512 KiB`) trong khi bảo toàn các blob lịch sử `docs/design/` đã chốt ở `v0.2.1` (chặn mọi sửa đổi hoặc ảnh QA mới), đồng thời quét diff đang staged (`findHighConfidenceSecretsInDiff` + `gitleaks protect --staged`).
  - [`.githooks/pre-push`](../.githooks/pre-push): đọc ref từ `stdin` và xác minh commit đã có trên **chính remote đích** (`stdin remoteOid` + `git ls-remote --heads --tags -- <target>`, **không** loại trừ mù theo `--remotes` hay `refs/remotes/*` lỗi thời), **chặn push/xóa trực tiếp vào `refs/heads/main`** (kể cả `feat:main` hoặc `HEAD:refs/heads/main`), kiểm tra merge commit theo từng parent (`git diff-tree -m`) để bắt cả vi phạm kế thừa lẫn evil merge trong khi giữ nguyên blob lịch sử `docs/design/` đã duyệt, và chạy `gitleaks git` (`-m`).
- **Giới hạn bắt buộc ghi nhớ:** Hooks cục bộ **có thể bị bypass** (`git commit --no-verify`, `git push --no-verify`, đổi `core.hooksPath`, hoặc push từ bản clone khác) và **không tương đương server-side Branch Protection** (nhánh `main` hiện đã bật bảo vệ phía máy chủ bắt buộc check `ASH Architecture`, `enforce_admins: true`). Hooks chỉ là chốt chặn nhanh tại máy cá nhân bổ trợ cho GitHub Actions CI và quy trình `PR → PO Acceptance`.

### 2.5 Antigravity Integration ([`AGENTS.md`](../AGENTS.md), [`.agents/hooks.json`](../.agents/hooks.json) & [`scripts/agent-hooks.mjs`](../scripts/agent-hooks.mjs))
- **Điểm vào, Rules & Skills:** [`AGENTS.md`](../AGENTS.md) (`<= 120` dòng) liên kết tới bộ `3` conditional rules (`trigger: model_decision` trong `.agents/rules/`: `medical-ui-vietnamese.md`, `rust-tauri-android.md`, `git-github-workflow.md`) và `4` on-demand skills (`.agents/skills/`: `ash-release-verify`, `ash-feature-delivery`, `ash-pr-review`, `ash-release-cut`). Không phụ thuộc cấu hình global (giữ nguyên `~/.agents/skills/unslop`) và không cấu hình scheduled automation.
- **SessionStart (`ash-session-start`):** Chạy `node ../scripts/agent-hooks.mjs session-start` (zero-network, chạy từ `.agents/`), tiêm thông điệp `injectSteps` ngắn gồm nhánh Git, `Issue #<id>` suy ra từ tên nhánh, commit/tag gần nhất, trạng thái `core.hooksPath`, cảnh báo vệ sinh khi máy đang tồn `> 2` worktree phụ, và danh sách tài liệu đọc đầu phiên (`docs/HANDOFF.md`, `docs/RUNBOOK.md`).
- **PreToolUse Guard (`ash-security-guard`):** Chạy `node ../scripts/agent-hooks.mjs pre-tool-use` cho công cụ shell/tệp/MCP:
  - **`deny`:** Đọc/ghi/tìm/sửa `.env*` (trừ `.env.example`), `keystore.properties`, `*.jks`, `*.keystore`, `data/**`, `*.sqlite*`; lệnh shell truy cập tệp bí mật, `git push` vào `main` (kể cả `--dry-run`), `--force`, `git reset --hard`, `git gc --prune=now`, `git clean -f`, `--no-verify`; **`git worktree add` ra ngoài `..\_ash-worktrees\`** và mọi thao tác tạo/ghi/chép thư mục thử nghiệm ở gốc ổ đĩa (`D:\ASH-*`, `D:\anesthesia-*`) hoặc ngang hàng kho chính (`D:\Dev\ash-wt-*`, `D:\Dev\ASH-Technical-Audit`).
  - **`force_ask` (Cổng phê duyệt PO):** `adb uninstall`, `adb shell pm clear` / `reboot`, `gh release create|delete|edit|upload`, `gh pr merge`, `git tag` tạo/sửa/xóa, `git push --tags` / `refs/tags/*`, và xóa/di chuyển `data/` hoặc `dist-portable/`.
- **Đặc tính `fail-open` bắt buộc lưu ý:** Theo hợp đồng Antigravity workspace `hooks.json`, hook mức workspace bị **fail-open** nếu script lỗi, timeout, thoát mã khác `0` hoặc in sai cấu trúc JSON protojson (`decision` / `injectSteps`). Do đó script luôn xuất một dòng JSON chuẩn và thoát mã `0`; cơ chế này bổ trợ cho Local Git Hooks (`.githooks/`) và GitHub Actions CI chứ không thay thế bảo vệ phía server.

---

## 3. Đóng gói & Cổng Phát hành Hai Nền tảng

### 3.1 Windows x64 Portable
```powershell
# Build bản release và gom vào dist-portable\AnesthesiaStudyHub\ (mặc định không tạo shortcut)
.\scripts\package-windows-portable.ps1 -Build
```
- Bắt buộc phân phối cùng `ash-app.exe`, `pdfium.dll` và tệp `ash-project-root.txt` (UTF-8 không BOM) trỏ tới `<project-root>` chứa `data/`.
- Khi kiểm tra mở lại từ shortcut/EXE lần hai, xác nhận cửa sổ `Anesthesia Study Hub` hiện lên trước màn hình (không chỉ kiểm tra tiến trình thoát mã `0`).

#### Hồ sơ WebView2 và tùy chọn giao diện (#123)

Windows đặt hồ sơ WebView2 tại `<project-root>\data\webview\` và lưu tùy chọn tại `<project-root>\data\ui-prefs.json`. Tham số `--ash-project-root` được ưu tiên hơn `ash-project-root.txt`. Khi sao chép bản portable, hãy kiểm tra lại đường dẫn trong tệp này. Hai bản cùng trỏ tới một gốc sẽ dùng chung dữ liệu.

Lần đầu nâng cấp mỗi gốc portable, ứng dụng kiểm tra hồ sơ mặc định cũ tại `%LOCALAPPDATA%\app.anesthesiastudyhub.rs\EBWebView`. Nếu có, cửa sổ ẩn `legacy-prefs` đọc các tùy chọn hợp lệ và gửi về trong tối đa 8 giây chờ IPC. Các giá trị đã có trong `ui-prefs.json` được giữ nguyên. Kiểm tra trường `webview2LegacyMigration` trong tệp của bản QA.

| Cờ | Kết quả |
| --- | --- |
| `done` | Đã nhận tùy chọn hợp lệ. Đối chiếu màu, mặt giấy, phông đọc, mục tiêu ôn, mẫu phiên, tông PDF và kiểu xem OSCE. |
| `empty` | Không có hồ sơ cũ hoặc không có khóa hợp lệ. Cài mới không hiện thông báo. |
| `failed` | Lỗi di trú hoặc hết hạn. Ứng dụng báo một lần và dùng mặc định cho các trường còn thiếu. Có thể chọn lại trong ứng dụng. |

Khi đã có một trong ba cờ, ứng dụng không tự thử lại. Nếu `ui-prefs.json` hỏng hoặc không tương thích trên Windows, ứng dụng giữ nguyên tệp gốc, tạm dùng mặc định và hiện nút **Đặt lại tùy chọn giao diện** trong **Cài đặt** (không cần xóa tay tệp). Sau khi người dùng xác nhận, lệnh `ui_prefs_reset` đổi tên tệp hỏng thành `ui-prefs.json.<uuid>.corrupt` trong `data/` (giữ tối đa 3 bản mới nhất, không đụng `window-state.json*`), ghi lại tệp v1 sạch kèm cờ `webview2LegacyMigration: "empty"` để lần mở sau không di trú lại hồ sơ cũ, và cho phép lưu tùy chọn mới ngay không cần khởi động lại. Nếu tệp không đọc được do lỗi I/O (quyền truy cập, ổ đĩa đầy hoặc trùng tên thư mục), hãy kiểm tra quyền truy cập và dung lượng. Khi không ghi được cả cờ, ứng dụng vẫn báo lỗi và có thể thử lại lần mở sau.

**Kiểm tra trên Windows** bằng hai bản QA có gốc riêng A và B. Mở từng bản lần lượt vì ứng dụng dùng chung mutex. Khi cửa sổ đang mở, chạy PowerShell sau để chỉ hiện tham số thư mục của tiến trình WebView2 con.

```powershell
$ashIds = @(Get-Process -Name ash-app -ErrorAction Stop | Select-Object -ExpandProperty Id)
Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" |
  Where-Object { $_.ParentProcessId -in $ashIds } |
  ForEach-Object {
    if ($_.CommandLine -match '--user-data-dir=("[^"]+"|\S+)') { $Matches[0] }
  }
```

1. Dùng tài khoản Windows QA cô lập. Trong bản portable cũ, chọn giao diện **Sáng**, nền **Thuần tối**, phông đọc **Có chân** và đặt mục tiêu 19. Đóng hẳn rồi nâng cấp A với cùng identifier và origin. Kiểm tra cả bốn lựa chọn và cờ `done`. Tùy chọn **Thuần tối** chỉ có hiệu lực khi chuyển sang giao diện tối. Không dùng hồ sơ Windows thật để tạo dữ liệu thử.
2. Khi cửa sổ ẩn đã đóng, xác nhận `--user-data-dir` nằm dưới `A\data\webview\` (thường có thêm `EBWebView`). Chỉ lúc di trú mới có thể thấy tiến trình dùng đường dẫn cũ. Đổi màu và mục tiêu ôn, rồi thoát hẳn A.
3. Mở B, xác nhận đường dẫn tương ứng dưới B và chọn giá trị khác. Đóng B rồi mở lại A và B lần lượt. Mỗi bản phải giữ giá trị riêng, không mở lại hồ sơ cũ hoặc lặp thông báo.
4. Trên tài khoản QA khác chưa có hồ sơ cũ, kiểm tra cờ `empty`, không có thông báo và không tạo thư mục cũ. Kiểm tra nhánh lỗi bằng bài Rust `timeout_closes_channel_keeps_existing_values_and_notifies_only_once` và Vitest trong `src/lib/uiPrefs.test.tsx`.

**Dọn hồ sơ cũ khi gỡ ứng dụng**. Ứng dụng không tự xóa `%LOCALAPPDATA%\app.anesthesiastudyhub.rs\EBWebView`. Thư mục này có thể dùng chung cho nhiều bản cũ. Chỉ khi đã đóng mọi bản, xác nhận không còn cần các tùy chọn cũ và không còn bản nào dùng hồ sơ đó, người dùng mới nên mở đường dẫn trên trong File Explorer và xóa thủ công riêng thư mục `EBWebView`. Giữ nguyên `<project-root>\data\`.

#### Kiểm tra khung cửa sổ Windows (RM-06)

Ghi lại cấu hình màn hình gốc. Trong **Settings → System → Display**, lần lượt chọn **1366×768 ở 100%** và **1920×1080 ở 150%** trên màn hình thật, thêm **2560×1440 ở 125%** nếu có. Xác nhận từng thay đổi và kiểm tra DPI thực đo. Dùng một gốc QA riêng chưa có `data/window-state.json` cho lần mở đầu ở mỗi cấu hình. Khôi phục độ phân giải, tỉ lệ và bố trí màn hình ban đầu sau khi thử, kể cả khi gặp lỗi.

Mở bản portable QA, đợi cửa sổ chính hiện rồi chạy đoạn PowerShell 5.1 dưới đây. `Get-AshWindowFrame` chỉ đọc số đo. Tham số `-TestMinimum` yêu cầu thu khung ngoài xuống 300×200 pixel vật lý bằng `SetWindowPos` khi cửa sổ đang ở chế độ thường.

```powershell
if (-not ('AshWindowProbe' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AshWindowProbe {
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll")] public static extern bool GetMonitorInfoW(IntPtr m, [In, Out] int[] info);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, [Out] int[] rect);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, [Out] int[] rect);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr z, int x, int y, int w, int height, uint flags);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, [Out] int[] rect, int size);
}
'@
}
function Get-AshWindowFrame {
    param([switch]$TestMinimum)
    $app = @(Get-Process -Name ash-app -ErrorAction Stop |
        Where-Object { $_.MainWindowTitle -eq 'Anesthesia Study Hub' -or $_.MainWindowTitle -like '* — Anesthesia Study Hub' })
    if ($app.Count -ne 1) { throw 'Cần đúng một cửa sổ chính của bản QA' }
    $h = $app[0].MainWindowHandle
    $old = [AshWindowProbe]::SetThreadDpiAwarenessContext([IntPtr](-4))
    if ($old -eq [IntPtr]::Zero) { throw 'Không đặt được DPI theo màn hình' }
    try {
        $zoom = [AshWindowProbe]::IsZoomed($h)
        if ([AshWindowProbe]::IsIconic($h) -or ($TestMinimum -and $zoom)) {
            throw 'Hãy khôi phục cửa sổ về chế độ thường'
        }
        if ($TestMinimum -and -not [AshWindowProbe]::SetWindowPos($h, [IntPtr]::Zero, 0, 0, 300, 200, 0x16)) {
            throw 'SetWindowPos thất bại'
        }
        $monitor = [AshWindowProbe]::MonitorFromWindow($h, 2)
        $info = [int[]]::new(10)
        $info[0] = 40
        $outer = [int[]]::new(4)
        $client = [int[]]::new(4)
        $visible = [int[]]::new(4)
        if (-not [AshWindowProbe]::GetMonitorInfoW($monitor, $info) -or
            -not [AshWindowProbe]::GetWindowRect($h, $outer) -or
            -not [AshWindowProbe]::GetClientRect($h, $client) -or
            [AshWindowProbe]::DwmGetWindowAttribute($h, 9, $visible, 16) -ne 0) {
            throw 'Không đọc được khung hoặc vùng làm việc'
        }
        $dpi = [AshWindowProbe]::GetDpiForWindow($h)
        [pscustomobject]@{
            dpi = $dpi
            maximized = $zoom
            windowRect = $outer
            visibleFrame = $visible
            workArea = $info[5..8]
            clientCss = @(($client[2] * 96 / $dpi), ($client[3] * 96 / $dpi))
        } | ConvertTo-Json -Compress
    } finally {
        [void][AshWindowProbe]::SetThreadDpiAwarenessContext($old)
    }
}
Get-AshWindowFrame
```

1. Các khung trong JSON theo thứ tự trái, trên, phải, dưới. Lần đầu, khung ngoài mong muốn 1280×820 nhân với `dpi / 96`, giới hạn theo từng chiều và căn giữa trong `workArea`. Nếu rộng dưới 1100 hoặc cao dưới 700 px logic, kiểm tra `maximized = true` và `visibleFrame` nằm trong vùng làm việc. Khi phóng to, `windowRect` có thể gồm viền vô hình ngoài màn hình.
2. Ở chế độ thường, di chuyển và đổi kích thước. Đợi hơn 300 ms, kiểm tra tệp trong gốc QA. Đo trước khi đóng, mở lại và chạy `Get-AshWindowFrame` để so từng cạnh `windowRect` (sai lệch tối đa 2 px). Lặp lại khi đóng ngay sau khi kéo và khi phóng to. Khôi phục từ phóng to phải về đúng khung thường.
3. Chạy `Get-AshWindowFrame -TestMinimum`. Kiểm tra `clientCss` dừng ở 640×480, cuộn rail để bấm đủ sáu mục điều hướng, nút đổi giao diện và phông đọc. Kiểm tra nút mở rộng thanh bên.
4. Đóng trên màn hình phụ, ngắt màn hình đó rồi mở lại. Khung phải trở về giữa vùng làm việc màn hình chính. Với một gốc QA khác chứa tệp JSON hỏng, xác nhận mở được theo mặc định và bản hỏng được đổi tên sang `window-state.json.<uuid>.corrupt`; khi hỏng lặp lại, ứng dụng chỉ giữ tối đa 3 bản mới nhất (gồm bản vừa tạo và cả bản cũ `window-state.json.corrupt` nếu có) trong `data/` (bỏ qua lỗi xóa để không chặn mở ứng dụng và không đụng `ui-prefs.json*`). Kiểm tra tệp trạng thái chỉ xuất hiện trong `data/` của từng gốc. Lưu JSON đo và ảnh QA theo mục 4.

### 3.2 Android Release APKs (`arm64-v8a` & `x86_64`)
```powershell
. .\scripts\dev-env.ps1
.\scripts\build-android-release.ps1
```
- Script tự chạy tuần tự `npm run build` → `Assert-DistOfflineOnly` → `cargo build --locked --manifest-path src-tauri\Cargo.toml --lib --release --features tauri/custom-protocol --target <triple>` → sao chép & `llvm-strip` vào `jniLibs/` (dùng copy nguyên tử tránh ghi qua symlink) → `.\gradlew.bat :app:assembleArm64Release :app:assembleX86_64Release -x rustBuildArm64Release -x rustBuildX86_64Release --no-daemon --no-configuration-cache` → `Assert-AndroidBuildPair`.
- **Ràng buộc cờ `-Qa` trên [`build-android-release.ps1`](../scripts/build-android-release.ps1#L30-L32):** Cờ `-Qa` **không tự động chuyển đổi `applicationId`**; cờ này yêu cầu chạy trên bản sao QA đã cô lập sẵn với `applicationId = "app.anesthesiastudyhub.rs.w4qa"` trong `build.gradle.kts` và ký bằng chứng chỉ debug (nếu trạng thái `-Qa` và `applicationId` không khớp, script chủ động chặn lỗi; khi đạt sẽ in `ANDROID_QA_PASS=True` / `SLICE4_QA_PASS=True`). Tuyệt đối không dùng `-Qa` hoặc sản phẩm QA làm bản phân phối chính thức.

> [!CAUTION]
> **Bẫy `tauri/custom-protocol`:** Luôn chạy `npm run build` trước và truyền `--features tauri/custom-protocol` nếu build Rust thủ công cho Android; thiếu cờ này sẽ làm `libash_app.so` tìm `http://localhost:1420/` thay vì gói `dist/` ngoại tuyến.

### 3.2.1 Gói QBank chỉ dành cho QA riêng (#50)

Bản thường không có gói. Chỉ dùng bản sao mã nguồn dành riêng cho QA, không có cấu hình OAuth hay khóa phát hành. Đặt đúng ZIP tương thích ngoài kho mã, truyền đường dẫn tuyệt đối cục bộ. Cả ZIP và hồ sơ thử phải nằm ngoài kho, trên ổ cục bộ, không dùng liên kết hoặc thư mục mạng. Windows yêu cầu thư mục hồ sơ **đã tồn tại và trống**; Android từ chối bản sao có `keystore.properties` ngay trước khi dựng, yêu cầu dự án `w4qa` với chứng chỉ debug như mục 3.2. Ví dụ PowerShell, chạy riêng cho từng nền tảng:

```powershell
.\scripts\package-windows-portable.ps1 -Build -ProjectRoot 'D:\Dev\_ash-worktrees\_sandbox\private-qbank\empty' -PrivateQbankZip 'D:\Dev\_ash-worktrees\_sandbox\private-qbank\bank.zip'
.\scripts\build-android-release.ps1 -Qa -PrivateQbankZip 'D:\Dev\_ash-worktrees\_sandbox\private-qbank\bank.zip'
```

Chỉ tính là bản thử riêng khi lệnh thành công và đã kiểm chứng trên máy. Không nới giới hạn APK ARM64 24 MiB: nếu vượt, dùng bản QA thường và nhập ZIP thủ công. Trình biên dịch kiểm kích thước/SHA-256, nhúng bản sao vào EXE hoặc `libash_app.so`, không mã hóa. **Giữ riêng** ZIP, `target/private-qa-qbank/`, thư mục Android sinh tự động, hồ sơ thử và mọi bản cài tạo ra; không dùng CI, không tái sử dụng workspace này để phát hành. Windows đặt EXE trong `private-qa-app` tại hồ sơ thử.

Nghiệm thu sau khi có UI: ngoại tuyến, mở Cài đặt → Học liệu không tự nạp; chủ động nạp phải có 6.741 câu và 48 SVG. Làm một câu, mở lại và kiểm tra đã cài, lịch ôn cùng lượt trả lời không đổi. Bản khác của cùng nguồn phải bị chặn; không ghi đè hay thay đổi tiến độ. Kiểm tra thêm bản thường không có lựa chọn này nhưng vẫn nhập tệp được.

### 3.3 Cổng xác minh phát hành bắt buộc
```powershell
. .\scripts\dev-env.ps1
.\scripts\verify-slice4-release.ps1
& "$env:ANDROID_HOME\build-tools\35.0.0\apksigner.bat" verify --verbose --print-certs src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
```
Cổng chỉ đạt khi in ra **`SLICE4_VERIFY_PASS=True`**: kiểm khớp `package.json`/`package-lock.json`/`src-tauri/Cargo.toml`/`src-tauri/tauri.conf.json`, `pdfium.dll` khớp bản `src-tauri/vendor/pdfium/win-x64/pdfium.dll` (được `fetch-pdfium.ps1` đối chiếu với `pdfium.lock.json`), `215` Rust tests + `test --release` + test `650 MiB` Drive mock (`--ignored`), Clippy, Vitest, Kotlin JUnit, `Assert-DistOfflineOnly` (`0` CDN), giới hạn `<= 24 MiB` cho APK ARM64, chữ ký v2 khớp chứng chỉ phát hành, `zipalign -P 16`, `allowBackup=false`, `extractNativeLibs=false`, căn chỉnh ELF `16 KiB` (`>= 16384`) và `0` dấu hiệu Desktop Client Secret trong `.so`.

---

## 4. Chính sách Quản lý QA Artifacts Mới & Vệ sinh Thư mục (`3` vùng duy nhất)

1. **Giữ nguyên lịch sử, không phình kho Git mới:** Toàn bộ bằng chứng UI v2.1 hiện hữu tại [`docs/design/ui-v2.1/`](./design/ui-v2.1/codex/EXECUTIVE-SUMMARY.md) được giữ nguyên tại chỗ. Từ nay về sau, **cấm commit** ảnh chụp màn hình hàng loạt (`.png`/`.jpg`/`.webp`), tệp âm thanh (`.wav`) hoặc JSON/log QA dung lượng lớn vào Git.
2. **Quy hoạch `3` vùng duy nhất (cấm đẻ thư mục ở gốc ổ đĩa `D:\` hay ngang hàng `D:\Dev\`):**
   - **Kho chính (`D:\Dev\anesthesia-study-hub\`):** chứa mã nguồn, `data/`, `dist-portable/`, `target/` và `artifacts/` phân thành `4` ngăn cố định:
     - `artifacts/work/` *(và `artifacts/qa-work/` cũ)*: bản sao sandbox tạm EXE/DB — tự xóa ngay trong `finally` của `scripts/qa/windows/windows.mjs` sau khi đóng tiến trình sạch (chỉ giữ lại khi đặt `$env:ASH_QA_KEEP_WORK = '1'` để điều tra, tối đa `24` giờ).
     - `artifacts/runs/<YYYY-MM-DD>/<scope>/`: lượt đo QA ngắn hạn — giữ tối đa `7` ngày (`TTL 7 ngày`).
     - `artifacts/handoff/` *(gồm `ash-handoff-4-phases/`, `post-overhaul/`)*: kế hoạch, `TIEN-DO.md` và biên bản tổng hợp nhẹ.
     - `artifacts/releases/<version>/` *(gồm `release-0.6.0/`)*: ứng viên phát hành cho đến khi công bố chính thức.
   - **Ngăn worktree & sandbox ngoài kho duy nhất (`D:\Dev\_ash-worktrees\`):** chứa mọi `git worktree` tạm (`wt-<issue>-<slug>`, tối đa `2` song song) và sandbox buộc phải đặt ngoài kho (`_sandbox\`, ví dụ Private QBank QA). Với worktree thường, tái sử dụng `$env:CARGO_TARGET_DIR = 'D:\Dev\anesthesia-study-hub\target'` (chạy `cargo` nối tiếp) để không nhân bản `15–44 GiB` mỗi worktree; **bắt buộc** chạy `git worktree remove` → `git branch -d` → `git worktree prune` ngay sau khi gộp PR.
   - **Kho lưu trữ ngoài Git (`D:\Dev\ash-local-archives\`):** chỉ lưu hạ tầng QA tái sử dụng dài hạn (`ui-audit-20261217`), bản lưu phát hành (`releases/`) và biên bản audit đã quét `gitleaks`. **Cấm** đổ thư mục build trung gian (`target/`, `android/build/`, `node_modules/`, `rm00-*`) vào kho lưu trữ này.
3. **Công cụ kiểm tra & dọn vệ sinh chuẩn hóa ([`scripts/manage-workspace-hygiene.ps1`](../scripts/manage-workspace-hygiene.ps1)):**
   ```powershell
   # Kiểm kê chỉ đọc toàn bộ worktree, thư mục lạc, qa-work, runs quá hạn và %TEMP%
   .\scripts\manage-workspace-hygiene.ps1 -Action audit

   # Xem trước (dry-run mặc định) và dọn rác tạm QA/runs quá hạn/%TEMP% (chỉ xóa khi thêm -Apply)
   .\scripts\manage-workspace-hygiene.ps1 -Action clean-temp
   .\scripts\manage-workspace-hygiene.ps1 -Action clean-temp -Apply

   # Xem trước và gỡ các worktree sạch đã gộp vào origin/main kèm nhánh đã gộp
   .\scripts\manage-workspace-hygiene.ps1 -Action clean-worktrees
   .\scripts\manage-workspace-hygiene.ps1 -Action clean-worktrees -Apply
   ```
4. **Kiểm tra hai lớp trước khi lưu trữ hoặc chia sẻ QA artifacts:**
   - **Quét bí mật tự động (`gitleaks dir --no-banner --redact <thư-mục>`):** Kiểm tra rò rỉ secret, OAuth token hoặc khóa riêng trong tệp văn bản (log, JSON, cấu hình, Markdown); **không** thay thế việc rà soát nội dung trong tệp nhị phân hoặc thông tin phi bí mật.
   - **Rà soát thủ công `PHI`, `PII` & bản quyền (đặc biệt trên nhị phân `.png`/`.jpg`/`.webp`, `.wav`, video, PDF, DB dump):** Kiểm tra trực quan/thủ công để bảo đảm **0** hồ sơ bệnh nhân thực tế (`PHI`), **0** thông tin định danh cá nhân/tài khoản (`PII`), **0** nội dung PDF/QBank có bản quyền bị chụp hoặc trích xuất ngoài phạm vi cho phép, và **0** bản sao `data/db/anesthesia.sqlite`.
5. **Chính sách Release:** Không upload QA artifacts thô lên GitHub Releases; GitHub Releases chỉ chứa gói cài đặt đã xác minh kèm `SHA256SUMS.txt` và `HUONG-DAN.md`.

---

## 5. Bẫy Kỹ thuật & Hạn chế Nền tảng Đã biết (`Known Pitfalls & Limitations`)

- **Ranh giới an toàn thiết bị thật Android:** Tuyệt đối **không** chạy `adb uninstall` hoặc `adb shell pm clear` nếu PO chưa yêu cầu hoặc chưa xuất ZIP sao lưu. Khi chạy `adb` từ shell ngắn trên Windows dễ rớt xác thực USB — giữ một cửa sổ `adb nodaemon server` chạy riêng khi thao tác nhiều lượt.
- **Android SAF lọc `3` authority hệ thống** (`SafValidators.kt`: `externalstorage`, `downloads`, `media`): trên Xiaomi MIUI/HyperOS, phải chọn tệp PDF/ZIP qua **Bộ nhớ trong / Tải xuống (Downloads)** chuẩn Android thay vì mục "Quản lý tệp" riêng của hãng hay mục Drive.
- **Windows EXE chưa ký Authenticode:** Theo quyết định PO, bản Portable nội bộ chưa ký số (`WINDOWS_AUTHENTICODE_STATUS=NotSigned`); người dùng luôn kiểm tra `SHA256SUMS.txt` thay vì tắt cơ chế bảo vệ Windows.
- **Windows Single-Instance:** Nếu tiến trình `ash-app.exe` cũ bị treo mà mất cửa sổ tiêu đề `Anesthesia Study Hub`, tiến trình mở mới nhận thấy mutex đang giữ và sẽ tự thoát mã `0`; cần kết thúc đúng tiến trình nền kẹt trước khi mở lại.
- **`package-windows-portable.ps1` mặc định ghi đè `dist-portable\`:** Khi không truyền `-OutputDir`, script chép đè trực tiếp `ash-app.exe`, `pdfium.dll` và `ash-project-root.txt` vào `dist-portable\AnesthesiaStudyHub\`; nếu đang giữ bản cũ tại đó để dùng hoặc đối chiếu nâng cấp, phải truyền `-OutputDir` riêng (kèm `-ProjectRoot` tách biệt khi thử QA).
- **Chạy `verify-slice4-release.ps1` từ worktree sạch**, tách khỏi bằng chứng của các lần thử nghiệm cũ. Khi chạy `npm test -- --run`, [cấu hình Vitest](../vite.config.ts) loại trừ `artifacts/**` và `target/**` ở gốc để tránh chạy lại bản sao QA. Dùng `node scripts/run-vitest.mjs list --filesOnly` để kiểm tra danh sách tệp. Giữ nguyên bằng chứng trong thư mục làm việc ban đầu.
- **Cổng `verify-slice4-release.ps1` khi máy ảo Android đang bật:** Chạy cổng lúc máy ảo đang bật có thể làm `Vitest` quá hạn `5 giây`; tắt máy ảo rồi chạy lại trọn cổng, không nới hạn.
- **Khôi phục ZIP dung lượng lớn trên Android:** Khi khôi phục bản sao lưu ZIP khoảng `2 GB`, phải tải tệp về bộ nhớ máy trước khi chọn qua hộp chọn tệp hệ thống và bảo đảm máy còn trống khoảng `9 GB`.
- **Kiểm tra phụ thuộc, giới hạn kiểm thử & nguồn mở GitHub Issues (Phase 4 & Phase 6):**
  - `Vitest v5.1.2` trên Windows với `cwd` chữ ổ đĩa thường: đã khắc phục nguyên nhân gốc ở **Phase 4A** qua launcher [`scripts/run-vitest.mjs`](../scripts/run-vitest.mjs) (không xóa `CI`); vẫn lưu ý nếu chạy trực tiếp `npx vitest` từ ổ đĩa thường *(xem Mục 2.2)*.
  - `cargo audit`: `0` lỗ hổng bảo mật; ghi nhận `2` cảnh báo phụ thuộc gián tiếp trong `Cargo.lock` (`RUSTSEC-2026-0543` đối với `chrono 0.4.45` unmaintained và `field-offset 0.3.6` yanked) *(vắng mặt trong cây phụ thuộc thực thi của 3 mục tiêu dựng; xem [Wave 6 Report](./design/ui-v2.1/codex/wave-6/REPORT.md))*.
  - `Dependency vulnerability audit trên CI`: chưa cấu hình `cargo audit`, `npm audit` hoặc Dependabot trong GitHub Actions ở Phase 4B (job `security` chỉ quét bí mật qua `gitleaks` và tệp cấm qua [`scripts/check-tracked-secrets.mjs`](../scripts/check-tracked-secrets.mjs)); từng theo dõi tại Issue #17 của kho kế thừa (đã gỡ).
  - `Vite build`: các phân hệ lớn đã tách chunk qua `React.lazy` nên toàn bộ tệp JS trong `dist/assets/*.js` đều nằm dưới ngưỡng `500 kB` mặc định của Vite (`0` cảnh báo `> 500 kB`, `0` CDN ngoài); hiện chưa cấu hình frontend linter riêng ngoài `tsc` + `ds:check` (từng theo dõi tại Issue #18 của kho kế thừa, đã gỡ).
  - Thiết bị thật `Xiaomi M2012K11AG` (`fc1221ce`) cho `v0.2.1`: ở lần phát hành `v0.2.1` mới kiểm tĩnh ARM64 và nâng cấp thực tế trên Android x86_64 emulator; cần lượt kiểm thử trực tiếp cho `v0.2.1` trên máy thật ([Gate v0.2.1](./benchmarks/2026-12-14-ui-v2.1-release.md)).
  - Khoảng trống kiểm thử `G3`/`G5` còn mở: gõ `Telex`/`VNI` trên bàn phím vật lý Windows, chuyển đổi VNI bản địa tự động hóa, đồng bộ Google Drive thật trên Android đối với `v0.2.1`, và khởi động nguội Windows khi ngắt mạng toàn máy ([Wave 5 Close](./design/ui-v2.1/codex/wave-5/close/REPORT.md) · [Wave 5 PDF](./design/ui-v2.1/codex/wave-5/pdf/REPORT.md)).
  - **Accepted risks, hạng mục tạm hoãn (`D1–D3`) & backlog tồn đọng:** Xem danh mục đầy đủ kèm nguồn đối chiếu tại [DECISIONS.md (Mục 3)](./DECISIONS.md); toàn bộ hạng mục tồn đọng, rủi ro đã chấp nhận và nợ bảo trì hooks từng được nhập thành GitHub Issues (`#14`–`#26`) trên Project `ASH RS — Development` của kho kế thừa (đã gỡ).
- **Giới hạn GitHub Free Private & bảo trì hooks (Phase 4C–5, từng theo dõi tại Issue #19 của kho kế thừa, đã gỡ):**
  - Server-side Branch Protection trên `main` đã được bật từ `2026-12-29` ([Issue #422](https://github.com/nqquang1412/anesthesia-study-hub/issues/422)) nhưng hiện mới bắt buộc duy nhất check `ASH Architecture` (`strict: false`, `enforce_admins: true`); `.githooks/` cục bộ (`Phase 4C`, có thể bypass bằng `--no-verify`) và `.agents/hooks.json` (`Phase 5`, workspace hook mặc định **`fail-open`** khi script lỗi, timeout, thoát mã khác `0` hoặc JSON sai lược đồ protojson, và phụ thuộc chế độ gọi tool của từng runtime Antigravity) chỉ là lớp chốt chặn bổ trợ, không thay thế bảo vệ phía server.
  - **Ghi chú bảo trì `Phase 4C` (`.githooks/`, [`git-hooks.mjs`](../scripts/git-hooks.mjs), [`manage-git-hooks.ps1`](../scripts/manage-git-hooks.ps1)):**
    - `rollback` `core.hooksPath` đa giá trị: khi `core.hooksPath` cục bộ có nhiều giá trị trước `install -Force`, `Get-HooksState` chỉ lưu giá trị cuối cùng vào `ash.hooksPreviousLocalPath`, nên `-Action rollback` chỉ khôi phục giá trị cuối thay vì toàn bộ danh sách đa giá trị.
    - `remote URL` trong log `pre-push`: `resolveVerifiedTargetRemoteCommits` in trực tiếp `${target}` vào cảnh báo `stderr` khi `git ls-remote` thất bại — không đặt thông tin xác thực dạng `user:token@` trong URL remote.
    - `findHighConfidenceSecretsInDiff` giả định cờ `--unified=0` khi phân tích dòng `' +'` trong combined merge diff; `getObjectsMetaBatch` coi phản hồi lỗi của `git cat-file --batch-check` như metadata trống (chỉ áp dụng sau khi kiểm đường dẫn cấm); và `.githooks/*` phụ thuộc POSIX `sh` + `node` trên `PATH`.
  - **Ghi chú bảo trì `Phase 5` ([`.agents/hooks.json`](../.agents/hooks.json), [`agent-hooks.mjs`](../scripts/agent-hooks.mjs)):**
    - Bộ tách lệnh một lớp trong `scripts/agent-hooks.mjs` chưa giải lồng shell con (`cmd /c "..."`, `powershell -Command "..."`, `sh -c "..."`) hay thay thế lệnh (`$(...)`, backticks) trong chuỗi tham số văn bản (`git commit -m`), và không phân tích được biến/alias động trong shell.
    - Lệnh `git -C <other-repo> push` kiểm tra nhánh theo `toolBaseCwd` thay vì đọc nhánh tại thư mục `-C`. Từ #443, `SessionStart` hiển thị giá trị `core.hooksPath` có hiệu lực, ghi rõ khi không xác định được tag và trỏ tới Issues của `anesthesia-study-hub` nếu tên nhánh thiếu số Issue.
