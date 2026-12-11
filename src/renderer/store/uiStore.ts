import { create } from 'zustand';
import { DetachablePaneId } from '@shared/ipc/channels';
import { SmartSnapGuide } from '@shared/math/geometry';

export type ThemeMode = 'dark' | 'light';
export type PreviewQuality = 'full' | 'half' | 'quarter';
export type ActiveTool =
  | 'select'
  | 'hand'
  | 'rect'
  | 'roundedRect'
  | 'ellipse'
  | 'polygon'
  | 'star'
  | 'container';

export type ActiveDialog =
  | null
  | 'projectSettings'
  | 'relinkMedia'
  | 'backgroundFormat'
  | 'savePreset';

export type LeftPaneTab = 'outliner' | 'assets' | 'presets';

export interface UIStoreState {
  theme: ThemeMode;
  activeTool: ActiveTool;
  gizmo3dEnabled: boolean;
  previewQuality: PreviewQuality;
  effectBypass: boolean;

  // Selection
  selectedObjectIds: string[];
  selectedClipIds: string[];
  selectedActionPointId: string | null;

  // Viewport transform
  viewportZoom: number;
  viewportPanX: number;
  viewportPanY: number;
  fitTrigger: number;
  activeSnapGuides: SmartSnapGuide[];

  // 5-Pane dimensions & collapse / floating states
  leftPaneWidth: number;
  leftPaneCollapsed: boolean;
  leftPaneTab: LeftPaneTab;
  rightPaneWidth: number;
  rightPaneCollapsed: boolean;
  timelineHeight: number;
  timelineCollapsed: boolean;
  detachedPanes: DetachablePaneId[];

  // Timeline playback & zoom
  currentTime: number;
  isPlaying: boolean;
  playbackMode: 'continuous' | 'rehearsal';
  timelineZoomPxPerSec: number;
  timelineScrollX: number;

  // Dialogs & notifications
  activeDialog: ActiveDialog;
  statusMessage: string;

  // Actions
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setActiveTool: (tool: ActiveTool) => void;
  setGizmo3dEnabled: (enabled: boolean) => void;
  setPreviewQuality: (quality: PreviewQuality) => void;
  toggleEffectBypass: () => void;
  setEffectBypass: (bypass: boolean) => void;

  selectObjects: (ids: string[], additive?: boolean) => void;
  clearSelection: () => void;
  selectClips: (ids: string[]) => void;
  selectActionPoint: (id: string | null) => void;

  setViewportTransform: (patch: {
    zoom?: number;
    panX?: number;
    panY?: number;
  }) => void;
  requestViewportFit: () => void;
  setActiveSnapGuides: (guides: SmartSnapGuide[]) => void;

  setLeftPaneWidth: (width: number) => void;
  setLeftPaneCollapsed: (collapsed: boolean) => void;
  setLeftPaneTab: (tab: LeftPaneTab) => void;
  setRightPaneWidth: (width: number) => void;
  setRightPaneCollapsed: (collapsed: boolean) => void;
  setTimelineHeight: (height: number) => void;
  setTimelineCollapsed: (collapsed: boolean) => void;
  setDetachedPanes: (panes: DetachablePaneId[]) => void;

  setCurrentTime: (time: number) => void;
  setIsPlaying: (playing: boolean) => void;
  togglePlayPause: () => void;
  setPlaybackMode: (mode: 'continuous' | 'rehearsal') => void;
  setTimelineZoom: (pxPerSec: number) => void;
  setTimelineScrollX: (scrollX: number) => void;

  openDialog: (dialog: ActiveDialog) => void;
  setStatusMessage: (msg: string) => void;

  applySyncedSelectionAndPlayback: (payload: {
    theme: ThemeMode;
    selectedObjectIds: string[];
    selectedClipIds: string[];
    selectedActionPointId: string | null;
    currentTime: number;
    isPlaying: boolean;
    playbackMode: 'continuous' | 'rehearsal';
    previewQuality: PreviewQuality;
    effectBypass: boolean;
  }) => void;
}

function getInitialTheme(): ThemeMode {
  if (typeof window !== 'undefined' && window.localStorage) {
    const saved = window.localStorage.getItem('slivie-theme');
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
  }
  return 'dark';
}

export const useUIStore = create<UIStoreState>((set) => ({
  theme: getInitialTheme(),
  activeTool: 'select',
  gizmo3dEnabled: false,
  previewQuality: 'full',
  effectBypass: false,

  selectedObjectIds: ['obj_demo_glass'],
  selectedClipIds: [],
  selectedActionPointId: null,

  viewportZoom: 0.55,
  viewportPanX: 0,
  viewportPanY: 0,
  fitTrigger: 0,
  activeSnapGuides: [],

  leftPaneWidth: 276,
  leftPaneCollapsed: false,
  leftPaneTab: 'outliner',
  rightPaneWidth: 328,
  rightPaneCollapsed: false,
  timelineHeight: 236,
  timelineCollapsed: false,
  detachedPanes: [],

  currentTime: 0,
  isPlaying: false,
  playbackMode: 'continuous',
  timelineZoomPxPerSec: 72,
  timelineScrollX: 0,

  activeDialog: null,
  statusMessage: 'Ready',

  setTheme: (theme) => {
    if (typeof window !== 'undefined') {
      window.localStorage?.setItem('slivie-theme', theme);
      document.documentElement.dataset.theme = theme;
    }
    set({ theme });
  },

  toggleTheme: () => {
    set((state) => {
      const next: ThemeMode = state.theme === 'dark' ? 'light' : 'dark';
      if (typeof window !== 'undefined') {
        window.localStorage?.setItem('slivie-theme', next);
        document.documentElement.dataset.theme = next;
      }
      return { theme: next };
    });
  },

  setActiveTool: (activeTool) => set({ activeTool }),
  setGizmo3dEnabled: (gizmo3dEnabled) => set({ gizmo3dEnabled }),
  setPreviewQuality: (previewQuality) => set({ previewQuality }),
  toggleEffectBypass: () =>
    set((state) => ({ effectBypass: !state.effectBypass })),
  setEffectBypass: (effectBypass) => set({ effectBypass }),

  selectObjects: (ids, additive = false) =>
    set((state) => {
      if (!additive) {
        return {
          selectedObjectIds: ids,
          selectedActionPointId: null,
        };
      }
      const next = new Set(state.selectedObjectIds);
      for (const id of ids) {
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
      }
      return {
        selectedObjectIds: Array.from(next),
        selectedActionPointId: null,
      };
    }),

  clearSelection: () =>
    set({
      selectedObjectIds: [],
      selectedClipIds: [],
      selectedActionPointId: null,
    }),

  selectClips: (selectedClipIds) => set({ selectedClipIds }),
  selectActionPoint: (selectedActionPointId) =>
    set({
      selectedActionPointId,
      selectedObjectIds: selectedActionPointId ? [] : [],
    }),

  setViewportTransform: (patch) =>
    set((state) => ({
      viewportZoom:
        patch.zoom !== undefined
          ? Math.max(0.08, Math.min(8, patch.zoom))
          : state.viewportZoom,
      viewportPanX: patch.panX ?? state.viewportPanX,
      viewportPanY: patch.panY ?? state.viewportPanY,
    })),

  requestViewportFit: () =>
    set((state) => ({ fitTrigger: state.fitTrigger + 1 })),

  setActiveSnapGuides: (activeSnapGuides) => set({ activeSnapGuides }),

  setLeftPaneWidth: (width) =>
    set({ leftPaneWidth: Math.max(200, Math.min(520, Math.round(width))) }),
  setLeftPaneCollapsed: (leftPaneCollapsed) => set({ leftPaneCollapsed }),
  setLeftPaneTab: (leftPaneTab) => set({ leftPaneTab }),
  setRightPaneWidth: (width) =>
    set({ rightPaneWidth: Math.max(240, Math.min(560, Math.round(width))) }),
  setRightPaneCollapsed: (rightPaneCollapsed) => set({ rightPaneCollapsed }),
  setTimelineHeight: (height) =>
    set({ timelineHeight: Math.max(140, Math.min(540, Math.round(height))) }),
  setTimelineCollapsed: (timelineCollapsed) => set({ timelineCollapsed }),
  setDetachedPanes: (detachedPanes) => set({ detachedPanes }),

  setCurrentTime: (currentTime) =>
    set({ currentTime: Math.max(0, currentTime) }),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  togglePlayPause: () => set((state) => ({ isPlaying: !state.isPlaying })),
  setPlaybackMode: (playbackMode) => set({ playbackMode }),
  setTimelineZoom: (pxPerSec) =>
    set({
      timelineZoomPxPerSec: Math.max(16, Math.min(400, pxPerSec)),
    }),
  setTimelineScrollX: (scrollX) =>
    set({ timelineScrollX: Math.max(0, scrollX) }),

  openDialog: (activeDialog) => set({ activeDialog }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),

  applySyncedSelectionAndPlayback: (payload) => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = payload.theme;
    }
    set({
      theme: payload.theme,
      selectedObjectIds: payload.selectedObjectIds,
      selectedClipIds: payload.selectedClipIds,
      selectedActionPointId: payload.selectedActionPointId,
      currentTime: payload.currentTime,
      isPlaying: payload.isPlaying,
      playbackMode: payload.playbackMode,
      previewQuality: payload.previewQuality,
      effectBypass: payload.effectBypass,
    });
  },
}));
