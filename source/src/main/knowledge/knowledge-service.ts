import { randomUUID } from "node:crypto";
import { auditKnowledge } from "./knowledge-audit.js";
import { applyKnowledgeProposal } from "./knowledge-commit.js";
import { cloneKnowledgeDiff } from "./knowledge-diff.js";
import { KnowledgeError, KnowledgeErrorCode } from "./knowledge-errors.js";
import { buildProposeDraft } from "./knowledge-proposals.js";
import { SerialQueue } from "./knowledge-queue.js";
import {
  clampLimit,
  compareIndexEntries,
  matchesKnowledgeFilters,
  recordMatchesContext,
  searchKnowledgeRecords,
  toIndexEntry
} from "./knowledge-query.js";
import {
  cleanAuthor,
  cloneRecord,
  isKnowledgeLayer
} from "./knowledge-schema.js";
import { KnowledgeStore } from "./knowledge-store.js";
import {
  buildPromoteDraft,
  buildRevertDraft
} from "./knowledge-transitions.js";
import {
  type KnowledgeApplyOptions,
  type KnowledgeAuditOptions,
  type KnowledgeAuditReport,
  type KnowledgeIndexEntry,
  type KnowledgeIndexOptions,
  type KnowledgeListOptions,
  type KnowledgePromoteInput,
  type KnowledgeProposal,
  type KnowledgeProposalListOptions,
  type KnowledgeProposeInput,
  type KnowledgeReadOptions,
  type KnowledgeRecord,
  type KnowledgeRejectOptions,
  type KnowledgeRevision,
  type KnowledgeRevisionListOptions,
  type KnowledgeRevertInput,
  type KnowledgeSearchInput,
  type KnowledgeSearchResult,
  type KnowledgeServiceOptions,
  type KnowledgeStatus
} from "./knowledge-types.js";

function cloneProposal(proposal: KnowledgeProposal): KnowledgeProposal {
  return {
    ...proposal,
    before: proposal.before ? cloneRecord(proposal.before) : null,
    after: proposal.after ? cloneRecord(proposal.after) : null,
    diff: cloneKnowledgeDiff(proposal.diff),
    ...(proposal.revisionIds ? { revisionIds: [...proposal.revisionIds] } : {}),
    ...(proposal.promote ? { promote: { ...proposal.promote } } : {})
  };
}

function cloneRevision(revision: KnowledgeRevision): KnowledgeRevision {
  return {
    ...revision,
    before: revision.before ? cloneRecord(revision.before) : null,
    after: revision.after ? cloneRecord(revision.after) : null
  };
}

/**
 * Сервис базы знаний ЛЕГИОНА. Изменяющие операции возвращают предложения
 * (propose/revert/promote) и сериализуются очередью; единственный способ
 * применить изменение — явный вызов apply(proposalId) хостом после
 * подтверждения пользователя. Модель не должна иметь доступ к apply.
 */
export class KnowledgeService {
  private readonly store: KnowledgeStore;
  private readonly queue = new SerialQueue();
  private readonly clock: () => Date;
  private readonly defaultAuthor: string;
  private initialization?: Promise<void>;

  constructor(options: KnowledgeServiceOptions) {
    if (
      !options ||
      typeof options.appBaseDir !== "string" ||
      options.appBaseDir.trim().length === 0
    ) {
      throw new KnowledgeError(
        KnowledgeErrorCode.InvalidInput,
        "appBaseDir обязателен."
      );
    }
    if (typeof options.dataDir !== "string" || options.dataDir.trim().length === 0) {
      throw new KnowledgeError(
        KnowledgeErrorCode.InvalidInput,
        "dataDir обязателен."
      );
    }
    this.clock = options.clock ?? (() => new Date());
    this.defaultAuthor = options.defaultAuthor ?? "agent";
    this.store = new KnowledgeStore({
      appBaseDir: options.appBaseDir,
      dataDir: options.dataDir,
      clock: this.clock
    });
  }

  /** Загружает app base и пользовательские данные; повторный вызов безопасен. */
  initialize(): Promise<void> {
    if (!this.initialization) {
      this.initialization = this.store.load().catch((error: unknown) => {
        this.initialization = undefined;
        throw error;
      });
    }
    return this.initialization;
  }

  private async ready(): Promise<KnowledgeStore> {
    await this.initialize();
    return this.store;
  }

  private async readReady(): Promise<KnowledgeStore> {
    const store = await this.ready();
    await this.queue.idle();
    return store;
  }

  private nowDate(): Date {
    return this.clock();
  }

  async index(
    options: KnowledgeIndexOptions = {}
  ): Promise<KnowledgeIndexEntry[]> {
    const store = await this.readReady();
    const statuses = new Set<KnowledgeStatus>(["active"]);
    if (options.includeArchived === true) {
      statuses.add("archived");
    }
    const records = store
      .effectiveRecords()
      .filter((record) => statuses.has(record.status))
      .filter((record) => matchesKnowledgeFilters(record, options));
    return records
      .map(toIndexEntry)
      .sort(compareIndexEntries)
      .slice(0, clampLimit(options.limit, 200, 1_000));
  }

  async list(
    options: KnowledgeListOptions = {}
  ): Promise<KnowledgeIndexEntry[]> {
    const store = await this.readReady();
    const statuses = new Set<KnowledgeStatus>(options.statuses ?? ["active"]);
    const records = store
      .effectiveRecords()
      .filter((record) => statuses.has(record.status))
      .filter((record) => matchesKnowledgeFilters(record, options));
    return records
      .map(toIndexEntry)
      .sort(compareIndexEntries)
      .slice(0, clampLimit(options.limit, 200, 1_000));
  }

  async search(
    input: KnowledgeSearchInput = {}
  ): Promise<KnowledgeSearchResult[]> {
    const store = await this.readReady();
    const statuses = new Set<KnowledgeStatus>(["active"]);
    if (input.includeArchived === true) {
      statuses.add("archived");
    }
    const records = store
      .effectiveRecords()
      .filter((record) => statuses.has(record.status));
    return searchKnowledgeRecords(records, input);
  }

  async read(
    id: string,
    options: KnowledgeReadOptions = {}
  ): Promise<KnowledgeRecord> {
    const store = await this.readReady();
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new KnowledgeError(
        KnowledgeErrorCode.InvalidInput,
        "id записи обязателен."
      );
    }
    const recordId = id.trim();
    const includeProposed = options.includeProposed === true;

    if (options.layer !== undefined) {
      if (!isKnowledgeLayer(options.layer)) {
        throw new KnowledgeError(
          KnowledgeErrorCode.InvalidInput,
          "Неизвестный слой."
        );
      }
      const record = store.layers[options.layer].get(recordId);
      if (!record) {
        throw new KnowledgeError(
          KnowledgeErrorCode.RecordNotFound,
          `Запись «${recordId}» не найдена в слое ${options.layer}.`
        );
      }
      if (record.status === "proposed" && !includeProposed) {
        throw new KnowledgeError(
          KnowledgeErrorCode.RecordNotFound,
          `Запись «${recordId}» ещё не активна.`
        );
      }
      if (
        options.context &&
        !recordMatchesContext(record, options.context)
      ) {
        throw new KnowledgeError(
          KnowledgeErrorCode.RecordNotFound,
          `Запись «${recordId}» недоступна в текущем контексте.`
        );
      }
      return cloneRecord(record);
    }

    let candidates = store
      .effectiveRecords()
      .filter((record) => record.id === recordId);
    if (options.context) {
      candidates = candidates.filter((record) =>
        recordMatchesContext(record, options.context)
      );
    }
    if (!includeProposed) {
      candidates = candidates.filter((record) => record.status !== "proposed");
    }
    if (candidates.length === 0) {
      throw new KnowledgeError(
        KnowledgeErrorCode.RecordNotFound,
        `Запись «${recordId}» не найдена.`
      );
    }
    const activeCandidates = candidates.filter(
      (record) => record.status !== "proposed"
    );
    const pool = activeCandidates.length > 0 ? activeCandidates : candidates;
    if (pool.length > 1) {
      throw new KnowledgeError(
        KnowledgeErrorCode.AmbiguousId,
        `Идентификатор «${recordId}» найден в нескольких слоях; укажите layer.`,
        { layers: pool.map((record) => record.layer) }
      );
    }
    return cloneRecord(pool[0]);
  }

  async audit(
    options: KnowledgeAuditOptions = {}
  ): Promise<KnowledgeAuditReport> {
    const store = await this.readReady();
    return auditKnowledge({
      layers: store.layers,
      effective: store.effectiveRecords(),
      proposals: [...store.proposals.values()],
      loadIssues: store.loadIssues,
      now: this.nowDate(),
      options
    });
  }

  async propose(input: KnowledgeProposeInput): Promise<KnowledgeProposal> {
    return this.queue.run(async () => {
      const store = await this.ready();
      const now = this.nowDate();
      const draft = buildProposeDraft(
        input,
        store.layers,
        now,
        this.defaultAuthor
      );
      const proposal: KnowledgeProposal = {
        id: `prop-${randomUUID()}`,
        ...draft,
        createdAt: now.toISOString(),
        status: "pending"
      };
      await store.saveProposal(proposal);
      return cloneProposal(proposal);
    });
  }

  /**
   * Единственная точка применения изменений. Должна вызываться только хостом
   * по явному подтверждению пользователя; в список tools модели не входит.
   */
  async apply(
    proposalId: string,
    options: KnowledgeApplyOptions = {}
  ): Promise<KnowledgeProposal> {
    return this.queue.run(async () => {
      const store = await this.ready();
      if (
        typeof proposalId !== "string" ||
        proposalId.trim().length === 0
      ) {
        throw new KnowledgeError(
          KnowledgeErrorCode.InvalidInput,
          "proposalId обязателен."
        );
      }
      const proposal = store.proposals.get(proposalId);
      if (!proposal) {
        throw new KnowledgeError(
          KnowledgeErrorCode.ProposalNotFound,
          `Предложение «${proposalId}» не найдено.`
        );
      }
      if (proposal.status !== "pending") {
        throw new KnowledgeError(
          KnowledgeErrorCode.ProposalNotPending,
          `Предложение «${proposalId}» нельзя применить: статус ${proposal.status}.`,
          { status: proposal.status }
        );
      }
      const approvedBy = cleanAuthor(options.approvedBy, "user");
      await applyKnowledgeProposal(store, proposal, {
        nowIso: this.nowDate().toISOString(),
        approvedBy
      });
      return cloneProposal(proposal);
    });
  }
  async reject(
    proposalId: string,
    options: KnowledgeRejectOptions = {}
  ): Promise<KnowledgeProposal> {
    return this.queue.run(async () => {
      const store = await this.ready();
      if (
        typeof proposalId !== "string" ||
        proposalId.trim().length === 0
      ) {
        throw new KnowledgeError(
          KnowledgeErrorCode.InvalidInput,
          "proposalId обязателен."
        );
      }
      const proposal = store.proposals.get(proposalId);
      if (!proposal) {
        throw new KnowledgeError(
          KnowledgeErrorCode.ProposalNotFound,
          `Предложение «${proposalId}» не найдено.`
        );
      }
      if (proposal.status !== "pending") {
        throw new KnowledgeError(
          KnowledgeErrorCode.ProposalNotPending,
          `Предложение «${proposalId}» нельзя отклонить: статус ${proposal.status}.`,
          { status: proposal.status }
        );
      }
      const nowIso = this.nowDate().toISOString();
      const rejectedBy = cleanAuthor(options.rejectedBy, "user");
      let rejectReason: string | undefined;
      if (options.reason !== undefined) {
        if (typeof options.reason !== "string") {
          throw new KnowledgeError(
            KnowledgeErrorCode.InvalidInput,
            "rejectReason должен быть строкой."
          );
        }
        const reason = options.reason.trim();
        if (reason.length > 0) {
          rejectReason = reason;
        }
      }
      proposal.status = "rejected";
      proposal.rejectedAt = nowIso;
      proposal.rejectedBy = rejectedBy;
      if (rejectReason !== undefined) {
        proposal.rejectReason = rejectReason;
      }
      await store.saveProposal(proposal);
      return cloneProposal(proposal);
    });
  }

  async revert(input: KnowledgeRevertInput): Promise<KnowledgeProposal> {
    return this.queue.run(async () => {
      const store = await this.ready();
      if (
        !input ||
        typeof input !== "object" ||
        typeof input.revisionId !== "string" ||
        input.revisionId.trim().length === 0
      ) {
        throw new KnowledgeError(
          KnowledgeErrorCode.InvalidInput,
          "revisionId обязателен."
        );
      }
      const revision = store.getRevision(input.revisionId);
      if (!revision) {
        throw new KnowledgeError(
          KnowledgeErrorCode.RevisionNotFound,
          `Ревизия «${input.revisionId}» не найдена.`
        );
      }
      const now = this.nowDate();
      const draft = buildRevertDraft(
        input,
        revision,
        store.layers,
        now,
        this.defaultAuthor
      );
      const proposal: KnowledgeProposal = {
        id: `prop-${randomUUID()}`,
        ...draft,
        createdAt: now.toISOString(),
        status: "pending"
      };
      await store.saveProposal(proposal);
      return cloneProposal(proposal);
    });
  }

  async promote(input: KnowledgePromoteInput): Promise<KnowledgeProposal> {
    return this.queue.run(async () => {
      const store = await this.ready();
      if (!input || typeof input !== "object") {
        throw new KnowledgeError(
          KnowledgeErrorCode.InvalidInput,
          "Ожидается объект promote."
        );
      }
      const now = this.nowDate();
      const draft = buildPromoteDraft(
        input,
        store.layers,
        now,
        this.defaultAuthor
      );
      const proposal: KnowledgeProposal = {
        id: `prop-${randomUUID()}`,
        ...draft,
        createdAt: now.toISOString(),
        status: "pending"
      };
      await store.saveProposal(proposal);
      return cloneProposal(proposal);
    });
  }

  async listProposals(
    options: KnowledgeProposalListOptions = {}
  ): Promise<KnowledgeProposal[]> {
    const store = await this.readReady();
    let proposals = [...store.proposals.values()];
    if (options.status !== undefined) {
      proposals = proposals.filter(
        (proposal) => proposal.status === options.status
      );
    }
    proposals.sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
    );
    return proposals
      .slice(0, clampLimit(options.limit, 100, 500))
      .map(cloneProposal);
  }

  async getProposal(
    proposalId: string
  ): Promise<KnowledgeProposal | null> {
    const store = await this.readReady();
    const proposal = store.getProposal(proposalId);
    return proposal ? cloneProposal(proposal) : null;
  }

  async getRevision(revisionId: string): Promise<KnowledgeRevision | null> {
    const store = await this.readReady();
    const revision = store.getRevision(revisionId);
    return revision ? cloneRevision(revision) : null;
  }

  async listRevisions(
    options: KnowledgeRevisionListOptions = {}
  ): Promise<KnowledgeRevision[]> {
    const store = await this.readReady();
    let revisions = [...store.revisions.values()];
    if (options.recordId !== undefined) {
      revisions = revisions.filter(
        (revision) => revision.recordId === options.recordId
      );
    }
    if (options.layer !== undefined) {
      revisions = revisions.filter(
        (revision) => revision.layer === options.layer
      );
    }
    revisions.sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
    );
    return revisions
      .slice(0, clampLimit(options.limit, 100, 500))
      .map(cloneRevision);
  }
}
