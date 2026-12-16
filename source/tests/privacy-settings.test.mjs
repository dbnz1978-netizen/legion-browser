import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const { SavedTabsStore } = require("../dist/main/saved-tabs/saved-tabs-store.js");
const {
  acceptLanguageForTab,
  buildPrivacyScript,
  effectiveTabLanguages
} = require("../dist/main/privacy/privacy-scripts.js");

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), "legion-privacy-"));
  try {
    await run(join(directory, "saved-tabs.json"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("new saved tabs receive a stable privacy profile and disabled fingerprint", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const created = await store.create({
      title: "Сайт",
      url: "https://example.com/",
      description: ""
    });
    assert.equal(created.privacy.identity.timezone, null);
    assert.equal(created.privacy.identity.locale, null);
    assert.deepEqual(created.privacy.identity.languages, []);
    assert.equal(created.privacy.fingerprint.enabled, false);
    assert.match(created.privacy.fingerprint.seed, /^[a-f0-9]{32}$/);
  });
});

test("privacy identity and fingerprint are validated, normalized and persisted", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const created = await store.create({
      title: "Сайт",
      url: "https://example.com/",
      description: "",
      privacy: {
        identity: {
          timezone: "America/New_York",
          locale: "en-us",
          languages: ["en-us", "en"]
        },
        fingerprint: {
          enabled: true,
          seed: "0123456789abcdef0123456789abcdef"
        }
      }
    });
    assert.equal(created.privacy.identity.timezone, "America/New_York");
    assert.equal(created.privacy.identity.locale, "en-US");
    assert.deepEqual(created.privacy.identity.languages, ["en-US", "en"]);
    assert.equal(created.privacy.fingerprint.enabled, true);

    const updated = await store.update(created.id, {
      title: "Сайт",
      url: "https://example.com/",
      description: "",
      privacy: { identity: { timezone: "Europe/Moscow" } }
    });
    assert.equal(updated.privacy.identity.timezone, "Europe/Moscow");
    assert.equal(updated.privacy.identity.locale, "en-US");
    assert.equal(updated.privacy.fingerprint.seed, created.privacy.fingerprint.seed);

    await store.flush();
    const reloaded = new SavedTabsStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.get(created.id).privacy, updated.privacy);
  });
});

test("invalid privacy values are rejected", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const input = {
      title: "Сайт",
      url: "https://example.com/",
      description: ""
    };
    await assert.rejects(
      () =>
        store.create({
          ...input,
          privacy: { identity: { timezone: "Mars/Olympus" } }
        }),
      /часовой пояс/i
    );
    await assert.rejects(
      () =>
        store.create({
          ...input,
          privacy: { identity: { languages: ["not a locale!"] } }
        }),
      /язык/i
    );
    await assert.rejects(
      () =>
        store.create({
          ...input,
          privacy: { fingerprint: { seed: "not-hex" } }
        }),
      /seed/i
    );
  });
});

test("privacy scripts are deterministic and use profile languages", () => {
  const privacy = {
    identity: {
      timezone: null,
      locale: null,
      languages: ["en-US", "en"]
    },
    fingerprint: {
      enabled: true,
      seed: "0123456789abcdef0123456789abcdef"
    }
  };
  assert.equal(acceptLanguageForTab(privacy, "ru-RU,ru"), "en-US,en");
  assert.equal(effectiveTabLanguages(privacy)[0], "en-US");
  const first = buildPrivacyScript(privacy, true);
  const second = buildPrivacyScript(privacy, true);
  assert.equal(first, second);
  assert.match(first, /WebRTC disabled/);
  assert.match(first, /en-US/);
  assert.notEqual(
    first,
    buildPrivacyScript(
      { ...privacy, fingerprint: { ...privacy.fingerprint, seed: "fedcba9876543210fedcba9876543210" } },
      true
    )
  );
  assert.equal(buildPrivacyScript({ identity: { timezone: null, locale: null, languages: [] }, fingerprint: { enabled: false, seed: "" } }, false), "");
  assert.equal(
    acceptLanguageForTab(
      { identity: { timezone: null, locale: null, languages: [] }, fingerprint: { enabled: false, seed: "" } },
      "ru-RU,ru"
    ),
    "ru-RU,ru"
  );
});

test("legacy saved tabs migrate with empty private profile and preserved data", async () => {
  await withStore(async (file) => {
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        savedTabs: [
          {
            id: "legacy-tab",
            title: "Старая вкладка",
            url: "https://example.com/",
            description: "Описание",
            rightPanel: {
              intellectId: null,
              moduleId: "deepseek-chat",
              sessionId: "session"
            },
            rightPanelWidth: 480,
            pauseUntil: null,
            faviconUrl: "https://example.com/favicon.ico",
            proxy: {
              enabled: true,
              mode: "any",
              proxyId: null,
              workingProxyId: null
            },
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z"
          }
        ]
      }),
      "utf8"
    );
    const store = new SavedTabsStore(file);
    await store.load();
    const record = store.get("legacy-tab");
    assert.ok(record);
    assert.equal(record.title, "Старая вкладка");
    assert.equal(record.url, "https://example.com/");
    assert.equal(record.proxy.enabled, true);
    assert.equal(record.faviconUrl, "https://example.com/favicon.ico");
    assert.equal(record.privacy.identity.timezone, null);
    assert.deepEqual(record.privacy.identity.languages, []);
    assert.equal(record.privacy.fingerprint.enabled, false);
  });
});
