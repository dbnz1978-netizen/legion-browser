import { randomUUID } from "node:crypto";
import type {
  IntellectSummary,
  OpenIntellectOptions
} from "../../shared/intellects-api.js";
import {
  emptyRightPanelContext,
  type RightPanelContext
} from "../../shared/tab-context.js";
import type { IntellectModuleHost } from "../intellects/module-host.js";
import type { IntellectModuleHostPool } from "../intellects/module-host-pool.js";
import type {
  ModuleHostEvent
} from "../intellects/module-host.js";
import type { IntellectStore } from "../intellects/intellect-store.js";
import type { SavedTabsStore } from "../saved-tabs/saved-tabs-store.js";
import type { TabManager } from "./tab-manager.js";

interface PendingSessionRequest {
  requestId: string;
  sessionId: string | null;
}

export class TabPanelCoordinator {
  private readonly installed = new Map<string, IntellectSummary>();
  private readonly pendingSessionRequests = new Map<
    string,
    PendingSessionRequest
  >();
  private readonly unsubscribeTabsActive: () => void;
  private readonly unsubscribeTabsClosed: () => void;
  private readonly unsubscribeModule: () => void;
  private readonly unsubscribeStore: () => void;
  private readonly unsubscribeSavedTabs: () => void;
  private applyVersion = 0;
  private queue: Promise<void> = Promise.resolve();
  private storeRefreshVersion = 0;
  private cleanupTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(
    private readonly tabs: TabManager,
    private readonly savedTabs: SavedTabsStore,
    private readonly store: IntellectStore,
    private readonly hostPool: IntellectModuleHostPool
  ) {
    this.unsubscribeTabsActive = tabs.onActiveTabChanged(() =>
      this.applyActiveTabContext()
    );
    this.unsubscribeTabsClosed = tabs.onTabClosed((tabId) => {
      this.pendingSessionRequests.delete(tabId);
      this.hostPool.closeTab(tabId);
      this.requestStateCleanup();
    });
    this.unsubscribeModule = hostPool.onStateChanged((event) =>
      this.handleModuleHostEvent(event)
    );
    this.unsubscribeStore = store.onChanged(() => {
      void this.reconcileInstalledModules();
    });
    this.unsubscribeSavedTabs = savedTabs.onChanged(() =>
      this.requestStateCleanup()
    );
  }

  async initialize(): Promise<void> {
    await this.refreshInstalledModules();
    await this.cleanupStateScopes();
    this.applyActiveTabContext();
  }

  async openModule(
    id: string,
    options: OpenIntellectOptions = {}
  ): Promise<void> {
    if (this.disposed) return;
    const summary = await this.findSummary(id);
    if (!summary) throw new Error("Модуль не найден.");
    this.applyVersion++;
    await this.enqueue(async () => {
      if (this.disposed) return;
      const active = this.tabs.getActiveTab();
      if (!active) throw new Error("Нет активной вкладки.");
      const context: RightPanelContext = {
        intellectId: id,
        moduleId: summary.moduleId,
        sessionId: null
      };
      this.tabs.setTabRightPanelContext(active.id, context);
      try {
        const host = await this.ensureHost(
          active.id,
          context,
          options.openSettings === true
        );
        this.setActiveHost(active.id, host);
      } catch (error) {
        this.tabs.setTabRightPanelContext(active.id, emptyRightPanelContext());
        this.hostPool.closeTab(active.id);
        this.hostPool.setActiveTab(null);
        throw error;
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.cleanupTimer) clearTimeout(this.cleanupTimer);
    this.cleanupTimer = null;
    this.unsubscribeTabsActive();
    this.unsubscribeTabsClosed();
    this.unsubscribeModule();
    this.unsubscribeStore();
    this.unsubscribeSavedTabs();
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(
      () => undefined,
      (error: unknown) => {
        console.error("Ошибка синхронизации правой колонки:", error);
      }
    );
    return result;
  }

  private applyActiveTabContext(): void {
    if (this.disposed) return;
    const version = ++this.applyVersion;
    void this.enqueue(async () => {
      if (this.disposed || version !== this.applyVersion) return;
      await this.applyActiveTabContextNow();
    });
  }

  private async applyActiveTabContextNow(): Promise<void> {
    const tab = this.tabs.getActiveTab();
    if (!tab) {
      this.hostPool.setActiveTab(null);
      return;
    }
    const context = this.tabs.getTabRightPanelContext(tab.id);
    if (!context.intellectId) {
      this.pendingSessionRequests.delete(tab.id);
      this.hostPool.setActiveTab(null);
      return;
    }
    const summary = this.installed.get(context.intellectId);
    if (!summary) {
      this.pendingSessionRequests.delete(tab.id);
      this.tabs.setTabRightPanelContext(tab.id, emptyRightPanelContext());
      this.hostPool.closeTab(tab.id);
      this.hostPool.setActiveTab(null);
      return;
    }
    let normalized = context;
    if (context.moduleId !== summary.moduleId) {
      normalized = { ...context, moduleId: summary.moduleId };
      this.tabs.setTabRightPanelContext(tab.id, normalized);
    }

    this.hostPool.setActiveTab(tab.id);
    try {
      const host = await this.ensureHost(tab.id, normalized, false);
      if (this.tabs.getActiveTab()?.id === tab.id) {
        this.hostPool.setActiveTab(tab.id);
      } else {
        host.setActive(false);
      }
    } catch (error) {
      console.error("Не удалось открыть модуль вкладки:", error);
      this.tabs.setTabRightPanelContext(tab.id, emptyRightPanelContext());
      this.hostPool.closeTab(tab.id);
      if (this.tabs.getActiveTab()?.id === tab.id) {
        this.hostPool.setActiveTab(null);
      }
    }
  }

  /**
   * Ensures a module host for the tab. The session request is registered
   * before module loading so that the module's first report cannot be lost.
   */
  private async ensureHost(
    tabId: string,
    context: RightPanelContext,
    openSettings: boolean
  ): Promise<IntellectModuleHost> {
    const intellectId = context.intellectId;
    if (!intellectId) throw new Error("Модуль не выбран.");
    const existing = this.hostPool.get(tabId);
    const requestId = randomUUID();
    const sessionChanged =
      !existing ||
      existing.getInstanceId() !== intellectId ||
      existing.getActiveSessionId() !== context.sessionId;
    if (existing && existing.getInstanceId() === intellectId && !openSettings) {
      this.hostPool.setActiveTab(tabId);
      if (sessionChanged) {
        this.pendingSessionRequests.set(tabId, {
          requestId,
          sessionId: context.sessionId
        });
        existing.selectSession(context.sessionId, requestId);
      } else {
        this.pendingSessionRequests.delete(tabId);
      }
      return existing;
    }

    if (existing) this.hostPool.closeTab(tabId);
    this.pendingSessionRequests.set(tabId, {
      requestId,
      sessionId: context.sessionId
    });
    try {
      return await this.hostPool.openForTab(tabId, intellectId, {
        sessionId: context.sessionId,
        sessionRequestId: requestId,
        openSettings
      });
    } catch (error) {
      this.pendingSessionRequests.delete(tabId);
      throw error;
    }
  }

  private setActiveHost(tabId: string, host: IntellectModuleHost): void {
    if (this.tabs.getActiveTab()?.id === tabId) {
      this.hostPool.setActiveTab(tabId);
    } else {
      host.setActive(false);
    }
  }

  private handleModuleHostEvent(event: ModuleHostEvent): void {
    const current = this.hostPool.get(event.tabId);
    if (!current || current.id !== event.hostId) return;

    if (event.type === "closed") {
      this.hostPool.closeTabIf(event.tabId, event.hostId);
      this.pendingSessionRequests.delete(event.tabId);
      if (!this.tabs.hasTab(event.tabId)) return;
      const context = this.tabs.getTabRightPanelContext(event.tabId);
      if (context.intellectId !== event.instanceId) return;
      this.tabs.setTabRightPanelContext(
        event.tabId,
        emptyRightPanelContext()
      );
      if (this.tabs.getActiveTab()?.id === event.tabId) {
        this.hostPool.setActiveTab(null);
      }
      return;
    }

    if (!this.tabs.hasTab(event.tabId)) return;
    const context = this.tabs.getTabRightPanelContext(event.tabId);
    if (context.intellectId !== event.instanceId) return;

    const pending = this.pendingSessionRequests.get(event.tabId);
    if (event.requestId !== undefined) {
      if (!pending || pending.requestId !== event.requestId) return;
      this.pendingSessionRequests.delete(event.tabId);
    } else if (pending) {
      // A user-driven session change during a pending host request must not
      // overwrite the request marker; the requested report will win.
      return;
    }
    if (context.sessionId === event.sessionId) return;
    this.tabs.setTabRightPanelContext(event.tabId, {
      ...context,
      sessionId: event.sessionId
    });
  }

  private async findSummary(id: string): Promise<IntellectSummary | undefined> {
    const cached = this.installed.get(id);
    if (cached) return cached;
    await this.refreshInstalledModules();
    return this.installed.get(id);
  }

  private async refreshInstalledModules(): Promise<void> {
    const version = ++this.storeRefreshVersion;
    try {
      const summaries = await this.store.list();
      if (version !== this.storeRefreshVersion) return;
      this.installed.clear();
      for (const summary of summaries) this.installed.set(summary.id, summary);
    } catch (error) {
      console.warn("Не удалось обновить список модулей:", error);
    }
  }

  private async reconcileInstalledModules(): Promise<void> {
    await this.refreshInstalledModules();
    const installedIds = new Set(this.installed.keys());
    this.hostPool.closeAllExceptInstanceIds(installedIds);
    const missing = (context: RightPanelContext): boolean =>
      Boolean(context.intellectId && !this.installed.has(context.intellectId));
    const savedChanged = this.savedTabs.clearRightPanelWhere(missing);
    const tempChanged = this.tabs.clearTemporaryContextsWhere(missing);
    for (const [tabId, host] of [...this.installedHostEntries()]) {
      const context = this.tabs.getTabRightPanelContext(tabId);
      if (context.intellectId === host.getInstanceId()) continue;
      this.hostPool.closeTab(tabId);
    }
    if (savedChanged || tempChanged) this.applyActiveTabContext();
  }

  private *installedHostEntries(): Iterable<[string, IntellectModuleHost]> {
    const tabIds = this.tabs.getState().tabs.map((tab) => tab.id);
    for (const tabId of tabIds) {
      const host = this.hostPool.get(tabId);
      if (host) yield [tabId, host];
    }
  }

  private requestStateCleanup(): void {
    if (this.disposed) return;
    if (this.cleanupTimer) return;
    this.cleanupTimer = setTimeout(() => {
      this.cleanupTimer = null;
      void this.cleanupStateScopes().catch((error: unknown) => {
        console.warn("Не удалось очистить состояния модулей вкладок:", error);
      });
    }, 100);
  }

  private async cleanupStateScopes(): Promise<void> {
    const valid = new Set<string>(
      this.savedTabs.list().map((record) => record.id)
    );
    for (const tab of this.tabs.getState().tabs) valid.add(tab.id);
    await this.store.cleanupStateScopes(valid);
  }
}
