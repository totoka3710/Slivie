import { PresentationWindowStatus, SlivieBridgeAPI } from '@shared/ipc/channels';
import { SceneObject } from '@shared/schema/project';
import { WebAudioDiagnostics } from '@renderer/engine/audio/WebAudioEngine';
import { EvaluatedCameraState } from '@renderer/engine/evaluator/TimelineEvaluator';
import {
  CompositorDrawStats,
  CompositorMediaDiagnostics,
  CompositorResourceStats,
} from '@renderer/engine/webgl/Compositor';
import {
  NextApPreviewTarget,
  PresentationPlaybackState,
} from '@renderer/engine/presentation/PresentationStateMachine';
import {
  LaserPointerState,
  PresentationTimerState,
} from '@renderer/store/presentationStore';
import { FreeViewCameraState } from '@shared/math/math3d';

declare global {
  interface Window {
    slivieApi?: SlivieBridgeAPI;
    __SLIVIE_TEST_HOOKS__?: {
      readCompositorPixels: () => {
        width: number;
        height: number;
        centerRgba: [number, number, number, number];
        readPixelAtCanvasCoord: (
          canvasX: number,
          canvasY: number,
        ) => [number, number, number, number];
        stats?: CompositorDrawStats;
      } | null;
      readFreeViewPixels?: () => {
        width: number;
        height: number;
        centerRgba: [number, number, number, number];
        readPixelAtCanvasCoord: (
          canvasX: number,
          canvasY: number,
        ) => [number, number, number, number];
        stats: CompositorDrawStats;
      } | null;
      readNextApPixels?: () => {
        width: number;
        height: number;
        centerRgba: [number, number, number, number];
        readPixelAtCanvasCoord: (
          canvasX: number,
          canvasY: number,
        ) => [number, number, number, number];
        target: NextApPreviewTarget;
      } | null;
      getPresentationDiagnostics?: () => {
        active: boolean;
        playback: PresentationPlaybackState;
        blackout: boolean;
        laser: LaserPointerState;
        timer: PresentationTimerState;
        nextTarget: NextApPreviewTarget;
        windowStatus: PresentationWindowStatus;
      };
      getEvaluatedScene?: () => {
        timelineTime: number;
        activeObjectIds: string[];
        activeCameraId: string | null;
        cameraEvaluation?: EvaluatedCameraState;
        effectiveSpaceByObjId?: Record<string, 'world' | 'hud'>;
        scriptErrors?: Record<string, string>;
        objects: Record<string, SceneObject>;
      } | null;
      getViewportDiagnostics?: () => {
        viewportMode: 'camera' | 'free' | 'dual';
        gizmo3dEnabled: boolean;
        freeViewCamera: FreeViewCameraState;
        detachedPanes: string[];
      };
      getAudioDiagnostics?: () => WebAudioDiagnostics;
      getMediaDiagnostics?: () => CompositorMediaDiagnostics | null;
      getResourceDiagnostics?: () => CompositorResourceStats | null;
      finishGpuWork?: () => void;
      loadProjectDirect?: (params: {
        project: unknown;
        assetStatuses?: Record<string, unknown>;
      }) => void;
      benchmarkRenderFrames?: (params: {
        frames: number;
        previewQuality: 'full' | 'half' | 'quarter';
        effectBypass: boolean;
        syncGpu?: boolean;
      }) => {
        frames: number;
        totalMs: number;
        avgFrameMs: number;
        p95FrameMs: number;
        fps: number;
        fboWidth: number;
        fboHeight: number;
        renderedWorldCount: number;
        renderedHudCount: number;
      } | null;
      importMediaPaths?: (paths: string[]) => Promise<string[]>;
      importScriptPaths?: (paths: string[]) => Promise<string[]>;
      exportPresetJsonToPath?: (params: {
        kind: 'glass' | 'easing' | 'animation' | 'bundle';
        presetId?: string;
        filePath: string;
      }) => Promise<boolean>;
      importPresetJsonFromPath?: (filePath: string) => Promise<{
        materialCount: number;
        easingCount: number;
        animationCount: number;
        names: string[];
      } | null>;
      importPptxPath?: (pptxPath: string) => Promise<boolean>;
    };
  }
}

export {};
