export type ModuleAuth =
  | { type: "bearer" }
  | { type: "x-api-key" }
  | { type: "header"; name: string; prefix: string };

export interface ModuleManifest {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  description: string;
  provider: string;
  entry: string;
  icon: string;
  apiBaseUrl: string;
  allowedHosts: string[];
  auth: ModuleAuth;
  settingsLabel: string;
  capabilities: string[];
}

const MODULE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,63}$/i;
const HOST_PATTERN = /^(?=.{1,253}$)([a-z0-9-]+\.)*[a-z0-9-]+$/i;
const HEADER_PATTERN = /^[A-Za-z0-9-]+$/;
const LOCAL_HTTP_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function validateModuleManifest(value: unknown): ModuleManifest {
  if (!isRecord(value)) {
    throw new Error("В module.json ожидается JSON-объект.");
  }
  if (value.schemaVersion !== 1) {
    throw new Error("Поддерживается только schemaVersion = 1.");
  }

  const id = requireString(value.id, "id", 1, 64);
  if (!MODULE_ID_PATTERN.test(id)) {
    throw new Error(
      "Поле id допускает латиницу, цифры, точку, дефис и подчёркивание."
    );
  }
  const name = requireString(value.name, "name", 1, 100);
  const version = requireString(value.version, "version", 1, 40);
  const description = optionalString(value.description, "description", 1000);
  const provider = optionalString(value.provider, "provider", 100) || name;
  const entry = normalizeEntryPath(requireString(value.entry, "entry", 1, 240));
  const icon = normalizeIconPath(value.icon);
  const apiBaseUrl = normalizeApiBaseUrl(
    requireString(value.apiBaseUrl, "apiBaseUrl", 1, 500)
  );
  const baseHost = new URL(apiBaseUrl).hostname.toLowerCase();
  const allowedHosts = normalizeAllowedHosts(value.allowedHosts, baseHost);
  const auth = normalizeAuth(value.auth);
  const settingsLabel = normalizeSettingsLabel(value.settings, name);
  const capabilities = normalizeCapabilities(value.capabilities);

  return {
    schemaVersion: 1,
    id,
    name,
    version,
    description,
    provider,
    entry,
    icon,
    apiBaseUrl,
    allowedHosts,
    auth,
    settingsLabel,
    capabilities
  };
}

export function assertSafeModulePath(value: string): string {
  if (!value || value.includes("\0")) {
    throw new Error("Некорректный путь внутри архива.");
  }
  const normalized = value.replace(/\\/g, "/");
  if (
    normalized.startsWith("/") ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.split("/").some((part) => part === ".." || part === ".")
  ) {
    throw new Error(`Небезопасный путь в архиве: ${value}`);
  }
  return normalized;
}

function normalizeEntryPath(value: string): string {
  const normalized = assertSafeModulePath(value);
  if (!normalized.toLowerCase().endsWith(".html")) {
    throw new Error("Поле entry должно указывать на HTML-файл.");
  }
  return normalized;
}

function normalizeIconPath(value: unknown): string {
  if (value === undefined) return "";
  const normalized = assertSafeModulePath(requireString(value, "icon", 1, 240));
  if (!normalized.toLowerCase().endsWith(".svg")) {
    throw new Error("Иконка модуля должна быть в формате SVG.");
  }
  return normalized;
}

function normalizeApiBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("apiBaseUrl должен быть абсолютным URL.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("apiBaseUrl не должен содержать логин, пароль, query или hash.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("apiBaseUrl должен использовать HTTPS.");
  }
  if (
    url.protocol === "http:" &&
    !LOCAL_HTTP_HOSTS.has(url.hostname.toLowerCase())
  ) {
    throw new Error("HTTP разрешён только для локального тестового сервера.");
  }
  return url.href;
}

function normalizeAllowedHosts(value: unknown, baseHost: string): string[] {
  const hosts = Array.isArray(value) ? value : [];
  if (value !== undefined && !Array.isArray(value)) {
    throw new Error("allowedHosts должен быть массивом строк.");
  }
  const normalized = new Set<string>([baseHost]);
  for (const item of hosts) {
    if (typeof item !== "string" || !HOST_PATTERN.test(item)) {
      throw new Error("allowedHosts содержит некорректное имя хоста.");
    }
    normalized.add(item.toLowerCase());
  }
  return [...normalized];
}

function normalizeAuth(value: unknown): ModuleAuth {
  if (value === undefined) return { type: "bearer" };
  if (!isRecord(value) || typeof value.type !== "string") {
    throw new Error("Поле auth должно быть объектом с полем type.");
  }
  switch (value.type) {
    case "bearer":
      return { type: "bearer" };
    case "x-api-key":
      return { type: "x-api-key" };
    case "header": {
      if (
        typeof value.name !== "string" ||
        !HEADER_PATTERN.test(value.name)
      ) {
        throw new Error("auth.name должен быть корректным именем HTTP-заголовка.");
      }
      const prefix =
        typeof value.prefix === "string" ? value.prefix : "";
      if (prefix.length > 32) {
        throw new Error("auth.prefix не должен превышать 32 символа.");
      }
      return { type: "header", name: value.name, prefix };
    }
    default:
      throw new Error(
        "auth.type должен быть bearer, x-api-key или header."
      );
  }
}

function normalizeSettingsLabel(value: unknown, moduleName: string): string {
  if (value === undefined) return `Настройки ${moduleName}`;
  if (!isRecord(value)) {
    throw new Error("Поле settings должно быть объектом.");
  }
  if (value.label === undefined) return `Настройки ${moduleName}`;
  return requireString(value.label, "settings.label", 1, 100);
}

function normalizeCapabilities(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new Error("capabilities должен быть массивом строк.");
  }
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 32);
}

function requireString(
  value: unknown,
  field: string,
  min: number,
  max: number
): string {
  if (typeof value !== "string") {
    throw new Error(`Поле ${field} должно быть строкой.`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new Error(`Поле ${field} имеет недопустимую длину.`);
  }
  return trimmed;
}

function optionalString(
  value: unknown,
  field: string,
  max: number
): string {
  if (value === undefined) return "";
  if (typeof value !== "string") {
    throw new Error(`Поле ${field} должно быть строкой.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new Error(`Поле ${field} слишком длинное.`);
  }
  return trimmed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
