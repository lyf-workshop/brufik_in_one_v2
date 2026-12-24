@echo off
setlocal
cd /d "%~dp0"
if not exist "dist\index.html" (
    if not exist "node_modules\vite\package.json" (
        call npm.cmd ci
        if errorlevel 1 goto failed
    )
    call npm.cmd run build
    if errorlevel 1 goto failed
)
node scripts\cloud.mjs --voice --open
if errorlevel 1 goto failed
exit /b 0
:failed
pause
exit /b 1
