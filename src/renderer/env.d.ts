import { SlivieBridgeAPI } from '@shared/ipc/channels';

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
    };
  }
}

export {};
