import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import { PlaybackEvaluationState } from '@shared/evaluator/TimelineEvaluator';
import { SlivieProject } from './project';

export type ExportFormat =
  | 'pptx-mode-a'
  | 'pptx-mode-b'
  | 'mp4'
  | 'webm'
  | 'pdf'
  | 'png-sequence';

export type PptxModeAGlassStrategy = 'baked-blur' | 'simple-translucent';

export type VideoApTimingMode = 'per-ap' | 'uniform-override';

export interface PerApTimingOverride {
  holdSeconds: number;
  loopCycles: number;
}

export interface PptxModeAExportOptions {
  glassStrategy: PptxModeAGlassStrategy;
  /** Morph transition duration in seconds (default: derived from AP spacing, clamped 0.5..1.8s) */
  morphDurationSeconds?: number;
  /** Embed audible audio clips per AP section (default: true) */
  includeAudio?: boolean;
  /** Optional scale multiplier for baked glass PNGs (default: 1.0) */
  bakedGlassScale?: number;
}

export interface PptxModeBExportOptions {
  width?: number;
  height?: number;
  fps?: number;
  crf?: number;
  includeAudio?: boolean;
  autoPlay?: boolean;
}

export interface VideoExportOptions {
  format: 'mp4' | 'webm';
  width: number;
  height: number;
  fps: number;
  includeAudio: boolean;
  apTimingMode: VideoApTimingMode;
  uniformHoldSeconds?: number;
  uniformLoopCycles?: number;
  perApOverrides?: Record<string, PerApTimingOverride>;
  qualityCrf?: number;
}

export interface PdfExportOptions {
  width?: number;
  height?: number;
}

export interface PngSequenceExportOptions {
  width?: number;
  height?: number;
  filePrefix?: string;
}

export interface ExportJobRequest {
  jobId: string;
  format: ExportFormat;
  project: SlivieProject;
  currentProjectPath?: string | null;
  assetStatuses?: Record<string, AssetAvailabilityInfo>;
  /** Optional explicit file path (or directory path for png-sequence); if omitted, Main shows native dialog */
  explicitOutputPath?: string;
  pptxModeA?: PptxModeAExportOptions;
  pptxModeB?: PptxModeBExportOptions;
  video?: VideoExportOptions;
  pdf?: PdfExportOptions;
  pngSequence?: PngSequenceExportOptions;
}

export type ExportProgressStage =
  | 'preparing'
  | 'rendering'
  | 'audio'
  | 'encoding'
  | 'packaging'
  | 'done'
  | 'canceled'
  | 'error';

export interface ExportProgressEvent {
  jobId: string;
  format: ExportFormat;
  stage: ExportProgressStage;
  percent: number; // 0..100
  currentItem: number;
  totalItems: number;
  message: string;
}

export interface ExportResult {
  canceled: boolean;
  jobId: string;
  format: ExportFormat;
  outputPath?: string;
  outputFiles?: string[];
  slideCount?: number;
  frameCount?: number;
  durationSeconds?: number;
  width?: number;
  height?: number;
  fps?: number;
  hasAudio?: boolean;
  byteSize?: number;
  glassStrategy?: PptxModeAGlassStrategy;
  warnings?: string[];
  error?: string;
}

export interface MediaProbeStreamVideo {
  codecName: string;
  width: number;
  height: number;
  fps: number;
  nbFrames?: number;
}

export interface MediaProbeStreamAudio {
  codecName: string;
  sampleRate: number;
  channels: number;
  durationSeconds?: number;
}

export interface MediaProbeResult {
  filePath: string;
  formatName: string;
  durationSeconds: number;
  bitRate: number;
  byteSize: number;
  videoStream: MediaProbeStreamVideo | null;
  audioStream: MediaProbeStreamAudio | null;
}

// ============================================================================
// Main <-> Renderer Offline WebGL2 Render Bridge Protocol
// ============================================================================

export type OfflineRenderCommandPayload =
  | {
      command: 'init';
      project: SlivieProject;
      assetStatuses: Record<string, AssetAvailabilityInfo>;
      width: number;
      height: number;
    }
  | {
      command: 'render-rgba';
      evalState: PlaybackEvaluationState;
      width: number;
      height: number;
    }
  | {
      command: 'render-png';
      evalState: PlaybackEvaluationState;
      width: number;
      height: number;
    }
  | {
      command: 'render-glass-png';
      evalState: PlaybackEvaluationState;
      targetObjectId: string;
      cropLeft: number;
      cropTop: number;
      cropWidth: number;
      cropHeight: number;
      width: number;
      height: number;
    }
  | {
      command: 'render-object-png';
      evalState: PlaybackEvaluationState;
      targetObjectId: string;
      cropLeft: number;
      cropTop: number;
      cropWidth: number;
      cropHeight: number;
      width: number;
      height: number;
    }
  | {
      command: 'dispose';
    };

export type OfflineRenderCommand = OfflineRenderCommandPayload & {
  requestId: string;
};

export interface OfflineRenderResponse {
  requestId: string;
  ok: boolean;
  data?: Uint8Array;
  width?: number;
  height?: number;
  error?: string;
}
