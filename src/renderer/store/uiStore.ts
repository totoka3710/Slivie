import { create } from 'zustand';
import { DetachablePaneId } from '@shared/ipc/channels';
import { SmartSnapGuide } from '@shared/math/geometry';
import { SlivieProject } from '@shared/schema/project';
import {
  DynamicReleaseSnapshot,
  PlaybackEvaluationState,
  PlaybackRuntimeStatus,
  releaseWaitingActionPoint,
} from '@renderer/engine/evaluator/TimelineEvaluator';

export type ThemeMode = 'dark' | 'light';
export type PreviewQuality = 'full' | 'half' | 'quarter';
export type InspectorFocus = 'object' | 'clip' | 'actionPoint';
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

  // Selection & Inspector Focus
  selectedObjectIds: string[];
  selectedClipIds: string[];
  selectedActionPointId: string | null;
  inspectorFocus: InspectorFocus;

  // Timeline expanded keyframe / Bezier graph drawer
  expandedClipId: string | null;
  selectedChannelProperty: string | null;
  selectedKeyframeId: string | null;
  apSnapAutoKeyframe: boolean;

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

  // Timeline playback, AP wait runtime & zoom
  currentTime: number;
  isPlaying: boolean;
  playbackMode: 'continuous' | 'rehearsal';
  playbackStatus: PlaybackRuntimeStatus;
  waitingApId: string | null;
  apWaitElapsed: number;
  releaseTransition: DynamicReleaseSnapshot | null;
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
  selectClips: (ids: string[], focusInspectorOnClip?: boolean) => void;
  selectActionPoint: (id: string | null, snapTime?: number) => void;
  setInspectorFocus: (focus: InspectorFocus) => void;

  setExpandedClipId: (clipId: string | null) => void;
  setSelectedKeyframe: (property: string | null, keyframeId: string | null) => void;
  setApSnapAutoKeyframe: (enabled: boolean) => void;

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
  togglePlayPause: (projectDuration?: number) => void;
  setPlaybackMode: (mode: 'continuous' | 'rehearsal') => void;
  getPlaybackEvaluationState: () => PlaybackEvaluationState;
  applyPlaybackEvaluationState: (evalState: PlaybackEvaluationState) => void;
  triggerRehearsalAction: (project: SlivieProject) => boolean;
  setTimelineZoom: (pxPerSec: number) => void;
  setTimelineScrollX: (scrollX: number) => void;

  openDialog: (dialog: ActiveDialog) => void;
  setStatusMessage: (msg: string) => void;

  applySyncedSelectionAndPlayback: (payload: {
    theme: ThemeMode;
    selectedObjectIds: string[];
    selectedClipIds: string[];
    selectedActionPointId: string | null;
    inspectorFocus: InspectorFocus;
    expandedClipId: string | null;
    apSnapAutoKeyframe: boolean;
    currentTime: number;
    isPlaying: boolean;
    playbackMode: 'continuous' | 'rehearsal';
    playbackStatus: PlaybackRuntimeStatus;
    waitingApId: string | null;
    apWaitElapsed: number;
    releaseTransition: DynamicReleaseSnapshot | null;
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

export const useUIStore = create<UIStoreState>((set, get) => ({
  theme: getInitialTheme(),
  activeTool: 'select',
  gizmo3dEnabled: false,
  previewQuality: 'full',
  effectBypass: false,

  selectedObjectIds: ['obj_demo_glass'],
  selectedClipIds: [],
  selectedActionPointId: null,
  inspectorFocus: 'object',

  expandedClipId: null,
  selectedChannelProperty: null,
  selectedKeyframeId: null,
  apSnapAutoKeyframe: true,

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
  timelineHeight: 264,
  timelineCollapsed: false,
  detachedPanes: [],

  currentTime: 0,
  isPlaying: false,
  playbackMode: 'continuous',
  playbackStatus: 'stopped',
  waitingApId: null,
  apWaitElapsed: 0,
  releaseTransition: null,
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
          inspectorFocus: 'object',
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
        inspectorFocus: 'object',
      };
    }),

  clearSelection: () =>
    set({
      selectedObjectIds: [],
      selectedClipIds: [],
      selectedActionPointId: null,
      inspectorFocus: 'object',
    }),

  selectClips: (selectedClipIds, focusInspectorOnClip = false) =>
    set((state) => ({
      selectedClipIds,
      selectedActionPointId: focusInspectorOnClip ? null : state.selectedActionPointId,
      inspectorFocus: focusInspectorOnClip ? 'clip' : state.inspectorFocus,
    })),

  selectActionPoint: (selectedActionPointId, snapTime) =>
    set((state) => ({
      selectedActionPointId,
      selectedObjectIds: selectedActionPointId ? [] : state.selectedObjectIds,
      inspectorFocus: selectedActionPointId ? 'actionPoint' : 'object',
      ...(snapTime !== undefined
        ? {
            currentTime: Math.max(0, snapTime),
            isPlaying: false,
            playbackStatus: 'stopped' as const,
            waitingApId: null,
            apWaitElapsed: 0,
            releaseTransition: null,
          }
        : {}),
    })),

  setInspectorFocus: (inspectorFocus) => set({ inspectorFocus }),

  setExpandedClipId: (expandedClipId) =>
    set({
      expandedClipId,
      selectedChannelProperty: null,
      selectedKeyframeId: null,
    }),

  setSelectedKeyframe: (selectedChannelProperty, selectedKeyframeId) =>
    set({ selectedChannelProperty, selectedKeyframeId }),

  setApSnapAutoKeyframe: (apSnapAutoKeyframe) => set({ apSnapAutoKeyframe }),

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
    set({ timelineHeight: Math.max(150, Math.min(620, Math.round(height))) }),
  setTimelineCollapsed: (timelineCollapsed) => set({ timelineCollapsed }),
  setDetachedPanes: (detachedPanes) => set({ detachedPanes }),

  setCurrentTime: (currentTime) =>
    set((state) => ({
      currentTime: Math.max(0, currentTime),
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: null,
      playbackStatus: state.isPlaying ? 'playing' : 'stopped',
    })),

  setIsPlaying: (isPlaying) =>
    set({
      isPlaying,
      playbackStatus: isPlaying ? 'playing' : 'stopped',
      ...(isPlaying
        ? {}
        : {
            waitingApId: null,
            apWaitElapsed: 0,
            releaseTransition: null,
          }),
    }),

  togglePlayPause: (projectDuration) =>
    set((state) => {
      if (state.isPlaying) {
        return {
          isPlaying: false,
          playbackStatus: 'stopped',
          waitingApId: null,
          apWaitElapsed: 0,
          releaseTransition: null,
        };
      }
      const shouldRewind =
        projectDuration !== undefined &&
        state.currentTime >= projectDuration - 1e-3;
      return {
        isPlaying: true,
        playbackStatus: 'playing',
        currentTime: shouldRewind ? 0 : state.currentTime,
        waitingApId: null,
        apWaitElapsed: 0,
        releaseTransition: null,
      };
    }),

  setPlaybackMode: (playbackMode) =>
    set((state) => ({
      playbackMode,
      ...(playbackMode === 'continuous'
        ? {
            waitingApId: null,
            apWaitElapsed: 0,
            releaseTransition: null,
            playbackStatus: state.isPlaying ? 'playing' : 'stopped',
          }
        : {}),
    })),

  getPlaybackEvaluationState: () => {
    const s = get();
    return {
      currentTime: s.currentTime,
      playbackMode: s.playbackMode,
      status: s.playbackStatus,
      waitingApId: s.waitingApId,
      apWaitElapsed: s.apWaitElapsed,
      releaseTransition: s.releaseTransition,
    };
  },

  applyPlaybackEvaluationState: (evalState) =>
    set({
      currentTime: evalState.currentTime,
      playbackStatus: evalState.status,
      waitingApId: evalState.waitingApId,
      apWaitElapsed: evalState.apWaitElapsed,
      releaseTransition: evalState.releaseTransition,
      isPlaying: evalState.status !== 'stopped',
    }),

  triggerRehearsalAction: (project) => {
    const s = get();
    if (s.playbackMode !== 'rehearsal' || s.playbackStatus !== 'waiting_at_ap') {
      return false;
    }
    const released = releaseWaitingActionPoint(
      project,
      s.getPlaybackEvaluationState(),
    );
    const apName =
      project.actionPoints.find((a) => a.id === s.waitingApId)?.name ?? 'AP';
    set({
      currentTime: released.currentTime,
      playbackStatus: released.status,
      waitingApId: released.waitingApId,
      apWaitElapsed: released.apWaitElapsed,
      releaseTransition: released.releaseTransition,
      isPlaying: released.status !== 'stopped',
      statusMessage:
        released.status === 'releasing_cycle'
          ? `Completing loop cycle for ${apName}...`
          : `Released ${apName} (Dynamic Zero-Warp Transition)`,
    });
    return true;
  },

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
      inspectorFocus: payload.inspectorFocus,
      expandedClipId: payload.expandedClipId,
      apSnapAutoKeyframe: payload.apSnapAutoKeyframe,
      currentTime: payload.currentTime,
      isPlaying: payload.isPlaying,
      playbackMode: payload.playbackMode,
      playbackStatus: payload.playbackStatus,
      waitingApId: payload.waitingApId,
      apWaitElapsed: payload.apWaitElapsed,
      releaseTransition: payload.releaseTransition,
      previewQuality: payload.previewQuality,
      effectBypass: payload.effectBypass,
    });
  },
}));
