import type { NavigationService } from "../navigation/navigation-service.js";
import type { TabManager } from "../tabs/tab-manager.js";
import {
  actionOf,
  allowedKeys,
  inputRecord,
  optionalBoolean,
  optionalString,
  requiredString
} from "./input.js";
import type { ToolDomain } from "./registry.js";
import { ToolError } from "./types.js";

const ACTIONS = [
  "state",
  "list",
  "open",
  "activate",
  "close",
  "navigate",
  "back",
  "forward",
  "reload",
  "stop",
  "open_saved",
  "save"
] as const;

const KEYS = [
  "action",
  "tabId",
  "url",
  "activate",
  "savedTabId",
  "input"
] as const;

export function createTabsTool(
  tabs: TabManager,
  navigation: NavigationService
): ToolDomain {
  const targetOf = (input: Record<string, unknown>, context: { tabId: string }) =>
    optionalString(input, "tabId") ?? context.tabId;

  const requireTarget = (input: Record<string, unknown>, context: { tabId: string }) => {
    const tabId = targetOf(input, context);
    if (!tabs.hasTab(tabId)) {
      throw new ToolError("TAB_NOT_FOUND", `Вкладка не найдена: ${tabId}`);
    }
    return tabId;
  };

  const resultFor = (tabId: string) => ({
    tabId,
    activeTabId: tabs.getState().activeTabId,
    tab: tabs.getTabState(tabId)
  });

  return {
    definition: {
      name: "tabs",
      description:
        "Управление вкладками браузера. Действия по умолчанию относятся к вкладке, в которой открыт вызывающий модуль. open создаёт вкладку в фоне; activate показывает другую вкладку.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS },
          tabId: { type: "string", description: "Идентификатор вкладки; по умолчанию вкладка вызывающего модуля." },
          url: { type: "string", description: "URL или поисковый запрос для open." },
          input: { type: "string", description: "URL или поисковый запрос для navigate." },
          activate: { type: "boolean", description: "Для open: активировать созданную вкладку." },
          savedTabId: { type: "string", description: "Идентификатор сохранённой вкладки для open_saved." }
        }
      }
    },
    async execute(raw, context, signal) {
      const input = inputRecord(raw);
      allowedKeys(input, KEYS);
      const action = actionOf(input, ACTIONS);
      if (signal.aborted) {
        throw new ToolError("CANCELLED", "Вызов отменён.");
      }

      switch (action) {
        case "state":
        case "list":
          return { ok: true, data: tabs.getState() };
        case "open": {
          const url = optionalString(input, "url");
          const activate = optionalBoolean(input, "activate") === true;
          const tabId = tabs.openNewTab({ url, activate });
          return { ok: true, data: resultFor(tabId) };
        }
        case "activate": {
          const tabId = requiredString(input, "tabId");
          if (!tabs.hasTab(tabId)) {
            throw new ToolError("TAB_NOT_FOUND", `Вкладка не найдена: ${tabId}`);
          }
          tabs.activateTab(tabId);
          return { ok: true, data: resultFor(tabId) };
        }
        case "close": {
          const tabId = requireTarget(input, context);
          if (tabId === context.tabId) {
            throw new ToolError(
              "SELF_TAB",
              "Нельзя закрыть вкладку, в которой выполняется вызывающий модуль."
            );
          }
          tabs.closeTab(tabId);
          return {
            ok: true,
            data: { closedTabId: tabId, activeTabId: tabs.getState().activeTabId }
          };
        }
        case "navigate": {
          const tabId = requireTarget(input, context);
          const query = requiredString(input, "input");
          navigation.navigate(query, tabId);
          return { ok: true, data: resultFor(tabId) };
        }
        case "back":
        case "forward":
        case "reload":
        case "stop": {
          const tabId = requireTarget(input, context);
          if (action === "back") navigation.goBack(tabId);
          else if (action === "forward") navigation.goForward(tabId);
          else if (action === "reload") navigation.reload(tabId);
          else navigation.stop(tabId);
          return { ok: true, data: resultFor(tabId) };
        }
        case "open_saved": {
          const id = requiredString(input, "savedTabId");
          const opened = await tabs.openSavedTab(id);
          if (!opened) {
            throw new ToolError("SAVED_TAB_NOT_FOUND", `Сохранённая вкладка не найдена: ${id}`);
          }
          return { ok: true, data: resultFor(id) };
        }
        case "save": {
          const tabId = requireTarget(input, context);
          await tabs.saveTabToSavedTabs(tabId);
          return { ok: true, data: resultFor(tabId) };
        }
        default:
          throw new ToolError("INVALID_ACTION", "Неизвестное действие.");
      }
    }
  };
}
