import type { RightPanelContext } from "./tab-context.js";
import type {
  ProxyOption,
  TabProxyInput,
  TabProxySettings
} from "./proxy-api.js";
import type {
  TabPrivacyInput,
  TabPrivacySettings
} from "./tab-privacy-api.js";

export interface SavedTab {
  id: string;
  title: string;
  url: string;
  description: string;
  rightPanel: RightPanelContext;
  rightPanelWidth: number;
  pauseUntil: string | null;
  faviconUrl: string | null;
  proxy: TabProxySettings;
  privacy: TabPrivacySettings;
  createdAt: string;
  updatedAt: string;
}

export interface SavedTabInput {
  title: string;
  url: string;
  description: string;
  proxy?: TabProxyInput;
  privacy?: TabPrivacyInput;
}

export interface SavedTabsExportResult {
  canceled: boolean;
  count: number;
}

export interface SavedTabsImportResult {
  canceled: boolean;
  added: number;
  skipped: number;
}

export interface SavedTabsApi {
  list(): Promise<SavedTab[]>;
  create(input: SavedTabInput): Promise<SavedTab>;
  update(id: string, input: SavedTabInput): Promise<SavedTab>;
  remove(id: string): Promise<void>;
  removeMany(ids: string[]): Promise<void>;
  open(id: string): Promise<void>;
  exportSelected(ids: string[]): Promise<SavedTabsExportResult>;
  importFile(): Promise<SavedTabsImportResult>;
  listProxyOptions(): Promise<ProxyOption[]>;
  onChanged(callback: () => void): () => void;
}
