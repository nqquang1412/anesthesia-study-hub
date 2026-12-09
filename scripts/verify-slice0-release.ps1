#requires -Version 5.1
param(
    [string]$WindowsExePath = 'target\release\ash-app.exe',
    [string]$WindowsPdfiumPath = 'target\release\pdfium.dll',
    [string]$Arm64ApkPath = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$winLimit = 23068672    # 22 MiB
$apkLimit = 25165824    # 24 MiB

$winExeFull = if ([System.IO.Path]::IsPathRooted($WindowsExePath)) { $WindowsExePath } else { Join-Path $repoRoot $WindowsExePath }
$winDllFull = if ([System.IO.Path]::IsPathRooted($WindowsPdfiumPath)) { $WindowsPdfiumPath } else { Join-Path $repoRoot $WindowsPdfiumPath }
if (-not (Test-Path $winDllFull)) {
    $fallbackDll = Join-Path $repoRoot 'src-tauri\vendor\pdfium\win-x64\pdfium.dll'
    if (Test-Path $fallbackDll) {
        $winDllFull = $fallbackDll
    }
}

if (-not (Test-Path $winExeFull)) { throw "Missing Windows release exe: $winExeFull" }
if (-not (Test-Path $winDllFull)) { throw "Missing Windows pdfium.dll: $winDllFull" }

$winExeBytes = (Get-Item $winExeFull).Length
$winDllBytes = (Get-Item $winDllFull).Length
$winTotalBytes = $winExeBytes + $winDllBytes
if ($winTotalBytes -gt $winLimit) {
    throw "Windows release size $winTotalBytes exceeds limit $winLimit bytes"
}

if (-not $Arm64ApkPath) {
    $apkDir = Join-Path $repoRoot 'src-tauri\gen\android\app\build\outputs\apk'
    $candidates = @(Get-ChildItem -Path $apkDir -Recurse -File -Filter '*arm64*release*.apk' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
    if ($candidates.Count -eq 0) {
        throw "Could not find arm64 release APK under $apkDir"
    }
    $apkFull = $candidates[0].FullName
} else {
    $apkFull = if ([System.IO.Path]::IsPathRooted($Arm64ApkPath)) { $Arm64ApkPath } else { Join-Path $repoRoot $Arm64ApkPath }
}
if (-not (Test-Path $apkFull)) { throw "Missing arm64 APK: $apkFull" }

$apkBytes = (Get-Item $apkFull).Length
if ($apkBytes -gt $apkLimit) {
    throw "arm64 APK size $apkBytes exceeds limit $apkLimit bytes"
}

if (-not $env:NDK_HOME) { throw 'NDK_HOME is not set. Dot-source scripts/dev-env.ps1 first.' }
$readelf = Join-Path $env:NDK_HOME 'toolchains\llvm\prebuilt\windows-x86_64\bin\llvm-readelf.exe'
if (-not (Test-Path $readelf)) { throw "Missing llvm-readelf.exe at $readelf" }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$tempExtract = Join-Path ([System.IO.Path]::GetTempPath()) ('ash-verify-apk-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempExtract -Force | Out-Null

$elfPass = $false
$manifestPass = $false

try {
    $zip = [System.IO.Compression.ZipFile]::OpenRead($apkFull)
    try {
        $soEntries = @($zip.Entries | Where-Object { $_.FullName -match '^lib/arm64-v8a/[^/]+\.so$' })
        if ($soEntries.Count -eq 0) {
            throw "No lib/arm64-v8a/*.so entries found in $apkFull"
        }

        $seenNames = @()
        foreach ($entry in $soEntries) {
            $seenNames += $entry.Name
            $outSo = Join-Path $tempExtract $entry.Name
            [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $outSo, $true)
            $phOutput = & $readelf -l $outSo 2>&1
            if ($LASTEXITCODE -ne 0) {
                throw "llvm-readelf failed on $($entry.FullName): $phOutput"
            }

            $loadCount = 0
            foreach ($line in $phOutput) {
                if ($line -match '^\s*LOAD\b.*?(0x[0-9a-fA-F]+)\s*$') {
                    $loadCount++
                    $alignVal = [Convert]::ToUInt64($Matches[1], 16)
                    if ($alignVal -lt 0x4000) {
                        throw "ELF 16 KiB violation in $($entry.FullName): Align=$($Matches[1]) (< 0x4000)"
                    }
                }
            }
            if ($loadCount -eq 0) {
                throw "No LOAD program headers parsed for $($entry.FullName)"
            }
            Write-Host "ELF_OK $($entry.FullName) loads=$loadCount align>=0x4000"
        }

        foreach ($requiredSo in @('libash_app.so', 'libpdfium.so')) {
            if (-not ($seenNames -contains $requiredSo)) {
                throw "Missing required arm64 shared library: $requiredSo"
            }
        }
        $elfPass = $true
    }
    finally {
        $zip.Dispose()
    }

    $sdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
    $apkanalyzer = Join-Path $sdkRoot 'cmdline-tools\latest\bin\apkanalyzer.bat'
    $manifestText = ''
    if (Test-Path $apkanalyzer) {
        $manifestText = (& $apkanalyzer manifest print $apkFull 2>&1 | Out-String)
        if ($LASTEXITCODE -ne 0) {
            $manifestText = ''
        }
    }
    if (-not $manifestText) {
        $aapt2 = Get-ChildItem (Join-Path $sdkRoot 'build-tools') -Recurse -Filter 'aapt2.exe' | Select-Object -First 1 -ExpandProperty FullName
        if (-not $aapt2) { throw 'Neither apkanalyzer.bat nor aapt2.exe found to inspect manifest.' }
        $manifestText = (& $aapt2 dump xmltree $apkFull --file AndroidManifest.xml 2>&1 | Out-String)
        if ($LASTEXITCODE -ne 0) { throw "aapt2 failed inspecting AndroidManifest.xml: $manifestText" }
    }

    $hasAllowBackupFalse = ($manifestText -match 'allowBackup="false"') -or ($manifestText -match 'allowBackup\(0x01010280\)=false') -or ($manifestText -match 'allowBackup.*0x0')
    $hasExtractFalse = ($manifestText -match 'extractNativeLibs="false"') -or ($manifestText -match 'extractNativeLibs\(0x010104ea\)=false') -or ($manifestText -match 'extractNativeLibs.*0x0')
    if (-not $hasAllowBackupFalse) { throw 'Manifest check failed: android:allowBackup="false" not found' }
    if (-not $hasExtractFalse) { throw 'Manifest check failed: android:extractNativeLibs="false" not found' }

    $forbiddenPerms = @(
        'android.permission.CAMERA',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.MANAGE_EXTERNAL_STORAGE',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.READ_MEDIA_VIDEO',
        'android.permission.READ_MEDIA_AUDIO',
        'android.permission.READ_MEDIA_VISUAL_USER_SELECTED'
    )
    foreach ($perm in $forbiddenPerms) {
        if ($manifestText -match [regex]::Escape($perm)) {
            throw "Manifest check failed: forbidden permission detected ($perm)"
        }
    }
    $manifestPass = $true
}
finally {
    if (Test-Path $tempExtract) {
        Remove-Item -Path $tempExtract -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host "WIN_EXE_BYTES=$winExeBytes"
Write-Host "WIN_PDFIUM_BYTES=$winDllBytes"
Write-Host "WIN_BYTES=$winTotalBytes (limit=$winLimit)"
Write-Host "APK_ARM64_PATH=$apkFull"
Write-Host "APK_ARM64_BYTES=$apkBytes (limit=$apkLimit)"
Write-Host "ELF_16KB_PASS=$elfPass"
Write-Host "MANIFEST_HARDENING_PASS=$manifestPass"
