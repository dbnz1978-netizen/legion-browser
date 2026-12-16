import { randomUUID } from "node:crypto";
import { KnowledgeError, KnowledgeErrorCode } from "./knowledge-errors.js";
import {
  EDITABLE_KNOWLEDGE_LAYERS,
  KNOWLEDGE_KINDS,
  KNOWLEDGE_LAYERS,
  KNOWLEDGE_SCOPES,
  KNOWLEDGE_STATUSES,
  type EditableKnowledgeLayer,
  type KnowledgeDiff,
  type KnowledgeIssue,
  type KnowledgeKind,
  type KnowledgeLayer,
  type KnowledgePromoteDetails,
  type KnowledgeProposal,
  type KnowledgeProposalAction,
  type KnowledgeProposalOrigin,
  type KnowledgeProposalStatus,
  type KnowledgeRecord,
  type KnowledgeRevision,
  type KnowledgeScope,
  type KnowledgeStatus
} from "./knowledge-types.js";

export const KNOWLEDGE_SCHEMA_VERSION = 1;
export const KNOWLEDGE_RECORD_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,79}$/;
export const MAX_KNOWLEDGE_CONTENT_LENGTH = 1_000_000;
const MAX_TITLE_LENGTH = 300;
const MAX_DESCRIPTION_LENGTH = 4_000;
const MAX_SOURCE_LENGTH = 200;
const MAX_SCOPE_ID_LENGTH = 200;
const MAX_TAGS = 50;
const MAX_TAG_LENGTH = 64;
const MAX_LIST_ITEMS = 50;
const MAX_LIST_ITEM_LENGTH = 200;
const MAX_AUTHOR_LENGTH = 200;
const MAX_SUMMARY_LENGTH = 1_000;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isKnowledgeLayer(value: unknown): value is KnowledgeLayer {
  return (
    typeof value === "string" &&
    (KNOWLEDGE_LAYERS as readonly string[]).includes(value)
  );
}

export function isEditableLayer(
  value: unknown
): value is EditableKnowledgeLayer {
  return (
    typeof value === "string" &&
    (EDITABLE_KNOWLEDGE_LAYERS as readonly string[]).includes(value)
  );
}

export function isKnowledgeKind(value: unknown): value is KnowledgeKind {
  return (
    typeof value === "string" &&
    (KNOWLEDGE_KINDS as readonly string[]).includes(value)
  );
}

export function isKnowledgeScope(value: unknown): value is KnowledgeScope {
  return (
    typeof value === "string" &&
    (KNOWLEDGE_SCOPES as readonly string[]).includes(value)
  );
}

export function isKnowledgeStatus(value: unknown): value is KnowledgeStatus {
  return (
    typeof value === "string" &&
    (KNOWLEDGE_STATUSES as readonly string[]).includes(value)
  );
}

function isProposalAction(value: unknown): value is KnowledgeProposalAction {
  return value === "create" || value === "update" || value === "delete";
}

function isProposalOrigin(value: unknown): value is KnowledgeProposalOrigin {
  return value === "propose" || value === "revert" || value === "promote";
}

function isProposalStatus(value: unknown): value is KnowledgeProposalStatus {
  return (
    value === "pending" ||
    value === "applied" ||
    value === "rejected" ||
    value === "conflict"
  );
}

export function defaultRecordSource(layer: KnowledgeLayer): string {
  switch (layer) {
    case "app":
      return "app";
    case "app_overrides":
      return "app_overrides";
    case "user":
      return "user";
    case "agent":
      return "agent";
  }
}

function invalid(field: string, expected: string): KnowledgeError {
  return new KnowledgeError(
    KnowledgeErrorCode.InvalidInput,
    `Поле ${field}: ${expected}`
  );
}

export function cleanRecordId(value: unknown): string {
  if (typeof value !== "string") {
    throw invalid("id", "ожидается строка.");
  }
  const id = value.trim();
  if (!KNOWLEDGE_RECORD_ID_PATTERN.test(id)) {
    throw invalid("id", "ожидается [a-z0-9][a-z0-9._-]{0,79}.");
  }
  return id;
}

export function cleanKind(value: unknown): KnowledgeKind {
  if (!isKnowledgeKind(value)) {
    throw invalid("kind", "ожидается skill, knowledge или memory.");
  }
  return value;
}

export function cleanStatus(value: unknown): KnowledgeStatus {
  if (!isKnowledgeStatus(value)) {
    throw invalid("status", "ожидается active, proposed или archived.");
  }
  return value;
}

export function cleanScopeValue(value: unknown): KnowledgeScope {
  if (!isKnowledgeScope(value)) {
    throw invalid(
      "scope",
      "ожидается global, workspace, tab, module или session."
    );
  }
  return value;
}

export function cleanScopeId(value: unknown): string {
  if (typeof value !== "string") {
    throw invalid("scopeId", "ожидается строка.");
  }
  const scopeId = value.trim();
  if (scopeId.length === 0 || scopeId.length > MAX_SCOPE_ID_LENGTH) {
    throw invalid(
      "scopeId",
      `ожидается непустая строка до ${MAX_SCOPE_ID_LENGTH} символов.`
    );
  }
  return scopeId;
}

export function cleanTitle(value: unknown): string {
  if (typeof value !== "string") {
    throw invalid("title", "ожидается строка.");
  }
  const title = value.trim();
  if (title.length === 0 || title.length > MAX_TITLE_LENGTH) {
    throw invalid(
      "title",
      `ожидается непустая строка до ${MAX_TITLE_LENGTH} символов.`
    );
  }
  return title;
}

export function cleanDescription(value: unknown): string {
  if (typeof value !== "string") {
    throw invalid("description", "ожидается строка.");
  }
  const description = value.trim();
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw invalid(
      "description",
      `длина не должна превышать ${MAX_DESCRIPTION_LENGTH} символов.`
    );
  }
  return description;
}

export function cleanContent(value: unknown): string {
  if (typeof value !== "string") {
    throw invalid("content", "ожидается строка.");
  }
  if (value.length > MAX_KNOWLEDGE_CONTENT_LENGTH) {
    throw invalid(
      "content",
      `длина не должна превышать ${MAX_KNOWLEDGE_CONTENT_LENGTH} символов.`
    );
  }
  return value;
}

export function cleanSource(value: unknown): string {
  if (typeof value !== "string") {
    throw invalid("source", "ожидается строка.");
  }
  const source = value.trim();
  if (source.length === 0 || source.length > MAX_SOURCE_LENGTH) {
    throw invalid(
      "source",
      `ожидается непустая строка до ${MAX_SOURCE_LENGTH} символов.`
    );
  }
  return source;
}

export function cleanTags(value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw invalid("tags", "ожидается массив строк.");
  }
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      throw invalid("tags", "ожидается массив строк.");
    }
    const tag = item.trim();
    if (tag.length === 0) {
      continue;
    }
    if (tag.length > MAX_TAG_LENGTH) {
      throw invalid("tags", `тег длиннее ${MAX_TAG_LENGTH} символов.`);
    }
    const key = tag.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    tags.push(tag);
    if (tags.length > MAX_TAGS) {
      throw invalid("tags", `не более ${MAX_TAGS} тегов.`);
    }
  }
  return tags;
}

export function cleanStringList(value: unknown, field: string): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw invalid(field, "ожидается массив строк.");
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      throw invalid(field, "ожидается массив строк.");
    }
    const trimmed = item.trim();
    if (trimmed.length === 0) {
      continue;
    }
    if (trimmed.length > MAX_LIST_ITEM_LENGTH) {
      throw invalid(
        field,
        `элемент длиннее ${MAX_LIST_ITEM_LENGTH} символов.`
      );
    }
    if (seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length > MAX_LIST_ITEMS) {
      throw invalid(field, `не более ${MAX_LIST_ITEMS} элементов.`);
    }
  }
  return result;
}

export function cleanAuthor(value: unknown, fallback: string): string {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "string") {
    throw invalid("author", "ожидается строка.");
  }
  const author = value.trim();
  if (author.length === 0) {
    return fallback;
  }
  if (author.length > MAX_AUTHOR_LENGTH) {
    throw invalid("author", `длина не должна превышать ${MAX_AUTHOR_LENGTH} символов.`);
  }
  return author;
}

export function cleanSummary(value: unknown, fallback: string): string {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "string") {
    throw invalid("summary", "ожидается строка.");
  }
  const summary = value.trim();
  if (summary.length === 0) {
    return fallback;
  }
  if (summary.length > MAX_SUMMARY_LENGTH) {
    throw invalid(
      "summary",
      `длина не должна превышать ${MAX_SUMMARY_LENGTH} символов.`
    );
  }
  return summary;
}

export function generateRecordId(
  kind: KnowledgeKind,
  isTaken: (id: string) => boolean
): string {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = `${kind}-${randomUUID()}`;
    if (!isTaken(candidate)) {
      return candidate;
    }
  }
  throw new KnowledgeError(
    KnowledgeErrorCode.InvalidInput,
    "Не удалось сгенерировать уникальный id записи."
  );
}

/** Создаёт новый id на основе исходного: <id>-copy, <id>-copy-2, ... */
export function createCopyId(
  sourceId: string,
  isTaken: (id: string) => boolean
): string {
  for (let attempt = 1; attempt <= 1_000; attempt += 1) {
    const suffix = attempt === 1 ? "-copy" : `-copy-${attempt}`;
    const maxBaseLength = 80 - suffix.length;
    const base =
      sourceId.length > maxBaseLength
        ? sourceId.slice(0, maxBaseLength)
        : sourceId;
    const candidate = `${base}${suffix}`;
    if (!isTaken(candidate)) {
      return candidate;
    }
  }
  throw new KnowledgeError(
    KnowledgeErrorCode.InvalidInput,
    "Не удалось подобрать свободный id для копии записи."
  );
}

export function cloneRecord(record: KnowledgeRecord): KnowledgeRecord {
  return {
    ...record,
    tags: [...record.tags],
    ...(record.links ? { links: [...record.links] } : {}),
    ...(record.tools ? { tools: [...record.tools] } : {})
  };
}

/** Файл записи: запись целиком плюс версия схемы для будущих миграций. */
export function serializeRecordFile(record: KnowledgeRecord): unknown {
  return {
    schemaVersion: KNOWLEDGE_SCHEMA_VERSION,
    ...record
  };
}

export interface ParseStoredRecordOptions {
  fileId: string;
  layer: KnowledgeLayer;
  file: string;
  now: Date;
}

export interface ParseStoredRecordResult {
  record: KnowledgeRecord | null;
  migrated: boolean;
  issues: KnowledgeIssue[];
}

function isValidTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !Number.isNaN(Date.parse(value))
  );
}

function normalizeTimestamp(value: string): string {
  return new Date(value).toISOString();
}

function normalizeStoredTags(values: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const tag = value.trim();
    if (tag.length === 0) {
      continue;
    }
    const key = tag.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(tag);
  }
  return result;
}

function normalizeStoredStringList(values: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/**
 * Разбирает файл записи. Поддерживает миграцию записей схемы v0:
 * отсутствующие id/layer выводятся из имени файла и каталога, а недостающие
 * description/tags/status/scope/source/version/timestamps получают значения
 * по умолчанию. Для app base запись нормализуется только в памяти.
 */
export function parseStoredRecord(
  raw: unknown,
  options: ParseStoredRecordOptions
): ParseStoredRecordResult {
  const issues: KnowledgeIssue[] = [];
  const fail = (
    code: string,
    message: string,
    recordId?: string,
    details?: Record<string, unknown>
  ): ParseStoredRecordResult => {
    issues.push({
      code,
      severity: "error",
      message,
      layer: options.layer,
      file: options.file,
      ...(recordId ? { recordId } : {}),
      ...(details ? { details } : {})
    });
    return { record: null, migrated: false, issues };
  };

  if (!isPlainObject(raw)) {
    return fail("schema-invalid", "Файл записи должен содержать JSON-объект.");
  }

  let migrated = false;
  let schemaVersion = 0;
  if (raw.schemaVersion !== undefined) {
    if (
      typeof raw.schemaVersion !== "number" ||
      !Number.isInteger(raw.schemaVersion) ||
      raw.schemaVersion < 0
    ) {
      return fail("schema-invalid", "Некорректная версия схемы записи.");
    }
    schemaVersion = raw.schemaVersion;
    if (schemaVersion > KNOWLEDGE_SCHEMA_VERSION) {
      return fail(
        "unsupported-schema",
        `Версия схемы записи ${schemaVersion} новее поддерживаемой ${KNOWLEDGE_SCHEMA_VERSION}.`
      );
    }
    if (schemaVersion < KNOWLEDGE_SCHEMA_VERSION) {
      migrated = true;
    }
  } else {
    migrated = true;
  }

  let id: string;
  if (raw.id === undefined) {
    if (!KNOWLEDGE_RECORD_ID_PATTERN.test(options.fileId)) {
      return fail("schema-invalid", "Имя файла не подходит для id записи.");
    }
    id = options.fileId;
    migrated = true;
  } else if (
    typeof raw.id === "string" &&
    KNOWLEDGE_RECORD_ID_PATTERN.test(raw.id)
  ) {
    id = raw.id;
    if (id !== options.fileId) {
      return fail(
        "schema-invalid",
        `id записи «${id}» не совпадает с именем файла «${options.fileId}.json».`,
        id,
        { fileId: options.fileId }
      );
    }
  } else {
    return fail("schema-invalid", "Некорректный id записи.");
  }

  if (raw.layer === undefined) {
    migrated = true;
  } else if (raw.layer !== options.layer) {
    return fail(
      "schema-invalid",
      `Слой записи «${String(raw.layer)}» не совпадает с каталогом «${options.layer}».`,
      id
    );
  }

  if (!isKnowledgeKind(raw.kind)) {
    return fail(
      "schema-invalid",
      "Отсутствует или неверен kind записи (skill/knowledge/memory).",
      id
    );
  }
  const kind = raw.kind;

  if (typeof raw.title !== "string" || raw.title.trim().length === 0) {
    return fail("schema-invalid", "Отсутствует или пуст title записи.", id);
  }
  const title = raw.title.trim();

  let description: string;
  if (raw.description === undefined) {
    description = "";
    migrated = true;
  } else if (typeof raw.description === "string") {
    description = raw.description.trim();
  } else {
    return fail("schema-invalid", "description должен быть строкой.", id);
  }

  let scope: KnowledgeScope;
  if (raw.scope === undefined) {
    scope = "global";
    migrated = true;
  } else if (isKnowledgeScope(raw.scope)) {
    scope = raw.scope;
  } else {
    return fail(
      "schema-invalid",
      "scope должен быть global/workspace/tab/module/session.",
      id
    );
  }

  let scopeId: string | undefined;
  if (raw.scopeId !== undefined && raw.scopeId !== null) {
    if (typeof raw.scopeId !== "string") {
      return fail("schema-invalid", "scopeId должен быть строкой.", id);
    }
    const trimmed = raw.scopeId.trim();
    if (trimmed.length > 0) {
      scopeId = trimmed;
    }
  }
  if (scope === "global" && scopeId !== undefined) {
    scopeId = undefined;
    migrated = true;
  }

  let tags: string[];
  if (raw.tags === undefined) {
    tags = [];
    migrated = true;
  } else if (
    !Array.isArray(raw.tags) ||
    raw.tags.some((tag) => typeof tag !== "string")
  ) {
    return fail("schema-invalid", "tags должен быть массивом строк.", id);
  } else {
    tags = normalizeStoredTags(raw.tags as string[]);
    if (tags.length !== raw.tags.length) {
      migrated = true;
    }
  }

  let status: KnowledgeStatus;
  if (raw.status === undefined) {
    status = "active";
    migrated = true;
  } else if (isKnowledgeStatus(raw.status)) {
    status = raw.status;
  } else {
    return fail(
      "schema-invalid",
      "status должен быть active/proposed/archived.",
      id
    );
  }

  if (typeof raw.content !== "string") {
    return fail("schema-invalid", "Отсутствует content записи.", id);
  }
  const content = raw.content;

  let source: string;
  if (raw.source === undefined) {
    source = defaultRecordSource(options.layer);
    migrated = true;
  } else if (typeof raw.source === "string" && raw.source.trim().length > 0) {
    source = raw.source.trim();
  } else {
    return fail("schema-invalid", "source должен быть непустой строкой.", id);
  }

  let version: number;
  if (raw.version === undefined) {
    version = 1;
    migrated = true;
  } else if (
    typeof raw.version === "number" &&
    Number.isInteger(raw.version) &&
    raw.version >= 1
  ) {
    version = raw.version;
  } else {
    return fail(
      "schema-invalid",
      "version должен быть целым числом >= 1.",
      id
    );
  }

  const fallbackIso = options.now.toISOString();
  let createdAt: string;
  if (raw.createdAt === undefined) {
    createdAt = isValidTimestamp(raw.updatedAt)
      ? normalizeTimestamp(raw.updatedAt)
      : fallbackIso;
    migrated = true;
  } else if (isValidTimestamp(raw.createdAt)) {
    createdAt = normalizeTimestamp(raw.createdAt);
  } else {
    return fail(
      "schema-invalid",
      "createdAt должен быть корректной датой ISO.",
      id
    );
  }

  let updatedAt: string;
  if (raw.updatedAt === undefined) {
    updatedAt = createdAt;
    migrated = true;
  } else if (isValidTimestamp(raw.updatedAt)) {
    updatedAt = normalizeTimestamp(raw.updatedAt);
  } else {
    return fail(
      "schema-invalid",
      "updatedAt должен быть корректной датой ISO.",
      id
    );
  }

  let links: string[] | undefined;
  if (raw.links !== undefined && raw.links !== null) {
    if (
      !Array.isArray(raw.links) ||
      raw.links.some((item) => typeof item !== "string")
    ) {
      return fail("schema-invalid", "links должен быть массивом строк.", id);
    }
    const normalized = normalizeStoredStringList(raw.links as string[]);
    if (normalized.length > 0) {
      links = normalized;
    } else {
      migrated = true;
    }
  }

  let tools: string[] | undefined;
  if (raw.tools !== undefined && raw.tools !== null) {
    if (
      !Array.isArray(raw.tools) ||
      raw.tools.some((item) => typeof item !== "string")
    ) {
      return fail("schema-invalid", "tools должен быть массивом строк.", id);
    }
    const normalized = normalizeStoredStringList(raw.tools as string[]);
    if (normalized.length > 0) {
      tools = normalized;
    } else {
      migrated = true;
    }
  }

  let baseId: string | undefined;
  let baseVersion: number | undefined;
  if (options.layer === "app_overrides") {
    if (raw.baseId === undefined) {
      baseId = id;
      migrated = true;
    } else if (
      typeof raw.baseId === "string" &&
      KNOWLEDGE_RECORD_ID_PATTERN.test(raw.baseId)
    ) {
      baseId = raw.baseId;
    } else {
      return fail("schema-invalid", "baseId должен быть корректным id.", id);
    }
    if (baseId !== id) {
      return fail(
        "schema-invalid",
        "Для app_overrides baseId должен совпадать с id записи.",
        id,
        { baseId }
      );
    }
    if (raw.baseVersion === undefined) {
      baseVersion = 0;
      migrated = true;
    } else if (
      typeof raw.baseVersion === "number" &&
      Number.isInteger(raw.baseVersion) &&
      raw.baseVersion >= 0
    ) {
      baseVersion = raw.baseVersion;
    } else {
      return fail(
        "schema-invalid",
        "baseVersion должен быть целым числом >= 0.",
        id
      );
    }
  } else if (raw.baseId !== undefined || raw.baseVersion !== undefined) {
    migrated = true;
  }

  const record: KnowledgeRecord = {
    id,
    layer: options.layer,
    kind,
    title,
    description,
    scope,
    ...(scopeId !== undefined ? { scopeId } : {}),
    tags,
    status,
    content,
    source,
    version,
    createdAt,
    updatedAt,
    ...(links !== undefined ? { links } : {}),
    ...(tools !== undefined ? { tools } : {}),
    ...(baseId !== undefined && baseVersion !== undefined
      ? { baseId, baseVersion }
      : {})
  };

  return { record, migrated, issues };
}

function isRecordObject(value: unknown): value is KnowledgeRecord {
  if (!isPlainObject(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    isKnowledgeLayer(value.layer) &&
    isKnowledgeKind(value.kind) &&
    typeof value.title === "string" &&
    typeof value.description === "string" &&
    isKnowledgeScope(value.scope) &&
    (value.scopeId === undefined || typeof value.scopeId === "string") &&
    Array.isArray(value.tags) &&
    isKnowledgeStatus(value.status) &&
    typeof value.content === "string" &&
    typeof value.source === "string" &&
    typeof value.version === "number" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isPromoteDetails(value: unknown): value is KnowledgePromoteDetails {
  return (
    isPlainObject(value) &&
    isKnowledgeLayer(value.fromLayer) &&
    typeof value.sourceId === "string" &&
    typeof value.sourceVersion === "number" &&
    isEditableLayer(value.toLayer) &&
    typeof value.targetId === "string" &&
    (value.mode === "copy" || value.mode === "move")
  );
}

export function parseStoredProposal(raw: unknown): KnowledgeProposal | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.id !== "string" ||
    typeof raw.recordId !== "string" ||
    typeof raw.createdAt !== "string" ||
    typeof raw.author !== "string"
  ) {
    return null;
  }
  if (
    !isProposalAction(raw.action) ||
    !isProposalOrigin(raw.origin) ||
    !isEditableLayer(raw.layer) ||
    !isProposalStatus(raw.status)
  ) {
    return null;
  }
  const before =
    raw.before === null
      ? null
      : isRecordObject(raw.before)
        ? raw.before
        : undefined;
  const after =
    raw.after === null
      ? null
      : isRecordObject(raw.after)
        ? raw.after
        : undefined;
  if (before === undefined || after === undefined || !isPlainObject(raw.diff)) {
    return null;
  }
  return {
    id: raw.id,
    action: raw.action,
    origin: raw.origin,
    layer: raw.layer,
    recordId: raw.recordId,
    expectedVersion:
      typeof raw.expectedVersion === "number" ? raw.expectedVersion : null,
    expectedBaseVersion:
      typeof raw.expectedBaseVersion === "number"
        ? raw.expectedBaseVersion
        : null,
    before,
    after,
    diff: raw.diff as unknown as KnowledgeDiff,
    summary: typeof raw.summary === "string" ? raw.summary : "",
    author: raw.author,
    createdAt: raw.createdAt,
    status: raw.status,
    ...(typeof raw.revisionId === "string"
      ? { revisionId: raw.revisionId }
      : {}),
    ...(Array.isArray(raw.revisionIds)
      ? {
          revisionIds: raw.revisionIds.filter(
            (item): item is string => typeof item === "string"
          )
        }
      : {}),
    ...(typeof raw.appliedAt === "string" ? { appliedAt: raw.appliedAt } : {}),
    ...(typeof raw.appliedBy === "string" ? { appliedBy: raw.appliedBy } : {}),
    ...(typeof raw.rejectedAt === "string"
      ? { rejectedAt: raw.rejectedAt }
      : {}),
    ...(typeof raw.rejectedBy === "string"
      ? { rejectedBy: raw.rejectedBy }
      : {}),
    ...(typeof raw.rejectReason === "string"
      ? { rejectReason: raw.rejectReason }
      : {}),
    ...(typeof raw.conflictReason === "string"
      ? { conflictReason: raw.conflictReason }
      : {}),
    ...(typeof raw.revertOfRevisionId === "string"
      ? { revertOfRevisionId: raw.revertOfRevisionId }
      : {}),
    ...(isPromoteDetails(raw.promote) ? { promote: raw.promote } : {})
  };
}

export function parseStoredRevision(raw: unknown): KnowledgeRevision | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.id !== "string" ||
    typeof raw.recordId !== "string" ||
    typeof raw.author !== "string" ||
    typeof raw.createdAt !== "string" ||
    typeof raw.proposalId !== "string"
  ) {
    return null;
  }
  if (
    !isProposalAction(raw.action) ||
    !isEditableLayer(raw.layer) ||
    !isProposalOrigin(raw.origin)
  ) {
    return null;
  }
  const before =
    raw.before === null
      ? null
      : isRecordObject(raw.before)
        ? raw.before
        : undefined;
  const after =
    raw.after === null
      ? null
      : isRecordObject(raw.after)
        ? raw.after
        : undefined;
  if (before === undefined || after === undefined) {
    return null;
  }
  return {
    id: raw.id,
    recordId: raw.recordId,
    layer: raw.layer,
    action: raw.action,
    before,
    after,
    author: raw.author,
    approvedBy: typeof raw.approvedBy === "string" ? raw.approvedBy : "user",
    createdAt: raw.createdAt,
    proposalId: raw.proposalId,
    summary: typeof raw.summary === "string" ? raw.summary : "",
    origin: raw.origin,
    ...(typeof raw.originRevisionId === "string"
      ? { originRevisionId: raw.originRevisionId }
      : {})
  };
}
