import type { AuthInfo, Session } from "electron";
import type {
  ProxyConnectionStatus,
  ProxyRecord,
  TabProxyMode,
  TabProxySettings
} from "../../shared/proxy-api.js";
import type { SavedTabsStore } from "../saved-tabs/saved-tabs-store.js";
import type { ProxiesStore } from "./proxies-store.js";
import type { ProxyBridgeManager } from "./socks-auth-bridge.js";

const BLOCKED_PROXY_RULES = "http://127.0.0.1:1";
const RETRY_ERROR_VISIBLE_MS = 350;

export interface ProxyAuthCredentials {
  username: string;
  password: string;
}

export interface TabProxyRuntimeOptions {
  proxies: ProxiesStore;
  savedTabs: SavedTabsStore;
  bridges: ProxyBridgeManager;
  onStatusChanged: (tabId: string) => void;
}

interface TabProxyState {
  tabId: string;
  session: Session;
  mode: TabProxyMode;
  manualProxyId: string | null;
  workingProxyId: string | null;
  currentProxyId: string | null;
  attempted: Set<string>;
  status: ProxyConnectionStatus;
  blocked: boolean;
  retrying: boolean;
}

export class TabProxyRuntime {
  private readonly states = new Map<string, TabProxyState>();
  private disposed = false;

  constructor(private readonly options: TabProxyRuntimeOptions) {}

  async syncTab(
    tabId: string,
    session: Session,
    config: TabProxySettings
  ): Promise<boolean> {
    if (this.disposed) return false;
    const existing = this.states.get(tabId);
    if (!config.enabled) {
      if (!existing) return false;
      this.states.delete(tabId);
      await setDirectProxy(session);
      this.options.onStatusChanged(tabId);
      return true;
    }

    const manualProxyId = config.mode === "manual" ? config.proxyId : null;
    if (
      existing &&
      existing.mode === config.mode &&
      existing.manualProxyId === manualProxyId
    ) {
      existing.workingProxyId = config.workingProxyId;
      existing.session = session;
      return false;
    }

    const state: TabProxyState = {
      tabId,
      session,
      mode: config.mode,
      manualProxyId,
      workingProxyId: config.workingProxyId,
      currentProxyId: null,
      attempted: new Set(),
      status: "connecting",
      blocked: false,
      retrying: false
    };
    this.states.set(tabId, state);
    await this.resetToInitialProxy(state);
    return true;
  }

  getStatus(tabId: string): ProxyConnectionStatus | null {
    return this.states.get(tabId)?.status ?? null;
  }

  getCredentials(
    tabId: string,
    authInfo: AuthInfo
  ): ProxyAuthCredentials | null {
    if (!authInfo.isProxy) return null;
    const state = this.states.get(tabId);
    if (!state?.currentProxyId) return null;
    const record = this.options.proxies.get(state.currentProxyId);
    if (!record || !record.username && !record.password) return null;
    return {
      username: record.username,
      password: record.password
    };
  }

  handleSuccess(tabId: string): void {
    const state = this.states.get(tabId);
    if (!state || state.blocked || !state.currentProxyId) return;
    state.status = "connected";
    state.blocked = false;
    state.attempted = new Set(
      state.currentProxyId ? [state.currentProxyId] : []
    );
    if (state.mode === "any" && state.currentProxyId) {
      state.workingProxyId = state.currentProxyId;
      this.options.savedTabs.setProxyWorking(tabId, state.currentProxyId);
    }
    this.options.onStatusChanged(tabId);
  }

  async handleFailure(
    tabId: string,
    errorDescription: string
  ): Promise<boolean> {
    const state = this.states.get(tabId);
    if (!state || state.retrying) return false;
    if (!isProxyError(errorDescription)) {
      state.status = "error";
      this.options.onStatusChanged(tabId);
      return false;
    }
    if (state.mode === "manual" || state.blocked) {
      state.status = "error";
      await closeAllConnections(state.session);
      this.options.onStatusChanged(tabId);
      return false;
    }

    state.retrying = true;
    if (state.currentProxyId) state.attempted.add(state.currentProxyId);
    state.status = "error";
    this.options.onStatusChanged(tabId);
    await delay(RETRY_ERROR_VISIBLE_MS);
    if (this.states.get(tabId) !== state) return false;

    try {
      while (true) {
        const candidate = this.pickNextCandidate(state);
        if (!candidate) {
          state.status = "error";
          state.retrying = false;
          await closeAllConnections(state.session);
          this.options.onStatusChanged(tabId);
          return false;
        }
        state.attempted.add(candidate.id);
        try {
          await applyProxyRule(state.session, candidate, this.options.bridges);
          if (this.states.get(tabId) !== state) return false;
          state.currentProxyId = candidate.id;
          state.blocked = false;
          state.status = "connecting";
          state.retrying = false;
          this.options.onStatusChanged(tabId);
          return true;
        } catch {
          state.attempted.add(candidate.id);
        }
      }
    } finally {
      if (this.states.get(tabId) === state && state.status !== "connecting") {
        state.retrying = false;
      }
    }
  }

  async syncProxies(): Promise<string[]> {
    if (this.disposed) return [];
    const affected: string[] = [];
    for (const state of this.states.values()) {
      await this.resetToInitialProxy(state);
      affected.push(state.tabId);
    }
    return affected;
  }

  removeTab(tabId: string): void {
    this.states.delete(tabId);
  }

  dispose(): void {
    this.disposed = true;
    this.states.clear();
  }

  private async resetToInitialProxy(state: TabProxyState): Promise<void> {
    state.attempted.clear();
    state.currentProxyId = null;
    state.blocked = false;
    state.status = "connecting";

    if (state.mode === "manual") {
      const record = state.manualProxyId
        ? this.options.proxies.get(state.manualProxyId)
        : undefined;
      if (!record) {
        await this.block(state);
        return;
      }
      state.attempted.add(record.id);
      try {
        await applyProxyRule(state.session, record, this.options.bridges);
        state.currentProxyId = record.id;
        this.options.onStatusChanged(state.tabId);
      } catch {
        await this.block(state);
      }
      return;
    }

    const records = this.options.proxies.list();
    if (records.length === 0) {
      await this.block(state);
      return;
    }
    const preferred = state.workingProxyId
      ? records.find((record) => record.id === state.workingProxyId)
      : undefined;
    const ordered = [
      ...(preferred ? [preferred] : []),
      ...shuffle(records.filter((record) => record.id !== preferred?.id))
    ];
    for (const record of ordered) {
      state.attempted.add(record.id);
      try {
        await applyProxyRule(state.session, record, this.options.bridges);
        state.currentProxyId = record.id;
        this.options.onStatusChanged(state.tabId);
        return;
      } catch {
        // A bridge could fail to start; try another proxy.
      }
    }
    await this.block(state);
  }

  private pickNextCandidate(state: TabProxyState): ProxyRecord | null {
    const candidates = this.options.proxies
      .list()
      .filter((record) => !state.attempted.has(record.id));
    if (candidates.length === 0) return null;
    return candidates[Math.floor(Math.random() * candidates.length)] ?? null;
  }

  private async block(state: TabProxyState): Promise<void> {
    state.blocked = true;
    state.currentProxyId = null;
    state.status = "error";
    try {
      await state.session.setProxy({
        mode: "fixed_servers",
        proxyRules: BLOCKED_PROXY_RULES,
        proxyBypassRules: ""
      });
      await state.session.closeAllConnections();
    } catch {
      // The tab may already be closing; the error status is still set.
    }
    this.options.onStatusChanged(state.tabId);
  }
}

async function closeAllConnections(session: Session): Promise<void> {
  try {
    await session.closeAllConnections();
  } catch {
    // The tab may already be closing.
  }
}

async function applyProxyRule(
  session: Session,
  record: ProxyRecord,
  bridges: ProxyBridgeManager
): Promise<void> {
  const proxyRules = await bridges.getRulesFor(record);
  await session.setProxy({
    mode: "fixed_servers",
    proxyRules,
    proxyBypassRules: ""
  });
  await session.closeAllConnections();
}

async function setDirectProxy(session: Session): Promise<void> {
  await session.setProxy({ mode: "direct" });
  await session.closeAllConnections();
}

function isProxyError(description: string): boolean {
  const normalized = description.toUpperCase();
  return (
    normalized.includes("PROXY") ||
    normalized.includes("TUNNEL") ||
    normalized.includes("SOCKS")
  );
}

function shuffle<T>(values: T[]): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
