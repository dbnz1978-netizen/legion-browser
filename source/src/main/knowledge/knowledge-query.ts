import type {
  KnowledgeContext,
  KnowledgeFilterOptions,
  KnowledgeIndexEntry,
  KnowledgeKind,
  KnowledgeRecord,
  KnowledgeScope,
  KnowledgeSearchInput,
  KnowledgeSearchResult
} from "./knowledge-types.js";

const kindOrder: Record<KnowledgeKind, number> = {
  skill: 0,
  knowledge: 1,
  memory: 2
};

function contextValue(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Значение scopeId для области из текущего контекста. */
export function contextScopeId(
  scope: KnowledgeScope,
  context: KnowledgeContext | undefined
): string | undefined {
  if (!context) {
    return undefined;
  }
  switch (scope) {
    case "global":
      return undefined;
    case "workspace":
      return contextValue(context.workspaceId);
    case "tab":
      return contextValue(context.tabId);
    case "module":
      return contextValue(context.moduleId);
    case "session":
      return contextValue(context.sessionId);
  }
}

/**
 * Область памяти агента по умолчанию — самый конкретный доступный контекст:
 * session, затем tab, затем module. Глобальная память требует явного scope.
 */
export function defaultAgentScope(
  context: KnowledgeContext | undefined
): { scope: "session" | "tab" | "module"; scopeId: string } | null {
  if (!context) {
    return null;
  }
  const sessionId = contextValue(context.sessionId);
  if (sessionId) {
    return { scope: "session", scopeId: sessionId };
  }
  const tabId = contextValue(context.tabId);
  if (tabId) {
    return { scope: "tab", scopeId: tabId };
  }
  const moduleId = contextValue(context.moduleId);
  if (moduleId) {
    return { scope: "module", scopeId: moduleId };
  }
  return null;
}

export function recordMatchesContext(
  record: KnowledgeRecord,
  context: KnowledgeContext | undefined
): boolean {
  if (!context) {
    return true;
  }
  if (record.scope === "global") {
    return true;
  }
  const expected = contextScopeId(record.scope, context);
  return (
    expected !== undefined &&
    record.scopeId !== undefined &&
    record.scopeId === expected
  );
}

export function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase();
}

export function matchesKnowledgeFilters(
  record: KnowledgeRecord,
  filter: KnowledgeFilterOptions
): boolean {
  if (
    filter.layers &&
    filter.layers.length > 0 &&
    !filter.layers.includes(record.layer)
  ) {
    return false;
  }
  if (
    filter.kinds &&
    filter.kinds.length > 0 &&
    !filter.kinds.includes(record.kind)
  ) {
    return false;
  }
  if (filter.tags && filter.tags.length > 0) {
    const recordTags = new Set(record.tags.map(normalizeTag));
    const required = filter.tags.map(normalizeTag);
    if (!required.every((tag) => recordTags.has(tag))) {
      return false;
    }
  }
  if (filter.scope !== undefined && record.scope !== filter.scope) {
    return false;
  }
  if (filter.scopeId !== undefined && record.scopeId !== filter.scopeId) {
    return false;
  }
  if (!recordMatchesContext(record, filter.context)) {
    return false;
  }
  return true;
}

export function toIndexEntry(record: KnowledgeRecord): KnowledgeIndexEntry {
  return {
    id: record.id,
    layer: record.layer,
    kind: record.kind,
    title: record.title,
    description: record.description,
    scope: record.scope,
    ...(record.scopeId !== undefined ? { scopeId: record.scopeId } : {}),
    tags: [...record.tags],
    status: record.status,
    version: record.version,
    updatedAt: record.updatedAt,
    ...(record.baseId !== undefined ? { baseId: record.baseId } : {}),
    ...(record.baseVersion !== undefined
      ? { baseVersion: record.baseVersion }
      : {})
  };
}

export function tokenize(text: string): string[] {
  const matches = text.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!matches) {
    return [];
  }
  return [...new Set(matches)];
}

function scoreRecord(record: KnowledgeRecord, tokens: string[]): number {
  const title = record.title.toLowerCase();
  const description = record.description.toLowerCase();
  const tags = record.tags.join(" ").toLowerCase();
  const id = record.id.toLowerCase();
  const content = record.content.toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (title.includes(token)) {
      score += 6;
    }
    if (tags.includes(token)) {
      score += 4;
    }
    if (description.includes(token)) {
      score += 3;
    }
    if (id.includes(token)) {
      score += 2;
    }
    if (content.includes(token)) {
      score += 1;
    }
  }
  return score;
}

export function createSnippet(
  record: KnowledgeRecord,
  tokens: string[],
  maxLength = 240
): string {
  const content = record.content;
  const lower = content.toLowerCase();
  let firstMatch = -1;
  for (const token of tokens) {
    if (token.length === 0) {
      continue;
    }
    const found = lower.indexOf(token);
    if (found >= 0 && (firstMatch < 0 || found < firstMatch)) {
      firstMatch = found;
    }
  }
  let snippet: string;
  if (firstMatch >= 0) {
    const start = Math.max(0, firstMatch - Math.floor(maxLength / 3));
    const end = Math.min(content.length, start + maxLength);
    snippet =
      (start > 0 ? "…" : "") +
      content.slice(start, end) +
      (end < content.length ? "…" : "");
  } else {
    const base =
      record.description.trim().length > 0 ? record.description : content;
    snippet =
      base.slice(0, maxLength) + (base.length > maxLength ? "…" : "");
  }
  return snippet.replace(/\s+/g, " ").trim();
}

export function clampLimit(
  value: number | undefined,
  fallback: number,
  max: number
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(1, Math.min(max, Math.floor(value)));
}

export function compareIndexEntries(
  a: KnowledgeIndexEntry,
  b: KnowledgeIndexEntry
): number {
  const byKind = kindOrder[a.kind] - kindOrder[b.kind];
  if (byKind !== 0) {
    return byKind;
  }
  const byTitle = a.title.localeCompare(b.title, "ru");
  if (byTitle !== 0) {
    return byTitle;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Поиск по уже отфильтрованным по статусу записям. Текст ищется по title,
 * description, tags, id и content; теги в фильтре соединяются по AND.
 */
export function searchKnowledgeRecords(
  records: KnowledgeRecord[],
  input: KnowledgeSearchInput
): KnowledgeSearchResult[] {
  const tokens = tokenize(input.query ?? "");
  const results: KnowledgeSearchResult[] = [];
  for (const record of records) {
    if (!matchesKnowledgeFilters(record, input)) {
      continue;
    }
    const score = tokens.length > 0 ? scoreRecord(record, tokens) : 0;
    if (tokens.length > 0 && score === 0) {
      continue;
    }
    const entry = toIndexEntry(record);
    results.push({
      ...entry,
      score,
      snippet: createSnippet(record, tokens)
    });
  }
  results.sort((a, b) => {
    if (tokens.length > 0 && b.score !== a.score) {
      return b.score - a.score;
    }
    const byUpdated = b.updatedAt.localeCompare(a.updatedAt);
    if (byUpdated !== 0) {
      return byUpdated;
    }
    const byKind = kindOrder[a.kind] - kindOrder[b.kind];
    if (byKind !== 0) {
      return byKind;
    }
    const byTitle = a.title.localeCompare(b.title, "ru");
    if (byTitle !== 0) {
      return byTitle;
    }
    return a.id.localeCompare(b.id);
  });
  return results.slice(0, clampLimit(input.limit, 10, 50));
}
