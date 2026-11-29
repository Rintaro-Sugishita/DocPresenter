@echo off
rem Builds, packs and reinstalls both VS Code extensions on this PC in one go,
rem at the same version or not: tools\package-vscode.bat reinstall.
call "%~dp0package-vscode.bat" reinstall
