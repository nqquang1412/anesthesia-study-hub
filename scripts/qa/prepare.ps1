param(
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9-]{36}$')][string]$Id,
    [ValidatePattern('^[a-f0-9]{7}-cdp$')][string]$Build,
    [string]$Version = '0.3.0',
    [switch]$EmptyStore
)
$ErrorActionPreference = 'Stop'
$qa = 'D:\Dev\ash-local-archives\ui-audit-20261217'
$work = Join-Path $qa "rm00-$Id"
$seed = Join-Path $qa 'fixtures\ash_ui_audit_seed.zip'
$source = if ($Build) { Join-Path $qa "qa-builds\$Build" } else { Join-Path $qa 'app' }
$exe = Join-Path $source 'ash-app.exe'
if ((Get-Content -Raw -LiteralPath "$source\ash-project-root.txt" -Encoding UTF8).Trim() -ne "$qa\qa-root") { throw 'QA marker mismatch' }
if (Get-Process -Name ash-app -ErrorAction SilentlyContinue) { throw 'ash-app running' }
if ((Get-Item -LiteralPath $exe).VersionInfo.ProductVersion -ne $Version) { throw 'QA version mismatch' }
New-Item $work -ItemType Directory | Out-Null
Copy-Item -LiteralPath $exe,"$source\pdfium.dll" -Destination $work
[IO.File]::WriteAllText("$work\ash-project-root.txt",$work,(New-Object Text.UTF8Encoding($false)))
if ($EmptyStore) {
    [void][IO.Directory]::CreateDirectory("$work\data\backups")
    Copy-Item -LiteralPath $seed -Destination "$work\data\backups"
    return
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($seed)
try {
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName -eq 'backup-manifest.json') { continue }
        if ($entry.FullName -notmatch '^(db/anesthesia\.sqlite|library/books/[\da-f-]+\.pdf|media/(flashcards|svg)/[\da-f]+\.(png|svg))$') { throw 'Unexpected seed entry' }
        $dest = Join-Path "$work\data" $entry.FullName
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$dest)
    }
} finally { $zip.Dispose() }
