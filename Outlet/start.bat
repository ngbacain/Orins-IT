@echo off
cd /d "%~dp0"
title Orins Outlet - jangan tutup jendela ini
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
echo.
echo Server berhenti. Jika ada pesan error di atas, kirim ke saya.
pause
