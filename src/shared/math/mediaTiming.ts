/**
 * Pure deterministic timing helpers for VideoObject playback synchronization
 * against the Slivie master timeline (SPEC.md §6.2).
 */

export interface VideoSampleTimeParams {
  timelineTime: number;
  clipStartTime: number;
  trimIn: number;
  trimOut: number;
  loop: boolean;
  playbackRate: number;
  mediaDuration: number;
}

export interface VideoSampleTimeResult {
  /** Target video source timestamp in seconds */
  sourceTime: number;
  /** Effective segment start in source video seconds */
  effectiveTrimIn: number;
  /** Effective segment end in source video seconds */
  effectiveTrimOut: number;
  /** Effective segment length in seconds */
  segmentDuration: number;
  /** Whether a non-looping video has reached/passed its effective end */
  ended: boolean;
}

/**
 * Computes the exact source video timestamp corresponding to a timeline playhead position.
 * - `trimIn` offsets the starting timestamp inside the source video (>= 0).
 * - `trimOut` limits the ending timestamp inside the source video; when `trimOut <= trimIn`,
 *   the full source `mediaDuration` is used.
 * - `playbackRate` scales playback speed (e.g. 0.5x slow-mo, 2.0x double speed).
 * - `loop` wraps seamlessly within `[effectiveTrimIn, effectiveTrimOut)`.
 */
export function computeVideoSampleTime(
  params: VideoSampleTimeParams,
): VideoSampleTimeResult {
  const safeDuration =
    Number.isFinite(params.mediaDuration) && params.mediaDuration > 0
      ? params.mediaDuration
      : 0;
  const safeRate = Math.max(0.05, Math.min(16, params.playbackRate || 1));
  const rawTrimIn = Math.max(0, Number.isFinite(params.trimIn) ? params.trimIn : 0);
  const effectiveTrimIn =
    safeDuration > 0 ? Math.min(rawTrimIn, Math.max(0, safeDuration - 0.001)) : rawTrimIn;

  const hasExplicitTrimOut =
    Number.isFinite(params.trimOut) && params.trimOut > effectiveTrimIn + 1e-4;
  const effectiveTrimOut = hasExplicitTrimOut
    ? safeDuration > 0
      ? Math.min(params.trimOut, safeDuration)
      : params.trimOut
    : safeDuration > 0
      ? safeDuration
      : Infinity;

  const segmentDuration = Number.isFinite(effectiveTrimOut)
    ? Math.max(0.001, effectiveTrimOut - effectiveTrimIn)
    : Infinity;

  const localElapsed = Math.max(0, params.timelineTime - params.clipStartTime);
  const scaledElapsed = localElapsed * safeRate;

  let sourceTime = effectiveTrimIn;
  let ended = false;

  if (params.loop && Number.isFinite(segmentDuration)) {
    const wrapped =
      ((scaledElapsed % segmentDuration) + segmentDuration) % segmentDuration;
    sourceTime = effectiveTrimIn + wrapped;
    ended = false;
  } else if (Number.isFinite(segmentDuration)) {
    if (scaledElapsed >= segmentDuration - 1e-4) {
      sourceTime = Math.max(effectiveTrimIn, effectiveTrimOut - 0.001);
      ended = true;
    } else {
      sourceTime = effectiveTrimIn + scaledElapsed;
      ended = false;
    }
  } else {
    sourceTime = effectiveTrimIn + scaledElapsed;
    ended = false;
  }

  if (safeDuration > 0) {
    sourceTime = Math.max(0, Math.min(Math.max(0, safeDuration - 0.001), sourceTime));
  } else {
    sourceTime = Math.max(0, sourceTime);
  }

  return {
    sourceTime,
    effectiveTrimIn,
    effectiveTrimOut,
    segmentDuration,
    ended,
  };
}
