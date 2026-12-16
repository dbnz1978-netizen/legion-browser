import {
  MODULE_BRIDGE_VERSION,
  type AgentSetup,
  type AgentSkillSummary,
  type AgentToolDefinition,
  type AgentToolResult
} from "../../shared/module-host-api.js";
import { ToolError, type AgentToolService, type ToolContext } from "./types.js";

export interface ToolDomain {
  definition: AgentToolDefinition;
  execute(
    input: unknown,
    context: ToolContext,
    signal: AbortSignal
  ): Promise<AgentToolResult> | AgentToolResult;
}

export interface ToolRegistryOptions {
  domains: ToolDomain[];
  getSkills: (context: ToolContext) => Promise<AgentSkillSummary[]>;
  instructions: string;
}

/** Thin dispatcher: domain tools own validation and application logic. */
export class ToolRegistry implements AgentToolService {
  private readonly domains = new Map<string, ToolDomain>();
  private readonly definitions: AgentToolDefinition[];
  private readonly getSkills: (context: ToolContext) => Promise<AgentSkillSummary[]>;
  private readonly instructions: string;

  constructor(options: ToolRegistryOptions) {
    for (const domain of options.domains) {
      if (this.domains.has(domain.definition.name)) {
        throw new Error(
          `Дублирующийся инструмент: ${domain.definition.name}`
        );
      }
      this.domains.set(domain.definition.name, domain);
    }
    this.definitions = options.domains.map((domain) => domain.definition);
    this.getSkills = options.getSkills;
    this.instructions = options.instructions;
  }

  async getAgentSetup(context: ToolContext): Promise<AgentSetup> {
    const skills = await this.getSkills(context);
    return {
      bridgeVersion: MODULE_BRIDGE_VERSION,
      tools: this.definitions,
      skills,
      instructions: this.instructions
    };
  }

  async callTool(
    name: string,
    input: unknown,
    context: ToolContext,
    signal: AbortSignal
  ): Promise<AgentToolResult> {
    const domain = this.domains.get(name);
    if (!domain) {
      return {
        ok: false,
        error: { code: "UNKNOWN_TOOL", message: `Инструмент не найден: ${name}` }
      };
    }
    if (signal.aborted) {
      return {
        ok: false,
        error: { code: "CANCELLED", message: "Вызов инструмента отменён." }
      };
    }
    try {
      return await domain.execute(input, context, signal);
    } catch (error) {
      if (error instanceof ToolError) {
        return {
          ok: false,
          error: { code: error.code, message: error.message }
        };
      }
      return {
        ok: false,
        error: {
          code: "TOOL_ERROR",
          message: error instanceof Error ? error.message : String(error)
        }
      };
    }
  }
}
