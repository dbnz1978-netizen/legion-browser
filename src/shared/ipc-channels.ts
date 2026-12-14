export const IPC_CHANNELS = {
  getState: "browser:get-state",
  stateChanged: "browser:state-changed",
  navigate: "browser:navigate",
  goBack: "browser:go-back",
  goForward: "browser:go-forward",
  reload: "browser:reload",
  goHome: "browser:go-home",
  getGitHubPatStatus: "updater:get-github-pat-status",
  saveGitHubPat: "updater:save-github-pat",
  clearGitHubPat: "updater:clear-github-pat",
  setSettingsExpanded: "settings:set-expanded"
} as const;
