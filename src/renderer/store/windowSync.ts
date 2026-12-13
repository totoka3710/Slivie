import { HistoryEntry, useProjectStore } from './projectStore';
import {
  InspectorFocus,
  PreviewQuality,
  ThemeMode,
  useUIStore,
  ViewportMode,
} from './uiStore';
import {
  PresentationCommand,
  SyncedPresentationPayload,
  usePresentationStore,
} from './presentationStore';
import {
  AssetAvailabilityInfo,
  ProjectSourceFormat,
  StartPresentationOptions,
} from '@shared/ipc/channels';
import { FreeViewCameraState } from '@shared/math/math3d';
import { MaterialPreset, SlivieProject } from '@shared/schema/project';
import {
  DynamicReleaseSnapshot,
  PlaybackRuntimeStatus,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import { Locale, t } from '@renderer/i18n';

type SyncMessage =
  | {
      type: 'REQUEST_FULL_STATE';
      senderId: string;
    }
  | {
      type: 'PROJECT_SYNC';
      senderId: string;
      project: SlivieProject;
      assetStatuses: Record<string, AssetAvailabilityInfo>;
      userPresets: MaterialPreset[];
      sourceFormat: ProjectSourceFormat;
      currentFilePath: string | null;
      isDirty: boolean;
      past: HistoryEntry[];
      future: HistoryEntry[];
    }
  | {
      type: 'UI_SYNC';
      senderId: string;
      theme: ThemeMode;
      locale: Locale;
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
    }
  | {
      type: 'PRESENTATION_SYNC';
      senderId: string;
      payload: SyncedPresentationPayload;
    }
  | {
      type: 'PRESENTATION_COMMAND';
      senderId: string;
      command: PresentationCommand;
    }
  | {
      type: 'COMMAND_UNDO';
      senderId: string;
    }
  | {
      type: 'COMMAND_REDO';
      senderId: string;
    };

const CHANNEL_NAME = 'slivie-multiwindow-sync-v1';

let initialized = false;
let currentWindowIsMain = true;
const instanceId = `win_${Math.random().toString(36).slice(2, 10)}_${Date.now()}`;
let activeChannel: BroadcastChannel | null = null;

export function triggerCrossWindowUndo(isMainWindow: boolean): void {
  if (isMainWindow) {
    useProjectStore.getState().undo();
  } else if (activeChannel) {
    const msg: SyncMessage = { type: 'COMMAND_UNDO', senderId: instanceId };
    activeChannel.postMessage(msg);
  }
}

export function triggerCrossWindowRedo(isMainWindow: boolean): void {
  if (isMainWindow) {
    useProjectStore.getState().redo();
  } else if (activeChannel) {
    const msg: SyncMessage = { type: 'COMMAND_REDO', senderId: instanceId };
    activeChannel.postMessage(msg);
  }
}

/**
 * Dispatches a Presentation Mode command from any window (Main, Audience, or Presenter).
 * Main executes it directly (broadcasting authoritative PRESENTATION_SYNC);
 * sub-windows route it to Main via BroadcastChannel (with optimistic local laser tracking).
 */
export function dispatchPresentationCommand(command: PresentationCommand): void {
  if (currentWindowIsMain) {
    usePresentationStore
      .getState()
      .applyCommand(useProjectStore.getState().project, command);
    return;
  }

  if (command.kind === 'moveLaser') {
    usePresentationStore.getState().setLocalLaserOptimistic({
      visible: command.visible,
      x: command.x,
      y: command.y,
    });
  }

  if (activeChannel) {
    const msg: SyncMessage = {
      type: 'PRESENTATION_COMMAND',
      senderId: instanceId,
      command,
    };
    activeChannel.postMessage(msg);
  }
}

/**
 * Starts Presentation Mode from the Workspace: pauses editor playback, initializes
 * the presentation session state machine, and opens Audience / Presenter windows via IPC.
 */
export async function launchPresentationFromWorkspace(
  options: StartPresentationOptions = {},
): Promise<void> {
  const project = useProjectStore.getState().project;
  const uiState = useUIStore.getState();
  const presState = usePresentationStore.getState();

  const startTime =
    options.startFrom === 'current' ? uiState.currentTime : 0;

  // Pause editor timeline so presentation has exclusive audio & playback control
  if (uiState.isPlaying) {
    uiState.setIsPlaying(false);
  }

  presState.startSession(project, startTime);

  if (window.slivieApi) {
    const status = await window.slivieApi.startPresentation({
      ...options,
      layoutMode: options.layoutMode ?? presState.preferredLayoutMode,
      audienceDisplayId:
        options.audienceDisplayId ??
        presState.preferredAudienceDisplayId ??
        undefined,
      presenterDisplayId:
        options.presenterDisplayId ??
        presState.preferredPresenterDisplayId ??
        undefined,
    });
    usePresentationStore.getState().setWindowStatus(status);
    uiState.setStatusMessage(
      status.presenterOpen
        ? t('status.presentationLiveDual')
        : t('status.presentationLiveSingle'),
    );
  }
}

/**
 * Ends Presentation Mode cleanly from any window (Main, Audience, or Presenter).
 */
export async function endPresentationSession(): Promise<void> {
  if (window.slivieApi) {
    const status = await window.slivieApi.stopPresentation();
    usePresentationStore.getState().setWindowStatus(status);
  }
  usePresentationStore.getState().endSession();
  if (currentWindowIsMain) {
    useUIStore.getState().setStatusMessage(t('status.presentationEnded'));
  }
}

export function initMultiWindowSync(isMainWindow: boolean): () => void {
  if (initialized || typeof BroadcastChannel === 'undefined') {
    return () => undefined;
  }
  initialized = true;
  currentWindowIsMain = isMainWindow;

  const channel = new BroadcastChannel(CHANNEL_NAME);
  activeChannel = channel;
  let applyingRemote = false;

  const broadcastProject = (): void => {
    const pState = useProjectStore.getState();
    const msg: SyncMessage = {
      type: 'PROJECT_SYNC',
      senderId: instanceId,
      project: pState.project,
      assetStatuses: pState.assetStatuses,
      userPresets: pState.userPresets,
      sourceFormat: pState.sourceFormat,
      currentFilePath: pState.currentFilePath,
      isDirty: pState.isDirty,
      past: pState.past,
      future: pState.future,
    };
    channel.postMessage(msg);
  };

  const broadcastUI = (): void => {
    const uState = useUIStore.getState();
    const msg: SyncMessage = {
      type: 'UI_SYNC',
      senderId: instanceId,
      theme: uState.theme,
      locale: uState.locale,
      gizmo3dEnabled: uState.gizmo3dEnabled,
      viewportMode: uState.viewportMode,
      freeViewCamera: uState.freeViewCamera,
      freeViewShowHud: uState.freeViewShowHud,
      selectedObjectIds: uState.selectedObjectIds,
      selectedClipIds: uState.selectedClipIds,
      selectedActionPointId: uState.selectedActionPointId,
      selectedCameraId: uState.selectedCameraId,
      inspectorFocus: uState.inspectorFocus,
      expandedClipId: uState.expandedClipId,
      apSnapAutoKeyframe: uState.apSnapAutoKeyframe,
      currentTime: uState.currentTime,
      isPlaying: uState.isPlaying,
      playbackMode: uState.playbackMode,
      playbackStatus: uState.playbackStatus,
      waitingApId: uState.waitingApId,
      apWaitElapsed: uState.apWaitElapsed,
      releaseTransition: uState.releaseTransition,
      previewQuality: uState.previewQuality,
      effectBypass: uState.effectBypass,
    };
    channel.postMessage(msg);
  };

  const broadcastPresentation = (): void => {
    const pres = usePresentationStore.getState();
    const msg: SyncMessage = {
      type: 'PRESENTATION_SYNC',
      senderId: instanceId,
      payload: {
        active: pres.active,
        playback: pres.playback,
        blackout: pres.blackout,
        laser: pres.laser,
        timer: pres.timer,
      },
    };
    channel.postMessage(msg);
  };

  channel.onmessage = (ev: MessageEvent<SyncMessage>) => {
    const msg = ev.data;
    if (!msg || msg.senderId === instanceId) return;

    if (msg.type === 'REQUEST_FULL_STATE' && isMainWindow) {
      broadcastProject();
      broadcastUI();
      broadcastPresentation();
      return;
    }

    if (msg.type === 'COMMAND_UNDO' && isMainWindow) {
      useProjectStore.getState().undo();
      return;
    }

    if (msg.type === 'COMMAND_REDO' && isMainWindow) {
      useProjectStore.getState().redo();
      return;
    }

    if (msg.type === 'PRESENTATION_COMMAND' && isMainWindow) {
      usePresentationStore
        .getState()
        .applyCommand(useProjectStore.getState().project, msg.command);
      return;
    }

    if (msg.type === 'PRESENTATION_SYNC' && !isMainWindow) {
      applyingRemote = true;
      try {
        usePresentationStore.getState().applySyncedPresentation(msg.payload);
      } finally {
        applyingRemote = false;
      }
      return;
    }

    if (msg.type === 'PROJECT_SYNC') {
      applyingRemote = true;
      try {
        useProjectStore
          .getState()
          .replaceProjectFromSync(
            msg.project,
            msg.assetStatuses,
            msg.userPresets,
            msg.sourceFormat,
            msg.currentFilePath,
            msg.isDirty,
            msg.past,
            msg.future,
          );
      } finally {
        applyingRemote = false;
      }
      return;
    }

    if (msg.type === 'UI_SYNC') {
      applyingRemote = true;
      try {
        useUIStore.getState().applySyncedSelectionAndPlayback(msg);
      } finally {
        applyingRemote = false;
      }
    }
  };

  const unsubProject = useProjectStore.subscribe((state, prev) => {
    if (applyingRemote) return;
    if (
      state.project !== prev.project ||
      state.assetStatuses !== prev.assetStatuses ||
      state.userPresets !== prev.userPresets ||
      state.sourceFormat !== prev.sourceFormat ||
      state.currentFilePath !== prev.currentFilePath ||
      state.isDirty !== prev.isDirty
    ) {
      broadcastProject();
    }
  });

  const unsubUI = useUIStore.subscribe((state, prev) => {
    if (applyingRemote) return;
    if (
      state.theme !== prev.theme ||
      state.locale !== prev.locale ||
      state.gizmo3dEnabled !== prev.gizmo3dEnabled ||
      state.viewportMode !== prev.viewportMode ||
      state.freeViewCamera !== prev.freeViewCamera ||
      state.freeViewShowHud !== prev.freeViewShowHud ||
      state.selectedObjectIds !== prev.selectedObjectIds ||
      state.selectedClipIds !== prev.selectedClipIds ||
      state.selectedActionPointId !== prev.selectedActionPointId ||
      state.selectedCameraId !== prev.selectedCameraId ||
      state.inspectorFocus !== prev.inspectorFocus ||
      state.expandedClipId !== prev.expandedClipId ||
      state.apSnapAutoKeyframe !== prev.apSnapAutoKeyframe ||
      state.currentTime !== prev.currentTime ||
      state.isPlaying !== prev.isPlaying ||
      state.playbackMode !== prev.playbackMode ||
      state.playbackStatus !== prev.playbackStatus ||
      state.waitingApId !== prev.waitingApId ||
      state.apWaitElapsed !== prev.apWaitElapsed ||
      state.releaseTransition !== prev.releaseTransition ||
      state.previewQuality !== prev.previewQuality ||
      state.effectBypass !== prev.effectBypass
    ) {
      broadcastUI();
    }
  });

  const unsubPresentation = usePresentationStore.subscribe((state, prev) => {
    if (applyingRemote || !isMainWindow) return;
    if (
      state.active !== prev.active ||
      state.playback !== prev.playback ||
      state.blackout !== prev.blackout ||
      state.laser !== prev.laser ||
      state.timer !== prev.timer
    ) {
      broadcastPresentation();
    }
  });

  if (!isMainWindow) {
    channel.postMessage({
      type: 'REQUEST_FULL_STATE',
      senderId: instanceId,
    } satisfies SyncMessage);
  }

  return () => {
    unsubProject();
    unsubUI();
    unsubPresentation();
    channel.close();
    activeChannel = null;
    initialized = false;
  };
}
