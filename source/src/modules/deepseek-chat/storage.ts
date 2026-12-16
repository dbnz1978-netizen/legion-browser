import type { ModuleHostApi } from "../../shared/module-host-api.js";
import {
  clampComposerHeight,
  COMPOSER_DEFAULT_HEIGHT
} from "./composer-size.js";
import type {
  AppState,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  ChatUsage,
  MessageStatus,
  TotalUsage
} from "./types.js";

export function createEmptyState(): AppState {
  return {
    version: 1,
    sessions: [],
    activeSessionId: null,
    settings: { model: "", effort: "", composerHeight: COMPOSER_DEFAULT_HEIGHT },
    usage: {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      requests: 0,
      cacheHitTokens: 0,
      cacheMissTokens: 0
    }
  };
}

export function normalizeState(raw: unknown): AppState {
  const empty = createEmptyState();
  if (!isRecord(raw) || raw.version !== 1) return empty;

  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions
        .map(parseSession)
        .filter((session): session is ChatSession => session !== null)
    : [];
  const activeSessionId =
    typeof raw.activeSessionId === "string" &&
    sessions.some((session) => session.id === raw.activeSessionId)
      ? raw.activeSessionId
      : null;
  const settings = isRecord(raw.settings)
    ? {
        model: typeof raw.settings.model === "string" ? raw.settings.model : "",
        effort: typeof raw.settings.effort === "string" ? raw.settings.effort : "",
        composerHeight:
          typeof raw.settings.composerHeight === "number"
            ? clampComposerHeight(raw.settings.composerHeight)
            : COMPOSER_DEFAULT_HEIGHT
      }
    : empty.settings;
  return {
    version: 1,
    sessions,
    activeSessionId,
    settings,
    usage: parseTotalUsage(raw.usage)
  };
}

export class StatePersistence {
  private timer: number | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly host: ModuleHostApi) {}

  schedule(getState: () => AppState): void {
    if (this.timer !== null) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.saveNow(getState).catch(() => undefined);
    }, 600);
  }

  async saveNow(getState: () => AppState): Promise<void> {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    const next = this.queue.then(() => this.host.setState(getState()));
    this.queue = next.catch(() => undefined);
    await next;
  }
}

function parseSession(value: unknown): ChatSession | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !value.id ||
    typeof value.title !== "string"
  ) {
    return null;
  }
  const messages = Array.isArray(value.messages)
    ? value.messages
        .map(parseMessage)
        .filter((message): message is ChatMessage => message !== null)
    : [];
  const createdAt = stringOr(value.createdAt, new Date().toISOString());
  const updatedAt = stringOr(value.updatedAt, createdAt);
  return {
    id: value.id,
    title: value.title.trim() || "Новый чат",
    createdAt,
    updatedAt,
    messages
  };
}

function parseMessage(value: unknown): ChatMessage | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    (value.role !== "user" && value.role !== "assistant")
  ) {
    return null;
  }
  const rawStatus = value.status;
  const status = parseStatus(rawStatus);
  const normalizedStatus =
    status === "pending" || status === "streaming" ? "stopped" : status;
  const attachments = Array.isArray(value.attachments)
    ? value.attachments
        .map(parseAttachment)
        .filter((attachment): attachment is ChatAttachment => attachment !== null)
    : [];
  return {
    id: value.id,
    role: value.role,
    content: stringOr(value.content, ""),
    reasoning: stringOr(value.reasoning, ""),
    attachments,
    status: normalizedStatus,
    error: stringOr(value.error, ""),
    usage: parseUsage(value.usage),
    model: stringOr(value.model, ""),
    effort: stringOr(value.effort, ""),
    createdAt: stringOr(value.createdAt, new Date().toISOString())
  };
}

function parseAttachment(value: unknown): ChatAttachment | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.fileId !== "string" ||
    !value.fileId
  ) {
    return null;
  }
  const kind = value.kind;
  return {
    id: value.id,
    name: value.name,
    size: typeof value.size === "number" ? value.size : 0,
    kind: kind === "image" || kind === "document" ? kind : "file",
    purpose: value.purpose === "text_recognition" ? "text_recognition" : "user_data",
    fileId: value.fileId,
    previewUrl: isPreviewUrl(value.previewUrl) ? value.previewUrl : ""
  };
}

function isPreviewUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("data:image/") &&
    value.length <= 200_000
  );
}

function parseUsage(value: unknown): ChatUsage | null {
  if (!isRecord(value)) return null;
  const promptTokens =
    typeof value.promptTokens === "number" ? value.promptTokens : null;
  if (promptTokens === null) return null;
  return {
    promptTokens,
    completionTokens:
      typeof value.completionTokens === "number" ? value.completionTokens : 0,
    totalTokens: typeof value.totalTokens === "number" ? value.totalTokens : 0,
    reasoningTokens:
      typeof value.reasoningTokens === "number" ? value.reasoningTokens : 0,
    cacheHitTokens: numberOr(value.cacheHitTokens),
    cacheMissTokens: numberOr(value.cacheMissTokens)
  };
}

function parseTotalUsage(value: unknown): TotalUsage {
  if (!isRecord(value)) {
    return {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      requests: 0,
      cacheHitTokens: 0,
      cacheMissTokens: 0
    };
  }
  return {
    promptTokens: numberOr(value.promptTokens),
    completionTokens: numberOr(value.completionTokens),
    totalTokens: numberOr(value.totalTokens),
    requests: numberOr(value.requests),
    cacheHitTokens: numberOr(value.cacheHitTokens),
    cacheMissTokens: numberOr(value.cacheMissTokens)
  };
}

function parseStatus(value: unknown): MessageStatus {
  return value === "pending" ||
    value === "streaming" ||
    value === "complete" ||
    value === "error" ||
    value === "stopped"
    ? value
    : "complete";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function numberOr(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
