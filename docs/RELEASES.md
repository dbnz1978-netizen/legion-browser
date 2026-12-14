# LEGION releases

## Automated build
The workflow `.github/workflows/release-windows.yml` runs on version tags matching `v*` and can also be started manually. It builds on a Windows runner, installs Node.js 24 and dependencies, runs `npm run dist:win`, generates `release/update-manifest.json`, and publishes EXE, ZIP, and manifest assets to a GitHub Release.

## Publishing a version
1. Update `version` in `package.json`.
2. Update `CHANGELOG.md`.
3. Commit and push to `main`.
4. Create and push a matching tag, e.g. `v0.1.1`.
5. Confirm the Actions workflow succeeds.
6. Inspect the assets and manifest before distributing the release.

The tag and package.json version must match. The workflow does not create tags automatically.

## Manifest
The manifest contains product, version, tag, platform, architecture, timestamp, and each asset's filename, byte size, SHA-256, and GitHub Release URL. It is integrity metadata, not a digital signature.

## Private repository
Release assets are private. Do not embed a personal GitHub token in LEGION. The planned update service mediates access using a server-side credential after validating the shared update key.