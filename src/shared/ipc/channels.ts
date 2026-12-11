import { AssetRecord, MaterialPreset, SlivieProject } from '../schema/project';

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

  // User Global Presets ("My Presets" persisted across projects)
  loadUserPresets: () => Promise<MaterialPreset[]>;
  saveUserPresets: (presets: MaterialPreset[]) => Promise<boolean>;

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
  WINDOW_DETACH_PANE: 'slivie:window:detach-pane',
  WINDOW_DOCK_PANE: 'slivie:window:dock-pane',
  WINDOW_GET_DETACHED: 'slivie:window:get-detached',
  WINDOW_DETACHED_CHANGED: 'slivie:window:detached-changed',
} as const;
