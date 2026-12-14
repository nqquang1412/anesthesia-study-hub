#requires -Version 5.1
param(
    [ValidateSet('install', 'status', 'rollback')]
    [string]$Action = 'status',
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-GitQuery {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$GitArgs
    )

    $prevPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $raw = & git @GitArgs 2>$null
        $code = $LASTEXITCODE
        $text = if ($null -ne $raw) { ($raw | Out-String).Trim() } else { '' }
        return [PSCustomObject]@{
            ExitCode = $code
            Output = $text
        }
    }
    finally {
        $ErrorActionPreference = $prevPreference
    }
}

function Resolve-NormalizedPath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$BaseDir,
        [AllowEmptyString()]
        [string]$RawPath = ''
    )

    if (-not $RawPath -or -not $RawPath.Trim()) {
        return ''
    }

    $trimmed = $RawPath.Trim()
    if ([System.IO.Path]::IsPathRooted($trimmed)) {
        $combined = $trimmed
    } else {
        $combined = Join-Path -Path $BaseDir -ChildPath $trimmed
    }

    try {
        $full = [System.IO.Path]::GetFullPath($combined)
    } catch {
        $full = $combined
    }

    $normalized = ($full -replace '\\', '/').TrimEnd('/')
    if (-not $normalized) {
        return '/'
    }
    return $normalized
}

function Test-SameHooksPath {
    param(
        [AllowEmptyString()]
        [string]$Left = '',
        [AllowEmptyString()]
        [string]$Right = ''
    )

    if (-not $Left -or -not $Right) {
        return $false
    }

    $isWindowsHost = ($env:OS -eq 'Windows_NT') -or ($PSVersionTable.PSVersion.Major -lt 6)
    if ($isWindowsHost) {
        return [string]::Equals($Left, $Right, [System.StringComparison]::OrdinalIgnoreCase)
    }
    return [string]::Equals($Left, $Right, [System.StringComparison]::Ordinal)
}

function Set-LocalConfigValue {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Key,
        [Parameter(Mandatory = $true)]
        [string]$Value
    )

    $res = Invoke-GitQuery -GitArgs @('config', '--local', '--replace-all', $Key, $Value)
    if ($res.ExitCode -ne 0) {
        throw "Failed to set local $Key (exit $($res.ExitCode))"
    }
}

function Unset-LocalConfigKey {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Key
    )

    $res = Invoke-GitQuery -GitArgs @('config', '--local', '--unset-all', $Key)
    if ($res.ExitCode -ne 0 -and $res.ExitCode -ne 5) {
        throw "Failed to unset local $Key (exit $($res.ExitCode))"
    }
}

function Clear-HooksMetadata {
    foreach ($key in @('ash.hooksManaged', 'ash.hooksPreviousLocalWasSet', 'ash.hooksPreviousLocalPath')) {
        Unset-LocalConfigKey -Key $key
    }
}

$rootQuery = Invoke-GitQuery -GitArgs @('rev-parse', '--show-toplevel')
if ($rootQuery.ExitCode -ne 0 -or -not $rootQuery.Output) {
    throw 'Unable to resolve Git repository root from current directory.'
}
$repoRoot = $rootQuery.Output

$requiredFileSegments = @(
    @('.githooks', 'pre-commit'),
    @('.githooks', 'pre-push'),
    @('scripts', 'git-hooks.mjs'),
    @('scripts', 'check-tracked-secrets.mjs')
)

function Get-HooksState {
    $localRes = Invoke-GitQuery -GitArgs @('config', '--local', '--get-all', 'core.hooksPath')
    $localValues = @()
    if ($localRes.ExitCode -eq 0 -and $localRes.Output) {
        $localValues = @(
            $localRes.Output -split '\r?\n' |
                ForEach-Object { $_.Trim() } |
                Where-Object { $_ -ne '' }
        )
    }
    $localHooksPath = if ($localValues.Count -gt 0) { $localValues[$localValues.Count - 1] } else { '' }

    $effectiveRes = Invoke-GitQuery -GitArgs @('config', '--show-scope', '--show-origin', '--get', 'core.hooksPath')
    $effectiveScope = ''
    $effectiveOrigin = ''
    $effectiveValue = ''
    if ($effectiveRes.ExitCode -eq 0 -and $effectiveRes.Output) {
        $parts = $effectiveRes.Output -split "`t", 3
        if ($parts.Count -ge 1) { $effectiveScope = $parts[0].Trim() }
        if ($parts.Count -ge 2) { $effectiveOrigin = $parts[1].Trim() }
        if ($parts.Count -ge 3) { $effectiveValue = $parts[2].Trim() }
    }

    $expectedHooksDir = Resolve-NormalizedPath -BaseDir $repoRoot -RawPath '.githooks'
    $effectiveResolved = Resolve-NormalizedPath -BaseDir $repoRoot -RawPath $effectiveValue
    $pointsToRepoHooks = Test-SameHooksPath -Left $expectedHooksDir -Right $effectiveResolved

    $managedRes = Invoke-GitQuery -GitArgs @('config', '--local', '--get', 'ash.hooksManaged')
    $managed = ($managedRes.ExitCode -eq 0 -and $managedRes.Output -eq 'true')

    $prevSetRes = Invoke-GitQuery -GitArgs @('config', '--local', '--get', 'ash.hooksPreviousLocalWasSet')
    $prevLocalWasSetRawExists = ($prevSetRes.ExitCode -eq 0)
    $prevLocalWasSet = ($prevLocalWasSetRawExists -and $prevSetRes.Output -eq 'true')

    $prevPathRes = Invoke-GitQuery -GitArgs @('config', '--local', '--get', 'ash.hooksPreviousLocalPath')
    $prevLocalPath = if ($prevPathRes.ExitCode -eq 0) { $prevPathRes.Output } else { '' }

    $missing = @()
    foreach ($segments in $requiredFileSegments) {
        $full = $repoRoot
        foreach ($seg in $segments) {
            $full = Join-Path -Path $full -ChildPath $seg
        }
        if (-not (Test-Path -LiteralPath $full)) {
            $missing += ($segments -join '/')
        }
    }

    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    $gitleaksCmd = Get-Command gitleaks -ErrorAction SilentlyContinue

    return [PSCustomObject]@{
        RepoRoot = $repoRoot
        LocalHooksPath = $localHooksPath
        LocalValueCount = $localValues.Count
        EffectiveScope = $effectiveScope
        EffectiveOrigin = $effectiveOrigin
        EffectiveValue = $effectiveValue
        ExpectedHooksDir = $expectedHooksDir
        EffectiveResolved = $effectiveResolved
        PointsToRepoHooks = $pointsToRepoHooks
        Managed = $managed
        PrevLocalWasSetRawExists = $prevLocalWasSetRawExists
        PrevLocalWasSet = $prevLocalWasSet
        PrevLocalPath = $prevLocalPath
        MissingFiles = $missing
        NodePath = if ($null -ne $nodeCmd) { $nodeCmd.Source } else { '' }
        GitleaksPath = if ($null -ne $gitleaksCmd) { $gitleaksCmd.Source } else { '' }
        Active = ($pointsToRepoHooks -and $missing.Count -eq 0 -and ($null -ne $nodeCmd))
    }
}

Push-Location -LiteralPath $repoRoot
try {
    switch ($Action) {
        'install' {
            $state = Get-HooksState
            if ($state.MissingFiles.Count -gt 0) {
                throw ("Missing required hook file(s): " + ($state.MissingFiles -join ', '))
            }
            if (-not $state.NodePath) {
                throw 'Node.js is required on PATH before enabling .githooks/.'
            }

            if ($state.PointsToRepoHooks -and $state.LocalHooksPath -eq '.githooks' -and $state.LocalValueCount -eq 1) {
                if (-not $state.Managed) {
                    Set-LocalConfigValue -Key 'ash.hooksManaged' -Value 'true'
                }
                if (-not $state.PrevLocalWasSetRawExists) {
                    Set-LocalConfigValue -Key 'ash.hooksPreviousLocalWasSet' -Value 'false'
                }

                $after = Get-HooksState
                Write-Host "HOOKS_INSTALL_PASS=True status=already-active effectiveScope=$($after.EffectiveScope) effectiveValue=$($after.EffectiveValue) preservedPreviousLocal=$($after.PrevLocalWasSet) node=$($after.NodePath)"
                if ($after.GitleaksPath) {
                    Write-Host "HOOKS_GITLEAKS=$($after.GitleaksPath)"
                } else {
                    Write-Host 'HOOKS_GITLEAKS=NotFound (hooks fall back to built-in secret & QA policy guards)'
                }
                Write-Host 'NOTE: Local Git hooks can be bypassed (e.g., --no-verify) and do NOT replace server-side Branch Protection.'
                break
            }

            $hasPreExistingConflict = (
                ($state.LocalHooksPath -and $state.LocalHooksPath -ne '.githooks') -or
                ($state.LocalValueCount -gt 1) -or
                ($state.EffectiveValue -and -not $state.PointsToRepoHooks)
            )

            $preLocalWasSet = [bool]$state.LocalHooksPath
            $preLocalPath = $state.LocalHooksPath
            $preManaged = $state.Managed
            $prePrevSetExists = $state.PrevLocalWasSetRawExists
            $prePrevSet = $state.PrevLocalWasSet
            $prePrevPath = $state.PrevLocalPath

            if ($hasPreExistingConflict) {
                if (-not $Force) {
                    $localDesc = if ($state.LocalHooksPath) { $state.LocalHooksPath } else { '<unset>' }
                    $effDesc = if ($state.EffectiveValue) { "$($state.EffectiveScope) ($($state.EffectiveOrigin)): '$($state.EffectiveValue)'" } else { '<unset>' }
                    throw "Existing core.hooksPath configuration detected [local='$localDesc', effective=$effDesc]. Re-run with -Force to preserve the existing local value and activate '.githooks'."
                }

                if (($state.EffectiveScope -in @('worktree', 'command')) -and -not $state.PointsToRepoHooks) {
                    throw "Cannot activate '.githooks' via --local because higher-precedence $($state.EffectiveScope) config ($($state.EffectiveOrigin)) sets core.hooksPath='$($state.EffectiveValue)'."
                }

                if (-not $state.Managed) {
                    if ($state.LocalHooksPath) {
                        Set-LocalConfigValue -Key 'ash.hooksPreviousLocalWasSet' -Value 'true'
                        Set-LocalConfigValue -Key 'ash.hooksPreviousLocalPath' -Value $state.LocalHooksPath
                    } else {
                        Set-LocalConfigValue -Key 'ash.hooksPreviousLocalWasSet' -Value 'false'
                        Unset-LocalConfigKey -Key 'ash.hooksPreviousLocalPath'
                    }
                }
                Set-LocalConfigValue -Key 'ash.hooksManaged' -Value 'true'
                Set-LocalConfigValue -Key 'core.hooksPath' -Value '.githooks'
            } else {
                if (-not $state.Managed) {
                    Set-LocalConfigValue -Key 'ash.hooksManaged' -Value 'true'
                }
                if (-not $state.PrevLocalWasSetRawExists) {
                    Set-LocalConfigValue -Key 'ash.hooksPreviousLocalWasSet' -Value 'false'
                }
                Set-LocalConfigValue -Key 'core.hooksPath' -Value '.githooks'
            }

            $after = Get-HooksState
            if (-not $after.Active) {
                # Auto-restore pre-install local configuration on effective verification failure.
                if ($preLocalWasSet) {
                    Set-LocalConfigValue -Key 'core.hooksPath' -Value $preLocalPath
                } else {
                    Unset-LocalConfigKey -Key 'core.hooksPath'
                }
                if ($preManaged) {
                    Set-LocalConfigValue -Key 'ash.hooksManaged' -Value 'true'
                } else {
                    Unset-LocalConfigKey -Key 'ash.hooksManaged'
                }
                if ($prePrevSetExists) {
                    Set-LocalConfigValue -Key 'ash.hooksPreviousLocalWasSet' -Value ($(if ($prePrevSet) { 'true' } else { 'false' }))
                    if ($prePrevPath) {
                        Set-LocalConfigValue -Key 'ash.hooksPreviousLocalPath' -Value $prePrevPath
                    } else {
                        Unset-LocalConfigKey -Key 'ash.hooksPreviousLocalPath'
                    }
                } else {
                    Unset-LocalConfigKey -Key 'ash.hooksPreviousLocalWasSet'
                    Unset-LocalConfigKey -Key 'ash.hooksPreviousLocalPath'
                }
                throw "Effective core.hooksPath verification failed after install (scope='$($after.EffectiveScope)', origin='$($after.EffectiveOrigin)', value='$($after.EffectiveValue)'). Restored pre-install local state."
            }

            Write-Host "HOOKS_INSTALL_PASS=True effectiveScope=$($after.EffectiveScope) effectiveValue=$($after.EffectiveValue) preservedPreviousLocal=$($after.PrevLocalWasSet) node=$($after.NodePath)"
            if ($after.GitleaksPath) {
                Write-Host "HOOKS_GITLEAKS=$($after.GitleaksPath)"
            } else {
                Write-Host 'HOOKS_GITLEAKS=NotFound (hooks fall back to built-in secret & QA policy guards)'
            }
            Write-Host 'NOTE: Local Git hooks can be bypassed (e.g., --no-verify) and do NOT replace server-side Branch Protection.'
        }
        'status' {
            $state = Get-HooksState
            Write-Host "HOOKS_ACTIVE=$($state.Active) pointsToRepoHooks=$($state.PointsToRepoHooks) managed=$($state.Managed)"
            Write-Host "HOOKS_LOCAL='$($state.LocalHooksPath)' HOOKS_EFFECTIVE_SCOPE='$($state.EffectiveScope)' HOOKS_EFFECTIVE_ORIGIN='$($state.EffectiveOrigin)' HOOKS_EFFECTIVE_VALUE='$($state.EffectiveValue)'"
            Write-Host "HOOKS_SAVED_PREVIOUS_LOCAL_SET=$($state.PrevLocalWasSet) HOOKS_SAVED_PREVIOUS_LOCAL='$($state.PrevLocalPath)'"
            Write-Host "HOOKS_NODE='$($state.NodePath)' HOOKS_GITLEAKS='$($state.GitleaksPath)' missing=$($state.MissingFiles.Count)"
            if ($state.LocalHooksPath -eq '.githooks' -and -not $state.PointsToRepoHooks) {
                Write-Host "WARN: local core.hooksPath is '.githooks', but effective scope '$($state.EffectiveScope)' ($($state.EffectiveOrigin)) overrides it with '$($state.EffectiveValue)'."
            }
        }
        'rollback' {
            $state = Get-HooksState
            if ($state.LocalHooksPath -and $state.LocalHooksPath -ne '.githooks') {
                throw "Local core.hooksPath ('$($state.LocalHooksPath)') is not '.githooks'; refusing to overwrite or delete custom configuration."
            }

            if ($state.Managed -and $state.PrevLocalWasSet -and $state.PrevLocalPath) {
                Set-LocalConfigValue -Key 'core.hooksPath' -Value $state.PrevLocalPath
                Clear-HooksMetadata
                $after = Get-HooksState
                if ($after.LocalHooksPath -ne $state.PrevLocalPath) {
                    throw "Rollback verification failed: expected restored core.hooksPath='$($state.PrevLocalPath)', got '$($after.LocalHooksPath)'."
                }
                Write-Host "HOOKS_ROLLBACK_PASS=True restoredPreviousLocal=True localHooksPath='$($after.LocalHooksPath)' effectiveScope='$($after.EffectiveScope)' effectiveValue='$($after.EffectiveValue)' active=$($after.Active)"
            } elseif ($state.LocalHooksPath -eq '.githooks') {
                Unset-LocalConfigKey -Key 'core.hooksPath'
                Clear-HooksMetadata
                $after = Get-HooksState
                if ($after.LocalHooksPath) {
                    throw "Rollback verification failed: local core.hooksPath still set to '$($after.LocalHooksPath)'."
                }
                Write-Host "HOOKS_ROLLBACK_PASS=True restoredPreviousLocal=False localHooksPath='' effectiveScope='$($after.EffectiveScope)' effectiveValue='$($after.EffectiveValue)' active=$($after.Active)"
            } else {
                Clear-HooksMetadata
                $after = Get-HooksState
                Write-Host "HOOKS_ROLLBACK_PASS=True status=not-installed localHooksPath='' effectiveScope='$($after.EffectiveScope)' effectiveValue='$($after.EffectiveValue)' active=$($after.Active)"
            }
        }
    }
    $global:LASTEXITCODE = 0
}
finally {
    Pop-Location
}
