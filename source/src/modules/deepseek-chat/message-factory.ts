import type { ChatAttachment, ChatMessage } from "./types.js";

export function createUserMessage(
  content: string,
  attachments: ChatAttachment[],
  createdAt: string
): ChatMessage {
  return {
    id: crypto.randomUUID(),
    role: "user",
    content,
    reasoning: "",
    attachments,
    status: "complete",
    error: "",
    usage: null,
    model: "",
    effort: "",
    createdAt
  };
}

export function createAssistantMessage(
  model: string,
  effort: string,
  createdAt: string
): ChatMessage {
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    content: "",
    reasoning: "",
    attachments: [],
    status: "pending",
    error: "",
    activity: "",
    usage: null,
    model,
    effort,
    createdAt
  };
}

export function createSessionTitle(
  content: string,
  files: ChatAttachment[]
): string {
  const firstLine = content.split("\n").find((line) => line.trim())?.trim() ?? "";
  const base = firstLine || files[0]?.name || "Новый чат";
  return base.length > 60 ? `${base.slice(0, 59)}…` : base;
}
