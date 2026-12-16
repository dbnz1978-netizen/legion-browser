export const MODULE_BRIDGE_VERSION = 2;

export interface ModuleInstanceInfo {
  id: string;
  name: string;
  description: string;
  hasKey: boolean;
  keyHint: string;
}

export interface ModuleInfo {
  id: string;
  name: string;
  version: string;
  provider: string;
  settingsLabel: string;
  apiBaseUrl: string;
  allowedHosts: string[];
}

export interface ModuleContext {
  bridgeVersion: number;
  instance: ModuleInstanceInfo;
  module: ModuleInfo;
}

export interface ModuleRequestFormField {
  name: string;
  value: string;
}

export interface ModuleRequestFormFile {
  field: string;
  filename: string;
  contentType: string;
  dataBase64: string;
}

export interface ModuleRequestForm {
  fields?: ModuleRequestFormField[];
  file?: ModuleRequestFormFile;
}

export interface ModuleRequest {
  path?: string;
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  form?: ModuleRequestForm;
}

export interface ModuleHttpResponse {
  status: number;
  ok: boolean;
  statusText: string;
  bodyText: string;
  aborted?: boolean;
}

export interface ModuleKeyStatus {
  hasKey: boolean;
  hint: string;
}

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AgentSkillSummary {
  id: string;
  title: string;
  description: string;
  layer: "app" | "app_overrides" | "user" | "agent";
  kind: "skill" | "knowledge" | "memory";
}

export interface AgentSetup {
  bridgeVersion: number;
  tools: AgentToolDefinition[];
  skills: AgentSkillSummary[];
  instructions: string;
}

export interface AgentToolError {
  code: string;
  message: string;
}

export interface AgentToolImage {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface AgentToolResult {
  ok: boolean;
  data?: unknown;
  error?: AgentToolError;
  images?: AgentToolImage[];
}

export interface ModuleHostApi {
  getContext(): Promise<ModuleContext>;
  getState(): Promise<unknown>;
  setState(state: unknown): Promise<void>;
  request(request: ModuleRequest): Promise<ModuleHttpResponse>;
  stream(
    request: ModuleRequest,
    requestId: string,
    onChunk: (chunk: string) => void
  ): Promise<ModuleHttpResponse>;
  cancelStream(requestId: string): Promise<void>;
  reportActiveSession(
    sessionId: string | null,
    requestId?: string
  ): Promise<void>;
  onSelectSession(
    callback: (sessionId: string | null, requestId?: string) => void
  ): () => void;
  getKeyStatus(): Promise<ModuleKeyStatus>;
  setKey(key: string): Promise<ModuleKeyStatus>;
  copyText(text: string): Promise<void>;
  showManager(): Promise<void>;
  getAgentSetup(): Promise<AgentSetup>;
  callTool(
    callId: string,
    name: string,
    input: unknown,
    requestId?: string
  ): Promise<AgentToolResult>;
  cancelTool(callId: string): Promise<void>;
}
