import { create } from 'zustand';
import {
  applyPatches,
  enablePatches,
  Patch,
  produceWithPatches,
} from 'immer';
import {
  ActionPoint,
  AssetRecord,
  computeWorldMat2DFromProject,
} from './storeHelpers';
import {
  createContainerObject,
  createDefaultProject,
  createId,
  createImageObject,
  createShapeObject,
  createTrack,
  FillSpec,
  GlassSpec,
  GuideLine,
  MaterialPreset,
  MaterialSpec,
  ObjectClip,
  ProjectSettings,
  SceneObject,
  ShapePrimitive,
  SlivieProject,
  StrokeSpec,
  TimelineTrack,
  Transform3D,
} from '@shared/schema/project';
import {
  applyPresetToMaterial,
  BUILTIN_MATERIAL_PRESETS,
  createCustomPresetFromMaterial,
} from '@shared/schema/presets';
import {
  AssetAvailabilityInfo,
  ProjectSourceFormat,
} from '@shared/ipc/channels';
import { invertMat2D, transformPoint2D } from '@shared/math/geometry';

enablePatches();

export interface HistoryEntry {
  id: string;
  label: string;
  transactionKey?: string;
  timestamp: number;
  patches: Patch[];
  inversePatches: Patch[];
}

export interface ProjectStoreState {
  project: SlivieProject;
  currentFilePath: string | null;
  sourceFormat: ProjectSourceFormat;
  isDirty: boolean;

  // Undo / Redo stacks
  past: HistoryEntry[];
  future: HistoryEntry[];
  activeTransactionKey: string | null;

  // Asset availability map (online/offline + resolved dataUrl/fileUrl)
  assetStatuses: Record<string, AssetAvailabilityInfo>;

  // Global user presets ("My Presets" shared across projects)
  userPresets: MaterialPreset[];

  // Lifecycle actions
  newProject: (name?: string) => void;
  loadProjectFromDisk: (params: {
    project: SlivieProject;
    filePath: string | null;
    format: ProjectSourceFormat;
    assetStatuses?: Record<string, AssetAvailabilityInfo>;
  }) => void;
  markProjectSaved: (params: {
    filePath: string;
    format: 'slv' | 'slvz';
    updatedProject?: SlivieProject;
  }) => void;
  replaceProjectFromSync: (
    project: SlivieProject,
    assetStatuses: Record<string, AssetAvailabilityInfo>,
    userPresets: MaterialPreset[],
    sourceFormat: ProjectSourceFormat,
    currentFilePath: string | null,
    isDirty: boolean,
    past: HistoryEntry[],
    future: HistoryEntry[],
  ) => void;

  // Transaction & Undo / Redo
  beginTransaction: (key: string) => void;
  endTransaction: () => void;
  mutateProject: (
    label: string,
    recipe: (draft: SlivieProject) => void,
    transactionKey?: string,
  ) => void;
  undo: () => boolean;
  redo: () => boolean;

  // Project settings & guides
  setProjectName: (name: string) => void;
  updateSettings: (
    patch: Partial<ProjectSettings>,
    transactionKey?: string,
  ) => void;
  setBackgroundFill: (fill: FillSpec, transactionKey?: string) => void;
  addGuide: (orientation: 'horizontal' | 'vertical', position: number) => string;
  updateGuide: (id: string, position: number, transactionKey?: string) => void;
  removeGuide: (id: string) => void;
  clearGuides: () => void;

  // Scene objects & hierarchy
  addShape: (params?: {
    primitive?: ShapePrimitive;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    glassEnabled?: boolean;
    color?: string;
    name?: string;
    parentId?: string | null;
    trackId?: string;
  }) => string;
  addContainer: (params?: {
    primitive?: 'rect' | 'roundedRect' | 'ellipse';
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    clipContent?: boolean;
    glassEnabled?: boolean;
    name?: string;
    parentId?: string | null;
    trackId?: string;
  }) => string;
  addImageObjectFromAsset: (
    assetId: string,
    options?: { x?: number; y?: number; parentId?: string | null; trackId?: string },
  ) => string | null;
  duplicateObjects: (objectIds: string[]) => string[];
  deleteObjects: (objectIds: string[]) => void;
  updateObjectMeta: (
    objectId: string,
    patch: Partial<
      Pick<
        SceneObject,
        'name' | 'visible' | 'locked' | 'space' | 'clipContent' | 'render3d'
      >
    >,
  ) => void;
  updateShapeProps: (
    objectId: string,
    patch: {
      primitive?: ShapePrimitive;
      cornerRadius?: number;
      sides?: number;
      innerRadius?: number;
    },
    transactionKey?: string,
  ) => void;
  updateImageProps: (
    objectId: string,
    patch: {
      cornerRadius?: number;
      brightness?: number;
      contrast?: number;
      saturation?: number;
      grayscale?: number;
    },
    transactionKey?: string,
  ) => void;
  updateObjectTransform: (
    objectId: string,
    patch: Partial<Transform3D>,
    transactionKey?: string,
  ) => void;
  updateObjectMaterial: (
    objectId: string,
    patch: {
      fill?: FillSpec;
      opacity?: number;
      stroke?: Partial<StrokeSpec>;
      glass?: Partial<GlassSpec>;
    },
    transactionKey?: string,
  ) => void;
  reparentObject: (objectId: string, newParentId: string | null) => boolean;

  // Material presets
  setUserPresets: (presets: MaterialPreset[]) => void;
  applyPresetToObjects: (objectIds: string[], presetId: string) => void;
  saveCustomPreset: (name: string, material: MaterialSpec) => MaterialPreset;
  deleteCustomPreset: (presetId: string) => void;

  // Assets & Media Offline Relink
  registerImportedAssets: (
    items: Array<{ record: AssetRecord; status: AssetAvailabilityInfo }>,
    placeOnCanvas?: boolean,
  ) => string[];
  setAssetStatuses: (statuses: Record<string, AssetAvailabilityInfo>) => void;
  applyRelinkedAssets: (
    updatedAssets: Record<string, AssetRecord>,
    statuses: Record<string, AssetAvailabilityInfo>,
  ) => void;
  simulateAssetOfflineForPathChange: (assetId: string, brokenPath: string) => void;

  // Tracks, Clips & Action Points
  addTrack: (name?: string) => string;
  removeTrack: (trackId: string) => void;
  updateTrack: (
    trackId: string,
    patch: Partial< Omit<TimelineTrack, 'id'> >,
  ) => void;
  reorderTrack: (trackId: string, targetIndex: number) => void;
  updateClipTiming: (
    clipId: string,
    patch: { startTime?: number; duration?: number; trackId?: string },
    transactionKey?: string,
  ) => void;
  addActionPoint: (time: number, name?: string) => string;
  updateActionPoint: (
    apId: string,
    patch: Partial<Omit<ActionPoint, 'id'>>,
    transactionKey?: string,
  ) => void;
  removeActionPoint: (apId: string) => void;
}

const MAX_HISTORY = 150;

function isDescendantOf(
  candidateParentId: string | null,
  targetObjectId: string,
  objects: Record<string, SceneObject>,
): boolean {
  let curr = candidateParentId;
  const seen = new Set<string>();
  while (curr) {
    if (curr === targetObjectId) return true;
    if (seen.has(curr)) return true;
    seen.add(curr);
    curr = objects[curr]?.parentId ?? null;
  }
  return false;
}

function collectSubtreeIds(
  rootIds: string[],
  objects: Record<string, SceneObject>,
): Set<string> {
  const toDelete = new Set<string>(rootIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const obj of Object.values(objects)) {
      if (obj.parentId && toDelete.has(obj.parentId) && !toDelete.has(obj.id)) {
        toDelete.add(obj.id);
        changed = true;
      }
    }
  }
  return toDelete;
}

export function createInitialDemoScene(): SlivieProject {
  const project = createDefaultProject('Untitled Project');

  // Place a vivid backdrop shape + a Liquid Glass foreground card so the user immediately sees real WebGL2 multi-layer refraction on launch
  const backdropCircle = createShapeObject({
    id: 'obj_demo_orb',
    name: 'Accent Gradient Orb',
    primitive: 'ellipse',
    x: 820,
    y: 490,
    width: 440,
    height: 440,
    glassEnabled: false,
  });
  backdropCircle.material.fill = {
    type: 'linearGradient',
    angle: 45,
    stops: [
      { offset: 0, color: '#f43f5e', opacity: 1 },
      { offset: 0.5, color: '#f59e0b', opacity: 1 },
      { offset: 1, color: '#38bdf8', opacity: 1 },
    ],
  };

  const accentStar = createShapeObject({
    id: 'obj_demo_star',
    name: 'Secondary Accent',
    primitive: 'star',
    x: 1130,
    y: 600,
    width: 300,
    height: 300,
    color: '#22d3ee',
    glassEnabled: false,
  });

  const glassCard = createShapeObject({
    id: 'obj_demo_glass',
    name: 'Liquid Glass Hero Card',
    primitive: 'roundedRect',
    x: 960,
    y: 540,
    width: 660,
    height: 360,
    cornerRadius: 36,
    glassEnabled: true,
  });
  glassCard.material = applyPresetToMaterial(
    glassCard.material,
    BUILTIN_MATERIAL_PRESETS[0],
  );

  project.objects[backdropCircle.id] = backdropCircle;
  project.objects[accentStar.id] = accentStar;
  project.objects[glassCard.id] = glassCard;

  const clipGlass: ObjectClip = {
    id: 'clp_demo_glass',
    kind: 'object',
    trackId: 'trk_1',
    objectId: glassCard.id,
    startTime: 0,
    duration: project.settings.duration,
  };
  const clipStar: ObjectClip = {
    id: 'clp_demo_star',
    kind: 'object',
    trackId: 'trk_2',
    objectId: accentStar.id,
    startTime: 0,
    duration: project.settings.duration,
  };
  const clipOrb: ObjectClip = {
    id: 'clp_demo_orb',
    kind: 'object',
    trackId: 'trk_3',
    objectId: backdropCircle.id,
    startTime: 0,
    duration: project.settings.duration,
  };

  project.clips[clipGlass.id] = clipGlass;
  project.clips[clipStar.id] = clipStar;
  project.clips[clipOrb.id] = clipOrb;

  return project;
}

export const useProjectStore = create<ProjectStoreState>((set, get) => ({
  project: createInitialDemoScene(),
  currentFilePath: null,
  sourceFormat: 'unsaved',
  isDirty: false,
  past: [],
  future: [],
  activeTransactionKey: null,
  assetStatuses: {},
  userPresets: [],

  newProject: (name = 'Untitled Project') => {
    set({
      project: createDefaultProject(name),
      currentFilePath: null,
      sourceFormat: 'unsaved',
      isDirty: false,
      past: [],
      future: [],
      activeTransactionKey: null,
      assetStatuses: {},
    });
  },

  loadProjectFromDisk: ({ project, filePath, format, assetStatuses }) => {
    set({
      project,
      currentFilePath: filePath,
      sourceFormat: format,
      isDirty: false,
      past: [],
      future: [],
      activeTransactionKey: null,
      assetStatuses: assetStatuses ?? {},
    });
  },

  markProjectSaved: ({ filePath, format, updatedProject }) => {
    set((state) => ({
      project: updatedProject ?? state.project,
      currentFilePath: filePath,
      sourceFormat: format,
      isDirty: false,
    }));
  },

  replaceProjectFromSync: (
    project,
    assetStatuses,
    userPresets,
    sourceFormat,
    currentFilePath,
    isDirty,
    past,
    future,
  ) => {
    set({
      project,
      assetStatuses,
      userPresets,
      sourceFormat,
      currentFilePath,
      isDirty,
      past,
      future,
    });
  },

  beginTransaction: (key: string) => {
    set({ activeTransactionKey: key });
  },

  endTransaction: () => {
    set({ activeTransactionKey: null });
  },

  mutateProject: (label, recipe, explicitTxKey) => {
    const state = get();
    const txKey = explicitTxKey ?? state.activeTransactionKey ?? undefined;

    const [nextProject, patches, inversePatches] = produceWithPatches(
      state.project,
      (draft) => {
        recipe(draft);
        draft.meta.updatedAt = new Date().toISOString();
      },
    );

    if (patches.length === 0) {
      return;
    }

    let nextPast = state.past;
    const lastEntry = nextPast[nextPast.length - 1];

    if (txKey && lastEntry && lastEntry.transactionKey === txKey) {
      // Coalesce continuous scrub / drag patches into a single Undo step
      const mergedEntry: HistoryEntry = {
        ...lastEntry,
        timestamp: Date.now(),
        patches: [...lastEntry.patches, ...patches],
        inversePatches: [...inversePatches, ...lastEntry.inversePatches],
      };
      nextPast = [...nextPast.slice(0, -1), mergedEntry];
    } else {
      const entry: HistoryEntry = {
        id: createId('hst'),
        label,
        transactionKey: txKey,
        timestamp: Date.now(),
        patches,
        inversePatches,
      };
      nextPast = [...nextPast, entry].slice(-MAX_HISTORY);
    }

    set({
      project: nextProject,
      past: nextPast,
      future: [],
      isDirty: true,
    });
  },

  undo: () => {
    const state = get();
    if (state.past.length === 0) return false;
    const last = state.past[state.past.length - 1];
    const restored = applyPatches(state.project, last.inversePatches);
    set({
      project: restored,
      past: state.past.slice(0, -1),
      future: [last, ...state.future],
      activeTransactionKey: null,
      isDirty: true,
    });
    return true;
  },

  redo: () => {
    const state = get();
    if (state.future.length === 0) return false;
    const next = state.future[0];
    const reapplied = applyPatches(state.project, next.patches);
    set({
      project: reapplied,
      past: [...state.past, next],
      future: state.future.slice(1),
      activeTransactionKey: null,
      isDirty: true,
    });
    return true;
  },

  setProjectName: (name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    get().mutateProject('Rename Project', (draft) => {
      draft.meta.name = trimmed;
    });
  },

  updateSettings: (patch, txKey) => {
    get().mutateProject(
      'Update Project Settings',
      (draft) => {
        Object.assign(draft.settings, patch);
      },
      txKey,
    );
  },

  setBackgroundFill: (fill, txKey) => {
    get().mutateProject(
      'Update Canvas Background',
      (draft) => {
        draft.settings.background = structuredClone(fill);
      },
      txKey,
    );
  },

  addGuide: (orientation, position) => {
    const id = createId('gde');
    const guide: GuideLine = { id, orientation, position: Math.round(position) };
    get().mutateProject('Add Guide', (draft) => {
      draft.settings.guides.push(guide);
      draft.settings.showGuides = true;
    });
    return id;
  },

  updateGuide: (id, position, txKey) => {
    get().mutateProject(
      'Move Guide',
      (draft) => {
        const g = draft.settings.guides.find((item) => item.id === id);
        if (g) g.position = Math.round(position);
      },
      txKey,
    );
  },

  removeGuide: (id) => {
    get().mutateProject('Remove Guide', (draft) => {
      draft.settings.guides = draft.settings.guides.filter((g) => g.id !== id);
    });
  },

  clearGuides: () => {
    get().mutateProject('Clear Guides', (draft) => {
      draft.settings.guides = [];
    });
  },

  addShape: (params = {}) => {
    const state = get();
    const parentId = params.parentId ?? null;
    const defaultPos = parentId
      ? { x: 0, y: 0 }
      : {
          x: params.x ?? state.project.settings.width * 0.5,
          y: params.y ?? state.project.settings.height * 0.5,
        };
    const shape = createShapeObject({
      ...params,
      x: params.x ?? defaultPos.x,
      y: params.y ?? defaultPos.y,
      parentId,
    });
    const trackId =
      params.trackId ?? state.project.tracks[0]?.id ?? 'trk_default';

    get().mutateProject(`Add ${shape.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.objects[shape.id] = shape;
      const clipId = createId('clp');
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId: shape.id,
        startTime: 0,
        duration: draft.settings.duration,
      };
    });

    return shape.id;
  },

  addContainer: (params = {}) => {
    const state = get();
    const parentId = params.parentId ?? null;
    const defaultPos = parentId
      ? { x: 0, y: 0 }
      : {
          x: params.x ?? state.project.settings.width * 0.5,
          y: params.y ?? state.project.settings.height * 0.5,
        };
    const container = createContainerObject({
      ...params,
      x: params.x ?? defaultPos.x,
      y: params.y ?? defaultPos.y,
      parentId,
    });
    const trackId =
      params.trackId ?? state.project.tracks[0]?.id ?? 'trk_default';

    get().mutateProject(`Add ${container.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.objects[container.id] = container;
      const clipId = createId('clp');
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId: container.id,
        startTime: 0,
        duration: draft.settings.duration,
      };
    });

    return container.id;
  },

  addImageObjectFromAsset: (assetId, options = {}) => {
    const state = get();
    const asset = state.project.assets[assetId];
    if (!asset) return null;

    const maxDim = 720;
    let width = asset.width ?? 640;
    let height = asset.height ?? 360;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const parentId = options.parentId ?? null;
    const imgObj = createImageObject({
      name: asset.name,
      assetId,
      x: options.x ?? (parentId ? 0 : state.project.settings.width * 0.5),
      y: options.y ?? (parentId ? 0 : state.project.settings.height * 0.5),
      width,
      height,
      parentId,
    });

    const trackId =
      options.trackId ?? state.project.tracks[0]?.id ?? 'trk_default';

    get().mutateProject(`Place Image ${asset.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.objects[imgObj.id] = imgObj;
      const clipId = createId('clp');
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId: imgObj.id,
        startTime: 0,
        duration: draft.settings.duration,
      };
    });

    return imgObj.id;
  },

  duplicateObjects: (objectIds) => {
    const state = get();
    const validIds = objectIds.filter((id) => Boolean(state.project.objects[id]));
    if (validIds.length === 0) return [];

    const createdIds: string[] = [];
    get().mutateProject('Duplicate Objects', (draft) => {
      const idMap = new Map<string, string>();
      for (const id of validIds) {
        const orig = draft.objects[id];
        if (!orig) continue;
        const newId = createId('obj');
        idMap.set(id, newId);
        const clone = structuredClone(orig);
        clone.id = newId;
        clone.name = `${orig.name} Copy`;
        clone.transform.x += 24;
        clone.transform.y += 24;
        draft.objects[newId] = clone;
        createdIds.push(newId);

        const origClip = Object.values(draft.clips).find(
          (c) => c.kind === 'object' && c.objectId === id,
        );
        const clipId = createId('clp');
        draft.clips[clipId] = {
          id: clipId,
          kind: 'object',
          trackId: origClip?.trackId ?? draft.tracks[0]?.id ?? 'trk_1',
          objectId: newId,
          startTime: origClip?.startTime ?? 0,
          duration: origClip?.duration ?? draft.settings.duration,
        };
      }
      // Remap internal parent relationships if parent & child were duplicated together
      for (const [, newId] of idMap) {
        const cloned = draft.objects[newId];
        if (cloned.parentId && idMap.has(cloned.parentId)) {
          cloned.parentId = idMap.get(cloned.parentId) ?? cloned.parentId;
          cloned.transform.x -= 24;
          cloned.transform.y -= 24;
        }
      }
    });
    return createdIds;
  },

  deleteObjects: (objectIds) => {
    if (objectIds.length === 0) return;
    get().mutateProject('Delete Objects', (draft) => {
      const allToDelete = collectSubtreeIds(objectIds, draft.objects);
      for (const id of allToDelete) {
        delete draft.objects[id];
      }
      for (const [clipId, clip] of Object.entries(draft.clips)) {
        if (clip.kind === 'object' && allToDelete.has(clip.objectId)) {
          delete draft.clips[clipId];
        } else if (clip.kind === 'animation') {
          clip.targetObjectIds = clip.targetObjectIds.filter(
            (tid) => !allToDelete.has(tid),
          );
        }
      }
    });
  },

  updateObjectMeta: (objectId, patch) => {
    get().mutateProject('Update Object Properties', (draft) => {
      const obj = draft.objects[objectId];
      if (!obj) return;
      if (patch.name !== undefined) obj.name = patch.name;
      if (patch.visible !== undefined) obj.visible = patch.visible;
      if (patch.locked !== undefined) obj.locked = patch.locked;
      if (patch.space !== undefined) obj.space = patch.space;
      if (patch.clipContent !== undefined) obj.clipContent = patch.clipContent;
      if (patch.render3d !== undefined) {
        obj.render3d = { ...obj.render3d, ...patch.render3d };
      }
    });
  },

  updateShapeProps: (objectId, patch, txKey) => {
    get().mutateProject(
      'Update Shape Geometry',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj) return;
        if (obj.type === 'shape') {
          if (patch.primitive !== undefined) obj.primitive = patch.primitive;
          if (patch.cornerRadius !== undefined) {
            obj.cornerRadius = Math.max(0, patch.cornerRadius);
          }
          if (patch.sides !== undefined) {
            obj.sides = Math.max(3, Math.min(24, Math.round(patch.sides)));
          }
          if (patch.innerRadius !== undefined) {
            obj.innerRadius = Math.max(0.05, Math.min(0.95, patch.innerRadius));
          }
        } else if (obj.type === 'container') {
          if (
            patch.primitive === 'rect' ||
            patch.primitive === 'roundedRect' ||
            patch.primitive === 'ellipse'
          ) {
            obj.primitive = patch.primitive;
          }
          if (patch.cornerRadius !== undefined) {
            obj.cornerRadius = Math.max(0, patch.cornerRadius);
          }
        }
      },
      txKey,
    );
  },

  updateImageProps: (objectId, patch, txKey) => {
    get().mutateProject(
      'Update Image Properties',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj || obj.type !== 'image') return;
        if (patch.cornerRadius !== undefined) {
          obj.cornerRadius = Math.max(0, patch.cornerRadius);
        }
        if (patch.brightness !== undefined) obj.grading.brightness = patch.brightness;
        if (patch.contrast !== undefined) obj.grading.contrast = patch.contrast;
        if (patch.saturation !== undefined) obj.grading.saturation = patch.saturation;
        if (patch.grayscale !== undefined) obj.grading.grayscale = patch.grayscale;
      },
      txKey,
    );
  },

  updateObjectTransform: (objectId, patch, txKey) => {
    get().mutateProject(
      'Transform Object',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj || obj.locked) return;
        Object.assign(obj.transform, patch);
        obj.transform.width = Math.max(2, obj.transform.width);
        obj.transform.height = Math.max(2, obj.transform.height);
      },
      txKey,
    );
  },

  updateObjectMaterial: (objectId, patch, txKey) => {
    get().mutateProject(
      'Update Material',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj) return;
        if (patch.fill !== undefined) {
          obj.material.fill = structuredClone(patch.fill);
        }
        if (patch.opacity !== undefined) {
          obj.material.opacity = Math.max(0, Math.min(1, patch.opacity));
        }
        if (patch.stroke !== undefined) {
          Object.assign(obj.material.stroke, patch.stroke);
        }
        if (patch.glass !== undefined) {
          Object.assign(obj.material.glass, patch.glass);
        }
      },
      txKey,
    );
  },

  reparentObject: (objectId, newParentId) => {
    const state = get();
    const obj = state.project.objects[objectId];
    if (!obj) return false;
    if (obj.parentId === newParentId) return false;
    if (newParentId && !state.project.objects[newParentId]) return false;
    if (isDescendantOf(newParentId, objectId, state.project.objects)) {
      return false;
    }

    // Preserve visual world position when changing parent!
    const currentWorld = computeWorldMat2DFromProject(objectId, state.project);
    let nextLocalX = currentWorld.tx;
    let nextLocalY = currentWorld.ty;

    if (newParentId) {
      const parentWorld = computeWorldMat2DFromProject(newParentId, state.project);
      const invParent = invertMat2D(parentWorld);
      const localCenter = transformPoint2D(
        invParent,
        currentWorld.tx,
        currentWorld.ty,
      );
      nextLocalX = localCenter.x;
      nextLocalY = localCenter.y;
    }

    get().mutateProject('Reparent Object', (draft) => {
      const target = draft.objects[objectId];
      if (!target) return;
      target.parentId = newParentId;
      target.transform.x = Math.round(nextLocalX * 100) / 100;
      target.transform.y = Math.round(nextLocalY * 100) / 100;
    });
    return true;
  },

  setUserPresets: (presets) => {
    set({ userPresets: presets });
  },

  applyPresetToObjects: (objectIds, presetId) => {
    const state = get();
    const allPresets = [
      ...BUILTIN_MATERIAL_PRESETS,
      ...state.userPresets,
      ...state.project.materialPresets,
    ];
    const preset = allPresets.find((p) => p.id === presetId);
    if (!preset) return;

    get().mutateProject(`Apply Preset ${preset.name}`, (draft) => {
      for (const id of objectIds) {
        const obj = draft.objects[id];
        if (!obj) continue;
        obj.material = applyPresetToMaterial(obj.material, preset);
      }
    });
  },

  saveCustomPreset: (name, material) => {
    const preset = createCustomPresetFromMaterial(name, material);
    get().mutateProject(`Save Preset ${preset.name}`, (draft) => {
      draft.materialPresets.push(preset);
    });
    const nextUserPresets = [...get().userPresets, preset];
    set({ userPresets: nextUserPresets });
    if (typeof window !== 'undefined' && window.slivieApi) {
      void window.slivieApi.saveUserPresets(nextUserPresets);
    }
    return preset;
  },

  deleteCustomPreset: (presetId) => {
    get().mutateProject('Delete Custom Preset', (draft) => {
      draft.materialPresets = draft.materialPresets.filter(
        (p) => p.id !== presetId,
      );
    });
    const nextUserPresets = get().userPresets.filter((p) => p.id !== presetId);
    set({ userPresets: nextUserPresets });
    if (typeof window !== 'undefined' && window.slivieApi) {
      void window.slivieApi.saveUserPresets(nextUserPresets);
    }
  },

  registerImportedAssets: (items, placeOnCanvas = true) => {
    if (items.length === 0) return [];
    const createdObjectIds: string[] = [];

    get().mutateProject('Import Media Assets', (draft) => {
      for (const { record } of items) {
        draft.assets[record.id] = record;
        if (placeOnCanvas && record.kind === 'image') {
          const maxDim = 720;
          let width = record.width ?? 640;
          let height = record.height ?? 360;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const img = createImageObject({
            name: record.name,
            assetId: record.id,
            x: draft.settings.width * 0.5,
            y: draft.settings.height * 0.5,
            width,
            height,
          });
          draft.objects[img.id] = img;
          createdObjectIds.push(img.id);
          const clipId = createId('clp');
          draft.clips[clipId] = {
            id: clipId,
            kind: 'object',
            trackId: draft.tracks[0]?.id ?? 'trk_1',
            objectId: img.id,
            startTime: 0,
            duration: draft.settings.duration,
          };
        }
      }
    });

    set((state) => {
      const nextStatuses = { ...state.assetStatuses };
      for (const { record, status } of items) {
        nextStatuses[record.id] = status;
      }
      return { assetStatuses: nextStatuses };
    });

    return createdObjectIds;
  },

  setAssetStatuses: (statuses) => {
    set({ assetStatuses: statuses });
  },

  applyRelinkedAssets: (updatedAssets, statuses) => {
    get().mutateProject('Relink Media Assets', (draft) => {
      for (const [id, rec] of Object.entries(updatedAssets)) {
        draft.assets[id] = rec;
      }
    });
    set((state) => ({
      assetStatuses: {
        ...state.assetStatuses,
        ...statuses,
      },
    }));
  },

  simulateAssetOfflineForPathChange: (assetId, brokenPath) => {
    get().mutateProject('Update Asset Path', (draft) => {
      const rec = draft.assets[assetId];
      if (!rec) return;
      rec.absolutePath = brokenPath;
      rec.relativePath = brokenPath;
    });
    set((state) => ({
      assetStatuses: {
        ...state.assetStatuses,
        [assetId]: {
          assetId,
          online: false,
          resolvedPath: brokenPath,
        },
      },
    }));
  },

  addTrack: (name) => {
    const state = get();
    const idx = state.project.tracks.length + 1;
    const palette = ['#38bdf8', '#a78bfa', '#fb7185', '#34d399', '#fbbf24'];
    const track = createTrack({
      name: name ?? `Track ${idx}`,
      colorLabel: palette[(idx - 1) % palette.length],
    });
    get().mutateProject(`Add ${track.name}`, (draft) => {
      draft.tracks.unshift(track);
    });
    return track.id;
  },

  removeTrack: (trackId) => {
    const state = get();
    if (state.project.tracks.length <= 1) return;
    get().mutateProject('Remove Track', (draft) => {
      const idx = draft.tracks.findIndex((t) => t.id === trackId);
      if (idx === -1) return;
      draft.tracks.splice(idx, 1);
      const fallbackTrackId = draft.tracks[0]?.id;
      for (const [clipId, clip] of Object.entries(draft.clips)) {
        if (clip.trackId === trackId) {
          if (fallbackTrackId) {
            clip.trackId = fallbackTrackId;
          } else {
            delete draft.clips[clipId];
          }
        }
      }
    });
  },

  updateTrack: (trackId, patch) => {
    get().mutateProject('Update Track', (draft) => {
      const track = draft.tracks.find((t) => t.id === trackId);
      if (track) Object.assign(track, patch);
    });
  },

  reorderTrack: (trackId, targetIndex) => {
    get().mutateProject('Reorder Track', (draft) => {
      const fromIndex = draft.tracks.findIndex((t) => t.id === trackId);
      if (fromIndex === -1) return;
      const clamped = Math.max(0, Math.min(draft.tracks.length - 1, targetIndex));
      if (fromIndex === clamped) return;
      const [moved] = draft.tracks.splice(fromIndex, 1);
      draft.tracks.splice(clamped, 0, moved);
    });
  },

  updateClipTiming: (clipId, patch, txKey) => {
    get().mutateProject(
      'Adjust Clip Timing',
      (draft) => {
        const clip = draft.clips[clipId];
        if (!clip) return;
        if (patch.startTime !== undefined) {
          clip.startTime = Math.max(0, patch.startTime);
        }
        if (patch.duration !== undefined) {
          clip.duration = Math.max(0.1, patch.duration);
        }
        if (patch.trackId !== undefined && draft.tracks.some((t) => t.id === patch.trackId)) {
          clip.trackId = patch.trackId;
        }
      },
      txKey,
    );
  },

  addActionPoint: (time, name) => {
    const id = createId('ap');
    get().mutateProject('Add Action Point', (draft) => {
      const idx = draft.actionPoints.length + 1;
      draft.actionPoints.push({
        id,
        name: name ?? `AP ${idx}`,
        time: Math.max(0, Math.min(draft.settings.duration, Math.round(time * 100) / 100)),
        exportHoldSeconds: 1.5,
        exportLoopCycles: 1,
      });
      draft.actionPoints.sort((a, b) => a.time - b.time);
    });
    return id;
  },

  updateActionPoint: (apId, patch, txKey) => {
    get().mutateProject(
      'Update Action Point',
      (draft) => {
        const ap = draft.actionPoints.find((a) => a.id === apId);
        if (!ap) return;
        Object.assign(ap, patch);
        if (patch.time !== undefined) {
          ap.time = Math.max(0, Math.min(draft.settings.duration, patch.time));
          draft.actionPoints.sort((a, b) => a.time - b.time);
        }
      },
      txKey,
    );
  },

  removeActionPoint: (apId) => {
    get().mutateProject('Remove Action Point', (draft) => {
      draft.actionPoints = draft.actionPoints.filter((a) => a.id !== apId);
    });
  },
}));
