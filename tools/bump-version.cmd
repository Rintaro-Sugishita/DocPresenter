@echo off
rem Raises the version of the two VS Code extensions (tools\bump-version.mjs).
rem Every version sent to the Marketplace must be new and higher than the last,
rem and the minor number tells release (even) from pre-release (odd).
rem
rem   tools\bump-version.cmd            asks: release or pre-release
rem   tools\bump-version.cmd release    0.2.7 -> 0.2.8, 0.3.1 -> 0.4.0
rem   tools\bump-version.cmd pre        0.2.7 -> 0.3.0, 0.3.0 -> 0.3.1
rem   tools\bump-version.cmd major      0.2.7 -> 1.0.0
rem   tools\bump-version.cmd X.Y.Z      exactly that
rem
rem Edits package.json of app-vscode and app-vscode-diagram and package-lock.json
rem only: no commit, no tag.
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] node was not found. Install Node.js first.
  set "RC=1"
  goto :end
)
node "%~dp0bump-version.mjs" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo. & echo [FAILED] exit %RC%
:end
pause
exit /b %RC%
