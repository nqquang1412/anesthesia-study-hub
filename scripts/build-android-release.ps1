#requires -Version 5.1
[CmdletBinding()]
param([switch]$Qa)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'dev-env.ps1')
. (Join-Path $PSScriptRoot 'assert-dist-offline.ps1')
. (Join-Path $PSScriptRoot 'assert-android-packages.ps1')
$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $root 'target' }
Push-Location $root
try {
    $gradleConfig = Get-Content (Join-Path $android 'app/build.gradle.kts') -Raw
    $qaPackage = $gradleConfig.Contains('applicationId = "app.anesthesiastudyhub.rs.w4qa"')
    if ([bool]$Qa -ne $qaPackage) { throw 'QA requires the isolated w4qa project. Check the application ID before building.' }
    npm run build
    if ($LASTEXITCODE) { throw 'Vite build failed' }
    Assert-DistOfflineOnly -DistDir (Join-Path $root 'dist')
    foreach ($build in $builds) {
        $triple = $build.Rust
        $suffix = $triple.Replace('-', '_')
        $compiler = Join-Path $llvm "$($triple)26-clang.cmd"
        Set-Item "Env:CARGO_TARGET_$($suffix.ToUpperInvariant())_LINKER" $compiler
        Set-Item "Env:CC_$suffix" $compiler
        Set-Item "Env:AR_$suffix" (Join-Path $llvm 'llvm-ar.exe')
        $options = @()
        if ($Qa) {
            $options = @('--config','profile.release.package.ash-core.codegen-units=3','--config','profile.release.package.ash-app.codegen-units=3')
        }
        cargo @options build --locked --manifest-path src-tauri\Cargo.toml --lib --release --features tauri/custom-protocol --target $triple
        if ($LASTEXITCODE) { throw "Rust build failed ($triple)" }
        $dest = Join-Path $android "app\src\main\jniLibs\$($build.Abi)"
        New-Item -ItemType Directory -Force -Path $dest | Out-Null
        Copy-Item -LiteralPath "$target\$triple\release\libash_app.so","src-tauri\vendor\pdfium\$($build.Pdf)\libpdfium.so" -Destination $dest -Force
        # AGP can retain symbols for all build types when the debug ABI glob matches.
        # Strip the staged copy only, leaving Cargo's output and source PDFium untouched.
        & "$llvm\llvm-strip.exe" --strip-unneeded "$dest\libash_app.so"
        if ($LASTEXITCODE) { throw "Cannot strip $triple" }
    }
    Push-Location $android
    try {
        .\gradlew.bat :app:assembleArm64Release :app:assembleX86_64Release -x rustBuildArm64Release -x rustBuildX86_64Release --no-daemon
        if ($LASTEXITCODE) { throw 'Gradle build failed' }
    } finally { Pop-Location }
    Assert-AndroidBuildPair -RootPath $root
    if ($Qa) { Write-Host 'ANDROID_QA_PASS=True' } else { Write-Host 'ANDROID_RELEASE_PASS=True' }
} finally { Pop-Location }
