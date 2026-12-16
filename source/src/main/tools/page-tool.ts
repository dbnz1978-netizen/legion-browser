import { basename } from "node:path";
import type {
  PageAutomationService,
  PageClickOptions,
  PageDragOptions,
  PageScrollOptions
} from "../browser-automation/page-automation-service.js";
import {
  PageAutomationError,
  type PageModifier
} from "../browser-automation/page-types.js";
import {
  actionOf,
  allowedKeys,
  inputRecord,
  optionalBoolean,
  optionalString,
  requiredNumber,
  requiredString,
  stringList
} from "./input.js";
import type { ToolDomain } from "./registry.js";
import { ToolError } from "./types.js";

const ACTIONS = [
  "snapshot",
  "click",
  "click_unseen",
  "type",
  "press",
  "mouse",
  "hover",
  "drag",
  "scroll",
  "set_value",
  "select",
  "check",
  "upload",
  "wait",
  "evaluate",
  "screenshot",
  "dialog",
  "downloads",
  "events",
  "journal",
  "cdp"
] as const;

const KEYS = [
  "action",
  "tabId",
  "ref",
  "key",
  "selector",
  "match",
  "role",
  "frameId",
  "onlyUnseen",
  "includeHidden",
  "limit",
  "x",
  "y",
  "button",
  "clickCount",
  "modifiers",
  "expectDownload",
  "downloadTimeoutMs",
  "max",
  "text",
  "clear",
  "submit",
  "keys",
  "mouseAction",
  "deltaX",
  "deltaY",
  "toRef",
  "toKey",
  "toSelector",
  "toMatch",
  "toX",
  "toY",
  "direction",
  "amount",
  "value",
  "checked",
  "files",
  "ms",
  "timeoutMs",
  "expression",
  "awaitPromise",
  "format",
  "quality",
  "fullPage",
  "accept",
  "promptText",
  "reset",
  "method",
  "params",
  "sessionId"
] as const;

function nonEmpty(value: Record<string, unknown>, key: string): string | undefined {
  const text = optionalString(value, key);
  const trimmed = text?.trim();
  return trimmed ? trimmed : undefined;
}

function optionalNumber(
  value: Record<string, unknown>,
  key: string
): number | undefined {
  const raw = value[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new ToolError("INVALID_INPUT", `${key}: ожидается число.`);
  }
  return raw;
}

function stringValue(value: Record<string, unknown>, key: string): string {
  const raw = value[key];
  if (typeof raw !== "string") {
    throw new ToolError("INVALID_INPUT", `${key}: ожидается строка.`);
  }
  return raw;
}

function parseMatch(value: unknown): string | string[] | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  if (
    Array.isArray(value) &&
    value.every((item) => typeof item === "string" && item.trim().length > 0)
  ) {
    return value.map((item) => String(item).trim());
  }
  throw new ToolError("INVALID_INPUT", "match: ожидается строка или список строк.");
}

function modifiers(value: Record<string, unknown>): PageModifier[] | undefined {
  const list = stringList(value, "modifiers");
  if (!list) return undefined;
  const allowed = new Set(["Alt", "Control", "Meta", "Shift"]);
  if (list.some((item) => !allowed.has(item))) {
    throw new ToolError(
      "INVALID_INPUT",
      "modifiers: допустимо Alt, Control, Meta, Shift."
    );
  }
  return list as PageModifier[];
}

function parsedKeys(value: Record<string, unknown>): string | string[] {
  const raw = value.keys;
  if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
  if (
    Array.isArray(raw) &&
    raw.length > 0 &&
    raw.every((item) => typeof item === "string" && item.trim().length > 0)
  ) {
    return raw.map((item) => String(item).trim());
  }
  throw new ToolError("INVALID_INPUT", "keys: ожидается строка или список клавиш.");
}

function targetOf(
  value: Record<string, unknown>,
  tabId: string,
  prefix = ""
): PageClickOptions {
  const target: PageClickOptions = { tabId, signal: undefined };
  const ref = nonEmpty(value, `${prefix}ref`);
  const key = nonEmpty(value, `${prefix}key`);
  const selector = nonEmpty(value, `${prefix}selector`);
  const match = parseMatch(value[`${prefix}match`]);
  const frameId = nonEmpty(value, "frameId");
  const x = optionalNumber(value, `${prefix}x`);
  const y = optionalNumber(value, `${prefix}y`);
  if (ref !== undefined) target.ref = ref;
  if (key !== undefined) target.key = key;
  if (selector !== undefined) target.selector = selector;
  if (match !== undefined) target.match = match;
  if (frameId !== undefined) target.frameId = frameId;
  if (x !== undefined) target.x = x;
  if (y !== undefined) target.y = y;
  return target;
}

function objectParam(value: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const raw = value[key];
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ToolError("INVALID_INPUT", `${key}: ожидается JSON-объект.`);
  }
  return raw as Record<string, unknown>;
}

function mapPageError(error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  if (error instanceof PageAutomationError) {
    return new ToolError(error.code, error.message);
  }
  return new ToolError(
    "PAGE_ERROR",
    error instanceof Error ? error.message : String(error)
  );
}

export function createPageTool(service: PageAutomationService): ToolDomain {
  return {
    definition: {
      name: "page",
      description:
        "Управление содержимым веб-страницы: снимок DOM, реальные клики и ввод, прокрутка, перетаскивание, формы, загрузка файлов, JS, скриншоты, диалоги, события, скачивания и raw CDP. По умолчанию целевая вкладка — вкладка вызывающего модуля; tabId позволяет управлять другой вкладкой. Снимок возвращает ref/key; clicked показывает журнал нажатий. click_unseen нажимает только новые кнопки, подходящие под match; для скачивания кода используйте expectDownload: true. Мышь и клавиатура работают только по активной вкладке: для другой вкладки сначала tabs.activate (иначе PAGE_INACTIVE). Снимок, JS и события доступны и в фоне.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS },
          tabId: { type: "string" },
          ref: { type: "string" },
          key: { type: "string" },
          selector: { type: "string" },
          match: { type: ["string", "array"], items: { type: "string" } },
          role: { type: "string" },
          frameId: { type: "string" },
          onlyUnseen: { type: "boolean" },
          includeHidden: { type: "boolean" },
          limit: { type: "integer" },
          x: { type: "number" },
          y: { type: "number" },
          button: { type: "string", enum: ["left", "middle", "right"] },
          clickCount: { type: "integer" },
          modifiers: {
            type: "array",
            items: { type: "string", enum: ["Alt", "Control", "Meta", "Shift"] }
          },
          expectDownload: { type: "boolean" },
          downloadTimeoutMs: { type: "integer" },
          max: { type: "integer" },
          text: { type: "string" },
          clear: { type: "boolean" },
          submit: { type: "boolean" },
          keys: { type: ["string", "array"], items: { type: "string" } },
          mouseAction: { type: "string", enum: ["move", "down", "up", "wheel"] },
          deltaX: { type: "number" },
          deltaY: { type: "number" },
          toRef: { type: "string" },
          toKey: { type: "string" },
          toSelector: { type: "string" },
          toMatch: { type: ["string", "array"], items: { type: "string" } },
          toX: { type: "number" },
          toY: { type: "number" },
          direction: { type: "string", enum: ["up", "down", "left", "right"] },
          amount: { type: "number" },
          value: { type: "string" },
          checked: { type: "boolean" },
          files: { type: "array", items: { type: "string" } },
          ms: { type: "integer" },
          timeoutMs: { type: "integer" },
          expression: { type: "string" },
          awaitPromise: { type: "boolean" },
          format: { type: "string", enum: ["png", "jpeg"] },
          quality: { type: "number" },
          fullPage: { type: "boolean" },
          accept: { type: "boolean" },
          promptText: { type: "string" },
          reset: { type: "boolean" },
          method: { type: "string" },
          params: { type: "object", additionalProperties: true },
          sessionId: { type: "string" }
        }
      }
    },
    async execute(raw, context, signal) {
      try {
        const input = inputRecord(raw);
        allowedKeys(input, KEYS);
        const action = actionOf(input, ACTIONS);
        const tabId = nonEmpty(input, "tabId") ?? context.tabId;
        const baseTarget = targetOf(input, tabId);
        if (action === "snapshot") {
          return {
            ok: true,
            data: await service.snapshot({
              tabId,
              ...(nonEmpty(input, "frameId")
                ? { frameId: nonEmpty(input, "frameId") }
                : {}),
              ...(parseMatch(input.match) !== undefined
                ? { match: parseMatch(input.match) }
                : {}),
              ...(nonEmpty(input, "role") ? { role: nonEmpty(input, "role") } : {}),
              ...(nonEmpty(input, "selector")
                ? { selector: nonEmpty(input, "selector") }
                : {}),
              ...(optionalBoolean(input, "onlyUnseen") !== undefined
                ? { onlyUnseen: optionalBoolean(input, "onlyUnseen") }
                : {}),
              ...(optionalBoolean(input, "includeHidden") !== undefined
                ? { includeHidden: optionalBoolean(input, "includeHidden") }
                : {}),
              ...(optionalNumber(input, "limit") !== undefined
                ? { limit: optionalNumber(input, "limit") }
                : {}),
              signal
            })
          };
        }
        if (action === "click") {
          const options: PageClickOptions = {
            ...baseTarget,
            ...(nonEmpty(input, "button") ? { button: nonEmpty(input, "button") as PageClickOptions["button"] } : {}),
            ...(optionalNumber(input, "clickCount") !== undefined
              ? { clickCount: optionalNumber(input, "clickCount") }
              : {}),
            ...(modifiers(input) ? { modifiers: modifiers(input) } : {}),
            ...(optionalBoolean(input, "expectDownload") !== undefined
              ? { expectDownload: optionalBoolean(input, "expectDownload") }
              : {}),
            ...(optionalNumber(input, "downloadTimeoutMs") !== undefined
              ? { downloadTimeoutMs: optionalNumber(input, "downloadTimeoutMs") }
              : {}),
            signal
          };
          return { ok: true, data: await service.click(options) };
        }
        if (action === "click_unseen") {
          return {
            ok: true,
            data: await service.clickUnseen({
              tabId,
              ...(parseMatch(input.match) !== undefined
                ? { match: parseMatch(input.match) }
                : {}),
              ...(nonEmpty(input, "role") ? { role: nonEmpty(input, "role") } : {}),
              ...(nonEmpty(input, "frameId")
                ? { frameId: nonEmpty(input, "frameId") }
                : {}),
              ...(optionalNumber(input, "max") !== undefined
                ? { max: optionalNumber(input, "max") }
                : {}),
              ...(optionalBoolean(input, "expectDownload") !== undefined
                ? { expectDownload: optionalBoolean(input, "expectDownload") }
                : {}),
              ...(optionalNumber(input, "downloadTimeoutMs") !== undefined
                ? { downloadTimeoutMs: optionalNumber(input, "downloadTimeoutMs") }
                : {}),
              signal
            })
          };
        }
        if (action === "type") {
          return {
            ok: true,
            data: await service.typeText({
              ...baseTarget,
              text: optionalString(input, "text") ?? "",
              ...(optionalBoolean(input, "clear") !== undefined
                ? { clear: optionalBoolean(input, "clear") }
                : {}),
              ...(optionalBoolean(input, "submit") !== undefined
                ? { submit: optionalBoolean(input, "submit") }
                : {}),
              signal
            })
          };
        }
        if (action === "press") {
          return {
            ok: true,
            data: await service.press({
              ...baseTarget,
              keys: parsedKeys(input),
              ...(modifiers(input) ? { modifiers: modifiers(input) } : {}),
              signal
            })
          };
        }
        if (action === "mouse") {
          const mouseAction = nonEmpty(input, "mouseAction");
          if (
            mouseAction !== "move" &&
            mouseAction !== "down" &&
            mouseAction !== "up" &&
            mouseAction !== "wheel"
          ) {
            throw new ToolError(
              "INVALID_INPUT",
              "mouseAction: допустимо move, down, up, wheel."
            );
          }
          return {
            ok: true,
            data: await service.mouse({
              tabId,
              mouseAction,
              x: requiredNumber(input, "x"),
              y: requiredNumber(input, "y"),
              ...(nonEmpty(input, "button")
                ? { button: nonEmpty(input, "button") as "left" | "middle" | "right" }
                : {}),
              ...(modifiers(input) ? { modifiers: modifiers(input) } : {}),
              ...(optionalNumber(input, "deltaX") !== undefined
                ? { deltaX: optionalNumber(input, "deltaX") }
                : {}),
              ...(optionalNumber(input, "deltaY") !== undefined
                ? { deltaY: optionalNumber(input, "deltaY") }
                : {}),
              signal
            })
          };
        }
        if (action === "hover") {
          return {
            ok: true,
            data: await service.hover({
              ...baseTarget,
              ...(modifiers(input) ? { modifiers: modifiers(input) } : {}),
              signal
            })
          };
        }
        if (action === "drag") {
          const options: PageDragOptions = {
            ...baseTarget,
            ...(nonEmpty(input, "toRef") ? { toRef: nonEmpty(input, "toRef") } : {}),
            ...(nonEmpty(input, "toKey") ? { toKey: nonEmpty(input, "toKey") } : {}),
            ...(nonEmpty(input, "toSelector")
              ? { toSelector: nonEmpty(input, "toSelector") }
              : {}),
            ...(parseMatch(input.toMatch) !== undefined
              ? { toMatch: parseMatch(input.toMatch) }
              : {}),
            ...(optionalNumber(input, "toX") !== undefined
              ? { toX: optionalNumber(input, "toX") }
              : {}),
            ...(optionalNumber(input, "toY") !== undefined
              ? { toY: optionalNumber(input, "toY") }
              : {}),
            signal
          };
          return { ok: true, data: await service.drag(options) };
        }
        if (action === "scroll") {
          const options: PageScrollOptions = {
            ...baseTarget,
            ...(nonEmpty(input, "direction")
              ? { direction: nonEmpty(input, "direction") as PageScrollOptions["direction"] }
              : {}),
            ...(optionalNumber(input, "amount") !== undefined
              ? { amount: optionalNumber(input, "amount") }
              : {}),
            signal
          };
          return { ok: true, data: await service.scroll(options) };
        }
        if (action === "set_value") {
          return {
            ok: true,
            data: await service.setValue({
              ...baseTarget,
              value: stringValue(input, "value"),
              signal
            })
          };
        }
        if (action === "select") {
          return {
            ok: true,
            data: await service.selectOption({
              ...baseTarget,
              value: stringValue(input, "value"),
              signal
            })
          };
        }
        if (action === "check") {
          return {
            ok: true,
            data: await service.check({
              ...baseTarget,
              ...(optionalBoolean(input, "checked") !== undefined
                ? { checked: optionalBoolean(input, "checked") }
                : {}),
              signal
            })
          };
        }
        if (action === "upload") {
          const files = stringList(input, "files");
          if (!files?.length) {
            throw new ToolError("INVALID_INPUT", "files: нужен непустой список.");
          }
          return {
            ok: true,
            data: await service.upload({ ...baseTarget, files, signal })
          };
        }
        if (action === "wait") {
          return {
            ok: true,
            data: await service.wait({
              tabId,
              ...(nonEmpty(input, "selector")
                ? { selector: nonEmpty(input, "selector") }
                : {}),
              ...(optionalString(input, "text") !== undefined
                ? { text: optionalString(input, "text") }
                : {}),
              ...(optionalNumber(input, "ms") !== undefined
                ? { ms: optionalNumber(input, "ms") }
                : {}),
              ...(optionalNumber(input, "timeoutMs") !== undefined
                ? { timeoutMs: optionalNumber(input, "timeoutMs") }
                : {}),
              ...(nonEmpty(input, "frameId")
                ? { frameId: nonEmpty(input, "frameId") }
                : {}),
              signal
            })
          };
        }
        if (action === "evaluate") {
          return {
            ok: true,
            data: await service.evaluate({
              tabId,
              expression: requiredString(input, "expression"),
              ...(nonEmpty(input, "frameId")
                ? { frameId: nonEmpty(input, "frameId") }
                : {}),
              ...(optionalBoolean(input, "awaitPromise") !== undefined
                ? { awaitPromise: optionalBoolean(input, "awaitPromise") }
                : {}),
              signal
            })
          };
        }
        if (action === "screenshot") {
          const screenshot = await service.screenshot({
            tabId,
            ...(nonEmpty(input, "ref") ? { ref: nonEmpty(input, "ref") } : {}),
            ...(nonEmpty(input, "format")
              ? { format: nonEmpty(input, "format") as "png" | "jpeg" }
              : {}),
            ...(optionalNumber(input, "quality") !== undefined
              ? { quality: optionalNumber(input, "quality") }
              : {}),
            ...(optionalBoolean(input, "fullPage") !== undefined
              ? { fullPage: optionalBoolean(input, "fullPage") }
              : {}),
            signal
          });
          const { imageBase64, ...data } = screenshot;
          return {
            ok: true,
            data,
            ...(imageBase64
              ? {
                  images: [
                    {
                      name: basename(screenshot.path),
                      mimeType: screenshot.mimeType,
                      dataBase64: imageBase64
                    }
                  ]
                }
              : {})
          };
        }
        if (action === "dialog") {
          const accept = optionalBoolean(input, "accept");
          if (accept === undefined) {
            throw new ToolError("INVALID_INPUT", "accept: ожидается boolean.");
          }
          return {
            ok: true,
            data: await service.dialog({
              tabId,
              accept,
              ...(optionalString(input, "promptText") !== undefined
                ? { promptText: optionalString(input, "promptText") }
                : {}),
              signal
            })
          };
        }
        if (action === "downloads") {
          return { ok: true, data: await service.downloads(tabId, signal) };
        }
        if (action === "events") {
          return { ok: true, data: await service.events(tabId, signal) };
        }
        if (action === "journal") {
          return {
            ok: true,
            data: await service.journal({
              tabId,
              ...(optionalBoolean(input, "reset") !== undefined
                ? { reset: optionalBoolean(input, "reset") }
                : {}),
              signal
            })
          };
        }
        if (action === "cdp") {
          return {
            ok: true,
            data: await service.cdp({
              tabId,
              method: requiredString(input, "method"),
              ...(objectParam(input, "params") ? { params: objectParam(input, "params") } : {}),
              ...(nonEmpty(input, "sessionId")
                ? { sessionId: nonEmpty(input, "sessionId") }
                : {}),
              signal
            })
          };
        }
        throw new ToolError("INVALID_ACTION", "Неизвестное действие.");
      } catch (error) {
        throw mapPageError(error);
      }
    }
  };
}
