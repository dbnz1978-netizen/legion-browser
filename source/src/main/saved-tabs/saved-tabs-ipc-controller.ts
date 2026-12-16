import { app, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  SavedTab,
  SavedTabInput,
  SavedTabsExportResult,
  SavedTabsImportResult
} from "../../shared/saved-tabs-api.js";
import { IPC_CHANNELS } from "../../shared/ipc-channels.js";
import { HOME_PAGE_URL } from "../paths.js";
import type { SavedTabsStore } from "./saved-tabs-store.js";
import type { TabManager } from "../tabs/tab-manager.js";
import type { WindowManager } from "../window/window-manager.js";
import type { TabProfileManager } from "../tab-profiles/tab-profile-manager.js";
import type { ProxiesStore } from "../proxies/proxies-store.js";
import type { TabProxyInput } from "../../shared/proxy-api.js";
import type { TabPrivacyInput } from "../../shared/tab-privacy-api.js";
import {
  parseSavedTabsTransfer,
  serializeSavedTabsTransfer
} from "./saved-tabs-transfer.js";

const CHANNELS = [
  IPC_CHANNELS.savedTabsList,
  IPC_CHANNELS.savedTabsCreate,
  IPC_CHANNELS.savedTabsUpdate,
  IPC_CHANNELS.savedTabsRemove,
  IPC_CHANNELS.savedTabsRemoveMany,
  IPC_CHANNELS.savedTabsOpen,
  IPC_CHANNELS.savedTabsExport,
  IPC_CHANNELS.savedTabsImport,
  IPC_CHANNELS.savedTabsProxyOptions
] as const;

export class SavedTabsIpcController {
  private readonly unsubscribe: () => void;

  constructor(
    private readonly store: SavedTabsStore,
    private readonly tabs: TabManager,
    private readonly windowManager: WindowManager,
    private readonly tabProfiles: TabProfileManager,
    private readonly proxies: ProxiesStore
  ) {
    this.unsubscribe = store.onChanged(() => this.notifyChanged());
  }

  register(): void {
    ipcMain.handle(IPC_CHANNELS.savedTabsList, (event) => {
      this.assertHomeSender(event);
      return this.store.list();
    });
    ipcMain.handle(
      IPC_CHANNELS.savedTabsCreate,
      async (event, input: unknown) => {
        this.assertHomeSender(event);
        const created = await this.store.create(
          parseInput(input),
          {
            rightPanel: this.tabs.getActiveRightPanelContext(),
            rightPanelWidth: this.tabs.getRightPanelWidth()
          }
        );
        return created;
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.savedTabsUpdate,
      async (event, id: unknown, input: unknown) => {
        this.assertHomeSender(event);
        this.assertString(id, "Идентификатор вкладки");
        const before = this.store.get(id);
        const updated = await this.store.update(id, parseInput(input));
        if (before) {
          await this.tabs.handleSavedTabUpdate(id, before, updated);
        }
        return updated;
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.savedTabsRemove,
      async (event, id: unknown) => {
        this.assertHomeSender(event);
        this.assertString(id, "Идентификатор вкладки");
        const wasOpen = this.tabs.hasTab(id);
        const removed = await this.store.remove(id);
        if (removed) {
          if (wasOpen) this.tabs.closeTab(id);
          await this.tabProfiles.retireProfile(id, { wasOpen });
        }
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.savedTabsRemoveMany,
      async (event, ids: unknown) => {
        this.assertHomeSender(event);
        const idList = this.parseIdList(ids);
        if (idList.length === 0) throw new Error("Выберите вкладки для удаления.");
        const removed = await this.store.removeMany(idList);
        for (const record of removed) {
          const wasOpen = this.tabs.hasTab(record.id);
          if (wasOpen) this.tabs.closeTab(record.id);
          await this.tabProfiles.retireProfile(record.id, { wasOpen });
        }
      }
    );
    ipcMain.handle(IPC_CHANNELS.savedTabsOpen, async (event, id: unknown) => {
      this.assertHomeSender(event);
      this.assertString(id, "Идентификатор вкладки");
      if (!(await this.tabs.openSavedTab(id))) {
        throw new Error("Сохранённая вкладка не найдена.");
      }
    });
    ipcMain.handle(IPC_CHANNELS.savedTabsProxyOptions, (event) => {
      this.assertHomeSender(event);
      return this.proxies.listOptions();
    });
    ipcMain.handle(
      IPC_CHANNELS.savedTabsExport,
      async (event, ids: unknown): Promise<SavedTabsExportResult> => {
        this.assertHomeSender(event);
        const records = this.selectedRecords(this.parseIdList(ids));
        if (records.length === 0) {
          throw new Error("Выберите вкладки для экспорта.");
        }
        const result = await dialog.showSaveDialog(this.windowManager.getWindow(), {
          title: "Экспорт сохранённых вкладок",
          defaultPath: join(defaultDialogDirectory(), "legion-saved-tabs.json"),
          filters: [{ name: "JSON", extensions: ["json"] }]
        });
        if (result.canceled || !result.filePath) {
          return { canceled: true, count: 0 };
        }
        await writeFile(
          result.filePath,
          serializeSavedTabsTransfer(records),
          "utf8"
        );
        return { canceled: false, count: records.length };
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.savedTabsImport,
      async (event): Promise<SavedTabsImportResult> => {
        this.assertHomeSender(event);
        const result = await dialog.showOpenDialog(this.windowManager.getWindow(), {
          title: "Импорт сохранённых вкладок",
          defaultPath: defaultDialogDirectory(),
          properties: ["openFile"],
          filters: [{ name: "JSON", extensions: ["json"] }]
        });
        if (result.canceled || result.filePaths.length === 0) {
          return { canceled: true, added: 0, skipped: 0 };
        }
        const text = await readFile(result.filePaths[0], "utf8");
        const parsed = parseSavedTabsTransfer(text);
        const summary = await this.store.importMany(parsed.entries);
        return {
          canceled: false,
          added: summary.imported,
          skipped: parsed.skipped + summary.skipped
        };
      }
    );
  }

  dispose(): void {
    this.unsubscribe();
    for (const channel of CHANNELS) ipcMain.removeHandler(channel);
  }

  private notifyChanged(): void {
    for (const webContents of this.tabs.getPageWebContents()) {
      if (!webContents.isDestroyed()) {
        webContents.send(IPC_CHANNELS.savedTabsChanged);
      }
    }
  }

  private assertHomeSender(event: IpcMainInvokeEvent): void {
    const senderUrl = event.senderFrame?.url ?? "";
    const fromHome =
      senderUrl === HOME_PAGE_URL || senderUrl.startsWith(`${HOME_PAGE_URL}?`);
    const fromTab = this.tabs
      .getPageWebContents()
      .some((contents) => contents === event.sender);
    if (!fromHome || !fromTab) {
      throw new Error("Запрос отклонён: недоверенный источник IPC.");
    }
  }

  private assertString(value: unknown, label: string): asserts value is string {
    if (typeof value !== "string" || !value.trim()) {
      throw new TypeError(`${label}: ожидается непустая строка.`);
    }
  }

  private parseIdList(value: unknown): string[] {
    if (!Array.isArray(value)) {
      throw new TypeError("Ожидается список идентификаторов вкладок.");
    }
    const ids: string[] = [];
    for (const candidate of value) {
      if (typeof candidate !== "string" || !candidate.trim()) {
        throw new TypeError("Идентификатор вкладки: ожидается непустая строка.");
      }
      const id = candidate.trim();
      if (!ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  private selectedRecords(ids: string[]): SavedTab[] {
    const records: SavedTab[] = [];
    for (const id of ids) {
      const record = this.store.get(id);
      if (record) records.push(record);
    }
    return records;
  }
}

function parseInput(value: unknown): SavedTabInput {
  if (!value || typeof value !== "object") {
    throw new TypeError("Некорректные данные вкладки.");
  }
  const raw = value as Record<string, unknown>;
  const result: SavedTabInput = {
    title: typeof raw.title === "string" ? raw.title : "",
    url: typeof raw.url === "string" ? raw.url : "",
    description: typeof raw.description === "string" ? raw.description : ""
  };
  if (raw.proxy !== undefined) {
    result.proxy = raw.proxy as TabProxyInput;
  }
  if (raw.privacy !== undefined) {
    result.privacy = raw.privacy as TabPrivacyInput;
  }
  return result;
}

function defaultDialogDirectory(): string {
  for (const key of ["documents", "downloads", "home"] as const) {
    try {
      const directory = app.getPath(key);
      if (directory) return directory;
    } catch {
      // Некоторые системные папки могут отсутствовать в Windows-профиле.
    }
  }
  return process.cwd();
}
