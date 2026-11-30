<#
.SYNOPSIS
    Updates an installed PunchClock to the version in the folder this script is in.

.DESCRIPTION
    Run this from the NEW version's extracted folder (deploy\windows\update.cmd).
    1. Checks Node.js (installs/updates the LTS with winget if needed).
    2. Stops the service and saves the database to <data>\safety-backups\before-update-<time>.db.
    3. Keeps a copy of the current program files in "C:\Program Files\PunchClock-previous".
    4. Replaces the program files, runs "npm ci --omit=dev", refreshes the service config.
    5. Starts the service and checks /api/health. If that fails, offers to roll back
       (previous program files + the database saved in step 2).
    Data, settings and backups are never deleted.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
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

    $sourceRoot = Get-AppSourceRoot $PSScriptRoot
    if (Test-SamePath $sourceRoot $InstallDir) {
        throw "This is the installed copy. Extract the NEW PunchClock version to a separate folder (for example C:\PunchClock-new) and run deploy\windows\update.cmd from there."
    }
    Write-Info "New version from: $sourceRoot"
    Write-Info "Installed in:     $InstallDir"

    Write-Step 'Step 1 of 5: Checking Node.js'
    $nodeExe = Install-NodeIfNeeded

    Write-Step 'Step 2 of 5: Stopping the service and backing up the database'
    Stop-PCService $DataDir
    $dbBackup = Backup-Database $DataDir 'before-update'

    Write-Step 'Step 3 of 5: Replacing program files'
    Invoke-Robocopy $InstallDir $previousDir @('/XD', 'node_modules', (Join-Path $InstallDir 'service'))
    Remove-DevFiles $previousDir
    Write-Ok "Current version kept in $previousDir"
    $filesReplaced = $true
    Copy-AppFiles $sourceRoot $InstallDir
    Write-Ok 'New files copied'

    Write-Step 'Step 4 of 5: Installing app dependencies (npm ci)'
    Install-AppDependencies $InstallDir $nodeExe
    Write-ServiceConfig -ScriptDir $PSScriptRoot -InstallDir $InstallDir -DataDir $DataDir -Port $Port -NodeExe $nodeExe
    Write-Ok 'Dependencies and service config updated'

    Write-Step 'Step 5 of 5: Starting PunchClock'
    if (-not (Start-PCService -Port $Port -TimeoutSec 90)) { throw 'The new version did not start correctly.' }

    Write-Host ''
    Write-Host '  Update finished. PunchClock is running.' -ForegroundColor Green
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
                Copy-AppFiles $previousDir $InstallDir
                Install-AppDependencies $InstallDir $nodeExe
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
            Write-Host "The previous program files are in $previousDir"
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
