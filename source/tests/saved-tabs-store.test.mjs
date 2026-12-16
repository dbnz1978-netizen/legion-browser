import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const { SavedTabsStore } = require("../dist/main/saved-tabs/saved-tabs-store.js");

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), "legion-saved-tabs-"));
  try {
    await run(join(directory, "saved-tabs.json"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("missing saved tabs file produces an empty library", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    assert.deepEqual(store.list(), []);
    assert.equal(store.hadLoadError(), false);
  });
});

test("saved tab creation writes UUID and right-panel context", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const created = await store.create(
      {
        title: "  Рабочая карточка  ",
        url: "example.com/page",
        description: "  Короткое описание  "
      },
      {
        rightPanel: {
          intellectId: "intellect-1",
          moduleId: "deepseek-chat",
          sessionId: "session-1"
        }
      }
    );

    assert.match(created.id, /^[0-9a-f-]{36}$/);
    assert.equal(created.title, "Рабочая карточка");
    assert.equal(created.url, "https://example.com/page");
    assert.equal(created.description, "Короткое описание");
    assert.deepEqual(created.rightPanel, {
      intellectId: "intellect-1",
      moduleId: "deepseek-chat",
      sessionId: "session-1"
    });

    const reloaded = new SavedTabsStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.list(), [created]);
  });
});

test("saved tabs reject empty titles and non-http URLs", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    await assert.rejects(
      () => store.create({ title: " ", url: "example.com", description: "" }),
      TypeError
    );
    await assert.rejects(
      () =>
        store.create({
          title: "Тест",
          url: "javascript:alert(1)",
          description: ""
        }),
      TypeError
    );
  });
});

test("saved tab update and right-panel rewrite are persisted", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const created = await store.create(
      { title: "До", url: "https://example.com/a", description: "" },
      { rightPanel: { intellectId: null, moduleId: null, sessionId: null } }
    );
    const updated = await store.update(created.id, {
      title: "После",
      url: "https://example.com/b",
      description: "Новое описание"
    });
    assert.equal(updated.title, "После");
    assert.equal(updated.url, "https://example.com/b");
    store.setRightPanel(created.id, {
      intellectId: "i-2",
      moduleId: "deepseek-chat",
      sessionId: "s-2"
    });
    await store.flush();

    const reloaded = new SavedTabsStore(file);
    await reloaded.load();
    assert.equal(reloaded.list()[0].title, "После");
    assert.deepEqual(reloaded.list()[0].rightPanel, {
      intellectId: "i-2",
      moduleId: "deepseek-chat",
      sessionId: "s-2"
    });
  });
});

test("deleting a saved tab removes its record and right-panel context", async () => {
  await withStore(async (file) => {
    const store = new SavedTabsStore(file);
    await store.load();
    const created = await store.create(
      { title: "Удалить", url: "https://example.com", description: "" },
      { rightPanel: { intellectId: "i-1", moduleId: "deepseek-chat", sessionId: "s-1" } }
    );
    const removed = await store.remove(created.id);
    assert.equal(removed?.id, created.id);
    await store.flush();

    const raw = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(raw.savedTabs, []);
  });
});

test("corrupted saved tabs file falls back to an empty library", async () => {
  await withStore(async (file) => {
    await writeFile(file, "{broken json", "utf8");
    const store = new SavedTabsStore(file);
    await store.load();
    assert.deepEqual(store.list(), []);
    assert.equal(store.hadLoadError(), true);
  });
});
