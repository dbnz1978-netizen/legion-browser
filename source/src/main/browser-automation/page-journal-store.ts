import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
  isMissingFileError,
  readJsonFile,
  writeJsonFileAtomic
} from "../storage/atomic-json.js";

export interface PageJournalDownload {
  id: string;
  fileName?: string;
  path?: string;
  state?: string;
  bytes?: number;
  url?: string;
}

export interface PageJournalEntry {
  clickedAt: string;
  action: string;
  status: string;
  download?: PageJournalDownload;
}

export interface PageJournalPage {
  updatedAt: string;
  entries: Record<string, PageJournalEntry>;
}

export interface PageJournalTab {
  version: 1;
  tabId: string;
  pages: Record<string, PageJournalPage>;
}

const SAFE_TAB_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export class PageJournalStore {
  private readonly cache = new Map<string, PageJournalTab>();
  private readonly queues = new Map<string, Promise<void>>();

  constructor(private readonly directory: string) {}

  async clickedKeys(tabId: string, pageKey: string): Promise<Set<string>> {
    return this.enqueue(tabId, async () => {
      const page = await this.getPage(tabId, pageKey);
      return new Set(page ? Object.keys(page.entries) : []);
    });
  }

  async entries(
    tabId: string,
    pageKey: string
  ): Promise<Record<string, PageJournalEntry>> {
    return this.enqueue(tabId, async () => {
      const page = await this.getPage(tabId, pageKey);
      return cloneEntries(page?.entries ?? {});
    });
  }

  async mark(
    tabId: string,
    pageKey: string,
    key: string,
    entry: PageJournalEntry
  ): Promise<void> {
    await this.enqueue(tabId, async () => {
      const tab = await this.getTab(tabId);
      const copy = cloneEntry(entry);
      const updatedAt = copy.clickedAt.trim()
        ? copy.clickedAt
        : new Date().toISOString();
      const page = tab.pages[pageKey] ?? {
        updatedAt,
        entries: emptyRecord<PageJournalEntry>()
      };
      page.entries[key] = copy;
      page.updatedAt = updatedAt;
      tab.pages[pageKey] = page;
      await this.persist(tab);
    });
  }

  async reset(tabId: string, pageKey?: string): Promise<void> {
    await this.enqueue(tabId, async () => {
      const tab = await this.getTab(tabId);
      if (pageKey === undefined) {
        tab.pages = emptyRecord<PageJournalPage>();
      } else {
        delete tab.pages[pageKey];
      }
      await this.persist(tab);
    });
  }

  async removeTab(tabId: string): Promise<void> {
    await this.enqueue(tabId, async () => {
      this.cache.delete(tabId);
      try {
        await rm(this.filePathFor(tabId), { force: true });
      } catch (error) {
        if (!isMissingFileError(error)) throw error;
      }
    });
  }

  async flush(): Promise<void> {
    while (this.queues.size > 0) {
      await Promise.all([...this.queues.values()]);
    }
  }

  private async getPage(
    tabId: string,
    pageKey: string
  ): Promise<PageJournalPage | null> {
    const tab = await this.getTab(tabId);
    return tab.pages[pageKey] ?? null;
  }

  private async getTab(tabId: string): Promise<PageJournalTab> {
    const cached = this.cache.get(tabId);
    if (cached) return cached;
    const tab = await this.readTab(tabId);
    this.cache.set(tabId, tab);
    return tab;
  }

  private async readTab(tabId: string): Promise<PageJournalTab> {
    try {
      const raw = await readJsonFile(this.filePathFor(tabId));
      const parsed = parseTabFile(raw, tabId);
      if (parsed) return parsed;
      console.warn(
        `Журнал нажатий вкладки «${tabId}» повреждён; начинаю с пустого журнала.`
      );
    } catch (error) {
      if (!isMissingFileError(error)) {
        console.warn(
          `Не удалось прочитать журнал нажатий вкладки «${tabId}»:`,
          error
        );
      }
    }
    return emptyTab(tabId);
  }

  private async persist(tab: PageJournalTab): Promise<void> {
    const file: PageJournalTab = {
      version: 1,
      tabId: tab.tabId,
      pages: tab.pages
    };
    await writeJsonFileAtomic(this.filePathFor(tab.tabId), file);
  }

  private filePathFor(tabId: string): string {
    return join(this.directory, `${tabFileName(tabId)}.json`);
  }

  private enqueue<T>(tabId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(tabId) ?? Promise.resolve();
    const result = previous.then(operation);
    const tail = result.then(
      () => undefined,
      () => undefined
    );
    this.queues.set(tabId, tail);
    void tail.then(() => {
      if (this.queues.get(tabId) === tail) {
        this.queues.delete(tabId);
      }
    });
    return result;
  }
}

function emptyTab(tabId: string): PageJournalTab {
  return {
    version: 1,
    tabId,
    pages: emptyRecord<PageJournalPage>()
  };
}

function emptyRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function tabFileName(tabId: string): string {
  if (SAFE_TAB_ID.test(tabId)) return tabId;
  return `_${Buffer.from(tabId, "utf8").toString("base64url")}`;
}

function parseTabFile(value: unknown, tabId: string): PageJournalTab | null {
  if (!isRecord(value) || value.version !== 1) return null;
  if (typeof value.tabId !== "string") return null;
  if (!isRecord(value.pages)) return null;
  const pages = emptyRecord<PageJournalPage>();
  for (const [pageKey, pageValue] of Object.entries(value.pages)) {
    const page = parsePage(pageValue);
    if (page) pages[pageKey] = page;
  }
  return { version: 1, tabId, pages };
}

function parsePage(value: unknown): PageJournalPage | null {
  if (!isRecord(value) || typeof value.updatedAt !== "string") return null;
  if (!isRecord(value.entries)) return null;
  const entries = emptyRecord<PageJournalEntry>();
  for (const [key, entryValue] of Object.entries(value.entries)) {
    const entry = parseEntry(entryValue);
    if (entry) entries[key] = entry;
  }
  return { updatedAt: value.updatedAt, entries };
}

function parseEntry(value: unknown): PageJournalEntry | null {
  if (!isRecord(value)) return null;
  if (typeof value.clickedAt !== "string") return null;
  if (typeof value.action !== "string") return null;
  if (typeof value.status !== "string") return null;
  const entry: PageJournalEntry = {
    clickedAt: value.clickedAt,
    action: value.action,
    status: value.status
  };
  const download = parseDownload(value.download);
  if (download) entry.download = download;
  return entry;
}

function parseDownload(value: unknown): PageJournalDownload | null {
  if (!isRecord(value) || typeof value.id !== "string") return null;
  const download: PageJournalDownload = { id: value.id };
  if (typeof value.fileName === "string") download.fileName = value.fileName;
  if (typeof value.path === "string") download.path = value.path;
  if (typeof value.state === "string") download.state = value.state;
  if (typeof value.bytes === "number" && Number.isFinite(value.bytes)) {
    download.bytes = value.bytes;
  }
  if (typeof value.url === "string") download.url = value.url;
  return download;
}

function cloneEntry(entry: PageJournalEntry): PageJournalEntry {
  const copy: PageJournalEntry = {
    clickedAt: entry.clickedAt,
    action: entry.action,
    status: entry.status
  };
  if (entry.download) copy.download = cloneDownload(entry.download);
  return copy;
}

function cloneDownload(download: PageJournalDownload): PageJournalDownload {
  const copy: PageJournalDownload = { id: download.id };
  if (download.fileName !== undefined) copy.fileName = download.fileName;
  if (download.path !== undefined) copy.path = download.path;
  if (download.state !== undefined) copy.state = download.state;
  if (download.bytes !== undefined) copy.bytes = download.bytes;
  if (download.url !== undefined) copy.url = download.url;
  return copy;
}

function cloneEntries(
  entries: Record<string, PageJournalEntry>
): Record<string, PageJournalEntry> {
  const pairs: Array<[string, PageJournalEntry]> = Object.entries(entries).map(
    ([key, entry]) => [key, cloneEntry(entry)]
  );
  return Object.fromEntries(pairs);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
