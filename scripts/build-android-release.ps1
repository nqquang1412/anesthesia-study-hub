#requires -Version 5.1
[CmdletBinding()]
param([switch]$Qa, [string]$PrivateQbankZip)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$privateBank = $PSBoundParameters.ContainsKey('PrivateQbankZip')
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'dev-env.ps1')
. (Join-Path $PSScriptRoot 'assert-dist-offline.ps1')
. (Join-Path $PSScriptRoot 'assert-android-packages.ps1')
$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $root 'target' }

function Copy-AndroidReleaseLibrary([string]$Source, [string]$Destination) {
    # Tauri can leave a symlink to Cargo's output in jniLibs. Never write
    # through it or a hard link when staging an independent copy for strip.
    $name = [IO.Path]::GetFileName($Source)
    $staged = Join-Path $Destination $name
    $temp = Join-Path $Destination ('.stage-' + [Guid]::NewGuid().ToString('N'))
    try {
        [IO.File]::Copy($Source, $temp, $false)
        if ([IO.Directory]::Exists($staged)) { throw "Expected a library file: $name" }
        # File.Delete unlinks only this directory entry, even for a symlink.
        [IO.File]::Delete($staged)
        [IO.File]::Move($temp, $staged)
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
}
if ($privateBank) {
    if (!$Qa -or !$PrivateQbankZip) { throw 'Private QBank requires -Qa and the external QA ZIP.' }
    # Refuse even to start a build that might consume release signing configuration.
    if (Test-Path -LiteralPath (Join-Path $android 'keystore.properties') -ErrorAction Stop) {
        throw 'Private QBank requires a clean QA copy with no release signing configuration.'
    }
    . (Join-Path $PSScriptRoot 'assert-private-qbank-path.ps1')
    Assert-PrivateQbankPath -Path $PrivateQbankZip -CheckoutRoot $root
}
$previousTarget = $env:CARGO_TARGET_DIR
$previousZip = $env:ASH_PRIVATE_QBANK_ZIP
$features = 'tauri/custom-protocol'
Push-Location $root
try {
    $gradleConfig = Get-Content (Join-Path $android 'app/build.gradle.kts') -Raw
    $qaPackage = $gradleConfig.Contains('applicationId = "app.anesthesiastudyhub.rs.w4qa"')
    if ([bool]$Qa -ne $qaPackage) { throw 'QA requires the isolated w4qa project. Check the application ID before building.' }
    npm run build
    if ($LASTEXITCODE) { throw 'Vite build failed' }
    Assert-DistOfflineOnly -DistDir (Join-Path $root 'dist')
    if ($privateBank) {
        $target = Join-Path $root 'target\private-qa-qbank'
        $env:CARGO_TARGET_DIR = $target
        $env:ASH_PRIVATE_QBANK_ZIP = $PrivateQbankZip
        $features = 'tauri/custom-protocol,private-qa-qbank'
    }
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
        cargo @options build --locked --manifest-path src-tauri\Cargo.toml --lib --release --features $features --target $triple
        if ($LASTEXITCODE) { throw "Rust build failed ($triple)" }
        $dest = Join-Path $android "app\src\main\jniLibs\$($build.Abi)"
        New-Item -ItemType Directory -Force -Path $dest | Out-Null
        Copy-AndroidReleaseLibrary "$target\$triple\release\libash_app.so" $dest
        Copy-AndroidReleaseLibrary "$root\src-tauri\vendor\pdfium\$($build.Pdf)\libpdfium.so" $dest
        # AGP can retain symbols for all build types when the debug ABI glob matches.
        # Strip the staged copy only, leaving Cargo's output and source PDFium untouched.
        & "$llvm\llvm-strip.exe" --strip-unneeded "$dest\libash_app.so"
        if ($LASTEXITCODE) { throw "Cannot strip $triple" }
    }
    Push-Location $android
    try {
        # Read versionName and versionCode from the current tauri.conf.json on every release.
        .\gradlew.bat :app:assembleArm64Release :app:assembleX86_64Release -x rustBuildArm64Release -x rustBuildX86_64Release --no-daemon --no-configuration-cache
        if ($LASTEXITCODE) { throw 'Gradle build failed' }
    } finally { Pop-Location }
    Assert-AndroidBuildPair -RootPath $root
    if ($Qa) { Write-Host 'ANDROID_QA_PASS=True' } else { Write-Host 'ANDROID_RELEASE_PASS=True' }
} finally {
    if ($privateBank) {
        $env:CARGO_TARGET_DIR = $previousTarget
        $env:ASH_PRIVATE_QBANK_ZIP = $previousZip
    }
    Pop-Location
}
