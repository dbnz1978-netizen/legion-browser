import { contextBridge, ipcRenderer } from "electron";
import type {
  KnowledgeApprovalApi,
  KnowledgeApprovalCard
} from "../shared/knowledge-approval.js";

// Sandboxed preloads cannot import local modules at runtime.
const CHANNELS = {
  knowledgeApprovalGet: "knowledge:approval-get",
  knowledgeApprovalDecision: "knowledge:approval-decision"
} as const;

const approvalApi: KnowledgeApprovalApi = {
  get: (): Promise<KnowledgeApprovalCard | null> =>
    ipcRenderer.invoke(CHANNELS.knowledgeApprovalGet),
  decide: (requestId: string, approved: boolean): Promise<void> =>
    ipcRenderer.invoke(CHANNELS.knowledgeApprovalDecision, requestId, approved)
};

contextBridge.exposeInMainWorld("knowledgeApproval", approvalApi);
