import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createPageTool } = require("../dist/main/tools/page-tool.js");
const { PageAutomationError } = require(
  "../dist/main/browser-automation/page-types.js"
);

const context = {
  windowId: "main",
  tabId: "tab-caller",
  intellectId: "intellect-1",
  moduleId: "deepseek-chat",
  sessionId: "session-1",
  requestId: "request-1"
};
const signal = new AbortController().signal;

function createHarness(overrides = {}) {
  const calls = [];
  const service = {
    snapshot: async (options) => {
      calls.push({ method: "snapshot", options });
      return { tabId: options.tabId, elements: [] };
    },
    click: async (options) => {
      calls.push({ method: "click", options });
      return { clicked: true, dialog: null };
    },
    clickUnseen: async (options) => {
      calls.push({ method: "clickUnseen", options });
      return { clicked: [], skipped: 0, failed: [], truncated: false };
    },
    typeText: async (options) => {
      calls.push({ method: "typeText", options });
      return { typed: true };
    },
    press: async (options) => {
      calls.push({ method: "press", options });
      return { pressed: options.keys };
    },
    mouse: async (options) => {
      calls.push({ method: "mouse", options });
      return { mouse: options.mouseAction };
    },
    cdp: async (options) => {
      calls.push({ method: "cdp", options });
      return { result: true };
    },
    screenshot: async (options) => {
      calls.push({ method: "screenshot", options });
      return {
        path: "C:\\data\\screenshots\\shot.png",
        width: 100,
        height: 50,
        format: "png",
        mimeType: "image/png",
        bytes: 10,
        sha256: "hash",
        mode: options.fullPage ? "full" : "viewport",
        imageBase64: "QUJD"
      };
    },
    ...overrides
  };
  return { calls, tool: createPageTool(service) };
}

test("page snapshot uses the caller tab by default and passes filters", async () => {
  const { calls, tool } = createHarness();
  const result = await tool.execute(
    {
      action: "snapshot",
      match: ["Скачать", "код"],
      role: "link",
      selector: ".download",
      onlyUnseen: true,
      limit: 10
    },
    context,
    signal
  );
  assert.equal(result.ok, true);
  const options = calls[0].options;
  assert.equal(options.tabId, "tab-caller");
  assert.deepEqual(options.match, ["Скачать", "код"]);
  assert.equal(options.role, "link");
  assert.equal(options.selector, ".download");
  assert.equal(options.onlyUnseen, true);
  assert.equal(options.limit, 10);
  assert.equal(options.signal, signal);
});

test("page click passes another tab, target, button and download expectation", async () => {
  const { calls, tool } = createHarness();
  const result = await tool.execute(
    {
      action: "click",
      tabId: "tab-other",
      ref: "p-1",
      key: "stable-key",
      button: "right",
      clickCount: 2,
      modifiers: ["Control", "Shift"],
      expectDownload: true,
      downloadTimeoutMs: 5000
    },
    context,
    signal
  );
  assert.equal(result.ok, true);
  const options = calls[0].options;
  assert.equal(options.tabId, "tab-other");
  assert.equal(options.ref, "p-1");
  assert.equal(options.key, "stable-key");
  assert.equal(options.button, "right");
  assert.equal(options.clickCount, 2);
  assert.deepEqual(options.modifiers, ["Control", "Shift"]);
  assert.equal(options.expectDownload, true);
  assert.equal(options.downloadTimeoutMs, 5000);
  assert.equal(options.signal, signal);
});

test("page click_unseen passes match and batch options", async () => {
  const { calls, tool } = createHarness();
  const result = await tool.execute(
    {
      action: "click_unseen",
      match: "Скачать код",
      max: 10,
      expectDownload: true,
      downloadTimeoutMs: 8000
    },
    context,
    signal
  );
  assert.equal(result.ok, true);
  const options = calls[0].options;
  assert.equal(options.tabId, "tab-caller");
  assert.equal(options.match, "Скачать код");
  assert.equal(options.max, 10);
  assert.equal(options.expectDownload, true);
  assert.equal(options.downloadTimeoutMs, 8000);
});

test("page type, press and cdp map arguments", async () => {
  const { calls, tool } = createHarness();
  await tool.execute(
    { action: "type", ref: "p-1", text: "Иван", clear: true, submit: true },
    context,
    signal
  );
  await tool.execute(
    { action: "press", ref: "p-1", keys: "Control+A", modifiers: ["Shift"] },
    context,
    signal
  );
  await tool.execute(
    {
      action: "cdp",
      method: "Runtime.evaluate",
      params: { expression: "1+1" }
    },
    context,
    signal
  );
  assert.equal(calls[0].options.text, "Иван");
  assert.equal(calls[0].options.clear, true);
  assert.equal(calls[0].options.submit, true);
  assert.equal(calls[1].options.keys, "Control+A");
  assert.deepEqual(calls[1].options.modifiers, ["Shift"]);
  assert.equal(calls[2].options.method, "Runtime.evaluate");
  assert.deepEqual(calls[2].options.params, { expression: "1+1" });
});

test("page reports PAGE_INACTIVE and rejects invalid input", async () => {
  const { tool } = createHarness({
    click: async () => {
      throw new PageAutomationError("PAGE_INACTIVE", "Нужна активная вкладка.");
    }
  });
  await assert.rejects(
    () =>
      tool.execute(
        { action: "click", ref: "p-1" },
        context,
        signal
      ),
    (error) => error.code === "PAGE_INACTIVE"
  );

  await assert.rejects(
    () =>
      tool.execute(
        { action: "mouse", mouseAction: "tap", x: 1, y: 2 },
        context,
        signal
      ),
    (error) => error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => tool.execute({ action: "nope" }, context, signal),
    (error) => error.code === "INVALID_ACTION"
  );
});

test("page screenshot exposes image separately from text data", async () => {
  const { tool } = createHarness();
  const result = await tool.execute(
    { action: "screenshot", fullPage: true, format: "png" },
    context,
    signal
  );
  assert.equal(result.ok, true);
  assert.equal(result.data.imageBase64, undefined);
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].name, "shot.png");
  assert.equal(result.images[0].mimeType, "image/png");
  assert.equal(result.images[0].dataBase64, "QUJD");
  assert.equal(result.data.mode, "full");
});
