#requires -Version 5.1
# Both the private source ZIP and the QA profile must be local, external
# to the checkout, and free of junctions/symlinks in any parent component.
function Assert-PrivateQbankPath {
    param([string]$Path, [string]$CheckoutRoot, [switch]$RequireDirectory)

    if ($Path -notmatch '^[A-Za-z]:[\\/]' -or $Path.Substring(2).Contains(':')) {
        throw 'Private QA requires an absolute local drive path.'
    }
    $full = [IO.Path]::GetFullPath($Path).TrimEnd([char[]]'\/')
    $root = [IO.Path]::GetFullPath($CheckoutRoot).TrimEnd([char[]]'\/')
    $comparison = [StringComparison]::OrdinalIgnoreCase
    if ($full.Length -le 2 -or $full.Equals($root, $comparison) -or $full.StartsWith($root + '\', $comparison)) {
        throw 'Keep the private ZIP and the QA profile outside this checkout.'
    }
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($full))
    if ($drive.DriveType -notin @([IO.DriveType]::Fixed, [IO.DriveType]::Removable)) {
        throw 'Private QA does not support network drives.'
    }
    $item = Get-Item -LiteralPath $full -Force -ErrorAction Stop
    if ([bool]$item.PSIsContainer -ne [bool]$RequireDirectory) {
        throw 'Expected an external ZIP file and an empty profile directory.'
    }
    while ($item) {
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw 'Private QA does not support reparse points.'
        }
        if ($item -is [IO.FileInfo]) { $item = $item.Directory }
        else { $item = $item.Parent }
    }
}
