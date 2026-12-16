import type { SearchEngineId } from "./search-engines.js";
import type { ProxyConnectionStatus } from "./proxy-api.js";
import type { TabKind } from "./tab-context.js";

export interface AppSettings {
  searchEngine: SearchEngineId;
}

export interface TabViewState {
  id: string;
  kind: TabKind;
  title: string;
  url: string;
  isStartPage: boolean;
  isHomePage: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  faviconUrl: string | null;
  pauseUntil: string | null;
  proxyStatus: ProxyConnectionStatus | null;
}

export interface BrowserViewState {
  tabs: TabViewState[];
  activeTabId: string;
  windowMaximized: boolean;
  sidePanelOpen: boolean;
}

export interface SidePanelLayout {
  leftColumnWidth: number;
}

export interface BrowserApi {
  getState(): Promise<BrowserViewState>;
  createTab(): Promise<BrowserViewState>;
  closeTab(tabId: string): Promise<BrowserViewState>;
  activateTab(tabId: string): Promise<BrowserViewState>;
  addActiveTabToSavedTabs(): Promise<BrowserViewState>;
  navigate(input: string): Promise<BrowserViewState>;
  goBack(): Promise<BrowserViewState>;
  goForward(): Promise<BrowserViewState>;
  reload(): Promise<BrowserViewState>;
  stop(): Promise<BrowserViewState>;
  goHome(): Promise<BrowserViewState>;
  openSettings(): Promise<void>;
  closeSettings(): Promise<void>;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  toggleSidePanel(): Promise<void>;
  setSidePanelWidth(width: number): Promise<void>;
  setLeftColumnWidth(width: number): Promise<void>;
  getSidePanelLayout(): Promise<SidePanelLayout>;
  onSidePanelLayoutChange(callback: (layout: SidePanelLayout) => void): () => void;
  getSettings(): Promise<AppSettings>;
  updateSettings(settings: AppSettings): Promise<AppSettings>;
  onStateChange(callback: (state: BrowserViewState) => void): () => void;
}
