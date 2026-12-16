/**
 * Публичные типы сервиса базы знаний ЛЕГИОНА (раздел 14.6 ТЗ).
 *
 * Слой определяет права записи: `app` — поставляемый с приложением
 * read-only слой, `app_overrides` — принятые изменения app-записей,
 * `user` — знания пользователя, `agent` — память агента.
 */

export const KNOWLEDGE_LAYERS = ["app", "app_overrides", "user", "agent"] as const;
export type KnowledgeLayer = (typeof KNOWLEDGE_LAYERS)[number];

export const EDITABLE_KNOWLEDGE_LAYERS = ["app_overrides", "user", "agent"] as const;
export type EditableKnowledgeLayer = (typeof EDITABLE_KNOWLEDGE_LAYERS)[number];

export const KNOWLEDGE_KINDS = ["skill", "knowledge", "memory"] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

export const KNOWLEDGE_SCOPES = [
  "global",
  "workspace",
  "tab",
  "module",
  "session"
] as const;
export type KnowledgeScope = (typeof KNOWLEDGE_SCOPES)[number];

export const KNOWLEDGE_STATUSES = ["active", "proposed", "archived"] as const;
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];

export interface KnowledgeRecord {
  id: string;
  layer: KnowledgeLayer;
  kind: KnowledgeKind;
  title: string;
  description: string;
  scope: KnowledgeScope;
  scopeId?: string;
  tags: string[];
  status: KnowledgeStatus;
  content: string;
  source: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** Ссылки на другие записи по id (проверяются аудитом). */
  links?: string[];
  /** Упомянутые инструменты (проверяются аудитом, если передан список tools). */
  tools?: string[];
  /** Только для app_overrides: id базовой записи app (совпадает с id). */
  baseId?: string;
  /** Только для app_overrides: версия базовой записи, на которой основано переопределение. */
  baseVersion?: number;
}

/** Контекст вызывающего модуля/вкладки для области видимости и памяти агента. */
export interface KnowledgeContext {
  workspaceId?: string;
  moduleId?: string;
  tabId?: string;
  sessionId?: string;
}

export interface KnowledgeLayerData {
  app: Map<string, KnowledgeRecord>;
  app_overrides: Map<string, KnowledgeRecord>;
  user: Map<string, KnowledgeRecord>;
  agent: Map<string, KnowledgeRecord>;
}

export interface KnowledgeIndexEntry {
  id: string;
  layer: KnowledgeLayer;
  kind: KnowledgeKind;
  title: string;
  description: string;
  scope: KnowledgeScope;
  scopeId?: string;
  tags: string[];
  status: KnowledgeStatus;
  version: number;
  updatedAt: string;
  baseId?: string;
  baseVersion?: number;
}

export interface KnowledgeFilterOptions {
  layers?: KnowledgeLayer[];
  kinds?: KnowledgeKind[];
  tags?: string[];
  scope?: KnowledgeScope;
  scopeId?: string;
  context?: KnowledgeContext;
}

export interface KnowledgeIndexOptions extends KnowledgeFilterOptions {
  /** Включать записи со статусом archived (proposed не попадают никогда). */
  includeArchived?: boolean;
  limit?: number;
}

export interface KnowledgeListOptions extends KnowledgeFilterOptions {
  /** Какие статусы вернуть; по умолчанию только active. */
  statuses?: KnowledgeStatus[];
  limit?: number;
}

export interface KnowledgeSearchInput extends KnowledgeFilterOptions {
  query?: string;
  includeArchived?: boolean;
  limit?: number;
}

export interface KnowledgeSearchResult extends KnowledgeIndexEntry {
  score: number;
  snippet: string;
}

export interface KnowledgeReadOptions {
  /** Явный слой; без него возвращается эффективная запись (override важнее базы). */
  layer?: KnowledgeLayer;
  context?: KnowledgeContext;
  /** Разрешить чтение записи со статусом proposed (для управления/проверки). */
  includeProposed?: boolean;
}

export interface KnowledgeFieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface KnowledgeDiffLine {
  kind: "context" | "added" | "removed";
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface KnowledgeDiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: KnowledgeDiffLine[];
}

export interface KnowledgeDiff {
  fields: KnowledgeFieldChange[];
  hunks: KnowledgeDiffHunk[];
  additions: number;
  removals: number;
  changed: boolean;
  /** true, если контент слишком большой для LCS и показан блоками. */
  truncated?: boolean;
}

export type KnowledgeProposalAction = "create" | "update" | "delete";
export type KnowledgeProposalOrigin = "propose" | "revert" | "promote";
export type KnowledgeProposalStatus = "pending" | "applied" | "rejected" | "conflict";

export interface KnowledgePromoteDetails {
  fromLayer: KnowledgeLayer;
  sourceId: string;
  sourceVersion: number;
  toLayer: EditableKnowledgeLayer;
  targetId: string;
  mode: "copy" | "move";
}

export interface KnowledgeProposal {
  id: string;
  action: KnowledgeProposalAction;
  origin: KnowledgeProposalOrigin;
  /** Слой, в который применяется изменение (всегда редактируемый). */
  layer: EditableKnowledgeLayer;
  recordId: string;
  /** Версия целевой записи, которая должна быть актуальна при apply; null для create. */
  expectedVersion: number | null;
  /** Версия базовой app-записи, на которую опирается переопределение; иначе null. */
  expectedBaseVersion: number | null;
  /**
   * Снимок «до» для карточки diff. Для create-переопределения это базовая
   * запись app, для promote — исходная запись; ревизия при этом фиксирует
   * реальное отсутствие целевой записи.
   */
  before: KnowledgeRecord | null;
  after: KnowledgeRecord | null;
  diff: KnowledgeDiff;
  summary: string;
  author: string;
  createdAt: string;
  status: KnowledgeProposalStatus;
  revisionId?: string;
  revisionIds?: string[];
  appliedAt?: string;
  appliedBy?: string;
  rejectedAt?: string;
  rejectedBy?: string;
  rejectReason?: string;
  conflictReason?: string;
  revertOfRevisionId?: string;
  promote?: KnowledgePromoteDetails;
}

/** Черновик предложения без id/createdAt/status. */
export interface KnowledgeProposalDraft {
  action: KnowledgeProposalAction;
  origin: KnowledgeProposalOrigin;
  layer: EditableKnowledgeLayer;
  recordId: string;
  expectedVersion: number | null;
  expectedBaseVersion: number | null;
  before: KnowledgeRecord | null;
  after: KnowledgeRecord | null;
  diff: KnowledgeDiff;
  summary: string;
  author: string;
  revertOfRevisionId?: string;
  promote?: KnowledgePromoteDetails;
}

export type KnowledgeRevisionOrigin = "propose" | "revert" | "promote";

export interface KnowledgeRevision {
  id: string;
  recordId: string;
  layer: EditableKnowledgeLayer;
  action: KnowledgeProposalAction;
  before: KnowledgeRecord | null;
  after: KnowledgeRecord | null;
  /** Автор предложения. */
  author: string;
  /** Кто подтвердил применение (хост/пользователь). */
  approvedBy: string;
  createdAt: string;
  proposalId: string;
  summary: string;
  origin: KnowledgeRevisionOrigin;
  /** Для revert: id откатываемой ревизии. */
  originRevisionId?: string;
}

export interface KnowledgeRecordDraft {
  id?: string;
  kind: KnowledgeKind;
  title: string;
  description?: string;
  scope?: KnowledgeScope;
  scopeId?: string;
  tags?: string[];
  status?: KnowledgeStatus;
  content: string;
  source?: string;
  links?: string[];
  tools?: string[];
  /** Только для явного создания переопределения app. */
  baseId?: string;
}

export interface KnowledgeRecordPatch {
  kind?: KnowledgeKind;
  title?: string;
  description?: string;
  scope?: KnowledgeScope;
  scopeId?: string;
  tags?: string[];
  status?: KnowledgeStatus;
  content?: string;
  source?: string;
  links?: string[];
  tools?: string[];
}

export interface KnowledgeProposeContext {
  author?: string;
  summary?: string;
  context?: KnowledgeContext;
}

export interface KnowledgeProposeCreateInput extends KnowledgeProposeContext {
  operation: "create";
  layer: KnowledgeLayer;
  record: KnowledgeRecordDraft;
}

export interface KnowledgeProposeUpdateInput extends KnowledgeProposeContext {
  operation: "update";
  layer: KnowledgeLayer;
  id: string;
  patch: KnowledgeRecordPatch;
  expectedVersion?: number;
}

export interface KnowledgeProposeDeleteInput {
  operation: "delete";
  layer: KnowledgeLayer;
  id: string;
  expectedVersion?: number;
  author?: string;
  summary?: string;
}

export type KnowledgeProposeInput =
  | KnowledgeProposeCreateInput
  | KnowledgeProposeUpdateInput
  | KnowledgeProposeDeleteInput;

export interface KnowledgeRevertInput {
  revisionId: string;
  author?: string;
  summary?: string;
}

export interface KnowledgePromoteInput {
  id: string;
  fromLayer?: KnowledgeLayer;
  toLayer: EditableKnowledgeLayer;
  mode?: "copy" | "move";
  targetId?: string;
  author?: string;
  summary?: string;
}

export interface KnowledgeApplyOptions {
  /** Кто нажал «Применить»; по умолчанию "user". */
  approvedBy?: string;
}

export interface KnowledgeRejectOptions {
  rejectedBy?: string;
  reason?: string;
}

export interface KnowledgeProposalListOptions {
  status?: KnowledgeProposalStatus;
  limit?: number;
}

export interface KnowledgeRevisionListOptions {
  recordId?: string;
  layer?: KnowledgeLayer;
  limit?: number;
}

export interface KnowledgeAuditOptions {
  /** Известные хосту имена инструментов; без списка проверка tools пропускается. */
  tools?: string[];
  /** Записи старше указанного числа дней (default 365, <= 0 отключает проверку). */
  maxAgeDays?: number;
  /** Pending-предложения старше указанного числа дней (default 14, <= 0 отключает). */
  staleProposalDays?: number;
}

export interface KnowledgeIssue {
  code: string;
  severity: "error" | "warning";
  message: string;
  recordId?: string;
  layer?: KnowledgeLayer;
  file?: string;
  details?: Record<string, unknown>;
}

export type KnowledgeAuditIssue = KnowledgeIssue;

export interface KnowledgeAuditReport {
  generatedAt: string;
  recordCount: number;
  counts: { active: number; proposed: number; archived: number };
  issues: KnowledgeAuditIssue[];
  summary: {
    errors: number;
    warnings: number;
    byCode: Record<string, number>;
  };
}

export interface KnowledgeServiceOptions {
  /** Каталог app base (source/skills/app); только чтение. */
  appBaseDir: string;
  /** Пользовательский data-каталог для overrides/user/agent/proposals/revisions. */
  dataDir: string;
  clock?: () => Date;
  defaultAuthor?: string;
}
