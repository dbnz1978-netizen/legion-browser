import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { IntellectSecretStore } = require(
  "../dist/main/intellects/secret-store.js"
);
const { IntellectStore } = require("../dist/main/intellects/intellect-store.js");
const { validateModuleManifest } = require(
  "../dist/main/intellects/module-manifest.js"
);

const cipher = {
  encrypt(value) {
    return Buffer.from(`test:${Buffer.from(value).toString("base64")}`);
  },
  decrypt(buffer) {
    const text = buffer.toString("utf8");
    if (!text.startsWith("test:")) throw new Error("bad cipher");
    return Buffer.from(text.slice(5), "base64").toString("utf8");
  }
};

function manifest(version) {
  return validateModuleManifest({
    schemaVersion: 1,
    id: "test-module",
    name: "Test",
    version,
    description: "Тестовый модуль",
    provider: "Test",
    entry: "index.html",
    icon: "icons/mark.svg",
    apiBaseUrl: "https://example.com"
  });
}

async function withStore(fn) {
  const root = await mkdtemp(join(tmpdir(), "legion-intellect-state-"));
  try {
    const store = new IntellectStore(
      root,
      new IntellectSecretStore(join(root, "secrets.json"), cipher)
    );
    await store.initialize();
    await fn(store, root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function installTestModule(root, version = "1.0.0") {
  const source = join(root, `incoming-${version}`);
  await mkdir(join(source, "icons"), { recursive: true });
  const info = manifest(version);
  await writeFile(join(source, "module.json"), JSON.stringify(info), "utf8");
  await writeFile(join(source, "index.html"), `version ${version}`, "utf8");
  await writeFile(
    join(source, "icons", "mark.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg"/>',
    "utf8"
  );
  return { source, manifest: info };
}

test("module state is isolated by tab and legacy state migrates once", async () => {
  await withStore(async (store, root) => {
    const installed = await installTestModule(root);
    const summary = await store.installModule(
      installed.manifest,
      installed.source
    );
    await store.setState(summary.id, { sessions: ["legacy"] });

    assert.deepEqual(await store.getState(summary.id, "tab-a"), {
      sessions: ["legacy"]
    });
    assert.equal(await store.getState(summary.id, "tab-b"), null);

    await store.setState(summary.id, { sessions: ["a"] }, "tab-a");
    await store.setState(summary.id, { sessions: ["b"] }, "tab-b");
    assert.deepEqual(await store.getState(summary.id, "tab-a"), {
      sessions: ["a"]
    });
    assert.deepEqual(await store.getState(summary.id, "tab-b"), {
      sessions: ["b"]
    });

    const instance = join(root, summary.id);
    await store.cleanupStateScopes(new Set(["tab-b"]));
    assert.equal(existsSync(join(instance, "states", "tab-a.json")), false);
    assert.equal(existsSync(join(instance, "states", "tab-b.json")), true);
    assert.equal(existsSync(join(instance, "state.json")), true);
  });
});

test("newer bundled module upgrades installed files without changing state or key", async () => {
  await withStore(async (store, root) => {
    const installed = await installTestModule(root, "1.0.0");
    const summary = await store.installModule(
      installed.manifest,
      installed.source
    );
    await store.setKey(summary.id, "secret-key");
    await store.setState(summary.id, { sessions: ["keep"] }, "tab-a");

    const bundledRoot = join(root, "bundled");
    const bundled = join(bundledRoot, "test-module");
    await mkdir(bundled, { recursive: true });
    await writeFile(
      join(bundled, "module.json"),
      JSON.stringify(manifest("1.1.0")),
      "utf8"
    );
    await writeFile(join(bundled, "index.html"), "version 1.1.0", "utf8");

    const upgraded = await store.upgradeBundledModules(bundledRoot);
    assert.deepEqual(upgraded, [summary.id]);
    const installedManifest = JSON.parse(
      await readFile(join(root, summary.id, "module", "module.json"), "utf8")
    );
    assert.equal(installedManifest.version, "1.1.0");
    assert.equal(
      await readFile(join(root, summary.id, "module", "index.html"), "utf8"),
      "version 1.1.0"
    );
    assert.equal(await store.getKey(summary.id), "secret-key");
    assert.deepEqual(await store.getState(summary.id, "tab-a"), {
      sessions: ["keep"]
    });
  });
});
