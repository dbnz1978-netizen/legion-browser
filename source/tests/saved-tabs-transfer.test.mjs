import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  parseSavedTabsTransfer,
  serializeSavedTabsTransfer
} = require("../dist/main/saved-tabs/saved-tabs-transfer.js");

function savedTab(overrides = {}) {
  return {
    id: "11111111-2222-4333-8444-555555555555",
    title: "Сайт",
    url: "https://example.com/",
    description: "Описание",
    rightPanel: {
      intellectId: "intellect-1",
      moduleId: "deepseek-chat",
      sessionId: "session-1"
    },
    rightPanelWidth: 512,
    pauseUntil: "2030-01-01T00:00:00.000Z",
    faviconUrl: "https://example.com/favicon.ico",
    privacy: {
      identity: { timezone: "Europe/Moscow", locale: "ru-RU", languages: ["ru-RU"] },
      fingerprint: { enabled: true, seed: "0123456789abcdef0123456789abcdef" }
    },
    createdAt: "2026-01-02T03:04:05.000Z",
    updatedAt: "2026-05-06T07:08:09.000Z",
    ...overrides
  };
}

test("saved-tabs export contains site fields but not local context", () => {
  const text = serializeSavedTabsTransfer([savedTab()]);
  const payload = JSON.parse(text);
  assert.equal(payload.version, 1);
  assert.ok(Number.isFinite(Date.parse(payload.exportedAt)));
  assert.deepEqual(payload.savedTabs, [
    {
      title: "Сайт",
      url: "https://example.com/",
      description: "Описание",
      createdAt: "2026-01-02T03:04:05.000Z",
      pauseUntil: "2030-01-01T00:00:00.000Z",
      faviconUrl: "https://example.com/favicon.ico"
    }
  ]);
  assert.equal(text.includes("rightPanel"), false);
  assert.equal(text.includes("rightPanelWidth"), false);
  assert.equal(text.includes("privacy"), false);
  assert.equal(text.includes("fingerprint"), false);
});

test("saved-tabs import parses valid sites and skips invalid records", () => {
  const payload = JSON.stringify({
    version: 1,
    exportedAt: "2026-01-01T00:00:00.000Z",
    savedTabs: [
      {
        title: "  Импорт  ",
        url: "example.org",
        description: "  Описание  ",
        createdAt: "2025-05-06T07:08:09.000Z",
        pauseUntil: "2030-01-01T00:00:00.000Z",
        faviconUrl: "https://example.org/favicon.ico"
      },
      { title: "", url: "example.org", description: "" },
      { title: "Плохой URL", url: "javascript:alert(1)", description: "" },
      null
    ]
  });
  const parsed = parseSavedTabsTransfer(payload);
  assert.equal(parsed.skipped, 3);
  assert.deepEqual(parsed.entries, [
    {
      title: "Импорт",
      url: "https://example.org/",
      description: "Описание",
      createdAt: "2025-05-06T07:08:09.000Z",
      pauseUntil: "2030-01-01T00:00:00.000Z",
      faviconUrl: "https://example.org/favicon.ico"
    }
  ]);
});

test("saved-tabs import rejects malformed files", () => {
  assert.throws(() => parseSavedTabsTransfer("{broken"), /JSON|файл/i);
  assert.throws(
    () => parseSavedTabsTransfer(JSON.stringify({ version: 2, savedTabs: [] })),
    /формат|версия/i
  );
  assert.throws(
    () => parseSavedTabsTransfer(JSON.stringify({ version: 1, savedTabs: {} })),
    /формат|savedTabs/i
  );
});

test("saved-tabs export/import round-trip keeps site data", () => {
  const original = savedTab({ pauseUntil: null, faviconUrl: null });
  const text = serializeSavedTabsTransfer([original]);
  const parsed = parseSavedTabsTransfer(text);
  assert.equal(parsed.skipped, 0);
  assert.deepEqual(parsed.entries, [
    {
      title: original.title,
      url: original.url,
      description: original.description,
      createdAt: original.createdAt,
      pauseUntil: null,
      faviconUrl: null
    }
  ]);
});
