import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import { SlivieProject } from '@shared/schema/project';
import {
  OfflineRenderCommand,
  OfflineRenderResponse,
} from '@shared/schema/export';
import {
  evaluateProjectAtState,
  PlaybackEvaluationState,
} from '@shared/evaluator/TimelineEvaluator';
import { WebGL2Compositor } from '@renderer/engine/webgl/Compositor';

async function canvasToPngUint8Array(
  canvas: HTMLCanvasElement,
): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/png');
  });
  if (!blob) {
    throw new Error('Failed to encode WebGL2 canvas to PNG blob.');
  }
  const ab = await blob.arrayBuffer();
  return new Uint8Array(ab);
}

/**
 * Isolated offline WebGL2 rendering worker inside the Renderer process.
 * Reuses the exact `WebGL2Compositor` + `evaluateProjectAtState` pipeline as live playback
 * on a dedicated offscreen canvas so viewport preview state is never disturbed during export.
 */
export class OfflineWebGLRendererWorker {
  private canvas: HTMLCanvasElement | null = null;
  private compositor: WebGL2Compositor | null = null;
  private project: SlivieProject | null = null;
  private assetStatuses: Record<string, AssetAvailabilityInfo> = {};
  private reusableRgbaBuf: Uint8Array | null = null;
  private asyncLoadResolvers: Array<() => void> = [];

  private notifyAsyncAssetLoaded = (): void => {
    const pending = this.asyncLoadResolvers;
    this.asyncLoadResolvers = [];
    for (const resolve of pending) {
      resolve();
    }
  };

  private waitNextAsyncAssetOrTimeout(timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.asyncLoadResolvers.push(done);
    });
  }

  private async renderAndWaitForAssets(
    evalState: PlaybackEvaluationState,
    width: number,
    height: number,
    maxWaitMs = 1800,
  ): Promise<void> {
    if (!this.compositor || !this.project) {
      throw new Error('Offline WebGL2 renderer is not initialized.');
    }

    const evaluated = evaluateProjectAtState(this.project, evalState);
    this.compositor.renderFrame({
      project: this.project,
      evaluatedScene: evaluated,
      assetStatuses: this.assetStatuses,
      currentTime: evalState.currentTime,
      isPlaying: false,
      previewQuality: 'full',
      effectBypass: false,
      muteVideos: true,
      outputWidth: width,
      outputHeight: height,
    });

    const deadline = performance.now() + maxWaitMs;
    while (
      this.compositor.hasPendingAsyncAssets() &&
      performance.now() < deadline
    ) {
      const remaining = Math.max(16, Math.min(250, deadline - performance.now()));
      await this.waitNextAsyncAssetOrTimeout(remaining);
      this.compositor.renderFrame({
        project: this.project,
        evaluatedScene: evaluated,
        assetStatuses: this.assetStatuses,
        currentTime: evalState.currentTime,
        isPlaying: false,
        previewQuality: 'full',
        effectBypass: false,
        muteVideos: true,
        outputWidth: width,
        outputHeight: height,
      });
    }
  }

  async handleCommand(
    cmd: OfflineRenderCommand,
  ): Promise<OfflineRenderResponse> {
    try {
      if (cmd.command === 'dispose') {
        this.dispose();
        return { requestId: cmd.requestId, ok: true };
      }

      if (cmd.command === 'init') {
        this.dispose();
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(16, Math.round(cmd.width));
        canvas.height = Math.max(16, Math.round(cmd.height));
        const compositor = new WebGL2Compositor(
          canvas,
          this.notifyAsyncAssetLoaded,
        );
        this.canvas = canvas;
        this.compositor = compositor;
        this.project = cmd.project;
        this.assetStatuses = cmd.assetStatuses;
        this.reusableRgbaBuf = new Uint8Array(canvas.width * canvas.height * 4);

        // Warm up frame 0 so image/MathJax/3D textures start decoding immediately
        await this.renderAndWaitForAssets(
          {
            currentTime: 0,
            playbackMode: 'rehearsal',
            status: 'stopped',
            waitingApId: null,
            apWaitElapsed: 0,
            releaseTransition: null,
          },
          canvas.width,
          canvas.height,
          1800,
        );

        return {
          requestId: cmd.requestId,
          ok: true,
          width: canvas.width,
          height: canvas.height,
        };
      }

      if (!this.compositor || !this.canvas || !this.project) {
        return {
          requestId: cmd.requestId,
          ok: false,
          error: 'Offline WebGL2 renderer was not initialized before render command.',
        };
      }

      if (cmd.command === 'render-rgba') {
        await this.renderAndWaitForAssets(
          cmd.evalState,
          cmd.width,
          cmd.height,
          1200,
        );
        const expectedBytes = cmd.width * cmd.height * 4;
        if (
          !this.reusableRgbaBuf ||
          this.reusableRgbaBuf.byteLength !== expectedBytes
        ) {
          this.reusableRgbaBuf = new Uint8Array(expectedBytes);
        }
        const rgba = this.compositor.readAccumFrameRgba(this.reusableRgbaBuf);
        return {
          requestId: cmd.requestId,
          ok: true,
          data: rgba,
          width: cmd.width,
          height: cmd.height,
        };
      }

      if (cmd.command === 'render-png') {
        await this.renderAndWaitForAssets(
          cmd.evalState,
          cmd.width,
          cmd.height,
          2000,
        );
        const pngBytes = await canvasToPngUint8Array(this.canvas);
        return {
          requestId: cmd.requestId,
          ok: true,
          data: pngBytes,
          width: this.canvas.width,
          height: this.canvas.height,
        };
      }

      if (cmd.command === 'render-glass-png') {
        // Ensure async assets behind the glass are loaded first
        await this.renderAndWaitForAssets(
          cmd.evalState,
          cmd.width,
          cmd.height,
          1800,
        );
        const evaluated = evaluateProjectAtState(this.project, cmd.evalState);
        const cropCanvas = this.compositor.renderIsolatedGlassCropCanvas({
          project: this.project,
          evaluatedScene: evaluated,
          assetStatuses: this.assetStatuses,
          targetObjectId: cmd.targetObjectId,
          cropLeft: cmd.cropLeft,
          cropTop: cmd.cropTop,
          cropWidth: cmd.cropWidth,
          cropHeight: cmd.cropHeight,
          outputWidth: cmd.width,
          outputHeight: cmd.height,
          suppressOverlayAndStroke: true,
        });
        if (!cropCanvas) {
          return {
            requestId: cmd.requestId,
            ok: false,
            error: `Target glass object "${cmd.targetObjectId}" was not rendered.`,
          };
        }
        const pngBytes = await canvasToPngUint8Array(cropCanvas);
        return {
          requestId: cmd.requestId,
          ok: true,
          data: pngBytes,
          width: cropCanvas.width,
          height: cropCanvas.height,
        };
      }

      if (cmd.command === 'render-object-png') {
        await this.renderAndWaitForAssets(
          cmd.evalState,
          cmd.width,
          cmd.height,
          1800,
        );
        const evaluated = evaluateProjectAtState(this.project, cmd.evalState);
        const cropCanvas = this.compositor.renderIsolatedObjectCropCanvas({
          project: this.project,
          evaluatedScene: evaluated,
          assetStatuses: this.assetStatuses,
          targetObjectId: cmd.targetObjectId,
          cropLeft: cmd.cropLeft,
          cropTop: cmd.cropTop,
          cropWidth: cmd.cropWidth,
          cropHeight: cmd.cropHeight,
          outputWidth: cmd.width,
          outputHeight: cmd.height,
        });
        if (!cropCanvas) {
          return {
            requestId: cmd.requestId,
            ok: false,
            error: `Target object "${cmd.targetObjectId}" could not be rendered.`,
          };
        }
        const pngBytes = await canvasToPngUint8Array(cropCanvas);
        return {
          requestId: cmd.requestId,
          ok: true,
          data: pngBytes,
          width: cropCanvas.width,
          height: cropCanvas.height,
        };
      }

      return {
        requestId: (cmd as { requestId: string }).requestId,
        ok: false,
        error: 'Unknown offline render command.',
      };
    } catch (err) {
      return {
        requestId: cmd.requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  dispose(): void {
    if (this.compositor) {
      this.compositor.dispose();
      this.compositor = null;
    }
    if (this.canvas) {
      try {
        const gl = this.canvas.getContext('webgl2');
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Ignore context loss teardown error
      }
      this.canvas = null;
    }
    this.project = null;
    this.assetStatuses = {};
    this.reusableRgbaBuf = null;
    this.notifyAsyncAssetLoaded();
  }
}

/**
 * Mounts the IPC listener on the Main Workspace window so Electron Main can request
 * pixel-accurate offline WebGL2 frames for PPTX Mode A/B, MP4/WebM, PDF & PNG Sequence exports.
 */
export function attachOfflineExportRendererBridge(): () => void {
  if (!window.slivieApi) {
    return () => undefined;
  }
  const worker = new OfflineWebGLRendererWorker();
  const unsub = window.slivieApi.onExportRenderCommand((cmd) => {
    void worker.handleCommand(cmd).then((resp) => {
      window.slivieApi?.sendExportRenderResponse(resp);
    });
  });
  return () => {
    unsub();
    worker.dispose();
  };
}
