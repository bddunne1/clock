@echo off
rem PunchClock: restore the database from a backup.
rem Double-click this file. It asks for administrator permission, then runs restore.ps1.
setlocal
net session >nul 2>&1
if %errorlevel% neq 0 goto elevate
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0restore.ps1" %*
echo.
pause
goto :eof
:elevate
echo Asking for administrator permission...
powershell.exe -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
exit /b
