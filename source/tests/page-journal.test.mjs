import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const { PageJournalStore } = require(
  "../dist/main/browser-automation/page-journal-store.js"
);

const PAGE = "https://example.com/catalog";
const OTHER_PAGE = "https://example.com/other";

function makeEntry(overrides = {}) {
  return {
    clickedAt: "2026-12-16T10:00:00.000Z",
    action: "click",
    status: "ok",
    ...overrides
  };
}

async function withJournal(run) {
  const directory = await mkdtemp(join(tmpdir(), "legion-page-journal-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function captureWarnings(run) {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => {
    warnings.push(args);
  };
  try {
    await run(warnings);
  } finally {
    console.warn = originalWarn;
  }
  return warnings;
}

test("missing journal files produce empty results without warnings", async () => {
  await withJournal(async (directory) => {
    const warnings = await captureWarnings(async () => {
      const store = new PageJournalStore(directory);
      assert.deepEqual(await store.clickedKeys("tab-1", PAGE), new Set());
      assert.deepEqual(await store.entries("tab-1", PAGE), {});
    });
    assert.equal(warnings.length, 0);
  });
});

test("mark stores entries that clickedKeys and entries return", async () => {
  await withJournal(async (directory) => {
    const store = new PageJournalStore(directory);
    const download = {
      id: "download-1",
      fileName: "code.zip",
      path: "C:\\Users\\test\\page-downloads\\tab-1\\code.zip",
      state: "started",
      bytes: 1024,
      url: "https://example.com/code.zip"
    };
    const entry = makeEntry({ download });

    await store.mark("tab-1", PAGE, "key-1", entry);

    assert.deepEqual(await store.clickedKeys("tab-1", PAGE), new Set(["key-1"]));
    assert.deepEqual(await store.entries("tab-1", PAGE), { "key-1": entry });
    assert.deepEqual(await store.clickedKeys("tab-1", OTHER_PAGE), new Set());
    assert.deepEqual(await store.entries("tab-1", OTHER_PAGE), {});

    const replacement = makeEntry({
      clickedAt: "2026-12-16T10:05:00.000Z",
      action: "click_unseen",
      status: "started"
    });
    await store.mark("tab-1", PAGE, "key-1", replacement);
    assert.deepEqual(await store.entries("tab-1", PAGE), {
      "key-1": replacement
    });
  });
});

test("mark writes the documented file format", async () => {
  await withJournal(async (directory) => {
    const store = new PageJournalStore(directory);
    const entry = makeEntry();

    await store.mark("tab-1", PAGE, "key-1", entry);

    const raw = JSON.parse(
      await readFile(join(directory, "tab-1.json"), "utf8")
    );
    assert.deepEqual(raw, {
      version: 1,
      tabId: "tab-1",
      pages: {
        [PAGE]: {
          updatedAt: entry.clickedAt,
          entries: { "key-1": entry }
        }
      }
    });
  });
});

test("reset clears one page or the whole tab", async () => {
  await withJournal(async (directory) => {
    const store = new PageJournalStore(directory);
    await store.mark("tab-1", PAGE, "key-1", makeEntry());
    await store.mark("tab-1", OTHER_PAGE, "key-2", makeEntry());
    await store.mark("tab-2", PAGE, "key-3", makeEntry());

    await store.reset("tab-1", PAGE);
    assert.deepEqual(await store.clickedKeys("tab-1", PAGE), new Set());
    assert.deepEqual(
      await store.clickedKeys("tab-1", OTHER_PAGE),
      new Set(["key-2"])
    );
    assert.deepEqual(await store.clickedKeys("tab-2", PAGE), new Set(["key-3"]));

    await store.reset("tab-1");
    assert.deepEqual(await store.clickedKeys("tab-1", PAGE), new Set());
    assert.deepEqual(await store.clickedKeys("tab-1", OTHER_PAGE), new Set());
    assert.deepEqual(await store.entries("tab-1", OTHER_PAGE), {});
    assert.deepEqual(await store.clickedKeys("tab-2", PAGE), new Set(["key-3"]));

    const raw = JSON.parse(
      await readFile(join(directory, "tab-1.json"), "utf8")
    );
    assert.deepEqual(raw.pages, {});

    const reloaded = new PageJournalStore(directory);
    assert.deepEqual(await reloaded.clickedKeys("tab-1", PAGE), new Set());
    assert.deepEqual(await reloaded.clickedKeys("tab-2", PAGE), new Set(["key-3"]));
  });
});

test("journal survives loading through a new store instance", async () => {
  await withJournal(async (directory) => {
    const store = new PageJournalStore(directory);
    const download = {
      id: "download-1",
      fileName: "report.pdf",
      path: "C:\\data\\page-downloads\\tab-1\\report.pdf",
      state: "completed",
      bytes: 2048,
      url: "https://example.com/report.pdf"
    };
    const entry = makeEntry({ download });
    const otherEntry = makeEntry({ action: "click_unseen", status: "started" });

    await store.mark("tab-1", PAGE, "key-1", entry);
    await store.mark("tab-2", OTHER_PAGE, "key-2", otherEntry);
    await store.flush();

    const reloaded = new PageJournalStore(directory);
    assert.deepEqual(await reloaded.clickedKeys("tab-1", PAGE), new Set(["key-1"]));
    assert.deepEqual(await reloaded.entries("tab-1", PAGE), {
      "key-1": entry
    });
    assert.deepEqual(
      await reloaded.entries("tab-2", OTHER_PAGE),
      { "key-2": otherEntry }
    );
    assert.deepEqual(await reloaded.clickedKeys("tab-2", PAGE), new Set());
  });
});

test("removeTab deletes the file and cache; missing files are not errors", async () => {
  await withJournal(async (directory) => {
    const store = new PageJournalStore(directory);
    await store.mark("tab-1", PAGE, "key-1", makeEntry());
    await store.mark("tab-2", PAGE, "key-2", makeEntry());

    await store.removeTab("tab-1");
    await assert.rejects(
      readFile(join(directory, "tab-1.json"), "utf8"),
      { code: "ENOENT" }
    );
    assert.deepEqual(await store.clickedKeys("tab-1", PAGE), new Set());
    assert.deepEqual(await store.clickedKeys("tab-2", PAGE), new Set(["key-2"]));

    await store.removeTab("tab-1");
    await store.removeTab("never-existed");
    await assert.rejects(
      readFile(join(directory, "never-existed.json"), "utf8"),
      { code: "ENOENT" }
    );

    const reloaded = new PageJournalStore(directory);
    assert.deepEqual(await reloaded.clickedKeys("tab-1", PAGE), new Set());
    assert.deepEqual(await reloaded.clickedKeys("tab-2", PAGE), new Set(["key-2"]));
  });
});

test("corrupted JSON falls back to an empty journal with a warning", async () => {
  await withJournal(async (directory) => {
    const filePath = join(directory, "tab-1.json");
    await writeFile(filePath, "{broken json", "utf8");
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => {
      warnings.push(args);
    };
    try {
      const store = new PageJournalStore(directory);
      assert.deepEqual(await store.clickedKeys("tab-1", PAGE), new Set());
      assert.deepEqual(await store.entries("tab-1", PAGE), {});
      assert.equal(warnings.length, 1);
      await store.mark("tab-1", PAGE, "key-1", makeEntry());
    } finally {
      console.warn = originalWarn;
    }

    const raw = JSON.parse(await readFile(filePath, "utf8"));
    assert.equal(raw.version, 1);
    assert.deepEqual(raw.pages[PAGE].entries["key-1"], makeEntry());

    const reloaded = new PageJournalStore(directory);
    assert.deepEqual(await reloaded.clickedKeys("tab-1", PAGE), new Set(["key-1"]));
  });
});

test("journal files with an unknown structure are treated as corrupted", async () => {
  await withJournal(async (directory) => {
    const filePath = join(directory, "tab-1.json");
    await writeFile(
      filePath,
      JSON.stringify({ version: 2, tabId: "tab-1", pages: [] }),
      "utf8"
    );
    const warnings = await captureWarnings(async () => {
      const store = new PageJournalStore(directory);
      assert.deepEqual(await store.clickedKeys("tab-1", PAGE), new Set());
      assert.deepEqual(await store.entries("tab-1", PAGE), {});
    });
    assert.equal(warnings.length, 1);
  });
});

test("parallel mark calls are queued and none are lost", async () => {
  await withJournal(async (directory) => {
    const store = new PageJournalStore(directory);
    const count = 25;
    const writes = [];
    for (let index = 0; index < count; index += 1) {
      writes.push(
        store.mark(
          "tab-1",
          PAGE,
          `key-${index}`,
          makeEntry({
            clickedAt: `2026-12-16T10:00:${String(index).padStart(2, "0")}.000Z`
          })
        )
      );
    }
    await Promise.all(writes);
    await store.flush();

    const keys = await store.clickedKeys("tab-1", PAGE);
    assert.equal(keys.size, count);
    for (let index = 0; index < count; index += 1) {
      assert.equal(keys.has(`key-${index}`), true);
    }

    const raw = JSON.parse(
      await readFile(join(directory, "tab-1.json"), "utf8")
    );
    assert.equal(Object.keys(raw.pages[PAGE].entries).length, count);

    const reloaded = new PageJournalStore(directory);
    assert.equal((await reloaded.clickedKeys("tab-1", PAGE)).size, count);
  });
});

test("queued mark and reset calls run in call order", async () => {
  await withJournal(async (directory) => {
    const store = new PageJournalStore(directory);
    await Promise.all([
      store.mark("tab-1", PAGE, "key-1", makeEntry()),
      store.mark("tab-1", PAGE, "key-2", makeEntry()),
      store.reset("tab-1", PAGE),
      store.mark("tab-1", PAGE, "key-3", makeEntry())
    ]);
    await store.flush();
    assert.deepEqual(await store.clickedKeys("tab-1", PAGE), new Set(["key-3"]));

    const reloaded = new PageJournalStore(directory);
    assert.deepEqual(
      await reloaded.clickedKeys("tab-1", PAGE),
      new Set(["key-3"])
    );
  });
});

test("unsafe tab ids stay inside the journal directory", async () => {
  await withJournal(async (root) => {
    const directory = join(root, "inside", "journal");
    const store = new PageJournalStore(directory);

    await store.mark("../../escape", PAGE, "key-1", makeEntry());
    await store.mark("tab/with\\separators", PAGE, "key-2", makeEntry());
    await store.mark("tab-1", PAGE, "key-3", makeEntry());

    const files = await readdir(directory);
    assert.equal(files.length, 3);
    for (const file of files) {
      assert.match(file, /^[A-Za-z0-9_-]+\.json$/);
    }
    assert.equal(files.includes("tab-1.json"), true);
    assert.deepEqual(await readdir(root), ["inside"]);
    await assert.rejects(
      readFile(join(root, "escape.json"), "utf8"),
      { code: "ENOENT" }
    );

    assert.deepEqual(
      await store.clickedKeys("../../escape", PAGE),
      new Set(["key-1"])
    );
    assert.deepEqual(
      await store.clickedKeys("tab/with\\separators", PAGE),
      new Set(["key-2"])
    );

    const reloaded = new PageJournalStore(directory);
    assert.deepEqual(
      await reloaded.clickedKeys("../../escape", PAGE),
      new Set(["key-1"])
    );
    assert.deepEqual(
      await reloaded.clickedKeys("tab/with\\separators", PAGE),
      new Set(["key-2"])
    );
  });
});
