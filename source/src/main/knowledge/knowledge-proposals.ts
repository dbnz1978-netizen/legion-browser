import { KnowledgeError, KnowledgeErrorCode } from "./knowledge-errors.js";
import {
  applyPatchFields,
  buildDraftFields,
  composeRecord,
  draftAsPatch,
  finalizeDraft,
  idIsTaken,
  validateExpectedVersion
} from "./knowledge-record-builder.js";
import {
  cleanKind,
  cleanRecordId,
  cloneRecord,
  generateRecordId,
  isKnowledgeLayer,
  isPlainObject
} from "./knowledge-schema.js";
import type {
  EditableKnowledgeLayer,
  KnowledgeLayerData,
  KnowledgeProposalDraft,
  KnowledgeProposeCreateInput,
  KnowledgeProposeDeleteInput,
  KnowledgeProposeInput,
  KnowledgeProposeUpdateInput
} from "./knowledge-types.js";

function buildCreateDraft(
  input: KnowledgeProposeCreateInput,
  data: KnowledgeLayerData,
  now: Date,
  defaultAuthor: string
): KnowledgeProposalDraft {
  const layer = input.layer;
  if (!isKnowledgeLayer(layer)) {
    throw new KnowledgeError(KnowledgeErrorCode.InvalidInput, "Неизвестный слой.");
  }
  if (layer === "app") {
    throw new KnowledgeError(
      KnowledgeErrorCode.AppBaseReadOnly,
      "Слой app доступен только для чтения; создайте запись в user/agent или переопределите существующую запись через app_overrides."
    );
  }
  const draft = input.record;
  if (!draft || typeof draft !== "object") {
    throw new KnowledgeError(KnowledgeErrorCode.InvalidInput, "Ожидается record.");
  }
  const nowIso = now.toISOString();

  if (layer === "app_overrides") {
    const baseIdRaw = draft.baseId ?? draft.id;
    if (baseIdRaw === undefined) {
      throw new KnowledgeError(
        KnowledgeErrorCode.TargetRequired,
        "Для записи app_overrides укажите baseId существующей записи app."
      );
    }
    const baseId = cleanRecordId(baseIdRaw);
    if (draft.id !== undefined && cleanRecordId(draft.id) !== baseId) {
      throw new KnowledgeError(
        KnowledgeErrorCode.InvalidInput,
        "id переопределения должен совпадать с baseId."
      );
    }
    const base = data.app.get(baseId);
    if (!base) {
      throw new KnowledgeError(
        KnowledgeErrorCode.BaseNotFound,
        `Базовая запись app «${baseId}» не найдена.`
      );
    }
    if (data.app_overrides.has(baseId)) {
      throw new KnowledgeError(
        KnowledgeErrorCode.IdConflict,
        `Переопределение «${baseId}» уже существует; используйте operation update.`
      );
    }
    if (data.user.has(baseId) || data.agent.has(baseId)) {
      throw new KnowledgeError(
        KnowledgeErrorCode.IdConflict,
        `Идентификатор «${baseId}» уже используется в другом слое.`
      );
    }
    const fields = applyPatchFields(base, draftAsPatch(draft), {
      context: input.context,
      defaultSource: "app_overrides"
    });
    const after = composeRecord(
      {
        id: baseId,
        layer: "app_overrides",
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        baseId,
        baseVersion: base.version
      },
      fields
    );
    return finalizeDraft(
      input,
      `Создать переопределение «${after.title}» для записи app «${baseId}»`,
      {
        action: "create",
        origin: "propose",
        layer: "app_overrides",
        recordId: baseId,
        expectedVersion: null,
        expectedBaseVersion: base.version,
        before: cloneRecord(base),
        after
      },
      defaultAuthor
    );
  }

  if (layer !== "user" && layer !== "agent") {
    throw new KnowledgeError(KnowledgeErrorCode.InvalidInput, "Неизвестный слой.");
  }
  const targetLayer: EditableKnowledgeLayer = layer;
  const kind = cleanKind(draft.kind);
  const id =
    draft.id !== undefined
      ? cleanRecordId(draft.id)
      : generateRecordId(kind, (candidate) => idIsTaken(data, candidate));
  if (draft.id !== undefined && idIsTaken(data, id)) {
    throw new KnowledgeError(
      KnowledgeErrorCode.IdConflict,
      `Идентификатор «${id}» уже занят.`
    );
  }
  const fields = buildDraftFields(draft, targetLayer, input.context);
  const after = composeRecord(
    {
      id,
      layer: targetLayer,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    fields
  );
  return finalizeDraft(
    input,
    `Создать запись «${after.title}» в слое ${targetLayer}`,
    {
      action: "create",
      origin: "propose",
      layer: targetLayer,
      recordId: id,
      expectedVersion: null,
      expectedBaseVersion: null,
      before: null,
      after
    },
    defaultAuthor
  );
}

function buildUpdateDraft(
  input: KnowledgeProposeUpdateInput,
  data: KnowledgeLayerData,
  now: Date,
  defaultAuthor: string
): KnowledgeProposalDraft {
  if (!isKnowledgeLayer(input.layer)) {
    throw new KnowledgeError(KnowledgeErrorCode.InvalidInput, "Неизвестный слой.");
  }
  const id = cleanRecordId(input.id);
  const patch = input.patch;
  if (!isPlainObject(patch)) {
    throw new KnowledgeError(KnowledgeErrorCode.InvalidInput, "Ожидается patch.");
  }
  const nowIso = now.toISOString();

  if (input.layer === "app" || input.layer === "app_overrides") {
    const base = data.app.get(id);
    if (!base) {
      throw new KnowledgeError(
        KnowledgeErrorCode.BaseNotFound,
        `Базовая запись app «${id}» не найдена.`
      );
    }
    const override = data.app_overrides.get(id);
    validateExpectedVersion(
      input.expectedVersion,
      override ? override.version : base.version,
      id
    );
    if (override) {
      const fields = applyPatchFields(override, patch, {
        context: input.context
      });
      const after = composeRecord(
        {
          id,
          layer: "app_overrides",
          version: override.version + 1,
          createdAt: override.createdAt,
          updatedAt: nowIso,
          baseId: override.baseId ?? id,
          baseVersion: base.version
        },
        fields
      );
      const displayBefore = override.status === "proposed" ? base : override;
      return finalizeDraft(
        input,
        `Изменить переопределение «${after.title}» (${id})`,
        {
          action: "update",
          origin: "propose",
          layer: "app_overrides",
          recordId: id,
          expectedVersion: override.version,
          expectedBaseVersion: base.version,
          before: cloneRecord(displayBefore),
          after
        },
        defaultAuthor
      );
    }
    const fields = applyPatchFields(base, patch, {
      context: input.context,
      defaultSource: "app_overrides"
    });
    const after = composeRecord(
      {
        id,
        layer: "app_overrides",
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        baseId: id,
        baseVersion: base.version
      },
      fields
    );
    return finalizeDraft(
      input,
      `Переопределить запись app «${id}»`,
      {
        action: "create",
        origin: "propose",
        layer: "app_overrides",
        recordId: id,
        expectedVersion: null,
        expectedBaseVersion: base.version,
        before: cloneRecord(base),
        after
      },
      defaultAuthor
    );
  }

  if (input.layer !== "user" && input.layer !== "agent") {
    throw new KnowledgeError(KnowledgeErrorCode.InvalidInput, "Неизвестный слой.");
  }
  const targetLayer: EditableKnowledgeLayer = input.layer;
  const target = data[targetLayer].get(id);
  if (!target) {
    throw new KnowledgeError(
      KnowledgeErrorCode.RecordNotFound,
      `Запись «${id}» не найдена в слое ${targetLayer}.`
    );
  }
  validateExpectedVersion(input.expectedVersion, target.version, id);
  const fields = applyPatchFields(target, patch, { context: input.context });
  const after = composeRecord(
    {
      id,
      layer: targetLayer,
      version: target.version + 1,
      createdAt: target.createdAt,
      updatedAt: nowIso
    },
    fields
  );
  return finalizeDraft(
    input,
    `Изменить запись «${after.title}» (${targetLayer})`,
    {
      action: "update",
      origin: "propose",
      layer: targetLayer,
      recordId: id,
      expectedVersion: target.version,
      expectedBaseVersion: null,
      before: cloneRecord(target),
      after
    },
    defaultAuthor
  );
}

function buildDeleteDraft(
  input: KnowledgeProposeDeleteInput,
  data: KnowledgeLayerData,
  defaultAuthor: string
): KnowledgeProposalDraft {
  if (!isKnowledgeLayer(input.layer)) {
    throw new KnowledgeError(KnowledgeErrorCode.InvalidInput, "Неизвестный слой.");
  }
  const id = cleanRecordId(input.id);
  if (input.layer === "app") {
    throw new KnowledgeError(
      KnowledgeErrorCode.AppBaseReadOnly,
      "Слой app доступен только для чтения; запись нельзя удалить (скройте её через update со status archived в app_overrides)."
    );
  }
  if (input.layer === "app_overrides") {
    const override = data.app_overrides.get(id);
    if (!override) {
      throw new KnowledgeError(
        KnowledgeErrorCode.RecordNotFound,
        `Переопределение «${id}» не найдено.`
      );
    }
    validateExpectedVersion(input.expectedVersion, override.version, id);
    return finalizeDraft(
      input,
      `Удалить переопределение «${id}» (${override.title})`,
      {
        action: "delete",
        origin: "propose",
        layer: "app_overrides",
        recordId: id,
        expectedVersion: override.version,
        expectedBaseVersion: null,
        before: cloneRecord(override),
        after: null
      },
      defaultAuthor
    );
  }
  if (input.layer !== "user" && input.layer !== "agent") {
    throw new KnowledgeError(KnowledgeErrorCode.InvalidInput, "Неизвестный слой.");
  }
  const targetLayer: EditableKnowledgeLayer = input.layer;
  const target = data[targetLayer].get(id);
  if (!target) {
    throw new KnowledgeError(
      KnowledgeErrorCode.RecordNotFound,
      `Запись «${id}» не найдена в слое ${targetLayer}.`
    );
  }
  validateExpectedVersion(input.expectedVersion, target.version, id);
  return finalizeDraft(
    input,
    `Удалить запись «${id}» (${targetLayer})`,
    {
      action: "delete",
      origin: "propose",
      layer: targetLayer,
      recordId: id,
      expectedVersion: target.version,
      expectedBaseVersion: null,
      before: cloneRecord(target),
      after: null
    },
    defaultAuthor
  );
}

export function buildProposeDraft(
  input: KnowledgeProposeInput,
  data: KnowledgeLayerData,
  now: Date,
  defaultAuthor: string
): KnowledgeProposalDraft {
  if (!input || typeof input !== "object") {
    throw new KnowledgeError(
      KnowledgeErrorCode.InvalidInput,
      "Ожидается объект предложения."
    );
  }
  switch (input.operation) {
    case "create":
      return buildCreateDraft(input, data, now, defaultAuthor);
    case "update":
      return buildUpdateDraft(input, data, now, defaultAuthor);
    case "delete":
      return buildDeleteDraft(input, data, defaultAuthor);
    default:
      throw new KnowledgeError(
        KnowledgeErrorCode.InvalidInput,
        "Неизвестная операция предложения."
      );
  }
}
