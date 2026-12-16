import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const { SavedTabsStore } = require("../dist/main/saved-tabs/saved-tabs-store.js");

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), "legion-saved-tabs-meta-"));
  try {
    await run(join(directory, "saved-tabs.json"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("legacy saved tab records receive safe metadata defaults", async () => {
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
            description: "Без новых полей",
            rightPanel: { intellectId: null, moduleId: null, sessionId: null },
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z"
          }
        ]
      }),
      "utf8"
    );
    const store = new SavedTabsStore(file);
    await store.load();
    const record = store.get("legacy-tab");
    assert.equal(record.rightPanelWidth, 320);
    assert.equal(record.pauseUntil, null);
    assert.equal(record.faviconUrl, null);
    assert.deepEqual(record.proxy, {
      enabled: false,
      mode: "any",
      proxyId: null,
      workingProxyId: null
    });
  });
});

test("saved tab creation accepts id and metadata options", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const id = "11111111-2222-4333-8444-555555555555";
    const created = await store.create(
      { title: "Сайт", url: "example.org", description: "Описание" },
      {
        id,
        rightPanel: {
          intellectId: "i-1",
          moduleId: "deepseek-chat",
          sessionId: "s-1"
        },
        rightPanelWidth: 480,
        pauseUntil: "2030-01-02T03:04:05.000Z",
        faviconUrl: "https://example.org/favicon.ico",
        createdAt: "2026-01-02T03:04:05.000Z"
      }
    );
    assert.equal(created.id, id);
    assert.equal(created.rightPanelWidth, 480);
    assert.equal(created.pauseUntil, "2030-01-02T03:04:05.000Z");
    assert.equal(created.faviconUrl, "https://example.org/favicon.ico");
    assert.equal(created.createdAt, "2026-01-02T03:04:05.000Z");

    const reloaded = new SavedTabsStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.get(id), created);
  });
});

test("width, favicon and pause metadata are persisted", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const created = await store.create({
      title: "Метаданные",
      url: "https://example.com/",
      description: ""
    });

    assert.equal(store.setRightPanelWidth(created.id, 512), true);
    assert.equal(store.setFaviconIfMissing(created.id, "https://example.com/a.ico"), true);
    assert.equal(store.setFaviconIfMissing(created.id, "https://example.com/b.ico"), false);
    assert.equal(store.setFavicon(created.id, "https://example.com/b.ico"), true);
    assert.equal(store.setPauseUntil(created.id, "2031-02-03T04:05:06.000Z"), true);
    await store.flush();

    const reloaded = new SavedTabsStore(file);
    await reloaded.load();
    const record = reloaded.get(created.id);
    assert.equal(record.rightPanelWidth, 512);
    assert.equal(record.faviconUrl, "https://example.com/b.ico");
    assert.equal(record.pauseUntil, "2031-02-03T04:05:06.000Z");
  });
});

test("tab proxy mode, binding and working proxy are persisted", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const created = await store.create({
      title: "С прокси",
      url: "https://example.com/",
      description: "",
      proxy: {
        enabled: true,
        mode: "manual",
        proxyId: "proxy-1"
      }
    });
    assert.deepEqual(created.proxy, {
      enabled: true,
      mode: "manual",
      proxyId: "proxy-1",
      workingProxyId: null
    });
    assert.equal(store.setProxyWorking(created.id, "proxy-1"), true);
    await store.flush();

    let reloaded = new SavedTabsStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.get(created.id).proxy, {
      enabled: true,
      mode: "manual",
      proxyId: "proxy-1",
      workingProxyId: "proxy-1"
    });

    const updated = await reloaded.update(created.id, {
      title: "С прокси",
      url: "https://example.com/",
      description: "",
      proxy: { enabled: true, mode: "any", proxyId: null }
    });
    assert.deepEqual(updated.proxy, {
      enabled: true,
      mode: "any",
      proxyId: null,
      workingProxyId: null
    });

    reloaded = new SavedTabsStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.get(created.id).proxy, updated.proxy);
  });
});

test("changing a saved tab URL clears its old favicon but keeps pause", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const created = await store.create(
      { title: "Смена", url: "https://example.com/a", description: "" },
      {
        faviconUrl: "https://example.com/a.ico",
        pauseUntil: "2030-01-01T00:00:00.000Z"
      }
    );
    const updated = await store.update(created.id, {
      title: "Смена",
      url: "https://example.com/b",
      description: ""
    });
    assert.equal(updated.faviconUrl, null);
    assert.equal(updated.pauseUntil, "2030-01-01T00:00:00.000Z");
  });
});

test("removeMany deletes selected records without touching the rest", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const first = await store.create({
      title: "Первый",
      url: "https://example.com/1",
      description: ""
    });
    const second = await store.create({
      title: "Второй",
      url: "https://example.com/2",
      description: ""
    });
    const third = await store.create({
      title: "Третий",
      url: "https://example.com/3",
      description: ""
    });

    const removed = await store.removeMany([first.id, third.id, "missing"]);
    assert.deepEqual(removed.map((record) => record.id).sort(), [first.id, third.id].sort());
    await store.flush();

    const reloaded = new SavedTabsStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.list().map((record) => record.id), [second.id]);
  });
});

test("importMany adds valid imported records and skips invalid ones", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const result = await store.importMany([
      {
        title: "Импорт",
        url: "example.net",
        description: "Из файла",
        createdAt: "2025-05-06T07:08:09.000Z",
        pauseUntil: "2030-01-01T00:00:00.000Z",
        faviconUrl: "https://example.net/favicon.ico"
      },
      { title: "", url: "example.net", description: "" },
      { title: "Плохой URL", url: "javascript:alert(1)", description: "" }
    ]);
    assert.equal(result.imported, 1);
    assert.equal(result.skipped, 2);
    await store.flush();

    const reloaded = new SavedTabsStore(file);
    await reloaded.load();
    const records = reloaded.list();
    assert.equal(records.length, 1);
    assert.equal(records[0].title, "Импорт");
    assert.equal(records[0].url, "https://example.net/");
    assert.equal(records[0].createdAt, "2025-05-06T07:08:09.000Z");
    assert.equal(records[0].pauseUntil, "2030-01-01T00:00:00.000Z");
    assert.equal(records[0].faviconUrl, "https://example.net/favicon.ico");
    assert.equal(records[0].rightPanelWidth, 320);
    assert.deepEqual(records[0].rightPanel, {
      intellectId: null,
      moduleId: null,
      sessionId: null
    });
  });
});
