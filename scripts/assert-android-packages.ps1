Add-Type -AssemblyName System.IO.Compression.FileSystem
$tools = Join-Path $env:ANDROID_HOME 'build-tools\35.0.0'
$llvm = Join-Path $env:NDK_HOME 'toolchains\llvm\prebuilt\windows-x86_64\bin'
$android = Join-Path (Split-Path -Parent $PSScriptRoot) 'src-tauri\gen\android'
# SHA-256 of the public signing certificate on the accepted Wave 0 x86_64 APK.
$releaseCert = 'b9ed651069e5503631d86b312342ac3d6b773ddd9e21f6af04e1eb90380c0903'
$builds = @(
    @{ Rust='aarch64-linux-android'; Abi='arm64-v8a'; Flavor='arm64'; Pdf='android-arm64' }
    @{ Rust='x86_64-linux-android'; Abi='x86_64'; Flavor='x86_64'; Pdf='android-x64' }
)

function Get-ReleaseVersion([string]$RootPath) {
    $config = Get-Content (Join-Path $RootPath 'src-tauri/tauri.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $version = $config.version
    # Windows PowerShell 5.1 cannot parse the empty root package key in npm lockfiles.
    $package = Get-Content (Join-Path $RootPath 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $lock = node -p "const lock = require(process.argv[1]); lock.version + '/' + lock.packages[''].version" (Join-Path $RootPath 'package-lock.json')
    if ($LASTEXITCODE -or $package.version -ne $version -or $lock -ne "$version/$version") {
        throw 'npm package, lockfile and Tauri versions differ'
    }
    $cargo = Get-Content (Join-Path $RootPath 'src-tauri/Cargo.toml') -Raw -Encoding UTF8
    if ($cargo -notmatch '(?m)^version\s*=\s*"([^"]+)"\s*$' -or $Matches[1] -ne $version) {
        throw 'ash-app and Tauri versions differ'
    }
    $code = $config.bundle.android.versionCode
    if ($code -le 1000 -or $code -gt 2100000000) { throw 'Invalid upgrade versionCode relative to Wave 0' }
    return @{ Name=$version; Code=$code }
}

function Assert-AndroidPackage($build, $assets, $apk, $version) {
    $flavor = $build.Flavor
    if (!$apk) { $apk = Join-Path $android "app\build\outputs\apk\$flavor\release\app-$flavor-release.apk" }
    if ($flavor -eq 'arm64' -and (Get-Item -LiteralPath $apk).Length -gt 24MB) {
        throw 'ARM64 APK exceeds the 24 MiB release limit'
    }
    $cert = (& "$tools\apksigner.bat" verify --verbose --print-certs $apk | Out-String)
    if ($LASTEXITCODE -or $cert -notmatch 'v2 scheme .*: true' -or
        $cert -notmatch 'Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})') { throw "APK signature failed ($flavor)" }
    $digest = $Matches[1]
    if ($Qa) {
        if ($digest -eq $releaseCert -or $cert -notmatch 'CN=Android Debug') { throw 'Expected a QA debug certificate' }
    } elseif ($digest -ne $releaseCert) { throw 'Release certificate mismatch' }
    & "$tools\zipalign.exe" -c -P 16 4 $apk | Out-Null
    if ($LASTEXITCODE) { throw "ZIP alignment failed ($flavor)" }
    $info = (& "$tools\aapt2.exe" dump badging $apk | Out-String)
    $pkg = if ($Qa) { 'app.anesthesiastudyhub.rs.w4qa' } else { 'app.anesthesiastudyhub.rs' }
    if ($LASTEXITCODE -or !$info.Contains("package: name='$pkg'") -or
        $info -match 'android.permission.(CAMERA|READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|MANAGE_EXTERNAL_STORAGE|READ_MEDIA_)') {
        throw "Unexpected application ID or permissions ($flavor)"
    }
    if (!$info.Contains("versionName='$($version.Name)'") -or !$info.Contains("versionCode='$($version.Code)'")) {
        throw "APK and Tauri versions differ ($flavor)"
    }
    $manifest = (& "$tools\aapt2.exe" dump xmltree $apk --file AndroidManifest.xml | Out-String)
    if ($LASTEXITCODE) { throw 'Cannot inspect AndroidManifest.xml' }
    foreach ($key in 'allowBackup','extractNativeLibs','usesCleartextTraffic') {
        if ($manifest -notmatch "(?m)android:$key\([^)]*\)=(?:\(type 0x12\)0x0+|false)\s*$") { throw "Expected $key=false" }
    }
    $zip = [IO.Compression.ZipFile]::OpenRead($apk)
    $scratch = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('N') + '.so')
    try {
        $prefix = "lib/$($build.Abi)/"
        $libs = @($zip.Entries | Where-Object { $_.FullName -like 'lib/*/*.so' })
        foreach ($name in 'libash_app.so','libpdfium.so') {
            if (!$zip.GetEntry($prefix + $name)) { throw "Missing $flavor/$name" }
        }
        foreach ($entry in $libs) {
            if (!$entry.FullName.StartsWith($prefix)) { throw "Unexpected ABI in $flavor" }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $scratch, $true)
            $elf = & "$llvm\llvm-readelf.exe" -lW $scratch
            if ($LASTEXITCODE) { throw 'Cannot inspect ELF' }
            $loads = @($elf | Where-Object { $_ -match '^\s*LOAD\s' })
            if (!$loads.Count) { throw 'Missing ELF load segments' }
            foreach ($segment in $loads) {
                if ($segment -notmatch '(0x[0-9a-f]+)\s*$' -or [Convert]::ToUInt64($Matches[1],16) -lt 16384) {
                    throw "ELF alignment failed ($flavor)"
                }
            }
            $binary = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($scratch))
            if ($binary -match 'GOCSPX-|-----BEGIN (RSA )?PRIVATE KEY-----') { throw "Sensitive marker found in $flavor" }
            if ($entry.Name -eq 'libash_app.so') {
                foreach ($asset in $assets) {
                    if (!$binary.Contains($asset.Name)) { throw "Stale frontend in $flavor" }
                }
            }
        }
    } finally {
        $zip.Dispose()
        if (Test-Path -LiteralPath $scratch) { Remove-Item -LiteralPath $scratch -Force }
    }
    Write-Host "$flavor SHA256=$((Get-FileHash -LiteralPath $apk).Hash) signer=$digest"
    return $digest
}


function Assert-AndroidBuildPair {
    param([string]$RootPath, [string]$ArmPath, [string]$X64Path, [string]$ExePath)
    $version = Get-ReleaseVersion $RootPath
    $assets = @(Get-ChildItem (Join-Path $RootPath 'dist/assets') -File | Where-Object { $_.Name -match '^index-.*\.(js|css)$' })
    if ($assets.Count -lt 2) { throw 'Missing index assets' }
    if ($ExePath) {
        if (![IO.Path]::IsPathRooted($ExePath)) { $ExePath = Join-Path $RootPath $ExePath }
        if ((Get-Item -LiteralPath $ExePath).VersionInfo.ProductVersion -ne $version.Name) {
            throw 'Windows executable and Tauri versions differ'
        }
        $exe = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($ExePath))
        foreach ($asset in $assets) {
            if (!$exe.Contains($asset.Name)) { throw 'Stale frontend in Windows executable' }
        }
    }
    $armSigner = Assert-AndroidPackage $builds[0] $assets $ArmPath $version
    $x64Signer = Assert-AndroidPackage $builds[1] $assets $X64Path $version
    if ($armSigner -ne $x64Signer) { throw 'ABI signatures differ' }
    Write-Host "VERSION=$($version.Name) ANDROID_VERSION_CODE=$($version.Code)"
}
