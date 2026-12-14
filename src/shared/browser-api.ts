export interface BrowserState {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  errorMessage: string | null;
}

export interface GitHubPatStatus {
  hasPat: boolean;
}

export interface BrowserApi {
  getState(): Promise<BrowserState>;
  navigate(address: string): Promise<BrowserState>;
  goBack(): Promise<BrowserState>;
  goForward(): Promise<BrowserState>;
  reload(): Promise<BrowserState>;
  goHome(): Promise<BrowserState>;
  getGitHubPatStatus(): Promise<GitHubPatStatus>;
  saveGitHubPat(pat: string): Promise<void>;
  clearGitHubPat(): Promise<void>;
  setSettingsExpanded(expanded: boolean): Promise<void>;
  onStateChange(callback: (state: BrowserState) => void): () => void;
}
