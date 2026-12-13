import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileImage,
  FileOutput,
  FileText,
  Film,
  FolderOpen,
  Layers,
  Presentation,
  Sparkles,
  Square,
  Video,
  X,
} from 'lucide-react';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { createId } from '@shared/schema/project';
import {
  ExportFormat,
  ExportProgressEvent,
  ExportResult,
  PerApTimingOverride,
  PptxModeAGlassStrategy,
  VideoApTimingMode,
} from '@shared/schema/export';
import {
  buildVideoExportSchedule,
  resolveApArrivalStates,
  resolveModeBIntervals,
} from '@shared/export/exportSchedule';
import { useI18n } from '@renderer/i18n';

type ResolutionPreset = 'project' | 'fhd' | '4k' | 'hd' | 'custom';

function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ExportDialogModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const currentFilePath = useProjectStore((s) => s.currentFilePath);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const [format, setFormat] = useState<ExportFormat>('pptx-mode-a');

  // Mode A options (SPEC.md §8.2)
  const [glassStrategy, setGlassStrategy] =
    useState<PptxModeAGlassStrategy>('baked-blur');
  const [morphDuration, setMorphDuration] = useState<number>(0.9);
  const [modeAIncludeAudio, setModeAIncludeAudio] = useState<boolean>(true);

  // Resolution / FPS / Quality shared across Mode B, Video, PDF, PNG Sequence
  const [resPreset, setResPreset] = useState<ResolutionPreset>('project');
  const [customWidth, setCustomWidth] = useState<number>(project.settings.width);
  const [customHeight, setCustomHeight] = useState<number>(
    project.settings.height,
  );
  const [fps, setFps] = useState<number>(
    project.settings.fps === 60 ? 60 : 30,
  );
  const [crf, setCrf] = useState<number>(20);
  const [includeAudio, setIncludeAudio] = useState<boolean>(true);
  const [modeBAutoPlay, setModeBAutoPlay] = useState<boolean>(true);

  // Video AP Hold & Waiting Loop controls (SPEC.md §8.3: per-AP or uniform override)
  const [apTimingMode, setApTimingMode] =
    useState<VideoApTimingMode>('per-ap');
  const [uniformHoldSeconds, setUniformHoldSeconds] = useState<number>(1.5);
  const [uniformLoopCycles, setUniformLoopCycles] = useState<number>(1);
  const [perApOverrides, setPerApOverrides] = useState<
    Record<string, PerApTimingOverride>
  >(() => {
    const init: Record<string, PerApTimingOverride> = {};
    for (const ap of project.actionPoints) {
      init[ap.id] = {
        holdSeconds: ap.exportHoldSeconds ?? 1.5,
        loopCycles: ap.exportLoopCycles ?? 1,
      };
    }
    return init;
  });

  // PNG Sequence prefix
  const [pngPrefix, setPngPrefix] = useState<string>(
    (project.meta.name || 'slivie_slide').replace(/[^a-zA-Z0-9_-]/g, '_'),
  );

  // Runtime export progress, cancellation & result state
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ExportProgressEvent | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);

  const isExporting = activeJobId !== null;

  useEffect(() => {
    if (!window.slivieApi) return () => undefined;
    return window.slivieApi.onExportProgress((ev) => {
      setProgress((prev) => {
        if (activeJobId && ev.jobId !== activeJobId) return prev;
        return ev;
      });
    });
  }, [activeJobId]);

  const resolvedSize = useMemo(() => {
    switch (resPreset) {
      case 'fhd':
        return { width: 1920, height: 1080 };
      case '4k':
        return { width: 3840, height: 2160 };
      case 'hd':
        return { width: 1280, height: 720 };
      case 'custom':
        return {
          width: Math.max(64, Math.round(customWidth)),
          height: Math.max(64, Math.round(customHeight)),
        };
      case 'project':
      default:
        return {
          width: project.settings.width,
          height: project.settings.height,
        };
    }
  }, [resPreset, customWidth, customHeight, project.settings.width, project.settings.height]);

  const arrivalStates = useMemo(
    () => resolveApArrivalStates(project),
    [project],
  );
  const modeBIntervals = useMemo(
    () => resolveModeBIntervals(project),
    [project],
  );
  const videoSchedulePreview = useMemo(
    () =>
      buildVideoExportSchedule(project, {
        fps,
        apTimingMode,
        uniformHoldSeconds,
        uniformLoopCycles,
        perApOverrides,
      }),
    [project, fps, apTimingMode, uniformHoldSeconds, uniformLoopCycles, perApOverrides],
  );

  const glassObjectCount = useMemo(
    () =>
      Object.values(project.objects).filter((o) => o.material.glass.enabled)
        .length,
    [project.objects],
  );
  const audibleAudioClipCount = useMemo(
    () =>
      Object.values(project.clips).filter((c) => c.kind === 'audio').length,
    [project.clips],
  );
  const sortedProjectAps = useMemo(
    () => [...project.actionPoints].sort((a, b) => a.time - b.time),
    [project.actionPoints],
  );

  const handleApplyResPreset = (next: ResolutionPreset): void => {
    setResPreset(next);
    if (next === 'fhd') {
      setCustomWidth(1920);
      setCustomHeight(1080);
    } else if (next === '4k') {
      setCustomWidth(3840);
      setCustomHeight(2160);
    } else if (next === 'hd') {
      setCustomWidth(1280);
      setCustomHeight(720);
    } else if (next === 'project') {
      setCustomWidth(project.settings.width);
      setCustomHeight(project.settings.height);
    }
  };

  const handleStartExport = async (): Promise<void> => {
    if (!window.slivieApi || isExporting) return;
    const jobId = createId('exp');
    setResult(null);
    setActiveJobId(jobId);
    setProgress({
      jobId,
      format,
      stage: 'preparing',
      percent: 1,
      currentItem: 0,
      totalItems: 1,
      message: t('export.progress.selecting'),
    });

    const ui = useUIStore.getState();
    ui.setIsExporting(true);
    ui.setStatusMessage(t('status.exporting', { format }));

    try {
      const res = await window.slivieApi.startExport({
        jobId,
        format,
        project,
        currentProjectPath: currentFilePath,
        assetStatuses,
        pptxModeA:
          format === 'pptx-mode-a'
            ? {
                glassStrategy,
                morphDurationSeconds: Math.max(0.2, Math.min(5, morphDuration)),
                includeAudio: modeAIncludeAudio,
              }
            : undefined,
        pptxModeB:
          format === 'pptx-mode-b'
            ? {
                width: resolvedSize.width,
                height: resolvedSize.height,
                fps,
                crf,
                includeAudio,
                autoPlay: modeBAutoPlay,
              }
            : undefined,
        video:
          format === 'mp4' || format === 'webm'
            ? {
                format,
                width: resolvedSize.width,
                height: resolvedSize.height,
                fps,
                includeAudio,
                apTimingMode,
                uniformHoldSeconds,
                uniformLoopCycles,
                perApOverrides,
                qualityCrf: crf,
              }
            : undefined,
        pdf:
          format === 'pdf'
            ? {
                width: resolvedSize.width,
                height: resolvedSize.height,
              }
            : undefined,
        pngSequence:
          format === 'png-sequence'
            ? {
                width: resolvedSize.width,
                height: resolvedSize.height,
                filePrefix: pngPrefix,
              }
            : undefined,
      });

      setResult(res);
      useUIStore.getState().setLastExportResult(res);

      if (res.canceled) {
        useUIStore.getState().setStatusMessage(t('status.exportCanceled'));
      } else if (res.error) {
        useUIStore
          .getState()
          .setStatusMessage(t('status.exportFailed', { error: res.error }));
      } else {
        useUIStore.getState().setStatusMessage(
          t('status.exportComplete', { path: res.outputPath ?? format }),
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failRes: ExportResult = {
        canceled: false,
        jobId,
        format,
        error: msg,
      };
      setResult(failRes);
      useUIStore.getState().setLastExportResult(failRes);
      useUIStore
        .getState()
        .setStatusMessage(t('status.exportFailed', { error: msg }));
    } finally {
      setActiveJobId(null);
      useUIStore.getState().setIsExporting(false);
    }
  };

  const handleCancelExport = async (): Promise<void> => {
    if (!window.slivieApi || !activeJobId) return;
    await window.slivieApi.cancelExport(activeJobId);
  };

  const handleRevealOutput = async (): Promise<void> => {
    if (!window.slivieApi || !result?.outputPath) return;
    const revealTarget =
      result.outputFiles && result.outputFiles.length > 0
        ? result.outputFiles[0]
        : result.outputPath;
    await window.slivieApi.revealExportPath(revealTarget);
  };

  const formatOptions: Array<{
    id: ExportFormat;
    label: string;
    sub: string;
    Icon: typeof Presentation;
  }> = [
    {
      id: 'pptx-mode-a',
      label: t('export.fmt.modeA.label'),
      sub: t('export.fmt.modeA.sub'),
      Icon: Presentation,
    },
    {
      id: 'pptx-mode-b',
      label: t('export.fmt.modeB.label'),
      sub: t('export.fmt.modeB.sub'),
      Icon: Video,
    },
    {
      id: 'mp4',
      label: t('export.fmt.mp4.label'),
      sub: t('export.fmt.mp4.sub'),
      Icon: Film,
    },
    {
      id: 'webm',
      label: t('export.fmt.webm.label'),
      sub: t('export.fmt.webm.sub'),
      Icon: Film,
    },
    {
      id: 'pdf',
      label: t('export.fmt.pdf.label'),
      sub: t('export.fmt.pdf.sub'),
      Icon: FileText,
    },
    {
      id: 'png-sequence',
      label: t('export.fmt.png.label'),
      sub: t('export.fmt.png.sub'),
      Icon: FileImage,
    },
  ];

  const getProgressLabel = (ev: ExportProgressEvent | null): string => {
    if (!ev) return t('export.progress.default');
    if (ev.stage === 'preparing' && ev.percent <= 1) {
      return t('export.progress.selecting');
    }
    switch (ev.stage) {
      case 'preparing':
        return t('export.progress.preparing');
      case 'rendering':
        return t('export.progress.rendering', {
          current: ev.currentItem,
          total: ev.totalItems,
        });
      case 'audio':
        return t('export.progress.audio');
      case 'encoding':
        return t('export.progress.encoding', {
          current: ev.currentItem,
          total: ev.totalItems,
        });
      case 'packaging':
        return t('export.progress.packaging');
      case 'done':
        return t('export.progress.done');
      case 'canceled':
        return t('export.progress.canceled');
      case 'error':
        return t('export.progress.error');
      default:
        return ev.message || t('export.progress.default');
    }
  };

  const showResolutionControls = format !== 'pptx-mode-a';
  const showFpsAndAudioControls =
    format === 'pptx-mode-b' || format === 'mp4' || format === 'webm';
  const showVideoApTimingControls = format === 'mp4' || format === 'webm';

  return (
    <div
      className="slv-modal"
      style={{ width: 760, maxWidth: '95vw', maxHeight: '90vh' }}
      data-testid="dialog-export"
    >
      <div className="slv-pane-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FileOutput size={15} color="var(--accent)" />
          <span className="slv-pane-title">
            {t('export.title', { name: project.meta.name })}
          </span>
        </div>
        <button
          className="slv-btn slv-btn-icon"
          disabled={isExporting}
          onClick={onClose}
          title={t('export.closeTitle')}
          data-testid="btn-close-export-dialog"
        >
          <X size={14} />
        </button>
      </div>

      <div
        className="slv-modal-body"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          overflowY: 'auto',
        }}
      >
        {/* 1. Export Format Selector Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 8,
          }}
          data-testid="export-format-grid"
        >
          {formatOptions.map(({ id, label, sub, Icon }) => {
            const active = format === id;
            return (
              <button
                key={id}
                type="button"
                disabled={isExporting}
                onClick={() => {
                  setFormat(id);
                  setResult(null);
                  if (id === 'webm' && crf < 24) setCrf(30);
                  if ((id === 'mp4' || id === 'pptx-mode-b') && crf > 26) {
                    setCrf(20);
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '9px 10px',
                  borderRadius: 7,
                  textAlign: 'left',
                  cursor: isExporting ? 'not-allowed' : 'pointer',
                  border: active
                    ? '1.5px solid var(--accent)'
                    : '1px solid var(--border-subtle)',
                  background: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
                data-testid={`export-format-${id}`}
              >
                <Icon
                  size={16}
                  color={active ? 'var(--accent)' : 'var(--text-secondary)'}
                  style={{ flexShrink: 0, marginTop: 1 }}
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>{label}</div>
                  <div
                    style={{
                      fontSize: 10.5,
                      color: 'var(--text-secondary)',
                      marginTop: 2,
                    }}
                  >
                    {sub}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* 2. Format-Specific Settings Card */}
        <div
          style={{
            padding: 12,
            borderRadius: 8,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {/* Mode A Settings (SPEC.md §8.2) */}
          {format === 'pptx-mode-a' && (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={14} color="var(--accent)" />
                  <span>{t('export.modeA.header')}</span>
                </strong>
                <span className="slv-badge slv-badge-glass" data-testid="modea-slide-summary">
                  {t('export.modeA.slideSummary', {
                    count: arrivalStates.length,
                  })}
                </span>
              </div>

              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                {t('export.modeA.desc')}
              </div>

              {/* Liquid Glass Conversion Strategy (2 Choices per SPEC §8.2) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontWeight: 600, fontSize: 11.5 }}>
                  {t('export.modeA.glassHeading', { count: glassObjectCount })}
                </div>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    border:
                      glassStrategy === 'baked-blur'
                        ? '1px solid var(--accent)'
                        : '1px solid var(--border-subtle)',
                    background:
                      glassStrategy === 'baked-blur'
                        ? 'var(--accent-soft)'
                        : 'var(--bg-input)',
                  }}
                >
                  <input
                    type="radio"
                    name="glass-strategy"
                    value="baked-blur"
                    checked={glassStrategy === 'baked-blur'}
                    disabled={isExporting}
                    onChange={() => setGlassStrategy('baked-blur')}
                    data-testid="radio-glass-baked-blur"
                  />
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {t('export.modeA.bakedTitle')}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                      {t('export.modeA.bakedDesc')}
                    </div>
                  </div>
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    border:
                      glassStrategy === 'simple-translucent'
                        ? '1px solid var(--accent)'
                        : '1px solid var(--border-subtle)',
                    background:
                      glassStrategy === 'simple-translucent'
                        ? 'var(--accent-soft)'
                        : 'var(--bg-input)',
                  }}
                >
                  <input
                    type="radio"
                    name="glass-strategy"
                    value="simple-translucent"
                    checked={glassStrategy === 'simple-translucent'}
                    disabled={isExporting}
                    onChange={() => setGlassStrategy('simple-translucent')}
                    data-testid="radio-glass-simple-translucent"
                  />
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {t('export.modeA.simpleTitle')}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                      {t('export.modeA.simpleDesc')}
                    </div>
                  </div>
                </label>
              </div>

              <div className="slv-grid-2">
                <label className="slv-row">
                  <span>{t('export.modeA.morphDur')}</span>
                  <input
                    type="number"
                    className="slv-input"
                    style={{ width: 90 }}
                    min={0.2}
                    max={5}
                    step={0.1}
                    value={morphDuration}
                    disabled={isExporting}
                    onChange={(e) =>
                      setMorphDuration(
                        Math.max(0.2, Math.min(5, Number(e.target.value) || 0.9)),
                      )
                    }
                    data-testid="input-modea-morph-dur"
                  />
                </label>
                <label className="slv-row" style={{ cursor: 'pointer' }}>
                  <span>
                    {t('export.modeA.includeAudio', {
                      count: audibleAudioClipCount,
                    })}
                  </span>
                  <input
                    type="checkbox"
                    checked={modeAIncludeAudio}
                    disabled={isExporting}
                    onChange={(e) => setModeAIncludeAudio(e.target.checked)}
                    data-testid="checkbox-modea-include-audio"
                  />
                </label>
              </div>
            </>
          )}

          {/* Resolution Controls (Mode B / MP4 / WebM / PDF / PNG Sequence) */}
          {showResolutionControls && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="slv-row">
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Layers size={14} color="var(--accent)" />
                  <span>{t('export.res.header')}</span>
                </strong>
                <span className="slv-badge slv-badge-glass" data-testid="export-output-summary">
                  {format === 'pptx-mode-b'
                    ? t('export.res.summaryModeB', {
                        count: modeBIntervals.length,
                      })
                    : format === 'pdf'
                      ? t('export.res.summaryPdf', {
                          count: arrivalStates.length,
                        })
                      : format === 'png-sequence'
                        ? t('export.res.summaryPng', {
                            count: arrivalStates.length,
                          })
                        : t('export.res.summaryVideo', {
                            dur: videoSchedulePreview.totalDurationSeconds.toFixed(2),
                            frames: videoSchedulePreview.totalFrames,
                            fps,
                          })}
                </span>
              </div>

              <div className="slv-grid-2">
                <label className="slv-row">
                  <span>{t('export.res.label')}</span>
                  <select
                    className="slv-select"
                    style={{ width: 175 }}
                    value={resPreset}
                    disabled={isExporting}
                    onChange={(e) =>
                      handleApplyResPreset(e.target.value as ResolutionPreset)
                    }
                    data-testid="select-export-resolution"
                  >
                    <option value="project">
                      {t('export.res.project', {
                        w: project.settings.width,
                        h: project.settings.height,
                      })}
                    </option>
                    <option value="fhd">{t('export.res.fhd')}</option>
                    <option value="4k">{t('export.res.4k')}</option>
                    <option value="hd">{t('export.res.hd')}</option>
                    <option value="custom">{t('export.res.custom')}</option>
                  </select>
                </label>

                <div className="slv-row" style={{ gap: 6 }}>
                  <input
                    type="number"
                    className="slv-input"
                    style={{ width: 82 }}
                    min={64}
                    max={7680}
                    step={2}
                    value={resolvedSize.width}
                    disabled={isExporting}
                    onChange={(e) => {
                      setResPreset('custom');
                      setCustomWidth(Math.max(64, Number(e.target.value) || 640));
                    }}
                    data-testid="input-export-width"
                  />
                  <span>×</span>
                  <input
                    type="number"
                    className="slv-input"
                    style={{ width: 82 }}
                    min={64}
                    max={4320}
                    step={2}
                    value={resolvedSize.height}
                    disabled={isExporting}
                    onChange={(e) => {
                      setResPreset('custom');
                      setCustomHeight(Math.max(64, Number(e.target.value) || 360));
                    }}
                    data-testid="input-export-height"
                  />
                </div>
              </div>

              {showFpsAndAudioControls && (
                <div className="slv-grid-2">
                  <label className="slv-row">
                    <span>{t('export.fps.label')}</span>
                    <select
                      className="slv-select"
                      style={{ width: 138 }}
                      value={fps}
                      disabled={isExporting}
                      onChange={(e) => setFps(Number(e.target.value) || 30)}
                      data-testid="select-export-fps"
                    >
                      <option value={60}>{t('export.fps.60')}</option>
                      <option value={30}>{t('export.fps.30')}</option>
                      <option value={24}>{t('export.fps.24')}</option>
                      <option value={15}>{t('export.fps.15')}</option>
                    </select>
                  </label>

                  <label className="slv-row">
                    <span>{t('export.crf.label')}</span>
                    <select
                      className="slv-select"
                      style={{ width: 150 }}
                      value={crf}
                      disabled={isExporting}
                      onChange={(e) => setCrf(Number(e.target.value) || 20)}
                      data-testid="select-export-crf"
                    >
                      <option value={18}>{t('export.crf.18')}</option>
                      <option value={20}>{t('export.crf.20')}</option>
                      <option value={24}>{t('export.crf.24')}</option>
                      <option value={30}>{t('export.crf.30')}</option>
                    </select>
                  </label>
                </div>
              )}

              {showFpsAndAudioControls && (
                <div className="slv-grid-2">
                  <label className="slv-row" style={{ cursor: 'pointer' }}>
                    <span>
                      {t('export.includeAudio', {
                        count: audibleAudioClipCount,
                      })}
                    </span>
                    <input
                      type="checkbox"
                      checked={includeAudio}
                      disabled={isExporting}
                      onChange={(e) => setIncludeAudio(e.target.checked)}
                      data-testid="checkbox-export-include-audio"
                    />
                  </label>
                  {format === 'pptx-mode-b' && (
                    <label className="slv-row" style={{ cursor: 'pointer' }}>
                      <span>{t('export.modeB.autoPlay')}</span>
                      <input
                        type="checkbox"
                        checked={modeBAutoPlay}
                        disabled={isExporting}
                        onChange={(e) => setModeBAutoPlay(e.target.checked)}
                        data-testid="checkbox-modeb-autoplay"
                      />
                    </label>
                  )}
                </div>
              )}

              {format === 'png-sequence' && (
                <label className="slv-row">
                  <span>{t('export.png.prefix')}</span>
                  <input
                    className="slv-input"
                    style={{ width: 240 }}
                    value={pngPrefix}
                    disabled={isExporting}
                    onChange={(e) => setPngPrefix(e.target.value)}
                    data-testid="input-png-prefix"
                  />
                </label>
              )}
            </div>
          )}

          {/* Video AP Hold & Waiting Loop Timing (SPEC.md §8.3) */}
          {showVideoApTimingControls && (
            <div
              style={{
                borderTop: '1px solid var(--border-subtle)',
                paddingTop: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div className="slv-row">
                <strong style={{ fontSize: 11.5 }}>
                  {t('export.apTiming.header')}
                </strong>
                <select
                  className="slv-select"
                  style={{ width: 210 }}
                  value={apTimingMode}
                  disabled={isExporting}
                  onChange={(e) =>
                    setApTimingMode(e.target.value as VideoApTimingMode)
                  }
                  data-testid="select-video-ap-timing-mode"
                >
                  <option value="per-ap">{t('export.apTiming.perAp')}</option>
                  <option value="uniform-override">
                    {t('export.apTiming.uniform')}
                  </option>
                </select>
              </div>

              {apTimingMode === 'uniform-override' ? (
                <div className="slv-grid-2">
                  <label className="slv-row">
                    <span>{t('export.apTiming.allHold')}</span>
                    <input
                      type="number"
                      className="slv-input"
                      style={{ width: 90 }}
                      min={0}
                      max={60}
                      step={0.1}
                      value={uniformHoldSeconds}
                      disabled={isExporting}
                      onChange={(e) =>
                        setUniformHoldSeconds(
                          Math.max(0, Number(e.target.value) || 0),
                        )
                      }
                      data-testid="input-uniform-hold-seconds"
                    />
                  </label>
                  <label className="slv-row">
                    <span>{t('export.apTiming.allCycles')}</span>
                    <input
                      type="number"
                      className="slv-input"
                      style={{ width: 90 }}
                      min={0}
                      max={20}
                      step={1}
                      value={uniformLoopCycles}
                      disabled={isExporting}
                      onChange={(e) =>
                        setUniformLoopCycles(
                          Math.max(0, Math.round(Number(e.target.value) || 0)),
                        )
                      }
                      data-testid="input-uniform-loop-cycles"
                    />
                  </label>
                </div>
              ) : sortedProjectAps.length === 0 ? (
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {t('export.apTiming.noAps', {
                    dur: project.settings.duration.toFixed(1),
                  })}
                </div>
              ) : (
                <div
                  style={{
                    maxHeight: 130,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                  data-testid="per-ap-timing-list"
                >
                  {sortedProjectAps.map((ap) => {
                    const ov = perApOverrides[ap.id] ?? {
                      holdSeconds: ap.exportHoldSeconds ?? 1.5,
                      loopCycles: ap.exportLoopCycles ?? 1,
                    };
                    return (
                      <div
                        key={ap.id}
                        className="slv-row"
                        style={{
                          padding: '4px 8px',
                          borderRadius: 5,
                          background: 'var(--bg-input)',
                          border: '1px solid var(--border-subtle)',
                          gap: 8,
                        }}
                      >
                        <span
                          style={{
                            flex: 1,
                            fontSize: 11,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <strong>{ap.name}</strong> ({ap.time.toFixed(2)}s)
                          {ap.loopRegion?.enabled
                            ? t('export.apTiming.loopRegionTag')
                            : ''}
                        </span>
                        <label
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 11,
                          }}
                        >
                          <span>{t('export.apTiming.holdShort')}</span>
                          <input
                            type="number"
                            className="slv-input"
                            style={{ width: 62, height: 22 }}
                            min={0}
                            max={60}
                            step={0.1}
                            value={ov.holdSeconds}
                            disabled={isExporting}
                            onChange={(e) => {
                              const nextHold = Math.max(
                                0,
                                Number(e.target.value) || 0,
                              );
                              setPerApOverrides((prev) => ({
                                ...prev,
                                [ap.id]: { ...ov, holdSeconds: nextHold },
                              }));
                            }}
                            data-testid={`input-ap-hold-${ap.id}`}
                          />
                        </label>
                        <label
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 11,
                          }}
                        >
                          <span>{t('export.apTiming.cyclesShort')}</span>
                          <input
                            type="number"
                            className="slv-input"
                            style={{ width: 52, height: 22 }}
                            min={0}
                            max={20}
                            step={1}
                            value={ov.loopCycles}
                            disabled={isExporting}
                            onChange={(e) => {
                              const nextCyc = Math.max(
                                0,
                                Math.round(Number(e.target.value) || 0),
                              );
                              setPerApOverrides((prev) => ({
                                ...prev,
                                [ap.id]: { ...ov, loopCycles: nextCyc },
                              }));
                            }}
                            data-testid={`input-ap-cycles-${ap.id}`}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3. Real-Time Progress Bar & Cancel Section */}
        {(isExporting || (progress && progress.stage !== 'done' && !result)) && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 7,
              background: 'var(--bg-input)',
              border: '1px solid var(--border-strong)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
            data-testid="export-progress-panel"
          >
            <div className="slv-row">
              <span
                style={{ fontWeight: 600, fontSize: 11.5 }}
                data-testid="export-progress-text"
              >
                {getProgressLabel(progress)}
              </span>
              <span className="slv-badge slv-badge-glass">
                {progress?.percent ?? 0}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress?.percent ?? 0}
              style={{
                width: '100%',
                height: 8,
                borderRadius: 4,
                background: 'var(--border-subtle)',
                overflow: 'hidden',
              }}
              data-testid="export-progress-bar"
            >
              <div
                style={{
                  width: `${Math.max(2, progress?.percent ?? 2)}%`,
                  height: '100%',
                  background: 'var(--accent)',
                  transition: 'width 0.12s ease-out',
                }}
              />
            </div>
          </div>
        )}

        {/* 4. Export Completion / Error / Canceled Notification Banner */}
        {result && !isExporting && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 7,
              border: result.error
                ? '1px solid var(--danger)'
                : result.canceled
                  ? '1px solid var(--warning)'
                  : '1px solid var(--success)',
              background: result.error
                ? 'var(--danger-soft)'
                : 'var(--bg-elevated)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
            data-testid="export-result-banner"
          >
            <div className="slv-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {result.error ? (
                  <AlertTriangle size={15} color="var(--danger)" />
                ) : (
                  <CheckCircle2
                    size={15}
                    color={result.canceled ? 'var(--warning)' : 'var(--success)'}
                  />
                )}
                <strong>
                  {result.error
                    ? t('export.result.failed')
                    : result.canceled
                      ? t('export.result.canceled')
                      : t('export.result.success')}
                </strong>
              </div>
              {!result.error && !result.canceled && result.outputPath && (
                <button
                  className="slv-btn"
                  onClick={() => void handleRevealOutput()}
                  data-testid="btn-reveal-export"
                >
                  <FolderOpen size={13} />
                  <span>{t('export.result.showInFolder')}</span>
                </button>
              )}
            </div>

            {result.error && (
              <div
                style={{ fontSize: 11, color: 'var(--danger)' }}
                data-testid="export-error-message"
              >
                {result.error}
              </div>
            )}

            {!result.error && !result.canceled && result.outputPath && (
              <>
                <div
                  style={{
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                    wordBreak: 'break-all',
                  }}
                  data-testid="export-result-path"
                >
                  {t('export.result.savedTo')} <code>{result.outputPath}</code>
                </div>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 10,
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                  }}
                  data-testid="export-result-stats"
                >
                  {result.slideCount !== undefined && (
                    <span>
                      {t('export.result.slidesPages', {
                        count: result.slideCount,
                      })}
                    </span>
                  )}
                  {result.frameCount !== undefined && (
                    <span>
                      {t('export.result.frames', { count: result.frameCount })}
                    </span>
                  )}
                  {result.durationSeconds !== undefined && (
                    <span>
                      {t('export.result.duration', {
                        dur: result.durationSeconds.toFixed(2),
                      })}
                    </span>
                  )}
                  {result.width && result.height && (
                    <span>
                      {t('export.result.size', {
                        w: result.width,
                        h: result.height,
                      })}
                    </span>
                  )}
                  {result.fps && (
                    <span>{t('export.result.fps', { fps: result.fps })}</span>
                  )}
                  {result.hasAudio !== undefined && (
                    <span>
                      {t('export.result.audio', {
                        state: result.hasAudio
                          ? t('export.result.audioIncluded')
                          : t('export.result.audioNone'),
                      })}
                    </span>
                  )}
                  {result.byteSize !== undefined && (
                    <span>
                      {t('export.result.fileSize', {
                        size: formatBytes(result.byteSize),
                      })}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="slv-modal-footer">
        {isExporting ? (
          <button
            className="slv-btn slv-btn-danger"
            onClick={() => void handleCancelExport()}
            data-testid="btn-cancel-export"
          >
            <Square size={12} />
            <span>{t('export.btn.cancelExport')}</span>
          </button>
        ) : (
          <button
            className="slv-btn"
            onClick={onClose}
            data-testid="btn-dismiss-export"
          >
            {t('common.close')}
          </button>
        )}

        <button
          className="slv-btn slv-btn-primary"
          disabled={isExporting}
          onClick={() => void handleStartExport()}
          data-testid="btn-start-export"
        >
          <Download size={14} />
          <span>
            {isExporting ? t('export.btn.exporting') : t('export.btn.start')}
          </span>
        </button>
      </div>
    </div>
  );
};
