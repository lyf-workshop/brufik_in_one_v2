@echo off
setlocal
node "%~dp0scripts\cloud.mjs" --open
if errorlevel 1 (
    echo.
    pause
    exit /b 1
)
