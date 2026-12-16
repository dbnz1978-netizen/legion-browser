import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { validateModuleManifest } = require(
  "../dist/main/intellects/module-manifest.js"
);

test("module manifest normalizes defaults and provider settings", () => {
  const manifest = validateModuleManifest({
    schemaVersion: 1,
    id: "deepseek-chat",
    name: "DeepSeek",
    version: "1.0.0",
    description: "Чат DeepSeek",
    provider: "DeepSeek",
    entry: "index.html",
    icon: "icons/deepseek-mark.svg",
    apiBaseUrl: "https://api.deepseek.com",
    allowedHosts: ["api.deepseek.com"],
    auth: { type: "bearer" },
    settings: { label: "Настройки DeepSeek" }
  });

  assert.equal(manifest.id, "deepseek-chat");
  assert.equal(manifest.entry, "index.html");
  assert.equal(manifest.icon, "icons/deepseek-mark.svg");
  assert.deepEqual(manifest.allowedHosts, ["api.deepseek.com"]);
  assert.deepEqual(manifest.auth, { type: "bearer" });
  assert.equal(manifest.settingsLabel, "Настройки DeepSeek");
});

test("module manifest rejects unsafe paths and non-local HTTP", () => {
  const base = {
    schemaVersion: 1,
    id: "test-module",
    name: "Test",
    version: "1.0.0",
    entry: "index.html",
    apiBaseUrl: "https://example.com"
  };
  assert.throws(
    () => validateModuleManifest({ ...base, entry: "../index.html" }),
    /Небезопасный путь/
  );
  assert.throws(
    () => validateModuleManifest({ ...base, apiBaseUrl: "http://example.com" }),
    /HTTP разрешён только/
  );
  assert.throws(
    () => validateModuleManifest({ ...base, allowedHosts: ["*.example.com"] }),
    /allowedHosts/
  );
  assert.throws(
    () => validateModuleManifest({ ...base, icon: "../logo.svg" }),
    /Небезопасный путь/
  );
});
