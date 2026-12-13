import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Diamond,
  ExternalLink,
  FastForward,
  Minimize2,
  MonitorPlay,
  Presentation,
  Square,
  Video,
} from 'lucide-react';
import { WebGL2Compositor } from '@renderer/engine/webgl/Compositor';
import {
  EvaluatedSceneSnapshot,
  evaluateProjectAtState,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import { findSnappedActionPoint } from '@renderer/engine/evaluator/TimelineSnap';
import { sharedWebAudioEngine } from '@renderer/engine/audio/WebAudioEngine';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { usePresentationStore } from '@renderer/store/presentationStore';
import { endPresentationSession } from '@renderer/store/windowSync';
import { importPptxIntoWorkspace } from '@renderer/components/toolbar/TopToolbar';
import { computeNextActionPointTarget } from '@renderer/engine/presentation/PresentationStateMachine';
import {
  computeCanvasSnap,
  computeWorldMat2D,
  hitTestObjectAtCanvasPoint,
  invertMat2D,
  transformPoint2D,
} from '@shared/math/geometry';
import {
  computeCameraMatrices,
  computeWorldMat4,
  extractObjectWorldPose,
  hitTestObject3DRay,
  intersectRayWithPlane,
  mat4OrthoCanvas,
  projectWorldGlPointToCanvas,
  resolveWorldDrawOrder,
  unprojectCanvasPointToRay,
  worldGlToCanvas,
} from '@shared/math/math3d';
import {
  buildAnimationPresetExchange,
  buildBundlePresetExchange,
  buildEasingPresetExchange,
  buildGlassPresetExchange,
  BUILTIN_MATERIAL_PRESETS,
  serializePresetExchangeJson,
} from '@shared/schema/presets';
import { Gizmo3DOverlay } from './Gizmo3DOverlay';
import { FreeViewViewport } from './FreeViewViewport';
import { VectorVertexOverlay } from './VectorVertexOverlay';
import { translateTransitionType, useI18n } from '@renderer/i18n';

interface ContextMenuState {
  x: number;
  y: number;
  canvasX: number;
  canvasY: number;
  hitObjectId: string | null;
}

const RULER_SIZE = 22;

export const ViewportPane: React.FC = () => {
  const { locale, t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const activeTool = useUIStore((s) => s.activeTool);
  const gizmo3dEnabled = useUIStore((s) => s.gizmo3dEnabled);
  const vertexEditObjectId = useUIStore((s) => s.vertexEditObjectId);
  const viewportMode = useUIStore((s) => s.viewportMode);
  const detachedPanes = useUIStore((s) => s.detachedPanes);
  const previewQuality = useUIStore((s) => s.previewQuality);
  const effectBypass = useUIStore((s) => s.effectBypass);
  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const currentTime = useUIStore((s) => s.currentTime);
  const isPlaying = useUIStore((s) => s.isPlaying);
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
  const presentationActive = usePresentationStore((s) => s.active);
  const presWindowStatus = usePresentationStore((s) => s.windowStatus);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorRef = useRef<WebGL2Compositor | null>(null);
  const latestEvaluatedRef = useRef<EvaluatedSceneSnapshot | null>(null);

  const [dualSplitRatio, setDualSplitRatio] = useState(0.5);
  const [draggingDualSplit, setDraggingDualSplit] = useState(false);

  const isFreeWindowDetached = detachedPanes.includes('viewport-free');
  const showCameraView = viewportMode === 'camera' || viewportMode === 'dual';
  const showDockedFreeView =
    viewportMode === 'free' || (viewportMode === 'dual' && !isFreeWindowDetached);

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

  const activeCameraMatrices = useMemo(
    () =>
      computeCameraMatrices(
        evaluatedScene.cameraEvaluation.resolvedCamera,
        project.settings.width,
        project.settings.height,
      ),
    [
      evaluatedScene.cameraEvaluation.resolvedCamera,
      project.settings.width,
      project.settings.height,
    ],
  );

  const hudOrthoMat = useMemo(
    () => mat4OrthoCanvas(project.settings.width, project.settings.height),
    [project.settings.width, project.settings.height],
  );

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
  const lastFittedRef = useRef<{
    width: number;
    height: number;
    fitTrigger: number;
    mode: string;
    detached: boolean;
  }>({
    width: 0,
    height: 0,
    fitTrigger: -1,
    mode: '',
    detached: false,
  });
  const [asyncTexTick, setAsyncTexTick] = useState(0);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const rulerOffset = project.settings.showRulers ? RULER_SIZE : 0;
  const usableW = Math.max(100, stageSize.width - rulerOffset);
  const usableH = Math.max(100, stageSize.height - rulerOffset);

  const canvasScreenLeft =
    rulerOffset + (usableW - project.settings.width * zoom) * 0.5 + panX;
  const canvasScreenTop =
    rulerOffset + (usableH - project.settings.height * zoom) * 0.5 + panY;

  const canvasToScreen = useCallback(
    (canvasX: number, canvasY: number): { x: number; y: number } => ({
      x: canvasScreenLeft + canvasX * zoom,
      y: canvasScreenTop + canvasY * zoom,
    }),
    [canvasScreenLeft, canvasScreenTop, zoom],
  );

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

  // Observe camera stage resize
  useEffect(() => {
    if (!showCameraView) return;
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
  }, [showCameraView]);

  // Fit canvas to viewport on mount, mode change, explicit fitTrigger, or significant window/pane resize
  useEffect(() => {
    if (!showCameraView) return;
    if (usableW <= 100 || usableH <= 80) return;
    const prev = lastFittedRef.current;
    const sizeDelta =
      Math.abs(usableW - prev.width) + Math.abs(usableH - prev.height);
    const triggerChanged = fitTrigger !== prev.fitTrigger;
    const modeChanged =
      viewportMode !== prev.mode || isFreeWindowDetached !== prev.detached;
    if (prev.width > 0 && sizeDelta < 16 && !triggerChanged && !modeChanged) {
      return;
    }
    lastFittedRef.current = {
      width: usableW,
      height: usableH,
      fitTrigger,
      mode: viewportMode,
      detached: isFreeWindowDetached,
    };
    const pad = 40;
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
  }, [fitTrigger, usableW, usableH, viewportMode, isFreeWindowDetached]);

  // Always expose evaluation, audio, viewport diagnostics & import helpers on test hooks
  useEffect(() => {
    const existing = window.__SLIVIE_TEST_HOOKS__;
    window.__SLIVIE_TEST_HOOKS__ = {
      readCompositorPixels:
        existing?.readCompositorPixels ?? (() => null),
      readFreeViewPixels: existing?.readFreeViewPixels,
      getEvaluatedScene: () => {
        const snap = latestEvaluatedRef.current;
        if (!snap) return null;
        return {
          timelineTime: snap.timelineTime,
          activeObjectIds: Array.from(snap.activeObjectIds),
          activeCameraId: snap.activeCameraId,
          cameraEvaluation: snap.cameraEvaluation,
          effectiveSpaceByObjId: snap.effectiveSpaceByObjId,
          scriptErrors: snap.scriptErrors,
          objects: snap.objects,
        };
      },
      getViewportDiagnostics: () => {
        const u = useUIStore.getState();
        return {
          viewportMode: u.viewportMode,
          gizmo3dEnabled: u.gizmo3dEnabled,
          freeViewCamera: u.freeViewCamera,
          detachedPanes: u.detachedPanes,
        };
      },
      getAudioDiagnostics: () => sharedWebAudioEngine.getDiagnostics(),
      getMediaDiagnostics: () =>
        compositorRef.current ? compositorRef.current.getMediaDiagnostics() : null,
      getResourceDiagnostics: () =>
        compositorRef.current ? compositorRef.current.getResourceStats() : null,
      finishGpuWork: () => {
        compositorRef.current?.finishGpuWork();
      },
      loadProjectDirect: ({ project: proj, assetStatuses: statuses }) => {
        useProjectStore.getState().loadProjectFromDisk({
          project: proj as typeof project,
          filePath: null,
          format: 'unsaved',
          assetStatuses: (statuses ?? {}) as typeof assetStatuses,
          isDirty: false,
        });
        useUIStore.getState().setCurrentTime(0);
        useUIStore.getState().setIsPlaying(false);
        const firstId = Object.keys((proj as typeof project).objects)[0];
        useUIStore.getState().selectObjects(firstId ? [firstId] : []);
        useUIStore.getState().requestViewportFit();
      },
      benchmarkRenderFrames: ({
        frames,
        previewQuality: q,
        effectBypass: bypass,
        syncGpu = true,
      }) => {
        const comp = compositorRef.current;
        if (!comp) return null;
        const pState = useProjectStore.getState();
        const proj = pState.project;
        const statuses = pState.assetStatuses;
        const duration = Math.max(0.5, proj.settings.duration);

        // Warmup 2 frames so shaders & FBO allocations are settled before measurement
        for (let w = 0; w < 2; w++) {
          const wt = (w * 0.05) % duration;
          const snap = evaluateProjectAtState(proj, {
            currentTime: wt,
            playbackMode: 'continuous',
            status: 'playing',
            waitingApId: null,
            apWaitElapsed: 0,
            releaseTransition: null,
          });
          comp.renderFrame({
            project: proj,
            evaluatedScene: snap,
            assetStatuses: statuses,
            currentTime: wt,
            isPlaying: false,
            previewQuality: q,
            effectBypass: bypass,
            renderHud: true,
          });
          if (syncGpu) comp.finishGpuWork();
        }

        const frameTimes: number[] = [];
        const tStart = performance.now();
        for (let i = 0; i < frames; i++) {
          const t = ((i + 1) / Math.max(1, frames)) * Math.min(duration, 4.0);
          const f0 = performance.now();
          const snap = evaluateProjectAtState(proj, {
            currentTime: t,
            playbackMode: 'continuous',
            status: 'playing',
            waitingApId: null,
            apWaitElapsed: 0,
            releaseTransition: null,
          });
          comp.renderFrame({
            project: proj,
            evaluatedScene: snap,
            assetStatuses: statuses,
            currentTime: t,
            isPlaying: false,
            previewQuality: q,
            effectBypass: bypass,
            renderHud: true,
          });
          if (syncGpu) comp.finishGpuWork();
          frameTimes.push(performance.now() - f0);
        }
        const totalMs = Math.max(0.1, performance.now() - tStart);
        const sorted = [...frameTimes].sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
        const avg = frameTimes.reduce((s, v) => s + v, 0) / Math.max(1, frameTimes.length);
        const res = comp.getInternalResolution();
        const stats = comp.getLastDrawStats();
        return {
          frames,
          totalMs: Math.round(totalMs * 100) / 100,
          avgFrameMs: Math.round(avg * 100) / 100,
          p95FrameMs: Math.round(p95 * 100) / 100,
          fps: Math.round((1000 / Math.max(0.01, avg)) * 10) / 10,
          fboWidth: res.width,
          fboHeight: res.height,
          renderedWorldCount: stats.worldRenderedIds.length,
          renderedHudCount: stats.hudRenderedIds.length,
        };
      },
      getPresentationDiagnostics: () => {
        const ps = usePresentationStore.getState();
        const proj = useProjectStore.getState().project;
        return {
          active: ps.active,
          playback: ps.playback,
          blackout: ps.blackout,
          laser: ps.laser,
          timer: ps.timer,
          nextTarget: computeNextActionPointTarget(proj, ps.playback),
          windowStatus: ps.windowStatus,
        };
      },
      importMediaPaths: async (paths: string[]) => {
        if (!window.slivieApi) return [];
        const pState = useProjectStore.getState();
        const res = await window.slivieApi.importMediaDialog({
          currentProjectPath: pState.currentFilePath,
          explicitPaths: paths,
        });
        if (res.canceled || !res.assets) return [];
        const createdIds = pState.registerImportedAssets(res.assets, true);
        if (createdIds.length > 0) {
          useUIStore.getState().selectObjects([createdIds[createdIds.length - 1]]);
        }
        return createdIds;
      },
      importScriptPaths: async (paths: string[]) => {
        if (!window.slivieApi) return [];
        const pState = useProjectStore.getState();
        const res = await window.slivieApi.importScriptDialog({
          currentProjectPath: pState.currentFilePath,
          explicitPaths: paths,
        });
        if (res.canceled || !res.scripts) return [];
        const registeredIds: string[] = [];
        for (const item of res.scripts) {
          const reg = pState.registerScriptFromSource({
            sourceCode: item.sourceCode,
            fallbackName: item.fileName.replace(/(\.slv)?\.js$/i, ''),
            assetRecord: item.assetRecord,
            status: item.status,
            sourcePath: item.filePath,
          });
          registeredIds.push(reg.id);
        }
        return registeredIds;
      },
      exportPresetJsonToPath: async ({ kind, presetId, filePath }) => {
        if (!window.slivieApi) return false;
        const pState = useProjectStore.getState();
        let jsonContent = '';
        if (kind === 'glass') {
          const all = [
            ...BUILTIN_MATERIAL_PRESETS,
            ...pState.userPresets,
            ...pState.project.materialPresets,
          ];
          const found = presetId ? all.find((p) => p.id === presetId) : all[0];
          if (!found) return false;
          jsonContent = serializePresetExchangeJson(buildGlassPresetExchange(found));
        } else if (kind === 'easing') {
          const all = [
            ...(pState.project.easingPresets ?? []),
            ...pState.userEasingPresets,
          ];
          const found = presetId ? all.find((p) => p.id === presetId) : all[0];
          if (!found) return false;
          jsonContent = serializePresetExchangeJson(buildEasingPresetExchange(found));
        } else if (kind === 'animation') {
          const all = [
            ...(pState.project.animationPresets ?? []),
            ...pState.userAnimationPresets,
          ];
          const found = presetId ? all.find((p) => p.id === presetId) : all[0];
          if (!found) return false;
          jsonContent = serializePresetExchangeJson(
            buildAnimationPresetExchange(found),
          );
        } else {
          jsonContent = serializePresetExchangeJson(
            buildBundlePresetExchange({
              name: `${pState.project.meta.name} Presets`,
              materialPresets: [
                ...pState.project.materialPresets,
                ...pState.userPresets.filter((p) => !p.builtIn),
              ],
              easingPresets: [
                ...(pState.project.easingPresets ?? []),
                ...pState.userEasingPresets,
              ],
              animationPresets: [
                ...(pState.project.animationPresets ?? []),
                ...pState.userAnimationPresets,
              ],
            }),
          );
        }
        const res = await window.slivieApi.exportJsonPresetFile({
          suggestedName: 'preset',
          jsonContent,
          explicitPath: filePath,
        });
        return !res.canceled && !res.error;
      },
      importPresetJsonFromPath: async (filePath) => {
        if (!window.slivieApi) return null;
        const res = await window.slivieApi.importJsonPresetFile({
          explicitPath: filePath,
        });
        if (res.canceled || res.error || !res.jsonContent) return null;
        return useProjectStore.getState().importPresetJsonText(res.jsonContent);
      },
      importPptxPath: async (pptxPath) => {
        return importPptxIntoWorkspace({ explicitPath: pptxPath });
      },
    };
  }, []);

  // Initialize Camera View WebGL2 Compositor whenever Camera View is mounted
  useEffect(() => {
    if (!showCameraView) return;
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    const comp = new WebGL2Compositor(canvas, () => {
      setAsyncTexTick((n) => n + 1);
    });
    compositorRef.current = comp;

    const readCamPixels = () => {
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

    if (window.__SLIVIE_TEST_HOOKS__) {
      window.__SLIVIE_TEST_HOOKS__.readCompositorPixels = readCamPixels;
    }

    return () => {
      comp.dispose();
      compositorRef.current = null;
    };
  }, [showCameraView]);

  // Render WebGL2 Camera View frame whenever project or evaluated scene updates
  // (Automatically pauses editor rendering & video decoders while Presentation Mode is live)
  useEffect(() => {
    if (!showCameraView || !compositorRef.current) return;
    if (presentationActive) {
      compositorRef.current.pauseAllVideos();
      return;
    }
    compositorRef.current.renderFrame({
      project,
      evaluatedScene,
      assetStatuses,
      currentTime,
      isPlaying,
      previewQuality,
      effectBypass,
      renderHud: true,
    });
  }, [
    showCameraView,
    presentationActive,
    project,
    evaluatedScene,
    assetStatuses,
    currentTime,
    isPlaying,
    previewQuality,
    effectBypass,
    asyncTexTick,
  ]);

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

  // Front-to-back hit test matching 3D camera draw priority (HUD first, then World in reverse resolved 3D draw order)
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

    const activeUnlocked = Object.values(evaluatedScene.objects).filter(
      (o) =>
        evaluatedScene.activeObjectIds.has(o.id) &&
        !project.objects[o.id]?.locked,
    );

    // 1. HUD objects are always drawn on top in fixed screen space
    const hudCandidates = activeUnlocked
      .filter((o) => evaluatedScene.effectiveSpaceByObjId[o.id] === 'hud')
      .sort((a, b) => {
        const ta = clipTrackByObj.get(a.id) ?? 999;
        const tb = clipTrackByObj.get(b.id) ?? 999;
        return ta - tb;
      });

    for (const obj of hudCandidates) {
      if (
        hitTestObjectAtCanvasPoint(obj, evaluatedScene.objects, canvasX, canvasY)
      ) {
        return obj.id;
      }
    }

    // 2. World objects tested with 3D ray picking in reverse draw order (respecting coplanar flip & culling)
    const worldCandidates = activeUnlocked.filter(
      (o) => evaluatedScene.effectiveSpaceByObjId[o.id] === 'world',
    );
    const insertionOrder = new Map<string, number>();
    Object.keys(evaluatedScene.objects).forEach((id, idx) =>
      insertionOrder.set(id, idx),
    );
    const sortedWorld = resolveWorldDrawOrder({
      candidates: worldCandidates,
      allObjects: evaluatedScene.objects,
      camera: evaluatedScene.cameraEvaluation.resolvedCamera,
      canvasWidth: project.settings.width,
      canvasHeight: project.settings.height,
      trackRankByObjId: clipTrackByObj,
      insertionOrderByObjId: insertionOrder,
    });

    const ray = unprojectCanvasPointToRay(
      canvasX,
      canvasY,
      project.settings.width,
      project.settings.height,
      activeCameraMatrices.invViewProjMat,
    );

    for (let i = sortedWorld.length - 1; i >= 0; i--) {
      const item = sortedWorld[i];
      if (item.culled) continue;
      const res = hitTestObject3DRay(
        item.obj,
        item.worldMat,
        ray,
        activeCameraMatrices.position,
      );
      if (res.hit) {
        return item.obj.id;
      }
    }

    return null;
  };

  // Dragging object on its locked XY plane (Z stays strictly locked during normal 2D drag per SPEC.md §4.1)
  const startObjectDrag = (
    e: React.PointerEvent<HTMLElement>,
    objectId: string,
  ): void => {
    const baseObj = project.objects[objectId];
    const evalObj = evaluatedScene.objects[objectId];
    if (!baseObj || !evalObj || baseObj.locked) return;

    const isHudObj = evaluatedScene.effectiveSpaceByObjId[objectId] === 'hud';
    const startWorldMat4 = computeWorldMat4(objectId, evaluatedScene.objects);
    const startPose3D = extractObjectWorldPose(startWorldMat4);
    const lockedPlaneZ = startPose3D.center.z;

    const projectClientToLockedPlane = (
      clientX: number,
      clientY: number,
    ): { x: number; y: number } => {
      const pt = clientToCanvas(clientX, clientY);
      if (isHudObj) return pt;
      const ray = unprojectCanvasPointToRay(
        pt.x,
        pt.y,
        project.settings.width,
        project.settings.height,
        activeCameraMatrices.invViewProjMat,
      );
      const hit = intersectRayWithPlane(
        ray,
        { x: 0, y: 0, z: lockedPlaneZ },
        { x: 0, y: 0, z: 1 },
      );
      if (hit.hit) {
        const canvasPt = worldGlToCanvas(hit.point);
        if (
          Math.abs(canvasPt.x) < 50000 &&
          Math.abs(canvasPt.y) < 50000
        ) {
          return { x: canvasPt.x, y: canvasPt.y };
        }
      }
      return pt;
    };

    const startPlanePt = projectClientToLockedPlane(e.clientX, e.clientY);
    const startWorldCenterCanvas = worldGlToCanvas(startPose3D.center);
    const txKey = `drag_xy_${objectId}_${Date.now()}`;

    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const currPlanePt = projectClientToLockedPlane(ev.clientX, ev.clientY);
      const rawWorldX =
        startWorldCenterCanvas.x + (currPlanePt.x - startPlanePt.x);
      const rawWorldY =
        startWorldCenterCanvas.y + (currPlanePt.y - startPlanePt.y);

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
        disableSnap: ev.altKey,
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

      // Notice: Only X and Y are updated — Z remains strictly locked during normal 2D drag!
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
        uState.setStatusMessage(t('status.apSnapKeyframed', { apName }));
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

  // Compute projected screen center for primary selected object (respecting 3D camera OR HUD ortho)
  const primaryEffectiveSpace = primarySelected
    ? (evaluatedScene.effectiveSpaceByObjId[primarySelected.id] ?? 'world')
    : 'world';
  const primaryViewProj =
    primaryEffectiveSpace === 'hud'
      ? hudOrthoMat
      : activeCameraMatrices.viewProjMat;

  const selectedProjectedCenter = useMemo(() => {
    if (!primarySelected) return null;
    const worldMat4 = computeWorldMat4(
      primarySelected.id,
      evaluatedScene.objects,
    );
    const pose = extractObjectWorldPose(worldMat4);
    const proj = projectWorldGlPointToCanvas(
      pose.center,
      primaryViewProj,
      project.settings.width,
      project.settings.height,
    );
    if (!proj.inFront) return null;
    return {
      canvasX: proj.x,
      canvasY: proj.y,
    };
  }, [
    primarySelected,
    evaluatedScene.objects,
    primaryViewProj,
    project.settings.width,
    project.settings.height,
  ]);

  const startResizeDualSplit = (
    e: React.PointerEvent<HTMLDivElement>,
  ): void => {
    e.preventDefault();
    setDraggingDualSplit(true);
    const parentEl = e.currentTarget.parentElement;
    if (!parentEl) return;
    const parentRect = parentEl.getBoundingClientRect();

    const onMove = (ev: PointerEvent): void => {
      const ratio =
        (ev.clientX - parentRect.left) / Math.max(200, parentRect.width);
      setDualSplitRatio(Math.max(0.25, Math.min(0.75, ratio)));
    };
    const onUp = (): void => {
      setDraggingDualSplit(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const activeCamEval = evaluatedScene.cameraEvaluation;

  // Full Free View Mode
  if (viewportMode === 'free') {
    return (
      <main className="slv-viewport-container" data-testid="viewport-pane">
        <FreeViewViewport bindPrimaryTestHook />
      </main>
    );
  }

  return (
    <main
      className="slv-viewport-container"
      style={{ flexDirection: 'row' }}
      data-testid="viewport-pane"
      data-viewport-mode={viewportMode}
    >
      {/* Left / Full Camera View Sub-Pane */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: showDockedFreeView ? `0 0 ${Math.round(dualSplitRatio * 100)}%` : '1 1 0',
          minWidth: 180,
          height: '100%',
          overflow: 'hidden',
          position: 'relative',
        }}
        data-testid="camera-view-pane"
      >
        {presentationActive && (
          <div
            className="slv-viewport-presenting-banner"
            data-testid="viewport-presenting-banner"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Presentation size={15} color="var(--accent)" />
              <strong>{t('viewport.presentingActive')}</strong>
              <span className="slv-badge slv-badge-online">
                {t('viewport.liveBadge')}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                className="slv-btn"
                onClick={() =>
                  void window.slivieApi?.focusPresentationWindow('audience')
                }
                data-testid="btn-focus-audience"
              >
                <Presentation size={12} />
                <span>{t('viewport.audienceBtn')}</span>
              </button>
              <button
                className="slv-btn"
                onClick={() =>
                  void window.slivieApi?.togglePresenterWindow(
                    presWindowStatus.presenterOpen ? undefined : true,
                  )
                }
                data-testid="btn-open-presenter-from-banner"
              >
                <MonitorPlay size={12} />
                <span>
                  {presWindowStatus.presenterOpen
                    ? t('viewport.hidePresenter')
                    : t('viewport.openPresenter')}
                </span>
              </button>
              <button
                className="slv-btn"
                onClick={() => void window.slivieApi?.swapPresentationDisplays()}
                data-testid="btn-banner-swap-displays"
              >
                <ArrowLeftRight size={12} />
                <span>{t('common.swap')}</span>
              </button>
              <button
                className="slv-btn slv-btn-danger"
                onClick={() => void endPresentationSession()}
                data-testid="btn-banner-end-presentation"
              >
                <Square size={11} />
                <span>{t('toolbar.endShow')}</span>
              </button>
            </div>
          </div>
        )}
        {/* Camera View Header Strip (shown in Dual Mode or whenever a Camera Transition is active) */}
        {(viewportMode === 'dual' || activeCamEval.transition) && (
          <div
            className="slv-pane-header"
            style={{ minHeight: 29, padding: '3px 8px', rowGap: 3, columnGap: 6 }}
            data-testid="cameraview-header"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <Video size={13} color="var(--accent)" />
              <span className="slv-pane-title">
                {t('viewport.cameraViewTitle', {
                  name: activeCamEval.resolvedCamera.name,
                })}
              </span>
              {activeCamEval.transition && (
                <span
                  className="slv-badge slv-badge-glass"
                  data-testid="badge-active-camera-transition"
                >
                  {t('viewport.transitionBadge', {
                    type: translateTransitionType(
                      locale,
                      activeCamEval.transition.type,
                    ),
                    pct: Math.round(activeCamEval.transition.rawProgress * 100),
                  })}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {viewportMode === 'dual' && isFreeWindowDetached && (
                <>
                  <span
                    className="slv-badge slv-badge-online"
                    data-testid="badge-dual-detached"
                  >
                    {t('viewport.dualDetachedBadge')}
                  </span>
                  <button
                    className="slv-btn"
                    style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
                    onClick={() => window.slivieApi?.dockPane('viewport-free')}
                    data-testid="btn-redock-viewport-free"
                  >
                    <Minimize2 size={11} />
                    <span>{t('common.redock')}</span>
                  </button>
                </>
              )}
              {viewportMode === 'dual' && !isFreeWindowDetached && (
                <button
                  className="slv-btn"
                  style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
                  onClick={() => window.slivieApi?.detachPane('viewport-free')}
                  title={t('viewport.separateWindowTitle')}
                  data-testid="btn-popout-dual-window"
                >
                  <ExternalLink size={11} />
                  <span>{t('viewport.separateWindow')}</span>
                </button>
              )}
            </div>
          </div>
        )}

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
                  title={t('viewport.guideRemoveTitle')}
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
            const wMat4 = computeWorldMat4(oid, evaluatedScene.objects);
            const pose = extractObjectWorldPose(wMat4);
            const vp =
              evaluatedScene.effectiveSpaceByObjId[oid] === 'hud'
                ? hudOrthoMat
                : activeCameraMatrices.viewProjMat;
            const proj = projectWorldGlPointToCanvas(
              pose.center,
              vp,
              project.settings.width,
              project.settings.height,
            );
            if (!proj.inFront) return null;
            return (
              <div
                key={`anim-hl-${oid}`}
                style={{
                  position: 'absolute',
                  left: canvasScreenLeft + proj.x * zoom,
                  top: canvasScreenTop + proj.y * zoom,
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
                  {t('viewport.apSnapBadge', { name: snappedAp.name })}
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
                    {t('viewport.rehearsalWaitingBtn', {
                      name:
                        project.actionPoints.find((a) => a.id === waitingApId)
                          ?.name ?? 'AP',
                    })}
                  </span>
                </button>
              )}
          </div>

          {/* Selection Bounding Box + 2D Handles (in normal 2D Z-locked mode, hidden while editing Bezier vertices) */}
          {primarySelected &&
            selectedProjectedCenter &&
            !gizmo3dEnabled &&
            vertexEditObjectId !== primarySelected.id && (
            <div
              style={{
                position: 'absolute',
                left: canvasScreenLeft + selectedProjectedCenter.canvasX * zoom,
                top: canvasScreenTop + selectedProjectedCenter.canvasY * zoom,
                width:
                  primarySelected.transform.width *
                  primarySelected.transform.scaleX *
                  zoom,
                height:
                  primarySelected.transform.height *
                  primarySelected.transform.scaleY *
                  zoom,
                transform: `translate(-50%, -50%) rotate(${primarySelected.transform.rz}deg)`,
                border:
                  primaryEffectiveSpace === 'hud'
                    ? '1.5px solid #22c55e'
                    : '1.5px solid var(--accent)',
                pointerEvents: 'none',
              }}
              data-testid="selection-gizmo"
            >
              {primaryEffectiveSpace === 'hud' && (
                <span
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: -19,
                    padding: '1px 5px',
                    borderRadius: 3,
                    background: '#16a34a',
                    color: '#fff',
                    fontSize: 9,
                    fontWeight: 700,
                  }}
                >
                  {t('viewport.hudFixedBadge')}
                </span>
              )}

              {/* Rotation Handle */}
              <div
                onPointerDown={startRotateSelected}
                title={t('viewport.rotateHandleTitle')}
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
            </div>
          )}

          {/* Direct On-Canvas Bezier Vertex & Handle Editor Overlay */}
          {vertexEditObjectId &&
            primarySelected &&
            primarySelectedBase &&
            primarySelectedBase.type === 'shape' &&
            vertexEditObjectId === primarySelected.id && (
              <VectorVertexOverlay
                shape={primarySelectedBase}
                allObjects={evaluatedScene.objects}
                isHud={primaryEffectiveSpace === 'hud'}
                viewProjMat={primaryViewProj}
                invViewProjMat={activeCameraMatrices.invViewProjMat}
                canvasW={project.settings.width}
                canvasH={project.settings.height}
                stageWidth={stageSize.width}
                stageHeight={stageSize.height}
                toScreen={canvasToScreen}
                clientToCanvas={clientToCanvas}
              />
            )}

          {/* Projected 3D Gizmo Overlay (SPEC.md §4.1: active only when 3D Gizmo Mode is ON) */}
          {gizmo3dEnabled && primarySelected && primarySelectedBase && (
            <Gizmo3DOverlay
              selectedObj={primarySelected}
              isLocked={primarySelectedBase.locked}
              allObjects={evaluatedScene.objects}
              viewProjMat={primaryViewProj}
              canvasW={project.settings.width}
              canvasH={project.settings.height}
              stageWidth={stageSize.width}
              stageHeight={stageSize.height}
              toScreen={canvasToScreen}
              testIdPrefix="gizmo-3d"
            />
          )}

          {/* Top & Left Rulers (Drag onto stage to create Guides) */}
          {project.settings.showRulers && (
            <>
              <div
                onPointerDown={(e) => startCreateGuideFromRuler(e, 'horizontal')}
                title={t('viewport.rulerHTitle')}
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
                {Array.from({
                  length: Math.ceil(project.settings.width / 200) + 1,
                }).map((_, idx) => {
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
                })}
              </div>
              <div
                onPointerDown={(e) => startCreateGuideFromRuler(e, 'vertical')}
                title={t('viewport.rulerVTitle')}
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
                {Array.from({
                  length: Math.ceil(project.settings.height / 200) + 1,
                }).map((_, idx) => {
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
                })}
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

          {/* Right-Click Context Menu */}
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
                <span>{t('viewport.ctx.bgFormat')}</span>
              </button>
              <button
                className="slv-context-item"
                onClick={() => {
                  const id = useProjectStore.getState().addShape({
                    primitive: 'roundedRect',
                    glassEnabled: true,
                    x: Math.round(contextMenu.canvasX),
                    y: Math.round(contextMenu.canvasY),
                    name: t('toolbar.newGlassLayerName'),
                  });
                  useUIStore.getState().selectObjects([id]);
                  setContextMenu(null);
                }}
                data-testid="ctx-add-glass-here"
              >
                <span>{t('viewport.ctx.addGlassHere')}</span>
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
                <span>{t('viewport.ctx.addContainerHere')}</span>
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
                <span>
                  {project.settings.showRulers
                    ? t('viewport.ctx.hideRulers')
                    : t('viewport.ctx.showRulers')}
                </span>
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
                <span>
                  {project.settings.showGrid
                    ? t('viewport.ctx.hideGrid')
                    : t('viewport.ctx.showGrid')}
                </span>
              </button>
              <button
                className="slv-context-item"
                onClick={() => {
                  useProjectStore.getState().clearGuides();
                  setContextMenu(null);
                }}
              >
                <span>{t('viewport.ctx.clearGuides')}</span>
              </button>
              <button
                className="slv-context-item"
                onClick={() => {
                  useUIStore.getState().requestViewportFit();
                  setContextMenu(null);
                }}
              >
                <span>{t('viewport.ctx.fitCanvas')}</span>
              </button>

              {contextMenu.hitObjectId && (
                <>
                  <div className="slv-context-sep" />
                  {project.objects[contextMenu.hitObjectId]?.type === 'shape' && (
                    <button
                      className="slv-context-item"
                      onClick={() => {
                        const targetId = contextMenu.hitObjectId!;
                        useProjectStore
                          .getState()
                          .convertShapeToBezier(targetId);
                        useUIStore.getState().selectObjects([targetId]);
                        useUIStore.getState().setVertexEditObjectId(targetId);
                        setContextMenu(null);
                      }}
                      data-testid="ctx-edit-vertices"
                    >
                      <span>{t('viewport.ctx.editVertices')}</span>
                    </button>
                  )}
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
                    <span>{t('viewport.ctx.applyGlassPreset')}</span>
                  </button>
                  <button
                    className="slv-context-item"
                    onClick={() => {
                      const obj = project.objects[contextMenu.hitObjectId!];
                      if (obj) {
                        useProjectStore
                          .getState()
                          .updateObjectMeta(obj.id, {
                            space: obj.space === 'hud' ? 'world' : 'hud',
                          });
                      }
                      setContextMenu(null);
                    }}
                  >
                    <span>{t('viewport.ctx.toggleSpace')}</span>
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
                    <span>{t('viewport.ctx.toggleClipContent')}</span>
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
                    <span>{t('viewport.ctx.duplicateObject')}</span>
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
                    <span>{t('viewport.ctx.deleteObject')}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Dual View Docked Split Divider + Free 3D View Sub-Pane */}
      {showDockedFreeView && (
        <>
          <div
            className={`slv-splitter-v ${draggingDualSplit ? 'dragging' : ''}`}
            onPointerDown={startResizeDualSplit}
            data-testid="splitter-dual-view"
          />
          <div
            style={{
              flex: '1 1 0',
              minWidth: 180,
              height: '100%',
              display: 'flex',
              overflow: 'hidden',
            }}
          >
            <FreeViewViewport />
          </div>
        </>
      )}
    </main>
  );
};
