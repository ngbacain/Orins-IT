@echo off
setlocal
title Tarik Orins IT dari GitHub
where node.exe >nul 2>&1
if errorlevel 1 set "PATH=%ProgramFiles%\nodejs;%PATH%"
node.exe "%~dp0ops-app\github-pull.mjs" --deploy %*
set "pull_result=%ERRORLEVEL%"
if /I "%~1"=="--preview" exit /b %pull_result%
echo.
if "%pull_result%"=="0" (timeout /t 12 /nobreak >nul) else (timeout /t 25 /nobreak >nul)
exit /b %pull_result%
