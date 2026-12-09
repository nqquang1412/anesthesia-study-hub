# Slice 0: Nền tảng Tauri v2 + Spike Kiểm chứng Rủi ro 2 Nền tảng Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng và kiểm chứng thực nghiệm nền tảng đa nền tảng Rust + Tauri v2 + React 19 + `PDFium` cho `anesthesia-study-hub-rs` trên Windows x64 và Android (`arm64-v8a` + AVD `x86_64`), chứng minh `TTFR < 50 ms` và `RAM đỉnh < 150 MB` khi mở PDF `~500 MB`, chọn chữ chuẩn xác trên lớp chữ trong suốt, gõ tiếng Việt `Telex` an toàn với `UniKey`/`Gboard`, căn chỉnh `16 KiB` ELF và đạt ngưỡng dung lượng Release (`<= 24 MB` APK / `<= 22 MB` Windows) trước khi mở khóa Slices 1–4.

**Architecture:** Tổ chức Cargo Workspace tách biệt hoàn toàn logic thuần Rust (`crates/ash-storage`, `crates/ash-core`) khỏi Tauri v2 host (`src-tauri`) và plugin Kotlin tối thiểu cho Android (`crates/ash-android-bridge`), kết hợp giao diện spike React 19 + TypeScript + Tailwind CSS v4 (`src/`). `PdfEngine` cô lập mọi lời gọi `PDFium` (`!Send`) trên một luồng OS chuyên biệt (`ash-pdfium-worker`) với pool tối đa `2` tài liệu mở đồng thời và bộ nhớ đệm LRU cứng `<= 96 MiB`, phát ảnh trang PDF dạng PNG qua Custom URI Protocol bất đồng bộ `ashpdf` (`https://ashpdf.localhost/render/{book_id}/{page_index}?scale={scale}`) không dùng Base64 qua IPC JSON.

**Tech Stack:** Rust `1.100.1` (`tauri 2`, `pdfium-render 0.9`, `image`, `lru`, `crossbeam-channel`, `serde`, `thiserror`, `uuid`, `tokio`, `http`), React 19, TypeScript, Tailwind CSS v4, Vite, Vitest, Kotlin + Android SDK `36.0.0` + NDK `28.2.13676358` + JDK `25`.

**Spec:** [docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md](../specs/2026-12-09-anesthesia-study-hub-rs-design.md) *(Lưu ý `Scope Check`: Dự án gồm 5 lát cắt dọc nên được tách thành 5 bản kế hoạch triển khai tuần tự theo từng lát cắt; tài liệu này bao phủ trọn vẹn Slice 0, các bản kế hoạch Slice 1–4 sẽ được soạn sau khi cổng Slice 0 đạt chuẩn).*

**Official Workspace Notice:** Thực thi các task trong kế hoạch này bắt buộc thực hiện sau khi Product Owner đã chuyển Antigravity sang **workspace chính thức `d:\Dev\anesthesia-study-hub-rs`** (giữ `d:\Dev\anesthesia-study-hub` đóng băng nguyên trạng 100%).

## Global Constraints

- Công cụ đã xác minh trên máy phát triển: `rustc 1.100.1`, `cargo 1.100.1`, target `x86_64-pc-windows-msvc` / `aarch64-linux-android` / `x86_64-linux-android` / `armv7-linux-androideabi`, `Node v24.22.1`, `npm 11.19.1`, `JDK 25`, `Android SDK 36.0.0`, `NDK 28.2.13676358` (bắt buộc nạp `NDK_HOME` trong script shell vì biến môi trường OS hiện đang để trống).
- Ngưỡng cổng bắt buộc của Slice 0: `arm64-v8a` Release APK `<= 24 MB` (`25,165,824` bytes), thư mục phân phối Windows Release `<= 22 MB` (`23,068,672` bytes), PDF `~500 MB` đạt `TTFR < 50 ms`, RAM đỉnh `< 150 MB`, LRU cache PDFium cứng `<= 96 MiB` (`100,663,296` bytes), tối đa `2` tài liệu PDFium mở đồng thời.
- Cấm truyền ảnh trang PDF bằng chuỗi Base64 qua Tauri IPC JSON; toàn bộ ảnh trang PDF phục vụ qua async custom URI protocol `ashpdf` với `useHttpsScheme: true` (`https://ashpdf.localhost/...`) và CSP ngoại tuyến nghiêm ngặt.
- Lưu trữ Windows nằm chặt trong `<designated-project-root>/data/` (loại trừ qua `.gitignore`, `fail-closed` trên `target/`, `build/`, worktree hoặc symlink; tuyệt đối không dùng `%LOCALAPPDATA%`); lưu trữ Android nằm chặt trong `<Context.filesDir>/ash_data/` với `android:allowBackup="false"`, `android:extractNativeLibs="false"`, opt-out qua `@xml/ash_backup_rules` + `@xml/ash_data_extraction_rules`, `0` quyền Camera/Storage trong `AndroidManifest.xml`, và căn chỉnh `>= 0x4000` (`16 KiB`) ELF `LOAD` cho mọi tệp `.so`.
- Giao diện ngoại tuyến `100%` (tệp `.woff2` `Inter v4.1` trọng lượng `400`/`500`/`600` + `JetBrains Mono` cục bộ; zero CDN/Google Fonts), `font-variant-numeric: tabular-nums`, zero emoji/neon glow/gradient text/dấu chấm than; mặc định tối `Matte Obsidian #0C0E12` + sáng `Warm Archival Ivory #FAF7F2`.
- Mọi tệp văn bản/mã nguồn/cấu hình lưu dưới chuẩn `UTF-8 without BOM` và kết thúc dòng `LF`; giao diện tiếng Việt (`PO-20`) giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh.

## Review Focus

1. **Xử lý đồng thời `!Send` của `PDFium` & giới hạn RAM (Task 3 & Task 4):** Các yêu cầu nhảy trang liên tục hoặc gọi `ashpdf://` chồng lấn trong lúc đóng/đổi sách phải tuần tự hóa qua `ash-pdfium-worker`, không panic/UB, giữ chặt `<= 2` tài liệu mở và `<= 96 MiB` LRU cache, trả HTTP `400`/`404` khi `book_id` chưa mở hoặc `page_index` vượt biên.
2. **Chống path traversal, symlink & thoát ranh giới thư mục (Task 2 & Task 4):** Truyền `--ash-project-root` trỏ vào `target/`, `build/`, đường dẫn chứa symlink, đường dẫn UNC hoặc gửi URI `/render/../../secret/0` phải bị chặn (`fail-closed`) trước khi mở tệp hay tạo thư mục.
3. **Bảo vệ bộ gõ tiếng Việt `Telex`/`VNI` khỏi phím tắt đơn (Task 5 & Task 8):** Mọi phím tắt đơn (`1–4`, `H`, `C`, `Space`, `Enter`) khi đang đặt con trỏ trong `<input>`/`<textarea>`/`contentEditable` hoặc khi `event.isComposing === true` / nằm giữa `compositionstart` và `compositionend` phải bị bỏ qua hoàn toàn để không nuốt dấu tiếng Việt.
4. **Đồng bộ Origin Custom Protocol & CSP giữa `WebView2` và `Android WebView` (Task 4, Task 5 & Task 8):** Khi bật `useHttpsScheme: true`, cả helper frontend `protocol.ts` lẫn `security.csp` trong `tauri.conf.json` phải dùng thống nhất origin `https://ashpdf.localhost/...` để thẻ `<img>` không bị WebView chặn âm thầm.
5. **Căn chỉnh `16 KiB`, `extractNativeLibs="false"` & Opt-out Auto-Backup trên Android (Task 6 & Task 7):** Rust `libash_app.so` phải liên kết với `-Wl,-z,max-page-size=16384`, `PdfEngine` trên Android gọi `dlopen` với tên trần `"libpdfium.so"` (không truyền `./libpdfium.so`), và `AndroidManifest.xml` sau merge phải đảm bảo `allowBackup="false"`, `extractNativeLibs="false"`, `0` quyền cấm.

---

## File Structure

```text
d:\Dev\anesthesia-study-hub-rs\
├── .gitignore                              # Loại trừ /data/, target/, node_modules/, .env.local, src-tauri/vendor/pdfium/, build/
├── .cargo/config.toml                      # Linker 16 KiB (-Wl,-z,max-page-size=16384) cho aarch64 & x86_64 Android
├── Cargo.toml                              # Workspace root + [profile.release] tối ưu kích thước (lto, strip, opt-level="s")
├── package.json                            # React 19, TypeScript, Tailwind CSS v4, Vite, Vitest, @tauri-apps/cli
├── tsconfig.json                           # Strict TypeScript config
├── vite.config.ts                          # Vite + Tailwind v4 + Vitest (jsdom)
├── index.html                              # Shell HTML ngoại tuyến ngôn ngữ vi
├── scripts/
│   ├── dev-env.ps1                         # Thiết lập NDK_HOME, ANDROID_HOME, JAVA_HOME cho PowerShell hiện tại
│   ├── fetch-pdfium.ps1                    # Tải nhị phân PDFium (win-x64, android-arm64, android-x64) & xác thực SHA-256
│   ├── pdfium.lock.json                    # Pinned release tag + SHA-256 các gói PDFium
│   └── verify-slice0-release.ps1           # Kiểm chứng tự động dung lượng Win/APK, llvm-readelf 16 KiB & Manifest
├── crates/
│   ├── ash-storage/
│   │   ├── Cargo.toml
│   │   ├── src/lib.rs                      # Ranh giới /data/ & ash_data/, kiểm tra symlink/traversal/forbidden roots
│   │   └── tests/storage_guard_tests.rs    # Kiểm thử bảo mật ranh giới lưu trữ
│   ├── ash-core/
│   │   ├── Cargo.toml
│   │   ├── src/lib.rs
│   │   └── src/library/
│   │       ├── mod.rs                      # Export công khai PdfEngine, TileLruCache, DTO
│   │       ├── tile_cache.rs               # TileLruCache giới hạn byte cứng (<= 96 MiB)
│   │       └── pdf_engine.rs               # Worker ash-pdfium-worker, pool <= 2 doc, render PNG, char-bbox chuẩn hóa
│   │   └── tests/pdf_engine_tests.rs       # Kiểm thử LRU cache, PDFium render/bbox, đa luồng
│   └── ash-android-bridge/                 # Plugin cục bộ Tauri v2 cho Android (SAF & AndroidKeyStore)
│       ├── Cargo.toml
│       ├── build.rs                        # tauri_plugin::Builder đăng ký command & thư mục android
│       ├── src/lib.rs                      # Rust bridge wrapper gọi Kotlin plugin trên target_os="android"
│       └── android/
│           ├── build.gradle.kts
│           └── src/
│               ├── main/kotlin/app/anesthesiastudyhub/bridge/
│               │   ├── SafValidators.kt    # Pure logic kiểm tra authority cục bộ vs cloud provider
│               │   ├── AshSafStoragePlugin.kt
│               │   ├── SealedEnvelopeCodec.kt
│               │   └── AshKeySealerPlugin.kt
│               └── test/kotlin/app/anesthesiastudyhub/bridge/
│                   └── AshAndroidBridgeUnitTest.kt
├── src-tauri/
│   ├── Cargo.toml
│   ├── build.rs
│   ├── tauri.conf.json                     # useHttpsScheme: true, offline CSP, Windows vendor pdfium.dll resource
│   ├── capabilities/default.json           # Quyền lệnh spike tối thiểu
│   ├── src/
│   │   ├── main.rs
│   │   ├── lib.rs                          # Đăng ký protocol ashpdf://, state PdfEngine, bridge plugin & commands
│   │   ├── protocols/
│   │   │   ├── mod.rs
│   │   │   └── ashpdf.rs                   # parse_pdf_tile_uri + handle_ashpdf_request + unit tests
│   │   └── commands/
│   │       ├── mod.rs
│   │       └── spike.rs                    # spike_get_runtime_info, spike_open_pdf_path, spike_get_page_text_layout...
│   └── gen/android/...                     # Sinh bởi `npx tauri android init` + cấu hình Manifest/Backup/jniLibs
└── src/
    ├── main.tsx
    ├── App.tsx                             # Spike UI: chọn theme Obsidian/Ivory, mở PDF, đo TTFR/RAM, test Telex
    ├── styles/tokens.css                   # Fonts offline + Matte Obsidian / Warm Archival Ivory tokens
    ├── assets/fonts/                       # Inter v4.1 (400/500/600) + JetBrains Mono (400/500) woff2
    ├── lib/
    │   ├── protocol.ts                     # buildPdfTileUrl + clamp scale
    │   ├── protocol.test.ts
    │   ├── keyboard.ts                     # shouldIgnoreGlobalShortcut (IME composition & input guard)
    │   └── keyboard.test.ts
    └── components/
        └── PdfSpikeViewer.tsx              # Canvas ảnh ashpdf:// + lớp chữ HTML trong suốt khớp bbox
```

---

### Task 1: Khởi tạo Git, Cargo Workspace, Linker `16 KiB` & Script tải `PDFium` xác minh `SHA-256`

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\.gitignore`
- Create: `d:\Dev\anesthesia-study-hub-rs\.cargo\config.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\scripts\dev-env.ps1`
- Create: `d:\Dev\anesthesia-study-hub-rs\scripts\pdfium.lock.json`
- Create: `d:\Dev\anesthesia-study-hub-rs\scripts\fetch-pdfium.ps1`

**Interfaces:**
- Produces: Git repo khởi tạo với `user.name`/`user.email` cục bộ an toàn; Cargo workspace gồm `crates/ash-storage`, `crates/ash-core`, `crates/ash-android-bridge`, `src-tauri`; cấu hình linker Android `16 KiB`; thư mục gitignored `src-tauri/vendor/pdfium/{win-x64,android-arm64,android-x64}` chứa `pdfium.dll` và `libpdfium.so`.

- [ ] **Step 1: Khởi tạo Git repo trong `d:\Dev\anesthesia-study-hub-rs` và tạo `.gitignore`**

Chạy trong `d:\Dev\anesthesia-study-hub-rs`:
```powershell
git init -b main
```
Tạo `.gitignore` (`UTF-8 without BOM`, `LF`) loại trừ tối thiểu: `/data/`, `/build/`, `/target/`, `/node_modules/`, `/dist/`, `.env`, `.env.*`, `!.env.example`, `/src-tauri/vendor/pdfium/`, `/src-tauri/gen/android/app/src/main/jniLibs/`, `*.sqlite`, `*.sqlite-*`, `*.pdf`, `*.zip`.

- [ ] **Step 2: Tạo `.cargo/config.toml` và `Cargo.toml` gốc**

Tạo `.cargo/config.toml`:
```toml
[target.aarch64-linux-android]
rustflags = ["-C", "link-arg=-Wl,-z,max-page-size=16384"]

[target.x86_64-linux-android]
rustflags = ["-C", "link-arg=-Wl,-z,max-page-size=16384"]
```
Tạo `Cargo.toml` định nghĩa `[workspace]` (`resolver = "2"`, thành viên tạm ban đầu cập nhật dần hoặc tạo sẵn thư mục stub để `cargo metadata` chạy sạch) và `[profile.release]` (`opt-level = "s"`, `lto = "thin"`, `codegen-units = 1`, `strip = true`, `panic = "abort"`).

- [ ] **Step 3: Tạo `scripts/dev-env.ps1`, `scripts/pdfium.lock.json` và `scripts/fetch-pdfium.ps1`**

- `scripts/dev-env.ps1`: xuất `$env:JAVA_HOME`, `$env:ANDROID_HOME`, `$env:ANDROID_SDK_ROOT` và tìm `$env:ANDROID_HOME\ndk\28.2.13676358` để gán tường minh `$env:NDK_HOME` + `$env:ANDROID_NDK_HOME`, kèm thông báo lỗi ngay nếu thiếu thư mục NDK.
- `scripts/fetch-pdfium.ps1`: đọc tag phát hành `bblanchon/pdfium-binaries` từ `scripts/pdfium.lock.json` (lần chạy đầu lấy asset digest `sha256` từ GitHub Releases API để ghi vào lockfile nếu trống, các lần sau kiểm tra nghiêm ngặt `Get-FileHash -Algorithm SHA256` trước khi giải nén), trích xuất `pdfium.dll` vào `src-tauri/vendor/pdfium/win-x64/pdfium.dll`, `arm64-v8a/libpdfium.so` vào `src-tauri/vendor/pdfium/android-arm64/libpdfium.so` và `x86_64/libpdfium.so` vào `src-tauri/vendor/pdfium/android-x64/libpdfium.so`. Dừng ngay với exit code khác `0` nếu sai checksum.

- [ ] **Step 4: Chạy kiểm chứng bootstrap & tải PDFium**

Run:
```powershell
. .\scripts\dev-env.ps1; .\scripts\fetch-pdfium.ps1; git status --ignored --short
```
Expected: `SHA-256` xác minh `PASS` cho cả 3 bản nhị phân, các tệp `.dll`/`.so` tồn tại trong `src-tauri/vendor/pdfium/` và được đánh dấu `!!` (gitignored), `0` tệp nhị phân bị track bởi Git.

- [ ] **Step 5: Commit nền tảng Task 1**

```powershell
git add .gitignore .cargo/config.toml Cargo.toml scripts/dev-env.ps1 scripts/pdfium.lock.json scripts/fetch-pdfium.ps1
git commit -m "chore: bootstrap workspace, 16 KiB linker flags, and pdfium fetcher"
```

---

### Task 2: `crates/ash-storage` — Ranh giới Lưu trữ Windows `/data/`, Android `ash_data/` & Chốt Path/Symlink

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\src\lib.rs`
- Test: `d:\Dev\anesthesia-study-hub-rs\crates\ash-storage\tests\storage_guard_tests.rs`

**Interfaces:**
- Consumes: `std::path`, `thiserror`, `uuid` (`v4`, `serde`).
- Produces:
  - `pub enum StorageError { ForbiddenRoot(String), SymlinkDetected(PathBuf), InvalidRelativePath(String), InvalidBookUuid(String), Io(std::io::Error) }`
  - `pub struct StorageLayout { pub root: PathBuf, pub db_dir: PathBuf, pub library_books_dir: PathBuf, pub media_svg_dir: PathBuf, pub media_flashcards_dir: PathBuf, pub secrets_dir: PathBuf, pub backups_dir: PathBuf, pub tmp_dir: PathBuf }`
  - `pub fn resolve_windows_data_root(project_root: &Path) -> Result<StorageLayout, StorageError>`
  - `pub fn resolve_android_data_root(app_files_dir: &Path) -> Result<StorageLayout, StorageError>`
  - `pub fn validate_book_uuid(raw: &str) -> Result<Uuid, StorageError>`
  - `pub fn validate_safe_rel_path(rel: &str) -> Result<PathBuf, StorageError>`

- [ ] **Step 1: Khai báo crate stub `crates/ash-storage` và viết bài kiểm thử thất bại trước (`TDD`)**

Tạo `crates/ash-storage/Cargo.toml` (`thiserror = "2"`, `uuid = { version = "1", features = ["v4", "serde"] }`) và `crates/ash-storage/tests/storage_guard_tests.rs` với đúng 5 test:
```rust
use std::path::Path;
use ash_storage::{
    resolve_android_data_root, resolve_windows_data_root, validate_book_uuid,
    validate_safe_rel_path, StorageError,
};

#[test]
fn rejects_forbidden_windows_roots_target_build_and_worktree() {
    let tmp = tempfile::tempdir().unwrap();
    for bad in ["target", "build", "worktrees"] {
        let dir = tmp.path().join(bad).join("repo");
        std::fs::create_dir_all(&dir).unwrap();
        let err = resolve_windows_data_root(&dir).unwrap_err();
        assert!(matches!(err, StorageError::ForbiddenRoot(_)), "expected ForbiddenRoot for {bad}");
    }
    let worktree_git = tmp.path().join("wt_repo");
    std::fs::create_dir_all(&worktree_git).unwrap();
    std::fs::write(worktree_git.join(".git"), "gitdir: ../.git/worktrees/wt_repo\n").unwrap();
    assert!(matches!(
        resolve_windows_data_root(&worktree_git).unwrap_err(),
        StorageError::ForbiddenRoot(_)
    ));
}

#[cfg(unix)]
#[test]
fn rejects_symlink_in_data_root() {
    let tmp = tempfile::tempdir().unwrap();
    let real_target = tmp.path().join("real_target");
    std::fs::create_dir_all(&real_target).unwrap();
    let project = tmp.path().join("project");
    std::fs::create_dir_all(&project).unwrap();
    std::os::unix::fs::symlink(&real_target, project.join("data")).unwrap();
    assert!(matches!(
        resolve_windows_data_root(&project).unwrap_err(),
        StorageError::SymlinkDetected(_)
    ));
}

#[cfg(windows)]
#[test]
fn rejects_symlink_in_data_root() {
    let tmp = tempfile::tempdir().unwrap();
    let real_target = tmp.path().join("real_target");
    std::fs::create_dir_all(&real_target).unwrap();
    let project = tmp.path().join("project");
    std::fs::create_dir_all(&project).unwrap();
    let data_link = project.join("data");
    if std::os::windows::fs::symlink_dir(&real_target, &data_link).is_err() {
        // Fallback: tạo junction nếu OS không bật Developer Mode
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&data_link)
            .arg(&real_target)
            .status()
            .unwrap();
        assert!(status.success());
    }
    assert!(matches!(
        resolve_windows_data_root(&project).unwrap_err(),
        StorageError::SymlinkDetected(_)
    ));
}

#[test]
fn creates_idempotent_layout_under_valid_project_root() {
    let tmp = tempfile::tempdir().unwrap();
    let l1 = resolve_windows_data_root(tmp.path()).unwrap();
    let l2 = resolve_windows_data_root(tmp.path()).unwrap();
    assert_eq!(l1, l2);
    assert!(l1.root.ends_with("data"));
    assert!(l1.library_books_dir.is_dir());
    assert!(l1.secrets_dir.is_dir());
}

#[test]
fn rejects_path_traversal_unc_and_invalid_book_uuid() {
    for bad in ["../secret.pdf", "/etc/passwd", r"\\server\share\a.pdf", r"C:\temp\a.pdf", "a\\..\\b"] {
        assert!(matches!(
            validate_safe_rel_path(bad).unwrap_err(),
            StorageError::InvalidRelativePath(_)
        ));
    }
    assert!(validate_safe_rel_path("library/books/book.pdf").is_ok());
    assert!(matches!(
        validate_book_uuid("../escape").unwrap_err(),
        StorageError::InvalidBookUuid(_)
    ));
    assert!(validate_book_uuid("550e8400-e29b-41d4-a716-446655440000").is_ok());
}

#[test]
fn resolves_android_ash_data_subdir() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_android_data_root(tmp.path()).unwrap();
    assert!(layout.root.ends_with("ash_data"));
    assert!(layout.db_dir.is_dir());
    assert!(layout.library_books_dir.is_dir());
}
```
*(Thêm `tempfile = "3"` vào `[dev-dependencies]` của `ash-storage/Cargo.toml`).*

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-storage --tests`
Expected: FAIL vì chưa có triển khai các hàm trong `crates/ash-storage/src/lib.rs`.

- [ ] **Step 3: Triển khai `crates/ash-storage/src/lib.rs`**

Quy tắc bắt buộc trong code:
- `resolve_windows_data_root`: kiểm tra mọi thành phần đường dẫn không chứa `target`, `build`, `worktrees`, tên thư mục gốc không kết thúc bằng `-worktrees`; nếu `project_root.join(".git")` là tệp thường (`is_file()`) thay vì thư mục -> trả `StorageError::ForbiddenRoot`; kiểm tra `symlink_metadata()` trên `project_root`, `data` và các thư mục con (trên Windows kiểm tra cả `FILE_ATTRIBUTE_REPARSE_POINT = 0x0400` để bắt cả Directory Junction); chuẩn hóa tạo 7 thư mục con (`db`, `library/books`, `media/svg`, `media/flashcards`, `secrets`, `backups`, `tmp`).
- `resolve_android_data_root`: dùng `<app_files_dir>/ash_data`, kiểm tra symlink tương tự và tạo đủ 7 thư mục con.
- `validate_safe_rel_path`: từ chối chuỗi rỗng, byte `\0`, UNC `\\`, ổ đĩa `C:`, prefix `/` hoặc `\`, `Component::ParentDir` (`..`).

- [ ] **Step 4: Chạy toàn bộ test `ash-storage` xác nhận PASS**

Run: `cargo test -p ash-storage`
Expected: PASS (`5 passed; 0 failed`).

- [ ] **Step 5: Commit `ash-storage`**

```powershell
git add crates/ash-storage Cargo.toml Cargo.lock
git commit -m "feat(storage): add fail-closed storage boundary and path/symlink guards"
```

---

### Task 3: `crates/ash-core::library` — `TileLruCache` (`<= 96 MiB`) & `PdfEngine` trên `ash-pdfium-worker`

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\lib.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\tile_cache.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\src\library\pdf_engine.rs`
- Test: `d:\Dev\anesthesia-study-hub-rs\crates\ash-core\tests\pdf_engine_tests.rs`

**Interfaces:**
- Consumes: `pdfium-render = "0.9"`, `image = { version = "0.25", default-features = false, features = ["png"] }`, `lru = "0.12"`, `crossbeam-channel = "0.5"`, `serde = { version = "1", features = ["derive"] }`, `thiserror = "2"`, `uuid = { version = "1", features = ["serde"] }`.
- Produces:
  - `pub const DEFAULT_TILE_CACHE_MAX_BYTES: usize = 96 * 1024 * 1024;`
  - `pub const MAX_OPEN_DOCUMENTS: usize = 2;`
  - `pub enum PdfError { BindingFailed(String), FileNotFound(PathBuf), BookNotOpen(Uuid), PageOutOfBounds { page_index: u32, page_count: u32 }, RenderFailed(String), WorkerClosed }`
  - `pub struct PdfBookMetadata { pub book_id: Uuid, pub page_count: u32, pub first_page_width_pt: f32, pub first_page_height_pt: f32 }`
  - `pub struct PdfCharBox { pub text: String, pub x: f32, pub y: f32, pub w: f32, pub h: f32 }`
  - `pub struct PdfPageTextLayout { pub page_index: u32, pub width_pt: f32, pub height_pt: f32, pub spans: Vec<PdfCharBox> }`
  - `pub struct PdfMemoryStats { pub open_doc_count: usize, pub tile_cache_bytes: usize, pub tile_cache_entries: usize }`
  - `TileLruCache::new(max_bytes: usize) -> Self`, `get(&mut self, key: &TileCacheKey) -> Option<Vec<u8>>`, `insert(&mut self, key: TileCacheKey, bytes: Vec<u8>)`, `remove_book(&mut self, book_id: Uuid)`, `stats(&self) -> (usize, usize)`
  - `PdfEngine::new(pdfium_lib_path: Option<PathBuf>, max_cache_bytes: usize) -> Result<Self, PdfError>`
  - `PdfEngine::open_book(&self, book_id: Uuid, file_path: PathBuf) -> Result<PdfBookMetadata, PdfError>`
  - `PdfEngine::close_book(&self, book_id: Uuid) -> Result<(), PdfError>`
  - `PdfEngine::render_page_png(&self, book_id: Uuid, page_index: u32, scale_permille: u32) -> Result<Vec<u8>, PdfError>`
  - `PdfEngine::extract_page_text_layout(&self, book_id: Uuid, page_index: u32) -> Result<PdfPageTextLayout, PdfError>`
  - `PdfEngine::memory_stats(&self) -> PdfMemoryStats`

- [ ] **Step 1: Khởi tạo crate `ash-core` và viết bộ test `crates/ash-core/tests/pdf_engine_tests.rs`**

Tạo helper tạo PDF hợp lệ 3 trang thuần bằng ASCII byte (`build_test_pdf_bytes(page_texts: &[&str]) -> Vec<u8>`) ngay trong file test để không phụ thuộc tệp nhị phân trong Git. Viết 5 test:
1. `tile_lru_cache_strictly_caps_bytes_and_evicts_oldest`: tạo `TileLruCache::new(100)`, chèn 3 entry `40 B`, xác nhận `stats() == (2, 80)`, entry cũ nhất bị đẩy ra còn 2 entry mới.
2. `tile_lru_cache_clear_book_reclaims_all_bytes`: chèn tile của 2 `book_id`, gọi `remove_book(book_a)`, xác nhận `tile_cache_bytes` chỉ còn đúng byte của `book_b`.
3. `pdf_engine_opens_synthetic_pdf_renders_png_and_extracts_normalized_boxes`: dùng `PdfEngine::new(Some(win_pdfium_path), 1024 * 1024)` (đọc đường dẫn từ `CARGO_MANIFEST_DIR/../../src-tauri/vendor/pdfium/win-x64/pdfium.dll`), mở PDF tạm, kiểm tra `page_count == 3`, gọi `render_page_png(id, 0, 1000)` kiểm tra chữ ký PNG `\x89PNG\r\n\x1a\n`, gọi `extract_page_text_layout(id, 0)` kiểm tra `spans` không rỗng và mọi tọa độ `x, y, w, h` nằm trong `[0.0, 1.0]`.
4. `pdf_engine_enforces_max_two_open_documents_and_bounds_errors`: mở lần lượt 3 sách `b1`, `b2`, `b3`, xác nhận `memory_stats().open_doc_count == 2`, `render_page_png(b1, 0, 1000)` trả `BookNotOpen` (vì `b1` đã bị evict khỏi pool `2` sách) và `render_page_png(b3, 99, 1000)` trả `PageOutOfBounds`.
5. `pdf_engine_handles_concurrent_multithread_render_requests_without_panic`: spawn `8` thread song song gọi `render_page_png` và `extract_page_text_layout` xen kẽ qua `Arc<PdfEngine>`, xác nhận toàn bộ trả kết quả hợp lệ không panic/deadlock.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu**

Run: `cargo test -p ash-core --tests`
Expected: FAIL vì chưa có mã `tile_cache.rs` và `pdf_engine.rs`.

- [ ] **Step 3: Triển khai `TileLruCache` trong `crates/ash-core/src/library/tile_cache.rs`**

Cài đặt `TileCacheKey { pub book_id: Uuid, pub page_index: u32, pub scale_permille: u32 }` (hashing/eq chuẩn), `LruCache<TileCacheKey, Vec<u8>>` theo dõi chặt `current_bytes: usize`. Khi `bytes.len() > max_bytes` thì không lưu vào cache; trước khi `put`, trừ bớt nếu ghi đè key cũ, rồi `pop_lru()` liên tục cho tới khi `current_bytes + bytes.len() <= max_bytes`.

- [ ] **Step 4: Triển khai `PdfEngine` trên worker chuyên biệt trong `crates/ash-core/src/library/pdf_engine.rs`**

Quyết định thiết kế cố định:
- Worker `std::thread::Builder::new().name("ash-pdfium-worker".into())` khởi tạo duy nhất một thực thể `Pdfium`:
  - Trên Android (`#[cfg(target_os = "android")]`): gọi `Pdfium::bind_to_library("libpdfium.so")` (tên trần cho `dlopen` với `extractNativeLibs="false"`).
  - Trên Windows/host (`#[cfg(not(target_os = "android"))]`): ưu tiên `pdfium_lib_path`, sau đó thử cạnh tệp thực thi (`std::env::current_exe()`) rồi mới fallback hệ thống.
- Worker giữ `LruCache<Uuid, CachedBook>` dung lượng `MAX_OPEN_DOCUMENTS = 2` (kèm đường dẫn và `PdfDocument` lifetime `'static` hoặc giải phóng tuần tự đúng thứ tự drop trước khi `Pdfium` drop) và nhận các thông điệp qua `crossbeam_channel`:
  - `OpenBook`: nạp tài liệu từ đường dẫn (`load_pdf_from_file`), đo trang 0 lấy `width_pt`, `height_pt` và `page_count` rồi trả qua one-shot channel.
  - `RenderPage`: kiểm tra cache PNG trong `Arc<Mutex<TileLruCache>>` **trước khi** gọi worker; nếu miss cache, worker dựng `PdfRenderConfig::new().set_target_width(target_px)` với RGBA bitmap, sao chép pixel ra `Vec<u8>` và gửi sang encoder PNG thuần Rust (`image::codecs::png::PngEncoder::new_with_quality(..., CompressionType::Fast, FilterType::Sub)`) trước khi đưa vào `TileLruCache`.
  - `ExtractTextLayout`: dùng `page.text()?.chars()` gom các ký tự liền mạch trên cùng dòng thành từng từ/span (`PdfCharBox`) có `x, y, w, h` chuẩn hóa `[0.0..1.0]` theo gốc tọa độ trên-trái (`1.0 - top_pt / page_height_pt`).

- [ ] **Step 5: Chạy toàn bộ test `ash-core` xác nhận PASS**

Run: `cargo test -p ash-core`
Expected: PASS (`5 passed; 0 failed`).

- [ ] **Step 6: Commit `ash-core`**

```powershell
git add crates/ash-core Cargo.lock
git commit -m "feat(core): add PDFium worker engine, char-bbox extractor, and bounded LRU cache"
```

---

### Task 4: `src-tauri` — Tauri v2 Host, Async Custom Protocol `ashpdf` & Typed IPC Commands

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\build.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\tauri.conf.json`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\capabilities\default.json`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\main.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\lib.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\protocols\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\protocols\ashpdf.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\mod.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\src\commands\spike.rs`

**Interfaces:**
- Consumes: `ash-storage`, `ash-core`, `tauri = "2"`, `http = "1"`, `tokio = { version = "1", features = ["rt-multi-thread"] }`, `serde_json = "1"`.
- Produces:
  - `pub struct ParsedPdfTileUri { pub book_id: Uuid, pub page_index: u32, pub scale_permille: u32 }`
  - `pub fn parse_pdf_tile_uri(uri_path: &str, query: Option<&str>) -> Result<ParsedPdfTileUri, ProtocolError>`
  - `pub fn handle_ashpdf_request(engine: Arc<PdfEngine>, uri_path: &str, query: Option<&str>) -> http::Response<Vec<u8>>`
  - Tauri commands (`#[tauri::command]`):
    - `spike_get_runtime_info` -> `Result<SpikeRuntimeInfo, String>`
    - `spike_open_pdf_path(path: String)` -> `Result<SpikeOpenPdfResult, String>`
    - `spike_get_page_text_layout(book_id: String, page_index: u32)` -> `Result<PdfPageTextLayout, String>`
    - `spike_get_pdf_metrics` -> `PdfMemoryStats`
    - `spike_close_book(book_id: String)` -> `Result<(), String>`

- [ ] **Step 1: Khai báo `src-tauri/Cargo.toml` (kèm `[lib]` `crate-type = ["staticlib", "cdylib", "rlib"]` cho cả Windows và Android) và viết unit test giao thức trước trong `src-tauri/src/protocols/ashpdf.rs`**

Viết sẵn 4 unit test dưới `#[cfg(test)]`:
1. `parses_valid_render_uri_and_clamps_scale`: kiểm tra `/render/<uuid>/12?scale=1500` trả `scale_permille == 1500`, còn `?scale=9000` bị giới hạn về `3000` và `?scale=100` nâng lên `500`.
2. `rejects_path_traversal_and_bad_uuid_with_400`: gọi `handle_ashpdf_request` với `/render/../../secret/0` và `/render/not-a-uuid/0`, xác nhận status `400`.
3. `returns_404_for_unopened_book_and_out_of_bounds_page`: gọi `handle_ashpdf_request` với `Uuid::new_v4()` chưa mở hoặc trang `999` của PDF đã mở, xác nhận status `404`.
4. `returns_200_png_with_private_cache_control_header`: mở PDF tạm qua `PdfEngine`, gọi `handle_ashpdf_request`, xác nhận status `200`, `Content-Type == "image/png"`, `Cache-Control == "private, max-age=300"`, thân response bắt đầu bằng header PNG.

- [ ] **Step 2: Chạy test `src-tauri` xác nhận thất bại ban đầu**

Run: `cargo test -p ash-app protocols::ashpdf`
Expected: FAIL vì chưa có triển khai `parse_pdf_tile_uri` và `handle_ashpdf_request`.

- [ ] **Step 3: Triển khai `ashpdf.rs`, `spike.rs`, `lib.rs` và `tauri.conf.json`**

Điểm chốt bắt buộc:
- `tauri.conf.json`:
  - `productName`: `"Anesthesia Study Hub"`
  - `identifier`: `"app.anesthesiastudyhub.rs"`
  - `app.windows[0].useHttpsScheme: true`
  - `app.security.csp`: `"default-src 'self' ashpdf: ashmedia:; img-src 'self' ashpdf: https://ashpdf.localhost ashmedia: https://ashmedia.localhost blob:; connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost https://ashpdf.localhost https://ashmedia.localhost; style-src 'self' 'unsafe-inline'; font-src 'self' data:;"`
  - `bundle.resources` trên Windows trỏ vào `vendor/pdfium/win-x64/pdfium.dll` để đặt cạnh binary phát hành.
- `lib.rs`: đăng ký `.register_asynchronous_uri_scheme_protocol("ashpdf", |ctx, request, responder| { ... })` chạy trên `tauri::async_runtime::spawn_blocking`, chuyển thẳng path + query vào `handle_ashpdf_request`. Trên desktop khởi tạo `resolve_windows_data_root` từ đối số `--ash-project-root` (hoặc tệp cấu hình cạnh `.exe`), còn trên Android từ `app.path().app_local_data_dir()` đi qua `resolve_android_data_root`.
- `commands/spike.rs`: đọc đường dẫn PDF (Windows) hoặc đường dẫn tệp đã nhập vào `ash_data` (Android), kiểm tra hợp lệ trước khi gọi `engine.open_book(book_id, path)`.

- [ ] **Step 4: Chạy lại unit test `ash-app` xác nhận PASS**

Run: `cargo test -p ash-app`
Expected: PASS (`4 passed; 0 failed`).

- [ ] **Step 5: Commit `src-tauri`**

```powershell
git add src-tauri Cargo.toml Cargo.lock
git commit -m "feat(host): add Tauri v2 host, async ashpdf:// protocol, and spike IPC commands"
```

---

### Task 5: Frontend Spike (`React 19 + TS + Tailwind v4 + Vitest`) — Font Offline, Lớp Chữ PDF & Chốt Phím Tắt IME

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\package.json`
- Create: `d:\Dev\anesthesia-study-hub-rs\tsconfig.json`
- Create: `d:\Dev\anesthesia-study-hub-rs\vite.config.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\index.html`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\assets\fonts\*` (Inter v4.1 `400/500/600` + JetBrains Mono `400/500` `.woff2`)
- Create: `d:\Dev\anesthesia-study-hub-rs\src\styles\tokens.css`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\lib\protocol.ts`
- Test: `d:\Dev\anesthesia-study-hub-rs\src\lib\protocol.test.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\lib\keyboard.ts`
- Test: `d:\Dev\anesthesia-study-hub-rs\src\lib\keyboard.test.ts`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\components\PdfSpikeViewer.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\App.tsx`
- Create: `d:\Dev\anesthesia-study-hub-rs\src\main.tsx`

**Interfaces:**
- Consumes: `react`, `react-dom`, `lucide-react`, `@tauri-apps/api`, `tailwindcss`, `vitest`, `jsdom`.
- Produces:
  - `export function buildPdfTileUrl(bookId: string, pageIndex: number, scalePermille: number): string`
  - `export function shouldIgnoreGlobalShortcut(event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>, activeElement: Element | null, isExplicitlyComposing: boolean): boolean`
  - `export function PdfSpikeViewer(props: { bookId: string; pageCount: number; onMeasureTtfrMs: (ms: number) => void }): JSX.Element`

- [ ] **Step 1: Cài đặt dependency Node, sao chép/cung cấp `.woff2` cục bộ và viết bộ test Vitest thất bại trước (`TDD`)**

Sao chép các font `Inter v4.1` (`400`/`500`/`600`) + `JetBrains Mono` (`400`/`500`) từ gói `@fontsource/inter` / `@fontsource/jetbrains-mono` hoặc từ bản Flutter tham chiếu sang `src/assets/fonts/` (chỉ lấy tập con cần thiết Latin + Vietnamese để tổng dung lượng gọn `< 500 KB`).
Viết `src/lib/protocol.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { buildPdfTileUrl } from './protocol';

describe('buildPdfTileUrl', () => {
  it('builds_https_ashpdf_localhost_url_with_clamped_scale', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    expect(buildPdfTileUrl(id, 4, 1500)).toBe(`https://ashpdf.localhost/render/${id}/4?scale=1500`);
    expect(buildPdfTileUrl(id, 0, 9999)).toBe(`https://ashpdf.localhost/render/${id}/0?scale=3000`);
    expect(buildPdfTileUrl(id, -3, 100)).toBe(`https://ashpdf.localhost/render/${id}/0?scale=500`);
  });
});
```
Viết `src/lib/keyboard.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { shouldIgnoreGlobalShortcut } from './keyboard';

describe('shouldIgnoreGlobalShortcut', () => {
  it('ignores_shortcuts_inside_input_textarea_and_contenteditable', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const ev = { isComposing: false, keyCode: 67 };
    expect(shouldIgnoreGlobalShortcut(ev, input, false)).toBe(true);
    expect(shouldIgnoreGlobalShortcut(ev, textarea, false)).toBe(true);
    expect(shouldIgnoreGlobalShortcut(ev, editable, false)).toBe(true);
  });

  it('ignores_shortcuts_during_ime_composition_isComposing_or_compositionstart_to_end', () => {
    const div = document.createElement('div');
    expect(shouldIgnoreGlobalShortcut({ isComposing: true, keyCode: 72 }, div, false)).toBe(true);
    expect(shouldIgnoreGlobalShortcut({ isComposing: false, keyCode: 229 }, div, false)).toBe(true);
    expect(shouldIgnoreGlobalShortcut({ isComposing: false, keyCode: 72 }, div, true)).toBe(true);
  });

  it('allows_study_shortcuts_outside_inputs_when_not_composing', () => {
    const button = document.createElement('button');
    expect(shouldIgnoreGlobalShortcut({ isComposing: false, keyCode: 72 }, button, false)).toBe(false);
  });
});
```

- [ ] **Step 2: Chạy Vitest xác nhận thất bại ban đầu**

Run: `npm test -- --run`
Expected: FAIL vì chưa có `src/lib/protocol.ts` và `src/lib/keyboard.ts`.

- [ ] **Step 3: Triển khai `tokens.css`, `protocol.ts`, `keyboard.ts`, `PdfSpikeViewer.tsx` và `App.tsx`**

Quy tắc bắt buộc:
- `tokens.css`: khai báo `@font-face` cục bộ (`Inter` 400/500/600, `JetBrains Mono` 400/500), biến CSS cho `Matte Obsidian` (`#0C0E12`, `#13161C`, `#F1F5F9`, `#14B8A6`) và `Warm Archival Ivory` (`#FAF7F2`, `#FFFDF9`, `#1F1C17`, `#0D9488`), `font-variant-numeric: tabular-nums`.
- `PdfSpikeViewer.tsx`: hiển thị thẻ `<img>` trỏ `buildPdfTileUrl(...)`, đo `performance.now()` từ lúc kích hoạt mở/chuyển trang tới `onLoad` của ảnh để báo `TTFR`, phủ lớp `<div>` kích thước tuyệt đối khớp tỷ lệ trang vẽ các `<span>` chữ từ `spike_get_page_text_layout` bằng `color: transparent; user-select: text;` sao cho bôi đen kéo chuột/chạm tay chọn đúng từ trên PDF.
- `App.tsx`: bảng điều khiển Spike gọn 1 màn hình có nút **Mở tệp PDF** (gọi input path Windows hoặc SAF bridge Android), chuyển trang Trước/Sau + nhập số trang, ô test gõ tiếng Việt `Telex` + bộ đếm phím tắt `H`/`C`/`1–4` (chứng minh gõ `"gây mê hồi sức"` làm bộ đếm phím tắt đứng yên ở `0`), công tắc Dark/Light, hiển thị `TTFR (ms)` và `RAM cache (MiB)`.

- [ ] **Step 4: Chạy test, typecheck và Vite production build**

Run:
```powershell
npm test -- --run; npx tsc --noEmit; npm run build
```
Expected: Vitest `4 passed`, `tsc` exit `0`, `dist/` sinh thành công không cảnh báo lỗi.

- [ ] **Step 5: Commit Frontend Spike**

```powershell
git add package.json package-lock.json tsconfig.json vite.config.ts index.html src
git commit -m "feat(ui): add Slice 0 offline PDF spike viewer and IME shortcut guard"
```

---

### Task 6: Android Tauri v2 Init, Local Kotlin Bridge (`AshSafStoragePlugin` + `AshKeySealerPlugin`) & Manifest Hardening

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\Cargo.toml`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\build.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\src\lib.rs`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\build.gradle.kts`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\src\main\kotlin\app\anesthesiastudyhub\bridge\SafValidators.kt`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\src\main\kotlin\app\anesthesiastudyhub\bridge\AshSafStoragePlugin.kt`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\src\main\kotlin\app\anesthesiastudyhub\bridge\SealedEnvelopeCodec.kt`
- Create: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\src\main\kotlin\app\anesthesiastudyhub\bridge\AshKeySealerPlugin.kt`
- Test: `d:\Dev\anesthesia-study-hub-rs\crates\ash-android-bridge\android\src\test\kotlin\app\anesthesiastudyhub\bridge\AshAndroidBridgeUnitTest.kt`
- Modify: `d:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\src\main\AndroidManifest.xml` (cấu hình sau `tauri android init`)
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\src\main\res\xml\ash_backup_rules.xml`
- Create: `d:\Dev\anesthesia-study-hub-rs\src-tauri\gen\android\app\src\main\res\xml\ash_data_extraction_rules.xml`

**Interfaces:**
- Produces (Kotlin `@TauriPlugin` + pure testable helpers):
  - `SafValidators.isLocalDocumentAuthority(authority: String): Boolean` (chỉ chấp nhận nguồn cục bộ Android như `com.android.externalstorage.documents`, `com.android.providers.downloads.documents`, `com.android.providers.media.documents`; chặn mọi cloud authority như `com.google.android.apps.docs.storage`, `com.microsoft.skydrive.content.StorageAccessProvider`, `com.dropbox.android.FileCache`).
  - `AshSafStoragePlugin.pickAndImportPdf(invoke: Invoke)`: mở `Intent(Intent.ACTION_OPEN_DOCUMENT)` lọc `application/pdf`, copy stream vào `<context.filesDir>/ash_data/library/books/<uuid>.pdf`, trả JSON `{ bookId, destPath, byteLength }`.
  - `SealedEnvelopeCodec.pack(iv: ByteArray, ciphertext: ByteArray): String` và `unpack(payload: String): Pair<ByteArray, ByteArray>` (prefix phiên bản `v1:` + Base64 chuẩn không xuống dòng).
  - `AshKeySealerPlugin.sealSecret(invoke: Invoke)` / `unsealSecret(invoke: Invoke)` dùng `AndroidKeyStore` khóa `AES/GCM/NoPadding` (`256-bit`, `KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT`).

- [ ] **Step 1: Khai báo crate `ash-android-bridge` và gắn vào `src-tauri`**

Kết nối `ash-android-bridge` trong `src-tauri/Cargo.toml` và đăng ký `.plugin(ash_android_bridge::init())` trên `#[cfg(target_os = "android")]` trong `src-tauri/src/lib.rs`.

- [ ] **Step 2: Viết JVM unit test Kotlin trước (`AshAndroidBridgeUnitTest.kt`)**

Kiểm tra:
1. `isLocalDocumentAuthority_accepts_local_and_rejects_cloud_providers`: assert `true` cho `com.android.externalstorage.documents`, `com.android.providers.downloads.documents`; assert `false` cho `com.google.android.apps.docs.storage`, `com.microsoft.skydrive.content.StorageAccessProvider`, chuỗi rỗng.
2. `sealedEnvelopeCodec_roundTrips_and_rejects_corrupted_prefix`: `pack` với 12-byte IV + ciphertext rồi `unpack` khớp nguyên bản; chuỗi thiếu prefix `v1:` hoặc cắt ngắn ném `IllegalArgumentException`.

- [ ] **Step 3: Chạy `npx tauri android init`, chép `libpdfium.so` vào `jniLibs` và gia cố Android Manifest**

Thực hiện:
```powershell
. .\scripts\dev-env.ps1
npx tauri android init
```
Sao chép `src-tauri/vendor/pdfium/android-arm64/libpdfium.so` -> `src-tauri/gen/android/app/src/main/jniLibs/arm64-v8a/libpdfium.so` và `android-x64/libpdfium.so` -> `.../jniLibs/x86_64/libpdfium.so` (không commit hai tệp `.so` này vào Git).
Cập nhật `src-tauri/gen/android/app/build.gradle.kts` (`packaging { jniLibs { useLegacyPackaging = false } }`, `ndk.abiFilters` tách được khi build release) và `AndroidManifest.xml` (`android:allowBackup="false"`, `android:extractNativeLibs="false"`, `android:fullBackupContent="@xml/ash_backup_rules"`, `android:dataExtractionRules="@xml/ash_data_extraction_rules"`, giữ duy nhất quyền `INTERNET` + `ACCESS_NETWORK_STATE`, `0` quyền `CAMERA`/`READ_EXTERNAL_STORAGE`/`WRITE_EXTERNAL_STORAGE`/`MANAGE_EXTERNAL_STORAGE`/`READ_MEDIA_*`).

- [ ] **Step 4: Triển khai các lớp Kotlin & chạy JVM unit tests**

Run (trong `src-tauri/gen/android`):
```powershell
. ..\..\..\scripts\dev-env.ps1
.\gradlew.bat testDebugUnitTest --no-daemon
```
Expected: `BUILD SUCCESSFUL`, mọi test trong `AshAndroidBridgeUnitTest` đạt `PASS`.

- [ ] **Step 5: Commit Android Bridge & cấu hình Android**

```powershell
git add crates/ash-android-bridge src-tauri/Cargo.toml src-tauri/src/lib.rs src-tauri/gen/android
git commit -m "feat(android): add Tauri v2 Kotlin SAF/Keystore bridge and hardened manifest"
```

---

### Task 7: Release Build 2 Nền tảng & Tự động Kiểm chứng `16 KiB` ELF Alignment + Giới hạn Dung lượng

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\scripts\verify-slice0-release.ps1`

**Interfaces:**
- Produces: Script kiểm chứng phát hành không khoan nhượng kiểm tra đủ 4 tiêu chí trên artifact Release thật vừa build.

- [ ] **Step 1: Viết `scripts/verify-slice0-release.ps1`**

Script nhận tham số đường dẫn Windows Release exe + Android `arm64-v8a` APK và kiểm tra tuần tự (dừng với exit code `1` ngay khi vi phạm):
1. Tổng dung lượng nhị phân Windows Release (`.exe` + `pdfium.dll` phân phối cạnh nhau) `<= 23,068,672` bytes (`22 MB`).
2. Dung lượng Android `arm64-v8a` APK `<= 25,165,824` bytes (`24 MB`).
3. Giải nén tạm mọi tệp `lib/arm64-v8a/*.so` (`libash_app.so`, `libpdfium.so`), chạy `$env:NDK_HOME\toolchains\llvm\prebuilt\windows-x86_64\bin\llvm-readelf.exe -l` xác nhận `100%` segment `LOAD` có `Align >= 0x4000` (`16384` bytes).
4. Dùng `apkanalyzer manifest print` (hoặc `aapt2 dump xmltree`) xác nhận `allowBackup="false"`, `extractNativeLibs="false"`, và `0` quyền cấm (`CAMERA`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, `MANAGE_EXTERNAL_STORAGE`, `READ_MEDIA_`).

- [ ] **Step 2: Chạy build Release Windows x64 và Android `aarch64` APK**

Run:
```powershell
. .\scripts\dev-env.ps1
npx tauri build --no-bundle
npx tauri android build --target aarch64 --apk --split-per-abi
```
Expected: Sinh thành công bản Windows Release (`.exe` + `pdfium.dll`) và APK `arm64-v8a` (`app-arm64-v8a-release*.apk`).

- [ ] **Step 3: Chạy `scripts/verify-slice0-release.ps1`**

Run:
```powershell
. .\scripts\dev-env.ps1; .\scripts\verify-slice0-release.ps1
```
Expected: Xuất bảng số đo thực tế và kết thúc với exit code `0` (`WIN_BYTES <= 23068672`, `APK_ARM64_BYTES <= 25165824`, `ELF_16KB_PASS=True`, `MANIFEST_HARDENING_PASS=True`).

- [ ] **Step 4: Commit script kiểm chứng Release**

```powershell
git add scripts/verify-slice0-release.ps1
git commit -m "chore(verify): add automated Slice 0 size, manifest, and 16 KiB ELF checker"
```

---

### Task 8: Kiểm chứng Thực nghiệm Cổng Slice 0 (`~500 MB PDF`, `TTFR`, `RAM`, Chọn chữ & `Telex` IME trên Windows + Android AVD `gmhs_qa_pixel`)

**Files:**
- Create: `d:\Dev\anesthesia-study-hub-rs\docs\benchmarks\slice-0-gate-report.md`

**Interfaces:**
- Produces: Bằng chứng thực nghiệm đo đạc trực tiếp trên cả Windows Release EXE và Android AVD `gmhs_qa_pixel` (kèm báo cáo chốt cổng Slice 0 trước khi mở khóa Slice 1).

- [ ] **Step 1: Chuẩn bị PDF kiểm chứng `~500 MB` trong thư mục gitignored `data/tmp/`**

Tạo hoặc đặt tệp PDF y khoa `~500 MB` (ví dụ sinh tệp `500` trang có dòng văn bản chữ rõ nét + stream ảnh nén thấp hợp lệ trong `d:\Dev\anesthesia-study-hub-rs\data\tmp\bench_500mb.pdf`, tuyệt đối nằm ngoài Git). Xác nhận `git status --short` bằng rỗng.

- [ ] **Step 2: Kiểm chứng thực tế trên Windows Release EXE**

Chạy bản Windows Release với `--ash-project-root d:\Dev\anesthesia-study-hub-rs`:
- Mở `bench_500mb.pdf`: ghi nhận thời gian khởi động nguội, `TTFR` trang đầu & nhảy trang `450`, RAM `Working Set` đỉnh qua `Get-Process` (`< 150 MB`).
- Kéo chuột bôi đen text trên lớp chữ trong suốt, `Ctrl+C` dán ra ô text kiểm tra khớp 100%.
- Bật **UniKey (`Telex`)**, gõ `"gây mê hồi sức"`, `"đường thở khó"` vào ô nhập liệu trong app: xác nhận tiếng Việt chuẩn và bộ đếm phím tắt `H`/`C`/`1–4` không bị kích hoạt nhầm (`0` misfire).

- [ ] **Step 3: Build APK `x86_64` cho AVD `gmhs_qa_pixel` và kiểm chứng thực tế trên Android**

Run:
```powershell
. .\scripts\dev-env.ps1
npx tauri android build --target x86_64 --apk --split-per-abi
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r <path-to-x86_64-apk>
```
Trên AVD `gmhs_qa_pixel`:
- Đẩy `bench_500mb.pdf` vào kho Downloads của AVD (chỉ để nạp qua SAF `Pick PDF`), bấm chọn qua `AshSafStoragePlugin` -> xác nhận PDF được chép gọn vào `<Context.filesDir>/ash_data/library/books/<uuid>.pdf` (0 tệp ngoài sandbox từ app).
- Đo `TTFR (< 50 ms)`, đo `adb shell dumpsys meminfo app.anesthesiastudyhub.rs` (`TOTAL PSS < 150,000 KB`).
- Chạm giữ chọn chữ trên PDF, bật **Gboard (`Telex`)** gõ tiếng Việt kiểm tra `0` nuốt dấu / `0` misfire phím tắt, test self-check `AshKeySealerPlugin`, kiểm tra `adb logcat -d` có `0` crash/fatal runtime errors.

- [ ] **Step 4: Ghi chép số liệu quan sát được vào `docs/benchmarks/slice-0-gate-report.md` và DỪNG báo cáo Product Owner**

Ghi nguyên văn số đo thực tế từ thiết bị (`WIN_SIZE_MB`, `APK_ARM64_MB`, `WIN_TTFR_MS`, `WIN_PEAK_RAM_MB`, `ANDROID_TTFR_MS`, `ANDROID_PSS_MB`, kết quả Telex/16 KiB/Manifest). **Dừng toàn bộ tác vụ mới và xin phê duyệt cổng Slice 0 của Product Owner trước khi lập kế hoạch và triển khai Slice 1.**

- [ ] **Step 5: Commit báo cáo cổng Slice 0**

```powershell
git add docs/benchmarks/slice-0-gate-report.md
git commit -m "docs(benchmarks): record Slice 0 dual-platform empirical gate verification"
```

---

## Lộ trình Các Kế hoạch Lát cắt Tiếp theo (Mở khóa sau Cổng Slice 0)

| Chặng | Tên bản kế hoạch kế tiếp (`docs/plans/`) | Điều kiện mở khóa bắt buộc |
|---|---|---|
| **Slice 1** | `docs/plans/YYYY-MM-DD-slice-1-sqlite-gmhs-resvg.md` | **Slice 0 Gate đạt 100%** (PO phê duyệt số đo thực nghiệm Win64 + Android) |
| **Slice 2** | `docs/plans/YYYY-MM-DD-slice-2-pdf-library-aho-corasick.md` | Slice 1 pass `cargo test` DB + GMHS v1 + `resvg` + DPAPI/Keystore |
| **Slice 3** | `docs/plans/YYYY-MM-DD-slice-3-workbench-desk-fsrs-flashcards.md` | Slice 2 pass đọc sách thật + highlight + chỉ mục `aho-corasick` |
| **Slice 4** | `docs/plans/YYYY-MM-DD-slice-4-dashboard-sync-release.md` | Slice 3 pass 4 trụ cột + FSRS-5 tất định + an toàn IME toàn hệ thống |
