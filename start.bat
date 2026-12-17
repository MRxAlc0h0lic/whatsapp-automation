@echo off
setlocal
cd /d "%~dp0"
title WhatsApp Automation

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Download the LTS version from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing dependencies for the first time. This can take a few minutes...
  call npm install
  if errorlevel 1 (
    echo.
    echo npm install failed. See README.md - Troubleshooting.
    pause
    exit /b 1
  )
)

echo Starting WhatsApp Automation... the browser will open automatically.
start "" /b cmd /c "timeout /t 4 /nobreak >nul & start "" http://localhost:3001"
node src/server.js
pause
