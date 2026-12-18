[CmdletBinding()]
param(
    [ValidateSet('V2','V5','V9','V10','V11','H-002','H-006','H-020','Matrix')]
    [string[]]$Cases = @('V2','V5','V9','V10','V11'),
    [ValidateSet('win','avd','device')][string[]]$Targets = @('win','avd'),
    [ValidateRange(1,100)][int]$Repeat = 1,
    [switch]$Baseline,
    [switch]$CdpViaPolicy,
    [ValidateNotNullOrEmpty()][string]$QaExe,
    [ValidateNotNullOrEmpty()][string]$Apk,
    [string]$OutDir = 'D:\Dev\anesthesia-study-hub\artifacts',
    [Alias('device-confirmed','-device-confirmed')][switch]$DeviceConfirmed
)
$ErrorActionPreference = 'Stop'
$arguments = @("$PSScriptRoot\run.mjs", ($Cases -join ','), ($Targets -join ','), "$Repeat", $OutDir)
if ($Baseline) { $arguments += '--baseline' }
if ($CdpViaPolicy) { $arguments += '--cdp-via-policy' }
if ($QaExe) { $arguments += "--qa-exe=$QaExe" }
if ($Apk) { $arguments += "--apk=$Apk" }
if ($DeviceConfirmed) { $arguments += '--device-confirmed' }
& node @arguments
exit $LASTEXITCODE
