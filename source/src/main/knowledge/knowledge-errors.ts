export const KnowledgeErrorCode = {
  InvalidInput: "KNOWLEDGE_INVALID_INPUT",
  RecordNotFound: "KNOWLEDGE_RECORD_NOT_FOUND",
  RecordExists: "KNOWLEDGE_RECORD_EXISTS",
  IdConflict: "KNOWLEDGE_ID_CONFLICT",
  AppBaseReadOnly: "KNOWLEDGE_APP_BASE_READ_ONLY",
  VersionConflict: "KNOWLEDGE_VERSION_CONFLICT",
  AmbiguousId: "KNOWLEDGE_AMBIGUOUS_ID",
  ScopeRequired: "KNOWLEDGE_SCOPE_REQUIRED",
  ProposalNotFound: "KNOWLEDGE_PROPOSAL_NOT_FOUND",
  ProposalNotPending: "KNOWLEDGE_PROPOSAL_NOT_PENDING",
  ProposalConflict: "KNOWLEDGE_PROPOSAL_CONFLICT",
  RevisionNotFound: "KNOWLEDGE_REVISION_NOT_FOUND",
  NoChanges: "KNOWLEDGE_NO_CHANGES",
  TargetRequired: "KNOWLEDGE_TARGET_REQUIRED",
  BaseNotFound: "KNOWLEDGE_BASE_NOT_FOUND"
} as const;

export class KnowledgeError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "KnowledgeError";
    this.code = code;
    this.details = details;
  }
}
