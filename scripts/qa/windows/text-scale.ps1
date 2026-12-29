$ErrorActionPreference = 'Stop'
# Read the key without -Name. A missing value is normal on a new profile.
try {
    $settings = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Accessibility' -ErrorAction Stop
} catch [System.Management.Automation.ItemNotFoundException] {
    $settings = $null
}
if ($null -eq $settings -or $null -eq $settings.PSObject.Properties['TextScaleFactor']) {
    return @{ fontScale = 1.0; textScaleSource = 'default-absent' }
}
$percent = $settings.TextScaleFactor
if ($percent -isnot [int] -or $percent -le 0) { throw 'Invalid TextScaleFactor (expected positive DWORD)' }
return @{ fontScale = $percent / 100.0; textScaleSource = 'registry' }
