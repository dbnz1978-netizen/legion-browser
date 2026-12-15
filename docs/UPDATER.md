# LEGION updater

## Startup-only behavior
The updater checks only when LEGION starts. It does not poll in the background or install while the browser is open.

1. Read the owner-issued GitHub PAT from encrypted local storage.
2. If no PAT is stored, show the activation window; if activation is cancelled, continue to launch the installed browser without updating.
3. Validate the PAT through GitHub REST API: `GET /user`, verify the login is `dbnz1978-netizen`, then verify access to `dbnz1978-netizen/legion-browser` and its releases.
4. Read the latest stable release and compare semantic versions.
5. Download only the approved Windows x64 ZIP release asset, then verify version, platform, architecture, size, and SHA-256.
6. Before unattended installation is enabled, authenticate the publisher with a signed manifest or verified Authenticode signature. SHA-256 alone is not a publisher signature.
7. Install through a separate helper process with backup and rollback. Never overwrite the user data/profile directory.
8. Verify that the updated app starts; restore the previous version if startup verification fails.

## Fail-safe behavior
An invalid, revoked, expired, or insufficiently scoped PAT never authorizes an update and must prompt for replacement. Temporary network failure, malformed metadata, checksum mismatch, signature failure, or unsupported package leaves the current installation untouched and allows the current browser version to launch.

## PAT handling
All users use one owner-issued Fine-grained PAT. It is treated as a password, stored using Electron `safeStorage` (Windows DPAPI), never hardcoded, never exposed to renderer code, and never written to logs. The app uses a fixed repository identity and HTTPS GitHub API endpoints only.

## Implementation status
Implemented: encrypted local PAT storage, settings entry/removal, GitHub owner/repository/release-access validation, latest stable release discovery, semantic-version comparison, and strict validation of the release manifest against the GitHub ZIP asset metadata. Automated tests cover the manifest schema, platform, release tag, asset size, download URL, SHA-256 format, and version ordering. Pending: dedicated activation window, startup orchestration, update window, streaming download and progress, publisher signature verification, safe installer helper, rollback, and end-to-end Windows tests. The saved PAT does not yet activate update checks.
