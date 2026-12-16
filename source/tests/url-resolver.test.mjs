import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { resolveNavigationInput } = require("../dist/main/navigation/url-resolver.js");

test("empty input does not start navigation", () => {
  assert.equal(resolveNavigationInput("   ", "yandex"), null);
});

test("explicit HTTP and HTTPS URLs are preserved", () => {
  assert.equal(
    resolveNavigationInput("https://example.com/path", "yandex"),
    "https://example.com/path"
  );
  assert.equal(
    resolveNavigationInput("http://example.com", "yandex"),
    "http://example.com/"
  );
});

test("a host without a scheme is opened over HTTPS", () => {
  assert.equal(
    resolveNavigationInput("example.com", "yandex"),
    "https://example.com/"
  );
});

test("plain text is searched through the selected engine", () => {
  assert.equal(
    resolveNavigationInput("hello world", "yandex"),
    "https://yandex.ru/search/?text=hello%20world"
  );
  assert.equal(
    resolveNavigationInput("weather", "google"),
    "https://www.google.com/search?q=weather"
  );
});

test("localhost and local ports are treated as addresses", () => {
  assert.equal(
    resolveNavigationInput("localhost:3000", "yandex"),
    "https://localhost:3000/"
  );
});
