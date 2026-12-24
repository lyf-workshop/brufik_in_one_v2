@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22 or newer, then run this launcher again.
  pause
  exit /b 1
)
node.exe portable.mjs --open
if errorlevel 1 pause
