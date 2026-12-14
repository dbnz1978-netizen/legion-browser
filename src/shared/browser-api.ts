export interface BrowserState {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  errorMessage: string | null;
}

export interface UpdateKeyStatus {
  hasKey: boolean;
}

export interface BrowserApi {
  getState(): Promise<BrowserState>;
  navigate(address: string): Promise<BrowserState>;
  goBack(): Promise<BrowserState>;
  goForward(): Promise<BrowserState>;
  reload(): Promise<BrowserState>;
  goHome(): Promise<BrowserState>;
  getUpdateKeyStatus(): Promise<UpdateKeyStatus>;
  saveUpdateKey(key: string): Promise<void>;
  clearUpdateKey(): Promise<void>;
  setSettingsExpanded(expanded: boolean): Promise<void>;
  onStateChange(callback: (state: BrowserState) => void): () => void;
}
