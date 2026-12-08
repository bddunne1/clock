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
    -ForSignedInUser (needs administrator) makes the shortcuts for the user signed in on this screen
    even when the script runs as another (administrator) account, e.g. from PunchClock Setup when a
    standard user typed an administrator password. -DisableSleep then turns off that user's screensaver.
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
    [switch]$Remove,
    [switch]$ForSignedInUser
)

. (Join-Path $PSScriptRoot 'common.ps1')
if ($AllUsers -or $ForSignedInUser) { Assert-Admin }

# A folder of another user's profile from "User Shell Folders" (unexpanded: %USERPROFILE% must be
# that user's profile folder, not ours). Falls back to <profile>\<Default>.
function Get-UserShellFolder([string]$RegRoot, [string]$ProfileDir, [string]$Name, [string]$Default) {
    $fallback = Join-Path $ProfileDir $Default
    try {
        $key = Get-Item -LiteralPath "$RegRoot\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders" -ErrorAction Stop
        $raw = [string]$key.GetValue($Name, '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if (-not $raw) { return $fallback }
        $p = $raw -ireplace '%USERPROFILE%', $ProfileDir.Replace('$', '$$')
        if ($p -match '%') { return $fallback }
        return $p
    } catch {
        return $fallback
    }
}

# The user signed in on this screen (owner of explorer.exe in this session), even when this script
# runs elevated as another account. Returns Name, IsSelf, Startup, Desktop and RegRoot (their HKCU).
function Get-SignedInUserFolders {
    $sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
    $shells = @(Get-CimInstance -ClassName Win32_Process -Filter "Name = 'explorer.exe' AND SessionId = $sessionId")
    if ($shells.Count -eq 0) { throw 'No Windows user is signed in on this screen (explorer.exe is not running).' }
    $owner = Invoke-CimMethod -InputObject $shells[0] -MethodName GetOwner
    $sid = [string](Invoke-CimMethod -InputObject $shells[0] -MethodName GetOwnerSid).Sid
    if (-not $sid -or -not $owner.User) { throw 'Could not find out which Windows user is signed in on this screen.' }
    $name = [string]$owner.User
    if ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -eq $sid) {
        return @{ Name = $name; IsSelf = $true; RegRoot = 'HKCU:'
                  Startup = [Environment]::GetFolderPath('Startup'); Desktop = [Environment]::GetFolderPath('Desktop') }
    }
    $profileKey = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid"
    $profileDir = [string](Get-ItemProperty -LiteralPath $profileKey -Name ProfileImagePath -ErrorAction Stop).ProfileImagePath
    if (-not $profileDir -or -not (Test-Path -LiteralPath $profileDir)) { throw "The profile folder of '$name' was not found." }
    $regRoot = "Registry::HKEY_USERS\$sid"
    return @{ Name = $name; IsSelf = $false; RegRoot = $regRoot
              Startup = (Get-UserShellFolder $regRoot $profileDir 'Startup' 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup')
              Desktop = (Get-UserShellFolder $regRoot $profileDir 'Desktop' 'Desktop') }
}

$exitCode = 0
try {
    $userReg = 'HKCU:'
    $isSelf = $true
    if ($AllUsers) {
        $startupDir = [Environment]::GetFolderPath('CommonStartup')
        $desktopDir = [Environment]::GetFolderPath('CommonDesktopDirectory')
        $who = 'all users'
    } elseif ($ForSignedInUser) {
        $u = Get-SignedInUserFolders
        $startupDir = $u.Startup
        $desktopDir = $u.Desktop
        $userReg = $u.RegRoot
        $isSelf = $u.IsSelf
        $who = "user '$($u.Name)'"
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
    if (-not $AllUsers -and $isSelf -and $env:LOCALAPPDATA) {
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
    if (-not $AllUsers -and -not $ForSignedInUser -and (Test-IsAdmin)) {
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
            $desk = "$userReg\Control Panel\Desktop"
            Set-ItemProperty -LiteralPath $desk -Name 'ScreenSaveActive' -Value '0'
            Set-ItemProperty -LiteralPath $desk -Name 'ScreenSaverIsSecure' -Value '0'
            Write-Ok "Screensaver turned off for $who"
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
