export const PROXY_TYPES = ["http", "https", "socks4", "socks5"] as const;

export type ProxyType = (typeof PROXY_TYPES)[number];

export const PROXY_TYPE_LABELS: Record<ProxyType, string> = {
  http: "HTTP",
  https: "HTTPS",
  socks4: "SOCKS4",
  socks5: "SOCKS5"
};

export type ProxyConnectionStatus = "connecting" | "connected" | "error";
export type TabProxyMode = "any" | "manual";

export interface ProxyRecord {
  id: string;
  type: ProxyType;
  host: string;
  port: number;
  username: string;
  password: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProxyInput {
  type: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export interface ProxyOption {
  id: string;
  type: ProxyType;
  host: string;
  port: number;
  username: string;
}

export interface TabProxySettings {
  enabled: boolean;
  mode: TabProxyMode;
  proxyId: string | null;
  workingProxyId: string | null;
}

export interface TabProxyInput {
  enabled: boolean;
  mode: TabProxyMode;
  proxyId: string | null;
}

export interface ProxyImportError {
  line: number;
  message: string;
}

export interface ProxyImportResult {
  added: number;
  errors: ProxyImportError[];
}

export interface ProxyImportFileResult extends ProxyImportResult {
  canceled: boolean;
}

export interface ProxyExportResult {
  canceled: boolean;
  count: number;
}

export interface ProxyCheckResult {
  id: string;
  ok: boolean;
  message: string | null;
  latencyMs: number | null;
}

export interface ProxiesApi {
  list(): Promise<ProxyRecord[]>;
  create(input: ProxyInput): Promise<ProxyRecord>;
  update(id: string, input: ProxyInput): Promise<ProxyRecord>;
  removeMany(ids: string[]): Promise<void>;
  importText(text: string): Promise<ProxyImportResult>;
  importFile(): Promise<ProxyImportFileResult>;
  exportSelected(ids: string[]): Promise<ProxyExportResult>;
  check(ids: string[]): Promise<ProxyCheckResult[]>;
}

export function emptyTabProxySettings(): TabProxySettings {
  return {
    enabled: false,
    mode: "any",
    proxyId: null,
    workingProxyId: null
  };
}
