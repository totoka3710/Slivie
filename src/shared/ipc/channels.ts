import {
  AnimationClipPreset,
  AssetRecord,
  EasingPreset,
  MaterialPreset,
  SlivieProject,
} from '../schema/project';
import {
  PptxImportOptions,
  PptxImportReport,
} from '../schema/pptxReport';
import {
  ExportJobRequest,
  ExportProgressEvent,
  ExportResult,
  OfflineRenderCommand,
  OfflineRenderResponse,
} from '../schema/export';

export type DetachablePaneId = 'left' | 'inspector' | 'timeline' | 'viewport-free';

export type ProjectSourceFormat = 'unsaved' | 'slv' | 'slvz';

export interface AssetAvailabilityInfo {
  assetId: string;
  online: boolean;
  resolvedPath: string;
  dataUrl?: string;
}

export interface OpenProjectResult {
  canceled: boolean;
  filePath?: string;
  format?: 'slv' | 'slvz';
  project?: SlivieProject;
  assetStatuses?: Record<string, AssetAvailabilityInfo>;
  error?: string;
}

export interface SaveProjectResult {
  canceled: boolean;
  filePath?: string;
  format?: 'slv' | 'slvz';
  project?: SlivieProject;
  error?: string;
}

export interface ImportAssetResult {
  canceled: boolean;
  assets?: Array<{
    record: AssetRecord;
    status: AssetAvailabilityInfo;
  }>;
  error?: string;
}

export interface RelinkResult {
  canceled: boolean;
  relinkedIds: string[];
  updatedAssets: Record<string, AssetRecord>;
  assetStatuses: Record<string, AssetAvailabilityInfo>;
  error?: string;
}

export interface ExportJsonPresetResult {
  canceled: boolean;
  filePath?: string;
  error?: string;
}

export interface ImportJsonPresetResult {
  canceled: boolean;
  filePath?: string;
  jsonContent?: string;
  error?: string;
}

export interface ImportedScriptFile {
  fileName: string;
  filePath: string;
  sourceCode: string;
  assetRecord: AssetRecord;
  status: AssetAvailabilityInfo;
}

export interface ImportScriptResult {
  canceled: boolean;
  scripts?: ImportedScriptFile[];
  error?: string;
}

export interface SampleScriptFileInfo {
  fileName: string;
  filePath: string;
  sourceCode: string;
}

export interface UserExtraPresetsData {
  easingPresets: EasingPreset[];
  animationPresets: AnimationClipPreset[];
}

export interface DisplayInfo {
  id: number;
  label: string;
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  isPrimary: boolean;
}

export type PresentationLayoutMode = 'auto' | 'dual-preview' | 'audience-only';

export interface StartPresentationOptions {
  startFrom?: 'beginning' | 'current';
  layoutMode?: PresentationLayoutMode;
  audienceDisplayId?: number;
  presenterDisplayId?: number;
  audienceFullscreen?: boolean;
}

export interface PresentationWindowStatus {
  active: boolean;
  audienceOpen: boolean;
  presenterOpen: boolean;
  audienceFullscreen: boolean;
  audienceDisplayId: number | null;
  presenterDisplayId: number | null;
  layoutMode: PresentationLayoutMode;
  displays: DisplayInfo[];
}

export interface ImportPptxResult {
  canceled: boolean;
  filePath?: string;
  project?: SlivieProject;
  assetStatuses?: Record<string, AssetAvailabilityInfo>;
  report?: PptxImportReport;
  error?: string;
}

export interface SlivieBridgeAPI {
  // Project File I/O
  openProjectDialog: (explicitPath?: string) => Promise<OpenProjectResult>;
  saveProjectSlv: (params: {
    project: SlivieProject;
    targetPath?: string;
    currentFormat: ProjectSourceFormat;
  }) => Promise<SaveProjectResult>;
  saveProjectPackageSlvz: (params: {
    project: SlivieProject;
    currentProjectPath?: string | null;
    targetPath?: string;
  }) => Promise<SaveProjectResult>;

  // Asset Import & Media Offline Relink
  importMediaDialog: (params: {
    currentProjectPath?: string | null;
    explicitPaths?: string[];
  }) => Promise<ImportAssetResult>;
  checkAssetsAvailability: (params: {
    project: SlivieProject;
    currentProjectPath?: string | null;
    sourceFormat?: ProjectSourceFormat;
  }) => Promise<Record<string, AssetAvailabilityInfo>>;
  relinkMissingAssetsByFolder: (params: {
    project: SlivieProject;
    missingAssetIds: string[];
    currentProjectPath?: string | null;
    explicitFolder?: string;
  }) => Promise<RelinkResult>;
  relinkSingleAsset: (params: {
    project: SlivieProject;
    assetId: string;
    currentProjectPath?: string | null;
    explicitFilePath?: string;
  }) => Promise<RelinkResult>;

  // User Global Presets ("My Presets" persisted across projects) & JSON Preset Exchange (SPEC §6.3)
  loadUserPresets: () => Promise<MaterialPreset[]>;
  saveUserPresets: (presets: MaterialPreset[]) => Promise<boolean>;
  loadUserExtraPresets: () => Promise<UserExtraPresetsData>;
  saveUserExtraPresets: (data: UserExtraPresetsData) => Promise<boolean>;
  exportJsonPresetFile: (params: {
    suggestedName: string;
    jsonContent: string;
    explicitPath?: string;
  }) => Promise<ExportJsonPresetResult>;
  importJsonPresetFile: (params?: {
    explicitPath?: string;
  }) => Promise<ImportJsonPresetResult>;

  // External Scripts (Level 2 SPEC §6.3)
  importScriptDialog: (params: {
    currentProjectPath?: string | null;
    explicitPaths?: string[];
  }) => Promise<ImportScriptResult>;
  listSampleScripts: () => Promise<SampleScriptFileInfo[]>;

  // Multi-Window Floating Tear-Off Panes
  detachPane: (paneId: DetachablePaneId) => Promise<boolean>;
  dockPane: (paneId: DetachablePaneId) => Promise<boolean>;
  getDetachedPanes: () => Promise<DetachablePaneId[]>;
  onDetachedPanesChanged: (callback: (panes: DetachablePaneId[]) => void) => () => void;

  // Phase 5: Presentation Mode & Multi-Monitor Display Control (SPEC.md §7.1)
  getDisplays: () => Promise<DisplayInfo[]>;
  startPresentation: (options?: StartPresentationOptions) => Promise<PresentationWindowStatus>;
  stopPresentation: () => Promise<PresentationWindowStatus>;
  getPresentationStatus: () => Promise<PresentationWindowStatus>;
  swapPresentationDisplays: () => Promise<PresentationWindowStatus>;
  setPresentationDisplays: (params: {
    audienceDisplayId?: number;
    presenterDisplayId?: number;
  }) => Promise<PresentationWindowStatus>;
  togglePresenterWindow: (open?: boolean) => Promise<PresentationWindowStatus>;
  setAudienceFullscreen: (fullscreen: boolean) => Promise<PresentationWindowStatus>;
  focusPresentationWindow: (target: 'audience' | 'presenter' | 'main') => Promise<boolean>;
  onPresentationStatusChanged: (
    callback: (status: PresentationWindowStatus) => void,
  ) => () => void;

  // Phase 6A: PowerPoint (.pptx) OOXML Import & Conversion Report (SPEC.md §8.1)
  importPptxDialog: (params?: {
    explicitPath?: string;
    options?: PptxImportOptions;
  }) => Promise<ImportPptxResult>;

  // Phase 6B: Dual-Mode PPTX / Video (MP4, WebM) / PDF / PNG Sequence Export (SPEC.md §8.2, §8.3)
  startExport: (request: ExportJobRequest) => Promise<ExportResult>;
  cancelExport: (jobId: string) => Promise<boolean>;
  revealExportPath: (targetPath: string) => Promise<boolean>;
  onExportProgress: (callback: (event: ExportProgressEvent) => void) => () => void;
  onExportRenderCommand: (
    callback: (command: OfflineRenderCommand) => void,
  ) => () => void;
  sendExportRenderResponse: (response: OfflineRenderResponse) => void;
}

export const IPC_CHANNELS = {
  PROJECT_OPEN: 'slivie:project:open',
  PROJECT_SAVE_SLV: 'slivie:project:save-slv',
  PROJECT_SAVE_SLVZ: 'slivie:project:save-slvz',
  ASSET_IMPORT: 'slivie:asset:import',
  ASSET_CHECK: 'slivie:asset:check',
  ASSET_RELINK_FOLDER: 'slivie:asset:relink-folder',
  ASSET_RELINK_SINGLE: 'slivie:asset:relink-single',
  PRESETS_LOAD_USER: 'slivie:presets:load-user',
  PRESETS_SAVE_USER: 'slivie:presets:save-user',
  PRESETS_LOAD_USER_EXTRA: 'slivie:presets:load-user-extra',
  PRESETS_SAVE_USER_EXTRA: 'slivie:presets:save-user-extra',
  PRESET_EXPORT_JSON: 'slivie:preset:export-json',
  PRESET_IMPORT_JSON: 'slivie:preset:import-json',
  SCRIPT_IMPORT: 'slivie:script:import',
  SCRIPT_LIST_SAMPLES: 'slivie:script:list-samples',
  WINDOW_DETACH_PANE: 'slivie:window:detach-pane',
  WINDOW_DOCK_PANE: 'slivie:window:dock-pane',
  WINDOW_GET_DETACHED: 'slivie:window:get-detached',
  WINDOW_DETACHED_CHANGED: 'slivie:window:detached-changed',
  DISPLAY_GET_ALL: 'slivie:display:get-all',
  PRESENTATION_START: 'slivie:presentation:start',
  PRESENTATION_STOP: 'slivie:presentation:stop',
  PRESENTATION_GET_STATUS: 'slivie:presentation:get-status',
  PRESENTATION_STATUS_CHANGED: 'slivie:presentation:status-changed',
  PRESENTATION_SWAP_DISPLAYS: 'slivie:presentation:swap-displays',
  PRESENTATION_SET_DISPLAYS: 'slivie:presentation:set-displays',
  PRESENTATION_TOGGLE_PRESENTER: 'slivie:presentation:toggle-presenter',
  PRESENTATION_SET_AUDIENCE_FULLSCREEN: 'slivie:presentation:set-audience-fullscreen',
  PRESENTATION_FOCUS_WINDOW: 'slivie:presentation:focus-window',
  PPTX_IMPORT: 'slivie:pptx:import',
  EXPORT_START: 'slivie:export:start',
  EXPORT_CANCEL: 'slivie:export:cancel',
  EXPORT_PROGRESS: 'slivie:export:progress',
  EXPORT_REVEAL: 'slivie:export:reveal',
  EXPORT_RENDER_COMMAND: 'slivie:export:render-command',
  EXPORT_RENDER_RESPONSE: 'slivie:export:render-response',
} as const;
