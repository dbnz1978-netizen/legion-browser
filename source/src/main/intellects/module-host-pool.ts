import type { WebContents } from "electron";
import type { OpenIntellectOptions } from "../../shared/intellects-api.js";
import type { WindowManager } from "../window/window-manager.js";
import type { AgentToolService } from "../tools/types.js";
import type { IntellectStore } from "./intellect-store.js";
import {
  IntellectModuleHost,
  type ModuleHostEvent
} from "./module-host.js";

interface PoolEntry {
  host: IntellectModuleHost;
  unsubscribe: () => void;
}

/**
 * Each open tab has its own module WebContentsView and state. The pool owns
 * those hosts, dispatches sender-bound IPC calls, and controls which one is
 * visible for the active tab.
 */
export class IntellectModuleHostPool {
  private readonly entries = new Map<string, PoolEntry>();
  private readonly stateListeners = new Set<(event: ModuleHostEvent) => void>();
  private activeTabId: string | null = null;

  constructor(
    private readonly windowManager: WindowManager,
    private readonly store: IntellectStore,
    private readonly tools: AgentToolService
  ) {}

  onStateChanged(listener: (event: ModuleHostEvent) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  get(tabId: string): IntellectModuleHost | undefined {
    return this.entries.get(tabId)?.host;
  }

  getBySender(sender: WebContents): IntellectModuleHost | null {
    for (const entry of this.entries.values()) {
      if (entry.host.isSender(sender)) return entry.host;
    }
    return null;
  }

  async openForTab(
    tabId: string,
    intellectId: string,
    options: OpenIntellectOptions = {}
  ): Promise<IntellectModuleHost> {
    const existing = this.entries.get(tabId);
    if (existing) {
      if (existing.host.getInstanceId() === intellectId) {
        return existing.host;
      }
      this.closeTab(tabId);
    }

    const host = new IntellectModuleHost(
      this.windowManager,
      this.store,
      tabId,
      this.tools
    );
    const unsubscribe = host.onStateChanged((event) => {
      for (const listener of this.stateListeners) listener(event);
    });
    this.entries.set(tabId, { host, unsubscribe });
    host.setActive(this.activeTabId === tabId);
    try {
      await host.open(intellectId, options);
      return host;
    } catch (error) {
      this.closeTab(tabId);
      throw error;
    }
  }

  setActiveTab(tabId: string | null): void {
    this.activeTabId = tabId;
    for (const [id, entry] of this.entries) {
      entry.host.setActive(id === tabId);
    }
  }

  closeTab(tabId: string): void {
    const entry = this.entries.get(tabId);
    if (!entry) return;
    this.entries.delete(tabId);
    try {
      entry.host.close();
    } finally {
      entry.unsubscribe();
    }
  }

  closeTabIf(tabId: string, hostId: string): void {
    const entry = this.entries.get(tabId);
    if (!entry || entry.host.id !== hostId) return;
    this.entries.delete(tabId);
    entry.unsubscribe();
  }

  closeByInstance(instanceId: string): void {
    for (const [tabId, entry] of [...this.entries]) {
      if (entry.host.getInstanceId() !== instanceId) continue;
      this.closeTab(tabId);
    }
  }

  closeAllExceptInstanceIds(installedIds: Set<string>): void {
    for (const [tabId, entry] of [...this.entries]) {
      const instanceId = entry.host.getInstanceId();
      if (instanceId && installedIds.has(instanceId)) continue;
      this.closeTab(tabId);
    }
  }

  dispose(): void {
    for (const tabId of [...this.entries.keys()]) this.closeTab(tabId);
    this.stateListeners.clear();
  }
}
