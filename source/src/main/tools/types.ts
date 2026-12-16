import type { AgentSetup, AgentToolResult } from "../../shared/module-host-api.js";

export interface ToolContext {
  windowId: string;
  tabId: string;
  intellectId: string;
  moduleId: string;
  sessionId: string | null;
  requestId: string;
}

export interface AgentToolService {
  getAgentSetup(context: ToolContext): Promise<AgentSetup>;
  callTool(
    name: string,
    input: unknown,
    context: ToolContext,
    signal: AbortSignal
  ): Promise<AgentToolResult>;
}

export class ToolError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "ToolError";
  }
}
