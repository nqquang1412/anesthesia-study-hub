function Assert-DistOfflineOnly {
    param(
        [Parameter(Mandatory = $true)][string]$DistDir
    )

    if (-not (Test-Path $DistDir)) {
        throw "Missing dist output directory: $DistDir"
    }

    $indexHtml = Join-Path $DistDir 'index.html'
    if (-not (Test-Path $indexHtml)) {
        throw "Missing dist/index.html at $indexHtml"
    }

    $htmlContent = Get-Content -Path $indexHtml -Raw -Encoding UTF8
    if ($htmlContent -match '(?i)<(script|link|img|iframe)\b[^>]*\b(src|href)\s*=\s*["''](https?:|//)') {
        throw "External asset URL detected in dist/index.html: $($Matches[0])"
    }

    $distFiles = @(Get-ChildItem -Path $DistDir -Recurse -File)
    $scanFiles = @($distFiles | Where-Object { $_.Extension -in @('.html', '.js', '.css') })
    if ($scanFiles.Count -eq 0) {
        throw "No built HTML/JS/CSS artifacts found in $DistDir"
    }

    $forbiddenCdnHosts = @(
        'fonts.googleapis.com',
        'fonts.gstatic.com',
        'cdn.jsdelivr.net',
        'unpkg.com',
        'cdnjs.cloudflare.com',
        'esm.sh',
        'cdn.tailwindcss.com',
        'ajax.googleapis.com'
    )

    foreach ($file in $scanFiles) {
        $text = Get-Content -Path $file.FullName -Raw -Encoding UTF8
        if ($file.Extension -eq '.css' -and $text -match '(?i)url\(\s*["'']?(https?:|//)') {
            throw "External CSS url() detected in $($file.Name): $($Matches[0])"
        }
        if ($file.Extension -eq '.css' -and $text -match '(?i)@import\s+["'']?(https?:|//)') {
            throw "External CSS @import detected in $($file.Name): $($Matches[0])"
        }

        foreach ($cdn in $forbiddenCdnHosts) {
            if ($text -match [regex]::Escape($cdn)) {
                throw "Forbidden CDN host '$cdn' detected in $($file.FullName)"
            }
        }

        $urlMatches = @([regex]::Matches($text, 'https?://[^\s"''`<>()\\,;]+'))
        foreach ($m in $urlMatches) {
            $url = $m.Value
            $isAllowedNonCdn =
                ($url -match '^https?://www\.w3\.org/') -or
                ($url -match '^https://react\.dev/errors') -or
                ($file.Extension -eq '.css' -and $url -eq 'https://tailwindcss.com') -or
                ($url -match '^https?://ash(pdf|media)\.localhost([/?]|$)')
            if (-not $isAllowedNonCdn) {
                throw "Unexpected external URL '$url' detected in $($file.FullName)"
            }
        }
    }

    $totalBytes = 0L
    foreach ($f in $distFiles) {
        $totalBytes += $f.Length
    }
    $woffCount = @($distFiles | Where-Object { $_.Extension -eq '.woff2' }).Count
    if ($woffCount -le 0) {
        throw "Expected bundled offline .woff2 fonts in $DistDir, found $woffCount"
    }
    $licensesDir = Join-Path $DistDir 'licenses'
    foreach ($licName in @('OFL-Inter.txt', 'OFL-JetBrains-Mono.txt', 'OFL-Literata.txt')) {
        $licPath = Join-Path $licensesDir $licName
        if (-not (Test-Path -LiteralPath $licPath)) {
            throw "Missing bundled font OFL license in ${DistDir}: licenses/$licName"
        }
        $licText = Get-Content -LiteralPath $licPath -Raw -Encoding UTF8
        if ($licText -notmatch 'SIL OPEN FONT LICENSE Version 1\.1') {
            throw "Invalid SIL OFL 1.1 license text at $licPath"
        }
    }
    Write-Host "DIST_OFFLINE_PASS=True files=$($distFiles.Count) woff2=$woffCount licenses=3 totalBytes=$totalBytes"
}
