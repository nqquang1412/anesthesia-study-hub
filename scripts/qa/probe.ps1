param([int]$AppId = 0, [int]$Port = 0, [string]$Exe, [string]$Profile)
$ErrorActionPreference = 'Stop'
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
    $hwnd = $app.MainWindowHandle
    if ($app.Path -ne $Exe -or !$hwnd.ToInt64()) { throw 'Unexpected process/window' }
    $listener = @(Get-NetTCPConnection -State Listen -LocalPort $Port)
    if ($listener.Count -ne 1 -or $listener[0].LocalAddress -ne '127.0.0.1') { throw 'CDP not loopback only' }
    $owner = $listener[0].OwningProcess
    $web = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
    if ($web.Name -ne 'msedgewebview2.exe' -or $web.ParentProcessId -ne $AppId -or
        !$web.CommandLine.ToLowerInvariant().Contains($Profile.ToLowerInvariant())) { throw 'CDP process/profile mismatch' }
    $outer = New-Object AshScreen+Rect
    if (![AshScreen]::GetWindowRect($hwnd,[ref]$outer)) { throw 'GetWindowRect failed' }
    $dpi = [AshScreen]::GetDpiForWindow($hwnd)
}
$m = New-Object AshScreen+Info
$m.size = 40
if (![AshScreen]::GetMonitorInfo([AshScreen]::MonitorFromWindow($hwnd,1),[ref]$m)) { throw 'GetMonitorInfo failed' }
$font = Get-ItemPropertyValue -LiteralPath 'HKCU:\Software\Microsoft\Accessibility' -Name TextScaleFactor -ErrorAction SilentlyContinue
@{
    workArea=$m.work; monitor=$m.monitor; window=$outer; dpi=$dpi
    fontScale=$(if ($font) { $font/100.0 } else { 1.0 })
    SM_DIGITIZER=[AshScreen]::GetSystemMetrics(94)
    SM_MAXIMUMTOUCHES=[AshScreen]::GetSystemMetrics(95)
} | ConvertTo-Json -Depth 3 -Compress
