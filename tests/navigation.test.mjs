import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { HOME_URL, normalizeAddress } = require("../dist/main/navigation/address-normalizer.js");

test("empty input opens the home page", () => {
  assert.equal(normalizeAddress("   "), HOME_URL);
});

test("explicit HTTP and HTTPS URLs are preserved", () => {
  assert.equal(normalizeAddress("https://example.com/path"), "https://example.com/path");
  assert.equal(normalizeAddress("http://example.com"), "http://example.com/");
});

test("a host without a scheme is opened over HTTPS", () => {
  assert.equal(normalizeAddress("example.com"), "https://example.com/");
});

test("plain text is searched through Yandex", () => {
  assert.equal(
    normalizeAddress("hello world"),
    "https://yandex.ru/search/?text=hello%20world"
  );
});

test("single words are treated as search queries", () => {
  assert.equal(
    normalizeAddress("weather"),
    "https://yandex.ru/search/?text=weather"
  );
});
