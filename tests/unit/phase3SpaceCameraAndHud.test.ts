import { describe, expect, it } from 'vitest';
import {
  buildCameraFrustumLineSegments,
  buildOrbitCameraNode,
  canvasToWorldGl,
  computeCameraMatrices,
  computeWorldMat4,
  createDefaultFreeViewState,
  getDefaultCameraNode,
  hitTestObject3DRay,
  intersectRayWithPlane,
  mat4OrthoCanvas,
  projectWorldGlPointToCanvas,
  resolveEffectiveObjectSpace,
  resolveWorldDrawOrder,
  unprojectCanvasPointToRay,
  worldGlToCanvas,
} from '@shared/math/math3d';
import {
  createCameraClip,
  createContainerObject,
  createDefaultProject,
  createShapeObject,
  createTrack,
} from '@shared/schema/project';
import {
  evaluateCameraStateAtTime,
  evaluateProjectAtTime,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import { useProjectStore } from '@renderer/store/projectStore';

describe('Phase 3 Unit Tests: 3D Camera Math, Coplanar Backface Auto-Flip, HUD Space & All Camera Transitions', () => {
  it('matches exact 2D canvas projection at default camera Z=1000 and applies true 3D perspective foreshortening', () => {
    const W = 1920;
    const H = 1080;
    const defaultCam = getDefaultCameraNode(W, H);
    const camMat = computeCameraMatrices(defaultCam, W, H);

    // Points on Z = 0 project identically to 2D canvas coordinates
    const samples = [
      { x: 0, y: 0 },
      { x: 960, y: 540 },
      { x: 320, y: 810 },
      { x: 1920, y: 1080 },
    ];
    for (const pt of samples) {
      const proj = projectWorldGlPointToCanvas(
        canvasToWorldGl(pt.x, pt.y, 0),
        camMat.viewProjMat,
        W,
        H,
      );
      expect(proj.inFront).toBe(true);
      expect(proj.x).toBeCloseTo(pt.x, 3);
      expect(proj.y).toBeCloseTo(pt.y, 3);
    }

    // Object closer to camera at Z = +500 (distance 500 = half of 1000) projects at 2x offset from center
    const nearProj = projectWorldGlPointToCanvas(
      canvasToWorldGl(1160, 640, 500),
      camMat.viewProjMat,
      W,
      H,
    );
    expect(nearProj.x).toBeCloseTo(960 + 200 * 2, 3);
    expect(nearProj.y).toBeCloseTo(540 + 100 * 2, 3);

    // Object farther from camera at Z = -1000 (distance 2000 = double 1000) projects at 0.5x offset from center
    const farProj = projectWorldGlPointToCanvas(
      canvasToWorldGl(1160, 640, -1000),
      camMat.viewProjMat,
      W,
      H,
    );
    expect(farProj.x).toBeCloseTo(960 + 200 * 0.5, 3);
    expect(farProj.y).toBeCloseTo(540 + 100 * 0.5, 3);

    // HUD orthographic projection ignores camera rotation/zoom
    const hudOrtho = mat4OrthoCanvas(W, H);
    const hudProj = projectWorldGlPointToCanvas(
      canvasToWorldGl(145, 72, 250),
      hudOrtho,
      W,
      H,
    );
    expect(hudProj.x).toBeCloseTo(145, 4);
    expect(hudProj.y).toBeCloseTo(72, 4);

    // Unproject ray + plane intersection round-trip on tilted camera
    const angledCam = { ...defaultCam, x: 1400, y: 380, z: 950, ry: 25, rx: -10 };
    const angledMat = computeCameraMatrices(angledCam, W, H);
    const targetCanvas = { x: 740, y: 620, z: 120 };
    const screenProj = projectWorldGlPointToCanvas(
      canvasToWorldGl(targetCanvas.x, targetCanvas.y, targetCanvas.z),
      angledMat.viewProjMat,
      W,
      H,
    );
    const ray = unprojectCanvasPointToRay(
      screenProj.x,
      screenProj.y,
      W,
      H,
      angledMat.invViewProjMat,
    );
    const hit = intersectRayWithPlane(
      ray,
      { x: 0, y: 0, z: targetCanvas.z },
      { x: 0, y: 0, z: 1 },
    );
    expect(hit.hit).toBe(true);
    const recovered = worldGlToCanvas(hit.point);
    expect(recovered.x).toBeCloseTo(targetCanvas.x, 2);
    expect(recovered.y).toBeCloseTo(targetCanvas.y, 2);
    expect(recovered.z).toBeCloseTo(targetCanvas.z, 2);
  });

  it('resolves Z-distance depth sorting, same-Z coplanar backface auto-flip (ON/OFF), and backface cull vs mirror (SPEC.md §4.2)', () => {
    const W = 1920;
    const H = 1080;
    const frontCam = getDefaultCameraNode(W, H);
    const obliqueFrontCam = { ...frontCam, x: 1650, z: 750, ry: 42 };
    const rearCam = { ...frontCam, z: -1000, ry: 180 };

    const objTop = createShapeObject({
      id: 'obj_top',
      name: 'Track 1 Red',
      x: 900,
      y: 540,
      width: 400,
      height: 300,
      color: '#ff0000',
    });
    const objBottom = createShapeObject({
      id: 'obj_bottom',
      name: 'Track 2 Blue',
      x: 1020,
      y: 540,
      width: 400,
      height: 300,
      color: '#0066ff',
    });

    const objects = { [objTop.id]: objTop, [objBottom.id]: objBottom };
    const trackRankByObjId = new Map<string, number>([
      [objTop.id, 0], // Track 1 (upper = front on surface side)
      [objBottom.id, 1], // Track 2 (lower = back on surface side)
    ]);
    const insertionOrderByObjId = new Map<string, number>([
      [objTop.id, 0],
      [objBottom.id, 1],
    ]);

    // 1. Front camera (s > 0): Track 2 drawn first (behind), Track 1 drawn last (in front)
    const frontOrder = resolveWorldDrawOrder({
      candidates: [objTop, objBottom],
      allObjects: objects,
      camera: frontCam,
      canvasWidth: W,
      canvasHeight: H,
      trackRankByObjId,
      insertionOrderByObjId,
    });
    expect(frontOrder.map((i) => i.obj.id)).toEqual(['obj_bottom', 'obj_top']);
    expect(frontOrder[0].isBackfacing).toBe(false);
    expect(frontOrder[1].isBackfacing).toBe(false);

    // 2. Oblique front camera (still s > 0 despite obj_bottom center being horizontally closer):
    //    Coplanar grouping preserves Track 1 in front!
    const obliqueOrder = resolveWorldDrawOrder({
      candidates: [objTop, objBottom],
      allObjects: objects,
      camera: obliqueFrontCam,
      canvasWidth: W,
      canvasHeight: H,
      trackRankByObjId,
      insertionOrderByObjId,
    });
    expect(obliqueOrder.map((i) => i.obj.id)).toEqual(['obj_bottom', 'obj_top']);

    // 3. Rear camera (s < 0) with autoFlipCoplanarOrder = true (default):
    //    Draw order AUTOMATICALLY REVERSES -> Track 1 drawn first, Track 2 drawn last (in front)!
    const rearAutoFlip = resolveWorldDrawOrder({
      candidates: [objTop, objBottom],
      allObjects: objects,
      camera: rearCam,
      canvasWidth: W,
      canvasHeight: H,
      trackRankByObjId,
      insertionOrderByObjId,
    });
    expect(rearAutoFlip.map((i) => i.obj.id)).toEqual(['obj_top', 'obj_bottom']);
    expect(rearAutoFlip.every((i) => i.isBackfacing && i.coplanarFlipped)).toBe(true);

    // 4. Rear camera with autoFlipCoplanarOrder = false on both:
    //    Order remains locked to timeline track order -> Track 1 stays in front!
    objTop.render3d.autoFlipCoplanarOrder = false;
    objBottom.render3d.autoFlipCoplanarOrder = false;
    const rearLocked = resolveWorldDrawOrder({
      candidates: [objTop, objBottom],
      allObjects: objects,
      camera: rearCam,
      canvasWidth: W,
      canvasHeight: H,
      trackRankByObjId,
      insertionOrderByObjId,
    });
    expect(rearLocked.map((i) => i.obj.id)).toEqual(['obj_bottom', 'obj_top']);
    expect(rearLocked.every((i) => !i.coplanarFlipped)).toBe(true);

    // 5. Backface Culling (`cull` vs `mirror`) + 3D ray hit test culling respect
    objTop.render3d.backfaceMode = 'cull';
    objBottom.render3d.backfaceMode = 'mirror';
    const rearCull = resolveWorldDrawOrder({
      candidates: [objTop, objBottom],
      allObjects: objects,
      camera: rearCam,
      canvasWidth: W,
      canvasHeight: H,
      trackRankByObjId,
      insertionOrderByObjId,
    });
    const topItem = rearCull.find((i) => i.obj.id === 'obj_top')!;
    const botItem = rearCull.find((i) => i.obj.id === 'obj_bottom')!;
    expect(topItem.culled).toBe(true);
    expect(botItem.culled).toBe(false);

    // 3D ray hit test against rear camera must ignore culled objTop and hit mirrored objBottom
    const rearCamMat = computeCameraMatrices(rearCam, W, H);
    const centerRay = unprojectCanvasPointToRay(960, 540, W, H, rearCamMat.invViewProjMat);
    expect(
      hitTestObject3DRay(objTop, computeWorldMat4(objTop.id, objects), centerRay, rearCamMat.position).hit,
    ).toBe(false);
    expect(
      hitTestObject3DRay(objBottom, computeWorldMat4(objBottom.id, objects), centerRay, rearCamMat.position).hit,
    ).toBe(true);

    // 6. Different Z planes: Z-distance from camera overrides track order from BOTH front and back!
    objTop.render3d.backfaceMode = 'mirror';
    objTop.transform.z = -150; // Track 1 is behind Z=0
    objBottom.transform.z = +150; // Track 2 is in front of Z=0
    const diffZFront = resolveWorldDrawOrder({
      candidates: [objTop, objBottom],
      allObjects: objects,
      camera: frontCam,
      canvasWidth: W,
      canvasHeight: H,
      trackRankByObjId,
      insertionOrderByObjId,
    });
    // From front (+1000), objBottom (+150) is closer -> drawn last!
    expect(diffZFront.map((i) => i.obj.id)).toEqual(['obj_top', 'obj_bottom']);

    const diffZRear = resolveWorldDrawOrder({
      candidates: [objTop, objBottom],
      allObjects: objects,
      camera: rearCam,
      canvasWidth: W,
      canvasHeight: H,
      trackRankByObjId,
      insertionOrderByObjId,
    });
    // From rear (-1000), objTop (-150) is closer -> drawn last!
    expect(diffZRear.map((i) => i.obj.id)).toEqual(['obj_bottom', 'obj_top']);
  });

  it('resolves Track-level, Folder-inherited, and Object-level HUD space cleanly (SPEC.md §4.4)', () => {
    const project = createDefaultProject('HUD Resolution Test');
    const folder = createTrack({ id: 'grp_hud', name: 'HUD Folder', isGroup: true });
    folder.spaceOverride = 'hud';
    const childTrack = createTrack({
      id: 'trk_child',
      name: 'Child Track',
      parentTrackId: folder.id,
    });
    project.tracks.unshift(childTrack);
    project.tracks.unshift(folder);

    const objOnHudTrack = createShapeObject({ id: 'obj_track_hud', name: 'Track HUD' });
    const objExplicitHud = createShapeObject({ id: 'obj_explicit_hud', name: 'Explicit HUD' });
    objExplicitHud.space = 'hud';
    const hudContainer = createContainerObject({ id: 'cnt_hud', name: 'HUD Container' });
    hudContainer.space = 'hud';
    const childOfHudContainer = createShapeObject({
      id: 'obj_child_hud',
      name: 'Child of HUD',
      parentId: hudContainer.id,
    });
    const normalWorld = createShapeObject({ id: 'obj_world', name: 'Normal World' });

    project.objects = {
      [objOnHudTrack.id]: objOnHudTrack,
      [objExplicitHud.id]: objExplicitHud,
      [hudContainer.id]: hudContainer,
      [childOfHudContainer.id]: childOfHudContainer,
      [normalWorld.id]: normalWorld,
    };
    project.clips = {
      c1: { id: 'c1', kind: 'object', trackId: childTrack.id, objectId: objOnHudTrack.id, startTime: 0, duration: 10 },
      c2: { id: 'c2', kind: 'object', trackId: 'trk_1', objectId: objExplicitHud.id, startTime: 0, duration: 10 },
      c3: { id: 'c3', kind: 'object', trackId: 'trk_1', objectId: hudContainer.id, startTime: 0, duration: 10 },
      c4: { id: 'c4', kind: 'object', trackId: 'trk_1', objectId: childOfHudContainer.id, startTime: 0, duration: 10 },
      c5: { id: 'c5', kind: 'object', trackId: 'trk_2', objectId: normalWorld.id, startTime: 0, duration: 10 },
    };

    const snap = evaluateProjectAtTime(project, 1.0);
    expect(snap.effectiveSpaceByObjId[objOnHudTrack.id]).toBe('hud');
    expect(snap.effectiveSpaceByObjId[objExplicitHud.id]).toBe('hud');
    expect(snap.effectiveSpaceByObjId[hudContainer.id]).toBe('hud');
    expect(snap.effectiveSpaceByObjId[childOfHudContainer.id]).toBe('hud');
    expect(snap.effectiveSpaceByObjId[normalWorld.id]).toBe('world');

    // Also verify direct helper with world override
    project.tracks.find((t) => t.id === 'trk_1')!.spaceOverride = 'world';
    expect(
      resolveEffectiveObjectSpace(
        objExplicitHud,
        project.objects,
        project,
        new Map([[objExplicitHud.id, 'trk_1']]),
      ),
    ).toBe('world');
  });

  it('evaluates all 9 camera transitions accurately across clip boundaries (SPEC.md §4.3)', () => {
    const project = createDefaultProject('Camera Transitions Test');
    const cam1 = project.cameras['cam_main'];
    const cam2 = {
      id: 'cam_2',
      name: 'Camera 2',
      x: 1960,
      y: 340,
      z: 600,
      rx: -15,
      ry: 45,
      rz: 10,
      fov: 70,
      near: 10,
      far: 10000,
    };
    project.cameras[cam2.id] = cam2;

    const clip1 = createCameraClip({
      id: 'ccl_1',
      trackId: 'trk_1',
      cameraId: cam1.id,
      startTime: 0,
      duration: 2.0,
      transitionType: 'cut',
      transitionDuration: 0,
    });
    const clip2 = createCameraClip({
      id: 'ccl_2',
      trackId: 'trk_1',
      cameraId: cam2.id,
      startTime: 2.0,
      duration: 4.0,
      transitionType: 'spatial3d',
      transitionDuration: 1.0,
    });
    clip2.transitionIn.easing = { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 };
    project.clips = { [clip1.id]: clip1, [clip2.id]: clip2 };

    // Before boundary (t = 1.5s): Camera 1 active, no transition
    const before = evaluateCameraStateAtTime(project, 1.5);
    expect(before.activeCameraId).toBe(cam1.id);
    expect(before.transition).toBeNull();
    expect(before.resolvedCamera.x).toBe(cam1.x);

    // Midpoint of spatial3d flight (t = 2.5s): exact 50% interpolation of position, rotation & FOV
    const midFlight = evaluateCameraStateAtTime(project, 2.5);
    expect(midFlight.activeCameraId).toBe(cam2.id);
    expect(midFlight.transition?.type).toBe('spatial3d');
    expect(midFlight.transition?.easedProgress).toBeCloseTo(0.5, 5);
    expect(midFlight.resolvedCamera.x).toBeCloseTo((cam1.x + cam2.x) * 0.5, 4);
    expect(midFlight.resolvedCamera.y).toBeCloseTo((cam1.y + cam2.y) * 0.5, 4);
    expect(midFlight.resolvedCamera.z).toBeCloseTo((cam1.z + cam2.z) * 0.5, 4);
    expect(midFlight.resolvedCamera.ry).toBeCloseTo(22.5, 4);
    expect(midFlight.resolvedCamera.fov).toBeCloseTo((cam1.fov + cam2.fov) * 0.5, 4);

    // After transition ends (t = 3.5s): settled on Camera 2
    const afterFlight = evaluateCameraStateAtTime(project, 3.5);
    expect(afterFlight.activeCameraId).toBe(cam2.id);
    expect(afterFlight.transition).toBeNull();
    expect(afterFlight.resolvedCamera.x).toBe(cam2.x);

    // Instant Cut: zero transition at t = 2.0s
    clip2.transitionIn.type = 'cut';
    const atCut = evaluateCameraStateAtTime(project, 2.0);
    expect(atCut.activeCameraId).toBe(cam2.id);
    expect(atCut.transition).toBeNull();
    expect(atCut.resolvedCamera.id).toBe(cam2.id);

    // All 7 multi-pass FBO transition types
    const fboTypes = [
      'crossfade',
      'slide',
      'push',
      'wipe',
      'zoomBlur',
      'dipToBlack',
      'dipToWhite',
    ] as const;
    for (const tType of fboTypes) {
      clip2.transitionIn.type = tType;
      clip2.transitionIn.direction = 'right';
      const evalMid = evaluateCameraStateAtTime(project, 2.5);
      expect(evalMid.transition).not.toBeNull();
      expect(evalMid.transition?.type).toBe(tType);
      expect(evalMid.transition?.fromCameraId).toBe(cam1.id);
      expect(evalMid.transition?.toCameraId).toBe(cam2.id);
      expect(evalMid.transition?.easedProgress).toBeCloseTo(0.5, 5);
      expect(evalMid.transition?.direction).toBe('right');
    }
  });

  it('supports Camera CRUD with Undo/Redo, Orbit Free-View camera construction, and 3D frustum line geometry', () => {
    const store = useProjectStore.getState();
    store.newProject('Camera CRUD Test');

    const cam2Id = useProjectStore
      .getState()
      .addCameraNode('Rear Cam', { z: -1000, ry: 180 });
    expect(Object.keys(useProjectStore.getState().project.cameras)).toHaveLength(2);

    // Update camera inside coalesced transaction & verify single-step Undo
    useProjectStore.getState().beginTransaction('cam_move');
    useProjectStore.getState().updateCameraNode(cam2Id, { x: 1100, fov: 65 });
    useProjectStore.getState().updateCameraNode(cam2Id, { x: 1250, fov: 72 });
    useProjectStore.getState().endTransaction();
    expect(useProjectStore.getState().project.cameras[cam2Id].x).toBe(1250);
    expect(useProjectStore.getState().project.cameras[cam2Id].fov).toBe(72);

    useProjectStore.getState().undo();
    expect(useProjectStore.getState().project.cameras[cam2Id].x).toBe(960);

    // Add clip referencing cam2Id, then delete cam2Id -> clip cleanly remaps to remaining camera
    const clipId = useProjectStore.getState().addCameraClip(cam2Id, {
      startTime: 1,
      duration: 2,
      transitionType: 'wipe',
      transitionDuration: 0.5,
    });
    expect(useProjectStore.getState().deleteCameraNode(cam2Id)).toBe(true);
    const clipAfter = useProjectStore.getState().project.clips[clipId];
    expect(clipAfter?.kind === 'camera' && clipAfter.cameraId).toBe('cam_main');

    // Cannot delete the final remaining camera
    expect(useProjectStore.getState().deleteCameraNode('cam_main')).toBe(false);

    // Free View Orbit Camera & Frustum Wireframe verification
    const orbitRear = buildOrbitCameraNode({
      ...createDefaultFreeViewState(1920, 1080),
      yaw: 180,
      pitch: 0,
      distance: 1000,
    });
    expect(orbitRear.z).toBeCloseTo(-1000, 3);
    expect(orbitRear.ry).toBe(180);

    const frustumVerts = buildCameraFrustumLineSegments(
      useProjectStore.getState().project.cameras['cam_main'],
      1920,
      1080,
    );
    expect(frustumVerts.length).toBe(18 * 6); // 18 line segments * 2 points * 3 coords
    expect(frustumVerts.every((n) => Number.isFinite(n))).toBe(true);
  });
});
