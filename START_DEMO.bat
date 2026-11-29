@echo off
setlocal
cd /d "%~dp0"
if exist "campuskart-bd-simple\server.js" cd "campuskart-bd-simple"
if not exist "server.js" (
  echo Open the extracted campuskart-bd-simple folder and run this launcher there.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24 LTS from https://nodejs.org and reopen this file.
  pause
  exit /b 1
)
node scripts\start.mjs
pause
