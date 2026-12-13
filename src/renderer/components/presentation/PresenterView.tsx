import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crosshair,
  Diamond,
  Eye,
  EyeOff,
  FastForward,
  Maximize2,
  Minimize2,
  Moon,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Square,
} from 'lucide-react';
import { WebGL2Compositor } from '@renderer/engine/webgl/Compositor';
import { evaluateProjectAtState } from '@renderer/engine/evaluator/TimelineEvaluator';
import {
  computeNextActionPointTarget,
  derivePresentationAudioTransport,
  getSortedActionPoints,
  toPlaybackEvaluationState,
} from '@renderer/engine/presentation/PresentationStateMachine';
import { formatTimelineTime } from '@shared/math/geometry';
import { useProjectStore } from '@renderer/store/projectStore';
import { usePresentationStore } from '@renderer/store/presentationStore';
import {
  dispatchPresentationCommand,
  endPresentationSession,
} from '@renderer/store/windowSync';
import { TranslationKey, useI18n } from '@renderer/i18n';

function formatElapsedTimer(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

const LASER_COLORS: Array<{ labelKey: TranslationKey; value: string }> = [
  { labelKey: 'presenter.laserRed', value: '#ff2a3c' },
  { labelKey: 'presenter.laserGreen', value: '#22c55e' },
  { labelKey: 'presenter.laserCyan', value: '#38bdf8' },
];

export const PresenterView: React.FC = () => {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const active = usePresentationStore((s) => s.active);
  const playback = usePresentationStore((s) => s.playback);
  const blackout = usePresentationStore((s) => s.blackout);
  const laser = usePresentationStore((s) => s.laser);
  const timer = usePresentationStore((s) => s.timer);
  const windowStatus = usePresentationStore((s) => s.windowStatus);

  const currentStageRef = useRef<HTMLDivElement | null>(null);
  const currentCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const nextCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentCompositorRef = useRef<WebGL2Compositor | null>(null);
  const nextCompositorRef = useRef<WebGL2Compositor | null>(null);
  const seekTrackRef = useRef<HTMLDivElement | null>(null);

  const [asyncCurrentTick, setAsyncCurrentTick] = useState(0);
  const [asyncNextTick, setAsyncNextTick] = useState(0);

  const sortedAps = useMemo(() => getSortedActionPoints(project), [project]);
  const duration = Math.max(0.01, project.settings.duration);

  const evaluatedCurrentScene = useMemo(
    () => evaluateProjectAtState(project, toPlaybackEvaluationState(playback)),
    [project, playback],
  );

  const nextTarget = useMemo(
    () => computeNextActionPointTarget(project, playback),
    [project, playback],
  );

  const evaluatedNextScene = useMemo(
    () =>
      evaluateProjectAtState(project, {
        currentTime: nextTarget.time,
        playbackMode: 'rehearsal',
        status: nextTarget.ap ? 'waiting_at_ap' : 'stopped',
        waitingApId: nextTarget.ap?.id ?? null,
        apWaitElapsed: 0,
        releaseTransition: null,
      }),
    [project, nextTarget.time, nextTarget.ap],
  );

  const audioTransport = useMemo(
    () => derivePresentationAudioTransport(project, playback),
    [project, playback],
  );

  // Initialize BOTH WebGL2 Compositors (Current Live Preview + Next AP Arrival Preview)
  useEffect(() => {
    const curCanvas = currentCanvasRef.current;
    const nxtCanvas = nextCanvasRef.current;
    if (!curCanvas || !nxtCanvas) return;

    const curComp = new WebGL2Compositor(curCanvas, () => {
      setAsyncCurrentTick((n) => n + 1);
    });
    const nxtComp = new WebGL2Compositor(nxtCanvas, () => {
      setAsyncNextTick((n) => n + 1);
    });
    currentCompositorRef.current = curComp;
    nextCompositorRef.current = nxtComp;

    window.__SLIVIE_TEST_HOOKS__ = {
      readCompositorPixels: () => {
        if (!currentCompositorRef.current) return null;
        const res = currentCompositorRef.current.getInternalResolution();
        const p = useProjectStore.getState().project;
        const centerRgba = currentCompositorRef.current.readPixelAtCanvasCoord(
          p.settings.width * 0.5,
          p.settings.height * 0.5,
        );
        return {
          width: res.width,
          height: res.height,
          centerRgba,
          readPixelAtCanvasCoord: (cx: number, cy: number) =>
            currentCompositorRef.current!.readPixelAtCanvasCoord(cx, cy),
          stats: currentCompositorRef.current.getLastDrawStats(),
        };
      },
      readNextApPixels: () => {
        if (!nextCompositorRef.current) return null;
        const res = nextCompositorRef.current.getInternalResolution();
        const p = useProjectStore.getState().project;
        const ps = usePresentationStore.getState();
        const centerRgba = nextCompositorRef.current.readPixelAtCanvasCoord(
          p.settings.width * 0.5,
          p.settings.height * 0.5,
        );
        return {
          width: res.width,
          height: res.height,
          centerRgba,
          readPixelAtCanvasCoord: (cx: number, cy: number) =>
            nextCompositorRef.current!.readPixelAtCanvasCoord(cx, cy),
          target: computeNextActionPointTarget(p, ps.playback),
        };
      },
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
      curComp.dispose();
      nxtComp.dispose();
      currentCompositorRef.current = null;
      nextCompositorRef.current = null;
    };
  }, []);

  // Render Current Projection Preview (always muted so only Audience outputs video audio)
  useEffect(() => {
    if (!currentCompositorRef.current) return;
    const isMoving =
      active &&
      (playback.status === 'playing' ||
        playback.status === 'fast_forward' ||
        playback.status === 'reverse' ||
        playback.status === 'releasing_cycle');

    currentCompositorRef.current.renderFrame({
      project,
      evaluatedScene: evaluatedCurrentScene,
      assetStatuses,
      currentTime: playback.currentTime,
      isPlaying: isMoving,
      playbackSpeed: audioTransport.playbackRate,
      audioDirection: audioTransport.direction,
      muteVideos: true,
      blackout: false,
      previewQuality: 'half',
      effectBypass: false,
      renderHud: true,
    });
  }, [
    project,
    evaluatedCurrentScene,
    assetStatuses,
    active,
    playback,
    audioTransport,
    asyncCurrentTick,
  ]);

  // Render Next AP Arrival State Preview (identical WebGL2 + Evaluator pipeline at nextTarget.time)
  useEffect(() => {
    if (!nextCompositorRef.current) return;
    nextCompositorRef.current.renderFrame({
      project,
      evaluatedScene: evaluatedNextScene,
      assetStatuses,
      currentTime: nextTarget.time,
      isPlaying: false,
      playbackSpeed: 0,
      audioDirection: 'normal',
      muteVideos: true,
      blackout: false,
      previewQuality: 'half',
      effectBypass: false,
      renderHud: true,
    });
  }, [
    project,
    evaluatedNextScene,
    assetStatuses,
    nextTarget.time,
    asyncNextTick,
  ]);

  // Presenter Keyboard Shortcuts (SPEC.md §7.2)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        e.preventDefault();
        void endPresentationSession();
        return;
      }
      if (isInputFocused) return;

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
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Interactive Laser Pointer Tracking on Presenter Current Projection Stage
  const handleCurrentStagePointerMove = (
    e: React.PointerEvent<HTMLDivElement>,
  ): void => {
    if (!laser.enabled) return;
    const rect = currentStageRef.current?.getBoundingClientRect();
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

  const handleCurrentStagePointerLeave = (): void => {
    if (!laser.enabled) return;
    dispatchPresentationCommand({ kind: 'moveLaser', visible: false });
  };

  // Interactive Timeline Seek Bar Drag/Click (SPEC.md §7.1)
  const seekFromClientX = (clientX: number): void => {
    const el = seekTrackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    dispatchPresentationCommand({ kind: 'seek', time: frac * duration });
  };

  const handleSeekBarPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
  ): void => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-ap-marker="true"]')) return;
    e.preventDefault();
    seekFromClientX(e.clientX);

    const onMove = (ev: PointerEvent): void => {
      seekFromClientX(ev.clientX);
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const aspectRatioCss = `${project.settings.width} / ${project.settings.height}`;
  const playheadPercent = Math.max(
    0,
    Math.min(100, (playback.currentTime / duration) * 100),
  );

  const statusMeta = (() => {
    if (blackout) {
      return { text: t('presenter.status.blackout'), tone: 'danger' as const };
    }
    switch (playback.status) {
      case 'playing':
        return { text: t('presenter.status.playing'), tone: 'live' as const };
      case 'fast_forward':
        return {
          text: t('presenter.status.ff', {
            speed: playback.speedMultiplier.toFixed(1).replace(/\.0$/, ''),
          }),
          tone: 'warn' as const,
        };
      case 'reverse':
        return {
          text: t('presenter.status.rev', {
            speed: playback.speedMultiplier.toFixed(1).replace(/\.0$/, ''),
          }),
          tone: 'warn' as const,
        };
      case 'waiting_at_ap': {
        const apName =
          project.actionPoints.find((a) => a.id === playback.waitingApId)
            ?.name ?? 'AP';
        return {
          text: t('presenter.status.waiting', { name: apName }),
          tone: 'accent' as const,
        };
      }
      case 'releasing_cycle':
        return {
          text: t('presenter.status.releasingCycle'),
          tone: 'accent' as const,
        };
      case 'paused':
        return { text: t('presenter.status.paused'), tone: 'muted' as const };
      case 'ended':
        return { text: t('presenter.status.ended'), tone: 'muted' as const };
    }
  })();

  const nextButtonLabel = (() => {
    switch (playback.status) {
      case 'waiting_at_ap':
        return t('presenter.nextBtn.releaseAp');
      case 'playing':
        return t('presenter.nextBtn.ff', {
          speed: project.settings.fastForwardMultiplier,
        });
      case 'fast_forward':
        return t('presenter.nextBtn.skip');
      case 'reverse':
        return t('presenter.nextBtn.resumeForward');
      case 'paused':
        return t('presenter.nextBtn.resumeNext');
      default:
        return t('presenter.nextBtn.next');
    }
  })();

  const currentTimeStr = formatTimelineTime(
    playback.currentTime,
    project.settings.fps,
    project.settings.timeDisplayFormat,
  );
  const totalTimeStr = formatTimelineTime(
    duration,
    project.settings.fps,
    project.settings.timeDisplayFormat,
  );

  return (
    <div
      className="slv-presenter-root"
      data-testid="presenter-window"
      data-presentation-status={playback.status}
      data-blackout={blackout ? 'true' : 'false'}
      data-laser-enabled={laser.enabled ? 'true' : 'false'}
    >
      {/* Top Bar: Status, Elapsed Timer, Display Controls, End Show */}
      <header className="slv-presenter-header">
        <div className="slv-presenter-header-left">
          <span className="slv-presenter-title">{project.meta.name}</span>
          <span
            className={`slv-pres-badge slv-pres-badge-${statusMeta.tone}`}
            data-testid="presenter-status-badge"
          >
            {statusMeta.text}
          </span>
        </div>

        {/* Elapsed Timer Module (SPEC.md §7.1: Show/Hide, Start/Pause, Reset) */}
        <div
          className="slv-presenter-timer-box"
          data-testid="presenter-timer-module"
        >
          <button
            className={`slv-btn slv-btn-icon ${timer.visible ? 'active' : ''}`}
            onClick={() =>
              dispatchPresentationCommand({ kind: 'toggleTimerVisible' })
            }
            title={
              timer.visible
                ? t('presenter.timer.hide')
                : t('presenter.timer.show')
            }
            data-testid="btn-presenter-timer-visibility"
          >
            {timer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>

          {timer.visible && (
            <>
              <Clock size={13} style={{ color: 'var(--text-secondary)' }} />
              <span
                className="slv-presenter-timer-digits"
                data-testid="presenter-timer-display"
                data-elapsed-seconds={timer.elapsedSeconds.toFixed(2)}
              >
                {formatElapsedTimer(timer.elapsedSeconds)}
              </span>
              <button
                className={`slv-btn slv-btn-icon ${timer.running ? 'active' : ''}`}
                onClick={() =>
                  dispatchPresentationCommand({ kind: 'toggleTimerRunning' })
                }
                title={
                  timer.running
                    ? t('presenter.timer.pause')
                    : t('presenter.timer.resume')
                }
                data-testid="btn-presenter-timer-toggle"
              >
                {timer.running ? <Pause size={12} /> : <Play size={12} />}
              </button>
              <button
                className="slv-btn slv-btn-icon"
                onClick={() =>
                  dispatchPresentationCommand({ kind: 'resetTimer' })
                }
                title={t('presenter.timer.reset')}
                data-testid="btn-presenter-timer-reset"
              >
                <RotateCcw size={12} />
              </button>
            </>
          )}
        </div>

        {/* Display Switcher & End Presentation */}
        <div className="slv-presenter-header-right">
          {windowStatus.displays.length > 0 && (
            <select
              className="slv-select"
              style={{ maxWidth: 190 }}
              value={windowStatus.audienceDisplayId ?? ''}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                if (Number.isFinite(nextId)) {
                  void window.slivieApi?.setPresentationDisplays({
                    audienceDisplayId: nextId,
                  });
                }
              }}
              title={t('presenter.outputSelectTitle')}
              data-testid="select-presenter-audience-display"
            >
              {windowStatus.displays.map((d) => (
                <option key={d.id} value={d.id}>
                  {t('presenter.outputPrefix', { label: d.label })}
                </option>
              ))}
            </select>
          )}
          <button
            className="slv-btn"
            onClick={() => void window.slivieApi?.swapPresentationDisplays()}
            title={t('presenter.swapTitle')}
            data-testid="btn-presenter-swap-displays"
          >
            <ArrowLeftRight size={13} />
            <span>{t('common.swap')}</span>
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
                ? t('presenter.windowedAudience')
                : t('presenter.fullscreenAudience')
            }
            data-testid="btn-presenter-toggle-fullscreen"
          >
            {windowStatus.audienceFullscreen ? (
              <Minimize2 size={13} />
            ) : (
              <Maximize2 size={13} />
            )}
          </button>
          <button
            className="slv-btn slv-btn-danger"
            onClick={() => void endPresentationSession()}
            title={t('toolbar.endShowTitle')}
            data-testid="btn-presenter-end"
          >
            <Square size={12} />
            <span>{t('toolbar.endShow')}</span>
          </button>
        </div>
      </header>

      {/* Main Split Stage: Current Live Projection (Left) + Next AP Preview & AP Jump List (Right) */}
      <main className="slv-presenter-main">
        {/* Left: Current Live Projection Preview */}
        <section
          className="slv-presenter-panel slv-presenter-current-panel"
          data-testid="presenter-current-stage"
        >
          <div className="slv-presenter-panel-head">
            <span>{t('presenter.currentLive')}</span>
            <span style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
              {laser.enabled
                ? t('presenter.laserHint')
                : `${project.settings.width}×${project.settings.height}`}
            </span>
          </div>
          <div className="slv-presenter-canvas-host">
            <div
              ref={currentStageRef}
              className="slv-presenter-canvas-frame"
              style={{
                aspectRatio: aspectRatioCss,
                cursor: laser.enabled ? 'crosshair' : 'default',
              }}
              onPointerMove={handleCurrentStagePointerMove}
              onPointerLeave={handleCurrentStagePointerLeave}
              data-testid="presenter-current-frame"
            >
              <canvas
                ref={currentCanvasRef}
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'block',
                  opacity: blackout ? 0.28 : 1,
                  transition: 'opacity 0.15s',
                }}
                data-testid="presenter-current-canvas"
              />
              {blackout && (
                <div
                  className="slv-presenter-blackout-banner"
                  data-testid="presenter-blackout-banner"
                >
                  <Moon size={16} />
                  <span>{t('presenter.blackoutBanner')}</span>
                </div>
              )}
              {laser.enabled && laser.visible && (
                <div
                  className="slv-laser-dot slv-laser-dot-preview"
                  style={{
                    left: `${laser.x * 100}%`,
                    top: `${laser.y * 100}%`,
                    ['--laser-color' as string]: laser.color,
                  }}
                  data-testid="presenter-laser-dot"
                />
              )}
            </div>
          </div>
        </section>

        {/* Right: Next AP Arrival State Preview + Action Points Jump List */}
        <aside className="slv-presenter-right-col">
          {/* Next Action Arrival Preview (SPEC.md §7.1) */}
          <section
            className="slv-presenter-panel slv-presenter-next-panel"
            data-testid="presenter-next-stage"
          >
            <div className="slv-presenter-panel-head">
              <span data-testid="presenter-next-label">
                {t('presenter.nextApLabel')}{' '}
                <strong>
                  {nextTarget.isEnd
                    ? t('presenter.endOfShow')
                    : `${nextTarget.label} (${nextTarget.apIndex}/${nextTarget.totalAps})`}
                </strong>
              </span>
              <span
                style={{
                  color: 'var(--text-secondary)',
                  fontVariantNumeric: 'tabular-nums',
                  fontSize: 11,
                }}
                data-testid="presenter-next-time"
              >
                {formatTimelineTime(
                  nextTarget.time,
                  project.settings.fps,
                  project.settings.timeDisplayFormat,
                )}
              </span>
            </div>
            <div className="slv-presenter-canvas-host slv-presenter-next-host">
              <div
                className="slv-presenter-canvas-frame"
                style={{ aspectRatio: aspectRatioCss }}
              >
                <canvas
                  ref={nextCanvasRef}
                  style={{ width: '100%', height: '100%', display: 'block' }}
                  data-testid="presenter-next-canvas"
                />
              </div>
            </div>
          </section>

          {/* Action Points Quick-Jump List */}
          <section
            className="slv-presenter-panel slv-presenter-ap-panel"
            data-testid="presenter-ap-list"
          >
            <div className="slv-presenter-panel-head">
              <span>
                {t('presenter.apListTitle', { count: sortedAps.length })}
              </span>
              <span style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                {t('presenter.clickToJump')}
              </span>
            </div>
            <div className="slv-presenter-ap-scroll">
              <button
                className={`slv-presenter-ap-row ${
                  playback.currentTime <= 0.02 && !playback.waitingApId
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  dispatchPresentationCommand({ kind: 'seek', time: 0 })
                }
                data-testid="presenter-ap-item-start"
              >
                <span className="slv-presenter-ap-name">
                  {t('presenter.startItem')}
                </span>
                <span className="slv-presenter-ap-time">00:00.00</span>
              </button>

              {sortedAps.map((ap, idx) => {
                const isCurrent = playback.waitingApId === ap.id;
                const isNext = nextTarget.ap?.id === ap.id;
                return (
                  <button
                    key={ap.id}
                    className={`slv-presenter-ap-row ${isCurrent ? 'active' : ''} ${
                      isNext ? 'next' : ''
                    }`}
                    onClick={() =>
                      dispatchPresentationCommand({
                        kind: 'jumpToAp',
                        apId: ap.id,
                      })
                    }
                    data-testid={`presenter-ap-item-${ap.id}`}
                  >
                    <span className="slv-presenter-ap-name">
                      <Diamond
                        size={11}
                        style={{
                          color: isCurrent
                            ? 'var(--accent)'
                            : isNext
                              ? 'var(--warning)'
                              : 'var(--text-secondary)',
                          flexShrink: 0,
                        }}
                      />
                      <span>
                        {idx + 1}. {ap.name}
                      </span>
                      {ap.loopRegion?.enabled && (
                        <span className="slv-badge slv-badge-glass">
                          {t('presenter.loopBadge')}
                        </span>
                      )}
                      {isNext && (
                        <span
                          className="slv-badge"
                          style={{
                            background: 'rgba(245, 158, 11, 0.2)',
                            color: '#fbbf24',
                          }}
                        >
                          {t('presenter.nextBadge')}
                        </span>
                      )}
                    </span>
                    <span className="slv-presenter-ap-time">
                      {formatTimelineTime(
                        ap.time,
                        project.settings.fps,
                        project.settings.timeDisplayFormat,
                      )}
                    </span>
                  </button>
                );
              })}

              <button
                className={`slv-presenter-ap-row ${
                  playback.status === 'ended' ? 'active' : ''
                }`}
                onClick={() =>
                  dispatchPresentationCommand({ kind: 'seek', time: duration })
                }
                data-testid="presenter-ap-item-end"
              >
                <span className="slv-presenter-ap-name">
                  {t('presenter.endItem')}
                </span>
                <span className="slv-presenter-ap-time">{totalTimeStr}</span>
              </button>
            </div>
          </section>
        </aside>
      </main>

      {/* Bottom Transport Dock: Interactive Timeline Seek Bar + Presentation Controls */}
      <footer className="slv-presenter-footer">
        {/* Interactive Timeline Seek Bar with AP Markers (SPEC.md §7.1) */}
        <div className="slv-presenter-seek-row">
          <span
            className="slv-presenter-time-readout"
            data-testid="presenter-time-readout"
          >
            {currentTimeStr} / {totalTimeStr}
          </span>

          <div
            ref={seekTrackRef}
            className="slv-presenter-seek-track"
            onPointerDown={handleSeekBarPointerDown}
            data-testid="presenter-seek-bar"
          >
            <div className="slv-presenter-seek-rail" />
            <div
              className="slv-presenter-seek-fill"
              style={{ width: `${playheadPercent}%` }}
            />
            {sortedAps.map((ap) => {
              const pct = Math.max(0, Math.min(100, (ap.time / duration) * 100));
              const isCurrent = playback.waitingApId === ap.id;
              return (
                <button
                  key={ap.id}
                  type="button"
                  data-ap-marker="true"
                  className={`slv-presenter-seek-ap ${isCurrent ? 'active' : ''}`}
                  style={{ left: `${pct}%` }}
                  title={t('presenter.apSeekTitle', {
                    name: ap.name,
                    time: ap.time.toFixed(2),
                  })}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    dispatchPresentationCommand({
                      kind: 'jumpToAp',
                      apId: ap.id,
                    });
                  }}
                  data-testid={`presenter-seek-ap-${ap.id}`}
                />
              );
            })}
            <div
              className="slv-presenter-seek-thumb"
              style={{ left: `${playheadPercent}%` }}
              data-testid="presenter-seek-thumb"
            />
          </div>
        </div>

        {/* Transport & Tool Buttons */}
        <div className="slv-presenter-controls-row">
          <div className="slv-presenter-control-group">
            <button
              className="slv-btn"
              onClick={() => dispatchPresentationCommand({ kind: 'prev' })}
              title={t('presenter.prevBtnTitle')}
              data-testid="btn-presenter-prev"
            >
              <ChevronLeft size={15} />
              <span>{t('presenter.prevBtn')}</span>
            </button>

            <button
              className={`slv-btn ${playback.status === 'paused' ? 'active' : ''}`}
              onClick={() =>
                dispatchPresentationCommand({ kind: 'togglePause' })
              }
              title={t('presenter.pauseBtnTitle')}
              data-testid="btn-presenter-pause"
            >
              {playback.status === 'paused' ? (
                <Play size={14} />
              ) : (
                <Pause size={14} />
              )}
              <span>
                {playback.status === 'paused'
                  ? t('presenter.resumeBtn')
                  : t('presenter.pauseBtn')}
              </span>
            </button>

            <button
              className="slv-btn slv-btn-primary"
              onClick={() => dispatchPresentationCommand({ kind: 'next' })}
              title={t('presenter.nextBtnTitle')}
              data-testid="btn-presenter-next"
            >
              {playback.status === 'fast_forward' ? (
                <SkipForward size={14} />
              ) : playback.status === 'playing' ? (
                <FastForward size={14} />
              ) : (
                <ChevronRight size={15} />
              )}
              <span>{nextButtonLabel}</span>
            </button>
          </div>

          <div className="slv-presenter-control-group">
            <button
              className={`slv-btn ${blackout ? 'slv-btn-danger' : ''}`}
              onClick={() =>
                dispatchPresentationCommand({ kind: 'toggleBlackout' })
              }
              title={t('presenter.blackoutBtnTitle')}
              data-testid="btn-presenter-blackout"
            >
              <Moon size={14} />
              <span>{t('presenter.blackoutBtn')}</span>
            </button>

            <button
              className={`slv-btn ${laser.enabled ? 'active' : ''}`}
              onClick={() =>
                dispatchPresentationCommand({ kind: 'toggleLaser' })
              }
              title={t('presenter.laserBtnTitle')}
              data-testid="btn-presenter-laser"
            >
              <Crosshair size={14} />
              <span>{t('presenter.laserBtn')}</span>
            </button>

            {laser.enabled && (
              <div className="slv-laser-swatches">
                {LASER_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    className={`slv-laser-swatch ${
                      laser.color === c.value ? 'active' : ''
                    }`}
                    style={{ background: c.value }}
                    title={t(c.labelKey)}
                    onClick={() =>
                      dispatchPresentationCommand({
                        kind: 'setLaserColor',
                        color: c.value,
                      })
                    }
                    data-testid={`btn-laser-color-${c.value.slice(1)}`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
};
