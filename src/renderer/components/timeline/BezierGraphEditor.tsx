import React, { useRef } from 'react';
import { Download, Sparkles, Upload } from 'lucide-react';
import { BezierEasingSpec } from '@shared/schema/project';
import {
  buildEasingPresetExchange,
  createCustomEasingPreset,
  parsePresetExchangeJson,
  serializePresetExchangeJson,
} from '@shared/schema/presets';
import {
  createEasingFromPreset,
  evaluateEasing,
} from '@shared/math/easing';
import { ScrubNumberInput } from '@renderer/components/common/ScrubNumberInput';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { TranslationKey, useI18n } from '@renderer/i18n';

export interface BezierGraphEditorProps {
  easing: BezierEasingSpec;
  onChange: (next: BezierEasingSpec, transactionKey?: string) => void;
}

const PRESET_LIST: Array<{
  id: Exclude<BezierEasingSpec['preset'], 'custom'>;
  labelKey: TranslationKey;
}> = [
  { id: 'linear', labelKey: 'bezier.linear' },
  { id: 'easeInOut', labelKey: 'bezier.easeInOut' },
  { id: 'easeOut', labelKey: 'bezier.easeOut' },
  { id: 'easeIn', labelKey: 'bezier.easeIn' },
  { id: 'spring', labelKey: 'bezier.spring' },
  { id: 'bounce', labelKey: 'bezier.bounce' },
];

const SVG_W = 196;
const SVG_H = 126;
const PAD_X = 18;
const PAD_Y = 24;
const PLOT_W = SVG_W - PAD_X * 2;
const PLOT_H = SVG_H - PAD_Y * 2;

function normToSvg(nx: number, ny: number): { sx: number; sy: number } {
  return {
    sx: PAD_X + nx * PLOT_W,
    sy: PAD_Y + (1 - ny) * PLOT_H,
  };
}

export const BezierGraphEditor: React.FC<BezierGraphEditorProps> = ({
  easing,
  onChange,
}) => {
  const { t } = useI18n();
  const svgRef = useRef<SVGSVGElement | null>(null);

  const samplePoints: string[] = [];
  const samples = 56;
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    const y = evaluateEasing(easing, u);
    const pt = normToSvg(u, y);
    samplePoints.push(`${pt.sx.toFixed(2)},${pt.sy.toFixed(2)}`);
  }

  const p0 = normToSvg(0, 0);
  const p1 = normToSvg(easing.x1, easing.y1);
  const p2 = normToSvg(easing.x2, easing.y2);
  const p3 = normToSvg(1, 1);

  const startHandleDrag = (
    e: React.PointerEvent<SVGCircleElement>,
    handle: 'p1' | 'p2',
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const txKey = `bezier_handle_${handle}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const updateFromPointer = (clientX: number, clientY: number): void => {
      const rect = svgEl.getBoundingClientRect();
      const scaleX = SVG_W / Math.max(1, rect.width);
      const scaleY = SVG_H / Math.max(1, rect.height);
      const localSvgX = (clientX - rect.left) * scaleX;
      const localSvgY = (clientY - rect.top) * scaleY;

      const nx = Math.max(
        0,
        Math.min(1, Math.round(((localSvgX - PAD_X) / PLOT_W) * 100) / 100),
      );
      const ny = Math.max(
        -0.75,
        Math.min(
          1.75,
          Math.round((1 - (localSvgY - PAD_Y) / PLOT_H) * 100) / 100,
        ),
      );

      if (handle === 'p1') {
        onChange(
          {
            ...easing,
            preset: 'custom',
            x1: nx,
            y1: ny,
          },
          txKey,
        );
      } else {
        onChange(
          {
            ...easing,
            preset: 'custom',
            x2: nx,
            y2: ny,
          },
          txKey,
        );
      }
    };

    const onMove = (ev: PointerEvent): void => {
      updateFromPointer(ev.clientX, ev.clientY);
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      style={{
        display: 'flex',
        gap: 10,
        alignItems: 'stretch',
      }}
      data-testid="bezier-graph-editor"
    >
      {/* Interactive SVG Curve Canvas */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        style={{
          width: SVG_W,
          height: SVG_H,
          flexShrink: 0,
          background: 'var(--bg-input)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 6,
          touchAction: 'none',
        }}
        data-testid="bezier-graph-svg"
      >
        {/* Plot box [0,0]..[1,1] */}
        <rect
          x={PAD_X}
          y={PAD_Y}
          width={PLOT_W}
          height={PLOT_H}
          fill="none"
          stroke="var(--border-subtle)"
          strokeDasharray="3 3"
        />
        {/* Diagonal linear reference */}
        <line
          x1={p0.sx}
          y1={p0.sy}
          x2={p3.sx}
          y2={p3.sy}
          stroke="var(--border-strong)"
          strokeWidth={1}
          strokeDasharray="2 3"
        />

        {/* Handle Tangent Lines */}
        <line
          x1={p0.sx}
          y1={p0.sy}
          x2={p1.sx}
          y2={p1.sy}
          stroke="#f59e0b"
          strokeWidth={1.3}
        />
        <line
          x1={p3.sx}
          y1={p3.sy}
          x2={p2.sx}
          y2={p2.sy}
          stroke="#a855f7"
          strokeWidth={1.3}
        />

        {/* Sampled Easing Trajectory */}
        <polyline
          fill="none"
          stroke="var(--accent)"
          strokeWidth={2.2}
          points={samplePoints.join(' ')}
        />

        {/* Endpoints (0,0) and (1,1) */}
        <circle cx={p0.sx} cy={p0.sy} r={3} fill="var(--text-primary)" />
        <circle cx={p3.sx} cy={p3.sy} r={3} fill="var(--text-primary)" />

        {/* Draggable Control Handle P1 */}
        <circle
          cx={p1.sx}
          cy={p1.sy}
          r={5.5}
          fill="#f59e0b"
          stroke="#ffffff"
          strokeWidth={1.4}
          style={{ cursor: 'grab' }}
          onPointerDown={(e) => startHandleDrag(e, 'p1')}
          data-testid="bezier-handle-p1"
        />

        {/* Draggable Control Handle P2 */}
        <circle
          cx={p2.sx}
          cy={p2.sy}
          r={5.5}
          fill="#a855f7"
          stroke="#ffffff"
          strokeWidth={1.4}
          style={{ cursor: 'grab' }}
          onPointerDown={(e) => startHandleDrag(e, 'p2')}
          data-testid="bezier-handle-p2"
        />
      </svg>

      {/* Presets & Numeric Handle Controls */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: 5,
          minWidth: 185,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 4,
          }}
        >
          {PRESET_LIST.map((p) => (
            <button
              key={p.id}
              className={`slv-btn ${easing.preset === p.id ? 'active' : ''}`}
              style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
              onClick={() => onChange(createEasingFromPreset(p.id))}
              data-testid={`btn-easing-preset-${p.id}`}
            >
              {t(p.labelKey)}
            </button>
          ))}
        </div>

        <div className="slv-grid-2">
          <ScrubNumberInput
            label="X1"
            value={easing.x1}
            min={0}
            max={1}
            step={0.02}
            decimals={2}
            onChange={(x1, tx) =>
              onChange({ ...easing, preset: 'custom', x1 }, tx)
            }
            testId="scrub-bezier-x1"
          />
          <ScrubNumberInput
            label="Y1"
            value={easing.y1}
            min={-0.75}
            max={1.75}
            step={0.02}
            decimals={2}
            onChange={(y1, tx) =>
              onChange({ ...easing, preset: 'custom', y1 }, tx)
            }
            testId="scrub-bezier-y1"
          />
          <ScrubNumberInput
            label="X2"
            value={easing.x2}
            min={0}
            max={1}
            step={0.02}
            decimals={2}
            onChange={(x2, tx) =>
              onChange({ ...easing, preset: 'custom', x2 }, tx)
            }
            testId="scrub-bezier-x2"
          />
          <ScrubNumberInput
            label="Y2"
            value={easing.y2}
            min={-0.75}
            max={1.75}
            step={0.02}
            decimals={2}
            onChange={(y2, tx) =>
              onChange({ ...easing, preset: 'custom', y2 }, tx)
            }
            testId="scrub-bezier-y2"
          />
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className="slv-btn"
            style={{ flex: 1, height: 22, padding: '0 6px', fontSize: 10 }}
            title={t('bezier.saveTitle')}
            onClick={() => {
              const label = `Easing (${easing.x1.toFixed(2)}, ${easing.y1.toFixed(2)}, ${easing.x2.toFixed(2)}, ${easing.y2.toFixed(2)})`;
              const saved = useProjectStore
                .getState()
                .saveCustomEasingPreset(label, easing);
              useUIStore
                .getState()
                .setStatusMessage(
                  t('status.easingSaved', { name: saved.name }),
                );
            }}
            data-testid="btn-bezier-save-preset"
          >
            <Sparkles size={10} />
            <span>{t('common.save')}</span>
          </button>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 22, minWidth: 24, padding: 0 }}
            title={t('bezier.exportTitle')}
            onClick={() => {
              if (!window.slivieApi) return;
              const prs = createCustomEasingPreset(
                `Easing_${easing.preset}`,
                easing,
              );
              const jsonContent = serializePresetExchangeJson(
                buildEasingPresetExchange(prs),
              );
              void window.slivieApi
                .exportJsonPresetFile({
                  suggestedName: `easing_${easing.preset}`,
                  jsonContent,
                })
                .then((res) => {
                  if (!res.canceled && res.filePath) {
                    useUIStore
                      .getState()
                      .setStatusMessage(
                        t('status.easingExported', { path: res.filePath }),
                      );
                  }
                });
            }}
            data-testid="btn-bezier-export-json"
          >
            <Download size={10} />
          </button>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 22, minWidth: 24, padding: 0 }}
            title={t('bezier.importTitle')}
            onClick={() => {
              if (!window.slivieApi) return;
              void window.slivieApi.importJsonPresetFile().then((res) => {
                if (res.canceled || res.error || !res.jsonContent) return;
                try {
                  const parsed = parsePresetExchangeJson(res.jsonContent);
                  if (parsed.easingPresets.length > 0) {
                    onChange(parsed.easingPresets[0].easing);
                    useProjectStore
                      .getState()
                      .importPresetJsonText(res.jsonContent);
                    useUIStore
                      .getState()
                      .setStatusMessage(
                        t('status.easingImported', {
                          name: parsed.easingPresets[0].name,
                        }),
                      );
                  }
                } catch (err) {
                  useUIStore.getState().setStatusMessage(
                    t('status.easingImportFailed', {
                      error: err instanceof Error ? err.message : String(err),
                    }),
                  );
                }
              });
            }}
            data-testid="btn-bezier-import-json"
          >
            <Upload size={10} />
          </button>
        </div>
      </div>
    </div>
  );
};
