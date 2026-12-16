import { randomUUID } from "node:crypto";
import type { WebContents } from "electron";
import type { BrowserViewState, TabViewState } from "../../shared/browser-api.js";
import type {
  RightPanelContext,
  TabKind
} from "../../shared/tab-context.js";
import { emptyRightPanelContext } from "../../shared/tab-context.js";
import type { BrowserIdentity } from "../browser-identity/browser-identity.js";
import {
  DEFAULT_TEMPORARY_DESCRIPTION,
  type BrowserSessionState,
  type BrowserSessionStore,
  type BrowserSessionTab,
  type SavedSessionTab,
  type TemporarySessionTab
} from "../browser-session/browser-session-store.js";
import type { SavedTabsStore } from "../saved-tabs/saved-tabs-store.js";
import type { TabProfileManager } from "../tab-profiles/tab-profile-manager.js";
import type { TabProxySettings } from "../../shared/proxy-api.js";
import type { TabPrivacySettings } from "../../shared/tab-privacy-api.js";
import type { ProxiesStore } from "../proxies/proxies-store.js";
import type { ProxyBridgeManager } from "../proxies/socks-auth-bridge.js";
import { TabProxyRuntime } from "../proxies/tab-proxy-runtime.js";
import type { WindowManager } from "../window/window-manager.js";
import { BrowserTab } from "./browser-tab.js";

export interface TabManagerOptions {
  startPagePath: string;
  startPageUrl: string;
  homePagePath: string;
  homePageUrl: string;
  bootstrapPagePath: string;
  bootstrapPageUrl: string;
  pagePreloadPath: string;
  browserIdentity: BrowserIdentity;
  tabProfiles: TabProfileManager;
  savedTabs: SavedTabsStore;
  browserSession: BrowserSessionStore;
  proxies: ProxiesStore;
  proxyBridges: ProxyBridgeManager;
  getRightPanelWidth: () => number;
  setRightPanelWidth: (width: number) => void;
  onPageFocused: () => void;
  onTabCreated: () => void;
  requestWindowClose: () => void;
}

export class TabManager {
  private readonly tabs: BrowserTab[] = [];
  private readonly temporaryTabs = new Map<string, TemporarySessionTab>();
  private readonly activeTabListeners = new Set<() => void>();
  private readonly tabCloseListeners = new Set<
    (tabId: string, kind: TabKind) => void
  >();
  private activeTabId = "";
  private stateListener: (() => void) | null = null;
  private readonly unsubscribeResize: () => void;
  private readonly unsubscribeSavedTabs: () => void;
  private readonly unsubscribeProxies: () => void;
  private readonly proxyRuntime: TabProxyRuntime;
  private proxyChangeQueue: Promise<void> = Promise.resolve();
  private readonly convertingTabs = new Set<string>();
  private disposed = false;

  constructor(
    private readonly windowManager: WindowManager,
    private readonly options: TabManagerOptions
  ) {
    this.unsubscribeResize = windowManager.onResize(() => this.layout());
    this.unsubscribeSavedTabs = options.savedTabs.onChanged(() => this.notify());
    this.proxyRuntime = new TabProxyRuntime({
      proxies: options.proxies,
      savedTabs: options.savedTabs,
      bridges: options.proxyBridges,
      onStatusChanged: () => this.notify()
    });
    this.unsubscribeProxies = options.proxies.onChanged(() =>
      this.handleProxyListChanged()
    );
  }

  setStateListener(listener: (() => void) | null): void {
    this.stateListener = listener;
  }

  onActiveTabChanged(listener: () => void): () => void {
    this.activeTabListeners.add(listener);
    return () => this.activeTabListeners.delete(listener);
  }

  onTabClosed(listener: (tabId: string, kind: TabKind) => void): () => void {
    this.tabCloseListeners.add(listener);
    return () => this.tabCloseListeners.delete(listener);
  }

  async restore(): Promise<void> {
    if (this.disposed || this.tabs.length > 0) return;
    const session = this.options.browserSession.getState();
    if (session.tabs.length > 0) {
      await this.restoreTabs(session);
      return;
    }
    this.createInitialTab();
  }

  createInitialTab(): void {
    if (this.tabs.length > 0 || this.disposed) return;
    this.createTemporaryTab("start", true);
  }

  createTab(): void {
    if (this.disposed) return;
    this.createTemporaryTab("start", false);
  }

  openNewTab(options: {
    url?: string;
    activate?: boolean;
    copyContext?: boolean;
  } = {}): string {
    if (this.disposed) throw new Error("Приложение закрывается.");
    return this.createTemporaryTabWithOptions({
      page: "start",
      initial: false,
      activate: options.activate === true,
      copyContext: options.copyContext !== false,
      notifyTabCreated: options.activate === true,
      url: options.url
    });
  }

  async openSavedTab(id: string): Promise<boolean> {
    if (this.disposed) return false;
    const record = this.options.savedTabs.get(id);
    if (!record) return false;

    const existing = this.tabs.find((tab) => tab.id === id);
    if (existing) {
      this.activateTab(id);
      const state = existing.getState();
      if (state.isStartPage || state.isHomePage) {
        existing.loadURL(record.url);
      }
      return true;
    }

    const tab = this.createBrowserTab({
      id: record.id,
      kind: "saved",
      initialTitle: record.title,
      privacy: record.privacy,
      webRtcProtected: record.proxy.enabled
    });
    this.tabs.push(tab);
    this.windowManager.addPageView(tab.view);
    this.showOnly(tab);
    this.activeTabId = tab.id;
    this.applyActiveRightPanelWidth();
    await this.proxyRuntime.syncTab(
      tab.id,
      tab.webContents.session,
      record.proxy
    );
    if (!this.tabs.includes(tab)) return false;
    tab.loadURL(record.url);
    this.afterActiveTabChanged();
    this.options.onTabCreated();
    return true;
  }

  async handleSavedTabUpdate(
    id: string,
    before: { url: string },
    after: {
      url: string;
      proxy: TabProxySettings;
      privacy: TabPrivacySettings;
    }
  ): Promise<void> {
    const tab = this.tabs.find(
      (candidate) => candidate.id === id && candidate.kind === "saved"
    );
    if (!tab) return;
    const proxyChanged = await this.proxyRuntime.syncTab(
      tab.id,
      tab.webContents.session,
      after.proxy
    );
    if (!this.tabs.includes(tab)) return;
    const privacyChanged = await tab.updatePrivacy(
      after.privacy,
      after.proxy.enabled
    );
    if (!this.tabs.includes(tab)) return;
    if (proxyChanged || privacyChanged) {
      const current = tab.getState().url;
      const target = before.url !== after.url
        ? after.url
        : isWebUrl(current)
          ? current
          : after.url;
      tab.loadURL(target);
      return;
    }
    if (before.url !== after.url) tab.loadURL(after.url);
  }

  loadSavedTabUrl(id: string, url: string): void {
    const tab = this.tabs.find(
      (candidate) => candidate.id === id && candidate.kind === "saved"
    );
    if (tab) tab.loadURL(url);
  }

  openHomePage(): void {
    if (this.disposed) return;
    const active = this.getActiveTab();
    if (active?.kind === "saved") {
      const existing = this.tabs.find(
        (tab) => tab.kind === "temporary" && tab.getState().isHomePage
      );
      if (existing) {
        this.activateTab(existing.id);
        return;
      }
      this.createTemporaryTab("home", false);
      return;
    }
    if (active) {
      if (!active.getState().isHomePage) active.loadHomePage();
      this.persistSession();
      return;
    }
    this.createTemporaryTab("home", false);
  }

  closeTab(tabId: string): void {
    const index = this.tabs.findIndex((tab) => tab.id === tabId);
    if (index < 0) return;

    const wasActive = this.activeTabId === tabId;
    const [tab] = this.tabs.splice(index, 1);
    const closedKind = tab.kind;
    this.windowManager.removePageView(tab.view);
    tab.destroy();
    this.proxyRuntime.removeTab(tab.id);
    if (tab.kind === "temporary") {
      this.temporaryTabs.delete(tab.id);
      void this.options.tabProfiles
        .retireProfile(tab.id, { wasOpen: true })
        .catch((error: unknown) => {
          console.warn("Не удалось очистить профиль временной вкладки:", error);
        });
    }

    if (wasActive) {
      if (this.tabs.length > 0) {
        const nextTab = this.tabs[Math.min(index, this.tabs.length - 1)];
        this.activeTabId = nextTab.id;
        this.applyActiveRightPanelWidth();
        for (const candidate of this.tabs) {
          candidate.setVisible(candidate.id === nextTab.id);
        }
      } else {
        this.activeTabId = "";
      }
    }

    this.notify();
    this.persistSession();
    for (const listener of this.tabCloseListeners) listener(tabId, closedKind);
    if (wasActive && this.tabs.length > 0) this.emitActiveTabChanged();
    if (this.tabs.length === 0) this.options.requestWindowClose();
  }

  activateTab(tabId: string): void {
    if (tabId === this.activeTabId) return;
    const nextTab = this.tabs.find((tab) => tab.id === tabId);
    if (!nextTab) return;

    this.showOnly(nextTab);
    this.activeTabId = tabId;
    this.applyActiveRightPanelWidth();
    this.notify();
    this.persistSession();
    this.emitActiveTabChanged();
  }

  getActiveTab(): BrowserTab | undefined {
    return this.tabs.find((tab) => tab.id === this.activeTabId);
  }

  getActiveTabKind(): TabKind | null {
    return this.getActiveTab()?.kind ?? null;
  }

  getTabKind(tabId: string): TabKind | null {
    return this.tabs.find((tab) => tab.id === tabId)?.kind ?? null;
  }

  getRightPanelWidth(): number {
    return this.options.getRightPanelWidth();
  }

  handleRightPanelWidthChanged(width: number): void {
    const active = this.getActiveTab();
    if (!active || active.kind !== "saved") return;
    this.options.savedTabs.setRightPanelWidth(active.id, width);
  }

  async addActiveTabToSavedTabs(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab) throw new Error("Нет активной вкладки.");
    await this.saveTabToSavedTabs(tab.id);
  }

  async saveTabToSavedTabs(tabId: string): Promise<void> {
    const tab = this.getTab(tabId);
    if (!tab) throw new Error("Вкладка не найдена.");
    if (tab.kind === "saved") return;
    if (this.convertingTabs.has(tab.id)) return;

    const state = tab.getState();
    if (
      state.isStartPage ||
      state.isHomePage ||
      !isWebUrl(state.url)
    ) {
      throw new Error(
        "Служебную страницу нельзя добавить в «Мои вкладки»."
      );
    }
    const temporary = this.temporaryTabs.get(tab.id);
    if (!temporary) throw new Error("Временная вкладка не найдена.");

    this.convertingTabs.add(tab.id);
    try {
      const title = savedTabTitle(state.title, state.url);
      const record = await this.options.savedTabs.create(
        {
          title,
          url: state.url,
          description: ""
        },
        {
          id: tab.id,
          rightPanel: cloneRightPanel(temporary.rightPanel),
          rightPanelWidth: this.options.getRightPanelWidth(),
          pauseUntil: null,
          faviconUrl: state.faviconUrl
        }
      );
      if (!this.tabs.includes(tab)) {
        await this.options.savedTabs.remove(record.id);
        return;
      }
      this.temporaryTabs.delete(tab.id);
      tab.kind = "saved";
      this.notify();
      this.persistSession();
    } finally {
      this.convertingTabs.delete(tab.id);
    }
  }

  hasTab(tabId: string): boolean {
    return this.tabs.some((tab) => tab.id === tabId);
  }

  getTab(tabId: string): BrowserTab | undefined {
    return this.tabs.find((tab) => tab.id === tabId);
  }

  getOpenTabIds(): string[] {
    return this.tabs.map((tab) => tab.id);
  }

  getTabState(tabId: string): TabViewState | null {
    const tab = this.getTab(tabId);
    return tab ? this.getTabViewState(tab) : null;
  }

  getActiveRightPanelContext(): RightPanelContext {
    const active = this.getActiveTab();
    return active
      ? this.getTabRightPanelContext(active.id)
      : emptyRightPanelContext();
  }

  getTabRightPanelContext(tabId: string): RightPanelContext {
    const tab = this.tabs.find((candidate) => candidate.id === tabId);
    if (!tab) return emptyRightPanelContext();
    if (tab.kind === "saved") {
      return (
        this.options.savedTabs.get(tabId)?.rightPanel ?? emptyRightPanelContext()
      );
    }
    return (
      this.temporaryTabs.get(tabId)?.rightPanel ?? emptyRightPanelContext()
    );
  }

  setTabRightPanelContext(
    tabId: string,
    context: RightPanelContext
  ): void {
    const tab = this.tabs.find((candidate) => candidate.id === tabId);
    if (!tab) return;
    const copy = cloneRightPanel(context);
    if (tab.kind === "saved") {
      this.options.savedTabs.setRightPanel(tabId, copy);
      return;
    }
    const temporary = this.temporaryTabs.get(tabId);
    if (!temporary) return;
    temporary.rightPanel = copy;
    temporary.updatedAt = new Date().toISOString();
    this.persistSession();
  }

  clearTemporaryContextsWhere(
    predicate: (context: RightPanelContext) => boolean
  ): boolean {
    let changed = false;
    for (const temporary of this.temporaryTabs.values()) {
      if (!predicate(temporary.rightPanel)) continue;
      temporary.rightPanel = emptyRightPanelContext();
      temporary.updatedAt = new Date().toISOString();
      changed = true;
    }
    if (changed) this.persistSession();
    return changed;
  }

  getPageWebContents(): WebContents[] {
    return this.tabs.map((tab) => tab.webContents);
  }

  getState(): BrowserViewState {
    return {
      activeTabId: this.activeTabId,
      tabs: this.tabs.map((tab) => this.getTabViewState(tab)),
      windowMaximized: this.windowManager.isMaximized(),
      sidePanelOpen: this.windowManager.isSidePanelOpen()
    };
  }

  layout(): void {
    for (const tab of this.tabs) {
      this.windowManager.setPageViewBounds(tab.view);
    }
  }

  async flushSession(): Promise<void> {
    this.persistSession();
    await this.options.browserSession.flush();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeResize();
    this.unsubscribeSavedTabs();
    this.unsubscribeProxies();
    this.proxyRuntime.dispose();
    for (const tab of this.tabs) {
      this.windowManager.removePageView(tab.view);
      tab.destroy();
    }
    this.tabs.length = 0;
    this.temporaryTabs.clear();
    this.activeTabListeners.clear();
    this.tabCloseListeners.clear();
    this.activeTabId = "";
    this.stateListener = null;
  }

  private createTemporaryTab(
    page: "start" | "home",
    initial: boolean
  ): void {
    this.createTemporaryTabWithOptions({
      page,
      initial,
      activate: true,
      copyContext: true,
      notifyTabCreated: !initial
    });
  }

  private createTemporaryTabWithOptions(options: {
    page: "start" | "home";
    initial: boolean;
    activate: boolean;
    copyContext: boolean;
    notifyTabCreated: boolean;
    url?: string;
  }): string {
    const contextBefore = options.copyContext
      ? this.getActiveRightPanelContext()
      : {
          intellectId: null,
          moduleId: null,
          sessionId: null
        };
    const id = randomUUID();
    const now = new Date().toISOString();
    const tab = this.createBrowserTab({
      id,
      kind: "temporary",
      initialTitle: options.page === "home" ? "Мои вкладки" : "Новая вкладка"
    });
    this.temporaryTabs.set(id, {
      id,
      kind: "temporary",
      title: tab.getState().title,
      url: options.url ?? (options.page === "home"
        ? this.options.homePageUrl
        : this.options.startPageUrl),
      description: DEFAULT_TEMPORARY_DESCRIPTION,
      rightPanel: cloneRightPanel(contextBefore),
      createdAt: now,
      updatedAt: now
    });
    this.tabs.push(tab);
    this.windowManager.addPageView(tab.view);
    if (options.activate) {
      this.showOnly(tab);
      this.activeTabId = id;
      this.applyActiveRightPanelWidth();
    } else {
      tab.setVisible(false);
    }
    if (options.url) tab.loadURL(options.url);
    else if (options.page === "home") tab.loadHomePage();
    else tab.loadStartPage();
    if (options.activate) {
      this.afterActiveTabChanged();
      if (options.notifyTabCreated) this.options.onTabCreated();
    } else {
      this.notify();
      this.persistSession();
    }
    return id;
  }

  private createBrowserTab(options: {
    id: string;
    kind: TabKind;
    initialTitle?: string;
    privacy?: TabPrivacySettings;
    webRtcProtected?: boolean;
  }): BrowserTab {
    const partition = this.options.tabProfiles.prepareSession(options.id);
    let tab: BrowserTab;
    tab = new BrowserTab({
      id: options.id,
      kind: options.kind,
      startPagePath: this.options.startPagePath,
      startPageUrl: this.options.startPageUrl,
      homePagePath: this.options.homePagePath,
      homePageUrl: this.options.homePageUrl,
      bootstrapPagePath: this.options.bootstrapPagePath,
      bootstrapPageUrl: this.options.bootstrapPageUrl,
      partition,
      pagePreloadPath: this.options.pagePreloadPath,
      browserIdentity: this.options.browserIdentity,
      initialTitle: options.initialTitle,
      onStateChanged: () => this.handleTabStateChanged(tab),
      onPageFocused: () => this.options.onPageFocused(),
      onDidFailLoad: (_errorCode, errorDescription, validatedURL) => {
        void this.handleTabLoadFailure(options.id, errorDescription, validatedURL);
      },
      onDidNavigate: (url, httpResponseCode) => {
        this.handleTabDidNavigate(options.id, url, httpResponseCode);
      },
      getProxyCredentials: (authInfo) =>
        this.proxyRuntime.getCredentials(options.id, authInfo),
      privacy: options.privacy,
      webRtcProtected: options.webRtcProtected
    });
    return tab;
  }

  private async restoreTabs(session: BrowserSessionState): Promise<void> {
    const pendingLoads: Array<{ tab: BrowserTab; url: string }> = [];
    for (const entry of session.tabs) {
      if (entry.kind === "saved") {
        const saved = this.options.savedTabs.get(entry.id);
        if (!saved) continue;
        const tab = this.createBrowserTab({
          id: saved.id,
          kind: "saved",
          initialTitle: entry.title || saved.title,
          privacy: saved.privacy,
          webRtcProtected: saved.proxy.enabled
        });
        this.tabs.push(tab);
        this.windowManager.addPageView(tab.view);
        pendingLoads.push({ tab, url: entry.url || saved.url });
      } else {
        const temporary: TemporarySessionTab = {
          ...entry,
          rightPanel: cloneRightPanel(entry.rightPanel),
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt
        };
        this.temporaryTabs.set(temporary.id, temporary);
        const tab = this.createBrowserTab({
          id: temporary.id,
          kind: "temporary",
          initialTitle: temporary.title || "Новая вкладка"
        });
        this.tabs.push(tab);
        this.windowManager.addPageView(tab.view);
        pendingLoads.push({ tab, url: temporary.url });
      }
    }

    if (this.tabs.length === 0) {
      this.createInitialTab();
      return;
    }

    const activeId = this.tabs.some((tab) => tab.id === session.activeTabId)
      ? session.activeTabId!
      : this.tabs[0].id;
    this.activeTabId = activeId;
    for (const candidate of this.tabs) {
      candidate.setVisible(candidate.id === activeId);
    }
    this.applyActiveRightPanelWidth();
    for (const { tab } of pendingLoads) {
      if (tab.kind !== "saved") continue;
      const saved = this.options.savedTabs.get(tab.id);
      if (saved) {
        await this.proxyRuntime.syncTab(
          tab.id,
          tab.webContents.session,
          saved.proxy
        );
      }
    }
    for (const { tab, url } of pendingLoads) this.loadSavedOrWebPage(tab, url);
    this.notify();
    this.persistSession();
    this.emitActiveTabChanged();
  }

  private loadSavedOrWebPage(tab: BrowserTab, url: string): void {
    if (url === this.options.startPageUrl) {
      tab.loadStartPage();
      return;
    }
    if (url === this.options.homePageUrl) {
      tab.loadHomePage();
      return;
    }
    if (isWebUrl(url)) {
      tab.loadURL(url);
      return;
    }
    if (tab.kind === "saved") {
      const saved = this.options.savedTabs.get(tab.id);
      if (saved) tab.loadURL(saved.url);
      else tab.loadStartPage();
      return;
    }
    const temporary = this.temporaryTabs.get(tab.id);
    if (temporary && isWebUrl(temporary.url)) tab.loadURL(temporary.url);
    else tab.loadStartPage();
  }

  private showOnly(active: BrowserTab): void {
    for (const candidate of this.tabs) {
      candidate.setVisible(candidate.id === active.id);
    }
  }

  private handleTabStateChanged(tab: BrowserTab): void {
    const state = tab.getState();
    if (tab.kind === "temporary") {
      const temporary = this.temporaryTabs.get(tab.id);
      if (temporary) {
        if (temporary.title !== state.title || temporary.url !== state.url) {
          temporary.title = state.title;
          temporary.url = state.url;
          temporary.updatedAt = new Date().toISOString();
        }
      }
    } else if (state.faviconUrl) {
      const saved = this.options.savedTabs.get(tab.id);
      if (saved && saved.faviconUrl !== state.faviconUrl) {
        this.options.savedTabs.setFavicon(tab.id, state.faviconUrl);
      }
    }
    this.notify();
    this.persistSession();
  }

  private persistSession(): void {
    const tabs: BrowserSessionTab[] = [];
    for (const tab of this.tabs) {
      const state = tab.getState();
      if (tab.kind === "saved") {
        const saved: SavedSessionTab = {
          id: tab.id,
          kind: "saved",
          title: state.title,
          url: state.url
        };
        tabs.push(saved);
      } else {
        const temporary = this.temporaryTabs.get(tab.id);
        if (temporary) {
          tabs.push({
            ...temporary,
            title: state.title,
            url: state.url,
            rightPanel: cloneRightPanel(temporary.rightPanel)
          });
        }
      }
    }
    this.options.browserSession.replace({
      activeTabId: this.activeTabId || null,
      tabs
    });
  }

  private afterActiveTabChanged(): void {
    this.notify();
    this.persistSession();
    this.emitActiveTabChanged();
  }

  private emitActiveTabChanged(): void {
    for (const listener of this.activeTabListeners) listener();
  }

  private notify(): void {
    if (!this.disposed) this.stateListener?.();
  }

  private applyActiveRightPanelWidth(): void {
    const active = this.getActiveTab();
    if (!active || active.kind !== "saved") return;
    const record = this.options.savedTabs.get(active.id);
    if (!record) return;
    this.options.setRightPanelWidth(record.rightPanelWidth);
  }

  private getTabViewState(tab: BrowserTab): TabViewState {
    const state = tab.getState();
    if (tab.kind !== "saved") return state;
    const record = this.options.savedTabs.get(tab.id);
    return {
      ...state,
      pauseUntil: record?.pauseUntil ?? null,
      proxyStatus: this.proxyRuntime.getStatus(tab.id)
    };
  }

  private async handleTabLoadFailure(
    tabId: string,
    errorDescription: string,
    validatedURL: string
  ): Promise<void> {
    if (!isWebUrl(validatedURL)) return;
    const tab = this.tabs.find(
      (candidate) => candidate.id === tabId && candidate.kind === "saved"
    );
    if (!tab) return;
    const retry = await this.proxyRuntime.handleFailure(
      tabId,
      errorDescription
    );
    if (!retry || !this.tabs.includes(tab)) return;
    tab.loadURL(validatedURL);
  }

  private handleTabDidNavigate(
    tabId: string,
    url: string,
    httpResponseCode: number
  ): void {
    if (!isWebUrl(url) || httpResponseCode <= 0) return;
    const tab = this.tabs.find(
      (candidate) => candidate.id === tabId && candidate.kind === "saved"
    );
    if (!tab) return;
    if (httpResponseCode === 407) {
      void this.handleTabProxyAuthFailure(tab, url);
      return;
    }
    this.proxyRuntime.handleSuccess(tabId);
  }

  private async handleTabProxyAuthFailure(
    tab: BrowserTab,
    url: string
  ): Promise<void> {
    const retry = await this.proxyRuntime.handleFailure(
      tab.id,
      "ERR_PROXY_AUTH_UNSUPPORTED"
    );
    if (!retry || !this.tabs.includes(tab)) return;
    tab.loadURL(url);
  }

  private handleProxyListChanged(): void {
    this.proxyChangeQueue = this.proxyChangeQueue
      .then(async () => {
        if (this.disposed) return;
        const affected = await this.proxyRuntime.syncProxies();
        for (const tabId of affected) {
          const tab = this.tabs.find(
            (candidate) => candidate.id === tabId && candidate.kind === "saved"
          );
          if (!tab) continue;
          const current = tab.getState();
          if (isWebUrl(current.url)) {
            tab.loadURL(current.url);
          } else {
            const saved = this.options.savedTabs.get(tabId);
            if (saved) tab.loadURL(saved.url);
          }
        }
      })
      .catch((error: unknown) => {
        console.warn("Не удалось применить изменения списка прокси:", error);
      });
  }
}

function cloneRightPanel(context: RightPanelContext): RightPanelContext {
  return { ...context };
}

function isWebUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function savedTabTitle(title: string, url: string): string {
  const trimmed = title.trim();
  if (trimmed && trimmed !== "Новая вкладка") return trimmed.slice(0, 120);
  try {
    return (new URL(url).host || url).slice(0, 120);
  } catch {
    return url.slice(0, 120);
  }
}
