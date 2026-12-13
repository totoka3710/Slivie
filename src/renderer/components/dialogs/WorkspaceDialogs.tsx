import React, { useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  Copy,
  FolderSearch,
  Link2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { ScrubNumberInput } from '@renderer/components/common/ScrubNumberInput';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import {
  FillSpec,
  getDefaultChartTableData,
} from '@shared/schema/project';
import {
  parseTabularText,
  serializeTableToTsv,
} from '@renderer/engine/webgl/renderers/ChartRenderer';
import { PptxImportReportModal } from './PptxImportReportModal';
import { ExportDialogModal } from './ExportDialogModal';

export const WorkspaceDialogs: React.FC = () => {
  const activeDialog = useUIStore((s) => s.activeDialog);
  const close = (): void => useUIStore.getState().openDialog(null);

  if (!activeDialog) return null;

  return (
    <div
      className="slv-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      data-testid="modal-backdrop"
    >
      {activeDialog === 'projectSettings' && (
        <ProjectSettingsModal onClose={close} />
      )}
      {activeDialog === 'backgroundFormat' && (
        <BackgroundFormatModal onClose={close} />
      )}
      {activeDialog === 'relinkMedia' && <RelinkMediaModal onClose={close} />}
      {activeDialog === 'savePreset' && <SavePresetModal onClose={close} />}
      {activeDialog === 'chartDataEditor' && (
        <ChartDataEditorModal onClose={close} />
      )}
      {activeDialog === 'pptxImportReport' && (
        <PptxImportReportModal onClose={close} />
      )}
      {activeDialog === 'exportProject' && (
        <ExportDialogModal onClose={close} />
      )}
    </div>
  );
};

const ProjectSettingsModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const project = useProjectStore((s) => s.project);
  const [name, setName] = useState(project.meta.name);
  const [width, setWidth] = useState(project.settings.width);
  const [height, setHeight] = useState(project.settings.height);
  const [fps, setFps] = useState(project.settings.fps);
  const [duration, setDuration] = useState(project.settings.duration);
  const [gridSize, setGridSize] = useState(project.settings.gridSize);
  const [fastForwardMultiplier, setFastForwardMultiplier] = useState(
    project.settings.fastForwardMultiplier ?? 4,
  );

  const applyResolutionPreset = (w: number, h: number): void => {
    setWidth(w);
    setHeight(h);
  };

  const handleSave = (): void => {
    const store = useProjectStore.getState();
    store.setProjectName(name);
    store.updateSettings({
      width: Math.max(64, Math.round(width)),
      height: Math.max(64, Math.round(height)),
      fps: Math.max(1, Math.min(240, Math.round(fps))),
      duration: Math.max(1, duration),
      gridSize: Math.max(8, Math.round(gridSize)),
      fastForwardMultiplier: Math.max(1.5, Math.min(16, fastForwardMultiplier)),
    });
    useUIStore.getState().requestViewportFit();
    onClose();
  };

  return (
    <div className="slv-modal" data-testid="dialog-project-settings">
      <div className="slv-pane-header">
        <span className="slv-pane-title">Project Settings</span>
        <button className="slv-btn slv-btn-icon" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="slv-modal-body">
        <div>
          <div style={{ marginBottom: 4, color: 'var(--text-secondary)' }}>
            Project Name
          </div>
          <input
            className="slv-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-testid="input-project-name"
          />
        </div>

        <div>
          <div style={{ marginBottom: 4, color: 'var(--text-secondary)' }}>
            Canvas Resolution Presets
          </div>
          <div className="slv-row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
            <button
              className="slv-btn"
              onClick={() => applyResolutionPreset(1920, 1080)}
              data-testid="preset-res-1080p"
            >
              FHD 1920×1080 (16:9)
            </button>
            <button
              className="slv-btn"
              onClick={() => applyResolutionPreset(3840, 2160)}
              data-testid="preset-res-4k"
            >
              4K 3840×2160 (16:9)
            </button>
            <button
              className="slv-btn"
              onClick={() => applyResolutionPreset(1280, 720)}
            >
              HD 1280×720
            </button>
            <button
              className="slv-btn"
              onClick={() => applyResolutionPreset(1080, 1080)}
            >
              Square 1080×1080
            </button>
          </div>
        </div>

        <div className="slv-grid-2">
          <ScrubNumberInput
            label="Width"
            value={width}
            min={64}
            max={8192}
            step={10}
            decimals={0}
            unit="px"
            onChange={(v) => setWidth(v)}
            testId="scrub-project-width"
          />
          <ScrubNumberInput
            label="Height"
            value={height}
            min={64}
            max={8192}
            step={10}
            decimals={0}
            unit="px"
            onChange={(v) => setHeight(v)}
            testId="scrub-project-height"
          />
          <ScrubNumberInput
            label="FPS"
            value={fps}
            min={12}
            max={240}
            step={1}
            decimals={0}
            onChange={(v) => setFps(v)}
            testId="scrub-project-fps"
          />
          <ScrubNumberInput
            label="Duration"
            value={duration}
            min={1}
            max={3600}
            step={0.5}
            decimals={1}
            unit="s"
            onChange={(v) => setDuration(v)}
            testId="scrub-project-duration"
          />
        </div>

        <div className="slv-grid-2">
          <ScrubNumberInput
            label="Grid Size"
            value={gridSize}
            min={8}
            max={512}
            step={4}
            decimals={0}
            unit="px"
            onChange={(v) => setGridSize(v)}
          />
          <ScrubNumberInput
            label="FF Speed"
            value={fastForwardMultiplier}
            min={1.5}
            max={16}
            step={0.5}
            decimals={1}
            unit="x"
            onChange={(v) => setFastForwardMultiplier(v)}
            testId="scrub-project-ff-multiplier"
          />
        </div>
      </div>
      <div className="slv-modal-footer">
        <button className="slv-btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="slv-btn slv-btn-primary"
          onClick={handleSave}
          data-testid="btn-apply-project-settings"
        >
          Apply Settings
        </button>
      </div>
    </div>
  );
};

const BackgroundFormatModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const bg = useProjectStore((s) => s.project.settings.background);

  const setFill = (next: FillSpec, txKey?: string): void => {
    useProjectStore.getState().setBackgroundFill(next, txKey);
  };

  const switchMode = (type: 'solid' | 'linearGradient' | 'radialGradient'): void => {
    if (type === 'solid') {
      setFill({ type: 'solid', color: '#0f172a', opacity: 1 });
    } else if (type === 'linearGradient') {
      setFill({
        type: 'linearGradient',
        angle: 135,
        stops: [
          { offset: 0, color: '#0f172a', opacity: 1 },
          { offset: 1, color: '#0f766e', opacity: 1 },
        ],
      });
    } else {
      setFill({
        type: 'radialGradient',
        centerX: 0.5,
        centerY: 0.5,
        radius: 0.75,
        stops: [
          { offset: 0, color: '#1e3a8a', opacity: 1 },
          { offset: 1, color: '#090d16', opacity: 1 },
        ],
      });
    }
  };

  return (
    <div className="slv-modal" data-testid="dialog-background-format">
      <div className="slv-pane-header">
        <span className="slv-pane-title">Canvas Background Format</span>
        <button className="slv-btn slv-btn-icon" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="slv-modal-body">
        <div className="slv-row">
          <span>Fill Type</span>
          <select
            className="slv-select"
            value={bg.type === 'none' ? 'solid' : bg.type}
            onChange={(e) =>
              switchMode(
                e.target.value as 'solid' | 'linearGradient' | 'radialGradient',
              )
            }
            data-testid="select-bg-fill-type"
          >
            <option value="solid">Solid Color</option>
            <option value="linearGradient">Linear Gradient</option>
            <option value="radialGradient">Radial Gradient</option>
          </select>
        </div>

        {bg.type === 'solid' && (
          <div className="slv-row">
            <span>Background Color</span>
            <input
              type="color"
              value={bg.color}
              onChange={(e) =>
                setFill({ ...bg, color: e.target.value }, 'bg_color')
              }
              data-testid="input-bg-solid-color"
            />
          </div>
        )}

        {(bg.type === 'linearGradient' || bg.type === 'radialGradient') && (
          <>
            {bg.type === 'linearGradient' && (
              <ScrubNumberInput
                label="Angle"
                value={bg.angle}
                min={0}
                max={360}
                step={1}
                unit="°"
                onChange={(angle, tx) => setFill({ ...bg, angle }, tx)}
              />
            )}
            {bg.stops.map((stop, idx) => (
              <div key={idx} className="slv-row">
                <span>Stop {idx + 1}</span>
                <input
                  type="color"
                  value={stop.color}
                  onChange={(e) => {
                    const nextStops = bg.stops.map((s, i) =>
                      i === idx ? { ...s, color: e.target.value } : s,
                    );
                    setFill({ ...bg, stops: nextStops }, `bg_stop_${idx}`);
                  }}
                />
                <div style={{ width: 140 }}>
                  <ScrubNumberInput
                    label="Pos"
                    value={Math.round(stop.offset * 100)}
                    min={0}
                    max={100}
                    step={1}
                    decimals={0}
                    unit="%"
                    onChange={(pct, tx) => {
                      const nextStops = bg.stops.map((s, i) =>
                        i === idx ? { ...s, offset: pct / 100 } : s,
                      );
                      setFill({ ...bg, stops: nextStops }, tx);
                    }}
                  />
                </div>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="slv-modal-footer">
        <button
          className="slv-btn slv-btn-primary"
          onClick={onClose}
          data-testid="btn-close-bg-format"
        >
          Done
        </button>
      </div>
    </div>
  );
};

const RelinkMediaModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const project = useProjectStore((s) => s.project);
  const currentFilePath = useProjectStore((s) => s.currentFilePath);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);
  const [feedback, setFeedback] = useState('');

  const assets = Object.values(project.assets);
  const missingIds = assets
    .filter((a) => !assetStatuses[a.id]?.online)
    .map((a) => a.id);

  const handleBatchRelink = async (): Promise<void> => {
    if (!window.slivieApi || missingIds.length === 0) return;
    const res = await window.slivieApi.relinkMissingAssetsByFolder({
      project,
      missingAssetIds: missingIds,
      currentProjectPath: currentFilePath,
    });
    if (res.canceled) return;
    useProjectStore
      .getState()
      .applyRelinkedAssets(res.updatedAssets, res.assetStatuses);
    setFeedback(`Relinked ${res.relinkedIds.length} of ${missingIds.length} missing file(s).`);
  };

  const handleSingleRelink = async (assetId: string): Promise<void> => {
    if (!window.slivieApi) return;
    const res = await window.slivieApi.relinkSingleAsset({
      project,
      assetId,
      currentProjectPath: currentFilePath,
    });
    if (res.canceled) return;
    useProjectStore
      .getState()
      .applyRelinkedAssets(res.updatedAssets, res.assetStatuses);
    setFeedback(
      res.relinkedIds.length > 0
        ? 'Asset successfully relinked.'
        : 'Could not relink selected file.',
    );
  };

  return (
    <div className="slv-modal" style={{ width: 580 }} data-testid="dialog-relink-media">
      <div className="slv-pane-header">
        <span className="slv-pane-title">Relink Media Assets</span>
        <button className="slv-btn slv-btn-icon" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="slv-modal-body">
        <div className="slv-row">
          <div>
            <strong>Missing Media: {missingIds.length}</strong> / Total:{' '}
            {assets.length}
          </div>
          <button
            className="slv-btn slv-btn-primary"
            disabled={missingIds.length === 0}
            onClick={handleBatchRelink}
            data-testid="btn-batch-relink-folder"
          >
            <FolderSearch size={14} />
            <span>Batch Relink from Folder...</span>
          </button>
        </div>

        {feedback && (
          <div
            style={{
              padding: '6px 10px',
              borderRadius: 5,
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
            }}
          >
            {feedback}
          </div>
        )}

        {assets.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', padding: '16px 0' }}>
            This project does not reference any external media files.
          </div>
        ) : (
          assets.map((asset) => {
            const st = assetStatuses[asset.id];
            const online = Boolean(st?.online);
            return (
              <div
                key={asset.id}
                className="slv-row"
                style={{
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ flex: 1, overflow: 'hidden' }}>
                  <div className="slv-row" style={{ justifyContent: 'flex-start' }}>
                    <strong>{asset.name}</strong>
                    <span
                      className={`slv-badge ${
                        online ? 'slv-badge-online' : 'slv-badge-offline'
                      }`}
                    >
                      {online ? 'ONLINE' : 'MEDIA OFFLINE'}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 10.5,
                      color: 'var(--text-secondary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {st?.resolvedPath || asset.absolutePath}
                  </div>
                </div>
                {online ? (
                  <CheckCircle2 size={16} color="var(--success)" />
                ) : (
                  <button
                    className="slv-btn"
                    onClick={() => handleSingleRelink(asset.id)}
                    data-testid={`btn-relink-single-${asset.id}`}
                  >
                    <Link2 size={13} />
                    <span>Locate...</span>
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
      <div className="slv-modal-footer">
        <button className="slv-btn slv-btn-primary" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
};

const SavePresetModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const project = useProjectStore((s) => s.project);
  const selectedIds = useUIStore((s) => s.selectedObjectIds);
  const targetObj = selectedIds[0] ? project.objects[selectedIds[0]] : undefined;
  const [presetName, setPresetName] = useState(
    targetObj ? `${targetObj.name} Glass` : 'My Liquid Glass',
  );

  const handleSave = (): void => {
    if (!targetObj) {
      onClose();
      return;
    }
    const created = useProjectStore
      .getState()
      .saveCustomPreset(presetName, targetObj.material);
    useUIStore
      .getState()
      .setStatusMessage(`Saved custom preset "${created.name}" to My Presets`);
    onClose();
  };

  return (
    <div className="slv-modal" style={{ width: 400 }} data-testid="dialog-save-preset">
      <div className="slv-pane-header">
        <span className="slv-pane-title">Save to My Presets</span>
        <button className="slv-btn slv-btn-icon" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="slv-modal-body">
        <div style={{ color: 'var(--text-secondary)' }}>
          Preset Name (shared across all projects)
        </div>
        <input
          className="slv-input"
          value={presetName}
          onChange={(e) => setPresetName(e.target.value)}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSave();
          }}
          data-testid="input-preset-name"
        />
      </div>
      <div className="slv-modal-footer">
        <button className="slv-btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="slv-btn slv-btn-primary"
          onClick={handleSave}
          data-testid="btn-confirm-save-preset"
        >
          Save Preset
        </button>
      </div>
    </div>
  );
};

const ChartDataEditorModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const project = useProjectStore((s) => s.project);
  const selectedIds = useUIStore((s) => s.selectedObjectIds);
  const targetObj = selectedIds[0] ? project.objects[selectedIds[0]] : undefined;
  const chartObj = targetObj?.type === 'chart' ? targetObj : undefined;

  const [rows, setRows] = useState<Array<Array<string | number>>>(() =>
    chartObj
      ? chartObj.tableData.map((r) => [...r])
      : [
          ['Category', 'Series 1'],
          ['A', 10],
          ['B', 20],
        ],
  );
  const [pasteBox, setPasteBox] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  if (!chartObj) {
    return (
      <div className="slv-modal" data-testid="dialog-chart-data-editor">
        <div className="slv-pane-header">
          <span className="slv-pane-title">Chart Data Table Editor</span>
          <button className="slv-btn slv-btn-icon" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
        <div className="slv-modal-body">
          No chart object is currently selected.
        </div>
        <div className="slv-modal-footer">
          <button className="slv-btn slv-btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  }

  const colCount = Math.max(2, rows[0]?.length ?? 2);

  const updateCell = (rIdx: number, cIdx: number, raw: string): void => {
    setRows((prev) =>
      prev.map((row, r) =>
        r !== rIdx
          ? row
          : row.map((cell, c) => {
              if (c !== cIdx) return cell;
              if (rIdx === 0) return raw;
              const cleaned = raw.trim().replace(/,/g, '');
              if (
                cleaned.length > 0 &&
                /^[+-]?(\d+\.?\d*|\.\d+)$/.test(cleaned)
              ) {
                return Number(cleaned);
              }
              return raw;
            }),
      ),
    );
  };

  const addRow = (): void => {
    setRows((prev) => {
      const next = prev.map((r) => [...r]);
      const newRow: Array<string | number> = [`Row ${prev.length}`];
      for (let c = 1; c < colCount; c++) newRow.push(0);
      next.push(newRow);
      return next;
    });
  };

  const removeLastRow = (): void => {
    setRows((prev) => (prev.length > 2 ? prev.slice(0, -1) : prev));
  };

  const addCol = (): void => {
    setRows((prev) =>
      prev.map((row, rIdx) => [
        ...row,
        rIdx === 0 ? `Series ${colCount}` : 0,
      ]),
    );
  };

  const removeLastCol = (): void => {
    if (colCount <= 2) return;
    setRows((prev) => prev.map((row) => row.slice(0, -1)));
  };

  const applyPastedText = (text: string): void => {
    const parsed = parseTabularText(text);
    if (parsed.length >= 2 && parsed[0].length >= 2) {
      setRows(parsed);
      setPasteBox('');
      setStatusMsg(
        `Imported ${parsed.length} rows × ${parsed[0].length} columns from TSV/CSV.`,
      );
    } else {
      setStatusMsg('Paste at least 2 rows and 2 columns (TSV or CSV).');
    }
  };

  const handleCopyTsv = async (): Promise<void> => {
    const tsv = serializeTableToTsv(rows);
    try {
      await navigator.clipboard.writeText(tsv);
      setStatusMsg('Copied table as Excel-compatible TSV.');
    } catch {
      setPasteBox(tsv);
      setStatusMsg('Placed TSV in text box for manual copy.');
    }
  };

  const handleApply = (): void => {
    useProjectStore
      .getState()
      .updateChartProps(chartObj.id, { tableData: rows });
    useUIStore
      .getState()
      .setStatusMessage(
        `Updated chart table (${rows.length}×${rows[0]?.length ?? 0})`,
      );
    onClose();
  };

  return (
    <div
      className="slv-modal"
      style={{ width: 720 }}
      data-testid="dialog-chart-data-editor"
    >
      <div className="slv-pane-header">
        <span className="slv-pane-title">
          Mini Table Editor — {chartObj.name} ({chartObj.chartType})
        </span>
        <button className="slv-btn slv-btn-icon" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="slv-modal-body">
        {/* Table Structural Toolbar */}
        <div
          className="slv-row"
          style={{ flexWrap: 'wrap', justifyContent: 'flex-start', gap: 6 }}
        >
          <button
            className="slv-btn"
            onClick={addRow}
            data-testid="btn-table-add-row"
          >
            <Plus size={12} />
            <span>Row</span>
          </button>
          <button
            className="slv-btn"
            onClick={removeLastRow}
            disabled={rows.length <= 2}
            data-testid="btn-table-del-row"
          >
            <Trash2 size={12} />
            <span>Row</span>
          </button>
          <button
            className="slv-btn"
            onClick={addCol}
            data-testid="btn-table-add-col"
          >
            <Plus size={12} />
            <span>Col</span>
          </button>
          <button
            className="slv-btn"
            onClick={removeLastCol}
            disabled={colCount <= 2}
            data-testid="btn-table-del-col"
          >
            <Trash2 size={12} />
            <span>Col</span>
          </button>
          <button
            className="slv-btn"
            onClick={() => {
              setRows(getDefaultChartTableData(chartObj.chartType));
              setStatusMsg(`Loaded sample data for ${chartObj.chartType}.`);
            }}
            data-testid="btn-table-load-sample"
          >
            Sample Data
          </button>
          <button
            className="slv-btn"
            onClick={() => void handleCopyTsv()}
            data-testid="btn-table-copy-tsv"
          >
            <Copy size={12} />
            <span>Copy TSV</span>
          </button>
        </div>

        {/* Editable Spreadsheet Grid (supports direct Excel Ctrl+V paste) */}
        <div
          style={{
            overflow: 'auto',
            maxHeight: 260,
            border: '1px solid var(--border-subtle)',
            borderRadius: 6,
            background: 'var(--bg-input)',
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text');
            if (text && (text.includes('\t') || text.includes('\n'))) {
              e.preventDefault();
              applyPastedText(text);
            }
          }}
        >
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              fontSize: 11.5,
            }}
            data-testid="chart-mini-table"
          >
            <tbody>
              {rows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  style={{
                    background:
                      rIdx === 0 ? 'var(--bg-pane-header)' : 'transparent',
                  }}
                >
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      style={{
                        border: '1px solid var(--border-subtle)',
                        padding: 0,
                        minWidth: 82,
                      }}
                    >
                      <input
                        className="slv-input"
                        style={{
                          border: 'none',
                          borderRadius: 0,
                          background: 'transparent',
                          fontWeight: rIdx === 0 || cIdx === 0 ? 600 : 400,
                          textAlign:
                            rIdx > 0 && cIdx > 0 ? 'right' : 'left',
                        }}
                        value={String(cell ?? '')}
                        onChange={(e) => updateCell(rIdx, cIdx, e.target.value)}
                        data-testid={`chart-cell-${rIdx}-${cIdx}`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Dedicated Excel TSV / CSV Paste Box */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            Paste Excel TSV (Tab-separated) or CSV directly:
          </div>
          <textarea
            className="slv-input"
            rows={3}
            style={{
              height: 'auto',
              padding: '6px 8px',
              fontFamily: 'Consolas, monospace',
              fontSize: 11,
            }}
            placeholder={'Quarter\tDesktop\tCloud\nQ1\t40\t25\nQ2\t65\t48'}
            value={pasteBox}
            onChange={(e) => setPasteBox(e.target.value)}
            data-testid="textarea-chart-paste"
          />
          <div className="slv-row">
            <span style={{ fontSize: 11, color: 'var(--accent)' }}>
              {statusMsg}
            </span>
            <button
              className="slv-btn"
              disabled={pasteBox.trim().length === 0}
              onClick={() => applyPastedText(pasteBox)}
              data-testid="btn-apply-chart-paste"
            >
              <ClipboardPaste size={12} />
              <span>Parse & Replace Table</span>
            </button>
          </div>
        </div>
      </div>
      <div className="slv-modal-footer">
        <button className="slv-btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="slv-btn slv-btn-primary"
          onClick={handleApply}
          data-testid="btn-confirm-chart-table"
        >
          Apply Table
        </button>
      </div>
    </div>
  );
};
