import { SlivieBridgeAPI } from '@shared/ipc/channels';
import { SceneObject } from '@shared/schema/project';
import { WebAudioDiagnostics } from '@renderer/engine/audio/WebAudioEngine';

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
      } | null;
      getEvaluatedScene?: () => {
        timelineTime: number;
        activeObjectIds: string[];
        activeCameraId: string | null;
        objects: Record<string, SceneObject>;
      } | null;
      getAudioDiagnostics?: () => WebAudioDiagnostics;
      importMediaPaths?: (paths: string[]) => Promise<string[]>;
    };
  }
}

export {};
