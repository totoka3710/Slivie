import { SlivieBridgeAPI } from '@shared/ipc/channels';
import { SceneObject } from '@shared/schema/project';
import { WebAudioDiagnostics } from '@renderer/engine/audio/WebAudioEngine';
import { EvaluatedCameraState } from '@renderer/engine/evaluator/TimelineEvaluator';
import { CompositorDrawStats } from '@renderer/engine/webgl/Compositor';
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
      getEvaluatedScene?: () => {
        timelineTime: number;
        activeObjectIds: string[];
        activeCameraId: string | null;
        cameraEvaluation?: EvaluatedCameraState;
        effectiveSpaceByObjId?: Record<string, 'world' | 'hud'>;
        objects: Record<string, SceneObject>;
      } | null;
      getViewportDiagnostics?: () => {
        viewportMode: 'camera' | 'free' | 'dual';
        gizmo3dEnabled: boolean;
        freeViewCamera: FreeViewCameraState;
        detachedPanes: string[];
      };
      getAudioDiagnostics?: () => WebAudioDiagnostics;
      importMediaPaths?: (paths: string[]) => Promise<string[]>;
    };
  }
}

export {};
