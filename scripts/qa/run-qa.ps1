[CmdletBinding()]
param(
    [ValidateSet('V2','V5','V9','V10','V11','SYSBAR','RM08','H-002','H-006','H-020','Matrix','Axe','COLD-START','DIAG-EXIT','DKA','HEAP','AX','AXPRIME','IME','IME-VI','PBACK')]
    [string[]]$Cases = @('V2','V5','V9','V10','V11'),
    [ValidateSet('win','avd','device')][string[]]$Targets = @('win','avd'),
    [ValidateRange(1,100)][int]$Repeat = 1,
    [ValidateSet('theme','highlight','fsrs')][string[]]$V9Ops,
    [switch]$V9Strict,
    [switch]$V9ForceStop,
    [ValidateRange(1,100)][int]$ValidTarget,
    [ValidateSet('telex','vni')][string]$ImeLayout,
    [switch]$ImeAutoType,
    [switch]$AutoRotate,
    [switch]$Baseline,
    [switch]$CdpViaPolicy,
    [ValidateNotNullOrEmpty()][string]$QaExe,
    [ValidateNotNullOrEmpty()][string]$Apk,
    [ValidateSet('app.anesthesiastudyhub.rs','app.anesthesiastudyhub.rs.w4qa')][string]$AppId,
    [switch]$Seed,
    [switch]$AxeEmptyPreflight,
    [ValidateNotNullOrEmpty()][string]$SymDir,
    [string]$OutDir = 'D:\Dev\anesthesia-study-hub\artifacts',
    [Alias('device-confirmed','-device-confirmed')][switch]$DeviceConfirmed
)
$ErrorActionPreference = 'Stop'
if ($Targets -contains 'device') {
    if ($Cases -contains 'Axe') { throw 'NP05J: NOT_TESTED (allowlist không có CDP)' }
    if ($Targets.Count -ne 1) { throw 'Target device phải chạy riêng, không gộp cùng win hoặc avd' }
    if (!$DeviceConfirmed) { throw 'Target device bắt buộc truyền -DeviceConfirmed' }
    if ([string]::IsNullOrWhiteSpace($env:ASH_QA_DEVICE)) { throw 'Target device bắt buộc đặt biến môi trường ASH_QA_DEVICE' }
    if ($AppId -and $AppId -ne 'app.anesthesiastudyhub.rs.w4qa') { throw 'Target device chỉ cho phép AppId app.anesthesiastudyhub.rs.w4qa' }
}
if ($ImeAutoType -and ($Targets -notcontains 'device' -or $Cases -notcontains 'IME-VI')) {
    throw '-ImeAutoType chỉ dùng với -Cases IME-VI -Targets device'
}
if ($AutoRotate -and $Targets -notcontains 'device') {
    throw '-AutoRotate chỉ dùng với -Targets device'
}
if ($Cases -contains 'IME-VI' -and [string]::IsNullOrWhiteSpace($ImeLayout)) {
    throw 'Ca IME-VI bắt buộc truyền -ImeLayout telex|vni'
}
if (!$PSBoundParameters.ContainsKey('Repeat')) {
    if ($Cases -contains 'HEAP') { $Repeat = 5 }
    elseif ($Cases -contains 'AX' -or $Cases -contains 'AXPRIME') { $Repeat = 25 }
    elseif ($Cases -contains 'DKA') { $Repeat = 20 }
    elseif ($ValidTarget -and $Cases.Count -eq 1 -and $Cases -contains 'V9') { $Repeat = $ValidTarget }
    elseif ($V9Ops) { $Repeat = $V9Ops.Count }
}
$arguments = @("$PSScriptRoot\run.mjs", ($Cases -join ','), ($Targets -join ','), "$Repeat", $OutDir)
if ($Baseline) { $arguments += '--baseline' }
if ($CdpViaPolicy) { $arguments += '--cdp-via-policy' }
if ($QaExe) { $arguments += "--qa-exe=$QaExe" }
if ($Apk) { $arguments += "--apk=$Apk" }
if ($AppId) { $arguments += "--app-id=$AppId" }
if ($Seed) { $arguments += '--seed' }
if ($AxeEmptyPreflight) { $arguments += '--axe-empty-preflight' }
if ($SymDir) { $arguments += "--sym-dir=$SymDir" }
if ($V9Ops) { $arguments += "--v9-ops=$($V9Ops -join ',')" }
if ($V9Strict) { $arguments += '--v9-strict' }
if ($V9ForceStop) { $arguments += '--v9-force-stop' }
if ($ValidTarget) { $arguments += "--valid-target=$ValidTarget" }
if ($ImeLayout) { $arguments += "--ime-layout=$ImeLayout" }
if ($ImeAutoType) { $arguments += '--ime-auto-type' }
if ($AutoRotate) { $arguments += '--auto-rotate' }
if ($DeviceConfirmed) { $arguments += '--device-confirmed' }
& node @arguments
exit $LASTEXITCODE
