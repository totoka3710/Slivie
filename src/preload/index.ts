import { contextBridge, ipcRenderer } from 'electron';
import {
  DetachablePaneId,
  IPC_CHANNELS,
  PresentationWindowStatus,
  SlivieBridgeAPI,
} from '@shared/ipc/channels';
import {
  ExportProgressEvent,
  OfflineRenderCommand,
} from '@shared/schema/export';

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

  getDisplays: () => ipcRenderer.invoke(IPC_CHANNELS.DISPLAY_GET_ALL),

  startPresentation: (options) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESENTATION_START, options),

  stopPresentation: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESENTATION_STOP),

  getPresentationStatus: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESENTATION_GET_STATUS),

  swapPresentationDisplays: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESENTATION_SWAP_DISPLAYS),

  setPresentationDisplays: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESENTATION_SET_DISPLAYS, params),

  togglePresenterWindow: (open) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESENTATION_TOGGLE_PRESENTER, open),

  setAudienceFullscreen: (fullscreen) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESENTATION_SET_AUDIENCE_FULLSCREEN, fullscreen),

  focusPresentationWindow: (target) =>
    ipcRenderer.invoke(IPC_CHANNELS.PRESENTATION_FOCUS_WINDOW, target),

  onPresentationStatusChanged: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      status: PresentationWindowStatus,
    ) => {
      callback(status);
    };
    ipcRenderer.on(IPC_CHANNELS.PRESENTATION_STATUS_CHANGED, handler);
    return () => {
      ipcRenderer.removeListener(
        IPC_CHANNELS.PRESENTATION_STATUS_CHANGED,
        handler,
      );
    };
  },

  importPptxDialog: (params) =>
    ipcRenderer.invoke(IPC_CHANNELS.PPTX_IMPORT, params),

  startExport: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.EXPORT_START, request),

  cancelExport: (jobId) =>
    ipcRenderer.invoke(IPC_CHANNELS.EXPORT_CANCEL, jobId),

  revealExportPath: (targetPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.EXPORT_REVEAL, targetPath),

  onExportProgress: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      ev: ExportProgressEvent,
    ) => {
      callback(ev);
    };
    ipcRenderer.on(IPC_CHANNELS.EXPORT_PROGRESS, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.EXPORT_PROGRESS, handler);
    };
  },

  onExportRenderCommand: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      cmd: OfflineRenderCommand,
    ) => {
      callback(cmd);
    };
    ipcRenderer.on(IPC_CHANNELS.EXPORT_RENDER_COMMAND, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.EXPORT_RENDER_COMMAND, handler);
    };
  },

  sendExportRenderResponse: (response) => {
    ipcRenderer.send(IPC_CHANNELS.EXPORT_RENDER_RESPONSE, response);
  },
};

contextBridge.exposeInMainWorld('slivieApi', slivieApi);
