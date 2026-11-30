@echo off
rem PunchClock: update to the version in this folder.
rem Double-click this file. It asks for administrator permission, then runs update.ps1.
setlocal
net session >nul 2>&1
if %errorlevel% neq 0 goto elevate
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1" %*
echo.
pause
goto :eof
:elevate
echo Asking for administrator permission...
powershell.exe -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
exit /b
