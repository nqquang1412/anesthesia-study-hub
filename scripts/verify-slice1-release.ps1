#requires -Version 5.1
param(
    [string]$WindowsExePath = 'target\release\ash-app.exe',
    [string]$WindowsPdfiumPath = 'target\release\pdfium.dll',
    [string]$Arm64ApkPath = ''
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
$rustToolchainCandidates += 'C:\Users\JimmyNgo\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin'
$rustToolchainBin = @($rustToolchainCandidates | Where-Object { $_ -and (Test-Path $_) }) | Select-Object -First 1

$cargoCandidates = @()
if ($env:CARGO_HOME) {
    $cargoCandidates += (Join-Path $env:CARGO_HOME 'bin')
}
if ($env:USERPROFILE) {
    $cargoCandidates += (Join-Path $env:USERPROFILE '.cargo\bin')
}
$cargoCandidates += 'C:\Users\JimmyNgo\.cargo\bin'
$cargoBin = @($cargoCandidates | Where-Object { $_ -and (Test-Path $_) }) | Select-Object -First 1

$prependRust = @(@($rustToolchainBin, $cargoBin) | Where-Object { $_ })
if ($prependRust.Count -gt 0) {
    $rawPathItems = if ($env:Path) { $env:Path -split ';' } else { @() }
    $filteredPath = @($rawPathItems | Where-Object { $_ -and -not ($prependRust -contains $_) })
    $env:Path = (($prependRust + $filteredPath) -join ';')
}

. (Join-Path $PSScriptRoot 'dev-env.ps1')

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

Push-Location $repoRoot
try {
    Invoke-CheckedStep -Label 'cargo test --workspace' -Action {
        cargo test --workspace
    }

    Invoke-CheckedStep -Label 'cargo clippy --workspace --all-targets -- -D warnings' -Action {
        cargo clippy --workspace --all-targets -- -D warnings
    }

    Invoke-CheckedStep -Label 'npm test -- --run' -Action {
        npm test -- --run
    }

    Invoke-CheckedStep -Label 'npx tsc --noEmit' -Action {
        npx tsc --noEmit
    }

    Invoke-CheckedStep -Label 'npm run build' -Action {
        npm run build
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

Write-Host 'SLICE1_VERIFY_PASS=True'
