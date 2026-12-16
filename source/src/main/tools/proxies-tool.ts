import type { ProxyCheckResult, ProxyInput, ProxyRecord } from "../../shared/proxy-api.js";
import { checkProxy } from "../proxies/proxy-connect.js";
import {
  normalizeProxyInput,
  parseProxyList
} from "../proxies/proxy-format.js";
import type { ProxiesStore } from "../proxies/proxies-store.js";
import {
  actionOf,
  allowedKeys,
  inputRecord,
  requiredString,
  stringList
} from "./input.js";
import type { ToolDomain } from "./registry.js";
import { ToolError } from "./types.js";

const ACTIONS = ["list", "create", "update", "remove", "check", "import_text"] as const;
const KEYS = ["action", "id", "ids", "input", "text"] as const;

function safeProxy(record: ProxyRecord) {
  return {
    id: record.id,
    type: record.type,
    host: record.host,
    port: record.port,
    username: record.username,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

function parseProxy(value: unknown): ProxyInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ToolError("INVALID_INPUT", "input: ожидается объект прокси.");
  }
  try {
    return normalizeProxyInput(value);
  } catch (error) {
    throw new ToolError(
      "INVALID_PROXY",
      error instanceof Error ? error.message : String(error)
    );
  }
}

export function createProxiesTool(store: ProxiesStore): ToolDomain {
  return {
    definition: {
      name: "proxies",
      description:
        "Управление списком прокси: list возвращает только безопасные поля без паролей; create/update принимают параметры, remove и check работают по id; import_text разбирает многострочный список. Пароли не возвращаются.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS },
          id: { type: "string" },
          ids: { type: "array", items: { type: "string" } },
          text: { type: "string" },
          input: {
            type: "object",
            additionalProperties: false,
            required: ["type", "host", "port"],
            properties: {
              type: { type: "string", enum: ["http", "https", "socks4", "socks5"] },
              host: { type: "string" },
              port: { type: "integer" },
              username: { type: "string" },
              password: { type: "string" }
            }
          }
        }
      }
    },
    async execute(raw) {
      const input = inputRecord(raw);
      allowedKeys(input, KEYS);
      const action = actionOf(input, ACTIONS);
      switch (action) {
        case "list":
          return { ok: true, data: store.listOptions() };
        case "create": {
          const created = await store.create(parseProxy(input.input));
          return { ok: true, data: safeProxy(created) };
        }
        case "update": {
          const id = requiredString(input, "id");
          const current = store.get(id);
          if (!current) throw new ToolError("PROXY_NOT_FOUND", "Прокси не найден.");
          const patch = input.input;
          if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
            throw new ToolError("INVALID_INPUT", "input: ожидается объект прокси.");
          }
          const record = patch as Record<string, unknown>;
          const merged: Record<string, unknown> = {
            type: record.type ?? current.type,
            host: record.host ?? current.host,
            port: record.port ?? current.port,
            username: record.username ?? current.username,
            password: record.password ?? current.password
          };
          const updated = await store.update(id, parseProxy(merged));
          return { ok: true, data: safeProxy(updated) };
        }
        case "remove": {
          const ids = stringList(input, "ids");
          if (!ids?.length) throw new ToolError("INVALID_INPUT", "ids: нужен непустой список.");
          const removed = await store.removeMany(ids);
          return { ok: true, data: { removedIds: removed.map((record) => record.id) } };
        }
        case "check": {
          const ids = stringList(input, "ids");
          if (!ids?.length) throw new ToolError("INVALID_INPUT", "ids: нужен непустой список.");
          const records: ProxyRecord[] = [];
          for (const id of ids) {
            const record = store.get(id);
            if (!record) throw new ToolError("PROXY_NOT_FOUND", `Прокси не найден: ${id}`);
            records.push(record);
          }
          const results: ProxyCheckResult[] = new Array(records.length);
          let index = 0;
          const worker = async (): Promise<void> => {
            while (index < records.length) {
              const currentIndex = index++;
              const record = records[currentIndex];
              const outcome = await checkProxy(record);
              results[currentIndex] = {
                id: record.id,
                ok: outcome.ok,
                message: outcome.message,
                latencyMs: outcome.latencyMs
              };
            }
          };
          await Promise.all(
            Array.from({ length: Math.min(4, records.length) }, () => worker())
          );
          return { ok: true, data: results };
        }
        case "import_text": {
          const text = requiredString(input, "text");
          const parsed = parseProxyList(text);
          const added = await store.importMany(parsed.entries);
          return { ok: true, data: { added, errors: parsed.errors } };
        }
        default:
          throw new ToolError("INVALID_ACTION", "Неизвестное действие.");
      }
    }
  };
}
