import type {
  KnowledgeAuditIssue,
  KnowledgeAuditOptions,
  KnowledgeAuditReport,
  KnowledgeIssue,
  KnowledgeLayerData,
  KnowledgeProposal,
  KnowledgeRecord
} from "./knowledge-types.js";

const DAY_MS = 86_400_000;

export interface AuditKnowledgeInput {
  layers: KnowledgeLayerData;
  effective: KnowledgeRecord[];
  proposals: KnowledgeProposal[];
  loadIssues: KnowledgeIssue[];
  now: Date;
  options?: KnowledgeAuditOptions;
}

function normalizedContent(record: KnowledgeRecord): string {
  return record.content.replace(/\s+/g, " ").trim().toLowerCase();
}

function makeIssue(
  code: string,
  severity: "error" | "warning",
  message: string,
  extra: Partial<KnowledgeAuditIssue> = {}
): KnowledgeAuditIssue {
  return { ...extra, code, severity, message };
}

/**
 * Аудит только читает состояние и возвращает предупреждения; данные
 * автоматически не удаляются и не исправляются.
 */
export function auditKnowledge(input: AuditKnowledgeInput): KnowledgeAuditReport {
  const options = input.options ?? {};
  const { layers, effective, now } = input;
  const issues: KnowledgeAuditIssue[] = [];

  for (const loadIssue of input.loadIssues) {
    issues.push({ ...loadIssue });
  }

  for (const record of effective) {
    if (
      record.scope !== "global" &&
      (record.scopeId === undefined || record.scopeId.length === 0)
    ) {
      issues.push(
        makeIssue(
          "invalid-scope",
          "warning",
          `Запись «${record.id}» имеет область ${record.scope} без scopeId и не попадёт в контекстный поиск.`,
          {
            recordId: record.id,
            layer: record.layer,
            details: { scope: record.scope }
          }
        )
      );
    }
  }

  const contentGroups = new Map<string, KnowledgeRecord[]>();
  for (const record of effective) {
    const normalized = normalizedContent(record);
    if (normalized.length === 0) {
      continue;
    }
    const group = contentGroups.get(normalized) ?? [];
    group.push(record);
    contentGroups.set(normalized, group);
  }
  for (const group of contentGroups.values()) {
    if (group.length < 2) {
      continue;
    }
    const ids = [...new Set(group.map((record) => record.id))];
    if (ids.length < 2) {
      continue;
    }
    issues.push(
      makeIssue(
        "duplicate-content",
        "warning",
        `Одинаковый текст у записей: ${group
          .map((record) => `${record.layer}:${record.id}`)
          .join(", ")}.`,
        {
          recordId: ids[0],
          details: { ids, layers: group.map((record) => record.layer) }
        }
      )
    );
  }

  const titleGroups = new Map<string, KnowledgeRecord[]>();
  for (const record of effective) {
    const key = `${record.layer}|${record.kind}|${record.title.trim().toLowerCase()}`;
    const group = titleGroups.get(key) ?? [];
    group.push(record);
    titleGroups.set(key, group);
  }
  for (const group of titleGroups.values()) {
    if (group.length < 2) {
      continue;
    }
    const ids = group.map((record) => record.id);
    const contents = new Set(group.map(normalizedContent));
    const first = group[0];
    if (contents.size > 1) {
      issues.push(
        makeIssue(
          "conflict-title",
          "warning",
          `Конфликт: одинаковый заголовок «${first.title}» в слое ${first.layer} у записей ${ids.join(", ")}.`,
          {
            recordId: first.id,
            layer: first.layer,
            details: { ids, title: first.title }
          }
        )
      );
    } else {
      issues.push(
        makeIssue(
          "duplicate-title",
          "warning",
          `Одинаковый заголовок и текст «${first.title}» в слое ${first.layer} у записей ${ids.join(", ")}.`,
          {
            recordId: first.id,
            layer: first.layer,
            details: { ids, title: first.title }
          }
        )
      );
    }
  }

  const idGroups = new Map<string, KnowledgeRecord[]>();
  for (const record of effective) {
    const group = idGroups.get(record.id) ?? [];
    group.push(record);
    idGroups.set(record.id, group);
  }
  for (const [id, group] of idGroups) {
    const layerSet = new Set(group.map((record) => record.layer));
    if (layerSet.size < 2) {
      continue;
    }
    const onlyAppPairing = [...layerSet].every(
      (layer) => layer === "app" || layer === "app_overrides"
    );
    if (onlyAppPairing) {
      continue;
    }
    issues.push(
      makeIssue(
        "id-conflict",
        "warning",
        `Идентификатор «${id}» встречается в нескольких слоях: ${[...layerSet].join(", ")}.`,
        { recordId: id, details: { layers: [...layerSet] } }
      )
    );
  }

  const knownIds = new Set(effective.map((record) => record.id));
  for (const record of effective) {
    if (!record.links || record.links.length === 0) {
      continue;
    }
    const missing = record.links.filter((link) => !knownIds.has(link));
    if (missing.length > 0) {
      issues.push(
        makeIssue(
          "broken-link",
          "warning",
          `Запись «${record.id}» ссылается на отсутствующие записи: ${missing.join(", ")}.`,
          {
            recordId: record.id,
            layer: record.layer,
            details: { links: missing }
          }
        )
      );
    }
  }

  if (options.tools) {
    const toolSet = new Set(options.tools);
    for (const record of effective) {
      if (!record.tools || record.tools.length === 0) {
        continue;
      }
      const missing = record.tools.filter((tool) => !toolSet.has(tool));
      if (missing.length > 0) {
        issues.push(
          makeIssue(
            "unknown-tool",
            "warning",
            `Запись «${record.id}» упоминает недоступные инструменты: ${missing.join(", ")}.`,
            {
              recordId: record.id,
              layer: record.layer,
              details: { tools: missing }
            }
          )
        );
      }
    }
  }

  for (const override of layers.app_overrides.values()) {
    const baseId = override.baseId ?? override.id;
    const base = layers.app.get(baseId);
    if (!base) {
      issues.push(
        makeIssue(
          "stale-override",
          "warning",
          `Переопределение «${override.id}» ссылается на отсутствующую базовую запись app «${baseId}».`,
          {
            recordId: override.id,
            layer: "app_overrides",
            details: { reason: "missing-base", baseId }
          }
        )
      );
      continue;
    }
    if (override.baseVersion !== base.version) {
      issues.push(
        makeIssue(
          "stale-override",
          "warning",
          `Переопределение «${override.id}» основано на версии ${override.baseVersion ?? "—"} базовой записи, текущая версия ${base.version}.`,
          {
            recordId: override.id,
            layer: "app_overrides",
            details: {
              reason: "base-version-mismatch",
              baseId,
              baseVersion: override.baseVersion ?? null,
              currentBaseVersion: base.version
            }
          }
        )
      );
    }
  }

  const maxAgeDays = options.maxAgeDays ?? 365;
  if (maxAgeDays > 0) {
    const maxAgeMs = maxAgeDays * DAY_MS;
    for (const record of effective) {
      if (record.layer === "app") {
        continue;
      }
      const updatedAt = Date.parse(record.updatedAt);
      if (Number.isNaN(updatedAt)) {
        continue;
      }
      const ageMs = now.getTime() - updatedAt;
      if (ageMs > maxAgeMs) {
        issues.push(
          makeIssue(
            "stale-record",
            "warning",
            `Запись «${record.id}» не обновлялась более ${maxAgeDays} дн.`,
            {
              recordId: record.id,
              layer: record.layer,
              details: {
                updatedAt: record.updatedAt,
                ageDays: Math.floor(ageMs / DAY_MS)
              }
            }
          )
        );
      }
    }
  }

  const staleProposalDays = options.staleProposalDays ?? 14;
  if (staleProposalDays > 0) {
    const maxAgeMs = staleProposalDays * DAY_MS;
    for (const proposal of input.proposals) {
      if (proposal.status !== "pending") {
        continue;
      }
      const createdAt = Date.parse(proposal.createdAt);
      if (Number.isNaN(createdAt)) {
        continue;
      }
      if (now.getTime() - createdAt > maxAgeMs) {
        issues.push(
          makeIssue(
            "stale-proposal",
            "warning",
            `Предложение ${proposal.id} ожидает решения более ${staleProposalDays} дн.`,
            {
              recordId: proposal.recordId,
              layer: proposal.layer,
              details: {
                proposalId: proposal.id,
                createdAt: proposal.createdAt
              }
            }
          )
        );
      }
    }
  }

  issues.sort(
    (a, b) =>
      a.code.localeCompare(b.code) ||
      (a.recordId ?? "").localeCompare(b.recordId ?? "") ||
      (a.file ?? "").localeCompare(b.file ?? "")
  );

  const counts = { active: 0, proposed: 0, archived: 0 };
  for (const record of effective) {
    counts[record.status] += 1;
  }
  const byCode: Record<string, number> = {};
  let errors = 0;
  let warnings = 0;
  for (const issue of issues) {
    byCode[issue.code] = (byCode[issue.code] ?? 0) + 1;
    if (issue.severity === "error") {
      errors += 1;
    } else {
      warnings += 1;
    }
  }

  return {
    generatedAt: now.toISOString(),
    recordCount: effective.length,
    counts,
    issues,
    summary: { errors, warnings, byCode }
  };
}
