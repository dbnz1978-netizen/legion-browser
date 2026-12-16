import assert from "node:assert/strict";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  checkProxy,
  readSocketExact
} = require("../dist/main/proxies/proxy-connect.js");

function record(type, port, username = "", password = "") {
  return {
    id: "proxy",
    type,
    host: "127.0.0.1",
    port,
    username,
    password,
    createdAt: "",
    updatedAt: ""
  };
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

test("HTTP proxy check sends Basic authorization", async (t) => {
  const expected = "Basic " + Buffer.from("user:pass").toString("base64");
  const server = createServer((client) => {
    let buffer = Buffer.alloc(0);
    client.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!buffer.includes("\r\n\r\n")) return;
      const request = buffer.toString("latin1");
      const authorized = request
        .split("\r\n")
        .some((line) => line.toLowerCase() ===
          `proxy-authorization: ${expected.toLowerCase()}`);
      client.write(
        authorized
          ? "HTTP/1.1 200 Connection Established\r\n\r\n"
          : "HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n"
      );
    });
    client.on("error", () => undefined);
  });
  t.after(() => closeServer(server));
  const port = await listen(server);
  assert.equal((await checkProxy(record("http", port, "user", "pass"))).ok, true);
  assert.equal((await checkProxy(record("http", port, "user", "wrong"))).ok, false);
});

test("SOCKS5 proxy check uses username/password authentication", async (t) => {
  const server = createServer(async (client) => {
    try {
      const hello = await readSocketExact(client, 2);
      const methods = await readSocketExact(client, hello[1]);
      assert.equal(hello[0], 5);
      if (!methods.includes(2)) {
        client.end(Buffer.from([5, 0xff]));
        return;
      }
      client.write(Buffer.from([5, 2]));
      const authHead = await readSocketExact(client, 2);
      const username = await readSocketExact(client, authHead[1]);
      const passwordLength = await readSocketExact(client, 1);
      const password = await readSocketExact(client, passwordLength[0]);
      const valid =
        authHead[0] === 1 &&
        username.toString() === "user" &&
        password.toString() === "pass";
      client.write(Buffer.from([1, valid ? 0 : 1]));
      if (!valid) return;
      const request = await readSocketExact(client, 4);
      if (request[3] === 3) {
        const length = await readSocketExact(client, 1);
        await readSocketExact(client, length[0]);
      } else if (request[3] === 1) {
        await readSocketExact(client, 4);
      } else if (request[3] === 4) {
        await readSocketExact(client, 16);
      }
      await readSocketExact(client, 2);
      client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
    } catch {
      client.destroy();
    }
  });
  t.after(() => closeServer(server));
  const port = await listen(server);
  assert.equal(
    (await checkProxy(record("socks5", port, "user", "pass"))).ok,
    true
  );
  assert.equal(
    (await checkProxy(record("socks5", port, "user", "wrong"))).ok,
    false
  );
});

test("SOCKS4 proxy check sends user id and target host", async (t) => {
  const server = createServer((client) => {
    let buffer = Buffer.alloc(0);
    client.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 8) return;
      const userEnd = buffer.indexOf(0, 8);
      if (userEnd < 0) return;
      const hostEnd = buffer.indexOf(0, userEnd + 1);
      if (hostEnd < 0) return;
      const user = buffer.subarray(8, userEnd).toString();
      const host = buffer.subarray(userEnd + 1, hostEnd).toString();
      const valid = buffer[0] === 4 && buffer[1] === 1 &&
        user === "user" && host === "example.com";
      client.write(Buffer.from([0, valid ? 90 : 91, 0, 0, 0, 0, 0, 0]));
    });
    client.on("error", () => undefined);
  });
  t.after(() => closeServer(server));
  const port = await listen(server);
  assert.equal((await checkProxy(record("socks4", port, "user"))).ok, true);
  assert.equal((await checkProxy(record("socks4", port, "wrong"))).ok, false);
});
