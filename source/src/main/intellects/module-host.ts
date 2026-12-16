import { clipboard, WebContentsView, type WebContents } from "electron";
import { access } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import type {
  AgentSetup,
  AgentToolResult,
  ModuleContext,
  ModuleHttpResponse,
  ModuleKeyStatus,
  ModuleRequest
} from "../../shared/module-host-api.js";
import { IPC_CHANNELS } from "../../shared/ipc-channels.js";
import { MODULE_PRELOAD_PATH } from "../paths.js";
import {
  SIDE_PANEL_DIVIDER_HEIGHT,
  SIDE_PANEL_RESIZE_HANDLE_WIDTH,
  SIDE_PANEL_TOOLBAR_HEIGHT
} from "../side-panel/side-panel-constants.js";
import type { WindowManager } from "../window/window-manager.js";
import type { IntellectStore } from "./intellect-store.js";
import { ModuleHttpProxy } from "./module-http-proxy.js";
import type { OpenIntellectOptions } from "../../shared/intellects-api.js";
import type { AgentToolService, ToolContext } from "../tools/types.js";

interface ActiveStream {
  controller: AbortController;
  webContents: WebContents;
}

export type ModuleHostEvent =
  | {
      type: "closed";
      tabId: string;
      hostId: string;
      instanceId: string;
    }
  | {
      type: "session";
      tabId: string;
      hostId: string;
      instanceId: string;
      sessionId: string | null;
      requestId?: string;
    };

export class IntellectModuleHost {
  readonly id = randomUUID();
  private view: WebContentsView | null = null;
  private instanceId: string | null = null;
  private ready = false;
  private active = false;
  private activeSessionId: string | null = null;
  private readonly streams = new Map<string, ActiveStream>();
  private readonly activeToolCalls = new Map<string, AbortController>();
  private readonly stateListeners = new Set<(event: ModuleHostEvent) => void>();
  private readonly unsubscribeResize: () => void;

  constructor(
    private readonly windowManager: WindowManager,
    private readonly store: IntellectStore,
    private readonly tabId: string,
    private readonly tools: AgentToolService,
    private readonly http: ModuleHttpProxy = new ModuleHttpProxy()
  ) {
    this.unsubscribeResize = windowManager.onResize(() => this.applyBounds());
  }

  async open(
    id: string,
    options: OpenIntellectOptions = {}
  ): Promise<void> {
    this.close();
    const entryPath = await this.store.getEntryPath(id);
    await access(entryPath);
    const view = new WebContentsView({
      webPreferences: {
        preload: MODULE_PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });
    view.setBackgroundColor("#eef4fb");
    view.setVisible(false);
    this.windowManager.addOverlayView(view);
    this.view = view;
    this.instanceId = id;
    this.activeSessionId = options.sessionId ?? null;
    this.ready = false;
    this.blockNavigation(view, entryPath);
    view.webContents.on("did-start-loading", () =>
      this.abortStreamsFor(view.webContents)
    );
    view.webContents.on("render-process-gone", () =>
      this.abortStreamsFor(view.webContents)
    );
    view.webContents.once("destroyed", () =>
      this.abortStreamsFor(view.webContents)
    );
    this.applyBounds();

    try {
      const query: Record<string, string> = {};
      if (options.openSettings) query.panel = "settings";
      if (options.sessionId !== undefined) {
        query.sessionId = options.sessionId ?? "";
      }
      if (options.sessionRequestId) {
        query.sessionRequestId = options.sessionRequestId;
      }
      await view.webContents.loadFile(entryPath, {
        query: Object.keys(query).length > 0 ? query : undefined
      });
    } catch (error) {
      if (this.view === view) this.close();
      throw error;
    }
    if (this.view !== view || view.webContents.isDestroyed()) return;
    this.ready = true;
    this.applyBounds();
    if (this.active) view.webContents.focus();
  }

  close(): void {
    for (const stream of this.streams.values()) stream.controller.abort();
    this.streams.clear();
    for (const controller of this.activeToolCalls.values()) controller.abort();
    this.activeToolCalls.clear();
    const view = this.view;
    const previousInstanceId = this.instanceId;
    this.view = null;
    this.instanceId = null;
    this.activeSessionId = null;
    this.ready = false;
    if (!view) return;
    this.windowManager.removeOverlayView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
    if (previousInstanceId) {
      this.emitState({
        type: "closed",
        tabId: this.tabId,
        hostId: this.id,
        instanceId: previousInstanceId
      });
    }
  }

  dispose(): void {
    this.close();
    this.unsubscribeResize();
  }

  closeIf(id: string): void {
    if (this.instanceId === id) this.close();
  }

  getInstanceId(): string | null {
    return this.instanceId;
  }

  getTabId(): string {
    return this.tabId;
  }

  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.applyBounds();
    if (active && this.view && !this.view.webContents.isDestroyed()) {
      this.view.webContents.focus();
    }
  }

  isSender(sender: WebContents): boolean {
    return Boolean(this.view && this.view.webContents === sender);
  }

  getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  onStateChanged(listener: (event: ModuleHostEvent) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  selectSession(sessionId: string | null, requestId: string): void {
    const view = this.view;
    if (!view || view.webContents.isDestroyed()) return;
    view.webContents.send(IPC_CHANNELS.moduleSelectSession, {
      sessionId,
      requestId
    });
  }

  reportActiveSession(
    sender: WebContents,
    sessionId: string | null,
    requestId?: string
  ): void {
    const instanceId = this.assertSender(sender);
    this.activeSessionId = sessionId;
    this.emitState({
      type: "session",
      tabId: this.tabId,
      hostId: this.id,
      instanceId,
      sessionId,
      requestId
    });
  }

  async getContext(sender: WebContents): Promise<ModuleContext> {
    return this.store.getContext(this.assertSender(sender));
  }

  async getState(sender: WebContents): Promise<unknown> {
    const id = this.assertSender(sender);
    return this.store.getState(id, this.tabId);
  }

  async setState(sender: WebContents, state: unknown): Promise<void> {
    const id = this.assertSender(sender);
    await this.store.setState(id, state, this.tabId);
  }

  async request(
    sender: WebContents,
    request: ModuleRequest
  ): Promise<ModuleHttpResponse> {
    const id = this.assertSender(sender);
    const manifest = await this.store.getManifest(id);
    const key = await this.store.getKey(id);
    return this.http.request(manifest, key, request);
  }

  async streamStart(
    sender: WebContents,
    request: ModuleRequest,
    requestId: string
  ): Promise<ModuleHttpResponse> {
    const id = this.assertSender(sender);
    if (!requestId) throw new Error("Не указан идентификатор потока.");
    if (this.streams.has(requestId)) {
      throw new Error("Поток с таким идентификатором уже выполняется.");
    }
    const manifest = await this.store.getManifest(id);
    const key = await this.store.getKey(id);
    const controller = new AbortController();
    this.streams.set(requestId, { controller, webContents: sender });
    try {
      const response = await this.http.stream(
        manifest,
        key,
        request,
        controller.signal,
        (chunk) => {
          if (!sender.isDestroyed()) {
            sender.send(IPC_CHANNELS.moduleStreamChunk, { requestId, chunk });
          }
        }
      );
      if (!sender.isDestroyed()) {
        sender.send(IPC_CHANNELS.moduleStreamEnd, { requestId, response });
      }
      return response;
    } catch (error) {
      if (!sender.isDestroyed()) {
        sender.send(IPC_CHANNELS.moduleStreamEnd, {
          requestId,
          error: error instanceof Error ? error.message : "Ошибка потока модуля."
        });
      }
      throw error;
    } finally {
      const stream = this.streams.get(requestId);
      if (stream?.controller === controller) this.streams.delete(requestId);
    }
  }

  cancelStream(sender: WebContents, requestId: string): void {
    this.assertSender(sender);
    const stream = this.streams.get(requestId);
    if (stream?.webContents === sender) stream.controller.abort();
  }

  private abortStreamsFor(webContents: WebContents): void {
    for (const [requestId, stream] of this.streams) {
      if (stream.webContents !== webContents) continue;
      stream.controller.abort();
      this.streams.delete(requestId);
    }
  }

  getKeyStatus(sender: WebContents): ModuleKeyStatus {
    return this.store.getKeyStatus(this.assertSender(sender));
  }

  async setKey(sender: WebContents, key: string): Promise<ModuleKeyStatus> {
    return this.store.setKey(this.assertSender(sender), key);
  }

  copyText(sender: WebContents, text: string): void {
    this.assertSender(sender);
    if (typeof text !== "string") {
      throw new TypeError("Текст для копирования должен быть строкой.");
    }
    clipboard.writeText(text);
  }

  showManager(sender: WebContents): void {
    this.assertSender(sender);
    setImmediate(() => this.close());
  }

  async getAgentSetup(sender: WebContents): Promise<AgentSetup> {
    const id = this.assertSender(sender);
    const manifest = await this.store.getManifest(id);
    return this.tools.getAgentSetup(this.toolContext(id, manifest.id, "setup"));
  }

  async callTool(
    sender: WebContents,
    callId: string,
    name: string,
    input: unknown,
    requestId?: string
  ): Promise<AgentToolResult> {
    const id = this.assertSender(sender);
    if (
      typeof callId !== "string" ||
      !callId ||
      callId.length > 200 ||
      typeof name !== "string" ||
      !name ||
      name.length > 100
    ) {
      return {
        ok: false,
        error: { code: "INVALID_CALL", message: "Некорректный вызов инструмента." }
      };
    }
    if (this.activeToolCalls.has(callId)) {
      return {
        ok: false,
        error: {
          code: "DUPLICATE_CALL",
          message: "Инструмент с таким callId уже выполняется."
        }
      };
    }
    const controller = new AbortController();
    this.activeToolCalls.set(callId, controller);
    try {
      const manifest = await this.store.getManifest(id);
      return await this.tools.callTool(
        name,
        input,
        this.toolContext(id, manifest.id, requestId ?? callId),
        controller.signal
      );
    } catch (error) {
      return {
        ok: false,
        error: {
          code: "TOOL_ERROR",
          message: error instanceof Error ? error.message : String(error)
        }
      };
    } finally {
      const current = this.activeToolCalls.get(callId);
      if (current === controller) this.activeToolCalls.delete(callId);
    }
  }

  cancelTool(sender: WebContents, callId: string): void {
    this.assertSender(sender);
    if (typeof callId !== "string" || !callId) return;
    this.activeToolCalls.get(callId)?.abort();
  }

  private assertSender(sender: WebContents): string {
    if (!this.view || sender !== this.view.webContents || !this.instanceId) {
      throw new Error("Запрос отклонён: недоверенный источник модуля.");
    }
    return this.instanceId;
  }

  private emitState(event: ModuleHostEvent): void {
    for (const listener of this.stateListeners) listener(event);
  }

  private toolContext(
    intellectId: string,
    moduleId: string,
    requestId: string
  ): ToolContext {
    return {
      windowId: "main",
      tabId: this.tabId,
      intellectId,
      moduleId,
      sessionId: this.activeSessionId,
      requestId
    };
  }

  private applyBounds(): void {
    const view = this.view;
    if (!view || view.webContents.isDestroyed()) return;
    const bounds = this.windowManager.getSidePanelBounds();
    const width = bounds.width - SIDE_PANEL_RESIZE_HANDLE_WIDTH;
    const topOffset =
      SIDE_PANEL_TOOLBAR_HEIGHT + SIDE_PANEL_DIVIDER_HEIGHT;
    const height = bounds.height - topOffset;
    if (
      !this.ready ||
      !this.active ||
      !this.windowManager.isSidePanelOpen() ||
      width <= 0 ||
      height <= 0
    ) {
      view.setVisible(false);
      return;
    }
    view.setBounds({
      x: bounds.x + SIDE_PANEL_RESIZE_HANDLE_WIDTH,
      y: bounds.y + topOffset,
      width,
      height
    });
    view.setVisible(true);
  }

  private blockNavigation(view: WebContentsView, entryPath: string): void {
    const entry = pathToFileURL(entryPath);
    view.webContents.on("will-navigate", (event, url) => {
      try {
        const target = new URL(url);
        if (
          target.protocol === "file:" &&
          target.host === entry.host &&
          target.pathname === entry.pathname
        ) {
          return;
        }
      } catch {
        // Неизвестный URL также блокируется ниже.
      }
      event.preventDefault();
    });
    view.webContents.on("will-attach-webview", (event) => event.preventDefault());
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  }
}
