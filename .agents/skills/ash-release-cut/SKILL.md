---
name: ash-release-cut
description: Prepare and gate a dual-platform Windows Portable and Android APK release for anesthesia-study-hub-rs. Use ONLY when the Product Owner explicitly requests preparing a version bump, release candidate, tag, or GitHub Release.
---

# Quy trình Chuẩn bị & Phát hành Hai Nền tảng (`PO Approval Gate`)

> **Cổng phê duyệt PO bắt buộc:** Tuyệt đối **không** tự tăng version (`package.json`, `Cargo.toml`, `tauri.conf.json`, Android `versionCode`), **không** tạo tag Git (`v*`), **không** chạy `gh release create`, và **không** chạy `adb uninstall` / `adb shell pm clear` trên thiết bị thật nếu chưa có xác nhận rõ ràng của PO.

1. **Xác nhận điều kiện tiên quyết từ PO:**
   - Chốt phiên bản mục tiêu (`semver`), ghi chú phát hành, và xác nhận kho làm việc sạch trên `main` với mọi PR mục tiêu đã hợp nhất và CI xanh.
2. **Kiểm chứng toàn diện bằng `ash-release-verify`:**
   - Chạy đầy đủ quy trình kỹ năng [`ash-release-verify`](../ash-release-verify/SKILL.md), gồm cả `cargo test --release`, bài test `650 MiB` Drive mock (`--ignored` khi chạy cổng phát hành), và `.\scripts\verify-slice4-release.ps1` đến khi đạt **`SLICE4_VERIFY_PASS=True`**.
3. **Đóng gói & Xác minh Nhị phân Độc lập:**
   - **Windows Portable (`dist-portable/AnesthesiaStudyHub/`):** chạy `.\scripts\package-windows-portable.ps1 -Build`; xác minh mở lại lần hai hiện cửa sổ chính và có `ash-project-root.txt`.
   - **Android APKs (`arm64-v8a` & `x86_64`):** chạy `. .\scripts\dev-env.ps1; .\scripts\build-android-release.ps1`; xác minh chữ ký bằng `apksigner verify --verbose --print-certs`, căn chỉnh `16 KiB` và `0` dấu hiệu Desktop Client Secret trong `libash_app.so`.
   - Tuyệt đối **không** dùng bản `-Qa` (`w4qa` + debug keystore) để phát hành chính thức.
4. **Cập nhật [`CHANGELOG.md`](../../../CHANGELOG.md) & Tệp kiểm băm:**
   - Cập nhật mục phát hành mới trong `CHANGELOG.md` và lập `SHA256SUMS.txt` + `HUONG-DAN.md` bằng tiếng Việt (`PO-20`).
   - Chỉ gắn các tệp cài đặt đã xác minh lên GitHub Release sau khi PO duyệt; **không** upload QA artifacts thô lên Release.
