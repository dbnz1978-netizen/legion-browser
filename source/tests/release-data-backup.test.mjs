import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sourceScripts = join(process.cwd(), "scripts");

test("release build scripts preserve and restore user data", async () => {
  const root = await mkdtemp(join(tmpdir(), "legion-release-data-"));
  try {
    const sourceRoot = join(root, "source");
    const dataDirectory = join(root, "release", "win-unpacked", "data");
    const sentinel = join(dataDirectory, "sites", "chatgpt", "profile.json");
    await mkdir(sourceRoot, { recursive: true });
    await mkdir(join(dataDirectory, "sites", "chatgpt"), { recursive: true });
    await writeFile(sentinel, "{\"id\":\"chatgpt\"}\n", "utf8");
    const clean = spawnSync(
      process.execPath,
      [join(sourceScripts, "clean-release.mjs")],
      { cwd: sourceRoot, encoding: "utf8" }
    );
    assert.equal(clean.status, 0, clean.stderr);
    assert.equal(existsSync(join(root, "release")), false);
    const backup = join(sourceRoot, ".release-data-backup");
    assert.equal(existsSync(join(backup, "sites", "chatgpt", "profile.json")), true);
    const restore = spawnSync(
      process.execPath,
      [join(sourceScripts, "restore-release-data.mjs")],
      { cwd: sourceRoot, encoding: "utf8" }
    );
    assert.equal(restore.status, 0, restore.stderr);
    assert.equal(
      await readFile(sentinel, "utf8"),
      "{\"id\":\"chatgpt\"}\n"
    );
    assert.equal(existsSync(backup), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
