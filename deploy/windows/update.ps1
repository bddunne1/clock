<#
.SYNOPSIS
    Updates an installed PunchClock to the PunchClock.exe in the folder this script came with.

.DESCRIPTION
    Run this from the NEW version's extracted release folder (deploy\windows\update.cmd).
    1. Checks the new PunchClock.exe (SHA256SUMS.txt, "PunchClock.exe --version").
    2. Stops the service and saves the database to <data>\safety-backups\before-update-<time>.db.
    3. Keeps a copy of the current program folder in "C:\Program Files\PunchClock-previous".
    4. Replaces PunchClock.exe and the scripts, refreshes the service config.
    5. Starts the service and checks /api/health. If that fails, offers to roll back
       (previous program folder + the database saved in step 2).
    Also upgrades an older Node.js-based install: the service is switched to PunchClock.exe and
    the old program files (server, kiosk, admin, shared, node_modules, package*.json) are deleted
    after the new version runs (they stay in PunchClock-previous for rollback).
    Data, settings and backups are never deleted.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
    [string]$ExePath,
    [switch]$NoRollbackPrompt
)

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin

$settings = Read-InstallSettings $InstallDir
if (-not $settings -or -not (Get-PCService)) {
    Write-Fail "PunchClock is not installed in $InstallDir. Use install.cmd for a first-time install."
    exit 1
}
$DataDir = [string]$settings.DataDir
$Port = [int]$settings.Port
$previousDir = Join-Path (Split-Path -Parent $InstallDir) ((Split-Path -Leaf $InstallDir) + '-previous')

$log = Start-PCLog -DataDir $DataDir -Name 'update'
$exitCode = 0
$dbBackup = $null
$filesReplaced = $false
try {
    Write-Host ''
    Write-Host '===============================================' -ForegroundColor Cyan
    Write-Host '  PunchClock update' -ForegroundColor Cyan
    Write-Host '===============================================' -ForegroundColor Cyan

    $installedExe = Join-Path $InstallDir $AppExeName
    $sourceExe = Find-SourceExe $PSScriptRoot $ExePath
    if ((Test-SamePath $sourceExe $installedExe) -or (Test-SamePath $PSScriptRoot (Join-Path $InstallDir 'deploy\windows'))) {
        throw "This is the installed copy. Extract the NEW PunchClock release to a separate folder (for example C:\PunchClock-new) and run deploy\windows\update.cmd from there."
    }
    Write-Info "New version from: $sourceExe"
    Write-Info "Installed in:     $InstallDir"

    Write-Step 'Step 1 of 5: Checking the new PunchClock.exe'
    $hash = Assert-ExeChecksum $sourceExe
    $newVersion = Get-PCExeVersion $sourceExe $DataDir
    $legacy = Test-LegacyInstall $InstallDir
    $oldVersion = 'unknown'
    if (Test-Path -LiteralPath $installedExe) {
        try { $oldVersion = Get-PCExeVersion $installedExe $DataDir } catch { }
    } elseif ($legacy) {
        $oldVersion = 'older Node.js-based version'
    }
    Write-Ok "New version $newVersion runs on this PC (installed: $oldVersion)"

    Write-Step 'Step 2 of 5: Stopping the service and backing up the database'
    Stop-PCService $DataDir
    $dbBackup = Backup-Database $DataDir 'before-update'

    Write-Step 'Step 3 of 5: Keeping the current version for rollback'
    Invoke-Robocopy $InstallDir $previousDir
    Write-Ok "Current version kept in $previousDir"

    Write-Step 'Step 4 of 5: Installing the new version'
    $filesReplaced = $true
    Copy-ProgramFiles $sourceExe $PSScriptRoot $InstallDir $hash
    Get-WinSW -Destination (Join-Path $InstallDir $WrapperRelPath) -ScriptDir $PSScriptRoot
    Write-ServiceConfig -ScriptDir $PSScriptRoot -InstallDir $InstallDir -DataDir $DataDir -Port $Port
    Write-Ok 'PunchClock.exe, scripts and service config updated'

    Write-Step 'Step 5 of 5: Starting PunchClock'
    if (-not (Start-PCService -Port $Port -TimeoutSec 90)) { throw 'The new version did not start correctly.' }

    if ($legacy) {
        Write-Step 'Removing the files of the old Node.js-based version'
        Remove-LegacyAppFiles $InstallDir
        Write-Ok "Old program files removed (a copy stays in $previousDir until the next update)."
        Write-Info 'PunchClock no longer needs Node.js. You may uninstall Node.js in Settings > Apps if nothing else uses it.'
    }

    Write-Host ''
    Write-Host "  Update finished. PunchClock $newVersion is running." -ForegroundColor Green
    if ($dbBackup) { Write-Host "  Database backup from before the update: $dbBackup" }
} catch {
    Write-Fail $_.Exception.Message
    $exitCode = 1
    if ($filesReplaced -and (Test-Path -LiteralPath $previousDir)) {
        $doRollback = $false
        if (-not $NoRollbackPrompt) { $doRollback = Read-YesNo 'Roll back to the previous version (program files and database from before the update)?' }
        if ($doRollback) {
            try {
                Write-Step 'Rolling back'
                Stop-PCService $DataDir
                Invoke-Robocopy $previousDir $InstallDir
                Write-Ok 'Previous program folder put back'
                if ($dbBackup) { Restore-DatabaseFile $dbBackup $DataDir; Write-Ok 'Database restored from before the update' }
                if (Start-PCService -Port $Port -TimeoutSec 90) {
                    Write-Host '  Rolled back. The previous version is running again.' -ForegroundColor Yellow
                } else {
                    Write-Fail 'Rollback finished but the service still does not answer. See README, Troubleshooting.'
                }
            } catch {
                Write-Fail "Rollback failed: $($_.Exception.Message)"
            }
        } else {
            Write-Host "The previous program folder is in $previousDir"
            if ($dbBackup) { Write-Host "The database from before the update is $dbBackup (use restore.cmd to put it back)." }
        }
    } else {
        # Nothing was replaced yet: just try to bring the old version back up.
        if (Get-PCService) { try { [void](Start-PCService -Port $Port -TimeoutSec 60) } catch { } }
    }
    if ($log) { Write-Host "Full log: $log" }
} finally {
    Stop-PCLog
}
exit $exitCode
