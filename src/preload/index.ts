import { contextBridge, ipcRenderer } from 'electron';
import {
  DetachablePaneId,
  IPC_CHANNELS,
  SlivieBridgeAPI,
} from '@shared/ipc/channels';

const slivieApi: SlivieBridgeAPI = {
  openProjectDialog: (explicitPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_OPEN, explicitPath),

  saveProjectSlv: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_SAVE_SLV, params),

  saveProjectPackageSlvz: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_SAVE_SLVZ, params),

  importMediaDialog: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_IMPORT, params),

  checkAssetsAvailability: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_CHECK, params),

  relinkMissingAssetsByFolder: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_RELINK_FOLDER, params),

  relinkSingleAsset: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_RELINK_SINGLE, params),

  loadUserPresets: () => ipcRenderer.invoke(IPC_CHANNELS.PRESETS_LOAD_USER),

  saveUserPresets: (presets) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESETS_SAVE_USER, presets),

  loadUserExtraPresets: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESETS_LOAD_USER_EXTRA),

  saveUserExtraPresets: (data) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESETS_SAVE_USER_EXTRA, data),

  exportJsonPresetFile: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESET_EXPORT_JSON, params),

  importJsonPresetFile: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESET_IMPORT_JSON, params),

  importScriptDialog: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_IMPORT, params),

  listSampleScripts: () =>
    ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_LIST_SAMPLES),

  detachPane: (paneId) =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_DETACH_PANE, paneId),

  dockPane: (paneId) =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_DOCK_PANE, paneId),

  getDetachedPanes: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_GET_DETACHED),

  onDetachedPanesChanged: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      panes: DetachablePaneId[],
    ) => {
      callback(panes);
    };
    ipcRenderer.on(IPC_CHANNELS.WINDOW_DETACHED_CHANGED, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_DETACHED_CHANGED, handler);
    };
  },
};

contextBridge.exposeInMainWorld('slivieApi', slivieApi);
