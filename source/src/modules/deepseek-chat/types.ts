export type ChatRole = "user" | "assistant";
export type MessageStatus =
  | "pending"
  | "streaming"
  | "complete"
  | "error"
  | "stopped";

export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  /** Число запросов API с usage, суммированных в этом сообщении. */
  requests?: number;
}

export interface ChatAttachment {
  id: string;
  name: string;
  size: number;
  kind: "image" | "document" | "file";
  purpose: "user_data" | "text_recognition";
  fileId: string;
  previewUrl: string;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  reasoning: string;
  attachments: ChatAttachment[];
  status: MessageStatus;
  error: string;
  /** Transient status while the assistant is executing a tool call. */
  activity?: string;
  usage: ChatUsage | null;
  model: string;
  effort: string;
  createdAt: string;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface TotalUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  requests: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
}

export interface AppState {
  version: 1;
  sessions: ChatSession[];
  activeSessionId: string | null;
  settings: {
    model: string;
    effort: string;
    composerHeight: number;
  };
  usage: TotalUsage;
}

export interface PendingAttachment {
  id: string;
  name: string;
  size: number;
  kind: ChatAttachment["kind"];
  purpose: ChatAttachment["purpose"];
  status: "uploading" | "ready";
  fileId: string;
  previewUrl: string;
}

export interface DeepSeekModel {
  id: string;
  name: string;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  inputModalities: string[];
  effort: {
    supportedLevels: string[];
    defaultLevel: string;
  } | null;
}

export interface DeepSeekBalanceInfo {
  currency: string;
  totalBalance: string;
  grantedBalance: string;
  toppedUpBalance: string;
}

export interface DeepSeekBalance {
  isAvailable: boolean;
  infos: DeepSeekBalanceInfo[];
}
