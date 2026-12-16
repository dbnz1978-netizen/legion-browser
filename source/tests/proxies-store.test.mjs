import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const { ProxiesStore } = require("../dist/main/proxies/proxies-store.js");

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), "legion-proxies-"));
  try {
    await run(join(directory, "proxies.json"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("missing proxies file produces an empty list", async () => {
  await withStore(async (file) => {
    const store = new ProxiesStore(file);
    await store.load();
    assert.deepEqual(store.list(), []);
  });
});

test("proxy CRUD persists values and keeps credentials", async () => {
  await withStore(async (file) => {
    const store = new ProxiesStore(file);
    await store.load();
    const created = await store.create({
      type: "socks5",
      host: "proxy.example",
      port: 1080,
      username: "user",
      password: "secret"
    });
    assert.match(created.id, /^[0-9a-f-]{36}$/);
    assert.equal(created.type, "socks5");
    assert.equal(created.host, "proxy.example");
    assert.equal(created.port, 1080);
    assert.equal(created.username, "user");
    assert.equal(created.password, "secret");

    const updated = await store.update(created.id, {
      type: "http",
      host: "new.example",
      port: 8080,
      username: "",
      password: ""
    });
    assert.equal(updated.type, "http");
    assert.equal(updated.host, "new.example");
    assert.equal(updated.port, 8080);
    assert.equal(updated.username, "");
    assert.equal(updated.password, "");
    assert.equal(updated.createdAt, created.createdAt);

    const reloaded = new ProxiesStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.list(), [updated]);
    assert.deepEqual(reloaded.listOptions(), [
      {
        id: updated.id,
        type: "http",
        host: "new.example",
        port: 8080,
        username: ""
      }
    ]);
  });
});

test("proxy store imports, removes many and rejects invalid values", async () => {
  await withStore(async (file) => {
    const store = new ProxiesStore(file);
    await store.load();
    const added = await store.importMany([
      { type: "http", host: "one.example", port: 1 },
      { type: "socks4", host: "two.example", port: 2, username: "id" }
    ]);
    assert.equal(added, 2);
    const records = store.list();
    assert.equal(records.length, 2);
    await store.removeMany([records[0].id]);
    assert.deepEqual(store.list().map((record) => record.host), ["two.example"]);
    await assert.rejects(
      () => store.create({ type: "http", host: "bad host", port: 80 }),
      /Некорректный хост/
    );
    await assert.rejects(
      () => store.create({ type: "http", host: "example.com", port: 70000 }),
      /Порт прокси/
    );
  });
});
