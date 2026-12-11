import React, { useEffect, useRef } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Diamond,
  Eye,
  EyeOff,
  Lock,
  Pause,
  Play,
  Plus,
  SkipBack,
  Trash2,
  Unlock,
} from 'lucide-react';
import { PaneHeader } from '@renderer/components/floating/PaneHeader';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { formatTimelineTime } from '@shared/math/geometry';

export interface TimelinePaneProps {
  isFloatingWindow?: boolean;
}

const TRACK_HEADER_WIDTH = 236;
const RULER_HEIGHT = 26;
const TRACK_ROW_HEIGHT = 34;

export const TimelinePane: React.FC<TimelinePaneProps> = ({
  isFloatingWindow = false,
}) => {
  const project = useProjectStore((s) => s.project);
  const currentTime = useUIStore((s) => s.currentTime);
  const isPlaying = useUIStore((s) => s.isPlaying);
  const playbackMode = useUIStore((s) => s.playbackMode);
  const pxPerSec = useUIStore((s) => s.timelineZoomPxPerSec);
  const scrollX = useUIStore((s) => s.timelineScrollX);
  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const selectedActionPointId = useUIStore((s) => s.selectedActionPointId);

  const laneScrollRef = useRef<HTMLDivElement | null>(null);

  // Wall-clock playback RAF loop (supports Continuous mode & Rehearsal AP pause)
  useEffect(() => {
    if (!isPlaying) return;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number): void => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const uState = useUIStore.getState();
      const pState = useProjectStore.getState();
      const duration = pState.project.settings.duration;
      const prevTime = uState.currentTime;
      let nextTime = prevTime + dt;

      if (uState.playbackMode === 'rehearsal') {
        const crossedAp = pState.project.actionPoints.find(
          (ap) => ap.time > prevTime + 1e-4 && ap.time <= nextTime + 1e-4,
        );
        if (crossedAp) {
          uState.setCurrentTime(crossedAp.time);
          uState.setIsPlaying(false);
          uState.setStatusMessage(`Paused at ${crossedAp.name} (${crossedAp.time.toFixed(2)}s)`);
          return;
        }
      }

      if (nextTime >= duration) {
        nextTime = 0;
        uState.setCurrentTime(duration);
        uState.setIsPlaying(false);
        return;
      }

      uState.setCurrentTime(nextTime);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const totalWidthPx = Math.max(
    600,
    Math.ceil((project.settings.duration + 2) * pxPerSec),
  );

  const handleTimelineWheel = (e: React.WheelEvent<HTMLDivElement>): void => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      useUIStore.getState().setTimelineZoom(pxPerSec * factor);
      return;
    }
    if (e.shiftKey && laneScrollRef.current) {
      e.preventDefault();
      laneScrollRef.current.scrollLeft += e.deltaY || e.deltaX;
      useUIStore.getState().setTimelineScrollX(laneScrollRef.current.scrollLeft);
    }
  };

  const clientXToTime = (clientX: number): number => {
    const el = laneScrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    return Math.max(
      0,
      Math.min(project.settings.duration, x / Math.max(1, pxPerSec)),
    );
  };

  const startScrubPlayhead = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    useUIStore.getState().setIsPlaying(false);
    useUIStore.getState().setCurrentTime(clientXToTime(e.clientX));

    const onMove = (ev: PointerEvent): void => {
      useUIStore.getState().setCurrentTime(clientXToTime(ev.clientX));
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startDragActionPoint = (
    e: React.PointerEvent<HTMLDivElement>,
    apId: string,
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    useUIStore.getState().selectActionPoint(apId);
    const txKey = `ap_drag_${apId}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const t = Math.round(clientXToTime(ev.clientX) * 100) / 100;
      useProjectStore.getState().updateActionPoint(apId, { time: t }, txKey);
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startDragClip = (
    e: React.PointerEvent<HTMLDivElement>,
    clipId: string,
    mode: 'move' | 'trimLeft' | 'trimRight',
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    const clip = project.clips[clipId];
    if (!clip) return;
    const track = project.tracks.find((t) => t.id === clip.trackId);
    if (track?.locked) return;

    useUIStore.getState().selectClips([clipId]);
    if (clip.kind === 'object') {
      useUIStore.getState().selectObjects([clip.objectId]);
    }

    const startX = e.clientX;
    const origStart = clip.startTime;
    const origDur = clip.duration;
    const txKey = `clip_${mode}_${clipId}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const dt = (ev.clientX - startX) / Math.max(1, pxPerSec);
      if (mode === 'move') {
        const nextStart = Math.max(
          0,
          Math.min(project.settings.duration - origDur, origStart + dt),
        );
        useProjectStore
          .getState()
          .updateClipTiming(
            clipId,
            { startTime: Math.round(nextStart * 100) / 100 },
            txKey,
          );
      } else if (mode === 'trimLeft') {
        const clampedStart = Math.max(
          0,
          Math.min(origStart + origDur - 0.1, origStart + dt),
        );
        const nextDur = origDur - (clampedStart - origStart);
        useProjectStore.getState().updateClipTiming(
          clipId,
          {
            startTime: Math.round(clampedStart * 100) / 100,
            duration: Math.round(nextDur * 100) / 100,
          },
          txKey,
        );
      } else {
        const nextDur = Math.max(
          0.1,
          Math.min(project.settings.duration - origStart, origDur + dt),
        );
        useProjectStore
          .getState()
          .updateClipTiming(
            clipId,
            { duration: Math.round(nextDur * 100) / 100 },
            txKey,
          );
      }
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const formattedTime = formatTimelineTime(
    currentTime,
    project.settings.fps,
    project.settings.timeDisplayFormat,
  );

  const toolbarExtras = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      <button
        className="slv-btn slv-btn-icon"
        style={{ height: 23 }}
        onClick={() => {
          useUIStore.getState().setIsPlaying(false);
          useUIStore.getState().setCurrentTime(0);
        }}
        title="Return to Start (00:00)"
        data-testid="btn-timeline-stop"
      >
        <SkipBack size={13} />
      </button>
      <button
        className={`slv-btn ${isPlaying ? 'active' : ''}`}
        style={{ height: 23, padding: '0 8px' }}
        onClick={() => useUIStore.getState().togglePlayPause()}
        title="Play / Pause (Space)"
        data-testid="btn-timeline-play"
      >
        {isPlaying ? <Pause size={13} /> : <Play size={13} />}
        <span>{isPlaying ? 'Pause' : 'Play'}</span>
      </button>

      <button
        className="slv-btn"
        style={{
          height: 23,
          fontVariantNumeric: 'tabular-nums',
          fontWeight: 600,
          background: 'var(--bg-input)',
          border: '1px solid var(--border-subtle)',
        }}
        onClick={() =>
          useProjectStore.getState().updateSettings({
            timeDisplayFormat:
              project.settings.timeDisplayFormat === 'seconds'
                ? 'frames'
                : 'seconds',
          })
        }
        title="Click to toggle Seconds (00:01.50) ⇔ Frames (00:01:30)"
        data-testid="btn-toggle-time-format"
      >
        {formattedTime}
      </button>

      <select
        className="slv-select"
        style={{ height: 23, fontSize: 11 }}
        value={playbackMode}
        onChange={(e) =>
          useUIStore
            .getState()
            .setPlaybackMode(e.target.value as 'continuous' | 'rehearsal')
        }
        title="Preview Playback Mode (SPEC §5.6)"
        data-testid="select-playback-mode"
      >
        <option value="continuous">Continuous Mode</option>
        <option value="rehearsal">Rehearsal (Pause at AP)</option>
      </select>

      <button
        className="slv-btn"
        style={{ height: 23 }}
        onClick={() => useProjectStore.getState().addTrack()}
        title="Add Mixed Track"
        data-testid="btn-add-track"
      >
        <Plus size={12} />
        <span>Track</span>
      </button>

      <button
        className="slv-btn"
        style={{ height: 23 }}
        onClick={() => {
          const apId = useProjectStore.getState().addActionPoint(currentTime);
          useUIStore.getState().selectActionPoint(apId);
        }}
        title="Add Action Point at Playhead"
        data-testid="btn-add-ap"
      >
        <Diamond size={12} />
        <span>+ AP</span>
      </button>
    </div>
  );

  return (
    <section
      className="slv-pane"
      style={{ width: '100%', height: '100%' }}
      onWheel={handleTimelineWheel}
      data-testid="timeline-pane"
    >
      <PaneHeader
        paneId="timeline"
        title="Timeline"
        isFloatingWindow={isFloatingWindow}
        extraActions={toolbarExtras}
        onCollapse={
          isFloatingWindow
            ? undefined
            : () => useUIStore.getState().setTimelineCollapsed(true)
        }
      />

      <div
        style={{
          display: 'flex',
          flex: 1,
          overflow: 'hidden',
        }}
      >
        {/* Left Track Headers Column */}
        <div
          style={{
            width: TRACK_HEADER_WIDTH,
            flexShrink: 0,
            borderRight: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--bg-pane-header)',
          }}
        >
          <div
            style={{
              height: RULER_HEIGHT,
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 8px',
              fontSize: 10.5,
              color: 'var(--text-secondary)',
            }}
          >
            <span>Tracks ({project.tracks.length})</span>
            <span>Zoom: {Math.round(pxPerSec)}px/s</span>
          </div>

          <div style={{ flex: 1, overflowY: 'auto' }}>
            {project.tracks.map((track, idx) => (
              <div
                key={track.id}
                style={{
                  height: TRACK_ROW_HEIGHT,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '0 6px',
                  borderBottom: '1px solid var(--border-subtle)',
                  background: 'var(--bg-pane)',
                }}
                data-testid={`track-header-${track.id}`}
              >
                <input
                  type="color"
                  value={track.colorLabel}
                  onChange={(e) =>
                    useProjectStore
                      .getState()
                      .updateTrack(track.id, { colorLabel: e.target.value })
                  }
                  title="Track Color Label"
                  style={{
                    width: 12,
                    height: 12,
                    padding: 0,
                    border: 'none',
                    borderRadius: '50%',
                    background: 'transparent',
                    cursor: 'pointer',
                  }}
                />
                <input
                  className="slv-input"
                  value={track.name}
                  onChange={(e) =>
                    useProjectStore
                      .getState()
                      .updateTrack(track.id, { name: e.target.value })
                  }
                  style={{
                    height: 22,
                    padding: '0 4px',
                    fontSize: 11,
                    flex: 1,
                    borderColor: 'transparent',
                    background: 'transparent',
                  }}
                />
                <button
                  className="slv-btn slv-btn-icon"
                  style={{ height: 20, minWidth: 20, padding: 0 }}
                  onClick={() =>
                    useProjectStore
                      .getState()
                      .updateTrack(track.id, { visible: !track.visible })
                  }
                  title="Toggle Track Visibility"
                  data-testid={`btn-track-vis-${track.id}`}
                >
                  {track.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                </button>
                <button
                  className="slv-btn slv-btn-icon"
                  style={{ height: 20, minWidth: 20, padding: 0 }}
                  onClick={() =>
                    useProjectStore
                      .getState()
                      .updateTrack(track.id, { locked: !track.locked })
                  }
                  title="Toggle Track Lock"
                  data-testid={`btn-track-lock-${track.id}`}
                >
                  {track.locked ? <Lock size={11} /> : <Unlock size={11} />}
                </button>
                <button
                  className={`slv-btn slv-btn-icon ${track.muted ? 'active' : ''}`}
                  style={{ height: 20, minWidth: 19, padding: 0, fontSize: 10 }}
                  onClick={() =>
                    useProjectStore
                      .getState()
                      .updateTrack(track.id, { muted: !track.muted })
                  }
                  title="Mute Audio (M)"
                >
                  M
                </button>
                <button
                  className={`slv-btn slv-btn-icon ${track.solo ? 'active' : ''}`}
                  style={{ height: 20, minWidth: 19, padding: 0, fontSize: 10 }}
                  onClick={() =>
                    useProjectStore
                      .getState()
                      .updateTrack(track.id, { solo: !track.solo })
                  }
                  title="Solo Audio (S)"
                >
                  S
                </button>
                <button
                  className="slv-btn slv-btn-icon"
                  style={{ height: 20, minWidth: 18, padding: 0 }}
                  disabled={idx === 0}
                  onClick={() =>
                    useProjectStore.getState().reorderTrack(track.id, idx - 1)
                  }
                  title="Move Track Up (Closer to Foreground)"
                >
                  <ArrowUp size={11} />
                </button>
                <button
                  className="slv-btn slv-btn-icon"
                  style={{ height: 20, minWidth: 18, padding: 0 }}
                  disabled={idx === project.tracks.length - 1}
                  onClick={() =>
                    useProjectStore.getState().reorderTrack(track.id, idx + 1)
                  }
                  title="Move Track Down (Towards Background)"
                >
                  <ArrowDown size={11} />
                </button>
                <button
                  className="slv-btn slv-btn-icon"
                  style={{ height: 20, minWidth: 18, padding: 0 }}
                  disabled={project.tracks.length <= 1}
                  onClick={() =>
                    useProjectStore.getState().removeTrack(track.id)
                  }
                  title="Delete Track"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Right Scrollable Time Ruler & Clip Lanes */}
        <div
          ref={laneScrollRef}
          onScroll={(e) =>
            useUIStore.getState().setTimelineScrollX(e.currentTarget.scrollLeft)
          }
          style={{
            flex: 1,
            overflow: 'auto',
            position: 'relative',
            background: 'var(--bg-app)',
          }}
          data-testid="timeline-lanes"
        >
          <div style={{ width: totalWidthPx, position: 'relative', minHeight: '100%' }}>
            {/* Time Ruler & Action Point Diamonds */}
            <div
              onPointerDown={startScrubPlayhead}
              style={{
                height: RULER_HEIGHT,
                background: 'var(--ruler-bg)',
                borderBottom: '1px solid var(--border-subtle)',
                position: 'sticky',
                top: 0,
                zIndex: 10,
                cursor: 'ew-resize',
              }}
              data-testid="timeline-ruler"
            >
              {Array.from({
                length: Math.ceil(project.settings.duration) + 2,
              }).map((_, sec) => (
                <div
                  key={sec}
                  style={{
                    position: 'absolute',
                    left: sec * pxPerSec,
                    top: 4,
                    bottom: 0,
                    borderLeft: '1px solid var(--ruler-tick)',
                    paddingLeft: 4,
                    fontSize: 10,
                    color: 'var(--text-secondary)',
                    pointerEvents: 'none',
                  }}
                >
                  {formatTimelineTime(
                    sec,
                    project.settings.fps,
                    project.settings.timeDisplayFormat,
                  )}
                </div>
              ))}

              {/* Action Points */}
              {project.actionPoints.map((ap) => {
                const isSelected = selectedActionPointId === ap.id;
                return (
                  <div
                    key={ap.id}
                    onPointerDown={(e) => startDragActionPoint(e, ap.id)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      useProjectStore.getState().removeActionPoint(ap.id);
                    }}
                    title={`${ap.name} @ ${ap.time.toFixed(2)}s (Drag to move, Double-click to remove)`}
                    style={{
                      position: 'absolute',
                      left: ap.time * pxPerSec - 7,
                      top: 5,
                      padding: '1px 5px',
                      borderRadius: 4,
                      background: isSelected ? '#f59e0b' : 'rgba(245, 158, 11, 0.25)',
                      border: '1px solid #f59e0b',
                      color: isSelected ? '#0b0e14' : '#fbbf24',
                      fontSize: 9.5,
                      fontWeight: 700,
                      cursor: 'grab',
                    }}
                    data-testid={`ap-marker-${ap.id}`}
                  >
                    ◆ {ap.name}
                  </div>
                );
              })}
            </div>

            {/* Track Clip Rows */}
            {project.tracks.map((track) => {
              const trackClips = Object.values(project.clips).filter(
                (c) => c.trackId === track.id,
              );
              return (
                <div
                  key={track.id}
                  style={{
                    height: TRACK_ROW_HEIGHT,
                    borderBottom: '1px solid var(--border-subtle)',
                    position: 'relative',
                  }}
                  data-testid={`track-lane-${track.id}`}
                >
                  {trackClips.map((clip) => {
                    const obj =
                      clip.kind === 'object'
                        ? project.objects[clip.objectId]
                        : undefined;
                    const isObjSelected =
                      clip.kind === 'object' &&
                      selectedObjectIds.includes(clip.objectId);
                    const label =
                      clip.kind === 'object'
                        ? obj?.name ?? 'Object Clip'
                        : clip.kind === 'animation'
                          ? clip.name
                          : clip.kind.toUpperCase();

                    return (
                      <div
                        key={clip.id}
                        onPointerDown={(e) => startDragClip(e, clip.id, 'move')}
                        style={{
                          position: 'absolute',
                          left: clip.startTime * pxPerSec,
                          width: Math.max(14, clip.duration * pxPerSec),
                          top: 4,
                          height: TRACK_ROW_HEIGHT - 8,
                          borderRadius: 5,
                          background: isObjSelected
                            ? 'var(--accent-strong)'
                            : 'var(--bg-elevated)',
                          border: `1.5px solid ${
                            isObjSelected ? 'var(--accent)' : track.colorLabel
                          }`,
                          display: 'flex',
                          alignItems: 'center',
                          padding: '0 8px',
                          overflow: 'hidden',
                          cursor: track.locked ? 'not-allowed' : 'grab',
                        }}
                        data-testid={`clip-bar-${clip.id}`}
                      >
                        {/* Left Trim Handle */}
                        <div
                          onPointerDown={(e) =>
                            startDragClip(e, clip.id, 'trimLeft')
                          }
                          style={{
                            position: 'absolute',
                            left: 0,
                            top: 0,
                            bottom: 0,
                            width: 6,
                            cursor: 'ew-resize',
                          }}
                        />
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 500,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {label}
                        </span>
                        {/* Right Trim Handle */}
                        <div
                          onPointerDown={(e) =>
                            startDragClip(e, clip.id, 'trimRight')
                          }
                          style={{
                            position: 'absolute',
                            right: 0,
                            top: 0,
                            bottom: 0,
                            width: 6,
                            cursor: 'ew-resize',
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Playhead Indicator Line */}
            <div
              style={{
                position: 'absolute',
                left: currentTime * pxPerSec,
                top: 0,
                bottom: 0,
                width: 2,
                background: '#ef4444',
                pointerEvents: 'none',
                zIndex: 15,
              }}
              data-testid="timeline-playhead"
            />
          </div>
        </div>
      </div>
      {/* Read scrollX so subscription keeps store synced */}
      <div style={{ display: 'none' }} data-scroll={scrollX} />
    </section>
  );
};
