<#
.SYNOPSIS
    Removes PunchClock from this PC.

.DESCRIPTION
    Closes the PunchClock app, stops and removes the Windows service, the firewall rule, the
    PunchClock shortcuts (Start menu, Startup and desktop of every user, and old "PunchClock Kiosk"
    Edge shortcuts), the "Apps & features" entry of PunchClock Setup and the program folder.
    -Yes skips the questions (used by the Setup uninstaller). The DATA folder (C:\ProgramData\PunchClock: database,
    backups, logs) is KEPT unless you add -RemoveData. (Node.js, if an older PunchClock
    version needed it, is not removed; PunchClock does not need it.)
    Safe to run more than once.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File uninstall.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File uninstall.ps1 -RemoveData
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
    [switch]$RemoveData,
    [switch]$Yes
)

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin

$settings = Read-InstallSettings $InstallDir
if ($settings) { $DataDir = [string]$settings.DataDir } else { $DataDir = $DefaultDataDir }
$previousDir = Join-Path (Split-Path -Parent $InstallDir) ((Split-Path -Leaf $InstallDir) + '-previous')

# Log to TEMP: the program and data folders may be deleted by this script.
$log = $null
try {
    $log = Join-Path $env:TEMP ('punchclock-uninstall-{0}.log' -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
    Start-Transcript -Path $log | Out-Null
} catch { $log = $null }

$exitCode = 0
try {
    Write-Host ''
    Write-Host '===============================================' -ForegroundColor Cyan
    Write-Host '  PunchClock - uninstall' -ForegroundColor Cyan
    Write-Host '===============================================' -ForegroundColor Cyan
    Write-Host "  Removes the PunchClock app, service, firewall rule, shortcuts and $InstallDir"
    if ($RemoveData) {
        Write-Host "  ALSO DELETES ALL DATA in $DataDir (database, backups, logs)!" -ForegroundColor Red
    } else {
        Write-Host "  Your data in $DataDir is kept."
    }
    if (-not $Yes) {
        $a = Read-Host 'Type YES to uninstall PunchClock'
        if ($a -cne 'YES') { Write-Host 'Cancelled. Nothing was changed.'; Stop-PCLog; exit 0 }
    }

    # Do not keep the folder we are about to delete open.
    Set-Location -LiteralPath $env:SystemRoot

    Write-Step 'Closing the PunchClock app'
    $closedFor = @(Stop-PCApp $InstallDir)
    if ($closedFor.Count -eq 0) { Write-Ok 'The app was not open' }

    Write-Step 'Removing the Windows service'
    if (Get-PCService) { Remove-PCService $InstallDir; Write-Ok 'Service removed' } else { Write-Ok 'No service found' }

    Write-Step 'Removing the firewall rule'
    Remove-PCFirewallRule
    Write-Ok 'Firewall rule removed'

    Write-Step 'Removing shortcuts'
    $links = @(Get-StartMenuShortcutPath)
    foreach ($d in @(Get-PCShortcutFolders)) {
        $links += Join-Path $d $ShortcutName
        $links += Join-Path $d $LegacyShortcutName
    }
    $removed = 0
    foreach ($l in $links) {
        if (Test-Path -LiteralPath $l) {
            try { Remove-Item -LiteralPath $l -Force; $removed++ } catch { Write-Warn "Could not remove $l" }
        }
    }
    Write-Ok "$removed shortcut(s) removed"
    Remove-PCUninstallEntry

    Write-Step 'Removing program files'
    foreach ($d in @($InstallDir, $previousDir)) {
        if (Test-Path -LiteralPath $d) {
            try { Remove-Item -LiteralPath $d -Recurse -Force }
            catch { & cmd.exe /c rd /s /q "`"$d`"" | Out-Null }
            if (Test-Path -LiteralPath $d) { Write-Warn "Could not fully remove $d (a file may be in use). Delete it after a restart." }
            else { Write-Ok "Removed $d" }
        }
    }

    if ($RemoveData) {
        Write-Step 'Deleting data'
        $ok = $Yes
        if (-not $ok) {
            $a = Read-Host "Last chance: type DELETE to permanently delete $DataDir"
            $ok = ($a -ceq 'DELETE')
        }
        if ($ok -and (Test-Path -LiteralPath $DataDir)) {
            Remove-Item -LiteralPath $DataDir -Recurse -Force
            Write-Ok "Deleted $DataDir"
        } elseif (-not $ok) {
            Write-Info "Data kept in $DataDir"
        }
    }

    Write-Host ''
    Write-Host '  PunchClock has been uninstalled.' -ForegroundColor Green
    if (-not $RemoveData -and (Test-Path -LiteralPath $DataDir)) { Write-Host "  Data kept in $DataDir (reinstalling will use it again)." }
} catch {
    Write-Fail $_.Exception.Message
    if ($log) { Write-Host "Full log: $log" }
    $exitCode = 1
} finally {
    Stop-PCLog
}
exit $exitCode
