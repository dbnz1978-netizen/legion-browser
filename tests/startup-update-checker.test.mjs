import test from "node:test";
import assert from "node:assert/strict";
import { checkForStartupUpdate } from "../dist/main/modules/updater/startup-update-checker.js";

const release = {
  tag_name: "v0.2.0",
  draft: false,
  prerelease: false,
  assets: [{ id: 1, name: "Legion-0.2.0-win.zip", size: 123 }]
};

test("skips startup update check when no PAT is stored", async () => {
  let validated = false;
  const result = await checkForStartupUpdate(
    "0.1.0",
    { getPat: async () => null },
    {
      validatePat: async () => { validated = true; },
      getLatestStableRelease: async () => release
    }
  );
  assert.equal(result.status, "no-key");
  assert.equal(validated, false);
});

test("reports when a newer stable release exists", async () => {
  const result = await checkForStartupUpdate(
    "0.1.0",
    { getPat: async () => "owner-pat" },
    {
      validatePat: async () => undefined,
      getLatestStableRelease: async () => release
    }
  );
  assert.equal(result.status, "update-available");
  if (result.status === "update-available") {
    assert.equal(result.latestVersion, "0.2.0");
    assert.equal(result.release.tag_name, "v0.2.0");
  }
});

test("reports current version when no newer release exists", async () => {
  const result = await checkForStartupUpdate(
    "0.2.0",
    { getPat: async () => "owner-pat" },
    {
      validatePat: async () => undefined,
      getLatestStableRelease: async () => release
    }
  );
  assert.equal(result.status, "up-to-date");
});

test("does not hide invalid PAT errors", async () => {
  await assert.rejects(
    checkForStartupUpdate(
      "0.1.0",
      { getPat: async () => "bad-pat" },
      {
        validatePat: async () => { throw new Error("PAT rejected"); },
        getLatestStableRelease: async () => release
      }
    ),
    /PAT rejected/
  );
});
