import { randomUUID } from "node:crypto";
import { KnowledgeError, KnowledgeErrorCode } from "./knowledge-errors.js";
import {
  cloneRecord,
  isEditableLayer,
  isKnowledgeLayer
} from "./knowledge-schema.js";
import type { KnowledgeStore } from "./knowledge-store.js";
import {
  KNOWLEDGE_LAYERS,
  type EditableKnowledgeLayer,
  type KnowledgePromoteDetails,
  type KnowledgeProposal,
  type KnowledgeRecord,
  type KnowledgeRevision
} from "./knowledge-types.js";

export interface ApplyKnowledgeProposalOptions {
  nowIso: string;
  approvedBy: string;
}

function buildAppliedRecord(
  after: KnowledgeRecord,
  layer: EditableKnowledgeLayer,
  id: string,
  version: number,
  createdAt: string,
  updatedAt: string
): KnowledgeRecord {
  const record: KnowledgeRecord = {
    id,
    layer,
    kind: after.kind,
    title: after.title,
    description: after.description,
    scope: after.scope,
    ...(after.scopeId !== undefined ? { scopeId: after.scopeId } : {}),
    tags: [...after.tags],
    status: after.status,
    content: after.content,
    source: after.source,
    version,
    createdAt,
    updatedAt,
    ...(after.links && after.links.length > 0
      ? { links: [...after.links] }
      : {}),
    ...(after.tools && after.tools.length > 0
      ? { tools: [...after.tools] }
      : {})
  };
  if (layer === "app_overrides") {
    if (after.baseId === undefined || after.baseVersion === undefined) {
      throw new KnowledgeError(
        KnowledgeErrorCode.ProposalConflict,
        "Предложение не содержит baseId/baseVersion для app_overrides."
      );
    }
    record.baseId = after.baseId;
    record.baseVersion = after.baseVersion;
  }
  return record;
}

function idTakenForApply(
  store: KnowledgeStore,
  layer: EditableKnowledgeLayer,
  id: string,
  promote: KnowledgePromoteDetails | undefined
): boolean {
  if (layer === "app_overrides") {
    return store.layers.user.has(id) || store.layers.agent.has(id);
  }
  for (const candidateLayer of KNOWLEDGE_LAYERS) {
    if (!store.layers[candidateLayer].has(id)) {
      continue;
    }
    if (
      promote &&
      promote.mode === "move" &&
      promote.fromLayer === candidateLayer &&
      promote.sourceId === id &&
      candidateLayer !== "app"
    ) {
      continue;
    }
    return true;
  }
  return false;
}

async function failProposal(
  store: KnowledgeStore,
  proposal: KnowledgeProposal,
  reason: string
): Promise<never> {
  proposal.status = "conflict";
  proposal.conflictReason = reason;
  await store.saveProposal(proposal);
  throw new KnowledgeError(KnowledgeErrorCode.ProposalConflict, reason, {
    proposalId: proposal.id
  });
}

/**
 * Применяет pending-предложение: проверяет версии, пишет запись(и),
 * ревизии и переводит предложение в applied. При конфликте предложение
 * помечается conflict и выбрасывается KNOWLEDGE_PROPOSAL_CONFLICT.
 */
export async function applyKnowledgeProposal(
  store: KnowledgeStore,
  proposal: KnowledgeProposal,
  options: ApplyKnowledgeProposalOptions
): Promise<void> {
  const { nowIso, approvedBy } = options;
  const layer = proposal.layer;
  if (!isEditableLayer(layer)) {
    return failProposal(
      store,
      proposal,
      "Целевой слой доступен только для чтения."
    );
  }
  const fail = (reason: string): Promise<never> =>
    failProposal(store, proposal, reason);
  const targetMap = store.layers[layer];
  const target = targetMap.get(proposal.recordId);
  const promote = proposal.promote;

  let sourceRecord: KnowledgeRecord | undefined;
  if (promote) {
    if (!isKnowledgeLayer(promote.fromLayer)) {
      return fail("Исходный слой указан неверно.");
    }
    sourceRecord = store.layers[promote.fromLayer].get(promote.sourceId);
    if (!sourceRecord) {
      return fail("Исходная запись для переноса больше не существует.");
    }
    if (sourceRecord.version !== promote.sourceVersion) {
      return fail("Исходная запись изменена после создания предложения.");
    }
    if (promote.mode === "move" && promote.fromLayer === "app") {
      return fail("Базовый слой app нельзя изменить переносом.");
    }
    if (
      promote.fromLayer === layer &&
      promote.sourceId === proposal.recordId
    ) {
      return fail("Нельзя перенести запись в тот же слой.");
    }
  }

  const after = proposal.after;
  let beforeRevision: KnowledgeRecord | null = null;
  let afterRevision: KnowledgeRecord | null = null;

  switch (proposal.action) {
    case "create": {
      if (target) {
        return fail("Запись с таким id уже существует.");
      }
      if (!after) {
        return fail("Предложение не содержит новой записи.");
      }
      if (after.id !== proposal.recordId || after.layer !== layer) {
        return fail("Новая запись не соответствует цели предложения.");
      }
      if (layer === "app_overrides") {
        const baseId = after.baseId ?? after.id;
        if (baseId !== proposal.recordId) {
          return fail("baseId не совпадает с id переопределения.");
        }
        const base = store.layers.app.get(baseId);
        if (!base) {
          return fail("Базовая запись app не найдена.");
        }
        if (after.baseVersion !== base.version) {
          return fail(
            "Базовая запись app изменена после создания предложения."
          );
        }
        if (
          proposal.expectedBaseVersion !== null &&
          proposal.expectedBaseVersion !== base.version
        ) {
          return fail(
            "Базовая запись app изменена после создания предложения."
          );
        }
        if (store.layers.user.has(baseId) || store.layers.agent.has(baseId)) {
          return fail("Идентификатор уже используется в другом слое.");
        }
      } else if (
        idTakenForApply(store, layer, proposal.recordId, promote)
      ) {
        return fail("Идентификатор уже используется другой записью.");
      }
      try {
        afterRevision = buildAppliedRecord(
          after,
          layer,
          proposal.recordId,
          after.version >= 1 ? after.version : 1,
          nowIso,
          nowIso
        );
      } catch {
        return fail(
          "Предложение содержит некорректные поля для app_overrides."
        );
      }
      await store.saveRecord(afterRevision);
      break;
    }
    case "update": {
      if (!target) {
        return fail("Целевая запись больше не существует.");
      }
      if (
        proposal.expectedVersion === null ||
        target.version !== proposal.expectedVersion
      ) {
        return fail(
          "Запись изменена после создания предложения (версия не совпадает)."
        );
      }
      if (!after) {
        return fail("Предложение не содержит обновлённой записи.");
      }
      if (after.id !== target.id || after.layer !== layer) {
        return fail("Обновлённая запись не соответствует цели предложения.");
      }
      if (layer === "app_overrides") {
        const baseId = after.baseId ?? target.baseId ?? target.id;
        if (baseId !== proposal.recordId) {
          return fail("baseId не совпадает с id переопределения.");
        }
        const base = store.layers.app.get(baseId);
        if (!base) {
          return fail("Базовая запись app не найдена.");
        }
        if (after.baseVersion !== base.version) {
          return fail(
            "Базовая запись app изменена после создания предложения."
          );
        }
        if (
          proposal.expectedBaseVersion !== null &&
          proposal.expectedBaseVersion !== base.version
        ) {
          return fail(
            "Базовая запись app изменена после создания предложения."
          );
        }
      }
      try {
        afterRevision = buildAppliedRecord(
          after,
          layer,
          target.id,
          target.version + 1,
          target.createdAt,
          nowIso
        );
      } catch {
        return fail(
          "Предложение содержит некорректные поля для app_overrides."
        );
      }
      beforeRevision = cloneRecord(target);
      await store.saveRecord(afterRevision);
      break;
    }
    case "delete": {
      if (!target) {
        return fail("Целевая запись больше не существует.");
      }
      if (
        proposal.expectedVersion === null ||
        target.version !== proposal.expectedVersion
      ) {
        return fail(
          "Запись изменена после создания предложения (версия не совпадает)."
        );
      }
      beforeRevision = cloneRecord(target);
      afterRevision = null;
      await store.deleteRecord(layer, target.id);
      break;
    }
    default:
      return fail("Неизвестное действие предложения.");
  }

  if (promote && promote.mode === "move" && sourceRecord) {
    const sourceLayer = promote.fromLayer;
    if (isEditableLayer(sourceLayer)) {
      await store.deleteRecord(sourceLayer, promote.sourceId);
    }
  }

  const createdRevisions: KnowledgeRevision[] = [];
  createdRevisions.push({
    id: `rev-${randomUUID()}`,
    recordId: proposal.recordId,
    layer,
    action: proposal.action,
    before: beforeRevision,
    after: afterRevision,
    author: proposal.author,
    approvedBy,
    createdAt: nowIso,
    proposalId: proposal.id,
    summary: proposal.summary,
    origin: proposal.origin,
    ...(proposal.revertOfRevisionId
      ? { originRevisionId: proposal.revertOfRevisionId }
      : {})
  });
  if (
    promote &&
    promote.mode === "move" &&
    sourceRecord &&
    isEditableLayer(promote.fromLayer)
  ) {
    createdRevisions.push({
      id: `rev-${randomUUID()}`,
      recordId: sourceRecord.id,
      layer: promote.fromLayer,
      action: "delete",
      before: cloneRecord(sourceRecord),
      after: null,
      author: proposal.author,
      approvedBy,
      createdAt: nowIso,
      proposalId: proposal.id,
      summary: `${proposal.summary} — удаление исходной записи`,
      origin: proposal.origin
    });
  }
  for (const revision of createdRevisions) {
    await store.saveRevision(revision);
  }

  proposal.status = "applied";
  proposal.appliedAt = nowIso;
  proposal.appliedBy = approvedBy;
  proposal.revisionIds = createdRevisions.map((revision) => revision.id);
  proposal.revisionId = createdRevisions[0].id;
  await store.saveProposal(proposal);
}
