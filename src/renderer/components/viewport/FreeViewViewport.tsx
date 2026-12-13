import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  ExternalLink,
  Layers,
  Minimize2,
  RotateCcw,
  Video,
} from 'lucide-react';
import { WebGL2Compositor } from '@renderer/engine/webgl/Compositor';
import {
  EvaluatedSceneSnapshot,
  evaluateProjectAtState,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import { useProjectStore } from '@renderer/store/projectStore';
import { FreeViewPreset, useUIStore } from '@renderer/store/uiStore';
import {
  buildOrbitCameraNode,
  canvasToWorldGl,
  computeCameraMatrices,
  hitTestObject3DRay,
  projectWorldGlPointToCanvas,
  resolveWorldDrawOrder,
  unprojectCanvasPointToRay,
  vec3Add,
  vec3Scale,
  worldGlToCanvas,
} from '@shared/math/math3d';
import { Gizmo3DOverlay } from './Gizmo3DOverlay';
import { useI18n } from '@renderer/i18n';

export interface FreeViewViewportProps {
  isFloatingWindow?: boolean;
  /** When Free View is the only active viewport in Main Window (`viewportMode === 'free'`), also bind `readCompositorPixels` */
  bindPrimaryTestHook?: boolean;
}

export const FreeViewViewport: React.FC<FreeViewViewportProps> = ({
  isFloatingWindow = false,
  bindPrimaryTestHook = false,
}) => {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const previewQuality = useUIStore((s) => s.previewQuality);
  const effectBypass = useUIStore((s) => s.effectBypass);
  const gizmo3dEnabled = useUIStore((s) => s.gizmo3dEnabled);
  const activeTool = useUIStore((s) => s.activeTool);
  const freeViewCamera = useUIStore((s) => s.freeViewCamera);
  const freeViewShowHud = useUIStore((s) => s.freeViewShowHud);
  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const selectedCameraId = useUIStore((s) => s.selectedCameraId);
  const currentTime = useUIStore((s) => s.currentTime);
  const playbackMode = useUIStore((s) => s.playbackMode);
  const playbackStatus = useUIStore((s) => s.playbackStatus);
  const waitingApId = useUIStore((s) => s.waitingApId);
  const apWaitElapsed = useUIStore((s) => s.apWaitElapsed);
  const releaseTransition = useUIStore((s) => s.releaseTransition);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorRef = useRef<WebGL2Compositor | null>(null);
  const [stageSize, setStageSize] = useState({ width: 640, height: 420 });
  const [asyncTexTick, setAsyncTexTick] = useState(0);

  const evaluatedScene: EvaluatedSceneSnapshot = useMemo(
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

  const orbitCam = useMemo(
    () => buildOrbitCameraNode(freeViewCamera),
    [freeViewCamera],
  );

  const orbitMatrices = useMemo(
    () =>
      computeCameraMatrices(
        orbitCam,
        project.settings.width,
        project.settings.height,
      ),
    [orbitCam, project.settings.width, project.settings.height],
  );

  // Fit 16:9 canvas cleanly inside Free View container
  const fitRect = useMemo(() => {
    const aspect =
      project.settings.width / Math.max(1, project.settings.height);
    const availW = Math.max(100, stageSize.width - 16);
    const availH = Math.max(80, stageSize.height - 16);
    let drawW = availW;
    let drawH = drawW / aspect;
    if (drawH > availH) {
      drawH = availH;
      drawW = drawH * aspect;
    }
    return {
      left: (stageSize.width - drawW) * 0.5,
      top: (stageSize.height - drawH) * 0.5,
      width: drawW,
      height: drawH,
    };
  }, [stageSize, project.settings.width, project.settings.height]);

  const toScreen = useCallback(
    (canvasX: number, canvasY: number): { x: number; y: number } => ({
      x: fitRect.left + (canvasX / Math.max(1, project.settings.width)) * fitRect.width,
      y: fitRect.top + (canvasY / Math.max(1, project.settings.height)) * fitRect.height,
    }),
    [fitRect, project.settings.width, project.settings.height],
  );

  const clientToCanvas = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x:
          ((sx - fitRect.left) / Math.max(1, fitRect.width)) *
          project.settings.width,
        y:
          ((sy - fitRect.top) / Math.max(1, fitRect.height)) *
          project.settings.height,
      };
    },
    [fitRect, project.settings.width, project.settings.height],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setStageSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Initialize independent WebGL2Compositor for Free 3D View
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const comp = new WebGL2Compositor(canvas, () => {
      setAsyncTexTick((n) => n + 1);
    });
    compositorRef.current = comp;

    const readFreeView = () => {
      if (!compositorRef.current) return null;
      const res = compositorRef.current.getInternalResolution();
      const p = useProjectStore.getState().project;
      const centerRgba = compositorRef.current.readPixelAtCanvasCoord(
        p.settings.width * 0.5,
        p.settings.height * 0.5,
      );
      return {
        width: res.width,
        height: res.height,
        centerRgba,
        readPixelAtCanvasCoord: (cx: number, cy: number) =>
          compositorRef.current!.readPixelAtCanvasCoord(cx, cy),
        stats: compositorRef.current.getLastDrawStats(),
      };
    };

    if (!window.__SLIVIE_TEST_HOOKS__) {
      window.__SLIVIE_TEST_HOOKS__ = {
        readCompositorPixels: readFreeView,
        readFreeViewPixels: readFreeView,
      };
    } else {
      window.__SLIVIE_TEST_HOOKS__.readFreeViewPixels = readFreeView;
      if (bindPrimaryTestHook) {
        window.__SLIVIE_TEST_HOOKS__.readCompositorPixels = readFreeView;
      }
    }

    return () => {
      if (window.__SLIVIE_TEST_HOOKS__) {
        delete window.__SLIVIE_TEST_HOOKS__.readFreeViewPixels;
      }
      comp.dispose();
      compositorRef.current = null;
    };
  }, [bindPrimaryTestHook]);

  // Render Free 3D View frame with camera frustums, grid, axes, and coplanar backface sorting
  useEffect(() => {
    if (!compositorRef.current) return;
    compositorRef.current.renderFrame({
      project,
      evaluatedScene,
      assetStatuses,
      currentTime,
      previewQuality,
      effectBypass,
      cameraOverride: orbitCam,
      show3dHelpers: true,
      renderHud: freeViewShowHud,
      selectedCameraId,
    });
  }, [
    project,
    evaluatedScene,
    assetStatuses,
    currentTime,
    previewQuality,
    effectBypass,
    orbitCam,
    freeViewShowHud,
    selectedCameraId,
    asyncTexTick,
  ]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>): void => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.12 : 1 / 1.12;
    useUIStore.getState().updateFreeViewCamera({
      distance: freeViewCamera.distance * factor,
    });
  };

  const pickWorldObjectInFreeView = (
    canvasX: number,
    canvasY: number,
  ): string | null => {
    const ray = unprojectCanvasPointToRay(
      canvasX,
      canvasY,
      project.settings.width,
      project.settings.height,
      orbitMatrices.invViewProjMat,
    );

    const trackOrderMap = new Map<string, number>();
    project.tracks.forEach((t, idx) => trackOrderMap.set(t.id, idx));
    const trackRankByObjId = new Map<string, number>();
    for (const clip of Object.values(project.clips)) {
      if (clip.kind === 'object') {
        const rank = trackOrderMap.get(clip.trackId) ?? 999;
        const prev = trackRankByObjId.get(clip.objectId);
        if (prev === undefined || rank < prev) {
          trackRankByObjId.set(clip.objectId, rank);
        }
      }
    }
    const insertionOrderByObjId = new Map<string, number>();
    Object.keys(evaluatedScene.objects).forEach((id, idx) =>
      insertionOrderByObjId.set(id, idx),
    );

    const activeWorld = Object.values(evaluatedScene.objects).filter(
      (o) =>
        evaluatedScene.activeObjectIds.has(o.id) &&
        evaluatedScene.effectiveSpaceByObjId[o.id] === 'world' &&
        !project.objects[o.id]?.locked,
    );

    // Resolve back-to-front draw order, then hit-test in reverse (front-to-back)!
    const sorted = resolveWorldDrawOrder({
      candidates: activeWorld,
      allObjects: evaluatedScene.objects,
      camera: orbitCam,
      canvasWidth: project.settings.width,
      canvasHeight: project.settings.height,
      trackRankByObjId,
      insertionOrderByObjId,
    });

    for (let i = sorted.length - 1; i >= 0; i--) {
      const item = sorted[i];
      if (item.culled) continue;
      const res = hitTestObject3DRay(
        item.obj,
        item.worldMat,
        ray,
        orbitMatrices.position,
      );
      if (res.hit) {
        return item.obj.id;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origOrbit = { ...useUIStore.getState().freeViewCamera };
    const isPanMode =
      e.button === 1 || (e.button === 0 && (e.shiftKey || activeTool === 'hand'));
    let moved = false;

    const onMove = (ev: PointerEvent): void => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) > 3) moved = true;

      if (isPanMode) {
        const panScale = origOrbit.distance * 0.0014;
        const currCam = buildOrbitCameraNode(origOrbit);
        const basis = computeCameraMatrices(
          currCam,
          project.settings.width,
          project.settings.height,
        );
        const origTargetGl = canvasToWorldGl(
          origOrbit.targetX,
          origOrbit.targetY,
          origOrbit.targetZ,
        );
        const deltaRight = vec3Scale(basis.right, -dx * panScale);
        const deltaUp = vec3Scale(basis.up, dy * panScale);
        const nextTargetCanvas = worldGlToCanvas(
          vec3Add(origTargetGl, vec3Add(deltaRight, deltaUp)),
        );
        useUIStore.getState().updateFreeViewCamera({
          targetX: Math.round(nextTargetCanvas.x),
          targetY: Math.round(nextTargetCanvas.y),
          targetZ: Math.round(nextTargetCanvas.z),
        });
      } else {
        // Free 3D Orbit: drag left/right -> yaw, drag up/down -> pitch
        useUIStore.getState().updateFreeViewCamera({
          yaw: Math.round((origOrbit.yaw - dx * 0.4) * 10) / 10,
          pitch: Math.round((origOrbit.pitch + dy * 0.35) * 10) / 10,
        });
      }
    };

    const onUp = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved && e.button === 0 && !isPanMode) {
        const pt = clientToCanvas(ev.clientX, ev.clientY);
        const hitObjId = pickWorldObjectInFreeView(pt.x, pt.y);
        if (hitObjId) {
          useUIStore.getState().selectObjects([hitObjId], ev.ctrlKey);
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const applyPreset = (preset: FreeViewPreset): void => {
    useUIStore
      .getState()
      .resetFreeViewCamera(
        preset,
        project.settings.width,
        project.settings.height,
      );
  };

  // Project camera markers onto Free View overlay
  const projectedCameras = useMemo(() => {
    const activeCamId = evaluatedScene.cameraEvaluation.activeCameraId;
    return Object.values(project.cameras).map((cam) => {
      const worldGl = canvasToWorldGl(cam.x, cam.y, cam.z);
      const proj = projectWorldGlPointToCanvas(
        worldGl,
        orbitMatrices.viewProjMat,
        project.settings.width,
        project.settings.height,
      );
      const sc = toScreen(proj.x, proj.y);
      return {
        cam,
        inFront: proj.inFront,
        screenX: sc.x,
        screenY: sc.y,
        isActive: activeCamId === cam.id,
        isSelected: selectedCameraId === cam.id,
      };
    });
  }, [
    project.cameras,
    evaluatedScene.cameraEvaluation.activeCameraId,
    orbitMatrices.viewProjMat,
    project.settings.width,
    project.settings.height,
    toScreen,
    selectedCameraId,
  ]);

  const primarySelected =
    selectedObjectIds.length > 0
      ? evaluatedScene.objects[selectedObjectIds[0]]
      : undefined;
  const primarySelectedBase =
    selectedObjectIds.length > 0
      ? project.objects[selectedObjectIds[0]]
      : undefined;
  const primaryIsWorld =
    primarySelected &&
    evaluatedScene.effectiveSpaceByObjId[primarySelected.id] === 'world';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        height: '100%',
        background: 'var(--bg-viewport)',
        position: 'relative',
      }}
      data-testid="freeview-pane"
    >
      {/* Free View Control Header */}
      <div
        className="slv-pane-header"
        style={{ minHeight: 29, padding: '3px 8px', rowGap: 3, columnGap: 6 }}
        data-testid="freeview-header"
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <Compass size={13} color="var(--accent)" />
          <span className="slv-pane-title">{t('freeview.title')}</span>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 3,
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
          }}
        >
          <button
            className="slv-btn"
            style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
            onClick={() => applyPreset('iso')}
            title={t('freeview.isoTitle')}
            data-testid="btn-freeview-preset-iso"
          >
            3/4
          </button>
          <button
            className="slv-btn"
            style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
            onClick={() => applyPreset('front')}
            title={t('freeview.frontTitle')}
            data-testid="btn-freeview-preset-front"
          >
            {t('freeview.front')}
          </button>
          <button
            className="slv-btn"
            style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
            onClick={() => applyPreset('back')}
            title={t('freeview.backTitle')}
            data-testid="btn-freeview-preset-back"
          >
            {t('freeview.back')}
          </button>
          <button
            className="slv-btn"
            style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
            onClick={() => applyPreset('top')}
            title={t('freeview.topTitle')}
            data-testid="btn-freeview-preset-top"
          >
            {t('freeview.top')}
          </button>
          <button
            className={`slv-btn ${freeViewShowHud ? 'active' : ''}`}
            style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
            onClick={() =>
              useUIStore.getState().setFreeViewShowHud(!freeViewShowHud)
            }
            title={t('freeview.hudTitle')}
            data-testid="btn-freeview-toggle-hud"
          >
            <Layers size={11} />
            <span>HUD</span>
          </button>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 21, minWidth: 22 }}
            onClick={() => applyPreset('iso')}
            title={t('freeview.resetTitle')}
            data-testid="btn-freeview-reset"
          >
            <RotateCcw size={11} />
          </button>
          {isFloatingWindow ? (
            <button
              className="slv-btn"
              style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
              onClick={() => window.slivieApi?.dockPane('viewport-free')}
              title={t('freeview.dockTitle')}
              data-testid="btn-dock-viewport-free"
            >
              <Minimize2 size={11} />
              <span>{t('common.dock')}</span>
            </button>
          ) : (
            <button
              className="slv-btn slv-btn-icon"
              style={{ height: 21, minWidth: 22 }}
              onClick={() => {
                useUIStore.getState().setViewportMode('dual');
                void window.slivieApi?.detachPane('viewport-free');
              }}
              title={t('freeview.detachTitle')}
              data-testid="btn-detach-viewport-free"
            >
              <ExternalLink size={11} />
            </button>
          )}
        </div>
      </div>

      {/* Interactive 3D Orbit Canvas Stage */}
      <div
        ref={containerRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          flex: 1,
          position: 'relative',
          overflow: 'hidden',
          cursor: 'grab',
        }}
        data-testid="freeview-stage"
      >
        <div
          style={{
            position: 'absolute',
            left: fitRect.left,
            top: fitRect.top,
            width: fitRect.width,
            height: fitRect.height,
            outline: '1px solid var(--border-subtle)',
            boxShadow: '0 8px 30px rgba(0,0,0,0.45)',
          }}
        >
          <canvas
            ref={canvasRef}
            style={{ width: '100%', height: '100%', display: 'block' }}
            data-testid="freeview-webgl-canvas"
          />
        </div>

        {/* Clickable Projected Camera Frustum Badges */}
        {projectedCameras.map(
          ({ cam, inFront, screenX, screenY, isActive, isSelected }) => {
            if (
              !inFront ||
              screenX < -80 ||
              screenX > stageSize.width + 80 ||
              screenY < -40 ||
              screenY > stageSize.height + 40
            ) {
              return null;
            }
            return (
              <button
                key={cam.id}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  useUIStore.getState().selectCamera(cam.id);
                }}
                style={{
                  position: 'absolute',
                  left: screenX,
                  top: screenY,
                  transform: 'translate(-50%, -130%)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 7px',
                  borderRadius: 999,
                  border: `1.5px solid ${
                    isSelected ? '#fbbf24' : isActive ? '#38bdf8' : '#a78bfa'
                  }`,
                  background: isSelected
                    ? 'rgba(245, 158, 11, 0.92)'
                    : isActive
                      ? 'rgba(2, 132, 199, 0.88)'
                      : 'rgba(30, 41, 59, 0.88)',
                  color: isSelected ? '#0b0e14' : '#f8fafc',
                  fontSize: 10,
                  fontWeight: 700,
                  cursor: 'pointer',
                  zIndex: 15,
                  whiteSpace: 'nowrap',
                  boxShadow: '0 2px 10px rgba(0,0,0,0.45)',
                }}
                data-testid={`freeview-cam-label-${cam.id}`}
              >
                <Video size={10} />
                <span>{cam.name}</span>
                {isActive && (
                  <span style={{ fontSize: 8.5, opacity: 0.9 }}>● LIVE</span>
                )}
              </button>
            );
          },
        )}

        {/* 3D Manipulation Gizmo inside Free View */}
        {gizmo3dEnabled && primarySelected && primarySelectedBase && primaryIsWorld && (
          <Gizmo3DOverlay
            selectedObj={primarySelected}
            isLocked={primarySelectedBase.locked}
            allObjects={evaluatedScene.objects}
            viewProjMat={orbitMatrices.viewProjMat}
            canvasW={project.settings.width}
            canvasH={project.settings.height}
            stageWidth={stageSize.width}
            stageHeight={stageSize.height}
            toScreen={toScreen}
            testIdPrefix="freeview-gizmo-3d"
          />
        )}

        {/* Top-Left Orbit Telemetry Pill (stays crisp & single-line even in narrow Dual View) */}
        <div
          style={{
            position: 'absolute',
            left: 8,
            top: 8,
            padding: '2px 7px',
            borderRadius: 4,
            background: 'rgba(11, 14, 20, 0.78)',
            border: '1px solid rgba(148, 163, 184, 0.22)',
            color: '#cbd5e1',
            fontSize: 10,
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            zIndex: 10,
          }}
          data-testid="freeview-orbit-readout"
        >
          {t('freeview.readout', {
            yaw: Math.round(freeViewCamera.yaw),
            pitch: Math.round(freeViewCamera.pitch),
            dist: Math.round(freeViewCamera.distance),
          })}
        </div>

        {/* Bottom Hint Strip */}
        <div
          style={{
            position: 'absolute',
            left: 8,
            right: 8,
            bottom: 8,
            padding: '2px 8px',
            borderRadius: 4,
            background: 'rgba(11, 14, 20, 0.72)',
            color: '#94a3b8',
            fontSize: 10,
            pointerEvents: 'none',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {t('freeview.hint')}
        </div>
      </div>
    </div>
  );
};
