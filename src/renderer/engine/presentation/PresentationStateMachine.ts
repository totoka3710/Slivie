import {
  ActionPoint,
  AudioClip,
  SlivieProject,
  TimelineTrack,
} from '@shared/schema/project';
import {
  DynamicReleaseSnapshot,
  PlaybackEvaluationState,
  releaseWaitingActionPoint,
  stepPlaybackState,
} from '@renderer/engine/evaluator/TimelineEvaluator';

export type PresentationPlaybackStatus =
  | 'playing'
  | 'fast_forward'
  | 'reverse'
  | 'waiting_at_ap'
  | 'releasing_cycle'
  | 'paused'
  | 'ended';

export type AudioPlaybackDirection = 'normal' | 'fast_forward' | 'reverse';

export interface PresentationPlaybackState {
  currentTime: number;
  status: PresentationPlaybackStatus;
  pausedFromStatus: Exclude<PresentationPlaybackStatus, 'paused'> | null;
  waitingApId: string | null;
  apWaitElapsed: number;
  releaseTransition: DynamicReleaseSnapshot | null;
  reverseTargetTime: number | null;
  reverseTargetApId: string | null;
  /** Current signed timeline speed (+1 normal, +N fast-forward, -N reverse, 0 paused/waiting/ended) */
  speedMultiplier: number;
}

export interface NextApPreviewTarget {
  ap: ActionPoint | null;
  time: number;
  label: string;
  isEnd: boolean;
  /** 1-based index of the target AP, or 0 if End */
  apIndex: number;
  totalAps: number;
}

export function getSortedActionPoints(project: SlivieProject): ActionPoint[] {
  return [...project.actionPoints].sort((a, b) => a.time - b.time);
}

export function getFastForwardMultiplier(project: SlivieProject): number {
  const m = project.settings.fastForwardMultiplier;
  return Number.isFinite(m) && m > 1 ? Math.min(16, m) : 4.0;
}

/**
 * Builds the initial PresentationPlaybackState when entering Presentation Mode.
 * If an AP sits directly at `startTime`, enters `waiting_at_ap` for that AP immediately.
 */
export function createInitialPresentationPlaybackState(
  project: SlivieProject,
  startTime = 0,
): PresentationPlaybackState {
  const duration = Math.max(0.01, project.settings.duration);
  const clamped = Math.max(0, Math.min(duration, startTime));
  const sortedAps = getSortedActionPoints(project);

  const exactAp = sortedAps.find((ap) => Math.abs(ap.time - clamped) <= 1e-4);
  if (exactAp) {
    return {
      currentTime: exactAp.time,
      status: 'waiting_at_ap',
      pausedFromStatus: null,
      waitingApId: exactAp.id,
      apWaitElapsed: 0,
      releaseTransition: null,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: 0,
    };
  }

  if (clamped >= duration - 1e-4) {
    return {
      currentTime: duration,
      status: 'ended',
      pausedFromStatus: null,
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: null,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: 0,
    };
  }

  return {
    currentTime: clamped,
    status: 'playing',
    pausedFromStatus: null,
    waitingApId: null,
    apWaitElapsed: 0,
    releaseTransition: null,
    reverseTargetTime: null,
    reverseTargetApId: null,
    speedMultiplier: 1,
  };
}

/**
 * Maps PresentationPlaybackState into PlaybackEvaluationState for `evaluateProjectAtState`.
 * Importantly preserves `waiting_at_ap` + frozen `apWaitElapsed` while paused inside an AP wait
 * so Method ①/② loops freeze cleanly without a single-frame jump.
 */
export function toPlaybackEvaluationState(
  state: PresentationPlaybackState,
): PlaybackEvaluationState {
  let evalStatus: PlaybackEvaluationState['status'];
  if (state.status === 'waiting_at_ap') {
    evalStatus = 'waiting_at_ap';
  } else if (state.status === 'releasing_cycle') {
    evalStatus = 'releasing_cycle';
  } else if (
    state.status === 'paused' &&
    state.pausedFromStatus === 'waiting_at_ap' &&
    state.waitingApId
  ) {
    evalStatus = 'waiting_at_ap';
  } else if (
    state.status === 'paused' &&
    state.pausedFromStatus === 'releasing_cycle' &&
    state.waitingApId
  ) {
    evalStatus = 'releasing_cycle';
  } else if (state.status === 'paused' || state.status === 'ended') {
    evalStatus = 'stopped';
  } else {
    evalStatus = 'playing';
  }

  return {
    currentTime: state.currentTime,
    playbackMode: 'rehearsal',
    status: evalStatus,
    waitingApId: state.waitingApId,
    apWaitElapsed: state.apWaitElapsed,
    releaseTransition: state.releaseTransition,
  };
}

function enterArrivalAtTime(
  project: SlivieProject,
  targetTime: number,
  targetAp: ActionPoint | null,
): PresentationPlaybackState {
  const duration = Math.max(0.01, project.settings.duration);
  if (targetAp) {
    return {
      currentTime: targetAp.time,
      status: 'waiting_at_ap',
      pausedFromStatus: null,
      waitingApId: targetAp.id,
      apWaitElapsed: 0,
      releaseTransition: null,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: 0,
    };
  }

  const clamped = Math.max(0, Math.min(duration, targetTime));
  const sortedAps = getSortedActionPoints(project);
  const apAtTarget = sortedAps.find((ap) => Math.abs(ap.time - clamped) <= 1e-4);
  if (apAtTarget) {
    return {
      currentTime: apAtTarget.time,
      status: 'waiting_at_ap',
      pausedFromStatus: null,
      waitingApId: apAtTarget.id,
      apWaitElapsed: 0,
      releaseTransition: null,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: 0,
    };
  }

  if (clamped >= duration - 1e-4) {
    return {
      currentTime: duration,
      status: 'ended',
      pausedFromStatus: null,
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: null,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: 0,
    };
  }

  return {
    currentTime: clamped,
    status: 'paused',
    pausedFromStatus: 'playing',
    waitingApId: null,
    apWaitElapsed: 0,
    releaseTransition: null,
    reverseTargetTime: null,
    reverseTargetApId: null,
    speedMultiplier: 0,
  };
}

/**
 * Wall-clock frame step for Presentation Mode.
 * Supports 1x normal playback, N× fast-forward, -N× reverse toward previous AP,
 * AP waiting loops (Method ① & ②), and Method ② `completeCycle` exit.
 */
export function stepPresentationPlayback(
  project: SlivieProject,
  state: PresentationPlaybackState,
  dtSeconds: number,
): PresentationPlaybackState {
  const dt = Math.max(0, dtSeconds);
  if (dt <= 0 || state.status === 'paused' || state.status === 'ended') {
    return state;
  }

  const ffMult = getFastForwardMultiplier(project);
  const duration = Math.max(0.01, project.settings.duration);

  // 1. Reverse fast-playback toward reverseTargetTime (or 0)
  if (state.status === 'reverse') {
    const targetTime = Math.max(0, state.reverseTargetTime ?? 0);
    const nextTime = state.currentTime - dt * ffMult;
    if (nextTime <= targetTime + 1e-5) {
      const targetAp = state.reverseTargetApId
        ? (project.actionPoints.find((a) => a.id === state.reverseTargetApId) ??
          null)
        : null;
      return enterArrivalAtTime(project, targetTime, targetAp);
    }
    return {
      ...state,
      currentTime: nextTime,
      speedMultiplier: -ffMult,
    };
  }

  // 2. Waiting at AP or releasing Method ② cycle: always advance at 1x via TimelineEvaluator
  if (state.status === 'waiting_at_ap' || state.status === 'releasing_cycle') {
    const evalNext = stepPlaybackState(
      project,
      toPlaybackEvaluationState(state),
      dt,
    );
    if (evalNext.status === 'stopped') {
      return {
        currentTime: duration,
        status: 'ended',
        pausedFromStatus: null,
        waitingApId: null,
        apWaitElapsed: 0,
        releaseTransition: null,
        reverseTargetTime: null,
        reverseTargetApId: null,
        speedMultiplier: 0,
      };
    }
    const nextStatus: PresentationPlaybackStatus =
      evalNext.status === 'waiting_at_ap'
        ? 'waiting_at_ap'
        : evalNext.status === 'releasing_cycle'
          ? 'releasing_cycle'
          : 'playing';
    return {
      currentTime: evalNext.currentTime,
      status: nextStatus,
      pausedFromStatus: null,
      waitingApId: evalNext.waitingApId,
      apWaitElapsed: evalNext.apWaitElapsed,
      releaseTransition: evalNext.releaseTransition,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: nextStatus === 'waiting_at_ap' ? 0 : 1,
    };
  }

  // 3. Forward playback: normal (1x) or fast_forward (ffMult×)
  const isFastForward = state.status === 'fast_forward';
  const scaledDt = isFastForward ? dt * ffMult : dt;
  const evalNext = stepPlaybackState(
    project,
    toPlaybackEvaluationState(state),
    scaledDt,
  );

  if (evalNext.status === 'waiting_at_ap') {
    // Reached an AP -> stop fast-forward and enter AP wait at 1x
    return {
      currentTime: evalNext.currentTime,
      status: 'waiting_at_ap',
      pausedFromStatus: null,
      waitingApId: evalNext.waitingApId,
      apWaitElapsed: isFastForward ? 0 : evalNext.apWaitElapsed,
      releaseTransition: null,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: 0,
    };
  }

  if (evalNext.status === 'stopped') {
    return {
      currentTime: duration,
      status: 'ended',
      pausedFromStatus: null,
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: null,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: 0,
    };
  }

  return {
    currentTime: evalNext.currentTime,
    status: isFastForward ? 'fast_forward' : 'playing',
    pausedFromStatus: null,
    waitingApId: null,
    apWaitElapsed: 0,
    releaseTransition: evalNext.releaseTransition,
    reverseTargetTime: null,
    reverseTargetApId: null,
    speedMultiplier: isFastForward ? ffMult : 1,
  };
}

/**
 * Presentation "Next" input (Left Click / ArrowRight / Enter) per SPEC.md §7.2:
 * - Waiting at AP -> Release AP and enter normal playback (1x) with zero-warp dynamic capture
 * - Playing (1x, 1st press) -> Enter fast-forward playback (default 4x)
 * - Fast-forwarding (2nd press) -> Instant skip to next AP arrival state (or timeline end)
 * - Reversing -> Cancel reverse and resume forward 1x playback
 */
export function triggerPresentationNext(
  project: SlivieProject,
  state: PresentationPlaybackState,
): PresentationPlaybackState {
  const duration = Math.max(0.01, project.settings.duration);
  const ffMult = getFastForwardMultiplier(project);
  const sortedAps = getSortedActionPoints(project);

  // 1. Waiting at AP -> Release AP into normal 1x playback (or completeCycle)
  if (state.status === 'waiting_at_ap' && state.waitingApId) {
    const ap = project.actionPoints.find((a) => a.id === state.waitingApId);
    const hasLoopPastEnd = Boolean(
      ap?.loopRegion?.enabled && ap.loopRegion.endTime > ap.loopRegion.startTime + 1e-3,
    );
    if (ap && ap.time >= duration - 1e-4 && !hasLoopPastEnd) {
      return {
        currentTime: duration,
        status: 'ended',
        pausedFromStatus: null,
        waitingApId: null,
        apWaitElapsed: 0,
        releaseTransition: null,
        reverseTargetTime: null,
        reverseTargetApId: null,
        speedMultiplier: 0,
      };
    }

    const released = releaseWaitingActionPoint(
      project,
      toPlaybackEvaluationState(state),
    );
    const nextStatus: PresentationPlaybackStatus =
      released.status === 'releasing_cycle'
        ? 'releasing_cycle'
        : released.currentTime >= duration - 1e-4
          ? 'ended'
          : 'playing';
    return {
      currentTime: released.currentTime,
      status: nextStatus,
      pausedFromStatus: null,
      waitingApId: released.waitingApId,
      apWaitElapsed: released.apWaitElapsed,
      releaseTransition: released.releaseTransition,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: nextStatus === 'ended' ? 0 : 1,
    };
  }

  // 2. Method ② `releasing_cycle` -> User pressed Next again: accelerate straight into fast_forward past loop exit
  if (state.status === 'releasing_cycle' && state.waitingApId) {
    const ap = project.actionPoints.find((a) => a.id === state.waitingApId);
    const lr = ap?.loopRegion;
    const exitTime =
      ap && lr && lr.enabled ? Math.max(ap.time, lr.endTime) : state.currentTime;
    if (exitTime >= duration - 1e-4) {
      return enterArrivalAtTime(project, duration, null);
    }
    // Perform immediate dynamic release and accelerate
    const forcedImmediateState: PresentationPlaybackState = {
      ...state,
      status: 'waiting_at_ap',
    };
    const fakeProjectApProject: SlivieProject = ap
      ? {
          ...project,
          actionPoints: project.actionPoints.map((item) =>
            item.id === ap.id && item.loopRegion
              ? {
                  ...item,
                  loopRegion: {
                    ...item.loopRegion,
                    releaseMode: 'immediateDynamic',
                  },
                }
              : item,
          ),
        }
      : project;
    const released = releaseWaitingActionPoint(
      fakeProjectApProject,
      toPlaybackEvaluationState(forcedImmediateState),
    );
    return {
      currentTime: released.currentTime,
      status: 'fast_forward',
      pausedFromStatus: null,
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: released.releaseTransition,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: ffMult,
    };
  }

  // 3. Normal playing (1st press during animation) -> Fast-forward (default 4x)
  if (state.status === 'playing') {
    return {
      ...state,
      status: 'fast_forward',
      pausedFromStatus: null,
      speedMultiplier: ffMult,
    };
  }

  // 4. Fast-forwarding (2nd press) -> Instant skip to next AP arrival state (or timeline end)
  if (state.status === 'fast_forward') {
    const nextAp =
      sortedAps.find((ap) => ap.time > state.currentTime + 1e-4) ?? null;
    if (nextAp) {
      return enterArrivalAtTime(project, nextAp.time, nextAp);
    }
    return {
      currentTime: duration,
      status: 'ended',
      pausedFromStatus: null,
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: null,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: 0,
    };
  }

  // 5. Reversing -> cancel reverse and resume forward 1x playback
  if (state.status === 'reverse') {
    return {
      currentTime: state.currentTime,
      status: state.currentTime >= duration - 1e-4 ? 'ended' : 'playing',
      pausedFromStatus: null,
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: null,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: state.currentTime >= duration - 1e-4 ? 0 : 1,
    };
  }

  // 6. Paused -> if paused on an AP wait, release that AP; otherwise resume forward 1x playback
  if (state.status === 'paused') {
    if (state.pausedFromStatus === 'waiting_at_ap' && state.waitingApId) {
      return triggerPresentationNext(project, {
        ...state,
        status: 'waiting_at_ap',
        pausedFromStatus: null,
      });
    }
    if (state.currentTime >= duration - 1e-4) {
      return {
        ...state,
        status: 'ended',
        pausedFromStatus: null,
        speedMultiplier: 0,
      };
    }
    return {
      currentTime: state.currentTime,
      status: 'playing',
      pausedFromStatus: null,
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: state.releaseTransition,
      reverseTargetTime: null,
      reverseTargetApId: null,
      speedMultiplier: 1,
    };
  }

  // 7. Ended -> stay at end
  return state;
}

/**
 * Presentation "Previous" input (ArrowLeft / Backspace) per SPEC.md §7.2:
 * - Normally: Fast-reverse (-fastForwardMultiplier) back to the previous AP arrival state (or 0).
 * - Rapid re-press while already reversing: Instant skip to the AP BEFORE the current reverse target (or 0).
 */
export function triggerPresentationPrev(
  project: SlivieProject,
  state: PresentationPlaybackState,
): PresentationPlaybackState {
  const ffMult = getFastForwardMultiplier(project);
  const sortedAps = getSortedActionPoints(project);

  // Case B: Already reversing -> Rapid press / re-input skips instantly to the even earlier AP (or 0)
  if (state.status === 'reverse') {
    const currentTargetTime = state.reverseTargetTime ?? state.currentTime;
    const earlierAps = sortedAps.filter(
      (ap) => ap.time < currentTargetTime - 1e-4,
    );
    const earlierAp =
      earlierAps.length > 0 ? earlierAps[earlierAps.length - 1] : null;
    if (earlierAp) {
      return enterArrivalAtTime(project, earlierAp.time, earlierAp);
    }
    return enterArrivalAtTime(project, 0, null);
  }

  // Case A: Start fast-reverse to 1 previous AP arrival state (or 0)
  let refTime = state.currentTime;
  if (
    (state.status === 'waiting_at_ap' ||
      state.status === 'releasing_cycle' ||
      (state.status === 'paused' && state.pausedFromStatus === 'waiting_at_ap')) &&
    state.waitingApId
  ) {
    const waitingAp = project.actionPoints.find(
      (a) => a.id === state.waitingApId,
    );
    if (waitingAp) {
      refTime = waitingAp.time;
    }
  }

  if (refTime <= 1e-4) {
    return enterArrivalAtTime(project, 0, null);
  }

  const prevAps = sortedAps.filter((ap) => ap.time < refTime - 1e-4);
  const prevAp = prevAps.length > 0 ? prevAps[prevAps.length - 1] : null;
  const targetTime = prevAp ? prevAp.time : 0;

  // If currentTime is already at or before targetTime (e.g. inside a wide loopRegion), arrive immediately
  if (state.currentTime <= targetTime + 1e-4) {
    return enterArrivalAtTime(project, targetTime, prevAp);
  }

  return {
    currentTime: state.currentTime,
    status: 'reverse',
    pausedFromStatus: null,
    waitingApId: null,
    apWaitElapsed: 0,
    releaseTransition: null,
    reverseTargetTime: targetTime,
    reverseTargetApId: prevAp ? prevAp.id : null,
    speedMultiplier: -ffMult,
  };
}

/**
 * Presentation Pause / Resume toggle (`Space` key per SPEC.md §7.2).
 * Completely freezes/resumes rendering, timeline, Web Audio, and VideoTextureManager in sync.
 */
export function togglePresentationPause(
  project: SlivieProject,
  state: PresentationPlaybackState,
): PresentationPlaybackState {
  const ffMult = getFastForwardMultiplier(project);
  const duration = Math.max(0.01, project.settings.duration);

  if (state.status !== 'paused') {
    return {
      ...state,
      pausedFromStatus: state.status,
      status: 'paused',
      speedMultiplier: 0,
    };
  }

  const resumeTo = state.pausedFromStatus ?? 'playing';
  if (resumeTo === 'ended' && state.currentTime >= duration - 1e-4) {
    return createInitialPresentationPlaybackState(project, 0);
  }

  let speed = 1;
  if (resumeTo === 'fast_forward') speed = ffMult;
  else if (resumeTo === 'reverse') speed = -ffMult;
  else if (resumeTo === 'waiting_at_ap' || resumeTo === 'ended') speed = 0;

  return {
    ...state,
    status: resumeTo,
    pausedFromStatus: null,
    speedMultiplier: speed,
  };
}

/**
 * Seeks presentation playhead to an arbitrary time (from Presenter Timeline Seek Bar).
 */
export function seekPresentationToTime(
  project: SlivieProject,
  state: PresentationPlaybackState,
  targetTime: number,
  options?: { snapToApThreshold?: number },
): PresentationPlaybackState {
  const duration = Math.max(0.01, project.settings.duration);
  const clamped = Math.max(0, Math.min(duration, targetTime));
  const sortedAps = getSortedActionPoints(project);
  const snapThreshold = options?.snapToApThreshold ?? 0.04;

  const snappedAp = sortedAps.find(
    (ap) => Math.abs(ap.time - clamped) <= snapThreshold,
  );
  if (snappedAp) {
    return enterArrivalAtTime(project, snappedAp.time, snappedAp);
  }

  if (clamped >= duration - 1e-4) {
    return enterArrivalAtTime(project, duration, null);
  }

  const wasMovingForward =
    state.status === 'playing' ||
    state.status === 'fast_forward' ||
    state.status === 'releasing_cycle';

  return {
    currentTime: clamped,
    status: wasMovingForward ? 'playing' : 'paused',
    pausedFromStatus: wasMovingForward ? null : 'playing',
    waitingApId: null,
    apWaitElapsed: 0,
    releaseTransition: null,
    reverseTargetTime: null,
    reverseTargetApId: null,
    speedMultiplier: wasMovingForward ? 1 : 0,
  };
}

/**
 * Jumps directly to a specific Action Point arrival state (from Presenter AP List).
 */
export function jumpPresentationToActionPoint(
  project: SlivieProject,
  apId: string,
): PresentationPlaybackState | null {
  const ap = project.actionPoints.find((a) => a.id === apId);
  if (!ap) return null;
  return enterArrivalAtTime(project, ap.time, ap);
}

/**
 * Computes the "Next AP Arrival State" preview target for Presenter Tool (SPEC.md §7.1).
 */
export function computeNextActionPointTarget(
  project: SlivieProject,
  state: PresentationPlaybackState,
): NextApPreviewTarget {
  const duration = Math.max(0.01, project.settings.duration);
  const sortedAps = getSortedActionPoints(project);
  const totalAps = sortedAps.length;

  let refTime = state.currentTime;
  if (
    (state.status === 'waiting_at_ap' ||
      state.status === 'releasing_cycle' ||
      (state.status === 'paused' && state.pausedFromStatus === 'waiting_at_ap')) &&
    state.waitingApId
  ) {
    const waitingAp = sortedAps.find((a) => a.id === state.waitingApId);
    if (waitingAp) {
      refTime = waitingAp.time;
    }
  }

  if (state.status === 'ended') {
    return {
      ap: null,
      time: duration,
      label: 'End of Presentation',
      isEnd: true,
      apIndex: 0,
      totalAps,
    };
  }

  const nextIdx = sortedAps.findIndex((ap) => ap.time > refTime + 1e-4);
  if (nextIdx >= 0) {
    const nextAp = sortedAps[nextIdx];
    return {
      ap: nextAp,
      time: nextAp.time,
      label: nextAp.name,
      isEnd: false,
      apIndex: nextIdx + 1,
      totalAps,
    };
  }

  return {
    ap: null,
    time: duration,
    label: 'End of Presentation',
    isEnd: true,
    apIndex: 0,
    totalAps,
  };
}

// ============================================================================
// Fast-Forward / Reverse Audio Policy Resolver (SPEC.md §7.2)
// ============================================================================

/**
 * Returns the Action Point governing the timeline segment containing `timelineTime`.
 * Segment [0, AP1] -> AP1, (AP1, AP2] -> AP2, ..., (lastAP, duration] -> lastAP.
 */
export function resolveGoverningActionPoint(
  project: SlivieProject,
  timelineTime: number,
): ActionPoint | null {
  const sortedAps = getSortedActionPoints(project);
  if (sortedAps.length === 0) return null;
  const upcoming = sortedAps.find((ap) => ap.time >= timelineTime - 1e-4);
  return upcoming ?? sortedAps[sortedAps.length - 1];
}

function resolveTrackAudioSpeedPolicy(
  trackId: string | undefined,
  tracks: TimelineTrack[],
  mode: 'fastForwardAudio' | 'reverseAudio',
): 'inherit' | 'on' | 'off' {
  if (!trackId) return 'inherit';
  const trackMap = new Map(tracks.map((t) => [t.id, t]));
  let curr = trackMap.get(trackId);
  const visited = new Set<string>();
  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    const val = curr.audioPolicy?.[mode];
    if (val === 'on' || val === 'off') {
      return val;
    }
    curr = curr.parentTrackId ? trackMap.get(curr.parentTrackId) : undefined;
  }
  return 'inherit';
}

/**
 * Determines whether an audio clip (or video audio stream) should be audible under
 * the current playback direction (`normal` / `fast_forward` / `reverse`).
 *
 * Precedence (highest -> lowest):
 * 1. AudioClip override (`clip.playOnFastForward` / `clip.playOnReverse`: `'on' | 'off' | 'inherit'`)
 * 2. Track override (`track.audioPolicy.fastForwardAudio` / `reverseAudio`: `'on' | 'off' | 'inherit'`)
 * 3. ActionPoint override (`governingAp.audioPolicy.fastForwardAudio` / `reverseAudio`: `boolean | undefined`)
 * 4. System Default (SPEC.md §7.2): Fast-Forward = ON (`true`), Reverse = OFF (`false`), Normal = ON (`true`).
 */
export function resolveAudioPlaybackPolicy(params: {
  project: SlivieProject;
  direction: AudioPlaybackDirection;
  timelineTime: number;
  clip?: Pick<AudioClip, 'trackId' | 'playOnFastForward' | 'playOnReverse'>;
  trackId?: string;
}): boolean {
  const { project, direction, timelineTime, clip, trackId } = params;
  if (direction === 'normal') {
    return true;
  }

  const isFF = direction === 'fast_forward';
  const clipSetting = clip
    ? isFF
      ? clip.playOnFastForward
      : clip.playOnReverse
    : 'inherit';

  if (clipSetting === 'on') return true;
  if (clipSetting === 'off') return false;

  const effectiveTrackId = clip?.trackId ?? trackId;
  const trackSetting = resolveTrackAudioSpeedPolicy(
    effectiveTrackId,
    project.tracks,
    isFF ? 'fastForwardAudio' : 'reverseAudio',
  );
  if (trackSetting === 'on') return true;
  if (trackSetting === 'off') return false;

  const governingAp = resolveGoverningActionPoint(project, timelineTime);
  if (governingAp?.audioPolicy) {
    const apSetting = isFF
      ? governingAp.audioPolicy.fastForwardAudio
      : governingAp.audioPolicy.reverseAudio;
    if (typeof apSetting === 'boolean') {
      return apSetting;
    }
  }

  // SPEC.md §7.2 defaults: Fast-Forward = ON (音声あり), Reverse = OFF (無音)
  return isFF;
}

/**
 * Derives high-level AudioPlaybackDirection & effective signed playbackRate from PresentationPlaybackState.
 */
export function derivePresentationAudioTransport(
  project: SlivieProject,
  state: PresentationPlaybackState,
): {
  shouldPlayAudio: boolean;
  direction: AudioPlaybackDirection;
  playbackRate: number;
} {
  if (state.status === 'paused' || state.status === 'ended') {
    return { shouldPlayAudio: false, direction: 'normal', playbackRate: 0 };
  }
  if (state.status === 'waiting_at_ap') {
    const ap = project.actionPoints.find((a) => a.id === state.waitingApId);
    const hasTimelineLoop = Boolean(
      ap?.loopRegion?.enabled &&
        ap.loopRegion.endTime > ap.loopRegion.startTime + 1e-3,
    );
    return {
      shouldPlayAudio: hasTimelineLoop,
      direction: 'normal',
      playbackRate: hasTimelineLoop ? 1 : 0,
    };
  }
  if (state.status === 'fast_forward') {
    const ffMult = getFastForwardMultiplier(project);
    return {
      shouldPlayAudio: true,
      direction: 'fast_forward',
      playbackRate: ffMult,
    };
  }
  if (state.status === 'reverse') {
    const ffMult = getFastForwardMultiplier(project);
    return {
      shouldPlayAudio: true,
      direction: 'reverse',
      playbackRate: -ffMult,
    };
  }
  return {
    shouldPlayAudio: true,
    direction: 'normal',
    playbackRate: 1,
  };
}
