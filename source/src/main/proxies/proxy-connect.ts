import { connect as netConnect, isIP, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import type { ProxyRecord } from "../../shared/proxy-api.js";

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_HEADER_BYTES = 32768;

export const PROXY_CHECK_TARGET = {
  host: "example.com",
  port: 443
} as const;

export interface ProxyTarget {
  host: string;
  port: number;
}

export interface ProxyCheckOutcome {
  ok: boolean;
  message: string | null;
  latencyMs: number | null;
}

export async function connectViaProxy(
  proxy: ProxyRecord,
  target: ProxyTarget,
  options: { timeoutMs?: number } = {}
): Promise<Socket> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const socket = await openProxySocket(proxy, timeoutMs);
  socket.setTimeout(timeoutMs, () => {
    socket.destroy(new Error("Таймаут ответа прокси."));
  });
  try {
    if (proxy.type === "http" || proxy.type === "https") {
      await connectThroughHttpProxy(socket, proxy, target);
    } else if (proxy.type === "socks4") {
      await connectThroughSocks4(socket, proxy, target);
    } else {
      await connectThroughSocks5(socket, proxy, target);
    }
    socket.setTimeout(0);
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

export async function checkProxy(
  proxy: ProxyRecord,
  options: { timeoutMs?: number; target?: ProxyTarget } = {}
): Promise<ProxyCheckOutcome> {
  const startedAt = Date.now();
  let socket: Socket | null = null;
  try {
    socket = await connectViaProxy(
      proxy,
      options.target ?? PROXY_CHECK_TARGET,
      { timeoutMs: options.timeoutMs }
    );
    return {
      ok: true,
      message: null,
      latencyMs: Date.now() - startedAt
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Ошибка проверки прокси.",
      latencyMs: null
    };
  } finally {
    socket?.destroy();
  }
}

function openProxySocket(
  proxy: ProxyRecord,
  timeoutMs: number
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket =
      proxy.type === "https"
        ? tlsConnect({
            host: proxy.host,
            port: proxy.port,
            servername: isIP(proxy.host) ? undefined : proxy.host,
            ALPNProtocols: ["http/1.1"]
          })
        : netConnect({ host: proxy.host, port: proxy.port });
    const connectedEvent = proxy.type === "https" ? "secureConnect" : "connect";
    const timer = setTimeout(() => {
      socket.destroy(new Error("Таймаут подключения к прокси."));
      reject(new Error("Таймаут подключения к прокси."));
    }, timeoutMs);

    const onConnect = (): void => {
      clearTimeout(timer);
      cleanup();
      resolve(socket);
    };
    const onError = (error: Error): void => {
      clearTimeout(timer);
      cleanup();
      reject(error);
    };
    const cleanup = (): void => {
      socket.off(connectedEvent, onConnect);
      socket.off("error", onError);
    };

    socket.once(connectedEvent, onConnect);
    socket.once("error", onError);
  });
}

async function connectThroughHttpProxy(
  socket: Socket,
  proxy: ProxyRecord,
  target: ProxyTarget
): Promise<void> {
  const authority = formatAuthority(target);
  const headers = [
    `CONNECT ${authority} HTTP/1.1`,
    `Host: ${authority}`,
    "Proxy-Connection: keep-alive"
  ];
  if (proxy.username || proxy.password) {
    headers.push(
      `Proxy-Authorization: Basic ${Buffer.from(
        `${proxy.username}:${proxy.password}`,
        "utf8"
      ).toString("base64")}`
    );
  }
  socket.write(headers.join("\r\n") + "\r\n\r\n");
  const response = await readSocketUntil(
    socket,
    Buffer.from("\r\n\r\n"),
    MAX_HEADER_BYTES
  );
  const firstLine = response.toString("latin1").split("\r\n")[0] ?? "";
  const match = /^HTTP\/\d(?:\.\d)?\s+(\d+)/i.exec(firstLine);
  const status = match ? Number(match[1]) : 0;
  if (status === 200) return;
  if (status === 407) {
    throw new Error("Прокси требует авторизацию или неверные логин/пароль.");
  }
  throw new Error(
    status > 0
      ? `Прокси отклонил подключение (HTTP ${status}).`
      : "Прокси вернул некорректный ответ."
  );
}

async function connectThroughSocks4(
  socket: Socket,
  proxy: ProxyRecord,
  target: ProxyTarget
): Promise<void> {
  const port = Buffer.alloc(2);
  port.writeUInt16BE(target.port);
  const user = Buffer.from(proxy.username, "utf8");
  const targetIp = isIP(target.host) === 4 ? ipv4ToBytes(target.host) : null;
  if (!targetIp && isIP(target.host) === 6) {
    throw new Error("SOCKS4 не поддерживает подключение к IPv6-адресу.");
  }
  const hostName = targetIp
    ? Buffer.alloc(0)
    : Buffer.from(target.host, "utf8");
  const request = Buffer.concat([
    Buffer.from([4, 1]),
    port,
    targetIp ?? Buffer.from([0, 0, 0, 1]),
    user,
    Buffer.from([0]),
    hostName,
    hostName.length > 0 ? Buffer.from([0]) : Buffer.alloc(0)
  ]);
  socket.write(request);
  const response = await readSocketExact(socket, 8);
  if (response[0] !== 0 && response[0] !== 4) {
    throw new Error("SOCKS4: сервер вернул некорректный вердикт.");
  }
  if (response[1] !== 90) {
    throw new Error(`SOCKS4 отклонил подключение (код ${response[1]}).`);
  }
}

async function connectThroughSocks5(
  socket: Socket,
  proxy: ProxyRecord,
  target: ProxyTarget
): Promise<void> {
  const hasCredentials = Boolean(proxy.username || proxy.password);
  socket.write(
    hasCredentials
      ? Buffer.from([5, 2, 0, 2])
      : Buffer.from([5, 1, 0])
  );
  const methodReply = await readSocketExact(socket, 2);
  if (methodReply[0] !== 5) {
    throw new Error("SOCKS5: прокси вернул некорректный ответ.");
  }
  if (methodReply[1] === 2) {
    const username = Buffer.from(proxy.username, "utf8");
    const password = Buffer.from(proxy.password, "utf8");
    if (username.length > 255 || password.length > 255) {
      throw new Error("SOCKS5: слишком длинные логин или пароль.");
    }
    socket.write(
      Buffer.concat([
        Buffer.from([1, username.length]),
        username,
        Buffer.from([password.length]),
        password
      ])
    );
    const authReply = await readSocketExact(socket, 2);
    if (authReply[1] !== 0) {
      throw new Error("SOCKS5: неверный логин или пароль.");
    }
  } else if (methodReply[1] !== 0) {
    throw new Error("SOCKS5: прокси не принял способ авторизации.");
  }

  const address = encodeSocksAddress(target.host);
  const port = Buffer.alloc(2);
  port.writeUInt16BE(target.port);
  socket.write(
    Buffer.concat([
      Buffer.from([5, 1, 0]),
      address,
      port
    ])
  );
  const reply = await readSocketExact(socket, 4);
  if (reply[0] !== 5) {
    throw new Error("SOCKS5: прокси вернул некорректный ответ.");
  }
  if (reply[1] !== 0) {
    throw new Error(`SOCKS5 отклонил подключение (код ${reply[1]}).`);
  }
  const addressLengths: Record<number, number> = { 1: 4, 3: -1, 4: 16 };
  const length = addressLengths[reply[3]];
  if (length === undefined) {
    throw new Error("SOCKS5: неизвестный тип адреса в ответе.");
  }
  if (length === -1) {
    const domainLength = await readSocketExact(socket, 1);
    await readSocketExact(socket, domainLength[0] + 2);
  } else {
    await readSocketExact(socket, length + 2);
  }
}

function encodeSocksAddress(host: string): Buffer {
  const version = isIP(host);
  if (version === 4) {
    return Buffer.concat([Buffer.from([1]), ipv4ToBytes(host)]);
  }
  if (version === 6) {
    return Buffer.concat([Buffer.from([4]), ipv6ToBytes(host)]);
  }
  const domain = Buffer.from(host, "utf8");
  if (domain.length === 0 || domain.length > 255) {
    throw new Error("Некорректный адрес назначения для SOCKS5.");
  }
  return Buffer.concat([Buffer.from([3, domain.length]), domain]);
}

function ipv4ToBytes(host: string): Buffer {
  const parts = host.split(".").map((part) => Number(part));
  if (
    parts.length !== 4 ||
    parts.some(
      (part) => !Number.isInteger(part) || part < 0 || part > 255
    )
  ) {
    throw new Error("Некорректный IPv4-адрес.");
  }
  return Buffer.from(parts);
}

function ipv6ToBytes(host: string): Buffer {
  const [headPart, tailPart] = host.split("::");
  const head = headPart ? headPart.split(":") : [];
  const tail = tailPart ? tailPart.split(":") : [];
  const missing = 8 - (head.length + tail.length);
  if (missing < 0 || (host.match(/::/g)?.length ?? 0) > 1) {
    throw new Error("Некорректный IPv6-адрес.");
  }
  const groups = [
    ...head,
    ...Array.from({ length: tailPart === undefined ? 0 : missing }, () => "0"),
    ...tail
  ];
  if (groups.length !== 8) {
    throw new Error("Некорректный IPv6-адрес.");
  }
  const bytes: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) {
      throw new Error("Некорректный IPv6-адрес.");
    }
    const value = Number.parseInt(group, 16);
    bytes.push(value >> 8, value & 0xff);
  }
  return Buffer.from(bytes);
}

function formatAuthority(target: ProxyTarget): string {
  return `${isIP(target.host) === 6 ? `[${target.host}]` : target.host}:${target.port}`;
}

export function readSocketExact(socket: Socket, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const cleanup = (): void => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const onClose = (): void => {
      cleanup();
      reject(new Error("Прокси закрыл соединение."));
    };
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < length) return;
      cleanup();
      socket.pause();
      const data = buffer.subarray(0, length);
      const rest = buffer.subarray(length);
      if (rest.length > 0) socket.unshift(rest);
      resolve(data);
    };
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
    socket.resume();
  });
}

function readSocketUntil(
  socket: Socket,
  delimiter: Buffer,
  maxBytes: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const cleanup = (): void => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const onClose = (): void => {
      cleanup();
      reject(new Error("Прокси закрыл соединение."));
    };
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > maxBytes) {
        cleanup();
        socket.pause();
        reject(new Error("Слишком большой ответ прокси."));
        return;
      }
      const index = buffer.indexOf(delimiter);
      if (index < 0) return;
      const end = index + delimiter.length;
      const data = buffer.subarray(0, end);
      const rest = buffer.subarray(end);
      cleanup();
      socket.pause();
      if (rest.length > 0) socket.unshift(rest);
      resolve(data);
    };
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
    socket.resume();
  });
}
