import { contextBridge, ipcRenderer } from "electron";
import type {
  AgentSetup,
  AgentToolResult,
  ModuleContext,
  ModuleHostApi,
  ModuleHttpResponse,
  ModuleKeyStatus,
  ModuleRequest
} from "../shared/module-host-api.js";

// The module is sandboxed, so its preload mirrors channel names locally.
const CHANNELS = {
  moduleGetContext: "module:get-context",
  moduleGetState: "module:get-state",
  moduleSetState: "module:set-state",
  moduleRequest: "module:request",
  moduleStreamStart: "module:stream-start",
  moduleStreamChunk: "module:stream-chunk",
  moduleStreamEnd: "module:stream-end",
  moduleStreamCancel: "module:stream-cancel",
  moduleReportActiveSession: "module:report-active-session",
  moduleSelectSession: "module:select-session",
  moduleGetKeyStatus: "module:get-key-status",
  moduleSetKey: "module:set-key",
  moduleCopyText: "module:copy-text",
  moduleShowManager: "module:show-manager",
  moduleGetAgentSetup: "module:get-agent-setup",
  moduleCallTool: "module:call-tool",
  moduleCancelTool: "module:cancel-tool"
} as const;

interface StreamWaiter {
  onChunk: (chunk: string) => void;
  resolve: (response: ModuleHttpResponse) => void;
  reject: (error: Error) => void;
}

const streamWaiters = new Map<string, StreamWaiter>();

ipcRenderer.on(
  CHANNELS.moduleStreamChunk,
  (_event, payload: { requestId?: unknown; chunk?: unknown }) => {
    if (typeof payload?.requestId !== "string") return;
    if (typeof payload.chunk !== "string") return;
    streamWaiters.get(payload.requestId)?.onChunk(payload.chunk);
  }
);

ipcRenderer.on(
  CHANNELS.moduleStreamEnd,
  (
    _event,
    payload: {
      requestId?: unknown;
      response?: ModuleHttpResponse;
      error?: unknown;
    }
  ) => {
    if (typeof payload?.requestId !== "string") return;
    const waiter = streamWaiters.get(payload.requestId);
    if (!waiter) return;
    streamWaiters.delete(payload.requestId);
    if (typeof payload.error === "string") {
      waiter.reject(new Error(payload.error));
      return;
    }
    if (payload.response) {
      waiter.resolve(payload.response);
      return;
    }
    waiter.reject(new Error("Поток модуля завершился без результата."));
  }
);

const moduleHost: ModuleHostApi = {
  getContext: () => ipcRenderer.invoke(CHANNELS.moduleGetContext),
  getState: () => ipcRenderer.invoke(CHANNELS.moduleGetState),
  setState: (state) => ipcRenderer.invoke(CHANNELS.moduleSetState, state),
  request: (request: ModuleRequest) =>
    ipcRenderer.invoke(CHANNELS.moduleRequest, request),
  stream: async (
    request: ModuleRequest,
    requestId: string,
    onChunk: (chunk: string) => void
  ): Promise<ModuleHttpResponse> => {
    return new Promise<ModuleHttpResponse>((resolve, reject) => {
      streamWaiters.set(requestId, { onChunk, resolve, reject });
      void ipcRenderer
        .invoke(CHANNELS.moduleStreamStart, request, requestId)
        .catch((error: unknown) => {
          const waiter = streamWaiters.get(requestId);
          if (!waiter) return;
          streamWaiters.delete(requestId);
          waiter.reject(
            error instanceof Error ? error : new Error("Ошибка запуска потока.")
          );
        });
    });
  },
  cancelStream: (requestId) =>
    ipcRenderer.invoke(CHANNELS.moduleStreamCancel, requestId),
  reportActiveSession: (
    sessionId: string | null,
    requestId?: string
  ) =>
    ipcRenderer.invoke(
      CHANNELS.moduleReportActiveSession,
      sessionId,
      requestId
    ),
  onSelectSession: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { sessionId?: unknown; requestId?: unknown }
    ): void => {
      const sessionId =
        typeof payload?.sessionId === "string" ? payload.sessionId : null;
      const requestId =
        typeof payload?.requestId === "string" ? payload.requestId : undefined;
      callback(sessionId, requestId);
    };
    ipcRenderer.on(CHANNELS.moduleSelectSession, listener);
    return () =>
      ipcRenderer.removeListener(CHANNELS.moduleSelectSession, listener);
  },
  getKeyStatus: (): Promise<ModuleKeyStatus> =>
    ipcRenderer.invoke(CHANNELS.moduleGetKeyStatus),
  setKey: (key) => ipcRenderer.invoke(CHANNELS.moduleSetKey, key),
  copyText: (text) => ipcRenderer.invoke(CHANNELS.moduleCopyText, text),
  showManager: () => ipcRenderer.invoke(CHANNELS.moduleShowManager),
  getAgentSetup: (): Promise<AgentSetup> =>
    ipcRenderer.invoke(CHANNELS.moduleGetAgentSetup),
  callTool: (
    callId: string,
    name: string,
    input: unknown,
    requestId?: string
  ): Promise<AgentToolResult> =>
    ipcRenderer.invoke(CHANNELS.moduleCallTool, callId, name, input, requestId),
  cancelTool: (callId: string): Promise<void> =>
    ipcRenderer.invoke(CHANNELS.moduleCancelTool, callId)
};

contextBridge.exposeInMainWorld("intellectHost", moduleHost);

export type { ModuleContext };
