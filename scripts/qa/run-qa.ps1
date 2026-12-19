[CmdletBinding()]
param(
    [ValidateSet('V2','V5','V9','V10','V11','H-002','H-006','H-020','Matrix','COLD-START','DIAG-EXIT','DKA','HEAP','AX','AXPRIME','IME')]
    [string[]]$Cases = @('V2','V5','V9','V10','V11'),
    [ValidateSet('win','avd','device')][string[]]$Targets = @('win','avd'),
    [ValidateRange(1,100)][int]$Repeat = 1,
    [ValidateSet('theme','highlight','fsrs')][string[]]$V9Ops,
    [ValidateRange(1,100)][int]$ValidTarget,
    [switch]$Baseline,
    [switch]$CdpViaPolicy,
    [ValidateNotNullOrEmpty()][string]$QaExe,
    [ValidateNotNullOrEmpty()][string]$Apk,
    [ValidateSet('app.anesthesiastudyhub.rs','app.anesthesiastudyhub.rs.w4qa')][string]$AppId,
    [switch]$Seed,
    [ValidateNotNullOrEmpty()][string]$SymDir,
    [string]$OutDir = 'D:\Dev\anesthesia-study-hub\artifacts',
    [Alias('device-confirmed','-device-confirmed')][switch]$DeviceConfirmed
)
$ErrorActionPreference = 'Stop'
if ($Targets -contains 'device') { throw 'NP05J chưa được PO xác nhận; target thiết bị thật sẽ được bật ở Issue riêng' }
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
if ($SymDir) { $arguments += "--sym-dir=$SymDir" }
if ($V9Ops) { $arguments += "--v9-ops=$($V9Ops -join ',')" }
if ($ValidTarget) { $arguments += "--valid-target=$ValidTarget" }
if ($DeviceConfirmed) { $arguments += '--device-confirmed' }
& node @arguments
exit $LASTEXITCODE
