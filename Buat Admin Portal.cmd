@echo off
setlocal
title Buat Admin Orins IT
where node.exe >nul 2>&1
if errorlevel 1 set "PATH=%ProgramFiles%\nodejs;%PATH%"
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0ops-app\setup-access.ps1"
set "result=%ERRORLEVEL%"
pause
exit /b %result%
