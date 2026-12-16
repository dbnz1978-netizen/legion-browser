import { KnowledgeError, KnowledgeErrorCode } from "./knowledge-errors.js";
import {
  composeRecord,
  fieldsFromRecord,
  finalizeDraft,
  idIsTaken
} from "./knowledge-record-builder.js";
import {
  cleanRecordId,
  cloneRecord,
  createCopyId,
  isEditableLayer,
  isKnowledgeLayer
} from "./knowledge-schema.js";
import type {
  KnowledgeLayer,
  KnowledgeLayerData,
  KnowledgePromoteDetails,
  KnowledgePromoteInput,
  KnowledgeProposalAction,
  KnowledgeProposalDraft,
  KnowledgeRecord,
  KnowledgeRevision,
  KnowledgeRevertInput
} from "./knowledge-types.js";

export function buildRevertDraft(
  input: KnowledgeRevertInput,
  revision: KnowledgeRevision,
  data: KnowledgeLayerData,
  now: Date,
  defaultAuthor: string
): KnowledgeProposalDraft {
  const layer = revision.layer;
  if (!isEditableLayer(layer)) {
    throw new KnowledgeError(
      KnowledgeErrorCode.InvalidInput,
      "Ревизия относится к недоступному слою."
    );
  }
  const recordId = revision.recordId;
  const current = data[layer].get(recordId);
  const nowIso = now.toISOString();
  let action: KnowledgeProposalAction;
  let before: KnowledgeRecord | null;
  let after: KnowledgeRecord | null;
  let expectedVersion: number | null;
  let expectedBaseVersion: number | null = null;
  let fallback: string;

  if (revision.before === null) {
    if (!current) {
      throw new KnowledgeError(
        KnowledgeErrorCode.RecordNotFound,
        "Запись уже удалена; откат создания невозможен."
      );
    }
    action = "delete";
    before = cloneRecord(current);
    after = null;
    expectedVersion = current.version;
    expectedBaseVersion = null;
    fallback = `Откатить создание записи «${current.title}» (${layer})`;
  } else if (revision.after === null) {
    if (current) {
      throw new KnowledgeError(
        KnowledgeErrorCode.RecordExists,
        `Запись «${recordId}» уже существует; откат удаления невозможен.`
      );
    }
    let baseId: string | undefined;
    let baseVersion: number | undefined;
    if (layer === "app_overrides") {
      const base = data.app.get(revision.before.baseId ?? revision.before.id);
      if (!base) {
        throw new KnowledgeError(
          KnowledgeErrorCode.BaseNotFound,
          `Базовая запись app «${revision.before.baseId ?? revision.before.id}» не найдена.`
        );
      }
      if (revision.before.baseVersion !== base.version) {
        throw new KnowledgeError(
          KnowledgeErrorCode.VersionConflict,
          "Базовая запись app изменена; восстановление переопределения требует нового предложения."
        );
      }
      baseId = base.id;
      baseVersion = base.version;
    }
    after = composeRecord(
      {
        id: recordId,
        layer,
        version: Math.max(1, revision.before.version + 1),
        createdAt: revision.before.createdAt,
        updatedAt: nowIso,
        ...(baseId !== undefined ? { baseId } : {}),
        ...(baseVersion !== undefined ? { baseVersion } : {})
      },
      fieldsFromRecord(revision.before)
    );
    action = "create";
    before = null;
    expectedVersion = null;
    expectedBaseVersion = baseVersion ?? null;
    fallback = `Восстановить удалённую запись «${after.title}» (${layer})`;
  } else {
    if (!current) {
      throw new KnowledgeError(
        KnowledgeErrorCode.RecordNotFound,
        "Запись не найдена; откат изменения невозможен."
      );
    }
    let baseId: string | undefined;
    let baseVersion: number | undefined;
    if (layer === "app_overrides") {
      const base = data.app.get(current.baseId ?? current.id);
      if (!base) {
        throw new KnowledgeError(
          KnowledgeErrorCode.BaseNotFound,
          `Базовая запись app «${current.baseId ?? current.id}» не найдена.`
        );
      }
      if (revision.before.baseVersion !== base.version) {
        throw new KnowledgeError(
          KnowledgeErrorCode.VersionConflict,
          "Базовая запись app изменена; откат переопределения требует нового предложения."
        );
      }
      baseId = base.id;
      baseVersion = base.version;
    }
    after = composeRecord(
      {
        id: recordId,
        layer,
        version: current.version + 1,
        createdAt: current.createdAt,
        updatedAt: nowIso,
        ...(baseId !== undefined ? { baseId } : {}),
        ...(baseVersion !== undefined ? { baseVersion } : {})
      },
      fieldsFromRecord(revision.before)
    );
    action = "update";
    before = cloneRecord(current);
    expectedVersion = current.version;
    expectedBaseVersion = baseVersion ?? null;
    fallback = `Откатить ревизию ${revision.id} (${recordId})`;
  }

  return finalizeDraft(
    input,
    fallback,
    {
      action,
      origin: "revert",
      layer,
      recordId,
      expectedVersion,
      expectedBaseVersion,
      before,
      after,
      revertOfRevisionId: revision.id
    },
    defaultAuthor
  );
}

function resolvePromoteSource(
  data: KnowledgeLayerData,
  id: string,
  fromLayer: KnowledgeLayer | undefined
): KnowledgeRecord {
  if (fromLayer !== undefined) {
    if (!isKnowledgeLayer(fromLayer)) {
      throw new KnowledgeError(
        KnowledgeErrorCode.InvalidInput,
        "Неизвестный исходный слой."
      );
    }
    const record = data[fromLayer].get(id);
    if (!record) {
      throw new KnowledgeError(
        KnowledgeErrorCode.RecordNotFound,
        `Запись «${id}» не найдена в слое ${fromLayer}.`
      );
    }
    return record;
  }
  const base = data.app.get(id);
  const override = data.app_overrides.get(id);
  const candidates: KnowledgeRecord[] = [];
  const appRecord =
    override && override.status !== "proposed"
      ? override
      : (base ?? override);
  if (appRecord) {
    candidates.push(appRecord);
  }
  const userRecord = data.user.get(id);
  if (userRecord) {
    candidates.push(userRecord);
  }
  const agentRecord = data.agent.get(id);
  if (agentRecord) {
    candidates.push(agentRecord);
  }
  if (candidates.length === 0) {
    throw new KnowledgeError(
      KnowledgeErrorCode.RecordNotFound,
      `Запись «${id}» не найдена.`
    );
  }
  if (candidates.length > 1) {
    throw new KnowledgeError(
      KnowledgeErrorCode.AmbiguousId,
      `Идентификатор «${id}» найден в нескольких слоях; укажите fromLayer.`,
      { layers: candidates.map((record) => record.layer) }
    );
  }
  return candidates[0];
}

export function buildPromoteDraft(
  input: KnowledgePromoteInput,
  data: KnowledgeLayerData,
  now: Date,
  defaultAuthor: string
): KnowledgeProposalDraft {
  if (!input || typeof input !== "object") {
    throw new KnowledgeError(
      KnowledgeErrorCode.InvalidInput,
      "Ожидается объект promote."
    );
  }
  const mode = input.mode ?? "copy";
  if (mode !== "copy" && mode !== "move") {
    throw new KnowledgeError(
      KnowledgeErrorCode.InvalidInput,
      "mode должен быть copy или move."
    );
  }
  if ((input.toLayer as string) === "app") {
    throw new KnowledgeError(
      KnowledgeErrorCode.AppBaseReadOnly,
      "Слой app доступен только для чтения."
    );
  }
  if (!isEditableLayer(input.toLayer)) {
    throw new KnowledgeError(
      KnowledgeErrorCode.InvalidInput,
      "Неизвестный целевой слой."
    );
  }
  const toLayer = input.toLayer;
  const id = cleanRecordId(input.id);
  const source = resolvePromoteSource(data, id, input.fromLayer);
  if (source.layer === toLayer) {
    throw new KnowledgeError(
      KnowledgeErrorCode.InvalidInput,
      "Запись уже находится в целевом слое."
    );
  }
  if (source.layer === "app" && mode === "move") {
    throw new KnowledgeError(
      KnowledgeErrorCode.AppBaseReadOnly,
      "Запись app нельзя перенести; используйте copy или update с переопределением."
    );
  }
  const nowIso = now.toISOString();
  let action: KnowledgeProposalAction;
  let before: KnowledgeRecord | null;
  let after: KnowledgeRecord;
  let expectedVersion: number | null;
  let expectedBaseVersion: number | null;
  let recordId: string;
  let targetId: string;

  if (toLayer === "app_overrides") {
    const baseIdRaw =
      input.targetId ??
      (source.layer === "app" || source.layer === "app_overrides"
        ? source.id
        : undefined);
    if (!baseIdRaw) {
      throw new KnowledgeError(
        KnowledgeErrorCode.TargetRequired,
        "Для переноса в app_overrides укажите targetId — id базовой записи app."
      );
    }
    const baseId = cleanRecordId(baseIdRaw);
    const base = data.app.get(baseId);
    if (!base) {
      throw new KnowledgeError(
        KnowledgeErrorCode.BaseNotFound,
        `Базовая запись app «${baseId}» не найдена.`
      );
    }
    const existing = data.app_overrides.get(baseId);
    after = composeRecord(
      {
        id: baseId,
        layer: "app_overrides",
        version: existing ? existing.version + 1 : 1,
        createdAt: existing ? existing.createdAt : nowIso,
        updatedAt: nowIso,
        baseId,
        baseVersion: base.version
      },
      { ...fieldsFromRecord(source), status: "active" }
    );
    before = existing ? cloneRecord(existing) : cloneRecord(base);
    action = existing ? "update" : "create";
    expectedVersion = existing ? existing.version : null;
    expectedBaseVersion = base.version;
    recordId = baseId;
    targetId = baseId;
  } else {
    const isTaken = (candidate: string): boolean =>
      idIsTaken(
        data,
        candidate,
        mode === "move" ? { layer: source.layer, id: source.id } : undefined
      );
    if (input.targetId !== undefined) {
      targetId = cleanRecordId(input.targetId);
      if (isTaken(targetId)) {
        throw new KnowledgeError(
          KnowledgeErrorCode.IdConflict,
          `Идентификатор «${targetId}» уже занят.`
        );
      }
    } else if (mode === "move" && !isTaken(source.id)) {
      targetId = source.id;
    } else {
      targetId = createCopyId(source.id, isTaken);
    }
    after = composeRecord(
      {
        id: targetId,
        layer: toLayer,
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso
      },
      { ...fieldsFromRecord(source), status: "active" }
    );
    before = cloneRecord(source);
    action = "create";
    expectedVersion = null;
    expectedBaseVersion = null;
    recordId = targetId;
  }

  const promote: KnowledgePromoteDetails = {
    fromLayer: source.layer,
    sourceId: source.id,
    sourceVersion: source.version,
    toLayer,
    targetId,
    mode
  };
  return finalizeDraft(
    input,
    mode === "copy"
      ? `Скопировать запись «${source.title}» в слой ${toLayer}`
      : `Перенести запись «${source.title}» в слой ${toLayer}`,
    {
      action,
      origin: "promote",
      layer: toLayer,
      recordId,
      expectedVersion,
      expectedBaseVersion,
      before,
      after,
      promote
    },
    defaultAuthor
  );
}
