import assert from "node:assert/strict";
import AdmZip from "adm-zip";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { crc32 } from "node:zlib";

const require = createRequire(import.meta.url);
const { extractModuleArchive } = require(
  "../dist/main/intellects/archive-extractor.js"
);

const manifest = {
  schemaVersion: 1,
  id: "test-module",
  name: "Test",
  version: "1.0.0",
  description: "Тестовый модуль",
  provider: "Test",
  entry: "index.html",
  apiBaseUrl: "https://example.com",
  allowedHosts: ["example.com"],
  auth: { type: "bearer" },
  settings: { label: "Настройки Test" }
};

function makeArchive(rootPrefix = "") {
  const zip = new AdmZip();
  zip.addFile(
    `${rootPrefix}module.json`,
    Buffer.from(JSON.stringify(manifest))
  );
  zip.addFile(
    `${rootPrefix}index.html`,
    Buffer.from("<!doctype html><title>Test</title>")
  );
  zip.addFile(`${rootPrefix}styles/app.css`, Buffer.from("body{}"));
  return zip.toBuffer();
}

test("module archive extracts from root and from a single folder", async () => {
  for (const prefix of ["", "module-root/"]) {
    const directory = await mkdtemp(join(tmpdir(), "legion-module-archive-"));
    try {
      const result = await extractModuleArchive(
        makeArchive(prefix),
        directory
      );
      assert.equal(result.id, "test-module");
      assert.equal(
        await readFile(join(directory, "index.html"), "utf8"),
        "<!doctype html><title>Test</title>"
      );
      assert.equal(
        await readFile(join(directory, "styles", "app.css"), "utf8"),
        "body{}"
      );
      assert.equal(
        JSON.parse(await readFile(join(directory, "module.json"), "utf8")).id,
        "test-module"
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test("module archive rejects path traversal", async () => {
  const directory = await mkdtemp(join(tmpdir(), "legion-module-archive-"));
  try {
    await assert.rejects(
      extractModuleArchive(
        storedZip({
          "module.json": Buffer.from(JSON.stringify(manifest)),
          "index.html": Buffer.from("test"),
          "../outside.txt": Buffer.from("test")
        }),
        directory
      ),
      /Небезопасный путь/
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("packaged DeepSeek archive contains runtime files only", async () => {
  const deepseekManifest = JSON.parse(
    await readFile(
      join(process.cwd(), "src", "modules", "deepseek-chat", "module.json"),
      "utf8"
    )
  );
  const zip = new AdmZip(
    join(
      process.cwd(),
      "..",
      "modules",
      `deepseek-chat-${deepseekManifest.version}.zip`
    )
  );
  const names = zip.getEntries().map((entry) => entry.entryName);
  assert.ok(names.includes("module.json"));
  assert.ok(names.includes("index.html"));
  assert.ok(names.includes("styles/chat.css"));
  assert.ok(names.includes("app.js"));
  assert.ok(names.includes("icons/file-pdf.svg"));
  assert.ok(names.includes("icons/file-audio.svg"));
  assert.ok(names.includes("icons/file-generic.svg"));
  assert.ok(names.includes("icons/deepseek-mark.svg"));
  assert.ok(
    names.filter((name) => name.startsWith("icons/file-")).length >= 16
  );
  assert.ok(!names.some((name) => name.endsWith(".ts")));
  for (const name of names.filter((entry) => entry.endsWith(".js"))) {
    const code = zip.readAsText(name);
    assert.ok(!code.includes("src/shared"), `${name} imports shared runtime`);
    assert.ok(!code.includes("../../shared"), `${name} imports shared runtime`);
  }
});

function storedZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, data] of Object.entries(entries)) {
    const filename = Buffer.from(name, "utf8");
    const checksum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, filename, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(filename.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, filename);
    offset += local.length + filename.length + data.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}
