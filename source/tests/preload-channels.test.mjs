import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { IPC_CHANNELS } = require("../dist/shared/ipc-channels.js");

test("sandboxed preloads mirror every IPC channel name", async () => {
  const sources = await Promise.all(
    ["index.ts", "module.ts", "saved-tabs.ts", "approval.ts"].map((fileName) =>
      readFile(new URL(`../src/preload/${fileName}`, import.meta.url), "utf8")
    )
  );

  const mirrored = {};
  for (const preloadSource of sources) {
    const channelsBlock = preloadSource.match(
      /const CHANNELS = \{([\s\S]*?)\} as const;/
    );
    assert.ok(channelsBlock, "В preload не найден объект CHANNELS");
    for (const match of channelsBlock[1].matchAll(
      /^\s+(\w+):\s+"([^"]+)",?$/gm
    )) {
      assert.equal(
        mirrored[match[1]],
        undefined,
        `Канал ${match[1]} объявлен в двух preload-файлах`
      );
      mirrored[match[1]] = match[2];
    }
  }

  assert.deepEqual(mirrored, IPC_CHANNELS);
});
