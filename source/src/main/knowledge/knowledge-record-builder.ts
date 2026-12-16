import { KnowledgeError, KnowledgeErrorCode } from "./knowledge-errors.js";
import { buildKnowledgeDiff } from "./knowledge-diff.js";
import { contextScopeId, defaultAgentScope } from "./knowledge-query.js";
import {
  cleanAuthor,
  cleanContent,
  cleanDescription,
  cleanKind,
  cleanScopeId,
  cleanScopeValue,
  cleanSource,
  cleanStatus,
  cleanStringList,
  cleanSummary,
  cleanTags,
  cleanTitle,
  defaultRecordSource
} from "./knowledge-schema.js";
import {
  KNOWLEDGE_LAYERS,
  type EditableKnowledgeLayer,
  type KnowledgeContext,
  type KnowledgeKind,
  type KnowledgeLayer,
  type KnowledgeLayerData,
  type KnowledgePromoteDetails,
  type KnowledgeProposalAction,
  type KnowledgeProposalDraft,
  type KnowledgeProposalOrigin,
  type KnowledgeRecord,
  type KnowledgeRecordDraft,
  type KnowledgeRecordPatch,
  type KnowledgeScope,
  type KnowledgeStatus
} from "./knowledge-types.js";

interface ResolvedScope {
  scope: KnowledgeScope;
  scopeId?: string;
}

export interface RecordFields {
  kind: KnowledgeKind;
  title: string;
  description: string;
  scope: KnowledgeScope;
  scopeId?: string;
  tags: string[];
  status: KnowledgeStatus;
  content: string;
  source: string;
  links?: string[];
  tools?: string[];
}

export interface RecordIdentity {
  id: string;
  layer: KnowledgeLayer;
  version: number;
  createdAt: string;
  updatedAt: string;
  baseId?: string;
  baseVersion?: number;
}

export interface DraftInputMeta {
  author?: string;
  summary?: string;
}

export interface DraftContent {
  action: KnowledgeProposalAction;
  origin: KnowledgeProposalOrigin;
  layer: EditableKnowledgeLayer;
  recordId: string;
  expectedVersion: number | null;
  expectedBaseVersion: number | null;
  before: KnowledgeRecord | null;
  after: KnowledgeRecord | null;
  revertOfRevisionId?: string;
  promote?: KnowledgePromoteDetails;
}

export function idIsTaken(
  data: KnowledgeLayerData,
  id: string,
  except?: { layer: KnowledgeLayer; id: string }
): boolean {
  for (const layer of KNOWLEDGE_LAYERS) {
    if (except && except.layer === layer && except.id === id) {
      continue;
    }
    if (data[layer].has(id)) {
      return true;
    }
  }
  return false;
}

function resolveNewScope(
  scopeInput: unknown,
  scopeIdInput: unknown,
  layer: KnowledgeLayer,
  context: KnowledgeContext | undefined
): ResolvedScope {
  if (scopeInput === undefined || scopeInput === null) {
    if (layer === "agent") {
      const fallback = defaultAgentScope(context);
      if (!fallback) {
        throw new KnowledgeError(
          KnowledgeErrorCode.ScopeRequired,
          "Для памяти агента укажите scope/scopeId или передайте контекст session/tab/module."
        );
      }
      return fallback;
    }
    return { scope: "global" };
  }
  const scope = cleanScopeValue(scopeInput);
  if (scope === "global") {
    if (scopeIdInput !== undefined && scopeIdInput !== null) {
      cleanScopeId(scopeIdInput);
      throw new KnowledgeError(
        KnowledgeErrorCode.InvalidInput,
        "scopeId не используется для области global."
      );
    }
    return { scope: "global" };
  }
  let scopeId: string | undefined;
  if (scopeIdInput !== undefined && scopeIdInput !== null) {
    scopeId = cleanScopeId(scopeIdInput);
  }
  if (scopeId === undefined) {
    scopeId = contextScopeId(scope, context);
  }
  if (scopeId === undefined) {
    throw new KnowledgeError(
      KnowledgeErrorCode.ScopeRequired,
      `Для области ${scope} требуется scopeId.`
    );
  }
  return { scope, scopeId };
}

function resolvePatchedScope(
  current: KnowledgeRecord,
  patch: KnowledgeRecordPatch,
  context: KnowledgeContext | undefined
): ResolvedScope {
  if (patch.scope === undefined && patch.scopeId === undefined) {
    return {
      scope: current.scope,
      ...(current.scopeId !== undefined ? { scopeId: current.scopeId } : {})
    };
  }
  const scope =
    patch.scope !== undefined ? cleanScopeValue(patch.scope) : current.scope;
  if (scope === "global") {
    if (patch.scopeId !== undefined) {
      cleanScopeId(patch.scopeId);
      throw new KnowledgeError(
        KnowledgeErrorCode.InvalidInput,
        "scopeId не используется для области global."
      );
    }
    return { scope: "global" };
  }
  let scopeId: string | undefined;
  if (patch.scopeId !== undefined) {
    scopeId = cleanScopeId(patch.scopeId);
  } else if (scope === current.scope && current.scopeId !== undefined) {
    scopeId = current.scopeId;
  }
  if (scopeId === undefined) {
    scopeId = contextScopeId(scope, context);
  }
  if (scopeId === undefined) {
    throw new KnowledgeError(
      KnowledgeErrorCode.ScopeRequired,
      `Для области ${scope} требуется scopeId.`
    );
  }
  return { scope, scopeId };
}

export function applyPatchFields(
  current: KnowledgeRecord,
  patch: KnowledgeRecordPatch,
  options: { context?: KnowledgeContext; defaultSource?: string }
): RecordFields {
  const scope = resolvePatchedScope(current, patch, options.context);
  const links =
    patch.links !== undefined
      ? cleanStringList(patch.links, "links")
      : current.links;
  const tools =
    patch.tools !== undefined
      ? cleanStringList(patch.tools, "tools")
      : current.tools;
  return {
    kind: patch.kind !== undefined ? cleanKind(patch.kind) : current.kind,
    title: patch.title !== undefined ? cleanTitle(patch.title) : current.title,
    description:
      patch.description !== undefined
        ? cleanDescription(patch.description)
        : current.description,
    scope: scope.scope,
    ...(scope.scopeId !== undefined ? { scopeId: scope.scopeId } : {}),
    tags: patch.tags !== undefined ? cleanTags(patch.tags) : [...current.tags],
    status: patch.status !== undefined ? cleanStatus(patch.status) : current.status,
    content:
      patch.content !== undefined
        ? cleanContent(patch.content)
        : current.content,
    source:
      patch.source !== undefined
        ? cleanSource(patch.source)
        : (options.defaultSource ?? current.source),
    ...(links && links.length > 0 ? { links: [...links] } : {}),
    ...(tools && tools.length > 0 ? { tools: [...tools] } : {})
  };
}

export function buildDraftFields(
  draft: KnowledgeRecordDraft,
  layer: KnowledgeLayer,
  context: KnowledgeContext | undefined
): RecordFields {
  const scope = resolveNewScope(draft.scope, draft.scopeId, layer, context);
  const links =
    draft.links !== undefined ? cleanStringList(draft.links, "links") : [];
  const tools =
    draft.tools !== undefined ? cleanStringList(draft.tools, "tools") : [];
  return {
    kind: cleanKind(draft.kind),
    title: cleanTitle(draft.title),
    description:
      draft.description !== undefined ? cleanDescription(draft.description) : "",
    scope: scope.scope,
    ...(scope.scopeId !== undefined ? { scopeId: scope.scopeId } : {}),
    tags: cleanTags(draft.tags),
    status: draft.status !== undefined ? cleanStatus(draft.status) : "active",
    content: cleanContent(draft.content),
    source:
      draft.source !== undefined
        ? cleanSource(draft.source)
        : defaultRecordSource(layer),
    ...(links.length > 0 ? { links } : {}),
    ...(tools.length > 0 ? { tools } : {})
  };
}

export function fieldsFromRecord(record: KnowledgeRecord): RecordFields {
  return {
    kind: record.kind,
    title: record.title,
    description: record.description,
    scope: record.scope,
    ...(record.scopeId !== undefined ? { scopeId: record.scopeId } : {}),
    tags: [...record.tags],
    status: record.status,
    content: record.content,
    source: record.source,
    ...(record.links && record.links.length > 0
      ? { links: [...record.links] }
      : {}),
    ...(record.tools && record.tools.length > 0
      ? { tools: [...record.tools] }
      : {})
  };
}

export function composeRecord(
  identity: RecordIdentity,
  fields: RecordFields
): KnowledgeRecord {
  const record: KnowledgeRecord = {
    id: identity.id,
    layer: identity.layer,
    kind: fields.kind,
    title: fields.title,
    description: fields.description,
    scope: fields.scope,
    ...(fields.scopeId !== undefined ? { scopeId: fields.scopeId } : {}),
    tags: [...fields.tags],
    status: fields.status,
    content: fields.content,
    source: fields.source,
    version: identity.version,
    createdAt: identity.createdAt,
    updatedAt: identity.updatedAt,
    ...(fields.links && fields.links.length > 0
      ? { links: [...fields.links] }
      : {}),
    ...(fields.tools && fields.tools.length > 0
      ? { tools: [...fields.tools] }
      : {})
  };
  if (identity.layer === "app_overrides") {
    if (identity.baseId === undefined || identity.baseVersion === undefined) {
      throw new KnowledgeError(
        KnowledgeErrorCode.InvalidInput,
        "Для app_overrides нужны baseId и baseVersion."
      );
    }
    record.baseId = identity.baseId;
    record.baseVersion = identity.baseVersion;
  }
  return record;
}

export function finalizeDraft(
  input: DraftInputMeta,
  fallbackSummary: string,
  content: DraftContent,
  defaultAuthor: string
): KnowledgeProposalDraft {
  const diff = buildKnowledgeDiff(content.before, content.after);
  if (!diff.changed) {
    throw new KnowledgeError(
      KnowledgeErrorCode.NoChanges,
      "Предложение не изменяет запись."
    );
  }
  return {
    ...content,
    diff,
    summary: cleanSummary(input.summary, fallbackSummary),
    author: cleanAuthor(input.author, defaultAuthor)
  };
}

export function validateExpectedVersion(
  value: number | undefined,
  current: number,
  id: string
): void {
  if (value === undefined) {
    return;
  }
  if (!Number.isInteger(value) || value < 1) {
    throw new KnowledgeError(
      KnowledgeErrorCode.InvalidInput,
      "expectedVersion должен быть целым числом >= 1."
    );
  }
  if (value !== current) {
    throw new KnowledgeError(
      KnowledgeErrorCode.VersionConflict,
      `Версия записи «${id}» не совпадает: ожидалась ${value}, текущая ${current}.`
    );
  }
}

export function draftAsPatch(draft: KnowledgeRecordDraft): KnowledgeRecordPatch {
  return {
    kind: draft.kind,
    title: draft.title,
    ...(draft.description !== undefined
      ? { description: draft.description }
      : {}),
    ...(draft.scope !== undefined ? { scope: draft.scope } : {}),
    ...(draft.scopeId !== undefined ? { scopeId: draft.scopeId } : {}),
    ...(draft.tags !== undefined ? { tags: draft.tags } : {}),
    ...(draft.status !== undefined ? { status: draft.status } : {}),
    content: draft.content,
    ...(draft.source !== undefined ? { source: draft.source } : {}),
    ...(draft.links !== undefined ? { links: draft.links } : {}),
    ...(draft.tools !== undefined ? { tools: draft.tools } : {})
  };
}
