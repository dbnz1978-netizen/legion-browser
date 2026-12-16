export interface IntellectSummary {
  id: string;
  name: string;
  description: string;
  moduleId: string;
  moduleName: string;
  moduleVersion: string;
  provider: string;
  settingsLabel: string;
  iconUrl: string;
  hasKey: boolean;
  keyHint: string;
  createdAt: string;
  updatedAt: string;
}

export interface IntellectUpdate {
  name?: string;
  description?: string;
  key?: string;
}

export interface OpenIntellectOptions {
  openSettings?: boolean;
  sessionId?: string | null;
  sessionRequestId?: string;
}

export interface IntellectsApi {
  list(): Promise<IntellectSummary[]>;
  importArchive(fileName: string, dataBase64: string): Promise<IntellectSummary>;
  update(id: string, patch: IntellectUpdate): Promise<IntellectSummary>;
  remove(id: string): Promise<void>;
  open(id: string, options?: OpenIntellectOptions): Promise<void>;
  onChanged(callback: () => void): () => void;
}
