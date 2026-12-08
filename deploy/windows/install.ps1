<#
.SYNOPSIS
    Installs (or repairs) PunchClock on this Windows PC: the server as a Windows service and the
    PunchClock desktop app.

.DESCRIPTION
    Run from the extracted release folder (PunchClockServer.exe and the "app" folder next to the
    "deploy" folder). No Node.js and no web browser are needed.
    1. Checks PunchClockServer.exe and the app folder (SHA256SUMS.txt, "--version" test runs).
    2. Closes the PunchClock app if it is open, stops a running PunchClock service (and saves the
       database if there is one).
    3. Copies PunchClockServer.exe, the app folder and the maintenance scripts to
       C:\Program Files\PunchClock.
    4. Creates the data folder C:\ProgramData\PunchClock (Administrators/SYSTEM only).
    5. Registers the "PunchClock" Windows service (WinSW, service\PunchClockService.exe):
       starts with Windows, restarts on failure.
    6. Opens TCP port 8080 in the firewall for Private networks (manager pages from office PCs),
       starts the service, checks http://127.0.0.1:8080/api/health and adds the "PunchClock"
       Start menu shortcut for all users.
    Safe to run again: it updates files and re-registers the service, and never deletes data.
    Over an older install (Node.js-based, or PunchClock.exe as the server) it also removes the old
    program files once the new version runs (update.cmd is the better way to upgrade: it can roll back).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install.ps1 -Port 8081 -FirewallProfile Private,Domain
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install.ps1 -ExePath D:\PunchClockServer.exe -AppDir D:\app
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
    [string]$DataDir = (Join-Path $env:ProgramData 'PunchClock'),
    [ValidateRange(1, 65535)][int]$Port = 8080,
    [ValidateSet('Private', 'Domain', 'Public')][string[]]$FirewallProfile = @('Private'),
    [switch]$NoFirewall,
    [string]$ExePath,
    [string]$AppDir
)

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin

$log = Start-PCLog -DataDir $DataDir -Name 'install'
$exitCode = 0
try {
    Write-Host ''
    Write-Host '===============================================' -ForegroundColor Cyan
    Write-Host '  PunchClock installer' -ForegroundColor Cyan
    Write-Host '===============================================' -ForegroundColor Cyan
    Write-Info "Program folder: $InstallDir"
    Write-Info "Data folder:    $DataDir"
    Write-Info "Port:           $Port"

    Write-Step 'Step 1 of 6: Checking the program files'
    $sourceExe = Find-SourceExe $PSScriptRoot $ExePath
    $sourceApp = Find-SourceAppDir $PSScriptRoot $AppDir $sourceExe
    Write-Info "Server: $sourceExe"
    Write-Info "App:    $sourceApp"
    $hash = Assert-ExeChecksum $sourceExe
    $appSums = @(Assert-AppChecksums $sourceApp)
    $version = Get-PCExeVersion $sourceExe $DataDir
    Write-Ok "$ServerExeName version $version runs on this PC"
    $appExeSource = Join-Path $sourceApp $AppExeName
    $appRuns = $true
    try {
        $appVersion = Get-PCAppVersion $appExeSource
        Write-Ok "PunchClock app version $appVersion runs on this PC"
        if ($appVersion -ne $version) { Write-Warn "The app ($appVersion) and the server ($version) have different versions. Use the files of ONE release folder." }
    } catch {
        $appRuns = $false
        Write-Warn "The PunchClock app did not start: $($_.Exception.Message)"
        Write-Warn 'The server is installed anyway. See README, Troubleshooting ("Smart App Control").'
    }

    Write-Step 'Step 2 of 6: Stopping PunchClock if it is running'
    $closedFor = @(Stop-PCApp $InstallDir)
    if (Get-PCService) {
        Stop-PCService $DataDir
        [void](Backup-Database $DataDir 'before-install')
    } else {
        Write-Ok 'No existing service (fresh install)'
    }
    Assert-PortFree $Port

    Write-Step 'Step 3 of 6: Copying program files'
    Copy-ProgramFiles $sourceExe $sourceApp $PSScriptRoot $InstallDir $hash $appSums
    Write-Ok "$ServerExeName, the app and the scripts are in $InstallDir"

    Write-Step 'Step 4 of 6: Preparing the data folder'
    Initialize-DataDir $DataDir
    Write-Ok "$DataDir is ready (only Administrators and the service can read it)"

    Write-Step 'Step 5 of 6: Registering the Windows service'
    Remove-PCService $InstallDir
    Get-WinSW -Destination (Join-Path $InstallDir $WrapperRelPath) -ScriptDir $PSScriptRoot
    Write-ServiceConfig -ScriptDir $PSScriptRoot -InstallDir $InstallDir -DataDir $DataDir -Port $Port
    Save-InstallSettings $InstallDir $DataDir $Port $FirewallProfile (-not $NoFirewall)
    Register-PCService $InstallDir
    Write-Ok "Service '$ServiceName' registered (starts automatically with Windows)"

    Write-Step 'Step 6 of 6: Firewall, start and shortcuts'
    if ($NoFirewall) {
        Remove-PCFirewallRule
        Write-Info 'Skipped firewall rule (-NoFirewall): the manager pages work only on this PC.'
    } else {
        Set-PCFirewallRule -Port $Port -Profiles $FirewallProfile
    }
    $healthy = Start-PCService -Port $Port -TimeoutSec 60
    if (-not $healthy) {
        throw "PunchClock was installed but is not answering. Look at the newest files in $(Join-Path $DataDir 'logs') (PunchClockService.err.log) and see README, Troubleshooting."
    }
    Set-PCStartMenuShortcut $InstallDir
    [void](Update-KioskShortcuts $InstallDir)
    Update-PCUninstallEntry $version

    if (Test-LegacyInstall $InstallDir) {
        Write-Step 'Removing the files of the older version'
        Remove-LegacyAppFiles $InstallDir
        Write-Ok 'Old program files removed. PunchClock no longer needs Node.js or Edge kiosk mode.'
    }

    Write-Host ''
    Write-Host '===============================================' -ForegroundColor Green
    Write-Host '  PunchClock is installed and running.' -ForegroundColor Green
    Write-Host '===============================================' -ForegroundColor Green
    Write-Host '  PunchClock app (this PC):  Start menu > PunchClock'
    Write-Host "  Manager pages (other PCs): http://$($env:COMPUTERNAME):$Port/admin/"
    if (-not $appRuns) { Write-Host '  NOTE: the PunchClock app did not start in the test above (see README, Troubleshooting).' -ForegroundColor Yellow }
    if ($closedFor.Count -gt 0) { Write-Host ("  The PunchClock app was closed for: {0}. Open it again from the Start menu." -f ($closedFor -join ', ')) -ForegroundColor Yellow }
    Write-Host ''
    Write-Host '  Next steps (see README):'
    Write-Host '   1. Open Start menu > PunchClock, press Ctrl+Shift+M and create the first manager (admin)'
    Write-Host '      account. Close the app with Ctrl+Shift+Q.'
    Write-Host '   2. Sign in as the kiosk Windows user and double-click'
    Write-Host "      $(Join-Path $InstallDir 'deploy\windows\kiosk-autostart.cmd')"
} catch {
    Write-Fail $_.Exception.Message
    if ($log) { Write-Host "Full log: $log" }
    $exitCode = 1
} finally {
    Stop-PCLog
}
exit $exitCode
