import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { rm } from "node:fs/promises";
import type {
  IntellectUpdate,
  OpenIntellectOptions
} from "../../shared/intellects-api.js";
import { IPC_CHANNELS } from "../../shared/ipc-channels.js";
import type { SettingsPanel } from "../settings-panel/settings-panel.js";
import type { SidePanel } from "../side-panel/side-panel.js";
import { extractModuleArchive } from "./archive-extractor.js";
import type { IntellectModuleHostPool } from "./module-host-pool.js";
import type { IntellectStore } from "./intellect-store.js";
import type { TabPanelCoordinator } from "../tabs/tab-panel-coordinator.js";

const CHANNELS = [
  IPC_CHANNELS.intellectsList,
  IPC_CHANNELS.intellectsImport,
  IPC_CHANNELS.intellectsUpdate,
  IPC_CHANNELS.intellectsRemove,
  IPC_CHANNELS.intellectsOpen
] as const;

const MAX_ARCHIVE_BASE64_LENGTH = 56 * 1024 * 1024;

export class IntellectsIpcController {
  private readonly unsubscribeStore: () => void;

  constructor(
    private readonly store: IntellectStore,
    private readonly moduleHostPool: IntellectModuleHostPool,
    private readonly sidePanel: SidePanel,
    private readonly settingsPanel: SettingsPanel,
    private readonly coordinator: TabPanelCoordinator
  ) {
    this.unsubscribeStore = store.onChanged(() => this.notifyChanged());
  }

  register(): void {
    ipcMain.handle(IPC_CHANNELS.intellectsList, async (event) => {
      this.assertSidePanelSender(event);
      return this.store.list();
    });
    ipcMain.handle(
      IPC_CHANNELS.intellectsImport,
      async (event, fileName: unknown, dataBase64: unknown) => {
        this.assertSidePanelSender(event);
        this.assertString(fileName, "Имя архива");
        this.assertString(dataBase64, "Содержимое архива");
        const archive = decodeArchive(dataBase64);
        const directory = await this.store.createImportDirectory();
        try {
          const manifest = await extractModuleArchive(archive, directory);
          return await this.store.installModule(manifest, directory);
        } catch (error) {
          await rm(directory, { recursive: true, force: true });
          throw error;
        }
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.intellectsUpdate,
      async (event, id: unknown, patch: unknown) => {
        this.assertSidePanelSender(event);
        this.assertString(id, "Идентификатор интеллекта");
        return this.store.update(id, this.parsePatch(patch));
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.intellectsRemove,
      async (event, id: unknown) => {
        this.assertSidePanelSender(event);
        this.assertString(id, "Идентификатор интеллекта");
        this.moduleHostPool.closeByInstance(id);
        await this.store.remove(id);
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.intellectsOpen,
      async (event, id: unknown, options: unknown) => {
        this.assertSidePanelSender(event);
        this.assertString(id, "Идентификатор интеллекта");
        this.settingsPanel.close();
        await this.coordinator.openModule(id, this.parseOpenOptions(options));
      }
    );
  }

  dispose(): void {
    this.unsubscribeStore();
    for (const channel of CHANNELS) ipcMain.removeHandler(channel);
  }

  private notifyChanged(): void {
    const webContents = this.sidePanel.getWebContents();
    if (webContents.isDestroyed()) return;
    webContents.send(IPC_CHANNELS.intellectsChanged);
  }

  private assertSidePanelSender(event: IpcMainInvokeEvent): void {
    if (event.sender !== this.sidePanel.getWebContents()) {
      throw new Error("Запрос отклонён: недоверенный источник IPC.");
    }
  }

  private parsePatch(value: unknown): IntellectUpdate {
    if (!isRecord(value)) throw new TypeError("Некорректные данные интеллекта.");
    const patch: IntellectUpdate = {};
    for (const key of Object.keys(value)) {
      if (key !== "name" && key !== "description" && key !== "key") {
        throw new TypeError(`Неизвестное поле интеллекта: ${key}`);
      }
    }
    if (value.name !== undefined) {
      this.assertString(value.name, "Название интеллекта");
      patch.name = value.name;
    }
    if (value.description !== undefined) {
      this.assertString(value.description, "Описание интеллекта");
      patch.description = value.description;
    }
    if (value.key !== undefined) {
      this.assertString(value.key, "Ключ API");
      patch.key = value.key;
    }
    return patch;
  }

  private parseOpenOptions(value: unknown): OpenIntellectOptions {
    if (value === undefined) return {};
    if (!isRecord(value)) throw new TypeError("Некорректные параметры открытия.");
    if (value.openSettings !== undefined && typeof value.openSettings !== "boolean") {
      throw new TypeError("openSettings должен быть логическим значением.");
    }
    return { openSettings: value.openSettings === true };
  }

  private assertString(value: unknown, label: string): asserts value is string {
    if (typeof value !== "string") {
      throw new TypeError(`${label}: ожидается строка.`);
    }
  }
}

function decodeArchive(value: string): Buffer {
  if (
    value.length === 0 ||
    value.length > MAX_ARCHIVE_BASE64_LENGTH ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  ) {
    throw new Error("Архив модуля имеет недопустимый формат или размер.");
  }
  return Buffer.from(value, "base64");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
