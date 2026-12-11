import { create } from 'zustand';
import {
  PresentationLayoutMode,
  PresentationWindowStatus,
} from '@shared/ipc/channels';
import { SlivieProject } from '@shared/schema/project';
import {
  createInitialPresentationPlaybackState,
  jumpPresentationToActionPoint,
  PresentationPlaybackState,
  seekPresentationToTime,
  stepPresentationPlayback,
  togglePresentationPause,
  triggerPresentationNext,
  triggerPresentationPrev,
} from '@renderer/engine/presentation/PresentationStateMachine';

export interface LaserPointerState {
  enabled: boolean;
  visible: boolean;
  x: number;
  y: number;
  color: string;
}

export interface PresentationTimerState {
  visible: boolean;
  running: boolean;
  elapsedSeconds: number;
}

export interface SyncedPresentationPayload {
  active: boolean;
  playback: PresentationPlaybackState;
  blackout: boolean;
  laser: LaserPointerState;
  timer: PresentationTimerState;
}

export type PresentationCommand =
  | { kind: 'next' }
  | { kind: 'prev' }
  | { kind: 'togglePause' }
  | { kind: 'toggleBlackout' }
  | { kind: 'toggleLaser' }
  | { kind: 'setLaserColor'; color: string }
  | { kind: 'moveLaser'; visible: boolean; x?: number; y?: number }
  | { kind: 'seek'; time: number }
  | { kind: 'jumpToAp'; apId: string }
  | { kind: 'toggleTimerVisible' }
  | { kind: 'toggleTimerRunning' }
  | { kind: 'resetTimer' };

const DEFAULT_PLAYBACK: PresentationPlaybackState = {
  currentTime: 0,
  status: 'paused',
  pausedFromStatus: 'playing',
  waitingApId: null,
  apWaitElapsed: 0,
  releaseTransition: null,
  reverseTargetTime: null,
  reverseTargetApId: null,
  speedMultiplier: 0,
};

const DEFAULT_WINDOW_STATUS: PresentationWindowStatus = {
  active: false,
  audienceOpen: false,
  presenterOpen: false,
  audienceFullscreen: true,
  audienceDisplayId: null,
  presenterDisplayId: null,
  layoutMode: 'auto',
  displays: [],
};

export interface PresentationStoreState {
  active: boolean;
  playback: PresentationPlaybackState;
  blackout: boolean;
  laser: LaserPointerState;
  timer: PresentationTimerState;
  windowStatus: PresentationWindowStatus;

  preferredLayoutMode: PresentationLayoutMode;
  preferredAudienceDisplayId: number | null;
  preferredPresenterDisplayId: number | null;

  startSession: (project: SlivieProject, startTime?: number) => void;
  endSession: () => void;
  stepFrame: (project: SlivieProject, dtSeconds: number) => void;
  applyCommand: (project: SlivieProject, command: PresentationCommand) => void;
  setLocalLaserOptimistic: (patch: {
    visible: boolean;
    x?: number;
    y?: number;
  }) => void;
  setWindowStatus: (status: PresentationWindowStatus) => void;
  setDisplayPreferences: (patch: {
    layoutMode?: PresentationLayoutMode;
    audienceDisplayId?: number | null;
    presenterDisplayId?: number | null;
  }) => void;
  applySyncedPresentation: (payload: SyncedPresentationPayload) => void;
}

export const usePresentationStore = create<PresentationStoreState>((set) => ({
  active: false,
  playback: DEFAULT_PLAYBACK,
  blackout: false,
  laser: {
    enabled: false,
    visible: false,
    x: 0.5,
    y: 0.5,
    color: '#ff2a3c',
  },
  timer: {
    visible: true,
    running: false,
    elapsedSeconds: 0,
  },
  windowStatus: DEFAULT_WINDOW_STATUS,

  preferredLayoutMode: 'auto',
  preferredAudienceDisplayId: null,
  preferredPresenterDisplayId: null,

  startSession: (project, startTime = 0) =>
    set({
      active: true,
      playback: createInitialPresentationPlaybackState(project, startTime),
      blackout: false,
      laser: {
        enabled: false,
        visible: false,
        x: 0.5,
        y: 0.5,
        color: '#ff2a3c',
      },
      timer: {
        visible: true,
        running: true,
        elapsedSeconds: 0,
      },
    }),

  endSession: () =>
    set((state) => ({
      active: false,
      blackout: false,
      laser: {
        ...state.laser,
        enabled: false,
        visible: false,
      },
      timer: {
        ...state.timer,
        running: false,
      },
      playback: {
        ...state.playback,
        status: 'paused',
        speedMultiplier: 0,
      },
    })),

  stepFrame: (project, dtSeconds) =>
    set((state) => {
      if (!state.active) return state;
      const nextPlayback = stepPresentationPlayback(
        project,
        state.playback,
        dtSeconds,
      );
      const nextTimer = state.timer.running
        ? {
            ...state.timer,
            elapsedSeconds: state.timer.elapsedSeconds + Math.max(0, dtSeconds),
          }
        : state.timer;

      if (nextPlayback === state.playback && nextTimer === state.timer) {
        return state;
      }
      return {
        playback: nextPlayback,
        timer: nextTimer,
      };
    }),

  applyCommand: (project, command) =>
    set((state) => {
      switch (command.kind) {
        case 'next':
          return {
            playback: triggerPresentationNext(project, state.playback),
          };
        case 'prev':
          return {
            playback: triggerPresentationPrev(project, state.playback),
          };
        case 'togglePause':
          return {
            playback: togglePresentationPause(project, state.playback),
          };
        case 'toggleBlackout':
          return {
            blackout: !state.blackout,
          };
        case 'toggleLaser':
          return {
            laser: {
              ...state.laser,
              enabled: !state.laser.enabled,
              visible: !state.laser.enabled ? state.laser.visible : false,
            },
          };
        case 'setLaserColor':
          return {
            laser: {
              ...state.laser,
              color: command.color,
            },
          };
        case 'moveLaser':
          return {
            laser: {
              ...state.laser,
              visible: state.laser.enabled && command.visible,
              x:
                command.x !== undefined
                  ? Math.max(0, Math.min(1, command.x))
                  : state.laser.x,
              y:
                command.y !== undefined
                  ? Math.max(0, Math.min(1, command.y))
                  : state.laser.y,
            },
          };
        case 'seek':
          return {
            playback: seekPresentationToTime(
              project,
              state.playback,
              command.time,
            ),
          };
        case 'jumpToAp': {
          const jumped = jumpPresentationToActionPoint(project, command.apId);
          return jumped ? { playback: jumped } : state;
        }
        case 'toggleTimerVisible':
          return {
            timer: {
              ...state.timer,
              visible: !state.timer.visible,
            },
          };
        case 'toggleTimerRunning':
          return {
            timer: {
              ...state.timer,
              running: !state.timer.running,
            },
          };
        case 'resetTimer':
          return {
            timer: {
              ...state.timer,
              elapsedSeconds: 0,
            },
          };
      }
    }),

  setLocalLaserOptimistic: (patch) =>
    set((state) => ({
      laser: {
        ...state.laser,
        visible: state.laser.enabled && patch.visible,
        x:
          patch.x !== undefined
            ? Math.max(0, Math.min(1, patch.x))
            : state.laser.x,
        y:
          patch.y !== undefined
            ? Math.max(0, Math.min(1, patch.y))
            : state.laser.y,
      },
    })),

  setWindowStatus: (windowStatus) => set({ windowStatus }),

  setDisplayPreferences: (patch) =>
    set((state) => ({
      preferredLayoutMode: patch.layoutMode ?? state.preferredLayoutMode,
      preferredAudienceDisplayId:
        patch.audienceDisplayId !== undefined
          ? patch.audienceDisplayId
          : state.preferredAudienceDisplayId,
      preferredPresenterDisplayId:
        patch.presenterDisplayId !== undefined
          ? patch.presenterDisplayId
          : state.preferredPresenterDisplayId,
    })),

  applySyncedPresentation: (payload) =>
    set({
      active: payload.active,
      playback: payload.playback,
      blackout: payload.blackout,
      laser: payload.laser,
      timer: payload.timer,
    }),
}));
