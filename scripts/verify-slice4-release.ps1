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

function Assert-DistOfflineOnly {
    param(
        [Parameter(Mandatory = $true)][string]$DistDir
    )

    if (-not (Test-Path $DistDir)) {
        throw "Missing dist output directory: $DistDir"
    }

    $indexHtml = Join-Path $DistDir 'index.html'
    if (-not (Test-Path $indexHtml)) {
        throw "Missing dist/index.html at $indexHtml"
    }

    $htmlContent = Get-Content -Path $indexHtml -Raw -Encoding UTF8
    if ($htmlContent -match '(?i)<(script|link|img|iframe)\b[^>]*\b(src|href)\s*=\s*["''](https?:|//)') {
        throw "External asset URL detected in dist/index.html: $($Matches[0])"
    }

    $distFiles = @(Get-ChildItem -Path $DistDir -Recurse -File)
    $scanFiles = @($distFiles | Where-Object { $_.Extension -in @('.html', '.js', '.css') })
    if ($scanFiles.Count -eq 0) {
        throw "No built HTML/JS/CSS artifacts found in $DistDir"
    }

    $forbiddenCdnHosts = @(
        'fonts.googleapis.com',
        'fonts.gstatic.com',
        'cdn.jsdelivr.net',
        'unpkg.com',
        'cdnjs.cloudflare.com',
        'esm.sh',
        'cdn.tailwindcss.com',
        'ajax.googleapis.com'
    )

    foreach ($file in $scanFiles) {
        $text = Get-Content -Path $file.FullName -Raw -Encoding UTF8
        if ($file.Extension -eq '.css' -and $text -match '(?i)url\(\s*["'']?(https?:|//)') {
            throw "External CSS url() detected in $($file.Name): $($Matches[0])"
        }
        if ($file.Extension -eq '.css' -and $text -match '(?i)@import\s+["'']?(https?:|//)') {
            throw "External CSS @import detected in $($file.Name): $($Matches[0])"
        }

        foreach ($cdn in $forbiddenCdnHosts) {
            if ($text -match [regex]::Escape($cdn)) {
                throw "Forbidden CDN host '$cdn' detected in $($file.FullName)"
            }
        }

        $urlMatches = @([regex]::Matches($text, 'https?://[^\s"''`<>()\\,;]+'))
        foreach ($m in $urlMatches) {
            $url = $m.Value
            $isAllowedNonCdn =
                ($url -match '^https?://www\.w3\.org/') -or
                ($url -match '^https://react\.dev/errors') -or
                ($file.Extension -eq '.css' -and $url -eq 'https://tailwindcss.com') -or
                ($url -match '^https?://ash(pdf|media)\.localhost([/?]|$)')
            if (-not $isAllowedNonCdn) {
                throw "Unexpected external URL '$url' detected in $($file.FullName)"
            }
        }
    }

    $totalBytes = 0L
    foreach ($f in $distFiles) {
        $totalBytes += $f.Length
    }
    $woffCount = @($distFiles | Where-Object { $_.Extension -eq '.woff2' }).Count
    if ($woffCount -le 0) {
        throw "Expected bundled offline .woff2 fonts in $DistDir, found $woffCount"
    }
    Write-Host "DIST_OFFLINE_PASS=True files=$($distFiles.Count) woff2=$woffCount totalBytes=$totalBytes"
}

Push-Location $repoRoot
try {
    Invoke-CheckedStep -Label 'cargo test --workspace' -Action {
        cargo test --workspace
    }

    Invoke-CheckedStep -Label 'cargo clippy --workspace --all-targets -- -D warnings' -Action {
        cargo clippy --workspace --all-targets -- -D warnings
    }

    Invoke-CheckedStep -Label 'cargo test --release -p ash-core (analytics, backup, FSRS-5)' -Action {
        cargo test --release -p ash-core --test analytics_dashboard_tests --test backup_restore_tests --test srs_fsrs5_tests
    }

    Invoke-CheckedStep -Label 'cargo test --release -p ash-sync (merge, local zip, Drive mocks)' -Action {
        cargo test --release -p ash-sync --test sync_merge_and_zip_tests --test google_drive_mock_tests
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

Write-Host 'SLICE4_VERIFY_PASS=True'
