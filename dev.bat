@echo off
setlocal
cd /d "%~dp0"

if not exist "node_modules\electron\dist\electron.exe" (
  echo Project dependencies are missing. Running setup...
  call setup.bat
  if errorlevel 1 exit /b 1
)

echo.
echo Starting Legion in development mode...
call npm start
if errorlevel 1 (
  echo.
  echo ERROR: Development launch failed.
  pause
  exit /b 1
)
