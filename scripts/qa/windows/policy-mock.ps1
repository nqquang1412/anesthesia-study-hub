param([string]$Sample, [int]$TestPort)
$ErrorActionPreference = 'Stop'
$leaf = 'HKCU:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
$fake = [pscustomobject]@{
    Created = $false
    Removed = $false
    ValueCount = [int]($Sample -eq 'other-value')
    SubKeyCount = [int]($Sample -eq 'other-key')
    Writes = @()
}
function Get-Process {
    if ($Sample -eq 'busy') { [pscustomobject]@{ ProcessName='ash-app' } }
}
function Test-Path($LiteralPath) {
    if ($Sample -eq 'busy') { throw 'Touched HKCU before process guard' }
    return $LiteralPath -ne $leaf -or $Sample -in 'existing','empty'
}
function New-Item($Path) {
    if ($Path -ne $leaf) { throw 'Unexpected registry path' }
    $fake.Created = $true
}
function Remove-Item($LiteralPath) {
    if ($LiteralPath -ne $leaf -or !$fake.Created) { throw 'Unexpected key removal' }
    $fake.Removed = $true
}
function Get-Item($LiteralPath) { $fake }
$fake | Add-Member ScriptMethod OpenSubKey {
    param($Path, $Writable)
    if ("HKCU:\$Path" -ne $leaf -or !$Writable) { throw 'Unexpected policy key' }
    return $this
}
$fake | Add-Member ScriptMethod GetValueNames { if ($Sample -eq 'existing') { 'ash-app.exe' } }
$fake | Add-Member ScriptMethod GetValueKind { [Microsoft.Win32.RegistryValueKind]::ExpandString }
$fake | Add-Member ScriptMethod GetValue {
    param($Name, $Default, $Options)
    if ($Options -ne 'DoNotExpandEnvironmentNames') { throw 'Expanded old value' }
    return '%TEMP%\original'
}
$fake | Add-Member ScriptMethod SetValue {
    param($Name, $Value, $Kind)
    if ($Name -ne 'ash-app.exe') { throw 'Unexpected value' }
    $this.Writes += "$Kind=$Value"
}
$fake | Add-Member ScriptMethod DeleteValue {
    param($Name)
    if ($Name -ne 'ash-app.exe') { throw 'Unexpected removal' }
    if ($Sample -eq 'restore-error') { throw 'Simulated registry error' }
    $this.Writes += 'deleted'
}
$fake | Add-Member ScriptMethod Dispose {}
& "$PSScriptRoot\cdp-policy.ps1" -Port $TestPort
$expected = if ($Sample -eq 'existing') { 'ExpandString=%TEMP%\original' } else { 'deleted' }
if (($fake.Writes -join '|') -ne "String=--remote-debugging-port=9333|$expected") { throw 'Wrong restore' }
if ($fake.Removed -ne ($Sample -eq 'absent')) { throw 'Wrong key cleanup' }
