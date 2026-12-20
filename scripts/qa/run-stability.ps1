#requires -Version 5.1
# Chụp tuần tự, kiểm hai lượt và tùy chọn đối chiếu mốc cũ. Không tự đóng băng.
[CmdletBinding()]
param(
    [ValidatePattern('^[0-9a-f]{7}$')][string]$Ref = '7bc9f36',
    [ValidatePattern('^[0-9a-f]{7}$')][string]$CompareWith,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$audit = 'D:\Dev\ash-local-archives\ui-audit-20261217'
$cli = Join-Path $PSScriptRoot 'baseline.mjs'
$exe = "$audit\qa-builds\$Ref-cdp"
$apk = "$audit\qa-apks\$Ref-w4qa-x86_64.apk"

function Invoke-AshBaseline([string[]]$Arguments) {
    & node.exe $cli @Arguments | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Lỗi baseline $($Arguments[0]) · mã $LASTEXITCODE" }
}

if ($CompareWith) {
    $base = "$audit\baselines\$CompareWith"
    Invoke-AshBaseline @('verify', '--dir', $base)
}
if ($DryRun) {
    Invoke-AshBaseline @('capture-win', '--qa-exe', $exe, '--dry-run')
    Invoke-AshBaseline @('capture-avd', '--apk', $apk, '--dry-run')
    exit 0
}

. "$PSScriptRoot\..\dev-env.ps1" 6>$null
$env:Path = "$env:ANDROID_HOME\emulator;$env:Path"
$env:ANDROID_AVD_HOME = "$audit\android-avd"
$out = Join-Path 'D:\Dev\anesthesia-study-hub\artifacts' "qa-0d-$Ref-$([guid]::NewGuid())"
Write-Host "Kết quả · $out"
foreach ($i in 1,2) {
    Invoke-AshBaseline @('capture-win', '--qa-exe', $exe, '--out', "$out\win$i")
}
foreach ($i in 1,2) {
    Invoke-AshBaseline @('capture-avd', '--apk', $apk, '--out', "$out\avd$i")
}
foreach ($p in 'win','avd') {
    Invoke-AshBaseline @('diff', '--base', "$out\${p}1", '--head', "$out\${p}2", '--out', "$out\diff-$p")
}
Invoke-AshBaseline @('freeze', '--dry-run', '--win1', "$out\win1", '--win2', "$out\win2",
    '--avd1', "$out\avd1", '--avd2', "$out\avd2", '--diff-win', "$out\diff-win", '--diff-avd', "$out\diff-avd")
if ($CompareWith) {
    foreach ($p in 'win','avd') {
        foreach ($i in 1,2) {
            Invoke-AshBaseline @('diff', '--base', "$base\$p", '--head', "$out\$p$i", '--out', "$out\vs-$p$i")
        }
    }
}
Write-Output $out
exit 0
