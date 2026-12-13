import {
  ActionPoint,
  AnimationClip,
  SceneObject,
  SlivieProject,
} from '@shared/schema/project';
import {
  PerApTimingOverride,
  VideoApTimingMode,
} from '@shared/schema/export';
import {
  EvaluatedSceneSnapshot,
  isTrackEffectivelyVisible,
  PlaybackEvaluationState,
  releaseWaitingActionPoint,
} from '@shared/evaluator/TimelineEvaluator';
import {
  computeCameraMatrices,
  computeWorldMat4,
  mat4TransformPoint,
  projectWorldGlPointToCanvas,
  resolveWorldDrawOrder,
  worldGlToCanvas,
} from '@shared/math/math3d';
import { computeWorldZ } from '@shared/math/geometry';

// ============================================================================
// AP Arrival States (Mode A .pptx, PDF, PNG Sequence — SPEC.md §8.2 & §8.3)
// ============================================================================

export interface ApArrivalState {
  index: number;
  apId: string | null;
  name: string;
  time: number;
  holdSeconds: number;
  loopCycles: number;
}

export function resolveApArrivalStates(project: SlivieProject): ApArrivalState[] {
  const duration = Math.max(0.1, project.settings.duration);
  const sortedAps = [...project.actionPoints].sort((a, b) => a.time - b.time);

  if (sortedAps.length > 0) {
    const deduped: ActionPoint[] = [];
    for (const ap of sortedAps) {
      const clamped = Math.max(0, Math.min(duration, ap.time));
      const prev = deduped[deduped.length - 1];
      if (!prev || Math.abs(clamped - prev.time) > 1e-3) {
        deduped.push({ ...ap, time: clamped });
      }
    }
    return deduped.map((ap, index) => ({
      index,
      apId: ap.id,
      name: ap.name || `AP ${index + 1}`,
      time: ap.time,
      holdSeconds: Math.max(0, ap.exportHoldSeconds ?? 1.5),
      loopCycles: Math.max(0, Math.round(ap.exportLoopCycles ?? 1)),
    }));
  }

  // Fallback when project has 0 Action Points: use section markers if any, else t=0
  if (project.sectionMarkers.length > 0) {
    const sortedSections = [...project.sectionMarkers].sort(
      (a, b) => a.time - b.time,
    );
    return sortedSections.map((sec, index) => ({
      index,
      apId: null,
      name: sec.name || `Section ${index + 1}`,
      time: Math.max(0, Math.min(duration, sec.time)),
      holdSeconds: 1.5,
      loopCycles: 1,
    }));
  }

  return [
    {
      index: 0,
      apId: null,
      name: project.meta.name || 'Slide 1',
      time: 0,
      holdSeconds: 1.5,
      loopCycles: 1,
    },
  ];
}

// ============================================================================
// Mode B .pptx Intervals (Each AP Interval -> Full-Slide Auto-Play MP4)
// ============================================================================

export interface ModeBSlideInterval {
  index: number;
  apId: string | null;
  name: string;
  startTime: number;
  endTime: number;
  outputDuration: number;
  /** True when startTime == endTime (e.g. AP at t=0), rendered as short hold of arrival state */
  isStaticArrival: boolean;
}

export function resolveModeBIntervals(
  project: SlivieProject,
): ModeBSlideInterval[] {
  const duration = Math.max(0.25, project.settings.duration);
  const sortedAps = [...project.actionPoints].sort((a, b) => a.time - b.time);

  if (sortedAps.length === 0) {
    return [
      {
        index: 0,
        apId: null,
        name: project.meta.name || 'Slide 1',
        startTime: 0,
        endTime: duration,
        outputDuration: duration,
        isStaticArrival: false,
      },
    ];
  }

  const arrivalStates = resolveApArrivalStates(project);
  const intervals: ModeBSlideInterval[] = [];
  let cursor = 0;

  for (let i = 0; i < arrivalStates.length; i++) {
    const ap = arrivalStates[i];
    const startTime = Math.max(0, Math.min(duration, cursor));
    const endTime = Math.max(startTime, Math.min(duration, ap.time));
    const span = endTime - startTime;

    if (span <= 0.04) {
      const holdDur = Math.max(0.5, Math.min(2.0, ap.holdSeconds || 0.8));
      intervals.push({
        index: i,
        apId: ap.apId,
        name: ap.name,
        startTime: endTime,
        endTime,
        outputDuration: holdDur,
        isStaticArrival: true,
      });
    } else {
      intervals.push({
        index: i,
        apId: ap.apId,
        name: ap.name,
        startTime,
        endTime,
        outputDuration: span,
        isStaticArrival: false,
      });
    }

    cursor = endTime;
  }

  return intervals;
}

// ============================================================================
// Video Export Timeline Scheduler (MP4 / WebM — SPEC.md §8.3)
// Reflects per-AP or uniform exportHoldSeconds & exportLoopCycles (Method ① & ②)
// ============================================================================

export type VideoSegmentKind =
  | 'play'
  | 'ap-hold'
  | 'ap-loop-method1'
  | 'ap-loop-region';

export interface VideoTimelineSegment {
  kind: VideoSegmentKind;
  outStart: number;
  outDuration: number;
  timelineStart: number;
  timelineEnd: number;
  apId: string | null;
  apName: string | null;
  loopStart?: number;
  loopEnd?: number;
  loopCycles?: number;
  /** Optional zero-warp release snapshot entering this play segment after a waiting loop */
  releaseStateAtStart?: PlaybackEvaluationState;
}

export interface VideoExportSchedule {
  segments: VideoTimelineSegment[];
  totalDurationSeconds: number;
  fps: number;
  totalFrames: number;
}

export interface VideoExportScheduleOptions {
  fps: number;
  apTimingMode?: VideoApTimingMode;
  uniformHoldSeconds?: number;
  uniformLoopCycles?: number;
  perApOverrides?: Record<string, PerApTimingOverride>;
}

function findMethod1LoopClipsForAp(
  project: SlivieProject,
  targetAp: ActionPoint,
  sortedAps: ActionPoint[],
): AnimationClip[] {
  const visibleTracks = new Set(
    project.tracks
      .filter((t) => isTrackEffectivelyVisible(t.id, project.tracks))
      .map((t) => t.id),
  );

  const matching: AnimationClip[] = [];
  for (const clip of Object.values(project.clips)) {
    if (clip.kind !== 'animation' || !clip.loopUntilNextAP) continue;
    if (!visibleTracks.has(clip.trackId)) continue;
    // Next AP strictly after clip startTime
    const nextAp = sortedAps.find((a) => a.time > clip.startTime + 1e-4);
    if (nextAp && nextAp.id === targetAp.id) {
      matching.push(clip);
    }
  }
  return matching;
}

export function buildVideoExportSchedule(
  project: SlivieProject,
  options: VideoExportScheduleOptions,
): VideoExportSchedule {
  const fps = Math.max(1, Math.min(120, Math.round(options.fps || project.settings.fps || 30)));
  const duration = Math.max(0.1, project.settings.duration);
  const apTimingMode = options.apTimingMode ?? 'per-ap';
  const sortedAps = [...project.actionPoints]
    .map((ap) => ({
      ...ap,
      time: Math.max(0, Math.min(duration, ap.time)),
    }))
    .sort((a, b) => a.time - b.time);

  const segments: VideoTimelineSegment[] = [];
  let tlCursor = 0;
  let outCursor = 0;
  let pendingReleaseState: PlaybackEvaluationState | undefined;

  for (const ap of sortedAps) {
    if (ap.time > tlCursor + 1e-4) {
      const span = ap.time - tlCursor;
      segments.push({
        kind: 'play',
        outStart: outCursor,
        outDuration: span,
        timelineStart: tlCursor,
        timelineEnd: ap.time,
        apId: null,
        apName: null,
        releaseStateAtStart: pendingReleaseState,
      });
      outCursor += span;
      tlCursor = ap.time;
      pendingReleaseState = undefined;
    }

    const override = options.perApOverrides?.[ap.id];
    const holdSeconds =
      apTimingMode === 'uniform-override'
        ? Math.max(0, options.uniformHoldSeconds ?? ap.exportHoldSeconds ?? 1.5)
        : Math.max(0, override?.holdSeconds ?? ap.exportHoldSeconds ?? 1.5);
    const loopCycles =
      apTimingMode === 'uniform-override'
        ? Math.max(
            0,
            Math.round(options.uniformLoopCycles ?? ap.exportLoopCycles ?? 1),
          )
        : Math.max(
            0,
            Math.round(override?.loopCycles ?? ap.exportLoopCycles ?? 1),
          );

    const lr = ap.loopRegion;
    const hasMethod2 =
      Boolean(lr?.enabled) &&
      lr !== undefined &&
      lr.endTime > lr.startTime + 1e-3;

    if (hasMethod2 && lr) {
      const cycleSpan = lr.endTime - lr.startTime;
      const waitDur = loopCycles > 0 ? loopCycles * cycleSpan : holdSeconds;
      if (waitDur > 1e-4) {
        segments.push({
          kind: 'ap-loop-region',
          outStart: outCursor,
          outDuration: waitDur,
          timelineStart: lr.startTime,
          timelineEnd: lr.endTime,
          apId: ap.id,
          apName: ap.name,
          loopStart: lr.startTime,
          loopEnd: lr.endTime,
          loopCycles,
        });
        outCursor += waitDur;

        // Compute zero-warp release transition snapshot at end of loop wait
        const waitEndState: PlaybackEvaluationState = {
          currentTime: lr.endTime,
          playbackMode: 'rehearsal',
          status: 'waiting_at_ap',
          waitingApId: ap.id,
          apWaitElapsed: waitDur,
          releaseTransition: null,
        };
        pendingReleaseState = releaseWaitingActionPoint(project, waitEndState);
      }
      tlCursor = Math.max(tlCursor, ap.time, lr.endTime);
    } else {
      const method1Clips = findMethod1LoopClipsForAp(project, ap, sortedAps);
      if (method1Clips.length > 0) {
        const cycleSpan = Math.max(
          0.25,
          ...method1Clips.map((c) => Math.max(0.25, c.duration)),
        );
        const waitDur = loopCycles > 0 ? loopCycles * cycleSpan : holdSeconds;
        if (waitDur > 1e-4) {
          segments.push({
            kind: 'ap-loop-method1',
            outStart: outCursor,
            outDuration: waitDur,
            timelineStart: ap.time,
            timelineEnd: ap.time,
            apId: ap.id,
            apName: ap.name,
            loopCycles,
          });
          outCursor += waitDur;

          const waitEndState: PlaybackEvaluationState = {
            currentTime: ap.time,
            playbackMode: 'rehearsal',
            status: 'waiting_at_ap',
            waitingApId: ap.id,
            apWaitElapsed: waitDur,
            releaseTransition: null,
          };
          pendingReleaseState = releaseWaitingActionPoint(project, waitEndState);
        }
        tlCursor = Math.max(tlCursor, ap.time);
      } else {
        if (holdSeconds > 1e-4) {
          segments.push({
            kind: 'ap-hold',
            outStart: outCursor,
            outDuration: holdSeconds,
            timelineStart: ap.time,
            timelineEnd: ap.time,
            apId: ap.id,
            apName: ap.name,
          });
          outCursor += holdSeconds;
        }
        tlCursor = Math.max(tlCursor, ap.time);
      }
    }
  }

  if (tlCursor < duration - 1e-4) {
    const tailSpan = duration - tlCursor;
    segments.push({
      kind: 'play',
      outStart: outCursor,
      outDuration: tailSpan,
      timelineStart: tlCursor,
      timelineEnd: duration,
      apId: null,
      apName: null,
      releaseStateAtStart: pendingReleaseState,
    });
    outCursor += tailSpan;
  }

  if (segments.length === 0 || outCursor <= 1e-4) {
    segments.push({
      kind: 'ap-hold',
      outStart: 0,
      outDuration: 1.0,
      timelineStart: 0,
      timelineEnd: 0,
      apId: null,
      apName: 'Frame 1',
    });
    outCursor = 1.0;
  }

  const totalFrames = Math.max(1, Math.round(outCursor * fps));
  return {
    segments,
    totalDurationSeconds: outCursor,
    fps,
    totalFrames,
  };
}

export interface SampledVideoFramePoint {
  segment: VideoTimelineSegment;
  evalState: PlaybackEvaluationState;
  /** True when frame is identical across all samples in this static AP hold */
  isStaticHold: boolean;
}

export function sampleVideoExportAtOutputTime(
  project: SlivieProject,
  schedule: VideoExportSchedule,
  outTime: number,
): SampledVideoFramePoint {
  const clampedOut = Math.max(
    0,
    Math.min(schedule.totalDurationSeconds, outTime),
  );

  let seg = schedule.segments[schedule.segments.length - 1];
  for (const candidate of schedule.segments) {
    if (
      clampedOut >= candidate.outStart - 1e-6 &&
      clampedOut <= candidate.outStart + candidate.outDuration + 1e-6
    ) {
      seg = candidate;
      if (clampedOut < candidate.outStart + candidate.outDuration - 1e-6) {
        break;
      }
    }
  }

  const localOut = Math.max(
    0,
    Math.min(seg.outDuration, clampedOut - seg.outStart),
  );

  if (seg.kind === 'play') {
    const tlTime = Math.min(seg.timelineEnd, seg.timelineStart + localOut);
    const relTrans = seg.releaseStateAtStart?.releaseTransition ?? null;
    return {
      segment: seg,
      evalState: {
        currentTime: tlTime,
        playbackMode: 'rehearsal',
        status: 'playing',
        waitingApId: null,
        apWaitElapsed: 0,
        releaseTransition: relTrans,
      },
      isStaticHold: false,
    };
  }

  if (seg.kind === 'ap-loop-region') {
    const loopStart = seg.loopStart ?? seg.timelineStart;
    const loopEnd = seg.loopEnd ?? seg.timelineEnd;
    const span = Math.max(1e-3, loopEnd - loopStart);
    const wrapped =
      localOut >= seg.outDuration - 1e-5
        ? loopEnd
        : loopStart + (localOut % span);
    return {
      segment: seg,
      evalState: {
        currentTime: wrapped,
        playbackMode: 'rehearsal',
        status: 'waiting_at_ap',
        waitingApId: seg.apId,
        apWaitElapsed: localOut,
        releaseTransition: null,
      },
      isStaticHold: false,
    };
  }

  if (seg.kind === 'ap-loop-method1') {
    return {
      segment: seg,
      evalState: {
        currentTime: seg.timelineStart,
        playbackMode: 'rehearsal',
        status: 'waiting_at_ap',
        waitingApId: seg.apId,
        apWaitElapsed: localOut,
        releaseTransition: null,
      },
      isStaticHold: false,
    };
  }

  // Static AP Hold: check whether any enabled script or video exists so we know if buffer reuse is safe
  const hasDynamicAtHold = Object.values(project.objects).some(
    (o) =>
      o.type === 'video' ||
      (o.scriptEffects.length > 0 && o.scriptEffects.some((e) => e.enabled)),
  );

  return {
    segment: seg,
    evalState: {
      currentTime: seg.timelineStart,
      playbackMode: 'rehearsal',
      status: 'waiting_at_ap',
      waitingApId: seg.apId,
      apWaitElapsed: localOut,
      releaseTransition: null,
    },
    isStaticHold: !hasDynamicAtHold,
  };
}

// ============================================================================
// Mode A Camera Inverse Projection & Ordered Draw List (SPEC.md §8.2)
// ============================================================================

export interface ProjectedSlideObject2D {
  obj: SceneObject;
  space: 'world' | 'hud';
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotationDeg: number;
  scaleFactor: number;
  inFront: boolean;
  zOrderIndex: number;
}

/**
 * Projects all active objects at an evaluated AP arrival snapshot into ordered 2D slide
 * coordinates by applying the exact inverse camera view-projection for World-space objects
 * while keeping HUD-space objects fixed to screen coordinates.
 */
export function resolveOrderedProjectedSlideObjects(
  project: SlivieProject,
  evaluatedScene: EvaluatedSceneSnapshot,
): ProjectedSlideObject2D[] {
  const canvasW = project.settings.width;
  const canvasH = project.settings.height;
  const resolvedObjects = evaluatedScene.objects;
  const activeObjectIds = evaluatedScene.activeObjectIds;
  const cam = evaluatedScene.cameraEvaluation.resolvedCamera;
  const camMatrices = computeCameraMatrices(cam, canvasW, canvasH);

  // Build track rank & insertion maps identically to WebGL2Compositor
  const trackOrderMap = new Map<string, number>();
  const visibleTrackIds = new Set<string>();
  project.tracks.forEach((trk, idx) => {
    trackOrderMap.set(trk.id, idx);
    if (isTrackEffectivelyVisible(trk.id, project.tracks)) {
      visibleTrackIds.add(trk.id);
    }
  });

  const trackRankByObjId = new Map<string, number>();
  for (const clip of Object.values(project.clips)) {
    if (clip.kind !== 'object') continue;
    if (!visibleTrackIds.has(clip.trackId)) continue;
    const inRange =
      evaluatedScene.timelineTime >= clip.startTime - 1e-4 &&
      evaluatedScene.timelineTime <= clip.startTime + clip.duration + 1e-4;
    if (!inRange && trackRankByObjId.has(clip.objectId)) continue;
    const rank = trackOrderMap.get(clip.trackId) ?? 999;
    const prev = trackRankByObjId.get(clip.objectId);
    if (prev === undefined || rank < prev) {
      trackRankByObjId.set(clip.objectId, rank);
    }
  }

  const insertionOrderByObjId = new Map<string, number>();
  const computeDepth = (oid: string): number => {
    let depth = 0;
    let curr = resolvedObjects[oid]?.parentId ?? null;
    const seen = new Set<string>([oid]);
    while (curr && resolvedObjects[curr] && !seen.has(curr)) {
      seen.add(curr);
      depth++;
      curr = resolvedObjects[curr].parentId;
    }
    return depth;
  };
  Object.keys(resolvedObjects).forEach((oid, idx) => {
    insertionOrderByObjId.set(oid, idx + computeDepth(oid) * 1000);
  });

  const worldCandidates: SceneObject[] = [];
  const hudCandidates: SceneObject[] = [];
  for (const obj of Object.values(resolvedObjects)) {
    if (!activeObjectIds.has(obj.id)) continue;
    if (evaluatedScene.effectiveSpaceByObjId[obj.id] === 'hud') {
      hudCandidates.push(obj);
    } else {
      worldCandidates.push(obj);
    }
  }

  const orderedWorld = resolveWorldDrawOrder({
    candidates: worldCandidates,
    allObjects: resolvedObjects,
    camera: cam,
    canvasWidth: canvasW,
    canvasHeight: canvasH,
    trackRankByObjId,
    insertionOrderByObjId,
  });

  hudCandidates.sort((a, b) => {
    const za = computeWorldZ(a.id, resolvedObjects);
    const zb = computeWorldZ(b.id, resolvedObjects);
    if (Math.abs(za - zb) > 1e-4) return za - zb;
    const ra = trackRankByObjId.get(a.id) ?? 999;
    const rb = trackRankByObjId.get(b.id) ?? 999;
    return rb - ra;
  });

  const results: ProjectedSlideObject2D[] = [];
  let zIdx = 0;

  // 1. World-space objects projected through active 3D camera (inverse camera transform!)
  for (const item of orderedWorld) {
    if (item.culled) continue;
    const obj = item.obj;
    const hw = Math.max(1, obj.transform.width) * 0.5;
    const hh = Math.max(1, obj.transform.height) * 0.5;

    const pCenterGl = mat4TransformPoint(item.worldMat, { x: 0, y: 0, z: 0 });
    const pRightGl = mat4TransformPoint(item.worldMat, { x: hw, y: 0, z: 0 });
    const pLeftGl = mat4TransformPoint(item.worldMat, { x: -hw, y: 0, z: 0 });
    // Local +Y in GL space is canvas top (-Y); local -Y in GL space is canvas bottom (+Y)
    const pTopGl = mat4TransformPoint(item.worldMat, { x: 0, y: hh, z: 0 });
    const pBottomGl = mat4TransformPoint(item.worldMat, { x: 0, y: -hh, z: 0 });

    const c2d = projectWorldGlPointToCanvas(
      pCenterGl,
      camMatrices.viewProjMat,
      canvasW,
      canvasH,
    );
    if (!c2d.inFront) continue;

    const r2d = projectWorldGlPointToCanvas(
      pRightGl,
      camMatrices.viewProjMat,
      canvasW,
      canvasH,
    );
    const l2d = projectWorldGlPointToCanvas(
      pLeftGl,
      camMatrices.viewProjMat,
      canvasW,
      canvasH,
    );
    const t2d = projectWorldGlPointToCanvas(
      pTopGl,
      camMatrices.viewProjMat,
      canvasW,
      canvasH,
    );
    const b2d = projectWorldGlPointToCanvas(
      pBottomGl,
      camMatrices.viewProjMat,
      canvasW,
      canvasH,
    );

    const ux = r2d.x - l2d.x;
    const uy = r2d.y - l2d.y;
    const vx = b2d.x - t2d.x;
    const vy = b2d.y - t2d.y;

    const projW = Math.max(2, Math.hypot(ux, uy));
    const projH = Math.max(2, Math.hypot(vx, vy));
    const rotDeg = (Math.atan2(uy, ux) * 180) / Math.PI;
    const scaleX = projW / Math.max(1, obj.transform.width);
    const scaleY = projH / Math.max(1, obj.transform.height);
    const scaleFactor = Math.max(0.05, (scaleX + scaleY) * 0.5);

    results.push({
      obj,
      space: 'world',
      centerX: c2d.x,
      centerY: c2d.y,
      width: projW,
      height: projH,
      rotationDeg: rotDeg,
      scaleFactor,
      inFront: true,
      zOrderIndex: zIdx++,
    });
  }

  // 2. HUD-space objects (screen-space fixed, unaffected by camera movement/zoom)
  for (const obj of hudCandidates) {
    const worldMat = computeWorldMat4(obj.id, resolvedObjects);
    const hw = Math.max(1, obj.transform.width) * 0.5;
    const hh = Math.max(1, obj.transform.height) * 0.5;

    const c2d = worldGlToCanvas(
      mat4TransformPoint(worldMat, { x: 0, y: 0, z: 0 }),
    );
    const r2d = worldGlToCanvas(
      mat4TransformPoint(worldMat, { x: hw, y: 0, z: 0 }),
    );
    const l2d = worldGlToCanvas(
      mat4TransformPoint(worldMat, { x: -hw, y: 0, z: 0 }),
    );
    const t2d = worldGlToCanvas(
      mat4TransformPoint(worldMat, { x: 0, y: hh, z: 0 }),
    );
    const b2d = worldGlToCanvas(
      mat4TransformPoint(worldMat, { x: 0, y: -hh, z: 0 }),
    );

    const ux = r2d.x - l2d.x;
    const uy = r2d.y - l2d.y;
    const vx = b2d.x - t2d.x;
    const vy = b2d.y - t2d.y;

    const projW = Math.max(2, Math.hypot(ux, uy));
    const projH = Math.max(2, Math.hypot(vx, vy));
    const rotDeg = (Math.atan2(uy, ux) * 180) / Math.PI;
    const scaleFactor = Math.max(
      0.05,
      (projW / Math.max(1, obj.transform.width) +
        projH / Math.max(1, obj.transform.height)) *
        0.5,
    );

    results.push({
      obj,
      space: 'hud',
      centerX: c2d.x,
      centerY: c2d.y,
      width: projW,
      height: projH,
      rotationDeg: rotDeg,
      scaleFactor,
      inFront: true,
      zOrderIndex: zIdx++,
    });
  }

  return results;
}
