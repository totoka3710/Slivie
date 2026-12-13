import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Moon,
  Pause,
  Play,
  X,
} from 'lucide-react';
import { WebGL2Compositor } from '@renderer/engine/webgl/Compositor';
import {
  EvaluatedSceneSnapshot,
  evaluateProjectAtState,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import {
  computeNextActionPointTarget,
  derivePresentationAudioTransport,
  toPlaybackEvaluationState,
} from '@renderer/engine/presentation/PresentationStateMachine';
import { useProjectStore } from '@renderer/store/projectStore';
import { usePresentationStore } from '@renderer/store/presentationStore';
import {
  dispatchPresentationCommand,
  endPresentationSession,
} from '@renderer/store/windowSync';
import { useI18n } from '@renderer/i18n';

export const AudienceView: React.FC = () => {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const active = usePresentationStore((s) => s.active);
  const playback = usePresentationStore((s) => s.playback);
  const blackout = usePresentationStore((s) => s.blackout);
  const laser = usePresentationStore((s) => s.laser);
  const windowStatus = usePresentationStore((s) => s.windowStatus);

  const outerRef = useRef<HTMLDivElement | null>(null);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorRef = useRef<WebGL2Compositor | null>(null);
  const latestEvaluatedRef = useRef<EvaluatedSceneSnapshot | null>(null);

  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 720 });
  const [asyncTexTick, setAsyncTexTick] = useState(0);
  const [hudHover, setHudHover] = useState(false);

  const evaluatedScene = useMemo(
    () => evaluateProjectAtState(project, toPlaybackEvaluationState(playback)),
    [project, playback],
  );
  latestEvaluatedRef.current = evaluatedScene;

  const audioTransport = useMemo(
    () => derivePresentationAudioTransport(project, playback),
    [project, playback],
  );

  // Measure full window size for exact aspect-preserving stage fit
  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportSize({
          width: Math.max(64, entry.contentRect.width),
          height: Math.max(64, entry.contentRect.height),
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fittedStage = useMemo(() => {
    const aspect =
      Math.max(1, project.settings.width) /
      Math.max(1, project.settings.height);
    const vw = viewportSize.width;
    const vh = viewportSize.height;
    let w = vw;
    let h = w / aspect;
    if (h > vh) {
      h = vh;
      w = h * aspect;
    }
    return {
      width: Math.max(64, Math.floor(w)),
      height: Math.max(64, Math.floor(h)),
    };
  }, [project.settings.width, project.settings.height, viewportSize]);

  // Initialize WebGL2 Compositor
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const comp = new WebGL2Compositor(canvas, () => {
      setAsyncTexTick((n) => n + 1);
    });
    compositorRef.current = comp;

    window.__SLIVIE_TEST_HOOKS__ = {
      readCompositorPixels: () => {
        if (!compositorRef.current) return null;
        const res = compositorRef.current.getInternalResolution();
        const p = useProjectStore.getState().project;
        const centerRgba = compositorRef.current.readPixelAtCanvasCoord(
          p.settings.width * 0.5,
          p.settings.height * 0.5,
        );
        return {
          width: res.width,
          height: res.height,
          centerRgba,
          readPixelAtCanvasCoord: (cx: number, cy: number) =>
            compositorRef.current!.readPixelAtCanvasCoord(cx, cy),
          stats: compositorRef.current.getLastDrawStats(),
        };
      },
      getEvaluatedScene: () => {
        const snap = latestEvaluatedRef.current;
        if (!snap) return null;
        return {
          timelineTime: snap.timelineTime,
          activeObjectIds: Array.from(snap.activeObjectIds),
          activeCameraId: snap.activeCameraId,
          cameraEvaluation: snap.cameraEvaluation,
          effectiveSpaceByObjId: snap.effectiveSpaceByObjId,
          scriptErrors: snap.scriptErrors,
          objects: snap.objects,
        };
      },
      getMediaDiagnostics: () =>
        compositorRef.current ? compositorRef.current.getMediaDiagnostics() : null,
      getPresentationDiagnostics: () => {
        const ps = usePresentationStore.getState();
        const proj = useProjectStore.getState().project;
        return {
          active: ps.active,
          playback: ps.playback,
          blackout: ps.blackout,
          laser: ps.laser,
          timer: ps.timer,
          nextTarget: computeNextActionPointTarget(proj, ps.playback),
          windowStatus: ps.windowStatus,
        };
      },
    };

    return () => {
      comp.dispose();
      compositorRef.current = null;
    };
  }, []);

  // Render live WebGL2 frame at Full production fidelity
  useEffect(() => {
    if (!compositorRef.current) return;
    const videoIsPlaying =
      active &&
      !blackout &&
      (playback.status === 'playing' ||
        playback.status === 'fast_forward' ||
        playback.status === 'reverse' ||
        playback.status === 'releasing_cycle' ||
        (playback.status === 'waiting_at_ap' && audioTransport.shouldPlayAudio));

    compositorRef.current.renderFrame({
      project,
      evaluatedScene,
      assetStatuses,
      currentTime: playback.currentTime,
      isPlaying: videoIsPlaying,
      playbackSpeed: audioTransport.playbackRate,
      audioDirection: audioTransport.direction,
      muteVideos: false,
      blackout,
      previewQuality: 'full',
      effectBypass: false,
      renderHud: true,
    });
  }, [
    project,
    evaluatedScene,
    assetStatuses,
    active,
    playback,
    audioTransport,
    blackout,
    asyncTexTick,
  ]);

  // Keyboard interaction handler (SPEC.md §7.2)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        void endPresentationSession();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        dispatchPresentationCommand({ kind: 'togglePause' });
        return;
      }
      if (
        e.key === 'ArrowRight' ||
        e.key === 'Enter' ||
        e.key === 'PageDown'
      ) {
        e.preventDefault();
        dispatchPresentationCommand({ kind: 'next' });
        return;
      }
      if (
        e.key === 'ArrowLeft' ||
        e.key === 'Backspace' ||
        e.key === 'PageUp'
      ) {
        e.preventDefault();
        dispatchPresentationCommand({ kind: 'prev' });
        return;
      }
      const lower = e.key.toLowerCase();
      if (lower === 'b') {
        e.preventDefault();
        dispatchPresentationCommand({ kind: 'toggleBlackout' });
        return;
      }
      if (lower === 'l') {
        e.preventDefault();
        dispatchPresentationCommand({ kind: 'toggleLaser' });
        return;
      }
      if (lower === 'p') {
        e.preventDefault();
        void window.slivieApi?.togglePresenterWindow();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!laser.enabled) return;
    const rect = stageBoxRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    dispatchPresentationCommand({
      kind: 'moveLaser',
      visible: true,
      x: nx,
      y: ny,
    });
  };

  const handleStagePointerLeave = (): void => {
    if (!laser.enabled) return;
    dispatchPresentationCommand({ kind: 'moveLaser', visible: false });
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-audience-control="true"]')) {
      return;
    }
    dispatchPresentationCommand({ kind: 'next' });
  };

  const statusLabel = (() => {
    if (blackout) return t('audience.status.blackout');
    switch (playback.status) {
      case 'playing':
        return t('audience.status.playing');
      case 'fast_forward':
        return t('audience.status.ff', {
          speed: playback.speedMultiplier.toFixed(1).replace(/\.0$/, ''),
        });
      case 'reverse':
        return t('audience.status.rev', {
          speed: playback.speedMultiplier.toFixed(1).replace(/\.0$/, ''),
        });
      case 'waiting_at_ap': {
        const apName =
          project.actionPoints.find((a) => a.id === playback.waitingApId)?.name ??
          'AP';
        return t('audience.status.waiting', { name: apName });
      }
      case 'releasing_cycle':
        return t('audience.status.releasingCycle');
      case 'paused':
        return t('audience.status.paused');
      case 'ended':
        return t('audience.status.ended');
    }
  })();

  return (
    <div
      ref={outerRef}
      className="slv-audience-root"
      style={{
        cursor: laser.enabled && !blackout && !hudHover ? 'none' : 'default',
      }}
      onClick={handleStageClick}
      data-testid="audience-window"
      data-presentation-status={playback.status}
      data-blackout={blackout ? 'true' : 'false'}
      data-laser-enabled={laser.enabled ? 'true' : 'false'}
    >
      <div
        ref={stageBoxRef}
        className="slv-audience-stage"
        style={{
          width: fittedStage.width,
          height: fittedStage.height,
        }}
        onPointerMove={handleStagePointerMove}
        onPointerLeave={handleStagePointerLeave}
        data-testid="audience-stage"
      >
        <canvas
          ref={canvasRef}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
          }}
          data-testid="audience-webgl-canvas"
        />

        {/* Synchronized Glowing Laser Pointer Dot (SPEC.md §7.2) */}
        {laser.enabled && laser.visible && !blackout && (
          <div
            className="slv-laser-dot"
            style={{
              left: `${laser.x * 100}%`,
              top: `${laser.y * 100}%`,
              ['--laser-color' as string]: laser.color,
            }}
            data-testid="audience-laser-dot"
            data-laser-x={laser.x.toFixed(4)}
            data-laser-y={laser.y.toFixed(4)}
          />
        )}
      </div>

      {/* Fullscreen Pure-Black Blackout Overlay (SPEC.md §7.2) */}
      {blackout && (
        <div
          className="slv-audience-blackout"
          data-testid="audience-blackout-overlay"
        />
      )}

      {/* Subtle Hover-Revealed Bottom HUD Pill (enables single-monitor Presenter View toggle & quick controls) */}
      <div
        className="slv-audience-hud-zone"
        data-audience-control="true"
        onMouseEnter={() => setHudHover(true)}
        onMouseLeave={() => setHudHover(false)}
      >
        <div
          className={`slv-audience-hud-pill ${hudHover ? 'visible' : ''}`}
          data-testid="audience-hud-bar"
        >
          <button
            className="slv-btn slv-btn-icon"
            onClick={() => dispatchPresentationCommand({ kind: 'prev' })}
            title={t('audience.prevTitle')}
            data-testid="btn-audience-prev"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            className="slv-btn slv-btn-icon"
            onClick={() => dispatchPresentationCommand({ kind: 'togglePause' })}
            title={t('audience.pauseTitle')}
            data-testid="btn-audience-pause"
          >
            {playback.status === 'paused' ? (
              <Play size={14} />
            ) : (
              <Pause size={14} />
            )}
          </button>
          <button
            className="slv-btn slv-btn-icon"
            onClick={() => dispatchPresentationCommand({ kind: 'next' })}
            title={t('audience.nextTitle')}
            data-testid="btn-audience-next"
          >
            <ChevronRight size={14} />
          </button>
          <span className="slv-audience-status-chip" data-testid="audience-status-chip">
            {statusLabel}
          </span>
          <button
            className={`slv-btn slv-btn-icon ${blackout ? 'active' : ''}`}
            onClick={() =>
              dispatchPresentationCommand({ kind: 'toggleBlackout' })
            }
            title={t('audience.blackoutTitle')}
            data-testid="btn-audience-blackout"
          >
            <Moon size={13} />
          </button>
          <button
            className={`slv-btn slv-btn-icon ${laser.enabled ? 'active' : ''}`}
            onClick={() => dispatchPresentationCommand({ kind: 'toggleLaser' })}
            title={t('audience.laserTitle')}
            data-testid="btn-audience-laser"
          >
            <Crosshair size={13} />
          </button>
          <button
            className={`slv-btn ${windowStatus.presenterOpen ? 'active' : ''}`}
            onClick={() => void window.slivieApi?.togglePresenterWindow()}
            title={t('audience.presenterTitle')}
            data-testid="btn-audience-toggle-presenter"
          >
            <MonitorPlay size={13} />
            <span>{t('audience.presenterBtn')}</span>
          </button>
          <button
            className="slv-btn slv-btn-icon"
            onClick={() =>
              void window.slivieApi?.setAudienceFullscreen(
                !windowStatus.audienceFullscreen,
              )
            }
            title={
              windowStatus.audienceFullscreen
                ? t('audience.exitFullscreen')
                : t('audience.enterFullscreen')
            }
            data-testid="btn-audience-fullscreen"
          >
            {windowStatus.audienceFullscreen ? (
              <Minimize2 size={13} />
            ) : (
              <Maximize2 size={13} />
            )}
          </button>
          <button
            className="slv-btn slv-btn-danger slv-btn-icon"
            onClick={() => void endPresentationSession()}
            title={t('audience.exitTitle')}
            data-testid="btn-audience-exit"
          >
            <X size={13} />
          </button>
        </div>
      </div>
    </div>
  );
};
