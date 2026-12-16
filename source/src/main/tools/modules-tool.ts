import type { IntellectStore } from "../intellects/intellect-store.js";
import { actionOf, allowedKeys, inputRecord } from "./input.js";
import type { ToolDomain } from "./registry.js";

const ACTIONS = ["list"] as const;
const KEYS = ["action"] as const;

export function createModulesTool(store: IntellectStore): ToolDomain {
  return {
    definition: {
      name: "modules",
      description:
        "Список установленных локальных модулей интеллектов. Не возвращает API-ключи и их подсказки; установка/удаление/открытие модулей через инструменты не входят.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS }
        }
      }
    },
    async execute(raw) {
      const input = inputRecord(raw);
      allowedKeys(input, KEYS);
      const action = actionOf(input, ACTIONS);
      if (action !== "list") return { ok: false, error: { code: "INVALID_ACTION", message: "Неизвестное действие." } };
      const modules = await store.list();
      return {
        ok: true,
        data: modules.map((module) => ({
          id: module.id,
          name: module.name,
          description: module.description,
          moduleId: module.moduleId,
          moduleName: module.moduleName,
          moduleVersion: module.moduleVersion,
          provider: module.provider,
          settingsLabel: module.settingsLabel,
          hasKey: module.hasKey
        }))
      };
    }
  };
}
