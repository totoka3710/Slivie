import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck2,
  GitMerge,
  Info,
  Layers,
  Network,
  Play,
  Search,
  Volume2,
  X,
} from 'lucide-react';
import { useUIStore } from '@renderer/store/uiStore';
import { PptxNoticeSeverity } from '@shared/schema/pptxReport';
import { useI18n } from '@renderer/i18n';

type ReportTab = 'notices' | 'slides' | 'smartart';
type SeverityFilter = 'all' | PptxNoticeSeverity;

function formatTimelineSeconds(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`;
}

export const PptxImportReportModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { t } = useI18n();
  const report = useUIStore((s) => s.lastPptxImportReport);
  const [activeTab, setActiveTab] = useState<ReportTab>('notices');
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [query, setQuery] = useState('');

  const filteredNotices = useMemo(() => {
    if (!report) return [];
    const q = query.trim().toLowerCase();
    return report.notices.filter((n) => {
      if (severityFilter !== 'all' && n.severity !== severityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        n.elementName.toLowerCase().includes(q) ||
        n.sourceFeature.toLowerCase().includes(q) ||
        n.mappedTo.toLowerCase().includes(q) ||
        n.detail.toLowerCase().includes(q) ||
        `slide ${n.slideNumber}`.includes(q)
      );
    });
  }, [report, severityFilter, query]);

  const filteredSlides = useMemo(() => {
    if (!report) return [];
    const q = query.trim().toLowerCase();
    if (!q) return report.slides;
    return report.slides.filter(
      (s) =>
        `slide ${s.slideNumber}`.includes(q) ||
        s.transitionType.toLowerCase().includes(q) ||
        (s.autoAdvance ? 'auto advclick=0' : 'ap click wait').includes(q),
    );
  }, [report, query]);

  if (!report) {
    return (
      <div
        className="slv-modal"
        style={{ width: 520 }}
        data-testid="dialog-pptx-import-report"
      >
        <div className="slv-pane-header">
          <span className="slv-pane-title">{t('pptxReport.title')}</span>
          <button
            className="slv-btn slv-btn-icon"
            onClick={onClose}
            data-testid="btn-close-pptx-report"
          >
            <X size={14} />
          </button>
        </div>
        <div className="slv-modal-body">{t('pptxReport.empty')}</div>
        <div className="slv-modal-footer">
          <button
            className="slv-btn slv-btn-primary"
            onClick={onClose}
            data-testid="btn-done-pptx-report"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    );
  }

  const handleSeekToTime = (timeSec: number, label: string): void => {
    const ui = useUIStore.getState();
    ui.setIsPlaying(false);
    ui.setCurrentTime(timeSec);
    ui.setStatusMessage(
      t('status.seekedTo', {
        label,
        time: formatTimelineSeconds(timeSec),
      }),
    );
  };

  const infoCount = report.notices.filter((n) => n.severity === 'info').length;

  return (
    <div
      className="slv-modal"
      style={{ width: 840, maxWidth: '95vw', maxHeight: '88vh' }}
      data-testid="dialog-pptx-import-report"
    >
      <div className="slv-pane-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FileCheck2 size={15} color="var(--accent)" />
          <span className="slv-pane-title">
            {t('pptxReport.titleWithFile', { file: report.sourceFileName })}
          </span>
        </div>
        <button
          className="slv-btn slv-btn-icon"
          onClick={onClose}
          title={t('pptxReport.closeTitle')}
          data-testid="btn-close-pptx-report"
        >
          <X size={14} />
        </button>
      </div>

      <div
        className="slv-modal-body"
        style={{ display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}
      >
        {/* Top 4 KPI Summary Cards (SPEC.md §8.1 / Phase 6A) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            gap: 10,
          }}
          data-testid="pptx-report-kpi-grid"
        >
          {/* Card 1: Slides & AP / advClick="0" Expansion */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11,
                color: 'var(--text-secondary)',
                marginBottom: 4,
              }}
            >
              <Clock size={13} color="var(--accent)" />
              <span>{t('pptxReport.kpi.slides')}</span>
            </div>
            <div
              style={{ fontSize: 22, fontWeight: 700 }}
              data-testid="report-slide-count"
            >
              {report.slideCount}
            </div>
            <div
              style={{
                fontSize: 10.5,
                color: 'var(--text-secondary)',
                marginTop: 4,
                lineHeight: 1.45,
              }}
            >
              <div data-testid="report-ap-count">
                {t('pptxReport.kpi.apStop')}{' '}
                <strong>{report.actionPointCount}</strong> (
                {report.clickWaitSlideCount} {t('pptxReport.kpi.slidesUnit')})
              </div>
              <div data-testid="report-auto-advance-count">
                {t('pptxReport.kpi.autoAdvance')} (<code>advClick=0</code>):{' '}
                <strong>{report.autoAdvanceSlideCount}</strong>
              </div>
              <div data-testid="report-total-duration">
                {t('pptxReport.kpi.totalDuration')}{' '}
                {formatTimelineSeconds(report.totalDurationSeconds)} (
                {report.canvasWidth}×{report.canvasHeight})
              </div>
            </div>
          </div>

          {/* Card 2: Morph Unification */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11,
                color: 'var(--text-secondary)',
                marginBottom: 4,
              }}
            >
              <GitMerge size={13} color="#c084fc" />
              <span>{t('pptxReport.kpi.morphObjects')}</span>
            </div>
            <div
              style={{ fontSize: 22, fontWeight: 700, color: '#c084fc' }}
              data-testid="report-morph-unified-count"
            >
              {report.unifiedMorphObjectCount}
            </div>
            <div
              style={{
                fontSize: 10.5,
                color: 'var(--text-secondary)',
                marginTop: 4,
                lineHeight: 1.45,
              }}
            >
              <div>
                {t('pptxReport.kpi.morphSlides')}{' '}
                <strong>{report.morphTransitionSlideCount}</strong>
              </div>
              <div>
                {t('pptxReport.kpi.generatedTo')}{' '}
                <strong>{report.morphAnimationClipCount}</strong>
              </div>
              <div>
                {t('pptxReport.kpi.timingFx')}{' '}
                <strong>{report.timingAnimationClipCount}</strong>
              </div>
            </div>
          </div>

          {/* Card 3: SmartArt Decomposition */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11,
                color: 'var(--text-secondary)',
                marginBottom: 4,
              }}
            >
              <Network size={13} color="#34d399" />
              <span>{t('pptxReport.kpi.smartArt')}</span>
            </div>
            <div
              style={{ fontSize: 22, fontWeight: 700, color: '#34d399' }}
              data-testid="report-smartart-count"
            >
              {report.decomposedSmartArtCount}
            </div>
            <div
              style={{
                fontSize: 10.5,
                color: 'var(--text-secondary)',
                marginTop: 4,
                lineHeight: 1.45,
              }}
            >
              <div data-testid="report-smartart-element-count">
                {t('pptxReport.kpi.smartArtElements')}{' '}
                <strong>{report.decomposedSmartArtElementCount}</strong>
              </div>
              <div>{t('pptxReport.kpi.smartArtDesc')}</div>
            </div>
          </div>

          {/* Card 4: Objects, Media & Conversion Notices */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
            }}
            data-testid="report-object-asset-summary"
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11,
                color: 'var(--text-secondary)',
                marginBottom: 4,
              }}
            >
              <Layers size={13} color="#fbbf24" />
              <span>{t('pptxReport.kpi.elementsNotices')}</span>
            </div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>
              {report.totalSceneObjectCount}
            </div>
            <div
              style={{
                fontSize: 10.5,
                color: 'var(--text-secondary)',
                marginTop: 4,
                lineHeight: 1.45,
              }}
            >
              <div>
                {t('pptxReport.kpi.assets')}{' '}
                <strong>{report.totalAssetCount}</strong> /{' '}
                {t('pptxReport.kpi.audioClips')}{' '}
                <strong>{report.audioClipCount}</strong>
              </div>
              <div data-testid="report-approx-unsupported-counts">
                {t('pptxReport.kpi.approx')}{' '}
                <strong>{report.approximatedCount}</strong> /{' '}
                {t('pptxReport.kpi.unsupported')}{' '}
                <strong>{report.unsupportedCount}</strong>
              </div>
            </div>
          </div>
        </div>

        {/* Breakdown Badges for Object Types & Media Formats */}
        <div
          className="slv-row"
          style={{
            flexWrap: 'wrap',
            justifyContent: 'flex-start',
            gap: 6,
            padding: '6px 10px',
            borderRadius: 6,
            background: 'var(--bg-input)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            {t('pptxReport.objectsLabel')}
          </span>
          {Object.entries(report.objectCountsByType).map(([type, count]) => (
            <span key={type} className="slv-badge slv-badge-glass">
              {type}: {count}
            </span>
          ))}
          {Object.keys(report.mediaCountsByExtension).length > 0 && (
            <>
              <span
                style={{
                  fontSize: 11,
                  color: 'var(--text-secondary)',
                  marginLeft: 8,
                }}
              >
                {t('pptxReport.mediaLabel')}
              </span>
              {Object.entries(report.mediaCountsByExtension).map(([ext, count]) => (
                <span key={ext} className="slv-badge slv-badge-online">
                  {ext}: {count}
                </span>
              ))}
            </>
          )}
        </div>

        {/* Navigation Tabs & Search Filter */}
        <div
          className="slv-row"
          style={{ flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}
        >
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className={`slv-btn ${activeTab === 'notices' ? 'active' : ''}`}
              onClick={() => setActiveTab('notices')}
              data-testid="tab-report-notices"
            >
              {t('pptxReport.tab.notices', { count: report.notices.length })}
            </button>
            <button
              className={`slv-btn ${activeTab === 'slides' ? 'active' : ''}`}
              onClick={() => setActiveTab('slides')}
              data-testid="tab-report-slides"
            >
              {t('pptxReport.tab.slides', { count: report.slides.length })}
            </button>
            {report.smartArtSummaries.length > 0 && (
              <button
                className={`slv-btn ${activeTab === 'smartart' ? 'active' : ''}`}
                onClick={() => setActiveTab('smartart')}
                data-testid="tab-report-smartart"
              >
                {t('pptxReport.tab.smartart', {
                  count: report.smartArtSummaries.length,
                })}
              </button>
            )}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              minWidth: 210,
            }}
          >
            <Search size={13} color="var(--text-muted)" />
            <input
              className="slv-input"
              placeholder={t('pptxReport.searchPlaceholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="input-report-search"
            />
          </div>
        </div>

        {/* TAB 1: Conversion Notices (Approximated / Unsupported / Info) */}
        {activeTab === 'notices' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(
                [
                  ['all', t('pptxReport.filter.all', { count: report.notices.length })],
                  [
                    'approximated',
                    t('pptxReport.filter.approximated', {
                      count: report.approximatedCount,
                    }),
                  ],
                  [
                    'unsupported',
                    t('pptxReport.filter.unsupported', {
                      count: report.unsupportedCount,
                    }),
                  ],
                  ['info', t('pptxReport.filter.info', { count: infoCount })],
                ] as Array<[SeverityFilter, string]>
              ).map(([sev, label]) => (
                <button
                  key={sev}
                  className={`slv-btn ${severityFilter === sev ? 'active' : ''}`}
                  onClick={() => setSeverityFilter(sev)}
                  data-testid={`filter-report-severity-${sev}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div
              style={{
                maxHeight: 280,
                overflowY: 'auto',
                border: '1px solid var(--border-subtle)',
                borderRadius: 6,
                background: 'var(--bg-input)',
              }}
              data-testid="report-notices-list"
            >
              {filteredNotices.length === 0 ? (
                <div
                  style={{
                    padding: '22px 16px',
                    textAlign: 'center',
                    color: 'var(--text-secondary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                  data-testid="report-notices-empty"
                >
                  <CheckCircle2 size={15} color="var(--success)" />
                  <span>
                    {report.notices.length === 0
                      ? t('pptxReport.noticesEmptyNative')
                      : t('pptxReport.noticesEmptyFilter')}
                  </span>
                </div>
              ) : (
                filteredNotices.map((item) => {
                  const badgeStyle =
                    item.severity === 'unsupported'
                      ? 'slv-badge-offline'
                      : item.severity === 'approximated'
                        ? 'slv-badge-glass'
                        : 'slv-badge-online';
                  const sevLabel =
                    item.severity === 'unsupported'
                      ? t('pptxReport.sev.unsupported')
                      : item.severity === 'approximated'
                        ? t('pptxReport.sev.approximated')
                        : t('pptxReport.sev.info');

                  return (
                    <div
                      key={item.id}
                      style={{
                        padding: '8px 12px',
                        borderBottom: '1px solid var(--border-subtle)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}
                      data-testid="report-notice-row"
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            flexWrap: 'wrap',
                            marginBottom: 2,
                          }}
                        >
                          <span className={`slv-badge ${badgeStyle}`}>
                            {sevLabel}
                          </span>
                          <span className="slv-badge slv-badge-glass">
                            {t('pptxReport.slideNum', { num: item.slideNumber })}
                          </span>
                          <strong style={{ fontSize: 12 }}>
                            {item.elementName}
                          </strong>
                          <span
                            style={{
                              fontSize: 11,
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {item.sourceFeature} → {item.mappedTo}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: 'var(--text-muted)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {item.detail}
                        </div>
                      </div>
                      <button
                        className="slv-btn"
                        onClick={() =>
                          handleSeekToTime(
                            item.timelineTime,
                            t('pptxReport.slideNum', { num: item.slideNumber }),
                          )
                        }
                        title={t('pptxReport.seekSlideTitle')}
                      >
                        <Play size={11} />
                        <span>{formatTimelineSeconds(item.timelineTime)}</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 2: Per-Slide Timeline & AP / Auto-Advance Expansion Table */}
        {activeTab === 'slides' && (
          <div
            style={{
              maxHeight: 310,
              overflowY: 'auto',
              border: '1px solid var(--border-subtle)',
              borderRadius: 6,
              background: 'var(--bg-input)',
            }}
            data-testid="report-slides-list"
          >
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 11.5,
              }}
            >
              <thead>
                <tr
                  style={{
                    background: 'var(--bg-elevated)',
                    textAlign: 'left',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <th style={{ padding: '6px 10px' }}>{t('pptxReport.col.slide')}</th>
                  <th style={{ padding: '6px 10px' }}>{t('pptxReport.col.range')}</th>
                  <th style={{ padding: '6px 10px' }}>{t('pptxReport.col.transition')}</th>
                  <th style={{ padding: '6px 10px' }}>{t('pptxReport.col.progression')}</th>
                  <th style={{ padding: '6px 10px' }}>{t('pptxReport.col.morph')}</th>
                  <th style={{ padding: '6px 10px' }}>{t('pptxReport.col.newObjects')}</th>
                  <th style={{ padding: '6px 10px' }}>{t('pptxReport.col.audioAnims')}</th>
                  <th style={{ padding: '6px 10px' }}>{t('pptxReport.col.jump')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredSlides.map((s) => (
                  <tr
                    key={s.slideNumber}
                    style={{ borderBottom: '1px solid var(--border-subtle)' }}
                    data-testid={`report-slide-row-${s.slideNumber}`}
                  >
                    <td style={{ padding: '6px 10px', fontWeight: 600 }}>
                      #{s.slideNumber}
                    </td>
                    <td style={{ padding: '6px 10px', fontFamily: 'monospace' }}>
                      {formatTimelineSeconds(s.startTime)} →{' '}
                      {formatTimelineSeconds(s.endTime)}
                    </td>
                    <td style={{ padding: '6px 10px' }}>
                      {s.transitionType === 'morph' ? (
                        <span className="slv-badge slv-badge-glass">
                          Morph ({s.transitionDuration.toFixed(2)}s)
                        </span>
                      ) : s.transitionType !== 'none' ? (
                        <span className="slv-badge slv-badge-glass">
                          {s.transitionType} ({s.transitionDuration.toFixed(2)}s)
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>
                          {t('pptxReport.cut')}
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '6px 10px' }}>
                      {s.autoAdvance ? (
                        <span className="slv-badge slv-badge-online">
                          {t('pptxReport.autoAdvanceBadge')}
                        </span>
                      ) : (
                        <span className="slv-badge slv-badge-glass">
                          {t('pptxReport.apStopBadge')}
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '6px 10px' }}>
                      {s.unifiedMorphCount > 0 ? (
                        <strong style={{ color: '#c084fc' }}>
                          {s.unifiedMorphCount}
                        </strong>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>0</span>
                      )}
                    </td>
                    <td style={{ padding: '6px 10px' }}>{s.createdObjectCount}</td>
                    <td style={{ padding: '6px 10px' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        {s.audioClipCount > 0 && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 2,
                              color: '#34d399',
                            }}
                          >
                            <Volume2 size={11} />
                            {s.audioClipCount}
                          </span>
                        )}
                        {s.timingAnimationCount > 0 && (
                          <span>{s.timingAnimationCount} fx</span>
                        )}
                        {s.audioClipCount === 0 &&
                          s.timingAnimationCount === 0 && (
                            <span style={{ color: 'var(--text-muted)' }}>-</span>
                          )}
                      </span>
                    </td>
                    <td style={{ padding: '6px 10px' }}>
                      <button
                        className="slv-btn"
                        onClick={() =>
                          handleSeekToTime(
                            s.bodyStartTime,
                            t('pptxReport.slideNum', { num: s.slideNumber }),
                          )
                        }
                        data-testid={`btn-report-seek-slide-${s.slideNumber}`}
                      >
                        <Play size={11} />
                        <span>{t('pptxReport.seekBtn')}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 3: SmartArt Decomposition Breakdown */}
        {activeTab === 'smartart' && (
          <div
            style={{
              maxHeight: 280,
              overflowY: 'auto',
              border: '1px solid var(--border-subtle)',
              borderRadius: 6,
              background: 'var(--bg-input)',
            }}
            data-testid="report-smartart-list"
          >
            {report.smartArtSummaries.map((sa, idx) => (
              <div
                key={`${sa.slideNumber}_${idx}`}
                style={{
                  padding: '9px 12px',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="slv-badge slv-badge-online">
                      {t('pptxReport.slideNum', { num: sa.slideNumber })}
                    </span>
                    <strong>{sa.diagramName}</strong>
                    <span className="slv-badge slv-badge-glass">
                      {sa.sourceMode === 'drawingXml'
                        ? 'dsp:drawing Vector Tree'
                        : 'dgm:dataModel Topological Layout'}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: 'var(--text-secondary)',
                      marginTop: 3,
                    }}
                  >
                    {t('pptxReport.saShapes')}{' '}
                    <strong>{sa.generatedShapeCount}</strong> /{' '}
                    {t('pptxReport.saTexts')}{' '}
                    <strong>{sa.generatedTextCount}</strong> /{' '}
                    {t('pptxReport.saConnectors')}{' '}
                    <strong>{sa.generatedConnectorCount}</strong>
                  </div>
                </div>
                <button
                  className="slv-btn"
                  onClick={() =>
                    handleSeekToTime(
                      sa.timelineTime,
                      t('pptxReport.slideNum', { num: sa.slideNumber }),
                    )
                  }
                >
                  <Play size={11} />
                  <span>{formatTimelineSeconds(sa.timelineTime)}</span>
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Footer Info Note */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 11,
            color: 'var(--text-secondary)',
          }}
        >
          {report.unsupportedCount > 0 ? (
            <AlertTriangle size={13} color="#f59e0b" />
          ) : (
            <Info size={13} color="var(--accent)" />
          )}
          <span>{t('pptxReport.footerNote')}</span>
        </div>
      </div>

      <div className="slv-modal-footer">
        <button
          className="slv-btn slv-btn-primary"
          onClick={onClose}
          data-testid="btn-done-pptx-report"
        >
          {t('pptxReport.startEditing')}
        </button>
      </div>
    </div>
  );
};
