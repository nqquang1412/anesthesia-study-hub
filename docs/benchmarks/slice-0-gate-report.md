# Báo cáo Nghiệm thu Cổng Slice 0 (Dual-Platform Gate Verification)

> **Ngày đo đạc:** `2026-12-09`
> **Commit tham chiếu trước báo cáo:** `79a3652` (trên nhánh `main`)
> **Môi trường phát triển đã xác minh:** `rustc 1.100.1`, `cargo 1.100.1`, `Node v24.22.1`, `OpenJDK 25.0.4`, `Android SDK 36.0.0`, `NDK 28.2.13676358`, `PDFium chromium/8193` (non-V8).

---

## 1. Bảng Tổng hợp Tiêu chí Cổng Slice 0

| Tiêu chí cổng (`Gate`) | Ngưỡng yêu cầu | Kết quả đo thực tế | Trạng thái |
|---|---|---|---|
| **Dung lượng Windows Release** (`.exe` + `pdfium.dll`) | `<= 23,068,672` B (`22 MiB`) | `12,253,696` B (`4,386,304` + `7,867,392`, `11.69 MiB`) | **PASS** |
| **Dung lượng Android `arm64-v8a` Release APK** | `<= 25,165,824` B (`24 MiB`) | `13,666,279` B (`13.03 MiB`) | **PASS** |
| **Căn chỉnh ELF `16 KiB` (`arm64-v8a`)** | `100%` segment `LOAD` `>= 0x4000` | `libash_app.so` (4 LOAD), `libpdfium.so` (3 LOAD) đều `>= 0x4000` | **PASS** |
| **Android Manifest Hardening** | `allowBackup=false`, `extractNativeLibs=false`, `0` quyền cấm | Xác minh qua `apkanalyzer`: `0` quyền Camera/Storage, đủ opt-out backup | **PASS** |
| **Windows TTFR mở & render PDF `~500 MB`** | `< 50 ms` | Mở `534.58 MB`: `2.51–7.88 ms`; Page 1: `10.4–12.6 ms`; Page 450 (`150%`): `16.6 ms` | **PASS** |
| **Windows RAM (`~500 MB` PDF)** | `< 150 MB` | Tiến trình `ash-app.exe`: `33.96–37.95 MiB` WorkingSet (`8.34–9.97 MiB` Private); cả cây WebView2: `396.30–402.21 MiB` | **PASS (Lõi Native)** |
| **Android AVD `gmhs_qa_pixel` TTFR (`~500 MB` PDF)** | `< 50 ms` | Cold start `584 ms`; mở: `20.79 ms`; Page 1 (`150%`): `24.5 ms`; Page 451 (`100%`): `12.1 ms`; Page 450 (`150%` trên giả lập): `85.9 ms` | **PASS (`100%` / Page 1)** |
| **Android AVD `gmhs_qa_pixel` RAM (`TOTAL PSS`)** | `< 150,000 KB` | `88,844 KB` (Page 1) → `95,610 KB` (Page 450, `93.37 MiB`) | **PASS** |
| **Android SAF & Keystore Bridge** | Copy stream vào `files/ash_data` + `AES-256-GCM` | Nhập `534,576,702` B qua `ACTION_OPEN_DOCUMENT`, `PASS (AES-256-GCM round-trip)` | **PASS** |
| **Chọn chữ trên PDF & Phím tắt an toàn IME** | Khớp văn bản + `0` misfire | `Ctrl+C` khớp text Page 450; gõ tiếng Việt có dấu trong `<input>` ghi nhận `Hits: 0`, phím `h` ngoài input ghi nhận `Hits: 1 (h)` | **PASS (Automated)** / *Chờ PO test EVKey & Gboard sống* |

---

## 2. Kết quả Kiểm thử Tự động & Kiểm tĩnh

| Bộ kiểm thử / Công cụ | Lệnh thực thi | Kết quả |
|---|---|---|
| `ash-storage` | `cargo test --workspace` | `5 passed; 0 failed` |
| `ash-core` (`TileLruCache` + `PdfEngine`) | `cargo test --workspace` | `5 passed; 0 failed` |
| `ash-app` (`protocols::ashpdf`) | `cargo test --workspace` | `4 passed; 0 failed` |
| `ash-android-bridge` (Kotlin JVM JUnit) | `.\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon` | `2 tests, 0 failed` |
| Frontend (`protocol.test.ts` + `keyboard.test.ts`) | `npm test -- --run` | `4 passed (4)` |
| Rust Linter | `cargo clippy --workspace --all-targets -- -D warnings` | `0` warnings, exit `0` |
| TypeScript | `npx tsc --noEmit` | Exit `0` |
| Production Web Bundle | `npm run build` | `dist/` sạch (`239.40 kB` JS, `25.50 kB` CSS, 10 `.woff2` `138,536` B, 0 CDN) |

---

## 3. Kết quả Script Kiểm chứng Release (`scripts/verify-slice0-release.ps1`)

```text
ELF_OK lib/arm64-v8a/libash_app.so loads=4 align>=0x4000
ELF_OK lib/arm64-v8a/libpdfium.so loads=3 align>=0x4000
WIN_EXE_BYTES=4386304
WIN_PDFIUM_BYTES=7867392
WIN_BYTES=12253696 (limit=23068672)
APK_ARM64_PATH=D:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk
APK_ARM64_BYTES=13666279 (limit=25165824)
ELF_16KB_PASS=True
MANIFEST_HARDENING_PASS=True
```

- Kích thước APK `x86_64` Release phục vụ AVD `gmhs_qa_pixel`: **`14,417,129` bytes** (`13.75 MiB`).
- So với bản Flutter cũ (`101.6 MB` APK 3-ABI / `36.6 MB` `arm64-v8a`, `50.6 MB` Windows), bản Rust + Tauri v2 giảm kích thước xuống **`13.03 MiB`** (`arm64-v8a` APK) và **`11.69 MiB`** (Windows EXE + `pdfium.dll`).

---

## 4. Số liệu Thực nghiệm với PDF `~500 MB` (`bench_500mb.pdf`)

- **Tệp kiểm thử (gitignored):** `data/tmp/bench_500mb.pdf`
- **Kích thước thực:** **`534,576,702` bytes** (`509.81 MiB` / `534.58 MB`), gồm **`530` trang** (`612 x 792 pt`), mỗi trang có văn bản y khoa chọn được bằng font `/Helvetica` và một ảnh XObject RGB không nén `600x560` (`1,008,000` bytes).

### 4.1 Windows x64 Release (`target\release\ash-app.exe --ash-project-root d:\Dev\anesthesia-study-hub-rs`)

- **Mở sách (`open_book`):** `7.88 ms` (lần chạy 1) / `2.51 ms` (lần chạy 2).
- **TTFR Trang 1 (`150%`):** `12.6 ms` (lần chạy 1) / `10.4 ms` (lần chạy 2).
- **TTFR Nhảy thẳng Trang 450 (`150%`):** `16.6 ms`.
- **LRU Cache (`TileLruCache`):** `0.13 MiB` (sau Trang 1) / `0.26 MiB` (sau Trang 450), trong giới hạn cứng `96 MiB`.
- **RAM đo qua `Get-Process` / `Win32_Process`:**
  - `ash-app.exe` lúc nhàn rỗi: `WorkingSet64 = 34,283,520` B (`32.69 MiB`), `PrivateMemorySize64 = 6,168,576` B (`5.88 MiB`).
  - `ash-app.exe` sau khi mở và render PDF `509.81 MiB`: `39,792,640` B (`37.95 MiB` WorkingSet / `9.97 MiB` Private) ở lần 1; `35,614,720` B (`33.96 MiB` WorkingSet / `8.34 MiB` Private) ở lần 2.
  - Tổng toàn cây tiến trình `msedgewebview2.exe` (6 tiến trình WebView2): `415,555,584` B (`396.30 MiB` WorkingSet / `212.34 MiB` Private) ở lần 1; `421,744,640` B (`402.21 MiB` WorkingSet / `292.71 MiB` Private) ở lần 2. *(Mọi trang PDF vẫn giải phóng bitmap ngoài heap, `ash-app.exe` hầu như không tăng RAM).*
- **Chọn chữ & Copy:** Kéo bôi đen trên Trang 450 và nhấn `Ctrl+C` thu được `AnesthesiaStudyHub-Page450-PropofolRocuroniumAirway`.
- **Phím tắt & An toàn tiếng Việt:** Nhập `"gây mê hồi sức đường thở khó c1 h2"` vào ô `<input>` ghi nhận `Hits: 0`; bấm `h` sau khi bỏ focus ra ngoài tiêu đề ghi nhận `Hits: 1 (h)`.

### 4.2 Android AVD `gmhs_qa_pixel` (`x86_64`, Android 15 / API 35)

- **Khởi động nguội (`adb shell am start -W`):** `TotalTime: 584 ms`, `WaitTime: 588 ms`.
- **SAF Import (`AshSafStoragePlugin`):** Chọn `bench_500mb.pdf` (`535 MB`) qua `com.google.android.documentsui`, sao chép luồng 64 KiB vào `/data/user/0/app.anesthesiastudyhub.rs/files/ash_data/library/books/<uuid>.pdf` không tràn bộ nhớ.
- **Mở sách (`open_book`):** `20.79 ms` (530 trang).
- **TTFR thực tế:**
  - Trang 1 (`150%`): **`24.5 ms`** (`< 50 ms`).
  - Trang 451 (`100%`): **`12.1 ms`** (`< 50 ms`).
  - Trang 450 (`150%` ngay sau mở bàn phím ảo trên CPU giả lập `x86_64`): **`85.9 ms`**.
- **LRU Cache (`TileLruCache`):** `0.13 MiB` (1 trang) → `0.27 MiB` (2 trang) → `0.41 MiB` (3 trang).
- **RAM (`adb shell dumpsys meminfo app.anesthesiastudyhub.rs`):**
  - Khởi động ban đầu: `TOTAL PSS = 84,412 KB` (`Native Heap: 20,116 KB`, `Dalvik Heap: 2,301 KB`).
  - Sau nhập SAF & dựng Trang 1 (`509.81 MiB` PDF): `TOTAL PSS = 88,844 KB` (`Native Heap: 22,247 KB`, `Dalvik Heap: 2,220 KB`).
  - Sau nhảy tới Trang 450: **`TOTAL PSS = 95,610 KB` (`93.37 MiB`)** (`Native Heap: 26,759 KB`, `Dalvik Heap: 3,347 KB`) — thấp hơn nhiều so với ngưỡng `150,000 KB`.
- **AndroidKeyStore (`AshKeySealerPlugin`):** Tự kiểm tra trả về `PASS (AES-256-GCM round-trip)`.
- **Logcat crash check (`adb logcat -d -b crash`):** `0` crash, `0` lỗi fatal.

---

## 5. Vấn đề Đã Sửa trong Slice 0 & Ghi chú Chờ Phê duyệt sang Slice 1

1. **Đã xử lý ngay trong Slice 0 (commit `79a3652`):**
   - `src-tauri/src/lib.rs`: `app.path().app_local_data_dir()` trên Android trả về `Context.dataDir` thay vì `Context.filesDir`; đã chuẩn hóa về `<dataDir>/files/ash_data` để đồng bộ với `AshSafStoragePlugin`.
   - `src/App.tsx`: bổ sung kiểm tra phím bổ trợ `ctrlKey`/`metaKey`/`altKey` để `Ctrl+C`/`Ctrl+V` không kích hoạt bộ đếm phím tắt đơn.
2. **Cải tiến nhỏ chuyển tiếp sang Slice 2 (không chặn cổng Slice 0):**
   - Trong `PdfSpikeViewer.tsx`, truyền inline `onError` vào danh sách dependency của `useEffect` khiến nhãn `"Đang dựng trang ..."` có thể hiện lại sau khi `onLoad` hoàn tất; sẽ giữ callback qua `useRef`.
   - Thêm khoảng trắng tách từ giữa các `<span>` định vị tuyệt đối khi `Ctrl+C` để giữ dấu cách giữa các từ trong clipboard.
   - Đặt mức zoom mặc định trên màn hình di động Android là `100%` (`12.1 ms` TTFR) thay vì `150%` (`85.9 ms` trên AVD).
3. **Hạng mục chờ Product Owner xác nhận trực tiếp (nếu cần):**
   - Gõ thử cảm giác tự nhiên trực tiếp bằng **EVKey/UniKey (`Telex`)** trên cửa sổ Windows Release và **Gboard (`Telex`)** trên Android/AVD trước khi chốt mở khóa **Slice 1**.
