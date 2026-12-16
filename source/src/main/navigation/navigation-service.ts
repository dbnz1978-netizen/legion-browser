import type { TabManager } from "../tabs/tab-manager.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { resolveNavigationInput } from "./url-resolver.js";

export class NavigationService {
  constructor(
    private readonly tabs: TabManager,
    private readonly settings: SettingsStore
  ) {}

  navigate(input: string, tabId?: string): void {
    const tab = tabId ? this.tabs.getTab(tabId) : this.tabs.getActiveTab();
    if (!tab) return;

    const url = resolveNavigationInput(
      input,
      this.settings.getSettings().searchEngine
    );
    if (!url) return;

    tab.loadURL(url);
  }

  goBack(tabId?: string): void {
    (tabId ? this.tabs.getTab(tabId) : this.tabs.getActiveTab())?.goBack();
  }

  goForward(tabId?: string): void {
    (tabId ? this.tabs.getTab(tabId) : this.tabs.getActiveTab())?.goForward();
  }

  reload(tabId?: string): void {
    (tabId ? this.tabs.getTab(tabId) : this.tabs.getActiveTab())?.reload();
  }

  stop(tabId?: string): void {
    (tabId ? this.tabs.getTab(tabId) : this.tabs.getActiveTab())?.stop();
  }

  goHome(): void {
    this.tabs.openHomePage();
  }
}
