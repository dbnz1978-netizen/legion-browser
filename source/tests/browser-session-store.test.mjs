import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const { BrowserSessionStore } = require(
  "../dist/main/browser-session/browser-session-store.js"
);

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), "legion-browser-session-"));
  try {
    await run(join(directory, "browser-session.json"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const session = {
  activeTabId: "saved-1",
  tabs: [
    { id: "saved-1", kind: "saved", title: "Сайт", url: "https://example.com" },
    {
      id: "temp-1",
      kind: "temporary",
      title: "Новая вкладка",
      url: "file:///start/index.html",
      description: "Разовая вкладка",
      rightPanel: {
        intellectId: "intellect-1",
        moduleId: "deepseek-chat",
        sessionId: "session-1"
      },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z"
    }
  ]
};

test("missing browser session produces an empty session", async () => {
  await withStore(async (file) => {
    const store = new BrowserSessionStore(file);
    await store.load();
    assert.deepEqual(store.getState(), { activeTabId: null, tabs: [] });
    assert.equal(store.hadLoadError(), false);
  });
});

test("open tabs and their right-panel context are saved and restored", async () => {
  await withStore(async (file) => {
    const store = new BrowserSessionStore(file);
    await store.load();
    store.replace(session);
    await store.flush();

    const reloaded = new BrowserSessionStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.getState(), session);
  });
});

test("active tab falls back to the first open tab when missing", async () => {
  await withStore(async (file) => {
    const store = new BrowserSessionStore(file);
    await store.load();
    store.replace({
      activeTabId: "missing",
      tabs: [session.tabs[0]]
    });
    assert.equal(store.getState().activeTabId, "saved-1");
  });
});

test("temporary tabs get the default description when missing", async () => {
  await withStore(async (file) => {
    const store = new BrowserSessionStore(file);
    await store.load();
    store.replace({
      activeTabId: "temporary",
      tabs: [
        {
          id: "temporary",
          kind: "temporary",
          title: "Новая вкладка",
          url: "file:///start/index.html"
        }
      ]
    });
    assert.equal(
      store.getState().tabs[0].description,
      "Разовая вкладка"
    );
  });
});

test("corrupted browser session falls back to an empty session", async () => {
  await withStore(async (file) => {
    await writeFile(file, "{broken json", "utf8");
    const store = new BrowserSessionStore(file);
    await store.load();
    assert.deepEqual(store.getState(), { activeTabId: null, tabs: [] });
    assert.equal(store.hadLoadError(), true);
  });
});
