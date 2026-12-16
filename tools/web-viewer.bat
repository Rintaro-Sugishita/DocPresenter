@echo off
rem Builds the web viewer and opens it on this computer (Windows).
rem Double-click, or run from anywhere. Stop with Ctrl+C.
rem Messages are in English: cmd.exe reads a batch file in the console's code page, not UTF-8.
rem Needs Node.js 22 or later. Options go to tools\serve-web-viewer.mjs (e.g. --port 8080).
setlocal
cd /d "%~dp0.."
where node >nul 2>nul || (echo Node.js was not found. Install it from https://nodejs.org/ & pause & exit /b 1)
if not exist node_modules (
  echo Installing packages (first time only)...
  call npm ci || (pause & exit /b 1)
)
echo Building...
call npx tsc --build || (pause & exit /b 1)
node tools\build-web-viewer.mjs || (pause & exit /b 1)
node tools\serve-web-viewer.mjs --open %*
pause
