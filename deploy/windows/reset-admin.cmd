@echo off
rem PunchClock: set a new password for an admin account (forgotten admin password).
rem Double-click this file. It asks for administrator permission, then runs reset-admin.ps1.
setlocal
net session >nul 2>&1
if %errorlevel% neq 0 goto elevate
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0reset-admin.ps1" %*
echo.
pause
goto :eof
:elevate
echo Asking for administrator permission...
powershell.exe -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
exit /b
