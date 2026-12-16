import type { RightPanelContext } from "../../shared/tab-context.js";
import {
  isMissingFileError,
  readJsonFile,
  writeJsonFileAtomic
} from "../storage/atomic-json.js";
import { emptyRightPanelContext } from "../../shared/tab-context.js";

export const DEFAULT_TEMPORARY_DESCRIPTION = "Разовая вкладка";

export interface SavedSessionTab {
  id: string;
  kind: "saved";
  title: string;
  url: string;
}

export interface TemporarySessionTab {
  id: string;
  kind: "temporary";
  title: string;
  url: string;
  description: string;
  rightPanel: RightPanelContext;
  createdAt: string;
  updatedAt: string;
}

export type BrowserSessionTab = SavedSessionTab | TemporarySessionTab;

export interface BrowserSessionState {
  activeTabId: string | null;
  tabs: BrowserSessionTab[];
}

interface BrowserSessionFile extends BrowserSessionState {
  version: 1;
}

export class BrowserSessionStore {
  private state: BrowserSessionState = { activeTabId: null, tabs: [] };
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveQueue: Promise<void> = Promise.resolve();
  private dirty = false;
  private loadError = false;

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    this.loadError = false;
    try {
      const raw = await readJsonFile(this.filePath);
      const parsed = parseSessionFile(raw);
      this.state = parsed.state;
      this.loadError = parsed.failed;
    } catch (error) {
      if (!isMissingFileError(error)) {
        this.loadError = true;
        console.warn("Не удалось прочитать сессию вкладок ЛЕГИОНА:", error);
      }
      this.state = { activeTabId: null, tabs: [] };
    }
  }

  hadLoadError(): boolean {
    return this.loadError;
  }

  getState(): BrowserSessionState {
    return cloneState(this.state);
  }

  replace(next: BrowserSessionState): void {
    this.state = sanitizeState(next);
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.enqueueSave().catch((error: unknown) => {
        console.warn("Не удалось сохранить сессию вкладок:", error);
      });
    }, 100);
  }

  async flush(): Promise<void> {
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
      console.warn("Не удалось сохранить сессию вкладок:", error);
    });
    return operation;
  }

  private async writeCurrent(): Promise<void> {
    const file: BrowserSessionFile = {
      version: 1,
      activeTabId: this.state.activeTabId,
      tabs: this.state.tabs
    };
    await writeJsonFileAtomic(this.filePath, file);
  }
}

function parseSessionFile(value: unknown): {
  state: BrowserSessionState;
  failed: boolean;
} {
  if (!value || typeof value !== "object") {
    return { state: { activeTabId: null, tabs: [] }, failed: true };
  }
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || !Array.isArray(raw.tabs)) {
    return { state: { activeTabId: null, tabs: [] }, failed: true };
  }
  const tabs: BrowserSessionTab[] = [];
  const seen = new Set<string>();
  let failed = false;
  for (const candidate of raw.tabs) {
    const parsed = parseSessionTab(candidate);
    if (!parsed || seen.has(parsed.id)) {
      failed = true;
      continue;
    }
    seen.add(parsed.id);
    tabs.push(parsed);
  }
  const state = sanitizeState({
    activeTabId: typeof raw.activeTabId === "string" ? raw.activeTabId : null,
    tabs
  });
  return { state, failed };
}

function parseSessionTab(value: unknown): BrowserSessionTab | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (raw.kind === "saved") {
    return {
      id: raw.id,
      kind: "saved",
      title: typeof raw.title === "string" ? raw.title : "",
      url: typeof raw.url === "string" ? raw.url : ""
    };
  }
  if (raw.kind !== "temporary") return null;
  const now = new Date().toISOString();
  return {
    id: raw.id,
    kind: "temporary",
    title: typeof raw.title === "string" ? raw.title : "",
    url: typeof raw.url === "string" ? raw.url : "",
    description:
      typeof raw.description === "string" && raw.description.trim()
        ? raw.description.trim()
        : DEFAULT_TEMPORARY_DESCRIPTION,
    rightPanel: parseRightPanel(raw.rightPanel),
    createdAt:
      typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : now,
    updatedAt:
      typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : now
  };
}

function sanitizeState(state: BrowserSessionState): BrowserSessionState {
  const tabs = state.tabs.map((tab) =>
    tab.kind === "temporary"
      ? {
          ...tab,
          description:
            typeof tab.description === "string" && tab.description.trim()
              ? tab.description.trim()
              : DEFAULT_TEMPORARY_DESCRIPTION,
          rightPanel: parseRightPanel(tab.rightPanel)
        }
      : { ...tab }
  );
  const ids = new Set(tabs.map((tab) => tab.id));
  const activeTabId =
    state.activeTabId && ids.has(state.activeTabId)
      ? state.activeTabId
      : tabs[0]?.id ?? null;
  return { activeTabId, tabs };
}

function parseRightPanel(value: unknown): RightPanelContext {
  if (!value || typeof value !== "object") return emptyRightPanelContext();
  const raw = value as Record<string, unknown>;
  return {
    intellectId: nullableString(raw.intellectId),
    moduleId: nullableString(raw.moduleId),
    sessionId: nullableString(raw.sessionId)
  };
}

function nullableString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function cloneState(state: BrowserSessionState): BrowserSessionState {
  return {
    activeTabId: state.activeTabId,
    tabs: state.tabs.map((tab) =>
      tab.kind === "temporary"
        ? { ...tab, rightPanel: { ...tab.rightPanel } }
        : { ...tab }
    )
  };
}
