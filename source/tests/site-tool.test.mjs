import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createSiteTool } = require("../dist/main/tools/site-tool.js");
const { SiteDelegationError } = require(
  "../dist/main/site-delegation/site-profile.js"
);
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
    listProfiles: async () => {
      calls.push({ method: "profiles" });
      return [
        {
          id: "chatgpt",
          title: "ChatGPT",
          domains: ["chatgpt.com"],
          hasSkill: true
        }
      ];
    },
    ask: async (options) => {
      calls.push({ method: "ask", options });
      return {
        profileId: options.profile ?? "chatgpt",
        tabId: options.tabId ?? "tab-chat",
        answer: "Привет!",
        elapsedMs: 123
      };
    },
    skill: async (options) => {
      calls.push({ method: "skill", options });
      return { profileId: options.profile ?? "chatgpt", skill: "Use site.ask.", truncated: false };
    },
    ...overrides
  };
  return { calls, tool: createSiteTool(service) };
}

test("site profiles action returns profiles", async () => {
  const { calls, tool } = createHarness();
  const result = await tool.execute({ action: "profiles" }, context, signal);
  assert.equal(result.ok, true);
  assert.equal(result.data[0].id, "chatgpt");
  assert.deepEqual(calls.map((call) => call.method), ["profiles"]);
});

test("site ask forwards caller, profile, tab and timeout", async () => {
  const { calls, tool } = createHarness();
  const result = await tool.execute(
    {
      action: "ask",
      message: "привет",
      profile: "chatgpt",
      tabId: "tab-chat",
      timeoutMs: 15000
    },
    context,
    signal
  );
  assert.equal(result.ok, true);
  assert.equal(result.data.answer, "Привет!");
  const call = calls.find((item) => item.method === "ask");
  assert.equal(call.options.callerTabId, "tab-caller");
  assert.equal(call.options.message, "привет");
  assert.equal(call.options.profile, "chatgpt");
  assert.equal(call.options.tabId, "tab-chat");
  assert.equal(call.options.timeoutMs, 15000);
  assert.equal(call.options.signal, signal);
});

test("site skill returns site instructions", async () => {
  const { calls, tool } = createHarness();
  const result = await tool.execute(
    { action: "skill", profile: "chatgpt" },
    context,
    signal
  );
  assert.equal(result.ok, true);
  assert.equal(result.data.profileId, "chatgpt");
  assert.match(result.data.skill, /site\.ask/);
  const call = calls.find((item) => item.method === "skill");
  assert.equal(call.options.callerTabId, "tab-caller");
  assert.equal(call.options.profile, "chatgpt");
});

test("site tool rejects invalid input and reports site errors", async () => {
  const { tool } = createHarness();
  await assert.rejects(
    () => tool.execute({ action: "ask" }, context, signal),
    (error) => error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => tool.execute({ action: "bogus" }, context, signal),
    (error) => error.code === "INVALID_ACTION"
  );
  const failed = createHarness({
    ask: async () => {
      throw new SiteDelegationError("SITE_TIMEOUT", "Ответ не получен.");
    }
  });
  await assert.rejects(
    () =>
      failed.tool.execute(
        { action: "ask", message: "привет" },
        context,
        signal
      ),
    (error) => error.code === "SITE_TIMEOUT"
  );
});

test("site tool maps page cancellation to CANCELLED", async () => {
  const { tool } = createHarness({
    ask: async () => {
      throw new PageAutomationError("CANCELLED", "Действие отменено.");
    }
  });
  await assert.rejects(
    () =>
      tool.execute(
        { action: "ask", message: "привет" },
        context,
        signal
      ),
    (error) => error.code === "CANCELLED"
  );
});
