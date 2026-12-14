import { ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import type { BrowserState } from "../../shared/browser-api.js";
import { IPC_CHANNELS } from "../../shared/ipc-channels.js";
import { BrowserService } from "../browser/browser-service.js";
import { NavigationService } from "../navigation/navigation-service.js";
import { UpdateKeyStore } from "../modules/updater/update-key-store.js";

const REGISTERED_CHANNELS = [
  IPC_CHANNELS.getState,
  IPC_CHANNELS.navigate,
  IPC_CHANNELS.goBack,
  IPC_CHANNELS.goForward,
  IPC_CHANNELS.reload,
  IPC_CHANNELS.goHome,
  IPC_CHANNELS.getUpdateKeyStatus,
  IPC_CHANNELS.saveUpdateKey,
  IPC_CHANNELS.clearUpdateKey,
  IPC_CHANNELS.setSettingsExpanded
];

export class IpcController {
  constructor(
    private readonly toolbarContents: WebContents,
    private readonly navigation: NavigationService,
    private readonly browser: BrowserService,
    private readonly updateKeyStore: UpdateKeyStore,
    private readonly onSettingsExpanded: (expanded: boolean) => void
  ) {}

  register(): void {
    ipcMain.handle(IPC_CHANNELS.getState, (event) => {
      this.assertTrustedSender(event);
      return this.browser.getState();
    });

    ipcMain.handle(IPC_CHANNELS.navigate, async (event, address: unknown) => {
      this.assertTrustedSender(event);
      if (typeof address !== "string") {
        throw new TypeError("Адрес должен быть текстовой строкой.");
      }
      await this.navigation.navigate(address);
      return this.browser.getState();
    });

    ipcMain.handle(IPC_CHANNELS.goBack, (event) => {
      this.assertTrustedSender(event);
      this.navigation.goBack();
      return this.browser.getState();
    });

    ipcMain.handle(IPC_CHANNELS.goForward, (event) => {
      this.assertTrustedSender(event);
      this.navigation.goForward();
      return this.browser.getState();
    });

    ipcMain.handle(IPC_CHANNELS.reload, (event) => {
      this.assertTrustedSender(event);
      this.navigation.reload();
      return this.browser.getState();
    });

    ipcMain.handle(IPC_CHANNELS.goHome, async (event) => {
      this.assertTrustedSender(event);
      await this.navigation.goHome();
      return this.browser.getState();
    });

    ipcMain.handle(IPC_CHANNELS.getUpdateKeyStatus, async (event) => {
      this.assertTrustedSender(event);
      return { hasKey: await this.updateKeyStore.hasKey() };
    });

    ipcMain.handle(IPC_CHANNELS.saveUpdateKey, async (event, key: unknown) => {
      this.assertTrustedSender(event);
      if (typeof key !== "string") {
        throw new TypeError("Ключ обновления должен быть текстовой строкой.");
      }
      await this.updateKeyStore.saveKey(key);
    });

    ipcMain.handle(IPC_CHANNELS.clearUpdateKey, async (event) => {
      this.assertTrustedSender(event);
      await this.updateKeyStore.clearKey();
    });

    ipcMain.handle(IPC_CHANNELS.setSettingsExpanded, (event, expanded: unknown) => {
      this.assertTrustedSender(event);
      if (typeof expanded !== "boolean") {
        throw new TypeError("Параметр отображения настроек должен быть логическим.");
      }
      this.onSettingsExpanded(expanded);
    });
  }

  publishState(state: BrowserState = this.browser.getState()): void {
    if (this.toolbarContents.isDestroyed()) return;
    this.toolbarContents.send(IPC_CHANNELS.stateChanged, state);
  }

  dispose(): void {
    for (const channel of REGISTERED_CHANNELS) {
      ipcMain.removeHandler(channel);
    }
  }

  private assertTrustedSender(event: IpcMainInvokeEvent): void {
    if (
      this.toolbarContents.isDestroyed() ||
      event.sender.id !== this.toolbarContents.id
    ) {
      throw new Error("Запрос отклонён: недоверенный источник IPC.");
    }
  }
}
