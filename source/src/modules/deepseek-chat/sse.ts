import type { ChatUsage } from "./types.js";

export interface DeepSeekStreamEvent {
  content: string;
  reasoning: string;
  toolCalls: DeepSeekToolCallDelta[];
  finishReason: string | null;
  usage: ChatUsage | null;
  done: boolean;
  error: string;
}

export interface DeepSeekToolCallDelta {
  index: number;
  id: string;
  name: string;
  arguments: string;
}

export class DeepSeekSseParser {
  private buffer = "";

  push(chunk: string): DeepSeekStreamEvent[] {
    this.buffer += chunk;
    const events: DeepSeekStreamEvent[] = [];
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, "");
      this.buffer = this.buffer.slice(newline + 1);
      const event = parseLine(line);
      if (event) events.push(event);
      newline = this.buffer.indexOf("\n");
    }
    return events;
  }

  finish(): DeepSeekStreamEvent[] {
    const rest = this.buffer.replace(/\r$/, "");
    this.buffer = "";
    const event = rest ? parseLine(rest) : null;
    return event ? [event] : [];
  }
}

function parseLine(line: string): DeepSeekStreamEvent | null {
  if (!line.startsWith("data:")) return null;
  const data = line.slice(5).trim();
  if (!data) return null;
  if (data === "[DONE]") {
    return {
      content: "",
      reasoning: "",
      toolCalls: [],
      finishReason: null,
      usage: null,
      done: true,
      error: ""
    };
  }
  let parsed: Record<string, unknown>;
  try {
    const value = JSON.parse(data) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Ожидался JSON-объект.");
    }
    parsed = value as Record<string, unknown>;
  } catch {
    return {
      content: "",
      reasoning: "",
      toolCalls: [],
      finishReason: null,
      usage: null,
      done: false,
      error: "DeepSeek вернул повреждённый поток."
    };
  }

  const choice = Array.isArray(parsed.choices)
    ? (parsed.choices[0] as Record<string, unknown> | undefined)
    : undefined;
  const delta =
    choice && typeof choice.delta === "object" && choice.delta !== null
      ? (choice.delta as Record<string, unknown>)
      : {};
  const error =
    parsed.error && typeof parsed.error === "object"
      ? (parsed.error as { message?: unknown }).message
      : undefined;
  return {
    content: typeof delta.content === "string" ? delta.content : "",
    reasoning:
      typeof delta.reasoning_content === "string"
        ? delta.reasoning_content
        : "",
    toolCalls: parseToolCalls(delta.tool_calls),
    finishReason:
      typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
    usage: parseUsage(parsed.usage),
    done: false,
    error: typeof error === "string" ? error : ""
  };
}

function parseToolCalls(value: unknown): DeepSeekToolCallDelta[] {
  if (!Array.isArray(value)) return [];
  const calls: DeepSeekToolCallDelta[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const index = typeof item.index === "number" && Number.isFinite(item.index)
      ? item.index
      : null;
    if (index === null) continue;
    const fn =
      item.function && typeof item.function === "object" && !Array.isArray(item.function)
        ? (item.function as Record<string, unknown>)
        : {};
    calls.push({
      index,
      id: typeof item.id === "string" ? item.id : "",
      name: typeof fn.name === "string" ? fn.name : "",
      arguments: typeof fn.arguments === "string" ? fn.arguments : ""
    });
  }
  return calls;
}

export function parseUsage(value: unknown): ChatUsage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const usage = value as Record<string, unknown>;
  const promptTokens = toNumber(usage.prompt_tokens);
  const completionTokens = toNumber(usage.completion_tokens);
  const totalTokens = toNumber(usage.total_tokens);
  if (promptTokens === null && completionTokens === null && totalTokens === null) {
    return null;
  }
  const details =
    usage.completion_tokens_details &&
    typeof usage.completion_tokens_details === "object"
      ? (usage.completion_tokens_details as Record<string, unknown>)
      : {};
  const promptDetails =
    usage.prompt_tokens_details &&
    typeof usage.prompt_tokens_details === "object"
      ? (usage.prompt_tokens_details as Record<string, unknown>)
      : {};
  const cacheHitTokens =
    toNumber(usage.prompt_cache_hit_tokens) ??
    toNumber(promptDetails.cached_tokens) ??
    0;
  const cacheMissTokens =
    toNumber(usage.prompt_cache_miss_tokens) ??
    Math.max(0, (promptTokens ?? 0) - cacheHitTokens);
  return {
    promptTokens: promptTokens ?? 0,
    completionTokens: completionTokens ?? 0,
    totalTokens: totalTokens ?? (promptTokens ?? 0) + (completionTokens ?? 0),
    reasoningTokens: toNumber(details.reasoning_tokens) ?? 0,
    cacheHitTokens,
    cacheMissTokens
  };
}

function toNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
