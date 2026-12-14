export const IPC_CHANNELS = {
  getState: "browser:get-state",
  stateChanged: "browser:state-changed",
  navigate: "browser:navigate",
  goBack: "browser:go-back",
  goForward: "browser:go-forward",
  reload: "browser:reload",
  goHome: "browser:go-home",
  getUpdateKeyStatus: "updater:get-key-status",
  saveUpdateKey: "updater:save-key",
  clearUpdateKey: "updater:clear-key",
  setSettingsExpanded: "settings:set-expanded"
} as const;
