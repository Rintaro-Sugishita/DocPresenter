@echo off
rem Tags the extensions' version on origin/main as ext-v<version> and pushes it
rem (tools\tag-release.mjs): .github/workflows/vscode.yml then publishes both
rem extensions to the Marketplace. Asks before pushing.
rem
rem   tools\tag-release.cmd            show, ask, tag and push
rem   tools\tag-release.cmd --dry-run  show only
rem
rem Raise the version first with tools\bump-version.cmd and merge it into main.
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] node was not found. Install Node.js first.
  set "RC=1"
  goto :end
)
node "%~dp0tag-release.mjs" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo. & echo [FAILED] exit %RC%
:end
pause
exit /b %RC%
