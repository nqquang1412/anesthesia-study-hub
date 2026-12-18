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
    & node "$PSScriptRoot\build-qa-exe.mjs" $Port $Ref
    if ($LASTEXITCODE -ne 0) { throw "QA build failed ($LASTEXITCODE)" }
} finally {
    $env:Path = $previousPath
}
