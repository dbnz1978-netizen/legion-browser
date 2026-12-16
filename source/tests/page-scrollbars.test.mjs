import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { PAGE_SCROLLBARS_CSS, installPageScrollbars } = require(
  "../dist/main/tabs/page-scrollbars.js"
);

test("PAGE_SCROLLBARS_CSS keeps the unified thin scrollbar palette", () => {
  assert.match(
    PAGE_SCROLLBARS_CSS,
    /\* \{\s*scrollbar-width: thin !important;\s*scrollbar-color: #b8cbe2 transparent !important;/
  );
  assert.match(
    PAGE_SCROLLBARS_CSS,
    /::-webkit-scrollbar \{\s*width: 6px !important;\s*height: 6px !important;/
  );
  assert.match(
    PAGE_SCROLLBARS_CSS,
    /::-webkit-scrollbar-track \{\s*background: transparent !important;/
  );
  assert.match(PAGE_SCROLLBARS_CSS, /border-radius: 999px !important;/);
  assert.match(PAGE_SCROLLBARS_CSS, /background: #b8cbe2 !important;/);
  assert.match(
    PAGE_SCROLLBARS_CSS,
    /::-webkit-scrollbar-thumb:hover \{\s*background: #9db6d5 !important;/
  );
});

function fakeContents(insertCSS) {
  const listeners = new Map();
  return {
    listeners,
    on(event, listener) {
      listeners.set(event, listener);
      return this;
    },
    insertCSS
  };
}

test("installPageScrollbars inserts the CSS on every dom-ready", async () => {
  const inserted = [];
  const contents = fakeContents((css) => {
    inserted.push(css);
    return Promise.resolve("scrollbars");
  });

  installPageScrollbars(contents);
  const onDomReady = contents.listeners.get("dom-ready");
  assert.equal(typeof onDomReady, "function");

  onDomReady();
  onDomReady();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(inserted, [PAGE_SCROLLBARS_CSS, PAGE_SCROLLBARS_CSS]);
});

test("installPageScrollbars ignores rejected and synchronous failures", async () => {
  const rejecting = fakeContents(() => Promise.reject(new Error("destroyed")));
  installPageScrollbars(rejecting);
  rejecting.listeners.get("dom-ready")();

  const throwing = fakeContents(() => {
    throw new Error("destroyed");
  });
  installPageScrollbars(throwing);
  throwing.listeners.get("dom-ready")();

  await new Promise((resolve) => setImmediate(resolve));
});
