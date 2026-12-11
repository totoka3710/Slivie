import {
  AnimationClipPreset,
  AssetRecord,
  EasingPreset,
  MaterialPreset,
  SlivieProject,
} from '../schema/project';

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
} as const;
