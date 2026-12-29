param([Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$Launcher, [switch]$Stop)
$ErrorActionPreference = 'Stop'
# Match the native parent and image even when WMI is unavailable.
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class AshParent {
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int c, [Out] IntPtr[] data, int size, out int n);
  public static long Get(IntPtr h) {
    IntPtr[] data = new IntPtr[6]; int n;
    if (NtQueryInformationProcess(h,0,data,IntPtr.Size*6,out n) != 0) return -1;
    return data[5].ToInt64();
  }
}
"@
$owner = Get-Process -Id $Launcher -ErrorAction SilentlyContinue
if (!$owner -and $Stop) { return }
if ($owner.ProcessName -ne 'emulator') { throw 'Unexpected AVD launcher' }
$children = @(Get-Process -Name 'qemu-system-x86_64-headless','qemu-system-x86_64' -ErrorAction SilentlyContinue | Where-Object {
    [AshParent]::Get($_.Handle) -eq $Launcher -and $_.StartTime -ge $owner.StartTime
})
if ($Stop) {
    foreach ($child in $children) { Stop-Process -InputObject $child }
    if (!$owner.WaitForExit(3000)) { Stop-Process -InputObject $owner }
} else {
    if ($children.Count -ne 1) { throw "Expected one QEMU child of QA launcher, found $($children.Count)" }
    $children[0].Id
}
