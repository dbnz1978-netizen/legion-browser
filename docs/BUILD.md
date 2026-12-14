# Build LEGION

## Local Windows build
Requirements: Windows 10/11 x64 and Node.js 24 or newer.

1. Run `setup.bat` once to install dependencies.
2. Run `build.bat`.
3. Find the Windows NSIS installer and ZIP package in `release\\`.

The script runs type checks, compilation, tests, and Electron Builder packaging.

## GitHub build
Tagged releases are built by `.github/workflows/release-windows.yml` on a Windows Actions runner. It uses Node.js 24 and publishes the EXE, ZIP, and update manifest to GitHub Releases.

A configured build is not proof of success. Confirm the first Actions run and test the installer on a clean Windows machine before distribution.