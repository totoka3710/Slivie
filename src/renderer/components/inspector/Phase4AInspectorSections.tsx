import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Code2,
  Combine,
  CornerDownRight,
  Plus,
  Sigma,
  Sparkles,
  Spline,
  Table2,
  Trash2,
  Type,
} from 'lucide-react';
import { ScrubNumberInput } from '@renderer/components/common/ScrubNumberInput';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import {
  ChartKind,
  ChartObject,
  CodeObject,
  getDefaultChartTableData,
  MathObject,
  SceneObject,
  ShapeObject,
  TextObject,
} from '@shared/schema/project';
import {
  BooleanOperation,
  deleteVertexFromBezierPath,
  getAllSubpaths,
  insertVertexOnBezierSegment,
  MorphPresetKind,
  primitiveToBezierPath,
  toggleBezierVertexSmooth,
  updateBezierVertexInPath,
} from '@renderer/engine/vector/VectorEngine';
import { compileLatexToSvg } from '@renderer/engine/webgl/renderers/MathLatexRenderer';
import {
  CODE_THEMES,
  SUPPORTED_CODE_LANGUAGES,
} from '@renderer/engine/webgl/renderers/CodeBlockRenderer';
import {
  CHART_KIND_META,
  parseTabularText,
} from '@renderer/engine/webgl/renderers/ChartRenderer';
import { translateChartKind, useI18n } from '@renderer/i18n';

const MORPH_PRESET_IDS: MorphPresetKind[] = [
  'circle',
  'roundedRect',
  'star',
  'hexagon',
  'diamond',
  'heart',
  'arrow',
];

const LATEX_PRESETS: Array<{
  labelKey:
    | 'inspector.math.presetGaussian'
    | 'inspector.math.presetQuadratic'
    | 'inspector.math.presetEuler'
    | 'inspector.math.presetMatrix'
    | 'inspector.math.presetFourier';
  latex: string;
}> = [
  {
    labelKey: 'inspector.math.presetGaussian',
    latex: '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}',
  },
  {
    labelKey: 'inspector.math.presetQuadratic',
    latex: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
  },
  {
    labelKey: 'inspector.math.presetEuler',
    latex: 'e^{i\\pi} + 1 = 0',
  },
  {
    labelKey: 'inspector.math.presetMatrix',
    latex:
      'R_y(\\theta) = \\begin{pmatrix} \\cos\\theta & 0 & \\sin\\theta \\\\ 0 & 1 & 0 \\\\ -\\sin\\theta & 0 & \\cos\\theta \\end{pmatrix}',
  },
  {
    labelKey: 'inspector.math.presetFourier',
    latex:
      '\\hat{f}(\\xi) = \\int_{-\\infty}^{\\infty} f(x)\\, e^{-2\\pi i x \\xi}\\,dx',
  },
];

const FONT_FAMILIES = [
  { label: 'Segoe UI (Sans)', value: 'Segoe UI, system-ui, sans-serif' },
  { label: 'Yu Gothic UI (JP)', value: '"Yu Gothic UI", "Meiryo", sans-serif' },
  { label: 'Meiryo (JP)', value: '"Meiryo", sans-serif' },
  { label: 'Georgia (Serif)', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Cascadia Code (Mono)', value: '"Cascadia Code", Consolas, monospace' },
  { label: 'Impact (Display)', value: 'Impact, "Arial Black", sans-serif' },
];

// ============================================================================
// 1. Vector Shape Advanced Controls (Vertex Edit, 5 Boolean Ops, Path Morph)
// ============================================================================

export const VectorShapeAdvancedSection: React.FC<{
  selectedObj: ShapeObject;
  evaluatedObj: ShapeObject;
  selectedObjectIds: string[];
  allObjects: Record<string, SceneObject>;
  currentTime: number;
}> = ({
  selectedObj,
  evaluatedObj,
  selectedObjectIds,
  allObjects,
  currentTime,
}) => {
  const { t } = useI18n();
  const vertexEditObjectId = useUIStore((s) => s.vertexEditObjectId);
  const selectedVertex = useUIStore((s) => s.selectedVertex);
  const isEditingVertices = vertexEditObjectId === selectedObj.id;

  const selectedShapeIds = selectedObjectIds.filter(
    (id) => allObjects[id]?.type === 'shape',
  );
  const otherShapes = Object.values(allObjects).filter(
    (o): o is ShapeObject => o.type === 'shape' && o.id !== selectedObj.id,
  );

  const activeBezier = useMemo(
    () =>
      selectedObj.bezierPath && selectedObj.bezierPath.vertices.length >= 2
        ? selectedObj.bezierPath
        : primitiveToBezierPath({
            primitive: selectedObj.primitive,
            width: selectedObj.transform.width,
            height: selectedObj.transform.height,
            cornerRadius: selectedObj.cornerRadius,
            sides: selectedObj.sides,
            innerRadius: selectedObj.innerRadius,
          }),
    [selectedObj],
  );

  const subIdx = selectedVertex?.subpathIndex ?? 0;
  const vertIdx = selectedVertex?.vertexIndex ?? 0;
  const currentSubpath = getAllSubpaths(activeBezier)[subIdx] ?? activeBezier;
  const currentVert = currentSubpath.vertices[vertIdx];

  const handleToggleVertexEdit = (): void => {
    if (isEditingVertices) {
      useUIStore.getState().setVertexEditObjectId(null);
      return;
    }
    useProjectStore.getState().convertShapeToBezier(selectedObj.id);
    useUIStore.getState().setVertexEditObjectId(selectedObj.id);
    useUIStore.getState().setStatusMessage(t('status.vertexEditMode'));
  };

  const handleBooleanOp = (op: BooleanOperation): void => {
    if (selectedShapeIds.length < 2) return;
    const created = useProjectStore
      .getState()
      .applyBooleanMerge(selectedShapeIds, op);
    const opLabel = t(`inspector.vec.bool.${op}`);
    if (created.length > 0) {
      useUIStore.getState().setVertexEditObjectId(null);
      useUIStore.getState().selectObjects(created);
      useUIStore
        .getState()
        .setStatusMessage(
          t('status.booleanCreated', { op: opLabel, count: created.length }),
        );
    } else {
      useUIStore
        .getState()
        .setStatusMessage(t('status.booleanEmpty', { op: opLabel }));
    }
  };

  const handleAddMorphAnimation = (): void => {
    const cid = useProjectStore.getState().addAnimationClip({
      name: `Morph: ${selectedObj.name}`,
      targetObjectIds: [selectedObj.id],
      startTime: currentTime,
      duration: 1.5,
      interpolationMode: 'to',
      channels: [
        {
          property: 'morphProgress',
          keyframes: [
            {
              id: `kf_m0_${Date.now()}`,
              offset: 0,
              value: 0,
              easing: {
                preset: 'easeInOut',
                x1: 0.42,
                y1: 0,
                x2: 0.58,
                y2: 1,
              },
            },
            {
              id: `kf_m1_${Date.now()}`,
              offset: 1,
              value: 1,
              easing: {
                preset: 'easeInOut',
                x1: 0.42,
                y1: 0,
                x2: 0.58,
                y2: 1,
              },
            },
          ],
        },
      ],
    });
    useUIStore.getState().selectClips([cid], true);
    useUIStore.getState().setExpandedClipId(cid);
  };

  return (
    <div className="slv-section" data-testid="section-vector-advanced">
      <div className="slv-section-header">
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Spline size={12} />
          <span>{t('inspector.vec.title')}</span>
        </span>
        <span className="slv-badge slv-badge-glass">
          {t('inspector.vec.badge')}
        </span>
      </div>
      <div className="slv-section-content">
        {/* Vertex & Bezier Handle Editing */}
        <div className="slv-row">
          <button
            className={`slv-btn ${isEditingVertices ? 'slv-btn-primary' : ''}`}
            style={{ flex: 1 }}
            onClick={handleToggleVertexEdit}
            data-testid="btn-inspector-edit-vertices"
          >
            <Spline size={12} />
            <span>
              {isEditingVertices
                ? t('inspector.vec.exitVertices')
                : t('inspector.vec.editVertices')}
            </span>
          </button>
        </div>

        {isEditingVertices && currentVert && (
          <div
            style={{
              padding: 6,
              borderRadius: 5,
              background: 'var(--bg-pane)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
            }}
            data-testid="inspector-vertex-coords"
          >
            <div className="slv-row">
              <span style={{ fontSize: 10.5, fontWeight: 600 }}>
                {t('inspector.vec.vertexIndex', {
                  index: vertIdx + 1,
                  total: currentSubpath.vertices.length,
                })}
              </span>
              <div style={{ display: 'flex', gap: 3 }}>
                <button
                  className="slv-btn"
                  style={{ height: 21, padding: '0 5px', fontSize: 10 }}
                  onClick={() => {
                    const next = toggleBezierVertexSmooth(
                      activeBezier,
                      vertIdx,
                      subIdx,
                    );
                    useProjectStore
                      .getState()
                      .updateShapeBezierPath(selectedObj.id, next);
                  }}
                  title={t('vertex.smoothTitle')}
                >
                  <CornerDownRight size={10} />
                </button>
                <button
                  className="slv-btn"
                  style={{ height: 21, padding: '0 5px', fontSize: 10 }}
                  onClick={() => {
                    const next = insertVertexOnBezierSegment(
                      activeBezier,
                      vertIdx,
                      0.5,
                      subIdx,
                    );
                    useProjectStore
                      .getState()
                      .updateShapeBezierPath(selectedObj.id, next);
                  }}
                  title={t('vertex.addPtTitle')}
                >
                  <Plus size={10} />
                </button>
                <button
                  className="slv-btn slv-btn-danger"
                  style={{ height: 21, padding: '0 5px', fontSize: 10 }}
                  onClick={() => {
                    const next = deleteVertexFromBezierPath(
                      activeBezier,
                      vertIdx,
                      subIdx,
                    );
                    useProjectStore
                      .getState()
                      .updateShapeBezierPath(selectedObj.id, next);
                    useUIStore.getState().setSelectedVertex({
                      subpathIndex: subIdx,
                      vertexIndex: Math.max(0, vertIdx - 1),
                    });
                  }}
                  title={t('vertex.deletePtTitle')}
                >
                  <Trash2 size={10} />
                </button>
              </div>
            </div>
            <div className="slv-grid-2">
              <ScrubNumberInput
                label="VX"
                value={currentVert.x * selectedObj.transform.width}
                step={1}
                unit="px"
                onChange={(px, tx) => {
                  const next = updateBezierVertexInPath(
                    activeBezier,
                    vertIdx,
                    { x: px / Math.max(2, selectedObj.transform.width) },
                    { subpathIndex: subIdx },
                  );
                  useProjectStore
                    .getState()
                    .updateShapeBezierPath(selectedObj.id, next, tx);
                }}
                testId="scrub-vertex-x"
              />
              <ScrubNumberInput
                label="VY"
                value={currentVert.y * selectedObj.transform.height}
                step={1}
                unit="px"
                onChange={(py, tx) => {
                  const next = updateBezierVertexInPath(
                    activeBezier,
                    vertIdx,
                    { y: py / Math.max(2, selectedObj.transform.height) },
                    { subpathIndex: subIdx },
                  );
                  useProjectStore
                    .getState()
                    .updateShapeBezierPath(selectedObj.id, next, tx);
                }}
                testId="scrub-vertex-y"
              />
              <ScrubNumberInput
                label="OutX"
                value={currentVert.outX * selectedObj.transform.width}
                step={1}
                unit="px"
                onChange={(px, tx) => {
                  const next = updateBezierVertexInPath(
                    activeBezier,
                    vertIdx,
                    { outX: px / Math.max(2, selectedObj.transform.width) },
                    { subpathIndex: subIdx, mirrorOppositeHandle: true },
                  );
                  useProjectStore
                    .getState()
                    .updateShapeBezierPath(selectedObj.id, next, tx);
                }}
                testId="scrub-vertex-out-x"
              />
              <ScrubNumberInput
                label="OutY"
                value={currentVert.outY * selectedObj.transform.height}
                step={1}
                unit="px"
                onChange={(py, tx) => {
                  const next = updateBezierVertexInPath(
                    activeBezier,
                    vertIdx,
                    { outY: py / Math.max(2, selectedObj.transform.height) },
                    { subpathIndex: subIdx, mirrorOppositeHandle: true },
                  );
                  useProjectStore
                    .getState()
                    .updateShapeBezierPath(selectedObj.id, next, tx);
                }}
                testId="scrub-vertex-out-y"
              />
            </div>
          </div>
        )}

        {/* Merge Shapes (図形の結合 全5種) */}
        <div
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginTop: 4,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Combine size={11} />
            <span>{t('inspector.vec.mergeTitle')}</span>
          </span>
          <span>
            {t('inspector.vec.selectedCount', {
              count: selectedShapeIds.length,
            })}
          </span>
        </div>
        <div
          style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}
          data-testid="boolean-ops-group"
        >
          {(
            ['unite', 'subtract', 'intersect', 'exclude', 'fragment'] as BooleanOperation[]
          ).map((op) => {
            const label = t(`inspector.vec.bool.${op}`);
            return (
              <button
                key={op}
                className="slv-btn"
                style={{
                  flex: '1 1 46%',
                  height: 24,
                  fontSize: 10.5,
                  padding: '0 6px',
                }}
                disabled={selectedShapeIds.length < 2}
                onClick={() => handleBooleanOp(op)}
                title={
                  selectedShapeIds.length < 2
                    ? t('inspector.vec.boolNeedTwo')
                    : t('inspector.vec.boolRunTitle', { label })
                }
                data-testid={`btn-bool-${op}`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Vertex Path Morphing (頂点パスモーフィング) */}
        <div
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginTop: 4,
          }}
        >
          {t('inspector.vec.morphTitle')}
        </div>
        <div className="slv-row">
          <select
            className="slv-select"
            style={{ flex: 1 }}
            value=""
            onChange={(e) => {
              const val = e.target.value;
              if (!val) return;
              if (val.startsWith('preset:')) {
                useProjectStore
                  .getState()
                  .setShapeMorphTargetFromPreset(
                    selectedObj.id,
                    val.slice(7) as MorphPresetKind,
                  );
              } else if (val.startsWith('shape:')) {
                useProjectStore
                  .getState()
                  .setShapeMorphTargetFromShape(selectedObj.id, val.slice(6));
              }
            }}
            data-testid="select-morph-target"
          >
            <option value="">
              {selectedObj.morphTargetPath
                ? t('inspector.vec.morphChange')
                : t('inspector.vec.morphSet')}
            </option>
            <optgroup label={t('inspector.vec.morphPresetsGroup')}>
              {MORPH_PRESET_IDS.map((pid) => (
                <option key={pid} value={`preset:${pid}`}>
                  {t('inspector.vec.morphPresetItem', {
                    label: t(`inspector.vec.morphPreset.${pid}`),
                  })}
                </option>
              ))}
            </optgroup>
            {otherShapes.length > 0 && (
              <optgroup label={t('inspector.vec.morphSceneGroup')}>
                {otherShapes.map((s) => (
                  <option key={s.id} value={`shape:${s.id}`}>
                    {t('inspector.vec.morphShapeItem', { name: s.name })}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {selectedObj.morphTargetPath && (
            <button
              className="slv-btn slv-btn-icon"
              style={{ height: 26 }}
              onClick={() =>
                useProjectStore.getState().clearShapeMorphTarget(selectedObj.id)
              }
              title={t('inspector.vec.morphClearTitle')}
              data-testid="btn-clear-morph-target"
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>

        {selectedObj.morphTargetPath && (
          <>
            <ScrubNumberInput
              label="Morph"
              value={Math.round(evaluatedObj.morphProgress * 100)}
              min={0}
              max={100}
              step={1}
              decimals={0}
              unit="%"
              onChange={(pct, tx) =>
                useProjectStore
                  .getState()
                  .updateShapeMorphProgress(selectedObj.id, pct / 100, tx)
              }
              testId="scrub-morph-progress"
            />
            <button
              className="slv-btn"
              style={{ height: 24, fontSize: 10.5 }}
              onClick={handleAddMorphAnimation}
              data-testid="btn-add-morph-anim"
            >
              <Sparkles size={11} />
              <span>{t('inspector.vec.morphCreateClip')}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 2. Text Advanced Typography, Kinetic Chars, Typewriter, Count-Up & Line Highlight
// ============================================================================

export const TextAdvancedSection: React.FC<{
  selectedObj: TextObject;
  evaluatedObj: TextObject;
}> = ({ selectedObj, evaluatedObj }) => {
  const { t } = useI18n();
  const update = (
    patch: Parameters<ReturnType<typeof useProjectStore.getState>['updateTextProps']>[1],
    tx?: string,
  ): void => {
    useProjectStore.getState().updateTextProps(selectedObj.id, patch, tx);
  };

  return (
    <div className="slv-section" data-testid="section-text-advanced">
      <div className="slv-section-header">
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Type size={12} />
          <span>{t('inspector.text.title')}</span>
        </span>
        <span className="slv-badge slv-badge-glass">
          {t('inspector.objType.text')}
        </span>
      </div>
      <div className="slv-section-content">
        <textarea
          className="slv-input"
          rows={3}
          style={{ height: 'auto', padding: '5px 7px', resize: 'vertical' }}
          value={selectedObj.content}
          onChange={(e) => update({ content: e.target.value }, 'text_content')}
          data-testid="textarea-text-content"
        />

        <div className="slv-row">
          <span>{t('inspector.text.font')}</span>
          <select
            className="slv-select"
            style={{ flex: 1 }}
            value={selectedObj.fontFamily}
            onChange={(e) => update({ fontFamily: e.target.value })}
            data-testid="select-text-font"
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        <div className="slv-grid-2">
          <ScrubNumberInput
            label={t('inspector.text.size')}
            value={evaluatedObj.fontSize}
            min={8}
            max={400}
            step={1}
            unit="px"
            onChange={(fontSize, tx) => update({ fontSize }, tx)}
            testId="scrub-text-size"
          />
          <ScrubNumberInput
            label={t('inspector.text.weight')}
            value={selectedObj.fontWeight}
            min={100}
            max={900}
            step={100}
            decimals={0}
            onChange={(fontWeight, tx) => update({ fontWeight }, tx)}
            testId="scrub-text-weight"
          />
          <ScrubNumberInput
            label={t('inspector.text.track')}
            value={evaluatedObj.letterSpacing}
            min={-20}
            max={120}
            step={0.5}
            unit="px"
            onChange={(letterSpacing, tx) => update({ letterSpacing }, tx)}
            testId="scrub-text-letter-spacing"
          />
          <ScrubNumberInput
            label={t('inspector.text.lineH')}
            value={evaluatedObj.lineHeight}
            min={0.8}
            max={3.5}
            step={0.05}
            decimals={2}
            onChange={(lineHeight, tx) => update({ lineHeight }, tx)}
            testId="scrub-text-line-height"
          />
        </div>

        <div className="slv-row">
          <span>{t('inspector.text.colorAlign')}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="color"
              value={evaluatedObj.color}
              onChange={(e) => update({ color: e.target.value }, 'text_color')}
              data-testid="input-text-color"
            />
            <select
              className="slv-select"
              value={selectedObj.textAlign}
              onChange={(e) =>
                update({
                  textAlign: e.target.value as 'left' | 'center' | 'right',
                })
              }
              data-testid="select-text-align"
            >
              <option value="left">{t('inspector.text.alignLeft')}</option>
              <option value="center">{t('inspector.text.alignCenter')}</option>
              <option value="right">{t('inspector.text.alignRight')}</option>
            </select>
          </div>
        </div>

        {/* Per-Character Kinetic Animation */}
        <div
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginTop: 4,
          }}
        >
          {t('inspector.text.perCharTitle')}
        </div>
        <div className="slv-grid-2">
          <ScrubNumberInput
            label={t('inspector.text.prog')}
            value={Math.round(evaluatedObj.charAnimProgress * 100)}
            min={0}
            max={100}
            step={1}
            decimals={0}
            unit="%"
            onChange={(pct, tx) => update({ charAnimProgress: pct / 100 }, tx)}
            testId="scrub-text-char-progress"
          />
          <ScrubNumberInput
            label={t('inspector.text.stagger')}
            value={Math.round(evaluatedObj.charStagger * 100)}
            min={0}
            max={92}
            step={1}
            decimals={0}
            unit="%"
            onChange={(pct, tx) => update({ charStagger: pct / 100 }, tx)}
            testId="scrub-text-char-stagger"
          />
          <ScrubNumberInput
            label={t('inspector.text.offX')}
            value={evaluatedObj.charOffset.x}
            step={2}
            unit="px"
            onChange={(x, tx) =>
              update({ charOffset: { ...selectedObj.charOffset, x } }, tx)
            }
            testId="scrub-text-char-offx"
          />
          <ScrubNumberInput
            label={t('inspector.text.offY')}
            value={evaluatedObj.charOffset.y}
            step={2}
            unit="px"
            onChange={(y, tx) =>
              update({ charOffset: { ...selectedObj.charOffset, y } }, tx)
            }
            testId="scrub-text-char-offy"
          />
          <ScrubNumberInput
            label={t('inspector.text.scale')}
            value={evaluatedObj.charScale}
            min={0.05}
            max={4}
            step={0.05}
            decimals={2}
            onChange={(charScale, tx) => update({ charScale }, tx)}
            testId="scrub-text-char-scale"
          />
          <ScrubNumberInput
            label={t('inspector.text.rot')}
            value={evaluatedObj.charRotate}
            min={-360}
            max={360}
            step={2}
            unit="°"
            onChange={(charRotate, tx) => update({ charRotate }, tx)}
            testId="scrub-text-char-rotate"
          />
        </div>
        <ScrubNumberInput
          label={t('inspector.text.startOpacity')}
          value={Math.round(evaluatedObj.charOpacity * 100)}
          min={0}
          max={100}
          step={1}
          decimals={0}
          unit="%"
          onChange={(pct, tx) => update({ charOpacity: pct / 100 }, tx)}
          testId="scrub-text-char-opacity"
        />

        {/* Typewriter Reveal */}
        <div
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginTop: 4,
          }}
        >
          {t('inspector.text.typewriterTitle')}
        </div>
        <div className="slv-row">
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label={t('inspector.text.type')}
              value={Math.round(evaluatedObj.typewriterProgress * 100)}
              min={0}
              max={100}
              step={1}
              decimals={0}
              unit="%"
              onChange={(pct, tx) =>
                update({ typewriterProgress: pct / 100 }, tx)
              }
              testId="scrub-text-typewriter"
            />
          </div>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              cursor: 'pointer',
              fontSize: 10.5,
            }}
          >
            <input
              type="checkbox"
              checked={selectedObj.typewriterCursor !== false}
              onChange={(e) => update({ typewriterCursor: e.target.checked })}
            />
            <span>{t('inspector.text.caret')}</span>
          </label>
        </div>

        {/* Numeric Count-Up */}
        <label
          className="slv-row"
          style={{ cursor: 'pointer', marginTop: 4 }}
        >
          <span style={{ fontSize: 10.5, fontWeight: 600 }}>
            {t('inspector.text.countUpTitle')}
          </span>
          <input
            type="checkbox"
            checked={selectedObj.countUpEnabled}
            onChange={(e) => update({ countUpEnabled: e.target.checked })}
            data-testid="checkbox-text-countup"
          />
        </label>
        {selectedObj.countUpEnabled && (
          <>
            <div className="slv-grid-2">
              <ScrubNumberInput
                label={t('inspector.text.from')}
                value={selectedObj.countFrom}
                step={1}
                onChange={(countFrom, tx) => update({ countFrom }, tx)}
                testId="scrub-text-count-from"
              />
              <ScrubNumberInput
                label={t('inspector.text.to')}
                value={selectedObj.countTo}
                step={1}
                onChange={(countTo, tx) => update({ countTo }, tx)}
                testId="scrub-text-count-to"
              />
              <ScrubNumberInput
                label={t('inspector.text.prog')}
                value={Math.round(evaluatedObj.countProgress * 100)}
                min={0}
                max={100}
                step={1}
                decimals={0}
                unit="%"
                onChange={(pct, tx) =>
                  update({ countProgress: pct / 100 }, tx)
                }
                testId="scrub-text-count-progress"
              />
              <ScrubNumberInput
                label={t('inspector.text.dec')}
                value={selectedObj.decimals}
                min={0}
                max={4}
                step={1}
                decimals={0}
                onChange={(decimals, tx) => update({ decimals }, tx)}
              />
            </div>
            <div className="slv-grid-2">
              <input
                className="slv-input"
                placeholder={t('inspector.text.prefixPlaceholder')}
                value={selectedObj.prefix}
                onChange={(e) => update({ prefix: e.target.value })}
                data-testid="input-text-count-prefix"
              />
              <input
                className="slv-input"
                placeholder={t('inspector.text.suffixPlaceholder')}
                value={selectedObj.suffix}
                onChange={(e) => update({ suffix: e.target.value })}
                data-testid="input-text-count-suffix"
              />
            </div>
          </>
        )}

        {/* Text Interpolation (Morph) */}
        <label
          className="slv-row"
          style={{ cursor: 'pointer', marginTop: 4 }}
        >
          <span style={{ fontSize: 10.5, fontWeight: 600 }}>
            {t('inspector.text.morphTitle')}
          </span>
          <input
            type="checkbox"
            checked={Boolean(selectedObj.textMorphEnabled)}
            onChange={(e) => update({ textMorphEnabled: e.target.checked })}
            data-testid="checkbox-text-morph"
          />
        </label>
        {selectedObj.textMorphEnabled && (
          <>
            <input
              className="slv-input"
              placeholder={t('inspector.text.morphPlaceholder')}
              value={selectedObj.textMorphTarget ?? ''}
              onChange={(e) => update({ textMorphTarget: e.target.value })}
              data-testid="input-text-morph-target"
            />
            <ScrubNumberInput
              label="Morph"
              value={Math.round((evaluatedObj.textMorphProgress ?? 0) * 100)}
              min={0}
              max={100}
              step={1}
              decimals={0}
              unit="%"
              onChange={(pct, tx) =>
                update({ textMorphProgress: pct / 100 }, tx)
              }
              testId="scrub-text-morph-progress"
            />
          </>
        )}

        {/* Specific Line Highlight */}
        <div
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginTop: 4,
          }}
        >
          {t('inspector.text.highlightTitle')}
        </div>
        <input
          className="slv-input"
          placeholder={t('inspector.text.highlightPlaceholder')}
          value={selectedObj.highlightLines}
          onChange={(e) => update({ highlightLines: e.target.value })}
          data-testid="input-text-highlight-lines"
        />
        <div className="slv-grid-2">
          <ScrubNumberInput
            label={t('inspector.text.dimAlpha')}
            value={Math.round(evaluatedObj.dimOpacity * 100)}
            min={0}
            max={100}
            step={1}
            decimals={0}
            unit="%"
            onChange={(pct, tx) => update({ dimOpacity: pct / 100 }, tx)}
            testId="scrub-text-dim-opacity"
          />
          <ScrubNumberInput
            label={t('inspector.text.dimBlur')}
            value={evaluatedObj.dimBlur}
            min={0}
            max={32}
            step={0.5}
            unit="px"
            onChange={(dimBlur, tx) => update({ dimBlur }, tx)}
            testId="scrub-text-dim-blur"
          />
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 3. Offline MathJax LaTeX Formula Inspector
// ============================================================================

export const MathAdvancedSection: React.FC<{
  selectedObj: MathObject;
  evaluatedObj: MathObject;
}> = ({ selectedObj, evaluatedObj }) => {
  const { t } = useI18n();
  const compiled = useMemo(
    () =>
      compileLatexToSvg(selectedObj.latex, {
        displayMode: selectedObj.displayMode,
        color: selectedObj.color,
      }),
    [selectedObj.latex, selectedObj.displayMode, selectedObj.color],
  );

  const update = (
    patch: Parameters<ReturnType<typeof useProjectStore.getState>['updateMathProps']>[1],
    tx?: string,
  ): void => {
    useProjectStore.getState().updateMathProps(selectedObj.id, patch, tx);
  };

  return (
    <div className="slv-section" data-testid="section-math-advanced">
      <div className="slv-section-header">
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Sigma size={12} />
          <span>{t('inspector.math.title')}</span>
        </span>
        <span
          className={`slv-badge ${
            compiled.error ? 'slv-badge-offline' : 'slv-badge-online'
          }`}
          data-testid="badge-math-status"
          data-status={compiled.error ? 'error' : 'ok'}
        >
          {compiled.error
            ? t('inspector.math.errBadge')
            : t('inspector.math.okBadge')}
        </span>
      </div>
      <div className="slv-section-content">
        <textarea
          className="slv-input"
          rows={3}
          style={{
            height: 'auto',
            padding: '5px 7px',
            fontFamily: 'Consolas, monospace',
            resize: 'vertical',
          }}
          value={selectedObj.latex}
          onChange={(e) => update({ latex: e.target.value }, 'math_latex')}
          data-testid="textarea-math-latex"
        />

        {compiled.error && (
          <div
            style={{
              fontSize: 10.5,
              color: 'var(--danger)',
              background: 'var(--danger-soft)',
              padding: '4px 6px',
              borderRadius: 4,
            }}
            data-testid="text-math-error"
          >
            {compiled.error}
          </div>
        )}

        <div className="slv-row">
          <span>{t('inspector.math.presets')}</span>
          <select
            className="slv-select"
            style={{ flex: 1 }}
            value=""
            onChange={(e) => {
              if (!e.target.value) return;
              update({ latex: e.target.value });
            }}
            data-testid="select-math-preset"
          >
            <option value="">{t('inspector.math.insertPreset')}</option>
            {LATEX_PRESETS.map((p) => (
              <option key={p.labelKey} value={p.latex}>
                {t(p.labelKey)}
              </option>
            ))}
          </select>
        </div>

        <div className="slv-grid-2">
          <ScrubNumberInput
            label={t('inspector.text.size')}
            value={evaluatedObj.fontSize}
            min={12}
            max={400}
            step={1}
            unit="px"
            onChange={(fontSize, tx) => update({ fontSize }, tx)}
            testId="scrub-math-size"
          />
          <ScrubNumberInput
            label={t('inspector.obj.cornerRadius')}
            value={selectedObj.cornerRadius ?? 20}
            min={0}
            max={200}
            step={1}
            unit="px"
            onChange={(cornerRadius, tx) => update({ cornerRadius }, tx)}
          />
        </div>

        <div className="slv-row">
          <span>{t('inspector.math.color')}</span>
          <input
            type="color"
            value={evaluatedObj.color}
            onChange={(e) => update({ color: e.target.value }, 'math_color')}
            data-testid="input-math-color"
          />
        </div>

        <label className="slv-row" style={{ cursor: 'pointer' }}>
          <span>{t('inspector.math.displayMode')}</span>
          <input
            type="checkbox"
            checked={selectedObj.displayMode}
            onChange={(e) => update({ displayMode: e.target.checked })}
            data-testid="checkbox-math-display-mode"
          />
        </label>
      </div>
    </div>
  );
};

// ============================================================================
// 4. Code Block Syntax Highlight, Themes, Line Numbers & Line Focus Highlight
// ============================================================================

export const CodeAdvancedSection: React.FC<{
  selectedObj: CodeObject;
  evaluatedObj: CodeObject;
}> = ({ selectedObj, evaluatedObj }) => {
  const { t } = useI18n();
  const update = (
    patch: Parameters<ReturnType<typeof useProjectStore.getState>['updateCodeProps']>[1],
    tx?: string,
  ): void => {
    useProjectStore.getState().updateCodeProps(selectedObj.id, patch, tx);
  };

  return (
    <div className="slv-section" data-testid="section-code-advanced">
      <div className="slv-section-header">
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Code2 size={12} />
          <span>{t('inspector.code.title')}</span>
        </span>
        <span className="slv-badge slv-badge-glass">
          {t('inspector.objType.code')}
        </span>
      </div>
      <div className="slv-section-content">
        <div className="slv-grid-2">
          <select
            className="slv-select"
            value={selectedObj.language}
            onChange={(e) => update({ language: e.target.value })}
            data-testid="select-code-language"
          >
            {SUPPORTED_CODE_LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
          <select
            className="slv-select"
            value={selectedObj.theme}
            onChange={(e) =>
              update({ theme: e.target.value as CodeObject['theme'] })
            }
            data-testid="select-code-theme"
          >
            {(
              Object.entries(CODE_THEMES) as Array<
                [CodeObject['theme'], (typeof CODE_THEMES)['dark-plus']]
              >
            ).map(([id, t]) => (
              <option key={id} value={id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <textarea
          className="slv-input"
          rows={6}
          style={{
            height: 'auto',
            padding: '6px 7px',
            fontFamily: 'Consolas, ui-monospace, monospace',
            fontSize: 11,
            resize: 'vertical',
            whiteSpace: 'pre',
          }}
          value={selectedObj.code}
          onChange={(e) => update({ code: e.target.value }, 'code_source')}
          data-testid="textarea-code-source"
        />

        <div className="slv-grid-2">
          <ScrubNumberInput
            label={t('inspector.text.size')}
            value={evaluatedObj.fontSize}
            min={9}
            max={120}
            step={1}
            unit="px"
            onChange={(fontSize, tx) => update({ fontSize }, tx)}
            testId="scrub-code-size"
          />
          <ScrubNumberInput
            label={t('inspector.obj.cornerRadius')}
            value={selectedObj.cornerRadius ?? 18}
            min={0}
            max={160}
            step={1}
            unit="px"
            onChange={(cornerRadius, tx) => update({ cornerRadius }, tx)}
          />
        </div>

        <label className="slv-row" style={{ cursor: 'pointer' }}>
          <span>{t('inspector.code.lineNumbers')}</span>
          <input
            type="checkbox"
            checked={selectedObj.showLineNumbers}
            onChange={(e) => update({ showLineNumbers: e.target.checked })}
            data-testid="checkbox-code-line-numbers"
          />
        </label>

        <div
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginTop: 4,
          }}
        >
          {t('inspector.text.highlightTitle')}
        </div>
        <input
          className="slv-input"
          placeholder={t('inspector.code.highlightPlaceholder')}
          value={selectedObj.highlightLines}
          onChange={(e) => update({ highlightLines: e.target.value })}
          data-testid="input-code-highlight-lines"
        />
        <div className="slv-grid-2">
          <ScrubNumberInput
            label={t('inspector.text.dimAlpha')}
            value={Math.round(evaluatedObj.dimOpacity * 100)}
            min={0}
            max={100}
            step={1}
            decimals={0}
            unit="%"
            onChange={(pct, tx) => update({ dimOpacity: pct / 100 }, tx)}
            testId="scrub-code-dim-opacity"
          />
          <ScrubNumberInput
            label={t('inspector.text.dimBlur')}
            value={evaluatedObj.dimBlur}
            min={0}
            max={32}
            step={0.5}
            unit="px"
            onChange={(dimBlur, tx) => update({ dimBlur }, tx)}
            testId="scrub-code-dim-blur"
          />
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 5. All 9 Chart Types, Element Animation & Inline Quick Table / Modal Trigger
// ============================================================================

export const ChartAdvancedSection: React.FC<{
  selectedObj: ChartObject;
  evaluatedObj: ChartObject;
}> = ({ selectedObj, evaluatedObj }) => {
  const { locale, t } = useI18n();
  const [quickPaste, setQuickPaste] = useState('');

  const update = (
    patch: Parameters<ReturnType<typeof useProjectStore.getState>['updateChartProps']>[1],
    tx?: string,
  ): void => {
    useProjectStore.getState().updateChartProps(selectedObj.id, patch, tx);
  };

  const handleApplyQuickPaste = (): void => {
    const parsed = parseTabularText(quickPaste);
    if (parsed.length >= 2) {
      update({ tableData: parsed });
      setQuickPaste('');
      useUIStore.getState().setStatusMessage(
        t('status.chartTablePasted', {
          rows: parsed.length,
          cols: parsed[0].length,
        }),
      );
    }
  };

  return (
    <div className="slv-section" data-testid="section-chart-advanced">
      <div className="slv-section-header">
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <BarChart3 size={12} />
          <span>{t('inspector.chart.title')}</span>
        </span>
        <span className="slv-badge slv-badge-glass">
          {t('inspector.objType.chart')}
        </span>
      </div>
      <div className="slv-section-content">
        <div className="slv-row">
          <span>{t('inspector.chart.type')}</span>
          <select
            className="slv-select"
            style={{ flex: 1 }}
            value={selectedObj.chartType}
            onChange={(e) => {
              const nextType = e.target.value as ChartKind;
              update({ chartType: nextType });
            }}
            data-testid="select-chart-type"
          >
            {CHART_KIND_META.map((c) => (
              <option key={c.id} value={c.id}>
                {translateChartKind(locale, c.id, c.label)}
              </option>
            ))}
          </select>
        </div>

        <input
          className="slv-input"
          placeholder={t('inspector.chart.titlePlaceholder')}
          value={selectedObj.title ?? ''}
          onChange={(e) => update({ title: e.target.value }, 'chart_title')}
          data-testid="input-chart-title"
        />

        <div className="slv-row">
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={selectedObj.showLegend}
              onChange={(e) => update({ showLegend: e.target.checked })}
              data-testid="checkbox-chart-legend"
            />
            <span>{t('inspector.chart.legend')}</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={selectedObj.showGrid}
              onChange={(e) => update({ showGrid: e.target.checked })}
              data-testid="checkbox-chart-grid"
            />
            <span>{t('inspector.chart.grid')}</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={Boolean(selectedObj.showValues)}
              onChange={(e) => update({ showValues: e.target.checked })}
              data-testid="checkbox-chart-values"
            />
            <span>{t('inspector.chart.labels')}</span>
          </label>
        </div>

        {/* Element Reveal Animation */}
        <div
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginTop: 4,
          }}
        >
          {t('inspector.chart.animTitle')}
        </div>
        <div className="slv-row">
          <span>{t('inspector.chart.style')}</span>
          <select
            className="slv-select"
            value={selectedObj.revealStyle}
            onChange={(e) =>
              update({
                revealStyle: e.target.value as 'grow' | 'fade' | 'sweep',
              })
            }
            data-testid="select-chart-reveal-style"
          >
            <option value="grow">{t('inspector.chart.styleGrow')}</option>
            <option value="sweep">{t('inspector.chart.styleSweep')}</option>
            <option value="fade">{t('inspector.chart.styleFade')}</option>
          </select>
        </div>
        <div className="slv-grid-2">
          <ScrubNumberInput
            label={t('inspector.chart.reveal')}
            value={Math.round(evaluatedObj.revealProgress * 100)}
            min={0}
            max={100}
            step={1}
            decimals={0}
            unit="%"
            onChange={(pct, tx) => update({ revealProgress: pct / 100 }, tx)}
            testId="scrub-chart-reveal-progress"
          />
          <ScrubNumberInput
            label={t('inspector.text.stagger')}
            value={Math.round(evaluatedObj.elementStagger * 100)}
            min={0}
            max={90}
            step={1}
            decimals={0}
            unit="%"
            onChange={(pct, tx) => update({ elementStagger: pct / 100 }, tx)}
            testId="scrub-chart-stagger"
          />
        </div>

        {/* Mini Table Editor Controls */}
        <div
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginTop: 4,
          }}
        >
          {t('inspector.chart.dataTable', {
            rows: selectedObj.tableData.length,
            cols: selectedObj.tableData[0]?.length ?? 0,
          })}
        </div>
        <div className="slv-row">
          <button
            className="slv-btn slv-btn-primary"
            style={{ flex: 1 }}
            onClick={() => useUIStore.getState().openDialog('chartDataEditor')}
            data-testid="btn-open-chart-table-modal"
          >
            <Table2 size={12} />
            <span>{t('inspector.chart.editTable')}</span>
          </button>
          <button
            className="slv-btn"
            onClick={() =>
              update({
                tableData: getDefaultChartTableData(selectedObj.chartType),
              })
            }
            title={t('inspector.chart.loadSampleTitle')}
            data-testid="btn-chart-load-sample"
          >
            {t('common.sample')}
          </button>
        </div>

        {/* Inline Quick TSV / CSV Paste Box */}
        <textarea
          className="slv-input"
          rows={2}
          style={{
            height: 'auto',
            padding: '4px 6px',
            fontFamily: 'Consolas, monospace',
            fontSize: 10.5,
          }}
          placeholder={t('inspector.chart.quickPastePlaceholder')}
          value={quickPaste}
          onChange={(e) => setQuickPaste(e.target.value)}
          data-testid="textarea-chart-quick-paste"
        />
        {quickPaste.trim().length > 0 && (
          <button
            className="slv-btn"
            style={{ height: 23, fontSize: 10.5 }}
            onClick={handleApplyQuickPaste}
            data-testid="btn-chart-apply-quick-paste"
          >
            {t('inspector.chart.applyPaste')}
          </button>
        )}
      </div>
    </div>
  );
};
