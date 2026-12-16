import type { BrowserApi } from "../shared/browser-api.js";
import type { IntellectsApi } from "../shared/intellects-api.js";
import type { ModuleHostApi } from "../shared/module-host-api.js";
import type { ProxiesApi } from "../shared/proxy-api.js";
import type { SavedTabsApi } from "../shared/saved-tabs-api.js";
import type { KnowledgeApprovalApi } from "../shared/knowledge-approval.js";

declare global {
  interface Window {
    legion: BrowserApi;
    intellects: IntellectsApi;
    intellectHost: ModuleHostApi;
    savedTabs: SavedTabsApi;
    proxies: ProxiesApi;
    knowledgeApproval: KnowledgeApprovalApi;
  }
}

export {};
