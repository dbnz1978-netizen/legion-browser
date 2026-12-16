import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const { SettingsStore } = require("../dist/main/settings/settings-store.js");

async function withSettingsFile(run) {
  const directory = await mkdtemp(join(tmpdir(), "legion-settings-"));
  try {
    await run(join(directory, "settings.json"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("missing settings file produces Яндекс defaults", async () => {
  await withSettingsFile(async (file) => {
    const store = new SettingsStore(file);
    await store.load();
    assert.deepEqual(store.getSettings(), { searchEngine: "yandex" });
  });
});

test("search engine choice is saved and loaded back", async () => {
  await withSettingsFile(async (file) => {
    const store = new SettingsStore(file);
    await store.load();
    await store.updateSettings({ searchEngine: "google" });

    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(saved, { searchEngine: "google" });

    const reloaded = new SettingsStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.getSettings(), { searchEngine: "google" });
  });
});

test("invalid search engine is rejected", async () => {
  await withSettingsFile(async (file) => {
    const store = new SettingsStore(file);
    await assert.rejects(
      () => store.updateSettings({ searchEngine: "unknown" }),
      TypeError
    );
  });
});

test("corrupted settings file falls back to defaults", async () => {
  await withSettingsFile(async (file) => {
    await writeFile(file, "{broken json", "utf8");
    const store = new SettingsStore(file);
    await store.load();
    assert.deepEqual(store.getSettings(), { searchEngine: "yandex" });
  });
});
