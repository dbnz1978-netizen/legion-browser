@echo off
setlocal
cd /d "%~dp0"

echo.
echo ==========================================
echo  LEGION - initial project setup
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 goto no_node

node -e "const major=Number(process.versions.node.split('.')[0]); if (major < 24) process.exit(1)"
if errorlevel 1 goto old_node

echo Node.js:
node --version
echo npm:
call npm --version
echo.
echo Installing project dependencies...
call npm install --no-audit --no-fund
if errorlevel 1 goto install_failed

echo.
echo Setup completed successfully.
echo You can now run dev.bat or build.bat.
echo.
pause
exit /b 0

:no_node
echo ERROR: Node.js was not found.
echo Install Node.js LTS version 24 or newer from https://nodejs.org/
echo Then reopen this window and run setup.bat again.
echo.
pause
exit /b 1

:old_node
echo ERROR: Node.js 24 or newer is required.
echo Install Node.js LTS from https://nodejs.org/
echo.
pause
exit /b 1

:install_failed
echo.
echo ERROR: npm could not install dependencies.
echo Check your internet connection and try setup.bat again.
echo.
pause
exit /b 1
