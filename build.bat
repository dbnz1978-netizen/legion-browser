@echo off
setlocal
cd /d "%~dp0"

echo.
echo ==========================================
echo  LEGION - Windows x64 build
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 goto no_node

node -e "const major=Number(process.versions.node.split('.')[0]); if (major < 24) process.exit(1)"
if errorlevel 1 goto old_node

if not exist "node_modules\electron\dist\electron.exe" (
  echo Dependencies are missing. Running setup...
  call setup.bat
  if errorlevel 1 exit /b 1
)

echo Starting validation, tests and packaging...
call npm run dist:win
if errorlevel 1 goto build_failed

echo.
echo ==========================================
echo  BUILD COMPLETED
echo ==========================================
echo.
echo Installer and ZIP package are in:
echo %CD%\release
echo.
explorer "%CD%\release"
pause
exit /b 0

:no_node
echo ERROR: Install Node.js LTS 24 or newer from https://nodejs.org/
echo.
pause
exit /b 1

:old_node
echo ERROR: Node.js 24 or newer is required.
echo Install it from https://nodejs.org/
echo.
pause
exit /b 1

:build_failed
echo.
echo BUILD FAILED. Read the error message above.
echo Fix the problem and run build.bat again.
echo.
pause
exit /b 1
