import path from 'node:path';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { app, BrowserWindow, dialog, ipcMain, protocol } from 'electron';
import {
  DetachablePaneId,
  ExportJsonPresetResult,
  ImportAssetResult,
  ImportJsonPresetResult,
  ImportPptxResult,
  ImportScriptResult,
  IPC_CHANNELS,
  OpenProjectResult,
  ProjectSourceFormat,
  RelinkResult,
  SaveProjectResult,
  StartPresentationOptions,
  UserExtraPresetsData,
} from '@shared/ipc/channels';
import { MaterialPreset, SlivieProject } from '@shared/schema/project';
import { PptxImportOptions } from '@shared/schema/pptxReport';
import { ExportJobRequest } from '@shared/schema/export';
import { importPptxFromFile } from './pptx/pptxImporter';
import { ExportCoordinator } from './export/exportCoordinator';
import {
  evaluateProjectAssetsAvailability,
  importMediaFiles,
  importScriptFiles,
  listSampleScriptsFromDisk,
  loadUserExtraPresetsFromDisk,
  loadUserPresetsFromDisk,
  openProjectFromFile,
  relinkMissingAssetsInDirectory,
  relinkSingleAssetToFile,
  saveSlvToFile,
  saveSlvzPackageToFile,
  saveUserExtraPresetsToDisk,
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

function getUserExtraPresetsPath(): string {
  return path.join(app.getPath('userData'), 'user_extra_presets.json');
}

function resolveSampleScriptsDir(): string {
  const candidates = [
    path.resolve(app.getAppPath(), 'resources/sample_scripts'),
    path.resolve(__dirname, '../../resources/sample_scripts'),
    path.resolve(process.cwd(), 'resources/sample_scripts'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

function mimeTypeForMediaPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mp4':
    case '.m4v':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.mov':
      return 'video/quicktime';
    case '.ogv':
      return 'video/ogg';
    case '.glb':
      return 'model/gltf-binary';
    case '.gltf':
      return 'model/gltf+json';
    case '.bin':
      return 'application/octet-stream';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.svg':
      return 'image/svg+xml';
    case '.bmp':
      return 'image/bmp';
    case '.tif':
    case '.tiff':
      return 'image/tiff';
    case '.wav':
      return 'audio/wav';
    case '.mp3':
      return 'audio/mpeg';
    case '.ogg':
    case '.oga':
      return 'audio/ogg';
    case '.m4a':
    case '.aac':
      return 'audio/mp4';
    case '.flac':
      return 'audio/flac';
    case '.js':
      return 'application/javascript';
    default:
      return 'application/octet-stream';
  }
}

function serveLocalFileWithRanges(
  localPath: string,
  request: Request,
): Response {
  if (!localPath || !fs.existsSync(localPath)) {
    return new Response('Media Offline', { status: 404 });
  }
  const stat = fs.statSync(localPath);
  if (!stat.isFile()) {
    return new Response('Not a file', { status: 404 });
  }

  const fileSize = stat.size;
  const contentType = mimeTypeForMediaPath(localPath);
  const baseHeaders: Record<string, string> = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  };

  if (request.method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(fileSize),
      },
    });
  }

  const rangeHeader = request.headers.get('range');
  if (rangeHeader && fileSize > 0) {
    const m = /bytes=(\d*)-(\d*)/i.exec(rangeHeader);
    if (m) {
      let start = m[1] ? Number.parseInt(m[1], 10) : 0;
      let end = m[2] ? Number.parseInt(m[2], 10) : fileSize - 1;
      if (!m[1] && m[2]) {
        const suffixLen = Number.parseInt(m[2], 10);
        start = Math.max(0, fileSize - suffixLen);
        end = fileSize - 1;
      }
      start = Math.max(0, Math.min(fileSize - 1, start));
      end = Math.max(start, Math.min(fileSize - 1, end));
      const chunkLength = end - start + 1;
      const nodeStream = fs.createReadStream(localPath, { start, end });
      const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
      return new Response(webStream, {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Content-Length': String(chunkLength),
        },
      });
    }
  }

  const nodeStream = fs.createReadStream(localPath);
  const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
  return new Response(webStream, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(fileSize),
    },
  });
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
                name: 'All Supported Media',
                extensions: [
                  'png',
                  'jpg',
                  'jpeg',
                  'webp',
                  'gif',
                  'svg',
                  'bmp',
                  'mp4',
                  'm4v',
                  'webm',
                  'mov',
                  'ogv',
                  'wav',
                  'mp3',
                  'ogg',
                  'glb',
                  'gltf',
                ],
              },
              {
                name: 'Images',
                extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'],
              },
              {
                name: 'Videos (MP4 / WebM)',
                extensions: ['mp4', 'm4v', 'webm', 'mov', 'ogv'],
              },
              {
                name: '3D Models (.glb / .gltf)',
                extensions: ['glb', 'gltf'],
              },
              {
                name: 'Audio',
                extensions: ['wav', 'mp3', 'ogg'],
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

  ipcMain.handle(IPC_CHANNELS.PRESETS_LOAD_USER_EXTRA, async () => {
    return loadUserExtraPresetsFromDisk(getUserExtraPresetsPath());
  });

  ipcMain.handle(
    IPC_CHANNELS.PRESETS_SAVE_USER_EXTRA,
    async (_event, data: UserExtraPresetsData) => {
      return saveUserExtraPresetsToDisk(getUserExtraPresetsPath(), data);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.PRESET_EXPORT_JSON,
    async (
      _event,
      params: {
        suggestedName: string;
        jsonContent: string;
        explicitPath?: string;
      },
    ): Promise<ExportJsonPresetResult> => {
      try {
        let targetPath = params.explicitPath;
        if (!targetPath) {
          const parent = wm.getMainWindow() ?? undefined;
          const safeDefault = `${(params.suggestedName || 'slivie_preset').replace(/[^a-zA-Z0-9._-]/g, '_')}.slvpreset.json`;
          const res = await dialog.showSaveDialog(parent as BrowserWindow, {
            title: 'Export Slivie Preset JSON',
            defaultPath: safeDefault,
            filters: [
              { name: 'Slivie Preset JSON (.json)', extensions: ['json'] },
            ],
          });
          if (res.canceled || !res.filePath) {
            return { canceled: true };
          }
          targetPath = res.filePath;
        }
        if (!targetPath.toLowerCase().endsWith('.json')) {
          targetPath = `${targetPath}.json`;
        }
        fs.mkdirSync(path.dirname(path.resolve(targetPath)), { recursive: true });
        fs.writeFileSync(targetPath, params.jsonContent, 'utf8');
        return { canceled: false, filePath: targetPath };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.PRESET_IMPORT_JSON,
    async (
      _event,
      params?: { explicitPath?: string },
    ): Promise<ImportJsonPresetResult> => {
      try {
        let targetPath = params?.explicitPath;
        if (!targetPath) {
          const parent = wm.getMainWindow() ?? undefined;
          const res = await dialog.showOpenDialog(parent as BrowserWindow, {
            title: 'Import Slivie Preset JSON',
            properties: ['openFile'],
            filters: [
              { name: 'Slivie Preset JSON (.json)', extensions: ['json'] },
            ],
          });
          if (res.canceled || res.filePaths.length === 0) {
            return { canceled: true };
          }
          targetPath = res.filePaths[0];
        }
        const jsonContent = fs.readFileSync(path.resolve(targetPath), 'utf8');
        return { canceled: false, filePath: targetPath, jsonContent };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.SCRIPT_IMPORT,
    async (
      _event,
      params: { currentProjectPath?: string | null; explicitPaths?: string[] },
    ): Promise<ImportScriptResult> => {
      try {
        let paths = params.explicitPaths;
        if (!paths || paths.length === 0) {
          const parent = wm.getMainWindow() ?? undefined;
          const res = await dialog.showOpenDialog(parent as BrowserWindow, {
            title: 'Import External Slivie Script (.slv.js / .js)',
            properties: ['openFile', 'multiSelections'],
            filters: [
              { name: 'Slivie Scripts (.slv.js, .js)', extensions: ['js', 'mjs'] },
            ],
          });
          if (res.canceled || res.filePaths.length === 0) {
            return { canceled: true };
          }
          paths = res.filePaths;
        }
        const scripts = importScriptFiles(paths, params.currentProjectPath);
        return { canceled: false, scripts };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle(IPC_CHANNELS.SCRIPT_LIST_SAMPLES, async () => {
    return listSampleScriptsFromDisk(resolveSampleScriptsDir());
  });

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

  ipcMain.handle(IPC_CHANNELS.DISPLAY_GET_ALL, async () => {
    return wm.getDisplays();
  });

  ipcMain.handle(
    IPC_CHANNELS.PRESENTATION_START,
    async (_event, options?: StartPresentationOptions) => {
      return wm.startPresentation(options);
    },
  );

  ipcMain.handle(IPC_CHANNELS.PRESENTATION_STOP, async () => {
    return wm.stopPresentation();
  });

  ipcMain.handle(IPC_CHANNELS.PRESENTATION_GET_STATUS, async () => {
    return wm.getPresentationStatus();
  });

  ipcMain.handle(IPC_CHANNELS.PRESENTATION_SWAP_DISPLAYS, async () => {
    return wm.swapPresentationDisplays();
  });

  ipcMain.handle(
    IPC_CHANNELS.PRESENTATION_SET_DISPLAYS,
    async (
      _event,
      params: { audienceDisplayId?: number; presenterDisplayId?: number },
    ) => {
      return wm.setPresentationDisplays(params);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.PRESENTATION_TOGGLE_PRESENTER,
    async (_event, open?: boolean) => {
      return wm.togglePresenterWindow(open);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.PRESENTATION_SET_AUDIENCE_FULLSCREEN,
    async (_event, fullscreen: boolean) => {
      return wm.setAudienceFullscreen(fullscreen);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.PRESENTATION_FOCUS_WINDOW,
    async (_event, target: 'audience' | 'presenter' | 'main') => {
      return wm.focusPresentationWindow(target);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.PPTX_IMPORT,
    async (
      _event,
      params?: { explicitPath?: string; options?: PptxImportOptions },
    ): Promise<ImportPptxResult> => {
      try {
        let targetPath = params?.explicitPath;
        if (!targetPath) {
          const parent = wm.getMainWindow() ?? undefined;
          const res = await dialog.showOpenDialog(parent as BrowserWindow, {
            title: 'Import PowerPoint Presentation (.pptx)',
            properties: ['openFile'],
            filters: [
              {
                name: 'PowerPoint Presentation (.pptx)',
                extensions: ['pptx'],
              },
            ],
          });
          if (res.canceled || res.filePaths.length === 0) {
            return { canceled: true };
          }
          targetPath = res.filePaths[0];
        }

        const slug = path
          .basename(targetPath, path.extname(targetPath))
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 36);
        const defaultMediaDir = path.join(
          app.getPath('userData'),
          'imported_pptx_media',
          `${slug || 'pptx'}_${Date.now().toString(36)}`,
        );

        const imported = importPptxFromFile(targetPath, {
          ...params?.options,
          extractMediaDir: params?.options?.extractMediaDir ?? defaultMediaDir,
        });

        return {
          canceled: false,
          filePath: targetPath,
          project: imported.project,
          assetStatuses: imported.assetStatuses,
          report: imported.report,
        };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  // Phase 6B: Unified Export Coordinator (PPTX Mode A/B, MP4/WebM, PDF, PNG Sequence)
  const exportCoordinator = new ExportCoordinator(wm);

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_START,
    async (_event, request: ExportJobRequest) => {
      return exportCoordinator.runExport(request);
    },
  );

  ipcMain.handle(IPC_CHANNELS.EXPORT_CANCEL, async (_event, jobId: string) => {
    return exportCoordinator.cancelJob(jobId);
  });

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_REVEAL,
    async (_event, targetPath: string) => {
      return exportCoordinator.revealInFolder(targetPath);
    },
  );
}

app.whenReady().then(() => {
  protocol.handle('slivie-media', (request) => {
    const parsed = new URL(request.url);
    let localPath: string | null = null;
    if (parsed.hostname === 'dir') {
      // Path-based directory URL for .gltf external .bin / texture resolution:
      // slivie-media://dir/<base64url-dir>/<relative-file-path>
      const parts = parsed.pathname.replace(/^\/+/, '').split('/');
      const encodedDir = parts.shift() ?? '';
      const relPath = parts.map((seg) => decodeURIComponent(seg)).join('/');
      if (encodedDir && relPath && !relPath.includes('..')) {
        try {
          const baseDir = Buffer.from(encodedDir, 'base64url').toString('utf8');
          localPath = path.resolve(baseDir, relPath);
        } catch {
          localPath = null;
        }
      }
    } else {
      localPath = parsed.searchParams.get('path');
    }
    if (!localPath) {
      return new Response('Media Offline', { status: 404 });
    }
    return serveLocalFileWithRanges(localPath, request);
  });

  const preloadPath = path.join(__dirname, '../preload/index.js');
  windowManager = new WindowManager(preloadPath);
  registerIpcHandlers(windowManager);
  windowManager.attachDisplayListeners();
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
