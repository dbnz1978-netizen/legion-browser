export interface KnowledgeApprovalField {
  field: string;
  before: string;
  after: string;
}

export interface KnowledgeApprovalLine {
  kind: "context" | "added" | "removed";
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface KnowledgeApprovalHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: KnowledgeApprovalLine[];
}

export interface KnowledgeApprovalCard {
  requestId: string;
  proposalId: string;
  action: string;
  origin: string;
  layer: string;
  recordId: string;
  title: string;
  summary: string;
  author: string;
  source: string;
  sourceTabId?: string;
  sourceModuleId?: string;
  sourceSessionId?: string;
  createdAt: string;
  fields: KnowledgeApprovalField[];
  hunks: KnowledgeApprovalHunk[];
  additions: number;
  removals: number;
  truncated: boolean;
}

export interface KnowledgeApprovalApi {
  get(): Promise<KnowledgeApprovalCard | null>;
  decide(requestId: string, approved: boolean): Promise<void>;
}
