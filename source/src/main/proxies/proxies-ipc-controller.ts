import { app, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { IPC_CHANNELS } from "../../shared/ipc-channels.js";
import type {
  ProxyCheckResult,
  ProxyExportResult,
  ProxyImportFileResult,
  ProxyImportResult,
  ProxyInput,
  ProxyRecord
} from "../../shared/proxy-api.js";
import type { SettingsPanel } from "../settings-panel/settings-panel.js";
import type { WindowManager } from "../window/window-manager.js";
import { checkProxy } from "./proxy-connect.js";
import {
  formatProxyLine,
  normalizeProxyInput,
  parseProxyList
} from "./proxy-format.js";
import type { ProxiesStore } from "./proxies-store.js";

const CHANNELS = [
  IPC_CHANNELS.proxiesList,
  IPC_CHANNELS.proxiesCreate,
  IPC_CHANNELS.proxiesUpdate,
  IPC_CHANNELS.proxiesRemoveMany,
  IPC_CHANNELS.proxiesImportText,
  IPC_CHANNELS.proxiesImportFile,
  IPC_CHANNELS.proxiesExport,
  IPC_CHANNELS.proxiesCheck
] as const;

const CHECK_CONCURRENCY = 4;

export class ProxiesIpcController {
  constructor(
    private readonly store: ProxiesStore,
    private readonly settingsPanel: SettingsPanel,
    private readonly windowManager: WindowManager
  ) {}

  register(): void {
    ipcMain.handle(IPC_CHANNELS.proxiesList, (event) => {
      this.assertSettingsSender(event);
      return this.store.list();
    });
    ipcMain.handle(
      IPC_CHANNELS.proxiesCreate,
      async (event, input: unknown): Promise<ProxyRecord> => {
        this.assertSettingsSender(event);
        return this.store.create(parseProxyInput(input));
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.proxiesUpdate,
      async (
        event,
        id: unknown,
        input: unknown
      ): Promise<ProxyRecord> => {
        this.assertSettingsSender(event);
        this.assertString(id, "Идентификатор прокси");
        return this.store.update(id, parseProxyInput(input));
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.proxiesRemoveMany,
      async (event, ids: unknown): Promise<void> => {
        this.assertSettingsSender(event);
        const idList = parseIdList(ids);
        if (idList.length === 0) throw new Error("Выберите прокси для удаления.");
        await this.store.removeMany(idList);
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.proxiesImportText,
      async (event, text: unknown): Promise<ProxyImportResult> => {
        this.assertSettingsSender(event);
        if (typeof text !== "string") {
          throw new TypeError("Ожидается текст со списком прокси.");
        }
        const parsed = parseProxyList(text);
        const added = await this.store.importMany(parsed.entries);
        return { added, errors: parsed.errors };
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.proxiesImportFile,
      async (event): Promise<ProxyImportFileResult> => {
        this.assertSettingsSender(event);
        const result = await dialog.showOpenDialog(
          this.windowManager.getWindow(),
          {
            title: "Импорт прокси",
            defaultPath: defaultDialogDirectory(),
            properties: ["openFile"],
            filters: [
              { name: "Списки прокси", extensions: ["txt", "csv", "list", "proxy"] },
              { name: "Все файлы", extensions: ["*"] }
            ]
          }
        );
        if (result.canceled || result.filePaths.length === 0) {
          return { canceled: true, added: 0, errors: [] };
        }
        const text = await readFile(result.filePaths[0], "utf8");
        const parsed = parseProxyList(text);
        const added = await this.store.importMany(parsed.entries);
        return {
          canceled: false,
          added,
          errors: parsed.errors
        };
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.proxiesExport,
      async (event, ids: unknown): Promise<ProxyExportResult> => {
        this.assertSettingsSender(event);
        const records = this.selectedRecords(parseIdList(ids));
        if (records.length === 0) {
          throw new Error("Выберите прокси для экспорта.");
        }
        const result = await dialog.showSaveDialog(
          this.windowManager.getWindow(),
          {
            title: "Экспорт прокси",
            defaultPath: join(defaultDialogDirectory(), "legion-proxies.txt"),
            filters: [{ name: "Текстовый список", extensions: ["txt"] }]
          }
        );
        if (result.canceled || !result.filePath) {
          return { canceled: true, count: 0 };
        }
        const text =
          records.map((record) => formatProxyLine(record)).join("\r\n") + "\r\n";
        await writeFile(result.filePath, text, "utf8");
        return { canceled: false, count: records.length };
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.proxiesCheck,
      async (event, ids: unknown): Promise<ProxyCheckResult[]> => {
        this.assertSettingsSender(event);
        const records = this.selectedRecords(parseIdList(ids));
        if (records.length === 0) {
          throw new Error("Выберите прокси для проверки.");
        }
        return checkRecords(records);
      }
    );
  }

  dispose(): void {
    for (const channel of CHANNELS) ipcMain.removeHandler(channel);
  }

  private assertSettingsSender(event: IpcMainInvokeEvent): void {
    const settings = this.settingsPanel.getWebContents();
    if (!settings || event.sender !== settings) {
      throw new Error("Запрос отклонён: недоверенный источник IPC.");
    }
  }

  private assertString(value: unknown, label: string): asserts value is string {
    if (typeof value !== "string" || !value.trim()) {
      throw new TypeError(`${label}: ожидается непустая строка.`);
    }
  }

  private selectedRecords(ids: string[]): ProxyRecord[] {
    const records: ProxyRecord[] = [];
    for (const id of ids) {
      const record = this.store.get(id);
      if (!record) throw new Error("Прокси не найден.");
      records.push(record);
    }
    return records;
  }
}

async function checkRecords(
  records: ProxyRecord[]
): Promise<ProxyCheckResult[]> {
  const results: ProxyCheckResult[] = new Array(records.length);
  let nextIndex = 0;
  async function worker(): Promise<void> {
    while (nextIndex < records.length) {
      const index = nextIndex;
      nextIndex++;
      const record = records[index];
      const result = await checkProxy(record);
      results[index] = {
        id: record.id,
        ok: result.ok,
        message: result.message,
        latencyMs: result.latencyMs
      };
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(CHECK_CONCURRENCY, records.length) },
      () => worker()
    )
  );
  return results;
}

function parseProxyInput(value: unknown): ProxyInput {
  if (!value || typeof value !== "object") {
    throw new TypeError("Некорректные данные прокси.");
  }
  return normalizeProxyInput(value);
}

function parseIdList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new TypeError("Ожидается список идентификаторов прокси.");
  }
  const ids: string[] = [];
  for (const candidate of value) {
    if (typeof candidate !== "string" || !candidate.trim()) {
      throw new TypeError("Идентификатор прокси: ожидается непустая строка.");
    }
    const id = candidate.trim();
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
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
