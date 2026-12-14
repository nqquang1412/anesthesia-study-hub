---
name: ash-release-verify
description: Run the dual-platform quality, security, offline-bundle, and Slice 4 release verification checklist for anesthesia-study-hub-rs on Windows PowerShell 5.1. Use when asked to verify tests, security scans, offline dist assets, Windows Portable packaging, or Android release readiness.
---

# Quy trình Kiểm chứng Chất lượng, Bảo mật & Phát hành (`anesthesia-study-hub-rs`)

Thực hiện trên Windows PowerShell 5.1 tại thư mục gốc `anesthesia-study-hub-rs` (dùng `;`, kiểm `$LASTEXITCODE`, không dùng `&&`/`||`):

1. **Nạp toolchain Android:**
   ```powershell
   . .\scripts\dev-env.ps1
   ```
2. **Rust tests & Clippy:**
   ```powershell
   cargo test --workspace --locked; if ($LASTEXITCODE -ne 0) { throw "cargo test failed" }
   cargo clippy --workspace --locked --all-targets -- -D warnings; if ($LASTEXITCODE -ne 0) { throw "clippy failed" }
   ```
3. **Frontend TypeScript & Vitest (giữ nguyên biến `CI`):**
   ```powershell
   npx tsc --noEmit; if ($LASTEXITCODE -ne 0) { throw "tsc failed" }
   npm test -- --run; if ($LASTEXITCODE -ne 0) { throw "vitest failed" }
   ```
   *(Launcher [`scripts/run-vitest.mjs`](../../../scripts/run-vitest.mjs) tự chuẩn hóa chữ hoa/thường `cwd` trên Windows; không cần xóa biến `CI`.)*
4. **Cổng Bảo mật & Bí mật (`Zero-Secret Exposure`):**
   ```powershell
   node scripts/check-tracked-secrets.mjs; if ($LASTEXITCODE -ne 0) { throw "tracked secrets guard failed" }
   gitleaks git --redact --no-banner; if ($LASTEXITCODE -ne 0) { throw "gitleaks failed" }
   cargo audit; if ($LASTEXITCODE -ne 0) { throw "cargo audit failed" }
   if (Test-Path deny.toml) { cargo deny check; if ($LASTEXITCODE -ne 0) { throw "cargo deny failed" } }
   ```
   *(Tuyệt đối không đọc hay in `.env.local`, `keystore.properties`, `*.jks` hoặc `data/`.)*
5. **Kiểm tra gói ngoại tuyến `dist/` (`0` CDN):**
   ```powershell
   npm run build; if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
   . .\scripts\assert-dist-offline.ps1; Assert-DistOfflineOnly -DistDir .\dist
   ```
6. **Đóng gói & Cổng phát hành 2 nền tảng (chỉ chạy khi cần build/verify release):**
   - Windows Portable: `.\scripts\package-windows-portable.ps1 -Build`
   - Android Release APKs (`--features tauri/custom-protocol`, strip, Gradle, `apksigner verify`): `.\scripts\build-android-release.ps1`
   - Cổng phát hành tổng hợp: `.\scripts\verify-slice4-release.ps1` *(phải đạt `SLICE4_VERIFY_PASS=True`; chỉ dùng `-Qa` trên bản sao QA đã cô lập sẵn `w4qa`)*.
   - **Nhắc nhở:** Không chạy `adb uninstall` hoặc `adb shell pm clear` trên thiết bị thật khi chưa có phê duyệt của PO.
