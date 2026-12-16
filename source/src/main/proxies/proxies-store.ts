import { randomUUID } from "node:crypto";
import type {
  ProxyInput,
  ProxyOption,
  ProxyRecord
} from "../../shared/proxy-api.js";
import {
  isMissingFileError,
  readJsonFile,
  writeJsonFileAtomic
} from "../storage/atomic-json.js";
import {
  normalizeProxyInput,
  proxyOptionFromRecord
} from "./proxy-format.js";

interface ProxiesFile {
  version: 1;
  proxies: ProxyRecord[];
}

export class ProxiesStore {
  private records: ProxyRecord[] = [];
  private readonly listeners = new Set<() => void>();
  private saveQueue: Promise<void> = Promise.resolve();
  private dirty = false;

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    this.records = [];
    try {
      const raw = await readJsonFile(this.filePath);
      if (!isProxiesFile(raw)) return;
      const seen = new Set<string>();
      for (const candidate of raw.proxies) {
        const parsed = parseProxyRecord(candidate);
        if (!parsed || seen.has(parsed.id)) continue;
        seen.add(parsed.id);
        this.records.push(parsed);
      }
    } catch (error) {
      if (!isMissingFileError(error)) {
        console.warn("Не удалось прочитать список прокси ЛЕГИОНА:", error);
      }
    }
  }

  list(): ProxyRecord[] {
    return this.records.map(cloneProxy);
  }

  listOptions(): ProxyOption[] {
    return this.records.map(proxyOptionFromRecord);
  }

  get(id: string): ProxyRecord | undefined {
    const record = this.records.find((item) => item.id === id);
    return record ? cloneProxy(record) : undefined;
  }

  async create(input: ProxyInput): Promise<ProxyRecord> {
    const fields = normalizeProxyInput(input);
    const now = new Date().toISOString();
    const record: ProxyRecord = {
      id: randomUUID(),
      ...fields,
      createdAt: now,
      updatedAt: now
    };
    this.records.push(record);
    await this.saveNow();
    this.notify();
    return cloneProxy(record);
  }

  async update(id: string, input: ProxyInput): Promise<ProxyRecord> {
    const record = this.records.find((item) => item.id === id);
    if (!record) throw new Error("Прокси не найден.");
    const fields = normalizeProxyInput(input);
    record.type = fields.type;
    record.host = fields.host;
    record.port = fields.port;
    record.username = fields.username ?? "";
    record.password = fields.password ?? "";
    record.updatedAt = new Date().toISOString();
    await this.saveNow();
    this.notify();
    return cloneProxy(record);
  }

  async removeMany(ids: string[]): Promise<ProxyRecord[]> {
    const targets = new Set(ids);
    const removed: ProxyRecord[] = [];
    this.records = this.records.filter((record) => {
      if (!targets.has(record.id)) return true;
      removed.push(record);
      return false;
    });
    if (removed.length === 0) return [];
    await this.saveNow();
    this.notify();
    return removed.map(cloneProxy);
  }

  async importMany(inputs: ProxyInput[]): Promise<number> {
    const now = new Date().toISOString();
    let added = 0;
    for (const input of inputs) {
      const fields = normalizeProxyInput(input);
      this.records.push({
        id: randomUUID(),
        ...fields,
        createdAt: now,
        updatedAt: now
      });
      added++;
    }
    if (added > 0) {
      await this.saveNow();
      this.notify();
    }
    return added;
  }

  onChanged(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async flush(): Promise<void> {
    await this.saveNow();
  }

  private async saveNow(): Promise<void> {
    this.dirty = true;
    await this.enqueueSave();
  }

  private enqueueSave(): Promise<void> {
    if (!this.dirty) return this.saveQueue;
    this.dirty = false;
    const operation = this.saveQueue.then(() => this.writeCurrent());
    this.saveQueue = operation.catch((error: unknown) => {
      console.warn("Не удалось сохранить список прокси:", error);
    });
    return operation;
  }

  private async writeCurrent(): Promise<void> {
    const file: ProxiesFile = {
      version: 1,
      proxies: this.records
    };
    await writeJsonFileAtomic(this.filePath, file);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

function parseProxyRecord(value: unknown): ProxyRecord | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  try {
    const fields = normalizeProxyInput(raw);
    return {
      id: raw.id,
      ...fields,
      createdAt: normalizeTimestamp(raw.createdAt) ?? new Date().toISOString(),
      updatedAt:
        normalizeTimestamp(raw.updatedAt) ??
        normalizeTimestamp(raw.createdAt) ??
        new Date().toISOString()
    };
  } catch {
    return null;
  }
}

function isProxiesFile(value: unknown): value is ProxiesFile {
  if (!value || typeof value !== "object") return false;
  const raw = value as Record<string, unknown>;
  return raw.version === 1 && Array.isArray(raw.proxies);
}

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function cloneProxy(record: ProxyRecord): ProxyRecord {
  return { ...record };
}
