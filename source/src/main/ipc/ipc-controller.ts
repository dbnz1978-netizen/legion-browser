import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { IPC_CHANNELS } from "../../shared/ipc-channels.js";
import type { AppSettings, SidePanelLayout } from "../../shared/browser-api.js";
import { isSearchEngineId } from "../../shared/search-engines.js";
import type { NavigationService } from "../navigation/navigation-service.js";
import type { SettingsPanel } from "../settings-panel/settings-panel.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { SidePanel } from "../side-panel/side-panel.js";
import type { TabManager } from "../tabs/tab-manager.js";
import type { WindowManager } from "../window/window-manager.js";

const REGISTERED_CHANNELS = [
  IPC_CHANNELS.browserGetState,
  IPC_CHANNELS.browserCreateTab,
  IPC_CHANNELS.browserCloseTab,
  IPC_CHANNELS.browserActivateTab,
  IPC_CHANNELS.browserAddActiveTabToSaved,
  IPC_CHANNELS.browserNavigate,
  IPC_CHANNELS.browserGoBack,
  IPC_CHANNELS.browserGoForward,
  IPC_CHANNELS.browserReload,
  IPC_CHANNELS.browserStop,
  IPC_CHANNELS.browserGoHome,
  IPC_CHANNELS.settingsOpen,
  IPC_CHANNELS.settingsClose,
  IPC_CHANNELS.settingsGet,
  IPC_CHANNELS.settingsUpdate,
  IPC_CHANNELS.windowMinimize,
  IPC_CHANNELS.windowToggleMaximize,
  IPC_CHANNELS.windowClose,
  IPC_CHANNELS.sidePanelToggle,
  IPC_CHANNELS.sidePanelSetWidth,
  IPC_CHANNELS.sidePanelSetLeftWidth,
  IPC_CHANNELS.sidePanelGetLayout
];

export class IpcController {
  constructor(
    private readonly windowManager: WindowManager,
    private readonly tabManager: TabManager,
    private readonly navigation: NavigationService,
    private readonly settings: SettingsStore,
    private readonly settingsPanel: SettingsPanel,
    private readonly sidePanel: SidePanel
  ) {}

  register(): void {
    this.tabManager.setStateListener(() => this.publishState());

    ipcMain.handle(IPC_CHANNELS.browserGetState, (event) => {
      this.assertChromeSender(event);
      return this.tabManager.getState();
    });

    ipcMain.handle(IPC_CHANNELS.browserCreateTab, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.tabManager.createTab();
      return this.tabManager.getState();
    });

    ipcMain.handle(IPC_CHANNELS.browserCloseTab, (event, tabId: unknown) => {
      this.assertChromeSender(event);
      this.assertString(tabId, "Идентификатор вкладки");
      this.hideSettings();
      this.tabManager.closeTab(tabId);
      return this.tabManager.getState();
    });

    ipcMain.handle(IPC_CHANNELS.browserActivateTab, (event, tabId: unknown) => {
      this.assertChromeSender(event);
      this.assertString(tabId, "Идентификатор вкладки");
      this.hideSettings();
      this.tabManager.activateTab(tabId);
      return this.tabManager.getState();
    });

    ipcMain.handle(
      IPC_CHANNELS.browserAddActiveTabToSaved,
      async (event) => {
        this.assertChromeSender(event);
        this.hideSettings();
        await this.tabManager.addActiveTabToSavedTabs();
        return this.tabManager.getState();
      }
    );

    ipcMain.handle(IPC_CHANNELS.browserNavigate, (event, input: unknown) => {
      this.assertChromeSender(event);
      this.assertString(input, "Адрес или поисковый запрос");
      this.hideSettings();
      this.navigation.navigate(input);
      return this.tabManager.getState();
    });

    ipcMain.handle(IPC_CHANNELS.browserGoBack, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.navigation.goBack();
      return this.tabManager.getState();
    });

    ipcMain.handle(IPC_CHANNELS.browserGoForward, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.navigation.goForward();
      return this.tabManager.getState();
    });

    ipcMain.handle(IPC_CHANNELS.browserReload, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.navigation.reload();
      return this.tabManager.getState();
    });

    ipcMain.handle(IPC_CHANNELS.browserStop, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.navigation.stop();
      return this.tabManager.getState();
    });

    ipcMain.handle(IPC_CHANNELS.browserGoHome, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.navigation.goHome();
      return this.tabManager.getState();
    });

    ipcMain.handle(IPC_CHANNELS.settingsOpen, async (event) => {
      this.assertChromeSender(event);
      await this.settingsPanel.toggle();
    });

    ipcMain.handle(IPC_CHANNELS.settingsClose, (event) => {
      this.assertChromeOrSettingsSender(event);
      this.settingsPanel.close();
    });

    ipcMain.handle(IPC_CHANNELS.settingsGet, (event) => {
      this.assertSettingsSender(event);
      return this.settings.getSettings();
    });

    ipcMain.handle(IPC_CHANNELS.settingsUpdate, async (event, input: unknown) => {
      this.assertSettingsSender(event);
      const settings = this.parseSettings(input);
      return this.settings.updateSettings(settings);
    });

    ipcMain.handle(IPC_CHANNELS.windowMinimize, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.windowManager.minimizeWindow();
    });

    ipcMain.handle(IPC_CHANNELS.windowToggleMaximize, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.windowManager.toggleMaximizeWindow();
    });

    ipcMain.handle(IPC_CHANNELS.windowClose, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.windowManager.closeWindow();
    });

    ipcMain.handle(IPC_CHANNELS.sidePanelToggle, (event) => {
      this.assertChromeSender(event);
      this.hideSettings();
      this.sidePanel.toggle();
    });

    ipcMain.handle(IPC_CHANNELS.sidePanelSetWidth, (event, width: unknown) => {
      this.assertSidePanelSender(event);
      if (typeof width !== "number" || !Number.isFinite(width)) {
        throw new TypeError("Ширина бокового блока: ожидается число.");
      }
      this.sidePanel.setWidth(width);
    });

    ipcMain.handle(IPC_CHANNELS.sidePanelSetLeftWidth, (event, width: unknown) => {
      this.assertSidePanelSender(event);
      if (typeof width !== "number" || !Number.isFinite(width)) {
        throw new TypeError("Ширина левой колонки: ожидается число.");
      }
      this.sidePanel.setLeftColumnWidth(width);
    });

    ipcMain.handle(IPC_CHANNELS.sidePanelGetLayout, (event): SidePanelLayout => {
      this.assertSidePanelSender(event);
      return { leftColumnWidth: this.windowManager.getPageBounds().width };
    });
  }

  publishState(): void {
    const chrome = this.windowManager.getChromeWebContents();
    if (chrome.isDestroyed()) return;
    chrome.send(IPC_CHANNELS.browserStateChanged, this.tabManager.getState());
  }

  dispose(): void {
    this.tabManager.setStateListener(null);
    for (const channel of REGISTERED_CHANNELS) {
      ipcMain.removeHandler(channel);
    }
  }

  private hideSettings(): void {
    this.settingsPanel.close();
  }

  private assertChromeSender(event: IpcMainInvokeEvent): void {
    if (event.sender !== this.windowManager.getChromeWebContents()) {
      throw new Error("Запрос отклонён: недоверенный источник IPC.");
    }
  }

  private assertSettingsSender(event: IpcMainInvokeEvent): void {
    const settings = this.settingsPanel.getWebContents();
    if (!settings || event.sender !== settings) {
      throw new Error("Запрос отклонён: недоверенный источник IPC.");
    }
  }

  private assertSidePanelSender(event: IpcMainInvokeEvent): void {
    if (event.sender !== this.sidePanel.getWebContents()) {
      throw new Error("Запрос отклонён: недоверенный источник IPC.");
    }
  }

  private assertChromeOrSettingsSender(event: IpcMainInvokeEvent): void {
    const settings = this.settingsPanel.getWebContents();
    if (
      event.sender !== this.windowManager.getChromeWebContents() &&
      event.sender !== settings
    ) {
      throw new Error("Запрос отклонён: недоверенный источник IPC.");
    }
  }

  private parseSettings(input: unknown): AppSettings {
    if (!input || typeof input !== "object") {
      throw new TypeError("Некорректные настройки.");
    }
    const searchEngine = (input as { searchEngine?: unknown }).searchEngine;
    if (!isSearchEngineId(searchEngine)) {
      throw new TypeError("Неизвестная поисковая система.");
    }
    return { searchEngine };
  }

  private assertString(value: unknown, label: string): asserts value is string {
    if (typeof value !== "string") {
      throw new TypeError(`${label}: ожидается строка.`);
    }
  }
}
