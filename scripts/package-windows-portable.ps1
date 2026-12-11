#requires -Version 5.1
param(
    [string]$OutputDir = 'dist-portable\AnesthesiaStudyHub',
    [string]$ProjectRoot = '',
    [switch]$Build,
    [switch]$CreateDesktopShortcut,
    [switch]$CreateStartMenuShortcut
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $repoRoot 'Cargo.toml'))) {
    throw "Unable to locate workspace Cargo.toml from $PSScriptRoot"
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

if ($Build) {
    . (Join-Path $PSScriptRoot 'dev-env.ps1')
    Push-Location $repoRoot
    try {
        & npm run tauri -- build --no-bundle
        $buildExit = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    if ($buildExit -ne 0) {
        throw "Windows release build failed with exit code $buildExit"
    }
}

$exeSrc = Join-Path $repoRoot 'target\release\ash-app.exe'
$pdfiumSrc = Join-Path $repoRoot 'target\release\pdfium.dll'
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
