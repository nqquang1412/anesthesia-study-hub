param([int]$AppId = 0, [int]$Port = 0, [string]$Exe, [string]$Profile, [switch]$CheckPort, [int]$WaitSeconds = 15)
$ErrorActionPreference = 'Stop'
$portArg = '(?:^|\s)"?--remote-debugging-port=' + $Port + '"?(?=\s|$)'
if ($CheckPort) {
    # Từ #123, lần đầu trên hồ sơ mới app có thể mở WebView2 ẩn `legacy-prefs` (profile cũ, không cổng CDP)
    # trước cửa sổ main: quét mọi tiến trình gốc, chỉ kết luận `ignored` khi hết hạn mà không có tiến trình mang cổng.
    $deadline = [DateTime]::UtcNow.AddSeconds($WaitSeconds)
    $sawBrowser = $false
    do {
        $app = Get-Process -Id $AppId -ErrorAction SilentlyContinue
        if (!$app) { return 'exited' }
        if ($app.Path -ne $Exe) { throw 'Unexpected QA executable' }
        $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$AppId AND Name='msedgewebview2.exe'" -ErrorAction Stop)
        foreach ($child in $children) {
            if (!$child.CommandLine) { throw 'Cannot read WebView2 command line' }
            if ($child.CommandLine -match '(?:^|\s)"?--type=') { continue }
            if ($child.CommandLine -match $portArg) { return 'ready' }
            $sawBrowser = $true
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($sawBrowser) { return 'ignored' }
    return 'missing'
}
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class AshScreen {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Info { public int size; public Rect monitor, work; public uint flags; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr m, ref Info info);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetDpiForSystem();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int n);
}
"@
[void][AshScreen]::SetThreadDpiAwarenessContext([IntPtr](-4))
$hwnd = [IntPtr]::Zero
$outer = $null
$dpi = [AshScreen]::GetDpiForSystem()
if ($AppId) {
    $app = Get-Process -Id $AppId
    if ($app.Path -ne $Exe) { throw 'Unexpected QA executable' }
    # The Tauri CDP target can appear before the native window is visible.
    $deadline = [DateTime]::UtcNow.AddSeconds(5)
    while ($app.MainWindowHandle -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 200
        $app.Refresh()
        if ($app.HasExited) { throw "QA process exited before window check ($($app.ExitCode))" }
    }
    $hwnd = $app.MainWindowHandle
    if (!$hwnd.ToInt64()) { throw 'Missing QA main window after 5 s' }
    try { $listener = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop) }
    catch { throw "Get-NetTCPConnection CDP ($Port) failed - $($_.Exception.Message)" }
    if ($listener.Count -ne 1 -or $listener[0].LocalAddress -ne '127.0.0.1' -or !$listener[0].OwningProcess) {
        throw 'Cannot verify unique loopback CDP listener and PID'
    }
    $owner = $listener[0].OwningProcess
    try { $web = Get-CimInstance Win32_Process -Filter "ProcessId=$owner" -ErrorAction Stop }
    catch { throw "Get-CimInstance Win32_Process CDP failed - $($_.Exception.Message)" }
    if (!$web -or !$web.CommandLine -or !$web.ParentProcessId) { throw 'Missing Win32_Process CDP identity' }
    if ($web.Name -ne 'msedgewebview2.exe' -or $web.ParentProcessId -ne $AppId -or
        $web.CommandLine -notmatch $portArg -or
        !$web.CommandLine.ToLowerInvariant().Contains($Profile.ToLowerInvariant())) { throw 'CDP process/profile mismatch' }
    $outer = New-Object AshScreen+Rect
    if (![AshScreen]::GetWindowRect($hwnd,[ref]$outer)) { throw 'GetWindowRect failed' }
    $dpi = [AshScreen]::GetDpiForWindow($hwnd)
}
$m = New-Object AshScreen+Info
$m.size = 40
if (![AshScreen]::GetMonitorInfo([AshScreen]::MonitorFromWindow($hwnd,1),[ref]$m)) { throw 'GetMonitorInfo failed' }
if (!$dpi) { throw 'Cannot measure DPI' }
$scale = & "$PSScriptRoot\text-scale.ps1"
@{
    workArea=$m.work; monitor=$m.monitor; window=$outer; dpi=$dpi
    fontScale=$scale.fontScale; textScaleSource=$scale.textScaleSource
    SM_DIGITIZER=[AshScreen]::GetSystemMetrics(94)
    SM_MAXIMUMTOUCHES=[AshScreen]::GetSystemMetrics(95)
} | ConvertTo-Json -Depth 3 -Compress
