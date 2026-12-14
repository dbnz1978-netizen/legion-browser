# LEGION updater

## Startup-only behavior

The updater checks only when LEGION starts. It does not poll in the background or install while the browser is open.

1. Read the shared update key from secure local storage.
2. If no key is stored, skip all update-network requests and launch normally.
3. If a key exists, validate it with the update service on every startup.
4. Only after successful validation, request release metadata.
5. Compare versions, download the compatible Windows x64 package, and verify product, platform, architecture, version, size, SHA-256, and publisher authenticity.
6. Delegate installation to a separate Windows helper process.
7. Verify the updated application starts. Roll back to the previous version if installation or startup verification fails.

## Fail-safe behavior

Invalid, revoked, or unavailable key validation never authorizes an update. Network failure, malformed metadata, checksum mismatch, signature failure, or unsupported package leaves the current installation untouched and allows normal startup.

## Shared-key policy

All authorized users enter the same shared bearer key. It must not be compiled into the app, committed to Git, included in release metadata, or stored in plain text. On Windows, use Windows-protected credential storage (DPAPI through a narrowly scoped helper). A shared key can be rotated or revoked globally, but not for an individual user.

## Trust model

SHA-256 alone does not authenticate the publisher if an attacker can replace both package and manifest. Before unattended installation is enabled, add Authenticode verification or a cryptographically signed manifest with a public verification key embedded in the app. Never commit the private signing key.

## Private GitHub dependency

The repository is private. LEGION must not contain a GitHub Personal Access Token. A separate HTTPS update service must validate the shared key and proxy private Release access using a server-side credential. Hosting, domain, endpoint contract, TLS, and secret storage remain to be selected.

## Implementation status

Implemented in the current development branch: encrypted shared-key storage through Electron safeStorage (Windows DPAPI-backed) and password-field key entry/removal from the expandable settings panel. The key is stored under Electron userData, outside the application installation directory.

Still pending: remote key validation, release lookup, private-release download proxy, signature verification, startup orchestration, separate installer helper, rollback, and end-to-end Windows tests. Until these are complete, saving a key does not activate update checks or install updates.
