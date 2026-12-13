import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Diamond,
  Eye,
  EyeOff,
  FastForward,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers,
  Lock,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  Sliders,
  Sparkles,
  Trash2,
  Unlock,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import { PaneHeader } from '@renderer/components/floating/PaneHeader';
import { ScrubNumberInput } from '@renderer/components/common/ScrubNumberInput';
import { BezierGraphEditor } from './BezierGraphEditor';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { formatTimelineTime } from '@shared/math/geometry';
import {
  ANIMATABLE_PROPERTIES,
  evaluateProjectAtTime,
  getObjectPropertyByPath,
  getVisibleTrackRows,
  isTrackEffectivelyLocked,
  isTrackEffectivelyVisible,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import {
  collectTimelineSnapCandidates,
  computeTimelineSnap,
  findSnappedActionPoint,
} from '@renderer/engine/evaluator/TimelineSnap';
import { sharedWebAudioEngine } from '@renderer/engine/audio/WebAudioEngine';
import {
  computeAudioClipEnvelopeMultiplier,
  isTrackAudible,
  sliceWaveformPeaksForClip,
} from '@renderer/engine/audio/AudioWaveform';
import {
  AnimationClip,
  AudioClip,
  TimelineClip,
} from '@shared/schema/project';
import {
  translateAnimGroup,
  translateAnimProp,
  translateTransitionType,
  useI18n,
} from '@renderer/i18n';

export interface TimelinePaneProps {
  isFloatingWindow?: boolean;
}

const TRACK_HEADER_WIDTH = 340;
const RULER_HEIGHT = 28;
const TRACK_ROW_HEIGHT = 36;

function renderAudioClipWaveformSvg(params: {
  clip: AudioClip;
  widthPx: number;
  heightPx: number;
  assetDuration: number;
  peaks: number[];
  audible: boolean;
  isOffline: boolean;
  offlineLabel: string;
}): React.ReactNode {
  const {
    clip,
    widthPx,
    heightPx,
    assetDuration,
    peaks,
    audible,
    isOffline,
    offlineLabel,
  } = params;

  if (isOffline) {
    return (
      <span
        style={{
          fontSize: 9.5,
          fontWeight: 700,
          color: 'var(--danger)',
          marginLeft: 6,
        }}
      >
        {offlineLabel}
      </span>
    );
  }

  const bucketCount = Math.max(12, Math.min(180, Math.floor(widthPx / 3)));
  const sliced = sliceWaveformPeaksForClip({
    fullPeaks: peaks,
    assetDuration: assetDuration > 0 ? assetDuration : Math.max(clip.duration + clip.trimIn, 1),
    trimIn: clip.trimIn,
    clipDuration: clip.duration,
    outputBuckets: bucketCount,
  });

  const midY = heightPx * 0.5;
  const barStep = widthPx / bucketCount;

  // Fade envelope polyline points
  const fadeInX =
    clip.duration > 1e-4
      ? Math.min(widthPx, (clip.fadeInDuration / clip.duration) * widthPx)
      : 0;
  const fadeOutX =
    clip.duration > 1e-4
      ? Math.max(
          fadeInX,
          widthPx - (clip.fadeOutDuration / clip.duration) * widthPx,
        )
      : widthPx;
  const topY = Math.max(2, heightPx * (1 - Math.min(1.25, clip.gain) * 0.72));

  return (
    <svg
      width={widthPx}
      height={heightPx}
      viewBox={`0 0 ${widthPx} ${heightPx}`}
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        opacity: audible ? 0.9 : 0.32,
      }}
      data-testid={`audio-waveform-${clip.id}`}
    >
      {sliced.map((amp, idx) => {
        const localTime = ((idx + 0.5) / bucketCount) * clip.duration;
        const env = computeAudioClipEnvelopeMultiplier(clip, localTime);
        const scaledAmp = Math.min(1, amp * Math.min(2, env));
        const halfH = Math.max(1, scaledAmp * (heightPx * 0.44));
        const x = idx * barStep + barStep * 0.15;
        return (
          <rect
            key={idx}
            x={x}
            y={midY - halfH}
            width={Math.max(1.2, barStep * 0.7)}
            height={halfH * 2}
            rx={0.6}
            fill={audible ? '#34d399' : '#64748b'}
          />
        );
      })}
      {(clip.fadeInDuration > 0.01 || clip.fadeOutDuration > 0.01) && (
        <polyline
          fill="none"
          stroke="#fbbf24"
          strokeWidth={1.3}
          points={`0,${heightPx - 2} ${fadeInX.toFixed(1)},${topY.toFixed(1)} ${fadeOutX.toFixed(1)},${topY.toFixed(1)} ${widthPx.toFixed(1)},${heightPx - 2}`}
        />
      )}
    </svg>
  );
}

export const TimelinePane: React.FC<TimelinePaneProps> = ({
  isFloatingWindow = false,
}) => {
  const { locale, t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const currentTime = useUIStore((s) => s.currentTime);
  const isPlaying = useUIStore((s) => s.isPlaying);
  const playbackMode = useUIStore((s) => s.playbackMode);
  const playbackStatus = useUIStore((s) => s.playbackStatus);
  const waitingApId = useUIStore((s) => s.waitingApId);
  const pxPerSec = useUIStore((s) => s.timelineZoomPxPerSec);
  const scrollX = useUIStore((s) => s.timelineScrollX);
  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const selectedActionPointId = useUIStore((s) => s.selectedActionPointId);
  const expandedClipId = useUIStore((s) => s.expandedClipId);
  const selectedChannelProperty = useUIStore((s) => s.selectedChannelProperty);
  const selectedKeyframeId = useUIStore((s) => s.selectedKeyframeId);
  const apSnapAutoKeyframe = useUIStore((s) => s.apSnapAutoKeyframe);

  const headerScrollRef = useRef<HTMLDivElement | null>(null);
  const laneScrollRef = useRef<HTMLDivElement | null>(null);
  const [snapGuideTime, setSnapGuideTime] = useState<number | null>(null);
  const [audioWaveTick, setAudioWaveTick] = useState(0);
  const [channelToAdd, setChannelToAdd] = useState<string>('transform.y');

  // Re-render waveforms whenever WebAudioEngine finishes decoding an audio asset
  useEffect(() => {
    sharedWebAudioEngine.ensureProjectAudioAssetsLoaded(project, assetStatuses);
    return sharedWebAudioEngine.subscribe(() => {
      setAudioWaveTick((n) => n + 1);
    });
  }, [project, assetStatuses]);

  const visibleRows = useMemo(
    () => getVisibleTrackRows(project.tracks),
    [project.tracks],
  );

  const groupTracks = useMemo(
    () => project.tracks.filter((t) => t.isGroup),
    [project.tracks],
  );

  const snappedApAtPlayhead = useMemo(
    () =>
      apSnapAutoKeyframe ? findSnappedActionPoint(project, currentTime) : null,
    [project, currentTime, apSnapAutoKeyframe],
  );

  const expandedAnimClip: AnimationClip | null = useMemo(() => {
    if (!expandedClipId) return null;
    const c = project.clips[expandedClipId];
    return c && c.kind === 'animation' ? c : null;
  }, [expandedClipId, project.clips]);

  const totalWidthPx = Math.max(
    640,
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

  const snapThresholdSec = 8 / Math.max(16, pxPerSec);

  const startScrubPlayhead = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    useUIStore.getState().setIsPlaying(false);

    const applyAtClientX = (clientX: number, altKey: boolean): void => {
      const raw = clientXToTime(clientX);
      const p = useProjectStore.getState().project;
      const candidates = collectTimelineSnapCandidates({
        project: p,
        includePlayhead: false,
      });
      const snapped = computeTimelineSnap({
        rawTime: raw,
        candidates,
        thresholdSeconds: snapThresholdSec,
        disableSnap: altKey,
      });
      setSnapGuideTime(snapped.didSnap ? snapped.snappedTime : null);
      useUIStore.getState().setCurrentTime(snapped.snappedTime);
    };

    applyAtClientX(e.clientX, e.altKey);

    const onMove = (ev: PointerEvent): void => {
      applyAtClientX(ev.clientX, ev.altKey);
    };
    const onUp = (): void => {
      setSnapGuideTime(null);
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
    const ap = project.actionPoints.find((a) => a.id === apId);
    useUIStore.getState().selectActionPoint(apId, ap?.time);
    const txKey = `ap_drag_${apId}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const raw = clientXToTime(ev.clientX);
      const p = useProjectStore.getState().project;
      const candidates = collectTimelineSnapCandidates({
        project: p,
        playheadTime: useUIStore.getState().currentTime,
        excludeApIds: new Set([apId]),
        includePlayhead: false,
      });
      const snapped = computeTimelineSnap({
        rawTime: raw,
        candidates,
        thresholdSeconds: snapThresholdSec,
        disableSnap: ev.altKey,
      });
      setSnapGuideTime(snapped.didSnap ? snapped.snappedTime : null);
      const snappedSec = Math.round(snapped.snappedTime * 100) / 100;
      useProjectStore
        .getState()
        .updateActionPoint(apId, { time: snappedSec }, txKey);
      useUIStore.getState().setCurrentTime(snappedSec);
    };
    const onUp = (): void => {
      setSnapGuideTime(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleSelectClip = (clip: TimelineClip): void => {
    if (clip.kind === 'object') {
      useUIStore.getState().selectClips([clip.id], false);
      useUIStore.getState().selectObjects([clip.objectId]);
    } else {
      useUIStore.getState().selectClips([clip.id], true);
    }
  };

  const startDragClip = (
    e: React.PointerEvent<HTMLDivElement>,
    clipId: string,
    mode: 'move' | 'trimLeft' | 'trimRight',
  ): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const clip = project.clips[clipId];
    if (!clip) return;

    handleSelectClip(clip);

    if (isTrackEffectivelyLocked(clip.trackId, project.tracks)) {
      return;
    }

    const startX = e.clientX;
    const origStart = clip.startTime;
    const origDur = clip.duration;
    const origTrimIn = clip.kind === 'audio' ? clip.trimIn : 0;
    const audioAssetDur =
      clip.kind === 'audio'
        ? (sharedWebAudioEngine.getCachedAudio(clip.assetId)?.duration ??
          project.assets[clip.assetId]?.duration)
        : undefined;

    const txKey = `clip_${mode}_${clipId}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const pState = useProjectStore.getState();
      const uState = useUIStore.getState();
      const dt = (ev.clientX - startX) / Math.max(1, pxPerSec);
      const candidates = collectTimelineSnapCandidates({
        project: pState.project,
        playheadTime: uState.currentTime,
        excludeClipIds: new Set([clipId]),
      });

      if (mode === 'move') {
        const rawStart = Math.max(
          0,
          Math.min(pState.project.settings.duration - origDur, origStart + dt),
        );
        const snapStart = computeTimelineSnap({
          rawTime: rawStart,
          candidates,
          thresholdSeconds: snapThresholdSec,
          disableSnap: ev.altKey,
        });
        const snapEnd = computeTimelineSnap({
          rawTime: rawStart + origDur,
          candidates,
          thresholdSeconds: snapThresholdSec,
          disableSnap: ev.altKey,
        });

        let finalStart = rawStart;
        if (
          snapStart.didSnap &&
          (!snapEnd.didSnap ||
            Math.abs(snapStart.snappedTime - rawStart) <=
              Math.abs(snapEnd.snappedTime - (rawStart + origDur)))
        ) {
          finalStart = snapStart.snappedTime;
          setSnapGuideTime(snapStart.snappedTime);
        } else if (snapEnd.didSnap) {
          finalStart = Math.max(0, snapEnd.snappedTime - origDur);
          setSnapGuideTime(snapEnd.snappedTime);
        } else {
          setSnapGuideTime(null);
        }

        // Cross-track vertical drop check across visible non-group unlocked rows
        let nextTrackId: string | undefined;
        const laneEl = laneScrollRef.current;
        if (laneEl) {
          const rect = laneEl.getBoundingClientRect();
          const localY = ev.clientY - rect.top + laneEl.scrollTop - RULER_HEIGHT;
          const rowIdx = Math.floor(localY / TRACK_ROW_HEIGHT);
          const currentRows = getVisibleTrackRows(pState.project.tracks);
          const candidateRow = currentRows[rowIdx];
          if (
            candidateRow &&
            !candidateRow.track.isGroup &&
            !isTrackEffectivelyLocked(
              candidateRow.track.id,
              pState.project.tracks,
            )
          ) {
            nextTrackId = candidateRow.track.id;
          }
        }

        pState.updateClipTiming(
          clipId,
          {
            startTime: Math.round(finalStart * 100) / 100,
            ...(nextTrackId ? { trackId: nextTrackId } : {}),
          },
          txKey,
        );
      } else if (mode === 'trimLeft') {
        const minStartByAudio =
          clip.kind === 'audio' ? Math.max(0, origStart - origTrimIn) : 0;
        const rawStart = Math.max(
          minStartByAudio,
          Math.min(origStart + origDur - 0.1, origStart + dt),
        );
        const snapLeft = computeTimelineSnap({
          rawTime: rawStart,
          candidates,
          thresholdSeconds: snapThresholdSec,
          disableSnap: ev.altKey,
        });
        const clampedStart = Math.max(
          minStartByAudio,
          Math.min(
            origStart + origDur - 0.1,
            snapLeft.didSnap ? snapLeft.snappedTime : rawStart,
          ),
        );
        setSnapGuideTime(snapLeft.didSnap ? clampedStart : null);
        const deltaStart = clampedStart - origStart;
        const nextDur = origDur - deltaStart;

        pState.updateClipTiming(
          clipId,
          {
            startTime: Math.round(clampedStart * 100) / 100,
            duration: Math.round(nextDur * 100) / 100,
            ...(clip.kind === 'audio'
              ? {
                  trimIn:
                    Math.round(Math.max(0, origTrimIn + deltaStart) * 1000) /
                    1000,
                }
              : {}),
          },
          txKey,
        );
      } else {
        const maxDurByAudio =
          clip.kind === 'audio' && audioAssetDur && audioAssetDur > 0
            ? Math.max(0.1, audioAssetDur - origTrimIn)
            : Infinity;
        const maxDur = Math.min(
          pState.project.settings.duration - origStart,
          maxDurByAudio,
        );
        const rawEnd = origStart + Math.max(0.1, Math.min(maxDur, origDur + dt));
        const snapRight = computeTimelineSnap({
          rawTime: rawEnd,
          candidates,
          thresholdSeconds: snapThresholdSec,
          disableSnap: ev.altKey,
        });
        const finalEnd = Math.max(
          origStart + 0.1,
          Math.min(
            origStart + maxDur,
            snapRight.didSnap ? snapRight.snappedTime : rawEnd,
          ),
        );
        setSnapGuideTime(snapRight.didSnap ? finalEnd : null);
        const nextDur = finalEnd - origStart;

        pState.updateClipTiming(
          clipId,
          { duration: Math.round(nextDur * 100) / 100 },
          txKey,
        );
      }
    };

    const onUp = (): void => {
      setSnapGuideTime(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleQuickAddAnimation = (interpolationMode: 'to' | 'by'): void => {
    const pState = useProjectStore.getState();
    const targets =
      selectedObjectIds.length > 0
        ? selectedObjectIds
        : Object.keys(pState.project.objects).slice(0, 1);
    const clipId = pState.addAnimationClip({
      targetObjectIds: targets,
      startTime: currentTime,
      duration: 1.2,
      interpolationMode,
      staggerSeconds: targets.length > 1 ? 0.15 : 0,
    });
    useUIStore.getState().selectClips([clipId], true);
    useUIStore.getState().setExpandedClipId(clipId);
  };

  const handleQuickAddAudioClip = async (): Promise<void> => {
    const pState = useProjectStore.getState();
    const existingAudioAsset = Object.values(pState.project.assets).find(
      (a) => a.kind === 'audio',
    );
    if (existingAudioAsset) {
      const clipId = pState.addAudioClipFromAsset(existingAudioAsset.id, {
        startTime: currentTime,
      });
      if (clipId) {
        useUIStore.getState().selectClips([clipId], true);
      }
      return;
    }
    if (!window.slivieApi) return;
    const res = await window.slivieApi.importMediaDialog({
      currentProjectPath: pState.currentFilePath,
    });
    if (res.canceled || !res.assets) return;
    pState.registerImportedAssets(res.assets, true);
    const newAudioClip = Object.values(useProjectStore.getState().project.clips).find(
      (c) => c.kind === 'audio',
    );
    if (newAudioClip) {
      useUIStore.getState().selectClips([newAudioClip.id], true);
    }
  };

  const startDragKeyframeDiamond = (
    e: React.PointerEvent<HTMLButtonElement>,
    clip: AnimationClip,
    property: string,
    keyframeId: string,
    trackBarEl: HTMLDivElement | null,
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    useUIStore.getState().setSelectedKeyframe(property, keyframeId);
    if (!trackBarEl) return;

    const txKey = `kf_offset_${keyframeId}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const rect = trackBarEl.getBoundingClientRect();
      const rawOffset = (ev.clientX - rect.left) / Math.max(1, rect.width);
      const clamped = Math.max(
        0,
        Math.min(1, Math.round(rawOffset * 1000) / 1000),
      );
      useProjectStore
        .getState()
        .updateAnimationKeyframe(
          clip.id,
          property,
          keyframeId,
          { offset: clamped },
          txKey,
        );
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Resolve active channel & keyframe in the expanded keyframe drawer
  const activeDrawerChannel = useMemo(() => {
    if (!expandedAnimClip || expandedAnimClip.channels.length === 0) return null;
    return (
      expandedAnimClip.channels.find(
        (c) => c.property === selectedChannelProperty,
      ) ?? expandedAnimClip.channels[0]
    );
  }, [expandedAnimClip, selectedChannelProperty]);

  const activeDrawerKeyframe = useMemo(() => {
    if (!activeDrawerChannel || activeDrawerChannel.keyframes.length === 0) {
      return null;
    }
    return (
      activeDrawerChannel.keyframes.find((k) => k.id === selectedKeyframeId) ??
      activeDrawerChannel.keyframes[activeDrawerChannel.keyframes.length - 1]
    );
  }, [activeDrawerChannel, selectedKeyframeId]);

  const formattedTime = formatTimelineTime(
    currentTime,
    project.settings.fps,
    project.settings.timeDisplayFormat,
  );

  const toolbarExtras = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
      <button
        className="slv-btn slv-btn-icon"
        style={{ height: 23 }}
        onClick={() => {
          useUIStore.getState().setIsPlaying(false);
          useUIStore.getState().setCurrentTime(0);
        }}
        title={t('timeline.stopTitle')}
        data-testid="btn-timeline-stop"
      >
        <SkipBack size={13} />
      </button>
      <button
        className={`slv-btn ${isPlaying ? 'active' : ''}`}
        style={{ height: 23, padding: '0 7px' }}
        onClick={() =>
          useUIStore.getState().togglePlayPause(project.settings.duration)
        }
        title={t('timeline.playPauseTitle')}
        data-testid="btn-timeline-play"
      >
        {isPlaying ? <Pause size={13} /> : <Play size={13} />}
        <span>{isPlaying ? t('timeline.pause') : t('timeline.play')}</span>
      </button>

      {playbackMode === 'rehearsal' &&
        (playbackStatus === 'waiting_at_ap' ||
          playbackStatus === 'releasing_cycle') && (
          <button
            className="slv-btn slv-btn-primary"
            style={{ height: 23, padding: '0 8px', fontSize: 11, fontWeight: 700 }}
            disabled={playbackStatus === 'releasing_cycle'}
            onClick={() =>
              useUIStore.getState().triggerRehearsalAction(project)
            }
            title={t('timeline.releaseApTitle')}
            data-testid="btn-release-ap"
          >
            <FastForward size={12} />
            <span>
              {playbackStatus === 'releasing_cycle'
                ? t('timeline.completingCycle')
                : t('timeline.releaseAp', {
                    name:
                      project.actionPoints.find((a) => a.id === waitingApId)
                        ?.name ?? 'AP',
                  })}
            </span>
          </button>
        )}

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
        title={t('timeline.timeFormatTitle')}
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
        title={t('timeline.playbackModeTitle')}
        data-testid="select-playback-mode"
      >
        <option value="continuous">{t('timeline.modeContinuous')}</option>
        <option value="rehearsal">{t('timeline.modeRehearsal')}</option>
      </select>

      <button
        className={`slv-btn ${apSnapAutoKeyframe ? 'active' : ''}`}
        style={{
          height: 23,
          padding: '0 6px',
          fontSize: 10.5,
          ...(snappedApAtPlayhead
            ? {
                borderColor: '#f59e0b',
                color: '#fbbf24',
                background: 'rgba(245, 158, 11, 0.18)',
              }
            : {}),
        }}
        onClick={() =>
          useUIStore.getState().setApSnapAutoKeyframe(!apSnapAutoKeyframe)
        }
        title={t('timeline.apSnapTitle')}
        data-testid="btn-toggle-ap-snap"
      >
        <Diamond size={11} />
        <span>{t('timeline.apSnap')}</span>
      </button>

      <button
        className="slv-btn"
        style={{ height: 23, padding: '0 6px' }}
        onClick={() => useProjectStore.getState().addTrack()}
        title={t('timeline.addTrackTitle')}
        data-testid="btn-add-track"
      >
        <Plus size={12} />
        <span>{t('timeline.addTrack')}</span>
      </button>

      <button
        className="slv-btn"
        style={{ height: 23, padding: '0 6px' }}
        onClick={() => useProjectStore.getState().addGroupTrack()}
        title={t('timeline.addFolderTitle')}
        data-testid="btn-add-group-track"
      >
        <FolderPlus size={12} />
        <span>{t('timeline.addFolder')}</span>
      </button>

      <button
        className="slv-btn"
        style={{ height: 23, padding: '0 6px' }}
        onClick={() => handleQuickAddAnimation('to')}
        title={t('timeline.addToTitle')}
        data-testid="btn-add-to-anim"
      >
        <Sparkles size={12} />
        <span>+ To</span>
      </button>

      <button
        className="slv-btn"
        style={{ height: 23, padding: '0 6px' }}
        onClick={() => handleQuickAddAnimation('by')}
        title={t('timeline.addByTitle')}
        data-testid="btn-add-by-anim"
      >
        <Repeat size={12} />
        <span>+ By</span>
      </button>

      <button
        className="slv-btn"
        style={{ height: 23, padding: '0 6px' }}
        onClick={() => {
          const cid = useProjectStore
            .getState()
            .addCameraClip(undefined, { startTime: currentTime });
          useUIStore.getState().selectClips([cid], true);
        }}
        title={t('timeline.addCamTitle')}
        data-testid="btn-add-camera-clip"
      >
        <Video size={12} />
        <span>{t('timeline.addCam')}</span>
      </button>

      <button
        className="slv-btn"
        style={{ height: 23, padding: '0 6px' }}
        onClick={handleQuickAddAudioClip}
        title={t('timeline.addAudioTitle')}
        data-testid="btn-add-audio-clip"
      >
        <Volume2 size={12} />
        <span>{t('timeline.addAudio')}</span>
      </button>

      <button
        className="slv-btn"
        style={{ height: 23, padding: '0 6px' }}
        onClick={() => {
          const apId = useProjectStore.getState().addActionPoint(currentTime);
          useUIStore.getState().selectActionPoint(apId, currentTime);
        }}
        title={t('timeline.addApTitle')}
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
      data-wave-tick={audioWaveTick}
    >
      <PaneHeader
        paneId="timeline"
        title={t('timeline.title')}
        isFloatingWindow={isFloatingWindow}
        extraActions={toolbarExtras}
        onCollapse={
          isFloatingWindow
            ? undefined
            : () => useUIStore.getState().setTimelineCollapsed(true)
        }
      />

      {/* Upper Track Headers + Clip Lanes Area */}
      <div
        style={{
          display: 'flex',
          flex: 1,
          minHeight: 90,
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
            <span>
              {t('timeline.tracksCount', {
                visible: visibleRows.length,
                total: project.tracks.length,
              })}
            </span>
            <span>{t('timeline.zoom', { px: Math.round(pxPerSec) })}</span>
          </div>

          <div
            ref={headerScrollRef}
            onScroll={(e) => {
              if (
                laneScrollRef.current &&
                Math.abs(
                  laneScrollRef.current.scrollTop - e.currentTarget.scrollTop,
                ) > 1
              ) {
                laneScrollRef.current.scrollTop = e.currentTarget.scrollTop;
              }
            }}
            style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}
          >
            {visibleRows.map(({ track, depth, indexInProject }) => {
              const effVisible = isTrackEffectivelyVisible(
                track.id,
                project.tracks,
              );
              const effLocked = isTrackEffectivelyLocked(
                track.id,
                project.tracks,
              );
              return (
                <div
                  key={track.id}
                  style={{
                    height: TRACK_ROW_HEIGHT,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 3,
                    paddingLeft: 6 + depth * 12,
                    paddingRight: 5,
                    borderBottom: '1px solid var(--border-subtle)',
                    background: track.isGroup
                      ? 'var(--bg-pane-header)'
                      : 'var(--bg-pane)',
                    opacity: effVisible ? 1 : 0.6,
                  }}
                  data-testid={`track-header-${track.id}`}
                >
                  {track.isGroup && (
                    <button
                      className="slv-btn slv-btn-icon"
                      style={{ height: 20, minWidth: 18, padding: 0 }}
                      onClick={() =>
                        useProjectStore.getState().toggleTrackCollapse(track.id)
                      }
                      title={
                        track.collapsed
                          ? t('timeline.expandFolderTitle')
                          : t('timeline.collapseFolderTitle')
                      }
                      data-testid={`btn-track-collapse-${track.id}`}
                    >
                      {track.collapsed ? (
                        <ChevronRight size={12} />
                      ) : (
                        <ChevronDown size={12} />
                      )}
                    </button>
                  )}

                  {track.isGroup ? (
                    track.collapsed ? (
                      <Folder size={12} color={track.colorLabel} />
                    ) : (
                      <FolderOpen size={12} color={track.colorLabel} />
                    )
                  ) : (
                    <input
                      type="color"
                      value={track.colorLabel}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .updateTrack(track.id, { colorLabel: e.target.value })
                      }
                      title={t('timeline.trackColorTitle')}
                      style={{
                        width: 11,
                        height: 11,
                        padding: 0,
                        border: 'none',
                        borderRadius: '50%',
                        background: 'transparent',
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                      data-testid={`input-track-color-${track.id}`}
                    />
                  )}

                  <input
                    className="slv-input"
                    value={track.name}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .updateTrack(track.id, { name: e.target.value })
                    }
                    style={{
                      height: 21,
                      padding: '0 4px',
                      fontSize: 11,
                      flex: 1,
                      minWidth: 48,
                      fontWeight: track.isGroup ? 700 : 400,
                      borderColor: 'transparent',
                      background: 'transparent',
                    }}
                    data-testid={`input-track-name-${track.id}`}
                  />

                  {!track.isGroup && groupTracks.length > 0 && (
                    <select
                      className="slv-select"
                      value={track.parentTrackId ?? ''}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .setTrackParentGroup(
                            track.id,
                            e.target.value ? e.target.value : null,
                          )
                      }
                      title={t('timeline.assignGroupTitle')}
                      style={{
                        height: 19,
                        width: 50,
                        fontSize: 9.5,
                        padding: '0 2px',
                      }}
                      data-testid={`select-track-group-${track.id}`}
                    >
                      <option value="">{t('common.root')}</option>
                      {groupTracks.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    className="slv-select"
                    value={track.spaceOverride}
                    onChange={(e) =>
                      useProjectStore.getState().updateTrack(track.id, {
                        spaceOverride: e.target.value as
                          | 'inherit'
                          | 'world'
                          | 'hud',
                      })
                    }
                    title={t('timeline.spaceOverrideTitle')}
                    style={{
                      height: 19,
                      width: 54,
                      fontSize: 9.5,
                      padding: '0 2px',
                      borderColor:
                        track.spaceOverride === 'hud'
                          ? '#22c55e'
                          : 'var(--border-subtle)',
                      color:
                        track.spaceOverride === 'hud'
                          ? '#4ade80'
                          : 'var(--text-secondary)',
                    }}
                    data-testid={`select-track-space-${track.id}`}
                  >
                    <option value="inherit">{t('common.auto')}</option>
                    <option value="world">3D</option>
                    <option value="hud">HUD</option>
                  </select>

                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 20, minWidth: 19, padding: 0 }}
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .updateTrack(track.id, { visible: !track.visible })
                    }
                    title={t('timeline.trackVisTitle')}
                    data-testid={`btn-track-vis-${track.id}`}
                  >
                    {effVisible ? <Eye size={11} /> : <EyeOff size={11} />}
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 20, minWidth: 19, padding: 0 }}
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .updateTrack(track.id, { locked: !track.locked })
                    }
                    title={t('timeline.trackLockTitle')}
                    data-testid={`btn-track-lock-${track.id}`}
                  >
                    {effLocked ? <Lock size={11} /> : <Unlock size={11} />}
                  </button>
                  <button
                    className={`slv-btn slv-btn-icon ${track.muted ? 'active' : ''}`}
                    style={{ height: 20, minWidth: 18, padding: 0, fontSize: 10 }}
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .updateTrack(track.id, { muted: !track.muted })
                    }
                    title={t('timeline.trackMuteTitle')}
                    data-testid={`btn-track-mute-${track.id}`}
                  >
                    M
                  </button>
                  <button
                    className={`slv-btn slv-btn-icon ${track.solo ? 'active' : ''}`}
                    style={{ height: 20, minWidth: 18, padding: 0, fontSize: 10 }}
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .updateTrack(track.id, { solo: !track.solo })
                    }
                    title={t('timeline.trackSoloTitle')}
                    data-testid={`btn-track-solo-${track.id}`}
                  >
                    S
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 20, minWidth: 17, padding: 0 }}
                    disabled={indexInProject === 0}
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .reorderTrack(track.id, indexInProject - 1)
                    }
                    title={t('timeline.trackUpTitle')}
                    data-testid={`btn-track-up-${track.id}`}
                  >
                    <ArrowUp size={10} />
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 20, minWidth: 17, padding: 0 }}
                    disabled={indexInProject === project.tracks.length - 1}
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .reorderTrack(track.id, indexInProject + 1)
                    }
                    title={t('timeline.trackDownTitle')}
                    data-testid={`btn-track-down-${track.id}`}
                  >
                    <ArrowDown size={10} />
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 20, minWidth: 17, padding: 0 }}
                    disabled={project.tracks.length <= 1}
                    onClick={() =>
                      useProjectStore.getState().removeTrack(track.id)
                    }
                    title={t('timeline.trackDeleteTitle')}
                    data-testid={`btn-track-delete-${track.id}`}
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Scrollable Time Ruler & Mixed Clip Lanes */}
        <div
          ref={laneScrollRef}
          onScroll={(e) => {
            useUIStore.getState().setTimelineScrollX(e.currentTarget.scrollLeft);
            if (
              headerScrollRef.current &&
              Math.abs(
                headerScrollRef.current.scrollTop - e.currentTarget.scrollTop,
              ) > 1
            ) {
              headerScrollRef.current.scrollTop = e.currentTarget.scrollTop;
            }
          }}
          style={{
            flex: 1,
            overflow: 'auto',
            position: 'relative',
            background: 'var(--bg-app)',
          }}
          data-testid="timeline-lanes"
        >
          <div
            style={{
              width: totalWidthPx,
              position: 'relative',
              minHeight: '100%',
            }}
          >
            {/* Method ② Loop Region Backdrop Bands across Lanes */}
            {project.actionPoints.map((ap) => {
              const lr = ap.loopRegion;
              if (!lr?.enabled || lr.endTime <= lr.startTime + 1e-3) {
                return null;
              }
              const isWaitingThis = waitingApId === ap.id;
              return (
                <div
                  key={`loop-band-${ap.id}`}
                  style={{
                    position: 'absolute',
                    left: lr.startTime * pxPerSec,
                    width: (lr.endTime - lr.startTime) * pxPerSec,
                    top: 0,
                    bottom: 0,
                    background: isWaitingThis
                      ? 'rgba(16, 185, 129, 0.14)'
                      : 'rgba(245, 158, 11, 0.08)',
                    borderLeft: '1px dashed #f59e0b',
                    borderRight: '1px dashed #f59e0b',
                    pointerEvents: 'none',
                    zIndex: 1,
                  }}
                  data-testid={`ap-loop-region-${ap.id}`}
                />
              );
            })}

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

              {/* Method ② Loop Region Header Brackets on Ruler */}
              {project.actionPoints.map((ap) => {
                const lr = ap.loopRegion;
                if (!lr?.enabled || lr.endTime <= lr.startTime + 1e-3) {
                  return null;
                }
                return (
                  <div
                    key={`loop-hdr-${ap.id}`}
                    style={{
                      position: 'absolute',
                      left: lr.startTime * pxPerSec,
                      width: Math.max(16, (lr.endTime - lr.startTime) * pxPerSec),
                      bottom: 1,
                      height: 11,
                      background: 'rgba(16, 185, 129, 0.25)',
                      border: '1px solid #10b981',
                      borderRadius: 3,
                      fontSize: 8.5,
                      color: '#6ee7b7',
                      display: 'flex',
                      alignItems: 'center',
                      padding: '0 4px',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                      pointerEvents: 'none',
                    }}
                  >
                    ↻ {ap.name} (
                    {lr.releaseMode === 'completeCycle'
                      ? t('timeline.loopCycle')
                      : t('timeline.loopDynamic')}
                    )
                  </div>
                );
              })}

              {/* Action Point Markers */}
              {project.actionPoints.map((ap) => {
                const isSelected = selectedActionPointId === ap.id;
                const isWaiting = waitingApId === ap.id;
                return (
                  <div
                    key={ap.id}
                    onPointerDown={(e) => startDragActionPoint(e, ap.id)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      useProjectStore.getState().removeActionPoint(ap.id);
                      if (selectedActionPointId === ap.id) {
                        useUIStore.getState().selectActionPoint(null);
                      }
                    }}
                    title={t('timeline.apMarkerTitle', {
                      name: ap.name,
                      time: ap.time.toFixed(2),
                    })}
                    style={{
                      position: 'absolute',
                      left: ap.time * pxPerSec - 7,
                      top: 3,
                      padding: '1px 6px',
                      borderRadius: 4,
                      background: isWaiting
                        ? '#10b981'
                        : isSelected
                          ? '#f59e0b'
                          : '#92400e',
                      border: `1px solid ${isWaiting ? '#34d399' : '#f59e0b'}`,
                      color:
                        isWaiting || isSelected ? '#0b0e14' : '#fef3c7',
                      fontSize: 9.5,
                      fontWeight: 700,
                      lineHeight: 1.25,
                      boxShadow: '0 1px 4px rgba(0, 0, 0, 0.35)',
                      cursor: 'grab',
                      zIndex: 12,
                    }}
                    data-testid={`ap-marker-${ap.id}`}
                  >
                    ◆ {ap.name}
                  </div>
                );
              })}
            </div>

            {/* Visible Track Clip Rows */}
            {visibleRows.map(({ track }) => {
              const effLocked = isTrackEffectivelyLocked(
                track.id,
                project.tracks,
              );
              const audible = isTrackAudible(track.id, project.tracks);

              if (track.isGroup) {
                const childIds = new Set(
                  project.tracks
                    .filter((t) => t.parentTrackId === track.id)
                    .map((t) => t.id),
                );
                const childClips = Object.values(project.clips).filter((c) =>
                  childIds.has(c.trackId),
                );
                const minStart =
                  childClips.length > 0
                    ? Math.min(...childClips.map((c) => c.startTime))
                    : 0;
                const maxEnd =
                  childClips.length > 0
                    ? Math.max(
                        ...childClips.map((c) => c.startTime + c.duration),
                      )
                    : 0;

                return (
                  <div
                    key={track.id}
                    style={{
                      height: TRACK_ROW_HEIGHT,
                      borderBottom: '1px solid var(--border-subtle)',
                      position: 'relative',
                      background: 'rgba(245, 158, 11, 0.05)',
                    }}
                    data-testid={`track-lane-${track.id}`}
                  >
                    {childClips.length > 0 && (
                      <div
                        style={{
                          position: 'absolute',
                          left: minStart * pxPerSec,
                          width: Math.max(12, (maxEnd - minStart) * pxPerSec),
                          top: 10,
                          height: TRACK_ROW_HEIGHT - 20,
                          borderRadius: 4,
                          background: 'rgba(245, 158, 11, 0.22)',
                          border: `1px solid ${track.colorLabel}`,
                          display: 'flex',
                          alignItems: 'center',
                          padding: '0 8px',
                          fontSize: 10,
                          color: 'var(--text-secondary)',
                        }}
                      >
                        {t('timeline.folderClipsCount', {
                          name: track.name,
                          count: childClips.length,
                        })}
                      </div>
                    )}
                  </div>
                );
              }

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
                    zIndex: 2,
                  }}
                  data-testid={`track-lane-${track.id}`}
                >
                  {trackClips.map((clip) => {
                    const widthPx = Math.max(18, clip.duration * pxPerSec);
                    const isClipSelected = selectedClipIds.includes(clip.id);
                    const isExpanded = expandedClipId === clip.id;

                    // Mutual Highlight (SPEC.md §5.2): highlight clips linked to selected object(s)
                    const isLinkedToSelectedObj =
                      (clip.kind === 'object' &&
                        selectedObjectIds.includes(clip.objectId)) ||
                      (clip.kind === 'animation' &&
                        clip.targetObjectIds.some((tid) =>
                          selectedObjectIds.includes(tid),
                        ));

                    let bgStyle = 'var(--bg-elevated)';
                    let borderColor = track.colorLabel;
                    let iconNode: React.ReactNode = <Layers size={11} />;
                    let label = 'Clip';

                    if (clip.kind === 'object') {
                      const obj = project.objects[clip.objectId];
                      label = obj?.name ?? t('inspector.objClip.fallbackName');
                      iconNode = <Layers size={11} color="#38bdf8" />;
                      bgStyle = isLinkedToSelectedObj
                        ? 'rgba(2, 132, 199, 0.38)'
                        : 'rgba(56, 189, 248, 0.13)';
                      borderColor = isLinkedToSelectedObj || isClipSelected
                        ? '#38bdf8'
                        : track.colorLabel;
                    } else if (clip.kind === 'animation') {
                      const isTo = clip.interpolationMode === 'to';
                      label = clip.name;
                      iconNode = isTo ? (
                        <Sparkles size={11} color="#c084fc" />
                      ) : (
                        <Repeat size={11} color="#2dd4bf" />
                      );
                      bgStyle = isTo
                        ? isClipSelected || isLinkedToSelectedObj
                          ? 'rgba(147, 51, 234, 0.42)'
                          : 'rgba(168, 85, 247, 0.18)'
                        : isClipSelected || isLinkedToSelectedObj
                          ? 'rgba(13, 148, 136, 0.42)'
                          : 'rgba(20, 184, 166, 0.18)';
                      borderColor = isTo ? '#c084fc' : '#2dd4bf';
                    } else if (clip.kind === 'camera') {
                      const cam = project.cameras[clip.cameraId];
                      label = `${cam?.name ?? t('inspector.cam.badge')} (${translateTransitionType(locale, clip.transitionIn.type)})`;
                      iconNode = <Video size={11} color="#818cf8" />;
                      bgStyle = isClipSelected
                        ? 'rgba(79, 70, 229, 0.44)'
                        : 'rgba(99, 102, 241, 0.18)';
                      borderColor = '#818cf8';
                    } else if (clip.kind === 'audio') {
                      const asset = project.assets[clip.assetId];
                      label = `${asset?.name ?? t('inspector.audio.fallbackName')} (${clip.gain.toFixed(2)}x)`;
                      iconNode = <Volume2 size={11} color="#34d399" />;
                      bgStyle = isClipSelected
                        ? 'rgba(5, 150, 105, 0.36)'
                        : 'rgba(16, 185, 129, 0.14)';
                      borderColor = '#10b981';
                    }

                    const cachedAudio =
                      clip.kind === 'audio'
                        ? sharedWebAudioEngine.getCachedAudio(clip.assetId)
                        : undefined;
                    const audioAssetOffline =
                      clip.kind === 'audio' &&
                      !assetStatuses[clip.assetId]?.online;

                    return (
                      <div
                        key={clip.id}
                        onPointerDown={(e) => startDragClip(e, clip.id, 'move')}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (clip.kind === 'animation') {
                            useUIStore
                              .getState()
                              .setExpandedClipId(isExpanded ? null : clip.id);
                          }
                        }}
                        style={{
                          position: 'absolute',
                          left: clip.startTime * pxPerSec,
                          width: widthPx,
                          top: 4,
                          height: TRACK_ROW_HEIGHT - 8,
                          borderRadius: 5,
                          background: bgStyle,
                          border: `${
                            isClipSelected || isLinkedToSelectedObj ? 2 : 1.5
                          }px solid ${borderColor}`,
                          boxShadow:
                            isClipSelected || isLinkedToSelectedObj
                              ? `0 0 0 1px ${borderColor}`
                              : 'none',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '0 7px',
                          overflow: 'hidden',
                          cursor: effLocked ? 'not-allowed' : 'grab',
                        }}
                        data-testid={`clip-bar-${clip.id}`}
                        data-clip-kind={clip.kind}
                        data-linked={isLinkedToSelectedObj ? 'true' : 'false'}
                      >
                        {/* Audio Waveform SVG Layer */}
                        {clip.kind === 'audio' &&
                          renderAudioClipWaveformSvg({
                            clip,
                            widthPx,
                            heightPx: TRACK_ROW_HEIGHT - 10,
                            assetDuration:
                              cachedAudio?.duration ??
                              project.assets[clip.assetId]?.duration ??
                              clip.duration,
                            peaks: cachedAudio?.peaks ?? [],
                            audible,
                            isOffline: audioAssetOffline,
                            offlineLabel: t('common.mediaOffline'),
                          })}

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
                            width: 7,
                            cursor: effLocked ? 'not-allowed' : 'ew-resize',
                            zIndex: 4,
                          }}
                          data-testid={`clip-trim-left-${clip.id}`}
                        />

                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            flexShrink: 0,
                            zIndex: 2,
                          }}
                        >
                          {iconNode}
                        </span>

                        {clip.kind === 'animation' && (
                          <span
                            style={{
                              fontSize: 9,
                              fontWeight: 800,
                              padding: '0 4px',
                              borderRadius: 3,
                              background:
                                clip.interpolationMode === 'to'
                                  ? '#9333ea'
                                  : '#0d9488',
                              color: '#ffffff',
                              flexShrink: 0,
                              zIndex: 2,
                            }}
                          >
                            {clip.interpolationMode === 'to'
                              ? 'TO'
                              : clip.byWave?.enabled
                                ? 'BY~'
                                : clip.byOperation === 'multiply'
                                  ? 'BY×'
                                  : 'BY+'}
                          </span>
                        )}

                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            zIndex: 2,
                            textShadow:
                              clip.kind === 'audio'
                                ? '0 1px 3px rgba(0,0,0,0.85)'
                                : 'none',
                          }}
                        >
                          {label}
                        </span>

                        {clip.kind === 'animation' && clip.loopUntilNextAP && (
                          <span
                            style={{
                              fontSize: 9,
                              fontWeight: 700,
                              padding: '0 4px',
                              borderRadius: 3,
                              background: 'rgba(245, 158, 11, 0.28)',
                              color: '#fbbf24',
                              flexShrink: 0,
                              zIndex: 2,
                            }}
                            title={t('timeline.loopUntilApTitle')}
                          >
                            ∞AP
                          </span>
                        )}

                        {clip.kind === 'animation' &&
                          clip.targetObjectIds.length > 1 && (
                            <span
                              style={{
                                fontSize: 9,
                                fontWeight: 700,
                                padding: '0 4px',
                                borderRadius: 3,
                                background: 'rgba(56, 189, 248, 0.24)',
                                color: '#7dd3fc',
                                flexShrink: 0,
                                zIndex: 2,
                              }}
                              title={t('timeline.multiTargetTitle', {
                                count: clip.targetObjectIds.length,
                                stagger: clip.staggerSeconds,
                              })}
                            >
                              ×{clip.targetObjectIds.length}
                            </span>
                          )}

                        {/* Inline Keyframe Diamonds Preview on AnimationClip */}
                        {clip.kind === 'animation' &&
                          clip.channels[0]?.keyframes.map((kf) => (
                            <span
                              key={kf.id}
                              style={{
                                position: 'absolute',
                                left: `calc(${(kf.offset * 100).toFixed(1)}% - 4px)`,
                                bottom: 1,
                                fontSize: 8,
                                color: '#facc15',
                                pointerEvents: 'none',
                                zIndex: 2,
                              }}
                            >
                              ◆
                            </span>
                          ))}

                        {/* Expand Keyframe & Bezier Graph Drawer Button */}
                        {clip.kind === 'animation' && (
                          <button
                            className={`slv-btn slv-btn-icon ${isExpanded ? 'active' : ''}`}
                            style={{
                              marginLeft: 'auto',
                              height: 18,
                              minWidth: 18,
                              padding: 0,
                              zIndex: 4,
                            }}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              useUIStore.getState().selectClips([clip.id], true);
                              useUIStore
                                .getState()
                                .setExpandedClipId(isExpanded ? null : clip.id);
                            }}
                            title={t('timeline.expandDrawerTitle')}
                            data-testid={`btn-expand-clip-${clip.id}`}
                          >
                            <Sliders size={10} />
                          </button>
                        )}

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
                            width: 7,
                            cursor: effLocked ? 'not-allowed' : 'ew-resize',
                            zIndex: 4,
                          }}
                          data-testid={`clip-trim-right-${clip.id}`}
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Active Timeline Snap Guide Line */}
            {snapGuideTime !== null && (
              <div
                style={{
                  position: 'absolute',
                  left: snapGuideTime * pxPerSec,
                  top: 0,
                  bottom: 0,
                  width: 1.5,
                  background: '#22d3ee',
                  pointerEvents: 'none',
                  zIndex: 14,
                }}
                data-testid="timeline-snap-guide"
              />
            )}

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

      {/* Expanded Animation Clip Keyframes (◇) & Bezier Curve Graph Editor Drawer (SPEC.md §5.3) */}
      {expandedAnimClip && (
        <div
          style={{
            borderTop: '1px solid var(--border-strong)',
            background: 'var(--bg-pane-header)',
            padding: '6px 10px',
            display: 'flex',
            gap: 12,
            alignItems: 'stretch',
            maxHeight: 162,
            overflowY: 'auto',
            flexShrink: 0,
          }}
          data-testid="timeline-keyframe-drawer"
        >
          {/* Left/Middle: Channels & Interactive Keyframe Diamonds */}
          <div
            style={{
              flex: 1,
              minWidth: 260,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div className="slv-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={12} color="var(--accent)" />
                <strong>{expandedAnimClip.name}</strong>
                <span className="slv-badge slv-badge-glass">
                  {expandedAnimClip.interpolationMode.toUpperCase()} ·{' '}
                  {expandedAnimClip.duration.toFixed(2)}s
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <select
                  className="slv-select"
                  style={{ height: 22, fontSize: 11 }}
                  value={channelToAdd}
                  onChange={(e) => setChannelToAdd(e.target.value)}
                  data-testid="select-drawer-add-channel"
                >
                  {ANIMATABLE_PROPERTIES.map((p) => (
                    <option key={p.path} value={p.path}>
                      {translateAnimGroup(locale, p.group)}:{' '}
                      {translateAnimProp(locale, p.path, p.label)}
                    </option>
                  ))}
                </select>
                <button
                  className="slv-btn"
                  style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                  onClick={() => {
                    useProjectStore
                      .getState()
                      .addAnimationChannel(
                        expandedAnimClip.id,
                        channelToAdd,
                        currentTime,
                      );
                    useUIStore.getState().setSelectedKeyframe(channelToAdd, null);
                  }}
                  data-testid="btn-drawer-add-channel"
                >
                  <Plus size={11} />
                  <span>{t('timeline.addChannel')}</span>
                </button>
                <button
                  className="slv-btn slv-btn-icon"
                  style={{ height: 22, minWidth: 22 }}
                  onClick={() => useUIStore.getState().setExpandedClipId(null)}
                  title={t('timeline.closeDrawerTitle')}
                  data-testid="btn-close-keyframe-drawer"
                >
                  <X size={12} />
                </button>
              </div>
            </div>

            {/* Channel Rows with Draggable Keyframe Diamonds (◇ / ◆) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {expandedAnimClip.channels.map((ch) => {
                const propMeta = ANIMATABLE_PROPERTIES.find(
                  (p) => p.path === ch.property,
                );
                const isChActive = activeDrawerChannel?.property === ch.property;
                return (
                  <div
                    key={ch.property}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                    data-testid={`drawer-channel-row-${ch.property}`}
                  >
                    <button
                      className={`slv-btn ${isChActive ? 'active' : ''}`}
                      style={{
                        width: 148,
                        justifyContent: 'flex-start',
                        height: 22,
                        fontSize: 10.5,
                        overflow: 'hidden',
                      }}
                      onClick={() =>
                        useUIStore
                          .getState()
                          .setSelectedKeyframe(
                            ch.property,
                            ch.keyframes[ch.keyframes.length - 1]?.id ?? null,
                          )
                      }
                    >
                      {propMeta
                        ? translateAnimProp(locale, propMeta.path, propMeta.label)
                        : ch.property}
                    </button>

                    {/* Normalized [0..1] Keyframe Track Bar */}
                    <div
                      style={{
                        flex: 1,
                        height: 22,
                        background: 'var(--bg-input)',
                        border: `1px solid ${
                          isChActive ? 'var(--accent)' : 'var(--border-subtle)'
                        }`,
                        borderRadius: 4,
                        position: 'relative',
                      }}
                      onDoubleClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const offset = Math.max(
                          0,
                          Math.min(
                            1,
                            Math.round(
                              ((e.clientX - rect.left) /
                                Math.max(1, rect.width)) *
                                100,
                            ) / 100,
                          ),
                        );
                        const sampleTime =
                          expandedAnimClip.startTime +
                          offset * expandedAnimClip.duration;
                        const snap = evaluateProjectAtTime(project, sampleTime);
                        const targetObj = expandedAnimClip.targetObjectIds[0]
                          ? snap.objects[expandedAnimClip.targetObjectIds[0]]
                          : undefined;
                        const val =
                          expandedAnimClip.interpolationMode === 'by'
                            ? 0
                            : (targetObj
                                ? getObjectPropertyByPath(targetObj, ch.property)
                                : undefined) ?? 0;
                        const newKfId = useProjectStore
                          .getState()
                          .upsertAnimationKeyframe(
                            expandedAnimClip.id,
                            ch.property,
                            { offset, value: val },
                          );
                        useUIStore
                          .getState()
                          .setSelectedKeyframe(ch.property, newKfId);
                      }}
                      title={t('timeline.kfTrackDblClick')}
                      data-testid={`kf-track-${ch.property}`}
                    >
                      {ch.keyframes.map((kf) => {
                        const isKfSelected =
                          isChActive && activeDrawerKeyframe?.id === kf.id;
                        return (
                          <button
                            key={kf.id}
                            type="button"
                            onPointerDown={(e) =>
                              startDragKeyframeDiamond(
                                e,
                                expandedAnimClip,
                                ch.property,
                                kf.id,
                                e.currentTarget
                                  .parentElement as HTMLDivElement | null,
                              )
                            }
                            title={t('timeline.kfDiamondTitle', {
                              pct: (kf.offset * 100).toFixed(0),
                              value: String(kf.value),
                            })}
                            style={{
                              position: 'absolute',
                              left: `${(kf.offset * 100).toFixed(2)}%`,
                              top: '50%',
                              transform: 'translate(-50%, -50%)',
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              cursor: 'ew-resize',
                              color: isKfSelected ? '#38bdf8' : '#facc15',
                              fontSize: isKfSelected ? 14 : 12,
                              lineHeight: 1,
                            }}
                            data-testid={`kf-diamond-${kf.id}`}
                          >
                            ◆
                          </button>
                        );
                      })}
                    </div>

                    <button
                      className="slv-btn slv-btn-icon"
                      style={{ height: 22, minWidth: 22 }}
                      onClick={() => {
                        const localOffset = Math.max(
                          0,
                          Math.min(
                            1,
                            (currentTime - expandedAnimClip.startTime) /
                              Math.max(0.05, expandedAnimClip.duration),
                          ),
                        );
                        const snap = evaluateProjectAtTime(project, currentTime);
                        const targetObj = expandedAnimClip.targetObjectIds[0]
                          ? snap.objects[expandedAnimClip.targetObjectIds[0]]
                          : undefined;
                        const val =
                          expandedAnimClip.interpolationMode === 'by'
                            ? 50
                            : (targetObj
                                ? getObjectPropertyByPath(targetObj, ch.property)
                                : undefined) ?? 0;
                        const kfId = useProjectStore
                          .getState()
                          .upsertAnimationKeyframe(
                            expandedAnimClip.id,
                            ch.property,
                            {
                              offset: Math.round(localOffset * 100) / 100,
                              value:
                                typeof val === 'number'
                                  ? Math.round(val * 100) / 100
                                  : val,
                            },
                          );
                        useUIStore
                          .getState()
                          .setSelectedKeyframe(ch.property, kfId);
                      }}
                      title={t('timeline.kfUpsertTitle')}
                      data-testid={`btn-add-kf-${ch.property}`}
                    >
                      <Diamond size={10} />
                    </button>

                    <button
                      className="slv-btn slv-btn-icon"
                      style={{ height: 22, minWidth: 22 }}
                      disabled={expandedAnimClip.channels.length <= 1}
                      onClick={() =>
                        useProjectStore
                          .getState()
                          .removeAnimationChannel(
                            expandedAnimClip.id,
                            ch.property,
                          )
                      }
                      title={t('timeline.removeChannelTitle')}
                      data-testid={`btn-remove-channel-${ch.property}`}
                    >
                      <Trash2 size={10} />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Selected Keyframe Value & Offset Controls */}
            {activeDrawerChannel && activeDrawerKeyframe && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  paddingTop: 2,
                }}
                data-testid="drawer-selected-kf-controls"
              >
                <div style={{ width: 120 }}>
                  <ScrubNumberInput
                    label={t('timeline.kfOffset')}
                    value={Math.round(activeDrawerKeyframe.offset * 100)}
                    min={0}
                    max={100}
                    step={1}
                    decimals={0}
                    unit="%"
                    onChange={(pct, tx) =>
                      useProjectStore
                        .getState()
                        .updateAnimationKeyframe(
                          expandedAnimClip.id,
                          activeDrawerChannel.property,
                          activeDrawerKeyframe.id,
                          { offset: pct / 100 },
                          tx,
                        )
                    }
                    testId="scrub-kf-offset"
                  />
                </div>

                {typeof activeDrawerKeyframe.value === 'string' &&
                activeDrawerKeyframe.value.startsWith('#') ? (
                  <input
                    type="color"
                    value={activeDrawerKeyframe.value}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .updateAnimationKeyframe(
                          expandedAnimClip.id,
                          activeDrawerChannel.property,
                          activeDrawerKeyframe.id,
                          { value: e.target.value },
                          'kf_color',
                        )
                    }
                    data-testid="input-kf-color"
                  />
                ) : (
                  <div style={{ width: 145 }}>
                    <ScrubNumberInput
                      label={t('timeline.kfValue')}
                      value={Number(activeDrawerKeyframe.value) || 0}
                      step={
                        ANIMATABLE_PROPERTIES.find(
                          (p) => p.path === activeDrawerChannel.property,
                        )?.step ?? 1
                      }
                      decimals={2}
                      onChange={(val, tx) =>
                        useProjectStore
                          .getState()
                          .updateAnimationKeyframe(
                            expandedAnimClip.id,
                            activeDrawerChannel.property,
                            activeDrawerKeyframe.id,
                            { value: val },
                            tx,
                          )
                      }
                      testId="scrub-kf-value"
                    />
                  </div>
                )}

                {expandedAnimClip.interpolationMode === 'to' &&
                  activeDrawerChannel.keyframes[0]?.id ===
                    activeDrawerKeyframe.id && (
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 11,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(activeDrawerKeyframe.fromCurrent)}
                        onChange={(e) =>
                          useProjectStore
                            .getState()
                            .updateAnimationKeyframe(
                              expandedAnimClip.id,
                              activeDrawerChannel.property,
                              activeDrawerKeyframe.id,
                              { fromCurrent: e.target.checked },
                            )
                        }
                        data-testid="checkbox-kf-from-current"
                      />
                      <span>{t('timeline.kfDynamicStart')}</span>
                    </label>
                  )}

                <button
                  className="slv-btn slv-btn-danger"
                  style={{ height: 23, padding: '0 7px', marginLeft: 'auto' }}
                  disabled={activeDrawerChannel.keyframes.length <= 1}
                  onClick={() =>
                    useProjectStore
                      .getState()
                      .removeAnimationKeyframe(
                        expandedAnimClip.id,
                        activeDrawerChannel.property,
                        activeDrawerKeyframe.id,
                      )
                  }
                  data-testid="btn-delete-selected-kf"
                >
                  <Trash2 size={11} />
                  <span>{t('timeline.deleteKf')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Right: Interactive Bezier Curve Graph Editor */}
          {activeDrawerChannel && activeDrawerKeyframe && (
            <BezierGraphEditor
              easing={activeDrawerKeyframe.easing}
              onChange={(nextEasing, tx) =>
                useProjectStore.getState().applyEasingToClipOrKeyframe(
                  {
                    clipId: expandedAnimClip.id,
                    property: activeDrawerChannel.property,
                    keyframeId: activeDrawerKeyframe.id,
                    easing: nextEasing,
                  },
                  tx,
                )
              }
            />
          )}
        </div>
      )}

      {/* Read scrollX so subscription keeps store synced */}
      <div style={{ display: 'none' }} data-scroll={scrollX} />
    </section>
  );
};
