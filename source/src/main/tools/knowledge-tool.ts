import { randomUUID } from "node:crypto";
import type {
  KnowledgeApprovalCard,
  KnowledgeApprovalField
} from "../../shared/knowledge-approval.js";
import type { KnowledgeApprovalPanel } from "../knowledge/knowledge-approval-panel.js";
import { KnowledgeError } from "../knowledge/knowledge-errors.js";
import type { KnowledgeService } from "../knowledge/knowledge-service.js";
import {
  EDITABLE_KNOWLEDGE_LAYERS,
  KNOWLEDGE_KINDS,
  KNOWLEDGE_LAYERS,
  type EditableKnowledgeLayer,
  type KnowledgeLayer,
  type KnowledgeProposal,
  type KnowledgeProposeInput
} from "../knowledge/knowledge-types.js";
import {
  actionOf,
  allowedKeys,
  inputRecord,
  optionalBoolean,
  optionalString,
  requiredString,
  stringList
} from "./input.js";
import type { ToolDomain } from "./registry.js";
import { ToolError, type ToolContext } from "./types.js";

const ACTIONS = [
  "index",
  "search",
  "read",
  "audit",
  "propose",
  "revert",
  "promote"
] as const;
const KEYS = [
  "action",
  "query",
  "id",
  "layer",
  "kind",
  "tags",
  "limit",
  "includeArchived",
  "operation",
  "record",
  "patch",
  "expectedVersion",
  "summary",
  "revisionId",
  "fromLayer",
  "toLayer",
  "mode",
  "targetId"
] as const;

function optionalLimit(value: Record<string, unknown>): number | undefined {
  const raw = value.limit;
  if (raw === undefined) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 1) {
    throw new ToolError("INVALID_INPUT", "limit: ожидается положительное число.");
  }
  return Math.floor(raw);
}

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ToolError("INVALID_INPUT", `${label}: ожидается JSON-объект.`);
  }
  return value as Record<string, unknown>;
}

function knowledgeContext(context: ToolContext) {
  return {
    workspaceId: "legion",
    moduleId: context.moduleId,
    tabId: context.tabId,
    ...(context.sessionId ? { sessionId: context.sessionId } : {})
  };
}

function fieldValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(String).join(", ");
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function approvalCard(
  proposal: KnowledgeProposal,
  context: ToolContext,
  requestId: string
): KnowledgeApprovalCard {
  const fields: KnowledgeApprovalField[] = proposal.diff.fields.map((field) => ({
    field: field.field,
    before: fieldValue(field.before),
    after: fieldValue(field.after)
  }));
  return {
    requestId,
    proposalId: proposal.id,
    action:
      proposal.origin === "revert"
        ? "revert"
        : proposal.origin === "promote"
          ? "promote"
          : proposal.action,
    origin: proposal.origin,
    layer: proposal.layer,
    recordId: proposal.recordId,
    title:
      proposal.after?.title ??
      proposal.before?.title ??
      proposal.recordId,
    summary: proposal.summary,
    author: proposal.author,
    source: context.moduleId,
    sourceTabId: context.tabId,
    sourceModuleId: context.moduleId,
    ...(context.sessionId ? { sourceSessionId: context.sessionId } : {}),
    createdAt: proposal.createdAt,
    fields,
    hunks: proposal.diff.hunks.map((hunk) => ({
      oldStart: hunk.oldStart,
      oldLines: hunk.oldLines,
      newStart: hunk.newStart,
      newLines: hunk.newLines,
      lines: hunk.lines.map((line) => ({
        kind: line.kind,
        text: line.text,
        ...(line.oldLine !== undefined ? { oldLine: line.oldLine } : {}),
        ...(line.newLine !== undefined ? { newLine: line.newLine } : {})
      }))
    })),
    additions: proposal.diff.additions,
    removals: proposal.diff.removals,
    truncated: proposal.diff.truncated === true
  };
}

function parseLayer(
  value: unknown,
  editableOnly: boolean
): KnowledgeLayer | EditableKnowledgeLayer | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new ToolError("INVALID_INPUT", "layer: ожидается строка.");
  }
  if (!KNOWLEDGE_LAYERS.includes(value as KnowledgeLayer)) {
    throw new ToolError("INVALID_INPUT", `Неизвестный слой: ${value}`);
  }
  if (editableOnly && !EDITABLE_KNOWLEDGE_LAYERS.includes(value as EditableKnowledgeLayer)) {
    throw new ToolError(
      "APP_BASE_READ_ONLY",
      "App base только для чтения; используйте слой app_overrides, user или agent."
    );
  }
  return value as KnowledgeLayer;
}

function parseKind(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !KNOWLEDGE_KINDS.includes(value as never)) {
    throw new ToolError("INVALID_INPUT", "kind: неизвестный тип записи.");
  }
  return value as (typeof KNOWLEDGE_KINDS)[number];
}

function prepareScope(
  value: Record<string, unknown>,
  layer: EditableKnowledgeLayer,
  context: ToolContext
): Record<string, unknown> {
  const prepared = { ...value };
  if (prepared.scope === undefined) {
    if (layer === "agent") prepared.scope = "tab";
    else return prepared;
  }
  if (typeof prepared.scope !== "string") return prepared;
  const scopeId =
    prepared.scope === "workspace"
      ? "legion"
      : prepared.scope === "tab"
        ? context.tabId
        : prepared.scope === "module"
          ? context.moduleId
          : prepared.scope === "session"
            ? context.sessionId ?? undefined
            : undefined;
  if (
    prepared.scopeId !== undefined &&
    scopeId !== undefined &&
    prepared.scopeId !== scopeId
  ) {
    throw new ToolError(
      "INVALID_SCOPE",
      "scopeId не совпадает с контекстом текущей вкладки/модуля."
    );
  }
  if (scopeId !== undefined) prepared.scopeId = scopeId;
  return prepared;
}

function mapError(error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  if (error instanceof KnowledgeError) return new ToolError(error.code, error.message);
  return new ToolError(
    "KNOWLEDGE_ERROR",
    error instanceof Error ? error.message : String(error)
  );
}

export function createKnowledgeTool(
  service: KnowledgeService,
  approvalPanel: KnowledgeApprovalPanel,
  knownTools: string[]
): ToolDomain {
  const performWithApproval = async (
    proposal: KnowledgeProposal,
    context: ToolContext,
    signal: AbortSignal
  ) => {
    const requestId = randomUUID();
    const card = approvalCard(proposal, context, requestId);
    const approved = await approvalPanel.request(card, signal);
    if (signal.aborted) {
      try {
        await service.reject(proposal.id, {
          rejectedBy: "system",
          reason: "Операция остановлена пользователем."
        });
      } catch {
        // Pending proposal cleanup is best effort on abort.
      }
      throw new ToolError("CANCELLED", "Изменение базы знаний отменено.");
    }
    if (!approved) {
      await service.reject(proposal.id, {
        rejectedBy: "user",
        reason: "Пользователь отменил изменение."
      });
      return {
        ok: true,
        data: {
          approved: false,
          proposalId: proposal.id,
          status: "rejected",
          summary: proposal.summary
        }
      };
    }
    const applied = await service.apply(proposal.id, { approvedBy: "user" });
    return {
      ok: true,
      data: {
        approved: true,
        proposalId: applied.id,
        status: applied.status,
        revisionId: applied.revisionId,
        record: applied.after
      }
    };
  };

  return {
    definition: {
      name: "knowledge",
      description:
        "Единая база знаний и skills: index/search/read/audit читают активные записи; propose/revert/promote создают предложение и показывают пользователю diff-карточку с кнопкой. App base только читается; изменения App идут в app_overrides. Изменение без нажатия «Применить» не применяется.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS },
          query: { type: "string" },
          id: { type: "string" },
          layer: { type: "string", enum: KNOWLEDGE_LAYERS },
          kind: { type: "string", enum: KNOWLEDGE_KINDS },
          tags: { type: "array", items: { type: "string" } },
          limit: { type: "integer" },
          includeArchived: { type: "boolean" },
          operation: { type: "string", enum: ["create", "update", "delete"] },
          record: { type: "object" },
          patch: { type: "object" },
          expectedVersion: { type: "integer" },
          summary: { type: "string" },
          revisionId: { type: "string" },
          fromLayer: { type: "string", enum: KNOWLEDGE_LAYERS },
          toLayer: { type: "string", enum: EDITABLE_KNOWLEDGE_LAYERS },
          mode: { type: "string", enum: ["copy", "move"] },
          targetId: { type: "string" }
        }
      }
    },
    async execute(raw, context, signal) {
      try {
        const input = inputRecord(raw);
        allowedKeys(input, KEYS);
        const action = actionOf(input, ACTIONS);
        const contextValue = knowledgeContext(context);
        const layer = parseLayer(input.layer, false);
        if (action === "index" || action === "search") {
          const options = {
            ...(layer ? { layers: [layer] } : {}),
            ...(input.kind !== undefined ? { kinds: [parseKind(input.kind)!] } : {}),
            ...(input.tags !== undefined ? { tags: stringList(input, "tags") } : {}),
            ...(input.limit !== undefined ? { limit: optionalLimit(input) } : {}),
            ...(input.includeArchived !== undefined
              ? { includeArchived: optionalBoolean(input, "includeArchived") === true }
              : {}),
            context: contextValue
          };
          return {
            ok: true,
            data:
              action === "index"
                ? await service.index(options)
                : await service.search({ ...options, query: optionalString(input, "query") })
          };
        }
        if (action === "read") {
          const id = requiredString(input, "id");
          return {
            ok: true,
            data: await service.read(id, {
              ...(layer ? { layer } : {}),
              context: contextValue
            })
          };
        }
        if (action === "audit") {
          return { ok: true, data: await service.audit({ tools: knownTools }) };
        }
        if (action === "revert") {
          const revisionId = requiredString(input, "revisionId");
          const proposal = await service.revert({
            revisionId,
            ...(optionalString(input, "summary") ? { summary: optionalString(input, "summary") } : {})
          });
          return performWithApproval(proposal, context, signal);
        }
        if (action === "promote") {
          const id = requiredString(input, "id");
          const toLayer = parseLayer(requiredString(input, "toLayer"), true);
          const fromLayer = input.fromLayer !== undefined ? parseLayer(input.fromLayer, false) : undefined;
          const mode = input.mode;
          if (mode !== undefined && mode !== "copy" && mode !== "move") {
            throw new ToolError("INVALID_INPUT", "mode: ожидается copy или move.");
          }
          const proposal = await service.promote({
            id,
            ...(fromLayer ? { fromLayer } : {}),
            toLayer: toLayer as EditableKnowledgeLayer,
            ...(mode ? { mode } : {}),
            ...(optionalString(input, "targetId") ? { targetId: optionalString(input, "targetId") } : {}),
            ...(optionalString(input, "summary") ? { summary: optionalString(input, "summary") } : {})
          });
          return performWithApproval(proposal, context, signal);
        }
        if (action === "propose") {
          const operation = requiredString(input, "operation");
          if (operation !== "create" && operation !== "update" && operation !== "delete") {
            throw new ToolError("INVALID_INPUT", "operation: ожидается create/update/delete.");
          }
          const targetLayer = parseLayer(requiredString(input, "layer"), true) as EditableKnowledgeLayer;
          let proposalInput: KnowledgeProposeInput;
          if (operation === "create") {
            const record = asObject(input.record, "record");
            const prepared = prepareScope(record, targetLayer, context);
            proposalInput = {
              operation: "create",
              layer: targetLayer,
              record: prepared as never,
              ...(optionalString(input, "summary") ? { summary: optionalString(input, "summary") } : {})
            };
          } else {
            const id = requiredString(input, "id");
            const expectedVersion = input.expectedVersion;
            if (input.expectedVersion !== undefined && (typeof expectedVersion !== "number" || !Number.isFinite(expectedVersion))) {
              throw new ToolError("INVALID_INPUT", "expectedVersion: ожидается число.");
            }
            if (operation === "update") {
              proposalInput = {
                operation: "update",
                layer: targetLayer,
                id,
                patch: prepareScope(
                  asObject(input.patch, "patch"),
                  targetLayer,
                  context
                ) as never,
                ...(typeof expectedVersion === "number" ? { expectedVersion } : {}),
                ...(optionalString(input, "summary") ? { summary: optionalString(input, "summary") } : {})
              };
            } else {
              proposalInput = {
                operation: "delete",
                layer: targetLayer,
                id,
                ...(typeof expectedVersion === "number" ? { expectedVersion } : {}),
                ...(optionalString(input, "summary") ? { summary: optionalString(input, "summary") } : {})
              };
            }
          }
          const proposal = await service.propose(proposalInput);
          return performWithApproval(proposal, context, signal);
        }
        throw new ToolError("INVALID_ACTION", "Неизвестное действие.");
      } catch (error) {
        throw mapError(error);
      }
    }
  };
}
