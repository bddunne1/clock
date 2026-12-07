<#
.SYNOPSIS
    Installs (or repairs) PunchClock on this Windows PC as a Windows service.

.DESCRIPTION
    Run from the extracted release folder (PunchClock.exe next to the "deploy" folder).
    No Node.js is needed: PunchClock is one program, PunchClock.exe.
    1. Checks PunchClock.exe (SHA256SUMS.txt, "PunchClock.exe --version").
    2. Stops a running PunchClock service (and saves the database if there is one).
    3. Copies PunchClock.exe and the maintenance scripts to C:\Program Files\PunchClock.
    4. Creates the data folder C:\ProgramData\PunchClock (Administrators/SYSTEM only).
    5. Registers the "PunchClock" Windows service (WinSW): starts with Windows, restarts on failure.
    6. Opens TCP port 8080 in the firewall for Private networks (admin pages from office PCs),
       starts the service and checks http://127.0.0.1:8080/api/health.
    Safe to run again: it updates files and re-registers the service, and never deletes data.
    Over an older Node.js-based install it also removes the old program files once the new
    version runs (update.cmd is the better way to upgrade: it can roll back).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install.ps1 -Port 8081 -FirewallProfile Private,Domain
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install.ps1 -ExePath D:\PunchClock.exe
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
    [string]$DataDir = (Join-Path $env:ProgramData 'PunchClock'),
    [ValidateRange(1, 65535)][int]$Port = 8080,
    [ValidateSet('Private', 'Domain', 'Public')][string[]]$FirewallProfile = @('Private'),
    [switch]$NoFirewall,
    [string]$ExePath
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

    Write-Step 'Step 1 of 6: Checking PunchClock.exe'
    $sourceExe = Find-SourceExe $PSScriptRoot $ExePath
    Write-Info "Using $sourceExe"
    $hash = Assert-ExeChecksum $sourceExe
    $version = Get-PCExeVersion $sourceExe $DataDir
    Write-Ok "PunchClock.exe version $version runs on this PC"

    Write-Step 'Step 2 of 6: Stopping any running PunchClock service'
    if (Get-PCService) {
        Stop-PCService $DataDir
        [void](Backup-Database $DataDir 'before-install')
    } else {
        Write-Ok 'No existing service (fresh install)'
    }
    Assert-PortFree $Port

    Write-Step 'Step 3 of 6: Copying program files'
    Copy-ProgramFiles $sourceExe $PSScriptRoot $InstallDir $hash
    Write-Ok "PunchClock.exe and scripts are in $InstallDir"

    Write-Step 'Step 4 of 6: Preparing the data folder'
    Initialize-DataDir $DataDir
    Write-Ok "$DataDir is ready (only Administrators and the service can read it)"

    Write-Step 'Step 5 of 6: Registering the Windows service'
    $wrapper = Join-Path $InstallDir $WrapperRelPath
    Remove-PCService $InstallDir
    Get-WinSW -Destination $wrapper -ScriptDir $PSScriptRoot
    Write-ServiceConfig -ScriptDir $PSScriptRoot -InstallDir $InstallDir -DataDir $DataDir -Port $Port
    Save-InstallSettings $InstallDir $DataDir $Port $FirewallProfile (-not $NoFirewall)
    & $wrapper install
    if ($LASTEXITCODE -ne 0 -or -not (Get-PCService)) { throw "Registering the service failed (WinSW exit code $LASTEXITCODE)." }
    # Extra safety net: let Windows itself restart the wrapper if it ever crashes.
    & sc.exe failure $ServiceName reset= 3600 actions= restart/5000/restart/15000/restart/60000 | Out-Null
    & sc.exe failureflag $ServiceName 1 | Out-Null
    Write-Ok "Service '$ServiceName' registered (starts automatically with Windows)"

    Write-Step 'Step 6 of 6: Firewall and start'
    if ($NoFirewall) {
        Remove-PCFirewallRule
        Write-Info 'Skipped firewall rule (-NoFirewall): admin pages work only on this PC.'
    } else {
        Set-PCFirewallRule -Port $Port -Profiles $FirewallProfile
    }
    $healthy = Start-PCService -Port $Port -TimeoutSec 60
    if (-not $healthy) {
        throw "PunchClock was installed but is not answering. Look at the newest files in $(Join-Path $DataDir 'logs') (PunchClock.err.log) and see README, Troubleshooting."
    }

    if (Test-LegacyInstall $InstallDir) {
        Write-Step 'Removing the files of the old Node.js-based version'
        Remove-LegacyAppFiles $InstallDir
        Write-Ok 'Old program files removed. PunchClock no longer needs Node.js.'
    }

    Write-Host ''
    Write-Host '===============================================' -ForegroundColor Green
    Write-Host '  PunchClock is installed and running.' -ForegroundColor Green
    Write-Host '===============================================' -ForegroundColor Green
    Write-Host "  Kiosk (this PC):        http://localhost:$Port/"
    Write-Host "  Admin (this PC):        http://localhost:$Port/admin/"
    Write-Host "  Admin (other PCs):      http://$($env:COMPUTERNAME):$Port/admin/"
    Write-Host ''
    Write-Host '  Next steps (see README):'
    Write-Host "   1. On THIS PC open http://localhost:$Port/admin/ and create the first admin account."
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
