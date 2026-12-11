import { useEffect } from 'react';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { stepPlaybackState } from './evaluator/TimelineEvaluator';
import { sharedWebAudioEngine } from './audio/WebAudioEngine';

/**
 * Drives the wall-clock 60fps timeline state machine (Continuous & Rehearsal AP wait/loop modes)
 * and synchronizes the Web Audio Engine from the main workspace window.
 */
export function useMasterPlaybackLoop(isMainWindow: boolean): void {
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);
  const isPlaying = useUIStore((s) => s.isPlaying);
  const currentTime = useUIStore((s) => s.currentTime);
  const playbackMode = useUIStore((s) => s.playbackMode);
  const playbackStatus = useUIStore((s) => s.playbackStatus);
  const waitingApId = useUIStore((s) => s.waitingApId);

  // Pre-decode any online audio assets for waveform rendering and instant playback
  useEffect(() => {
    sharedWebAudioEngine.ensureProjectAudioAssetsLoaded(project, assetStatuses);
  }, [project, assetStatuses]);

  // Synchronize Web Audio voices whenever playback state or track mute/solo/gain changes
  useEffect(() => {
    if (!isMainWindow) return;

    let shouldPlayAudio = isPlaying;
    if (
      isPlaying &&
      playbackMode === 'rehearsal' &&
      playbackStatus === 'waiting_at_ap'
    ) {
      const ap = project.actionPoints.find((a) => a.id === waitingApId);
      const hasTimelineLoop = Boolean(
        ap?.loopRegion?.enabled &&
          ap.loopRegion.endTime > ap.loopRegion.startTime + 1e-3,
      );
      if (!hasTimelineLoop) {
        shouldPlayAudio = false;
      }
    }

    sharedWebAudioEngine.syncPlayback({
      project,
      assetStatuses,
      timelineTime: currentTime,
      shouldPlayAudio,
    });
  }, [
    isMainWindow,
    project,
    assetStatuses,
    currentTime,
    isPlaying,
    playbackMode,
    playbackStatus,
    waitingApId,
  ]);

  // Stop all audio voices cleanly on unmount
  useEffect(() => {
    if (!isMainWindow) return () => undefined;
    return () => {
      sharedWebAudioEngine.stopAllVoices();
    };
  }, [isMainWindow]);

  // Wall-clock RAF loop
  useEffect(() => {
    if (!isMainWindow || !isPlaying) return () => undefined;

    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number): void => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      const uState = useUIStore.getState();
      const pState = useProjectStore.getState();
      const prevEval = uState.getPlaybackEvaluationState();
      const nextEval = stepPlaybackState(pState.project, prevEval, dt);

      uState.applyPlaybackEvaluationState(nextEval);

      if (
        prevEval.status !== 'waiting_at_ap' &&
        nextEval.status === 'waiting_at_ap' &&
        nextEval.waitingApId
      ) {
        const ap = pState.project.actionPoints.find(
          (a) => a.id === nextEval.waitingApId,
        );
        if (ap) {
          const loopLabel = ap.loopRegion?.enabled
            ? `Looping [${ap.loopRegion.startTime.toFixed(2)}s..${ap.loopRegion.endTime.toFixed(2)}s]`
            : `Waiting at ${ap.time.toFixed(2)}s`;
          uState.setStatusMessage(
            `Rehearsal: ${ap.name} (${loopLabel}) — Press Enter / → or Release AP`,
          );
        }
      }

      if (nextEval.status !== 'stopped') {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isMainWindow, isPlaying]);
}
