# QA giao diện v0.3.0 · RM-00

Chạy từ gốc worktree bằng PowerShell 5.1, Node.js 24 và Git. Đóng `ash-app.exe` trước khi đo Windows. Cần WebView2 và Android SDK với `adb.exe` và `emulator.exe` trong PATH. Cài phụ thuộc một lần bằng `npm ci --prefix scripts/qa`. Không cần tải trình duyệt Playwright.

Gốc `scripts/qa/` giữ các điểm vào CLI (`run-qa.ps1`, `run.mjs`, `run-stability.ps1`, `compare-stability.ps1`, `build-qa-exe.ps1`, `baseline.mjs`), tài liệu, `package.json` và `fixtures/`; phần triển khai và kiểm thử được tách vào `android/`, `windows/`, `shared/` và `checks/`.

## Chạy

```powershell
. .\scripts\dev-env.ps1
$env:Path = "$env:ANDROID_HOME\emulator;$env:Path"
$audit = 'D:\Dev\ash-local-archives\ui-audit-20261217'
$exe = "$audit\qa-builds\2ead82c-cdp"
$avd = @{ Targets='avd'; AppId='app.anesthesiastudyhub.rs.w4qa'; Seed=$true; Apk="$audit\qa-apks\2ead82c-w4qa-x86_64.apk" }
if (!(Test-Path -LiteralPath "$exe\build.json")) { .\scripts\qa\build-qa-exe.ps1 -Ref 2ead82c }
.\scripts\qa\run-qa.ps1 -Cases V2,V5 -Targets win -QaExe $exe
if ($LASTEXITCODE -gt 1) { throw 'Lỗi QA Windows' }
.\scripts\qa\run-qa.ps1 @avd -Cases V9,V10,V11
if ($LASTEXITCODE -gt 1) { throw 'Baseline QA gặp lỗi hoặc phát hiện mất dữ liệu' }
```

Ví dụ dùng bản W2 `2ead82c`. Chạy riêng Windows và AVD vì overlay `-read-only` bắt đầu với kho trống. `V9`, `V10`, `V11`, `SYSBAR`, `RM08`, `H-002`, `IME` và `Axe` thiếu `-Seed` sẽ dừng trước khi mở AVD. `-Baseline` thêm H-002, H-006, H-020 và Matrix. Chọn các ca cần đo theo từng đích để tránh các dòng ngoài phạm vi.

```powershell
.\scripts\qa\run-qa.ps1 @avd -Cases V5,V10
.\scripts\qa\run-qa.ps1 -Cases V2 -Targets win -CdpViaPolicy
.\scripts\qa\run-qa.ps1 @avd -Cases V9 -ValidTarget 20 -V9Ops theme,highlight,fsrs
.\scripts\qa\run-qa.ps1 @avd -Cases V9,H-002
.\scripts\qa\run-qa.ps1 -Cases DIAG-EXIT -Targets avd -Repeat 3
.\scripts\qa\run-qa.ps1 @avd -Cases V11 -Repeat 10
.\scripts\qa\run-qa.ps1 @avd -Cases H-002
.\scripts\qa\run-qa.ps1 -Cases H-020,Matrix -Targets win -QaExe $exe
npm test --prefix scripts/qa
```

`-Repeat` mặc định 1, riêng DKA là 20 và HEAP là 5. V9 mặc định đổi theme nhanh và đối chứng 15 s. Nếu chỉ định `-V9Ops` mà bỏ cả `-Repeat` và `-ValidTarget`, V9 chạy mỗi thao tác một lần. Một vòng V11 gồm năm ngữ cảnh. H-002 luôn lên lịch 10 lần mỗi loại. Bộ test Node chạy ngoại tuyến, dùng lại ảnh và XML audit nếu có. Đó là phép thử bộ đo, không được tính vào baseline.

## Ảnh nền Matrix và ΔE2000 (#173)

Mỗi lượt chụp 12 màn × 3 theme. Đóng `ash-app.exe`, để trống cổng 9333, 5560 và 5561. Dùng EXE CDP và APK debug `.w4qa` x86_64 kèm `build-<sha7>.json` trong kho QA. Chạy từ gốc worktree bằng PowerShell 5.1. `verify` kiểm mốc, `-DryRun` kiểm nguồn và seed mà không mở ứng dụng. Lượt thật cần SDK và AVD như [Axe](#axe--windows-webview2-và-avd-172).

```powershell
$audit = 'D:\Dev\ash-local-archives\ui-audit-20261217'
$cli = '.\scripts\qa\baseline.mjs'
$base = "$audit\baselines\7bc9f36-r2"
node $cli verify --dir $base
if ($LASTEXITCODE -ne 0) { throw 'Mốc không toàn vẹn' }
& .\scripts\qa\run-stability.ps1 -Ref 7bc9f36 -DryRun
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra lại nguồn và seed' }

$out = & .\scripts\qa\run-stability.ps1 -Ref 7bc9f36
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra manifest và diff của lượt lỗi' }
& .\scripts\qa\compare-stability.ps1 -Base $base -Runs $out -Out $out
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra cả bốn báo cáo so với mốc' }
gitleaks dir --redact --no-banner $out
if ($LASTEXITCODE -ne 0) { throw 'Cần rà bí mật' }
```

`-Ref` là SHA của bản chụp. Vì `-CompareWith` chỉ nhận 7 ký tự hex, hãy kiểm riêng mốc `7bc9f36-r2` bằng `verify` và truyền đường dẫn cho `compare-stability.ps1`. Script chụp lần lượt `win1`, `win2`, `avd1`, `avd2` dưới `artifacts/`, so hai lượt trong `diff-win` và `diff-avd`, kiểm `freeze --dry-run`. Bước so với mốc ghi `vs-win1` đến `vs-avd2`. Mỗi báo cáo phải có 36 dòng `SAME` hoặc `WITHIN`. Để chạy lẻ, dùng `node $cli capture-win --qa-exe "$audit\qa-builds\7bc9f36-cdp" --out <dir>` hoặc `node $cli capture-avd --apk "$audit\qa-apks\7bc9f36-w4qa-x86_64.apk" --out <dir>` sau khi nạp môi trường Android. Có thể thay `--out <dir>` bằng `--dry-run`.

Khi so với mốc, script chạy đủ bốn phép so, in mã từng lượt rồi trả mã chung theo ưu tiên 2, 3, 1, 0 bên dưới. `$out` vẫn nhận đường dẫn kể cả khi có `DIFF`. Để so lại ngoại tuyến, dùng thư mục mới cho báo cáo và giữ nguyên các PNG, manifest đã chụp.

```powershell
$reports = Join-Path $out ("recheck-" + [guid]::NewGuid())
& .\scripts\qa\compare-stability.ps1 -Base "$audit\baselines\7bc9f36-r2" -Runs $out -Out $reports
if ($LASTEXITCODE -ne 0) { throw "Kiểm tra cả bốn báo cáo dưới $reports" }
```

- Windows dùng bản sao seed mới từng theme, CDP 1280×820, DPR 1 (sai số dưới `1e-6`) và reduced motion. Sau khi font sẵn sàng và qua hai khung, chờ **bốn mẫu cuộn và focus trùng liên tiếp** (ba khung đứng yên). Hết 1,5 giây mà chưa ổn định vẫn chụp và ghi `scrollUnstable: true` vào ô. `qa-diff` cảnh báo `SCROLL_UNSTABLE` kể cả với `--no-masks`. Xem `scrollUnstableSides` trong JSON để biết phía cần chụp lại. Cảnh báo này không đổi mã thoát. Nhãn `desktop-virtual-digitizer` vẫn để H-020 ở `NOT_TESTED`.
- Khi chụp Palette Windows, harness tạm đặt `caret-color: transparent` cho ô tìm kiếm, kiểm màu thực tế rồi gỡ CSS sau khi chụp. Nếu chụp và gỡ CSS cùng lỗi, ô giữ nguyên lỗi chụp trong `reason` và ghi lỗi gỡ CSS ở `cleanupError`. Manifest ghi `caret` và hình học toolbar, chip, danh sách cùng từng kết quả trong `paletteLayout`. Mỗi lần chụp phải qua bốn mẫu ổn định, hết bận, không cuộn hay tràn toolbar, không có animation chạy, đúng viewport, DPR và reduced motion.
- Tối đa năm lần chụp Palette. Chỉ nhận khung sau của cặp liên tiếp có **0 pixel ΔE2000 ≥ 2 ngoài mask**. Dùng phép đo gốc của `qa-diff`, không căn ảnh. `captureAttempts` đếm số PNG, `captureDiffPixels` ghi số pixel lệch của từng cặp 1–2, 2–3… Nếu không đạt hoặc hình học đổi, ô trả `NOT_TESTED`. Các PNG đã chụp nằm trong `attempts/` kèm đường dẫn và SHA-256 trong `attemptFiles`. Rà riêng thư mục này trước khi lưu trữ hoặc chia sẻ.
- Chỉ chụp AVD `ash_audit_v030` API 35, phoneL dọc 1080×2400, 440 dpi, font scale 1. Từ chối máy thật, kể cả NP05J. SystemUI demo cố định 12:00, pin 100% và ẩn thông báo. Kiểm đồng hồ trên PNG, `systemUiDemo.configured/exited/restored`, `original === after`, `seedRestored`, UID adbd về 2000, `themeRestored` và `avdDisplay.restored` trong manifest. Nếu CDP mất phản hồi khi đo mask, ô đó là `NOT_TESTED` và lượt chụp tiếp tục. Mất xác minh đích, foreground, PID hoặc lỗi dọn forward thì dừng cả lượt.
- Mặc định đếm pixel **ΔE2000 ≥ 2** trên phần còn lại sau khi hợp vùng che của hai ảnh. Từng ảnh phải đạt **≤ 0,1%**. Dùng `--threshold`, `--max-ratio`, `--strict` (>) hoặc `--inclusive` (≥) để đối chứng. Đọc `diff.json`, `diff.md` và `maps/*.png` khi có pixel đạt ngưỡng (đỏ, vùng che sọc xám).
- Như mốc 0d, công cụ đọc RGB theo sRGB D65, không chuyển đổi màu theo ICC của màn hình. Với PNG WebView2 có ICC, công cụ kiểm đường cong sRGB dạng tham số và ghi SHA-256 của hồ sơ. Nếu thấy `COLOR_PROFILE_CHANGED`, hãy đối chiếu môi trường trước khi kết luận về màu.
- Mỗi mask phải có `kind` thuộc danh sách `today`, `autoBackup`, `fsrsStatus`, `fsrsDock`, `fsrsCards`, `sessionUpdated`, `sessionTitle`, `date`, `time`, `weekday`, `relative`, `backupName` hoặc `ime`. Palette AVD thêm `ime` khi đo được, nếu thiếu thì ghi `NOT_MEASURED`. `MASKS_MISSING_BASE` và `MASKS_MISSING_HEAD` báo phía thiếu danh sách, coi như rỗng khi ghép. **`MASK_LARGE` khi che > 10%** cần rà, không tự làm trượt ảnh.
- Hai manifest phải ghép được **một-một** mọi mask cùng `kind`, bất kể thứ tự. Mặc định mỗi cặp cần **IoU ≥ 0,9** (diện tích giao chia cho diện tích hợp) và **từng cạnh lệch ≤ 4 pixel ảnh**. IoU bắt thay đổi lớn ở vùng nhỏ. Giới hạn cạnh bắt dịch chuyển ở dải rộng như IME mà IoU vẫn cao. Sai hình học, số lượng hoặc loại sẽ báo `MASK_CHANGED` và trả `DIFF`, kể cả khi không còn pixel lệch ngoài vùng che. Khi đó có thể không có bản đồ. `--no-masks` bỏ qua cả che và ghép mask để so ảnh gốc.
- Ngoại lệ `FSRS_LINE_WRAP` chỉ dành cho hai ô Giải thích `PASS` trên AVD phoneL 1080×2400, DPR 2,75. Hai lượt phải có `inputsVerified: true`, SHA hợp lệ, cùng seed, WebView và theme. Chỉ nhận đúng hai mask khi mép trên `fsrsStatus` và toàn bộ `fsrsDock` dịch cùng chiều đúng 16 CSS px (44 px ảnh). Đáy trạng thái, chiều ngang và cỡ dải nút giữ nguyên.
  - `same-build` (cùng ref và APK) giữ cách tính cũ. Không giới hạn vị trí pixel lệch ngoài hợp mask.
  - `cross-commit` (khác ref hoặc APK) cần `refSha` 40 ký tự hex, `apkSha256` 64 ký tự hex và mask đo trực tiếp ở từng lượt (khung `CDP target` hoặc `AX WebView`). Mọi pixel ΔE2000 ≥ 2 ngoài hợp mask phải có `x ≥ width − ceil(6 × DPR)` (x ≥ 1063) và `y < min(dockBase.y, dockHead.y)`. Chỉ một pixel ra ngoài cũng giữ `MASK_CHANGED` và `DIFF`. Thanh cuộn vẫn được tính vào tỷ lệ toàn ảnh, phải đạt `ratio ≤ max-ratio`.
  - Xem `mode` trong Markdown và `fsrsWrap` trong JSON. `dy` là độ dịch có dấu từ base sang head, `scrollbarPixels` đếm pixel ΔE2000 ≥ 2 trong dải trên. Khi từ chối, `fsrsWrapRejected` ghi `inputs` (đầu vào không hợp lệ), `geometry` (sai hình học), `pixels-outside-scrollbar` (có pixel lệch ngoài dải) hoặc `ratio` (chỉ lệch trong dải nhưng vượt `max-ratio`). Rà thanh FSRS trên PNG gốc và chạy thêm `--no-masks` kể cả khi `WITHIN`. `freeze` vẫn chỉ nhận cùng ref.
- `PALETTE_SUBPIXEL_SHIFT` chỉ xét cặp `win-<theme>-palette.png` đang `DIFF` ở ngưỡng mặc định, 1280×820, DPR 1, cùng seed, WebView2, hồ sơ màu và theme. Cả hai phải ổn định, không có animation, mask phải khớp và không chạm hộp `paletteLayout.toolbar` làm tròn ra ngoài. Hai hàng biên phải khớp dưới ΔE 2. Cả hai thân chip phải có sai khác trước khi căn và cùng khớp khi lấy mẫu head tại y−1 hoặc y+1. Vùng ngoài giữ nguyên, phải đạt ≤ 0,001 riêng và toàn ảnh sau căn cũng phải đạt ≤ 0,001.
- Với `same-build` (cùng ref và EXE), hai số đo nếu có phải trùng nhau. Sau dịch nguyên chỉ được dư ở mép chip hoặc dải phân cách dưới chip. Trên máy có DPR gốc 1,25, nếu còn dư và phép dịch nguyên đã đạt, căn riêng các mép này theo một pixel vật lý bằng nội suy dọc đối xứng 0,4 px mỗi phía. Giữ hai hàng biên gốc. Chữ và thân chip luôn so bằng dịch nguyên. `paletteShift.raw`, `integer` và `edgeDy` cho biết số gốc, số sau dịch nguyên và độ dịch viền nếu có. Bảng và bản đồ dùng số cuối. Khi thấy cảnh báo `WITHIN`, rà chữ và viền trên PNG gốc. Dùng `--no-masks` để đối chứng, tắt cả bước căn.
- Riêng cùng bản, nếu cả hai manifest cũ thiếu `paletteLayout`, cần `--palette-layout <thư mục Matrix Windows>` có số đo cùng môi trường, ref, EXE và **PNG trùng SHA-256** với một phía. Trường `paletteLayout` ở gốc `diff.json` ghi metadata manifest bổ sung kể cả khi không căn. `paletteShift.layoutSource` ghi SHA-256 manifest đã dùng hoặc `base`, `head`, `both` khi lấy trực tiếp.
- Cả hai nhánh cần DPR gốc hữu hạn, dương và trùng nhau trong `environment` của theme. Với `cross-commit` (khác ref hoặc EXE), cả hai manifest phải có số đo trực tiếp. Từng giá trị x, y, width, height của toolbar và hai chip được lệch tối đa 0,01 CSS px. Sau dịch nguyên ±1 px, thân chữ và khoảng trống phải có **0 pixel ΔE ≥ 2**. Nếu cả hộp khớp, `paletteShift.mode` là `cross-commit`.
- Nếu chỉ còn lệch ở viền và DPR gốc là 1,25, `cross-commit+edges` dùng đúng vùng và phép nội suy của `same-build`. Mỗi điểm lệch sau dịch nguyên phải có sai khác gốc ở hai hàng đang so hoặc ngay cạnh và hai khoảng màu phải giao nhau trên từng kênh RGB. Sau nội suy, số pixel lệch phải giảm, viền thẳng và dải phân cách phải khớp. Chỉ cho phép dư tại góc bo đã lệch trên ảnh gốc, có chuyển màu dọc ở cả hai ảnh và các khoảng màu nội suy giao nhau. Tỷ lệ toàn ảnh phải ≤ 0,001 cả trước và sau nội suy. Rà PNG gốc kể cả khi `WITHIN`.
- Khi giữ `DIFF`, xem `paletteShiftRejected` trong JSON và lý do trong Markdown. `custom-threshold` báo ngưỡng tùy chỉnh đã tắt căn ảnh, `icc-mismatch` báo hồ sơ màu không khớp, `cross-commit` báo không đủ điều kiện so xuyên commit. Mốc đóng băng `7bc9f36` thiếu số đo. Để kiểm riêng quy tắc này cho RM-15, dùng thêm lượt chụp EXE mốc có `paletteLayout` làm base, giữ nguyên mốc gốc.
- Mã thoát ưu tiên theo thứ tự **2** (lỗi đầu vào, loại hoặc hình học mask, SHA-256, PNG hay I/O), **3** (thiếu ảnh, trống, sai cỡ hoặc không còn pixel để so), **1** (`DIFF`), **0** (`SAME` hoặc `WITHIN`). Khi hợp các mask che kín ảnh, trạng thái riêng **`NO_UNMASKED_PIXELS`** và mã **3** được ưu tiên cả khi mask thay đổi. Tỷ lệ lệch, max và p99 là `null`.
- **RM-15 bắt buộc soát bằng mắt thanh chấm FSRS và Palette/IME trên PNG gốc** vì mask có thể che hồi quy CSS. Ở mốc `7bc9f36`, Palette AVD bị che khoảng 32–34%, Giải thích Ivory và Obsidian khoảng 10,11%. Dùng thêm `--no-masks` để đối chứng.

**Đo riêng Palette Windows (#173).** Dùng EXE CDP `7bc9f36`, cổng 9333 trống và thư mục kết quả mới. Mỗi theme có một profile riêng, mỗi mẫu mở lại Palette từ OSCE. Thêm `--dry-run` để chỉ kiểm đầu vào.

```powershell
$exe = 'D:\Dev\ash-local-archives\ui-audit-20261217\qa-builds\7bc9f36-cdp'
$dir = Join-Path 'artifacts' ("palette-" + [guid]::NewGuid())
foreach ($mode in 'probe','verify') {
    node scripts/qa/windows/probe-palette-win.mjs --qa-exe $exe --mode $mode --n 10 --out "$dir\$mode"
    if ($LASTEXITCODE -ne 0) { throw "Xem $dir\$mode\manifest.json" }
}
```

`probe` ghi các thay đổi bố cục khi mở, số animation, `DOM.getBoxModel` và layer gắn trực tiếp với toolbar và chip đầu nếu WebView2 cung cấp. Mỗi mẫu chụp CSS gốc (`before`), chờ thêm 600 ms và đo lại (`wait`), rồi chạy đường chụp của Matrix (`fixed`). `verify` chỉ chạy `fixed` trên profile mới, không bật LayerTree. Trong `frequencies`, `png` đếm SHA-256 toàn tệp, `band` đếm SHA-256 dải pixel ngang qua toolbar. Không dùng mask trong hai phép đếm. Mã 1 báo PNG `fixed` khác nhau trong cùng theme, mã 2 báo lỗi đo. Hai PNG liên tiếp trùng nhau trong một lần mở chưa chứng minh độ ổn định giữa các lần mở. Xem `profiles` để nhận diện bản sao tạm dưới `artifacts/qa-work`.

Sau khi rà PHI, PII, bản quyền và báo cáo, chỉ đóng băng vào **thư mục chưa tồn tại** trong `artifacts/` hoặc `$audit\baselines\`. Lệnh kiểm bốn manifest, cùng ref, từng cặp cùng môi trường, SHA-256 của manifest và PNG, rồi chép 72 ảnh lượt đầu, báo cáo và `diff/manifest-run2.json`. Lệnh tự xác minh lại bản chép. Mốc lịch sử có manifest lượt hai cạnh manifest lượt đầu vẫn đọc được.

`harnessSha256` ghi dấu các module chụp, các import trực tiếp và gián tiếp dưới `scripts/qa/`, script PowerShell liên quan và `package-lock.json`. `freeze` và `verify` kiểm lại hình học mask giữa hai lượt. Báo cáo mới lưu SHA-256 của `diff.md` và từng bản đồ trong `diff.json`. Với báo cáo cũ thiếu các hash này, `verify` vẫn đọc mốc đã đóng băng và in cảnh báo. Để đóng băng mốc mới từ hai lượt cũ, chạy lại `diff` trước.

Khi đóng băng mốc mới, **ghi bốn SHA-256 mà lệnh in ra vào PR hoặc README** để có căn cứ độc lập khi chạy lại `verify`. Lệnh chỉ kiểm tính nhất quán nội bộ. Đối chiếu thủ công với các giá trị đã lưu bên ngoài bộ ảnh.

**SHA-256 của mốc lịch sử `7bc9f36`** (báo cáo chưa có hash của Markdown và bản đồ)

| Tệp | SHA-256 |
|---|---|
| `win/manifest.json` | `2cdec4e178ae26cbfb2d9d0595905d9c92b45edc74b0843fb0391935282f5b89` |
| `avd/manifest.json` | `e3142b5aa9337551b019e120ac803ec128b49243f987ce5d1fb9856292846068` |
| `win/diff/diff.json` | `eccdc8d500f5ad845acfc8dde8339e94a5b631a88a04dff886d59a3842cd77f5` |
| `avd/diff/diff.json` | `cb65fa71bf241619ce47b33a74753cb41bab8b9125ba6c386aa1b4921c36901d` |

**SHA-256 của mốc `7bc9f36-r2` dùng trong lệnh `verify` bên dưới**

| Tệp | SHA-256 |
|---|---|
| `win/manifest.json` | `229fb86ad5187dfcfded2d3d5b895c68c208fa30151fef6f9f5e5dcd37d27c29` |
| `avd/manifest.json` | `c2e98d221274951292ad559cf624dffbd4dee32390184c23f3d0fcab638db926` |
| `win/diff/diff.json` | `13e2ab99b7716e80882462cc5870c6a1f950a300c47e7e3e0e879a86460104d7` |
| `avd/diff/diff.json` | `d27d16631c7cef908bc1c16135a5ad0a6cff59a208d741eb5f7fb43d69292864` |

```powershell
node $cli verify --dir "$audit\baselines\7bc9f36-r2"
if ($LASTEXITCODE -ne 0) { throw 'Mốc không toàn vẹn' }
node $cli diff --base "$audit\baselines\7bc9f36-r2\avd" --head "$out\avd1" --out "$out\raw-avd" --no-masks
if ($LASTEXITCODE -gt 1) { throw 'Lỗi đối chứng toàn ảnh' }
$dest = "$out\freeze-test"
node $cli freeze --win1 "$out\win1" --win2 "$out\win2" --avd1 "$out\avd1" --avd2 "$out\avd2" --diff-win "$out\diff-win" --diff-avd "$out\diff-avd" --dest $dest
if ($LASTEXITCODE -ne 0) { throw 'Dừng đóng băng' }
```

## Axe · Windows WebView2 và AVD (#172)

Chạy từ gốc worktree. Cài cả devDependencies của QA bằng `npm ci --prefix scripts/qa --include=dev`. Harness kiểm phiên bản rồi tiêm `axe-core@4.14.1` cục bộ qua CDP. Ứng dụng không phụ thuộc axe. Chạy riêng từng lượt để bắt đầu với kho thử sạch.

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

**Windows.** Đóng mọi `ash-app.exe`, để trống cổng 9333 của bản `7bc9f36-cdp`. Mỗi theme dùng một bản sao mới với seed synthetic tại `D:\Dev\anesthesia-study-hub\artifacts\qa-work\rm00-<UUID>`. Thư mục này chứa cả EXE, PDFium, DB và hồ sơ WebView2. Giữ riêng trên máy, không đính kèm báo cáo. Bản tự quản WebView2 đặt `webview2LegacyMigration: "empty"` trong bản sao để bỏ qua nhập hồ sơ cũ. Harness kiểm `build.json`, marker, SHA-256 của EXE, PDFium và ZIP, PID, listener loopback, profile và đúng một trang Tauri. Khi kết thúc, chờ đóng WebView2 và dừng cây tiến trình QA.

**Preflight kho trống (FU-02).** Cờ `-AxeEmptyPreflight` chạy đủ Matrix và đo riêng một lần trên Ivory. Bản sao thứ tư khởi động khi chưa có DB và ZIP. Nếu đã có ZIP nhưng thiếu DB, ứng dụng chuyển sang cứu hộ (`missing_live_database`, T55). Vì vậy harness chờ thanh điều hướng và DB mới, rồi mới chép ZIP vào `data/backups` và kiểm SHA-256 trước khi mở Cài đặt. Qua Cài đặt → Đồng bộ & Sao lưu → Sao lưu, harness mở đúng hàng ZIP, kiểm SHA-256, nhãn kho trống và không có checkbox ghi đè. Sau khi đo ở viewport 1280 × 420 CSS px, harness trả viewport rồi chọn **Giữ dữ liệu hiện tại**.

Trong `Axe-win/empty-preflight-ivory.json`, kiểm `preflight.scrollHeight > preflight.clientHeight > 0` và `preflight.ruleStatus` của `scrollable-region-focusable` trên chính `restore-preflight-body`. Các giá trị là `passes`, `violations`, `incomplete` hoặc `NOT_TESTED`. Nếu không tràn, bỏ qua quét và ghi `NOT_TESTED` cùng hai chiều cao. Khi không mở được preflight, đọc `reason` và các bước `Preflight` trong `Axe-win.json`. Các trường `nav`, `rescue`, `db` cho biết trạng thái sau khởi chạy. `matches` và `visible` mô tả phần tử được chờ khi điều hướng lỗi. Thiếu bằng chứng trên body hoặc vi phạm A trên trang preflight đều chặn lượt, tách ngoài mẫu số 36.

**AVD.** Để trống cổng 5560 và 5561. Cần `ash_audit_v030` API 35, Build Tools 35.0.0, APK QA x86_64 ký Android Debug khớp SHA-256 trong `build-<sha7>.json` và WebView đã có CDP. Harness chạy phoneL dọc 1080 × 2400 @440 dpi, font 1.0 trên overlay `-read-only -no-snapshot`. Ba theme dùng chung một lượt nạp seed qua UI. Mỗi ô kiểm AVD, foreground, PID `.w4qa`, mở forward loopback tạm và chỉ tiêm khi đúng một trang Tauri hiển thị đúng màn và theme. Luôn gỡ forward khi kết thúc phép đo trên AVD đã xác minh.

Đối chiếu `seedRestored`, `themeRestored`, `avdDisplay.restored` đều đúng trong `run.json`, `seedAdbd.uidBefore` và `uidAfter` cùng bằng 2000. Nếu có `cleanupError`, kiểm cổng, UID và màn hình trước lượt kế. **NP05J: NOT_TESTED (allowlist không có CDP)**. CLI từ chối `-Targets device` trước khi kết nối.

**Đọc kết quả.** Trong `artifacts/<ngày>/baseline/<sha7>/<uuid>/`, xem `summary.md`, `run.json` và thư mục `Axe-win/` hoặc `Axe-avd/`. Mỗi đích có 12 màn Matrix × 3 theme (Ivory, Hybrid, Obsidian). Đọc `cdpMethod` trong từng kết quả, Windows dùng `tauri-config`, AVD dùng `webview_devtools_remote_<pid>`. Khi chạy cả hai đích, chỉ Windows có phép đo `-AxeEmptyPreflight`. Mỗi ô có một `<theme>-<màn>.json`. Ô đã đo có viewport, số rule, vi phạm và mục cần rà thủ công. Mỗi rule vi phạm giữ tối đa ba mẫu, mỗi selector và `failureSummary` tối đa 200 ký tự. Không lưu ảnh, XML hay HTML trong ca Axe.

- Bảng Markdown và `summary.csv` đếm rule **A / AA / best-practice / incomplete** theo ô. Dòng `rule` cộng số ô và toàn bộ node theo ID và nhóm. Ô thiếu ghi lý do và để trống số đếm.
- Mức A gồm `wcag2a`, `wcag21a`, `wcag22a`. Mức AA dùng ba tag tương ứng đuôi `aa`. Không suy mức từ `impact`. AA và best-practice không chặn lượt. `incomplete` cần rà thủ công, kể cả khi cùng ID với một vi phạm.
- Mã **0** yêu cầu đủ 36/36 ô, không vi phạm A, đủ phép đo riêng nếu chọn và dọn dẹp thành công. Mã **1** khi thiếu bằng chứng hoặc có vi phạm A (`PRODUCT_BUG_REPRODUCED`), kể cả khi cùng lúc thiếu ô. Mã **2** khi có `HARNESS_ERROR`, bị ngắt hoặc dọn dẹp lỗi. Nếu đã phát hiện vi phạm A, ca vẫn giữ `PRODUCT_BUG_REPRODUCED`. Xem thêm `harnessError` trong kết quả và `cleanupError` của lượt. Quét tự động không thay thế kiểm bàn phím, TalkBack hoặc trình đọc màn hình thật.

## V9 nghiêm và RM08 (#174)

Chạy từng lệnh từ gốc worktree. Đóng EXE trước khi đo Windows. Harness tự mở `ash_audit_v030` API 35 trên cổng 5560. Trên NP05J, nạp `ASH_QA_DEVICE` từ môi trường riêng, mở khóa máy dọc, chọn Gboard English và dùng kho synthetic đã có của `.w4qa`. Chỉ thêm `-Seed` cho máy thật khi muốn thay kho QA qua SAF.

```powershell
. .\scripts\dev-env.ps1
$audit = 'D:\Dev\ash-local-archives\ui-audit-20261217'
$env:ANDROID_AVD_HOME = "$audit\android-avd"
$env:Path = "$env:ANDROID_HOME\emulator;$env:Path"
$qaId = 'app.anesthesiastudyhub.rs.w4qa'
$avd174 = @{ Targets='avd'; AppId=$qaId; Apk="$audit\qa-apks\7bc9f36-w4qa-x86_64.apk"; Seed=$true }
$dev174 = @{ Targets='device'; AppId=$qaId; Apk="$audit\qa-apks\7bc9f36-w4qa-arm64-v8a.apk"; DeviceConfirmed=$true }
$v9 = @{ Cases='V9'; V9Strict=$true; V9ForceStop=$true; ValidTarget=20; V9Ops=@('theme','highlight','fsrs') }

& .\scripts\qa\run-qa.ps1 @avd174 @v9
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra V9 AVD' }
& .\scripts\qa\run-qa.ps1 @dev174 @v9
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra V9 NP05J' }
& .\scripts\qa\run-qa.ps1 -Cases RM08 -Targets win -QaExe "$audit\qa-builds\7bc9f36-cdp"
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra RM08 Windows' }
& .\scripts\qa\run-qa.ps1 @avd174 -Cases RM08
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra RM08 AVD' }
& .\scripts\qa\run-qa.ps1 @dev174 -Cases RM08 -AutoRotate
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra RM08 NP05J' }
```

**V9 nghiêm** (`-V9Strict`, `--v9-strict`) chỉ chạy lượt nhanh trên `.w4qa`. Trong một lần gọi `app_process`, `V9Back` chạm đổi theme, lưu highlight hoặc chấm FSRS, đọc node AX, gửi Back, xác nhận rời foreground và dừng gói nếu bật `-V9ForceStop`. Không có lượt gọi adb xen giữa. Helper chỉ nhận node hiển thị đúng gói, lớp, nhãn và số lượng trong **300 ms từ đầu chạm**. Thiếu tín hiệu thì vòng đó là `NOT_TESTED`. Helper không gửi Back hay lệnh dừng cho vòng thiếu tín hiệu.

Helper kiểm tra foreground trước từng phím và gửi liền 2 Back từ Cài đặt hoặc sau thẻ cuối, 3 Back từ Reader hoặc phiên ôn còn thẻ. Gửi phím bất đồng bộ nên mốc nhả phím chỉ cho biết đã gửi xong. Cả hai đích đo từ đầu chạm đến mẫu `topResumedActivity` đầu tiên trong cặp xác nhận rời ASH. Chỉ nhận `0 < lastActionToExitMs ≤ 500`, không trừ sai số. Thiếu mốc hoặc quá hạn thì bù đúng thao tác tới tối đa 2×N vòng, với N bằng `-ValidTarget` hoặc `-Repeat`. Xem `v9.validRounds`, `passedRounds`, `logSources` và từng lượt trong `steps`. Kết quả lỗi sản phẩm vẫn được giữ khi chạy bù.

Trong `steps[].elapsedRealtimeNs`, các mốc là chuỗi nano giây từ `SystemClock.elapsedRealtimeNanos()`. Xem `tap` và `tapDone` cho lần chạm, `probe` và `observed` cho lần đọc AX, `back` và `done` cho Back đầu, `exit` và `exitConfirmed` cho cặp mẫu thoát, `forceStop` cho lúc gửi lệnh dừng. Mỗi phím có cặp `sent` và `done` riêng trong `backs[]`. Chỉ dùng mốc AX làm bằng chứng đã áp khi `signal.confirmed=true`.

Nếu app đã rời foreground trước phím kế tiếp, helper dừng gửi Back và báo `ASH_V9_EARLY_EXIT`. Harness loại vòng đó và chạy bù. Xem số phím thực gửi ở `backCount`, khoảng từ nhả phím trước đến nhấn phím sau ở `backGapsMs` và khoảng từ khi AX xác nhận đến khi thoát ở `appliedToExitMs`. Mốc AX chỉ để tham khảo. Harness kiểm lại foreground ngay trước khi mở lại ở cả hai chế độ nghiêm.

**Mở lại lạnh** (`-V9ForceStop`, `--v9-force-stop`) chỉ dùng cùng V9 nghiêm. Ngay khi hai mẫu liên tiếp xác nhận cùng một gói ngoài ASH, helper trên Android kiểm PID và gửi `am force-stop app.anesthesiastudyhub.rs.w4qa` nếu PID chính vẫn khớp. PID mất hoặc đổi trước lệnh là `abort`. Khoảng `exitToForceStopMs` tính từ mẫu đầu tiên đến lúc gửi lệnh trên cùng đồng hồ đơn điệu, bao gồm cả thời gian xác nhận và kiểm PID. Cần đủ mốc, **≤ 200 ms**, `reopenMode=cold` và `pidChanged=true`. Xem từng vòng ở `steps` và `v9.rounds`. Nếu vượt 200 ms, báo Lead dải đo thực tế và các vòng vượt ngưỡng trong `summary.md`. Giữ nguyên ngưỡng. Bỏ cờ này để đo mở lại bình thường.

Log bao trọn cả lần mở lại, kể cả khi khởi động lỗi. Helper ghi `forceStopEpochMs` ngay trước khi gửi lệnh. Chỉ sau khi lệnh thành công, harness tách `am_proc_died` và `am_kill` của đúng PID chính đã dừng, từ mili giây gửi lệnh trở đi, vào `forceStopDeaths` và `forceStopKills`. Dòng `ActivityManager … has died` tương ứng được tách vào `logcat.intentionalDeaths`. Vẫn tính lỗi trước lệnh, lỗi của PID khác hoặc tiến trình con và mọi `am_crash` hay `am_anr` của gói QA.

**RM08** dùng bài Thi thử 4 câu synthetic. Xem `RM08-<đích>.json` → `rm08.cells`. Windows dùng 6 bản sao seed riêng, kiểm 3 theme × 1280×820 và 1280×720, tóm tắt ở màn đầu, đúng hàng có badge, `aria-sort`, tương phản chữ ≥ 4,5 và viền thanh 0% ≥ 3. Trong RM08, `rm08.axe` vẫn ghi `NOT_TESTED`. [Ca Axe (#172)](#axe--windows-webview2-và-avd-172) quét riêng 36 ô Matrix, ngoài 6 ô DOM của RM08. Android mở lại cùng phiên trên 3 theme, kiểm thứ tự 0% → 50% → 100%, badge gộp hoặc tách và tóm tắt trước cuộn. AX không xác minh được `aria-sort`. Kiểm `rm08.themeRestore.restored`, `run.avdDisplay.restored`, `run.device.restored` và `run.device.rotationSettings.restored` khi dùng `-AutoRotate`. Đọc `summary.md` kể cả khi mã thoát 0.

## RM-07 · SYSBAR và V10 (#166)

Harness đưa SYSBAR lên đầu nhóm Android kể cả khi chọn `V10,SYSBAR` để đo lần chuyển Obsidian → Ivory đầu lượt. Hai lệnh dưới dùng APK QA `63ce0b2` của hai lượt đối chiếu `369859c`, chạy riêng từng đích. Trên NP05J, hoàn thành [checklist chuẩn bị](#checklist-chuẩn-bị-của-po-trước-khi-chạy), nạp `ASH_QA_DEVICE` từ môi trường riêng và giữ máy dọc. **`-Seed` thay kho QA bằng dữ liệu synthetic.** Sau bước nạp seed, mỗi lần xem preflight chỉ chọn đúng ZIP và SHA-256 rồi bấm **Giữ dữ liệu hiện tại**. Nếu SAF nhắc chọn tay, chọn `ash_ui_audit_seed.zip` trong Downloads.

```powershell
. .\scripts\dev-env.ps1
$env:Path = "$env:ANDROID_HOME\emulator;$env:Path"
$apkDir = 'D:\Dev\ash-local-archives\ui-audit-20261217\qa-apks'
$qaId = 'app.anesthesiastudyhub.rs.w4qa'
& .\scripts\qa\run-qa.ps1 -Cases SYSBAR,V10 -Targets avd -AppId $qaId -Apk "$apkDir\63ce0b2-w4qa-x86_64.apk" -Seed
if ($LASTEXITCODE -gt 1) { throw 'Kiểm tra lỗi harness và khôi phục AVD' }
& .\scripts\qa\run-qa.ps1 -Cases SYSBAR,V10 -Targets device -DeviceConfirmed -AppId $qaId -Apk "$apkDir\63ce0b2-w4qa-arm64-v8a.apk" -Seed
if ($LASTEXITCODE -gt 1) { throw 'Kiểm tra lỗi harness và khôi phục NP05J' }
```

### SYSBAR

- **Bước 0** đọc `dumpsys window -a` (thử thêm `window` nếu thiếu cờ) trên Obsidian và ngay sau chuyển Ivory ở Cài đặt chung. Xem `sysbar.probe` trong `SYSBAR-<đích>.json`. Chỉ nhận trường của `Window #…` khớp `mCurrentFocus` của gói QA. Lưu nguồn, dạng trường, cờ đã giải mã và frame, không lưu dump thô. Kiểm `firstSwitch` riêng với `firstAfterInstall`. Mục sau chỉ có kết luận khi trước cài chưa có gói QA, SYSBAR chạy đầu và khởi tạo đã ở Obsidian. Cài đè hay thiếu chứng cứ để `NOT_TESTED`. Không xóa dữ liệu để tạo lần đầu.
- AOSP có thể lược bỏ `apr=0`. Khi cùng đích trong lượt đã có ít nhất một cờ sáng ở dạng `apr/name`, harness chấm lại cả hai mẫu Bước 0 và những ô đã đo. Cửa sổ `.w4qa` đúng `MainActivity`, khớp focus, có một `Frames: … frame=` toàn màn hình và thiếu hẳn trường cờ được ghi `flagSource=apr-omitted-zero`, `isLight=false` cho cả hai thanh. Thiếu entry, frame sai, cờ lạ hoặc mâu thuẫn đều không đủ để suy ra 0. Cờ thiếu vẫn cho phép phát hiện lỗi điểm ảnh, ghi `FAIL` trong bảng và `PRODUCT_BUG_REPRODUCED` cho ô.
- **36 ô Matrix** gồm Tổng quan, Thiết lập, Câu hỏi, Giải thích, Tủ sách, Reader, mặt trước và mặt sau thẻ, OSCE, Cài đặt chung, Sao lưu, palette trên Ivory, Hybrid, Obsidian. Thêm Studio và preflight mỗi theme cho **12 ô RM-07** gồm Tổng quan, Reader, Studio và preflight × 3. Hai nhóm dùng chung 6 ô Tổng quan và Reader. Ba mẫu sau đóng palette kiểm lại Tổng quan. Tổng cộng 45 ảnh khi đủ. Đóng IME trước khi đo palette.
- Kỳ vọng theo `AppShell`. Nền trang Ivory sáng, Hybrid và Obsidian tối. Dialog Studio, preflight và palette có lớp che tối. Reader immersive đọc sắc độ trên thanh công cụ, mặc định Gốc theo theme, Giấy ấm sáng và Đêm OLED tối. Reader còn thanh ứng dụng dùng nền trang. Lỗi khôi phục Obsidian trong `finally` là `HARNESS_ERROR`.
- Đọc từng thanh từ `bars.status` và `bars.navigation`. Lấy trung vị RGB trong 30–70% chiều rộng thanh trạng thái, bỏ vùng camera và cutout. Thanh điều hướng dùng 10–30% và 70–90%. So dải cách mép 4–12 px bằng ΔE2000, yêu cầu ≤ 5 ở thanh trạng thái ngoài dialog. Với lớp che và thanh điều hướng, ghi ΔE để rà scrim. Icon chuẩn `#1F1F1F` khi `isLight=true`, còn lại `#FFFFFF`. WCAG CR ≥ 3:1 cho cả hai, ghi thêm ngưỡng 4,5:1 cho đồng hồ. Nếu thiếu cờ ở một trong hai mẫu Bước 0, thanh tương ứng ghi `flags=NOT_TESTED`, vẫn tính CR theo icon kỳ vọng (`iconSource=expected`). Không suy ra cờ từ ảnh. Thiếu frame, thanh cao 0 hoặc thiếu màn đều không được tính đạt.

### V10

- AVD dùng lại cấu hình IME dọc **720×1600 @320 dpi** (360 dp) và **1080×2400 @440 dpi** (392,73 dp), mỗi cỡ ở `font_scale` 1.0 và 1.3, mỗi cấu hình đủ ba theme. NP05J đo riêng **1504×2400 @360 dpi**, 668,44 dp, fs100. Xem `v10.profiles[].requested`, `actual`, `cells`. Chỉ gắn tên cấu hình khớp kích thước, dpi và font đã đọc lại. Kiểm `themeRestored`, `v10.displayRestored` (cấu hình trước ca) và `run.json → avdDisplay` (trước khởi tạo phoneL, kể cả AVD tablet).
- Trong `Studio.tsx`, sheet Điểm yếu chính là `dialog.studio-dialog`. Một lần mở đo chung mép trên ở `studio.inset` và 15 cặp bounds giữa hai ô chọn, ba chip, dòng tóm tắt ở `studio.weakspots.pairs`. Giữ thêm phép đo chip với mục đầu. Không được giao nhau. Mép trên của Studio và preflight phải cách đáy status bar **≥ 8 dp** theo `(topPx − insetPx) × 160 / dpi`, so trước khi làm tròn.
- Dưới 400 dp, ưu tiên `preflight.widths.method=cdp-dom`. AVD dùng cổng loopback tạm tới đúng `webview_devtools_remote_<pid>` của `.w4qa`, kiểm lại PID và foreground, thu hồi forward trong `finally`. Harness không bật debugging. Chỉ xét `page` hoặc `webview` có host chính xác `tauri.localhost`, bỏ qua `about:blank`. Trong trang, kiểm lại origin HTTP(S) và yêu cầu đúng một trang đang hiển thị dialog preflight cùng body. Cả hai phải có `scrollWidth ≤ clientWidth`.
- Nếu CDP không khả dụng hoặc không chọn được duy nhất một preflight, xem `widths.cdpReason` và bộ đếm `widths.cdp`. Phép dự phòng `uiautomator-bounds` chỉ kiểm các node con của dialog. `outside > 0` hoặc `horizontal > 0` báo `PRODUCT_BUG_REPRODUCED`. Khi không thấy tràn, chiều rộng vẫn là `NOT_TESTED` vì bounds không đo được `scrollWidth` của nội dung bị cắt. Ô vẫn báo lỗi sản phẩm nếu đã đo được inset sai. Không dùng dự phòng thay lỗi DOM hoặc lỗi xác minh đích. NP05J rộng 668 dp có `required=false`, không mở forward.

Đọc `summary.md` và JSON kể cả khi mã thoát 0. Mã 1 báo ca thiếu bằng chứng. Phân biệt `PRODUCT_BUG_REPRODUCED` với `HARNESS_ERROR`. Giữ ảnh và JSON trong artifacts cục bộ, quét gitleaks và rà PHI, PII, bản quyền trước khi chia sẻ.

## APK chỉ dùng trên AVD

Trên AVD, chỉ dùng `-Apk` và `-Seed` với `-Targets avd -AppId app.anesthesiastudyhub.rs.w4qa`. Mỗi lệnh mở overlay riêng nên cần cài và nạp lại seed ở mỗi lệnh so sánh. Giữa các ca, harness xác minh lại AVD rồi dừng tiến trình `.w4qa` còn chạy để phiên Gia sư của V5 không cản V10.

```powershell
. .\scripts\dev-env.ps1
$env:Path = "$env:ANDROID_HOME\emulator;$env:Path"
$dir = 'D:\Dev\ash-local-archives\ui-audit-20261217\qa-apks'
$qa = @{ Targets = 'avd'; AppId = 'app.anesthesiastudyhub.rs.w4qa'; Seed = $true }
.\scripts\qa\run-qa.ps1 @qa -Cases V11 -Repeat 10 -Apk "$dir\e7926cd-w4qa-x86_64.apk"
.\scripts\qa\run-qa.ps1 @qa -Cases V11 -Repeat 10 -Apk "$dir\c3bde5e-w4qa-x86_64.apk"
.\scripts\qa\run-qa.ps1 @qa -Cases V5 -Apk "$dir\b9a98e9-w4qa-x86_64.apk"
.\scripts\qa\run-qa.ps1 @qa -Cases V5 -Apk "$dir\c3bde5e-w4qa-x86_64.apk"
.\scripts\qa\run-qa.ps1 @qa -Cases V9 -Apk "$dir\f6f884b-w4qa-x86_64.apk" -ValidTarget 20 -V9Ops theme,highlight,fsrs
.\scripts\qa\run-qa.ps1 @qa -Cases V9 -Apk "$dir\850a35c-w4qa-x86_64.apk" -ValidTarget 20 -V9Ops theme,highlight,fsrs
.\scripts\qa\run-qa.ps1 @qa -Cases DKA -Apk "$dir\ff5e416-w4qa-x86_64.apk" -Repeat 20
.\scripts\qa\run-qa.ps1 @qa -Cases DKA -Repeat 50 -Apk "$dir\6f871a1-w4qa-x86_64.apk"
.\scripts\qa\run-qa.ps1 @qa -Cases HEAP -Repeat 5 -Apk "$dir\90af63f-w4qa-x86_64.apk"
.\scripts\qa\run-qa.ps1 @qa -Cases V9 -Apk "$dir\c3bde5e-w4qa-x86_64.apk" -Repeat 10
.\scripts\qa\run-qa.ps1 @qa -Cases V9 -Apk "$dir\049a6e2-w4qa-x86_64.apk" -Repeat 20
.\scripts\qa\run-qa.ps1 @qa -Cases V9 -Apk "$dir\6f871a1-w4qa-x86_64.apk" -Repeat 20 -V9Ops theme,highlight,fsrs
.\scripts\qa\run-qa.ps1 @qa -Cases V9 -Apk "$dir\af08d78-w4qa-x86_64.apk" -ValidTarget 20 -V9Ops theme,highlight,fsrs
.\scripts\qa\run-qa.ps1 @qa -Cases H-002 -Apk "$dir\c3bde5e-w4qa-x86_64.apk"
.\scripts\qa\run-qa.ps1 @qa -Cases H-002 -Apk "$dir\049a6e2-w4qa-x86_64.apk"
.\scripts\qa\run-qa.ps1 -Cases DIAG-EXIT -Targets avd -Repeat 3
```

Kiểm `$LASTEXITCODE` sau từng lệnh. Dừng khi khác 0. Build Tools 35.0.0 cung cấp `aapt2 dump badging` và `apksigner verify --print-certs`. Harness đối chiếu applicationId, ghim SHA-256 chứng chỉ Android Debug theo `qa-apks/build.json`, kiểm PID giữ cổng, tên AVD, API 35 và SHA-256 APK trước `adb -s emulator-5560 install -r`. Harness cũng tự đọc `build-<sha7>.json` hoặc `build.json` đặt cạnh APK để ghi `apkRefSha`, `apkBuild` và `apkSha256` vào `run.json` và `summary.md` (chỉ nhận khi `apkSha256` khớp tuyệt đối; thiếu hoặc lệch thì ghi `apkBuildWarning`, không suy đoán `refSha`). Lệnh cài mới hoặc thay bản w4qa cùng chữ ký. Harness kiểm lại versionCode sau cài.

`-Seed` cần `-Apk` w4qa đã xác minh và **AVD audit cho phép `adb root` tạm thời**. Để giữ mọi thao tác UI trong app, harness khởi chạy w4qa rồi đặt riêng ZIP synthetic vào `<filesDir>/ash_data/backups/` trên overlay tạm. Harness kiểm PID giữ cổng, tên AVD, API, đường dẫn thật, UID chủ thư mục và SHA-256 ZIP trước/sau khi đẩy. Từ chối ghi đè. Trả UID adbd trong `finally` trước khi điều khiển UI. Nếu không có quyền hoặc không trả được UID, dừng lượt. Không dùng DocumentsUI hay đọc DB Android.

Seed và HEAP dùng chung quy trình đổi UID. Sau mỗi lệnh `root` hoặc `unroot`, kể cả khi adb báo `closed`, harness chạy `wait-for-device`, kiểm chủ cổng, tên AVD, API và `id -u`. Cần hai mẫu UID liên tiếp khớp trên đúng AVD. Mỗi lệnh có tối đa 10 lần kiểm tra, chỉ gửi lại khi UID vẫn chưa đổi, tối đa 3 lần gửi. Xem `rootAttempts` và `unrootAttempts` trong `seedAdbd` hoặc `heap`. Khi image từ chối root, chỉ HEAP được thử lấy heap trực tiếp.

Seed mở Thêm → Cài đặt → Đồng bộ & Sao lưu → Sao lưu để giữ thông báo kết quả khi RM-01 đóng dialog của thanh trên. Harness chọn Khôi phục ở hàng `ash_ui_audit_seed.zip`, đối chiếu tên và phần SHA-256 ở preflight, tick nếu cần và chờ “Đã khôi phục 7 tệp.”. Xem `seedAdbd`, `appId`, `apkSha256`, `seedSha256` và `seedRestored` trong `run.json`. Harness không ghi trực tiếp `ui-prefs.json`.

Seed, V9, V11 và IME dùng chung `goHome` để đóng lớp phủ, về Tổng quan và xác minh tiêu đề hoặc nội dung trong tối đa 7 bước. Riêng V11 chỉ điều hướng lúc chuẩn bị, giữ nguyên màn sau Back để đánh giá. Khi kẹt, harness trả `HARNESS_ERROR` và lưu `home-error.png` cùng `home-error.xml` trong thư mục ca nếu còn xác minh được foreground QA. Lỗi riêng của seed dùng tên `seed-error`. XML chỉ giữ cấu trúc node của app và nhãn điều hướng cho phép. Xem cảnh báo dọn dẹp trong `summary.md` nếu có `run.cleanupError`.

## RM-03 · IME trên AVD API 35

Dùng `$dir` và `$qa` ở đoạn APK bên trên. Chạy riêng mỗi bản và đối chiếu `apkSha256` trong `run.json`. Thay `<SHA-RM03>` bằng mã bản dựng khi có APK.

```powershell
.\scripts\qa\run-qa.ps1 @qa -Cases IME -Apk "$dir\c3bde5e-w4qa-x86_64.apk"
.\scripts\qa\run-qa.ps1 @qa -Cases IME -Apk "$dir\<SHA-RM03>-w4qa-x86_64.apk"
```

Mỗi lượt dùng IME mặc định, Obsidian dọc, phoneS 720×1600 @320 và phoneL 1080×2400 @440 (360 và xấp xỉ 393 dp), mỗi cỡ ở font scale 1.0 và 1.3. Kiểm lại cấu hình và foreground toàn màn hình trước khi đo. Trước từng lệnh đổi hoặc khôi phục `wm size`, `wm density` và `font_scale`, kể cả cấu hình ban đầu, harness kiểm lại PID giữ cổng 5560, tên `ash_audit_v030` và API 35. Nếu mất đích, dừng ngay và ghi cảnh báo để Claude kiểm tra thủ công. Khi đích còn đúng, trong `finally` khôi phục và đọc lại cả override ban đầu hoặc trạng thái không có override, kể cả khi thiếu khóa `font_scale`.

- `IME-avd.csv` và `IME-avd.json` có 88 dòng dự kiến. Mỗi cấu hình đo 19 ô của mục Công thức mới, thẻ thuật ngữ và ghi chú lề trong sheet highlight, cùng ô Chiều cao ở Devine. Hệ số Devine dùng danh sách chọn. Ảnh từng bước nằm trong `IME-avd/`.
- `fieldStatus` xét đúng EditText đang focus, kích thước so với trước focus (sai số làm tròn subpixel theo DPR: `Math.max(1, Math.ceil(densityDpi / 160))`, tương đương 1 dp = 2 px ở 320 dpi và 3 px ở 440 dpi), vùng che và `gapDp = (imeTopPx − fieldBottomPx) × 160 / densityDpi` ≥ 8. Mép IME lấy từ inset đang hiển thị hoặc `mImeFrame` khớp màn hình. Thiếu bằng chứng hoặc mép mâu thuẫn thì ghi `NOT_TESTED`. Không lưu dump thô.
- Xem `buttonBounds`, `buttonState`, `buttonAbove`, `clickable` khi focus từng ô. Nếu WebView xuất đúng một nút có bounds `[0,0][0,0]`, nút nằm ngoài màn hình và không thể chạm. Thiếu node, trùng nút hoặc bounds sai định dạng vẫn là `NOT_TESTED`. Ở ô cuối mỗi form, mở lại IME, chỉ chạm nút khi còn ở trên IME và kiểm phản hồi trong `tapStatus`. Lưu highlight đóng sheet. Editor trống trên overlay QA chỉ tick ô `"Tôi đã đối chiếu nội dung với nguồn."` khi nút `"Lưu và kích hoạt"` đang chưa bật (`clickable === false`, khớp `src/features/resources/editor/Editor.tsx`), rồi đọc lại xác nhận nút đã bật để tránh bỏ tick do WebView báo `checked=false`. Devine nhập 175, để trống hệ số để kiểm phản hồi. Phép thử không đánh giá kết quả y khoa.
- Khi đổi ô, nếu ô kế tiếp bị che, harness chỉ cuộn sau khi lưu ảnh và số đo mở lại, tối đa ba lần trong vùng trên IME. Kiểm lại focus, mép IME và bounds trước khi chạm. Xem `switchStatus` và `switchReason`. Nếu chưa đổi được ô, dòng đó không thể đạt. Lỗi đã đo ở ô hoặc nút vẫn được ghi nhận.
- Sau mỗi ô, harness đóng IME nếu còn mở và giữ form cho ô tiếp theo. Khi đo xong Reader, nếu sheet còn mở, ưu tiên **Hủy** trong vùng chạm, rồi **Về tủ sách** → **Tổng quan**. Chỉ chọn **Bỏ thay đổi** ở hộp xác nhận ngay sau khi đóng nháp synthetic `qaime` hoặc `QA-…`. Trên baseline không có back-stack, Back có thể thoát app. Harness kiểm foreground trước và sau Back khi đóng IME hoặc khi dialog không còn nút.
- So ảnh trước, mở, đóng, mở lại và đổi ô. Ngưỡng cảnh báo **96 dp** giữ nguyên. Trước khi tính `blankDp`, harness loại dải cuộn cùng nội dung khi ảnh gốc có nền phẳng ít nhất cùng chiều cao và 12 dp ngay dưới mép dải khớp cả chi tiết ảnh. Có thể bỏ qua tối đa 12 dp màu ở đỉnh bị thanh trên cắt. Dải chạm đáy vùng đo hoặc khác nội dung bên dưới vẫn được tính. Riêng ảnh `closed`, harness tính thêm `scrollEndPadDp` và `blankDpAdjusted`: chỉ loại trừ dải bắt đầu dưới đáy các nút hành động cuối form (sai số làm tròn `≤ 1 dp` theo DPR), nằm trên đỉnh `Điều hướng di động` (chỉ cắt tối đa `12 dp` viền ngang phẳng + đệm trong đỉnh pill lấn qua `nav.b[1]` trên `phoneL`), không giao với node nội dung hiển thị nào (`contentClasses`, bỏ qua `Điều hướng di động` và con của nó) và `≤ 120 dp` (trên luồng Editor tương ứng `.rs-panel { padding: 12px 14px 82px; }` trong `src/features/resources/resources.css:888` cộng lề thẻ). Dải giữa nội dung, dải che node, dải phủ sâu `> 12 dp` qua `nav.b[1]` hoặc inset tồn dư `> 120 dp` vẫn bị tính vào `blankDpAdjusted` và gắn `PRODUCT_BUG_REPRODUCED`; lý do ghi rõ ở `blankNote`. Dòng tổng và dòng CSV trong `summary.md` luôn đồng bộ đủ `đạt / PRODUCT_BUG_REPRODUCED / NOT_TESTED`. Không tự đổi IME. NP05J, Gboard/Laban Key và Telex/VNI thật đều `NOT_TESTED`.

**Giới hạn của phép đo dải trắng.** Nếu ảnh tham chiếu đã có đoạn nền phẳng đủ dài và 12 dp nội dung ngay dưới cũng trùng khớp, `blankBand` có thể bỏ sót một dải trắng mới giữa trang. Khi nghi ngờ, so trực tiếp ảnh trước, mở và đóng IME. Dải chạm đáy vẫn chịu ngưỡng 96 dp.

## EXE Windows chỉ dùng cho QA

Khi WebView2 bỏ qua biến môi trường và policy, dùng bản có cổng CDP trong cấu hình Tauri. Đóng app trước khi chạy. Không phát hành hoặc mở trực tiếp EXE này.

```powershell
$builds = 'D:\Dev\ash-local-archives\ui-audit-20261217\qa-builds'
.\scripts\qa\build-qa-exe.ps1 -Ref c3bde5e
.\scripts\qa\build-qa-exe.ps1 -Ref fix/121-rm04-fsrs-preview
.\scripts\qa\run-qa.ps1 -Cases V2,V5 -Targets win -QaExe "$builds\c3bde5e-cdp"
.\scripts\qa\run-qa.ps1 -Cases V2,V5 -Targets win -QaExe "$builds\b9a98e9-cdp"
```

Với `-Ref`, script tạo worktree detached của clone cục bộ trong `artifacts/qa-cdp`, dọn worktree và overlay sau build, giữ cache Cargo riêng. Bỏ `-Ref` để dùng nguồn hiện tại kể cả thay đổi chưa commit, `refSha` khi đó là HEAD. Nếu có cấu hình OAuth cục bộ, dùng `-Ref HEAD`. Build lại cùng SHA thay bản QA trước. `build.json` lưu SHA đầy đủ, lệnh, nội dung overlay và SHA-256 của EXE cùng PDFium audit. PowerShell 5.1 cho phép stderr tiến độ của Tauri trong lúc chạy Node và kiểm mã thoát. Probe chờ tối đa 15 s, bỏ qua `CommandLine` tạm rỗng. Với EXE có dấu `legacy-prefs`, app tự quản `data/webview`. Harness vẫn đối chiếu đúng profile khi gắn CDP.

`-QaExe` nhận thư mục `qa-builds/<sha7>-cdp`. Harness kiểm marker nguồn, SHA-256 và marker của bản sao từng ca. Cổng được cố định khi build (mặc định 9333, đổi bằng `-Port`). Nếu cổng bận, ca dừng trước khi mở app. Không dùng chung với `-CdpViaPolicy`. Xem `exeKind`, `refSha`, `exeSha256`, `port` và `cdpMethod: tauri-config` trong `run.json`. Trường `sha` vẫn chỉ worktree chạy harness.

## Phạm vi an toàn

- Hồ sơ gốc là `D:\Dev\ash-local-archives\ui-audit-20261217`. Không đổi marker. Harness kiểm tra `app\ash-project-root.txt` trỏ đúng `qa-root`, kiểm SHA-256 của EXE, PDFium và `fixtures\ash_ui_audit_seed.zip`. Mỗi ca Windows mở một bản sao mới trong `artifacts/qa-work/rm00-<UUID>`, có marker riêng và dữ liệu synthetic. Các biến WebView2 chỉ truyền cho tiến trình con. Harness yêu cầu hồ sơ WebView riêng, kiểm PID, đường dẫn EXE, tiến trình WebView2 con, hồ sơ và cổng loopback trước khi gắn Playwright. Nếu runtime vẫn dùng hồ sơ chung `%LOCALAPPDATA%\app.anesthesiastudyhub.rs\EBWebView` thì kiểm tra hồ sơ có thể chặn ca đo. Cần quyền đọc Win32_Process và Get-NetTCPConnection. Hồ sơ và snapshot DB để riêng ngoài Git, không tự xóa.
- Mặc định CDP dùng `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`. Chỉ bật `-CdpViaPolicy` khi đã đóng mọi `ash-app.exe`. Không mở thêm bản khác trong lúc chạy. Harness kiểm tra tiến trình, tạm đặt giá trị `ash-app.exe` tại `HKCU:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments` và ghi `cdpMethod` là `policy-hkcu` trong `run.json`. PowerShell khôi phục giá trị và kiểu cũ khi kiểm tra xong cờ của WebView2, khi lỗi hoặc khi mất kết nối với Node. Không cưỡng bức dừng PowerShell đang giữ policy.
- Android chỉ khởi động `ash_audit_v030` tại `android-avd` trong cùng hồ sơ, API 35, cổng 5560 phải trống. Dùng `-read-only -no-snapshot -no-window` để giữ AVD. Khi không truyền APK, cần app 0.3.0/3000. Với các ca cần seed, dùng `@avd` ở trên. Mọi lệnh adb đều dùng `-s emulator-5560`. Kiểm tra PID, tên AVD, API và sách QA synthetic. Thay đổi phoneL 1080×2400 @440, font 1.0 và thao tác lưu nằm trong phiên tạm. Kết thúc theo đúng tiến trình do harness mở. Không gỡ gói hoặc xóa dữ liệu.
- **Thiết bị thật NP05J (`-Targets device`, #132):** Đã bật riêng sau khi PO xác nhận cài song song gói QA `app.anesthesiastudyhub.rs.w4qa` (không chạm app production `app.anesthesiastudyhub.rs`). Bắt buộc chạy **riêng lẻ** (`-Targets device`, không gộp `win`/`avd`), kèm cờ `-DeviceConfirmed` và biến môi trường `$env:ASH_QA_DEVICE` khớp mã băm SHA-256 của NP05J (`model=NP05J`, `API=36`, `arm64-v8a`, `1504×2400 @360 dpi`, không có `wm` override). Mọi lệnh adb đều đi qua danh sách cho phép (`assertDeviceCommand` trong `android/android-device.mjs`): cấm tuyệt đối `uninstall`, `pm clear`, `root`/`unroot`, `reboot`, `pull`, `run-as`, `wm` ghi, `settings put` ngoài ba khóa `system` gồm `font_scale`, `accelerometer_rotation` (0–1) và `user_rotation` (0–3) và mọi tham chiếu tới gói production (trừ `pm list packages` chỉ đọc). Baseline `-Targets win,avd` vẫn ghi `H-002-device` là `NOT_TESTED` (`Chưa chọn -Targets device`).

## Thiết bị thật NP05J (Android 16 · API 36 · gói `.w4qa` cài song song)

### Checklist chuẩn bị của PO trước khi chạy
1. Cắm cáp USB debug ổn định và mở khóa màn hình NP05J. Lưu nháp QA cần giữ trước khi chạy. Sau xác minh thiết bị, harness dùng `pidof` và chỉ `am force-stop app.anesthesiastudyhub.rs.w4qa` nếu gói QA đang chạy, cả khi chạy nền. Kiểm tra này diễn ra trước khởi tạo và trước từng ca.
2. Trong **Tùy chọn nhà phát triển**, bật **Duy trì chế độ thức (Stay awake)** để giữ màn hình sáng khi cắm cáp, nhất là lượt dài. NP05J có mật khẩu khóa màn hình. Khi máy khóa, `.w4qa` mất foreground. Bật **Cài đặt qua USB** nếu ROM hỏi xác nhận cài APK debug.
3. Chọn bố cục **English** trên **Gboard** cho các ca tự động để `adb shell input text` không ghép dấu vào mã QA. Riêng `IME-VI`, chọn **Tiếng Việt → QWERTY** để gõ Telex, rồi chuyển lại **English** trước khi chạy ca khác.
4. Bật **Không làm phiền (Do Not Disturb)** để tránh thông báo/overlay cắt ngang foreground guard.
5. Đặt máy hướng **dọc (`1504×2400`)**. Nếu chạy `IME` hoặc `Matrix` không kèm `-AutoRotate`, bật **Tự động xoay** trên máy rồi xoay theo lời nhắc.

### Lệnh chạy mẫu (PowerShell 5.1 — không ghi serial thật vào kho)
```powershell
. .\scripts\dev-env.ps1
# Nạp ASH_QA_DEVICE từ môi trường riêng, không in giá trị.
$apk = 'D:\Dev\ash-local-archives\ui-audit-20261217\qa-apks\2ead82c-w4qa-arm64-v8a.apk'
$dev = @{ Targets = 'device'; DeviceConfirmed = $true; AppId = 'app.anesthesiastudyhub.rs.w4qa' }

# Cài APK arm64-v8a (ký debug) và nạp seed không root qua /sdcard/Download/ + SAF
.\scripts\qa\run-qa.ps1 @dev -Cases V5 -Apk $apk -Seed

# Các ca đối chiếu W2
.\scripts\qa\run-qa.ps1 @dev -Cases V9 -ValidTarget 20 -V9Ops theme,highlight,fsrs
.\scripts\qa\run-qa.ps1 @dev -Cases V11 -Repeat 10
.\scripts\qa\run-qa.ps1 @dev -Cases H-002
.\scripts\qa\run-qa.ps1 @dev -Cases COLD-START
.\scripts\qa\run-qa.ps1 @dev -Cases PBACK
.\scripts\qa\run-qa.ps1 @dev -Cases IME
.\scripts\qa\run-qa.ps1 @dev -Cases IME-VI -ImeLayout telex
# Bỏ qua -ImeLayout vni trên Gboard của NP05J (NOT_TESTED).
.\scripts\qa\run-qa.ps1 @dev -Cases Matrix

# Chạy từng lượt riêng. Chọn sẵn tiếng Việt QWERTY Telex cho lượt IME-VI.
& .\scripts\qa\run-qa.ps1 -Cases IME-VI -ImeLayout telex -ImeAutoType -Targets device -DeviceConfirmed -AppId app.anesthesiastudyhub.rs.w4qa
& .\scripts\qa\run-qa.ps1 -Cases Matrix -AutoRotate -Targets device -DeviceConfirmed -AppId app.anesthesiastudyhub.rs.w4qa
.\scripts\qa\run-qa.ps1 @dev -Cases IME -AutoRotate
```

### Tự gõ và tự xoay trên NP05J

Cả hai cờ mặc định tắt và chỉ dùng với `-Targets device`. Chạy riêng `IME-VI` để PO chọn đúng bố cục trước khi đo. Harness không đổi IME hoặc cài đặt Gboard.

- **`-ImeAutoType` (`--ime-auto-type`)** cần ca `IME-VI` và `-ImeLayout telex` hoặc `vni`. Harness dùng `input tap` trên phím Gboard, nghỉ khoảng 150 ms giữa hai phím. Với chuỗi VNI, [`gboard-typer.mjs`](./android/gboard-typer.mjs) mô phỏng phím số bằng `input swipe` tại chỗ 700 ms trên hàng QWERTY. Harness không dùng `input text` để gõ chuỗi này.
- **Gboard trên NP05J không có VNI.** Mục Tiếng Việt chỉ cho chọn bố cục như QWERTY, Viết tay, QWERTZ… Số nhập từ `?123` không ghép dấu. `-ImeLayout vni` chỉ chọn chuỗi thử `Ga6y me6 ho62i su71c`. Ca `IME-VI` với `vni` vẫn là `NOT_TESTED`. Cần IME khác hỗ trợ VNI, chẳng hạn Laban Key (ngoài phạm vi theo PO).
- Hồ sơ `np05j-gboard-qwerty-portrait` chỉ áp dụng cho NP05J dọc 1504×2400 @360 dpi, Gboard QWERTY tiếng Việt, `imeTopPx = 1743 ± 24`. Thiếu điều kiện đo, ô chưa rỗng, sai focus hoặc không sửa được chữ hoa thì ô đó là `NOT_TESTED`. Nếu lệch văn bản, harness lưu ảnh và giá trị, kiểm lại đúng ô, xóa bằng Backspace rồi thử lại một lần. Khi màn hình hoặc IME đã đổi, harness dừng gõ vào ô đó. Khi cả hai lần đều lệch văn bản, hình học và nút có thể bị ảnh hưởng bởi chạm gợi ý. Ô ghi `NOT_TESTED` và cần PO gõ tay nếu phím tắt và IME vẫn ổn định. Lỗi phím tắt, hình học, nút bị che hoặc đổi IME vẫn được ghi nhận dù gõ lại đúng chữ.
- `IME-VI-device.json` và `IME-VI-prompts.md` ghi `inputMode` (`manual` hoặc `auto-tap-gboard`), hồ sơ và `selected_input_method_subtype` trước/sau. Mã subtype chỉ để đối chiếu. Chọn `-ImeLayout` không tự chuyển bố cục bàn phím.
- **`-AutoRotate` (`--auto-rotate`)** áp dụng cho phiên có `IME`, `Matrix` hoặc `RM08` (chỉ dọc). Harness lưu hai khóa xoay, đặt `accelerometer_rotation=0`, chọn `user_rotation=0` khi dọc hoặc `1` khi ngang và chờ kích thước hiển thị xác nhận. Trong `finally`, harness trả góc và chế độ cảm biến về giá trị gốc rồi đọc lại cả hai, kể cả khi ca đo lỗi. Xem `run.json` → `device.rotationSettings` (`original`, `after`, `restored`). Nếu thiếu giá trị gốc thì dừng trước khi ghi. Nếu mất kết nối hoặc khôi phục thất bại, đối chiếu giá trị gốc trong báo cáo và kiểm tra lại máy trước lượt tiếp theo.

### Phạm vi các ca thiết bị

- **Seed không root (`restoreSeedDevice`):** Kiểm tra SHA-256 ZIP cục bộ; chỉ đẩy lên `/sdcard/Download/ash_ui_audit_seed.zip` khi chưa có (trùng hash thì dùng lại và không xóa; khác hash thì dừng), mở `"Khôi phục từ tệp ZIP"` → `"Khôi phục…"` và tạm mở ngoại lệ foreground guard riêng cho `DocumentsUI` trong `withSafPicker` (tự tắt ở `finally`, chờ tối đa 180 s nếu cần PO chọn tay), sau đó xác nhận preflight `"Đã khôi phục 7 tệp"`. WebView 159 có thể tách `CheckBox` không nhãn và `TextView` “Tôi đã đối chiếu số liệu…” ngay bên phải trên cùng hàng. Harness yêu cầu đúng một ô, kiểm lại ZIP, 12 ký tự đầu SHA-256 và nút xác nhận đã bật. `-Seed` thay dữ liệu kho QA bằng seed synthetic.
- **`IME` trên thiết bị thật** đo 4 hồ sơ tablet (`tabletP-fs100`, `tabletP-fs130`, `tabletL-fs130`, `tabletL-fs100`, tổng 88 dòng tại `IME-device.csv`), đổi tạm `font_scale` có khôi phục và kiểm lại trong `finally`, chờ tối đa 300 s/lần xoay.
- **`IME-VI` trên Gboard** đo lần lượt `Thẻ thuật ngữ`, `Ghi chú lề`, `Tên học liệu`, `Mặt trước thẻ`, `Tìm nhanh` (Devine chỉ có ô số nên ghi `NOT_APPLICABLE`). Mặc định PO gõ `Gaay mee hooif suwcs` (Telex) để đối chiếu NFC với `Gây mê hồi sức` và xác nhận không kích hoạt phím tắt. Trong [`android-ime-vi.mjs`](./android/android-ime-vi.mjs), `fullyVisible` kiểm tra ô không bị che và chỉ so chiều cao trước/sau khi gõ vì ô `Tìm nhanh` có thể hẹp lại để nhường chỗ cho nút xóa `⌫`. Khoảng hở với IME vẫn phải `≥ 8 dp`.
- **`PBACK` (ASH-UX-074)** cần `navigation_mode == 2` (khác 2 ghi `NOT_TESTED`). Vuốt từ mép trái ở Tổng quan phải về launcher mà không crash. Nếu có lớp phủ (`Dialog` hoặc `AlertDialog`), cử chỉ chỉ đóng lớp phủ và giữ Tổng quan.
- `-OutDir` mặc định `D:\Dev\anesthesia-study-hub\artifacts`, cũng nhận thư mục `artifacts` ở gốc worktree. Không nhận đường dẫn con tùy ý hoặc junction. Mỗi lần tạo `<ngày>/baseline/<7 ký tự SHA của worktree>/<UUID>/`. SHA worktree có thể khác SHA của binary baseline `c3bde5e`.
- Khi GUI bị sandbox từ chối, có thể truyền lý do đã lọc vào biến phiên `ASH_QA_WIN_BLOCKED` để chỉ đo Win32. Tương tự, `ASH_QA_AVD_BLOCKED` chỉ ghi nhận lý do không chạy AVD. Không đặt hai biến này khi chạy nghiệm thu. Không điền đường dẫn hay thông tin cá nhân.

### Bẫy kỹ thuật trên NP05J

**WebView 159 (Android 16)** có thể trả về lớp và nhãn accessibility khác AVD. `uiautomator dump` bỏ sót `aria-label` chuyển sang `getContainerTitle()`. Với `.w4qa`, [`AxDump`](./android/AxDump.java) đọc thêm `container-title` và `pane-title`. [`parse()`](./shared/measure.mjs) lấy nhãn theo thứ tự `text` → `content-desc` → `container-title` → `pane-title`. AVD và `dumpSaf()` vẫn dùng `uiautomator dump`.

- **Matrix** gặp `AlertDialog` ở bước rời phiên thay cho `Dialog` trên AVD. [`goHome()`](./android/android-home.mjs) tìm câu “Rời phiên Gia sư?” cùng nút “Ở lại” rồi mới chọn “Về thiết lập”. Tiêu đề có thể xuống dòng hoặc nằm trên `TextView` con. Harness không tự xác nhận rời loại phiên khác. Với ghi chú, cần đủ hai `EditText` theo thứ tự ghi chú rồi thẻ trước khi bỏ nháp QA.
- **V10** chỉ nhận `AlertDialog` nhãn rỗng hoặc “Điểm yếu” khi có nút “Đóng phân tích”. Hai `<select>` có thể là `View` mang giá trị “Mọi chuyên đề” và “Mọi bài”. [`measure()`](./shared/measure.mjs) tìm các giá trị này nếu thiếu nhãn “Chuyên đề” và “Bài”.
- **IME** nhận `AlertDialog` của highlight khi có nút “Đóng khung ghi chú highlight”. Trong Editor, [`findEditorVerifyCheckbox()`](./android/android-ime.mjs) ưu tiên tìm theo nhãn. Nếu thiếu nhãn, chỉ nhận `CheckBox` duy nhất trước “Kiểm tra” và “Lưu và kích hoạt”. Giữa ô và nút kiểm tra có thể có `View` rỗng hoặc một `TextView` chứa đúng lời xác nhận, đều không bấm được. Công cụ kiểm tra tiêu đề trống và trạng thái nút lưu trước khi chạm. Khi chỉ có 17 ô trong cây giao diện, công cụ lần lượt chọn Ca 1 và Ca 2 rồi đối chiếu tiêu đề để đo đủ 19 trường.
- **Gia sư và Thi thử trên Android** nhận cả bộ đếm dạng `Câu 1/50` và ô chọn hiện tại dạng `Câu 1: Chưa trả lời`. Công cụ kiểm tra đúng câu thử trước khi chấm. Với FSRS, thông báo trợ năng tạm thời có thể lặp lại lịch hiển thị. Hai lịch khác nhau khiến phép đo dừng.
- **V11** tìm `TextView` cùng hàng bên trái “Tìm nhanh” nếu thanh tiêu đề mất nhãn. Khi thiếu tiêu đề khung ghi chú, [V11](./android/android-v11.mjs) tìm cặp “Đóng khung ghi chú highlight” và “Lưu highlight”. Với nút “Tùy chọn” mất nhãn, `findBookMenuButton()` yêu cầu đúng một ứng viên ở góc trên bên phải thẻ sách QA, đồng thời là `Button` hiển thị đầu tiên sau thẻ.
- [`dumpAx()`](./android/android.mjs) thử tối đa 3 lần, cách nhau 1,5 giây khi lỗi tạm thời (`Missing`, `ETIMEDOUT`, exit 137, lỗi cửa sổ hoặc cache AX). Sai thiết bị hoặc mất foreground thì dừng ngay.
- [`clean()`](./shared/common.mjs) dùng lookbehind âm `(?<![\w.])` để ẩn đường dẫn ổ đĩa Windows mà vẫn giữ phần `ax.jar:/system` của `CLASSPATH` và thông báo lỗi phía sau.

**V9 trên ROM ZTE/nubia.** Trong chế độ thường, sau mỗi Back, cả hai đích đều nghỉ 800 ms trước khi kiểm tra foreground. Trên NP05J, `V9Back.java` đọc `topResumedActivity` bằng `dumpsys activity activities` trên luồng nền trong khoảng nghỉ này. Khi có `backs[].waitedMs` đúng mốc Back, host bỏ qua lần chờ tương ứng. AVD chờ trên host và đo bằng `wm_finish_activity`. Khoảng cách thực giữa hai Back còn gồm kiểm tra foreground và khởi động helper.

Hai mẫu liên tiếp phải cùng chỉ một gói khác ngoài hai gói ASH. Mốc đầu là cận trên quan sát được bằng đồng hồ đơn điệu. Thiếu cặp mẫu trong 800 ms sau nhả phím thì không có mốc thoát từ thăm dò. `backs[].poll.periodMs` là khoảng lớn nhất từ lúc nhả phím đến mẫu đầu và giữa các mẫu liên tiếp. Chu kỳ nhắm tới là 50 ms ở chế độ thường và 16 ms ở chế độ nghiêm. Chế độ nghiêm đọc lại ngay khi thấy mẫu thoát đầu tiên. Khi `timingSource=topResumedActivity`, `lastBackToExitErrorMs` trong `steps` và `v9.rounds` ước tính sai số lấy mẫu bằng một chu kỳ thực đó. Không trừ sai số để xét đạt. `firstBackToExitMs` gồm cả thời gian điều hướng. Ở chế độ thường, chỉ `lastBackToExitMs` lượt nhanh chịu ngưỡng 500 ms của AC 002 (`07_CONFIRMED_FINDINGS.md`, dòng 58, RM-02).

Khi có marker, nguồn là `LOGCAT`. Nếu thiếu marker và xác nhận `main` rỗng trên NP05J, V9 đọc `events` từ lúc chạm đến hết bước mở lại. Chỉ nhận `EVENTS_ONLY` khi có ít nhất một đối chứng trong cùng cửa sổ của `.w4qa` gồm `wm_on_resume_called`, `wm_on_paused_called`, `am_focused_activity`, `wm_set_resumed_activity` hoặc `am_proc_start` đúng PID mở lạnh. Với tên lớp MainActivity dùng chung, PID gửi phải trùng PID QA. Xem số đối chứng ở `steps[].logcat.events.anchors` và `v9.rounds[].anchors`. Tệp `-events.txt` chỉ giữ mốc, tag, định danh QA đã lọc và dấu dừng chủ động.

Thiếu đối chứng thì giữ `DEVICE_LOGD_DISABLED_NOT_TESTED`, kể cả khi DropBox sạch. Vẫn ghi lỗi quan sát được, giữ `null` cho các bộ đếm chưa xác minh. Bốn bộ đếm `am_proc_died`, `am_crash`, `am_anr`, `am_kill` xét đúng tên tiến trình QA, kể cả PID khác và tiến trình con có hậu tố `:…`. FORTIFY và fatal trực tiếp vẫn là `null` ở đường dự phòng. Luôn kiểm thêm PID, `exit-info` và chỉ mục DropBox. Thiếu quyền, có bản ghi chưa xác định gói hoặc thiếu mốc thoát thì chưa đủ bằng chứng đạt.

DropBox được đối chiếu theo giờ địa phương của thiết bị, đến giây, gồm cả hai đầu cửa sổ. Cửa sổ qua nửa đêm hoặc thời gian đảo ngược cho kết quả `NOT_TESTED`.

Khi Node nhận `SIGINT` hoặc `SIGTERM`, runner ghi `run.interrupted`, dừng ở điểm kiểm tra kế tiếp và chạy các khối `finally`. Tín hiệu lần hai đặt `forceExitRequested`, hủy các khoảng chờ đo có hỗ trợ ngắt và giữ nguyên thời gian khôi phục. Runner thoát ngay sau khi dọn helper, xác nhận font và góc xoay đã khôi phục nếu có, ghi báo cáo và đợi xả stdout/stderr qua pipe. Mã thoát là 2, riêng P0 vẫn là 3. Nếu chưa xác nhận được khôi phục, runner không ép thoát. Kiểm tra các giá trị gốc trong `run.json` trước khi chạy tiếp.

**PBACK vuốt nguyên tử.** [`swipeBackFromLeftEdge()`](./android/android-pback.mjs) gửi một lệnh `input swipe` 220 ms qua `a.shell()` trong `withPredictiveBackGesture()`. Harness bỏ ảnh giữa cử chỉ vì độ trễ chụp qua USB có thể khiến Android 16 hủy Back. Kiểm tra hiệu ứng bằng mắt (`previewVisual: 'MANUAL_REVIEW'`). Chuỗi `motionevent DOWN/MOVE/UP` cũ (`fe4148a`) phải luôn nhả `UP` qua `rawAdb` kể cả khi mất foreground. `input swipe` không cần gửi `UP` riêng.

### Kết quả NP05J ngày 20/12/2026

Tiền tố `serialHash` là `36161c2c487d`. Mã lượt là 8 ký tự đầu của UUID.

| Ca | Kết quả | Bằng chứng | Mã lượt |
|---|---|---|---|
| `IME-VI` · `telex` | `PASS` | 5/5 ô, `-ImeAutoType` | `fe8065f2` |
| `Matrix` | `PASS` | 38 ảnh với `-AutoRotate`, gồm 36 ảnh dọc và 2 ảnh ngang (Tổng quan, Reader) | `a6ed00bb` |
| `IME-VI` · `vni` | `NOT_TESTED` | Gboard trên máy không có VNI | — |

## Đọc kết quả

Nếu Windows dừng lúc khởi chạy, xem bước cuối và `reason` trong JSON. Harness ưu tiên cổng 9333, chọn cổng loopback khác nếu bận, chờ tối đa 15 giây để kiểm tra `--remote-debugging-port` trên WebView2 con rồi mới gọi `/json/list`. Thời hạn chờ trang `https://tauri.localhost/` là 45 giây. Lỗi ở bước HTTP ghi cổng, phản hồi HTTP hoặc lỗi kết nối gần nhất, stderr đã lọc và mã thoát nếu EXE dừng sớm.

Trước mỗi lần mở `<AppId>/app.anesthesiastudyhub.rs.MainActivity`, harness kiểm tra tên gói. Trên AVD, trước từng lệnh nhập, phím, ảnh hoặc dump UI, harness đối chiếu Activity đang chạy với task và cửa sổ có focus trong `dumpsys window -a`. Chỉ cho phép một task QA hiển thị ở chế độ `fullscreen`. Frame của chính cửa sổ đó phải phủ màn hình 0 từ (0,0) đến kích thước hiện tại, khớp `wm size`. Helper Java kiểm lại task và frame ngay trên AVD. Split-screen, PiP, freeform, sai foreground hoặc thiếu bằng chứng đều dừng với `HARNESS_ERROR`. Sau Back về launcher, V11 chỉ ghi Activity và bỏ ảnh sau Back.

Android dùng `uiautomator dump` vào tệp riêng trên `/sdcard`, đọc bằng `exec-out cat` rồi xóa tệp tạm. Với exit 137, chỉ nhận kết quả khi stdout có `dumped to` và `saxes` đọc được XML hợp lệ có đủ nội dung của gói QA. Khi thiếu bằng chứng hoặc chưa idle, harness thử tối đa 3 lần, cách nhau 1,5 giây. Xem stderr đã lọc trong `reason` khi hết lượt.

Mở `summary.md` để so với `ui-audit-2026-12-17/08_SCREENSHOTS`, `run.json` để xem metadata và `<ca>-<đích>.json` để kiểm từng bước. Ảnh nằm trong thư mục cùng tên ca. Đường dẫn Android trong ma trận tương đối với `08_SCREENSHOTS` của audit. Ô không có ảnh tương ứng ghi `NOT_TESTED`.

| Ca | Cách kiểm |
|---|---|
| DKA | Chỉ AVD. Mỗi vòng Home phải có `wm_on_destroy_called` của MainActivity trước khi mở lại và `ActivityRequested` sau đó. Thêm hai lượt Back, mỗi lượt cần thoát foreground và có `ExitRequested: đã chặn thoát`. |
| HEAP | Chỉ AVD w4qa với APK debug-signed và seed synthetic. Sau đúng N vòng Home cùng PID, lấy heap và truy đường GC root. PASS xác nhận thu và đọc được bằng chứng, ứng dụng vẫn có thể rò bộ nhớ. |
| AX, AXPRIME | Chạy riêng từng ca trên AVD w4qa. Đối chiếu XML, ảnh và phản hồi khi mất nút sau Home. AXPRIME thêm một lần `--windows` đầu lượt. |
| Axe | Xem [hướng dẫn Axe](#axe--windows-webview2-và-avd-172). Kiểm 36 ô và bảng rule theo đích. Chỉ Windows có thêm phép đo kho trống. |
| V2 | Chạy đủ ba chuỗi `1` → `Enter` từ sidebar, palette và BODY trước các ca âm. Xem `start.focus`, `selected.focus`, `ready.focus`, `event`, `end` và `ms` trong `V2-win.json`. Các ca `-unselected`, `-ime-229`, `-ime-composing` phải giữ Bàn học và không nộp. |
| V5 Windows | Tìm theo mã hiển thị trong phiên Gia sư. Đưa QA-Q001 vào `review` qua UI, đối chứng QA-Q007 ở `learning` và Ôn thẻ. Chụp dock sau nộp, sau Tốt (3) và sau Dễ (4). Chỉ mở bản sao SQLite kèm WAL/SHM bằng `readOnly` và `query_only`. Kiểm log hiệu lực, chuỗi ghi đè và lịch thẻ. |
| V5 AVD | Chỉ w4qa có seed. Xác định QA-Q001 bằng mã hoặc toàn bộ câu dẫn synthetic trên phoneL. Chấm Dễ để chuyển từ `relearning` sang `review`. Mở phiên Gia sư mới, nộp, đọc bốn nhãn rồi chọn Tốt và Dễ. Xem 5 ảnh và `method` trong `V5-avd.json`. |
| V9 | Đối chiếu lề trái Cài đặt với ảnh audit V9-t2 và baseline. Tại x = 18 px trên phoneL, lấy 8 điểm từ 10% đến 80% chiều cao. Cần ≥ 6 điểm khớp RGB tối `#161a20` hoặc Ivory `#fbf9f5` (±4 mỗi kênh). Xem `signal` (fast), `samples` (control), `lastActionToBackMs`, `backExited`, ảnh trước chạm, ảnh mở lại và `logcat`. |
| V10 | Xem ma trận RM-07, khe ≥ 8 dp, 15 cặp bounds của header và chiều rộng DOM preflight ở mục #166. |
| SYSBAR | Xem Bước 0, 36 ô Matrix, 12 ô RM-07 và ba lần đóng palette ở mục #166. |
| V11 | Mỗi lượt kiểm một Back khi IME đã đóng. Reader phải về Tủ sách và mở lại đúng sách, đúng trang. Chọn Ở lại trong hộp xác nhận phải giữ nguyên ghi chú `QA-RM01-<lượt>`. Menu sách phải đóng tại Tủ sách. Xác nhận xóa phải biến mất và đúng thẻ phải còn. Chỉ chọn tóm tắt duy nhất trong danh sách đang thấy. Trùng nhãn sau Back thì chưa kết luận. Trên phoneL, topbar ẩn khi đang làm câu hỏi nên đổi số câu tại Thiết lập phiên học, mở Cài đặt từ topbar rồi kiểm lại màn và tóm tắt phiên. Xem từng lượt trong `V11-avd.json` và ảnh cùng tên bước. Thiếu bằng chứng ghi `NOT_TESTED`. Sai đích, mất dữ liệu hoặc về launcher ghi `PRODUCT_BUG_REPRODUCED`. |
| H-002 | Highlight mang mã ở thẻ thuật ngữ, ghi chú mang mã ở nội dung lề. Cả hai cùng dùng `libraryCreateHighlight`. Sau lưu, `PdfPageCanvas` phải có thêm một nút `Mở highlight` khớp đoạn trích. Thẻ Basic phải có thêm một thẻ trong `Quản lý thẻ` và mã mặt trước xuất hiện trong danh sách. Sau tín hiệu lưu, Back đầu tiên đo `signalToBackMs` (≤ 1 s, mục tiêu ≤ 0,5 s), rồi Back lặp tối đa 6 lần có kiểm foreground cho tới khi Activity thoát. Trước khi mở lại, chạy `am force-stop` **chỉ trên gói QA `.w4qa`** (`reopenMode: 'cold'`, xác nhận `pidChanged: true`) để đọc lại từ đĩa; gói không phải `.w4qa` ghi `reopenMode: 'warm'` và không kết luận độ bền. Nếu xác nhận mất, dừng và báo **ĐỀ XUẤT NÂNG ASH-UX-002 LÊN P0**. |
| COLD-START | Chỉ AVD với `-AppId app.anesthesiastudyhub.rs.w4qa -Apk <APK QA> -Seed`. Đổi theme `Sáng`, phông đọc `Có chân` và mục tiêu `42` mục/ngày ở tab `Lịch ôn`, chạy `am force-stop` chỉ trên gói `.w4qa`, mở lại xác nhận `pidChanged: true` và cả 3 tùy chọn còn qua UI (đọc `ui-prefs.json` là bằng chứng phụ; root bị từ chối ghi `uiPrefsFile: 'NOT_TESTED'`). Luôn khôi phục `Tối`/`Thuần tối`, `Không chân` và bỏ mục tiêu trong `finally`. |
| H-006 | Chỉ ghi work area, monitor và DPI. `NOT_TESTED` cho lượt này. Phép đo màn vật lý của RM-06 (#144) được lưu riêng. |
| H-020 | Đọc SM_DIGITIZER và SM_MAXIMUMTOUCHES, media queries, nút và keycap trước/sau phím 1 trên WebView thật. Mẫu máy lai riêng còn mở. |
| Matrix | Chụp đủ 12 màn mỗi theme, bao gồm Sao lưu. Windows dùng bản sao seed mới cho từng theme. Từ Thiết lập, bắt đầu phiên Gia sư, chụp Câu hỏi trước khi chọn, nộp một đáp án rồi chờ lời giải hiện để chụp Giải thích. Dùng ảnh phoneL dọc đã có để đối chiếu, không lấy ảnh màn trống thay trạng thái có seed. |

H-020 và Matrix tách `collection` (thu mẫu) khỏi nghiệm thu PC không cảm ứng. Nếu bất kỳ mẫu nào có `SM_DIGITIZER ≠ 0` hoặc `any-pointer:coarse`, ca nghiệm thu ghi `NOT_TESTED` và giữ nguyên ảnh, số đo. PO xác nhận desktop chuột/phím này có digitizer ảo Parsec/MuMu (193, 10), ghi nhãn `desktop-virtual-digitizer`.

**V2 Windows.** AC 005 (`07_CONFIRMED_FINDINGS.md`, dòng 97, `RM-05-focus-enter-windows.md`) yêu cầu nộp trong ≤ 200 ms và giữ nguyên mục Bàn học. Ứng dụng có thể tự chuyển focus sang đáp án A sau phím `1`. Harness giữ nguyên focus đó và kiểm lại lúc `keydown`. `performance.now()` trong WebView đo từ Enter đến khi `MutationObserver` thấy tất cả đáp án bị vô hiệu hóa. Vượt 200 ms là `PRODUCT_BUG_REPRODUCED`. Thiếu sự kiện hoặc đã nộp nhưng thiếu mốc đo là `NOT_TESTED`.

Ca chưa chọn và mã 229 dùng phím CDP tin cậy. Hai ca IME chọn A, đặt focus ở BODY để tránh click mặc định, rồi trả focus cho phần tử cũ. Ca `-ime-composing` dùng `KeyboardEvent` mô phỏng (`source=synthetic-dom`, `trusted=false`, `isComposing=true`, mã 13) để kiểm riêng nhánh này. Không phát `compositionstart` vì ứng dụng còn có cờ ghép chữ riêng. `ms` của ca âm là thời gian quan sát trên host. Telex/VNI vật lý vẫn là `NOT_TESTED`.

V5 Windows so nhãn `before` của mức vừa bấm với `saved.minutes` (due trừ review), làm tròn theo đơn vị hiển thị. Một tháng tính 30 ngày, một năm 365 ngày. Baseline báo lỗi nhãn Gia sư khi lệch hơn một đơn vị. RM-04 yêu cầu khớp sau làm tròn, đúng nút đang chọn và dòng `status` ở `idle` ghi đúng mức, khoảng ôn và ngày hẹn theo giờ máy. Nhãn ẩn trước khi bấm khiến phép đo thiếu bằng chứng (`NOT_TESTED`).

V5 AVD dùng UI vì hai APK ký debug nhưng không bật `debuggable`. Cả lần Dễ ở warmup và hai lần Tốt, Dễ ở review đều tính nghiệm thu. RM-04 yêu cầu mỗi nhãn trước khi chấm khớp lịch đã lưu trong `role="status"` (sai số tối đa một đơn vị hiển thị), đúng mức và đúng ngày AVD cộng N ngày. Baseline thiếu dòng lịch nên chỉ ghi `PRODUCT_BUG_REPRODUCED` khi nhãn trôi sau ghi đè. Thiếu bằng chứng hoặc không thấy nhãn baseline trôi thì ghi `NOT_TESTED`.

V9 thường đánh dấu logcat trước thao tác cuối và đọc sau khi mở lại, kể cả khi mở lỗi. Bộ đếm lọc theo PID và kiểm thêm `ActivityManager` theo đúng gói và PID. `abort` gồm FORTIFY, tín hiệu fatal, SIGABRT, thông báo tiến trình chết hoặc PID thay đổi. Sau tín hiệu lưu, Back lùi từng cấp về Tổng quan rồi thoát, tối đa sáu lần kể cả Back đầu. Mỗi lần đều kiểm tra foreground QA. Dừng gửi phím ngay khi Activity rời foreground, kể cả khi bản cũ thoát sau một Back. Chỉ kết luận `lostChange` khi có bằng chứng áp dụng trước Back, rời foreground và đối chiếu được khi mở lại.

V11 mở “Về kho thẻ” từ màn ôn để tránh “Quản lý thẻ này” tự cuộn đến thẻ đang ôn. Bộ đếm `Quản lý thẻ (N)` có thể nằm ngoài màn hình. Harness cuộn tối đa bốn lần, chỉ chạm nút `Xóa thẻ: <tóm tắt>` có nhãn duy nhất đang thấy (hoặc `Xóa thẻ <id>` ở bản cũ) và chừa chỗ cho xác nhận inline. Harness không chạm nút xác nhận. Xem `listScrolls`, `countBefore`, `card` và ảnh `delete-<lượt>-list.png` để kiểm tra bước chọn thẻ.

DKA, HEAP, AX và AXPRIME kiểm PID giữ cổng 5560, tên AVD và API 35 trước từng lệnh đọc, ghi và khôi phục `always_finish_activities`. Mất đích thì dừng và giữ `restored=false`.

DKA lưu `global always_finish_activities`, bật và xác nhận `setting.enabled = "1"` trước khi đo. `setting.amAlwaysFinish` ghi nhận cờ trong `dumpsys activity processes`. Ghi Settings trực tiếp không gọi [ActivityManagerService.setAlwaysFinish](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-15.0.0_r1/services/core/java/com/android/server/am/ActivityManagerService.java#L7095-L7110). Trên AVD API 35, cả 20 lượt Home cũ chỉ dừng Activity. Trong `finally`, harness trả lại giá trị cũ hoặc xóa khóa nếu ban đầu là `null`, rồi đọc lại để xác minh.

**Phép thử thay thế trên AVD.** Sau seed, dùng Back đóng Activity `singleTask` trước khi lấy mẫu đầu, kiểm PID rồi mở bằng `am start -W -f 0x50000000` (NEW_TASK và NO_HISTORY). [Android kết thúc Activity khi xuống nền](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-15.0.0_r1/services/core/java/com/android/server/wm/ActivityRecord.java#L6186-L6196). Đây là phép thử tạo lại sau finish, không kiểm tra khôi phục saved state của task cũ. Sau Home cuối mở bình thường cho hai lượt Back. Không dùng lệnh giết tiến trình.

Thiếu `wm_on_destroy_called` đúng PID của MainActivity giữa Home và mốc mở lại thì ghi `NOT_TESTED` vào `dka.notTestedRounds`. Nếu vòng khác có lỗi sản phẩm, ca vẫn báo `PRODUCT_BUG_REPRODUCED` với `dka.failedRounds` riêng. Mỗi lượt cần giữ PID, có nút ứng dụng trong WebView, ảnh có nội dung và không có FORTIFY, fatal, tiến trình chết hay ANR của gói. Mở Thư viện từ Tổng quan phải hiện sách QA synthetic do `library_list_books` trả về.

`dka.samples` ghi PID và các chỉ số ở đầu, sau nửa số vòng Home (làm tròn lên) và sau cả hai Back. Mỗi mốc gọi hai lần `dumpsys meminfo <pid>` cách nhau 500 ms. Trên API 35, [ActivityThread.dumpMemInfo](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-15.0.0_r1/core/java/android/app/ActivityThread.java#L1521-L1535) gọi `Runtime.gc()` trong app trước khi đếm. Lần hai lấy TOTAL PSS, Java Heap, Native Heap, Graphics (cột PSS trong App Summary, KiB), Views, WebViews, ViewRootImpl, AppContexts và Activities. Đếm luồng bằng `ps -T`. Không lưu dump hoặc HPROF.

Xem từng chỉ số trong `DKA-avd.json` và `summary.md`. Chỉ tính `delta` khi đủ ba mẫu cùng PID và không phát hiện đổi PID giữa các vòng. Chỉ tính `perRound` khi xác nhận tái tạo ở mọi vòng qua destroy, PID mở lại và ActivityRequested. Với `-Repeat 50`, mốc giữa là Home 25 và mẫu số tối đa là 52. Đây là số liệu của PID ứng dụng, chưa tính tiến trình renderer riêng. Mức tăng sau GC chưa xác định được đối tượng nào giữ Activity.

`blank` ghi ảnh thiếu tương phản. `missingControl` ghi thiếu nút điều hướng. Khi ảnh vẫn có nội dung mà thiếu nút, hoặc chưa gửi phím ở bước `before`, vòng đó là `NOT_TESTED` trừ khi đã có bằng chứng lỗi tiến trình. Xem `treeError` để phân biệt thiếu node với việc tìm nhãn thất bại.

**Đối chiếu cây UI trên phoneL API 35**

```powershell
. .\scripts\dev-env.ps1
$env:Path = "$env:ANDROID_HOME\emulator;$env:Path"
$apk = 'D:\Dev\ash-local-archives\ui-audit-20261217\qa-apks\f36fbec-w4qa-x86_64.apk'
$q = @{ Targets='avd'; AppId='app.anesthesiastudyhub.rs.w4qa'; Apk=$apk; Seed=$true; Repeat=25 }
.\scripts\qa\run-qa.ps1 @q -Cases AX
if ($LASTEXITCODE -gt 1) { throw 'Lỗi chạy AX' }
.\scripts\qa\run-qa.ps1 @q -Cases AXPRIME
if ($LASTEXITCODE -gt 1) { throw 'Lỗi chạy AXPRIME' }
```

Mỗi ca dùng tối đa 25 Home như HEAP, không lấy HPROF. Hai ca cùng dành 2,5 giây sau khởi tạo, chỉ AXPRIME gọi `uiautomator dump --windows` trong khoảng đó. Xem `initialMs` nếu dump kéo dài hơn. Sau mỗi vòng kiểm tra mốc 16 phút tính từ đầu lượt để dành thời gian dọn AVD. `dumps` ghi XML đã ẩn nhãn, `partial` đánh dấu thân Tổng quan rỗng hoặc mất nút dù ảnh vùng nút vẫn nguyên. `missingButtons` chỉ so các nút nằm trọn trong thân ở bước `before` với XML `reopened` cùng vòng. Bỏ qua nút bị cắt và dịch chuyển nhỏ khi vẫn có nút phủ tâm cũ. Ca thiếu bằng chứng trả mã 1, kể cả khi hồi phục sau thăm dò.

Khi ảnh có nội dung nhưng mất nút, xem `loss` và `challenge` trong JSON. Đối chiếu `windows.focusedWindow` với cửa sổ QA và kiểm tra `held` ở năm lần đọc cùng kết nối UiAutomation, mỗi lần xóa cache. Harness biên dịch helper Java với `android.jar` API 35, ưu tiên D8 từ Build Tools 36.0.0 rồi 35.0.0. JAR tạm trên AVD được dọn trong `finally`. Sau bước nạp seed, phép đo AX không cần root. Sai foreground khiến ca dừng với `HARNESS_ERROR`. ID cửa sổ accessibility có thể thay đổi giữa các lần kết nối.

Chỉ chạm Thư viện khi PID, Activity, focus và ảnh vùng ứng dụng khớp với tọa độ đã đo. `matchesShelf` so hash chính xác với ảnh kệ có sách QA đã xác minh ở vòng đạt đầu tiên. `shelfDifferentPixels` cho biết số pixel khác trong 2.376.000 pixel vùng ứng dụng. Chỉ số này giúp đọc ảnh, không thay điều kiện chạm hoặc biến lần mất nút thành đạt. `afterWindows` và `afterHeld` kiểm tra node sách. Nếu cây trở lại trước chạm, kiểm tra cách lấy mẫu. Nếu kệ hiện đúng mà cả hai kênh vẫn thiếu node, kiểm tra accessibility của WebView. Chỉ một ảnh bất động hoặc một lần không tái hiện chưa đủ chứng minh nguyên nhân. Đây là phép đo UiAutomation, không kiểm chứng trực tiếp TalkBack.

**HEAP để truy nguồn giữ Activity.** Chạy riêng lệnh HEAP ở mục APK. Sau Back chuẩn bị, harness dùng lại N vòng Home của DKA, bỏ hai Back đối chứng rồi lấy mẫu GC hai lần như trên. Do có Back chuẩn bị, số Activity cũ có thể lớn hơn N. Nếu thiếu destroy, WebView hoặc PID ổn định, harness dừng trước khi lấy heap.

Harness đối chiếu PID giữ cổng, tên `ash_audit_v030` và API 35, lưu UID của adbd trong `HEAP-avd.json`. Nếu chưa có quyền root, chỉ thử `adb -s emulator-5560 root` trên AVD này. Khi image từ chối, harness vẫn thử `am dumpheap` trực tiếp. Xem `heap.uidBefore`, `uidDump`, `uidAfter`, `direct` và `reason` nếu lỗi. Harness từ chối ghi đè `/data/local/tmp/ash.hprof`, chờ ba mẫu kích thước dương bằng nhau, đối chiếu số byte sau pull, dọn tệp tạm và trả adbd về UID ban đầu trong `finally`. Nếu tiến trình host bị ngắt đột ngột, cần kiểm tra trạng thái AVD trước khi dùng lại.

Trong thư mục lượt, `HEAP-avd/ash.android.hprof` là bản gốc và `HEAP-avd/ash.hprof` là bản chuẩn do `platform-tools/hprof-conv.exe` tạo. Dự trù dung lượng cho cả hai tệp và RAM cho Buffer cùng chỉ mục Node. **Chỉ dùng dữ liệu synthetic, giữ cả hai tệp ở artifacts cục bộ, tuyệt đối không đưa HPROF vào Git hoặc Issue.**

Phân tích lại ngoại tuyến bằng `node scripts/qa/android/hprof-roots.mjs <đường-dẫn-ash.hprof> [đường-dẫn-ash.android.hprof]`. Lệnh ghi lại `hprof-roots.json` và `hprof-roots.md` cạnh bản chuẩn. Nên truyền cả hai tệp của cùng một lượt như harness. Trong test tổng hợp, `hprof-conv` chuyển cả `UNREACHABLE` thành `ROOT_UNKNOWN`. Bộ phân tích đọc cạnh từ bản chuẩn và dùng nhãn từ bản Android để loại gốc giả này. Nếu chỉ có bản chuẩn, kiểm tra cảnh báo trong Markdown.

JSON liệt kê các lớp con của Activity và WebView. Loại Activity duy nhất có `mResumed` và chưa bị hủy, hoặc Activity duy nhất có `mDestroyed=false`. Nhận diện WebView qua `mWebView`/`webView` hoặc `mContext` qua `mBase`. Nếu chưa xác định đủ cặp, ca ghi `NOT_TESTED` và cảnh báo trong Markdown. BFS đa nguồn bỏ cạnh `referent` của WeakReference, SoftReference, FinalizerReference và PhantomReference. Mỗi `instances[].path` có ID, lớp và cạnh đi vào từng nút. `null` nghĩa là chưa thấy đường mạnh trong đồ thị đã lọc. Markdown lấy 5 chuỗi phổ biến nhất, gộp các chỉ số mảng thành `[]`. Một đường ngắn nhất chỉ cho biết tham chiếu tại thời điểm dump.

DIAG-EXIT ghi PID và TID vào `exit-N-threads.txt` và các frame native vào `exit-N-debuggerd.txt` trước một Back. Sau 5 giây, harness ghi logcat và `exit-N-exit-info.txt`. Mỗi vòng cần ít nhất một frame có địa chỉ PC và module, một dòng QA sau marker và một bản ghi `ApplicationExitInfo` đúng PID, đúng process, có mã lý do và thời gian khớp lượt Back theo đồng hồ AVD. Thiếu bằng chứng nào cũng ghi `NOT_TESTED`, kể cả khi logcat có dấu hiệu crash. Xem `debuggerdError`, `exitInfoError` và `exitReason` trong JSON. Khi đủ bằng chứng, các mã lỗi như CRASH (4), CRASH_NATIVE (5) và ANR (6) vẫn báo lỗi sản phẩm dù logcat chỉ ghi `onPause`. Mã chưa xác định không thể đạt.

DKA, AX, AXPRIME, HEAP, DIAG-EXIT và V9 chỉ lưu mốc của lượt đo và các mẫu đã định nghĩa cho `AshLifecycle`, hai tín hiệu DKA của `RustStdoutStderr`, sự kiện `wm_*` đúng component, `ActivityManager` và `ActivityTaskManager` đúng gói, `am_anr` và `am_crash` đúng PID và gói, cùng lỗi `DEBUG`, `libc`, `AndroidRuntime` và `chromium` đã đối chiếu PID QA. Bỏ tag và thông điệp ngoài danh sách. Với logcat, danh sách luồng, stack, ndk-stack và exit-info, chỉ dựng lại các trường cho phép, thay phần dư bằng `[omitted]` rồi lọc bí mật lần nữa trong RAM. Giữ log cục bộ, quét gitleaks và rà PHI, PII, bản quyền trước khi chia sẻ.

Khi có crash dump, `-SymDir` trỏ thẳng tới thư mục chứa các tệp `.so` chưa strip cho ABI đang đo. Harness dùng `llvm-readelf` của NDK r28 để đối chiếu Build ID trong frame, chạy ndk-stack khi khớp rồi lưu `*-ndk-stack.txt`. Xem kết quả hoặc lý do bỏ qua tại `steps[].symbols`.

**V9 và AC #118 trên AVD.** Nạp `. .\scripts\dev-env.ps1` để dùng JDK, SDK 35 và D8. Mỗi vòng chạy một lượt `fast` lần lượt theo `-V9Ops`. Với `-Repeat 20 -V9Ops theme,highlight,fsrs`, có 7 vòng theme, 7 highlight và 6 FSRS. Ở chế độ thường, chỉ theme kèm `control` chờ 15 s, không tính đối chứng vào 20 lượt nhanh. Có thể chạy riêng từng thao tác. Số vòng phải đủ cho mọi thao tác đã chọn.

`-ValidTarget N` (1–100, V9 trên AVD hoặc thiết bị thật) thay số vòng cố định của V9 bằng mục tiêu N vòng hợp lệ. Sau mỗi vòng thiếu, harness thêm đúng thao tác đó vào cuối lịch, tối đa 2×N vòng. Với ba thao tác trên và N = 20, cần đủ 7 theme, 7 highlight và 6 FSRS trong tối đa 40 vòng. `v9.repeat` ghi số vòng đã chạy, `validTarget` và `maxRounds` ghi mục tiêu và trần. Vòng thiếu vẫn là `NOT_TESTED` trong báo cáo. Nếu chạm trần mà chưa đủ, ca cũng là `NOT_TESTED`. Lỗi sản phẩm ở bất kỳ lượt nào vẫn được ưu tiên và mất highlight vẫn dừng ngay.

Harness biên dịch `V9Back.java` một lần, dùng JAR tạm trên AVD do harness mở và dọn sau ca. Trong `fast`, ngay sau khi nhả chạm, một luồng UiAutomation làm mới cây AX và đếm node hiển thị đúng gói, lớp và nhãn. Chỉ nhận mẫu đã đọc xong trước Back. `signal` ghi nhãn hoặc loại tín hiệu, số khớp, lần đọc và thời gian. Ở chế độ thường, luồng gửi Back chờ đến khi khớp hoặc tới mốc 440 ms từ đầu chạm. Thiếu tín hiệu vẫn kiểm thoát và logcat. [V9 nghiêm](#v9-nghiêm-và-rm08-174) giới hạn AX ở 300 ms và chỉ gửi Back khi đã khớp. Hai ảnh bắt buộc cho lượt đạt là `before` và `reopened`. Riêng `control` có thêm ảnh `applied` trước Back.

Xem các mốc `tap`, `backs` và `elapsedRealtimeNs` trên AVD. `lastActionToBackMs` (cũng ghi `toBackMs`) tính từ chạm đến Back đầu. `backDoneMs` tính đến khi nhả phím đó. Khi không bật `-V9Strict`, cả fast và control đối chiếu epoch trên AVD với một sự kiện `wm_finish_activity` đúng component trước lần tạo Activity tiếp theo. `lastActionToExitMs` gồm toàn bộ thời gian từ chạm đến finish. Chỉ `lastBackToExitMs` của lượt nhanh chịu ngưỡng 500 ms. Thiếu hoặc trùng mốc finish, thời gian đảo ngược hay đồng hồ lệch quá 5 ms giữa chạm và Back cuối đều loại lượt khỏi mẫu hợp lệ.

- **Theme** cần nền tối ban đầu. Trong `fast`, dòng “Lựa chọn này có hiệu lực khi chuyển sang giao diện tối.” phải chuyển từ vắng mặt sang hiển thị đúng một lần trước Back. `SettingsView` chỉ hiện dòng này ở theme sáng. Đối chứng 15 s đo màu Ivory. Cả hai đều đọc lại màu Cài đặt khi mở lại.
- **Highlight** dùng form H-002 với mã riêng, đếm thêm một nút lề đúng đoạn trích trước Back rồi kiểm mã và tổng số khi mở lại. Nếu UI xác nhận mất, ghi `PRODUCT_BUG_REPRODUCED`, bật P0 và dừng ngay, kể cả khi thiếu logcat. Vòng thiếu logcat hoặc có ANR không tính vào `validRounds`. Ca H-002 độc lập vẫn giữ lịch 10 lượt mỗi loại.
- **FSRS** bấm Tốt và kiểm dòng `role="status"` giảm đúng một thẻ. Với thẻ cuối, cần cả “Đã ôn xong các thẻ đến hạn” và “Ôn tập (0)”. Khi mở lại phải đối chiếu được số thẻ. Nếu Back chỉ về kho thẻ và app vẫn ở foreground thì vòng đó chưa kết luận, kể cả khi đã thấy số thẻ giảm. Khi hết thẻ đến hạn, tạo một thẻ Basic synthetic qua UI và xác nhận mặt trước trước khi chấm. Phép đo dựa trên UI, không đọc DB Android.

Ở chế độ thường, `summary.md` và `v9.byOp` tách vòng ngoài ngưỡng nhắm (trên 500 đến 1.000 ms) và không hợp lệ (trên 1.000 ms). Cả hai đều không tính vào mẫu đạt. `v9.validRounds` đếm vòng nhanh ≤ 500 ms có đủ bằng chứng, kể cả lỗi sản phẩm đã đối chiếu. `passedRounds` chỉ đếm vòng hợp lệ đạt mọi bước. Xem chi tiết ở `v9.rounds`, `v9.byMode` và `steps`. Một lượt có `abort`, `lostChange` hoặc ANR vẫn báo `PRODUCT_BUG_REPRODUCED` dù quá giờ hoặc thiếu ảnh vì app chết. Nếu thiếu bằng chứng hoặc quá ngưỡng mà chưa thấy lỗi, ghi `NOT_TESTED`.

H-002 tính `signalToBackMs` từ lần đầu harness đọc được cây UI có tín hiệu đến khi lệnh Back trả về, gồm cả chụp ảnh. Ngưỡng ≤ 1.000 ms, mục tiêu ≤ 500 ms. UI có thể đã đổi trong lúc chờ `uiautomator`. Xem thêm `tapToSignalMs` và `tapToBackMs` tính từ lúc bấm Lưu. Sau 3 cây không có tín hiệu, chỉ dừng loại đó và ghi `NOT_TESTED` cùng lý do trong `trials`. Hai loại còn lại tiếp tục. Thiếu tín hiệu, quá ngưỡng, danh sách chưa đủ hoặc Back chưa thoát thì không kết luận mất.

`PASS` yêu cầu đủ chứng cứ cho ca. DKA và V9 vẫn báo `PRODUCT_BUG_REPRODUCED` khi đã phát hiện lỗi nhưng app chết trước ảnh mở lại. Mã thoát 0 khi thu đủ kết quả và không có vi phạm A của Axe, 1 khi còn ca `NOT_TESTED` hoặc Axe phát hiện vi phạm A, 2 khi có `HARNESS_ERROR` hoặc lỗi dọn tiến trình, 3 khi phát hiện mất nội dung đã xác nhận lưu. Chạy `-Baseline` có thể trả 1 khi có ca nằm ngoài đích đã chọn hoặc cần đo riêng.

Chạy `gitleaks dir --no-banner --redact <thư-mục-lượt>` rồi xem thủ công ảnh và JSON để loại PHI, PII, đường dẫn cá nhân và nội dung có bản quyền trước khi chia sẻ. Không commit DB, ảnh hay log. Nếu lỗi ở bước chạy, giữ nguyên thư mục lượt và chạy lại vào lượt mới.
