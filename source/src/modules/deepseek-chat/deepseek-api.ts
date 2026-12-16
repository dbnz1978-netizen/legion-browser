import type {
  AgentToolDefinition,
  ModuleHostApi,
  ModuleHttpResponse
} from "../../shared/module-host-api.js";
import type {
  ChatAttachment,
  ChatMessage,
  DeepSeekBalance,
  DeepSeekBalanceInfo,
  DeepSeekModel
} from "./types.js";

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export async function fetchModels(host: ModuleHostApi): Promise<DeepSeekModel[]> {
  const response = await host.request({
    path: "/models",
    method: "GET",
    headers: { Accept: "application/json" }
  });
  if (!response.ok) throw apiError(response);
  const parsed = parseJson(response.bodyText);
  const data = isRecord(parsed) && Array.isArray(parsed.data)
    ? parsed.data
    : null;
  if (!data) throw new Error("DeepSeek вернул неожиданный формат списка моделей.");
  return data
    .map(parseModel)
    .filter((model): model is DeepSeekModel => model !== null);
}

export async function fetchBalance(host: ModuleHostApi): Promise<DeepSeekBalance> {
  const response = await host.request({
    path: "/user/balance",
    method: "GET",
    headers: { Accept: "application/json" }
  });
  if (!response.ok) throw apiError(response);
  const parsed = parseJson(response.bodyText);
  if (!isRecord(parsed)) {
    throw new Error("DeepSeek вернул неожиданный формат баланса.");
  }
  const infos = Array.isArray(parsed.balance_infos)
    ? parsed.balance_infos
        .map(parseBalanceInfo)
        .filter((info): info is DeepSeekBalanceInfo => info !== null)
    : [];
  return {
    isAvailable: parsed.is_available === true,
    infos
  };
}

export async function uploadFile(
  host: ModuleHostApi,
  file: { name: string; contentType: string; dataBase64: string },
  purpose: ChatAttachment["purpose"]
): Promise<string> {
  const response = await host.request({
    path: "/files",
    method: "POST",
    form: {
      fields: [{ name: "purpose", value: purpose }],
      file: {
        field: "file",
        filename: file.name,
        contentType: file.contentType || "application/octet-stream",
        dataBase64: file.dataBase64
      }
    }
  });
  if (!response.ok) throw apiError(response);
  const parsed = parseJson(response.bodyText);
  if (!isRecord(parsed) || typeof parsed.id !== "string") {
    throw new Error("DeepSeek не вернул идентификатор загруженного файла.");
  }
  return parsed.id;
}

export async function deleteFile(
  host: ModuleHostApi,
  fileId: string
): Promise<void> {
  const response = await host.request({
    path: `/files/${encodeURIComponent(fileId)}`,
    method: "DELETE",
    headers: { Accept: "application/json" }
  });
  if (response.status === 404) return;
  if (!response.ok) throw apiError(response);
}

export async function streamChat(
  host: ModuleHostApi,
  modelId: string,
  effort: string,
  messages: ChatMessage[],
  requestId: string,
  onChunk: (chunk: string) => void,
  options: {
    tools?: AgentToolDefinition[];
    apiMessages?: unknown[];
  } = {}
): Promise<ModuleHttpResponse> {
  const tools = options.tools ?? [];
  const body: Record<string, unknown> = {
    model: modelId,
    messages: options.apiMessages ?? buildApiMessages(messages),
    stream: true,
    stream_options: { include_usage: true }
  };
  if (effort) body.reasoning_effort = effort;
  if (tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters
      }
    }));
    body.tool_choice = "auto";
  }
  return host.stream(
    {
      path: "/chat/completions",
      method: "POST",
      headers: { Accept: "text/event-stream" },
      body
    },
    requestId,
    onChunk
  );
}

export function buildApiMessages(messages: ChatMessage[]): unknown[] {
  const result: unknown[] = [];
  for (const message of messages) {
    if (message.role === "assistant") {
      if (
        message.status === "pending" ||
        message.status === "streaming" ||
        !message.content
      ) {
        continue;
      }
      result.push({ role: "assistant", content: message.content });
      continue;
    }
    const parts: Array<Record<string, unknown>> = [];
    if (message.content) {
      parts.push({ type: "text", text: message.content });
    } else if (message.attachments.length) {
      parts.push({ type: "text", text: "Проанализируй прикреплённые файлы." });
    }
    for (const attachment of message.attachments) {
      parts.push({ type: "file", file_id: attachment.fileId });
    }
    if (parts.length === 0) continue;
    result.push({
      role: "user",
      content:
        parts.length === 1 && parts[0].type === "text"
          ? message.content
          : parts
    });
  }
  return result;
}

export function classifyAttachment(name: string, mimeType = ""): {
  purpose: ChatAttachment["purpose"];
  kind: ChatAttachment["kind"];
} {
  const extension = name.toLowerCase().split(".").pop() ?? "";
  const imageExtensions = [
    "jpg",
    "jpeg",
    "png",
    "gif",
    "webp",
    "bmp",
    "tif",
    "tiff",
    "svg",
    "avif",
    "heic",
    "heif",
    "ico"
  ];
  if (
    imageExtensions.includes(extension) ||
    mimeType.toLowerCase().startsWith("image/")
  ) {
    return {
      purpose: ["bmp", "tif", "tiff"].includes(extension)
        ? "text_recognition"
        : "user_data",
      kind: "image"
    };
  }
  if (
    ["pdf", "doc", "docx", "ppt", "pptx"].includes(extension)
  ) {
    return { purpose: "text_recognition", kind: "document" };
  }
  return { purpose: "user_data", kind: "file" };
}

export function apiError(response: ModuleHttpResponse): Error {
  if (response.aborted) return new Error("Запрос отменён.");
  let detail = "";
  try {
    const parsed = JSON.parse(response.bodyText) as unknown;
    if (isRecord(parsed)) {
      if (isRecord(parsed.error) && typeof parsed.error.message === "string") {
        detail = parsed.error.message;
      } else if (typeof parsed.message === "string") {
        detail = parsed.message;
      }
    }
  } catch {
    detail = response.bodyText.trim();
  }
  const defaults: Record<number, string> = {
    401: "Неверный API-ключ DeepSeek. Проверьте ключ в настройках.",
    402: "Недостаточно средств на балансе DeepSeek.",
    429: "DeepSeek ограничил частоту запросов. Попробуйте позже.",
    400: "DeepSeek отклонил запрос. Проверьте модель и вложения."
  };
  const base = defaults[response.status] ?? `Ошибка DeepSeek (HTTP ${response.status}).`;
  if (!detail) return new Error(base);
  const shortDetail = detail.length > 600 ? `${detail.slice(0, 597)}…` : detail;
  return new Error(`${base} ${shortDetail}`);
}

function parseModel(value: unknown): DeepSeekModel | null {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id.trim()) {
    return null;
  }
  const effortValue =
    isRecord(value.effort) && Array.isArray(value.effort.supported_levels)
      ? {
          supportedLevels: value.effort.supported_levels.filter(
            (level): level is string => typeof level === "string"
          ),
          defaultLevel:
            typeof value.effort.default_level === "string"
              ? value.effort.default_level
              : ""
        }
      : null;
  return {
    id: value.id,
    name: typeof value.name === "string" && value.name.trim() ? value.name : value.id,
    contextWindow: typeof value.context_window === "number" ? value.context_window : null,
    maxOutputTokens:
      typeof value.max_output_tokens === "number" ? value.max_output_tokens : null,
    inputModalities: Array.isArray(value.input_modalities)
      ? value.input_modalities.filter((item): item is string => typeof item === "string")
      : [],
    effort:
      effortValue && effortValue.supportedLevels.length ? effortValue : null
  };
}

function parseBalanceInfo(value: unknown): DeepSeekBalanceInfo | null {
  if (
    !isRecord(value) ||
    typeof value.currency !== "string" ||
    typeof value.total_balance !== "string"
  ) {
    return null;
  }
  return {
    currency: value.currency,
    totalBalance: value.total_balance,
    grantedBalance:
      typeof value.granted_balance === "string" ? value.granted_balance : "",
    toppedUpBalance:
      typeof value.topped_up_balance === "string" ? value.topped_up_balance : ""
  };
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new Error("DeepSeek вернул некорректный JSON.");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
