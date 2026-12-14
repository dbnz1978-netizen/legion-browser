# Shared update key

## Decision
LEGION uses one shared key for all users authorized to receive application updates.

## Required behavior
- The key is optional.
- If no key is stored, skip all update checks and network requests.
- If a key exists, validate it on every application startup before requesting release metadata or packages.
- Invalid, revoked, or unavailable validation never permits an update.
- The browser continues to launch if the updater cannot validate the key.

## Storage
Never hardcode the key in source code, JavaScript bundles, the EXE, GitHub Actions artifacts, or update manifests. Never commit a real key. The development branch stores the entered key using Electron safeStorage, which uses Windows DPAPI on Windows. The encrypted file is placed in the Electron userData directory, not the application installation folder. Do not write the raw key to ordinary configuration files or logs.

## Rotation and revocation
Rotation affects all users. The operator revokes the old key and issues a replacement. Users enter the replacement in LEGION settings. Per-user revocation is not possible with this model.

## Service requirements
The validation service must use HTTPS, keep the expected key and GitHub credential in server-side secret storage, rate-limit invalid attempts, return only an authorization decision and short-lived update access, never expose the GitHub credential, and never log the raw key.

The API contract and hosting location require an explicit deployment decision.