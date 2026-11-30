<#
.SYNOPSIS
    Installs (or repairs) PunchClock on this Windows PC as a Windows service.

.DESCRIPTION
    1. Checks Node.js (22.13+ / 24 LTS); installs the LTS with winget if missing or too old.
    2. Copies the app to C:\Program Files\PunchClock and runs "npm ci --omit=dev".
    3. Creates the data folder C:\ProgramData\PunchClock (Administrators/SYSTEM only).
    4. Registers the "PunchClock" Windows service (WinSW): starts with Windows, restarts on failure.
    5. Opens TCP port 8080 in the firewall for Private networks (admin pages from office PCs).
    6. Starts the service and checks http://127.0.0.1:8080/api/health.
    Safe to run again: it updates files and re-registers the service, and never deletes data.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install.ps1 -Port 8081 -FirewallProfile Private,Domain
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
    [string]$DataDir = (Join-Path $env:ProgramData 'PunchClock'),
    [ValidateRange(1, 65535)][int]$Port = 8080,
    [ValidateSet('Private', 'Domain', 'Public')][string[]]$FirewallProfile = @('Private'),
    [switch]$NoFirewall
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

    $sourceRoot = Get-AppSourceRoot $PSScriptRoot
    $inPlace = Test-SamePath $sourceRoot $InstallDir

    Write-Step 'Step 1 of 7: Checking Node.js'
    $nodeExe = Install-NodeIfNeeded

    Write-Step 'Step 2 of 7: Stopping any running PunchClock service'
    if (Get-PCService) { Stop-PCService $DataDir } else { Write-Ok 'No existing service (fresh install)' }
    Assert-PortFree $Port

    Write-Step 'Step 3 of 7: Copying program files'
    if ($inPlace) {
        Write-Ok 'Running from the installed copy; files are already in place'
    } else {
        Copy-AppFiles $sourceRoot $InstallDir
        Write-Ok "Files copied to $InstallDir"
    }

    Write-Step 'Step 4 of 7: Installing app dependencies (npm ci)'
    Install-AppDependencies $InstallDir $nodeExe
    Write-Ok 'Dependencies installed'

    Write-Step 'Step 5 of 7: Preparing the data folder'
    Initialize-DataDir $DataDir
    Write-Ok "$DataDir is ready (only Administrators and the service can read it)"

    Write-Step 'Step 6 of 7: Registering the Windows service'
    $svcExe = Join-Path $InstallDir 'service\PunchClock.exe'
    Remove-PCService $InstallDir
    Get-WinSW -Destination $svcExe -ScriptDir $PSScriptRoot
    Write-ServiceConfig -ScriptDir $PSScriptRoot -InstallDir $InstallDir -DataDir $DataDir -Port $Port -NodeExe $nodeExe
    Save-InstallSettings $InstallDir $DataDir $Port $FirewallProfile (-not $NoFirewall)
    & $svcExe install
    if ($LASTEXITCODE -ne 0 -or -not (Get-PCService)) { throw "Registering the service failed (WinSW exit code $LASTEXITCODE)." }
    # Extra safety net: let Windows itself restart the wrapper if it ever crashes.
    & sc.exe failure $ServiceName reset= 3600 actions= restart/5000/restart/15000/restart/60000 | Out-Null
    & sc.exe failureflag $ServiceName 1 | Out-Null
    Write-Ok "Service '$ServiceName' registered (starts automatically with Windows)"

    Write-Step 'Step 7 of 7: Firewall and start'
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
