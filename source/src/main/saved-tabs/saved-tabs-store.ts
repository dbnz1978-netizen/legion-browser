import { randomBytes, randomUUID } from "node:crypto";
import type { SavedTab, SavedTabInput } from "../../shared/saved-tabs-api.js";
import {
  emptyTabPrivacySettings,
  type TabFingerprintSettings,
  type TabIdentitySettings,
  type TabPrivacyInput,
  type TabPrivacySettings
} from "../../shared/tab-privacy-api.js";
import {
  emptyRightPanelContext,
  type RightPanelContext
} from "../../shared/tab-context.js";
import { sanitizeFaviconUrl } from "../favicons/favicon-url.js";
import { SIDE_PANEL_DEFAULT_WIDTH } from "../side-panel/side-panel-width.js";
import {
  emptyTabProxySettings,
  type TabProxyInput,
  type TabProxySettings
} from "../../shared/proxy-api.js";
import {
  isMissingFileError,
  readJsonFile,
  writeJsonFileAtomic
} from "../storage/atomic-json.js";

interface SavedTabsFile {
  version: 1;
  savedTabs: SavedTab[];
}

export interface SavedTabCreateOptions {
  id?: string;
  rightPanel?: RightPanelContext;
  rightPanelWidth?: number;
  pauseUntil?: string | null;
  faviconUrl?: string | null;
  createdAt?: string;
}

export interface SavedTabImportEntry {
  title: string;
  url: string;
  description: string;
  createdAt?: string;
  pauseUntil?: string | null;
  faviconUrl?: string | null;
}

export interface SavedTabImportSummary {
  imported: number;
  skipped: number;
}

export class SavedTabsStore {
  private records: SavedTab[] = [];
  private readonly listeners = new Set<() => void>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveQueue: Promise<void> = Promise.resolve();
  private dirty = false;
  private loadError = false;

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    this.records = [];
    this.loadError = false;
    try {
      const raw = await readJsonFile(this.filePath);
      if (!isSavedTabsFile(raw)) {
        this.loadError = true;
        return;
      }
      const seen = new Set<string>();
      for (const candidate of raw.savedTabs) {
        const parsed = parseSavedTab(candidate);
        if (!parsed || seen.has(parsed.id)) {
          this.loadError = true;
          continue;
        }
        seen.add(parsed.id);
        this.records.push(parsed);
      }
    } catch (error) {
      if (!isMissingFileError(error)) {
        this.loadError = true;
        console.warn("Не удалось прочитать сохранённые вкладки ЛЕГИОНА:", error);
      }
    }
  }

  hadLoadError(): boolean {
    return this.loadError;
  }

  list(): SavedTab[] {
    return this.records.map(cloneSavedTab);
  }

  get(id: string): SavedTab | undefined {
    const record = this.records.find((item) => item.id === id);
    return record ? cloneSavedTab(record) : undefined;
  }

  async create(
    input: SavedTabInput,
    options: SavedTabCreateOptions = {}
  ): Promise<SavedTab> {
    const fields = validateInput(input);
    const proxyInput = normalizeTabProxyInput(input.proxy);
    const proxy: TabProxySettings = {
      ...proxyInput,
      proxyId: proxyInput.mode === "manual" ? proxyInput.proxyId : null,
      workingProxyId: null
    };
    const privacy = normalizeTabPrivacyInput(
      input.privacy,
      emptyTabPrivacySettings()
    );
    const now = new Date().toISOString();
    const id = options.id?.trim() || randomUUID();
    if (this.records.some((record) => record.id === id)) {
      throw new Error("Сохранённая вкладка с таким идентификатором уже существует.");
    }
    const record: SavedTab = {
      id,
      ...fields,
      rightPanel: normalizeRightPanel(options.rightPanel),
      rightPanelWidth: normalizeRightPanelWidth(options.rightPanelWidth),
      pauseUntil: normalizePauseUntil(options.pauseUntil),
      faviconUrl: sanitizeFaviconUrl(options.faviconUrl),
      proxy,
      privacy,
      createdAt: normalizeTimestamp(options.createdAt) ?? now,
      updatedAt: now
    };
    this.records.push(record);
    await this.saveNow();
    this.notify();
    return cloneSavedTab(record);
  }

  async update(id: string, input: SavedTabInput): Promise<SavedTab> {
    const record = this.records.find((item) => item.id === id);
    if (!record) throw new Error("Сохранённая вкладка не найдена.");
    const fields = validateInput(input);
    const now = new Date().toISOString();
    if (record.url !== fields.url) record.faviconUrl = null;
    record.title = fields.title;
    record.url = fields.url;
    record.description = fields.description;
    if (input.proxy !== undefined) {
      const nextProxy = normalizeTabProxyInput(input.proxy);
      if (nextProxy.mode !== record.proxy.mode) {
        record.proxy.workingProxyId = null;
      }
      record.proxy.enabled = nextProxy.enabled;
      record.proxy.mode = nextProxy.mode;
      record.proxy.proxyId =
        nextProxy.mode === "manual" ? nextProxy.proxyId : null;
    }
    if (input.privacy !== undefined) {
      record.privacy = normalizeTabPrivacyInput(input.privacy, record.privacy);
    }
    record.updatedAt = now;
    await this.saveNow();
    this.notify();
    return cloneSavedTab(record);
  }

  setRightPanel(id: string, rightPanel: RightPanelContext): void {
    const record = this.records.find((item) => item.id === id);
    if (!record) return;
    const normalized = normalizeRightPanel(rightPanel);
    if (sameRightPanel(record.rightPanel, normalized)) return;
    record.rightPanel = normalized;
    record.updatedAt = new Date().toISOString();
    this.scheduleSave();
    this.notify();
  }

  setRightPanelWidth(id: string, width: number): boolean {
    const record = this.records.find((item) => item.id === id);
    if (!record) return false;
    const normalized = normalizeRightPanelWidth(width);
    if (record.rightPanelWidth === normalized) return false;
    record.rightPanelWidth = normalized;
    this.scheduleSave();
    return true;
  }

  setFavicon(id: string, faviconUrl: string | null): boolean {
    const record = this.records.find((item) => item.id === id);
    if (!record) return false;
    const normalized = sanitizeFaviconUrl(faviconUrl);
    if (record.faviconUrl === normalized) return false;
    record.faviconUrl = normalized;
    this.scheduleSave();
    this.notify();
    return true;
  }

  setFaviconIfMissing(id: string, faviconUrl: string | null): boolean {
    const record = this.records.find((item) => item.id === id);
    if (!record || record.faviconUrl) return false;
    const normalized = sanitizeFaviconUrl(faviconUrl);
    if (!normalized) return false;
    record.faviconUrl = normalized;
    this.scheduleSave();
    this.notify();
    return true;
  }

  setPauseUntil(id: string, pauseUntil: string | null): boolean {
    const record = this.records.find((item) => item.id === id);
    if (!record) return false;
    const normalized = normalizePauseUntil(pauseUntil);
    if (record.pauseUntil === normalized) return false;
    record.pauseUntil = normalized;
    this.scheduleSave();
    this.notify();
    return true;
  }

  setProxyWorking(
    id: string,
    workingProxyId: string | null
  ): boolean {
    const record = this.records.find((item) => item.id === id);
    if (!record) return false;
    const normalized =
      typeof workingProxyId === "string" && workingProxyId.trim()
        ? workingProxyId.trim()
        : null;
    if (record.proxy.workingProxyId === normalized) return false;
    record.proxy.workingProxyId = normalized;
    record.updatedAt = new Date().toISOString();
    this.scheduleSave();
    this.notify();
    return true;
  }

  async remove(id: string): Promise<SavedTab | undefined> {
    const index = this.records.findIndex((item) => item.id === id);
    if (index < 0) return undefined;
    const [removed] = this.records.splice(index, 1);
    await this.saveNow();
    this.notify();
    return cloneSavedTab(removed);
  }

  async removeMany(ids: string[]): Promise<SavedTab[]> {
    const targets = new Set(ids);
    const removed: SavedTab[] = [];
    this.records = this.records.filter((record) => {
      if (!targets.has(record.id)) return true;
      removed.push(record);
      return false;
    });
    if (removed.length === 0) return [];
    await this.saveNow();
    this.notify();
    return removed.map(cloneSavedTab);
  }

  async importMany(entries: unknown[]): Promise<SavedTabImportSummary> {
    const now = new Date().toISOString();
    let imported = 0;
    let skipped = 0;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") {
        skipped++;
        continue;
      }
      try {
        const raw = entry as Record<string, unknown>;
        const fields = validateInput(entry);
        const record: SavedTab = {
          id: randomUUID(),
          ...fields,
          rightPanel: emptyRightPanelContext(),
          rightPanelWidth: normalizeRightPanelWidth(raw.rightPanelWidth),
          pauseUntil: normalizePauseUntil(raw.pauseUntil),
          faviconUrl: sanitizeFaviconUrl(raw.faviconUrl),
          proxy: emptyTabProxySettings(),
          privacy: parseTabPrivacySettings(undefined),
          createdAt: normalizeTimestamp(raw.createdAt) ?? now,
          updatedAt: now
        };
        this.records.push(record);
        imported++;
      } catch {
        skipped++;
      }
    }
    if (imported > 0) {
      await this.saveNow();
      this.notify();
    }
    return { imported, skipped };
  }

  clearRightPanelWhere(
    predicate: (rightPanel: RightPanelContext) => boolean
  ): boolean {
    let changed = false;
    for (const record of this.records) {
      if (!predicate(record.rightPanel)) continue;
      record.rightPanel = emptyRightPanelContext();
      record.updatedAt = new Date().toISOString();
      changed = true;
    }
    if (changed) {
      this.scheduleSave();
      this.notify();
    }
    return changed;
  }

  onChanged(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async flush(): Promise<void> {
    await this.saveNow();
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.enqueueSave().catch((error: unknown) => {
        console.warn("Не удалось сохранить сохранённые вкладки:", error);
      });
    }, 100);
  }

  private async saveNow(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.dirty = true;
    await this.enqueueSave();
  }

  private enqueueSave(): Promise<void> {
    if (!this.dirty) return this.saveQueue;
    this.dirty = false;
    const operation = this.saveQueue.then(() => this.writeCurrent());
    this.saveQueue = operation.catch((error: unknown) => {
      console.warn("Не удалось сохранить сохранённые вкладки:", error);
    });
    return operation;
  }

  private async writeCurrent(): Promise<void> {
    const file: SavedTabsFile = {
      version: 1,
      savedTabs: this.records
    };
    await writeJsonFileAtomic(this.filePath, file);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

function normalizeUrl(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) throw new TypeError("Укажите ссылку вкладки.");
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)
    ? raw
    : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new TypeError("Некорректная ссылка вкладки.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("Ссылка должна начинаться с http:// или https://.");
  }
  return url.href;
}

function parseSavedTab(value: unknown): SavedTab | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  try {
    const fields = validateInput({
      title: typeof raw.title === "string" ? raw.title : "",
      url: typeof raw.url === "string" ? raw.url : "",
      description: typeof raw.description === "string" ? raw.description : ""
    });
    return {
      id: raw.id,
      ...fields,
      rightPanel: normalizeRightPanel(raw.rightPanel),
      rightPanelWidth: normalizeRightPanelWidth(raw.rightPanelWidth),
      pauseUntil: normalizePauseUntil(raw.pauseUntil),
      faviconUrl: sanitizeFaviconUrl(raw.faviconUrl),
      proxy: normalizeTabProxySettings(raw.proxy),
      privacy: parseTabPrivacySettings(raw.privacy),
      createdAt: normalizeTimestamp(raw.createdAt) ?? new Date().toISOString(),
      updatedAt: normalizeTimestamp(raw.updatedAt) ??
        normalizeTimestamp(raw.createdAt) ??
        new Date().toISOString()
    };
  } catch {
    return null;
  }
}

function isSavedTabsFile(value: unknown): value is SavedTabsFile {
  if (!value || typeof value !== "object") return false;
  const raw = value as Record<string, unknown>;
  return raw.version === 1 && Array.isArray(raw.savedTabs);
}

export function normalizeRightPanel(value: unknown): RightPanelContext {
  if (!value || typeof value !== "object") return emptyRightPanelContext();
  const raw = value as Record<string, unknown>;
  return {
    intellectId: nullableString(raw.intellectId),
    moduleId: nullableString(raw.moduleId),
    sessionId: nullableString(raw.sessionId)
  };
}

export function sameRightPanel(
  left: RightPanelContext,
  right: RightPanelContext
): boolean {
  return (
    left.intellectId === right.intellectId &&
    left.moduleId === right.moduleId &&
    left.sessionId === right.sessionId
  );
}

function nullableString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function validateInput(input: unknown): SavedTabInput {
  if (!input || typeof input !== "object") {
    throw new TypeError("Некорректные данные вкладки.");
  }
  const raw = input as Record<string, unknown>;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) throw new TypeError("Укажите название вкладки.");
  if (title.length > 120) {
    throw new TypeError("Название вкладки слишком длинное.");
  }
  const url = normalizeUrl(raw.url);
  const description =
    typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > 500) {
    throw new TypeError("Описание вкладки слишком длинное.");
  }
  return { title, url, description };
}

export function normalizePauseUntil(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function normalizeRightPanelWidth(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return SIDE_PANEL_DEFAULT_WIDTH;
  }
  return Math.max(1, Math.round(value));
}

export function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function normalizeTabProxyInput(value: unknown): TabProxyInput {
  if (value === undefined) return emptyProxyInput();
  if (!value || typeof value !== "object") {
    throw new TypeError("Некорректные настройки прокси вкладки.");
  }
  const raw = value as Record<string, unknown>;
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") {
    throw new TypeError("Некорректный переключатель прокси вкладки.");
  }
  if (raw.mode !== undefined && raw.mode !== "any" && raw.mode !== "manual") {
    throw new TypeError("Некорректный режим прокси вкладки.");
  }
  if (raw.proxyId !== undefined && raw.proxyId !== null && typeof raw.proxyId !== "string") {
    throw new TypeError("Некорректный выбранный прокси вкладки.");
  }
  return {
    enabled: raw.enabled === true,
    mode: raw.mode === "manual" ? "manual" : "any",
    proxyId: nullableString(raw.proxyId)
  };
}

export function normalizeTabProxySettings(value: unknown): TabProxySettings {
  if (!value || typeof value !== "object") {
    return emptyTabProxySettings();
  }
  const raw = value as Record<string, unknown>;
  const mode = raw.mode === "manual" ? "manual" : "any";
  return {
    enabled: raw.enabled === true,
    mode,
    proxyId: nullableString(raw.proxyId),
    workingProxyId: nullableString(raw.workingProxyId)
  };
}

function emptyProxyInput(): TabProxyInput {
  return { enabled: false, mode: "any", proxyId: null };
}

function cloneSavedTab(record: SavedTab): SavedTab {
  return {
    ...record,
    rightPanel: { ...record.rightPanel },
    proxy: { ...record.proxy },
    privacy: clonePrivacy(record.privacy)
  };
}

function clonePrivacy(privacy: TabPrivacySettings): TabPrivacySettings {
  return {
    identity: {
      ...privacy.identity,
      languages: [...privacy.identity.languages]
    },
    fingerprint: { ...privacy.fingerprint }
  };
}

export function normalizeTabPrivacyInput(
  value: TabPrivacyInput | undefined,
  current: TabPrivacySettings
): TabPrivacySettings {
  if (value === undefined) {
    return withSeed(clonePrivacy(current));
  }
  if (!value || typeof value !== "object") {
    throw new TypeError("Некорректные настройки приватности вкладки.");
  }
  const raw = value as Record<string, unknown>;
  const identity = normalizeIdentityInput(raw.identity, current.identity);
  const fingerprint = normalizeFingerprintInput(
    raw.fingerprint,
    current.fingerprint
  );
  return withSeed({ identity, fingerprint });
}

function normalizeIdentityInput(
  value: unknown,
  current: TabIdentitySettings
): TabIdentitySettings {
  if (value === undefined) {
    return {
      timezone: current.timezone,
      locale: current.locale,
      languages: [...current.languages]
    };
  }
  if (!value || typeof value !== "object") {
    throw new TypeError("Некорректные параметры гео-идентичности вкладки.");
  }
  const raw = value as Record<string, unknown>;
  const timezone =
    raw.timezone === undefined
      ? current.timezone
      : normalizeTimeZone(raw.timezone);
  const locale =
    raw.locale === undefined
      ? current.locale
      : normalizeLocale(raw.locale);
  const languages =
    raw.languages === undefined
      ? [...current.languages]
      : normalizeLanguages(raw.languages);
  return { timezone, locale, languages };
}

function normalizeFingerprintInput(
  value: unknown,
  current: TabFingerprintSettings
): TabFingerprintSettings {
  if (value === undefined) return { ...current };
  if (!value || typeof value !== "object") {
    throw new TypeError("Некорректные настройки отпечатка вкладки.");
  }
  const raw = value as Record<string, unknown>;
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") {
    throw new TypeError("Некорректный переключатель отпечатка вкладки.");
  }
  let seed = current.seed;
  if (raw.seed !== undefined) {
    if (typeof raw.seed !== "string") {
      throw new TypeError("Некорректный seed отпечатка вкладки.");
    }
    seed = raw.seed.trim().toLowerCase();
    if (seed && !/^[a-f0-9]{16,64}$/.test(seed)) {
      throw new TypeError("Seed отпечатка должен быть hex-строкой.");
    }
  }
  return {
    enabled: raw.enabled === undefined ? current.enabled : raw.enabled === true,
    seed
  };
}

function parseTabPrivacySettings(value: unknown): TabPrivacySettings {
  if (!value || typeof value !== "object") {
    return emptyTabPrivacySettings();
  }
  try {
    return normalizeTabPrivacyInput(value as TabPrivacyInput, emptyTabPrivacySettings());
  } catch {
    return emptyTabPrivacySettings();
  }
}

function normalizeTimeZone(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new TypeError("Некорректный часовой пояс вкладки.");
  }
  const candidate = value.trim();
  if (!candidate) return null;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: candidate
    }).resolvedOptions().timeZone;
  } catch {
    throw new TypeError("Некорректный часовой пояс вкладки.");
  }
}

function normalizeLocale(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new TypeError("Некорректная локаль вкладки.");
  }
  const candidate = value.trim();
  if (!candidate) return null;
  try {
    return Intl.getCanonicalLocales(candidate)[0] ?? null;
  } catch {
    throw new TypeError("Некорректная локаль вкладки.");
  }
}

function normalizeLanguages(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new TypeError("Некорректный список языков вкладки.");
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      throw new TypeError("Некорректный язык в списке языков вкладки.");
    }
    const candidate = item.trim();
    if (!candidate) continue;
    let canonical: string;
    try {
      canonical = Intl.getCanonicalLocales(candidate)[0] ?? "";
    } catch {
      throw new TypeError("Некорректный язык в списке языков вкладки.");
    }
    if (canonical && !result.includes(canonical)) result.push(canonical);
  }
  if (result.length > 12) {
    throw new TypeError("Слишком длинный список языков вкладки.");
  }
  return result;
}

function withSeed(privacy: TabPrivacySettings): TabPrivacySettings {
  if (!privacy.fingerprint.seed) {
    privacy.fingerprint.seed = randomBytes(16).toString("hex");
  }
  return privacy;
}
