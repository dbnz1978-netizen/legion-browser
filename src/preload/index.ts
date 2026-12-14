import { contextBridge, ipcRenderer } from "electron";
import type { BrowserApi, BrowserState } from "../shared/browser-api.js";
import { IPC_CHANNELS } from "../shared/ipc-channels.js";

const browserApi: BrowserApi = {
  getState: () => ipcRenderer.invoke(IPC_CHANNELS.getState),

  navigate: (address) =>
    ipcRenderer.invoke(IPC_CHANNELS.navigate, address),

  goBack: () =>
    ipcRenderer.invoke(IPC_CHANNELS.goBack),

  goForward: () =>
    ipcRenderer.invoke(IPC_CHANNELS.goForward),

  reload: () =>
    ipcRenderer.invoke(IPC_CHANNELS.reload),

  goHome: () =>
    ipcRenderer.invoke(IPC_CHANNELS.goHome),

  getUpdateKeyStatus: () =>
    ipcRenderer.invoke(IPC_CHANNELS.getUpdateKeyStatus),

  saveUpdateKey: (key) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveUpdateKey, key),

  clearUpdateKey: () =>
    ipcRenderer.invoke(IPC_CHANNELS.clearUpdateKey),

  setSettingsExpanded: (expanded) =>
    ipcRenderer.invoke(IPC_CHANNELS.setSettingsExpanded, expanded),

  onStateChange: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: BrowserState): void => {
      callback(state);
    };

    ipcRenderer.on(IPC_CHANNELS.stateChanged, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.stateChanged, listener);
  }
};

contextBridge.exposeInMainWorld("legion", browserApi);
