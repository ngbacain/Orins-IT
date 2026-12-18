@echo off
setlocal
title Tarik Orins IT dari GitHub
where node.exe >nul 2>&1
if errorlevel 1 set "PATH=%ProgramFiles%\nodejs;%PATH%"
node.exe "%~dp0ops-app\github-pull.mjs" --deploy %*
set "pull_result=%ERRORLEVEL%"
if /I "%~1"=="--preview" exit /b %pull_result%
echo.
if "%pull_result%"=="0" (
  echo Selesai. Windows Task Scheduler menjalankan Orins IT di latar belakang.
  echo Buka alamat portal yang tampil di atas untuk melihat hasilnya.
) else (
  echo Periksa pesan di atas untuk mengetahui bagian yang belum berhasil.
)
pause
exit /b %pull_result%
