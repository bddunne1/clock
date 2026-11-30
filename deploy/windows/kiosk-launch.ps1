<#
.SYNOPSIS
    Opens the PunchClock kiosk page in Microsoft Edge kiosk mode (full screen).

.DESCRIPTION
    Started at sign-in by the "PunchClock Kiosk" shortcut that kiosk-autostart.ps1 creates.
    Waits until the PunchClock service answers (it may still be starting after a reboot),
    then runs:
      msedge --kiosk http://localhost:<port>/ --edge-kiosk-type=fullscreen --no-first-run
             --autoplay-policy=no-user-gesture-required  (punch chime plays without a click)
    A separate Edge profile folder is used so kiosk mode works even when Edge is already
    running in the background. No administrator rights needed.
    To leave kiosk mode: Alt+F4 (or Ctrl+Alt+Del > Sign out).
#>
[CmdletBinding()]
param(
    [ValidateRange(1, 65535)][int]$Port = 8080,
    [int]$WaitSeconds = 180
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# 1. Wait for the server (GET /api/health) so Edge does not show "can't reach this page".
$deadline = (Get-Date).AddSeconds($WaitSeconds)
while ((Get-Date) -lt $deadline) {
    try {
        $r = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 5 -UseBasicParsing
        if ($r -and $r.ok) { break }
    } catch { }
    Start-Sleep -Seconds 3
}

# 2. Find Edge.
$edge = $null
foreach ($key in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe',
                   'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe')) {
    try {
        $v = (Get-ItemProperty -LiteralPath $key -ErrorAction Stop).'(default)'
        if ($v -and (Test-Path -LiteralPath $v)) { $edge = $v; break }
    } catch { }
}
if (-not $edge) {
    $candidates = @()
    if (${env:ProgramFiles(x86)}) { $candidates += Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe' }
    $candidates += Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'
    foreach ($c in $candidates) { if (Test-Path -LiteralPath $c) { $edge = $c; break } }
}
if (-not $edge) { $edge = 'msedge.exe' }   # last resort: let Windows find it

# 3. Launch Edge in kiosk mode.
$profileDir = Join-Path $env:LOCALAPPDATA 'PunchClock\EdgeKiosk'
New-Item -ItemType Directory -Force -Path $profileDir | Out-Null
$edgeArgs = @(
    '--kiosk', "http://localhost:$Port/",
    '--edge-kiosk-type=fullscreen',
    '--no-first-run',
    "--user-data-dir=`"$profileDir`"",
    '--autoplay-policy=no-user-gesture-required'   # lets the confirmation sound play
)
Start-Process -FilePath $edge -ArgumentList $edgeArgs
