# LEGION GitHub API access

## Architecture decision
LEGION uses one owner-issued GitHub Fine-grained Personal Access Token (PAT) for all users. The desktop app calls GitHub REST API directly. No Cloudflare Worker, proxy service, or separate update server is used.

## PAT configuration
- Resource owner: `dbnz1978-netizen`.
- Repository access: only `legion-browser`.
- Permissions: Contents — Read-only; Metadata — Read-only.
- Recommended expiration: one year.
- The token is entered in the LEGION activation window and encrypted with Electron `safeStorage` (Windows DPAPI).

## GitHub REST API sequence
1. `GET https://api.github.com/user` with `Authorization: Bearer <PAT>`; verify the returned login is `dbnz1978-netizen`.
2. `GET https://api.github.com/repos/dbnz1978-netizen/legion-browser`; verify the exact repository identity.
3. `GET https://api.github.com/repos/dbnz1978-netizen/legion-browser/releases/latest`; obtain release metadata and asset IDs.
4. Download the selected Windows x64 ZIP through the GitHub release asset API using its asset ID and `Accept: application/octet-stream`.

## Security requirements
- HTTPS only; fixed owner and repository constants.
- Never accept arbitrary GitHub URLs from renderer input.
- Never send the PAT to renderer code or log it.
- Validate status codes and distinguish invalid/insufficient token permissions from transient network errors.
- Validate version, platform, architecture, asset name, size, and SHA-256.
- SHA-256 detects corruption but does not authenticate the publisher if both manifest and asset can be replaced. Add a signed manifest or verify Authenticode before unattended installation.
- Preserve user profiles and all app data during installation and rollback.

## Implementation status
The encrypted PAT store and settings field exist. The GitHub API client, activation window, release lookup, streaming download, signature verification, installation helper, rollback, and Windows end-to-end tests remain pending. Do not create or enter the production PAT until the activation and validation flow is ready.
