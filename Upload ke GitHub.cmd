@echo off
setlocal
title Upload Orins IT ke GitHub
where node.exe >nul 2>&1
if errorlevel 1 set "PATH=%ProgramFiles%\nodejs;%PATH%"
node.exe "%~dp0ops-app\github-upload.mjs" %*
set "upload_result=%ERRORLEVEL%"
if /I "%~1"=="--preview" exit /b %upload_result%
echo.
if "%upload_result%"=="0" (timeout /t 4 /nobreak >nul) else (timeout /t 25 /nobreak >nul)
exit /b %upload_result%
