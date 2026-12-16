import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { SiteDelegationService } = require(
  "../dist/main/site-delegation/site-delegation-service.js"
);

const profile = {
  schemaVersion: 1,
  kind: "site-profile",
  id: "chatgpt",
  title: "ChatGPT",
  domains: ["chatgpt.com"],
  input: { selectors: ["textarea[placeholder]"] },
  send: { type: "enter", key: "Enter" },
  answer: { selectors: ["[data-chatgpt-assistant-response]"] },
  timeoutMs: 1500,
  pollMs: 50,
  stableMs: 100
};

function createHarness(overrides = {}) {
  const calls = [];
  const page = {
    snapshot: async (options) => {
      calls.push({ method: "snapshot", options });
      return { elements: [{ ref: "input-1" }] };
    },
    typeText: async (options) => {
      calls.push({ method: "typeText", options });
      return { typed: true };
    },
    press: async (options) => {
      calls.push({ method: "press", options });
      return { pressed: options.keys };
    },
    click: async (options) => {
      calls.push({ method: "click", options });
      return { clicked: true };
    },
    evaluate: async () => {
      calls.push({ method: "evaluate" });
      const count = calls.filter((call) => call.method === "evaluate").length;
      return {
        value:
          count === 1
            ? { count: 0, text: "", generating: false }
            : { count: 1, text: "Привет!", generating: false }
      };
    },
    ...overrides.page
  };
  const registry = {
    loadProfiles: async () => [{ folder: "chatgpt", profile, hasSkill: true }],
    listProfiles: async () => [
      { id: "chatgpt", title: "ChatGPT", domains: ["chatgpt.com"], hasSkill: true }
    ],
    skill: async (key) => ({
      profileId: key,
      skill: "# ChatGPT\nUse site.ask.",
      truncated: false
    }),
    ...overrides.registry
  };
  const tabs = {
    getState: () => ({
      activeTabId: "tab-chatgpt",
      tabs: [{ id: "tab-chatgpt", url: "https://chatgpt.com/" }]
    }),
    activateTab: async (id) => {
      calls.push({ method: "activateTab", id });
    }
  };
  return {
    calls,
    service: new SiteDelegationService({ tabs, page, registry })
  };
}

test("site ask selects profile by caller tab and returns the answer", async () => {
  const { calls, service } = createHarness();
  const result = await service.ask({
    callerTabId: "tab-chatgpt",
    message: "привет"
  });
  assert.equal(result.profileId, "chatgpt");
  assert.equal(result.answer, "Привет!");
  const type = calls.find((call) => call.method === "typeText");
  assert.equal(type.options.text, "привет");
  const press = calls.find((call) => call.method === "press");
  assert.equal(press.options.selector, "textarea[placeholder]");
  assert.equal(press.options.keys, "Enter");
});

test("site skill resolves explicit profile and active tab, rejects unknown explicit profile", async () => {
  const { service } = createHarness();
  const direct = await service.skill({
    callerTabId: "tab-chatgpt",
    profile: "chatgpt"
  });
  assert.equal(direct.skill, "# ChatGPT\nUse site.ask.");
  const byTab = await service.skill({ callerTabId: "tab-chatgpt" });
  assert.equal(byTab.profileId, "chatgpt");
  await assert.rejects(
    () =>
      service.skill({
        callerTabId: "tab-chatgpt",
        profile: "unknown"
      }),
    (error) => error.code === "SITE_PROFILE_NOT_FOUND"
  );
});

test("site ask rejects unknown explicit profile", async () => {
  const { service } = createHarness();
  await assert.rejects(
    () =>
      service.ask({
        callerTabId: "tab-chatgpt",
        profile: "unknown",
        message: "привет"
      }),
    (error) => error.code === "SITE_PROFILE_NOT_FOUND"
  );
});
