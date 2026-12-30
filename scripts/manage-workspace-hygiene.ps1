#requires -Version 5.1
param(
    [ValidateSet('audit', 'clean-temp', 'clean-worktrees')]
    [string]$Action = 'audit',
    [switch]$Apply,
    [ValidateRange(1, 365)]
    [int]$RunsTtlDays = 7,
    [ValidateRange(1, 720)]
    [int]$TempTtlHours = 24,
    [string]$RepoRoot = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-GitQuery {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkDir,
        [Parameter(Mandatory = $true)]
        [string[]]$GitArgs
    )

    $prevPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $raw = & git -C $WorkDir @GitArgs 2>$null
        $code = $LASTEXITCODE
        $text = if ($null -ne $raw) { ($raw | Out-String).Trim() } else { '' }
        return [PSCustomObject]@{
            ExitCode = $code
            Output   = $text
        }
    }
    finally {
        $ErrorActionPreference = $prevPreference
    }
}

function Normalize-PathKey {
    param([string]$PathValue)
    if (-not $PathValue) { return '' }
    try {
        $full = [System.IO.Path]::GetFullPath($PathValue)
    } catch {
        $full = $PathValue
    }
    return ($full -replace '\\', '/').TrimEnd('/').ToLowerInvariant()
}

function Resolve-MainRepoRoot {
    param([string]$Candidate)
    $start = if ($Candidate) { $Candidate } else { Split-Path -Parent $PSScriptRoot }
    $commonRes = Invoke-GitQuery -WorkDir $start -GitArgs @('rev-parse', '--path-format=absolute', '--git-common-dir')
    if ($commonRes.ExitCode -eq 0 -and $commonRes.Output) {
        $commonDir = $commonRes.Output
        if ((Split-Path -Leaf $commonDir) -ieq '.git') {
            return Split-Path -Parent $commonDir
        }
    }
    $topRes = Invoke-GitQuery -WorkDir $start -GitArgs @('rev-parse', '--show-toplevel')
    if ($topRes.ExitCode -ne 0 -or -not $topRes.Output) {
        throw "Could not resolve Git repository root from '$start'."
    }
    return [System.IO.Path]::GetFullPath($topRes.Output)
}

function Test-ReparsePoint {
    param([string]$TargetPath)
    if (-not (Test-Path -LiteralPath $TargetPath)) { return $false }
    $item = Get-Item -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue
    return ($null -ne $item) -and (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)
}

function Test-ContainsReparsePoint {
    param([string]$TargetPath)
    if (-not (Test-Path -LiteralPath $TargetPath)) { return $false }
    if (Test-ReparsePoint -TargetPath $TargetPath) { return $true }
    $rootItem = Get-Item -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue
    if ($null -eq $rootItem -or -not $rootItem.PSIsContainer) { return $false }
    $queue = New-Object 'System.Collections.Generic.Queue[System.IO.DirectoryInfo]'
    $queue.Enqueue([System.IO.DirectoryInfo]::new($TargetPath))
    while ($queue.Count -gt 0) {
        $dir = $queue.Dequeue()
        try {
            foreach ($entry in $dir.EnumerateFileSystemInfos()) {
                if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                    return $true
                }
                if ($entry -is [System.IO.DirectoryInfo]) {
                    $queue.Enqueue($entry)
                }
            }
        } catch {
            return $true
        }
    }
    return $false
}

function Remove-SafeItem {
    param([string]$TargetPath)
    if (-not (Test-Path -LiteralPath $TargetPath)) { return $true }
    if (Test-ContainsReparsePoint -TargetPath $TargetPath) {
        Write-Warning "Skipping path containing symlink/junction (or unreadable dir): $TargetPath"
        return $false
    }
    $item = Get-Item -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($item -and $item.PSIsContainer) {
            & cmd.exe /c "rmdir /s /q `"$TargetPath`" 2>nul" | Out-Null
            if (Test-Path -LiteralPath $TargetPath) {
                Remove-Item -LiteralPath $TargetPath -Recurse -Force -ErrorAction SilentlyContinue
            }
        } else {
            Remove-Item -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue
        }
    }
    finally {
        $ErrorActionPreference = $prev
    }
    return (-not (Test-Path -LiteralPath $TargetPath))
}

function Get-RegisteredWorktrees {
    param([string]$MainRoot)
    $res = Invoke-GitQuery -WorkDir $MainRoot -GitArgs @('worktree', 'list', '--porcelain')
    if ($res.ExitCode -ne 0) {
        throw "Failed to list git worktrees."
    }
    $list = @()
    $current = @{}
    foreach ($line in ($res.Output -split '\r?\n')) {
        if ($line -match '^worktree (.+)$') {
            if ($current.Count -gt 0) { $list += [PSCustomObject]$current; $current = @{} }
            $current['Path'] = [System.IO.Path]::GetFullPath($Matches[1])
            $current['Head'] = ''
            $current['Branch'] = '(detached)'
            $current['Prunable'] = $false
            $current['Locked'] = $false
        } elseif ($line -match '^HEAD (.+)$') {
            $current['Head'] = $Matches[1]
        } elseif ($line -match '^branch (.+)$') {
            $current['Branch'] = $Matches[1]
        } elseif ($line -match '^prunable') {
            $current['Prunable'] = $true
        } elseif ($line -match '^locked') {
            $current['Locked'] = $true
        }
    }
    if ($current.Count -gt 0) { $list += [PSCustomObject]$current }
    return $list
}

$mainRoot = Resolve-MainRepoRoot -Candidate $RepoRoot
$mainKey = Normalize-PathKey -PathValue $mainRoot
$parentDir = Split-Path -Parent $mainRoot
$allowedWorktreeRoot = Join-Path $parentDir '_ash-worktrees'
$allowedWorktreeKey = Normalize-PathKey -PathValue $allowedWorktreeRoot
$driveRoot = [System.IO.Path]::GetPathRoot($mainRoot)
$artifactsDir = Join-Path $mainRoot 'artifacts'
$archivesDir = Join-Path $parentDir 'ash-local-archives'
$uiAuditDir = Join-Path $archivesDir 'ui-audit-20261217'
$now = Get-Date
$runsCutoff = $now.AddDays(-$RunsTtlDays)
$tempCutoff = $now.AddHours(-$TempTtlHours)

$allWorktrees = @(Get-RegisteredWorktrees -MainRoot $mainRoot)
$extraWorktrees = @($allWorktrees | Where-Object { (Normalize-PathKey $_.Path) -ne $mainKey })

$worktreeReports = @()
foreach ($wt in $extraWorktrees) {
    $exists = Test-Path -LiteralPath $wt.Path
    $wtKey = Normalize-PathKey $wt.Path
    $insideStandard = $wtKey.StartsWith("$allowedWorktreeKey/")
    $hasData = $exists -and (Test-Path -LiteralPath (Join-Path $wt.Path 'data'))
    $hasDistPortable = $exists -and (Test-Path -LiteralPath (Join-Path $wt.Path 'dist-portable'))
    $isMerged = $false
    $hasRealDiff = $false
    $untrackedCount = 0

    if ($exists -and $wt.Head) {
        $anc = Invoke-GitQuery -WorkDir $mainRoot -GitArgs @('merge-base', '--is-ancestor', $wt.Head, 'origin/main')
        $isMerged = ($anc.ExitCode -eq 0)
        $diffUnstaged = Invoke-GitQuery -WorkDir $wt.Path -GitArgs @('diff', '--quiet')
        $diffStaged = Invoke-GitQuery -WorkDir $wt.Path -GitArgs @('diff', '--cached', '--quiet')
        $stRes = Invoke-GitQuery -WorkDir $wt.Path -GitArgs @('status', '--porcelain')
        $hasRealDiff = ($diffUnstaged.ExitCode -ne 0) -or ($diffStaged.ExitCode -ne 0) -or ($stRes.ExitCode -ne 0)
        if ($stRes.ExitCode -eq 0 -and $stRes.Output) {
            $untrackedCount = @($stRes.Output -split '\r?\n' | Where-Object { $_ -match '^\?\?' }).Count
        }
    }

    $eligibleClean = (-not $wt.Locked) -and ((-not $exists) -or ($isMerged -and (-not $hasRealDiff) -and ($untrackedCount -eq 0) -and (-not $hasData) -and (-not $hasDistPortable)))
    $worktreeReports += [PSCustomObject]@{
        Path            = $wt.Path
        Branch          = $wt.Branch
        Exists          = $exists
        Locked          = $wt.Locked
        InsideStandard  = $insideStandard
        MergedIntoMain  = $isMerged
        HasRealDiff     = $hasRealDiff
        UntrackedCount  = $untrackedCount
        HasDataDir      = $hasData
        HasDistPortable = $hasDistPortable
        EligibleClean   = $eligibleClean
    }
}

$sprawlDriveDirs = @()
if ($driveRoot -and (Test-Path -LiteralPath $driveRoot)) {
    $sprawlDriveDirs = @(Get-ChildItem -LiteralPath $driveRoot -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^(?:ash[-_]|anesthesia[-_])' } |
        Select-Object -ExpandProperty FullName)
}

$sprawlSiblingDirs = @()
if ($parentDir -and (Test-Path -LiteralPath $parentDir)) {
    $sprawlSiblingDirs = @(Get-ChildItem -LiteralPath $parentDir -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^(?:ash-wt(?:$|[-_])|ash-qa(?:$|[-_])|ash-test(?:$|[-_])|ash-technical-audit$|ash-usability(?:$|[-_]))' } |
        Select-Object -ExpandProperty FullName)
}

$qaWorkItems = @()
$qaWorkDir = Join-Path $artifactsDir 'qa-work'
if (Test-Path -LiteralPath $qaWorkDir) {
    $qaWorkItems += @(Get-ChildItem -LiteralPath $qaWorkDir -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^rm00-[0-9a-f-]{36}$' } |
        Select-Object -ExpandProperty FullName)
}
$artWorkDir = Join-Path $artifactsDir 'work'
if (Test-Path -LiteralPath $artWorkDir) {
    $qaWorkItems += @(Get-ChildItem -LiteralPath $artWorkDir -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt $tempCutoff } |
        Select-Object -ExpandProperty FullName)
}

$uiAuditRm00 = @()
if (Test-Path -LiteralPath $uiAuditDir) {
    $uiAuditRm00 = @(Get-ChildItem -LiteralPath $uiAuditDir -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^rm00-[0-9a-f-]{36}$' } |
        Select-Object -ExpandProperty FullName)
}

$emptyArtifactDirs = @()
$protectedArtifactTop = @('release-0.6.0', 'post-overhaul', 'ash-handoff-4-phases', 'ui-audit-2026-12-17', 'handoff', 'releases', 'runs', 'work')
if (Test-Path -LiteralPath $artifactsDir) {
    $emptyArtifactDirs = @(Get-ChildItem -LiteralPath $artifactsDir -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object {
            if ($protectedArtifactTop -contains $_.Name) { return $false }
            try {
                $enum = [System.IO.Directory]::EnumerateFileSystemEntries($_.FullName).GetEnumerator()
                try {
                    return (-not $enum.MoveNext())
                } finally {
                    $enum.Dispose()
                }
            } catch {
                return $false
            }
        } |
        Select-Object -ExpandProperty FullName)
}

$expiredRunsDirs = @()
$runsDir = Join-Path $artifactsDir 'runs'
if (Test-Path -LiteralPath $runsDir) {
    $expiredRunsDirs = @(Get-ChildItem -LiteralPath $runsDir -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt $runsCutoff } |
        Select-Object -ExpandProperty FullName)
}

$tempAshItems = @()
if ($env:TEMP -and (Test-Path -LiteralPath $env:TEMP)) {
    $tempAshItems = @(Get-ChildItem -LiteralPath $env:TEMP -Force -ErrorAction SilentlyContinue |
        Where-Object {
            ($_.Name -match '^(?:ash-hooks-e2e-|ash-hygiene-test-|ash-wv-step6-|ash-ax-|ash-window-|ash-profile-|ash-pdfium-|ash-session-hook-|ash-353-qa-local$|ash-remove-|ash-chot12-\d+\.png$)') -and
            ($_.LastWriteTime -lt $tempCutoff)
        } |
        Select-Object -ExpandProperty FullName)
}

$mergedBranchesRes = Invoke-GitQuery -WorkDir $mainRoot -GitArgs @('branch', '--merged', 'origin/main', '--format=%(refname:short)')
$checkedOutBranches = @($allWorktrees | ForEach-Object { $_.Branch -replace '^refs/heads/', '' })
$mergedBranches = @()
if ($mergedBranchesRes.ExitCode -eq 0 -and $mergedBranchesRes.Output) {
    $mergedBranches = @($mergedBranchesRes.Output -split '\r?\n' |
        Where-Object { $_ -and $_ -ne 'main' -and ($checkedOutBranches -notcontains $_) })
}

if ($Action -eq 'audit') {
    Write-Output "=== ASH Workspace Hygiene Audit ==="
    Write-Output "MAIN_REPO=$mainRoot"
    Write-Output "ALLOWED_WORKTREE_ROOT=$allowedWorktreeRoot"
    Write-Output "EXTRA_WORKTREE_COUNT=$($worktreeReports.Count)"
    Write-Output "OUTSIDE_STANDARD_WORKTREES=$(@($worktreeReports | Where-Object { -not $_.InsideStandard }).Count)"
    Write-Output "SPRAWL_DRIVE_ROOT_COUNT=$($sprawlDriveDirs.Count)"
    Write-Output "SPRAWL_SIBLING_COUNT=$($sprawlSiblingDirs.Count)"
    Write-Output "QA_WORK_TEMP_COUNT=$($qaWorkItems.Count)"
    Write-Output "UI_AUDIT_RM00_COUNT=$($uiAuditRm00.Count)"
    Write-Output "EMPTY_ARTIFACT_DIRS_COUNT=$($emptyArtifactDirs.Count)"
    Write-Output "EXPIRED_RUNS_COUNT=$($expiredRunsDirs.Count)"
    Write-Output "TEMP_ASH_EXPIRED_COUNT=$($tempAshItems.Count)"
    Write-Output "MERGED_LOCAL_BRANCHES_COUNT=$($mergedBranches.Count)"

    if ($worktreeReports.Count -gt 0) {
        Write-Output "--- Worktrees ---"
        foreach ($r in $worktreeReports) {
            Write-Output ("  {0} | standard={1} | merged={2} | locked={3} | diff={4} | untracked={5} | data={6} | distPortable={7} | eligible={8}" -f $r.Path, $r.InsideStandard, $r.MergedIntoMain, $r.Locked, $r.HasRealDiff, $r.UntrackedCount, $r.HasDataDir, $r.HasDistPortable, $r.EligibleClean)
        }
    }
    foreach ($d in $sprawlDriveDirs) { Write-Output "  SPRAWL_DRIVE: $d" }
    foreach ($d in $sprawlSiblingDirs) { Write-Output "  SPRAWL_SIBLING: $d" }

    $issuesCount = @($worktreeReports | Where-Object { -not $_.InsideStandard }).Count +
        $sprawlDriveDirs.Count + $sprawlSiblingDirs.Count + $qaWorkItems.Count +
        $uiAuditRm00.Count + $emptyArtifactDirs.Count + $expiredRunsDirs.Count +
        $tempAshItems.Count + $mergedBranches.Count +
        $(if ($worktreeReports.Count -gt 2) { 1 } else { 0 })

    $status = if ($issuesCount -eq 0) { 'CLEAN' } else { 'ACTION_RECOMMENDED' }
    Write-Output "HYGIENE_AUDIT_STATUS=$status"
    exit 0
}

if ($Action -eq 'clean-temp') {
    $targets = @()
    $targets += $qaWorkItems
    $targets += $uiAuditRm00
    $targets += $emptyArtifactDirs
    $targets += $expiredRunsDirs
    $targets += $tempAshItems

    if (-not $Apply) {
        Write-Output "DRY_RUN clean-temp (pass -Apply to delete): count=$($targets.Count)"
        foreach ($t in $targets) { Write-Output "  [DRY-RUN] $t" }
        exit 0
    }

    $running = @(Get-Process -Name ash-app -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0) {
        throw "ash-app.exe is running; close it before running clean-temp -Apply."
    }

    $removed = 0
    $failed = 0
    foreach ($t in $targets) {
        if (Remove-SafeItem -TargetPath $t) { $removed += 1 } else { $failed += 1 }
    }
    Write-Output "CLEAN_TEMP_DONE removed=$removed failed=$failed"
    if ($failed -gt 0) { exit 1 }
    exit 0
}

if ($Action -eq 'clean-worktrees') {
    $cwdKey = Normalize-PathKey -PathValue (Get-Location).Path
    $eligible = @($worktreeReports | Where-Object {
        $wtKey = Normalize-PathKey $_.Path
        $isCurrentTree = ($cwdKey -eq $wtKey) -or $cwdKey.StartsWith("$wtKey/")
        $_.EligibleClean -and (-not $isCurrentTree)
    })

    if (-not $Apply) {
        Write-Output "DRY_RUN clean-worktrees (pass -Apply to remove): eligible_worktrees=$($eligible.Count) merged_branches=$($mergedBranches.Count)"
        foreach ($r in $eligible) { Write-Output "  [DRY-RUN WT] $($r.Path) ($($r.Branch))" }
        foreach ($b in $mergedBranches) { Write-Output "  [DRY-RUN BR] $b" }
        exit 0
    }

    $wtRemoved = 0
    $wtFailed = 0
    foreach ($r in $eligible) {
        if (-not $r.Exists) {
            $wtRemoved += 1
            continue
        }
        $rmRes = Invoke-GitQuery -WorkDir $mainRoot -GitArgs @('worktree', 'remove', '--force', $r.Path)
        if ($rmRes.ExitCode -eq 0 -and -not (Test-Path -LiteralPath $r.Path)) {
            $wtRemoved += 1
        } else {
            Write-Warning "Failed to remove worktree via git worktree remove: $($r.Path)"
            $wtFailed += 1
        }
    }
    $pruneRes = Invoke-GitQuery -WorkDir $mainRoot -GitArgs @('worktree', 'prune')
    if ($pruneRes.ExitCode -ne 0) { throw "git worktree prune failed." }

    $postWorktrees = @(Get-RegisteredWorktrees -MainRoot $mainRoot)
    $postCheckedOut = @($postWorktrees | ForEach-Object { $_.Branch -replace '^refs/heads/', '' })
    $postMergedRes = Invoke-GitQuery -WorkDir $mainRoot -GitArgs @('branch', '--merged', 'origin/main', '--format=%(refname:short)')
    $postMergedBranches = @()
    if ($postMergedRes.ExitCode -eq 0 -and $postMergedRes.Output) {
        $postMergedBranches = @($postMergedRes.Output -split '\r?\n' |
            Where-Object { $_ -and $_ -ne 'main' -and ($postCheckedOut -notcontains $_) })
    }

    $brDeleted = 0
    foreach ($b in $postMergedBranches) {
        $delRes = Invoke-GitQuery -WorkDir $mainRoot -GitArgs @('branch', '-d', $b)
        if ($delRes.ExitCode -eq 0) { $brDeleted += 1 }
    }
    Write-Output "CLEAN_WORKTREES_DONE worktrees_removed=$wtRemoved worktrees_failed=$wtFailed branches_deleted=$brDeleted"
    if ($wtFailed -gt 0) { exit 1 }
    exit 0
}
