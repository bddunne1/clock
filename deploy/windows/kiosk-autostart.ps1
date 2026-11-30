<#
.SYNOPSIS
    Makes the PunchClock kiosk page open full screen automatically when the kiosk user signs in.

.DESCRIPTION
    Run this while signed in AS THE KIOSK WINDOWS USER (no administrator rights needed).
    It creates a "PunchClock Kiosk" shortcut in that user's Startup folder and on the desktop
    (to reopen the kiosk if it was closed). The shortcut runs kiosk-launch.ps1, which waits for
    the PunchClock service and then starts:
      msedge --kiosk http://localhost:8080/ --edge-kiosk-type=fullscreen --no-first-run
               --autoplay-policy=no-user-gesture-required  (Edge flags live in kiosk-launch.ps1)
    -DisableSleep also turns off sleep, screen-off and the screensaver.
    -AllUsers puts the shortcut in the Startup folder for ALL users (needs administrator).
    -Remove deletes the shortcuts again. Safe to run more than once.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File kiosk-autostart.ps1 -DisableSleep
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File kiosk-autostart.ps1 -Remove
#>
[CmdletBinding()]
param(
    [ValidateRange(0, 65535)][int]$Port = 0,
    [string]$InstallDir = (Join-Path $env:ProgramFiles 'PunchClock'),
    [switch]$DisableSleep,
    [switch]$AllUsers,
    [switch]$Remove
)

. (Join-Path $PSScriptRoot 'common.ps1')
if ($AllUsers) { Assert-Admin }

$exitCode = 0
try {
    if ($AllUsers) {
        $startupDir = [Environment]::GetFolderPath('CommonStartup')
        $desktopDir = [Environment]::GetFolderPath('CommonDesktopDirectory')
        $who = 'all users'
    } else {
        $startupDir = [Environment]::GetFolderPath('Startup')
        $desktopDir = [Environment]::GetFolderPath('Desktop')
        $who = "user '$($env:USERNAME)'"
    }
    $startupLink = Join-Path $startupDir $ShortcutName
    $desktopLink = Join-Path $desktopDir $ShortcutName

    if ($Remove) {
        foreach ($l in @($startupLink, $desktopLink)) { if (Test-Path -LiteralPath $l) { Remove-Item -LiteralPath $l -Force } }
        Write-Ok "Kiosk shortcuts removed for $who. The kiosk will no longer open at sign-in."
        exit 0
    }

    if ($Port -eq 0) {
        $settings = $null
        try { $settings = Read-InstallSettings $InstallDir } catch { }
        if ($settings) { $Port = [int]$settings.Port } else { $Port = $DefaultPort }
    }

    $launcher = Join-Path $InstallDir 'deploy\windows\kiosk-launch.ps1'
    if (-not (Test-Path -LiteralPath $launcher)) {
        throw "PunchClock does not seem to be installed ($launcher not found). Run install.cmd first (as administrator)."
    }

    Write-Step "Creating the kiosk shortcut for $who"
    if (-not $AllUsers -and (Test-IsAdmin)) {
        Write-Warn "This window runs as administrator. The shortcut goes to the Startup folder of '$($env:USERNAME)'. If the kiosk uses a different Windows account, sign in as that account and run kiosk-autostart.cmd there."
    }
    $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $pf86 = ${env:ProgramFiles(x86)}
    if (-not $pf86) { $pf86 = $env:ProgramFiles }
    $edgeIcon = Join-Path $pf86 'Microsoft\Edge\Application\msedge.exe'
    $shell = New-Object -ComObject WScript.Shell
    foreach ($l in @($startupLink, $desktopLink)) {
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $l) | Out-Null
        $sc = $shell.CreateShortcut($l)
        $sc.TargetPath = $psExe
        $sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launcher`" -Port $Port"
        $sc.WorkingDirectory = Split-Path -Parent $launcher
        $sc.WindowStyle = 7   # minimized: no console window flashing up
        $sc.Description = 'Opens the PunchClock time clock full screen (Edge kiosk mode)'
        if (Test-Path -LiteralPath $edgeIcon) { $sc.IconLocation = "$edgeIcon,0" }
        $sc.Save()
        Write-Ok "Shortcut: $l"
    }

    if ($DisableSleep) {
        Write-Step 'Turning off sleep, screen-off and screensaver'
        $failed = $false
        foreach ($setting in @('standby-timeout-ac', 'monitor-timeout-ac', 'hibernate-timeout-ac')) {
            & powercfg.exe /change $setting 0 | Out-Null
            if ($LASTEXITCODE -ne 0) { $failed = $true }
        }
        if ($failed) { Write-Warn 'Some power settings could not be changed (try again as administrator, or set Settings > System > Power to "Never").' }
        else { Write-Ok 'PC will not sleep or turn the screen off while plugged in' }
        try {
            Set-ItemProperty -Path 'HKCU:\Control Panel\Desktop' -Name 'ScreenSaveActive' -Value '0'
            Set-ItemProperty -Path 'HKCU:\Control Panel\Desktop' -Name 'ScreenSaverIsSecure' -Value '0'
            Write-Ok "Screensaver turned off for $($env:USERNAME)"
        } catch {
            Write-Warn "Could not turn off the screensaver: $($_.Exception.Message)"
        }
    }

    Write-Host ''
    Write-Host '  Done. The kiosk opens automatically the next time this user signs in.' -ForegroundColor Green
    Write-Host '  To test now, double-click "PunchClock Kiosk" on the desktop. Close it with Alt+F4.'
} catch {
    Write-Fail $_.Exception.Message
    $exitCode = 1
}
exit $exitCode
