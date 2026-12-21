@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0Install-LaptopAgent.ps1"
if errorlevel 1 (
  echo Installation failed. Share the error above with IT.
  pause
  exit /b 1
)
echo Installation complete.
pause
