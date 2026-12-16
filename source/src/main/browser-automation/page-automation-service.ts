import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { DownloadItem, Session, WebContents } from "electron";
import type { TabManager } from "../tabs/tab-manager.js";
import {
  PageJournalStore,
  type PageJournalEntry
} from "./page-journal-store.js";
import {
  PAGE_HELPERS_SOURCE,
  PAGE_ROOT_META_SOURCE,
  PAGE_SNAPSHOT_SOURCE
} from "./page-runtime.js";
import {
  PageAutomationError,
  PageErrorCode,
  type PageDialogInfo,
  type PageDownloadInfo,
  type PageEvent,
  type PageFrameInfo,
  type PageLocateResult,
  type PageModifier,
  type PageRect,
  type PageScreenshotInfo,
  type PageSnapshot,
  type PageSnapshotElement,
  type PageSnapshotOptions,
  type PageTarget
} from "./page-types.js";

const CDP_PROTOCOL = "1.3";
const COMMAND_TIMEOUT_MS = 15_000;
const DEFAULT_SNAPSHOT_LIMIT = 200;
const MAX_SNAPSHOT_LIMIT = 500;
const MAX_EVENTS = 300;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 10_000;
const MAX_DOWNLOAD_TIMEOUT_MS = 120_000;
const MAX_TOOL_OUTPUT_CHARS = 60_000;

export interface PageClickOptions extends PageTarget {
  button?: "left" | "middle" | "right";
  clickCount?: number;
  modifiers?: PageModifier[];
  expectDownload?: boolean;
  downloadTimeoutMs?: number;
  signal?: AbortSignal;
}

export interface PageClickOutcome {
  tabId: string;
  pageKey: string;
  ref?: string;
  key?: string;
  frameId?: string;
  clicked: true;
  download: PageDownloadInfo | null;
  dialog: PageDialogInfo | null;
}

export interface PageClickUnseenOutcome {
  tabId: string;
  pageKey: string;
  clicked: PageClickOutcome[];
  skipped: number;
  failed: Array<{
    key: string;
    ref: string;
    name: string;
    error: { code: string; message: string };
  }>;
  truncated: boolean;
}

export interface PageTypeOptions extends PageTarget {
  text: string;
  clear?: boolean;
  submit?: boolean;
  signal?: AbortSignal;
}

export interface PagePressOptions extends PageTarget {
  keys: string | string[];
  modifiers?: PageModifier[];
  signal?: AbortSignal;
}

export interface PageMouseOptions {
  tabId: string;
  mouseAction: "move" | "down" | "up" | "wheel";
  x: number;
  y: number;
  button?: "left" | "middle" | "right";
  modifiers?: PageModifier[];
  deltaX?: number;
  deltaY?: number;
  signal?: AbortSignal;
}

export interface PageHoverOptions extends PageTarget {
  modifiers?: PageModifier[];
  signal?: AbortSignal;
}

export interface PageDragOptions extends PageTarget {
  toRef?: string;
  toKey?: string;
  toSelector?: string;
  toMatch?: string | string[];
  toX?: number;
  toY?: number;
  signal?: AbortSignal;
}

export interface PageScrollOptions extends PageTarget {
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
  signal?: AbortSignal;
}

export interface PageSetValueOptions extends PageTarget {
  value: string;
  signal?: AbortSignal;
}

export interface PageSelectOptions extends PageTarget {
  value: string;
  signal?: AbortSignal;
}

export interface PageCheckOptions extends PageTarget {
  checked?: boolean;
  signal?: AbortSignal;
}

export interface PageUploadOptions extends PageTarget {
  files: string[];
  signal?: AbortSignal;
}

export interface PageWaitOptions {
  tabId: string;
  selector?: string;
  text?: string;
  ms?: number;
  timeoutMs?: number;
  frameId?: string;
  signal?: AbortSignal;
}

export interface PageEvaluateOptions {
  tabId: string;
  expression: string;
  frameId?: string;
  awaitPromise?: boolean;
  signal?: AbortSignal;
}

export interface PageScreenshotOptions {
  tabId: string;
  format?: "png" | "jpeg";
  quality?: number;
  fullPage?: boolean;
  ref?: string;
  signal?: AbortSignal;
}

export interface PageDialogOptions {
  tabId: string;
  accept: boolean;
  promptText?: string;
  signal?: AbortSignal;
}

export interface PageJournalOptions {
  tabId: string;
  reset?: boolean;
  signal?: AbortSignal;
}

export interface PageCdpOptions {
  tabId: string;
  method: string;
  params?: Record<string, unknown>;
  sessionId?: string;
  signal?: AbortSignal;
}

interface RefInfo {
  ref: string;
  key: string;
  frameId: string;
  role: string;
  name: string;
}

interface DownloadWaiter {
  resolve: (info: PageDownloadInfo) => void;
  reject: (error: PageAutomationError) => void;
  timer: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  onAbort?: () => void;
}

interface PageSessionState {
  tabId: string;
  contents: WebContents;
  queue: Promise<void>;
  refs: Map<string, RefInfo>;
  keys: Map<string, RefInfo>;
  pageKey: string;
  events: PageEvent[];
  dialog: PageDialogInfo | null;
  downloads: PageDownloadInfo[];
  downloadWaiters: DownloadWaiter[];
  prepared: boolean;
  listenerInstalled: boolean;
  ownedDebugger: boolean;
  domainsEnabled: boolean;
  removeListener?: () => void;
}

type ResolvedTarget =
  | {
      kind: "element";
      info: RefInfo;
      locate: PageLocateResult;
    }
  | {
      kind: "point";
      x: number;
      y: number;
    };

interface RawFrameTree {
  frame?: {
    id?: string;
    parentId?: string;
    url?: string;
    name?: string;
  };
  childFrames?: RawFrameTree[];
}

interface FrameData {
  frame: PageFrameInfo;
  elements: PageSnapshotElement[];
  text: string;
  truncated: boolean;
}

function stripHash(url: string): string {
  const index = url.indexOf("#");
  return index >= 0 ? url.slice(0, index) : url;
}

function nowIso(): string {
  return new Date().toISOString();
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PageAutomationError(PageErrorCode.Cancelled, "Операция отменена."));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new PageAutomationError(PageErrorCode.Cancelled, "Операция отменена."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new PageAutomationError(PageErrorCode.Cancelled, "Операция отменена.");
  }
}

function safeFileName(value: string): string {
  const base = basename(value || "download").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  return base.trim() || "download";
}

export class PageAutomationService {
  private readonly journalStore: PageJournalStore;
  private readonly sessions = new Map<string, PageSessionState>();
  private readonly webContentsToTab = new Map<number, string>();
  private readonly downloadListeners = new Map<
    Session,
    (event: Electron.Event, item: DownloadItem, contents: WebContents) => void
  >();
  private readonly unsubscribeTabClosed: () => void;
  private readonly downloadRoot: string;
  private readonly traceRoot: string;
  private disposed = false;

  constructor(
    private readonly options: {
      tabs: TabManager;
      dataRoot: string;
    }
  ) {
    this.journalStore = new PageJournalStore(join(options.dataRoot, "page-journal"));
    this.downloadRoot = join(options.dataRoot, "page-downloads");
    this.traceRoot = join(options.dataRoot, "page-traces");
    this.unsubscribeTabClosed = options.tabs.onTabClosed((tabId, kind) => {
      void this.handleTabClosed(tabId, kind);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeTabClosed();
    for (const state of this.sessions.values()) {
      state.removeListener?.();
      for (const waiter of [...state.downloadWaiters]) {
        state.downloadWaiters = state.downloadWaiters.filter((entry) => entry !== waiter);
        clearTimeout(waiter.timer);
        if (waiter.signal && waiter.onAbort) {
          waiter.signal.removeEventListener("abort", waiter.onAbort);
        }
        waiter.reject(
          new PageAutomationError(PageErrorCode.TargetClosed, "Вкладка закрыта.")
        );
      }
      if (
        state.ownedDebugger &&
        !state.contents.isDestroyed() &&
        state.contents.debugger.isAttached()
      ) {
        try {
          state.contents.debugger.detach();
        } catch {
          // The tab may already be closing.
        }
      }
    }
    for (const [session, listener] of this.downloadListeners) {
      session.off("will-download", listener);
    }
    this.downloadListeners.clear();
    this.sessions.clear();
    this.webContentsToTab.clear();
    void this.journalStore.flush();
  }

  async snapshot(options: PageSnapshotOptions): Promise<PageSnapshot> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      try {
        return await this.snapshotInternal(state, options);
      } catch (error) {
        if (
          error instanceof PageAutomationError &&
          error.code === PageErrorCode.Navigation
        ) {
          await delay(300, options.signal);
          return this.snapshotInternal(state, options);
        }
        throw error;
      }
    });
  }

  async click(options: PageClickOptions): Promise<PageClickOutcome> {
    return this.withTab(
      options.tabId,
      options.signal,
      (state) => this.clickTarget(state, options, options.signal),
      { requireActive: true }
    );
  }

  async clickUnseen(
    options: PageSnapshotOptions & {
      max?: number;
      expectDownload?: boolean;
      downloadTimeoutMs?: number;
    }
  ): Promise<PageClickUnseenOutcome> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const limit = 500;
      const snapshot = await this.snapshotInternal(state, {
        ...options,
        onlyUnseen: false,
        limit,
        signal: options.signal
      });
      const max = Math.max(1, Math.min(100, Math.floor(options.max ?? 20)));
      const matching = snapshot.elements;
      const skipped = matching.filter((element) => element.clicked).length;
      const unseen = matching.filter((element) => !element.clicked);
      const clicked: PageClickOutcome[] = [];
      const failed: PageClickUnseenOutcome["failed"] = [];
      for (const element of unseen.slice(0, max)) {
        throwIfAborted(options.signal);
        const target: PageClickOptions = {
          ...options,
          tabId: options.tabId,
          ref: element.ref,
          key: element.key,
          frameId: element.frameId,
          expectDownload: options.expectDownload === true,
          downloadTimeoutMs: options.downloadTimeoutMs
        };
        try {
          const outcome = await this.clickTarget(state, target, options.signal);
          clicked.push(outcome);
        } catch (error) {
          const pageError =
            error instanceof PageAutomationError
              ? error
              : new PageAutomationError(
                  PageErrorCode.CdpError,
                  error instanceof Error ? error.message : String(error)
                );
          failed.push({
            key: element.key,
            ref: element.ref,
            name: element.name,
            error: { code: pageError.code, message: pageError.message }
          });
        }
      }
      return {
        tabId: state.tabId,
        pageKey: snapshot.pageKey,
        clicked,
        skipped,
        failed,
        truncated: snapshot.truncated
      };
    }, { requireActive: true });
  }

  async typeText(options: PageTypeOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const resolved = await this.resolveTarget(state, options, options.signal);
      if (resolved.kind === "point") {
        throw new PageAutomationError(
          PageErrorCode.NotInteractable,
          "Для ввода текста нужен элемент ввода, а не координаты."
        );
      }
      const focusExpression = this.focusExpression(
        resolved.info.ref,
        options.clear === true
      );
      const focus = await this.evaluateIsolated<{
        found?: boolean;
        editable?: boolean;
        tag?: string;
        type?: string;
      }>(state, resolved.info.frameId, focusExpression, false);
      if (!focus.found) {
        throw new PageAutomationError(PageErrorCode.StaleRef, "Элемент не найден на странице.");
      }
      if (!focus.editable) {
        throw new PageAutomationError(
          PageErrorCode.NotInteractable,
          "Элемент не является полем ввода."
        );
      }
      if (options.text.length > 0) {
        await this.command(state, "Input.insertText", { text: options.text });
      }
      if (options.submit) {
        await this.pressKeyString(state, "Enter", 0);
      }
      return {
        typed: true,
        ref: resolved.info.ref,
        key: resolved.info.key,
        frameId: resolved.info.frameId,
        length: options.text.length
      };
    }, { requireActive: true });
  }

  async press(options: PagePressOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      if (options.ref || options.key || options.selector || options.match) {
        const resolved = await this.resolveTarget(state, options, options.signal);
        if (resolved.kind === "element") {
          const focus = await this.evaluateIsolated<{ found?: boolean }>(
            state,
            resolved.info.frameId,
            this.focusExpression(resolved.info.ref, false),
            false
          );
          if (!focus.found) {
            throw new PageAutomationError(PageErrorCode.StaleRef, "Элемент не найден на странице.");
          }
        } else {
          await this.mouseClickPoint(
            state,
            resolved.x,
            resolved.y,
            "left",
            1,
            options.modifiers ?? [],
            options.signal
          );
        }
      }
      const baseModifiers = this.modifierMask(options.modifiers ?? []);
      const keys = Array.isArray(options.keys) ? options.keys : [options.keys];
      for (const key of keys) {
        await this.pressKeyString(state, key, baseModifiers);
      }
      return { pressed: keys };
    }, { requireActive: true });
  }

  async mouse(options: PageMouseOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      throwIfAborted(options.signal);
      const x = this.requireFiniteNumber(options.x, "x");
      const y = this.requireFiniteNumber(options.y, "y");
      if (options.mouseAction === "wheel") {
        await this.command(state, "Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x,
          y,
          deltaX: options.deltaX ?? 0,
          deltaY: options.deltaY ?? 0,
          modifiers: this.modifierMask(options.modifiers ?? [])
        });
      } else if (options.mouseAction === "move") {
        await this.command(state, "Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x,
          y,
          modifiers: this.modifierMask(options.modifiers ?? [])
        });
      } else if (options.mouseAction === "down" || options.mouseAction === "up") {
        const button = options.button ?? "left";
        await this.command(state, "Input.dispatchMouseEvent", {
          type: options.mouseAction === "down" ? "mousePressed" : "mouseReleased",
          x,
          y,
          button,
          buttons: options.mouseAction === "down" ? this.buttonMask(button) : 0,
          clickCount: 1,
          modifiers: this.modifierMask(options.modifiers ?? [])
        });
      } else {
        throw new PageAutomationError(PageErrorCode.InvalidInput, "Неизвестное действие мыши.");
      }
      return { mouse: options.mouseAction, x, y };
    }, { requireActive: true });
  }

  async hover(options: PageHoverOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const resolved = await this.resolveTarget(state, options, options.signal);
      if (resolved.kind === "point") {
        await this.command(state, "Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: resolved.x,
          y: resolved.y,
          modifiers: this.modifierMask(options.modifiers ?? [])
        });
        return { hovered: true, x: resolved.x, y: resolved.y };
      }
      const point = this.targetCenter(resolved.locate, "hover");
      await this.command(state, "Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: point.x,
        y: point.y,
        modifiers: this.modifierMask(options.modifiers ?? [])
      });
      return {
        hovered: true,
        x: point.x,
        y: point.y,
        ref: resolved.info.ref,
        key: resolved.info.key
      };
    }, { requireActive: true });
  }

  async drag(options: PageDragOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const from = await this.resolveTarget(state, options, options.signal);
      const to = await this.resolveTarget(
        state,
        {
          tabId: options.tabId,
          ref: options.toRef,
          key: options.toKey,
          selector: options.toSelector,
          match: options.toMatch,
          frameId: options.frameId,
          x: options.toX,
          y: options.toY
        },
        options.signal,
        true
      );
      const start =
        from.kind === "point"
          ? { x: from.x, y: from.y }
          : this.targetCenter(
              await this.locateByInfo(state, from.info, false),
              "drag"
            );
      const end =
        to.kind === "point"
          ? { x: to.x, y: to.y }
          : this.targetCenter(
              await this.locateByInfo(state, to.info, false),
              "drag"
            );
      await this.command(state, "Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: start.x,
        y: start.y,
        button: "none",
        buttons: 0
      });
      await this.command(state, "Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: start.x,
        y: start.y,
        button: "left",
        buttons: 1,
        clickCount: 1
      });
      for (let step = 1; step <= 8; step += 1) {
        await this.command(state, "Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: start.x + ((end.x - start.x) * step) / 8,
          y: start.y + ((end.y - start.y) * step) / 8,
          button: "left",
          buttons: 1
        });
      }
      await this.command(state, "Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: end.x,
        y: end.y,
        button: "left",
        buttons: 0,
        clickCount: 1
      });
      return { dragged: true, from: start, to: end };
    }, { requireActive: true });
  }

  async scroll(options: PageScrollOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      let point: { x: number; y: number };
      if (options.ref || options.key || options.selector || options.match) {
        const resolved = await this.resolveTarget(state, options, options.signal);
        point =
          resolved.kind === "point"
            ? { x: resolved.x, y: resolved.y }
            : this.targetCenter(resolved.locate, "scroll");
      } else {
        const meta = await this.rootMeta(state);
        point = {
          x: meta.viewport.width / 2,
          y: meta.viewport.height / 2
        };
      }
      const amount = Math.max(1, Math.min(10_000, Math.floor(options.amount ?? 600)));
      const direction = options.direction ?? "down";
      const deltaX = direction === "left" ? -amount : direction === "right" ? amount : 0;
      const deltaY = direction === "up" ? -amount : direction === "down" ? amount : 0;
      await this.command(state, "Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: point.x,
        y: point.y,
        deltaX,
        deltaY
      });
      await delay(50, options.signal);
      return { scrolled: true, direction, amount };
    }, { requireActive: true });
  }

  async setValue(options: PageSetValueOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const resolved = await this.resolveTarget(state, options, options.signal);
      if (resolved.kind === "point") {
        throw new PageAutomationError(
          PageErrorCode.NotInteractable,
          "Для set_value нужен элемент формы."
        );
      }
      const result = await this.evaluateIsolated<{
        found?: boolean;
        editable?: boolean;
      }>(
        state,
        resolved.info.frameId,
        this.setValueExpression(resolved.info.ref, options.value),
        true
      );
      if (!result.found) {
        throw new PageAutomationError(PageErrorCode.StaleRef, "Элемент не найден на странице.");
      }
      if (!result.editable) {
        throw new PageAutomationError(
          PageErrorCode.NotInteractable,
          "Элемент не поддерживает set_value."
        );
      }
      return {
        set: true,
        ref: resolved.info.ref,
        key: resolved.info.key,
        frameId: resolved.info.frameId
      };
    });
  }

  async selectOption(options: PageSelectOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const resolved = await this.resolveTarget(state, options, options.signal);
      if (resolved.kind === "point") {
        throw new PageAutomationError(
          PageErrorCode.NotInteractable,
          "Для select нужен элемент select."
        );
      }
      const result = await this.evaluateIsolated<{
        found?: boolean;
        selected?: boolean;
        value?: string;
        label?: string;
      }>(
        state,
        resolved.info.frameId,
        this.selectExpression(resolved.info.ref, options.value),
        false
      );
      if (!result.found) {
        throw new PageAutomationError(PageErrorCode.StaleRef, "Элемент не найден на странице.");
      }
      if (!result.selected) {
        throw new PageAutomationError(
          PageErrorCode.ElementNotFound,
          `Опция «${options.value}» не найдена.`
        );
      }
      return {
        selected: true,
        value: result.value,
        label: result.label,
        ref: resolved.info.ref,
        key: resolved.info.key
      };
    });
  }

  async check(options: PageCheckOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const resolved = await this.resolveTarget(state, options, options.signal);
      if (resolved.kind === "point") {
        throw new PageAutomationError(
          PageErrorCode.NotInteractable,
          "Для check нужен checkbox/radio."
        );
      }
      const current = await this.evaluateIsolated<{
        found?: boolean;
        checkable?: boolean;
        checked?: boolean;
      }>(
        state,
        resolved.info.frameId,
        this.checkStateExpression(resolved.info.ref),
        false
      );
      if (!current.found) {
        throw new PageAutomationError(PageErrorCode.StaleRef, "Элемент не найден на странице.");
      }
      if (!current.checkable) {
        throw new PageAutomationError(
          PageErrorCode.NotInteractable,
          "Элемент не является checkbox/radio."
        );
      }
      const desired = options.checked ?? true;
      if (Boolean(current.checked) === desired) {
        return {
          checked: desired,
          changed: false,
          ref: resolved.info.ref,
          key: resolved.info.key
        };
      }
      const point = this.targetCenter(resolved.locate, "check");
      await this.mouseClickPoint(
        state,
        point.x,
        point.y,
        "left",
        1,
        [],
        options.signal
      );
      const after = await this.evaluateIsolated<{ checked?: boolean }>(
        state,
        resolved.info.frameId,
        this.checkStateExpression(resolved.info.ref),
        false
      );
      await this.recordAction(state, resolved.info, "check", {
        status: "clicked"
      });
      return {
        checked: Boolean(after.checked),
        changed: true,
        ref: resolved.info.ref,
        key: resolved.info.key
      };
    }, { requireActive: true });
  }

  async upload(options: PageUploadOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const files = options.files.map((file) => {
        if (typeof file !== "string" || file.trim().length === 0) {
          throw new PageAutomationError(PageErrorCode.InvalidInput, "files: ожидаются пути.");
        }
        if (!existsSync(file)) {
          throw new PageAutomationError(
            PageErrorCode.InvalidInput,
            `Файл не найден: ${file}`
          );
        }
        return file;
      });
      const resolved = await this.resolveTarget(state, options, options.signal);
      if (resolved.kind === "point") {
        throw new PageAutomationError(
          PageErrorCode.NotInteractable,
          "Для upload нужен file input."
        );
      }
      const contextId = await this.createIsolatedContext(
        state,
        resolved.info.frameId
      );
      const evaluated = await this.command(state, "Runtime.evaluate", {
        expression: `(() => { ${PAGE_HELPERS_SOURCE} return pageFindByRef(${JSON.stringify(
          resolved.info.ref
        )}); })()`,
        contextId,
        returnByValue: false
      });
      const objectId = evaluated?.result?.objectId;
      if (typeof objectId !== "string") {
        throw new PageAutomationError(PageErrorCode.StaleRef, "Элемент не найден на странице.");
      }
      try {
        await this.command(state, "DOM.setFileInputFiles", { files, objectId });
      } catch (firstError) {
        let nodeId: number | undefined;
        try {
          const requested = await this.command(state, "DOM.requestNode", {
            objectId
          });
          if (typeof requested?.nodeId === "number") nodeId = requested.nodeId;
        } catch {
          // Fall back to the original error below.
        }
        if (nodeId === undefined) throw firstError;
        await this.command(state, "DOM.setFileInputFiles", { files, nodeId });
      }
      return { uploaded: files.length, files, ref: resolved.info.ref };
    });
  }

  async wait(options: PageWaitOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const hasSelector = typeof options.selector === "string" && options.selector.length > 0;
      const hasText = typeof options.text === "string" && options.text.length > 0;
      if (!hasSelector && !hasText) {
        const ms = Math.max(0, Math.min(60_000, Math.floor(options.ms ?? 0)));
        await delay(ms, options.signal);
        return { waited: true, ms };
      }
      const timeoutMs = Math.max(100, Math.min(120_000, Math.floor(options.timeoutMs ?? 10_000)));
      const frameId = options.frameId ?? (await this.rootFrame(state)).id;
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        throwIfAborted(options.signal);
        const expression = `(() => { ${PAGE_HELPERS_SOURCE} ` +
          `${hasSelector ? `const selector = ${JSON.stringify(options.selector)};` : ""} ` +
          `${hasText ? `const wanted = ${JSON.stringify(options.text)};` : ""} ` +
          `const found = ${hasSelector ? "pageDeepFind(document, (el) => { try { return el.matches(selector); } catch (_) { return false; } })" : "document.body"}; ` +
          `const textOk = ${hasText ? "pageNormalize(document.body ? (document.body.innerText || document.body.textContent || '') : '').toLowerCase().includes(String(wanted).toLowerCase())" : "true"}; ` +
          `return Boolean(found && textOk); })()`;
        const matched = await this.evaluateIsolated<boolean>(
          state,
          frameId,
          expression,
          false
        );
        if (matched) {
          return { waited: true, selector: options.selector, text: options.text };
        }
        await delay(100, options.signal);
      }
      throw new PageAutomationError(
        PageErrorCode.Timeout,
        "Ожидаемый элемент или текст не появился вовремя."
      );
    });
  }

  async evaluate(options: PageEvaluateOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      let result: any;
      if (options.frameId) {
        result = await this.evaluateIsolatedRaw(
          state,
          options.frameId,
          options.expression,
          options.awaitPromise !== false
        );
      } else {
        result = await this.command(state, "Runtime.evaluate", {
          expression: options.expression,
          awaitPromise: options.awaitPromise !== false,
          returnByValue: true,
          userGesture: true
        });
      }
      this.throwOnException(result);
      const value = result?.result?.value;
      return {
        type: result?.result?.type ?? "undefined",
        value: value === undefined ? null : value,
        description: result?.result?.description
      };
    });
  }

  async screenshot(options: PageScreenshotOptions): Promise<PageScreenshotInfo> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      throwIfAborted(options.signal);
      const format = options.format === "jpeg" ? "jpeg" : "png";
      const params: Record<string, unknown> = {
        format,
        fromSurface: true,
        captureBeyondViewport: options.fullPage === true || Boolean(options.ref)
      };
      if (format === "jpeg") {
        params.quality = Math.max(0, Math.min(100, Math.floor(options.quality ?? 90)));
      }
      let mode: PageScreenshotInfo["mode"] = options.ref
        ? "element"
        : options.fullPage
          ? "full"
          : "viewport";
      let imageWidth = 0;
      let imageHeight = 0;
      if (options.ref) {
        const resolved = await this.resolveTarget(
          state,
          { tabId: options.tabId, ref: options.ref },
          options.signal
        );
        if (resolved.kind !== "element") {
          throw new PageAutomationError(
            PageErrorCode.InvalidInput,
            "screenshot: нужен ref элемента."
          );
        }
        const meta = await this.rootMeta(state);
        params.clip = {
          x: resolved.locate.rect.x + meta.viewport.scrollX,
          y: resolved.locate.rect.y + meta.viewport.scrollY,
          width: Math.max(1, resolved.locate.localRect.width),
          height: Math.max(1, resolved.locate.localRect.height),
          scale: 1
        };
        imageWidth = Math.round(resolved.locate.localRect.width);
        imageHeight = Math.round(resolved.locate.localRect.height);
      } else if (options.fullPage) {
        const metrics = await this.command(state, "Page.getLayoutMetrics", {});
        const size = metrics?.cssContentSize ?? metrics?.contentSize;
        if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height)) {
          throw new PageAutomationError(
            PageErrorCode.CdpError,
            "Не удалось определить размер страницы."
          );
        }
        params.clip = {
          x: 0,
          y: 0,
          width: Math.max(1, Math.ceil(size.width)),
          height: Math.max(1, Math.ceil(size.height)),
          scale: 1
        };
        imageWidth = Math.max(1, Math.ceil(size.width));
        imageHeight = Math.max(1, Math.ceil(size.height));
      } else {
        const meta = await this.rootMeta(state);
        imageWidth = Math.max(1, Math.round(meta.viewport.width));
        imageHeight = Math.max(1, Math.round(meta.viewport.height));
      }
      const captured = await this.command(state, "Page.captureScreenshot", params);
      const base64 = captured?.data;
      if (typeof base64 !== "string") {
        throw new PageAutomationError(
          PageErrorCode.CdpError,
          "CDP не вернул изображение."
        );
      }
      const buffer = Buffer.from(base64, "base64");
      const directory = join(this.traceRoot, state.tabId, "screenshots");
      await mkdir(directory, { recursive: true });
      const extension = format === "jpeg" ? "jpg" : "png";
      const filePath = join(
        directory,
        `screenshot-${Date.now()}-${randomUUID().slice(0, 8)}.${extension}`
      );
      await writeFile(filePath, buffer);
      return {
        path: filePath,
        width: imageWidth,
        height: imageHeight,
        format,
        mimeType: format === "jpeg" ? "image/jpeg" : "image/png",
        bytes: buffer.byteLength,
        sha256: createHash("sha256").update(buffer).digest("hex"),
        mode,
        imageBase64: base64
      };
    });
  }

  async dialog(options: PageDialogOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      if (!state.dialog) {
        throw new PageAutomationError(PageErrorCode.NoDialog, "Активного JS-диалога нет.");
      }
      await this.command(state, "Page.handleJavaScriptDialog", {
        accept: options.accept,
        ...(options.promptText !== undefined ? { promptText: options.promptText } : {})
      });
      state.dialog = null;
      return { accepted: options.accept };
    }, { allowDialog: true });
  }

  async downloads(tabId: string, signal?: AbortSignal): Promise<PageDownloadInfo[]> {
    return this.withTab(tabId, signal, async (state) => [...state.downloads], {
      allowDialog: true
    });
  }

  async events(tabId: string, signal?: AbortSignal): Promise<PageEvent[]> {
    return this.withTab(tabId, signal, async (state) => [...state.events], {
      allowDialog: true
    });
  }

  async journal(options: PageJournalOptions): Promise<Record<string, unknown>> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      const pageKey = stripHash(state.contents.getURL() || state.pageKey);
      if (options.reset) {
        await this.journalStore.reset(state.tabId, pageKey);
        return { pageKey, entries: {}, reset: true };
      }
      const entries = await this.journalStore.entries(state.tabId, pageKey);
      return { pageKey, entries };
    }, { allowDialog: true });
  }

  async cdp(options: PageCdpOptions): Promise<unknown> {
    return this.withTab(options.tabId, options.signal, async (state) => {
      if (typeof options.method !== "string" || options.method.trim().length === 0) {
        throw new PageAutomationError(PageErrorCode.InvalidInput, "cdp: нужен method.");
      }
      const result = await this.command(
        state,
        options.method,
        options.params ?? {},
        options.sessionId
      );
      return this.capCdpResult(result);
    }, { allowDialog: true });
  }

  private async withTab<T>(
    tabId: string,
    signal: AbortSignal | undefined,
    task: (state: PageSessionState) => Promise<T>,
    options: {
      allowDialog?: boolean;
      requireActive?: boolean;
    } = {}
  ): Promise<T> {
    if (this.disposed) {
      throw new PageAutomationError(PageErrorCode.Unavailable, "Сервис страницы остановлен.");
    }
    throwIfAborted(signal);
    const state = this.ensureSession(tabId);
    const run = state.queue.then(
      async () => {
        await this.prepare(state);
        if (options.requireActive) this.requireActiveTab(state);
        if (!options.allowDialog && state.dialog) {
          throw new PageAutomationError(
            PageErrorCode.DialogOpen,
            `Открыт JS-диалог (${state.dialog.type}): ${state.dialog.message}. Сначала вызовите page.dialog.`
          );
        }
        return task(state);
      },
      async () => {
        await this.prepare(state);
        if (options.requireActive) this.requireActiveTab(state);
        if (!options.allowDialog && state.dialog) {
          throw new PageAutomationError(
            PageErrorCode.DialogOpen,
            `Открыт JS-диалог (${state.dialog.type}): ${state.dialog.message}. Сначала вызовите page.dialog.`
          );
        }
        return task(state);
      }
    );
    state.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private requireActiveTab(state: PageSessionState): void {
    const active = this.options.tabs.getState().activeTabId;
    if (active !== state.tabId) {
      throw new PageAutomationError(
        PageErrorCode.Inactive,
        "Целевая вкладка не активна. Для мыши/клавиатуры сначала вызовите tabs.activate."
      );
    }
  }

  private currentDialog(state: PageSessionState): PageDialogInfo | null {
    return state.dialog;
  }

  private ensureSession(tabId: string): PageSessionState {
    const existing = this.sessions.get(tabId);
    if (existing && !existing.contents.isDestroyed()) return existing;
    if (existing) {
      this.sessions.delete(tabId);
      this.webContentsToTab.delete(existing.contents.id);
    }
    const tab = this.options.tabs.getTab(tabId);
    if (!tab || tab.webContents.isDestroyed()) {
      throw new PageAutomationError(
        PageErrorCode.Unavailable,
        `Вкладка не найдена: ${tabId}`
      );
    }
    const state: PageSessionState = {
      tabId,
      contents: tab.webContents,
      queue: Promise.resolve(),
      refs: new Map(),
      keys: new Map(),
      pageKey: "",
      events: [],
      dialog: null,
      downloads: [],
      downloadWaiters: [],
      prepared: false,
      listenerInstalled: false,
      ownedDebugger: false,
      domainsEnabled: false
    };
    this.sessions.set(tabId, state);
    this.webContentsToTab.set(tab.webContents.id, tabId);
    return state;
  }

  private async prepare(state: PageSessionState): Promise<void> {
    if (state.contents.isDestroyed()) {
      throw new PageAutomationError(PageErrorCode.TargetClosed, "Вкладка закрыта.");
    }
    if (!state.listenerInstalled) {
      const listener = (
        _event: Electron.Event,
        method: string,
        params: Record<string, unknown>
      ) => {
        this.handleDebuggerMessage(state, method, params ?? {});
      };
      state.contents.debugger.on("message", listener);
      state.removeListener = () => {
        try {
          state.contents.debugger.off("message", listener);
        } catch {
          // The debugger may already be detached.
        }
      };
      state.listenerInstalled = true;
    }
    this.ensureDownloadListener(state);
    const debuggerApi = state.contents.debugger;
    if (!debuggerApi.isAttached()) {
      try {
        debuggerApi.attach(CDP_PROTOCOL);
        state.ownedDebugger = true;
        state.domainsEnabled = false;
      } catch (error) {
        if (!debuggerApi.isAttached()) {
          throw new PageAutomationError(
            PageErrorCode.Unavailable,
            `Не удалось подключить CDP: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      }
    }
    if (!state.domainsEnabled) {
      await this.command(state, "Page.enable");
      await this.command(state, "Runtime.enable");
      await this.command(state, "DOM.enable");
      await this.command(state, "Network.enable");
      try {
        await this.command(state, "Log.enable");
      } catch {
        // Log is optional.
      }
      state.domainsEnabled = true;
      state.prepared = true;
    }
  }

  private async command(
    state: PageSessionState,
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = COMMAND_TIMEOUT_MS
  ): Promise<any> {
    if (state.contents.isDestroyed()) {
      throw new PageAutomationError(PageErrorCode.TargetClosed, "Вкладка закрыта.");
    }
    const debuggerApi = state.contents.debugger;
    if (!debuggerApi.isAttached()) {
      await this.prepare(state);
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(
          new PageAutomationError(
            PageErrorCode.Timeout,
            `CDP-команда не завершилась за ${timeoutMs} мс: ${method}`
          )
        );
      }, timeoutMs);
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback();
      };
      debuggerApi
        .sendCommand(method, params, sessionId)
        .then((result) => finish(() => resolve(result)))
        .catch((error: unknown) =>
          finish(() =>
            reject(
              new PageAutomationError(
                PageErrorCode.CdpError,
                error instanceof Error ? error.message : String(error)
              )
            )
          )
        );
    });
  }

  private async snapshotInternal(
    state: PageSessionState,
    options: PageSnapshotOptions
  ): Promise<PageSnapshot> {
    throwIfAborted(options.signal);
    const frames = await this.getFrameTree(state);
    const rootFrame = frames.find((frame) => !frame.parentId);
    if (!rootFrame) {
      throw new PageAutomationError(PageErrorCode.Unavailable, "Корневой фрейм не найден.");
    }
    if (options.frameId && !frames.some((frame) => frame.id === options.frameId)) {
      throw new PageAutomationError(
        PageErrorCode.ElementNotFound,
        `Фрейм не найден: ${options.frameId}`
      );
    }
    const meta = await this.rootMeta(state, rootFrame.id);
    const frameOffsets = await this.getFrameOffsets(state, frames, rootFrame.id);
    const framePaths = this.framePaths(frames, rootFrame);
    const targetFrames = options.frameId
      ? frames.filter((frame) => frame.id === options.frameId)
      : frames;
    const clickedKeys = await this.journalStore.clickedKeys(
      state.tabId,
      stripHash(meta.url)
    );
    const snapshotPrefix = randomUUID().replace(/-/g, "").slice(0, 10);
    const frameData: FrameData[] = [];
    let truncated = false;
    let frameIndex = 0;
    for (const frame of targetFrames) {
      frameIndex += 1;
      throwIfAborted(options.signal);
      const frameOptions = {
        refPrefix: `${snapshotPrefix}-${frameIndex}`,
        maxCandidates: 2000,
        match: options.match,
        role: options.role,
        selector: options.selector,
        includeHidden: options.includeHidden === true
      };
      try {
        const raw = await this.evaluateIsolated<{
          url?: string;
          title?: string;
          readyState?: string;
          viewport?: {
            width: number;
            height: number;
            scrollX: number;
            scrollY: number;
            devicePixelRatio: number;
          };
          elements?: Array<Record<string, unknown>>;
          text?: string;
          truncated?: boolean;
        }>(
          state,
          frame.id,
          `(${PAGE_SNAPSHOT_SOURCE})(${JSON.stringify(frameOptions)})`,
          true
        );
        const elements: PageSnapshotElement[] = [];
        const offset = frameOffsets.get(frame.id);
        for (const rawElement of raw.elements ?? []) {
          const localRect = rawElement.rect as PageRect;
          const frameOffsetAvailable = offset !== undefined;
          const rect: PageRect = frameOffsetAvailable
            ? {
                x: localRect.x + offset.x,
                y: localRect.y + offset.y,
                width: localRect.width,
                height: localRect.height
              }
            : { ...localRect };
          const key = String(rawElement.key ?? "");
          elements.push({
            ref: String(rawElement.ref ?? ""),
            key,
            role: String(rawElement.role ?? "generic"),
            name: String(rawElement.name ?? ""),
            text: String(rawElement.text ?? ""),
            tag: String(rawElement.tag ?? ""),
            ...(rawElement.type !== undefined
              ? { type: String(rawElement.type) }
              : {}),
            ...(rawElement.value !== undefined
              ? { value: String(rawElement.value) }
              : {}),
            ...(rawElement.placeholder !== undefined
              ? { placeholder: String(rawElement.placeholder) }
              : {}),
            ...(rawElement.href !== undefined
              ? { href: String(rawElement.href) }
              : {}),
            disabled: rawElement.disabled === true,
            checked:
              rawElement.checked === undefined
                ? undefined
                : rawElement.checked === true,
            selected:
              rawElement.selected === undefined
                ? undefined
                : rawElement.selected === true,
            focused: rawElement.focused === true,
            required: rawElement.required === true,
            readonly: rawElement.readonly === true,
            rect,
            localRect: { ...localRect },
            inViewport: rawElement.inViewport === true,
            frameId: frame.id,
            framePath: framePaths.get(frame.id) ?? [frame.url],
            frameOffsetAvailable,
            ...(rawElement.context !== undefined
              ? { context: String(rawElement.context) }
              : {}),
            clicked: clickedKeys.has(key)
          });
        }
        frameData.push({
          frame,
          elements,
          text: String(raw.text ?? ""),
          truncated: raw.truncated === true
        });
        if (raw.truncated === true) truncated = true;
      } catch (error) {
        if (options.frameId === frame.id) throw error;
        if (frame === rootFrame) {
          const message =
            error instanceof Error ? error.message : String(error);
          if (
            /Cannot find context|Execution context was destroyed|Inspected target navigated/i.test(
              message
            )
          ) {
            throw new PageAutomationError(
              PageErrorCode.Navigation,
              "Страница перезагружается; повторите действие после загрузки."
            );
          }
          throw new PageAutomationError(
            PageErrorCode.Unavailable,
            message
          );
        }
        // Cross-origin/OOPIF frames unavailable to isolated worlds are skipped.
      }
    }
    const limitRaw = Math.floor(options.limit ?? DEFAULT_SNAPSHOT_LIMIT);
    const limit = Math.max(1, Math.min(MAX_SNAPSHOT_LIMIT, limitRaw));
    let allElements = frameData.flatMap((data) => data.elements);
    if (options.onlyUnseen) {
      allElements = allElements.filter((element) => !element.clicked);
    }
    if (allElements.length > limit) truncated = true;
    const elements = allElements.slice(0, limit);
    if (truncated) {
      // The response already contains the truncation flag.
    }
    state.refs = new Map(
      elements.map((element) => [
        element.ref,
        {
          ref: element.ref,
          key: element.key,
          frameId: element.frameId,
          role: element.role,
          name: element.name
        }
      ])
    );
    state.keys = new Map(
      elements.map((element) => [
        element.key,
        {
          ref: element.ref,
          key: element.key,
          frameId: element.frameId,
          role: element.role,
          name: element.name
        }
      ])
    );
    state.pageKey = stripHash(meta.url);
    const textParts: string[] = [meta.text];
    for (const data of frameData) {
      if (data.frame.id === rootFrame.id) continue;
      if (data.text) textParts.push(`[frame ${data.frame.url}]\n${data.text}`);
    }
    const text = textParts.join("\n").slice(0, 12_000);
    return {
      tabId: state.tabId,
      pageKey: state.pageKey,
      url: meta.url,
      title: meta.title,
      readyState: meta.readyState,
      loading: state.contents.isLoading(),
      viewport: meta.viewport,
      frames,
      frameId: rootFrame.id,
      elements,
      text,
      truncated,
      dialog: state.dialog
    };
  }

  private async rootMeta(
    state: PageSessionState,
    rootFrameId?: string
  ): Promise<{
    url: string;
    title: string;
    readyState: string;
    viewport: {
      width: number;
      height: number;
      scrollX: number;
      scrollY: number;
      devicePixelRatio: number;
    };
    text: string;
  }> {
    const frameId = rootFrameId ?? (await this.rootFrame(state)).id;
    try {
      return await this.evaluateIsolated(
        state,
        frameId,
        `(${PAGE_ROOT_META_SOURCE})()`,
        false
      );
    } catch (error) {
      if (error instanceof PageAutomationError) throw error;
      throw new PageAutomationError(
        PageErrorCode.Unavailable,
        error instanceof Error ? error.message : String(error)
      );
    }
  }

  private async rootFrame(state: PageSessionState): Promise<PageFrameInfo> {
    const frames = await this.getFrameTree(state);
    const root = frames.find((frame) => !frame.parentId);
    if (!root) {
      throw new PageAutomationError(PageErrorCode.Unavailable, "Корневой фрейм не найден.");
    }
    return root;
  }

  private async getFrameTree(state: PageSessionState): Promise<PageFrameInfo[]> {
    const result = await this.command(state, "Page.getFrameTree");
    const frames: PageFrameInfo[] = [];
    const walk = (node: RawFrameTree, parentId?: string): void => {
      const frame = node.frame;
      if (!frame?.id) return;
      const info: PageFrameInfo = {
        id: frame.id,
        ...((frame.parentId ?? parentId)
          ? { parentId: frame.parentId ?? parentId }
          : {}),
        url: frame.url ?? "",
        name: frame.name ?? ""
      };
      frames.push(info);
      for (const child of node.childFrames ?? []) walk(child, frame.id);
    };
    if (result?.frameTree) walk(result.frameTree as RawFrameTree);
    return frames;
  }

  private framePaths(
    frames: PageFrameInfo[],
    root: PageFrameInfo
  ): Map<string, string[]> {
    const byId = new Map(frames.map((frame) => [frame.id, frame]));
    const paths = new Map<string, string[]>();
    const pathFor = (frameId: string): string[] => {
      const cached = paths.get(frameId);
      if (cached) return cached;
      const frame = byId.get(frameId);
      if (!frame) return [];
      const path = frame.id === root.id
        ? [root.url]
        : [...pathFor(frame.parentId ?? ""), frame.url];
      paths.set(frameId, path);
      return path;
    };
    for (const frame of frames) pathFor(frame.id);
    return paths;
  }

  private async getFrameOffsets(
    state: PageSessionState,
    frames: PageFrameInfo[],
    rootId: string
  ): Promise<Map<string, { x: number; y: number }>> {
    const offsets = new Map<string, { x: number; y: number }>();
    offsets.set(rootId, { x: 0, y: 0 });
    const children = new Map<string, PageFrameInfo[]>();
    for (const frame of frames) {
      if (!frame.parentId) continue;
      const list = children.get(frame.parentId) ?? [];
      list.push(frame);
      children.set(frame.parentId, list);
    }
    const queue = [rootId];
    while (queue.length > 0) {
      const parentId = queue.shift()!;
      const parentOffset = offsets.get(parentId);
      if (!parentOffset) continue;
      for (const child of children.get(parentId) ?? []) {
        try {
          const owner = (await this.command(state, "DOM.getFrameOwner", {
            frameId: child.id
          })) as { nodeId?: number; backendNodeId?: number };
          const target = owner.backendNodeId
            ? { backendNodeId: owner.backendNodeId }
            : owner.nodeId
              ? { nodeId: owner.nodeId }
              : null;
          if (!target) continue;
          const resolved = await this.command(state, "DOM.resolveNode", target);
          const objectId = resolved?.object?.objectId;
          if (typeof objectId !== "string") continue;
          const box = await this.command(state, "Runtime.callFunctionOn", {
            objectId,
            functionDeclaration:
              "function(){const r=this.getBoundingClientRect();const s=getComputedStyle(this);return {x:r.left+(this.clientLeft||0)+parseFloat(s.paddingLeft||'0'),y:r.top+(this.clientTop||0)+parseFloat(s.paddingTop||'0')};}",
            returnByValue: true
          });
          const value = box?.result?.value as { x?: number; y?: number } | undefined;
          if (
            value &&
            typeof value.x === "number" &&
            typeof value.y === "number" &&
            Number.isFinite(value.x) &&
            Number.isFinite(value.y)
          ) {
            offsets.set(child.id, {
              x: parentOffset.x + value.x,
              y: parentOffset.y + value.y
            });
            queue.push(child.id);
          }
        } catch {
          // OOPIF or a detached frame may not expose DOM.getFrameOwner.
        }
      }
    }
    return offsets;
  }

  private async createIsolatedContext(
    state: PageSessionState,
    frameId: string
  ): Promise<number> {
    const result = await this.command(state, "Page.createIsolatedWorld", {
      frameId,
      worldName: "legion-page-automation"
    });
    const contextId = result?.executionContextId;
    if (typeof contextId !== "number") {
      throw new PageAutomationError(
        PageErrorCode.CdpError,
        "Не удалось создать изолированный контекст фрейма."
      );
    }
    return contextId;
  }

  private async evaluateIsolated<T>(
    state: PageSessionState,
    frameId: string,
    expression: string,
    awaitPromise: boolean
  ): Promise<T> {
    const result = await this.evaluateIsolatedRaw(
      state,
      frameId,
      expression,
      awaitPromise
    );
    this.throwOnException(result);
    return result?.result?.value as T;
  }

  private async evaluateIsolatedRaw(
    state: PageSessionState,
    frameId: string,
    expression: string,
    awaitPromise: boolean
  ): Promise<any> {
    const contextId = await this.createIsolatedContext(state, frameId);
    return this.command(state, "Runtime.evaluate", {
      expression,
      contextId,
      awaitPromise,
      returnByValue: true,
      userGesture: false
    });
  }

  private throwOnException(result: any): void {
    const details = result?.exceptionDetails;
    if (!details) return;
    const message =
      details.exception?.description ??
      details.text ??
      "Ошибка выполнения JavaScript на странице.";
    throw new PageAutomationError(PageErrorCode.CdpError, String(message));
  }

  private focusExpression(ref: string, clear: boolean): string {
    return `(() => { ${PAGE_HELPERS_SOURCE} const el = pageFindByRef(${JSON.stringify(
      ref
    )}); if (!el) return {found:false}; el.scrollIntoView({block:"center",inline:"center",behavior:"instant"}); const tag = el.tagName.toLowerCase(); const type = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : ""; const editable = tag === "input" || tag === "textarea" || el.isContentEditable; if (!editable) return {found:true, editable:false, tag, type}; if (${clear ? "true" : "false"}) { if (tag === "input") { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set; if (setter) setter.call(el, ""); else el.value = ""; el.dispatchEvent(new Event("input", {bubbles:true})); } else if (tag === "textarea") { const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set; if (setter) setter.call(el, ""); else el.value = ""; el.dispatchEvent(new Event("input", {bubbles:true})); } else if (el.isContentEditable) { el.textContent = ""; el.dispatchEvent(new Event("input", {bubbles:true})); } } el.focus({preventScroll:true}); if (tag === "input" || tag === "textarea") { try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} } else if (el.isContentEditable) { const range = document.createRange(); range.selectNodeContents(el); range.collapse(false); const selection = window.getSelection(); if (selection) { selection.removeAllRanges(); selection.addRange(range); } } return {found:true, editable:true, tag, type, focused: document.activeElement === el}; })()`;
  }

  private setValueExpression(ref: string, value: string): string {
    return `(() => { ${PAGE_HELPERS_SOURCE} const el = pageFindByRef(${JSON.stringify(
      ref
    )}); if (!el) return {found:false}; const tag = el.tagName.toLowerCase(); const editable = tag === "input" || tag === "textarea" || el.isContentEditable; if (!editable) return {found:true, editable:false}; const value = ${JSON.stringify(value)}; if (tag === "input") { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set; if (setter) setter.call(el, value); else el.value = value; } else if (tag === "textarea") { const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set; if (setter) setter.call(el, value); else el.value = value; } else { el.textContent = value; } el.dispatchEvent(new Event("input", {bubbles:true})); el.dispatchEvent(new Event("change", {bubbles:true})); return {found:true, editable:true}; })()`;
  }

  private selectExpression(ref: string, value: string): string {
    return `(() => { ${PAGE_HELPERS_SOURCE} const el = pageFindByRef(${JSON.stringify(
      ref
    )}); if (!el) return {found:false}; if (el.tagName.toLowerCase() !== "select") return {found:true, selected:false}; const wanted = ${JSON.stringify(
      value
    )}; const options = Array.from(el.options || []); const option = options.find((item) => item.value === wanted) || options.find((item) => pageNormalize(item.textContent || "") === pageNormalize(wanted)); if (!option) return {found:true, selected:false}; const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set; if (setter) setter.call(el, option.value); else el.value = option.value; el.dispatchEvent(new Event("input", {bubbles:true})); el.dispatchEvent(new Event("change", {bubbles:true})); return {found:true, selected:true, value: el.value, label: option.textContent}; })()`;
  }

  private checkStateExpression(ref: string): string {
    return `(() => { ${PAGE_HELPERS_SOURCE} const el = pageFindByRef(${JSON.stringify(
      ref
    )}); if (!el) return {found:false}; const tag = el.tagName.toLowerCase(); const type = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : ""; const checkable = (tag === "input" && (type === "checkbox" || type === "radio")) || el.getAttribute("role") === "checkbox" || el.getAttribute("role") === "radio"; return {found:true, checkable, checked: typeof el.checked === "boolean" ? el.checked : el.getAttribute("aria-checked") === "true"}; })()`;
  }

  private async resolveTarget(
    state: PageSessionState,
    target: PageTarget,
    signal?: AbortSignal,
    allowPoint = false
  ): Promise<ResolvedTarget> {
    if (target.ref) {
      const info = state.refs.get(target.ref);
      if (!info) {
        throw new PageAutomationError(
          PageErrorCode.StaleRef,
          "Ссылка на элемент устарела; сделайте новый snapshot."
        );
      }
      return { kind: "element", info, locate: await this.locateByInfo(state, info) };
    }
    if (target.key) {
      let info = state.keys.get(target.key);
      if (!info) {
        await this.snapshotInternal(state, {
          tabId: state.tabId,
          includeHidden: true,
          limit: MAX_SNAPSHOT_LIMIT,
          signal
        });
        info = state.keys.get(target.key);
      }
      if (!info) {
        throw new PageAutomationError(
          PageErrorCode.ElementNotFound,
          "Элемент с таким key не найден на текущей странице."
        );
      }
      return { kind: "element", info, locate: await this.locateByInfo(state, info) };
    }
    if (target.selector || target.match !== undefined) {
      const snapshot = await this.snapshotInternal(state, {
        tabId: target.tabId,
        frameId: target.frameId,
        selector: target.selector,
        match: target.match,
        includeHidden: false,
        limit: 1,
        signal
      });
      const element = snapshot.elements[0];
      if (!element) {
        throw new PageAutomationError(
          PageErrorCode.ElementNotFound,
          "Элемент по указанному селектору/тексту не найден."
        );
      }
      const info: RefInfo = {
        ref: element.ref,
        key: element.key,
        frameId: element.frameId,
        role: element.role,
        name: element.name
      };
      return { kind: "element", info, locate: await this.locateByInfo(state, info) };
    }
    if (
      allowPoint ||
      (typeof target.x === "number" && typeof target.y === "number")
    ) {
      if (
        typeof target.x !== "number" ||
        typeof target.y !== "number" ||
        !Number.isFinite(target.x) ||
        !Number.isFinite(target.y)
      ) {
        throw new PageAutomationError(
          PageErrorCode.InvalidInput,
          "Нужны конечные координаты x и y."
        );
      }
      return { kind: "point", x: target.x, y: target.y };
    }
    throw new PageAutomationError(
      PageErrorCode.InvalidInput,
      "Не указан элемент (ref/key/selector/match) или координаты."
    );
  }

  private async locateByInfo(
    state: PageSessionState,
    info: RefInfo,
    scroll = true
  ): Promise<PageLocateResult> {
    const expression = `(() => { ${PAGE_HELPERS_SOURCE} const el = pageFindByRef(${JSON.stringify(
      info.ref
    )}); if (!el) return {found:false}; ${scroll ? 'el.scrollIntoView({block:"center",inline:"center",behavior:"instant"});' : ""} const r = el.getBoundingClientRect(); return {found:true, rect:{x:r.left,y:r.top,width:r.width,height:r.height}}; })()`;
    const result = await this.evaluateIsolated<{
      found?: boolean;
      rect?: PageRect;
    }>(state, info.frameId, expression, false);
    if (!result.found || !result.rect) {
      throw new PageAutomationError(
        PageErrorCode.StaleRef,
        "Элемент не найден; сделайте новый snapshot."
      );
    }
    const frames = await this.getFrameTree(state);
    const root = frames.find((frame) => !frame.parentId);
    if (!root) {
      throw new PageAutomationError(PageErrorCode.Unavailable, "Корневой фрейм не найден.");
    }
    const offsets = await this.getFrameOffsets(state, frames, root.id);
    const offset = offsets.get(info.frameId);
    const frameOffsetAvailable = offset !== undefined;
    const rect = frameOffsetAvailable
      ? {
          x: result.rect.x + offset.x,
          y: result.rect.y + offset.y,
          width: result.rect.width,
          height: result.rect.height
        }
      : { ...result.rect };
    return {
      ref: info.ref,
      key: info.key,
      frameId: info.frameId,
      localRect: result.rect,
      rect,
      frameOffsetAvailable
    };
  }

  private async clickTarget(
    state: PageSessionState,
    target: PageClickOptions,
    signal?: AbortSignal
  ): Promise<PageClickOutcome> {
    throwIfAborted(signal);
    if (state.dialog) {
      throw new PageAutomationError(
        PageErrorCode.DialogOpen,
        `Открыт JS-диалог (${state.dialog.type}): ${state.dialog.message}. Сначала вызовите page.dialog.`
      );
    }
    const resolved = await this.resolveTarget(state, target, signal);
    const point =
      resolved.kind === "point"
        ? { x: resolved.x, y: resolved.y }
        : this.targetCenter(resolved.locate, "click");
    const button = target.button ?? "left";
    const clickCount = Math.max(1, Math.min(3, Math.floor(target.clickCount ?? 1)));
    const expectDownload = target.expectDownload === true;
    const downloadTimeout = Math.max(
      500,
      Math.min(
        MAX_DOWNLOAD_TIMEOUT_MS,
        Math.floor(target.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS)
      )
    );
    const waiter = expectDownload
      ? this.createDownloadWaiter(state, downloadTimeout, signal)
      : null;
    try {
      await this.mouseClickPoint(
        state,
        point.x,
        point.y,
        button,
        clickCount,
        target.modifiers ?? [],
        signal
      );
    } catch (error) {
      if (waiter) {
        waiter.cancel();
        await waiter.promise.catch(() => undefined);
      }
      throw error;
    }
    const openedDialog = this.currentDialog(state);
    if (waiter && openedDialog) {
      waiter.cancel();
      await waiter.promise.catch(() => undefined);
      throw new PageAutomationError(
        PageErrorCode.DialogOpen,
        `Клик открыл JS-диалог (${openedDialog.type}): ${openedDialog.message}.`
      );
    }
    let download: PageDownloadInfo | null = null;
    if (waiter) {
      try {
        download = await waiter.promise;
      } catch (error) {
        throw error;
      }
    }
    if (resolved.kind === "element") {
      await this.recordAction(state, resolved.info, "click", {
        status: download ? "download-started" : "clicked",
        ...(download
          ? {
              download: {
                id: download.id,
                fileName: download.fileName,
                path: download.path,
                state: download.state,
                bytes: download.bytes,
                url: download.url
              }
            }
          : {})
      });
    }
    return {
      tabId: state.tabId,
      pageKey: state.pageKey || stripHash(state.contents.getURL()),
      ...(resolved.kind === "element"
        ? {
            ref: resolved.info.ref,
            key: resolved.info.key,
            frameId: resolved.info.frameId
          }
        : {}),
      clicked: true,
      download,
      dialog: state.dialog
    };
  }

  private async mouseClickPoint(
    state: PageSessionState,
    x: number,
    y: number,
    button: "left" | "middle" | "right",
    clickCount: number,
    modifiers: PageModifier[],
    signal?: AbortSignal
  ): Promise<void> {
    throwIfAborted(signal);
    if (state.dialog) return;
    const mask = this.modifierMask(modifiers);
    const buttons = this.buttonMask(button);
    await this.dispatchMouseEvent(state, {
      type: "mouseMoved",
      x,
      y,
      modifiers: mask
    });
    if (state.dialog) return;
    for (let index = 1; index <= clickCount; index += 1) {
      await this.dispatchMouseEvent(state, {
        type: "mousePressed",
        x,
        y,
        button,
        buttons,
        clickCount: index,
        modifiers: mask
      });
      if (state.dialog) return;
      await this.dispatchMouseEvent(state, {
        type: "mouseReleased",
        x,
        y,
        button,
        buttons: 0,
        clickCount: index,
        modifiers: mask
      });
      if (state.dialog) return;
    }
  }

  private async dispatchMouseEvent(
    state: PageSessionState,
    params: Record<string, unknown>
  ): Promise<void> {
    if (state.dialog) return;
    try {
      await this.command(
        state,
        "Input.dispatchMouseEvent",
        params,
        undefined,
        4_000
      );
    } catch (error) {
      if (
        error instanceof PageAutomationError &&
        error.code === PageErrorCode.Timeout
      ) {
        if (!state.dialog) {
          try {
            await delay(200);
          } catch {
            // Ignore the check delay.
          }
        }
        if (state.dialog) return;
      }
      throw error;
    }
  }

  private async recordAction(
    state: PageSessionState,
    info: RefInfo,
    action: string,
    options: {
      status: string;
      download?: PageJournalEntry["download"];
    }
  ): Promise<void> {
    const pageKey = state.pageKey || stripHash(state.contents.getURL());
    if (!pageKey) return;
    await this.journalStore.mark(state.tabId, pageKey, info.key, {
      clickedAt: nowIso(),
      action,
      status: options.status,
      ...(options.download ? { download: options.download } : {})
    });
  }

  private targetCenter(
    locate: PageLocateResult,
    action: string
  ): { x: number; y: number } {
    if (!locate.frameOffsetAvailable) {
      throw new PageAutomationError(
        PageErrorCode.FrameUnavailable,
        `Координаты элемента во фрейме недоступны для ${action}; используйте page.cdp.`
      );
    }
    return {
      x: locate.rect.x + locate.rect.width / 2,
      y: locate.rect.y + locate.rect.height / 2
    };
  }

  private modifierMask(modifiers: PageModifier[]): number {
    let mask = 0;
    for (const modifier of modifiers) {
      if (modifier === "Alt") mask |= 1;
      else if (modifier === "Control") mask |= 2;
      else if (modifier === "Meta") mask |= 4;
      else if (modifier === "Shift") mask |= 8;
    }
    return mask;
  }

  private buttonMask(button: "left" | "middle" | "right"): number {
    if (button === "left") return 1;
    if (button === "right") return 2;
    return 4;
  }

  private async pressKeyString(
    state: PageSessionState,
    keyString: string,
    baseModifiers: number
  ): Promise<void> {
    const parts = keyString.split("+").map((part) => part.trim()).filter(Boolean);
    if (parts.length === 0) {
      throw new PageAutomationError(PageErrorCode.InvalidInput, "Пустая клавиша.");
    }
    let modifiers = baseModifiers;
    for (const part of parts.slice(0, -1)) {
      const normalized = part.toLowerCase();
      if (normalized === "ctrl" || normalized === "control") modifiers |= 2;
      else if (normalized === "alt") modifiers |= 1;
      else if (normalized === "shift") modifiers |= 8;
      else if (
        normalized === "meta" ||
        normalized === "win" ||
        normalized === "cmd"
      ) {
        modifiers |= 4;
      } else {
        throw new PageAutomationError(
          PageErrorCode.InvalidInput,
          `Неизвестный модификатор: ${part}`
        );
      }
    }
    const keyName = parts[parts.length - 1];
    const key = this.keyDefinition(keyName);
    const text = key.text && (modifiers & 2) === 0 && (modifiers & 4) === 0
      ? key.text
      : undefined;
    await this.command(state, "Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      key: key.key,
      code: key.code,
      windowsVirtualKeyCode: key.windowsVirtualKeyCode,
      nativeVirtualKeyCode: key.windowsVirtualKeyCode,
      ...(text ? { text } : {}),
      modifiers
    });
    await this.command(state, "Input.dispatchKeyEvent", {
      type: "keyUp",
      key: key.key,
      code: key.code,
      windowsVirtualKeyCode: key.windowsVirtualKeyCode,
      nativeVirtualKeyCode: key.windowsVirtualKeyCode,
      modifiers
    });
  }

  private keyDefinition(value: string): {
    key: string;
    code: string;
    windowsVirtualKeyCode: number;
    text?: string;
  } {
    const named: Record<
      string,
      { key: string; code: string; windowsVirtualKeyCode: number; text?: string }
    > = {
      Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
      Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, text: "\t" },
      Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
      Esc: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
      Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
      Delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
      Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
      ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
      ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
      ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
      ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
      Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
      End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
      PageUp: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
      PageDown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 }
    };
    const found = named[value];
    if (found) return found;
    if ([...value].length === 1) {
      const upper = value.toUpperCase();
      const isLetter = /^[A-Z]$/.test(upper);
      const isDigit = /^[0-9]$/.test(value);
      return {
        key: value,
        code: isLetter ? `Key${upper}` : isDigit ? `Digit${value}` : value,
        windowsVirtualKeyCode: value.charCodeAt(0),
        text: value
      };
    }
    throw new PageAutomationError(
      PageErrorCode.InvalidInput,
      `Неизвестная клавиша: ${value}`
    );
  }

  private createDownloadWaiter(
    state: PageSessionState,
    timeoutMs: number,
    signal?: AbortSignal
  ): {
    promise: Promise<PageDownloadInfo>;
    cancel: () => void;
  } {
    let waiter!: DownloadWaiter;
    const promise = new Promise<PageDownloadInfo>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.removeDownloadWaiter(state, waiter);
        reject(
          new PageAutomationError(
            PageErrorCode.Download,
            "Скачивание не началось за отведённое время."
          )
        );
      }, timeoutMs);
      waiter = { resolve, reject, timer, signal };
      if (signal) {
        waiter.onAbort = () => {
          this.removeDownloadWaiter(state, waiter);
          reject(new PageAutomationError(PageErrorCode.Cancelled, "Операция отменена."));
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      state.downloadWaiters.push(waiter);
    });
    return {
      promise,
      cancel: () => {
        this.removeDownloadWaiter(state, waiter);
        clearTimeout(waiter.timer);
        if (waiter.signal && waiter.onAbort) {
          waiter.signal.removeEventListener("abort", waiter.onAbort);
        }
        waiter.reject(
          new PageAutomationError(PageErrorCode.Cancelled, "Операция отменена.")
        );
      }
    };
  }

  private removeDownloadWaiter(
    state: PageSessionState,
    waiter: DownloadWaiter
  ): void {
    state.downloadWaiters = state.downloadWaiters.filter((entry) => entry !== waiter);
    clearTimeout(waiter.timer);
    if (waiter.signal && waiter.onAbort) {
      waiter.signal.removeEventListener("abort", waiter.onAbort);
    }
  }

  private ensureDownloadListener(state: PageSessionState): void {
    const session = state.contents.session;
    if (this.downloadListeners.has(session)) return;
    const listener = (
      _event: Electron.Event,
      item: DownloadItem,
      contents: WebContents
    ): void => {
      this.handleWillDownload(item, contents);
    };
    session.on("will-download", listener);
    this.downloadListeners.set(session, listener);
  }

  private handleWillDownload(item: DownloadItem, contents: WebContents): void {
    const tabId = this.webContentsToTab.get(contents.id);
    if (!tabId) return;
    const state = this.sessions.get(tabId);
    if (!state) return;
    const waiter = state.downloadWaiters.shift();
    if (!waiter) return;
    clearTimeout(waiter.timer);
    if (waiter.signal && waiter.onAbort) {
      waiter.signal.removeEventListener("abort", waiter.onAbort);
    }
    const directory = join(this.downloadRoot, tabId);
    try {
      mkdirSync(directory, { recursive: true });
    } catch {
      // The download will fail below with a clear error.
    }
    const fileName = this.allocateDownloadPath(directory, item.getFilename());
    const filePath = join(directory, fileName);
    try {
      item.setSavePath(filePath);
    } catch {
      // Keep the default path; the returned path is still recorded.
    }
    const info: PageDownloadInfo = {
      id: randomUUID(),
      tabId,
      url: item.getURL(),
      fileName,
      path: filePath,
      state: "started",
      bytes: item.getTotalBytes(),
      startedAt: nowIso()
    };
    state.downloads.push(info);
    this.pushEvent(state, {
      type: "download",
      text: `Скачивание: ${fileName}`,
      url: info.url
    });
    item.once("done", (_event, downloadState) => {
      info.state = downloadState;
      info.bytes = item.getReceivedBytes();
      info.finishedAt = nowIso();
      this.pushEvent(state, {
        type: "download",
        text: `Скачивание ${downloadState}: ${fileName}`,
        url: info.url
      });
    });
    waiter.resolve({ ...info });
  }

  private allocateDownloadPath(directory: string, originalName: string): string {
    const base = safeFileName(originalName);
    let candidate = base;
    let counter = 1;
    while (existsSync(join(directory, candidate))) {
      const dot = base.lastIndexOf(".");
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const extension = dot > 0 ? base.slice(dot) : "";
      candidate = `${stem} (${counter})${extension}`;
      counter += 1;
    }
    return candidate;
  }

  private handleDebuggerMessage(
    state: PageSessionState,
    method: string,
    params: Record<string, unknown>
  ): void {
    if (this.disposed) return;
    if (method === "Page.javascriptDialogOpening") {
      state.dialog = {
        type: typeof params.type === "string" ? params.type : "alert",
        message: typeof params.message === "string" ? params.message : "",
        ...(typeof params.defaultPrompt === "string"
          ? { defaultPrompt: params.defaultPrompt }
          : {}),
        ...(typeof params.url === "string" ? { url: params.url } : {})
      };
      this.pushEvent(state, {
        type: "dialog",
        text: `${state.dialog.type}: ${state.dialog.message}`
      });
      return;
    }
    if (method === "Page.javascriptDialogClosed") {
      state.dialog = null;
      return;
    }
    if (
      method === "Page.frameNavigated" ||
      method === "Page.navigatedWithinDocument"
    ) {
      state.refs.clear();
      state.keys.clear();
      const frame = params.frame as { url?: string } | undefined;
      const url = typeof frame?.url === "string" ? frame.url : undefined;
      if (url) this.pushEvent(state, { type: "navigation", text: url, url });
      return;
    }
    if (method === "Runtime.consoleAPICalled") {
      const args = Array.isArray(params.args) ? params.args : [];
      const text = args
        .map((arg: any) => arg?.value ?? arg?.description ?? arg?.unserializableValue ?? "")
        .join(" ");
      this.pushEvent(state, {
        type: "console",
        text: `${typeof params.type === "string" ? params.type : "log"}: ${text}`
      });
      return;
    }
    if (method === "Runtime.exceptionThrown") {
      const details = params.exceptionDetails as
        | {
            text?: string;
            exception?: { description?: string };
            url?: string;
            lineNumber?: number;
          }
        | undefined;
      this.pushEvent(state, {
        type: "error",
        text: details?.exception?.description ?? details?.text ?? "JS exception",
        ...(details?.url ? { url: details.url } : {})
      });
      return;
    }
    if (method === "Network.loadingFailed") {
      this.pushEvent(state, {
        type: "network",
        text: `Ошибка сети: ${String(params.errorText ?? "unknown")}`
      });
      return;
    }
    if (method === "Log.entryAdded") {
      const entry = params.entry as
        | { level?: string; text?: string; url?: string }
        | undefined;
      if (entry?.level === "error" || entry?.level === "warning") {
        this.pushEvent(state, {
          type: "log",
          text: `${entry.level}: ${entry.text ?? ""}`,
          ...(entry.url ? { url: entry.url } : {})
        });
      }
    }
  }

  private pushEvent(
    state: PageSessionState,
    event: { type: string; text: string; url?: string }
  ): void {
    state.events.push({
      type: event.type,
      timestamp: nowIso(),
      text: event.text.slice(0, 1000),
      ...(event.url ? { url: event.url } : {})
    });
    if (state.events.length > MAX_EVENTS) {
      state.events.splice(0, state.events.length - MAX_EVENTS);
    }
  }

  private async handleTabClosed(tabId: string, kind: string): Promise<void> {
    const state = this.sessions.get(tabId);
    if (state) {
      state.removeListener?.();
      for (const waiter of [...state.downloadWaiters]) {
        this.removeDownloadWaiter(state, waiter);
        waiter.reject(
          new PageAutomationError(PageErrorCode.TargetClosed, "Вкладка закрыта.")
        );
      }
      const contentsId = state.contents.id;
      this.webContentsToTab.delete(contentsId);
      this.sessions.delete(tabId);
      if (
        state.ownedDebugger &&
        !state.contents.isDestroyed() &&
        state.contents.debugger.isAttached()
      ) {
        try {
          state.contents.debugger.detach();
        } catch {
          // The tab may already be destroyed.
        }
      }
    }
    if (kind === "temporary") {
      try {
        await this.journalStore.removeTab(tabId);
      } catch {
        // Cleanup of a temporary tab must not break the application.
      }
    }
  }

  private requireFiniteNumber(value: number, name: string): number {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new PageAutomationError(
        PageErrorCode.InvalidInput,
        `${name}: ожидается конечное число.`
      );
    }
    return value;
  }

  private capCdpResult(value: unknown): unknown {
    try {
      const text = JSON.stringify(value);
      if (typeof text === "string" && text.length > MAX_TOOL_OUTPUT_CHARS) {
        return { truncated: true, preview: text.slice(0, MAX_TOOL_OUTPUT_CHARS) };
      }
    } catch {
      // Non-serializable CDP values are returned as is.
    }
    return value;
  }
}
