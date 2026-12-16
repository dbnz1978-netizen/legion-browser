import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const { SavedTabsStore } = require("../dist/main/saved-tabs/saved-tabs-store.js");
const { SavedTabFaviconResolver } = require(
  "../dist/main/favicons/favicon-resolver.js"
);

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("Условие не выполнилось за отведённое время.");
}

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), "legion-favicon-"));
  try {
    const store = new SavedTabsStore(join(directory, "saved-tabs.json"));
    await store.load();
    await run(store);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("favicon resolver fills missing icons of saved tabs", async () => {
  await withStore(async (store) => {
    const created = await store.create({
      title: "Сайт",
      url: "https://example.com/news",
      description: ""
    });
    const calls = [];
    const resolver = new SavedTabFaviconResolver(store, async (url) => {
      calls.push(url);
      return `<link rel="icon" href="/favicon.png">`;
    });
    resolver.start();
    await waitFor(
      () => store.get(created.id).faviconUrl === "https://example.com/favicon.png"
    );
    resolver.dispose();
    assert.deepEqual(calls, ["https://example.com/news"]);
  });
});

test("favicon resolver skips existing icons and falls back to /favicon.ico", async () => {
  await withStore(async (store) => {
    const existing = await store.create(
      { title: "С иконкой", url: "https://known.example/", description: "" },
      { faviconUrl: "https://known.example/icon.png" }
    );
    const missing = await store.create({
      title: "Без иконки",
      url: "https://unknown.example/",
      description: ""
    });
    const calls = [];
    const resolver = new SavedTabFaviconResolver(store, async (url) => {
      calls.push(url);
      return null;
    });
    resolver.start();
    await waitFor(
      () =>
        store.get(missing.id).faviconUrl ===
        "https://unknown.example/favicon.ico"
    );
    resolver.dispose();
    assert.deepEqual(calls, ["https://unknown.example/"]);
    assert.equal(
      store.get(existing.id).faviconUrl,
      "https://known.example/icon.png"
    );
  });
});

test("favicon resolver does not overwrite an icon that appeared while loading", async () => {
  await withStore(async (store) => {
    const created = await store.create({
      title: "Гонка",
      url: "https://race.example/",
      description: ""
    });
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const resolver = new SavedTabFaviconResolver(store, async () => {
      await gate;
      return `<link rel="icon" href="/from-page.png">`;
    });
    resolver.start();
    await waitFor(() => true);
    assert.equal(
      store.setFavicon(created.id, "https://race.example/from-event.png"),
      true
    );
    release();
    await new Promise((resolve) => setTimeout(resolve, 30));
    resolver.dispose();
    assert.equal(
      store.get(created.id).faviconUrl,
      "https://race.example/from-event.png"
    );
  });
});

test("favicon resolver does not fetch pages of proxy-bound tabs directly", async () => {
  await withStore(async (store) => {
    const proxied = await store.create({
      title: "Прокси",
      url: "https://proxied.example/",
      description: "",
      proxy: { enabled: true, mode: "any", proxyId: null }
    });
    const calls = [];
    const resolver = new SavedTabFaviconResolver(store, async (url) => {
      calls.push(url);
      return `<link rel="icon" href="/icon.png">`;
    });
    resolver.start();
    await new Promise((resolve) => setTimeout(resolve, 50));
    resolver.dispose();
    assert.deepEqual(calls, []);
    assert.equal(store.get(proxied.id).faviconUrl, null);
  });
});
