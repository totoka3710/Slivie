import { SceneObjectType } from './project';

export type PptxNoticeSeverity = 'approximated' | 'unsupported' | 'info';

export type PptxNoticeCategory =
  | 'transition'
  | 'animation'
  | 'smartart'
  | 'morph'
  | 'geometry'
  | 'media'
  | 'chart'
  | 'math'
  | 'table'
  | 'ink'
  | 'effect'
  | 'other';

export interface PptxConversionNotice {
  id: string;
  slideNumber: number; // 1-based slide index (0 for presentation-wide)
  timelineTime: number; // Timestamp (seconds) on Slivie timeline
  severity: PptxNoticeSeverity;
  category: PptxNoticeCategory;
  elementName: string;
  sourceFeature: string;
  mappedTo: string;
  detail: string;
}

export interface PptxSlideTimelineSummary {
  slideNumber: number; // 1-based
  slidePath: string;
  startTime: number; // When incoming transition starts (or 0 for Slide 1)
  bodyStartTime: number; // When incoming transition finishes & on-slide content runs
  endTime: number; // When slide interval completes
  transitionType: 'none' | 'morph' | 'fade' | 'push' | 'wipe' | 'other';
  transitionDuration: number;
  autoAdvance: boolean; // true when advClick="0" (no AP stop at slide end)
  advanceAfterSeconds: number | null; // advTm in seconds if specified
  actionPointId: string | null; // AP created for this slide (null when autoAdvance)
  unifiedMorphCount: number; // Objects unified from previous slide via Morph
  createdObjectCount: number; // Newly instantiated Slivie scene objects on this slide
  audioClipCount: number; // Embedded narration / audio triggers placed on this slide
  timingAnimationCount: number; // <p:timing> animations converted on this slide
}

export interface PptxSmartArtSummary {
  slideNumber: number;
  timelineTime: number;
  diagramName: string;
  sourceMode: 'drawingXml' | 'dataModelLayout';
  generatedShapeCount: number;
  generatedTextCount: number;
  generatedConnectorCount: number;
}

export interface PptxImportReport {
  sourceFileName: string;
  sourceFilePath: string;
  importedAt: string;
  canvasWidth: number;
  canvasHeight: number;
  totalDurationSeconds: number;

  // Core KPIs required by SPEC.md §8.1 & Phase 6A
  slideCount: number;
  clickWaitSlideCount: number;
  autoAdvanceSlideCount: number;
  actionPointCount: number;

  morphTransitionSlideCount: number;
  unifiedMorphObjectCount: number;
  morphAnimationClipCount: number;

  decomposedSmartArtCount: number;
  decomposedSmartArtElementCount: number;
  smartArtSummaries: PptxSmartArtSummary[];

  // Element & asset counts
  totalSceneObjectCount: number;
  objectCountsByType: Partial<Record<SceneObjectType, number>>;
  totalAssetCount: number;
  mediaCountsByExtension: Record<string, number>;
  audioClipCount: number;
  timingAnimationClipCount: number;

  // Approximated & Unsupported items + Per-slide timeline map
  approximatedCount: number;
  unsupportedCount: number;
  notices: PptxConversionNotice[];
  slides: PptxSlideTimelineSummary[];
}

export interface PptxImportOptions {
  /** Optional directory where embedded ppt/media/* files will be extracted */
  extractMediaDir?: string;
  /** Default dwell duration (seconds) for static slides without explicit timing (default 1.2s) */
  defaultStaticSlideDuration?: number;
  /** Default Morph transition duration when spd="slow" and p14:dur is omitted (default 1.5s) */
  defaultMorphDuration?: number;
}
