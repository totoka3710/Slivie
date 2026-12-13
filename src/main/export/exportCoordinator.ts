import path from 'node:path';
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import {
  AssetAvailabilityInfo,
  IPC_CHANNELS,
} from '@shared/ipc/channels';
import {
  ExportFormat,
  ExportJobRequest,
  ExportProgressEvent,
  ExportResult,
  OfflineRenderCommand,
  OfflineRenderCommandPayload,
  OfflineRenderResponse,
} from '@shared/schema/export';
import { evaluateProjectAssetsAvailability } from '../projectIO';
import { WindowManager } from '../windowManager';
import { exportVideoFile, VideoFrameProvider } from './videoExporter';
import {
  exportPdfFile,
  exportPngSequence,
  StillFramePngProvider,
} from './documentExporter';
import { exportPptxModeA, ModeAExportProvider } from '../pptx/pptxExporterModeA';
import { exportPptxModeB, ModeBFrameProvider } from '../pptx/pptxExporterModeB';

interface PendingRenderRpc {
  resolve: (resp: OfflineRenderResponse) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function sanitizeBaseName(name: string): string {
  const cleaned = (name || 'slivie_export')
    .trim()
    .replace(/[^a-zA-Z0-9_\-\u3040-\u30ff\u4e00-\u9faf]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'slivie_export';
}

function ensureExtension(filePath: string, ext: string): string {
  const dotExt = ext.startsWith('.') ? ext : `.${ext}`;
  return filePath.toLowerCase().endsWith(dotExt.toLowerCase())
    ? filePath
    : `${filePath}${dotExt}`;
}

export class ExportCoordinator {
  private wm: WindowManager;
  private activeJobs = new Map<string, AbortController>();
  private pendingRpcs = new Map<string, PendingRenderRpc>();
  private rpcSeq = 0;

  constructor(wm: WindowManager) {
    this.wm = wm;
    ipcMain.on(
      IPC_CHANNELS.EXPORT_RENDER_RESPONSE,
      (_event, resp: OfflineRenderResponse) => {
        const pending = this.pendingRpcs.get(resp.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingRpcs.delete(resp.requestId);
        pending.resolve(resp);
      },
    );
  }

  cancelJob(jobId: string): boolean {
    const controller = this.activeJobs.get(jobId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  async revealInFolder(targetPath: string): Promise<boolean> {
    if (!targetPath) return false;
    try {
      const abs = path.resolve(targetPath);
      shell.showItemInFolder(abs);
      return true;
    } catch {
      return false;
    }
  }

  private broadcastProgress(ev: ExportProgressEvent): void {
    const win = this.wm.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.EXPORT_PROGRESS, ev);
    }
  }

  private sendRenderRpc(
    win: BrowserWindow,
    cmdBody: OfflineRenderCommandPayload,
    signal?: AbortSignal,
    timeoutMs = 30000,
  ): Promise<OfflineRenderResponse> {
    if (signal?.aborted) {
      return Promise.reject(new Error('EXPORT_CANCELED'));
    }
    if (win.isDestroyed()) {
      return Promise.reject(new Error('Main renderer window closed during export.'));
    }

    const requestId = `exp_rpc_${Date.now().toString(36)}_${++this.rpcSeq}`;
    const fullCmd = { ...cmdBody, requestId } as OfflineRenderCommand;

    return new Promise<OfflineRenderResponse>((resolve, reject) => {
      const onAbort = (): void => {
        const entry = this.pendingRpcs.get(requestId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pendingRpcs.delete(requestId);
        }
        reject(new Error('EXPORT_CANCELED'));
      };

      const timer = setTimeout(() => {
        this.pendingRpcs.delete(requestId);
        signal?.removeEventListener('abort', onAbort);
        reject(new Error(`Offline WebGL2 render RPC timed out (${cmdBody.command}).`));
      }, timeoutMs);

      this.pendingRpcs.set(requestId, {
        resolve: (resp) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(resp);
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
        timer,
      });

      signal?.addEventListener('abort', onAbort, { once: true });
      win.webContents.send(IPC_CHANNELS.EXPORT_RENDER_COMMAND, fullCmd);
    });
  }

  private async resolveOutputTarget(
    request: ExportJobRequest,
  ): Promise<{ canceled: boolean; targetPath?: string }> {
    if (request.explicitOutputPath) {
      const raw = request.explicitOutputPath;
      switch (request.format) {
        case 'pptx-mode-a':
        case 'pptx-mode-b':
          return { canceled: false, targetPath: ensureExtension(raw, '.pptx') };
        case 'mp4':
          return { canceled: false, targetPath: ensureExtension(raw, '.mp4') };
        case 'webm':
          return { canceled: false, targetPath: ensureExtension(raw, '.webm') };
        case 'pdf':
          return { canceled: false, targetPath: ensureExtension(raw, '.pdf') };
        case 'png-sequence':
          return { canceled: false, targetPath: raw };
      }
    }

    const parent = this.wm.getMainWindow() ?? undefined;
    const base = sanitizeBaseName(request.project.meta.name);

    if (request.format === 'png-sequence') {
      const res = await dialog.showOpenDialog(parent as BrowserWindow, {
        title: 'Select Output Folder for PNG Sequence',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true };
      }
      return { canceled: false, targetPath: res.filePaths[0] };
    }

    const dialogConfig: Record<
      Exclude<ExportFormat, 'png-sequence'>,
      { title: string; defaultPath: string; filterName: string; ext: string }
    > = {
      'pptx-mode-a': {
        title: 'Export PowerPoint (.pptx — Mode A Editable)',
        defaultPath: `${base}_modeA.pptx`,
        filterName: 'PowerPoint Presentation (.pptx)',
        ext: 'pptx',
      },
      'pptx-mode-b': {
        title: 'Export PowerPoint (.pptx — Mode B Full Fidelity Video)',
        defaultPath: `${base}_modeB.pptx`,
        filterName: 'PowerPoint Presentation (.pptx)',
        ext: 'pptx',
      },
      mp4: {
        title: 'Export MP4 Video (H.264 / AAC)',
        defaultPath: `${base}.mp4`,
        filterName: 'MP4 Video (.mp4)',
        ext: 'mp4',
      },
      webm: {
        title: 'Export WebM Video (VP9 / Opus)',
        defaultPath: `${base}.webm`,
        filterName: 'WebM Video (.webm)',
        ext: 'webm',
      },
      pdf: {
        title: 'Export PDF Handout (AP Arrival States)',
        defaultPath: `${base}.pdf`,
        filterName: 'PDF Document (.pdf)',
        ext: 'pdf',
      },
    };

    const cfg = dialogConfig[request.format];
    const res = await dialog.showSaveDialog(parent as BrowserWindow, {
      title: cfg.title,
      defaultPath: cfg.defaultPath,
      filters: [{ name: cfg.filterName, extensions: [cfg.ext] }],
    });
    if (res.canceled || !res.filePath) {
      return { canceled: true };
    }
    return {
      canceled: false,
      targetPath: ensureExtension(res.filePath, cfg.ext),
    };
  }

  async runExport(request: ExportJobRequest): Promise<ExportResult> {
    const chosen = await this.resolveOutputTarget(request);
    if (chosen.canceled || !chosen.targetPath) {
      return {
        canceled: true,
        jobId: request.jobId,
        format: request.format,
      };
    }

    const outputTarget = chosen.targetPath;
    const win = this.wm.getMainWindow();
    if (!win || win.isDestroyed()) {
      return {
        canceled: false,
        jobId: request.jobId,
        format: request.format,
        error: 'Main workspace window is unavailable for WebGL2 export rendering.',
      };
    }

    const controller = new AbortController();
    this.activeJobs.set(request.jobId, controller);
    const signal = controller.signal;

    const statuses: Record<string, AssetAvailabilityInfo> =
      request.assetStatuses ??
      evaluateProjectAssetsAvailability(
        request.project,
        request.currentProjectPath,
      );

    // Determine target WebGL2 canvas dimensions
    const targetW =
      request.format === 'mp4' || request.format === 'webm'
        ? Math.max(2, Math.floor((request.video?.width ?? request.project.settings.width) / 2) * 2)
        : request.format === 'pptx-mode-b'
          ? Math.max(2, Math.floor((request.pptxModeB?.width ?? request.project.settings.width) / 2) * 2)
          : request.format === 'pdf'
            ? Math.max(64, Math.round(request.pdf?.width ?? request.project.settings.width))
            : request.format === 'png-sequence'
              ? Math.max(64, Math.round(request.pngSequence?.width ?? request.project.settings.width))
              : request.project.settings.width;

    const targetH =
      request.format === 'mp4' || request.format === 'webm'
        ? Math.max(2, Math.floor((request.video?.height ?? request.project.settings.height) / 2) * 2)
        : request.format === 'pptx-mode-b'
          ? Math.max(2, Math.floor((request.pptxModeB?.height ?? request.project.settings.height) / 2) * 2)
          : request.format === 'pdf'
            ? Math.max(64, Math.round(request.pdf?.height ?? request.project.settings.height))
            : request.format === 'png-sequence'
              ? Math.max(64, Math.round(request.pngSequence?.height ?? request.project.settings.height))
              : request.project.settings.height;

    const needsGpuBridge =
      request.format !== 'pptx-mode-a' ||
      (request.pptxModeA?.glassStrategy ?? 'baked-blur') === 'baked-blur' ||
      Object.values(request.project.objects).some((o) => o.type === 'model3d');

    let gpuInitialized = false;

    try {
      if (needsGpuBridge) {
        const initResp = await this.sendRenderRpc(
          win,
          {
            command: 'init',
            project: request.project,
            assetStatuses: statuses,
            width: targetW,
            height: targetH,
          },
          signal,
          30000,
        );
        if (!initResp.ok) {
          throw new Error(
            initResp.error ?? 'Failed to initialize offline WebGL2 renderer.',
          );
        }
        gpuInitialized = true;
      }

      const videoProvider: VideoFrameProvider & ModeBFrameProvider & StillFramePngProvider = {
        pixelOrigin: 'webgl-bottom-up',
        renderFrameRgba: async ({ evalState, width, height }) => {
          const resp = await this.sendRenderRpc(
            win,
            { command: 'render-rgba', evalState, width, height },
            signal,
          );
          if (!resp.ok || !resp.data) {
            throw new Error(resp.error ?? 'WebGL2 RGBA frame capture failed.');
          }
          return resp.data instanceof Uint8Array
            ? resp.data
            : new Uint8Array(resp.data);
        },
        renderFramePng: async ({ evalState, width, height }) => {
          const resp = await this.sendRenderRpc(
            win,
            { command: 'render-png', evalState, width, height },
            signal,
          );
          if (!resp.ok || !resp.data) {
            throw new Error(resp.error ?? 'WebGL2 PNG frame capture failed.');
          }
          return resp.data instanceof Uint8Array
            ? resp.data
            : new Uint8Array(resp.data);
        },
        renderPosterPng: async ({ evalState, width, height }) => {
          const resp = await this.sendRenderRpc(
            win,
            { command: 'render-png', evalState, width, height },
            signal,
          );
          if (!resp.ok || !resp.data) {
            throw new Error(resp.error ?? 'WebGL2 Poster PNG capture failed.');
          }
          return resp.data instanceof Uint8Array
            ? resp.data
            : new Uint8Array(resp.data);
        },
      };

      const onProgress = (ev: ExportProgressEvent): void => {
        this.broadcastProgress(ev);
      };

      if (request.format === 'pptx-mode-a') {
        const modeAProvider: ModeAExportProvider | undefined = gpuInitialized
          ? {
              renderGlassBackdropPng: async (req) => {
                const resp = await this.sendRenderRpc(
                  win,
                  {
                    command: 'render-glass-png',
                    evalState: req.evalState,
                    targetObjectId: req.targetObjectId,
                    cropLeft: req.cropLeft,
                    cropTop: req.cropTop,
                    cropWidth: req.cropWidth,
                    cropHeight: req.cropHeight,
                    width: req.canvasWidth,
                    height: req.canvasHeight,
                  },
                  signal,
                );
                if (!resp.ok || !resp.data) return null;
                return resp.data instanceof Uint8Array
                  ? resp.data
                  : new Uint8Array(resp.data);
              },
              renderObjectSnapshotPng: async (req) => {
                const resp = await this.sendRenderRpc(
                  win,
                  {
                    command: 'render-object-png',
                    evalState: req.evalState,
                    targetObjectId: req.targetObjectId,
                    cropLeft: req.cropLeft,
                    cropTop: req.cropTop,
                    cropWidth: req.cropWidth,
                    cropHeight: req.cropHeight,
                    width: req.canvasWidth,
                    height: req.canvasHeight,
                  },
                  signal,
                );
                if (!resp.ok || !resp.data) return null;
                return resp.data instanceof Uint8Array
                  ? resp.data
                  : new Uint8Array(resp.data);
              },
            }
          : undefined;

        return await exportPptxModeA({
          jobId: request.jobId,
          project: request.project,
          outputPath: outputTarget,
          options: request.pptxModeA ?? { glassStrategy: 'baked-blur' },
          provider: modeAProvider,
          assetStatuses: statuses,
          currentProjectPath: request.currentProjectPath,
          signal,
          onProgress,
        });
      }

      if (request.format === 'pptx-mode-b') {
        return await exportPptxModeB({
          jobId: request.jobId,
          project: request.project,
          outputPath: outputTarget,
          options: request.pptxModeB,
          frameProvider: videoProvider,
          assetStatuses: statuses,
          currentProjectPath: request.currentProjectPath,
          signal,
          onProgress,
        });
      }

      if (request.format === 'mp4' || request.format === 'webm') {
        return await exportVideoFile({
          jobId: request.jobId,
          project: request.project,
          outputPath: outputTarget,
          options: request.video ?? {
            format: request.format,
            width: targetW,
            height: targetH,
            fps: request.project.settings.fps,
            includeAudio: true,
            apTimingMode: 'per-ap',
          },
          frameProvider: videoProvider,
          assetStatuses: statuses,
          currentProjectPath: request.currentProjectPath,
          signal,
          onProgress,
        });
      }

      if (request.format === 'pdf') {
        return await exportPdfFile({
          jobId: request.jobId,
          project: request.project,
          outputPath: outputTarget,
          options: request.pdf,
          frameProvider: videoProvider,
          signal,
          onProgress,
        });
      }

      return await exportPngSequence({
        jobId: request.jobId,
        project: request.project,
        outputDir: outputTarget,
        options: request.pngSequence,
        frameProvider: videoProvider,
        signal,
        onProgress,
      });
    } catch (err) {
      if (
        signal.aborted ||
        (err instanceof Error && err.message === 'EXPORT_CANCELED')
      ) {
        this.broadcastProgress({
          jobId: request.jobId,
          format: request.format,
          stage: 'canceled',
          percent: 0,
          currentItem: 0,
          totalItems: 1,
          message: 'Export canceled.',
        });
        return {
          canceled: true,
          jobId: request.jobId,
          format: request.format,
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      this.broadcastProgress({
        jobId: request.jobId,
        format: request.format,
        stage: 'error',
        percent: 0,
        currentItem: 0,
        totalItems: 1,
        message,
      });
      return {
        canceled: false,
        jobId: request.jobId,
        format: request.format,
        error: message,
      };
    } finally {
      this.activeJobs.delete(request.jobId);
      if (gpuInitialized && !win.isDestroyed()) {
        void this.sendRenderRpc(win, { command: 'dispose' }, undefined, 4000).catch(
          () => undefined,
        );
      }
    }
  }
}
