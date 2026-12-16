import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { TabPanelCoordinator } = require(
  "../dist/main/tabs/tab-panel-coordinator.js"
);
const { emptyRightPanelContext } = require("../dist/shared/tab-context.js");

const summary = { id: "intellect-1", moduleId: "deepseek-chat" };

function createHarness() {
  let activeTabId = null;
  let hostSequence = 0;
  const activeListeners = new Set();
  const closeListeners = new Set();
  const storeListeners = new Set();
  const savedListeners = new Set();
  const tabContexts = new Map();
  const savedContexts = new Map();
  const tabKinds = new Map();
  const cleanupCalls = [];

  const tabs = {
    onActiveTabChanged(listener) {
      activeListeners.add(listener);
      return () => activeListeners.delete(listener);
    },
    onTabClosed(listener) {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
    hasTab(id) {
      return tabKinds.has(id);
    },
    getActiveTab() {
      return activeTabId
        ? { id: activeTabId, kind: tabKinds.get(activeTabId) }
        : undefined;
    },
    getTabRightPanelContext(id) {
      return tabKinds.get(id) === "saved"
        ? (savedContexts.get(id) ?? emptyRightPanelContext())
        : (tabContexts.get(id) ?? emptyRightPanelContext());
    },
    setTabRightPanelContext(id, context) {
      if (tabKinds.get(id) === "saved") savedContexts.set(id, { ...context });
      else tabContexts.set(id, { ...context });
    },
    clearTemporaryContextsWhere(predicate) {
      let changed = false;
      for (const [id, context] of tabContexts) {
        if (tabKinds.get(id) !== "temporary" || !predicate(context)) continue;
        tabContexts.set(id, emptyRightPanelContext());
        changed = true;
      }
      return changed;
    },
    getState() {
      return {
        activeTabId,
        tabs: [...tabKinds.keys()].map((id) => ({ id }))
      };
    }
  };

  const savedTabs = {
    onChanged(listener) {
      savedListeners.add(listener);
      return () => savedListeners.delete(listener);
    },
    list() {
      return [...savedContexts.keys()].map((id) => ({ id }));
    },
    clearRightPanelWhere(predicate) {
      let changed = false;
      for (const [id, context] of savedContexts) {
        if (!predicate(context)) continue;
        savedContexts.set(id, emptyRightPanelContext());
        changed = true;
      }
      return changed;
    }
  };

  const installed = [summary];
  const store = {
    onChanged(listener) {
      storeListeners.add(listener);
      return () => storeListeners.delete(listener);
    },
    async list() {
      return installed;
    },
    async cleanupStateScopes(valid) {
      cleanupCalls.push(new Set(valid));
    }
  };

  const hostPool = {
    defaultSessionId: "default-session",
    actualSessionId: undefined,
    openCalls: [],
    selectCalls: [],
    activeTabId: null,
    hosts: new Map(),
    listeners: new Set(),
    onStateChanged(listener) {
      hostPool.listeners.add(listener);
      return () => hostPool.listeners.delete(listener);
    },
    get(tabId) {
      return hostPool.hosts.get(tabId);
    },
    async openForTab(tabId, instanceId, options = {}) {
      const existing = hostPool.hosts.get(tabId);
      if (existing && existing.instanceId === instanceId) return existing;
      if (existing) hostPool.closeTab(tabId);
      const host = createHost(tabId, instanceId);
      hostPool.hosts.set(tabId, host);
      host.active = hostPool.activeTabId === tabId;
      await host.open(instanceId, options);
      return host;
    },
    setActiveTab(tabId) {
      hostPool.activeTabId = tabId;
      for (const [id, host] of hostPool.hosts) {
        host.active = id === tabId;
      }
    },
    closeTab(tabId) {
      const host = hostPool.hosts.get(tabId);
      if (!host) return;
      hostPool.hosts.delete(tabId);
      host.close();
    },
    closeTabIf(tabId, hostId) {
      const host = hostPool.hosts.get(tabId);
      if (host && host.id === hostId) hostPool.hosts.delete(tabId);
    },
    closeAllExceptInstanceIds(ids) {
      for (const [tabId, host] of [...hostPool.hosts]) {
        if (ids.has(host.instanceId)) continue;
        hostPool.closeTab(tabId);
      }
    }
  };

  function createHost(tabId, initialInstanceId) {
    const host = {
      id: `host-${++hostSequence}`,
      tabId,
      instanceId: initialInstanceId,
      sessionId: null,
      active: false,
      listeners: new Set(),
      onStateChanged(listener) {
        host.listeners.add(listener);
        return () => host.listeners.delete(listener);
      },
      emit(event) {
        const enriched = {
          tabId: host.tabId,
          hostId: host.id,
          instanceId: host.instanceId,
          ...event
        };
        for (const listener of hostPool.listeners) listener(enriched);
      },
      async open(id, options = {}) {
        hostPool.openCalls.push({ tabId, id, options });
        if (host.instanceId && host.instanceId !== id) {
          const previous = host.instanceId;
          host.instanceId = null;
          host.emit({ type: "closed", instanceId: previous });
        }
        host.instanceId = id;
        const requested = options.sessionId;
        const actual =
          requested === undefined
            ? hostPool.defaultSessionId
            : hostPool.actualSessionId === undefined
              ? requested
              : hostPool.actualSessionId;
        host.sessionId = actual;
        host.emit({
          type: "session",
          sessionId: actual,
          requestId: options.sessionRequestId
        });
      },
      selectSession(sessionId, requestId) {
        hostPool.selectCalls.push({ tabId, sessionId, requestId });
        host.sessionId =
          hostPool.actualSessionId === undefined
            ? sessionId
            : hostPool.actualSessionId;
        host.emit({
          type: "session",
          sessionId: host.sessionId,
          requestId
        });
      },
      close() {
        if (host.instanceId === null) return;
        const previous = host.instanceId;
        host.instanceId = null;
        host.sessionId = null;
        host.emit({ type: "closed", instanceId: previous });
      },
      getInstanceId() {
        return host.instanceId;
      },
      getActiveSessionId() {
        return host.sessionId;
      },
      setActive(active) {
        host.active = active;
      }
    };
    return host;
  }

  function addTab(id, kind, context) {
    tabKinds.set(id, kind);
    if (kind === "saved") savedContexts.set(id, { ...context });
    else tabContexts.set(id, { ...context });
  }
  function activate(id) {
    activeTabId = id;
    for (const listener of activeListeners) listener();
  }
  function closeTab(id) {
    tabKinds.delete(id);
    tabContexts.delete(id);
    savedContexts.delete(id);
    for (const listener of closeListeners) listener(id, "temporary");
  }
  function moduleRemoved() {
    installed.length = 0;
    for (const listener of storeListeners) listener();
  }
  function savedChanged() {
    for (const listener of savedListeners) listener();
  }
  return {
    tabs,
    savedTabs,
    store,
    hostPool,
    addTab,
    activate,
    closeTab,
    moduleRemoved,
    savedChanged,
    cleanupCalls
  };
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail("Условие не выполнилось за отведённое время.");
}

const moduleContext = (sessionId) => ({
  intellectId: "intellect-1",
  moduleId: "deepseek-chat",
  sessionId
});

function createCoordinator(harness) {
  return new TabPanelCoordinator(
    harness.tabs,
    harness.savedTabs,
    harness.store,
    harness.hostPool
  );
}

test("startup opens the saved module and records the actual fallback session", async () => {
  const harness = createHarness();
  harness.addTab("saved-tab", "saved", moduleContext("missing-session"));
  harness.activate("saved-tab");
  harness.hostPool.actualSessionId = null;
  const coordinator = createCoordinator(harness);

  await coordinator.initialize();
  await waitFor(() => harness.hostPool.openCalls.length === 1);
  await waitFor(
    () => harness.tabs.getTabRightPanelContext("saved-tab").sessionId === null
  );

  assert.equal(harness.hostPool.openCalls[0].id, "intellect-1");
  assert.equal(
    harness.hostPool.openCalls[0].options.sessionId,
    "missing-session"
  );
  assert.equal(
    harness.tabs.getTabRightPanelContext("saved-tab").sessionId,
    null
  );
  coordinator.dispose();
});

test("each tab gets its own host and switching tab does not reopen a module", async () => {
  const harness = createHarness();
  harness.addTab("tab-a", "saved", moduleContext("session-a"));
  harness.addTab("tab-b", "temporary", moduleContext("session-b"));
  harness.activate("tab-a");
  const coordinator = createCoordinator(harness);
  await coordinator.initialize();
  await waitFor(() => harness.hostPool.openCalls.length === 1);

  harness.activate("tab-b");
  await waitFor(() => harness.hostPool.openCalls.length === 2);
  await waitFor(
    () => harness.tabs.getTabRightPanelContext("tab-b").sessionId === "session-b"
  );

  assert.equal(harness.hostPool.openCalls.length, 2);
  assert.equal(harness.hostPool.get("tab-a").active, false);
  assert.equal(harness.hostPool.get("tab-b").active, true);

  harness.activate("tab-a");
  await waitFor(() => harness.hostPool.activeTabId === "tab-a");
  assert.equal(harness.hostPool.openCalls.length, 2);
  assert.equal(harness.hostPool.get("tab-a").active, true);
  assert.equal(harness.hostPool.get("tab-b").active, false);
  coordinator.dispose();
});

test("opening a module from the manager resets the session and records the new host", async () => {
  const harness = createHarness();
  harness.addTab("tab", "temporary", emptyRightPanelContext());
  harness.activate("tab");
  harness.hostPool.actualSessionId = "default-session";
  const coordinator = createCoordinator(harness);
  await coordinator.initialize();

  await coordinator.openModule("intellect-1");
  await waitFor(
    () =>
      harness.tabs.getTabRightPanelContext("tab").sessionId ===
      "default-session"
  );

  assert.equal(harness.hostPool.openCalls.length, 1);
  assert.deepEqual(harness.tabs.getTabRightPanelContext("tab"), {
    intellectId: "intellect-1",
    moduleId: "deepseek-chat",
    sessionId: "default-session"
  });
  assert.equal(harness.hostPool.get("tab")?.id, "host-1");
  coordinator.dispose();
});

test("closing the module through its manager clears the tab memory", async () => {
  const harness = createHarness();
  harness.addTab("tab", "saved", moduleContext("session-a"));
  harness.activate("tab");
  const coordinator = createCoordinator(harness);
  await coordinator.initialize();
  await waitFor(() => harness.hostPool.openCalls.length === 1);

  harness.hostPool.get("tab").close();
  await waitFor(
    () =>
      harness.tabs.getTabRightPanelContext("tab").intellectId === null
  );
  await waitFor(() => harness.hostPool.get("tab") === undefined);
  assert.deepEqual(
    harness.tabs.getTabRightPanelContext("tab"),
    emptyRightPanelContext()
  );
  coordinator.dispose();
});

test("removing a module clears saved and temporary references", async () => {
  const harness = createHarness();
  harness.addTab("saved", "saved", moduleContext("session-a"));
  harness.addTab("temp", "temporary", moduleContext("session-b"));
  harness.activate("saved");
  const coordinator = createCoordinator(harness);
  await coordinator.initialize();
  await waitFor(() => harness.hostPool.openCalls.length === 1);

  harness.moduleRemoved();
  await waitFor(
    () =>
      harness.tabs.getTabRightPanelContext("saved").intellectId === null &&
      harness.tabs.getTabRightPanelContext("temp").intellectId === null
  );
  assert.deepEqual(
    harness.tabs.getTabRightPanelContext("saved"),
    emptyRightPanelContext()
  );
  assert.deepEqual(
    harness.tabs.getTabRightPanelContext("temp"),
    emptyRightPanelContext()
  );
  assert.equal(harness.hostPool.hosts.size, 0);
  coordinator.dispose();
});

test("closing a temporary tab closes its host and schedules state cleanup", async () => {
  const harness = createHarness();
  harness.addTab("tab", "temporary", moduleContext("session-a"));
  harness.activate("tab");
  const coordinator = createCoordinator(harness);
  await coordinator.initialize();
  await waitFor(() => harness.hostPool.openCalls.length === 1);

  harness.closeTab("tab");
  await waitFor(() => harness.hostPool.hosts.size === 0);
  await waitFor(() => harness.cleanupCalls.length > 1);
  assert.equal(harness.cleanupCalls.at(-1).has("tab"), false);
  coordinator.dispose();
});
