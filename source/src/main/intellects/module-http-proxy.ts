import type {
  ModuleHttpResponse,
  ModuleRequest
} from "../../shared/module-host-api.js";
import type { ModuleManifest } from "./module-manifest.js";

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const RESERVED_HEADERS = new Set([
  "authorization",
  "x-api-key",
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
  "upgrade",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "keep-alive",
  "cookie",
  "origin",
  "referer"
]);
const LOCAL_HTTP_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_FILE_BYTES = 100 * 1024 * 1024;

export class ModuleHttpProxy {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async request(
    manifest: ModuleManifest,
    key: string,
    request: ModuleRequest,
    signal?: AbortSignal
  ): Promise<ModuleHttpResponse> {
    const prepared = await prepareRequest(manifest, key, request);
    let response: Response;
    try {
      response = await this.fetchImpl(prepared.url, {
        method: prepared.method,
        headers: prepared.headers,
        body: prepared.body,
        signal,
        redirect: "manual"
      });
    } catch (error) {
      throw networkError(error);
    }
    const bodyText = await response.text();
    return {
      status: response.status,
      ok: response.ok,
      statusText: response.statusText,
      bodyText
    };
  }

  async stream(
    manifest: ModuleManifest,
    key: string,
    request: ModuleRequest,
    signal: AbortSignal,
    onChunk: (chunk: string) => void
  ): Promise<ModuleHttpResponse> {
    if (request.form) {
      throw new Error("Файловая форма недоступна для потокового запроса.");
    }
    const prepared = await prepareRequest(manifest, key, request);
    let response: Response;
    try {
      response = await this.fetchImpl(prepared.url, {
        method: prepared.method,
        headers: prepared.headers,
        body: prepared.body,
        signal,
        redirect: "manual"
      });
    } catch (error) {
      if (signal.aborted) return abortedResponse(0);
      throw networkError(error);
    }

    if (!response.ok || !response.body) {
      const bodyText = await response.text().catch(() => "");
      return {
        status: response.status,
        ok: response.ok,
        statusText: response.statusText,
        bodyText
      };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        if (chunk) onChunk(chunk);
      }
      const rest = decoder.decode();
      if (rest) onChunk(rest);
      return {
        status: response.status,
        ok: true,
        statusText: response.statusText,
        bodyText: ""
      };
    } catch (error) {
      if (signal.aborted) return abortedResponse(response.status);
      throw networkError(error);
    }
  }
}

export function buildAuthHeaders(
  manifest: ModuleManifest,
  key: string
): Record<string, string> {
  switch (manifest.auth.type) {
    case "bearer":
      return { Authorization: `Bearer ${key}` };
    case "x-api-key":
      return { "x-api-key": key };
    case "header":
      return { [manifest.auth.name]: `${manifest.auth.prefix}${key}` };
  }
}

interface PreparedRequest {
  url: string;
  method: string;
  headers: Headers;
  body?: BodyInit;
}

async function prepareRequest(
  manifest: ModuleManifest,
  key: string,
  request: ModuleRequest
): Promise<PreparedRequest> {
  if (!key) throw new Error("Ключ API не задан.");
  const url = resolveRequestUrl(manifest, request);
  const method = normalizeMethod(request.method);
  const headers = new Headers();

  if (request.headers !== undefined) {
    if (
      typeof request.headers !== "object" ||
      request.headers === null ||
      Array.isArray(request.headers)
    ) {
      throw new Error("headers должен быть объектом строк.");
    }
    for (const [name, value] of Object.entries(request.headers)) {
      if (!/^[A-Za-z0-9-]+$/.test(name)) {
        throw new Error(`Некорректное имя заголовка: ${name}`);
      }
      if (typeof value !== "string" || /[\r\n]/.test(value)) {
        throw new Error(`Некорректное значение заголовка: ${name}`);
      }
      if (RESERVED_HEADERS.has(name.toLowerCase())) continue;
      headers.set(name, value);
    }
  }
  for (const [name, value] of Object.entries(buildAuthHeaders(manifest, key))) {
    headers.set(name, value);
  }

  let body: BodyInit | undefined;
  if (request.form) {
    if (request.body !== undefined) {
      throw new Error("Нельзя одновременно передать body и form.");
    }
    headers.delete("Content-Type");
    body = await createFormData(request.form);
  } else if (request.body !== undefined) {
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    body = JSON.stringify(request.body);
  }

  return { url, method, headers, body };
}

function resolveRequestUrl(
  manifest: ModuleManifest,
  request: ModuleRequest
): string {
  if (!request.path && !request.url) {
    throw new Error("В запросе модуля не указан path или url.");
  }
  if (request.path && request.url) {
    throw new Error("В запросе модуля нельзя указывать path и url одновременно.");
  }
  const url = request.url
    ? new URL(request.url)
    : new URL(request.path ?? "/", manifest.apiBaseUrl);
  if (url.username || url.password) {
    throw new Error("URL запроса не должен содержать логин или пароль.");
  }
  if (url.protocol !== "https:" && !(
    url.protocol === "http:" && LOCAL_HTTP_HOSTS.has(url.hostname.toLowerCase())
  )) {
    throw new Error("Модуль может обращаться только к HTTPS-хостам.");
  }
  if (!manifest.allowedHosts.includes(url.hostname.toLowerCase())) {
    throw new Error(`Хост не разрешён для модуля: ${url.hostname}`);
  }
  return url.href;
}

function normalizeMethod(value: string | undefined): string {
  const method = (value ?? "GET").toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    throw new Error(`Метод ${method} не разрешён.`);
  }
  return method;
}

async function createFormData(
  form: NonNullable<ModuleRequest["form"]>
): Promise<FormData> {
  const formData = new FormData();
  for (const field of form.fields ?? []) {
    if (typeof field.name !== "string" || !field.name) {
      throw new Error("Некорректное имя поля формы.");
    }
    if (typeof field.value !== "string") {
      throw new Error("Значение поля формы должно быть строкой.");
    }
    formData.append(field.name, field.value);
  }
  if (form.file) {
    if (!/^[A-Za-z0-9_-]+$/.test(form.file.field)) {
      throw new Error("Некорректное имя файлового поля.");
    }
    if (
      !form.file.filename ||
      /[\r\n/\\]/.test(form.file.filename) ||
      form.file.filename.length > 512
    ) {
      throw new Error("Некорректное имя загружаемого файла.");
    }
    if (
      typeof form.file.dataBase64 !== "string" ||
      form.file.dataBase64.length === 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(form.file.dataBase64)
    ) {
      throw new Error("Некорректные данные загружаемого файла.");
    }
    const buffer = Buffer.from(form.file.dataBase64, "base64");
    if (buffer.length > MAX_FILE_BYTES) {
      throw new Error("Файл слишком большой для загрузки.");
    }
    const blob = new Blob([buffer], {
      type: typeof form.file.contentType === "string"
        ? form.file.contentType
        : "application/octet-stream"
    });
    formData.append(form.file.field, blob, form.file.filename);
  }
  return formData;
}

function abortedResponse(status: number): ModuleHttpResponse {
  return {
    status,
    ok: false,
    statusText: "Запрос отменён",
    bodyText: "",
    aborted: true
  };
}

function networkError(error: unknown): Error {
  if (error instanceof Error) return error;
  return new Error("Ошибка сети при обращении к API модуля.");
}
