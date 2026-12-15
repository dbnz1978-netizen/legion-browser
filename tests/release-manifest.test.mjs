import assert from "node:assert/strict";
import { test } from "node:test";
import { compareVersions, validateUpdateManifest } from "../dist/main/modules/updater/release-manifest.js";

const asset = {
  name: "Legion-0.1.0-win.zip",
  size: 153579673,
  browserDownloadUrl: "https://github.com/dbnz1978-netizen/legion-browser/releases/download/v0.1.0/Legion-0.1.0-win.zip"
};

const manifest = {
  schemaVersion: 1,
  product: "LEGION",
  version: "0.1.0",
  tag: "v0.1.0",
  platform: "win32",
  architecture: "x64",
  publishedAt: "2026-12-15T00:00:00.000Z",
  files: [{
    name: asset.name,
    size: asset.size,
    sha256: "a".repeat(64),
    url: asset.browserDownloadUrl
  }]
};

test("validates a Windows x64 release manifest against GitHub asset metadata", () => {
  const result = validateUpdateManifest(manifest, "v0.1.0", asset);
  assert.equal(result.package.name, asset.name);
  assert.equal(result.package.size, asset.size);
  assert.equal(result.package.sha256, "a".repeat(64));
});

test("rejects a manifest with a mismatched ZIP size", () => {
  const bad = structuredClone(manifest);
  bad.files[0].size += 1;
  assert.throws(() => validateUpdateManifest(bad, "v0.1.0", asset), /не совпадают/);
});

test("rejects a manifest with an external download URL", () => {
  const bad = structuredClone(manifest);
  bad.files[0].url = "https://example.com/Legion.zip";
  assert.throws(() => validateUpdateManifest(bad, "v0.1.0", asset), /не совпадают/);
});

test("rejects a manifest for a different release tag", () => {
  assert.throws(() => validateUpdateManifest(manifest, "v0.2.0", asset), /версии или платформе/);
});

test("compares semantic versions and prereleases", () => {
  assert.equal(compareVersions("0.2.0", "0.1.9"), 1);
  assert.equal(compareVersions("0.1.0", "0.1.0"), 0);
  assert.equal(compareVersions("0.1.0", "0.1.1"), -1);
  assert.equal(compareVersions("0.1.0", "0.1.0-beta.2"), 1);
});
