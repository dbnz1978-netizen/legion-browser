import type { SiteDelegationService } from "../site-delegation/site-delegation-service.js";
import { SiteDelegationError } from "../site-delegation/site-profile.js";
import { PageAutomationError } from "../browser-automation/page-types.js";
import {
  actionOf,
  allowedKeys,
  inputRecord,
  optionalString,
  requiredString
} from "./input.js";
import type { ToolDomain } from "./registry.js";
import { ToolError } from "./types.js";

const ACTIONS = ["ask", "profiles", "skill"] as const;
const KEYS = ["action", "message", "profile", "tabId", "timeoutMs"] as const;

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

function nonEmpty(
  value: Record<string, unknown>,
  key: string
): string | undefined {
  const text = optionalString(value, key)?.trim();
  return text ? text : undefined;
}

function mapSiteError(error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  if (error instanceof SiteDelegationError) {
    return new ToolError(error.code, error.message);
  }
  if (error instanceof PageAutomationError) {
    return new ToolError(error.code, error.message);
  }
  return new ToolError(
    "SITE_ERROR",
    error instanceof Error ? error.message : String(error)
  );
}

export function createSiteTool(service: SiteDelegationService): ToolDomain {
  return {
    definition: {
      name: "site",
      description:
        "Быстрая передача сообщения известному бесплатному чату через профиль сайта. Один вызов site.ask сам находит подходящую вкладку (или активирует её), вводит текст, отправляет, дожидается окончания ответа и возвращает только последний ответ. Профили сайтов лежат в каталоге данных data/sites и определяются по домену; для незнакомого сайта используйте page. Не вызывайте tabs.state/page.snapshot вокруг site.ask без необходимости; это лишние платные раунды. profiles показывает доступные профили и наличие сайтового навыка; skill возвращает необязательный навык конкретного сайта.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS },
          message: {
            type: "string",
            description: "Текст задания для бесплатного чата."
          },
          profile: {
            type: "string",
            description:
              "Id профиля сайта (например chatgpt). Если не указан — профиль определяется по URL вкладки."
          },
          tabId: {
            type: "string",
            description:
              "Явная вкладка с бесплатным чатом. Если не указана — берётся вкладка вызывающего модуля или первая открытая вкладка с известным профилем."
          },
          timeoutMs: {
            type: "integer",
            description: "Таймаут ожидания ответа, мс."
          }
        }
      }
    },
    async execute(raw, context, signal) {
      try {
        const input = inputRecord(raw);
        allowedKeys(input, KEYS);
        const action = actionOf(input, ACTIONS);
        if (signal.aborted) {
          throw new ToolError("CANCELLED", "Вызов отменён.");
        }
        if (action === "profiles") {
          return { ok: true, data: await service.listProfiles() };
        }
        if (action === "skill") {
          return {
            ok: true,
            data: await service.skill({
              callerTabId: context.tabId,
              ...(nonEmpty(input, "profile")
                ? { profile: nonEmpty(input, "profile") }
                : {}),
              ...(nonEmpty(input, "tabId")
                ? { tabId: nonEmpty(input, "tabId") }
                : {}),
              signal
            })
          };
        }
        return {
          ok: true,
          data: await service.ask({
            callerTabId: context.tabId,
            message: requiredString(input, "message"),
            ...(nonEmpty(input, "profile")
              ? { profile: nonEmpty(input, "profile") }
              : {}),
            ...(nonEmpty(input, "tabId")
              ? { tabId: nonEmpty(input, "tabId") }
              : {}),
            ...(optionalNumber(input, "timeoutMs") !== undefined
              ? { timeoutMs: optionalNumber(input, "timeoutMs") }
              : {}),
            signal
          })
        };
      } catch (error) {
        throw mapSiteError(error);
      }
    }
  };
}
