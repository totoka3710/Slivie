import { describe, expect, it } from 'vitest';
import {
  createContainerObject,
  createDefaultProject,
  createShapeObject,
  validateProject,
} from '@shared/schema/project';
import {
  computeCanvasSnap,
  computeObjectWorldAABB,
  computeWorldMat2D,
  computeWorldZ,
  formatTimelineTime,
  hitTestObjectAtCanvasPoint,
} from '@shared/math/geometry';

describe('Project Schema & Geometry / Snapping Engine', () => {
  it('creates a valid default project at 1920x1080 @ 60fps and validates via Zod', () => {
    const project = createDefaultProject('Phase 1 Schema Test');
    expect(project.schemaVersion).toBe('1.0.0');
    expect(project.settings.width).toBe(1920);
    expect(project.settings.height).toBe(1080);
    expect(project.settings.fps).toBe(60);

    const validated = validateProject(JSON.parse(JSON.stringify(project)));
    expect(validated.meta.name).toBe('Phase 1 Schema Test');
  });

  it('rejects invalid schema payloads', () => {
    expect(() =>
      validateProject({
        schemaVersion: '0.0.1',
        meta: {},
      }),
    ).toThrow();
  });

  it('propagates 2D/3D world transforms through parent-child container hierarchy', () => {
    const parent = createContainerObject({
      id: 'cnt_parent',
      x: 500,
      y: 400,
      width: 600,
      height: 400,
    });
    parent.transform.scaleX = 2;
    parent.transform.scaleY = 2;
    parent.transform.z = 50;

    const child = createShapeObject({
      id: 'shp_child',
      parentId: parent.id,
      x: 100,
      y: -50,
      width: 120,
      height: 80,
    });
    child.transform.z = 25;

    const objects = {
      [parent.id]: parent,
      [child.id]: child,
    };

    const childWorld = computeWorldMat2D(child.id, objects);
    // Parent at (500, 400) with scale 2 => child local (100, -50) maps to (500 + 200, 400 - 100) = (700, 300)
    expect(childWorld.tx).toBeCloseTo(700, 4);
    expect(childWorld.ty).toBeCloseTo(300, 4);

    const worldZ = computeWorldZ(child.id, objects);
    expect(worldZ).toBe(75);

    const aabb = computeObjectWorldAABB(child, objects);
    expect(aabb.width).toBeCloseTo(240, 4);
    expect(aabb.height).toBeCloseTo(160, 4);
    expect(hitTestObjectAtCanvasPoint(child, objects, 700, 300)).toBe(true);
    expect(hitTestObjectAtCanvasPoint(child, objects, 100, 100)).toBe(false);
  });

  it('snaps to canvas center, sibling edges, equal spacing, and disables snapping when Alt is held', () => {
    const boxA = createShapeObject({
      id: 'a',
      x: 300,
      y: 540,
      width: 100,
      height: 100,
    });
    const boxB = createShapeObject({
      id: 'b',
      x: 500,
      y: 540,
      width: 100,
      height: 100,
    });
    // Gap between boxA (maxX=350) and boxB (minX=450) is 100px.
    // Equal-spacing candidate to the right of boxB (maxX=550) for a 100px wide object: 550 + 100 + 50 = 700!
    const objects = { a: boxA, b: boxB };

    const equalSnap = computeCanvasSnap({
      targetCenterX: 696,
      targetCenterY: 537,
      targetWidth: 100,
      targetHeight: 100,
      excludeIds: new Set(['c']),
      objects,
      canvasWidth: 1920,
      canvasHeight: 1080,
      guides: [],
      showGuides: true,
      showGrid: false,
      gridSize: 60,
      thresholdPx: 8,
      disableSnap: false,
    });

    expect(equalSnap.x).toBe(700);
    expect(equalSnap.y).toBe(540);
    expect(equalSnap.activeGuides.length).toBeGreaterThanOrEqual(2);

    // Alt held -> disableSnap = true -> raw coordinates preserved without snapping
    const unsnapped = computeCanvasSnap({
      targetCenterX: 696,
      targetCenterY: 537,
      targetWidth: 100,
      targetHeight: 100,
      excludeIds: new Set(['c']),
      objects,
      canvasWidth: 1920,
      canvasHeight: 1080,
      guides: [],
      showGuides: true,
      showGrid: false,
      gridSize: 60,
      thresholdPx: 8,
      disableSnap: true,
    });

    expect(unsnapped.x).toBe(696);
    expect(unsnapped.y).toBe(537);
    expect(unsnapped.activeGuides).toHaveLength(0);
  });

  it('formats timecode accurately in both seconds and frames display formats', () => {
    expect(formatTimelineTime(1.5, 60, 'seconds')).toBe('00:01.50');
    expect(formatTimelineTime(1.5, 60, 'frames')).toBe('00:01:30');
    expect(formatTimelineTime(65.25, 60, 'frames')).toBe('01:05:15');
  });
});
