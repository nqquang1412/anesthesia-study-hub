---
trigger: model_decision
description: Apply when editing Rust crates, Tauri commands/IPC, SQLite storage, Google Drive sync, Windows Portable packaging, or Android APK builds in anesthesia-study-hub-rs.
---

# Quy chuẩn Rust, Tauri v2, SQLite & Android (`anesthesia-study-hub-rs`)

1. **Cấu trúc Workspace (5 crates):** `ash-core`, `ash-storage`, `ash-sync`, `ash-android-bridge`, `src-tauri` (Tauri v2, Rust Edition 2024). Luôn chạy `cargo test --workspace --locked` và `cargo clippy --workspace --locked --all-targets -- -D warnings`.
2. **SQLite Schema v1 (`user_version = 1`) & bất biến `question_revisions`:** Không phá vỡ tương thích ngược với `data/db/anesthesia.sqlite`; giữ nguyên trigger bất biến `question_revisions`, lịch FSRS-5, cache tìm xuyên sách tách riêng `pdf_search_cache.sqlite` (`v3`) và định dạng sự kiện đồng bộ.
3. **Ranh giới lưu trữ cục bộ:**
   - **Windows Portable:** Chỉ lưu tại `<project-root>/data/` (đọc qua `ash-project-root.txt` UTF-8 không BOM cạnh `ash-app.exe`); tuyệt đối không ghi DB/PDF vào `%LOCALAPPDATA%`.
   - **Android:** Lưu tại `<filesDir>/ash_data/`; giữ nguyên `android:allowBackup="false"`, `android:extractNativeLibs="false"`, căn chỉnh ELF `16 KiB` (`arm64-v8a`), `0` quyền Camera/Storage cấm.
4. **Android Release Build:** Luôn chạy `npm run build` trước và **bắt buộc truyền `--features tauri/custom-protocol`** khi build Rust cho `aarch64-linux-android` / `x86_64-linux-android` (hoặc dùng `.\scripts\build-android-release.ps1`). Không chạy `adb uninstall` hay `adb shell pm clear` trên thiết bị thật khi chưa có xác nhận rõ ràng của PO.
5. **Zero-Secret Exposure:** Tuyệt đối không đọc, in ra terminal/log hay commit `.env.local`, `src-tauri/gen/android/keystore.properties`, `*.jks`, `*.keystore`, hoặc OAuth tokens. Đảm bảo `libash_app.so` trên Android không bao giờ nhúng Desktop Client Secret.
6. **Shell Windows PowerShell 5.1:** Dùng `;` và kiểm `$LASTEXITCODE`, không dùng `&&`/`||`. Nạp toolchain Android qua `. .\scripts\dev-env.ps1`.
