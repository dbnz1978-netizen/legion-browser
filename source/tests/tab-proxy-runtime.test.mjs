import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { TabProxyRuntime } = require("../dist/main/proxies/tab-proxy-runtime.js");

function makeRuntime(records) {
  const workingCalls = [];
  const statuses = [];
  const runtime = new TabProxyRuntime({
    proxies: {
      list: () => records.map((record) => ({ ...record })),
      get: (id) => {
        const record = records.find((entry) => entry.id === id);
        return record ? { ...record } : undefined;
      }
    },
    savedTabs: {
      setProxyWorking: (tabId, proxyId) => {
        workingCalls.push({ tabId, proxyId });
      }
    },
    bridges: {
      getRulesFor: async (record) =>
        `${record.type}://${record.host}:${record.port}`
    },
    onStatusChanged: (tabId) => statuses.push(runtime.getStatus(tabId))
  });
  return { runtime, workingCalls, statuses };
}

function makeSession() {
  const calls = [];
  return {
    calls,
    async setProxy(config) {
      calls.push(config);
    },
    async closeAllConnections() {}
  };
}

const recordA = {
  id: "a",
  type: "http",
  host: "a.example",
  port: 8080,
  username: "",
  password: "",
  createdAt: "",
  updatedAt: ""
};
const recordB = {
  id: "b",
  type: "socks5",
  host: "b.example",
  port: 1080,
  username: "",
  password: "",
  createdAt: "",
  updatedAt: ""
};

test("manual proxy is applied and failure does not switch to another", async () => {
  const { runtime, statuses } = makeRuntime([recordA, recordB]);
  const session = makeSession();
  await runtime.syncTab("tab", session, {
    enabled: true,
    mode: "manual",
    proxyId: "a",
    workingProxyId: null
  });
  assert.equal(session.calls.length, 1);
  assert.equal(session.calls[0].mode, "fixed_servers");
  assert.match(session.calls[0].proxyRules, /a\.example:8080/);
  assert.equal(runtime.getStatus("tab"), "connecting");
  assert.equal(
    await runtime.handleFailure("tab", "ERR_PROXY_CONNECTION_FAILED"),
    false
  );
  assert.equal(runtime.getStatus("tab"), "error");
  assert.equal(session.calls.length, 1);
  assert.deepEqual(statuses.slice(-2), ["connecting", "error"]);
  runtime.handleSuccess("tab");
  assert.equal(runtime.getStatus("tab"), "connected");
});

test("any-proxy mode rotates and remembers the successful proxy", async () => {
  const { runtime, workingCalls } = makeRuntime([recordA, recordB]);
  const session = makeSession();
  await runtime.syncTab("tab", session, {
    enabled: true,
    mode: "any",
    proxyId: null,
    workingProxyId: "a"
  });
  assert.match(session.calls[0].proxyRules, /a\.example:8080/);
  assert.equal(
    await runtime.handleFailure("tab", "ERR_SOCKS_CONNECTION_FAILED"),
    true
  );
  assert.equal(session.calls.length, 2);
  assert.match(session.calls[1].proxyRules, /b\.example:1080/);
  assert.equal(runtime.getStatus("tab"), "connecting");
  runtime.handleSuccess("tab");
  assert.equal(runtime.getStatus("tab"), "connected");
  assert.deepEqual(workingCalls, [{ tabId: "tab", proxyId: "b" }]);
});

test("all proxies exhausted stays red and never switches to direct", async () => {
  const { runtime } = makeRuntime([recordA, recordB]);
  const session = makeSession();
  await runtime.syncTab("tab", session, {
    enabled: true,
    mode: "any",
    proxyId: null,
    workingProxyId: "a"
  });
  assert.equal(
    await runtime.handleFailure("tab", "ERR_PROXY_CONNECTION_FAILED"),
    true
  );
  assert.equal(
    await runtime.handleFailure("tab", "ERR_PROXY_CONNECTION_FAILED"),
    false
  );
  assert.equal(runtime.getStatus("tab"), "error");
  assert.equal(session.calls.some((call) => call.mode === "direct"), false);
});

test("site failures do not trigger proxy rotation", async () => {
  const { runtime } = makeRuntime([recordA, recordB]);
  const session = makeSession();
  await runtime.syncTab("tab", session, {
    enabled: true,
    mode: "any",
    proxyId: null,
    workingProxyId: "a"
  });
  assert.equal(await runtime.handleFailure("tab", "ERR_ABORTED"), false);
  assert.equal(session.calls.length, 1);
  assert.equal(runtime.getStatus("tab"), "error");
});
