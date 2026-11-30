<#
.SYNOPSIS
    Sets a new password for a PunchClock admin account (use when the admin password is forgotten).

.DESCRIPTION
    Run on the kiosk PC as Administrator (double-click reset-admin.cmd). It asks for the admin
    username and the new password (typed twice, hidden), then runs
    "node server\src\cli\reset-admin.js <username> <password>" with PUNCHCLOCK_DATA_DIR set to the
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

$JsAdminList = @'
const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});
process.stdout.write(db.prepare('SELECT username FROM admins ORDER BY username').all().map(r=>r.username).join('\n'));
'@

# Quotes one argument for the Windows command line (CommandLineToArgvW rules), so passwords
# with spaces, quotes or backslashes reach node unchanged on PowerShell 5.1 and 7.
function ConvertTo-CmdLineArg([string]$Value) {
    if ($Value.Length -gt 0 -and $Value -notmatch '[\s"]') { return $Value }
    $sb = New-Object Text.StringBuilder
    [void]$sb.Append('"')
    $slashes = 0
    foreach ($ch in $Value.ToCharArray()) {
        if ($ch -eq '\') { $slashes++; continue }
        if ($ch -eq '"') { [void]$sb.Append('\' * ($slashes * 2 + 1)); [void]$sb.Append('"') }
        else { [void]$sb.Append('\' * $slashes); [void]$sb.Append($ch) }
        $slashes = 0
    }
    [void]$sb.Append('\' * ($slashes * 2))
    [void]$sb.Append('"')
    return $sb.ToString()
}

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

    $cli = Join-Path $InstallDir 'server\src\cli\reset-admin.js'
    if (-not (Test-Path -LiteralPath $cli)) {
        throw "PunchClock is not installed in '$InstallDir' (missing server\src\cli\reset-admin.js). Run install.cmd first, or update to a newer version."
    }
    $settings = Read-InstallSettings $InstallDir
    if ($settings) { $DataDir = [string]$settings.DataDir; $Port = [int]$settings.Port }
    else { $DataDir = $DefaultDataDir; $Port = $DefaultPort }
    $db = Join-Path $DataDir $DbFileName

    $nodeExe = Find-NodeExe
    if (-not $nodeExe) { throw 'Node.js was not found. Run install.cmd again to repair PunchClock.' }

    $existing = @()
    $list = Invoke-NodeSqlite $nodeExe $db $JsAdminList
    if ($list) { $existing = @($list -split "`n" | Where-Object { $_ }) }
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
    $env:PUNCHCLOCK_DATA_DIR = $DataDir
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $nodeExe
    $psi.WorkingDirectory = $InstallDir
    $psi.UseShellExecute = $false
    $psi.Arguments = (@('--disable-warning=ExperimentalWarning', (ConvertTo-CmdLineArg $cli),
        (ConvertTo-CmdLineArg $Username), (ConvertTo-CmdLineArg $p1)) -join ' ')
    $proc = [Diagnostics.Process]::Start($psi)
    $proc.WaitForExit()
    $code = $proc.ExitCode
    $p1 = $null; $p2 = $null; $psi = $null
    if ($code -ne 0) { throw "The password was NOT changed (exit code $code). See the message above." }

    Write-Host ''
    Write-Host "  Done. Sign in at http://localhost:$Port/admin/ as '$Username' with the new password." -ForegroundColor Green
} catch {
    Write-Fail $_.Exception.Message
    $exitCode = 1
}
exit $exitCode
