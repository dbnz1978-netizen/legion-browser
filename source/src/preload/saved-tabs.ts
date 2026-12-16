import { contextBridge, ipcRenderer } from "electron";
import type {
  SavedTab,
  SavedTabsExportResult,
  SavedTabsImportResult,
  SavedTabInput,
  SavedTabsApi
} from "../shared/saved-tabs-api.js";

// Sandboxed preloads mirror IPC channel names instead of importing the main
// process channel table.
const CHANNELS = {
  savedTabsList: "saved-tabs:list",
  savedTabsCreate: "saved-tabs:create",
  savedTabsUpdate: "saved-tabs:update",
  savedTabsRemove: "saved-tabs:remove",
  savedTabsRemoveMany: "saved-tabs:remove-many",
  savedTabsOpen: "saved-tabs:open",
  savedTabsExport: "saved-tabs:export-selected",
  savedTabsImport: "saved-tabs:import-file",
  savedTabsProxyOptions: "saved-tabs:proxy-options",
  savedTabsChanged: "saved-tabs:changed"
} as const;

const savedTabsApi: SavedTabsApi = {
  list: () => ipcRenderer.invoke(CHANNELS.savedTabsList),
  create: (input: SavedTabInput): Promise<SavedTab> =>
    ipcRenderer.invoke(CHANNELS.savedTabsCreate, input),
  update: (id: string, input: SavedTabInput): Promise<SavedTab> =>
    ipcRenderer.invoke(CHANNELS.savedTabsUpdate, id, input),
  remove: (id: string): Promise<void> =>
    ipcRenderer.invoke(CHANNELS.savedTabsRemove, id),
  removeMany: (ids: string[]): Promise<void> =>
    ipcRenderer.invoke(CHANNELS.savedTabsRemoveMany, ids),
  open: (id: string): Promise<void> =>
    ipcRenderer.invoke(CHANNELS.savedTabsOpen, id),
  exportSelected: (ids: string[]): Promise<SavedTabsExportResult> =>
    ipcRenderer.invoke(CHANNELS.savedTabsExport, ids),
  importFile: (): Promise<SavedTabsImportResult> =>
    ipcRenderer.invoke(CHANNELS.savedTabsImport),
  listProxyOptions: () => ipcRenderer.invoke(CHANNELS.savedTabsProxyOptions),
  onChanged: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on(CHANNELS.savedTabsChanged, listener);
    return () => ipcRenderer.removeListener(CHANNELS.savedTabsChanged, listener);
  }
};

// Every browser tab gets this preload so that the internal saved-tabs page can
// use the API. Remote pages must never receive the privileged object.
const isSavedTabsPage =
  window.location.protocol === "file:" &&
  window.location.pathname.endsWith("/renderer/saved-tabs/index.html");

if (isSavedTabsPage) {
  contextBridge.exposeInMainWorld("savedTabs", savedTabsApi);
}
