import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Diamond, FastForward } from 'lucide-react';
import { WebGL2Compositor } from '@renderer/engine/webgl/Compositor';
import {
  EvaluatedSceneSnapshot,
  evaluateProjectAtState,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import { findSnappedActionPoint } from '@renderer/engine/evaluator/TimelineSnap';
import { sharedWebAudioEngine } from '@renderer/engine/audio/WebAudioEngine';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import {
  computeCanvasSnap,
  computeWorldMat2D,
  hitTestObjectAtCanvasPoint,
  invertMat2D,
  transformPoint2D,
} from '@shared/math/geometry';
import { BUILTIN_MATERIAL_PRESETS } from '@shared/schema/presets';

interface ContextMenuState {
  x: number;
  y: number;
  canvasX: number;
  canvasY: number;
  hitObjectId: string | null;
}

const RULER_SIZE = 22;

export const ViewportPane: React.FC = () => {
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const activeTool = useUIStore((s) => s.activeTool);
  const gizmo3dEnabled = useUIStore((s) => s.gizmo3dEnabled);
  const previewQuality = useUIStore((s) => s.previewQuality);
  const effectBypass = useUIStore((s) => s.effectBypass);
  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const currentTime = useUIStore((s) => s.currentTime);
  const playbackMode = useUIStore((s) => s.playbackMode);
  const playbackStatus = useUIStore((s) => s.playbackStatus);
  const waitingApId = useUIStore((s) => s.waitingApId);
  const apWaitElapsed = useUIStore((s) => s.apWaitElapsed);
  const releaseTransition = useUIStore((s) => s.releaseTransition);
  const apSnapAutoKeyframe = useUIStore((s) => s.apSnapAutoKeyframe);
  const zoom = useUIStore((s) => s.viewportZoom);
  const panX = useUIStore((s) => s.viewportPanX);
  const panY = useUIStore((s) => s.viewportPanY);
  const fitTrigger = useUIStore((s) => s.fitTrigger);
  const activeSnapGuides = useUIStore((s) => s.activeSnapGuides);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorRef = useRef<WebGL2Compositor | null>(null);
  const latestEvaluatedRef = useRef<EvaluatedSceneSnapshot | null>(null);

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
  latestEvaluatedRef.current = evaluatedScene;

  const snappedAp = useMemo(
    () =>
      apSnapAutoKeyframe ? findSnappedActionPoint(project, currentTime) : null,
    [project, currentTime, apSnapAutoKeyframe],
  );

  // Mutual Highlight (SPEC.md §5.2): Objects targeted by currently selected AnimationClip(s)
  const highlightedTargetBadgeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cid of selectedClipIds) {
      const clip = project.clips[cid];
      if (clip && clip.kind === 'animation') {
        clip.targetObjectIds.forEach((oid, idx) => {
          if (evaluatedScene.objects[oid] && !map.has(oid)) {
            map.set(
              oid,
              clip.targetObjectIds.length > 1
                ? `${clip.name} #${idx + 1}`
                : clip.name,
            );
          }
        });
      }
    }
    return map;
  }, [selectedClipIds, project.clips, evaluatedScene.objects]);

  const [stageSize, setStageSize] = useState({ width: 800, height: 500 });
  const [asyncTexTick, setAsyncTexTick] = useState(0);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const rulerOffset = project.settings.showRulers ? RULER_SIZE : 0;
  const usableW = Math.max(100, stageSize.width - rulerOffset);
  const usableH = Math.max(100, stageSize.height - rulerOffset);

  // Canvas top-left position inside usable stage area
  const canvasScreenLeft =
    rulerOffset + (usableW - project.settings.width * zoom) * 0.5 + panX;
  const canvasScreenTop =
    rulerOffset + (usableH - project.settings.height * zoom) * 0.5 + panY;

  const clientToCanvas = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: (sx - canvasScreenLeft) / zoom,
        y: (sy - canvasScreenTop) / zoom,
      };
    },
    [canvasScreenLeft, canvasScreenTop, zoom],
  );

  // Observe stage resize
  useEffect(() => {
    const el = stageRef.current;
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

  // Fit canvas to viewport on initial mount and whenever fitTrigger increments
  useEffect(() => {
    const pad = 48;
    const availW = Math.max(120, usableW - pad);
    const availH = Math.max(120, usableH - pad);
    const fitZoom = Math.min(
      availW / project.settings.width,
      availH / project.settings.height,
      1.5,
    );
    useUIStore.getState().setViewportTransform({
      zoom: Math.max(0.1, Math.round(fitZoom * 1000) / 1000),
      panX: 0,
      panY: 0,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTrigger, usableW > 100]);

  // Initialize WebGL2 Compositor & expose test pixel reader hook
  useEffect(() => {
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    const comp = new WebGL2Compositor(canvas, () => {
      setAsyncTexTick((n) => n + 1);
    });
    compositorRef.current = comp;

    window.__SLIVIE_TEST_HOOKS__ = {
      readCompositorPixels: () => {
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
        };
      },
      getEvaluatedScene: () => {
        const snap = latestEvaluatedRef.current;
        if (!snap) return null;
        return {
          timelineTime: snap.timelineTime,
          activeObjectIds: Array.from(snap.activeObjectIds),
          activeCameraId: snap.activeCameraId,
          objects: snap.objects,
        };
      },
      getAudioDiagnostics: () => sharedWebAudioEngine.getDiagnostics(),
      importMediaPaths: async (paths: string[]) => {
        if (!window.slivieApi) return [];
        const pState = useProjectStore.getState();
        const res = await window.slivieApi.importMediaDialog({
          currentProjectPath: pState.currentFilePath,
          explicitPaths: paths,
        });
        if (res.canceled || !res.assets) return [];
        return pState.registerImportedAssets(res.assets, true);
      },
    };

    return () => {
      delete window.__SLIVIE_TEST_HOOKS__;
      comp.dispose();
      compositorRef.current = null;
    };
  }, []);

  // Render WebGL2 frame whenever state or evaluated animation snapshot updates
  useEffect(() => {
    if (!compositorRef.current) return;
    compositorRef.current.renderFrame({
      project,
      evaluatedScene,
      assetStatuses,
      currentTime,
      previewQuality,
      effectBypass,
    });
  }, [
    project,
    evaluatedScene,
    assetStatuses,
    currentTime,
    previewQuality,
    effectBypass,
    asyncTexTick,
  ]);

  // Wheel handler: Ctrl+Wheel = Zoom, Shift+Wheel = Horizontal Pan, Wheel = Vertical Pan
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>): void => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.max(0.08, Math.min(8, zoom * factor));
      useUIStore.getState().setViewportTransform({ zoom: nextZoom });
      return;
    }
    if (e.shiftKey) {
      useUIStore
        .getState()
        .setViewportTransform({ panX: panX - (e.deltaY || e.deltaX) * 0.75 });
      return;
    }
    useUIStore.getState().setViewportTransform({
      panX: panX - e.deltaX * 0.75,
      panY: panY - e.deltaY * 0.75,
    });
  };

  // Hit test front-to-back matching draw priority against live evaluated scene
  const pickTopObjectAt = (canvasX: number, canvasY: number): string | null => {
    const trackOrderMap = new Map<string, number>();
    project.tracks.forEach((t, idx) => trackOrderMap.set(t.id, idx));

    const clipTrackByObj = new Map<string, number>();
    for (const clip of Object.values(project.clips)) {
      if (clip.kind === 'object') {
        const rank = trackOrderMap.get(clip.trackId) ?? 999;
        const prev = clipTrackByObj.get(clip.objectId);
        if (prev === undefined || rank < prev) {
          clipTrackByObj.set(clip.objectId, rank);
        }
      }
    }

    const candidates = Object.values(evaluatedScene.objects)
      .filter(
        (o) =>
          evaluatedScene.activeObjectIds.has(o.id) && !project.objects[o.id]?.locked,
      )
      .sort((a, b) => {
        const ta = clipTrackByObj.get(a.id) ?? 999;
        const tb = clipTrackByObj.get(b.id) ?? 999;
        return ta - tb; // Foreground track (smaller index) tested first
      });

    for (const obj of candidates) {
      if (
        hitTestObjectAtCanvasPoint(obj, evaluatedScene.objects, canvasX, canvasY)
      ) {
        return obj.id;
      }
    }
    return null;
  };

  // Dragging object on XY plane (with Smart Snapping, Alt snap bypass, and AP Snap Auto-Keyframing)
  const startObjectDrag = (
    e: React.PointerEvent<HTMLElement>,
    objectId: string,
  ): void => {
    const baseObj = project.objects[objectId];
    const evalObj = evaluatedScene.objects[objectId];
    if (!baseObj || !evalObj || baseObj.locked) return;

    const startCanvas = clientToCanvas(e.clientX, e.clientY);
    const startWorld = computeWorldMat2D(objectId, evaluatedScene.objects);
    const startWorldCenterX = startWorld.tx;
    const startWorldCenterY = startWorld.ty;
    const txKey = `drag_xy_${objectId}_${Date.now()}`;

    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const currCanvas = clientToCanvas(ev.clientX, ev.clientY);
      const rawWorldX = startWorldCenterX + (currCanvas.x - startCanvas.x);
      const rawWorldY = startWorldCenterY + (currCanvas.y - startCanvas.y);

      const pState = useProjectStore.getState();
      const uState = useUIStore.getState();
      const liveEval = evaluateProjectAtState(
        pState.project,
        uState.getPlaybackEvaluationState(),
      );
      const currentObj = liveEval.objects[objectId];
      if (!currentObj) return;

      const snap = computeCanvasSnap({
        targetCenterX: rawWorldX,
        targetCenterY: rawWorldY,
        targetWidth: currentObj.transform.width * currentObj.transform.scaleX,
        targetHeight: currentObj.transform.height * currentObj.transform.scaleY,
        excludeIds: new Set([objectId]),
        objects: liveEval.objects,
        canvasWidth: pState.project.settings.width,
        canvasHeight: pState.project.settings.height,
        guides: pState.project.settings.guides,
        showGuides: pState.project.settings.showGuides,
        showGrid: pState.project.settings.showGrid,
        gridSize: pState.project.settings.gridSize,
        thresholdPx: 8 / zoom,
        disableSnap: ev.altKey, // SPEC §2.2: Alt temporarily disables snapping
      });

      uState.setActiveSnapGuides(snap.activeGuides);

      let localX = snap.x;
      let localY = snap.y;
      if (currentObj.parentId && liveEval.objects[currentObj.parentId]) {
        const parentWorld = computeWorldMat2D(
          currentObj.parentId,
          liveEval.objects,
        );
        const localPt = transformPoint2D(
          invertMat2D(parentWorld),
          snap.x,
          snap.y,
        );
        localX = localPt.x;
        localY = localPt.y;
      }

      const res = pState.applyTransformAtPlayhead(
        objectId,
        {
          x: Math.round(localX * 100) / 100,
          y: Math.round(localY * 100) / 100,
        },
        uState.currentTime,
        uState.apSnapAutoKeyframe,
        txKey,
      );
      if (res.mode === 'ap_keyframe' && res.apId) {
        const apName =
          pState.project.actionPoints.find((a) => a.id === res.apId)?.name ??
          'AP';
        uState.setStatusMessage(
          `AP Snap Editing: Auto-keyframed To Animation → ${apName}`,
        );
      }
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
      useUIStore.getState().setActiveSnapGuides([]);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleStagePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
  ): void => {
    setContextMenu(null);

    // Middle mouse button or Hand tool -> pan viewport
    if (e.button === 1 || (e.button === 0 && activeTool === 'hand')) {
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const origPanX = panX;
      const origPanY = panY;

      const onMove = (ev: PointerEvent): void => {
        useUIStore.getState().setViewportTransform({
          panX: origPanX + (ev.clientX - startX),
          panY: origPanY + (ev.clientY - startY),
        });
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (e.button !== 0) return;

    const pt = clientToCanvas(e.clientX, e.clientY);
    const hitId = pickTopObjectAt(pt.x, pt.y);

    if (hitId) {
      useUIStore.getState().selectObjects([hitId], e.shiftKey || e.ctrlKey);
      startObjectDrag(e, hitId);
    } else {
      useUIStore.getState().clearSelection();
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    const pt = clientToCanvas(e.clientX, e.clientY);
    const hitId = pickTopObjectAt(pt.x, pt.y);
    if (hitId && !selectedObjectIds.includes(hitId)) {
      useUIStore.getState().selectObjects([hitId]);
    }
    setContextMenu({
      x: Math.min(window.innerWidth - 230, e.clientX),
      y: Math.min(window.innerHeight - 280, e.clientY),
      canvasX: pt.x,
      canvasY: pt.y,
      hitObjectId: hitId,
    });
  };

  // Drag from Ruler to create user Guide line
  const startCreateGuideFromRuler = (
    e: React.PointerEvent<HTMLDivElement>,
    orientation: 'horizontal' | 'vertical',
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToCanvas(e.clientX, e.clientY);
    const initialPos = orientation === 'horizontal' ? pt.y : pt.x;
    const guideId = useProjectStore
      .getState()
      .addGuide(orientation, initialPos);
    const txKey = `guide_create_${guideId}`;

    const onMove = (ev: PointerEvent): void => {
      const curr = clientToCanvas(ev.clientX, ev.clientY);
      useProjectStore
        .getState()
        .updateGuide(
          guideId,
          orientation === 'horizontal' ? curr.y : curr.x,
          txKey,
        );
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const primarySelected =
    selectedObjectIds.length > 0
      ? evaluatedScene.objects[selectedObjectIds[0]]
      : undefined;
  const primarySelectedBase =
    selectedObjectIds.length > 0
      ? project.objects[selectedObjectIds[0]]
      : undefined;

  const startResizeSelected = (
    e: React.PointerEvent<HTMLDivElement>,
    dirX: -1 | 0 | 1,
    dirY: -1 | 0 | 1,
  ): void => {
    if (!primarySelected || !primarySelectedBase || primarySelectedBase.locked) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    const objId = primarySelected.id;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origW = primarySelected.transform.width;
    const origH = primarySelected.transform.height;
    const origX = primarySelected.transform.x;
    const origY = primarySelected.transform.y;
    const txKey = `resize_${objId}_${Date.now()}`;

    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const dx = (ev.clientX - startClientX) / zoom;
      const dy = (ev.clientY - startClientY) / zoom;
      const nextW = Math.max(12, origW + dx * dirX);
      const nextH = Math.max(12, origH + dy * dirY);
      const uState = useUIStore.getState();
      useProjectStore.getState().applyTransformAtPlayhead(
        objId,
        {
          width: Math.round(nextW),
          height: Math.round(nextH),
          x: Math.round((origX + (nextW - origW) * 0.5 * dirX) * 100) / 100,
          y: Math.round((origY + (nextH - origH) * 0.5 * dirY) * 100) / 100,
        },
        uState.currentTime,
        uState.apSnapAutoKeyframe,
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

  const startRotateSelected = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!primarySelected || !primarySelectedBase || primarySelectedBase.locked) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    const objId = primarySelected.id;
    const worldMat = computeWorldMat2D(objId, evaluatedScene.objects);
    const txKey = `rotate_${objId}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const pt = clientToCanvas(ev.clientX, ev.clientY);
      const angleDeg =
        (Math.atan2(pt.y - worldMat.ty, pt.x - worldMat.tx) * 180) / Math.PI +
        90;
      const snappedDeg = ev.shiftKey
        ? Math.round(angleDeg / 15) * 15
        : Math.round(angleDeg * 10) / 10;
      const uState = useUIStore.getState();
      useProjectStore
        .getState()
        .applyTransformAtPlayhead(
          objId,
          { rz: snappedDeg },
          uState.currentTime,
          uState.apSnapAutoKeyframe,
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

  // 3D Gizmo drag (Z depth or Rx/Ry tilt) per SPEC.md §4.1
  const start3dAxisDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    axis: 'z' | 'rx' | 'ry',
  ): void => {
    if (!primarySelected || !primarySelectedBase || primarySelectedBase.locked) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    const objId = primarySelected.id;
    const startX = e.clientX;
    const startY = e.clientY;
    const origVal = primarySelected.transform[axis];
    const txKey = `gizmo3d_${axis}_${objId}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const delta =
        axis === 'ry'
          ? (ev.clientX - startX) * 0.45
          : -(ev.clientY - startY) * (axis === 'z' ? 2.0 : 0.45);
      const uState = useUIStore.getState();
      useProjectStore
        .getState()
        .applyTransformAtPlayhead(
          objId,
          { [axis]: Math.round((origVal + delta) * 10) / 10 },
          uState.currentTime,
          uState.apSnapAutoKeyframe,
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

  const selectedWorldMat = primarySelected
    ? computeWorldMat2D(primarySelected.id, evaluatedScene.objects)
    : null;

  return (
    <main className="slv-viewport-container" data-testid="viewport-pane">
      <div
        ref={stageRef}
        className="slv-viewport-stage"
        onWheel={handleWheel}
        onPointerDown={handleStagePointerDown}
        onContextMenu={handleContextMenu}
        style={{ cursor: activeTool === 'hand' ? 'grab' : 'default' }}
        data-testid="viewport-stage"
      >
        {/* Canvas Stage Frame */}
        <div
          style={{
            position: 'absolute',
            left: canvasScreenLeft,
            top: canvasScreenTop,
            width: project.settings.width * zoom,
            height: project.settings.height * zoom,
            boxShadow: '0 12px 40px rgba(0, 0, 0, 0.5)',
            outline: '1px solid var(--border-strong)',
          }}
        >
          <canvas
            ref={glCanvasRef}
            style={{
              width: '100%',
              height: '100%',
              display: 'block',
            }}
            data-testid="webgl-canvas"
          />

          {/* Optional Grid Overlay */}
          {project.settings.showGrid && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                backgroundSize: `${project.settings.gridSize * zoom}px ${
                  project.settings.gridSize * zoom
                }px`,
                backgroundImage:
                  'linear-gradient(to right, rgba(255,255,255,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.12) 1px, transparent 1px)',
              }}
              data-testid="viewport-grid-overlay"
            />
          )}

          {/* User Guides */}
          {project.settings.showGuides &&
            project.settings.guides.map((g) => (
              <div
                key={g.id}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  useProjectStore.getState().removeGuide(g.id);
                }}
                title="Double-click to remove guide"
                style={
                  g.orientation === 'horizontal'
                    ? {
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        top: g.position * zoom,
                        height: 1,
                        background: '#22d3ee',
                        cursor: 'ns-resize',
                      }
                    : {
                        position: 'absolute',
                        top: 0,
                        bottom: 0,
                        left: g.position * zoom,
                        width: 1,
                        background: '#22d3ee',
                        cursor: 'ew-resize',
                      }
                }
              />
            ))}

          {/* Active Smart Snap Guides */}
          {activeSnapGuides.map((sg, idx) => (
            <div
              key={idx}
              style={
                sg.orientation === 'horizontal'
                  ? {
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      top: sg.position * zoom,
                      height: 1,
                      background: '#f43f5e',
                      pointerEvents: 'none',
                    }
                  : {
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      left: sg.position * zoom,
                      width: 1,
                      background: '#f43f5e',
                      pointerEvents: 'none',
                    }
              }
            />
          ))}
        </div>

        {/* Mutual Highlight Overlays for Selected AnimationClip Target Objects (SPEC.md §5.2) */}
        {Array.from(highlightedTargetBadgeMap.entries()).map(([oid, badge]) => {
          const tObj = evaluatedScene.objects[oid];
          if (!tObj) return null;
          const wMat = computeWorldMat2D(oid, evaluatedScene.objects);
          return (
            <div
              key={`anim-hl-${oid}`}
              style={{
                position: 'absolute',
                left: canvasScreenLeft + wMat.tx * zoom,
                top: canvasScreenTop + wMat.ty * zoom,
                width: tObj.transform.width * tObj.transform.scaleX * zoom,
                height: tObj.transform.height * tObj.transform.scaleY * zoom,
                transform: `translate(-50%, -50%) rotate(${tObj.transform.rz}deg)`,
                border: '2px dashed #c084fc',
                boxShadow: '0 0 0 1px rgba(192, 132, 252, 0.35)',
                pointerEvents: 'none',
              }}
              data-testid={`viewport-anim-target-highlight-${oid}`}
            >
              <span
                style={{
                  position: 'absolute',
                  left: 0,
                  top: -20,
                  background: '#9333ea',
                  color: '#ffffff',
                  fontSize: 9.5,
                  fontWeight: 700,
                  padding: '1px 6px',
                  borderRadius: 4,
                  whiteSpace: 'nowrap',
                }}
              >
                {badge}
              </span>
            </div>
          );
        })}

        {/* AP Snap Editing Indicator & Rehearsal AP Release Overlay */}
        <div
          style={{
            position: 'absolute',
            top: rulerOffset + 10,
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            zIndex: 25,
            pointerEvents: 'none',
          }}
        >
          {snappedAp && playbackStatus === 'stopped' && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
                borderRadius: 999,
                background: 'rgba(245, 158, 11, 0.92)',
                color: '#0b0e14',
                fontSize: 11,
                fontWeight: 700,
                boxShadow: '0 4px 16px rgba(0,0,0,0.45)',
              }}
              data-testid="viewport-ap-snap-badge"
            >
              <Diamond size={11} />
              <span>
                AP Snap Active ({snappedAp.name}) — Move/Transform to Auto-Keyframe
              </span>
            </div>
          )}

          {playbackMode === 'rehearsal' &&
            playbackStatus === 'waiting_at_ap' &&
            waitingApId && (
              <button
                className="slv-btn slv-btn-primary"
                style={{
                  pointerEvents: 'auto',
                  height: 28,
                  padding: '0 12px',
                  borderRadius: 999,
                  fontWeight: 700,
                  boxShadow: '0 4px 18px rgba(0,0,0,0.5)',
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  useUIStore
                    .getState()
                    .triggerRehearsalAction(useProjectStore.getState().project);
                }}
                data-testid="viewport-rehearsal-release-btn"
              >
                <FastForward size={13} />
                <span>
                  Waiting at{' '}
                  {project.actionPoints.find((a) => a.id === waitingApId)
                    ?.name ?? 'AP'}{' '}
                  — Click or Enter / → to Release
                </span>
              </button>
            )}
        </div>

        {/* Selection Bounding Box + 2D/3D Gizmo Overlay */}
        {primarySelected && selectedWorldMat && (
          <div
            style={{
              position: 'absolute',
              left: canvasScreenLeft + selectedWorldMat.tx * zoom,
              top: canvasScreenTop + selectedWorldMat.ty * zoom,
              width: primarySelected.transform.width * primarySelected.transform.scaleX * zoom,
              height: primarySelected.transform.height * primarySelected.transform.scaleY * zoom,
              transform: `translate(-50%, -50%) rotate(${primarySelected.transform.rz}deg)`,
              border: '1.5px solid var(--accent)',
              pointerEvents: 'none',
            }}
            data-testid="selection-gizmo"
          >
            {/* Rotation Handle */}
            <div
              onPointerDown={startRotateSelected}
              title="Drag to rotate Rz (Shift: 15° snap)"
              style={{
                position: 'absolute',
                left: '50%',
                top: -22,
                transform: 'translateX(-50%)',
                width: 11,
                height: 11,
                borderRadius: '50%',
                background: 'var(--accent)',
                border: '2px solid #ffffff',
                cursor: 'grab',
                pointerEvents: 'auto',
              }}
              data-testid="gizmo-rotate-handle"
            />

            {/* 4 Corner + 4 Edge Resize Handles */}
            {(
              [
                [-1, -1, 'nwse-resize', '0%', '0%'],
                [1, -1, 'nesw-resize', '100%', '0%'],
                [1, 1, 'nwse-resize', '100%', '100%'],
                [-1, 1, 'nesw-resize', '0%', '100%'],
                [0, -1, 'ns-resize', '50%', '0%'],
                [0, 1, 'ns-resize', '50%', '100%'],
                [-1, 0, 'ew-resize', '0%', '50%'],
                [1, 0, 'ew-resize', '100%', '50%'],
              ] as const
            ).map(([dx, dy, cursor, left, top], i) => (
              <div
                key={i}
                onPointerDown={(e) => startResizeSelected(e, dx, dy)}
                style={{
                  position: 'absolute',
                  left,
                  top,
                  transform: 'translate(-50%, -50%)',
                  width: 9,
                  height: 9,
                  background: '#ffffff',
                  border: '1.5px solid var(--accent-strong)',
                  borderRadius: 2,
                  cursor,
                  pointerEvents: 'auto',
                }}
                data-testid={`gizmo-resize-${dx}-${dy}`}
              />
            ))}

            {/* 3D Gizmo Axis Controls (SPEC.md §4.1: only active in 3D Gizmo Mode) */}
            {gizmo3dEnabled && (
              <div
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%, -50%)',
                  display: 'flex',
                  gap: 6,
                  pointerEvents: 'auto',
                }}
                data-testid="gizmo-3d-controls"
              >
                <div
                  onPointerDown={(e) => start3dAxisDrag(e, 'z')}
                  title="Drag vertically to adjust 3D Z-depth"
                  style={{
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: '#2563eb',
                    color: '#fff',
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'ns-resize',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
                  }}
                  data-testid="gizmo-3d-z"
                >
                  Z: {Math.round(primarySelected.transform.z)}
                </div>
                <div
                  onPointerDown={(e) => start3dAxisDrag(e, 'rx')}
                  title="Drag vertically to pitch Rx"
                  style={{
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: '#dc2626',
                    color: '#fff',
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'ns-resize',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
                  }}
                  data-testid="gizmo-3d-rx"
                >
                  Rx: {Math.round(primarySelected.transform.rx)}°
                </div>
                <div
                  onPointerDown={(e) => start3dAxisDrag(e, 'ry')}
                  title="Drag horizontally to yaw Ry"
                  style={{
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: '#16a34a',
                    color: '#fff',
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'ew-resize',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
                  }}
                  data-testid="gizmo-3d-ry"
                >
                  Ry: {Math.round(primarySelected.transform.ry)}°
                </div>
              </div>
            )}
          </div>
        )}

        {/* Top & Left Rulers (Drag onto stage to create Guides) */}
        {project.settings.showRulers && (
          <>
            <div
              onPointerDown={(e) => startCreateGuideFromRuler(e, 'horizontal')}
              title="Drag downward to add horizontal guide"
              style={{
                position: 'absolute',
                top: 0,
                left: RULER_SIZE,
                right: 0,
                height: RULER_SIZE,
                background: 'var(--ruler-bg)',
                borderBottom: '1px solid var(--border-subtle)',
                overflow: 'hidden',
                cursor: 'ns-resize',
              }}
              data-testid="ruler-horizontal"
            >
              {Array.from({ length: Math.ceil(project.settings.width / 200) + 1 }).map(
                (_, idx) => {
                  const px = idx * 200;
                  const screenX = canvasScreenLeft - RULER_SIZE + px * zoom;
                  return (
                    <div
                      key={px}
                      style={{
                        position: 'absolute',
                        left: screenX,
                        top: 2,
                        borderLeft: '1px solid var(--ruler-tick)',
                        height: 18,
                        paddingLeft: 3,
                        fontSize: 9.5,
                        color: 'var(--text-secondary)',
                        pointerEvents: 'none',
                      }}
                    >
                      {px}
                    </div>
                  );
                },
              )}
            </div>
            <div
              onPointerDown={(e) => startCreateGuideFromRuler(e, 'vertical')}
              title="Drag rightward to add vertical guide"
              style={{
                position: 'absolute',
                top: RULER_SIZE,
                left: 0,
                bottom: 0,
                width: RULER_SIZE,
                background: 'var(--ruler-bg)',
                borderRight: '1px solid var(--border-subtle)',
                overflow: 'hidden',
                cursor: 'ew-resize',
              }}
              data-testid="ruler-vertical"
            >
              {Array.from({ length: Math.ceil(project.settings.height / 200) + 1 }).map(
                (_, idx) => {
                  const py = idx * 200;
                  const screenY = canvasScreenTop - RULER_SIZE + py * zoom;
                  return (
                    <div
                      key={py}
                      style={{
                        position: 'absolute',
                        top: screenY,
                        left: 1,
                        borderTop: '1px solid var(--ruler-tick)',
                        width: 20,
                        paddingTop: 1,
                        fontSize: 9,
                        color: 'var(--text-secondary)',
                        pointerEvents: 'none',
                      }}
                    >
                      {py}
                    </div>
                  );
                },
              )}
            </div>
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: RULER_SIZE,
                height: RULER_SIZE,
                background: 'var(--bg-pane-header)',
                borderRight: '1px solid var(--border-subtle)',
                borderBottom: '1px solid var(--border-subtle)',
              }}
            />
          </>
        )}

        {/* Right-Click Context Menu (SPEC.md §1.4 Canvas Background Format & Object Operations) */}
        {contextMenu && (
          <div
            className="slv-context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onPointerDown={(e) => e.stopPropagation()}
            data-testid="viewport-context-menu"
          >
            <button
              className="slv-context-item"
              onClick={() => {
                useUIStore.getState().openDialog('backgroundFormat');
                setContextMenu(null);
              }}
              data-testid="ctx-background-format"
            >
              <span>Canvas Background Format...</span>
            </button>
            <button
              className="slv-context-item"
              onClick={() => {
                const id = useProjectStore.getState().addShape({
                  primitive: 'roundedRect',
                  glassEnabled: true,
                  x: Math.round(contextMenu.canvasX),
                  y: Math.round(contextMenu.canvasY),
                  name: 'Liquid Glass Card',
                });
                useUIStore.getState().selectObjects([id]);
                setContextMenu(null);
              }}
              data-testid="ctx-add-glass-here"
            >
              <span>Add Liquid Glass Layer Here</span>
            </button>
            <button
              className="slv-context-item"
              onClick={() => {
                const id = useProjectStore.getState().addContainer({
                  x: Math.round(contextMenu.canvasX),
                  y: Math.round(contextMenu.canvasY),
                  clipContent: true,
                  glassEnabled: true,
                });
                useUIStore.getState().selectObjects([id]);
                setContextMenu(null);
              }}
            >
              <span>Add Clipping Container Here</span>
            </button>

            <div className="slv-context-sep" />

            <button
              className="slv-context-item"
              onClick={() => {
                useProjectStore.getState().updateSettings({
                  showRulers: !project.settings.showRulers,
                });
                setContextMenu(null);
              }}
            >
              <span>{project.settings.showRulers ? 'Hide Rulers' : 'Show Rulers'}</span>
            </button>
            <button
              className="slv-context-item"
              onClick={() => {
                useProjectStore.getState().updateSettings({
                  showGrid: !project.settings.showGrid,
                });
                setContextMenu(null);
              }}
            >
              <span>{project.settings.showGrid ? 'Hide Grid' : 'Show Grid'}</span>
            </button>
            <button
              className="slv-context-item"
              onClick={() => {
                useProjectStore.getState().clearGuides();
                setContextMenu(null);
              }}
            >
              <span>Clear All Guides</span>
            </button>
            <button
              className="slv-context-item"
              onClick={() => {
                useUIStore.getState().requestViewportFit();
                setContextMenu(null);
              }}
            >
              <span>Fit Canvas to Viewport</span>
            </button>

            {contextMenu.hitObjectId && (
              <>
                <div className="slv-context-sep" />
                <button
                  className="slv-context-item"
                  onClick={() => {
                    useProjectStore
                      .getState()
                      .applyPresetToObjects(
                        [contextMenu.hitObjectId!],
                        BUILTIN_MATERIAL_PRESETS[0].id,
                      );
                    setContextMenu(null);
                  }}
                >
                  <span>Apply Liquid Glass Preset</span>
                </button>
                <button
                  className="slv-context-item"
                  onClick={() => {
                    const obj = project.objects[contextMenu.hitObjectId!];
                    if (obj) {
                      useProjectStore
                        .getState()
                        .updateObjectMeta(obj.id, {
                          clipContent: !obj.clipContent,
                        });
                    }
                    setContextMenu(null);
                  }}
                >
                  <span>Toggle Clip Content Mask</span>
                </button>
                <button
                  className="slv-context-item"
                  onClick={() => {
                    const clones = useProjectStore
                      .getState()
                      .duplicateObjects([contextMenu.hitObjectId!]);
                    useUIStore.getState().selectObjects(clones);
                    setContextMenu(null);
                  }}
                >
                  <span>Duplicate Object</span>
                </button>
                <button
                  className="slv-context-item"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => {
                    useProjectStore
                      .getState()
                      .deleteObjects([contextMenu.hitObjectId!]);
                    useUIStore.getState().clearSelection();
                    setContextMenu(null);
                  }}
                >
                  <span>Delete Object</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
};
