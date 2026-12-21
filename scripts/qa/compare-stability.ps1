#requires -Version 5.1
# So ngoại tuyến bốn lượt đã chụp. Giữ stdout của run-stability dành cho đường dẫn.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Base,
    [Parameter(Mandatory)][string]$Runs,
    [Parameter(Mandatory)][string]$Out
)
$ErrorActionPreference = 'Stop'
$cli = Join-Path $PSScriptRoot 'baseline.mjs'
$codes = [ordered]@{}
foreach ($platform in 'win','avd') {
    foreach ($i in 1,2) {
        $name = "$platform$i"
        & node.exe $cli diff --base "$Base\$platform" --head "$Runs\$name" --out "$Out\vs-$name" | Out-Host
        $codes[$name] = $LASTEXITCODE
    }
}
$summary = foreach ($name in $codes.Keys) { "vs-$name=$($codes[$name])" }
Write-Host "Mã thoát so với mốc · $($summary -join ' · ')"
# Cùng thứ tự ưu tiên với qa-diff, kể cả khi tiến trình Node kết thúc bất thường.
if ($codes.Values | Where-Object { $_ -notin 0,1,3 }) { exit 2 }
if ($codes.Values -contains 3) { exit 3 }
if ($codes.Values -contains 1) { exit 1 }
exit 0
