import { ipcMain, type WebContents } from "electron";
import type { ModuleRequest } from "../../shared/module-host-api.js";
import { IPC_CHANNELS } from "../../shared/ipc-channels.js";
import type { IntellectModuleHost } from "./module-host.js";
import type { IntellectModuleHostPool } from "./module-host-pool.js";

const CHANNELS = [
  IPC_CHANNELS.moduleGetContext,
  IPC_CHANNELS.moduleGetState,
  IPC_CHANNELS.moduleSetState,
  IPC_CHANNELS.moduleRequest,
  IPC_CHANNELS.moduleStreamStart,
  IPC_CHANNELS.moduleStreamCancel,
  IPC_CHANNELS.moduleReportActiveSession,
  IPC_CHANNELS.moduleGetKeyStatus,
  IPC_CHANNELS.moduleSetKey,
  IPC_CHANNELS.moduleCopyText,
  IPC_CHANNELS.moduleShowManager,
  IPC_CHANNELS.moduleGetAgentSetup,
  IPC_CHANNELS.moduleCallTool,
  IPC_CHANNELS.moduleCancelTool
] as const;

export class ModuleIpcController {
  constructor(private readonly moduleHostPool: IntellectModuleHostPool) {}

  register(): void {
    ipcMain.handle(IPC_CHANNELS.moduleGetContext, (event) =>
      this.hostFor(event.sender).getContext(event.sender)
    );
    ipcMain.handle(IPC_CHANNELS.moduleGetState, (event) =>
      this.hostFor(event.sender).getState(event.sender)
    );
    ipcMain.handle(
      IPC_CHANNELS.moduleSetState,
      (event, state: unknown) =>
        this.hostFor(event.sender).setState(event.sender, state)
    );
    ipcMain.handle(
      IPC_CHANNELS.moduleRequest,
      (event, request: unknown) =>
        this.hostFor(event.sender).request(event.sender, this.parseRequest(request))
    );
    ipcMain.handle(
      IPC_CHANNELS.moduleStreamStart,
      (event, request: unknown, requestId: unknown) => {
        if (typeof requestId !== "string" || !requestId || requestId.length > 100) {
          throw new TypeError("Некорректный идентификатор потока.");
        }
        return this.hostFor(event.sender).streamStart(
          event.sender,
          this.parseRequest(request),
          requestId
        );
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.moduleStreamCancel,
      (event, requestId: unknown) => {
        if (typeof requestId !== "string") {
          throw new TypeError("Некорректный идентификатор потока.");
        }
        this.hostFor(event.sender).cancelStream(event.sender, requestId);
      }
    );
    ipcMain.handle(IPC_CHANNELS.moduleGetKeyStatus, (event) =>
      this.hostFor(event.sender).getKeyStatus(event.sender)
    );
    ipcMain.handle(IPC_CHANNELS.moduleSetKey, (event, key: unknown) => {
      if (typeof key !== "string") throw new TypeError("Ключ API: ожидается строка.");
      return this.hostFor(event.sender).setKey(event.sender, key);
    });
    ipcMain.handle(IPC_CHANNELS.moduleCopyText, (event, text: unknown) => {
      if (typeof text !== "string" || text.length > 10 * 1024 * 1024) {
        throw new TypeError("Некорректный текст для копирования.");
      }
      this.hostFor(event.sender).copyText(event.sender, text);
    });
    ipcMain.handle(IPC_CHANNELS.moduleShowManager, (event) => {
      this.hostFor(event.sender).showManager(event.sender);
    });
    ipcMain.handle(
      IPC_CHANNELS.moduleReportActiveSession,
      (
        event,
        sessionId: unknown,
        requestId: unknown
      ) => {
        if (sessionId !== null && typeof sessionId !== "string") {
          throw new TypeError("Идентификатор сессии: ожидается строка или null.");
        }
        if (requestId !== undefined && typeof requestId !== "string") {
          throw new TypeError("Идентификатор запроса: ожидается строка.");
        }
        this.hostFor(event.sender).reportActiveSession(
          event.sender,
          sessionId,
          requestId
        );
      }
    );
    ipcMain.handle(IPC_CHANNELS.moduleGetAgentSetup, (event) =>
      this.hostFor(event.sender).getAgentSetup(event.sender)
    );
    ipcMain.handle(
      IPC_CHANNELS.moduleCallTool,
      (
        event,
        callId: unknown,
        name: unknown,
        input: unknown,
        requestId: unknown
      ) => {
        if (typeof callId !== "string" || !callId) {
          throw new TypeError("Некорректный идентификатор вызова инструмента.");
        }
        if (typeof name !== "string" || !name) {
          throw new TypeError("Некорректное имя инструмента.");
        }
        if (
          requestId !== undefined &&
          (typeof requestId !== "string" || !requestId || requestId.length > 200)
        ) {
          throw new TypeError("Некорректный requestId инструмента.");
        }
        return this.hostFor(event.sender).callTool(
          event.sender,
          callId,
          name,
          input,
          requestId
        );
      }
    );
    ipcMain.handle(
      IPC_CHANNELS.moduleCancelTool,
      (event, callId: unknown) => {
        if (typeof callId !== "string" || !callId) {
          throw new TypeError("Некорректный идентификатор вызова инструмента.");
        }
        this.hostFor(event.sender).cancelTool(event.sender, callId);
      }
    );
  }

  dispose(): void {
    for (const channel of CHANNELS) ipcMain.removeHandler(channel);
  }

  private parseRequest(value: unknown): ModuleRequest {
    if (!isRecord(value)) throw new TypeError("Некорректный запрос модуля.");
    return value as ModuleRequest;
  }

  private hostFor(sender: WebContents): IntellectModuleHost {
    const host = this.moduleHostPool.getBySender(sender);
    if (!host) {
      throw new Error("Запрос отклонён: неизвестный экземпляр модуля.");
    }
    return host;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
