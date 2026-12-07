<#
.SYNOPSIS
    Removes PunchClock from this PC.

.DESCRIPTION
    Stops and removes the Windows service, the firewall rule, the kiosk startup/desktop
    shortcuts and the program folder. The DATA folder (C:\ProgramData\PunchClock: database,
    backups, logs) is KEPT unless you add -RemoveData. (Node.js, if an older PunchClock
    version needed it, is not removed; PunchClock.exe does not need it.)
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
    Write-Host "  Removes the service, firewall rule, kiosk shortcuts and $InstallDir"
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

    Write-Step 'Removing the Windows service'
    if (Get-PCService) { Remove-PCService $InstallDir; Write-Ok 'Service removed' } else { Write-Ok 'No service found' }

    Write-Step 'Removing the firewall rule'
    Remove-PCFirewallRule
    Write-Ok 'Firewall rule removed'

    Write-Step 'Removing kiosk shortcuts'
    $links = @()
    $links += Join-Path ([Environment]::GetFolderPath('CommonStartup')) $ShortcutName
    $links += Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) $ShortcutName
    $usersRoot = Split-Path -Parent $env:PUBLIC
    foreach ($u in @(Get-ChildItem -LiteralPath $usersRoot -Directory -Force -ErrorAction SilentlyContinue)) {
        $links += Join-Path $u.FullName ('AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\' + $ShortcutName)
        $links += Join-Path $u.FullName ('Desktop\' + $ShortcutName)
        $links += Join-Path $u.FullName ('OneDrive\Desktop\' + $ShortcutName)
    }
    $removed = 0
    foreach ($l in $links) {
        if (Test-Path -LiteralPath $l) {
            try { Remove-Item -LiteralPath $l -Force; $removed++ } catch { Write-Warn "Could not remove $l" }
        }
    }
    Write-Ok "$removed shortcut(s) removed"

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
