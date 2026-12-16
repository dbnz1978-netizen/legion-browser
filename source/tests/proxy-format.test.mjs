import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  formatProxyLine,
  normalizeProxyInput,
  parseProxyList
} = require("../dist/main/proxies/proxy-format.js");

test("proxy list parser accepts all supported textual forms", () => {
  const parsed = parseProxyList(
    [
      "http://user:pass@example.com:8080",
      "socks5://user:pass@127.0.0.1:1080",
      "host.example:3128",
      "user:pass@host.example:8000",
      "host.example:8000:user:pass",
      "[2001:db8::1]:1088",
      "https://[2001:db8::2]:8443"
    ].join("\n")
  );
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.entries.length, 7);
  assert.deepEqual(parsed.entries[0], {
    type: "http",
    host: "example.com",
    port: 8080,
    username: "user",
    password: "pass"
  });
  assert.equal(parsed.entries[1].type, "socks5");
  assert.equal(parsed.entries[2].type, "http");
  assert.equal(parsed.entries[2].username, "");
  assert.equal(parsed.entries[3].username, "user");
  assert.equal(parsed.entries[4].password, "pass");
  assert.equal(parsed.entries[5].host, "2001:db8::1");
  assert.equal(parsed.entries[6].type, "https");
  assert.equal(parsed.entries[6].host, "2001:db8::2");
});

test("proxy list parser supports separators and reports line errors", () => {
  const parsed = parseProxyList(
    "http://a.example:1; https://b.example:2, socks4://c.example:3\t socks5://d.example:4\n" +
      "bad-line\n" +
      "host.example:not-a-port\n"
  );
  assert.equal(parsed.entries.length, 4);
  assert.deepEqual(parsed.errors.map((error) => error.line), [2, 3]);
});

test("proxy credentials are URL-decoded and exported back with encoding", () => {
  const input = normalizeProxyInput({
    type: "http",
    host: "example.com",
    port: 8080,
    username: "us@er",
    password: "p:ss"
  });
  const line = formatProxyLine({
    id: "test",
    ...input,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  assert.equal(line, "http://us%40er:p%3Ass@example.com:8080");
  const parsed = parseProxyList(line);
  assert.equal(parsed.errors.length, 0);
  assert.deepEqual(parsed.entries[0], input);
});

test("proxy parser rejects unknown scheme and invalid port", () => {
  const parsed = parseProxyList(
    "ftp://example.com:21\nhost.example:70000\nhttp://host.example:1080/path"
  );
  assert.equal(parsed.entries.length, 0);
  assert.equal(parsed.errors.length, 3);
});
