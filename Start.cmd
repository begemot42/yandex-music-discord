@echo off
chcp 65001 >nul
where node.exe >nul 2>nul
if errorlevel 1 (
    echo Node.js is required. Install it from https://nodejs.org/
    pause
    exit /b 1
)
node "%~dp0presence.mjs" %*
if errorlevel 1 pause
