param([Parameter(Mandatory)][ValidateRange(1,65535)][int]$Port)
$ErrorActionPreference = 'Stop'

# Chỉ một harness được giữ policy trong lúc WebView2 khởi động.
$mutex = [Threading.Mutex]::new($false, 'Local\ash-rm00-cdp-policy')
$locked = $false
$created = @()
$key = $null
$restore = $false
$name = 'ash-app.exe'
try {
    try { $locked = $mutex.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'CDP policy busy' }
    if (Get-Process -ErrorAction Stop | Where-Object ProcessName -EQ 'ash-app') {
        throw 'ash-app.exe running'
    }

    $path = 'Software'
    foreach ($part in 'Policies','Microsoft','Edge','WebView2','AdditionalBrowserArguments') {
        $path += "\$part"
        if (!(Test-Path -LiteralPath "HKCU:\$path")) {
            # Không dùng -Force để tránh thay khóa đã có.
            New-Item -Path "HKCU:\$path" -ErrorAction Stop | Out-Null
            $created = @($path) + $created
        }
    }
    $root = Get-Item -LiteralPath 'HKCU:\'
    $key = $root.OpenSubKey($path, $true)
    $exists = $key.GetValueNames() -contains $name
    if ($exists) {
        $kind = $key.GetValueKind($name)
        $old = $key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if ($null -eq $old -or $kind -eq 'Unknown') { throw 'Cannot preserve policy value' }
    }
    $restore = $true
    $key.SetValue($name, "--remote-debugging-port=$Port", [Microsoft.Win32.RegistryValueKind]::String)
    [Console]::WriteLine('READY')
    [Console]::Out.Flush()
    # EOF khi Node đóng pipe trong finally hoặc thoát do Ctrl+C.
    [void][Console]::ReadLine()
} finally {
    try {
        if ($restore) {
            if ($exists) { $key.SetValue($name, $old, $kind) }
            else { $key.DeleteValue($name, $false) }
        }
        foreach ($item in $created) {
            $current = Get-Item -LiteralPath "HKCU:\$item"
            if ($current.ValueCount -ne 0 -or $current.SubKeyCount -ne 0) { break }
            Remove-Item -LiteralPath "HKCU:\$item" -ErrorAction Stop
        }
    } finally {
        if ($key) { $key.Dispose() }
        if ($locked) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}
