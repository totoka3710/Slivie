import React, { useMemo, useState } from 'react';
import {
  Diamond,
  Download,
  Layers,
  Plus,
  Repeat,
  Sliders,
  Sparkles,
  Trash2,
  Video,
  Volume2,
} from 'lucide-react';
import { ScrubNumberInput } from '@renderer/components/common/ScrubNumberInput';
import { PaneHeader } from '@renderer/components/floating/PaneHeader';
import { BezierGraphEditor } from '@renderer/components/timeline/BezierGraphEditor';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import {
  buildAnimationPresetExchange,
  buildGlassPresetExchange,
  BUILTIN_MATERIAL_PRESETS,
  createCustomAnimationPreset,
  createCustomPresetFromMaterial,
  serializePresetExchangeJson,
} from '@shared/schema/presets';
import {
  AnimationClip,
  CameraClip,
  CameraNode,
  FillSpec,
  SceneObject,
  ShapePrimitive,
} from '@shared/schema/project';
import {
  ANIMATABLE_PROPERTIES,
  evaluateProjectAtState,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import {
  ChartAdvancedSection,
  CodeAdvancedSection,
  MathAdvancedSection,
  TextAdvancedSection,
  VectorShapeAdvancedSection,
} from './Phase4AInspectorSections';
import {
  ImageAdvancedSection,
  Model3DAdvancedSection,
  ScriptEffectsInspectorSection,
  VideoAdvancedSection,
} from './Phase4BInspectorSections';
import {
  TranslationKey,
  translateAnimGroup,
  translateAnimProp,
  useI18n,
} from '@renderer/i18n';

const OBJECT_TYPE_KEY: Record<SceneObject['type'], TranslationKey> = {
  shape: 'inspector.objType.shape',
  container: 'inspector.objType.container',
  image: 'inspector.objType.image',
  video: 'inspector.objType.video',
  model3d: 'inspector.objType.model3d',
  text: 'inspector.objType.text',
  math: 'inspector.objType.math',
  code: 'inspector.objType.code',
  chart: 'inspector.objType.chart',
};

export interface InspectorPaneProps {
  isFloatingWindow?: boolean;
}

export const InspectorPane: React.FC<InspectorPaneProps> = ({
  isFloatingWindow = false,
}) => {
  const { locale, t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);
  const userPresets = useProjectStore((s) => s.userPresets);

  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const selectedActionPointId = useUIStore((s) => s.selectedActionPointId);
  const selectedCameraId = useUIStore((s) => s.selectedCameraId);
  const inspectorFocus = useUIStore((s) => s.inspectorFocus);
  const currentTime = useUIStore((s) => s.currentTime);
  const playbackMode = useUIStore((s) => s.playbackMode);
  const playbackStatus = useUIStore((s) => s.playbackStatus);
  const waitingApId = useUIStore((s) => s.waitingApId);
  const apWaitElapsed = useUIStore((s) => s.apWaitElapsed);
  const releaseTransition = useUIStore((s) => s.releaseTransition);
  const apSnapAutoKeyframe = useUIStore((s) => s.apSnapAutoKeyframe);

  const [newChannelProp, setNewChannelProp] = useState<string>('transform.y');

  const evaluatedScene = useMemo(
    () =>
      evaluateProjectAtState(project, {
        currentTime,
        playbackMode,
        status: playbackStatus,
        waitingApId,
        apWaitElapsed,
        releaseTransition,
      }),
    [
      project,
      currentTime,
      playbackMode,
      playbackStatus,
      waitingApId,
      apWaitElapsed,
      releaseTransition,
    ],
  );

  const selectedObj =
    selectedObjectIds.length > 0
      ? project.objects[selectedObjectIds[0]]
      : undefined;
  const evaluatedObj = selectedObj
    ? (evaluatedScene.objects[selectedObj.id] ?? selectedObj)
    : undefined;

  const selectedClip =
    selectedClipIds.length > 0 ? project.clips[selectedClipIds[0]] : undefined;

  const selectedAp = selectedActionPointId
    ? project.actionPoints.find((a) => a.id === selectedActionPointId)
    : undefined;

  const selectedCamera = selectedCameraId
    ? project.cameras[selectedCameraId]
    : undefined;

  const nonGroupTracks = useMemo(
    () => project.tracks.filter((t) => !t.isGroup),
    [project.tracks],
  );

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

  // Determine which panel should be displayed
  const showCameraPanel =
    Boolean(selectedCamera) && inspectorFocus === 'camera';

  const showActionPointPanel =
    !showCameraPanel &&
    Boolean(selectedAp) &&
    (inspectorFocus === 'actionPoint' || (!selectedObj && !selectedClip));

  const showClipPanel =
    !showCameraPanel &&
    !showActionPointPanel &&
    Boolean(selectedClip) &&
    (inspectorFocus === 'clip' || !selectedObj);

  const showObjectPanel =
    !showCameraPanel &&
    !showActionPointPanel &&
    !showClipPanel &&
    Boolean(selectedObj);

  const renderCameraNodeEditor = (
    cam: CameraNode,
    embeddedInClip = false,
  ): React.ReactNode => {
    const canDelete = Object.keys(project.cameras).length > 1;
    const defaultFov =
      (2 * Math.atan((project.settings.height * 0.5) / 1000) * 180) / Math.PI;
    return (
      <div
        className="slv-section"
        data-testid={
          embeddedInClip ? 'inspector-clip-camera-node' : 'inspector-camera-node'
        }
      >
        <div className="slv-section-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <Video size={12} />
            <span>
              {embeddedInClip
                ? t('inspector.cam.embeddedTitle')
                : t('inspector.cam.title')}
            </span>
          </span>
          <span className="slv-badge slv-badge-glass">
            {evaluatedScene.cameraEvaluation.activeCameraId === cam.id
              ? t('inspector.cam.activeBadge')
              : t('inspector.cam.badge')}
          </span>
        </div>
        <div className="slv-section-content">
          <input
            className="slv-input"
            value={cam.name}
            onChange={(e) =>
              useProjectStore
                .getState()
                .updateCameraNode(cam.id, { name: e.target.value })
            }
            data-testid="input-camera-name"
          />

          <div
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              color: 'var(--text-secondary)',
            }}
          >
            {t('inspector.cam.position')}
          </div>
          <div className="slv-grid-3">
            <ScrubNumberInput
              label="X"
              value={cam.x}
              step={5}
              onChange={(x, tx) =>
                useProjectStore.getState().updateCameraNode(cam.id, { x }, tx)
              }
              testId="scrub-cam-x"
            />
            <ScrubNumberInput
              label="Y"
              value={cam.y}
              step={5}
              onChange={(y, tx) =>
                useProjectStore.getState().updateCameraNode(cam.id, { y }, tx)
              }
              testId="scrub-cam-y"
            />
            <ScrubNumberInput
              label="Z"
              value={cam.z}
              step={10}
              onChange={(z, tx) =>
                useProjectStore.getState().updateCameraNode(cam.id, { z }, tx)
              }
              testId="scrub-cam-z"
            />
          </div>

          <div
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              color: 'var(--text-secondary)',
            }}
          >
            {t('inspector.cam.rotation')}
          </div>
          <div className="slv-grid-3">
            <ScrubNumberInput
              label="Rx"
              value={cam.rx}
              step={1}
              unit="°"
              onChange={(rx, tx) =>
                useProjectStore.getState().updateCameraNode(cam.id, { rx }, tx)
              }
              testId="scrub-cam-rx"
            />
            <ScrubNumberInput
              label="Ry"
              value={cam.ry}
              step={1}
              unit="°"
              onChange={(ry, tx) =>
                useProjectStore.getState().updateCameraNode(cam.id, { ry }, tx)
              }
              testId="scrub-cam-ry"
            />
            <ScrubNumberInput
              label="Rz"
              value={cam.rz}
              step={1}
              unit="°"
              onChange={(rz, tx) =>
                useProjectStore.getState().updateCameraNode(cam.id, { rz }, tx)
              }
              testId="scrub-cam-rz"
            />
          </div>

          <div
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              color: 'var(--text-secondary)',
            }}
          >
            {t('inspector.cam.lens')}
          </div>
          <div className="slv-grid-3">
            <ScrubNumberInput
              label="FOV"
              value={cam.fov}
              min={5}
              max={165}
              step={0.5}
              decimals={1}
              unit="°"
              onChange={(fov, tx) =>
                useProjectStore.getState().updateCameraNode(cam.id, { fov }, tx)
              }
              testId="scrub-cam-fov"
            />
            <ScrubNumberInput
              label={t('inspector.cam.near')}
              value={cam.near}
              min={1}
              max={5000}
              step={5}
              decimals={0}
              onChange={(near, tx) =>
                useProjectStore.getState().updateCameraNode(cam.id, { near }, tx)
              }
              testId="scrub-cam-near"
            />
            <ScrubNumberInput
              label={t('inspector.cam.far')}
              value={cam.far}
              min={100}
              max={100000}
              step={100}
              decimals={0}
              onChange={(far, tx) =>
                useProjectStore.getState().updateCameraNode(cam.id, { far }, tx)
              }
              testId="scrub-cam-far"
            />
          </div>

          <div
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              color: 'var(--text-secondary)',
            }}
          >
            {t('inspector.cam.quickPresets')}
          </div>
          <div className="slv-grid-2">
            <button
              className="slv-btn"
              style={{ height: 24, fontSize: 10.5 }}
              onClick={() =>
                useProjectStore.getState().updateCameraNode(cam.id, {
                  x: project.settings.width * 0.5,
                  y: project.settings.height * 0.5,
                  z: 1000,
                  rx: 0,
                  ry: 0,
                  rz: 0,
                  fov: defaultFov,
                })
              }
              data-testid="btn-cam-preset-front"
            >
              {t('inspector.cam.presetFront')}
            </button>
            <button
              className="slv-btn"
              style={{ height: 24, fontSize: 10.5 }}
              onClick={() =>
                useProjectStore.getState().updateCameraNode(cam.id, {
                  x: project.settings.width * 0.5,
                  y: project.settings.height * 0.5,
                  z: -1000,
                  rx: 0,
                  ry: 180,
                  rz: 0,
                  fov: defaultFov,
                })
              }
              data-testid="btn-cam-preset-rear"
            >
              {t('inspector.cam.presetRear')}
            </button>
            <button
              className="slv-btn"
              style={{ height: 24, fontSize: 10.5 }}
              onClick={() =>
                useProjectStore.getState().updateCameraNode(cam.id, {
                  x: project.settings.width * 0.5 + 580,
                  y: project.settings.height * 0.5 - 160,
                  z: 900,
                  rx: -9,
                  ry: 33,
                  rz: 0,
                })
              }
              data-testid="btn-cam-preset-angle"
            >
              {t('inspector.cam.presetAngle')}
            </button>
            <button
              className="slv-btn"
              style={{ height: 24, fontSize: 10.5 }}
              onClick={() =>
                useProjectStore.getState().updateCameraNode(cam.id, {
                  z: 520,
                })
              }
              data-testid="btn-cam-preset-zoom"
            >
              {t('inspector.cam.presetZoom')}
            </button>
          </div>

          {!embeddedInClip && (
            <div className="slv-row">
              <button
                className="slv-btn slv-btn-primary"
                style={{ flex: 1 }}
                onClick={() => {
                  const cid = useProjectStore
                    .getState()
                    .addCameraClip(cam.id, { startTime: currentTime });
                  useUIStore.getState().selectClips([cid], true);
                }}
                data-testid="btn-cam-add-clip"
              >
                <Plus size={12} />
                <span>{t('inspector.cam.addClipPlayhead')}</span>
              </button>
              <button
                className="slv-btn slv-btn-danger"
                disabled={!canDelete}
                onClick={() => {
                  if (useProjectStore.getState().deleteCameraNode(cam.id)) {
                    useUIStore.getState().selectCamera(null);
                  }
                }}
                title={t('inspector.cam.deleteTitle')}
                data-testid="btn-delete-camera"
              >
                <Trash2 size={12} />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  const linkedAnimationsForSelectedObj = useMemo(() => {
    if (!selectedObj) return [];
    return Object.values(project.clips).filter(
      (c): c is AnimationClip =>
        c.kind === 'animation' && c.targetObjectIds.includes(selectedObj.id),
    );
  }, [project.clips, selectedObj]);

  return (
    <aside
      className="slv-pane"
      style={{ width: '100%', height: '100%' }}
      data-testid="inspector-pane"
    >
      <PaneHeader
        paneId="inspector"
        title={t('inspector.title')}
        isFloatingWindow={isFloatingWindow}
        onCollapse={
          isFloatingWindow
            ? undefined
            : () => useUIStore.getState().setRightPaneCollapsed(true)
        }
      />

      {/* Context Switcher Tabs when both an Object and a Clip are selected */}
      {selectedObj && selectedClip && (
        <div className="slv-tabs">
          <button
            className={`slv-tab ${showObjectPanel ? 'active' : ''}`}
            onClick={() => useUIStore.getState().setInspectorFocus('object')}
            data-testid="tab-inspector-object"
          >
            {t('inspector.tab.object', { name: selectedObj.name })}
          </button>
          <button
            className={`slv-tab ${showClipPanel ? 'active' : ''}`}
            onClick={() => useUIStore.getState().setInspectorFocus('clip')}
            data-testid="tab-inspector-clip"
          >
            {t('inspector.tab.clip', {
              kind: t(`inspector.clipKind.${selectedClip.kind}`),
            })}
          </button>
        </div>
      )}

      <div className="slv-pane-body">
        {/* ================================================================ */}
        {/* 0. Selected 3D Camera Node Inspector                             */}
        {/* ================================================================ */}
        {showCameraPanel && selectedCamera && renderCameraNodeEditor(selectedCamera, false)}

        {/* ================================================================ */}
        {/* 1. Action Point & Method ② Timeline Waiting Loop Inspector       */}
        {/* ================================================================ */}
        {showActionPointPanel && selectedAp && (
          <>
            <div className="slv-section" data-testid="inspector-action-point">
              <div className="slv-section-header">
                <span>{t('inspector.ap.title')}</span>
                <span className="slv-badge slv-badge-glass">AP</span>
              </div>
              <div className="slv-section-content">
                <div>
                  <div
                    style={{ marginBottom: 3, color: 'var(--text-secondary)' }}
                  >
                    {t('inspector.ap.label')}
                  </div>
                  <input
                    className="slv-input"
                    value={selectedAp.name}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .updateActionPoint(selectedAp.id, {
                          name: e.target.value,
                        })
                    }
                    data-testid="input-ap-name"
                  />
                </div>
                <ScrubNumberInput
                  label={t('inspector.ap.time')}
                  value={selectedAp.time}
                  min={0}
                  max={project.settings.duration}
                  step={0.05}
                  decimals={2}
                  unit="s"
                  onChange={(timeVal, tx) =>
                    useProjectStore
                      .getState()
                      .updateActionPoint(selectedAp.id, { time: timeVal }, tx)
                  }
                  testId="scrub-ap-time"
                />

                <div className="slv-row">
                  <button
                    className="slv-btn"
                    style={{ flex: 1 }}
                    onClick={() => {
                      useUIStore.getState().setIsPlaying(false);
                      useUIStore.getState().setCurrentTime(selectedAp.time);
                    }}
                    data-testid="btn-ap-jump-playhead"
                  >
                    <Diamond size={11} />
                    <span>{t('inspector.ap.snapPlayhead')}</span>
                  </button>
                  <button
                    className="slv-btn slv-btn-danger"
                    onClick={() => {
                      useProjectStore
                        .getState()
                        .removeActionPoint(selectedAp.id);
                      useUIStore.getState().selectActionPoint(null);
                    }}
                    data-testid="btn-delete-ap"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            </div>

            {/* Method ②: Timeline Waiting Loop Region (SPEC.md §5.5 方式②) */}
            <div className="slv-section" data-testid="section-ap-loop-region">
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
                    checked={Boolean(selectedAp.loopRegion?.enabled)}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      const defaultStart = Math.max(0, selectedAp.time - 1.5);
                      const defaultEnd = Math.max(
                        defaultStart + 0.5,
                        selectedAp.time,
                      );
                      useProjectStore
                        .getState()
                        .updateActionPoint(selectedAp.id, {
                          loopRegion: {
                            enabled,
                            startTime:
                              selectedAp.loopRegion?.startTime ?? defaultStart,
                            endTime:
                              selectedAp.loopRegion?.endTime ?? defaultEnd,
                            releaseMode:
                              selectedAp.loopRegion?.releaseMode ??
                              'immediateDynamic',
                          },
                        });
                    }}
                    data-testid="checkbox-ap-loop-enabled"
                  />
                  <span>{t('inspector.ap.loopRegionTitle')}</span>
                </label>
              </div>

              {selectedAp.loopRegion?.enabled && (
                <div className="slv-section-content">
                  <div className="slv-grid-2">
                    <ScrubNumberInput
                      label={t('inspector.ap.loopIn')}
                      value={selectedAp.loopRegion.startTime}
                      min={0}
                      max={Math.max(0, selectedAp.loopRegion.endTime - 0.1)}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(startTime, tx) => {
                        if (!selectedAp.loopRegion) return;
                        useProjectStore
                          .getState()
                          .updateActionPoint(
                            selectedAp.id,
                            {
                              loopRegion: {
                                ...selectedAp.loopRegion,
                                startTime,
                              },
                            },
                            tx,
                          );
                      }}
                      testId="scrub-ap-loop-start"
                    />
                    <ScrubNumberInput
                      label={t('inspector.ap.loopOut')}
                      value={selectedAp.loopRegion.endTime}
                      min={selectedAp.loopRegion.startTime + 0.1}
                      max={project.settings.duration}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(endTime, tx) => {
                        if (!selectedAp.loopRegion) return;
                        useProjectStore
                          .getState()
                          .updateActionPoint(
                            selectedAp.id,
                            {
                              loopRegion: {
                                ...selectedAp.loopRegion,
                                endTime,
                              },
                            },
                            tx,
                          );
                      }}
                      testId="scrub-ap-loop-end"
                    />
                  </div>

                  <div>
                    <div
                      style={{
                        marginBottom: 3,
                        fontSize: 11,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {t('inspector.ap.releaseBehavior')}
                    </div>
                    <select
                      className="slv-select"
                      style={{ width: '100%' }}
                      value={selectedAp.loopRegion.releaseMode}
                      onChange={(e) => {
                        if (!selectedAp.loopRegion) return;
                        useProjectStore
                          .getState()
                          .updateActionPoint(selectedAp.id, {
                            loopRegion: {
                              ...selectedAp.loopRegion,
                              releaseMode: e.target.value as
                                | 'completeCycle'
                                | 'immediateDynamic',
                            },
                          });
                      }}
                      data-testid="select-ap-release-mode"
                    >
                      <option value="immediateDynamic">
                        {t('inspector.ap.releaseImmediate')}
                      </option>
                      <option value="completeCycle">
                        {t('inspector.ap.releaseCycle')}
                      </option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Video Export Hold & Audio Speed Policy */}
            <div className="slv-section">
              <div className="slv-section-header">
                <span>{t('inspector.ap.exportAudioPolicy')}</span>
              </div>
              <div className="slv-section-content">
                <div className="slv-grid-2">
                  <ScrubNumberInput
                    label={t('inspector.ap.hold')}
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
                    testId="scrub-ap-export-hold"
                  />
                  <ScrubNumberInput
                    label={t('inspector.ap.cycles')}
                    value={selectedAp.exportLoopCycles}
                    min={1}
                    max={20}
                    step={1}
                    decimals={0}
                    onChange={(v, tx) =>
                      useProjectStore
                        .getState()
                        .updateActionPoint(
                          selectedAp.id,
                          { exportLoopCycles: Math.max(1, Math.round(v)) },
                          tx,
                        )
                    }
                    testId="scrub-ap-export-cycles"
                  />
                </div>
                <label className="slv-row" style={{ cursor: 'pointer' }}>
                  <span>{t('inspector.ap.ffAudio')}</span>
                  <input
                    type="checkbox"
                    checked={selectedAp.audioPolicy?.fastForwardAudio ?? true}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .updateActionPoint(selectedAp.id, {
                          audioPolicy: {
                            ...selectedAp.audioPolicy,
                            fastForwardAudio: e.target.checked,
                          },
                        })
                    }
                    data-testid="checkbox-ap-ff-audio"
                  />
                </label>
                <label className="slv-row" style={{ cursor: 'pointer' }}>
                  <span>{t('inspector.ap.revAudio')}</span>
                  <input
                    type="checkbox"
                    checked={selectedAp.audioPolicy?.reverseAudio ?? false}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .updateActionPoint(selectedAp.id, {
                          audioPolicy: {
                            ...selectedAp.audioPolicy,
                            reverseAudio: e.target.checked,
                          },
                        })
                    }
                    data-testid="checkbox-ap-rev-audio"
                  />
                </label>
              </div>
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* 2. Selected Timeline Clip Inspector (Animation / Audio / Camera) */}
        {/* ================================================================ */}
        {showClipPanel && selectedClip && (
          <>
            {/* 2A. Animation Clip Inspector */}
            {selectedClip.kind === 'animation' && (
              <>
                <div
                  className="slv-section"
                  data-testid="inspector-animation-clip"
                >
                  <div className="slv-section-header">
                    <span>{t('inspector.anim.title')}</span>
                    <span className="slv-badge slv-badge-glass">
                      {selectedClip.interpolationMode.toUpperCase()}
                    </span>
                  </div>
                  <div className="slv-section-content">
                    <input
                      className="slv-input"
                      value={selectedClip.name}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .updateAnimationClip(selectedClip.id, {
                            name: e.target.value,
                          })
                      }
                      data-testid="input-anim-clip-name"
                    />

                    <div className="slv-row">
                      <span>{t('inspector.anim.track')}</span>
                      <select
                        className="slv-select"
                        style={{ maxWidth: 165 }}
                        value={selectedClip.trackId}
                        onChange={(e) =>
                          useProjectStore
                            .getState()
                            .updateAnimationClip(selectedClip.id, {
                              trackId: e.target.value,
                            })
                        }
                        data-testid="select-anim-clip-track"
                      >
                        {nonGroupTracks.map((tr) => (
                          <option key={tr.id} value={tr.id}>
                            {tr.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="slv-grid-2">
                      <ScrubNumberInput
                        label={t('inspector.anim.start')}
                        value={selectedClip.startTime}
                        min={0}
                        max={project.settings.duration}
                        step={0.05}
                        decimals={2}
                        unit="s"
                        onChange={(startTime, tx) =>
                          useProjectStore
                            .getState()
                            .updateAnimationClip(
                              selectedClip.id,
                              { startTime },
                              tx,
                            )
                        }
                        testId="scrub-anim-start"
                      />
                      <ScrubNumberInput
                        label={t('inspector.anim.dur')}
                        value={selectedClip.duration}
                        min={0.05}
                        max={project.settings.duration}
                        step={0.05}
                        decimals={2}
                        unit="s"
                        onChange={(duration, tx) =>
                          useProjectStore
                            .getState()
                            .updateAnimationClip(
                              selectedClip.id,
                              { duration },
                              tx,
                            )
                        }
                        testId="scrub-anim-duration"
                      />
                    </div>

                    <div className="slv-row">
                      <span>{t('inspector.anim.mode')}</span>
                      <select
                        className="slv-select"
                        value={selectedClip.interpolationMode}
                        onChange={(e) =>
                          useProjectStore
                            .getState()
                            .updateAnimationClip(selectedClip.id, {
                              interpolationMode: e.target.value as 'to' | 'by',
                            })
                        }
                        data-testid="select-anim-mode"
                      >
                        <option value="to">{t('inspector.anim.modeTo')}</option>
                        <option value="by">{t('inspector.anim.modeBy')}</option>
                      </select>
                    </div>

                    {selectedClip.interpolationMode === 'by' && (
                      <>
                        <div className="slv-row">
                          <span>{t('inspector.anim.byOp')}</span>
                          <select
                            className="slv-select"
                            value={selectedClip.byOperation ?? 'add'}
                            onChange={(e) =>
                              useProjectStore
                                .getState()
                                .updateAnimationClip(selectedClip.id, {
                                  byOperation: e.target.value as
                                    | 'add'
                                    | 'multiply',
                                })
                            }
                            data-testid="select-anim-by-op"
                          >
                            <option value="add">
                              {t('inspector.anim.byAdd')}
                            </option>
                            <option value="multiply">
                              {t('inspector.anim.byMultiply')}
                            </option>
                          </select>
                        </div>

                        <label className="slv-row" style={{ cursor: 'pointer' }}>
                          <span>{t('inspector.anim.periodicWave')}</span>
                          <input
                            type="checkbox"
                            checked={Boolean(selectedClip.byWave?.enabled)}
                            onChange={(e) =>
                              useProjectStore
                                .getState()
                                .updateAnimationClip(selectedClip.id, {
                                  byWave: {
                                    enabled: e.target.checked,
                                    waveform:
                                      selectedClip.byWave?.waveform ?? 'sine',
                                    frequencyHz:
                                      selectedClip.byWave?.frequencyHz ?? 1.0,
                                  },
                                })
                            }
                            data-testid="checkbox-anim-wave-enabled"
                          />
                        </label>

                        {selectedClip.byWave?.enabled && (
                          <div className="slv-grid-2">
                            <select
                              className="slv-select"
                              value={selectedClip.byWave.waveform}
                              onChange={(e) =>
                                useProjectStore
                                  .getState()
                                  .updateAnimationClip(selectedClip.id, {
                                    byWave: {
                                      enabled: true,
                                      waveform: e.target.value as
                                        | 'sine'
                                        | 'cosine'
                                        | 'triangle'
                                        | 'sawtooth',
                                      frequencyHz:
                                        selectedClip.byWave?.frequencyHz ?? 1.0,
                                    },
                                  })
                              }
                              data-testid="select-anim-waveform"
                            >
                              <option value="sine">
                                {t('inspector.anim.waveSine')}
                              </option>
                              <option value="cosine">
                                {t('inspector.anim.waveCosine')}
                              </option>
                              <option value="triangle">
                                {t('inspector.anim.waveTriangle')}
                              </option>
                              <option value="sawtooth">
                                {t('inspector.anim.waveSawtooth')}
                              </option>
                            </select>
                            <ScrubNumberInput
                              label={t('inspector.anim.freq')}
                              value={selectedClip.byWave.frequencyHz}
                              min={0.05}
                              max={20}
                              step={0.1}
                              decimals={2}
                              unit="Hz"
                              onChange={(frequencyHz, tx) =>
                                useProjectStore
                                  .getState()
                                  .updateAnimationClip(
                                    selectedClip.id,
                                    {
                                      byWave: {
                                        enabled: true,
                                        waveform:
                                          selectedClip.byWave?.waveform ??
                                          'sine',
                                        frequencyHz,
                                      },
                                    },
                                    tx,
                                  )
                              }
                              testId="scrub-anim-wave-freq"
                            />
                          </div>
                        )}
                      </>
                    )}

                    {/* Method ① Individual Clip AP Waiting Loop (SPEC.md §5.5 方式①) */}
                    <label className="slv-row" style={{ cursor: 'pointer' }}>
                      <span>{t('inspector.anim.loopUntilAp')}</span>
                      <input
                        type="checkbox"
                        checked={selectedClip.loopUntilNextAP}
                        onChange={(e) =>
                          useProjectStore
                            .getState()
                            .updateAnimationClip(selectedClip.id, {
                              loopUntilNextAP: e.target.checked,
                            })
                        }
                        data-testid="checkbox-anim-loop-ap"
                      />
                    </label>

                    <div className="slv-row">
                      <button
                        className="slv-btn"
                        style={{ flex: 1 }}
                        onClick={() =>
                          useUIStore
                            .getState()
                            .setExpandedClipId(selectedClip.id)
                        }
                        data-testid="btn-inspector-expand-drawer"
                      >
                        <Sliders size={12} />
                        <span>{t('inspector.anim.graphDrawer')}</span>
                      </button>
                      <button
                        className="slv-btn"
                        title={t('inspector.anim.savePresetTitle')}
                        onClick={() => {
                          const prs = useProjectStore
                            .getState()
                            .saveCustomAnimationPreset(
                              selectedClip.name,
                              selectedClip,
                            );
                          useUIStore
                            .getState()
                            .setStatusMessage(
                              t('status.animPresetSaved', { name: prs.name }),
                            );
                        }}
                        data-testid="btn-anim-save-preset"
                      >
                        <Sparkles size={11} />
                        <span>{t('inspector.anim.preset')}</span>
                      </button>
                      <button
                        className="slv-btn slv-btn-icon"
                        title={t('inspector.anim.exportJsonTitle')}
                        onClick={() => {
                          if (!window.slivieApi) return;
                          const preset = createCustomAnimationPreset(
                            selectedClip.name,
                            selectedClip,
                          );
                          const jsonContent = serializePresetExchangeJson(
                            buildAnimationPresetExchange(preset),
                          );
                          void window.slivieApi
                            .exportJsonPresetFile({
                              suggestedName: `${selectedClip.name}_anim`,
                              jsonContent,
                            })
                            .then((res) => {
                              if (!res.canceled && res.filePath) {
                                useUIStore
                                  .getState()
                                  .setStatusMessage(
                                    t('status.animPresetExported', {
                                      path: res.filePath,
                                    }),
                                  );
                              }
                            });
                        }}
                        data-testid="btn-anim-export-json"
                      >
                        <Download size={12} />
                      </button>
                      <button
                        className="slv-btn slv-btn-danger"
                        title={t('common.delete')}
                        onClick={() => {
                          useProjectStore
                            .getState()
                            .deleteClips([selectedClip.id]);
                          useUIStore.getState().selectClips([], false);
                        }}
                        data-testid="btn-delete-clip"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Many-to-Many Targets & Stagger Delay (SPEC.md §5.2) */}
                <div className="slv-section" data-testid="section-anim-targets">
                  <div className="slv-section-header">
                    <span>
                      {t('inspector.anim.targetsTitle', {
                        count: selectedClip.targetObjectIds.length,
                      })}
                    </span>
                  </div>
                  <div className="slv-section-content">
                    <ScrubNumberInput
                      label={t('inspector.anim.staggerDelay')}
                      value={selectedClip.staggerSeconds}
                      min={0}
                      max={10}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(staggerSeconds, tx) =>
                        useProjectStore
                          .getState()
                          .updateAnimationClip(
                            selectedClip.id,
                            { staggerSeconds },
                            tx,
                          )
                      }
                      testId="scrub-anim-stagger"
                    />

                    {selectedObjectIds.length > 0 && (
                      <button
                        className="slv-btn"
                        onClick={() =>
                          useProjectStore
                            .getState()
                            .setAnimationClipTargets(
                              selectedClip.id,
                              selectedObjectIds,
                            )
                        }
                        data-testid="btn-anim-bind-selected"
                      >
                        {t('inspector.anim.bindSelected', {
                          count: selectedObjectIds.length,
                        })}
                      </button>
                    )}

                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        maxHeight: 150,
                        overflowY: 'auto',
                      }}
                    >
                      {Object.values(project.objects).map((obj) => {
                        const orderIdx = selectedClip.targetObjectIds.indexOf(
                          obj.id,
                        );
                        const isBound = orderIdx !== -1;
                        return (
                          <label
                            key={obj.id}
                            className="slv-row"
                            style={{
                              padding: '3px 6px',
                              borderRadius: 4,
                              background: isBound
                                ? 'var(--accent-soft)'
                                : 'transparent',
                              cursor: 'pointer',
                            }}
                          >
                            <span
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                overflow: 'hidden',
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={isBound}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...selectedClip.targetObjectIds, obj.id]
                                    : selectedClip.targetObjectIds.filter(
                                        (id) => id !== obj.id,
                                      );
                                  useProjectStore
                                    .getState()
                                    .setAnimationClipTargets(
                                      selectedClip.id,
                                      next,
                                    );
                                }}
                                data-testid={`checkbox-anim-target-${obj.id}`}
                              />
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {obj.name}
                              </span>
                            </span>
                            {isBound && (
                              <span className="slv-badge slv-badge-glass">
                                #{orderIdx + 1} (+
                                {(
                                  orderIdx * selectedClip.staggerSeconds
                                ).toFixed(2)}
                                s)
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Channels & Bezier Easing Quick Inspector */}
                <div className="slv-section">
                  <div className="slv-section-header">
                    <span>{t('inspector.anim.channelsTitle')}</span>
                  </div>
                  <div className="slv-section-content">
                    <div className="slv-row">
                      <select
                        className="slv-select"
                        style={{ flex: 1 }}
                        value={newChannelProp}
                        onChange={(e) => setNewChannelProp(e.target.value)}
                        data-testid="select-inspector-add-channel"
                      >
                        {ANIMATABLE_PROPERTIES.map((p) => (
                          <option key={p.path} value={p.path}>
                            {translateAnimGroup(locale, p.group)}:{' '}
                            {translateAnimProp(locale, p.path, p.label)}
                          </option>
                        ))}
                        {(() => {
                          const targetObj = selectedClip.targetObjectIds[0]
                            ? project.objects[selectedClip.targetObjectIds[0]]
                            : undefined;
                          if (!targetObj || targetObj.scriptEffects.length === 0) {
                            return null;
                          }
                          const items: React.ReactNode[] = [];
                          for (const eff of targetObj.scriptEffects) {
                            const scr = project.scripts.find(
                              (s) => s.id === eff.scriptId,
                            );
                            if (!scr) continue;
                            for (const p of scr.params) {
                              if (
                                p.control === 'slider' ||
                                p.control === 'number' ||
                                p.control === 'color'
                              ) {
                                const propPath = `scriptEffects.${eff.id}.params.${p.key}`;
                                items.push(
                                  <option key={propPath} value={propPath}>
                                    {t('inspector.anim.scriptPrefix', {
                                      name: scr.name,
                                      label: p.label,
                                    })}
                                  </option>,
                                );
                              }
                            }
                          }
                          return items;
                        })()}
                      </select>
                      <button
                        className="slv-btn"
                        onClick={() =>
                          useProjectStore
                            .getState()
                            .addAnimationChannel(
                              selectedClip.id,
                              newChannelProp,
                              currentTime,
                            )
                        }
                        data-testid="btn-inspector-add-channel"
                      >
                        <Plus size={12} />
                        <span>{t('common.add')}</span>
                      </button>
                    </div>

                    {selectedClip.channels.map((ch) => {
                      const meta = ANIMATABLE_PROPERTIES.find(
                        (p) => p.path === ch.property,
                      );
                      const lastKf = ch.keyframes[ch.keyframes.length - 1];
                      return (
                        <div
                          key={ch.property}
                          style={{
                            border: '1px solid var(--border-subtle)',
                            borderRadius: 5,
                            padding: 6,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 5,
                          }}
                        >
                          <div className="slv-row">
                            <strong>
                              {meta
                                ? translateAnimProp(
                                    locale,
                                    meta.path,
                                    meta.label,
                                  )
                                : ch.property}
                            </strong>
                            <button
                              className="slv-btn slv-btn-icon"
                              style={{ height: 20, minWidth: 20 }}
                              disabled={selectedClip.channels.length <= 1}
                              onClick={() =>
                                useProjectStore
                                  .getState()
                                  .removeAnimationChannel(
                                    selectedClip.id,
                                    ch.property,
                                  )
                              }
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                          {ch.keyframes.map((kf, kIdx) => (
                            <div key={kf.id} className="slv-row">
                              <span
                                style={{
                                  fontSize: 10.5,
                                  color: 'var(--text-secondary)',
                                  minWidth: 52,
                                }}
                              >
                                ◆ {Math.round(kf.offset * 100)}%
                                {kIdx === 0 && kf.fromCurrent
                                  ? t('inspector.anim.curSuffix')
                                  : ''}
                              </span>
                              {typeof kf.value === 'string' &&
                              kf.value.startsWith('#') ? (
                                <input
                                  type="color"
                                  value={kf.value}
                                  onChange={(e) =>
                                    useProjectStore
                                      .getState()
                                      .updateAnimationKeyframe(
                                        selectedClip.id,
                                        ch.property,
                                        kf.id,
                                        { value: e.target.value },
                                        `kf_${kf.id}`,
                                      )
                                  }
                                />
                              ) : (
                                <div style={{ flex: 1 }}>
                                  <ScrubNumberInput
                                    label={t('inspector.anim.val')}
                                    value={Number(kf.value) || 0}
                                    step={meta?.step ?? 1}
                                    decimals={2}
                                    onChange={(val, tx) =>
                                      useProjectStore
                                        .getState()
                                        .updateAnimationKeyframe(
                                          selectedClip.id,
                                          ch.property,
                                          kf.id,
                                          { value: val },
                                          tx,
                                        )
                                    }
                                    testId={`scrub-channel-kf-${ch.property}-${kIdx}`}
                                  />
                                </div>
                              )}
                            </div>
                          ))}
                          {lastKf && ch === selectedClip.channels[0] && (
                            <div style={{ marginTop: 4, overflowX: 'auto' }}>
                              <BezierGraphEditor
                                easing={lastKf.easing}
                                onChange={(nextEasing, tx) =>
                                  useProjectStore
                                    .getState()
                                    .applyEasingToClipOrKeyframe(
                                      {
                                        clipId: selectedClip.id,
                                        easing: nextEasing,
                                      },
                                      tx,
                                    )
                                }
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* 2B. Audio Clip Inspector (SPEC.md §5.1 & §7.2) */}
            {selectedClip.kind === 'audio' && (
              <div className="slv-section" data-testid="inspector-audio-clip">
                <div className="slv-section-header">
                  <span>{t('inspector.audio.title')}</span>
                  <span
                    className={`slv-badge ${
                      assetStatuses[selectedClip.assetId]?.online
                        ? 'slv-badge-online'
                        : 'slv-badge-offline'
                    }`}
                  >
                    {assetStatuses[selectedClip.assetId]?.online
                      ? t('common.online')
                      : t('common.mediaOffline')}
                  </span>
                </div>
                <div className="slv-section-content">
                  <div className="slv-row">
                    <strong>
                      <Volume2
                        size={12}
                        style={{ verticalAlign: 'middle', marginRight: 4 }}
                      />
                      {project.assets[selectedClip.assetId]?.name ??
                        t('inspector.audio.fallbackName')}
                    </strong>
                  </div>

                  {!assetStatuses[selectedClip.assetId]?.online && (
                    <button
                      className="slv-btn slv-btn-danger"
                      onClick={() =>
                        useUIStore.getState().openDialog('relinkMedia')
                      }
                    >
                      {t('inspector.audio.relinkBtn')}
                    </button>
                  )}

                  <div className="slv-row">
                    <span>{t('inspector.anim.track')}</span>
                    <select
                      className="slv-select"
                      style={{ maxWidth: 165 }}
                      value={selectedClip.trackId}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .updateAudioClip(selectedClip.id, {
                            trackId: e.target.value,
                          })
                      }
                      data-testid="select-audio-clip-track"
                    >
                      {nonGroupTracks.map((tr) => (
                        <option key={tr.id} value={tr.id}>
                          {tr.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="slv-grid-2">
                    <ScrubNumberInput
                      label={t('inspector.anim.start')}
                      value={selectedClip.startTime}
                      min={0}
                      max={project.settings.duration}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(startTime, tx) =>
                        useProjectStore
                          .getState()
                          .updateAudioClip(selectedClip.id, { startTime }, tx)
                      }
                      testId="scrub-audio-start"
                    />
                    <ScrubNumberInput
                      label={t('inspector.anim.dur')}
                      value={selectedClip.duration}
                      min={0.05}
                      max={project.settings.duration}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(duration, tx) =>
                        useProjectStore
                          .getState()
                          .updateAudioClip(selectedClip.id, { duration }, tx)
                      }
                      testId="scrub-audio-duration"
                    />
                  </div>

                  <ScrubNumberInput
                    label={t('inspector.audio.trimIn')}
                    value={selectedClip.trimIn}
                    min={0}
                    max={3600}
                    step={0.05}
                    decimals={2}
                    unit="s"
                    onChange={(trimIn, tx) =>
                      useProjectStore
                        .getState()
                        .updateAudioClip(selectedClip.id, { trimIn }, tx)
                    }
                    testId="scrub-audio-trim-in"
                  />

                  <ScrubNumberInput
                    label={t('inspector.audio.volumeGain')}
                    value={selectedClip.gain}
                    min={0}
                    max={4}
                    step={0.05}
                    decimals={2}
                    unit="x"
                    onChange={(gain, tx) =>
                      useProjectStore
                        .getState()
                        .updateAudioClip(selectedClip.id, { gain }, tx)
                    }
                    testId="scrub-audio-gain"
                  />

                  <div className="slv-grid-2">
                    <ScrubNumberInput
                      label={t('inspector.audio.fadeIn')}
                      value={selectedClip.fadeInDuration}
                      min={0}
                      max={selectedClip.duration}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(fadeInDuration, tx) =>
                        useProjectStore
                          .getState()
                          .updateAudioClip(
                            selectedClip.id,
                            { fadeInDuration },
                            tx,
                          )
                      }
                      testId="scrub-audio-fade-in"
                    />
                    <ScrubNumberInput
                      label={t('inspector.audio.fadeOut')}
                      value={selectedClip.fadeOutDuration}
                      min={0}
                      max={selectedClip.duration}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(fadeOutDuration, tx) =>
                        useProjectStore
                          .getState()
                          .updateAudioClip(
                            selectedClip.id,
                            { fadeOutDuration },
                            tx,
                          )
                      }
                      testId="scrub-audio-fade-out"
                    />
                  </div>

                  <div className="slv-row">
                    <span>{t('inspector.audio.ffAudio')}</span>
                    <select
                      className="slv-select"
                      value={selectedClip.playOnFastForward}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .updateAudioClip(selectedClip.id, {
                            playOnFastForward: e.target.value as
                              | 'inherit'
                              | 'on'
                              | 'off',
                          })
                      }
                      data-testid="select-audio-ff-policy"
                    >
                      <option value="inherit">
                        {t('inspector.audio.inheritFf')}
                      </option>
                      <option value="on">
                        {t('inspector.audio.alwaysOn')}
                      </option>
                      <option value="off">{t('inspector.audio.muted')}</option>
                    </select>
                  </div>

                  <div className="slv-row">
                    <span>{t('inspector.audio.revAudio')}</span>
                    <select
                      className="slv-select"
                      value={selectedClip.playOnReverse}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .updateAudioClip(selectedClip.id, {
                            playOnReverse: e.target.value as
                              | 'inherit'
                              | 'on'
                              | 'off',
                          })
                      }
                      data-testid="select-audio-rev-policy"
                    >
                      <option value="inherit">
                        {t('inspector.audio.inheritRev')}
                      </option>
                      <option value="on">
                        {t('inspector.audio.playReversed')}
                      </option>
                      <option value="off">{t('inspector.audio.muted')}</option>
                    </select>
                  </div>

                  {(() => {
                    const clipTrack = project.tracks.find(
                      (tr) => tr.id === selectedClip.trackId,
                    );
                    if (!clipTrack) return null;
                    return (
                      <div
                        style={{
                          borderTop: '1px solid var(--border-subtle)',
                          paddingTop: 6,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div
                          style={{
                            fontSize: 10.5,
                            color: 'var(--text-secondary)',
                            fontWeight: 600,
                          }}
                        >
                          {t('inspector.audio.trackPolicyTitle', {
                            name: clipTrack.name,
                          })}
                        </div>
                        <div className="slv-row">
                          <span>{t('inspector.audio.trackFf')}</span>
                          <select
                            className="slv-select"
                            value={clipTrack.audioPolicy?.fastForwardAudio ?? 'inherit'}
                            onChange={(e) =>
                              useProjectStore
                                .getState()
                                .updateTrack(clipTrack.id, {
                                  audioPolicy: {
                                    ...clipTrack.audioPolicy,
                                    fastForwardAudio: e.target.value as
                                      | 'inherit'
                                      | 'on'
                                      | 'off',
                                  },
                                })
                            }
                            data-testid="select-track-ff-policy"
                          >
                            <option value="inherit">
                              {t('inspector.audio.inheritAp')}
                            </option>
                            <option value="on">
                              {t('inspector.audio.forceOn')}
                            </option>
                            <option value="off">
                              {t('inspector.audio.forceMuted')}
                            </option>
                          </select>
                        </div>
                        <div className="slv-row">
                          <span>{t('inspector.audio.trackRev')}</span>
                          <select
                            className="slv-select"
                            value={clipTrack.audioPolicy?.reverseAudio ?? 'inherit'}
                            onChange={(e) =>
                              useProjectStore
                                .getState()
                                .updateTrack(clipTrack.id, {
                                  audioPolicy: {
                                    ...clipTrack.audioPolicy,
                                    reverseAudio: e.target.value as
                                      | 'inherit'
                                      | 'on'
                                      | 'off',
                                  },
                                })
                            }
                            data-testid="select-track-rev-policy"
                          >
                            <option value="inherit">
                              {t('inspector.audio.inheritAp')}
                            </option>
                            <option value="on">
                              {t('inspector.audio.forceOn')}
                            </option>
                            <option value="off">
                              {t('inspector.audio.forceMuted')}
                            </option>
                          </select>
                        </div>
                      </div>
                    );
                  })()}

                  <button
                    className="slv-btn slv-btn-danger"
                    onClick={() => {
                      useProjectStore
                        .getState()
                        .deleteClips([selectedClip.id]);
                      useUIStore.getState().selectClips([], false);
                    }}
                    data-testid="btn-delete-clip"
                  >
                    <Trash2 size={12} />
                    <span>{t('inspector.audio.deleteClip')}</span>
                  </button>
                </div>
              </div>
            )}

            {/* 2C. Camera Clip Inspector */}
            {selectedClip.kind === 'camera' && (
              <div className="slv-section" data-testid="inspector-camera-clip">
                <div className="slv-section-header">
                  <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Video size={12} />
                    <span>{t('inspector.camClip.title')}</span>
                  </span>
                  <span className="slv-badge slv-badge-glass">
                    {t('inspector.cam.badge')}
                  </span>
                </div>
                <div className="slv-section-content">
                  <div className="slv-row">
                    <span>{t('inspector.camClip.activeCamera')}</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <select
                        className="slv-select"
                        value={selectedClip.cameraId}
                        onChange={(e) =>
                          useProjectStore
                            .getState()
                            .updateCameraClip(selectedClip.id, {
                              cameraId: e.target.value,
                            })
                        }
                        data-testid="select-camera-clip-cam"
                      >
                        {Object.values(project.cameras).map((cam) => (
                          <option key={cam.id} value={cam.id}>
                            {cam.name}
                          </option>
                        ))}
                      </select>
                      <button
                        className="slv-btn slv-btn-icon"
                        onClick={() => {
                          const newCamId = useProjectStore
                            .getState()
                            .addCameraNode();
                          useProjectStore
                            .getState()
                            .updateCameraClip(selectedClip.id, {
                              cameraId: newCamId,
                            });
                        }}
                        title={t('inspector.camClip.newCameraTitle')}
                        data-testid="btn-add-camera-node"
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>

                  <div className="slv-grid-2">
                    <ScrubNumberInput
                      label={t('inspector.anim.start')}
                      value={selectedClip.startTime}
                      min={0}
                      max={project.settings.duration}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(startTime, tx) =>
                        useProjectStore
                          .getState()
                          .updateCameraClip(selectedClip.id, { startTime }, tx)
                      }
                      testId="scrub-cam-clip-start"
                    />
                    <ScrubNumberInput
                      label={t('inspector.anim.dur')}
                      value={selectedClip.duration}
                      min={0.1}
                      max={project.settings.duration}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(duration, tx) =>
                        useProjectStore
                          .getState()
                          .updateCameraClip(selectedClip.id, { duration }, tx)
                      }
                      testId="scrub-cam-clip-duration"
                    />
                  </div>

                  <div className="slv-row">
                    <span>{t('inspector.camClip.transitionIn')}</span>
                    <select
                      className="slv-select"
                      value={selectedClip.transitionIn.type}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .updateCameraClip(selectedClip.id, {
                            transitionIn: {
                              ...selectedClip.transitionIn,
                              type: e.target
                                .value as CameraClip['transitionIn']['type'],
                            },
                          })
                      }
                      data-testid="select-cam-transition-type"
                    >
                      <option value="cut">{t('transition.cut')}</option>
                      <option value="spatial3d">
                        {t('transition.spatial3d')}
                      </option>
                      <option value="crossfade">
                        {t('transition.crossfade')}
                      </option>
                      <option value="slide">{t('transition.slide')}</option>
                      <option value="push">{t('transition.push')}</option>
                      <option value="wipe">{t('transition.wipe')}</option>
                      <option value="zoomBlur">
                        {t('transition.zoomBlur')}
                      </option>
                      <option value="dipToBlack">
                        {t('transition.dipToBlack')}
                      </option>
                      <option value="dipToWhite">
                        {t('transition.dipToWhite')}
                      </option>
                    </select>
                  </div>

                  {selectedClip.transitionIn.type !== 'cut' && (
                    <>
                      <ScrubNumberInput
                        label={t('inspector.camClip.transitionDur')}
                        value={selectedClip.transitionIn.duration}
                        min={0.05}
                        max={selectedClip.duration}
                        step={0.05}
                        decimals={2}
                        unit="s"
                        onChange={(duration, tx) =>
                          useProjectStore
                            .getState()
                            .updateCameraClip(
                              selectedClip.id,
                              {
                                transitionIn: {
                                  ...selectedClip.transitionIn,
                                  duration,
                                },
                              },
                              tx,
                            )
                        }
                        testId="scrub-cam-transition-dur"
                      />
                      {(selectedClip.transitionIn.type === 'slide' ||
                        selectedClip.transitionIn.type === 'push' ||
                        selectedClip.transitionIn.type === 'wipe') && (
                        <div className="slv-row">
                          <span>{t('inspector.camClip.direction')}</span>
                          <select
                            className="slv-select"
                            value={selectedClip.transitionIn.direction ?? 'left'}
                            onChange={(e) =>
                              useProjectStore
                                .getState()
                                .updateCameraClip(selectedClip.id, {
                                  transitionIn: {
                                    ...selectedClip.transitionIn,
                                    direction: e.target.value as
                                      | 'left'
                                      | 'right'
                                      | 'up'
                                      | 'down',
                                  },
                                })
                            }
                            data-testid="select-cam-transition-dir"
                          >
                            <option value="left">
                              {t('inspector.camClip.dirLeft')}
                            </option>
                            <option value="right">
                              {t('inspector.camClip.dirRight')}
                            </option>
                            <option value="up">
                              {t('inspector.camClip.dirUp')}
                            </option>
                            <option value="down">
                              {t('inspector.camClip.dirDown')}
                            </option>
                          </select>
                        </div>
                      )}
                      <div style={{ overflowX: 'auto' }}>
                        <BezierGraphEditor
                          easing={selectedClip.transitionIn.easing}
                          onChange={(easing, tx) =>
                            useProjectStore
                              .getState()
                              .updateCameraClip(
                                selectedClip.id,
                                {
                                  transitionIn: {
                                    ...selectedClip.transitionIn,
                                    easing,
                                  },
                                },
                                tx,
                              )
                          }
                        />
                      </div>
                    </>
                  )}

                  <button
                    className="slv-btn slv-btn-danger"
                    onClick={() => {
                      useProjectStore
                        .getState()
                        .deleteClips([selectedClip.id]);
                      useUIStore.getState().selectClips([], false);
                    }}
                    data-testid="btn-delete-clip"
                  >
                    <Trash2 size={12} />
                    <span>{t('inspector.camClip.deleteClip')}</span>
                  </button>
                </div>
              </div>
            )}

            {selectedClip.kind === 'camera' &&
              project.cameras[selectedClip.cameraId] &&
              renderCameraNodeEditor(
                project.cameras[selectedClip.cameraId],
                true,
              )}

            {/* 2D. Object Clip Timing Inspector */}
            {selectedClip.kind === 'object' && (
              <div className="slv-section" data-testid="inspector-object-clip">
                <div className="slv-section-header">
                  <span>{t('inspector.objClip.title')}</span>
                  <span className="slv-badge slv-badge-glass">
                    {t('inspector.objClip.badge')}
                  </span>
                </div>
                <div className="slv-section-content">
                  <div className="slv-row">
                    <span>
                      <Layers
                        size={12}
                        style={{ verticalAlign: 'middle', marginRight: 4 }}
                      />
                      {project.objects[selectedClip.objectId]?.name ??
                        t('inspector.objClip.fallbackName')}
                    </span>
                    <button
                      className="slv-btn"
                      onClick={() => {
                        useUIStore
                          .getState()
                          .selectObjects([selectedClip.objectId]);
                        useUIStore.getState().setInspectorFocus('object');
                      }}
                    >
                      {t('inspector.objClip.inspectObject')}
                    </button>
                  </div>
                  <div className="slv-grid-2">
                    <ScrubNumberInput
                      label={t('inspector.anim.start')}
                      value={selectedClip.startTime}
                      min={0}
                      max={project.settings.duration}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(startTime, tx) =>
                        useProjectStore
                          .getState()
                          .updateClipTiming(selectedClip.id, { startTime }, tx)
                      }
                    />
                    <ScrubNumberInput
                      label={t('inspector.anim.dur')}
                      value={selectedClip.duration}
                      min={0.1}
                      max={project.settings.duration}
                      step={0.05}
                      decimals={2}
                      unit="s"
                      onChange={(duration, tx) =>
                        useProjectStore
                          .getState()
                          .updateClipTiming(selectedClip.id, { duration }, tx)
                      }
                    />
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* ================================================================ */}
        {/* 3. Canvas Default Inspector when nothing is selected             */}
        {/* ================================================================ */}
        {!showCameraPanel &&
          !showActionPointPanel &&
          !showClipPanel &&
          !showObjectPanel && (
          <div className="slv-section" data-testid="inspector-canvas-empty">
            <div className="slv-section-header">
              <span>{t('inspector.empty.title')}</span>
              <span className="slv-badge slv-badge-glass">
                {project.settings.width}×{project.settings.height}
              </span>
            </div>
            <div className="slv-section-content">
              <div style={{ color: 'var(--text-secondary)' }}>
                {t('inspector.empty.desc')}
              </div>
              <button
                className="slv-btn"
                onClick={() =>
                  useUIStore.getState().openDialog('backgroundFormat')
                }
                data-testid="btn-inspector-bg-format"
              >
                {t('inspector.empty.editBg')}
              </button>
              <button
                className="slv-btn"
                onClick={() =>
                  useUIStore.getState().openDialog('projectSettings')
                }
              >
                {t('inspector.empty.editSettings')}
              </button>
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* 4. Selected Object Full Inspector                                */}
        {/* ================================================================ */}
        {showObjectPanel && selectedObj && evaluatedObj && (
          <>
            {/* Object Identity & Container Hierarchy */}
            <div className="slv-section">
              <div className="slv-section-header">
                <span>{t('inspector.obj.title')}</span>
                <span className="slv-badge slv-badge-glass">
                  {t(OBJECT_TYPE_KEY[selectedObj.type])}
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
                  <span>{t('inspector.obj.parent')}</span>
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
                    <option value="">{t('inspector.obj.rootScene')}</option>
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
                  <span>{t('inspector.obj.space')}</span>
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
                    <option value="world">
                      {t('inspector.obj.spaceWorld')}
                    </option>
                    <option value="hud">{t('inspector.obj.spaceHud')}</option>
                  </select>
                </div>
                {evaluatedScene.effectiveSpaceByObjId[selectedObj.id] !==
                  selectedObj.space && (
                  <div
                    style={{
                      fontSize: 10,
                      color: 'var(--success)',
                      textAlign: 'right',
                    }}
                    data-testid="text-effective-space-override"
                  >
                    {t('inspector.obj.effectiveSpace', {
                      space:
                        evaluatedScene.effectiveSpaceByObjId[
                          selectedObj.id
                        ]?.toUpperCase() ?? '',
                    })}
                  </div>
                )}

                <label className="slv-row" style={{ cursor: 'pointer' }}>
                  <span>{t('inspector.obj.clipContent')}</span>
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

            {/* Linked Animations (Many-to-Many Quick Binding Section) */}
            <div className="slv-section" data-testid="section-linked-animations">
              <div className="slv-section-header">
                <span>
                  {t('inspector.obj.animations', {
                    count: linkedAnimationsForSelectedObj.length,
                  })}
                </span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    className="slv-btn"
                    style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
                    onClick={() => {
                      const cid = useProjectStore.getState().addAnimationClip({
                        targetObjectIds: selectedObjectIds,
                        startTime: currentTime,
                        interpolationMode: 'to',
                      });
                      useUIStore.getState().selectClips([cid], true);
                      useUIStore.getState().setExpandedClipId(cid);
                    }}
                    data-testid="btn-obj-add-to-anim"
                  >
                    <Sparkles size={10} />
                    <span>+ To</span>
                  </button>
                  <button
                    className="slv-btn"
                    style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
                    onClick={() => {
                      const cid = useProjectStore.getState().addAnimationClip({
                        targetObjectIds: selectedObjectIds,
                        startTime: currentTime,
                        interpolationMode: 'by',
                      });
                      useUIStore.getState().selectClips([cid], true);
                      useUIStore.getState().setExpandedClipId(cid);
                    }}
                    data-testid="btn-obj-add-by-anim"
                  >
                    <Repeat size={10} />
                    <span>+ By</span>
                  </button>
                </div>
              </div>
              {linkedAnimationsForSelectedObj.length > 0 && (
                <div className="slv-section-content">
                  {linkedAnimationsForSelectedObj.map((ac) => (
                    <button
                      key={ac.id}
                      className="slv-btn"
                      style={{
                        justifyContent: 'space-between',
                        width: '100%',
                        height: 25,
                      }}
                      onClick={() => {
                        useUIStore.getState().selectClips([ac.id], true);
                        useUIStore.getState().setExpandedClipId(ac.id);
                      }}
                      data-testid={`btn-inspect-linked-anim-${ac.id}`}
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {ac.name}
                      </span>
                      <span className="slv-badge slv-badge-glass">
                        {ac.interpolationMode.toUpperCase()} ·{' '}
                        {ac.startTime.toFixed(1)}s
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 3D Transform (Live Evaluated + AP Snap Auto-Keyframe aware) */}
            <div className="slv-section">
              <div className="slv-section-header">
                <span>{t('inspector.obj.transform3d')}</span>
              </div>
              <div className="slv-section-content">
                <div className="slv-grid-3">
                  <ScrubNumberInput
                    label="X"
                    value={evaluatedObj.transform.x}
                    step={1}
                    onChange={(x, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { x },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-x"
                  />
                  <ScrubNumberInput
                    label="Y"
                    value={evaluatedObj.transform.y}
                    step={1}
                    onChange={(y, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { y },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-y"
                  />
                  <ScrubNumberInput
                    label="Z"
                    value={evaluatedObj.transform.z}
                    step={2}
                    onChange={(z, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { z },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-z"
                  />
                </div>

                <div className="slv-grid-2">
                  <ScrubNumberInput
                    label={t('inspector.obj.width')}
                    value={evaluatedObj.transform.width}
                    min={4}
                    max={16384}
                    step={2}
                    unit="px"
                    onChange={(width, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { width },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-w"
                  />
                  <ScrubNumberInput
                    label={t('inspector.obj.height')}
                    value={evaluatedObj.transform.height}
                    min={4}
                    max={16384}
                    step={2}
                    unit="px"
                    onChange={(height, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { height },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-h"
                  />
                </div>

                <div className="slv-grid-3">
                  <ScrubNumberInput
                    label="Rx"
                    value={evaluatedObj.transform.rx}
                    step={1}
                    unit="°"
                    onChange={(rx, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { rx },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-rx"
                  />
                  <ScrubNumberInput
                    label="Ry"
                    value={evaluatedObj.transform.ry}
                    step={1}
                    unit="°"
                    onChange={(ry, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { ry },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-ry"
                  />
                  <ScrubNumberInput
                    label="Rz"
                    value={evaluatedObj.transform.rz}
                    step={1}
                    unit="°"
                    onChange={(rz, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { rz },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-rz"
                  />
                </div>

                <div className="slv-grid-3">
                  <ScrubNumberInput
                    label="Sx"
                    value={evaluatedObj.transform.scaleX}
                    min={0.05}
                    max={20}
                    step={0.05}
                    decimals={2}
                    onChange={(scaleX, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { scaleX },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-scale-x"
                  />
                  <ScrubNumberInput
                    label="Sy"
                    value={evaluatedObj.transform.scaleY}
                    min={0.05}
                    max={20}
                    step={0.05}
                    decimals={2}
                    onChange={(scaleY, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { scaleY },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-scale-y"
                  />
                  <ScrubNumberInput
                    label="Sz"
                    value={evaluatedObj.transform.scaleZ}
                    min={0.05}
                    max={20}
                    step={0.05}
                    decimals={2}
                    onChange={(scaleZ, tx) =>
                      useProjectStore
                        .getState()
                        .applyTransformAtPlayhead(
                          selectedObj.id,
                          { scaleZ },
                          currentTime,
                          apSnapAutoKeyframe,
                          tx,
                        )
                    }
                    testId="scrub-transform-scale-z"
                  />
                </div>
              </div>
            </div>

            {/* 3D Depth & Backface Control (SPEC.md §4.2) */}
            <div className="slv-section" data-testid="section-render3d-options">
              <div className="slv-section-header">
                <span>{t('inspector.obj.backfaceTitle')}</span>
                <span className="slv-badge slv-badge-glass">3D</span>
              </div>
              <div className="slv-section-content">
                <div className="slv-row">
                  <span>{t('inspector.obj.backfaceDisplay')}</span>
                  <select
                    className="slv-select"
                    value={selectedObj.render3d.backfaceMode}
                    onChange={(e) =>
                      useProjectStore.getState().updateObjectMeta(selectedObj.id, {
                        render3d: {
                          ...selectedObj.render3d,
                          backfaceMode: e.target.value as 'mirror' | 'cull',
                        },
                      })
                    }
                    data-testid="select-backface-mode"
                  >
                    <option value="mirror">
                      {t('inspector.obj.backfaceMirror')}
                    </option>
                    <option value="cull">
                      {t('inspector.obj.backfaceCull')}
                    </option>
                  </select>
                </div>

                <label className="slv-row" style={{ cursor: 'pointer' }}>
                  <span>{t('inspector.obj.autoFlipCoplanar')}</span>
                  <input
                    type="checkbox"
                    checked={selectedObj.render3d.autoFlipCoplanarOrder}
                    onChange={(e) =>
                      useProjectStore.getState().updateObjectMeta(selectedObj.id, {
                        render3d: {
                          ...selectedObj.render3d,
                          autoFlipCoplanarOrder: e.target.checked,
                        },
                      })
                    }
                    data-testid="checkbox-auto-flip-coplanar"
                  />
                </label>
              </div>
            </div>

            {/* Shape / Container Geometry */}
            {(selectedObj.type === 'shape' ||
              selectedObj.type === 'container') && (
              <div className="slv-section">
                <div className="slv-section-header">
                  <span>{t('inspector.obj.geometry')}</span>
                </div>
                <div className="slv-section-content">
                  <div className="slv-row">
                    <span>{t('inspector.obj.shape')}</span>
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
                      <option value="roundedRect">
                        {t('inspector.obj.prim.roundedRect')}
                      </option>
                      <option value="rect">
                        {t('inspector.obj.prim.rect')}
                      </option>
                      <option value="ellipse">
                        {t('inspector.obj.prim.ellipse')}
                      </option>
                      {selectedObj.type === 'shape' && (
                        <>
                          <option value="polygon">
                            {t('inspector.obj.prim.polygon')}
                          </option>
                          <option value="star">
                            {t('inspector.obj.prim.star')}
                          </option>
                          <option value="arrow">
                            {t('inspector.obj.prim.arrow')}
                          </option>
                          <option value="line">
                            {t('inspector.obj.prim.line')}
                          </option>
                          <option value="custom">
                            {t('inspector.obj.prim.custom')}
                          </option>
                        </>
                      )}
                    </select>
                  </div>

                  {(selectedObj.primitive === 'roundedRect' ||
                    selectedObj.primitive === 'custom') && (
                    <ScrubNumberInput
                      label={t('inspector.obj.cornerRadius')}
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
                        label={t('inspector.obj.sides')}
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
                        label={t('inspector.obj.innerRadius')}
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

            {/* Phase 4A Vector Editing, 5 Boolean Merge Ops & Path Morphing */}
            {selectedObj.type === 'shape' &&
              evaluatedObj &&
              evaluatedObj.type === 'shape' && (
                <VectorShapeAdvancedSection
                  selectedObj={selectedObj}
                  evaluatedObj={evaluatedObj}
                  selectedObjectIds={selectedObjectIds}
                  allObjects={project.objects}
                  currentTime={currentTime}
                />
              )}

            {/* Phase 4A Text, LaTeX Math, Code Block & 9-Type Charts */}
            {selectedObj.type === 'text' &&
              evaluatedObj &&
              evaluatedObj.type === 'text' && (
                <TextAdvancedSection
                  selectedObj={selectedObj}
                  evaluatedObj={evaluatedObj}
                />
              )}

            {selectedObj.type === 'math' &&
              evaluatedObj &&
              evaluatedObj.type === 'math' && (
                <MathAdvancedSection
                  selectedObj={selectedObj}
                  evaluatedObj={evaluatedObj}
                />
              )}

            {selectedObj.type === 'code' &&
              evaluatedObj &&
              evaluatedObj.type === 'code' && (
                <CodeAdvancedSection
                  selectedObj={selectedObj}
                  evaluatedObj={evaluatedObj}
                />
              )}

            {selectedObj.type === 'chart' &&
              evaluatedObj &&
              evaluatedObj.type === 'chart' && (
                <ChartAdvancedSection
                  selectedObj={selectedObj}
                  evaluatedObj={evaluatedObj}
                />
              )}

            {/* Phase 4B Image Advanced Editing (Crop, Corner Radius, Grading + Hue, Chroma Key) */}
            {selectedObj.type === 'image' &&
              evaluatedObj &&
              evaluatedObj.type === 'image' && (
                <ImageAdvancedSection
                  selectedObj={selectedObj}
                  evaluatedObj={evaluatedObj}
                  asset={project.assets[selectedObj.assetId]}
                  assetStatus={assetStatuses[selectedObj.assetId]}
                  currentTime={currentTime}
                />
              )}

            {/* Phase 4B Video Object Inspector (Trim, Loop, Mute, Volume, Speed, Corner Radius) */}
            {selectedObj.type === 'video' &&
              evaluatedObj &&
              evaluatedObj.type === 'video' && (
                <VideoAdvancedSection
                  selectedObj={selectedObj}
                  evaluatedObj={evaluatedObj}
                  asset={project.assets[selectedObj.assetId]}
                  assetStatus={assetStatuses[selectedObj.assetId]}
                />
              )}

            {/* Phase 4B 3D Model (.glb / .gltf) Inspector & Keyframable Lighting */}
            {selectedObj.type === 'model3d' &&
              evaluatedObj &&
              evaluatedObj.type === 'model3d' && (
                <Model3DAdvancedSection
                  selectedObj={selectedObj}
                  evaluatedObj={evaluatedObj}
                  asset={project.assets[selectedObj.assetId]}
                  assetStatus={assetStatuses[selectedObj.assetId]}
                  currentTime={currentTime}
                />
              )}

            {/* Base Fill, Opacity & Stroke */}
            <div className="slv-section">
              <div className="slv-section-header">
                <span>{t('inspector.obj.fillStroke')}</span>
              </div>
              <div className="slv-section-content">
                <ScrubNumberInput
                  label={t('inspector.obj.layerOpacity')}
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

                {selectedObj.type !== 'image' && selectedObj.type !== 'video' && (
                  <>
                    <div className="slv-row">
                      <span>{t('inspector.obj.baseFill')}</span>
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
                        <option value="solid">
                          {t('inspector.obj.fillSolid')}
                        </option>
                        <option value="linearGradient">
                          {t('inspector.obj.fillLinear')}
                        </option>
                        <option value="radialGradient">
                          {t('inspector.obj.fillRadial')}
                        </option>
                        <option value="none">
                          {t('inspector.obj.fillNone')}
                        </option>
                      </select>
                    </div>

                    {selectedObj.material.fill.type === 'solid' && (
                      <div className="slv-row">
                        <input
                          type="color"
                          value={selectedObj.material.fill.color}
                          onChange={(e) => {
                            if (selectedObj.material.fill.type !== 'solid')
                              return;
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
                            label={t('inspector.obj.fillAlpha')}
                            value={Math.round(
                              selectedObj.material.fill.opacity * 100,
                            )}
                            min={0}
                            max={100}
                            step={1}
                            decimals={0}
                            unit="%"
                            onChange={(pct, tx) => {
                              if (selectedObj.material.fill.type !== 'solid')
                                return;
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
                        {selectedObj.material.fill.type ===
                          'linearGradient' && (
                          <ScrubNumberInput
                            label={t('inspector.obj.angle')}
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
                                label={t('inspector.obj.stopAlpha', {
                                  index: idx + 1,
                                })}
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
                                    i === idx
                                      ? { ...s, opacity: pct / 100 }
                                      : s,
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
                  <span>{t('inspector.obj.strokeOutline')}</span>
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
                  <>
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
                        data-testid="input-stroke-color"
                      />
                      <div style={{ flex: 1 }}>
                        <ScrubNumberInput
                          label={t('inspector.obj.strokeWidth')}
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
                          testId="scrub-stroke-width"
                        />
                      </div>
                    </div>
                    {selectedObj.type === 'shape' && evaluatedObj && (
                      <div className="slv-grid-3">
                        <ScrubNumberInput
                          label={t('inspector.obj.trimStart')}
                          value={Math.round(
                            evaluatedObj.material.stroke.trimStart * 100,
                          )}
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
                                { stroke: { trimStart: pct / 100 } },
                                tx,
                              )
                          }
                          testId="scrub-stroke-trim-start"
                        />
                        <ScrubNumberInput
                          label={t('inspector.obj.trimEnd')}
                          value={Math.round(
                            evaluatedObj.material.stroke.trimEnd * 100,
                          )}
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
                                { stroke: { trimEnd: pct / 100 } },
                                tx,
                              )
                          }
                          testId="scrub-stroke-trim-end"
                        />
                        <ScrubNumberInput
                          label={t('inspector.obj.trimOff')}
                          value={Math.round(
                            evaluatedObj.material.stroke.trimOffset * 100,
                          )}
                          min={-400}
                          max={400}
                          step={1}
                          decimals={0}
                          unit="%"
                          onChange={(pct, tx) =>
                            useProjectStore
                              .getState()
                              .updateObjectMaterial(
                                selectedObj.id,
                                { stroke: { trimOffset: pct / 100 } },
                                tx,
                              )
                          }
                          testId="scrub-stroke-trim-offset"
                        />
                      </div>
                    )}
                  </>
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
                  <span>{t('inspector.glass.title')}</span>
                </label>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    className="slv-btn"
                    style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                    onClick={() => useUIStore.getState().openDialog('savePreset')}
                    title={t('inspector.glass.saveTitle')}
                    data-testid="btn-inspector-save-preset"
                  >
                    <Sparkles size={11} />
                    <span>{t('common.save')}</span>
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 22, minWidth: 22, padding: 0 }}
                    title={t('inspector.glass.exportJsonTitle')}
                    onClick={() => {
                      if (!window.slivieApi) return;
                      const preset = createCustomPresetFromMaterial(
                        `${selectedObj.name} Glass`,
                        selectedObj.material,
                      );
                      const jsonContent = serializePresetExchangeJson(
                        buildGlassPresetExchange(preset),
                      );
                      void window.slivieApi
                        .exportJsonPresetFile({
                          suggestedName: `${selectedObj.name}_glass`,
                          jsonContent,
                        })
                        .then((res) => {
                          if (!res.canceled && res.filePath) {
                            useUIStore
                              .getState()
                              .setStatusMessage(
                                t('status.glassJsonExported', {
                                  path: res.filePath,
                                }),
                              );
                          }
                        });
                    }}
                    data-testid="btn-inspector-export-glass-json"
                  >
                    <Download size={11} />
                  </button>
                </div>
              </div>

              <div className="slv-section-content">
                {/* Preset Selector */}
                <div className="slv-row">
                  <span>{t('inspector.glass.preset')}</span>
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
                    <option value="">{t('inspector.glass.applyPreset')}</option>
                    {allPresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.builtIn ? p.name : `★ ${p.name}`}
                      </option>
                    ))}
                  </select>
                </div>

                <ScrubNumberInput
                  label={t('inspector.glass.backdropBlur')}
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
                  {t('inspector.glass.refractionSection')}
                </div>
                <div className="slv-grid-2">
                  <ScrubNumberInput
                    label={t('inspector.glass.refract')}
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
                    label={t('inspector.glass.bevel')}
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
                  label={t('inspector.glass.chromaticAberration')}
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
                  {t('inspector.glass.colorSection')}
                </div>
                <div className="slv-grid-3">
                  <ScrubNumberInput
                    label={t('inspector.glass.sat')}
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
                    label={t('inspector.glass.bright')}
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
                    label={t('inspector.glass.contr')}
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
                  {t('inspector.glass.specularSection')}
                </div>
                <div className="slv-grid-3">
                  <ScrubNumberInput
                    label={t('inspector.glass.spec')}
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
                    label={t('inspector.glass.specAngle')}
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
                    label={t('inspector.glass.rimW')}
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
                  label={t('inspector.glass.frostGrain')}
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

            {/* Phase 4B Level 2 External Script Effects (Auto-Generated Parameter UI) */}
            <ScriptEffectsInspectorSection
              selectedObj={selectedObj}
              evaluatedObj={evaluatedObj}
              scripts={project.scripts}
              scriptErrors={evaluatedScene.scriptErrors}
              currentTime={currentTime}
            />
          </>
        )}
      </div>
    </aside>
  );
};
