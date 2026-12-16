import type { SavedTab, SavedTabInput } from "../../shared/saved-tabs-api.js";
import type { TabProxyInput } from "../../shared/proxy-api.js";
import type { ProxiesStore } from "../proxies/proxies-store.js";
import type { SavedTabsStore } from "../saved-tabs/saved-tabs-store.js";
import type { TabProfileManager } from "../tab-profiles/tab-profile-manager.js";
import type { TabManager } from "../tabs/tab-manager.js";
import {
  actionOf,
  allowedKeys,
  inputRecord,
  optionalString,
  requiredString
} from "./input.js";
import type { ToolDomain } from "./registry.js";
import { ToolError } from "./types.js";

const ACTIONS = ["list", "get", "create", "update", "remove", "open"] as const;
const KEYS = [
  "action",
  "id",
  "title",
  "url",
  "description",
  "proxy"
] as const;

function proxyInput(
  raw: unknown,
  proxies: ProxiesStore
): TabProxyInput | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ToolError("INVALID_INPUT", "proxy: ожидается объект.");
  }
  const value = raw as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    if (!["enabled", "mode", "proxyId"].includes(key)) {
      throw new ToolError("INVALID_INPUT", `proxy.${key}: неизвестное поле.`);
    }
  }
  if (typeof value.enabled !== "boolean") {
    throw new ToolError("INVALID_INPUT", "proxy.enabled: ожидается boolean.");
  }
  if (value.mode !== "any" && value.mode !== "manual") {
    throw new ToolError("INVALID_INPUT", "proxy.mode: ожидается any или manual.");
  }
  const proxyId =
    value.proxyId === null || value.proxyId === undefined
      ? null
      : typeof value.proxyId === "string"
        ? value.proxyId
        : (() => {
            throw new ToolError("INVALID_INPUT", "proxy.proxyId: ожидается строка или null.");
          })();
  if (value.mode === "manual") {
    if (!proxyId || !proxies.get(proxyId)) {
      throw new ToolError("PROXY_NOT_FOUND", "Для ручного режима нужен существующий proxyId.");
    }
  }
  return {
    enabled: value.enabled,
    mode: value.mode,
    proxyId: value.mode === "manual" ? proxyId : null
  };
}

function safeSavedTab(tab: SavedTab) {
  return {
    id: tab.id,
    title: tab.title,
    url: tab.url,
    description: tab.description,
    proxy: tab.proxy,
    pauseUntil: tab.pauseUntil,
    createdAt: tab.createdAt,
    updatedAt: tab.updatedAt
  };
}

export function createSavedTabsTool(
  savedTabs: SavedTabsStore,
  tabs: TabManager,
  tabProfiles: TabProfileManager,
  proxies: ProxiesStore
): ToolDomain {
  return {
    definition: {
      name: "saved_tabs",
      description:
        "Библиотека «Мои вкладки»: чтение, создание, изменение, удаление и открытие сохранённых вкладок. Прокси-настройки можно задать через proxy; privacy-настройки через инструмент не изменяются.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS },
          id: { type: "string" },
          title: { type: "string" },
          url: { type: "string" },
          description: { type: "string" },
          proxy: {
            type: "object",
            additionalProperties: false,
            required: ["enabled", "mode"],
            properties: {
              enabled: { type: "boolean" },
              mode: { type: "string", enum: ["any", "manual"] },
              proxyId: { type: ["string", "null"] }
            }
          }
        }
      }
    },
    async execute(raw, context) {
      const input = inputRecord(raw);
      allowedKeys(input, KEYS);
      const action = actionOf(input, ACTIONS);
      switch (action) {
        case "list":
          return { ok: true, data: savedTabs.list().map(safeSavedTab) };
        case "get": {
          const id = requiredString(input, "id");
          const tab = savedTabs.get(id);
          if (!tab) throw new ToolError("SAVED_TAB_NOT_FOUND", "Сохранённая вкладка не найдена.");
          return { ok: true, data: safeSavedTab(tab) };
        }
        case "create": {
          const title = requiredString(input, "title");
          const url = requiredString(input, "url");
          const description = optionalString(input, "description") ?? "";
          const proxy = proxyInput(input.proxy, proxies);
          const created = await savedTabs.create({
            title,
            url,
            description,
            ...(proxy ? { proxy } : {})
          });
          return { ok: true, data: safeSavedTab(created) };
        }
        case "update": {
          const id = requiredString(input, "id");
          const current = savedTabs.get(id);
          if (!current) throw new ToolError("SAVED_TAB_NOT_FOUND", "Сохранённая вкладка не найдена.");
          const title = optionalString(input, "title");
          const url = optionalString(input, "url");
          const description = optionalString(input, "description");
          const proxy = proxyInput(input.proxy, proxies);
          if (title === undefined && url === undefined && description === undefined && proxy === undefined) {
            return { ok: true, data: safeSavedTab(current) };
          }
          const next: SavedTabInput = {
            title: title ?? current.title,
            url: url ?? current.url,
            description: description ?? current.description,
            ...(proxy ? { proxy } : {})
          };
          const updated = await savedTabs.update(id, next);
          return { ok: true, data: safeSavedTab(updated) };
        }
        case "remove": {
          const id = requiredString(input, "id");
          if (id === context.tabId) {
            throw new ToolError(
              "SELF_TAB",
              "Нельзя удалить сохранённую вкладку, в которой выполняется вызывающий модуль."
            );
          }
          const wasOpen = tabs.hasTab(id);
          const removed = await savedTabs.remove(id);
          if (!removed) throw new ToolError("SAVED_TAB_NOT_FOUND", "Сохранённая вкладка не найдена.");
          if (wasOpen) tabs.closeTab(id);
          await tabProfiles.retireProfile(id, { wasOpen });
          return { ok: true, data: { removedId: id } };
        }
        case "open": {
          const id = requiredString(input, "id");
          if (!(await tabs.openSavedTab(id))) {
            throw new ToolError("SAVED_TAB_NOT_FOUND", "Сохранённая вкладка не найдена.");
          }
          return { ok: true, data: { tabId: id, activeTabId: tabs.getState().activeTabId } };
        }
        default:
          throw new ToolError("INVALID_ACTION", "Неизвестное действие.");
      }
    }
  };
}
