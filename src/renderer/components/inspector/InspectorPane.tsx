import React from 'react';
import { Sparkles } from 'lucide-react';
import { ScrubNumberInput } from '@renderer/components/common/ScrubNumberInput';
import { PaneHeader } from '@renderer/components/floating/PaneHeader';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { BUILTIN_MATERIAL_PRESETS } from '@shared/schema/presets';
import { FillSpec, ShapePrimitive } from '@shared/schema/project';

export interface InspectorPaneProps {
  isFloatingWindow?: boolean;
}

export const InspectorPane: React.FC<InspectorPaneProps> = ({
  isFloatingWindow = false,
}) => {
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);
  const userPresets = useProjectStore((s) => s.userPresets);

  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const selectedActionPointId = useUIStore((s) => s.selectedActionPointId);

  const selectedObj =
    selectedObjectIds.length > 0
      ? project.objects[selectedObjectIds[0]]
      : undefined;

  const selectedAp = selectedActionPointId
    ? project.actionPoints.find((a) => a.id === selectedActionPointId)
    : undefined;

  const allPresets = [
    ...BUILTIN_MATERIAL_PRESETS,
    ...userPresets.filter((p) => !p.builtIn),
  ];

  const handleSwitchFillType = (
    objectId: string,
    mode: FillSpec['type'],
  ): void => {
    let nextFill: FillSpec;
    if (mode === 'none') {
      nextFill = { type: 'none' };
    } else if (mode === 'solid') {
      nextFill = { type: 'solid', color: '#3b82f6', opacity: 0.85 };
    } else if (mode === 'linearGradient') {
      nextFill = {
        type: 'linearGradient',
        angle: 135,
        stops: [
          { offset: 0, color: '#ffffff', opacity: 0.25 },
          { offset: 1, color: '#38bdf8', opacity: 0.1 },
        ],
      };
    } else {
      nextFill = {
        type: 'radialGradient',
        centerX: 0.5,
        centerY: 0.5,
        radius: 0.8,
        stops: [
          { offset: 0, color: '#ffffff', opacity: 0.28 },
          { offset: 1, color: '#818cf8', opacity: 0.08 },
        ],
      };
    }
    useProjectStore
      .getState()
      .updateObjectMaterial(objectId, { fill: nextFill });
  };

  return (
    <aside
      className="slv-pane"
      style={{ width: '100%', height: '100%' }}
      data-testid="inspector-pane"
    >
      <PaneHeader
        paneId="inspector"
        title="Inspector"
        isFloatingWindow={isFloatingWindow}
        onCollapse={
          isFloatingWindow
            ? undefined
            : () => useUIStore.getState().setRightPaneCollapsed(true)
        }
      />

      <div className="slv-pane-body">
        {/* Action Point Inspector */}
        {!selectedObj && selectedAp && (
          <div className="slv-section" data-testid="inspector-action-point">
            <div className="slv-section-header">
              <span>Action Point</span>
              <span className="slv-badge slv-badge-glass">AP</span>
            </div>
            <div className="slv-section-content">
              <div>
                <div style={{ marginBottom: 3, color: 'var(--text-secondary)' }}>
                  Label
                </div>
                <input
                  className="slv-input"
                  value={selectedAp.name}
                  onChange={(e) =>
                    useProjectStore
                      .getState()
                      .updateActionPoint(selectedAp.id, { name: e.target.value })
                  }
                />
              </div>
              <ScrubNumberInput
                label="Time"
                value={selectedAp.time}
                min={0}
                max={project.settings.duration}
                step={0.05}
                decimals={2}
                unit="s"
                onChange={(t, tx) =>
                  useProjectStore
                    .getState()
                    .updateActionPoint(selectedAp.id, { time: t }, tx)
                }
              />
              <ScrubNumberInput
                label="Export Hold"
                value={selectedAp.exportHoldSeconds}
                min={0}
                max={60}
                step={0.1}
                decimals={1}
                unit="s"
                onChange={(v, tx) =>
                  useProjectStore
                    .getState()
                    .updateActionPoint(
                      selectedAp.id,
                      { exportHoldSeconds: v },
                      tx,
                    )
                }
              />
            </div>
          </div>
        )}

        {/* Canvas Default Inspector when no object selected */}
        {!selectedObj && !selectedAp && (
          <div className="slv-section" data-testid="inspector-canvas-empty">
            <div className="slv-section-header">
              <span>Canvas Overview</span>
              <span className="slv-badge slv-badge-glass">
                {project.settings.width}×{project.settings.height}
              </span>
            </div>
            <div className="slv-section-content">
              <div style={{ color: 'var(--text-secondary)' }}>
                Select an object on the canvas or Outliner to edit its 3D Transform, Clip Content mask, and Liquid Glass shader properties.
              </div>
              <button
                className="slv-btn"
                onClick={() =>
                  useUIStore.getState().openDialog('backgroundFormat')
                }
                data-testid="btn-inspector-bg-format"
              >
                Edit Canvas Background Format...
              </button>
              <button
                className="slv-btn"
                onClick={() =>
                  useUIStore.getState().openDialog('projectSettings')
                }
              >
                Edit Project Resolution / FPS...
              </button>
            </div>
          </div>
        )}

        {/* Selected Object Full Inspector */}
        {selectedObj && (
          <>
            {/* Object Identity & Container Hierarchy */}
            <div className="slv-section">
              <div className="slv-section-header">
                <span>Object & Hierarchy</span>
                <span className="slv-badge slv-badge-glass">
                  {selectedObj.type.toUpperCase()}
                </span>
              </div>
              <div className="slv-section-content">
                <input
                  className="slv-input"
                  value={selectedObj.name}
                  onChange={(e) =>
                    useProjectStore
                      .getState()
                      .updateObjectMeta(selectedObj.id, { name: e.target.value })
                  }
                  data-testid="input-object-name"
                />

                <div className="slv-row">
                  <span>Parent Container</span>
                  <select
                    className="slv-select"
                    style={{ maxWidth: 165 }}
                    value={selectedObj.parentId ?? ''}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .reparentObject(
                          selectedObj.id,
                          e.target.value ? e.target.value : null,
                        )
                    }
                    data-testid="select-object-parent"
                  >
                    <option value="">(Root Scene)</option>
                    {Object.values(project.objects)
                      .filter((o) => o.id !== selectedObj.id)
                      .map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="slv-row">
                  <span>Space</span>
                  <select
                    className="slv-select"
                    value={selectedObj.space}
                    onChange={(e) =>
                      useProjectStore.getState().updateObjectMeta(selectedObj.id, {
                        space: e.target.value as 'world' | 'hud',
                      })
                    }
                    data-testid="select-object-space"
                  >
                    <option value="world">World Space (3D)</option>
                    <option value="hud">HUD Space (Screen Fixed)</option>
                  </select>
                </div>

                <label className="slv-row" style={{ cursor: 'pointer' }}>
                  <span>Clip Content (Mask Children)</span>
                  <input
                    type="checkbox"
                    checked={selectedObj.clipContent}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .updateObjectMeta(selectedObj.id, {
                          clipContent: e.target.checked,
                        })
                    }
                    data-testid="checkbox-clip-content"
                  />
                </label>
              </div>
            </div>

            {/* 3D Transform */}
            <div className="slv-section">
              <div className="slv-section-header">
                <span>Transform (3D)</span>
              </div>
              <div className="slv-section-content">
                <div className="slv-grid-3">
                  <ScrubNumberInput
                    label="X"
                    value={selectedObj.transform.x}
                    step={1}
                    onChange={(x, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { x }, tx)
                    }
                    testId="scrub-transform-x"
                  />
                  <ScrubNumberInput
                    label="Y"
                    value={selectedObj.transform.y}
                    step={1}
                    onChange={(y, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { y }, tx)
                    }
                    testId="scrub-transform-y"
                  />
                  <ScrubNumberInput
                    label="Z"
                    value={selectedObj.transform.z}
                    step={2}
                    onChange={(z, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { z }, tx)
                    }
                    testId="scrub-transform-z"
                  />
                </div>

                <div className="slv-grid-2">
                  <ScrubNumberInput
                    label="W"
                    value={selectedObj.transform.width}
                    min={4}
                    max={16384}
                    step={2}
                    unit="px"
                    onChange={(width, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { width }, tx)
                    }
                    testId="scrub-transform-w"
                  />
                  <ScrubNumberInput
                    label="H"
                    value={selectedObj.transform.height}
                    min={4}
                    max={16384}
                    step={2}
                    unit="px"
                    onChange={(height, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { height }, tx)
                    }
                    testId="scrub-transform-h"
                  />
                </div>

                <div className="slv-grid-3">
                  <ScrubNumberInput
                    label="Rx"
                    value={selectedObj.transform.rx}
                    step={1}
                    unit="°"
                    onChange={(rx, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { rx }, tx)
                    }
                    testId="scrub-transform-rx"
                  />
                  <ScrubNumberInput
                    label="Ry"
                    value={selectedObj.transform.ry}
                    step={1}
                    unit="°"
                    onChange={(ry, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { ry }, tx)
                    }
                    testId="scrub-transform-ry"
                  />
                  <ScrubNumberInput
                    label="Rz"
                    value={selectedObj.transform.rz}
                    step={1}
                    unit="°"
                    onChange={(rz, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { rz }, tx)
                    }
                    testId="scrub-transform-rz"
                  />
                </div>

                <div className="slv-grid-2">
                  <ScrubNumberInput
                    label="Scale X"
                    value={selectedObj.transform.scaleX}
                    min={0.05}
                    max={20}
                    step={0.05}
                    decimals={2}
                    onChange={(scaleX, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { scaleX }, tx)
                    }
                  />
                  <ScrubNumberInput
                    label="Scale Y"
                    value={selectedObj.transform.scaleY}
                    min={0.05}
                    max={20}
                    step={0.05}
                    decimals={2}
                    onChange={(scaleY, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectTransform(selectedObj.id, { scaleY }, tx)
                    }
                  />
                </div>
              </div>
            </div>

            {/* Shape / Container Geometry */}
            {(selectedObj.type === 'shape' ||
              selectedObj.type === 'container') && (
              <div className="slv-section">
                <div className="slv-section-header">
                  <span>Geometry</span>
                </div>
                <div className="slv-section-content">
                  <div className="slv-row">
                    <span>Shape</span>
                    <select
                      className="slv-select"
                      value={selectedObj.primitive}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .updateShapeProps(selectedObj.id, {
                            primitive: e.target.value as ShapePrimitive,
                          })
                      }
                      data-testid="select-shape-primitive"
                    >
                      <option value="roundedRect">Rounded Rect</option>
                      <option value="rect">Rectangle</option>
                      <option value="ellipse">Ellipse / Circle</option>
                      {selectedObj.type === 'shape' && (
                        <>
                          <option value="polygon">Regular Polygon</option>
                          <option value="star">Star</option>
                          <option value="arrow">Arrow</option>
                          <option value="line">Line</option>
                        </>
                      )}
                    </select>
                  </div>

                  {(selectedObj.primitive === 'roundedRect' ||
                    selectedObj.primitive === 'custom') && (
                    <ScrubNumberInput
                      label="Radius"
                      value={selectedObj.cornerRadius}
                      min={0}
                      max={400}
                      step={1}
                      unit="px"
                      onChange={(cornerRadius, tx) =>
                        useProjectStore
                          .getState()
                          .updateShapeProps(
                            selectedObj.id,
                            { cornerRadius },
                            tx,
                          )
                      }
                      testId="scrub-corner-radius"
                    />
                  )}

                  {selectedObj.type === 'shape' &&
                    (selectedObj.primitive === 'polygon' ||
                      selectedObj.primitive === 'star') && (
                      <ScrubNumberInput
                        label="Sides"
                        value={selectedObj.sides}
                        min={3}
                        max={24}
                        step={1}
                        decimals={0}
                        onChange={(sides, tx) =>
                          useProjectStore
                            .getState()
                            .updateShapeProps(selectedObj.id, { sides }, tx)
                        }
                      />
                    )}

                  {selectedObj.type === 'shape' &&
                    selectedObj.primitive === 'star' && (
                      <ScrubNumberInput
                        label="Inner"
                        value={selectedObj.innerRadius}
                        min={0.1}
                        max={0.95}
                        step={0.02}
                        decimals={2}
                        onChange={(innerRadius, tx) =>
                          useProjectStore
                            .getState()
                            .updateShapeProps(
                              selectedObj.id,
                              { innerRadius },
                              tx,
                            )
                        }
                      />
                    )}
                </div>
              </div>
            )}

            {/* Image Grading & Media Offline Section */}
            {selectedObj.type === 'image' && (
              <div className="slv-section">
                <div className="slv-section-header">
                  <span>Image Source & Grading</span>
                  <span
                    className={`slv-badge ${
                      assetStatuses[selectedObj.assetId]?.online
                        ? 'slv-badge-online'
                        : 'slv-badge-offline'
                    }`}
                  >
                    {assetStatuses[selectedObj.assetId]?.online
                      ? 'ONLINE'
                      : 'MEDIA OFFLINE'}
                  </span>
                </div>
                <div className="slv-section-content">
                  {!assetStatuses[selectedObj.assetId]?.online && (
                    <button
                      className="slv-btn slv-btn-danger"
                      onClick={() =>
                        useUIStore.getState().openDialog('relinkMedia')
                      }
                      data-testid="btn-inspector-relink"
                    >
                      Relink Missing Source File...
                    </button>
                  )}
                  <ScrubNumberInput
                    label="Corner Radius"
                    value={selectedObj.cornerRadius}
                    min={0}
                    max={400}
                    step={1}
                    unit="px"
                    onChange={(cornerRadius, tx) =>
                      useProjectStore
                        .getState()
                        .updateImageProps(selectedObj.id, { cornerRadius }, tx)
                    }
                  />
                  <div className="slv-grid-2">
                    <ScrubNumberInput
                      label="Bright"
                      value={selectedObj.grading.brightness}
                      min={-1}
                      max={1}
                      step={0.02}
                      decimals={2}
                      onChange={(brightness, tx) =>
                        useProjectStore
                          .getState()
                          .updateImageProps(selectedObj.id, { brightness }, tx)
                      }
                    />
                    <ScrubNumberInput
                      label="Contrast"
                      value={selectedObj.grading.contrast}
                      min={0}
                      max={3}
                      step={0.02}
                      decimals={2}
                      onChange={(contrast, tx) =>
                        useProjectStore
                          .getState()
                          .updateImageProps(selectedObj.id, { contrast }, tx)
                      }
                    />
                    <ScrubNumberInput
                      label="Sat"
                      value={selectedObj.grading.saturation}
                      min={0}
                      max={3}
                      step={0.02}
                      decimals={2}
                      onChange={(saturation, tx) =>
                        useProjectStore
                          .getState()
                          .updateImageProps(selectedObj.id, { saturation }, tx)
                      }
                    />
                    <ScrubNumberInput
                      label="Mono"
                      value={selectedObj.grading.grayscale}
                      min={0}
                      max={1}
                      step={0.02}
                      decimals={2}
                      onChange={(grayscale, tx) =>
                        useProjectStore
                          .getState()
                          .updateImageProps(selectedObj.id, { grayscale }, tx)
                      }
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Base Fill, Opacity & Stroke */}
            <div className="slv-section">
              <div className="slv-section-header">
                <span>Fill & Stroke</span>
              </div>
              <div className="slv-section-content">
                <ScrubNumberInput
                  label="Layer Opacity"
                  value={Math.round(selectedObj.material.opacity * 100)}
                  min={0}
                  max={100}
                  step={1}
                  decimals={0}
                  unit="%"
                  onChange={(pct, tx) =>
                    useProjectStore
                      .getState()
                      .updateObjectMaterial(
                        selectedObj.id,
                        { opacity: pct / 100 },
                        tx,
                      )
                  }
                  testId="scrub-layer-opacity"
                />

                {selectedObj.type !== 'image' && (
                  <>
                    <div className="slv-row">
                      <span>Base Fill</span>
                      <select
                        className="slv-select"
                        value={selectedObj.material.fill.type}
                        onChange={(e) =>
                          handleSwitchFillType(
                            selectedObj.id,
                            e.target.value as FillSpec['type'],
                          )
                        }
                        data-testid="select-fill-type"
                      >
                        <option value="solid">Solid Color</option>
                        <option value="linearGradient">Linear Gradient</option>
                        <option value="radialGradient">Radial Gradient</option>
                        <option value="none">None (Transparent)</option>
                      </select>
                    </div>

                    {selectedObj.material.fill.type === 'solid' && (
                      <div className="slv-row">
                        <input
                          type="color"
                          value={selectedObj.material.fill.color}
                          onChange={(e) => {
                            if (selectedObj.material.fill.type !== 'solid') return;
                            useProjectStore
                              .getState()
                              .updateObjectMaterial(
                                selectedObj.id,
                                {
                                  fill: {
                                    ...selectedObj.material.fill,
                                    color: e.target.value,
                                  },
                                },
                                'fill_color',
                              );
                          }}
                          data-testid="input-fill-color"
                        />
                        <div style={{ flex: 1 }}>
                          <ScrubNumberInput
                            label="Fill Alpha"
                            value={Math.round(
                              selectedObj.material.fill.opacity * 100,
                            )}
                            min={0}
                            max={100}
                            step={1}
                            decimals={0}
                            unit="%"
                            onChange={(pct, tx) => {
                              if (selectedObj.material.fill.type !== 'solid') return;
                              useProjectStore
                                .getState()
                                .updateObjectMaterial(
                                  selectedObj.id,
                                  {
                                    fill: {
                                      ...selectedObj.material.fill,
                                      opacity: pct / 100,
                                    },
                                  },
                                  tx,
                                );
                            }}
                            testId="scrub-fill-alpha"
                          />
                        </div>
                      </div>
                    )}

                    {(selectedObj.material.fill.type === 'linearGradient' ||
                      selectedObj.material.fill.type === 'radialGradient') && (
                      <>
                        {selectedObj.material.fill.type === 'linearGradient' && (
                          <ScrubNumberInput
                            label="Angle"
                            value={selectedObj.material.fill.angle}
                            min={0}
                            max={360}
                            step={1}
                            unit="°"
                            onChange={(angle, tx) => {
                              if (
                                selectedObj.material.fill.type !==
                                'linearGradient'
                              )
                                return;
                              useProjectStore
                                .getState()
                                .updateObjectMaterial(
                                  selectedObj.id,
                                  {
                                    fill: {
                                      ...selectedObj.material.fill,
                                      angle,
                                    },
                                  },
                                  tx,
                                );
                            }}
                          />
                        )}
                        {selectedObj.material.fill.stops.map((st, idx) => (
                          <div key={idx} className="slv-row">
                            <input
                              type="color"
                              value={st.color}
                              onChange={(e) => {
                                const f = selectedObj.material.fill;
                                if (
                                  f.type !== 'linearGradient' &&
                                  f.type !== 'radialGradient'
                                )
                                  return;
                                const stops = f.stops.map((s, i) =>
                                  i === idx
                                    ? { ...s, color: e.target.value }
                                    : s,
                                );
                                useProjectStore
                                  .getState()
                                  .updateObjectMaterial(selectedObj.id, {
                                    fill: { ...f, stops },
                                  });
                              }}
                            />
                            <div style={{ flex: 1 }}>
                              <ScrubNumberInput
                                label={`Stop ${idx + 1} α`}
                                value={Math.round(st.opacity * 100)}
                                min={0}
                                max={100}
                                step={1}
                                decimals={0}
                                unit="%"
                                onChange={(pct, tx) => {
                                  const f = selectedObj.material.fill;
                                  if (
                                    f.type !== 'linearGradient' &&
                                    f.type !== 'radialGradient'
                                  )
                                    return;
                                  const stops = f.stops.map((s, i) =>
                                    i === idx ? { ...s, opacity: pct / 100 } : s,
                                  );
                                  useProjectStore
                                    .getState()
                                    .updateObjectMaterial(
                                      selectedObj.id,
                                      { fill: { ...f, stops } },
                                      tx,
                                    );
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </>
                    )}
                  </>
                )}

                {/* Stroke */}
                <label className="slv-row" style={{ cursor: 'pointer' }}>
                  <span>Stroke Outline</span>
                  <input
                    type="checkbox"
                    checked={selectedObj.material.stroke.enabled}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(selectedObj.id, {
                          stroke: { enabled: e.target.checked },
                        })
                    }
                    data-testid="checkbox-stroke-enabled"
                  />
                </label>

                {selectedObj.material.stroke.enabled && (
                  <div className="slv-row">
                    <input
                      type="color"
                      value={selectedObj.material.stroke.color}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .updateObjectMaterial(
                            selectedObj.id,
                            { stroke: { color: e.target.value } },
                            'stroke_col',
                          )
                      }
                    />
                    <div style={{ flex: 1 }}>
                      <ScrubNumberInput
                        label="Width"
                        value={selectedObj.material.stroke.width}
                        min={0.5}
                        max={60}
                        step={0.5}
                        unit="px"
                        onChange={(width, tx) =>
                          useProjectStore
                            .getState()
                            .updateObjectMaterial(
                              selectedObj.id,
                              { stroke: { width } },
                              tx,
                            )
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Backdrop Blur & Liquid Glass (SPEC.md §3.1 — Complete Parameter Suite) */}
            <div className="slv-section" data-testid="section-liquid-glass">
              <div className="slv-section-header">
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selectedObj.material.glass.enabled}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(selectedObj.id, {
                          glass: { enabled: e.target.checked },
                        })
                    }
                    data-testid="checkbox-glass-enabled"
                  />
                  <span>Backdrop Blur & Liquid Glass</span>
                </label>
                <button
                  className="slv-btn"
                  style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                  onClick={() => useUIStore.getState().openDialog('savePreset')}
                  title="Save current material as My Preset"
                  data-testid="btn-inspector-save-preset"
                >
                  <Sparkles size={11} />
                  <span>Save</span>
                </button>
              </div>

              <div className="slv-section-content">
                {/* Preset Selector */}
                <div className="slv-row">
                  <span>Preset</span>
                  <select
                    className="slv-select"
                    value=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      useProjectStore
                        .getState()
                        .applyPresetToObjects(
                          selectedObjectIds,
                          e.target.value,
                        );
                    }}
                    data-testid="select-glass-preset"
                  >
                    <option value="">Apply Preset...</option>
                    {allPresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.builtIn ? p.name : `★ ${p.name}`}
                      </option>
                    ))}
                  </select>
                </div>

                <ScrubNumberInput
                  label="Backdrop Blur"
                  value={selectedObj.material.glass.backdropBlur}
                  min={0}
                  max={120}
                  step={1}
                  unit="px"
                  onChange={(backdropBlur, tx) =>
                    useProjectStore
                      .getState()
                      .updateObjectMaterial(
                        selectedObj.id,
                        { glass: { enabled: true, backdropBlur } },
                        tx,
                      )
                  }
                  testId="scrub-glass-blur"
                />

                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                  }}
                >
                  Liquid Refraction & Bevel
                </div>
                <div className="slv-grid-2">
                  <ScrubNumberInput
                    label="Refract"
                    value={selectedObj.material.glass.refractionStrength}
                    min={0}
                    max={2}
                    step={0.02}
                    decimals={2}
                    onChange={(refractionStrength, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(
                          selectedObj.id,
                          { glass: { enabled: true, refractionStrength } },
                          tx,
                        )
                    }
                    testId="scrub-glass-refraction"
                  />
                  <ScrubNumberInput
                    label="Bevel"
                    value={selectedObj.material.glass.bevelWidth}
                    min={1}
                    max={120}
                    step={1}
                    unit="px"
                    onChange={(bevelWidth, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(
                          selectedObj.id,
                          { glass: { bevelWidth } },
                          tx,
                        )
                    }
                    testId="scrub-glass-bevel"
                  />
                </div>
                <ScrubNumberInput
                  label="Chromatic Aberration"
                  value={selectedObj.material.glass.chromaticAberration}
                  min={0}
                  max={1}
                  step={0.01}
                  decimals={2}
                  onChange={(chromaticAberration, tx) =>
                    useProjectStore
                      .getState()
                      .updateObjectMaterial(
                        selectedObj.id,
                        { glass: { chromaticAberration } },
                        tx,
                      )
                  }
                  testId="scrub-glass-ca"
                />

                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                  }}
                >
                  Backdrop Color Correction
                </div>
                <div className="slv-grid-3">
                  <ScrubNumberInput
                    label="Sat"
                    value={selectedObj.material.glass.backdropSaturation}
                    min={0}
                    max={3}
                    step={0.05}
                    decimals={2}
                    onChange={(backdropSaturation, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(
                          selectedObj.id,
                          { glass: { backdropSaturation } },
                          tx,
                        )
                    }
                    testId="scrub-glass-saturation"
                  />
                  <ScrubNumberInput
                    label="Bright"
                    value={selectedObj.material.glass.backdropBrightness}
                    min={-1}
                    max={1}
                    step={0.02}
                    decimals={2}
                    onChange={(backdropBrightness, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(
                          selectedObj.id,
                          { glass: { backdropBrightness } },
                          tx,
                        )
                    }
                    testId="scrub-glass-brightness"
                  />
                  <ScrubNumberInput
                    label="Contr"
                    value={selectedObj.material.glass.backdropContrast}
                    min={0}
                    max={3}
                    step={0.05}
                    decimals={2}
                    onChange={(backdropContrast, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(
                          selectedObj.id,
                          { glass: { backdropContrast } },
                          tx,
                        )
                    }
                    testId="scrub-glass-contrast"
                  />
                </div>

                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                  }}
                >
                  Edge Highlight (Specular) & Frost Grain
                </div>
                <div className="slv-grid-3">
                  <ScrubNumberInput
                    label="Spec"
                    value={selectedObj.material.glass.specularIntensity}
                    min={0}
                    max={2}
                    step={0.05}
                    decimals={2}
                    onChange={(specularIntensity, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(
                          selectedObj.id,
                          { glass: { specularIntensity } },
                          tx,
                        )
                    }
                    testId="scrub-glass-specular"
                  />
                  <ScrubNumberInput
                    label="Angle"
                    value={selectedObj.material.glass.specularAngle}
                    min={0}
                    max={360}
                    step={2}
                    decimals={0}
                    unit="°"
                    onChange={(specularAngle, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(
                          selectedObj.id,
                          { glass: { specularAngle } },
                          tx,
                        )
                    }
                    testId="scrub-glass-spec-angle"
                  />
                  <ScrubNumberInput
                    label="Rim W"
                    value={selectedObj.material.glass.specularWidth}
                    min={1}
                    max={80}
                    step={1}
                    unit="px"
                    onChange={(specularWidth, tx) =>
                      useProjectStore
                        .getState()
                        .updateObjectMaterial(
                          selectedObj.id,
                          { glass: { specularWidth } },
                          tx,
                        )
                    }
                    testId="scrub-glass-spec-width"
                  />
                </div>
                <ScrubNumberInput
                  label="Frost Grain"
                  value={selectedObj.material.glass.grainIntensity}
                  min={0}
                  max={1}
                  step={0.02}
                  decimals={2}
                  onChange={(grainIntensity, tx) =>
                    useProjectStore
                      .getState()
                      .updateObjectMaterial(
                        selectedObj.id,
                        { glass: { grainIntensity } },
                        tx,
                      )
                  }
                  testId="scrub-glass-grain"
                />
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
