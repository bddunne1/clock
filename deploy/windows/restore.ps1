<#
.SYNOPSIS
    Restores the PunchClock database from a backup file.

.DESCRIPTION
    Without -BackupFile it lists the backups it can find (newest first) and lets you pick one:
      - nightly backups: the folder set in Admin > Settings (default C:\ProgramData\PunchClock\backups)
      - safety backups made by update/restore: C:\ProgramData\PunchClock\safety-backups
    Then it: checks the file is a PunchClock database, stops the service, saves the CURRENT
    database to safety-backups\before-restore-<time>.db, copies the backup over punchclock.db,
    and starts the service again.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File restore.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File restore.ps1 -BackupFile "E:\PunchClock backups\punchclock-2026-11-29.db"
#>
[CmdletBinding()]
param(
    [string]$BackupFile,
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
    [string]$BackupDir,
    [switch]$Yes
)

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin

$settings = Read-InstallSettings $InstallDir
if ($settings) { $DataDir = [string]$settings.DataDir; $Port = [int]$settings.Port }
else { $DataDir = $DefaultDataDir; $Port = $DefaultPort }
$liveDb = Join-Path $DataDir $DbFileName

$log = Start-PCLog -DataDir $DataDir -Name 'restore'
$exitCode = 0
try {
    Write-Host ''
    Write-Host '===============================================' -ForegroundColor Cyan
    Write-Host '  PunchClock - restore a backup' -ForegroundColor Cyan
    Write-Host '===============================================' -ForegroundColor Cyan

    $pcExe = Find-PCExe $InstallDir $PSScriptRoot

    if (-not $BackupFile) {
        # Folders to search for backups.
        $dirs = New-Object System.Collections.Generic.List[string]
        if ($BackupDir) { $dirs.Add($BackupDir) }
        $configured = Invoke-PCDb $pcExe 'backup-dir' $liveDb
        if ($configured) { $dirs.Add($configured) }
        $dirs.Add((Join-Path $DataDir 'backups'))
        $dirs.Add((Join-Path $DataDir 'safety-backups'))

        $found = @()
        foreach ($d in ($dirs | Select-Object -Unique)) {
            if (Test-Path -LiteralPath $d) {
                Write-Info "Looking in $d"
                $found += @(Get-ChildItem -LiteralPath $d -Recurse -File -ErrorAction SilentlyContinue |
                    Where-Object { @('.db', '.sqlite', '.sqlite3') -contains $_.Extension.ToLower() -and -not (Test-SamePath $_.FullName $liveDb) })
            } else {
                Write-Info "Not found (skipped): $d"
            }
        }
        $found = @($found | Sort-Object FullName -Unique | Sort-Object LastWriteTime -Descending | Select-Object -First 30)
        if ($found.Count -eq 0) {
            throw 'No backup files were found. If your backups are somewhere else (USB drive, network folder), run: restore.ps1 -BackupFile "<full path of the .db file>"'
        }

        Write-Host ''
        Write-Host '  #   Date and time         Size (KB)  File'
        Write-Host '  --  -------------------   ---------  ----'
        for ($i = 0; $i -lt $found.Count; $i++) {
            $f = $found[$i]
            Write-Host ('  {0,-3} {1,-20}  {2,9}  {3}' -f ($i + 1), $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm'), [math]::Ceiling($f.Length / 1KB), $f.FullName)
        }
        Write-Host ''
        $choice = $null
        while ($null -eq $choice) {
            $a = Read-Host 'Type the number of the backup to restore (or Q to cancel)'
            if ($a -match '^(q|quit)$') { Write-Host 'Cancelled. Nothing was changed.'; Stop-PCLog; exit 0 }
            $n = 0
            if ([int]::TryParse($a, [ref]$n) -and $n -ge 1 -and $n -le $found.Count) { $choice = $found[$n - 1] }
        }
        $BackupFile = $choice.FullName
    }

    if (-not (Test-Path -LiteralPath $BackupFile -PathType Leaf)) { throw "Backup file not found: $BackupFile" }
    $BackupFile = (Resolve-Path -LiteralPath $BackupFile).Path
    if (Test-SamePath $BackupFile $liveDb) { throw 'That is the live database itself, not a backup.' }

    Write-Step 'Checking the backup file'
    if (-not (Test-SqliteFile $BackupFile)) { throw "'$BackupFile' is not a SQLite database file." }
    $check = Invoke-PCDb $pcExe 'quick-check' $BackupFile
    if ($check) {
        $parts = $check.Split('|')
        if ($parts[0] -ne 'ok') { throw "The backup file is damaged (integrity check: $($parts[0]))." }
        if ([int]$parts[1] -lt 3) { throw 'This database does not look like a PunchClock database (tables missing).' }
        Write-Ok 'Backup file looks good'
    } else {
        Write-Warn 'Could not run the detailed check ($ServerExeName not found or the check failed); only the file header was checked.'
    }

    $info = Get-Item -LiteralPath $BackupFile
    Write-Host ''
    Write-Host "  Restore:  $BackupFile"
    Write-Host "  Saved at: $($info.LastWriteTime.ToString('yyyy-MM-dd HH:mm'))"
    Write-Host '  Punches and changes made AFTER that time will no longer be in PunchClock.' -ForegroundColor Yellow
    Write-Host '  (The current database is saved first, so this can be undone.)'
    if (-not $Yes) {
        $a = Read-Host 'Type YES to restore this backup'
        if ($a -cne 'YES') { Write-Host 'Cancelled. Nothing was changed.'; Stop-PCLog; exit 0 }
    }

    Write-Step 'Restoring'
    Stop-PCService $DataDir
    $saved = Backup-Database $DataDir 'before-restore'
    Restore-DatabaseFile $BackupFile $DataDir
    Write-Ok "Backup copied to $liveDb"

    if (Get-PCService) {
        if (-not (Start-PCService -Port $Port -TimeoutSec 60)) {
            throw "The database was restored but PunchClock does not answer. Check $(Join-Path $DataDir 'logs')\PunchClockService.err.log. To undo, run restore again and pick $saved"
        }
    } else {
        Write-Warn 'The PunchClock service is not installed; the database file was replaced only.'
    }
    Write-Host ''
    Write-Host '  Restore finished.' -ForegroundColor Green
    if ($saved) { Write-Host "  The database from before the restore is kept in $saved" }
} catch {
    Write-Fail $_.Exception.Message
    if ($log) { Write-Host "Full log: $log" }
    $exitCode = 1
} finally {
    Stop-PCLog
}
exit $exitCode
