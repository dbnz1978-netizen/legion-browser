import { contextBridge, ipcRenderer } from "electron";
import type {
  AppSettings,
  BrowserApi,
  BrowserViewState,
  SidePanelLayout
} from "../shared/browser-api.js";
import type {
  IntellectUpdate,
  IntellectsApi
} from "../shared/intellects-api.js";
import type { ProxiesApi } from "../shared/proxy-api.js";

// Sandboxed preload scripts cannot import local modules at runtime, so these
// channel names intentionally mirror src/shared/ipc-channels.ts.
const CHANNELS = {
  browserGetState: "browser:get-state",
  browserStateChanged: "browser:state-changed",
  browserCreateTab: "browser:create-tab",
  browserCloseTab: "browser:close-tab",
  browserActivateTab: "browser:activate-tab",
  browserAddActiveTabToSaved: "browser:add-active-tab-to-saved",
  browserNavigate: "browser:navigate",
  browserGoBack: "browser:go-back",
  browserGoForward: "browser:go-forward",
  browserReload: "browser:reload",
  browserStop: "browser:stop",
  browserGoHome: "browser:go-home",
  settingsOpen: "settings:open",
  settingsClose: "settings:close",
  settingsGet: "settings:get",
  settingsUpdate: "settings:update",
  windowMinimize: "window:minimize",
  windowToggleMaximize: "window:toggle-maximize",
  windowClose: "window:close",
  sidePanelToggle: "sidepanel:toggle",
  sidePanelSetWidth: "sidepanel:set-width",
  sidePanelSetLeftWidth: "sidepanel:set-left-width",
  sidePanelGetLayout: "sidepanel:get-layout",
  sidePanelLayoutChanged: "sidepanel:layout-changed",
  intellectsList: "intellects:list",
  intellectsImport: "intellects:import",
  intellectsUpdate: "intellects:update",
  intellectsRemove: "intellects:remove",
  intellectsOpen: "intellects:open",
  intellectsChanged: "intellects:changed",
  proxiesList: "proxies:list",
  proxiesCreate: "proxies:create",
  proxiesUpdate: "proxies:update",
  proxiesRemoveMany: "proxies:remove-many",
  proxiesImportText: "proxies:import-text",
  proxiesImportFile: "proxies:import-file",
  proxiesExport: "proxies:export-selected",
  proxiesCheck: "proxies:check"
} as const;

const browserApi: BrowserApi = {
  getState: () => ipcRenderer.invoke(CHANNELS.browserGetState),
  createTab: () => ipcRenderer.invoke(CHANNELS.browserCreateTab),
  closeTab: (tabId) => ipcRenderer.invoke(CHANNELS.browserCloseTab, tabId),
  activateTab: (tabId) => ipcRenderer.invoke(CHANNELS.browserActivateTab, tabId),
  addActiveTabToSavedTabs: () =>
    ipcRenderer.invoke(CHANNELS.browserAddActiveTabToSaved),
  navigate: (input) => ipcRenderer.invoke(CHANNELS.browserNavigate, input),
  goBack: () => ipcRenderer.invoke(CHANNELS.browserGoBack),
  goForward: () => ipcRenderer.invoke(CHANNELS.browserGoForward),
  reload: () => ipcRenderer.invoke(CHANNELS.browserReload),
  stop: () => ipcRenderer.invoke(CHANNELS.browserStop),
  goHome: () => ipcRenderer.invoke(CHANNELS.browserGoHome),
  openSettings: () => ipcRenderer.invoke(CHANNELS.settingsOpen),
  closeSettings: () => ipcRenderer.invoke(CHANNELS.settingsClose),
  minimizeWindow: () => ipcRenderer.invoke(CHANNELS.windowMinimize),
  toggleMaximizeWindow: () =>
    ipcRenderer.invoke(CHANNELS.windowToggleMaximize),
  closeWindow: () => ipcRenderer.invoke(CHANNELS.windowClose),
  toggleSidePanel: () => ipcRenderer.invoke(CHANNELS.sidePanelToggle),
  setSidePanelWidth: (width) =>
    ipcRenderer.invoke(CHANNELS.sidePanelSetWidth, width),
  setLeftColumnWidth: (width) =>
    ipcRenderer.invoke(CHANNELS.sidePanelSetLeftWidth, width),
  getSidePanelLayout: () => ipcRenderer.invoke(CHANNELS.sidePanelGetLayout),
  onSidePanelLayoutChange: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      layout: SidePanelLayout
    ): void => callback(layout);
    ipcRenderer.on(CHANNELS.sidePanelLayoutChanged, listener);
    return () =>
      ipcRenderer.removeListener(CHANNELS.sidePanelLayoutChanged, listener);
  },
  getSettings: () => ipcRenderer.invoke(CHANNELS.settingsGet),
  updateSettings: (settings: AppSettings) =>
    ipcRenderer.invoke(CHANNELS.settingsUpdate, settings),
  onStateChange: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: BrowserViewState
    ): void => callback(state);
    ipcRenderer.on(CHANNELS.browserStateChanged, listener);
    return () => ipcRenderer.removeListener(CHANNELS.browserStateChanged, listener);
  }
};

contextBridge.exposeInMainWorld("legion", browserApi);

const intellectsApi: IntellectsApi = {
  list: () => ipcRenderer.invoke(CHANNELS.intellectsList),
  importArchive: (fileName, dataBase64) =>
    ipcRenderer.invoke(CHANNELS.intellectsImport, fileName, dataBase64),
  update: (id, patch: IntellectUpdate) =>
    ipcRenderer.invoke(CHANNELS.intellectsUpdate, id, patch),
  remove: (id) => ipcRenderer.invoke(CHANNELS.intellectsRemove, id),
  open: (id, options) =>
    ipcRenderer.invoke(CHANNELS.intellectsOpen, id, options),
  onChanged: (callback) => {
    const listener = (): void => callback();
    ipcRenderer.on(CHANNELS.intellectsChanged, listener);
    return () => ipcRenderer.removeListener(CHANNELS.intellectsChanged, listener);
  }
};

contextBridge.exposeInMainWorld("intellects", intellectsApi);

const proxiesApi: ProxiesApi = {
  list: () => ipcRenderer.invoke(CHANNELS.proxiesList),
  create: (input) => ipcRenderer.invoke(CHANNELS.proxiesCreate, input),
  update: (id, input) => ipcRenderer.invoke(CHANNELS.proxiesUpdate, id, input),
  removeMany: (ids) => ipcRenderer.invoke(CHANNELS.proxiesRemoveMany, ids),
  importText: (text) =>
    ipcRenderer.invoke(CHANNELS.proxiesImportText, text),
  importFile: () => ipcRenderer.invoke(CHANNELS.proxiesImportFile),
  exportSelected: (ids) =>
    ipcRenderer.invoke(CHANNELS.proxiesExport, ids),
  check: (ids) => ipcRenderer.invoke(CHANNELS.proxiesCheck, ids)
};

contextBridge.exposeInMainWorld("proxies", proxiesApi);
