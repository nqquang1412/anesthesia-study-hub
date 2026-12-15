#requires -Version 5.1
param(
    [string]$OutputDir = 'dist-portable\AnesthesiaStudyHub',
    [string]$ProjectRoot = '',
    [switch]$Build,
    [switch]$CreateDesktopShortcut,
    [switch]$CreateStartMenuShortcut,
    [string]$SignCertThumbprint = '',
    [string]$TimestampUrl = 'http://timestamp.digicert.com',
    [switch]$RequireAuthenticode,
    [string]$PrivateQbankZip
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $repoRoot 'Cargo.toml'))) {
    throw "Unable to locate workspace Cargo.toml from $PSScriptRoot"
}

$privateBank = $PSBoundParameters.ContainsKey('PrivateQbankZip')
if ($privateBank) {
    . (Join-Path $PSScriptRoot 'assert-private-qbank-path.ps1')
    Assert-PrivateQbankPath -Path $PrivateQbankZip -CheckoutRoot $repoRoot
    Assert-PrivateQbankPath -Path $ProjectRoot -CheckoutRoot $repoRoot -RequireDirectory
}

if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    $resolvedProjectRoot = [System.IO.Path]::GetFullPath($repoRoot)
} elseif ([System.IO.Path]::IsPathRooted($ProjectRoot)) {
    $resolvedProjectRoot = [System.IO.Path]::GetFullPath($ProjectRoot)
} else {
    $resolvedProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $repoRoot $ProjectRoot))
}

if (-not (Test-Path -LiteralPath $resolvedProjectRoot -PathType Container)) {
    throw "ProjectRoot does not exist: $resolvedProjectRoot"
}

if ([System.IO.Path]::IsPathRooted($OutputDir)) {
    $resolvedOutputDir = [System.IO.Path]::GetFullPath($OutputDir)
} else {
    $resolvedOutputDir = [System.IO.Path]::GetFullPath((Join-Path $repoRoot $OutputDir))
}

$target = Join-Path $repoRoot 'target'
if ($privateBank) {
    if (!$Build -or !$PrivateQbankZip -or !$ProjectRoot -or $PSBoundParameters.ContainsKey('OutputDir') -or
        $SignCertThumbprint -or $RequireAuthenticode -or $CreateDesktopShortcut -or $CreateStartMenuShortcut -or
        (Get-ChildItem -LiteralPath $resolvedProjectRoot -Force | Select-Object -First 1)) {
        throw 'Private QA requires -Build, an empty -ProjectRoot and no publishing or shortcut options.'
    }
    $resolvedOutputDir = Join-Path $resolvedProjectRoot 'private-qa-app'
    $target = Join-Path $repoRoot 'target\private-qa-qbank'
}

if ($Build) {
    . (Join-Path $PSScriptRoot 'dev-env.ps1')
    Push-Location $repoRoot
    $previousTarget = $env:CARGO_TARGET_DIR
    $previousZip = $env:ASH_PRIVATE_QBANK_ZIP
    try {
        if ($privateBank) {
            $env:CARGO_TARGET_DIR = $target
            $env:ASH_PRIVATE_QBANK_ZIP = $PrivateQbankZip
            & npm run tauri -- build --no-bundle --features private-qa-qbank
        } else {
            & npm run tauri -- build --no-bundle
        }
        $buildExit = $LASTEXITCODE
    } finally {
        if ($privateBank) {
            $env:CARGO_TARGET_DIR = $previousTarget
            $env:ASH_PRIVATE_QBANK_ZIP = $previousZip
        }
        Pop-Location
    }
    if ($buildExit -ne 0) {
        throw "Windows release build failed with exit code $buildExit"
    }
}

$exeSrc = Join-Path $target 'release\ash-app.exe'
$pdfiumSrc = Join-Path $target 'release\pdfium.dll'
$pdfiumVendor = Join-Path $repoRoot 'src-tauri\vendor\pdfium\win-x64\pdfium.dll'

foreach ($requiredPath in @($exeSrc, $pdfiumSrc, $pdfiumVendor)) {
    if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
        throw "Required build artifact missing: $requiredPath (pass -Build or build release binaries first)"
    }
}

$releasePdfiumHash = (Get-FileHash -LiteralPath $pdfiumSrc -Algorithm SHA256).Hash.ToUpperInvariant()
$vendorPdfiumHash = (Get-FileHash -LiteralPath $pdfiumVendor -Algorithm SHA256).Hash.ToUpperInvariant()
if ($releasePdfiumHash -ne $vendorPdfiumHash) {
    throw "pdfium.dll SHA-256 mismatch: target\release=$releasePdfiumHash vs vendor=$vendorPdfiumHash"
}

if (-not (Test-Path -LiteralPath $resolvedOutputDir -PathType Container)) {
    New-Item -ItemType Directory -Path $resolvedOutputDir -Force | Out-Null
}

$exeDest = Join-Path $resolvedOutputDir 'ash-app.exe'
$pdfiumDest = Join-Path $resolvedOutputDir 'pdfium.dll'
Copy-Item -LiteralPath $exeSrc -Destination $exeDest -Force
Copy-Item -LiteralPath $pdfiumSrc -Destination $pdfiumDest -Force

function Find-WindowsSignTool {
    $cmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $kitsRoot = 'C:\Program Files (x86)\Windows Kits\10\bin'
    if (Test-Path -LiteralPath $kitsRoot -PathType Container) {
        $found = Get-ChildItem -LiteralPath $kitsRoot -Filter 'signtool.exe' -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\x64\\signtool\.exe$' } |
            Sort-Object FullName -Descending |
            Select-Object -First 1
        if ($found) { return $found.FullName }
    }
    return $null
}

$cleanThumb = ($SignCertThumbprint -replace '\s+', '').ToUpperInvariant()
$signTool = $null
if (-not [string]::IsNullOrWhiteSpace($cleanThumb)) {
    if ($cleanThumb -notmatch '^[0-9A-F]{40}$') {
        throw 'SignCertThumbprint must be a 40-character hexadecimal SHA-1 certificate thumbprint.'
    }
    $now = Get-Date
    $certMatch = $null
    foreach ($store in @('Cert:\CurrentUser\My', 'Cert:\LocalMachine\My')) {
        $certMatch = Get-ChildItem -Path $store -CodeSigningCert -ErrorAction SilentlyContinue |
            Where-Object {
                $_.Thumbprint.ToUpperInvariant() -eq $cleanThumb -and
                $_.HasPrivateKey -and
                $_.NotAfter -gt $now
            } |
            Select-Object -First 1
        if ($certMatch) { break }
    }
    if (-not $certMatch) {
        throw "No valid non-expired code-signing certificate with private key found for thumbprint $cleanThumb"
    }
    $signTool = Find-WindowsSignTool
    if (-not $signTool) {
        throw 'signtool.exe not found on PATH or under Windows Kits 10 x64.'
    }
    $signArgs = @('sign', '/fd', 'SHA256', '/sha1', $cleanThumb)
    if (-not [string]::IsNullOrWhiteSpace($TimestampUrl)) {
        $signArgs += @('/tr', $TimestampUrl, '/td', 'SHA256')
    }
    $signArgs += $exeDest
    & $signTool @signArgs
    if ($LASTEXITCODE -ne 0) {
        throw "signtool sign failed with exit code $LASTEXITCODE"
    }
}

$sig = Get-AuthenticodeSignature -FilePath $exeDest
Write-Output "AUTHENTICODE_STATUS=$($sig.Status)"
if ($sig.SignerCertificate) {
    Write-Output "AUTHENTICODE_SIGNER_THUMBPRINT=$($sig.SignerCertificate.Thumbprint)"
}
if ($RequireAuthenticode -or -not [string]::IsNullOrWhiteSpace($cleanThumb)) {
    if ($sig.Status -ne 'Valid') {
        throw "Authenticode signature check failed for $($exeDest): Status=$($sig.Status)"
    }
    if (-not $signTool) { $signTool = Find-WindowsSignTool }
    if (-not $signTool) {
        throw 'signtool.exe is required to verify Authenticode trust.'
    }
    & $signTool verify /pa $exeDest
    if ($LASTEXITCODE -ne 0) {
        throw "signtool verify /pa failed with exit code $LASTEXITCODE"
    }
}

$rootMarkerPath = Join-Path $resolvedOutputDir 'ash-project-root.txt'
[System.IO.File]::WriteAllText($rootMarkerPath, $resolvedProjectRoot, [System.Text.UTF8Encoding]::new($false))

function New-AppShortcut {
    param(
        [string]$ShortcutPath,
        [string]$TargetExe,
        [string]$WorkingDir
    )
    $parentDir = Split-Path -Parent $ShortcutPath
    if ($parentDir -and -not (Test-Path -LiteralPath $parentDir -PathType Container)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }
    $shell = New-Object -ComObject WScript.Shell
    try {
        $shortcut = $shell.CreateShortcut($ShortcutPath)
        $shortcut.TargetPath = $TargetExe
        $shortcut.WorkingDirectory = $WorkingDir
        $shortcut.IconLocation = "$TargetExe,0"
        $shortcut.Description = 'Anesthesia Study Hub RS (Portable)'
        $shortcut.Save()
    } finally {
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
    }
}

if ($CreateDesktopShortcut) {
    $desktopDir = [Environment]::GetFolderPath('Desktop')
    if (-not [string]::IsNullOrWhiteSpace($desktopDir)) {
        New-AppShortcut -ShortcutPath (Join-Path $desktopDir 'Anesthesia Study Hub.lnk') -TargetExe $exeDest -WorkingDir $resolvedOutputDir
    }
}

if ($CreateStartMenuShortcut) {
    $programsDir = [Environment]::GetFolderPath('Programs')
    if (-not [string]::IsNullOrWhiteSpace($programsDir)) {
        New-AppShortcut -ShortcutPath (Join-Path $programsDir 'Anesthesia Study Hub.lnk') -TargetExe $exeDest -WorkingDir $resolvedOutputDir
    }
}

$totalBytes = [long]((Get-ChildItem -LiteralPath $resolvedOutputDir -File | Measure-Object -Property Length -Sum).Sum)
$oauthEnvPresent = Test-Path -LiteralPath (Join-Path $resolvedProjectRoot '.env.local') -PathType Leaf

Write-Output "PORTABLE_DIR=$resolvedOutputDir"
Write-Output "PROJECT_ROOT=$resolvedProjectRoot"
Write-Output "PDFIUM_SHA256=$releasePdfiumHash"
Write-Output "TOTAL_BYTES=$totalBytes"
Write-Output "OAUTH_ENV_LOCAL_PRESENT=$oauthEnvPresent"
