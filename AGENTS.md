# AGENTS.md — Hướng dẫn Khởi động cho Codex & Coding Agents

> **Đọc đầu tiên:** Mở [`docs/HANDOFF.md`](./docs/HANDOFF.md) để nắm ngay commit `HEAD` hiện tại, tình trạng đồng bộ của file build Windows/Android, các bug đã tìm thấy và danh sách TODO theo thứ tự ưu tiên (`P0` → `P1` → `P2`).

## 1. Tổng quan Dự án
- **Anesthesia Study Hub RS** (`app.anesthesiastudyhub.rs`): ứng dụng học tập y khoa chuyên ngành Gây mê Hồi sức chạy **100% ngoại tuyến** trên **Windows Desktop (Portable)** và **Android** (`Tauri v2` + Rust crates `ash-core`, `ash-storage`, `ash-sync`, `ash-android-bridge`, `src-tauri` + React 19 / TypeScript / Tailwind v4).
- **Quy ước ngôn ngữ (`PO-20`):** Phản hồi, tài liệu và UI dùng **tiếng Việt**, giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh.

## 2. Ràng buộc Kiến trúc & Bảo mật Bắt buộc
1. **Zero-Secret Exposure:** Tuyệt đối **không** đọc, in ra terminal/log hay commit các tệp `.env.local`, `src-tauri/gen/android/keystore.properties`, `*.jks`, `*.keystore`, hoặc token OAuth.
2. **Ranh giới lưu trữ cục bộ:**
   - **Windows:** Chỉ dùng `<project-root>/data/` (xác định qua `ash-project-root.txt` UTF-8 không BOM cạnh `ash-app.exe`); **không** lưu DB/PDF vào `%LOCALAPPDATA%`.
   - **Android:** Lưu tại `<filesDir>/ash_data/`; giữ nguyên `android:allowBackup="false"`, `android:extractNativeLibs="false"`, căn chỉnh ELF `16 KiB` (`arm64-v8a`), và `0` quyền Camera/Storage cấm.
   - Không chạy `adb uninstall` hoặc `adb shell pm clear` trên thiết bị thật nếu người dùng chưa đồng ý rõ ràng.
3. **Ổn định dữ liệu & Y khoa:** Giữ nguyên `non-CDS`, bất biến `question_revisions`, tương thích ngược `SQLite Schema v1` (`user_version = 1`), và `0` CDN/font ngoài trong `dist/`.
4. **An toàn bộ gõ tiếng Việt (`Telex`/`VNI`):** Luôn chặn phím tắt khi `event.isComposing || event.keyCode === 229` hoặc đang nhập liệu.

## 3. Lệnh Chuẩn & Bẫy Quan trọng (Windows PowerShell 5.1)
*(Shell là Windows PowerShell 5.1 — dùng `;` và kiểm `$LASTEXITCODE`, **không** dùng `&&` hoặc `||`.)*

- **Nạp toolchain Android:** `. .\scripts\dev-env.ps1` (`JAVA_HOME`, `ANDROID_HOME`, `NDK_HOME=28.2.13676358`).
- **Rust tests & lint:** `cargo test --workspace` và `cargo clippy --workspace --all-targets -- -D warnings`.
- **Frontend checks:** `npx tsc --noEmit` và `npm test -- --run` *(qua launcher `scripts/run-vitest.mjs` chuẩn hóa Windows `cwd`, giữ nguyên biến `CI`; xem [`docs/RUNBOOK.md`](./docs/RUNBOOK.md))*.
- **Windows Portable:** `.\scripts\package-windows-portable.ps1 -Build` *(mặc định không tạo shortcut nếu người dùng không yêu cầu)*.
- **Android Release APKs:** Luôn chạy `npm run build` trước và **bắt buộc truyền `--features tauri/custom-protocol`** khi chạy `cargo build` cho `aarch64-linux-android` / `x86_64-linux-android` (xem lệnh đầy đủ trong [`docs/HANDOFF.md`](./docs/HANDOFF.md)), sau đó xác minh bằng `apksigner verify` và đảm bảo Android `.so` không chứa Desktop Client Secret.
- **Cổng phát hành 2 nền tảng:** `.\scripts\verify-slice4-release.ps1` (phải đạt `SLICE4_VERIFY_PASS=True` trước khi phát hành).

## 4. Tài liệu Cốt lõi
- Bàn giao & TODO hiện hành: [`docs/HANDOFF.md`](./docs/HANDOFF.md)
- Đặc tả kiến trúc gốc: [`docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md`](./docs/specs/2026-12-09-anesthesia-study-hub-rs-design.md)
- Lộ trình hậu-v1 & thiết kế Chặng 1: [`docs/specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md`](./docs/specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md)
- Hướng dẫn Google Drive OAuth & Keystore: [`docs/guides/google-drive-oauth-setup.md`](./docs/guides/google-drive-oauth-setup.md)
- Báo cáo kiểm chứng phát hành Chặng 1: [`docs/benchmarks/v1.0.x-hardening-gate-report.md`](./docs/benchmarks/v1.0.x-hardening-gate-report.md)
