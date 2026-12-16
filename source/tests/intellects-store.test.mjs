import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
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

const manifest = validateModuleManifest({
  schemaVersion: 1,
  id: "test-module",
  name: "Test",
  version: "1.0.0",
  description: "Тестовый модуль",
  provider: "Test",
  entry: "index.html",
  icon: "icons/mark.svg",
  apiBaseUrl: "https://example.com"
});

test("intellect store keeps metadata, encrypted keys and module state", async () => {
  const root = await mkdtemp(join(tmpdir(), "legion-intellect-store-"));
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
  try {
    const secrets = new IntellectSecretStore(join(root, "secrets.json"), cipher);
    const store = new IntellectStore(root, secrets);
    await store.initialize();

    const moduleDirectory = join(root, "incoming-module");
    await mkdir(moduleDirectory, { recursive: true });
    await writeFile(
      join(moduleDirectory, "module.json"),
      JSON.stringify(manifest),
      "utf8"
    );
    await writeFile(join(moduleDirectory, "index.html"), "test", "utf8");
    await mkdir(join(moduleDirectory, "icons"), { recursive: true });
    await writeFile(
      join(moduleDirectory, "icons", "mark.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
      "utf8"
    );

    const summary = await store.installModule(manifest, moduleDirectory);
    assert.equal(summary.name, "Test");
    assert.ok(summary.iconUrl.startsWith("data:image/svg+xml;base64,"));
    assert.equal(await readdir(join(root, summary.id, "module")).then((items) => items.includes("index.html")), true);

    const updated = await store.update(summary.id, {
      name: "Новое имя",
      description: "Новое описание",
      key: "super-secret-key-123"
    });
    assert.equal(updated.name, "Новое имя");
    assert.equal(updated.hasKey, true);
    assert.equal(updated.keyHint, "-123");
    assert.equal(await store.getKey(summary.id), "super-secret-key-123");
    const context = await store.getContext(summary.id);
    assert.equal(context.instance.hasKey, true);
    assert.equal(context.module.settingsLabel, "Настройки Test");

    await store.setState(summary.id, { sessions: [1, 2, 3] });
    assert.deepEqual(await store.getState(summary.id), { sessions: [1, 2, 3] });
    const secretsText = await readFile(join(root, "secrets.json"), "utf8");
    assert.equal(secretsText.includes("super-secret-key-123"), false);

    await store.remove(summary.id);
    assert.deepEqual(await store.list(), []);
    assert.throws(
      () => store.getKeyStatus(summary.id),
      /Интеллект не найден/
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
