import { beforeEach, describe, expect, it } from 'vitest';
import { useProjectStore } from '@renderer/store/projectStore';
import { computeWorldMat2D } from '@shared/math/geometry';
import { BUILTIN_MATERIAL_PRESETS } from '@shared/schema/presets';

describe('Zustand + Immer Command History (Undo/Redo, Coalescing, Hierarchy, Presets)', () => {
  beforeEach(() => {
    useProjectStore.getState().newProject('Unit Test Project');
    useProjectStore.getState().setUserPresets([]);
  });

  it('records atomic Undo/Redo for object creation and coalesces continuous drag/scrub transactions', () => {
    const store = useProjectStore.getState();
    const shapeId = store.addShape({
      primitive: 'roundedRect',
      x: 400,
      y: 300,
      glassEnabled: true,
    });

    expect(useProjectStore.getState().project.objects[shapeId]).toBeDefined();
    expect(useProjectStore.getState().past).toHaveLength(1);

    // Simulate a 15-step continuous scrub drag under one transaction key
    useProjectStore.getState().beginTransaction('scrub_tx_1');
    for (let i = 1; i <= 15; i++) {
      useProjectStore
        .getState()
        .updateObjectTransform(shapeId, { x: 400 + i * 10 });
    }
    useProjectStore.getState().endTransaction();

    // Entire 15-step drag must be coalesced into 1 single Undo step (total past = 2)
    expect(useProjectStore.getState().past).toHaveLength(2);
    expect(
      useProjectStore.getState().project.objects[shapeId].transform.x,
    ).toBe(550);

    // Single Undo brings x straight back from 550 -> 400!
    expect(useProjectStore.getState().undo()).toBe(true);
    expect(
      useProjectStore.getState().project.objects[shapeId].transform.x,
    ).toBe(400);

    // Single Redo restores x back to 550!
    expect(useProjectStore.getState().redo()).toBe(true);
    expect(
      useProjectStore.getState().project.objects[shapeId].transform.x,
    ).toBe(550);

    // Undo twice removes the created shape and its timeline clip completely
    useProjectStore.getState().undo();
    useProjectStore.getState().undo();
    expect(useProjectStore.getState().project.objects[shapeId]).toBeUndefined();
    expect(Object.keys(useProjectStore.getState().project.clips)).toHaveLength(0);
  });

  it('preserves world visual coordinates when reparenting into a container and blocks circular cycles', () => {
    const containerId = useProjectStore.getState().addContainer({
      x: 960,
      y: 540,
      width: 600,
      height: 400,
    });
    const childId = useProjectStore.getState().addShape({
      x: 1060,
      y: 490,
      width: 120,
      height: 120,
    });

    const ok = useProjectStore.getState().reparentObject(childId, containerId);
    expect(ok).toBe(true);

    const afterObjects = useProjectStore.getState().project.objects;
    expect(afterObjects[childId].parentId).toBe(containerId);
    // Local coordinate relative to container center (960, 540) must be (+100, -50)
    expect(afterObjects[childId].transform.x).toBeCloseTo(100, 2);
    expect(afterObjects[childId].transform.y).toBeCloseTo(-50, 2);

    // World position remains unchanged at (1060, 490)
    const world = computeWorldMat2D(childId, afterObjects);
    expect(world.tx).toBeCloseTo(1060, 2);
    expect(world.ty).toBeCloseTo(490, 2);

    // Attempting to make parent a child of its own descendant must be rejected
    const cycleAttempt = useProjectStore
      .getState()
      .reparentObject(containerId, childId);
    expect(cycleAttempt).toBe(false);

    // Cascade delete of parent container removes child too, and Undo restores both!
    useProjectStore.getState().deleteObjects([containerId]);
    expect(
      useProjectStore.getState().project.objects[containerId],
    ).toBeUndefined();
    expect(useProjectStore.getState().project.objects[childId]).toBeUndefined();

    useProjectStore.getState().undo();
    expect(
      useProjectStore.getState().project.objects[containerId],
    ).toBeDefined();
    expect(useProjectStore.getState().project.objects[childId]).toBeDefined();
  });

  it('saves custom Liquid Glass presets and reuses them across a brand-new project', () => {
    const id1 = useProjectStore.getState().addShape({ glassEnabled: true });
    useProjectStore
      .getState()
      .applyPresetToObjects([id1], BUILTIN_MATERIAL_PRESETS[2].id); // Dark Glass
    useProjectStore.getState().updateObjectMaterial(id1, {
      glass: { backdropBlur: 54, refractionStrength: 0.88 },
    });

    const savedPreset = useProjectStore
      .getState()
      .saveCustomPreset(
        'Neon Sapphire Glass',
        useProjectStore.getState().project.objects[id1].material,
      );

    expect(savedPreset.builtIn).toBe(false);
    expect(savedPreset.material.glass.backdropBlur).toBe(54);

    // Create a brand new project and apply the saved user preset to a new object
    useProjectStore.getState().newProject('Second Project');
    const id2 = useProjectStore.getState().addShape({ glassEnabled: false });
    useProjectStore.getState().applyPresetToObjects([id2], savedPreset.id);

    const targetMat = useProjectStore.getState().project.objects[id2].material;
    expect(targetMat.glass.enabled).toBe(true);
    expect(targetMat.glass.backdropBlur).toBe(54);
    expect(targetMat.glass.refractionStrength).toBe(0.88);
  });
});
