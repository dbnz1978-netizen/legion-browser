# GitHub Personal Access Token

## Decision
LEGION uses one owner-issued GitHub Fine-grained Personal Access Token (PAT) for all users who receive private application updates. The PAT is entered into LEGION by the owner or operator; it must never be sent in chat or committed to the repository.

## Fine-grained PAT configuration
- Resource owner: `dbnz1978-netizen`.
- Repository access: only `legion-browser`.
- Repository permissions: Contents — Read-only; Metadata — Read-only.
- Recommended expiry: one year; rotate before expiration.
- The app validates the PAT with `GET /user`, confirms the login is `dbnz1978-netizen`, then checks `GET /repos/dbnz1978-netizen/legion-browser` and private releases.

## Storage and handling
- Never hardcode the PAT in source code, JavaScript bundles, the EXE, GitHub Actions artifacts, or update manifests.
- Store it with Electron `safeStorage` (Windows DPAPI) under the app's `userData/updater` directory.
- Never expose the PAT to renderer code or include it in logs, error messages, URLs, or telemetry.
- Use HTTPS and a fixed repository owner/name; never accept arbitrary GitHub URLs from the UI.

## Rotation and revocation
The operator creates a replacement PAT with the same restricted permissions, distributes it through the LEGION activation/settings interface, then revokes the old PAT. Revocation affects every installation using the shared PAT.

## Current implementation status
The encrypted local store and settings entry are in place. GitHub validation, startup orchestration, release lookup, and download are not yet connected. Do not enter a production PAT until the activation flow is completed and tested.
