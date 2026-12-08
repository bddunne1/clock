<#
.SYNOPSIS
    Updates an installed PunchClock to the version in the release folder this script came with.

.DESCRIPTION
    Run this from the NEW version's extracted release folder (deploy\windows\update.cmd).
    1. Checks the new PunchClockServer.exe and app folder (SHA256SUMS.txt, "--version" test runs).
    2. Closes the PunchClock app, stops the service and saves the database to
       <data>\safety-backups\before-update-<time>.db.
    3. Keeps a copy of the current program folder in "C:\Program Files\PunchClock-previous".
    4. Replaces the server, the app and the scripts, re-registers the service
       (service\PunchClockService.exe) with a fresh config.
    5. Starts the service and checks /api/health. If that fails, offers to roll back
       (previous program folder + service + the database saved in step 2).
       -AutoRollback rolls back without asking (used by PunchClock-Setup.exe); -NoRollbackPrompt
       never rolls back. Exit code: 0 = updated, 3 = failed and rolled back (old version runs), 1 = failed.
    Also upgrades older installs:
      - Node.js-based version (server, kiosk, admin, shared, node_modules, package*.json), and
      - the first single-exe version (PunchClock.exe as the server, wrapper service\PunchClock.exe).
    Their old program files are deleted after the new version runs (they stay in PunchClock-previous
    for rollback). Old "PunchClock Kiosk" (Edge) shortcuts are replaced by "PunchClock" app shortcuts.
    Data, settings and backups are never deleted.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
    [string]$ExePath,
    [string]$AppDir,
    [switch]$NoRollbackPrompt,
    [switch]$AutoRollback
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
$closedFor = @()
try {
    Write-Host ''
    Write-Host '===============================================' -ForegroundColor Cyan
    Write-Host '  PunchClock update' -ForegroundColor Cyan
    Write-Host '===============================================' -ForegroundColor Cyan

    $installedExe = Join-Path $InstallDir $ServerExeName
    $sourceExe = Find-SourceExe $PSScriptRoot $ExePath
    if ((Test-SamePath $sourceExe $installedExe) -or (Test-SamePath $PSScriptRoot (Join-Path $InstallDir 'deploy\windows'))) {
        throw "This is the installed copy. Extract the NEW PunchClock release to a separate folder (for example C:\PunchClock-new) and run deploy\windows\update.cmd from there."
    }
    $sourceApp = Find-SourceAppDir $PSScriptRoot $AppDir $sourceExe
    if (Test-SamePath $sourceApp (Join-Path $InstallDir $AppDirName)) {
        throw "The app folder given is the installed one. Use the 'app' folder of the NEW release."
    }
    Write-Info "New server from: $sourceExe"
    Write-Info "New app from:    $sourceApp"
    Write-Info "Installed in:    $InstallDir"

    Write-Step 'Step 1 of 5: Checking the new version'
    $hash = Assert-ExeChecksum $sourceExe
    $appSums = @(Assert-AppChecksums $sourceApp)
    $newVersion = Get-PCExeVersion $sourceExe $DataDir
    try {
        $appVersion = Get-PCAppVersion (Join-Path $sourceApp $AppExeName)
        Write-Ok "New PunchClock app $appVersion runs on this PC"
        if ($appVersion -ne $newVersion) { Write-Warn "The app ($appVersion) and the server ($newVersion) have different versions. Use the files of ONE release folder." }
    } catch {
        Write-Warn "The new PunchClock app did not start: $($_.Exception.Message)"
        Write-Warn 'The update continues (the server does not need the app). See README, Troubleshooting ("Smart App Control").'
    }
    $legacy = Test-LegacyInstall $InstallDir
    $oldVersion = 'unknown'
    $oldExe = $null
    foreach ($c in @($installedExe, (Join-Path $InstallDir 'PunchClock.exe'))) {
        if (Test-Path -LiteralPath $c -PathType Leaf) { $oldExe = $c; break }
    }
    if ($oldExe) {
        try { $oldVersion = Get-PCExeVersion $oldExe $DataDir } catch { }
    } elseif (Test-Path -LiteralPath (Join-Path $InstallDir 'server')) {
        $oldVersion = 'older Node.js-based version'
    }
    Write-Ok "New version $newVersion runs on this PC (installed: $oldVersion)"

    Write-Step 'Step 2 of 5: Stopping PunchClock and backing up the database'
    $closedFor = @(Stop-PCApp $InstallDir)
    Stop-PCService $DataDir
    $dbBackup = Backup-Database $DataDir 'before-update'

    Write-Step 'Step 3 of 5: Keeping the current version for rollback'
    Invoke-Robocopy $InstallDir $previousDir
    Write-Ok "Current version kept in $previousDir"

    Write-Step 'Step 4 of 5: Installing the new version'
    $filesReplaced = $true
    Remove-PCService $InstallDir
    Copy-ProgramFiles $sourceExe $sourceApp $PSScriptRoot $InstallDir $hash $appSums
    Get-WinSW -Destination (Join-Path $InstallDir $WrapperRelPath) -ScriptDir $PSScriptRoot
    Write-ServiceConfig -ScriptDir $PSScriptRoot -InstallDir $InstallDir -DataDir $DataDir -Port $Port
    Register-PCService $InstallDir
    Write-Ok "$ServerExeName, the app, the scripts and the service are updated"

    Write-Step 'Step 5 of 5: Starting PunchClock'
    if (-not (Start-PCService -Port $Port -TimeoutSec 90)) { throw 'The new version did not start correctly.' }

    if ($legacy) {
        Write-Step 'Removing the files of the older version'
        Remove-LegacyAppFiles $InstallDir
        Write-Ok "Old program files removed (a copy stays in $previousDir until the next update)."
        if ($oldVersion -eq 'older Node.js-based version') {
            Write-Info 'PunchClock no longer needs Node.js. You may uninstall Node.js in Settings > Apps if nothing else uses it.'
        }
    }

    Write-Step 'Shortcuts'
    Set-PCStartMenuShortcut $InstallDir
    Update-PCUninstallEntry $newVersion
    $replaced = Update-KioskShortcuts $InstallDir
    if ($replaced -eq 0) { Write-Ok 'No old Edge kiosk shortcuts found' }

    Write-Host ''
    Write-Host "  Update finished. PunchClock $newVersion is running." -ForegroundColor Green
    if ($dbBackup) { Write-Host "  Database backup from before the update: $dbBackup" }
    if ($closedFor.Count -gt 0) {
        Write-Host ("  The PunchClock app was closed for: {0}." -f ($closedFor -join ', ')) -ForegroundColor Yellow
        Write-Host '  Open it again: Start menu > PunchClock (as that user), or sign that user out and in again.' -ForegroundColor Yellow
    }
} catch {
    Write-Fail $_.Exception.Message
    $exitCode = 1
    if ($filesReplaced -and (Test-Path -LiteralPath $previousDir)) {
        $doRollback = $false
        if ($AutoRollback) { $doRollback = $true }
        elseif (-not $NoRollbackPrompt) { $doRollback = Read-YesNo 'Roll back to the previous version (program files, service and database from before the update)?' }
        if ($doRollback) {
            try {
                Write-Step 'Rolling back'
                [void](Stop-PCApp $InstallDir)
                Remove-PCService $InstallDir
                Invoke-Robocopy $previousDir $InstallDir
                Write-Ok 'Previous program folder put back'
                Register-PCService $InstallDir
                Write-Ok 'Previous service registered again'
                if (-not (Test-Path -LiteralPath (Join-Path (Join-Path $InstallDir $AppDirName) $AppExeName))) { Remove-PCStartMenuShortcut }
                if ($dbBackup) { Restore-DatabaseFile $dbBackup $DataDir; Write-Ok 'Database restored from before the update' }
                if (Start-PCService -Port $Port -TimeoutSec 90) {
                    Write-Host '  Rolled back. The previous version is running again.' -ForegroundColor Yellow
                    $exitCode = 3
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
