import { create } from 'zustand';
import { DetachablePaneId } from '@shared/ipc/channels';
import { SmartSnapGuide } from '@shared/math/geometry';
import {
  createDefaultFreeViewState,
  FreeViewCameraState,
} from '@shared/math/math3d';
import { SlivieProject } from '@shared/schema/project';
import { PptxImportReport } from '@shared/schema/pptxReport';
import { ExportResult } from '@shared/schema/export';
import {
  DynamicReleaseSnapshot,
  PlaybackEvaluationState,
  PlaybackRuntimeStatus,
  releaseWaitingActionPoint,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import {
  getInitialLocale,
  Locale,
  persistLocale,
  translate,
} from '@renderer/i18n/core';

export type ThemeMode = 'dark' | 'light';
export type PreviewQuality = 'full' | 'half' | 'quarter';
export type ViewportMode = 'camera' | 'free' | 'dual';
export type FreeViewPreset = 'iso' | 'front' | 'back' | 'top' | 'left' | 'right';
export type InspectorFocus = 'object' | 'clip' | 'actionPoint' | 'camera';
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
  | 'savePreset'
  | 'chartDataEditor'
  | 'pptxImportReport'
  | 'exportProject';

export type LeftPaneTab = 'outliner' | 'assets' | 'presets' | 'scripts';

export interface UIStoreState {
  theme: ThemeMode;
  locale: Locale;
  activeTool: ActiveTool;
  gizmo3dEnabled: boolean;
  viewportMode: ViewportMode;
  freeViewCamera: FreeViewCameraState;
  freeViewShowHud: boolean;
  previewQuality: PreviewQuality;
  effectBypass: boolean;

  // Selection & Inspector Focus
  selectedObjectIds: string[];
  selectedClipIds: string[];
  selectedActionPointId: string | null;
  selectedCameraId: string | null;
  inspectorFocus: InspectorFocus;
  vertexEditObjectId: string | null;
  selectedVertex: { subpathIndex: number; vertexIndex: number } | null;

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
  lastPptxImportReport: PptxImportReport | null;
  isImportingPptx: boolean;
  isExporting: boolean;
  lastExportResult: ExportResult | null;

  // Actions
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  setActiveTool: (tool: ActiveTool) => void;
  setGizmo3dEnabled: (enabled: boolean) => void;
  setViewportMode: (mode: ViewportMode) => void;
  updateFreeViewCamera: (patch: Partial<FreeViewCameraState>) => void;
  resetFreeViewCamera: (
    preset?: FreeViewPreset,
    canvasW?: number,
    canvasH?: number,
  ) => void;
  setFreeViewShowHud: (show: boolean) => void;
  setPreviewQuality: (quality: PreviewQuality) => void;
  toggleEffectBypass: () => void;
  setEffectBypass: (bypass: boolean) => void;

  selectObjects: (ids: string[], additive?: boolean) => void;
  clearSelection: () => void;
  selectClips: (ids: string[], focusInspectorOnClip?: boolean) => void;
  selectActionPoint: (id: string | null, snapTime?: number) => void;
  selectCamera: (cameraId: string | null) => void;
  setInspectorFocus: (focus: InspectorFocus) => void;
  setVertexEditObjectId: (objectId: string | null) => void;
  setSelectedVertex: (
    sel: { subpathIndex: number; vertexIndex: number } | null,
  ) => void;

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
  setLastPptxImportReport: (report: PptxImportReport | null) => void;
  setIsImportingPptx: (importing: boolean) => void;
  setIsExporting: (exporting: boolean) => void;
  setLastExportResult: (result: ExportResult | null) => void;

  applySyncedSelectionAndPlayback: (payload: {
    theme: ThemeMode;
    locale?: Locale;
    gizmo3dEnabled: boolean;
    viewportMode: ViewportMode;
    freeViewCamera: FreeViewCameraState;
    freeViewShowHud: boolean;
    selectedObjectIds: string[];
    selectedClipIds: string[];
    selectedActionPointId: string | null;
    selectedCameraId: string | null;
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
  locale: getInitialLocale(),
  activeTool: 'select',
  gizmo3dEnabled: false,
  viewportMode: 'camera',
  freeViewCamera: createDefaultFreeViewState(1920, 1080),
  freeViewShowHud: false,
  previewQuality: 'full',
  effectBypass: false,

  selectedObjectIds: ['obj_demo_glass'],
  selectedClipIds: [],
  selectedActionPointId: null,
  selectedCameraId: null,
  inspectorFocus: 'object',
  vertexEditObjectId: null,
  selectedVertex: null,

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
  statusMessage: '',
  lastPptxImportReport: null,
  isImportingPptx: false,
  isExporting: false,
  lastExportResult: null,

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

  setLocale: (locale) => {
    persistLocale(locale);
    set({
      locale,
      statusMessage: translate(locale, 'status.languageChanged'),
    });
  },

  toggleLocale: () => {
    set((state) => {
      const next: Locale = state.locale === 'ja' ? 'en' : 'ja';
      persistLocale(next);
      return {
        locale: next,
        statusMessage: translate(next, 'status.languageChanged'),
      };
    });
  },

  setActiveTool: (activeTool) => set({ activeTool }),
  setGizmo3dEnabled: (gizmo3dEnabled) =>
    set((state) => ({
      gizmo3dEnabled,
      vertexEditObjectId: gizmo3dEnabled ? null : state.vertexEditObjectId,
    })),
  setViewportMode: (viewportMode) => set({ viewportMode }),
  updateFreeViewCamera: (patch) =>
    set((state) => ({
      freeViewCamera: {
        ...state.freeViewCamera,
        ...patch,
        pitch: Math.max(
          -89,
          Math.min(89, patch.pitch ?? state.freeViewCamera.pitch),
        ),
        distance: Math.max(
          150,
          Math.min(18000, patch.distance ?? state.freeViewCamera.distance),
        ),
        fov: Math.max(
          15,
          Math.min(140, patch.fov ?? state.freeViewCamera.fov),
        ),
      },
    })),
  resetFreeViewCamera: (preset = 'iso', canvasW = 1920, canvasH = 1080) =>
    set(() => {
      const base = createDefaultFreeViewState(canvasW, canvasH);
      switch (preset) {
        case 'front':
          return {
            freeViewCamera: { ...base, yaw: 0, pitch: 0, distance: 1600 },
          };
        case 'back':
          return {
            freeViewCamera: { ...base, yaw: 180, pitch: 0, distance: 1600 },
          };
        case 'top':
          return {
            freeViewCamera: { ...base, yaw: 0, pitch: 82, distance: 2200 },
          };
        case 'left':
          return {
            freeViewCamera: { ...base, yaw: -90, pitch: 8, distance: 2000 },
          };
        case 'right':
          return {
            freeViewCamera: { ...base, yaw: 90, pitch: 8, distance: 2000 },
          };
        case 'iso':
        default:
          return { freeViewCamera: base };
      }
    }),
  setFreeViewShowHud: (freeViewShowHud) => set({ freeViewShowHud }),
  setPreviewQuality: (previewQuality) => set({ previewQuality }),
  toggleEffectBypass: () =>
    set((state) => ({ effectBypass: !state.effectBypass })),
  setEffectBypass: (effectBypass) => set({ effectBypass }),

  selectObjects: (ids, additive = false) =>
    set((state) => {
      if (!additive) {
        const keepVertexEdit =
          state.vertexEditObjectId && ids.includes(state.vertexEditObjectId)
            ? state.vertexEditObjectId
            : null;
        return {
          selectedObjectIds: ids,
          selectedActionPointId: null,
          selectedCameraId: null,
          inspectorFocus: 'object',
          vertexEditObjectId: keepVertexEdit,
          selectedVertex: keepVertexEdit ? state.selectedVertex : null,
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
        selectedCameraId: null,
        inspectorFocus: 'object',
        vertexEditObjectId: null,
        selectedVertex: null,
      };
    }),

  clearSelection: () =>
    set({
      selectedObjectIds: [],
      selectedClipIds: [],
      selectedActionPointId: null,
      selectedCameraId: null,
      inspectorFocus: 'object',
      vertexEditObjectId: null,
      selectedVertex: null,
    }),

  selectClips: (selectedClipIds, focusInspectorOnClip = false) =>
    set((state) => ({
      selectedClipIds,
      selectedActionPointId: focusInspectorOnClip ? null : state.selectedActionPointId,
      selectedCameraId: focusInspectorOnClip ? null : state.selectedCameraId,
      inspectorFocus: focusInspectorOnClip ? 'clip' : state.inspectorFocus,
    })),

  selectActionPoint: (selectedActionPointId, snapTime) =>
    set((state) => ({
      selectedActionPointId,
      selectedObjectIds: selectedActionPointId ? [] : state.selectedObjectIds,
      selectedCameraId: selectedActionPointId ? null : state.selectedCameraId,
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

  selectCamera: (selectedCameraId) =>
    set((state) => ({
      selectedCameraId,
      selectedActionPointId: selectedCameraId ? null : state.selectedActionPointId,
      inspectorFocus: selectedCameraId ? 'camera' : 'object',
    })),

  setInspectorFocus: (inspectorFocus) => set({ inspectorFocus }),
  setVertexEditObjectId: (vertexEditObjectId) =>
    set((state) => ({
      vertexEditObjectId,
      selectedVertex: vertexEditObjectId ? { subpathIndex: 0, vertexIndex: 0 } : null,
      gizmo3dEnabled: vertexEditObjectId ? false : state.gizmo3dEnabled,
    })),
  setSelectedVertex: (selectedVertex) => set({ selectedVertex }),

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
          ? translate(s.locale, 'status.rehearsalCompletingCycle', { apName })
          : translate(s.locale, 'status.rehearsalReleased', { apName }),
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
  setLastPptxImportReport: (lastPptxImportReport) =>
    set({ lastPptxImportReport }),
  setIsImportingPptx: (isImportingPptx) => set({ isImportingPptx }),
  setIsExporting: (isExporting) => set({ isExporting }),
  setLastExportResult: (lastExportResult) => set({ lastExportResult }),

  applySyncedSelectionAndPlayback: (payload) => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = payload.theme;
    }
    if (payload.locale) {
      persistLocale(payload.locale);
    }
    set((state) => ({
      theme: payload.theme,
      locale: payload.locale ?? state.locale,
      gizmo3dEnabled: payload.gizmo3dEnabled,
      viewportMode: payload.viewportMode,
      freeViewCamera: payload.freeViewCamera,
      freeViewShowHud: payload.freeViewShowHud,
      selectedObjectIds: payload.selectedObjectIds,
      selectedClipIds: payload.selectedClipIds,
      selectedActionPointId: payload.selectedActionPointId,
      selectedCameraId: payload.selectedCameraId,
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
    }));
  },
}));
