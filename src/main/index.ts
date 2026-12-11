import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, net, protocol } from 'electron';
import {
  DetachablePaneId,
  IPC_CHANNELS,
  ImportAssetResult,
  OpenProjectResult,
  ProjectSourceFormat,
  RelinkResult,
  SaveProjectResult,
} from '@shared/ipc/channels';
import { MaterialPreset, SlivieProject } from '@shared/schema/project';
import {
  evaluateProjectAssetsAvailability,
  importMediaFiles,
  loadUserPresetsFromDisk,
  openProjectFromFile,
  relinkMissingAssetsInDirectory,
  relinkSingleAssetToFile,
  saveSlvToFile,
  saveSlvzPackageToFile,
  saveUserPresetsToDisk,
} from './projectIO';
import { WindowManager } from './windowManager';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'slivie-media',
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let windowManager: WindowManager | null = null;

function getUserPresetsPath(): string {
  return path.join(app.getPath('userData'), 'user_material_presets.json');
}

function registerIpcHandlers(wm: WindowManager): void {
  ipcMain.handle(
    IPC_CHANNELS.PROJECT_OPEN,
    async (_event, explicitPath?: string): Promise<OpenProjectResult> => {
      try {
        let targetPath = explicitPath;
        if (!targetPath) {
          const parent = wm.getMainWindow() ?? undefined;
          const res = await dialog.showOpenDialog(parent as BrowserWindow, {
            title: 'Open Slivie Project',
            properties: ['openFile'],
            filters: [
              { name: 'Slivie Projects (.slv, .slvz)', extensions: ['slv', 'slvz'] },
              { name: 'Slivie Project (.slv)', extensions: ['slv'] },
              { name: 'Slivie Package (.slvz)', extensions: ['slvz'] },
            ],
          });
          if (res.canceled || res.filePaths.length === 0) {
            return { canceled: true };
          }
          targetPath = res.filePaths[0];
        }

        const loaded = openProjectFromFile(targetPath);
        return {
          canceled: false,
          filePath: targetPath,
          format: loaded.format,
          project: loaded.project,
          assetStatuses: loaded.assetStatuses,
        };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.PROJECT_SAVE_SLV,
    async (
      _event,
      params: {
        project: SlivieProject;
        targetPath?: string;
        currentFormat: ProjectSourceFormat;
      },
    ): Promise<SaveProjectResult> => {
      try {
        if (params.currentFormat === 'slvz') {
          return {
            canceled: false,
            error:
              'Package (.slvz) projects cannot be unpacked back to external-reference (.slv). Use Save Package (.slvz).',
          };
        }

        let targetPath = params.targetPath;
        if (!targetPath) {
          const parent = wm.getMainWindow() ?? undefined;
          const res = await dialog.showSaveDialog(parent as BrowserWindow, {
            title: 'Save Slivie Project (.slv)',
            defaultPath: `${params.project.meta.name || 'project'}.slv`,
            filters: [{ name: 'Slivie Project (.slv)', extensions: ['slv'] }],
          });
          if (res.canceled || !res.filePath) {
            return { canceled: true };
          }
          targetPath = res.filePath;
        }

        if (!targetPath.toLowerCase().endsWith('.slv')) {
          targetPath = `${targetPath}.slv`;
        }

        const saved = saveSlvToFile(
          params.project,
          targetPath,
          params.currentFormat,
        );
        return {
          canceled: false,
          filePath: targetPath,
          format: 'slv',
          project: saved,
        };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.PROJECT_SAVE_SLVZ,
    async (
      _event,
      params: {
        project: SlivieProject;
        currentProjectPath?: string | null;
        targetPath?: string;
      },
    ): Promise<SaveProjectResult> => {
      try {
        let targetPath = params.targetPath;
        if (!targetPath) {
          const parent = wm.getMainWindow() ?? undefined;
          const res = await dialog.showSaveDialog(parent as BrowserWindow, {
            title: 'Save as Package (.slvz)',
            defaultPath: `${params.project.meta.name || 'project'}.slvz`,
            filters: [{ name: 'Slivie Package (.slvz)', extensions: ['slvz'] }],
          });
          if (res.canceled || !res.filePath) {
            return { canceled: true };
          }
          targetPath = res.filePath;
        }

        if (!targetPath.toLowerCase().endsWith('.slvz')) {
          targetPath = `${targetPath}.slvz`;
        }

        const saved = saveSlvzPackageToFile(
          params.project,
          targetPath,
          params.currentProjectPath,
        );
        return {
          canceled: false,
          filePath: targetPath,
          format: 'slvz',
          project: saved,
        };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSET_IMPORT,
    async (
      _event,
      params: { currentProjectPath?: string | null; explicitPaths?: string[] },
    ): Promise<ImportAssetResult> => {
      try {
        let paths = params.explicitPaths;
        if (!paths || paths.length === 0) {
          const parent = wm.getMainWindow() ?? undefined;
          const res = await dialog.showOpenDialog(parent as BrowserWindow, {
            title: 'Import Media Assets',
            properties: ['openFile', 'multiSelections'],
            filters: [
              {
                name: 'Images & Media',
                extensions: [
                  'png',
                  'jpg',
                  'jpeg',
                  'webp',
                  'gif',
                  'svg',
                  'bmp',
                  'mp4',
                  'webm',
                  'wav',
                  'mp3',
                  'ogg',
                  'glb',
                  'gltf',
                ],
              },
            ],
          });
          if (res.canceled || res.filePaths.length === 0) {
            return { canceled: true };
          }
          paths = res.filePaths;
        }

        const assets = importMediaFiles(paths, params.currentProjectPath);
        return {
          canceled: false,
          assets,
        };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSET_CHECK,
    async (
      _event,
      params: {
        project: SlivieProject;
        currentProjectPath?: string | null;
      },
    ) => {
      return evaluateProjectAssetsAvailability(
        params.project,
        params.currentProjectPath,
      );
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSET_RELINK_FOLDER,
    async (
      _event,
      params: {
        project: SlivieProject;
        missingAssetIds: string[];
        currentProjectPath?: string | null;
        explicitFolder?: string;
      },
    ): Promise<RelinkResult> => {
      try {
        let folder = params.explicitFolder;
        if (!folder) {
          const parent = wm.getMainWindow() ?? undefined;
          const res = await dialog.showOpenDialog(parent as BrowserWindow, {
            title: 'Select Folder to Batch-Relink Missing Media',
            properties: ['openDirectory'],
          });
          if (res.canceled || res.filePaths.length === 0) {
            return {
              canceled: true,
              relinkedIds: [],
              updatedAssets: {},
              assetStatuses: {},
            };
          }
          folder = res.filePaths[0];
        }

        const out = relinkMissingAssetsInDirectory({
          project: params.project,
          missingAssetIds: params.missingAssetIds,
          searchFolder: folder,
          currentProjectPath: params.currentProjectPath,
        });
        return {
          canceled: false,
          ...out,
        };
      } catch (err) {
        return {
          canceled: false,
          relinkedIds: [],
          updatedAssets: {},
          assetStatuses: {},
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSET_RELINK_SINGLE,
    async (
      _event,
      params: {
        project: SlivieProject;
        assetId: string;
        currentProjectPath?: string | null;
        explicitFilePath?: string;
      },
    ): Promise<RelinkResult> => {
      try {
        let targetFile = params.explicitFilePath;
        if (!targetFile) {
          const parent = wm.getMainWindow() ?? undefined;
          const res = await dialog.showOpenDialog(parent as BrowserWindow, {
            title: 'Locate Replacement Media File',
            properties: ['openFile'],
          });
          if (res.canceled || res.filePaths.length === 0) {
            return {
              canceled: true,
              relinkedIds: [],
              updatedAssets: {},
              assetStatuses: {},
            };
          }
          targetFile = res.filePaths[0];
        }

        const out = relinkSingleAssetToFile({
          project: params.project,
          assetId: params.assetId,
          targetFilePath: targetFile,
          currentProjectPath: params.currentProjectPath,
        });
        return {
          canceled: false,
          ...out,
        };
      } catch (err) {
        return {
          canceled: false,
          relinkedIds: [],
          updatedAssets: {},
          assetStatuses: {},
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(IPC_CHANNELS.PRESETS_LOAD_USER, async () => {
    return loadUserPresetsFromDisk(getUserPresetsPath());
  });

  ipcMain.handle(
    IPC_CHANNELS.PRESETS_SAVE_USER,
    async (_event, presets: MaterialPreset[]) => {
      return saveUserPresetsToDisk(getUserPresetsPath(), presets);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.WINDOW_DETACH_PANE,
    async (_event, paneId: DetachablePaneId) => {
      return wm.detachPane(paneId);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.WINDOW_DOCK_PANE,
    async (_event, paneId: DetachablePaneId) => {
      return wm.dockPane(paneId);
    },
  );

  ipcMain.handle(IPC_CHANNELS.WINDOW_GET_DETACHED, async () => {
    return wm.getDetachedPanes();
  });
}

app.whenReady().then(() => {
  protocol.handle('slivie-media', (request) => {
    const parsed = new URL(request.url);
    const localPath = parsed.searchParams.get('path');
    if (!localPath || !fs.existsSync(localPath)) {
      return new Response('Media Offline', { status: 404 });
    }
    return net.fetch(pathToFileURL(localPath).toString());
  });

  const preloadPath = path.join(__dirname, '../preload/index.js');
  windowManager = new WindowManager(preloadPath);
  registerIpcHandlers(windowManager);
  windowManager.createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && windowManager) {
      windowManager.createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
