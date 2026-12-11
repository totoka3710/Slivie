import { describe, expect, it } from 'vitest';
import { DisplayInfo } from '@shared/ipc/channels';
import { resolvePresentationWindowPlan } from '@shared/presentation/displayLayout';
import {
  AnimationClip,
  AudioClip,
  createDefaultProject,
  createShapeObject,
  SlivieProject,
} from '@shared/schema/project';
import { evaluateProjectAtState } from '@renderer/engine/evaluator/TimelineEvaluator';
import {
  computeNextActionPointTarget,
  createInitialPresentationPlaybackState,
  derivePresentationAudioTransport,
  jumpPresentationToActionPoint,
  resolveAudioPlaybackPolicy,
  seekPresentationToTime,
  stepPresentationPlayback,
  togglePresentationPause,
  toPlaybackEvaluationState,
  triggerPresentationNext,
  triggerPresentationPrev,
} from '@renderer/engine/presentation/PresentationStateMachine';
import { usePresentationStore } from '@renderer/store/presentationStore';

function buildPresentationFixtureProject(): {
  project: SlivieProject;
  shapeId: string;
  ap1Id: string;
  ap2Id: string;
  ap3Id: string;
  audioClipId: string;
  audioTrackId: string;
  folderTrackId: string;
} {
  const project = createDefaultProject('Phase 5 Fixture');
  project.settings.duration = 12;
  project.settings.fastForwardMultiplier = 4;

  const shape = createShapeObject({
    id: 'obj_card',
    name: 'Hero Card',
    x: 400,
    y: 540,
    color: '#ff0000',
  });
  project.objects[shape.id] = shape;

  const mainTrackId = project.tracks[0].id;
  const folderTrackId = 'trk_audio_folder';
  const audioTrackId = 'trk_audio_child';

  project.tracks.push(
    {
      id: folderTrackId,
      name: 'Audio Group',
      parentTrackId: null,
      isGroup: true,
      collapsed: false,
      locked: false,
      visible: true,
      muted: false,
      solo: false,
      colorLabel: '#10b981',
      spaceOverride: 'inherit',
    },
    {
      id: audioTrackId,
      name: 'Narration Track',
      parentTrackId: folderTrackId,
      isGroup: false,
      collapsed: false,
      locked: false,
      visible: true,
      muted: false,
      solo: false,
      colorLabel: '#34d399',
      spaceOverride: 'inherit',
    },
  );

  project.clips['clip_obj_card'] = {
    id: 'clip_obj_card',
    kind: 'object',
    trackId: mainTrackId,
    objectId: shape.id,
    startTime: 0,
    duration: 12,
  };

  // Method ① wave loop active until AP1 (t=2s)
  const waveLoopClip: AnimationClip = {
    id: 'clip_wave_loop',
    kind: 'animation',
    name: 'Float Wave',
    trackId: mainTrackId,
    targetObjectIds: [shape.id],
    staggerSeconds: 0,
    startTime: 0,
    duration: 1,
    interpolationMode: 'by',
    byOperation: 'add',
    loopUntilNextAP: true,
    byWave: {
      enabled: true,
      waveform: 'sine',
      frequencyHz: 1,
    },
    channels: [
      {
        property: 'transform.y',
        keyframes: [
          {
            id: 'kf_w0',
            offset: 0,
            value: 50,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
          {
            id: 'kf_w1',
            offset: 1,
            value: 50,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
        ],
      },
    ],
  };
  project.clips[waveLoopClip.id] = waveLoopClip;

  // To animation from AP1 (2s) -> AP2 (5s) moving X to 1200
  const moveClip: AnimationClip = {
    id: 'clip_move_to_ap2',
    kind: 'animation',
    name: 'Slide Right',
    trackId: mainTrackId,
    targetObjectIds: [shape.id],
    staggerSeconds: 0,
    startTime: 2,
    duration: 3,
    interpolationMode: 'to',
    loopUntilNextAP: false,
    channels: [
      {
        property: 'transform.x',
        keyframes: [
          {
            id: 'kf_m0',
            offset: 0,
            value: 400,
            fromCurrent: true,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
          {
            id: 'kf_m1',
            offset: 1,
            value: 1200,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
        ],
      },
    ],
  };
  project.clips[moveClip.id] = moveClip;

  const audioClipId = 'clip_audio_main';
  const audioClip: AudioClip = {
    id: audioClipId,
    kind: 'audio',
    trackId: audioTrackId,
    assetId: 'ast_audio_1',
    startTime: 0,
    duration: 12,
    trimIn: 0,
    gain: 1,
    fadeInDuration: 0,
    fadeOutDuration: 0,
    playOnFastForward: 'inherit',
    playOnReverse: 'inherit',
  };
  project.clips[audioClipId] = audioClip;

  const ap1Id = 'ap_1';
  const ap2Id = 'ap_2';
  const ap3Id = 'ap_3';
  project.actionPoints = [
    {
      id: ap1Id,
      name: 'AP 1',
      time: 2,
      exportHoldSeconds: 1.5,
      exportLoopCycles: 1,
    },
    {
      id: ap2Id,
      name: 'AP 2',
      time: 5,
      exportHoldSeconds: 1.5,
      exportLoopCycles: 1,
    },
    {
      id: ap3Id,
      name: 'AP 3',
      time: 8,
      exportHoldSeconds: 1.5,
      exportLoopCycles: 1,
    },
  ];

  return {
    project,
    shapeId: shape.id,
    ap1Id,
    ap2Id,
    ap3Id,
    audioClipId,
    audioTrackId,
    folderTrackId,
  };
}

describe('Phase 5: Dual-Monitor Display Planner, Presentation State Machine & Audio Speed Policies', () => {
  it('plans dual-monitor fullscreen + presenter layout and single-monitor auto/dual-preview fallbacks', () => {
    const primary: DisplayInfo = {
      id: 101,
      label: 'Display 1 (Primary) · 1920×1080',
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      scaleFactor: 1,
      isPrimary: true,
    };
    const secondary: DisplayInfo = {
      id: 202,
      label: 'Projector HDMI · 1920×1080',
      bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
      workArea: { x: 1920, y: 0, width: 1920, height: 1080 },
      scaleFactor: 1,
      isPrimary: false,
    };

    // Dual-monitor auto: Audience fullscreen on secondary, Presenter on primary
    const dualPlan = resolvePresentationWindowPlan([primary, secondary], {
      layoutMode: 'auto',
    });
    expect(dualPlan.openPresenter).toBe(true);
    expect(dualPlan.audienceFullscreen).toBe(true);
    expect(dualPlan.audienceDisplayId).toBe(secondary.id);
    expect(dualPlan.presenterDisplayId).toBe(primary.id);
    expect(dualPlan.audienceBounds.x).toBe(1920);
    expect(dualPlan.presenterBounds.x).toBeGreaterThanOrEqual(0);
    expect(dualPlan.presenterBounds.x).toBeLessThan(1920);

    // Dual-monitor with explicit swapped display IDs
    const swappedPlan = resolvePresentationWindowPlan([primary, secondary], {
      layoutMode: 'auto',
      audienceDisplayId: primary.id,
      presenterDisplayId: secondary.id,
    });
    expect(swappedPlan.audienceDisplayId).toBe(primary.id);
    expect(swappedPlan.presenterDisplayId).toBe(secondary.id);

    // Single-monitor auto: Audience fullscreen alone per SPEC §7.1
    const singleAuto = resolvePresentationWindowPlan([primary], {
      layoutMode: 'auto',
    });
    expect(singleAuto.openPresenter).toBe(false);
    expect(singleAuto.audienceFullscreen).toBe(true);
    expect(singleAuto.audienceDisplayId).toBe(primary.id);

    // Single-monitor dual-preview: side-by-side non-overlapping Presenter (left) + Audience (right)
    const singleDual = resolvePresentationWindowPlan([primary], {
      layoutMode: 'dual-preview',
    });
    expect(singleDual.openPresenter).toBe(true);
    expect(singleDual.audienceFullscreen).toBe(false);
    expect(
      singleDual.presenterBounds.x + singleDual.presenterBounds.width,
    ).toBeLessThanOrEqual(singleDual.audienceBounds.x);
  });

  it('executes full Next state machine (Wait -> 1x Play -> 4x Fast-Forward -> Instant Skip to Next AP / End)', () => {
    const { project, ap1Id, ap2Id, ap3Id, shapeId } =
      buildPresentationFixtureProject();

    // Start at t=0: plays forward at 1x toward AP1 (2s)
    let state = createInitialPresentationPlaybackState(project, 0);
    expect(state.status).toBe('playing');
    expect(state.speedMultiplier).toBe(1);

    // Advance 0.5s at 1x -> t=0.5s
    state = stepPresentationPlayback(project, state, 0.5);
    expect(state.currentTime).toBeCloseTo(0.5, 4);
    expect(state.status).toBe('playing');

    // 1st Next while playing -> Fast-Forward (4x)
    state = triggerPresentationNext(project, state);
    expect(state.status).toBe('fast_forward');
    expect(state.speedMultiplier).toBe(4);

    // Step 0.25s wall clock -> advances 1.0s timeline time (0.5 -> 1.5)
    state = stepPresentationPlayback(project, state, 0.25);
    expect(state.currentTime).toBeCloseTo(1.5, 4);
    expect(state.status).toBe('fast_forward');

    // 2nd Next while fast-forwarding -> Instant skip to AP1 (2.0s)
    state = triggerPresentationNext(project, state);
    expect(state.status).toBe('waiting_at_ap');
    expect(state.waitingApId).toBe(ap1Id);
    expect(state.currentTime).toBeCloseTo(2.0, 5);
    expect(state.speedMultiplier).toBe(0);

    // Wait 0.25s at AP1 so Method ① sine wave reaches peak (+50px -> y=590)
    state = stepPresentationPlayback(project, state, 0.25);
    expect(state.status).toBe('waiting_at_ap');
    const beforeReleaseY = evaluateProjectAtState(
      project,
      toPlaybackEvaluationState(state),
    ).objects[shapeId].transform.y;
    expect(beforeReleaseY).toBeCloseTo(590, 1);

    // Next while waiting at AP1 -> Zero-warp release into 1x playback!
    state = triggerPresentationNext(project, state);
    expect(state.status).toBe('playing');
    expect(state.speedMultiplier).toBe(1);
    const rightAfterReleaseY = evaluateProjectAtState(
      project,
      toPlaybackEvaluationState(state),
    ).objects[shapeId].transform.y;
    expect(Math.abs(rightAfterReleaseY - beforeReleaseY)).toBeLessThan(1e-3);

    // Enter 4x fast-forward and let it naturally arrive at AP2 (5.0s)
    state = triggerPresentationNext(project, state);
    expect(state.status).toBe('fast_forward');
    state = stepPresentationPlayback(project, state, 1.0); // +4.0s crosses AP2 (5.0s)
    expect(state.status).toBe('waiting_at_ap');
    expect(state.waitingApId).toBe(ap2Id);
    expect(state.currentTime).toBeCloseTo(5.0, 5);

    // Jump to AP3 (8s), release, fast-forward, then 2nd Next with no further AP -> jumps to End (12s)
    state = jumpPresentationToActionPoint(project, ap3Id)!;
    expect(state.waitingApId).toBe(ap3Id);
    state = triggerPresentationNext(project, state); // playing
    state = triggerPresentationNext(project, state); // fast_forward
    state = triggerPresentationNext(project, state); // instant skip -> ended
    expect(state.status).toBe('ended');
    expect(state.currentTime).toBeCloseTo(12, 5);
  });

  it('executes fast-reverse (-4x) to previous AP and rapid-press instant skip to earlier AP / start', () => {
    const { project, ap1Id, ap2Id, ap3Id } = buildPresentationFixtureProject();

    // Start waiting at AP3 (8s)
    let state = jumpPresentationToActionPoint(project, ap3Id)!;
    expect(state.currentTime).toBe(8);

    // 1st Prev -> Fast-reverse (-4x) targeting AP2 (5s)
    state = triggerPresentationPrev(project, state);
    expect(state.status).toBe('reverse');
    expect(state.speedMultiplier).toBe(-4);
    expect(state.reverseTargetTime).toBe(5);
    expect(state.reverseTargetApId).toBe(ap2Id);

    // Step 0.25s wall clock -> rewinds 1.0s (8 -> 7)
    state = stepPresentationPlayback(project, state, 0.25);
    expect(state.currentTime).toBeCloseTo(7.0, 4);
    expect(state.status).toBe('reverse');

    // Branch A: Let reverse complete naturally -> arrives at AP2 (5s) waiting_at_ap
    const arrivedAp2 = stepPresentationPlayback(project, state, 0.75); // -3.0s -> clamps to 5.0
    expect(arrivedAp2.status).toBe('waiting_at_ap');
    expect(arrivedAp2.waitingApId).toBe(ap2Id);
    expect(arrivedAp2.currentTime).toBeCloseTo(5.0, 5);

    // Branch B: Rapid 2nd Prev while reversing toward AP2 -> instant skip to AP1 (2s)!
    const rapidSkippedAp1 = triggerPresentationPrev(project, state);
    expect(rapidSkippedAp1.status).toBe('waiting_at_ap');
    expect(rapidSkippedAp1.waitingApId).toBe(ap1Id);
    expect(rapidSkippedAp1.currentTime).toBeCloseTo(2.0, 5);

    // From AP1 (2s), 1st Prev reverses toward 0s, 2nd Prev snaps immediately to 0s
    let revToZero = triggerPresentationPrev(project, rapidSkippedAp1);
    expect(revToZero.status).toBe('reverse');
    expect(revToZero.reverseTargetTime).toBe(0);
    revToZero = triggerPresentationPrev(project, revToZero);
    expect(revToZero.currentTime).toBe(0);
    expect(revToZero.status).toBe('paused');

    // Pressing Next while reversing cancels reverse and resumes forward 1x
    let revCancel = triggerPresentationPrev(project, arrivedAp2);
    expect(revCancel.status).toBe('reverse');
    revCancel = stepPresentationPlayback(project, revCancel, 0.2); // 5 -> 4.2
    revCancel = triggerPresentationNext(project, revCancel);
    expect(revCancel.status).toBe('playing');
    expect(revCancel.speedMultiplier).toBe(1);
    expect(revCancel.reverseTargetTime).toBeNull();
  });

  it('freezes & resumes cleanly on Space pause (including Method ① AP wait phase), seek, and computes exact Next AP target', () => {
    const { project, ap1Id, ap2Id, ap3Id, shapeId } =
      buildPresentationFixtureProject();

    // Next AP before AP1 -> AP1
    let state = createInitialPresentationPlaybackState(project, 0);
    expect(computeNextActionPointTarget(project, state).ap?.id).toBe(ap1Id);

    // Pause during 4x fast-forward -> freezes time, resume restores 4x fast-forward!
    state = triggerPresentationNext(project, state); // fast_forward
    state = stepPresentationPlayback(project, state, 0.2); // t=0.8
    state = togglePresentationPause(project, state);
    expect(state.status).toBe('paused');
    expect(state.speedMultiplier).toBe(0);
    const frozenTime = state.currentTime;
    state = stepPresentationPlayback(project, state, 1.0);
    expect(state.currentTime).toBe(frozenTime);
    state = togglePresentationPause(project, state);
    expect(state.status).toBe('fast_forward');
    expect(state.speedMultiplier).toBe(4);

    // Pause during Method ① AP waiting loop -> preserves exact frozen wave phase!
    state = jumpPresentationToActionPoint(project, ap1Id)!;
    state = stepPresentationPlayback(project, state, 0.25); // peak wave y=590
    const yBeforePause = evaluateProjectAtState(
      project,
      toPlaybackEvaluationState(state),
    ).objects[shapeId].transform.y;
    state = togglePresentationPause(project, state);
    expect(state.status).toBe('paused');
    const yDuringPause = evaluateProjectAtState(
      project,
      toPlaybackEvaluationState(state),
    ).objects[shapeId].transform.y;
    expect(yDuringPause).toBeCloseTo(yBeforePause, 4);
    expect(computeNextActionPointTarget(project, state).ap?.id).toBe(ap2Id);

    // Seek directly to t=6.5 -> Next AP is AP3 (8s)
    state = seekPresentationToTime(project, state, 6.5);
    expect(state.currentTime).toBeCloseTo(6.5, 4);
    expect(computeNextActionPointTarget(project, state).ap?.id).toBe(ap3Id);

    // At AP3 -> Next target is End of Presentation (12s)
    state = jumpPresentationToActionPoint(project, ap3Id)!;
    const endTarget = computeNextActionPointTarget(project, state);
    expect(endTarget.isEnd).toBe(true);
    expect(endTarget.time).toBe(12);
  });

  it('resolves Fast-Forward / Reverse audio policies with strict Clip > Track > Folder > AP > Default precedence', () => {
    const { project, audioClipId, audioTrackId, folderTrackId, ap2Id } =
      buildPresentationFixtureProject();
    const clip = project.clips[audioClipId] as AudioClip;
    const ap2 = project.actionPoints.find((a) => a.id === ap2Id)!;
    const track = project.tracks.find((t) => t.id === audioTrackId)!;
    const folder = project.tracks.find((t) => t.id === folderTrackId)!;

    // 1. System Defaults (SPEC.md §7.2): Normal=ON, Fast-Forward=ON, Reverse=OFF
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'normal',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(true);
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'fast_forward',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(true);
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'reverse',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(false);

    // 2. AP override for segment (2s, 5s] governed by AP2
    ap2.audioPolicy = { fastForwardAudio: false, reverseAudio: true };
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'fast_forward',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(false);
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'reverse',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(true);
    // Segment [0, 2s] governed by AP1 still uses defaults!
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'fast_forward',
        timelineTime: 1.0,
        clip,
      }),
    ).toBe(true);
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'reverse',
        timelineTime: 1.0,
        clip,
      }),
    ).toBe(false);

    // 3. Parent Folder Track override beats AP policy
    folder.audioPolicy = { fastForwardAudio: 'on', reverseAudio: 'off' };
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'fast_forward',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(true);
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'reverse',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(false);

    // 4. Child Track override beats Folder Track
    track.audioPolicy = { fastForwardAudio: 'off', reverseAudio: 'on' };
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'fast_forward',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(false);
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'reverse',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(true);

    // 5. AudioClip override beats Track, Folder & AP
    clip.playOnFastForward = 'on';
    clip.playOnReverse = 'off';
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'fast_forward',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(true);
    expect(
      resolveAudioPlaybackPolicy({
        project,
        direction: 'reverse',
        timelineTime: 3.5,
        clip,
      }),
    ).toBe(false);

    // Verify derivePresentationAudioTransport
    const pausedTransport = derivePresentationAudioTransport(project, {
      ...createInitialPresentationPlaybackState(project, 1),
      status: 'paused',
    });
    expect(pausedTransport.shouldPlayAudio).toBe(false);

    const ffTransport = derivePresentationAudioTransport(
      project,
      triggerPresentationNext(
        project,
        createInitialPresentationPlaybackState(project, 1),
      ),
    );
    expect(ffTransport).toEqual({
      shouldPlayAudio: true,
      direction: 'fast_forward',
      playbackRate: 4,
    });

    const revTransport = derivePresentationAudioTransport(
      project,
      triggerPresentationPrev(
        project,
        createInitialPresentationPlaybackState(project, 4),
      ),
    );
    expect(revTransport).toEqual({
      shouldPlayAudio: true,
      direction: 'reverse',
      playbackRate: -4,
    });
  });

  it('manages blackout, laser pointer clamping, and elapsed timer controls cleanly in PresentationStore', () => {
    const { project } = buildPresentationFixtureProject();
    const store = usePresentationStore.getState();

    store.startSession(project, 0);
    expect(usePresentationStore.getState().active).toBe(true);
    expect(usePresentationStore.getState().timer.running).toBe(true);
    expect(usePresentationStore.getState().timer.visible).toBe(true);

    // Step 1.5s -> timer advances
    store.stepFrame(project, 1.5);
    expect(usePresentationStore.getState().timer.elapsedSeconds).toBeCloseTo(
      1.5,
      4,
    );

    // Pause timer -> stepping frame does NOT advance timer
    store.applyCommand(project, { kind: 'toggleTimerRunning' });
    store.stepFrame(project, 1.0);
    expect(usePresentationStore.getState().timer.elapsedSeconds).toBeCloseTo(
      1.5,
      4,
    );

    // Reset timer & toggle visibility
    store.applyCommand(project, { kind: 'resetTimer' });
    expect(usePresentationStore.getState().timer.elapsedSeconds).toBe(0);
    store.applyCommand(project, { kind: 'toggleTimerVisible' });
    expect(usePresentationStore.getState().timer.visible).toBe(false);

    // Blackout toggle
    store.applyCommand(project, { kind: 'toggleBlackout' });
    expect(usePresentationStore.getState().blackout).toBe(true);
    store.applyCommand(project, { kind: 'toggleBlackout' });
    expect(usePresentationStore.getState().blackout).toBe(false);

    // Laser pointer enable, clamping, color & disable
    store.applyCommand(project, { kind: 'toggleLaser' });
    store.applyCommand(project, {
      kind: 'moveLaser',
      visible: true,
      x: 1.4,
      y: -0.2,
    });
    store.applyCommand(project, { kind: 'setLaserColor', color: '#22c55e' });
    const laser = usePresentationStore.getState().laser;
    expect(laser.enabled).toBe(true);
    expect(laser.visible).toBe(true);
    expect(laser.x).toBe(1);
    expect(laser.y).toBe(0);
    expect(laser.color).toBe('#22c55e');

    store.endSession();
    expect(usePresentationStore.getState().active).toBe(false);
    expect(usePresentationStore.getState().laser.enabled).toBe(false);
  });
});
