import { HistoryEntry, useProjectStore } from './projectStore';
import { PreviewQuality, ThemeMode, useUIStore } from './uiStore';
import {
  AssetAvailabilityInfo,
  ProjectSourceFormat,
} from '@shared/ipc/channels';
import { MaterialPreset, SlivieProject } from '@shared/schema/project';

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
      selectedObjectIds: string[];
      selectedClipIds: string[];
      selectedActionPointId: string | null;
      currentTime: number;
      isPlaying: boolean;
      playbackMode: 'continuous' | 'rehearsal';
      previewQuality: PreviewQuality;
      effectBypass: boolean;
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

export function initMultiWindowSync(isMainWindow: boolean): () => void {
  if (initialized || typeof BroadcastChannel === 'undefined') {
    return () => undefined;
  }
  initialized = true;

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
      selectedObjectIds: uState.selectedObjectIds,
      selectedClipIds: uState.selectedClipIds,
      selectedActionPointId: uState.selectedActionPointId,
      currentTime: uState.currentTime,
      isPlaying: uState.isPlaying,
      playbackMode: uState.playbackMode,
      previewQuality: uState.previewQuality,
      effectBypass: uState.effectBypass,
    };
    channel.postMessage(msg);
  };

  channel.onmessage = (ev: MessageEvent<SyncMessage>) => {
    const msg = ev.data;
    if (!msg || msg.senderId === instanceId) return;

    if (msg.type === 'REQUEST_FULL_STATE' && isMainWindow) {
      broadcastProject();
      broadcastUI();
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
      state.selectedObjectIds !== prev.selectedObjectIds ||
      state.selectedClipIds !== prev.selectedClipIds ||
      state.selectedActionPointId !== prev.selectedActionPointId ||
      state.currentTime !== prev.currentTime ||
      state.isPlaying !== prev.isPlaying ||
      state.playbackMode !== prev.playbackMode ||
      state.previewQuality !== prev.previewQuality ||
      state.effectBypass !== prev.effectBypass
    ) {
      broadcastUI();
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
    channel.close();
    activeChannel = null;
    initialized = false;
  };
}
