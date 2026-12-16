import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import {
  PROXY_TYPES,
  type ProxyImportError,
  type ProxyInput,
  type ProxyRecord,
  type ProxyType
} from "../../shared/proxy-api.js";

export interface ParsedProxyList {
  entries: ProxyInput[];
  errors: ProxyImportError[];
}

export interface NormalizedProxyInput {
  type: ProxyType;
  host: string;
  port: number;
  username: string;
  password: string;
}

export function isProxyType(value: unknown): value is ProxyType {
  return (
    typeof value === "string" &&
    (PROXY_TYPES as readonly string[]).includes(value.toLowerCase())
  );
}

export function normalizeProxyInput(value: unknown): NormalizedProxyInput {
  if (!value || typeof value !== "object") {
    throw new TypeError("Некорректные данные прокси.");
  }
  const raw = value as Record<string, unknown>;
  const type = typeof raw.type === "string" ? raw.type.toLowerCase() : "";
  if (!isProxyType(type)) {
    throw new TypeError("Неизвестный тип прокси.");
  }
  const host = normalizeProxyHost(raw.host);
  const port = normalizeProxyPort(raw.port);
  const username = typeof raw.username === "string" ? raw.username : "";
  const password = typeof raw.password === "string" ? raw.password : "";
  return { type, host, port, username, password };
}

export function proxyOptionFromRecord(record: ProxyRecord): {
  id: string;
  type: ProxyType;
  host: string;
  port: number;
  username: string;
} {
  return {
    id: record.id,
    type: record.type,
    host: record.host,
    port: record.port,
    username: record.username
  };
}

export function parseProxyList(text: string): ParsedProxyList {
  const entries: ProxyInput[] = [];
  const errors: ProxyImportError[] = [];
  const lines = text.split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    const lineNumber = lineIndex + 1;
    for (const segment of line.split(/[;,\t]/)) {
      const token = segment.trim();
      if (!token || token.startsWith("#")) continue;
      try {
        entries.push(parseProxyToken(token));
      } catch (error) {
        errors.push({
          line: lineNumber,
          message: error instanceof Error ? error.message : "Некорректный формат прокси."
        });
      }
    }
  }
  return { entries, errors };
}

export function formatProxyLine(record: ProxyRecord): string {
  const host = formatHostForUri(record.host);
  const credentials =
    record.username || record.password
      ? `${encodeURIComponent(record.username)}:${encodeURIComponent(record.password)}@`
      : "";
  return `${record.type}://${credentials}${host}:${record.port}`;
}

export function formatHostForUri(host: string): string {
  return isIP(host) === 6 ? `[${host}]` : host;
}

function parseProxyToken(token: string): ProxyInput {
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(token);
  if (schemeMatch) {
    return parseUri(token);
  }

  const atIndex = token.lastIndexOf("@");
  if (atIndex > 0) {
    const credentials = token.slice(0, atIndex);
    const hostPort = parseHostPort(token.slice(atIndex + 1));
    const separator = credentials.indexOf(":");
    const username =
      separator < 0 ? credentials : credentials.slice(0, separator);
    const password =
      separator < 0 ? "" : credentials.slice(separator + 1);
    return normalizeProxyInput({
      type: "http",
      host: hostPort.host,
      port: hostPort.port,
      username: tryDecode(username),
      password: tryDecode(password)
    });
  }

  if (token.startsWith("[")) {
    const closing = token.indexOf("]");
    if (closing < 0) throw new TypeError("Не закрыта квадратная скобка IPv6.");
    const host = token.slice(1, closing);
    const rest = token.slice(closing + 1);
    if (!rest.startsWith(":")) throw new TypeError("Не указан порт прокси.");
    const fields = rest.slice(1).split(":");
    return normalizeProxyInput({
      type: "http",
      host,
      port: fields[0],
      username: fields[1] ?? "",
      password: fields[2] ?? ""
    });
  }

  const fields = token.split(":");
  if (fields.length < 2) {
    throw new TypeError("Ожидается формат host:port.");
  }
  if (fields.length !== 2 && fields.length !== 3 && fields.length !== 4) {
    throw new TypeError(
      "Ожидается host:port, host:port:user или host:port:user:pass."
    );
  }
  return normalizeProxyInput({
    type: "http",
    host: fields[0],
    port: fields[1],
    username: fields[2] ?? "",
    password: fields[3] ?? ""
  });
}

function parseUri(token: string): ProxyInput {
  let url: URL;
  try {
    url = new URL(token);
  } catch {
    throw new TypeError("Некорректный URI прокси.");
  }
  const protocol = url.protocol.slice(0, -1).toLowerCase();
  if (!isProxyType(protocol)) {
    throw new TypeError("Поддерживаются только HTTP, HTTPS, SOCKS4 и SOCKS5.");
  }
  if ((url.pathname !== "" && url.pathname !== "/") || url.search || url.hash) {
    throw new TypeError("URI прокси не должен содержать путь, query или hash.");
  }
  if (!url.hostname) throw new TypeError("Не указан хост прокси.");
  if (!url.port) throw new TypeError("Не указан порт прокси.");
  return normalizeProxyInput({
    type: protocol,
    host: url.hostname,
    port: url.port,
    username: tryDecode(url.username),
    password: tryDecode(url.password)
  });
}

function parseHostPort(value: string): { host: string; port: string } {
  if (value.startsWith("[")) {
    const closing = value.indexOf("]");
    if (closing < 0) throw new TypeError("Не закрыта квадратная скобка IPv6.");
    const tail = value.slice(closing + 1);
    if (!tail.startsWith(":")) throw new TypeError("Не указан порт прокси.");
    return { host: value.slice(1, closing), port: tail.slice(1) };
  }
  const separator = value.lastIndexOf(":");
  if (separator < 0) throw new TypeError("Не указан порт прокси.");
  return {
    host: value.slice(0, separator),
    port: value.slice(separator + 1)
  };
}

function normalizeProxyHost(value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError("Укажите хост прокси.");
  }
  let host = value.trim();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  if (!host) throw new TypeError("Укажите хост прокси.");
  if (isIP(host)) return host;
  if (host.toLowerCase() === "localhost") return "localhost";
  const ascii = domainToASCII(host.replace(/\.$/, ""));
  if (!ascii) throw new TypeError("Некорректный хост прокси.");
  const labels = ascii.split(".");
  if (
    labels.some(
      (label) =>
        !/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label)
    )
  ) {
    throw new TypeError("Некорректный хост прокси.");
  }
  return ascii.toLowerCase();
}

function normalizeProxyPort(value: unknown): number {
  const port =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError("Порт прокси должен быть от 1 до 65535.");
  }
  return port;
}

function tryDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new TypeError("Некорректное URL-кодирование логина или пароля.");
  }
}
