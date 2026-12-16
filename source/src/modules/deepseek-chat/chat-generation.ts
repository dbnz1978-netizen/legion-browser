import type {
  AgentSetup,
  AgentToolDefinition,
  AgentToolImage,
  AgentToolResult,
  ModuleHostApi
} from "../../shared/module-host-api.js";
import {
  apiError,
  buildApiMessages,
  classifyAttachment,
  deleteFile,
  MAX_ATTACHMENT_BYTES,
  streamChat,
  uploadFile
} from "./deepseek-api.js";
import {
  DeepSeekSseParser,
  type DeepSeekStreamEvent
} from "./sse.js";
import type { ChatMessage, ChatUsage } from "./types.js";
import { errorText } from "./ui.js";

const MAX_TOOL_RESULT_CHARS = 60_000;
const MAX_TOOL_IMAGES = 10;

interface ToolCallBuffer {
  index: number;
  id: string;
  name: string;
  argumentsText: string;
}

interface RoundResult {
  response: Awaited<ReturnType<typeof streamChat>>;
  content: string;
  reasoning: string;
  toolCalls: ToolCallBuffer[];
  usage: ChatUsage | null;
  parseError: string;
}

export class ChatGeneration {
  private stopped = false;
  private activeToolCallId: string | null = null;
  private readonly uploadedImageIds: string[] = [];

  constructor(
    private readonly host: ModuleHostApi,
    private readonly requestId: string,
    private readonly model: string,
    private readonly effort: string,
    private readonly messages: ChatMessage[],
    private readonly assistant: ChatMessage,
    private readonly onProgress: () => void,
    private readonly supportsImages = false
  ) {}

  async start(): Promise<void> {
    this.assistant.activity = "";
    try {
      await this.run();
    } catch (error) {
      this.assistant.status = "error";
      this.assistant.error = errorText(error);
    } finally {
      this.assistant.activity = "";
      this.activeToolCallId = null;
      for (const fileId of this.uploadedImageIds.splice(0)) {
        try {
          await deleteFile(this.host, fileId);
        } catch {
          // The uploaded image is no longer needed; cleanup is best effort.
        }
      }
    }
  }

  async cancel(): Promise<void> {
    this.stopped = true;
    const toolCallId = this.activeToolCallId;
    try {
      await this.host.cancelStream(this.requestId);
    } catch {
      // The stream may already have finished.
    }
    if (toolCallId && typeof this.host.cancelTool === "function") {
      try {
        await this.host.cancelTool(toolCallId);
      } catch {
        // The tool may already have finished.
      }
    }
  }

  private async run(): Promise<void> {
    let setup: AgentSetup | null = null;
    if (typeof this.host.getAgentSetup === "function") {
      try {
        const value = await this.host.getAgentSetup();
        if (value && value.bridgeVersion >= 2) setup = value;
      } catch {
        setup = null;
      }
    }
    const tools: AgentToolDefinition[] = setup?.tools ?? [];
    const apiMessages: unknown[] = [...buildApiMessages(this.messages)];
    const systemMessage = this.buildSystemMessage(setup);
    if (systemMessage) {
      apiMessages.unshift({ role: "system", content: systemMessage });
    }

    let round = 0;
    while (true) {
      if (this.stopped) {
        this.assistant.status = "stopped";
        return;
      }
      const result = await this.runRound(apiMessages, tools);
      if (result.usage) this.addUsage(result.usage);
      if (this.stopped || result.response.aborted) {
        this.assistant.status = "stopped";
        return;
      }
      if (!result.response.ok) {
        this.assistant.status = "error";
        this.assistant.error = apiError(result.response).message;
        return;
      }
      if (result.parseError) {
        this.assistant.status = "error";
        this.assistant.error = result.parseError;
        return;
      }

      const toolCalls = result.toolCalls
        .filter((call) => call.name.trim().length > 0)
        .map((call, index) => ({
          ...call,
          id: call.id.trim() || `call_${this.requestId}_${round}_${index}`
        }));
      if (!toolCalls.length) {
        if (!this.assistant.content && !this.assistant.reasoning) {
          this.assistant.status = "error";
          this.assistant.error = "DeepSeek вернул пустой ответ.";
        } else {
          this.assistant.status = "complete";
        }
        return;
      }

      apiMessages.push({
        role: "assistant",
        content: result.content || null,
        tool_calls: toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: {
            name: call.name,
            arguments: call.argumentsText || "{}"
          }
        }))
      });

      const pendingImages: AgentToolImage[] = [];
      for (const call of toolCalls) {
        if (this.stopped) {
          this.assistant.status = "stopped";
          return;
        }
        const toolResult = await this.executeTool(call);
        if (toolResult.images?.length) {
          pendingImages.push(...toolResult.images);
        }
        apiMessages.push({
          role: "tool",
          tool_call_id: call.id,
          content: this.toolResultText(toolResult)
        });
      }
      if (pendingImages.length) {
        await this.addToolImages(apiMessages, pendingImages);
      }
      round += 1;
    }
  }

  private async runRound(
    apiMessages: unknown[],
    tools: AgentToolDefinition[]
  ): Promise<RoundResult> {
    const parser = new DeepSeekSseParser();
    const toolCalls = new Map<number, ToolCallBuffer>();
    let content = "";
    let reasoning = "";
    let usage: ChatUsage | null = null;
    let parseError = "";

    const handle = (events: DeepSeekStreamEvent[]): void => {
      let changed = false;
      for (const event of events) {
        if (event.error) parseError = event.error;
        if (event.reasoning) {
          reasoning += event.reasoning;
          this.assistant.reasoning += event.reasoning;
          changed = true;
        }
        if (event.content) {
          content += event.content;
          this.assistant.content += event.content;
          changed = true;
        }
        if (event.usage) usage = event.usage;
        for (const delta of event.toolCalls) {
          let current = toolCalls.get(delta.index);
          if (!current) {
            current = {
              index: delta.index,
              id: "",
              name: "",
              argumentsText: ""
            };
            toolCalls.set(delta.index, current);
          }
          if (delta.id) current.id += delta.id;
          if (delta.name) current.name += delta.name;
          if (delta.arguments) current.argumentsText += delta.arguments;
        }
      }
      if (changed) {
        if (this.assistant.status === "pending") {
          this.assistant.status = "streaming";
        }
        this.onProgress();
      }
    };

    const response = await streamChat(
      this.host,
      this.model,
      this.effort,
      this.messages,
      this.requestId,
      (chunk) => handle(parser.push(chunk)),
      { tools, apiMessages }
    );
    handle(parser.finish());
    return {
      response,
      content,
      reasoning,
      toolCalls: [...toolCalls.values()].sort((a, b) => a.index - b.index),
      usage,
      parseError
    };
  }

  private async executeTool(call: ToolCallBuffer): Promise<AgentToolResult> {
    this.assistant.activity = `Выполняется инструмент: ${call.name}`;
    this.assistant.status = "streaming";
    this.activeToolCallId = call.id;
    this.onProgress();
    try {
      let input: unknown;
      try {
        input = call.argumentsText.trim()
          ? JSON.parse(call.argumentsText)
          : {};
      } catch (error) {
        return {
          ok: false,
          error: {
            code: "INVALID_ARGUMENTS",
            message: `Некорректный JSON аргументов инструмента: ${errorText(error)}`
          }
        };
      }
      if (typeof this.host.callTool !== "function") {
        return {
          ok: false,
          error: {
            code: "TOOLS_UNSUPPORTED",
            message: "Текущий host не поддерживает вызовы инструментов."
          }
        };
      }
      return await this.host.callTool(call.id, call.name, input, this.requestId);
    } catch (error) {
      return {
        ok: false,
        error: { code: "TOOL_ERROR", message: errorText(error) }
      };
    } finally {
      this.activeToolCallId = null;
      this.assistant.activity = "";
      this.onProgress();
    }
  }

  private toolResultText(result: AgentToolResult): string {
    let text: string;
    try {
      text = JSON.stringify({
        ok: result.ok,
        ...(result.data !== undefined ? { data: result.data } : {}),
        ...(result.error ? { error: result.error } : {})
      });
    } catch {
      text = JSON.stringify({
        ok: false,
        error: { code: "TOOL_ERROR", message: "Результат инструмента несериализуем." }
      });
    }
    if (text.length > MAX_TOOL_RESULT_CHARS) {
      return `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n…результат обрезан`;
    }
    return text;
  }

  private async addToolImages(
    apiMessages: unknown[],
    images: AgentToolImage[]
  ): Promise<void> {
    if (!this.supportsImages) return;
    const fileIds: string[] = [];
    let skipped = 0;
    for (const image of images) {
      if (fileIds.length >= MAX_TOOL_IMAGES) {
        skipped += 1;
        continue;
      }
      let bytes: number;
      try {
        bytes = atob(image.dataBase64).length;
      } catch {
        skipped += 1;
        continue;
      }
      if (bytes > MAX_ATTACHMENT_BYTES) {
        skipped += 1;
        continue;
      }
      try {
        const purpose = classifyAttachment(image.name, image.mimeType).purpose;
        const fileId = await uploadFile(
          this.host,
          {
            name: image.name,
            contentType: image.mimeType,
            dataBase64: image.dataBase64
          },
          purpose
        );
        this.uploadedImageIds.push(fileId);
        fileIds.push(fileId);
      } catch {
        // A failed image upload must not destroy the text tool result.
        skipped += 1;
      }
    }
    if (!fileIds.length) {
      if (skipped > 0) {
        apiMessages.push({
          role: "user",
          content: [
            {
              type: "text",
              text: `Изображения от инструментов (${skipped}) не приложены из-за лимита вложений. Продолжай по текстовым результатам.`
            }
          ]
        });
      }
      return;
    }
    apiMessages.push({
      role: "user",
      content: [
        {
          type: "text",
          text:
            "Изображения, полученные от инструментов. Используй их для выполнения текущей задачи и продолжи." +
            (skipped > 0
              ? ` Часть изображений (${skipped}) не приложена из-за лимита вложений.`
              : "")
        },
        ...fileIds.map((fileId) => ({ type: "file", file_id: fileId }))
      ]
    });
  }

  private buildSystemMessage(setup: AgentSetup | null): string {
    if (!setup) return "";
    const parts: string[] = [];
    if (setup.tools.length) {
      parts.push(
        "В этом запросе тебе доступны инструменты: " +
          setup.tools.map((tool) => tool.name).join(", ") +
          ". Используй их, когда это нужно для выполнения задачи."
      );
    }
    if (setup.instructions.trim()) parts.push(setup.instructions.trim());
    if (setup.skills.length) {
      const knowledgeTool = setup.tools.find(
        (tool) => tool.name === "knowledge"
      );
      const readHint = knowledgeTool
        ? "полный текст получай через инструмент knowledge (действие read) по id"
        : "полный текст получай доступным тебе инструментом по id";
      parts.push(
        `Доступные skills (${readHint}):\n` +
          setup.skills
            .map(
              (skill) =>
                `- ${skill.id} [${skill.layer}/${skill.kind}]: ${skill.title} — ${skill.description}`
            )
            .join("\n")
      );
    }
    return parts.join("\n\n");
  }

  private addUsage(usage: ChatUsage): void {
    if (!this.assistant.usage) {
      this.assistant.usage = { ...usage, requests: usage.requests ?? 1 };
      return;
    }
    const current = this.assistant.usage;
    current.promptTokens += usage.promptTokens;
    current.completionTokens += usage.completionTokens;
    current.totalTokens += usage.totalTokens;
    current.reasoningTokens += usage.reasoningTokens;
    current.cacheHitTokens += usage.cacheHitTokens;
    current.cacheMissTokens += usage.cacheMissTokens;
    current.requests = (current.requests ?? 1) + (usage.requests ?? 1);
  }
}
