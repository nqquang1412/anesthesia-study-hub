#requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $repoRoot 'Cargo.toml'))) {
    throw "Unable to locate workspace Cargo.toml from $PSScriptRoot"
}

$javaCandidates = @(
    $env:JAVA_HOME,
    'C:\Program Files\Android\Android Studio\jbr'
) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\java.exe')) }

if (-not $javaCandidates) {
    throw 'JAVA_HOME could not be resolved. Install Android Studio JBR or set JAVA_HOME.'
}
$env:JAVA_HOME = ($javaCandidates | Select-Object -First 1)

$sdkCandidates = @(
    $env:ANDROID_HOME,
    $env:ANDROID_SDK_ROOT,
    (Join-Path $env:LOCALAPPDATA 'Android\Sdk')
) | Where-Object { $_ -and (Test-Path $_) }

if (-not $sdkCandidates) {
    throw 'ANDROID_HOME could not be resolved.'
}
$sdkPath = ($sdkCandidates | Select-Object -First 1)
$env:ANDROID_HOME = $sdkPath
$env:ANDROID_SDK_ROOT = $sdkPath

$expectedNdkVersion = '28.2.13676358'
$ndkPath = Join-Path $sdkPath (Join-Path 'ndk' $expectedNdkVersion)
if (-not (Test-Path $ndkPath)) {
    throw "Required Android NDK $expectedNdkVersion not found at $ndkPath"
}

$env:NDK_HOME = $ndkPath
$env:ANDROID_NDK_HOME = $ndkPath
$env:ANDROID_NDK_ROOT = $ndkPath

$javaBin = Join-Path $env:JAVA_HOME 'bin'
$platformTools = Join-Path $sdkPath 'platform-tools'
foreach ($dir in @($platformTools, $javaBin)) {
    if ((Test-Path $dir) -and (-not (($env:Path -split ';') -contains $dir))) {
        $env:Path = "$dir;$env:Path"
    }
}

Write-Host "DEV_ENV_OK JAVA_HOME=$env:JAVA_HOME ANDROID_HOME=$env:ANDROID_HOME NDK_HOME=$env:NDK_HOME"
