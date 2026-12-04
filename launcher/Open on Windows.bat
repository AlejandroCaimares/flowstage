@echo off
rem Double-click to open this prototype in your browser. Keep the window open while you look; close it to stop.
cd /d "%~dp0files"
echo.
echo   {{NAME}}
where node >nul 2>nul
if %errorlevel%==0 (
  node "__fs\serve.mjs" . {{PORT}}
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "__fs\serve.ps1" -Root . -Port {{PORT}}
)
pause
