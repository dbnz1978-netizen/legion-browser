import { isSearchEngineId } from "../../shared/search-engines.js";
import type { SettingsStore } from "../settings/settings-store.js";
import {
  actionOf,
  allowedKeys,
  inputRecord,
  requiredString
} from "./input.js";
import type { ToolDomain } from "./registry.js";
import { ToolError } from "./types.js";

const ACTIONS = ["get", "set_search_engine"] as const;
const KEYS = ["action", "searchEngine"] as const;

export function createSettingsTool(settings: SettingsStore): ToolDomain {
  return {
    definition: {
      name: "settings",
      description: "Настройки приложения: получить настройки и сменить поисковую систему.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS },
          searchEngine: { type: "string", description: "Идентификатор поисковой системы." }
        }
      }
    },
    async execute(raw) {
      const input = inputRecord(raw);
      allowedKeys(input, KEYS);
      const action = actionOf(input, ACTIONS);
      if (action === "get") return { ok: true, data: settings.getSettings() };
      const searchEngine = requiredString(input, "searchEngine");
      if (!isSearchEngineId(searchEngine)) {
        throw new ToolError("INVALID_SETTING", `Неизвестная поисковая система: ${searchEngine}`);
      }
      return {
        ok: true,
        data: await settings.updateSettings({ searchEngine })
      };
    }
  };
}
