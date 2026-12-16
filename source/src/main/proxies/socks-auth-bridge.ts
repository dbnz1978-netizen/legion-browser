import {
  createServer,
  type Server,
  type Socket
} from "node:net";
import type { ProxyRecord } from "../../shared/proxy-api.js";
import type { ProxiesStore } from "./proxies-store.js";
import {
  connectViaProxy,
  readSocketExact
} from "./proxy-connect.js";
import { formatHostForUri } from "./proxy-format.js";

const HANDSHAKE_TIMEOUT_MS = 12000;

export function needsAuthBridge(record: ProxyRecord): boolean {
  return (
    (record.type === "socks4" || record.type === "socks5") &&
    Boolean(record.username || record.password)
  );
}

export function nativeProxyRule(record: ProxyRecord): string {
  return `${record.type}://${formatHostForUri(record.host)}:${record.port}`;
}

export class SocksAuthBridge {
  private server: Server | null = null;
  private portNumber = 0;
  private readonly clients = new Set<Socket>();
  private record: ProxyRecord;
  private startPromise: Promise<number> | null = null;

  constructor(record: ProxyRecord) {
    this.record = { ...record };
  }

  get port(): number {
    return this.portNumber;
  }

  get url(): string {
    return `socks5://127.0.0.1:${this.portNumber}`;
  }

  update(record: ProxyRecord): void {
    this.record = { ...record };
  }

  async start(): Promise<number> {
    if (this.startPromise) return this.startPromise;
    this.startPromise = new Promise<number>((resolve, reject) => {
      const server = createServer((client) => {
        this.clients.add(client);
        client.once("close", () => this.clients.delete(client));
        void this.handleClient(client);
      });
      this.server = server;
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") {
          reject(new Error("Не удалось определить порт прокси-мостика."));
          return;
        }
        this.portNumber = address.port;
        resolve(address.port);
      });
    });
    try {
      await this.startPromise;
      return this.portNumber;
    } catch (error) {
      this.server?.close();
      this.server = null;
      this.startPromise = null;
      throw error;
    }
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.startPromise = null;
    this.portNumber = 0;
    for (const client of this.clients) client.destroy();
    this.clients.clear();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private async handleClient(client: Socket): Promise<void> {
    client.setTimeout(HANDSHAKE_TIMEOUT_MS, () =>
      client.destroy(new Error("Таймаут SOCKS5-мостика."))
    );
    let upstream: Socket | null = null;
    try {
      const greeting = await readSocketExact(client, 2);
      if (greeting[0] !== 5) throw new Error("Ожидается SOCKS5.");
      const methods = await readSocketExact(client, greeting[1]);
      if (!methods.includes(0)) {
        client.write(Buffer.from([5, 0xff]));
        return;
      }
      client.write(Buffer.from([5, 0]));

      const request = await readSocketExact(client, 4);
      if (request[0] !== 5 || request[1] !== 1) {
        client.write(Buffer.from([5, 7, 0, 1, 0, 0, 0, 0, 0, 0]));
        return;
      }
      const target = await readClientTarget(request[3], client);
      upstream = await connectViaProxy(
        this.record,
        target,
        { timeoutMs: HANDSHAKE_TIMEOUT_MS }
      );
      client.setTimeout(0);
      client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
      client.pipe(upstream);
      upstream.pipe(client);
      client.once("close", () => upstream?.destroy());
      upstream.once("close", () => client.destroy());
      client.on("error", () => upstream?.destroy());
      upstream.on("error", () => client.destroy());
    } catch {
      if (!client.destroyed) {
        try {
          client.end(Buffer.from([5, 1, 0, 1, 0, 0, 0, 0, 0, 0]));
        } catch {
          // The local client may already be closed.
        }
      }
      upstream?.destroy();
      client.destroy();
    }
  }
}

async function readClientTarget(
  addressType: number,
  client: Socket
): Promise<{ host: string; port: number }> {
  let host: string;
  if (addressType === 1) {
    const address = await readSocketExact(client, 4);
    host = Array.from(address).join(".");
  } else if (addressType === 4) {
    const address = await readSocketExact(client, 16);
    host = formatIPv6(address);
  } else if (addressType === 3) {
    const length = await readSocketExact(client, 1);
    host = (await readSocketExact(client, length[0])).toString("utf8");
  } else {
    throw new Error("Неизвестный тип адреса SOCKS5.");
  }
  const portBytes = await readSocketExact(client, 2);
  return { host, port: portBytes.readUInt16BE(0) };
}

function formatIPv6(bytes: Buffer): string {
  const groups: string[] = [];
  for (let index = 0; index < 16; index += 2) {
    groups.push(bytes.readUInt16BE(index).toString(16));
  }
  return groups.join(":");
}

interface BridgeEntry {
  bridge: SocksAuthBridge;
  startPromise: Promise<number> | null;
}

export class ProxyBridgeManager {
  private readonly bridges = new Map<string, BridgeEntry>();
  private readonly unsubscribe: () => void;

  constructor(private readonly proxies: ProxiesStore) {
    this.unsubscribe = proxies.onChanged(() => this.sync());
  }

  async getRulesFor(record: ProxyRecord): Promise<string> {
    if (!needsAuthBridge(record)) return nativeProxyRule(record);
    let entry = this.bridges.get(record.id);
    if (!entry) {
      const bridge = new SocksAuthBridge(record);
      entry = { bridge, startPromise: null };
      this.bridges.set(record.id, entry);
      entry.startPromise = bridge.start();
    } else {
      entry.bridge.update(record);
    }
    try {
      if (entry.startPromise) {
        await entry.startPromise;
        entry.startPromise = null;
      }
    } catch (error) {
      this.bridges.delete(record.id);
      await entry.bridge.close();
      throw error;
    }
    return entry.bridge.url;
  }

  async dispose(): Promise<void> {
    this.unsubscribe();
    const entries = Array.from(this.bridges.values());
    this.bridges.clear();
    await Promise.all(entries.map((entry) => entry.bridge.close()));
  }

  private sync(): void {
    const records = new Map(
      this.proxies.list().map((record) => [record.id, record])
    );
    for (const [id, entry] of this.bridges) {
      const record = records.get(id);
      if (!record || !needsAuthBridge(record)) {
        this.bridges.delete(id);
        void entry.bridge.close();
      } else {
        entry.bridge.update(record);
      }
    }
  }
}
