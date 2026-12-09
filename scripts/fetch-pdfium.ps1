#requires -Version 5.1
param(
    [switch]$SyncAndroidJniLibs,
    [switch]$ForceDownload
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$lockPath = Join-Path $PSScriptRoot 'pdfium.lock.json'
if (-not (Test-Path $lockPath)) {
    throw "Missing lockfile: $lockPath"
}

$lock = Get-Content -Raw -Encoding UTF8 $lockPath | ConvertFrom-Json
if (-not $lock.releaseTag -or -not $lock.targets) {
    throw "Invalid lockfile format in $lockPath"
}

$tarCmd = Get-Command 'tar.exe' -ErrorAction SilentlyContinue
if (-not $tarCmd) {
    $tarCmd = Get-Command 'tar' -ErrorAction SilentlyContinue
}
if (-not $tarCmd) {
    throw 'tar command not found on PATH.'
}

$workRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('ash-pdfium-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $workRoot -Force | Out-Null

try {
    $androidMainDir = Join-Path $repoRoot 'src-tauri\gen\android\app\src\main'
    $shouldSyncAndroid = $SyncAndroidJniLibs -or (Test-Path $androidMainDir)

    foreach ($t in $lock.targets) {
        $destFull = Join-Path $repoRoot ($t.destRelPath -replace '/', '\')
        $destDir = Split-Path -Parent $destFull
        New-Item -ItemType Directory -Path $destDir -Force | Out-Null

        $archivePath = Join-Path $workRoot $t.archiveName
        $extractDir = Join-Path $workRoot ($t.id + '-extract')
        New-Item -ItemType Directory -Path $extractDir -Force | Out-Null

        $needDownload = $ForceDownload -or (-not (Test-Path $destFull))
        if ($needDownload) {
            Write-Host "Fetching $($t.id) ($($lock.releaseTag)) from $($t.url)..."
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -Uri $t.url -OutFile $archivePath -UseBasicParsing

            $actualHash = (Get-FileHash -Path $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
            $expectedHash = ([string]$t.sha256).ToLowerInvariant()
            if ($actualHash -ne $expectedHash) {
                throw "SHA-256 mismatch for $($t.archiveName): expected $expectedHash, got $actualHash"
            }

            & $tarCmd.Source -xzf $archivePath -C $extractDir
            if ($LASTEXITCODE -ne 0) {
                throw "tar extraction failed for $($t.archiveName) with exit code $LASTEXITCODE"
            }

            $found = @(Get-ChildItem -Path $extractDir -Recurse -File -Filter $t.binaryName)
            if ($found.Count -ne 1) {
                throw "Expected exactly 1 '$($t.binaryName)' in $($t.archiveName), found $($found.Count)"
            }

            Copy-Item -Path $found[0].FullName -Destination $destFull -Force
            $sizeBytes = (Get-Item $destFull).Length
            Write-Host "PASS $($t.id) sha256=$actualHash size=$sizeBytes -> $($t.destRelPath)"
        }

        if ($shouldSyncAndroid -and ($t.PSObject.Properties.Name -contains 'androidJniRelPath') -and $t.androidJniRelPath) {
            $jniFull = Join-Path $repoRoot ($t.androidJniRelPath -replace '/', '\')
            New-Item -ItemType Directory -Path (Split-Path -Parent $jniFull) -Force | Out-Null
            Copy-Item -Path $destFull -Destination $jniFull -Force
            Write-Host "SYNC $($t.id) -> $($t.androidJniRelPath)"
        }
    }
}
finally {
    if (Test-Path $workRoot) {
        Remove-Item -Path $workRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
