import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAnimationClip,
  createAudioClip,
  createContainerObject,
  createDefaultProject,
  createShapeObject,
  createTrack,
} from '@shared/schema/project';
import {
  createEasingFromPreset,
  evaluateBounceCurve,
  evaluateEasing,
  evaluatePeriodicWaveform,
  evaluateSpringCurve,
} from '@shared/math/easing';
import { computeWorldMat2D } from '@shared/math/geometry';
import {
  createInitialPlaybackEvaluationState,
  evaluateProjectAtState,
  evaluateProjectAtTime,
  getVisibleTrackRows,
  isTrackEffectivelyLocked,
  isTrackEffectivelyVisible,
  PlaybackEvaluationState,
  releaseWaitingActionPoint,
  stepPlaybackState,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import {
  collectTimelineSnapCandidates,
  computeTimelineSnap,
  findSnappedActionPoint,
} from '@renderer/engine/evaluator/TimelineSnap';
import {
  computeAudioClipEnvelopeMultiplier,
  computeEffectiveAudioClipGain,
  decodeWavPcmSamples,
  extractWaveformPeaksFromChannels,
  isTrackAudible,
  sliceWaveformPeaksForClip,
} from '@renderer/engine/audio/AudioWaveform';
import { useProjectStore } from '@renderer/store/projectStore';
import { importMediaFiles, inspectAudioDuration } from '@main/projectIO';

function buildTestStereoWav(params: {
  sampleRate?: number;
  durationSec: number;
  freqHz?: number;
}): Buffer {
  const sampleRate = params.sampleRate ?? 44100;
  const numChannels = 2;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const frameCount = Math.floor(sampleRate * params.durationSec);
  const dataBytes = frameCount * numChannels * bytesPerSample;
  const freq = params.freqHz ?? 440;

  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * bytesPerSample, 28);
  buf.writeUInt16LE(numChannels * bytesPerSample, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  let ptr = 44;
  for (let i = 0; i < frameCount; i++) {
    const t = i / sampleRate;
    const env = i < frameCount * 0.5 ? 0.85 : 0.35;
    const sampleL = Math.sin(2 * Math.PI * freq * t) * env;
    const sampleR = Math.cos(2 * Math.PI * freq * t) * env;
    buf.writeInt16LE(Math.round(sampleL * 32767), ptr);
    buf.writeInt16LE(Math.round(sampleR * 32767), ptr + 2);
    ptr += 4;
  }
  return buf;
}

describe('Phase 2: Hybrid To/By Interpolation, Stagger, AP Waiting Loops (Method ① & ② Zero-Warp), Snapping & Audio Engine', () => {
  beforeEach(() => {
    useProjectStore.getState().newProject('Phase 2 Unit Test');
  });

  it('evaluates Bezier, Spring, Bounce easings and periodic waveforms accurately', () => {
    expect(evaluateEasing(createEasingFromPreset('linear'), 0.37)).toBeCloseTo(
      0.37,
      5,
    );
    expect(evaluateEasing(createEasingFromPreset('easeInOut'), 0)).toBe(0);
    expect(evaluateEasing(createEasingFromPreset('easeInOut'), 0.5)).toBeCloseTo(
      0.5,
      2,
    );
    expect(evaluateEasing(createEasingFromPreset('easeInOut'), 1)).toBe(1);

    // Spring overshoots > 1.0 mid-trajectory and lands on 1.0
    expect(evaluateSpringCurve(0)).toBe(0);
    expect(evaluateSpringCurve(0.32)).toBeGreaterThan(1.02);
    expect(evaluateSpringCurve(1)).toBe(1);

    // Bounce hits ground and rebounds before landing on 1.0
    expect(evaluateBounceCurve(0)).toBe(0);
    expect(evaluateBounceCurve(1 / 2.75)).toBeCloseTo(1.0, 3);
    expect(evaluateBounceCurve(0.5)).toBeLessThan(0.95);
    expect(evaluateBounceCurve(1)).toBe(1);

    // Periodic waveforms in [-1, 1]
    expect(evaluatePeriodicWaveform('sine', 2, 0.125)).toBeCloseTo(1, 5);
    expect(evaluatePeriodicWaveform('sine', 2, 0.375)).toBeCloseTo(-1, 5);
    expect(evaluatePeriodicWaveform('cosine', 1, 0)).toBeCloseTo(1, 5);
    expect(evaluatePeriodicWaveform('triangle', 1, 0)).toBeCloseTo(0, 5);
    expect(evaluatePeriodicWaveform('triangle', 1, 0.25)).toBeCloseTo(1, 5);
    expect(evaluatePeriodicWaveform('triangle', 1, 0.75)).toBeCloseTo(-1, 5);
  });

  it('composes Hybrid Absolute (To) + Relative (By add / multiply / wave) animations and preserves parent-child world coordinates', () => {
    const project = createDefaultProject('Hybrid Superposition');
    const parent = createContainerObject({
      id: 'cnt_p',
      x: 500,
      y: 400,
      width: 600,
      height: 400,
    });
    const card = createShapeObject({
      id: 'obj_card',
      parentId: parent.id,
      x: 100,
      y: 0,
      glassEnabled: true,
    });
    card.material.fill = { type: 'solid', color: '#ff0000', opacity: 1 };
    project.objects[parent.id] = parent;
    project.objects[card.id] = card;

    const linear = createEasingFromPreset('linear');

    // 1. `To` clip moving child local X from current (100) -> 300 over [0, 2s] and color #ff0000 -> #0000ff
    const toClip = createAnimationClip({
      id: 'anm_to',
      trackId: 'trk_1',
      targetObjectIds: [card.id],
      startTime: 0,
      duration: 2.0,
      interpolationMode: 'to',
      channels: [
        {
          property: 'transform.x',
          keyframes: [
            { id: 'k1', offset: 0, value: 100, fromCurrent: true, easing: linear },
            { id: 'k2', offset: 1, value: 300, easing: linear },
          ],
        },
        {
          property: 'material.fill.color',
          keyframes: [
            {
              id: 'kc1',
              offset: 0,
              value: '#ff0000',
              fromCurrent: true,
              easing: linear,
            },
            { id: 'kc2', offset: 1, value: '#0000ff', easing: linear },
          ],
        },
      ],
    });

    // 2. Concurrent `By` additive clip adding +50px to local X over [0, 2s]
    const byAddClip = createAnimationClip({
      id: 'anm_by_add',
      trackId: 'trk_2',
      targetObjectIds: [card.id],
      startTime: 0,
      duration: 2.0,
      interpolationMode: 'by',
      byOperation: 'add',
      channels: [
        {
          property: 'transform.x',
          keyframes: [
            { id: 'kb1', offset: 0, value: 0, easing: linear },
            { id: 'kb2', offset: 1, value: 50, easing: linear },
          ],
        },
      ],
    });

    // 3. Concurrent `By` sine wave clip oscillating local Y by ±20px at 1 Hz over [0, 2s]
    const byWaveClip = createAnimationClip({
      id: 'anm_by_wave',
      trackId: 'trk_3',
      targetObjectIds: [card.id],
      startTime: 0,
      duration: 2.0,
      interpolationMode: 'by',
      byOperation: 'add',
      byWave: { enabled: true, waveform: 'sine', frequencyHz: 1.0 },
      channels: [
        {
          property: 'transform.y',
          keyframes: [
            { id: 'kw1', offset: 0, value: 20, easing: linear },
            { id: 'kw2', offset: 1, value: 20, easing: linear },
          ],
        },
      ],
    });

    // 4. Subsequent `To` clip at [2.0, 3.0] with `fromCurrent: true` -> must start from 300 + 50 = 350!
    const secondToClip = createAnimationClip({
      id: 'anm_to_2',
      trackId: 'trk_1',
      targetObjectIds: [card.id],
      startTime: 2.0,
      duration: 1.0,
      interpolationMode: 'to',
      channels: [
        {
          property: 'transform.x',
          keyframes: [
            { id: 'k3', offset: 0, value: 0, fromCurrent: true, easing: linear },
            { id: 'k4', offset: 1, value: 450, easing: linear },
          ],
        },
      ],
    });

    project.clips[toClip.id] = toClip;
    project.clips[byAddClip.id] = byAddClip;
    project.clips[byWaveClip.id] = byWaveClip;
    project.clips[secondToClip.id] = secondToClip;

    // At t = 0.25s: To(x) = 125, By_add(x) = 6.25 => local X = 131.25; By_wave(y) = +20 * sin(π/2) = +20
    const snap025 = evaluateProjectAtTime(project, 0.25);
    expect(snap025.objects[card.id].transform.x).toBeCloseTo(131.25, 4);
    expect(snap025.objects[card.id].transform.y).toBeCloseTo(20, 4);
    // Parent at (500, 400) => world coordinates = (631.25, 420)
    const world025 = computeWorldMat2D(card.id, snap025.objects);
    expect(world025.tx).toBeCloseTo(631.25, 4);
    expect(world025.ty).toBeCloseTo(420, 4);

    // At t = 1.0s: To(x) = 200, By_add(x) = 25 => 225; color midpoint #800080
    const snap100 = evaluateProjectAtTime(project, 1.0);
    expect(snap100.objects[card.id].transform.x).toBeCloseTo(225, 4);
    const fill100 = snap100.objects[card.id].material.fill;
    expect(fill100.type === 'solid' ? fill100.color : '').toBe('#800080');

    // At t = 2.5s (halfway through secondToClip): starts smoothly from absorbed 350 -> 450 => 400!
    const snap250 = evaluateProjectAtTime(project, 2.5);
    expect(snap250.objects[card.id].transform.x).toBeCloseTo(400, 4);
  });

  it('evaluates Many-to-Many target binding with exact Stagger delay intervals', () => {
    const project = createDefaultProject('Many-to-Many Stagger');
    const ids = ['item_0', 'item_1', 'item_2', 'item_3'];
    for (const id of ids) {
      project.objects[id] = createShapeObject({ id, x: 100, y: 200 });
    }

    const linear = createEasingFromPreset('linear');
    const staggeredClip = createAnimationClip({
      id: 'anm_stagger',
      trackId: 'trk_1',
      targetObjectIds: ids,
      startTime: 1.0,
      duration: 1.0,
      staggerSeconds: 0.25,
      interpolationMode: 'to',
      channels: [
        {
          property: 'transform.x',
          keyframes: [
            { id: 's0', offset: 0, value: 100, fromCurrent: true, easing: linear },
            { id: 's1', offset: 1, value: 500, easing: linear },
          ],
        },
      ],
    });
    project.clips[staggeredClip.id] = staggeredClip;

    // Query at t = 1.50s:
    // item_0 (start 1.00): u = 0.50 -> 300
    // item_1 (start 1.25): u = 0.25 -> 200
    // item_2 (start 1.50): u = 0.00 -> 100
    // item_3 (start 1.75): not yet started -> 100
    const snap = evaluateProjectAtTime(project, 1.5);
    expect(snap.objects.item_0.transform.x).toBeCloseTo(300, 4);
    expect(snap.objects.item_1.transform.x).toBeCloseTo(200, 4);
    expect(snap.objects.item_2.transform.x).toBeCloseTo(100, 4);
    expect(snap.objects.item_3.transform.x).toBeCloseTo(100, 4);

    // Query at t = 2.75s: all 4 staggered targets have reached 500
    const snapEnd = evaluateProjectAtTime(project, 2.75);
    for (const id of ids) {
      expect(snapEnd.objects[id].transform.x).toBeCloseTo(500, 4);
    }
  });

  it('proves Zero-Warp C0 continuity across 20 arbitrary release phases for Method ① (individual clip loopUntilNextAP)', () => {
    const project = createDefaultProject('Method 1 Zero-Warp Proof');
    const hero = createShapeObject({
      id: 'obj_hero',
      x: 600,
      y: 540,
      glassEnabled: true,
    });
    project.objects[hero.id] = hero;

    // Action Point at t = 1.5s
    project.actionPoints = [
      {
        id: 'ap_1',
        name: 'AP 1',
        time: 1.5,
        exportHoldSeconds: 1.5,
        exportLoopCycles: 1,
      },
    ];

    const linear = createEasingFromPreset('linear');

    // Method ① floating wave on Y (no outgoing To clip on Y -> tests residual convergence envelope!)
    // Also give it duration 2.0s so startTime + duration (2.0) > ap.time (1.5) to test mid-duration release!
    const floatWaveY = createAnimationClip({
      id: 'anm_m1_wave_y',
      trackId: 'trk_1',
      targetObjectIds: [hero.id],
      startTime: 0,
      duration: 2.0,
      interpolationMode: 'by',
      byOperation: 'add',
      loopUntilNextAP: true,
      byWave: { enabled: true, waveform: 'sine', frequencyHz: 1.35 },
      channels: [
        {
          property: 'transform.y',
          keyframes: [
            { id: 'wy0', offset: 0, value: 48, easing: linear },
            { id: 'wy1', offset: 1, value: 48, easing: linear },
          ],
        },
      ],
    });

    // Method ① repeating pulse on X (WITH an outgoing `fromCurrent` To clip starting at AP 1 -> X = 1400)
    const pulseX = createAnimationClip({
      id: 'anm_m1_x',
      trackId: 'trk_1',
      targetObjectIds: [hero.id],
      startTime: 0,
      duration: 0.8,
      interpolationMode: 'to',
      loopUntilNextAP: true,
      channels: [
        {
          property: 'transform.x',
          keyframes: [
            { id: 'px0', offset: 0, value: 600, easing: linear },
            { id: 'px1', offset: 0.5, value: 760, easing: linear },
            { id: 'px2', offset: 1, value: 600, easing: linear },
          ],
        },
      ],
    });

    // Outgoing `To` clip starting at AP 1 (t = 1.5s) moving X from dynamic `current` -> 1400
    const exitToX = createAnimationClip({
      id: 'anm_exit_x',
      trackId: 'trk_2',
      targetObjectIds: [hero.id],
      startTime: 1.5,
      duration: 1.0,
      interpolationMode: 'to',
      channels: [
        {
          property: 'transform.x',
          keyframes: [
            { id: 'ex0', offset: 0, value: 600, fromCurrent: true, easing: linear },
            { id: 'ex1', offset: 1, value: 1400, easing: linear },
          ],
        },
      ],
    });

    project.clips[floatWaveY.id] = floatWaveY;
    project.clips[pulseX.id] = pulseX;
    project.clips[exitToX.id] = exitToX;

    // 1. Continuous mode must ignore AP stop completely
    let contState: PlaybackEvaluationState = {
      ...createInitialPlaybackEvaluationState(0, 'continuous'),
      status: 'playing',
    };
    contState = stepPlaybackState(project, contState, 2.0);
    expect(contState.status).toBe('playing');
    expect(contState.currentTime).toBeCloseTo(2.0, 5);
    expect(contState.waitingApId).toBeNull();

    // 2. Rehearsal mode stops and enters `waiting_at_ap` at AP 1 (1.5s)
    let baseWaitState: PlaybackEvaluationState = {
      ...createInitialPlaybackEvaluationState(1.4, 'rehearsal'),
      status: 'playing',
    };
    baseWaitState = stepPlaybackState(project, baseWaitState, 0.1);
    expect(baseWaitState.status).toBe('waiting_at_ap');
    expect(baseWaitState.waitingApId).toBe('ap_1');

    // 3. Test 20 distinct arbitrary click wait phases tau!
    for (let k = 0; k < 20; k++) {
      const waitTau = 0.03 + k * 0.093;
      const waitingAtPhase = stepPlaybackState(project, baseWaitState, waitTau);
      expect(waitingAtPhase.status).toBe('waiting_at_ap');

      const beforeObj = evaluateProjectAtState(project, waitingAtPhase).objects[
        hero.id
      ];
      const releasedState = releaseWaitingActionPoint(
        project,
        waitingAtPhase,
        0.45,
      );
      expect(releasedState.status).toBe('playing');

      const exactReleaseObj = evaluateProjectAtState(project, releasedState)
        .objects[hero.id];

      // Zero-warp proof at t = t_release + 0: delta must be < 1e-6 px!
      expect(
        Math.abs(exactReleaseObj.transform.x - beforeObj.transform.x),
      ).toBeLessThan(1e-6);
      expect(
        Math.abs(exactReleaseObj.transform.y - beforeObj.transform.y),
      ).toBeLessThan(1e-6);

      // Step forward frame-by-frame at 60fps for 1.1s and verify bounded per-frame continuity & final arrival
      let sim = releasedState;
      let prevX = exactReleaseObj.transform.x;
      let prevY = exactReleaseObj.transform.y;
      for (let f = 0; f < 66; f++) {
        sim = stepPlaybackState(project, sim, 1 / 60);
        const curObj = evaluateProjectAtState(project, sim).objects[hero.id];
        expect(Math.abs(curObj.transform.x - prevX)).toBeLessThan(40);
        expect(Math.abs(curObj.transform.y - prevY)).toBeLessThan(15);
        prevX = curObj.transform.x;
        prevY = curObj.transform.y;
      }
      // After 1.1s (t = 2.6s), X must have converged to 1400 and Y back to 540!
      expect(prevX).toBeCloseTo(1400, 3);
      expect(prevY).toBeCloseTo(540, 3);
    }
  });

  it('proves Method ② timeline loop region wrapping and both `immediateDynamic` Zero-Warp & `completeCycle` releases', () => {
    const project = createDefaultProject('Method 2 Loop Region');
    const orb = createShapeObject({
      id: 'obj_orb',
      x: 400,
      y: 540,
      glassEnabled: true,
    });
    project.objects[orb.id] = orb;

    const linear = createEasingFromPreset('linear');

    // Animation inside loop region [1.0, 3.0]: moves X from 400 -> 1000 and Backdrop Blur 10 -> 50
    const loopClip = createAnimationClip({
      id: 'anm_loop_region',
      trackId: 'trk_1',
      targetObjectIds: [orb.id],
      startTime: 1.0,
      duration: 2.0,
      interpolationMode: 'to',
      channels: [
        {
          property: 'transform.x',
          keyframes: [
            { id: 'lx0', offset: 0, value: 400, easing: linear },
            { id: 'lx1', offset: 1, value: 1000, easing: linear },
          ],
        },
        {
          property: 'material.glass.backdropBlur',
          keyframes: [
            { id: 'lb0', offset: 0, value: 10, easing: linear },
            { id: 'lb1', offset: 1, value: 50, easing: linear },
          ],
        },
      ],
    });

    // Post-AP animation [3.0, 4.0]: moves X from dynamic `current` -> 1600
    const postClip = createAnimationClip({
      id: 'anm_post',
      trackId: 'trk_1',
      targetObjectIds: [orb.id],
      startTime: 3.0,
      duration: 1.0,
      interpolationMode: 'to',
      channels: [
        {
          property: 'transform.x',
          keyframes: [
            { id: 'px0', offset: 0, value: 1000, fromCurrent: true, easing: linear },
            { id: 'px1', offset: 1, value: 1600, easing: linear },
          ],
        },
      ],
    });

    project.clips[loopClip.id] = loopClip;
    project.clips[postClip.id] = postClip;

    project.actionPoints = [
      {
        id: 'ap_loop',
        name: 'Loop AP',
        time: 3.0,
        loopRegion: {
          enabled: true,
          startTime: 1.0,
          endTime: 3.0,
          releaseMode: 'immediateDynamic',
        },
        exportHoldSeconds: 1.5,
        exportLoopCycles: 1,
      },
    ];

    // Advance from 2.9s by 0.2s -> crosses AP at 3.0s and wraps into [1.0, 3.0] at 1.1s!
    let state: PlaybackEvaluationState = {
      ...createInitialPlaybackEvaluationState(2.9, 'rehearsal'),
      status: 'playing',
    };
    state = stepPlaybackState(project, state, 0.2);
    expect(state.status).toBe('waiting_at_ap');
    expect(state.currentTime).toBeCloseTo(1.1, 4);

    // Advance further inside loop to 1.74s (mid-cycle)
    state = stepPlaybackState(project, state, 0.64);
    expect(state.currentTime).toBeCloseTo(1.74, 4);

    // A) Test `immediateDynamic` release at mid-cycle t = 1.74s
    const beforeImmediate = evaluateProjectAtState(project, state).objects[
      orb.id
    ];
    expect(beforeImmediate.transform.x).toBeCloseTo(400 + 600 * (0.74 / 2), 3);

    const immediateReleased = releaseWaitingActionPoint(project, state, 0.45);
    expect(immediateReleased.status).toBe('playing');
    expect(immediateReleased.currentTime).toBeCloseTo(3.0, 5);

    const afterImmediate = evaluateProjectAtState(project, immediateReleased)
      .objects[orb.id];
    // Zero-warp on BOTH transform.x (has outgoing To clip) AND backdropBlur (converges via residual envelope)!
    expect(
      Math.abs(afterImmediate.transform.x - beforeImmediate.transform.x),
    ).toBeLessThan(1e-6);
    expect(
      Math.abs(
        afterImmediate.material.glass.backdropBlur -
          beforeImmediate.material.glass.backdropBlur,
      ),
    ).toBeLessThan(1e-6);

    // B) Test `completeCycle` release from mid-cycle t = 1.74s
    project.actionPoints[0].loopRegion!.releaseMode = 'completeCycle';
    const cycleReleasing = releaseWaitingActionPoint(project, state, 0.45);
    expect(cycleReleasing.status).toBe('releasing_cycle');
    expect(cycleReleasing.currentTime).toBeCloseTo(1.74, 4);

    // Stepping 0.5s reaches 2.24s (still completing cycle, has NOT jumped to 3.0s)
    const midCycleComplete = stepPlaybackState(project, cycleReleasing, 0.5);
    expect(midCycleComplete.status).toBe('releasing_cycle');
    expect(midCycleComplete.currentTime).toBeCloseTo(2.24, 4);

    // Stepping another 1.0s crosses 3.0s and advances cleanly to 3.24s in normal 'playing' status!
    const finishedCycle = stepPlaybackState(project, midCycleComplete, 1.0);
    expect(finishedCycle.status).toBe('playing');
    expect(finishedCycle.waitingApId).toBeNull();
    expect(finishedCycle.currentTime).toBeCloseTo(3.24, 4);
  });

  it('supports Folder Track collapse/inheritance, Timeline Snapping with Alt bypass, and AP Snap Auto-Keyframing + Undo/Redo', () => {
    const store = useProjectStore.getState();
    const shapeId = store.addShape({ name: 'Animated Box', x: 500, y: 540 });

    // Folder track collapse & visibility/lock inheritance
    const groupId = store.addGroupTrack('FX Folder');
    const childTrackId = useProjectStore
      .getState()
      .project.tracks.find((t) => !t.isGroup)!.id;
    expect(
      useProjectStore.getState().setTrackParentGroup(childTrackId, groupId),
    ).toBe(true);

    expect(
      getVisibleTrackRows(useProjectStore.getState().project.tracks).some(
        (r) => r.track.id === childTrackId,
      ),
    ).toBe(true);

    useProjectStore.getState().toggleTrackCollapse(groupId);
    expect(
      getVisibleTrackRows(useProjectStore.getState().project.tracks).some(
        (r) => r.track.id === childTrackId,
      ),
    ).toBe(false);

    useProjectStore.getState().updateTrack(groupId, { locked: true, visible: false });
    expect(
      isTrackEffectivelyLocked(
        childTrackId,
        useProjectStore.getState().project.tracks,
      ),
    ).toBe(true);
    expect(
      isTrackEffectivelyVisible(
        childTrackId,
        useProjectStore.getState().project.tracks,
      ),
    ).toBe(false);
    // Unlock & restore visibility for AP Snap editing test
    useProjectStore.getState().updateTrack(groupId, { locked: false, visible: true });

    // Add Action Point at t = 2.00s & test Timeline Snapping + Alt bypass
    const apId = useProjectStore.getState().addActionPoint(2.0, 'AP Slide 2');
    const candidates = collectTimelineSnapCandidates({
      project: useProjectStore.getState().project,
      playheadTime: 0.8,
    });
    const snappedToAp = computeTimelineSnap({
      rawTime: 1.96,
      candidates,
      thresholdSeconds: 0.08,
      disableSnap: false,
    });
    expect(snappedToAp.didSnap).toBe(true);
    expect(snappedToAp.snappedTime).toBe(2.0);

    const altBypassed = computeTimelineSnap({
      rawTime: 1.96,
      candidates,
      thresholdSeconds: 0.08,
      disableSnap: true,
    });
    expect(altBypassed.didSnap).toBe(false);
    expect(altBypassed.snappedTime).toBe(1.96);

    // AP Snap Editing: when playhead is snapped to AP (t = 2.0s), transforming object auto-creates `To` animation!
    expect(
      findSnappedActionPoint(useProjectStore.getState().project, 2.0)?.id,
    ).toBe(apId);

    const res = useProjectStore
      .getState()
      .applyTransformAtPlayhead(shapeId, { x: 1320, y: 700 }, 2.0, true);
    expect(res.mode).toBe('ap_keyframe');
    expect(res.clipId).toBeTruthy();

    // Base t = 0s stays at (500, 540), while arrival at t = 2.0s reaches (1320, 700)!
    const pAfter = useProjectStore.getState().project;
    expect(evaluateProjectAtTime(pAfter, 0).objects[shapeId].transform.x).toBe(
      500,
    );
    expect(
      evaluateProjectAtTime(pAfter, 2.0).objects[shapeId].transform.x,
    ).toBeCloseTo(1320, 4);
    expect(
      evaluateProjectAtTime(pAfter, 2.0).objects[shapeId].transform.y,
    ).toBeCloseTo(700, 4);

    // Single Undo removes the auto-generated AP To animation cleanly
    expect(useProjectStore.getState().undo()).toBe(true);
    expect(
      evaluateProjectAtTime(useProjectStore.getState().project, 2.0).objects[
        shapeId
      ].transform.x,
    ).toBe(500);
  });

  it('decodes WAV PCM samples, extracts & slices waveform peaks, computes Fade/Gain envelopes, and resolves Track Mute/Solo', () => {
    const wavBuf = buildTestStereoWav({ durationSec: 1.5, freqHz: 440 });
    expect(inspectAudioDuration(wavBuf, 'audio/wav')).toBeCloseTo(1.5, 2);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-wav-unit-'));
    try {
      const wavPath = path.join(tempDir, 'narration.wav');
      fs.writeFileSync(wavPath, wavBuf);
      const imported = importMediaFiles([wavPath]);
      expect(imported).toHaveLength(1);
      expect(imported[0].record.kind).toBe('audio');
      expect(imported[0].record.duration).toBeCloseTo(1.5, 2);
      expect(imported[0].status.dataUrl).toMatch(/^data:audio\/wav;base64,/);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }

    const decoded = decodeWavPcmSamples(new Uint8Array(wavBuf));
    expect(decoded).not.toBeNull();
    expect(decoded!.numberOfChannels).toBe(2);
    expect(decoded!.duration).toBeCloseTo(1.5, 3);

    const peaks = extractWaveformPeaksFromChannels(decoded!.channels, 120);
    expect(peaks).toHaveLength(120);
    // First half of test WAV has 0.85 amplitude, second half has 0.35 amplitude
    expect(peaks[20]).toBeGreaterThan(0.8);
    expect(peaks[90]).toBeCloseTo(0.35, 1);

    // Trimming into the quieter second half [0.85s .. 1.45s]
    const trimmedPeaks = sliceWaveformPeaksForClip({
      fullPeaks: peaks,
      assetDuration: decoded!.duration,
      trimIn: 0.85,
      clipDuration: 0.6,
      outputBuckets: 24,
    });
    expect(trimmedPeaks.every((p) => p < 0.5 && p > 0.25)).toBe(true);

    // Gain + Fade-In / Fade-Out envelope math
    const clip = createAudioClip({
      trackId: 'trk_a',
      assetId: 'ast_1',
      startTime: 1.0,
      duration: 2.0,
      gain: 2.0,
      fadeInDuration: 0.5,
      fadeOutDuration: 0.5,
    });
    expect(computeAudioClipEnvelopeMultiplier(clip, 0)).toBeCloseTo(0, 5);
    expect(computeAudioClipEnvelopeMultiplier(clip, 0.25)).toBeCloseTo(1.0, 5); // 2.0 * 0.5
    expect(computeAudioClipEnvelopeMultiplier(clip, 1.0)).toBeCloseTo(2.0, 5); // full gain
    expect(computeAudioClipEnvelopeMultiplier(clip, 1.75)).toBeCloseTo(1.0, 5); // fade out 50%

    // Track Mute (M) & Solo (S) resolution
    const trkA = createTrack({ id: 'trk_a', name: 'BGM' });
    const trkB = createTrack({ id: 'trk_b', name: 'VO' });
    expect(isTrackAudible('trk_a', [trkA, trkB])).toBe(true);
    expect(computeEffectiveAudioClipGain(clip, [trkA, trkB], 2.0)).toBeCloseTo(
      2.0,
      5,
    );

    // Solo on trkB silences non-soloed trkA!
    trkB.solo = true;
    expect(isTrackAudible('trk_a', [trkA, trkB])).toBe(false);
    expect(isTrackAudible('trk_b', [trkA, trkB])).toBe(true);
    expect(computeEffectiveAudioClipGain(clip, [trkA, trkB], 2.0)).toBe(0);

    // Mute overrides Solo
    trkB.muted = true;
    expect(isTrackAudible('trk_b', [trkA, trkB])).toBe(false);
  });
});
