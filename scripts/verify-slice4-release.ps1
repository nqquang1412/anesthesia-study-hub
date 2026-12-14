#requires -Version 5.1
param(
    [string]$WindowsExePath = 'target\release\ash-app.exe',
    [string]$WindowsPdfiumPath = 'target\release\pdfium.dll',
    [string]$Arm64ApkPath = '',
    [string]$X64ApkPath = '',
    [switch]$Qa,
    [switch]$RequireAuthenticode
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $repoRoot 'Cargo.toml'))) {
    throw "Unable to locate workspace Cargo.toml from $PSScriptRoot"
}

$rustToolchainCandidates = @()
if ($env:RUSTUP_HOME) {
    $rustToolchainCandidates += (Join-Path $env:RUSTUP_HOME 'toolchains\stable-x86_64-pc-windows-msvc\bin')
}
if ($env:USERPROFILE) {
    $rustToolchainCandidates += (Join-Path $env:USERPROFILE '.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin')
}
$rustToolchainBin = @($rustToolchainCandidates | Where-Object { $_ -and (Test-Path $_) }) | Select-Object -First 1

$cargoCandidates = @()
if ($env:CARGO_HOME) {
    $cargoCandidates += (Join-Path $env:CARGO_HOME 'bin')
}
if ($env:USERPROFILE) {
    $cargoCandidates += (Join-Path $env:USERPROFILE '.cargo\bin')
}
$cargoBin = @($cargoCandidates | Where-Object { $_ -and (Test-Path $_) }) | Select-Object -First 1

$prependRust = @(@($rustToolchainBin, $cargoBin) | Where-Object { $_ })
if ($prependRust.Count -gt 0) {
    $rawPathItems = if ($env:Path) { $env:Path -split ';' } else { @() }
    $filteredPath = @($rawPathItems | Where-Object { $_ -and -not ($prependRust -contains $_) })
    $env:Path = (($prependRust + $filteredPath) -join ';')
}

. (Join-Path $PSScriptRoot 'dev-env.ps1')

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    throw 'cargo executable not found on PATH after configuring Rust toolchain.'
}
if (-not (Get-Command rustc -ErrorAction SilentlyContinue)) {
    throw 'rustc executable not found on PATH after configuring Rust toolchain.'
}

function Invoke-CheckedStep {
    param(
        [Parameter(Mandatory = $true)][string]$Label,
        [Parameter(Mandatory = $true)][scriptblock]$Action
    )
    Write-Host "==> $Label"
    $global:LASTEXITCODE = 0
    & $Action
    $code = $LASTEXITCODE
    if ($code -ne 0) {
        throw "Step '$Label' failed with exit code $code"
    }
}

. (Join-Path $PSScriptRoot 'assert-dist-offline.ps1')
. (Join-Path $PSScriptRoot 'assert-android-packages.ps1')

Push-Location $repoRoot
try {
    $version = Get-ReleaseVersion $repoRoot
    Write-Host "Verifying $($version.Name) (Android $($version.Code))"
    $portableDll = Get-Item -LiteralPath $WindowsPdfiumPath -ErrorAction Stop
    $vendorDll = Join-Path $repoRoot 'src-tauri/vendor/pdfium/win-x64/pdfium.dll'
    if ((Get-FileHash -LiteralPath $portableDll.FullName).Hash -ne (Get-FileHash -LiteralPath $vendorDll).Hash) {
        throw 'Unexpected Windows Portable PDFium binary'
    }
    $winExeResolved = if ([System.IO.Path]::IsPathRooted($WindowsExePath)) { $WindowsExePath } else { Join-Path $repoRoot $WindowsExePath }
    $winSig = Get-AuthenticodeSignature -FilePath $winExeResolved
    Write-Host "WINDOWS_AUTHENTICODE_STATUS=$($winSig.Status)"
    if ($winSig.SignerCertificate) {
        Write-Host "WINDOWS_AUTHENTICODE_THUMBPRINT=$($winSig.SignerCertificate.Thumbprint)"
    }
    if ($RequireAuthenticode) {
        if ($winSig.Status -ne 'Valid') {
            throw "Windows Authenticode signature required, but Status=$($winSig.Status)"
        }
        $signToolCmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
        $signTool = if ($signToolCmd) {
            $signToolCmd.Source
        } else {
            Get-ChildItem -LiteralPath 'C:\Program Files (x86)\Windows Kits\10\bin' -Filter 'signtool.exe' -Recurse -ErrorAction SilentlyContinue |
                Where-Object { $_.FullName -match '\\x64\\signtool\.exe$' } |
                Sort-Object FullName -Descending |
                Select-Object -First 1 -ExpandProperty FullName
        }
        if (-not $signTool) {
            throw 'signtool.exe not found to verify Windows Authenticode signature'
        }
        & $signTool verify /pa /v $winExeResolved
        if ($LASTEXITCODE -ne 0) {
            throw "signtool verify /pa failed with exit code $LASTEXITCODE"
        }
    }
    Invoke-CheckedStep -Label 'cargo test --workspace' -Action {
        cargo test --workspace --locked
    }

    Invoke-CheckedStep -Label 'cargo clippy --workspace --all-targets -- -D warnings' -Action {
        cargo clippy --workspace --locked --all-targets -- -D warnings
    }

    Invoke-CheckedStep -Label 'cargo test --release -p ash-core (analytics, backup, FSRS-5)' -Action {
        cargo test --locked --release -p ash-core --test analytics_dashboard_tests --test backup_restore_tests --test srs_fsrs5_tests
    }

    Invoke-CheckedStep -Label 'cargo test --release -p ash-sync (merge, local zip, Drive mocks)' -Action {
        cargo test --locked --release -p ash-sync --test sync_merge_and_zip_tests --test google_drive_mock_tests
    }

    Invoke-CheckedStep -Label 'Drive interrupted upload (650 MiB, offline mock)' -Action {
        $largeUpload = cargo test --locked --release -p ash-sync --test google_drive_mock_tests drive_resumes_a_650_mib_book -- --exact --ignored --test-threads=1
        $largeUpload | ForEach-Object { Write-Host $_ }
        if ($LASTEXITCODE -or !($largeUpload -match 'test result: ok\. 1 passed;')) {
            throw 'The 650 MiB offline upload test did not pass'
        }
    }

    Invoke-CheckedStep -Label 'npm test -- --run' -Action {
        $hadCi = Test-Path Env:CI
        $prevCi = if ($hadCi) { $env:CI } else { $null }
        Remove-Item Env:CI -ErrorAction SilentlyContinue
        try {
            npm test -- --run
        }
        finally {
            if ($hadCi) {
                $env:CI = $prevCi
            } else {
                Remove-Item Env:CI -ErrorAction SilentlyContinue
            }
        }
    }

    Invoke-CheckedStep -Label 'npx tsc --noEmit' -Action {
        npx tsc --noEmit
    }

    Invoke-CheckedStep -Label 'npm run build' -Action {
        npm run build
    }

    Invoke-CheckedStep -Label 'Verify dist/ has 0 external CDN assets' -Action {
        Assert-DistOfflineOnly -DistDir (Join-Path $repoRoot 'dist')
    }

    $androidGenDir = Join-Path $repoRoot 'src-tauri\gen\android'
    if (-not (Test-Path (Join-Path $androidGenDir 'gradlew.bat'))) {
        throw "Missing gradlew.bat under $androidGenDir"
    }
    Push-Location $androidGenDir
    try {
        Invoke-CheckedStep -Label 'gradlew :ash-android-bridge:testDebugUnitTest' -Action {
            .\gradlew.bat :ash-android-bridge:testDebugUnitTest --no-daemon
        }
    }
    finally {
        Pop-Location
    }

    if (!$Arm64ApkPath) {
        $Arm64ApkPath = Join-Path $androidGenDir 'app\build\outputs\apk\arm64\release\app-arm64-release.apk'
    }
    Assert-AndroidBuildPair -RootPath $repoRoot -ArmPath $Arm64ApkPath -X64Path $X64ApkPath -ExePath $WindowsExePath
    $verifySlice0 = Join-Path $PSScriptRoot 'verify-slice0-release.ps1'
    Invoke-CheckedStep -Label 'verify-slice0-release.ps1 (Release sizes, 16 KiB ELF, Manifest hardening)' -Action {
        if ($Arm64ApkPath) {
            & $verifySlice0 -WindowsExePath $WindowsExePath -WindowsPdfiumPath $WindowsPdfiumPath -Arm64ApkPath $Arm64ApkPath
        } else {
            & $verifySlice0 -WindowsExePath $WindowsExePath -WindowsPdfiumPath $WindowsPdfiumPath
        }
    }
}
catch {
    Write-Error $_ -ErrorAction Continue
    exit 1
}
finally {
    Pop-Location
}

if ($Qa) { Write-Host 'SLICE4_QA_PASS=True' } else { Write-Host 'SLICE4_VERIFY_PASS=True' }
