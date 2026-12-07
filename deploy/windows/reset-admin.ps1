<#
.SYNOPSIS
    Sets a new password for a PunchClock admin account (use when the admin password is forgotten).

.DESCRIPTION
    Run on the kiosk PC as Administrator (double-click reset-admin.cmd). It asks for the admin
    username and the new password (typed twice, hidden), then runs
    "PunchClockServer.exe reset-admin <username> <password>" with PUNCHCLOCK_DATA_DIR set to the
    installed data folder. If the username does not exist, a new admin with that name is created.
    That admin is signed out everywhere. The change is written to the audit log.
    PunchClock can keep running while you do this.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File reset-admin.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File reset-admin.ps1 -Username office
#>
[CmdletBinding()]
param(
    [string]$Username,
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock')
)

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin

function ConvertFrom-Secure([Security.SecureString]$Secure) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

$exitCode = 0
try {
    Write-Host ''
    Write-Host '===============================================' -ForegroundColor Cyan
    Write-Host '  PunchClock - reset an admin password' -ForegroundColor Cyan
    Write-Host '===============================================' -ForegroundColor Cyan

    $pcExe = Join-Path $InstallDir $ServerExeName
    if (-not (Test-Path -LiteralPath $pcExe)) {
        throw "PunchClock is not installed in '$InstallDir' (missing $ServerExeName). Run install.cmd first, or update.cmd from the new release folder."
    }
    $settings = Read-InstallSettings $InstallDir
    if ($settings) { $DataDir = [string]$settings.DataDir; $Port = [int]$settings.Port }
    else { $DataDir = $DefaultDataDir; $Port = $DefaultPort }
    $db = Join-Path $DataDir $DbFileName

    $existing = @()
    $list = Invoke-PCDb $pcExe 'admins' $db
    if ($list) { $existing = @($list -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
    if ($existing.Count -gt 0) {
        Write-Host ''
        Write-Host 'Existing admin accounts:'
        foreach ($u in $existing) { Write-Host "  - $u" }
    }

    Write-Host ''
    while ($true) {
        if (-not $Username) { $Username = Read-Host 'Admin username' }
        $Username = $Username.Trim()
        if ($Username -notmatch '^[A-Za-z0-9._@-]{1,50}$') {
            Write-Warn 'Use letters, numbers and . _ @ - only (no spaces, at most 50 characters).'
            $Username = ''
            continue
        }
        if ($existing.Count -gt 0 -and $existing -cnotcontains $Username) {
            Write-Warn "There is no admin called '$Username'. A NEW admin account with this name will be created."
            if (-not (Read-YesNo 'Continue with this name?')) { $Username = ''; continue }
        }
        break
    }

    while ($true) {
        $p1 = ConvertFrom-Secure (Read-Host 'New password (at least 8 characters, hidden)' -AsSecureString)
        if ($p1.Length -lt 8) { Write-Warn 'The password must be at least 8 characters.'; continue }
        if ($p1.Length -gt 200) { Write-Warn 'The password is too long (at most 200 characters).'; continue }
        $p2 = ConvertFrom-Secure (Read-Host 'Type the new password again' -AsSecureString)
        if ($p1 -cne $p2) { Write-Warn 'The two passwords are different. Try again.'; continue }
        break
    }

    Write-Step "Setting the new password for '$Username'"
    $r = Invoke-PCExe $pcExe @('reset-admin', $Username, $p1) $DataDir
    $p1 = $null; $p2 = $null
    if ($r.Out) { Write-Info $r.Out }
    if ($r.ExitCode -ne 0) {
        $msg = $r.Err
        if (-not $msg) { $msg = "exit code $($r.ExitCode)" }
        throw "The password was NOT changed. $msg"
    }

    Write-Host ''
    Write-Host "  Done. In the PunchClock app press Ctrl+Shift+M (or open http://localhost:$Port/admin/)" -ForegroundColor Green
    Write-Host "  and sign in as '$Username' with the new password." -ForegroundColor Green
} catch {
    Write-Fail $_.Exception.Message
    $exitCode = 1
}
exit $exitCode
