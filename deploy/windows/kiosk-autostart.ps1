<#
.SYNOPSIS
    Makes the PunchClock app open full screen automatically when the kiosk user signs in.

.DESCRIPTION
    Run this while signed in AS THE KIOSK WINDOWS USER (no administrator rights needed).
    It creates a "PunchClock" shortcut in that user's Startup folder and on the desktop (to reopen
    the app after it was closed). Both point at C:\Program Files\PunchClock\app\PunchClock.exe.
    The app waits for the PunchClock service by itself (it may still be starting after a reboot)
    and finds the port in the install settings, so the shortcut needs no options.
    Old "PunchClock Kiosk" (Edge kiosk mode) shortcuts are removed.
    -DisableSleep also turns off sleep, screen-off and the screensaver.
    -AllUsers puts the shortcuts in the Startup/desktop folders for ALL users (needs administrator).
    -Port <n> adds --port=<n> to the shortcut (only needed for unusual setups).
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

    # Old Edge kiosk shortcuts (replaced by the app) and the Edge kiosk profile folder.
    $removedOld = 0
    foreach ($d in @($startupDir, $desktopDir)) {
        $old = Join-Path $d $LegacyShortcutName
        if (Test-Path -LiteralPath $old) {
            try { Remove-Item -LiteralPath $old -Force; $removedOld++ } catch { Write-Warn "Could not remove $old" }
        }
    }
    if ($removedOld -gt 0) { Write-Ok "Removed $removedOld old Edge kiosk shortcut(s)" }
    if (-not $AllUsers -and $env:LOCALAPPDATA) {
        $edgeProfile = Join-Path $env:LOCALAPPDATA 'PunchClock\EdgeKiosk'
        if (Test-Path -LiteralPath $edgeProfile) {
            try { Remove-Item -LiteralPath $edgeProfile -Recurse -Force } catch { }
        }
    }

    $startupLink = Join-Path $startupDir $ShortcutName
    $desktopLink = Join-Path $desktopDir $ShortcutName

    if ($Remove) {
        foreach ($l in @($startupLink, $desktopLink)) { if (Test-Path -LiteralPath $l) { Remove-Item -LiteralPath $l -Force } }
        Write-Ok "PunchClock shortcuts removed for $who. The app will no longer open at sign-in."
        exit 0
    }

    $appExe = Join-Path (Join-Path $InstallDir $AppDirName) $AppExeName
    if (-not (Test-Path -LiteralPath $appExe -PathType Leaf)) {
        throw "The PunchClock app is not installed ($appExe not found). Run install.cmd (or update.cmd from the new release folder) first, as administrator."
    }
    $appArgs = ''
    if ($Port -gt 0) { $appArgs = "--port=$Port" }

    Write-Step "Creating the PunchClock shortcuts for $who"
    if (-not $AllUsers -and (Test-IsAdmin)) {
        Write-Warn "This window runs as administrator. The shortcut goes to the Startup folder of '$($env:USERNAME)'. If the kiosk uses a different Windows account, sign in as that account and run kiosk-autostart.cmd there."
    }
    foreach ($l in @($startupLink, $desktopLink)) {
        New-PCShortcut $l $appExe $appArgs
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
    Write-Host '  Done. PunchClock opens full screen the next time this user signs in.' -ForegroundColor Green
    Write-Host '  To test now, double-click "PunchClock" on the desktop. Close it with Ctrl+Shift+Q.'
} catch {
    Write-Fail $_.Exception.Message
    $exitCode = 1
}
exit $exitCode
