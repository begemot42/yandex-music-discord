@echo off
chcp 65001 >nul
if /i "%~1"=="off" (
    powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0autostart.ps1" -Disable
) else (
    powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0autostart.ps1"
)
if errorlevel 1 pause
