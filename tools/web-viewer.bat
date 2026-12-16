@echo off
rem Builds the web viewer and opens it on this computer (Windows).
rem Double-click, or run from anywhere. Stop with Ctrl+C.
rem Messages are in English: cmd.exe reads a batch file in the console's code page, not UTF-8.
rem No parenthesised blocks: a ")" inside one, even in an echo, ends the block early.
rem Needs Node.js 22 or later. Options go to tools\serve-web-viewer.mjs, e.g. --port 8080.
setlocal
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 goto no_node

if exist node_modules goto build
echo Installing packages, first time only...
call npm ci
if errorlevel 1 goto failed

:build
echo Building...
call npx tsc --build
if errorlevel 1 goto failed
node tools\build-web-viewer.mjs
if errorlevel 1 goto failed
node tools\serve-web-viewer.mjs --open %*
goto end

:no_node
echo Node.js was not found. Install it from https://nodejs.org/
goto end

:failed
echo Something went wrong. See the messages above.

:end
pause
