@echo off
rem PunchClock: uninstall (keeps your data).
rem Double-click this file. It asks for administrator permission, then runs uninstall.ps1.
setlocal
net session >nul 2>&1
if %errorlevel% neq 0 goto elevate
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1" %*
echo.
pause
goto :eof
:elevate
echo Asking for administrator permission...
powershell.exe -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
exit /b
