#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$Ref = '',
    [ValidateRange(1,65535)][int]$Port = 9333
)
$ErrorActionPreference = 'Stop'
$previousPath = $env:Path
try {
    if (!(Get-Command git.exe -ErrorAction SilentlyContinue)) {
        $git = Get-Item 'C:\Program Files\Microsoft Visual Studio\*\*\Common7\IDE\CommonExtensions\Microsoft\TeamFoundation\Team Explorer\Git\cmd\git.exe' -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if (!$git) { throw 'Missing git.exe' }
        $env:Path = "$($git.DirectoryName);$previousPath"
    }
    $node = (Get-Command node.exe -CommandType Application -TotalCount 1 -ErrorAction Stop).Source
    # PowerShell 5.1 có thể chuyển stderr tiến độ của Tauri thành NativeCommandError.
    try {
        $ErrorActionPreference = 'Continue'
        & $node "$PSScriptRoot\windows\build-qa-exe.mjs" $Port $Ref
        $buildExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = 'Stop'
    }
    if ($buildExit -ne 0) { throw "QA build failed ($buildExit)" }
} finally {
    $env:Path = $previousPath
}
