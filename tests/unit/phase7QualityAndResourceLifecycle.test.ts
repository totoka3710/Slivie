import { describe, expect, it } from 'vitest';
import {
  createAnimationClip,
  createDefaultProject,
  createShapeObject,
} from '@shared/schema/project';
import {
  evaluateProjectAtState,
  PlaybackEvaluationState,
  releaseWaitingActionPoint,
  stepPlaybackState,
} from '@shared/evaluator/TimelineEvaluator';
import {
  createInitialPresentationPlaybackState,
  stepPresentationPlayback,
} from '@renderer/engine/presentation/PresentationStateMachine';
import { useProjectStore } from '@renderer/store/projectStore';

describe('Phase 7: Time-Base Sync Under Low-Spec Frame Drops & Bounded History Lifecycle', () => {
  it('maintains exact wall-clock time-base synchronization across irregular low-FPS frame steps (1.5-5 FPS) in Continuous and Rehearsal modes', () => {
    const project = createDefaultProject('LowSpec Sync Test');
    project.settings.duration = 12;
    const obj = createShapeObject({
      id: 'obj_sync',
      name: 'Moving Card',
      x: 200,
      y: 540,
      width: 240,
      height: 160,
    });
    project.objects[obj.id] = obj;
    project.clips['ocl_sync'] = {
      id: 'ocl_sync',
      kind: 'object',
      trackId: 'trk_1',
      objectId: obj.id,
      startTime: 0,
      duration: 12,
    };
    project.clips['anm_sync'] = createAnimationClip({
      id: 'anm_sync',
      name: 'Linear X Move',
      trackId: 'trk_1',
      targetObjectIds: [obj.id],
      startTime: 0,
      duration: 6,
      interpolationMode: 'to',
      channels: [
        {
          property: 'transform.x',
          keyframes: [
            {
              id: 'kf0',
              offset: 0,
              value: 200,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
            {
              id: 'kf1',
              offset: 1,
              value: 1400,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
          ],
        },
      ],
    });
    project.actionPoints = [
      {
        id: 'ap_sync_1',
        name: 'AP 1',
        time: 4.0,
        exportHoldSeconds: 1.0,
        exportLoopCycles: 1,
      },
    ];

    // 1. Compare 60fps reference (180 frames * 1/60s = 3.0s) vs severe low-spec stutter (dt = 0.25s..0.65s summing to exact 3.0s)
    const slowDts = [0.42, 0.38, 0.65, 0.25, 0.55, 0.45, 0.30]; // sum = 3.00s (avg ~2.3 FPS)
    const totalWall = slowDts.reduce((a, b) => a + b, 0);
    expect(totalWall).toBeCloseTo(3.0, 6);

    let fastState: PlaybackEvaluationState = {
      currentTime: 0,
      playbackMode: 'continuous',
      status: 'playing',
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: null,
    };
    for (let i = 0; i < 180; i++) {
      fastState = stepPlaybackState(project, fastState, 1 / 60);
    }

    let slowState: PlaybackEvaluationState = {
      currentTime: 0,
      playbackMode: 'continuous',
      status: 'playing',
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: null,
    };
    for (const dt of slowDts) {
      slowState = stepPlaybackState(project, slowState, dt);
    }

    expect(Math.abs(slowState.currentTime - fastState.currentTime)).toBeLessThan(1e-6);
    const fastSnap = evaluateProjectAtState(project, fastState);
    const slowSnap = evaluateProjectAtState(project, slowState);
    expect(
      Math.abs(
        slowSnap.objects[obj.id].transform.x - fastSnap.objects[obj.id].transform.x,
      ),
    ).toBeLessThan(1e-4);
    expect(slowSnap.objects[obj.id].transform.x).toBeCloseTo(800, 3);

    // 2. Rehearsal mode catches AP crossing accurately even when a single slow frame jumps across t=4.0s
    let rehState: PlaybackEvaluationState = {
      currentTime: 3.7,
      playbackMode: 'rehearsal',
      status: 'playing',
      waitingApId: null,
      apWaitElapsed: 0,
      releaseTransition: null,
    };
    rehState = stepPlaybackState(project, rehState, 0.55); // crosses 4.0s with 0.25s leftover
    expect(rehState.status).toBe('waiting_at_ap');
    expect(rehState.waitingApId).toBe('ap_sync_1');
    expect(rehState.currentTime).toBeCloseTo(4.0, 6);
    expect(rehState.apWaitElapsed).toBeCloseTo(0.25, 6);

    // Zero-warp release continues smoothly from exact position
    const preRelease = evaluateProjectAtState(project, rehState).objects[obj.id].transform.x;
    const released = releaseWaitingActionPoint(project, rehState);
    const postRelease = evaluateProjectAtState(project, released).objects[obj.id].transform.x;
    expect(Math.abs(postRelease - preRelease)).toBeLessThan(1e-4);

    // 3. Presentation mode stays time-base accurate under heavy slow frames too
    let pres = createInitialPresentationPlaybackState(project, 0);
    for (const dt of slowDts) {
      pres = stepPresentationPlayback(project, pres, dt);
    }
    expect(pres.currentTime).toBeCloseTo(3.0, 5);
  });

  it('caps Undo/Redo history cleanly under repeated 200-step edit loops without unbounded growth', () => {
    const store = useProjectStore.getState();
    store.newProject('History Cap Stress');
    const shapeId = store.addShape({ name: 'Bounded Card' });

    for (let i = 0; i < 200; i++) {
      useProjectStore.getState().updateObjectTransform(shapeId, { x: 100 + i * 3 });
    }

    const stateAfterEdits = useProjectStore.getState();
    // MAX_HISTORY caps past entries so memory never grows unboundedly
    expect(stateAfterEdits.past.length).toBeLessThanOrEqual(150);
    expect(stateAfterEdits.past.length).toBeGreaterThan(50);

    // Undo 30 steps then Redo 30 steps cleanly restores exact final coordinate
    const finalX = stateAfterEdits.project.objects[shapeId].transform.x;
    for (let i = 0; i < 30; i++) {
      expect(useProjectStore.getState().undo()).toBe(true);
    }
    expect(useProjectStore.getState().project.objects[shapeId].transform.x).toBeLessThan(finalX);
    for (let i = 0; i < 30; i++) {
      expect(useProjectStore.getState().redo()).toBe(true);
    }
    expect(useProjectStore.getState().project.objects[shapeId].transform.x).toBe(finalX);
  });
});
