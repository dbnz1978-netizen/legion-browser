# LEGION testing plan

## Build pipeline
- Main-process TypeScript type check.
- Renderer TypeScript type check.
- Automated unit tests.
- Windows x64 NSIS and ZIP packaging.
- Manifest generation and SHA-256 verification.

## Updater scenarios

| Scenario | Expected result |
|---|---|
| No key stored | No update-service request; launch current app |
| Valid key, no newer version | Launch current app |
| Valid key, newer compatible version | Verify and install at startup |
| Invalid or revoked key | No release lookup or installation |
| Update service unavailable | Keep current version and launch |
| Private release access denied | Keep current version and launch |
| Wrong product/platform/architecture | Reject package |
| Wrong size or SHA-256 | Reject package |
| Invalid publisher signature | Reject package |
| Interrupted download | Discard partial download; launch current app |
| Installer fails | Restore backup and launch old version |
| Updated app fails startup check | Roll back |
| Existing profiles and cookies | Must remain intact |

Do not enable unattended installation until integrity/signature checks, backup, rollback, and data-preservation tests pass on Windows.