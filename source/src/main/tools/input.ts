import { ToolError } from "./types.js";

export function inputRecord(value: unknown, label = "Аргументы"): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ToolError("INVALID_INPUT", `${label}: ожидается JSON-объект.`);
  }
  return value as Record<string, unknown>;
}

export function allowedKeys(
  value: Record<string, unknown>,
  keys: readonly string[]
): void {
  const allowed = new Set(keys);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new ToolError("INVALID_INPUT", `Неизвестное поле: ${key}.`);
    }
  }
}

export function actionOf(
  value: Record<string, unknown>,
  actions: readonly string[]
): string {
  const action = value.action;
  if (typeof action !== "string" || !actions.includes(action)) {
    throw new ToolError(
      "INVALID_ACTION",
      `Неизвестное действие. Допустимо: ${actions.join(", ")}.`
    );
  }
  return action;
}

export function requiredString(
  value: Record<string, unknown>,
  key: string
): string {
  const raw = value[key];
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new ToolError("INVALID_INPUT", `${key}: ожидается непустая строка.`);
  }
  return raw.trim();
}

export function optionalString(
  value: Record<string, unknown>,
  key: string
): string | undefined {
  const raw = value[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    throw new ToolError("INVALID_INPUT", `${key}: ожидается строка.`);
  }
  return raw;
}

export function optionalBoolean(
  value: Record<string, unknown>,
  key: string
): boolean | undefined {
  const raw = value[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "boolean") {
    throw new ToolError("INVALID_INPUT", `${key}: ожидается логическое значение.`);
  }
  return raw;
}

export function requiredNumber(
  value: Record<string, unknown>,
  key: string
): number {
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new ToolError("INVALID_INPUT", `${key}: ожидается число.`);
  }
  return raw;
}

export function stringList(
  value: Record<string, unknown>,
  key: string
): string[] | undefined {
  const raw = value[key];
  if (raw === undefined) return undefined;
  if (
    !Array.isArray(raw) ||
    raw.some((item) => typeof item !== "string" || item.trim().length === 0)
  ) {
    throw new ToolError("INVALID_INPUT", `${key}: ожидается список строк.`);
  }
  return [...new Set(raw.map((item) => item.trim()))];
}
