import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { extractFaviconUrlFromHtml, sanitizeFaviconUrl } = require(
  "../dist/main/favicons/favicon-url.js"
);

test("favicon URLs allow only http, https and image data URLs", () => {
  assert.equal(
    sanitizeFaviconUrl(" https://example.com/favicon.ico "),
    "https://example.com/favicon.ico"
  );
  assert.equal(
    sanitizeFaviconUrl("http://example.com/favicon.png"),
    "http://example.com/favicon.png"
  );
  assert.equal(
    sanitizeFaviconUrl("data:image/png;base64,AAAA"),
    "data:image/png;base64,AAAA"
  );
  assert.equal(sanitizeFaviconUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeFaviconUrl("file:///C:/favicon.ico"), null);
  assert.equal(sanitizeFaviconUrl("data:text/html,<script></script>"), null);
  assert.equal(sanitizeFaviconUrl(""), null);
});

test("favicon URL is extracted from an icon link", () => {
  const html = `
    <html><head>
      <link rel="stylesheet" href="/page.css">
      <link rel="shortcut icon" href="/assets/favicon.png">
    </head></html>
  `;
  assert.equal(
    extractFaviconUrlFromHtml(html, "https://example.com/news/page"),
    "https://example.com/assets/favicon.png"
  );
});

test("favicon URL resolves protocol-relative links", () => {
  const html = `<link rel="icon" href="//cdn.example.com/favicon.ico">`;
  assert.equal(
    extractFaviconUrlFromHtml(html, "https://example.com/"),
    "https://cdn.example.com/favicon.ico"
  );
});

test("favicon URL falls back to /favicon.ico when no valid link exists", () => {
  assert.equal(
    extractFaviconUrlFromHtml(
      `<link rel="icon" href="javascript:alert(1)">`,
      "https://example.com/section/page"
    ),
    "https://example.com/favicon.ico"
  );
  assert.equal(
    extractFaviconUrlFromHtml("<html></html>", "http://example.com/"),
    "http://example.com/favicon.ico"
  );
});

test("favicon extraction accepts data image links", () => {
  const html = `<link rel="icon" href="data:image/svg+xml,%3Csvg/%3E">`;
  assert.equal(
    extractFaviconUrlFromHtml(html, "https://example.com/"),
    "data:image/svg+xml,%3Csvg/%3E"
  );
});
