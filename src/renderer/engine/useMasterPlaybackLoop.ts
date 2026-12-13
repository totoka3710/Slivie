import { useEffect } from 'react';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { t } from '@renderer/i18n';
import { usePresentationStore } from '@renderer/store/presentationStore';
import { stepPlaybackState } from './evaluator/TimelineEvaluator';
import { derivePresentationAudioTransport } from './presentation/PresentationStateMachine';
import { sharedWebAudioEngine } from './audio/WebAudioEngine';

/**
 * Drives the wall-clock 60fps timeline state machine for BOTH:
 * 1. Editor Preview (Continuous & Rehearsal AP wait/loop modes)
 * 2. Live Presentation Mode (1x / 4x Fast-Forward / -4x Reverse / AP Wait / Elapsed Timer)
 * and synchronizes the Web Audio Engine (including FF/Reverse audio policies) from the main window.
 */
export function useMasterPlaybackLoop(isMainWindow: boolean): void {
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const isPlaying = useUIStore((s) => s.isPlaying);
  const currentTime = useUIStore((s) => s.currentTime);
  const playbackMode = useUIStore((s) => s.playbackMode);
  const playbackStatus = useUIStore((s) => s.playbackStatus);
  const waitingApId = useUIStore((s) => s.waitingApId);

  const presentationActive = usePresentationStore((s) => s.active);
  const presPlayback = usePresentationStore((s) => s.playback);
  const presTimerRunning = usePresentationStore((s) => s.timer.running);

  // Pre-decode any online audio assets for waveform rendering and instant playback
  useEffect(() => {
    sharedWebAudioEngine.ensureProjectAudioAssetsLoaded(project, assetStatuses);
  }, [project, assetStatuses]);

  // Synchronize Web Audio voices whenever playback state, presentation transport, or track mute/solo/gain changes
  useEffect(() => {
    if (!isMainWindow) return;

    if (presentationActive) {
      const transport = derivePresentationAudioTransport(project, presPlayback);
      sharedWebAudioEngine.syncPlayback({
        project,
        assetStatuses,
        timelineTime: presPlayback.currentTime,
        shouldPlayAudio: transport.shouldPlayAudio,
        playbackRate: transport.playbackRate,
        playbackDirection: transport.direction,
      });
      return;
    }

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
      playbackRate: 1,
      playbackDirection: 'normal',
    });
  }, [
    isMainWindow,
    project,
    assetStatuses,
    presentationActive,
    presPlayback,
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

  // Presentation Mode wall-clock RAF loop (active whenever Presentation is live)
  const presNeedsClock =
    presentationActive &&
    (presTimerRunning ||
      (presPlayback.status !== 'paused' && presPlayback.status !== 'ended'));

  useEffect(() => {
    if (!isMainWindow || !presNeedsClock) return () => undefined;

    let lastTs = performance.now();
    let timerOnlyAccum = 0;
    let rafId = 0;

    const tick = (): void => {
      // Measure true wall-clock elapsed ms via performance.now() (immune to stale BeginMainFrame VSync timestamps under heavy CPU/software rendering)
      const nowMs = performance.now();
      const dt = Math.min(4.0, Math.max(0, (nowMs - lastTs) / 1000));
      lastTs = nowMs;

      const presState = usePresentationStore.getState();
      if (!presState.active) return;

      const playbackActive =
        presState.playback.status !== 'paused' &&
        presState.playback.status !== 'ended';

      if (playbackActive) {
        const stepDt = dt + timerOnlyAccum;
        timerOnlyAccum = 0;
        presState.stepFrame(useProjectStore.getState().project, stepDt);
      } else if (presState.timer.running) {
        timerOnlyAccum += dt;
        if (timerOnlyAccum >= 0.1) {
          const stepDt = timerOnlyAccum;
          timerOnlyAccum = 0;
          presState.stepFrame(useProjectStore.getState().project, stepDt);
        }
      }

      const after = usePresentationStore.getState();
      const stillNeeds =
        after.active &&
        (after.timer.running ||
          (after.playback.status !== 'paused' &&
            after.playback.status !== 'ended'));
      if (stillNeeds) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isMainWindow, presNeedsClock]);

  // Editor Workspace wall-clock RAF loop (paused while Presentation Mode is live)
  useEffect(() => {
    if (!isMainWindow || presentationActive || !isPlaying) {
      return () => undefined;
    }

    let lastTs = performance.now();
    let rafId = 0;

    const tick = (): void => {
      // Measure true wall-clock elapsed ms via performance.now() (immune to stale BeginMainFrame VSync timestamps under heavy CPU/software rendering)
      const nowMs = performance.now();
      const dt = Math.min(4.0, Math.max(0, (nowMs - lastTs) / 1000));
      lastTs = nowMs;

      if (usePresentationStore.getState().active) return;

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
          uState.setStatusMessage(
            ap.loopRegion?.enabled
              ? t('status.rehearsalWaitingLoop', {
                  apName: ap.name,
                  start: ap.loopRegion.startTime.toFixed(2),
                  end: ap.loopRegion.endTime.toFixed(2),
                })
              : t('status.rehearsalWaiting', {
                  apName: ap.name,
                  time: ap.time.toFixed(2),
                }),
          );
        }
      }

      if (nextEval.status !== 'stopped') {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isMainWindow, presentationActive, isPlaying]);
}
