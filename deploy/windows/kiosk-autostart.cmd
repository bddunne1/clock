@echo off
rem PunchClock: open the PunchClock app automatically when THIS Windows user signs in.
rem Double-click while signed in as the kiosk user. No administrator rights needed.
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0kiosk-autostart.ps1" -DisableSleep %*
echo.
pause
