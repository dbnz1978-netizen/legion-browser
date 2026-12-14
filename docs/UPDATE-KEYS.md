# GitHub Personal Access Token

## Decision
LEGION uses one shared GitHub Fine-grained Personal Access Token (PAT) for all users authorized to receive application updates.

## Required behavior
- The PAT is required before private release metadata can be accessed.
- If no PAT is stored, skip all update checks and network requests.
- If a PAT exists, validate it on every application startup before requesting release metadata or packages.
- Invalid, revoked, or unavailable validation never permits an update.
- The browser continues to launch if the updater cannot validate the PAT.

## Storage
Never hardcode the PAT in source code, JavaScript bundles, the EXE, GitHub Actions artifacts, or update manifests. Never commit a real PAT. The development branch stores the entered PAT using Electron safeStorage, which uses Windows DPAPI on Windows. The encrypted file is placed in the Electron userData directory, not the application installation folder. Do not write the raw PAT to ordinary configuration files or logs.

## Rotation and revocation
Rotation affects all users. The operator revokes the old PAT and issues a replacement. Users enter the replacement in LEGION settings. Per-user revocation is not possible with this model.

## Fine-grained PAT configuration\n- Resource owner: `dbnz1978-netizen`.\n- Repository access: only `legion-browser`.\n- Repository permissions: Contents — Read-only; Metadata — Read-only.\n- Recommended expiry: one year; rotate before expiration.\n- Validate the PAT with `GET /user`, confirm the login is `dbnz1978-netizen`, then verify access to `GET /repos/dbnz1978-netizen/legion-browser` and its releases.\n\n## Security requirements
The GitHub REST API must use HTTPS, keep the expected PAT and GitHub credential in server-side secret storage, rate-limit invalid attempts, return only an authorization decision and short-lived update access, never expose the GitHub credential, and never log the raw PAT.

No external validation service is used. The desktop app calls GitHub REST API directly.