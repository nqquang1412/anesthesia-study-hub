#requires -Version 5.1
# Chạy từ root. Không build, không đọc kho dữ liệu hoặc cấu hình ký.
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath 'crates/ash-core/Cargo.toml')) { throw 'Sai thư mục' }

gitleaks git --redact --no-banner
if ($LASTEXITCODE) { throw 'Gitleaks' }
cargo audit
if ($LASTEXITCODE) { throw 'RustSec' }
npm audit --package-lock-only
if ($LASTEXITCODE) { throw 'npm audit' }

# Cargo.lock chứa cả các tính năng tùy chọn. Kiểm cả đồ thị của binary,
# gồm build dependencies, theo đúng feature và target của bản QA.
foreach ($arch in 'x86_64-pc-windows-msvc', 'aarch64-linux-android', 'x86_64-linux-android') {
    $tree = cargo tree --locked -p ash-app --target $arch --features tauri/custom-protocol --edges normal,build --prefix none --format '{p}'
    if ($LASTEXITCODE) { throw "cargo tree $arch" }
    if ($tree -match '^chrono v') { throw "Cần đánh giá lại RUSTSEC-2026-0543 trên $arch" }
    $packages = $tree -replace ' \(\*\)$', '' | Sort-Object -Unique
    foreach ($name in 'libsqlite3-sys', 'rusqlite', 'zip') {
        $entries = @($packages -match "^$name v")
        if ($entries.Count -ne 1) { throw "Cần đối chiếu các phiên bản $name trên $arch" }
        Write-Output "$arch $entries"
    }
    Write-Output "$arch chrono=0"
}
