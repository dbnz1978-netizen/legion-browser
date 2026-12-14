# LEGION update service contract

## Purpose

The GitHub repository is private. The desktop application must not contain a GitHub Personal Access Token. A small HTTPS service validates the one shared update key and brokers access to private GitHub Release assets.

## Proposed API

### POST /v1/updates/check

Request headers:
- `Authorization: Bearer <shared-update-key>`
- `Content-Type: application/json`

Request body:

```json
{
  "product": "LEGION",
  "currentVersion": "0.1.0",
  "platform": "win32",
  "architecture": "x64",
  "channel": "stable"
}
```

The service validates the shared key on every request before reading release metadata. It returns either `updateAvailable: false` or the latest compatible release metadata and a short-lived download authorization token. Invalid keys return an authorization error and never receive release details.

### GET /v1/updates/assets/{assetId}

The client supplies the short-lived download token in an Authorization header. The service streams the requested private GitHub Release asset without revealing the GitHub credential or issuing a permanent public URL.

## Security requirements

- HTTPS only.
- Shared key and GitHub credential stored as server-side secrets.
- Never log request Authorization headers or raw keys.
- Rate-limit failed key attempts.
- Short-lived, scoped download tokens.
- Strict product, version, platform, architecture, and asset allow-lists.
- Verify the requested asset belongs to the current approved release.
- Do not accept arbitrary GitHub URLs from the client (avoid an open proxy).
- Keep server-side GitHub credentials out of desktop releases.
- Sign release metadata with Ed25519 or require Authenticode verification before enabling unattended installation. SHA-256 alone is not a publisher signature.

## Deployment decision

Implementation is blocked on selecting a hosting environment and service URL. A small serverless HTTPS endpoint is sufficient; the owner must choose the provider/account and domain before production secrets can be configured.

## Not implemented

This document defines the proposed contract only. No server endpoint exists yet, and the desktop app does not contact an update service.
