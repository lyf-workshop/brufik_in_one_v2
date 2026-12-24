@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0scripts\launch.ps1"
if errorlevel 1 (
    echo.
    pause
    exit /b 1
)
