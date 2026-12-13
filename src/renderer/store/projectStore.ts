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
  AnimationClip,
  AnimationClipPreset,
  AppliedScriptEffect,
  AudioClip,
  BezierEasingSpec,
  BezierPathData,
  CameraClip,
  CameraNode,
  ChartKind,
  ChartObject,
  CodeObject,
  createAnimationClip,
  createAudioClip,
  createCameraClip,
  createChartObject,
  createCodeObject,
  createContainerObject,
  createDefaultProject,
  createId,
  createImageObject,
  createMathObject,
  createModel3DObject,
  createShapeObject,
  createTextObject,
  createTrack,
  createVideoObject,
  EasingPreset,
  FillSpec,
  GlassSpec,
  GuideLine,
  ImageObject,
  KeyframeNode,
  MaterialPreset,
  MaterialSpec,
  MathObject,
  Model3DObject,
  ObjectClip,
  ProjectSettings,
  PropertyChannel,
  SceneObject,
  ScriptRegistration,
  ShapeObject,
  ShapePrimitive,
  SlivieProject,
  StrokeSpec,
  TextObject,
  TimelineTrack,
  Transform3D,
  VideoObject,
} from '@shared/schema/project';
import {
  BooleanOperation,
  cloneBezierPath,
  createMorphPresetPath,
  MorphPresetKind,
  performBooleanOperation,
  primitiveToBezierPath,
  resolveShapeBezierPath,
} from '@renderer/engine/vector/VectorEngine';
import {
  applyPresetToMaterial,
  BUILTIN_MATERIAL_PRESETS,
  createCustomAnimationPreset,
  createCustomEasingPreset,
  createCustomPresetFromMaterial,
  instantiateAnimationClipFromPreset,
  parsePresetExchangeJson,
} from '@shared/schema/presets';
import {
  buildDefaultScriptParams,
  createScriptRegistrationFromSource,
} from '@shared/script/scriptEngine';
import {
  AssetAvailabilityInfo,
  ProjectSourceFormat,
} from '@shared/ipc/channels';
import { invertMat2D, transformPoint2D } from '@shared/math/geometry';
import { createEasingFromPreset } from '@shared/math/easing';
import {
  evaluateProjectAtTime,
  getObjectPropertyByPath,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import { findSnappedActionPoint } from '@renderer/engine/evaluator/TimelineSnap';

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
  userEasingPresets: EasingPreset[];
  userAnimationPresets: AnimationClipPreset[];

  // Lifecycle actions
  newProject: (name?: string) => void;
  loadProjectFromDisk: (params: {
    project: SlivieProject;
    filePath: string | null;
    format: ProjectSourceFormat;
    assetStatuses?: Record<string, AssetAvailabilityInfo>;
    isDirty?: boolean;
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
  addVideoObjectFromAsset: (
    assetId: string,
    options?: { x?: number; y?: number; parentId?: string | null; trackId?: string },
  ) => string | null;
  addModel3DObjectFromAsset: (
    assetId: string,
    options?: { x?: number; y?: number; z?: number; parentId?: string | null; trackId?: string },
  ) => string | null;
  addText: (params?: {
    content?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    fontSize?: number;
    color?: string;
    glassEnabled?: boolean;
    name?: string;
    parentId?: string | null;
    trackId?: string;
  }) => string;
  addMath: (params?: {
    latex?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    fontSize?: number;
    color?: string;
    glassEnabled?: boolean;
    name?: string;
    parentId?: string | null;
    trackId?: string;
  }) => string;
  addCode: (params?: {
    code?: string;
    language?: string;
    theme?: CodeObject['theme'];
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    glassEnabled?: boolean;
    name?: string;
    parentId?: string | null;
    trackId?: string;
  }) => string;
  addChart: (params?: {
    chartType?: ChartKind;
    tableData?: Array<Array<string | number>>;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    glassEnabled?: boolean;
    name?: string;
    parentId?: string | null;
    trackId?: string;
  }) => string;
  updateTextProps: (
    objectId: string,
    patch: Partial<
      Pick<
        TextObject,
        | 'content'
        | 'fontFamily'
        | 'fontSize'
        | 'fontWeight'
        | 'color'
        | 'letterSpacing'
        | 'lineHeight'
        | 'textAlign'
        | 'charAnimProgress'
        | 'charStagger'
        | 'charOffset'
        | 'charScale'
        | 'charRotate'
        | 'charOpacity'
        | 'typewriterProgress'
        | 'typewriterCursor'
        | 'countUpEnabled'
        | 'countFrom'
        | 'countTo'
        | 'countProgress'
        | 'decimals'
        | 'prefix'
        | 'suffix'
        | 'textMorphEnabled'
        | 'textMorphTarget'
        | 'textMorphProgress'
        | 'highlightLines'
        | 'dimOpacity'
        | 'dimBlur'
        | 'cornerRadius'
        | 'padding'
      >
    >,
    transactionKey?: string,
  ) => void;
  updateMathProps: (
    objectId: string,
    patch: Partial<
      Pick<
        MathObject,
        'latex' | 'color' | 'fontSize' | 'displayMode' | 'cornerRadius' | 'padding'
      >
    >,
    transactionKey?: string,
  ) => void;
  updateCodeProps: (
    objectId: string,
    patch: Partial<
      Pick<
        CodeObject,
        | 'code'
        | 'language'
        | 'theme'
        | 'showLineNumbers'
        | 'fontSize'
        | 'highlightLines'
        | 'dimOpacity'
        | 'dimBlur'
        | 'cornerRadius'
        | 'padding'
      >
    >,
    transactionKey?: string,
  ) => void;
  updateChartProps: (
    objectId: string,
    patch: Partial<
      Pick<
        ChartObject,
        | 'chartType'
        | 'tableData'
        | 'palette'
        | 'showLegend'
        | 'showGrid'
        | 'showValues'
        | 'title'
        | 'textColor'
        | 'cornerRadius'
        | 'revealProgress'
        | 'elementStagger'
        | 'revealStyle'
      >
    >,
    transactionKey?: string,
  ) => void;
  convertShapeToBezier: (objectId: string) => boolean;
  updateShapeBezierPath: (
    objectId: string,
    bezierPath: BezierPathData,
    transactionKey?: string,
  ) => void;
  setShapeMorphTargetFromPreset: (
    objectId: string,
    preset: MorphPresetKind,
  ) => boolean;
  setShapeMorphTargetFromShape: (
    objectId: string,
    sourceShapeId: string,
  ) => boolean;
  clearShapeMorphTarget: (objectId: string) => void;
  updateShapeMorphProgress: (
    objectId: string,
    progress: number,
    transactionKey?: string,
  ) => void;
  applyBooleanMerge: (
    objectIds: string[],
    operation: BooleanOperation,
  ) => string[];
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
      crop?: Partial<ImageObject['crop']>;
      brightness?: number;
      contrast?: number;
      saturation?: number;
      hue?: number;
      grayscale?: number;
      grading?: Partial<ImageObject['grading']>;
      chromaKey?: Partial<ImageObject['chromaKey']>;
    },
    transactionKey?: string,
  ) => void;
  updateVideoProps: (
    objectId: string,
    patch: Partial<
      Pick<
        VideoObject,
        | 'trimIn'
        | 'trimOut'
        | 'loop'
        | 'muted'
        | 'playbackRate'
        | 'volume'
        | 'cornerRadius'
      >
    >,
    transactionKey?: string,
  ) => void;
  updateModel3DLighting: (
    objectId: string,
    patch: Partial<Model3DObject['lighting']>,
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

  // Material, Easing & Animation presets + JSON Exchange (SPEC §6.3)
  setUserPresets: (presets: MaterialPreset[]) => void;
  setUserExtraPresets: (data: {
    easingPresets: EasingPreset[];
    animationPresets: AnimationClipPreset[];
  }) => void;
  applyPresetToObjects: (objectIds: string[], presetId: string) => void;
  saveCustomPreset: (name: string, material: MaterialSpec) => MaterialPreset;
  deleteCustomPreset: (presetId: string) => void;
  saveCustomEasingPreset: (name: string, easing: BezierEasingSpec) => EasingPreset;
  deleteCustomEasingPreset: (presetId: string) => void;
  saveCustomAnimationPreset: (name: string, clip: AnimationClip) => AnimationClipPreset;
  deleteCustomAnimationPreset: (presetId: string) => void;
  applyAnimationPresetToObjects: (
    presetId: string,
    targetObjectIds: string[],
    startTime: number,
  ) => string | null;
  importPresetJsonText: (jsonText: string) => {
    materialCount: number;
    easingCount: number;
    animationCount: number;
    names: string[];
  };

  // External Scripts (Level 2 SPEC §6.3)
  registerScriptFromSource: (params: {
    id?: string;
    sourceCode: string;
    fallbackName?: string;
    assetRecord?: AssetRecord;
    status?: AssetAvailabilityInfo;
    sourcePath?: string;
  }) => ScriptRegistration;
  removeScriptRegistration: (scriptId: string) => void;
  applyScriptToObjects: (objectIds: string[], scriptId: string) => string[];
  removeScriptEffectFromObject: (objectId: string, effectId: string) => void;
  updateScriptEffectEnabled: (
    objectId: string,
    effectId: string,
    enabled: boolean,
  ) => void;
  updateScriptEffectParam: (
    objectId: string,
    effectId: string,
    paramKey: string,
    value: number | boolean | string,
    transactionKey?: string,
  ) => void;
  resetScriptEffectParams: (objectId: string, effectId: string) => void;
  keyframeObjectPropertyAtPlayhead: (
    objectId: string,
    property: string,
    value: number | string,
    playheadTime: number,
  ) => string;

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

  // Tracks, Clips, Keyframes & Action Points
  addTrack: (name?: string) => string;
  addGroupTrack: (name?: string) => string;
  toggleTrackCollapse: (trackId: string) => void;
  setTrackParentGroup: (trackId: string, parentGroupId: string | null) => boolean;
  removeTrack: (trackId: string) => void;
  updateTrack: (
    trackId: string,
    patch: Partial<Omit<TimelineTrack, 'id'>>,
  ) => void;
  reorderTrack: (trackId: string, targetIndex: number) => void;

  addObjectClip: (
    objectId: string,
    options?: { trackId?: string; startTime?: number; duration?: number },
  ) => string | null;
  addAnimationClip: (params?: {
    trackId?: string;
    targetObjectIds?: string[];
    startTime?: number;
    duration?: number;
    staggerSeconds?: number;
    interpolationMode?: 'to' | 'by';
    byOperation?: 'add' | 'multiply';
    loopUntilNextAP?: boolean;
    byWave?: AnimationClip['byWave'];
    name?: string;
    channels?: PropertyChannel[];
  }) => string;
  updateAnimationClip: (
    clipId: string,
    patch: Partial<Omit<AnimationClip, 'id' | 'kind'>>,
    transactionKey?: string,
  ) => void;
  setAnimationClipTargets: (clipId: string, targetObjectIds: string[]) => void;
  addAnimationChannel: (
    clipId: string,
    property: string,
    playheadTime?: number,
  ) => void;
  removeAnimationChannel: (clipId: string, property: string) => void;
  upsertAnimationKeyframe: (
    clipId: string,
    property: string,
    keyframe: {
      id?: string;
      offset: number;
      value: number | string;
      fromCurrent?: boolean;
      easing?: BezierEasingSpec;
    },
    transactionKey?: string,
  ) => string;
  updateAnimationKeyframe: (
    clipId: string,
    property: string,
    keyframeId: string,
    patch: Partial<Omit<KeyframeNode, 'id'>>,
    transactionKey?: string,
  ) => void;
  removeAnimationKeyframe: (
    clipId: string,
    property: string,
    keyframeId: string,
  ) => void;
  applyEasingToClipOrKeyframe: (
    params: {
      clipId: string;
      property?: string;
      keyframeId?: string;
      easing: BezierEasingSpec;
    },
    transactionKey?: string,
  ) => void;

  addAudioClipFromAsset: (
    assetId: string,
    options?: { trackId?: string; startTime?: number; duration?: number },
  ) => string | null;
  updateAudioClip: (
    clipId: string,
    patch: Partial<Omit<AudioClip, 'id' | 'kind'>>,
    transactionKey?: string,
  ) => void;

  addCameraNode: (
    name?: string,
    initialPatch?: Partial<Omit<CameraNode, 'id' | 'name'>>,
  ) => string;
  updateCameraNode: (
    cameraId: string,
    patch: Partial<Omit<CameraNode, 'id'>>,
    transactionKey?: string,
  ) => void;
  deleteCameraNode: (cameraId: string) => boolean;
  duplicateCameraNode: (cameraId: string) => string | null;
  addCameraClip: (
    cameraId?: string,
    options?: {
      trackId?: string;
      startTime?: number;
      duration?: number;
      transitionType?: CameraClip['transitionIn']['type'];
      transitionDuration?: number;
    },
  ) => string;
  updateCameraClip: (
    clipId: string,
    patch: Partial<Omit<CameraClip, 'id' | 'kind'>>,
    transactionKey?: string,
  ) => void;

  deleteClips: (clipIds: string[]) => void;
  updateClipTiming: (
    clipId: string,
    patch: {
      startTime?: number;
      duration?: number;
      trackId?: string;
      trimIn?: number;
    },
    transactionKey?: string,
  ) => void;

  applyTransformAtPlayhead: (
    objectId: string,
    patch: Partial<Transform3D>,
    playheadTime: number,
    apSnapEnabled?: boolean,
    transactionKey?: string,
  ) => { mode: 'direct' | 'ap_keyframe'; clipId?: string; apId?: string };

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
  userEasingPresets: [],
  userAnimationPresets: [],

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

  loadProjectFromDisk: ({
    project,
    filePath,
    format,
    assetStatuses,
    isDirty = false,
  }) => {
    set({
      project,
      currentFilePath: filePath,
      sourceFormat: format,
      isDirty,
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

  addVideoObjectFromAsset: (assetId, options = {}) => {
    const state = get();
    const asset = state.project.assets[assetId];
    if (!asset) return null;

    const maxDim = 840;
    let width = asset.width ?? 720;
    let height = asset.height ?? 405;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const parentId = options.parentId ?? null;
    const vidObj = createVideoObject({
      name: asset.name,
      assetId,
      x: options.x ?? (parentId ? 0 : state.project.settings.width * 0.5),
      y: options.y ?? (parentId ? 0 : state.project.settings.height * 0.5),
      width,
      height,
      duration: asset.duration,
      parentId,
    });

    const trackId =
      options.trackId ?? state.project.tracks[0]?.id ?? 'trk_default';

    get().mutateProject(`Place Video ${asset.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.objects[vidObj.id] = vidObj;
      const clipId = createId('clp');
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId: vidObj.id,
        startTime: 0,
        duration: draft.settings.duration,
      };
    });

    return vidObj.id;
  },

  addModel3DObjectFromAsset: (assetId, options = {}) => {
    const state = get();
    const asset = state.project.assets[assetId];
    if (!asset) return null;

    const parentId = options.parentId ?? null;
    const modelObj = createModel3DObject({
      name: asset.name,
      assetId,
      x: options.x ?? (parentId ? 0 : state.project.settings.width * 0.5),
      y: options.y ?? (parentId ? 0 : state.project.settings.height * 0.5),
      z: options.z ?? 0,
      parentId,
    });

    const trackId =
      options.trackId ?? state.project.tracks[0]?.id ?? 'trk_default';

    get().mutateProject(`Place 3D Model ${asset.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.objects[modelObj.id] = modelObj;
      const clipId = createId('clp');
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId: modelObj.id,
        startTime: 0,
        duration: draft.settings.duration,
      };
    });

    return modelObj.id;
  },

  addText: (params = {}) => {
    const state = get();
    const parentId = params.parentId ?? null;
    const obj = createTextObject({
      ...params,
      x:
        params.x ?? (parentId ? 0 : state.project.settings.width * 0.5),
      y:
        params.y ?? (parentId ? 0 : state.project.settings.height * 0.5),
      parentId,
    });
    const trackId =
      params.trackId ?? state.project.tracks[0]?.id ?? 'trk_default';

    get().mutateProject(`Add ${obj.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.objects[obj.id] = obj;
      const clipId = createId('clp');
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId: obj.id,
        startTime: 0,
        duration: draft.settings.duration,
      };
    });

    return obj.id;
  },

  addMath: (params = {}) => {
    const state = get();
    const parentId = params.parentId ?? null;
    const obj = createMathObject({
      ...params,
      x:
        params.x ?? (parentId ? 0 : state.project.settings.width * 0.5),
      y:
        params.y ?? (parentId ? 0 : state.project.settings.height * 0.5),
      parentId,
    });
    const trackId =
      params.trackId ?? state.project.tracks[0]?.id ?? 'trk_default';

    get().mutateProject(`Add ${obj.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.objects[obj.id] = obj;
      const clipId = createId('clp');
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId: obj.id,
        startTime: 0,
        duration: draft.settings.duration,
      };
    });

    return obj.id;
  },

  addCode: (params = {}) => {
    const state = get();
    const parentId = params.parentId ?? null;
    const obj = createCodeObject({
      ...params,
      x:
        params.x ?? (parentId ? 0 : state.project.settings.width * 0.5),
      y:
        params.y ?? (parentId ? 0 : state.project.settings.height * 0.5),
      parentId,
    });
    const trackId =
      params.trackId ?? state.project.tracks[0]?.id ?? 'trk_default';

    get().mutateProject(`Add ${obj.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.objects[obj.id] = obj;
      const clipId = createId('clp');
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId: obj.id,
        startTime: 0,
        duration: draft.settings.duration,
      };
    });

    return obj.id;
  },

  addChart: (params = {}) => {
    const state = get();
    const parentId = params.parentId ?? null;
    const obj = createChartObject({
      ...params,
      x:
        params.x ?? (parentId ? 0 : state.project.settings.width * 0.5),
      y:
        params.y ?? (parentId ? 0 : state.project.settings.height * 0.5),
      parentId,
    });
    const trackId =
      params.trackId ?? state.project.tracks[0]?.id ?? 'trk_default';

    get().mutateProject(`Add ${obj.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.objects[obj.id] = obj;
      const clipId = createId('clp');
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId: obj.id,
        startTime: 0,
        duration: draft.settings.duration,
      };
    });

    return obj.id;
  },

  updateTextProps: (objectId, patch, txKey) => {
    get().mutateProject(
      'Update Text Properties',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj || obj.type !== 'text') return;
        if (patch.charOffset) {
          obj.charOffset = { ...obj.charOffset, ...patch.charOffset };
        }
        const { charOffset: _ignoredOffset, ...rest } = patch;
        Object.assign(obj, rest);
        obj.fontSize = Math.max(8, Math.min(400, obj.fontSize));
        obj.lineHeight = Math.max(0.8, Math.min(3.5, obj.lineHeight));
        obj.charAnimProgress = Math.max(0, Math.min(1, obj.charAnimProgress));
        obj.charStagger = Math.max(0, Math.min(0.92, obj.charStagger));
        obj.charOpacity = Math.max(0, Math.min(1, obj.charOpacity));
        obj.typewriterProgress = Math.max(0, Math.min(1, obj.typewriterProgress));
        obj.countProgress = Math.max(0, Math.min(1, obj.countProgress));
        obj.dimOpacity = Math.max(0, Math.min(1, obj.dimOpacity));
        obj.dimBlur = Math.max(0, Math.min(32, obj.dimBlur));
        if (obj.textMorphProgress !== undefined) {
          obj.textMorphProgress = Math.max(0, Math.min(1, obj.textMorphProgress));
        }
      },
      txKey,
    );
  },

  updateMathProps: (objectId, patch, txKey) => {
    get().mutateProject(
      'Update Math Properties',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj || obj.type !== 'math') return;
        Object.assign(obj, patch);
        obj.fontSize = Math.max(12, Math.min(400, obj.fontSize));
      },
      txKey,
    );
  },

  updateCodeProps: (objectId, patch, txKey) => {
    get().mutateProject(
      'Update Code Block Properties',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj || obj.type !== 'code') return;
        Object.assign(obj, patch);
        obj.fontSize = Math.max(9, Math.min(120, obj.fontSize));
        obj.dimOpacity = Math.max(0, Math.min(1, obj.dimOpacity));
        obj.dimBlur = Math.max(0, Math.min(32, obj.dimBlur));
        if (patch.theme !== undefined && obj.material.fill.type === 'solid') {
          const themeBg: Record<CodeObject['theme'], string> = {
            'dark-plus': '#1e1e1e',
            'github-light': '#f8fafc',
            monokai: '#272822',
            nord: '#2e3440',
            dracula: '#282a36',
          };
          obj.material.fill.color = themeBg[patch.theme];
        }
      },
      txKey,
    );
  },

  updateChartProps: (objectId, patch, txKey) => {
    get().mutateProject(
      'Update Chart Properties',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj || obj.type !== 'chart') return;
        if (patch.tableData !== undefined) {
          obj.tableData = structuredClone(patch.tableData);
        }
        if (patch.palette !== undefined) {
          obj.palette = [...patch.palette];
        }
        const { tableData: _td, palette: _pal, ...rest } = patch;
        Object.assign(obj, rest);
        obj.revealProgress = Math.max(0, Math.min(1, obj.revealProgress));
        obj.elementStagger = Math.max(0, Math.min(0.9, obj.elementStagger));
      },
      txKey,
    );
  },

  convertShapeToBezier: (objectId) => {
    const state = get();
    const obj = state.project.objects[objectId];
    if (!obj || obj.type !== 'shape') return false;
    if (obj.primitive === 'custom' && obj.bezierPath && obj.bezierPath.vertices.length >= 2) {
      return true;
    }
    const bezier = resolveShapeBezierPath(obj);
    get().mutateProject('Convert Shape to Editable Bezier Path', (draft) => {
      const target = draft.objects[objectId];
      if (!target || target.type !== 'shape') return;
      target.primitive = 'custom';
      target.bezierPath = cloneBezierPath(bezier);
    });
    return true;
  },

  updateShapeBezierPath: (objectId, bezierPath, txKey) => {
    get().mutateProject(
      'Edit Vector Path',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj || obj.type !== 'shape') return;
        obj.primitive = 'custom';
        obj.bezierPath = cloneBezierPath(bezierPath);
      },
      txKey,
    );
  },

  setShapeMorphTargetFromPreset: (objectId, preset) => {
    const state = get();
    const obj = state.project.objects[objectId];
    if (!obj || obj.type !== 'shape') return false;
    const targetPath = createMorphPresetPath(
      preset,
      obj.transform.width,
      obj.transform.height,
    );
    get().mutateProject(`Set Morph Target (${preset})`, (draft) => {
      const s = draft.objects[objectId];
      if (!s || s.type !== 'shape') return;
      if (!s.bezierPath) {
        s.bezierPath = primitiveToBezierPath({
          primitive: s.primitive,
          width: s.transform.width,
          height: s.transform.height,
          cornerRadius: s.cornerRadius,
          sides: s.sides,
          innerRadius: s.innerRadius,
        });
      }
      s.morphTargetPath = targetPath;
    });
    return true;
  },

  setShapeMorphTargetFromShape: (objectId, sourceShapeId) => {
    const state = get();
    const obj = state.project.objects[objectId];
    const src = state.project.objects[sourceShapeId];
    if (!obj || obj.type !== 'shape' || !src || src.type !== 'shape') {
      return false;
    }
    const targetPath = resolveShapeBezierPath(src);
    get().mutateProject(`Set Morph Target from ${src.name}`, (draft) => {
      const s = draft.objects[objectId];
      if (!s || s.type !== 'shape') return;
      if (!s.bezierPath) {
        s.bezierPath = primitiveToBezierPath({
          primitive: s.primitive,
          width: s.transform.width,
          height: s.transform.height,
          cornerRadius: s.cornerRadius,
          sides: s.sides,
          innerRadius: s.innerRadius,
        });
      }
      s.morphTargetPath = cloneBezierPath(targetPath);
    });
    return true;
  },

  clearShapeMorphTarget: (objectId) => {
    get().mutateProject('Clear Morph Target', (draft) => {
      const s = draft.objects[objectId];
      if (!s || s.type !== 'shape') return;
      delete s.morphTargetPath;
      s.morphProgress = 0;
    });
  },

  updateShapeMorphProgress: (objectId, progress, txKey) => {
    get().mutateProject(
      'Update Path Morph Progress',
      (draft) => {
        const s = draft.objects[objectId];
        if (!s || s.type !== 'shape') return;
        s.morphProgress = Math.max(0, Math.min(1, progress));
      },
      txKey,
    );
  },

  applyBooleanMerge: (objectIds, operation) => {
    const state = get();
    const shapes: ShapeObject[] = [];
    for (const id of objectIds) {
      const o = state.project.objects[id];
      if (o && o.type === 'shape') {
        shapes.push(o);
      }
    }
    if (shapes.length < 2) return [];

    const results = performBooleanOperation(
      shapes,
      state.project.objects,
      operation,
    );
    if (results.length === 0) return [];

    const primary = shapes[0];
    const sourceIdSet = new Set(shapes.map((s) => s.id));
    const opLabels: Record<BooleanOperation, string> = {
      unite: 'Union',
      subtract: 'Subtract',
      intersect: 'Intersect',
      exclude: 'Exclude',
      fragment: 'Fragment',
    };
    const createdIds: string[] = [];

    get().mutateProject(`Boolean ${opLabels[operation]}`, (draft) => {
      const primaryClip = Object.values(draft.clips).find(
        (c) => c.kind === 'object' && c.objectId === primary.id,
      );
      const trackId =
        primaryClip?.trackId ?? draft.tracks[0]?.id ?? 'trk_1';
      const startTime = primaryClip?.startTime ?? 0;
      const duration = primaryClip?.duration ?? draft.settings.duration;

      results.forEach((piece, idx) => {
        const newId = createId('obj');
        const newShape: ShapeObject = {
          ...structuredClone(primary),
          id: newId,
          name:
            results.length > 1
              ? `${opLabels[operation]} Piece ${idx + 1}`
              : `${primary.name} (${opLabels[operation]})`,
          primitive: 'custom',
          parentId: null,
          bezierPath: cloneBezierPath(piece.bezierPath),
          morphTargetPath: undefined,
          morphProgress: 0,
          transform: {
            ...primary.transform,
            x: piece.x,
            y: piece.y,
            rx: 0,
            ry: 0,
            rz: 0,
            scaleX: 1,
            scaleY: 1,
            scaleZ: 1,
            anchorX: 0.5,
            anchorY: 0.5,
            width: Math.max(2, piece.width),
            height: Math.max(2, piece.height),
          },
        };
        draft.objects[newId] = newShape;
        createdIds.push(newId);

        const clipId = createId('clp');
        draft.clips[clipId] = {
          id: clipId,
          kind: 'object',
          trackId,
          objectId: newId,
          startTime,
          duration,
        };
      });

      // Remove consumed source shapes & their object clips; remap animation targets if single merged result
      for (const sid of sourceIdSet) {
        delete draft.objects[sid];
      }
      for (const [cid, clip] of Object.entries(draft.clips)) {
        if (clip.kind === 'object' && sourceIdSet.has(clip.objectId)) {
          delete draft.clips[cid];
        } else if (clip.kind === 'animation') {
          const hadTarget = clip.targetObjectIds.some((t) => sourceIdSet.has(t));
          if (hadTarget) {
            const remaining = clip.targetObjectIds.filter(
              (t) => !sourceIdSet.has(t),
            );
            if (createdIds.length === 1) {
              remaining.push(createdIds[0]);
            }
            clip.targetObjectIds = remaining;
          }
        }
      }
    });

    return createdIds;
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
        if (patch.crop) {
          if (patch.crop.top !== undefined) {
            obj.crop.top = Math.max(0, Math.min(0.49, patch.crop.top));
          }
          if (patch.crop.right !== undefined) {
            obj.crop.right = Math.max(0, Math.min(0.49, patch.crop.right));
          }
          if (patch.crop.bottom !== undefined) {
            obj.crop.bottom = Math.max(0, Math.min(0.49, patch.crop.bottom));
          }
          if (patch.crop.left !== undefined) {
            obj.crop.left = Math.max(0, Math.min(0.49, patch.crop.left));
          }
        }
        const gradePatch = patch.grading ?? {};
        const brightness = patch.brightness ?? gradePatch.brightness;
        const contrast = patch.contrast ?? gradePatch.contrast;
        const saturation = patch.saturation ?? gradePatch.saturation;
        const hue = patch.hue ?? gradePatch.hue;
        const grayscale = patch.grayscale ?? gradePatch.grayscale;
        if (brightness !== undefined) {
          obj.grading.brightness = Math.max(-1, Math.min(1, brightness));
        }
        if (contrast !== undefined) {
          obj.grading.contrast = Math.max(0, Math.min(3, contrast));
        }
        if (saturation !== undefined) {
          obj.grading.saturation = Math.max(0, Math.min(3, saturation));
        }
        if (hue !== undefined) {
          obj.grading.hue = Math.max(-180, Math.min(180, hue));
        }
        if (grayscale !== undefined) {
          obj.grading.grayscale = Math.max(0, Math.min(1, grayscale));
        }
        if (patch.chromaKey) {
          if (patch.chromaKey.enabled !== undefined) {
            obj.chromaKey.enabled = patch.chromaKey.enabled;
          }
          if (patch.chromaKey.color !== undefined) {
            obj.chromaKey.color = patch.chromaKey.color;
          }
          if (patch.chromaKey.tolerance !== undefined) {
            obj.chromaKey.tolerance = Math.max(
              0,
              Math.min(1, patch.chromaKey.tolerance),
            );
          }
        }
      },
      txKey,
    );
  },

  updateVideoProps: (objectId, patch, txKey) => {
    get().mutateProject(
      'Update Video Properties',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj || obj.type !== 'video') return;
        if (patch.trimIn !== undefined) {
          obj.trimIn = Math.max(0, patch.trimIn);
        }
        if (patch.trimOut !== undefined) {
          obj.trimOut = Math.max(0, patch.trimOut);
        }
        if (patch.loop !== undefined) {
          obj.loop = patch.loop;
        }
        if (patch.muted !== undefined) {
          obj.muted = patch.muted;
        }
        if (patch.playbackRate !== undefined) {
          obj.playbackRate = Math.max(0.1, Math.min(8, patch.playbackRate));
        }
        if (patch.volume !== undefined) {
          obj.volume = Math.max(0, Math.min(1, patch.volume));
        }
        if (patch.cornerRadius !== undefined) {
          obj.cornerRadius = Math.max(0, patch.cornerRadius);
        }
      },
      txKey,
    );
  },

  updateModel3DLighting: (objectId, patch, txKey) => {
    get().mutateProject(
      'Update 3D Model Lighting',
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj || obj.type !== 'model3d') return;
        if (patch.ambientColor !== undefined) {
          obj.lighting.ambientColor = patch.ambientColor;
        }
        if (patch.ambientIntensity !== undefined) {
          obj.lighting.ambientIntensity = Math.max(
            0,
            Math.min(5, patch.ambientIntensity),
          );
        }
        if (patch.directionalColor !== undefined) {
          obj.lighting.directionalColor = patch.directionalColor;
        }
        if (patch.directionalIntensity !== undefined) {
          obj.lighting.directionalIntensity = Math.max(
            0,
            Math.min(5, patch.directionalIntensity),
          );
        }
        if (patch.lightAzimuth !== undefined) {
          obj.lighting.lightAzimuth = patch.lightAzimuth;
        }
        if (patch.lightElevation !== undefined) {
          obj.lighting.lightElevation = Math.max(
            -90,
            Math.min(90, patch.lightElevation),
          );
        }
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

  setUserExtraPresets: (data) => {
    set({
      userEasingPresets: data.easingPresets ?? [],
      userAnimationPresets: data.animationPresets ?? [],
    });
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

  saveCustomEasingPreset: (name, easing) => {
    const preset = createCustomEasingPreset(name, easing);
    get().mutateProject(`Save Easing Preset ${preset.name}`, (draft) => {
      if (!draft.easingPresets) draft.easingPresets = [];
      draft.easingPresets.push(preset);
    });
    const nextEasing = [...get().userEasingPresets, preset];
    set({ userEasingPresets: nextEasing });
    if (typeof window !== 'undefined' && window.slivieApi) {
      void window.slivieApi.saveUserExtraPresets({
        easingPresets: nextEasing,
        animationPresets: get().userAnimationPresets,
      });
    }
    return preset;
  },

  deleteCustomEasingPreset: (presetId) => {
    get().mutateProject('Delete Easing Preset', (draft) => {
      draft.easingPresets = (draft.easingPresets ?? []).filter(
        (p) => p.id !== presetId,
      );
    });
    const nextEasing = get().userEasingPresets.filter((p) => p.id !== presetId);
    set({ userEasingPresets: nextEasing });
    if (typeof window !== 'undefined' && window.slivieApi) {
      void window.slivieApi.saveUserExtraPresets({
        easingPresets: nextEasing,
        animationPresets: get().userAnimationPresets,
      });
    }
  },

  saveCustomAnimationPreset: (name, clip) => {
    const preset = createCustomAnimationPreset(name, clip);
    get().mutateProject(`Save Animation Preset ${preset.name}`, (draft) => {
      if (!draft.animationPresets) draft.animationPresets = [];
      draft.animationPresets.push(preset);
    });
    const nextAnim = [...get().userAnimationPresets, preset];
    set({ userAnimationPresets: nextAnim });
    if (typeof window !== 'undefined' && window.slivieApi) {
      void window.slivieApi.saveUserExtraPresets({
        easingPresets: get().userEasingPresets,
        animationPresets: nextAnim,
      });
    }
    return preset;
  },

  deleteCustomAnimationPreset: (presetId) => {
    get().mutateProject('Delete Animation Preset', (draft) => {
      draft.animationPresets = (draft.animationPresets ?? []).filter(
        (p) => p.id !== presetId,
      );
    });
    const nextAnim = get().userAnimationPresets.filter((p) => p.id !== presetId);
    set({ userAnimationPresets: nextAnim });
    if (typeof window !== 'undefined' && window.slivieApi) {
      void window.slivieApi.saveUserExtraPresets({
        easingPresets: get().userEasingPresets,
        animationPresets: nextAnim,
      });
    }
  },

  applyAnimationPresetToObjects: (presetId, targetObjectIds, startTime) => {
    const state = get();
    const pool = [
      ...(state.project.animationPresets ?? []),
      ...state.userAnimationPresets,
    ];
    const preset = pool.find((p) => p.id === presetId);
    if (!preset) return null;

    const validTargets = targetObjectIds.filter((id) =>
      Boolean(state.project.objects[id]),
    );
    const track =
      state.project.tracks.find((t) => !t.isGroup && !t.locked) ??
      state.project.tracks[0];
    const trackId = track?.id ?? 'trk_1';

    const newClip = instantiateAnimationClipFromPreset(preset, {
      trackId,
      targetObjectIds: validTargets,
      startTime,
    });

    get().mutateProject(`Apply Animation Preset ${preset.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      draft.clips[newClip.id] = newClip;
    });

    return newClip.id;
  },

  importPresetJsonText: (jsonText) => {
    const parsed = parsePresetExchangeJson(jsonText);
    const state = get();
    const existingMatIds = new Set([
      ...state.project.materialPresets.map((p) => p.id),
      ...state.userPresets.map((p) => p.id),
    ]);
    const existingEaseIds = new Set([
      ...(state.project.easingPresets ?? []).map((p) => p.id),
      ...state.userEasingPresets.map((p) => p.id),
    ]);
    const existingAnimIds = new Set([
      ...(state.project.animationPresets ?? []).map((p) => p.id),
      ...state.userAnimationPresets.map((p) => p.id),
    ]);

    const importedMats = parsed.materialPresets.map((p) =>
      existingMatIds.has(p.id) ? { ...p, id: createId('prs'), builtIn: false } : { ...p, builtIn: false },
    );
    const importedEases = parsed.easingPresets.map((p) =>
      existingEaseIds.has(p.id) ? { ...p, id: createId('epr') } : p,
    );
    const importedAnims = parsed.animationPresets.map((p) =>
      existingAnimIds.has(p.id) ? { ...p, id: createId('apr') } : p,
    );

    const names: string[] = [
      ...importedMats.map((p) => p.name),
      ...importedEases.map((p) => p.name),
      ...importedAnims.map((p) => p.name),
    ];

    if (
      importedMats.length > 0 ||
      importedEases.length > 0 ||
      importedAnims.length > 0
    ) {
      get().mutateProject(`Import Preset JSON (${parsed.file.name})`, (draft) => {
        for (const m of importedMats) {
          draft.materialPresets.push(m);
        }
        if (!draft.easingPresets) draft.easingPresets = [];
        for (const e of importedEases) {
          draft.easingPresets.push(e);
        }
        if (!draft.animationPresets) draft.animationPresets = [];
        for (const a of importedAnims) {
          draft.animationPresets.push(a);
        }
      });

      const nextUserMats = [...get().userPresets, ...importedMats];
      const nextUserEases = [...get().userEasingPresets, ...importedEases];
      const nextUserAnims = [...get().userAnimationPresets, ...importedAnims];
      set({
        userPresets: nextUserMats,
        userEasingPresets: nextUserEases,
        userAnimationPresets: nextUserAnims,
      });

      if (typeof window !== 'undefined' && window.slivieApi) {
        if (importedMats.length > 0) {
          void window.slivieApi.saveUserPresets(nextUserMats);
        }
        if (importedEases.length > 0 || importedAnims.length > 0) {
          void window.slivieApi.saveUserExtraPresets({
            easingPresets: nextUserEases,
            animationPresets: nextUserAnims,
          });
        }
      }
    }

    return {
      materialCount: importedMats.length,
      easingCount: importedEases.length,
      animationCount: importedAnims.length,
      names,
    };
  },

  registerScriptFromSource: ({
    id,
    sourceCode,
    fallbackName,
    assetRecord,
    status,
    sourcePath,
  }) => {
    const state = get();
    const existingById = id
      ? state.project.scripts.find((s) => s.id === id)
      : undefined;
    if (existingById) {
      return existingById;
    }

    const reg = createScriptRegistrationFromSource({
      id,
      sourceCode,
      fallbackName,
      assetId: assetRecord?.id,
      sourcePath,
    });

    get().mutateProject(`Load Script ${reg.name}`, (draft) => {
      if (assetRecord) {
        draft.assets[assetRecord.id] = assetRecord;
      }
      const idx = draft.scripts.findIndex((s) => s.id === reg.id);
      if (idx === -1) {
        draft.scripts.push(reg);
      } else {
        draft.scripts[idx] = reg;
      }
    });

    if (assetRecord && status) {
      set((s) => ({
        assetStatuses: {
          ...s.assetStatuses,
          [assetRecord.id]: status,
        },
      }));
    }

    return reg;
  },

  removeScriptRegistration: (scriptId) => {
    get().mutateProject('Remove Script', (draft) => {
      draft.scripts = draft.scripts.filter((s) => s.id !== scriptId);
      for (const obj of Object.values(draft.objects)) {
        obj.scriptEffects = obj.scriptEffects.filter(
          (eff) => eff.scriptId !== scriptId,
        );
      }
    });
  },

  applyScriptToObjects: (objectIds, scriptId) => {
    const state = get();
    const script = state.project.scripts.find((s) => s.id === scriptId);
    if (!script) return [];
    const createdEffectIds: string[] = [];

    get().mutateProject(`Apply Script ${script.name}`, (draft) => {
      for (const oid of objectIds) {
        const obj = draft.objects[oid];
        if (!obj) continue;
        const effect: AppliedScriptEffect = {
          id: createId('sfx'),
          scriptId: script.id,
          enabled: true,
          params: buildDefaultScriptParams(script.params),
        };
        obj.scriptEffects.push(effect);
        createdEffectIds.push(effect.id);
      }
    });

    return createdEffectIds;
  },

  removeScriptEffectFromObject: (objectId, effectId) => {
    get().mutateProject('Remove Script Effect', (draft) => {
      const obj = draft.objects[objectId];
      if (!obj) return;
      obj.scriptEffects = obj.scriptEffects.filter((e) => e.id !== effectId);
    });
  },

  updateScriptEffectEnabled: (objectId, effectId, enabled) => {
    get().mutateProject('Toggle Script Effect', (draft) => {
      const obj = draft.objects[objectId];
      if (!obj) return;
      const eff = obj.scriptEffects.find((e) => e.id === effectId);
      if (eff) eff.enabled = enabled;
    });
  },

  updateScriptEffectParam: (objectId, effectId, paramKey, value, txKey) => {
    get().mutateProject(
      `Update Script Param ${paramKey}`,
      (draft) => {
        const obj = draft.objects[objectId];
        if (!obj) return;
        const eff = obj.scriptEffects.find((e) => e.id === effectId);
        if (!eff) return;
        eff.params[paramKey] = value;
      },
      txKey,
    );
  },

  resetScriptEffectParams: (objectId, effectId) => {
    const state = get();
    const obj = state.project.objects[objectId];
    const eff = obj?.scriptEffects.find((e) => e.id === effectId);
    const script = eff
      ? state.project.scripts.find((s) => s.id === eff.scriptId)
      : undefined;
    if (!script) return;

    get().mutateProject('Reset Script Params', (draft) => {
      const targetObj = draft.objects[objectId];
      const targetEff = targetObj?.scriptEffects.find((e) => e.id === effectId);
      if (!targetEff) return;
      targetEff.params = buildDefaultScriptParams(script.params);
    });
  },

  keyframeObjectPropertyAtPlayhead: (objectId, property, value, playheadTime) => {
    const state = get();
    const obj = state.project.objects[objectId];
    if (!obj) return '';

    const defaultEasing = createEasingFromPreset('easeInOut');
    let usedClipId = '';

    get().mutateProject(`Keyframe ${property}`, (draft) => {
      // Reuse an existing To AnimationClip targeting solely this object that covers playheadTime, or create one
      let clip = Object.values(draft.clips).find(
        (c): c is AnimationClip =>
          c.kind === 'animation' &&
          c.interpolationMode === 'to' &&
          c.targetObjectIds.length === 1 &&
          c.targetObjectIds[0] === objectId &&
          playheadTime >= c.startTime - 1e-4 &&
          playheadTime <= c.startTime + c.duration + 1e-4,
      );

      if (!clip) {
        const targetTrack =
          draft.tracks.find((t) => !t.isGroup && !t.locked) ?? draft.tracks[0];
        const trackId = targetTrack?.id ?? 'trk_1';
        if (draft.tracks.length === 0) {
          draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
        }
        const start = Math.max(0, Math.round(playheadTime * 100) / 100);
        const dur = Math.min(2.0, Math.max(0.5, draft.settings.duration - start));
        clip = createAnimationClip({
          trackId,
          targetObjectIds: [objectId],
          startTime: start,
          duration: dur,
          interpolationMode: 'to',
          name: `${obj.name} Keyframes`,
          channels: [],
        });
        draft.clips[clip.id] = clip;
      }

      usedClipId = clip.id;
      const offset = Math.max(
        0,
        Math.min(
          1,
          Math.round(
            ((playheadTime - clip.startTime) / Math.max(0.05, clip.duration)) *
              1000,
          ) / 1000,
        ),
      );

      let ch = clip.channels.find((c) => c.property === property);
      if (!ch) {
        const baseVal =
          getObjectPropertyByPath(obj, property) ?? value;
        const kfs: KeyframeNode[] = [];
        if (offset > 0.02) {
          kfs.push({
            id: createId('kf'),
            offset: 0,
            value: baseVal,
            fromCurrent: true,
            easing: { ...defaultEasing },
          });
        }
        kfs.push({
          id: createId('kf'),
          offset,
          value,
          easing: { ...defaultEasing },
        });
        if (offset < 0.98) {
          kfs.push({
            id: createId('kf'),
            offset: 1,
            value,
            easing: { ...defaultEasing },
          });
        }
        ch = { property, keyframes: kfs };
        clip.channels.push(ch);
      } else {
        const existingKf = ch.keyframes.find(
          (k) => Math.abs(k.offset - offset) <= 0.02,
        );
        if (existingKf) {
          existingKf.value = value;
        } else {
          ch.keyframes.push({
            id: createId('kf'),
            offset,
            value,
            easing: { ...defaultEasing },
          });
          ch.keyframes.sort((a, b) => a.offset - b.offset);
        }
      }
    });

    return usedClipId;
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
        } else if (placeOnCanvas && record.kind === 'video') {
          const maxDim = 840;
          let width = record.width ?? 720;
          let height = record.height ?? 405;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const vid = createVideoObject({
            name: record.name,
            assetId: record.id,
            x: draft.settings.width * 0.5,
            y: draft.settings.height * 0.5,
            width,
            height,
            duration: record.duration,
          });
          draft.objects[vid.id] = vid;
          createdObjectIds.push(vid.id);
          const clipId = createId('clp');
          draft.clips[clipId] = {
            id: clipId,
            kind: 'object',
            trackId: draft.tracks[0]?.id ?? 'trk_1',
            objectId: vid.id,
            startTime: 0,
            duration: draft.settings.duration,
          };
        } else if (placeOnCanvas && record.kind === 'model3d') {
          const modelObj = createModel3DObject({
            name: record.name,
            assetId: record.id,
            x: draft.settings.width * 0.5,
            y: draft.settings.height * 0.5,
            z: 0,
          });
          draft.objects[modelObj.id] = modelObj;
          createdObjectIds.push(modelObj.id);
          const clipId = createId('clp');
          draft.clips[clipId] = {
            id: clipId,
            kind: 'object',
            trackId: draft.tracks[0]?.id ?? 'trk_1',
            objectId: modelObj.id,
            startTime: 0,
            duration: draft.settings.duration,
          };
        } else if (placeOnCanvas && record.kind === 'audio') {
          const targetTrack =
            draft.tracks.find((t) => !t.isGroup && !t.locked) ?? draft.tracks[0];
          const trackId = targetTrack?.id ?? 'trk_1';
          const clipDur = Math.min(
            draft.settings.duration,
            Math.max(0.2, record.duration ?? 4),
          );
          const audioClip = createAudioClip({
            trackId,
            assetId: record.id,
            startTime: 0,
            duration: clipDur,
          });
          draft.clips[audioClip.id] = audioClip;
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

  addGroupTrack: (name) => {
    const state = get();
    const groupCount = state.project.tracks.filter((t) => t.isGroup).length + 1;
    const folderTrack = createTrack({
      name: name ?? `Folder Group ${groupCount}`,
      colorLabel: '#f59e0b',
      isGroup: true,
    });
    get().mutateProject(`Add ${folderTrack.name}`, (draft) => {
      draft.tracks.unshift(folderTrack);
    });
    return folderTrack.id;
  },

  toggleTrackCollapse: (trackId) => {
    get().mutateProject('Toggle Folder Track Collapse', (draft) => {
      const track = draft.tracks.find((t) => t.id === trackId);
      if (track && track.isGroup) {
        track.collapsed = !track.collapsed;
      }
    });
  },

  setTrackParentGroup: (trackId, parentGroupId) => {
    const state = get();
    const target = state.project.tracks.find((t) => t.id === trackId);
    if (!target) return false;
    if (target.parentTrackId === parentGroupId) return false;

    if (parentGroupId) {
      const parent = state.project.tracks.find((t) => t.id === parentGroupId);
      if (!parent || !parent.isGroup || parent.id === trackId) return false;
      // Prevent group cycle
      let curr: string | null = parent.parentTrackId;
      const seen = new Set<string>([trackId]);
      while (curr) {
        if (seen.has(curr)) return false;
        seen.add(curr);
        curr =
          state.project.tracks.find((t) => t.id === curr)?.parentTrackId ?? null;
      }
    }

    get().mutateProject('Assign Track Folder', (draft) => {
      const trkIdx = draft.tracks.findIndex((t) => t.id === trackId);
      if (trkIdx === -1) return;
      const trk = draft.tracks[trkIdx];
      trk.parentTrackId = parentGroupId;

      if (parentGroupId) {
        const parentIdx = draft.tracks.findIndex((t) => t.id === parentGroupId);
        if (parentIdx !== -1 && trkIdx < parentIdx) {
          const [moved] = draft.tracks.splice(trkIdx, 1);
          const newParentIdx = draft.tracks.findIndex(
            (t) => t.id === parentGroupId,
          );
          draft.tracks.splice(newParentIdx + 1, 0, moved);
        }
      }
    });
    return true;
  },

  removeTrack: (trackId) => {
    const state = get();
    if (state.project.tracks.length <= 1) return;
    get().mutateProject('Remove Track', (draft) => {
      const idx = draft.tracks.findIndex((t) => t.id === trackId);
      if (idx === -1) return;
      const removed = draft.tracks[idx];
      draft.tracks.splice(idx, 1);

      for (const t of draft.tracks) {
        if (t.parentTrackId === trackId) {
          t.parentTrackId = removed.parentTrackId ?? null;
        }
      }

      const fallbackTrackId =
        draft.tracks.find((t) => !t.isGroup)?.id ?? draft.tracks[0]?.id;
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

  addObjectClip: (objectId, options = {}) => {
    const state = get();
    if (!state.project.objects[objectId]) return null;
    const clipId = createId('clp');
    const fallbackTrack =
      state.project.tracks.find((t) => !t.isGroup && !t.locked) ??
      state.project.tracks[0];
    const trackId = options.trackId ?? fallbackTrack?.id ?? 'trk_1';

    get().mutateProject('Add Object Clip', (draft) => {
      draft.clips[clipId] = {
        id: clipId,
        kind: 'object',
        trackId: draft.tracks.some((t) => t.id === trackId)
          ? trackId
          : draft.tracks[0].id,
        objectId,
        startTime: Math.max(0, options.startTime ?? 0),
        duration: Math.max(
          0.1,
          options.duration ?? draft.settings.duration,
        ),
      };
    });
    return clipId;
  },

  addAnimationClip: (params = {}) => {
    const state = get();
    const fallbackTrack =
      state.project.tracks.find((t) => !t.isGroup && !t.locked) ??
      state.project.tracks[0];
    const trackId = params.trackId ?? fallbackTrack?.id ?? 'trk_1';
    const targetIds =
      params.targetObjectIds ??
      Object.keys(state.project.objects).slice(0, 1);
    const startTime = Math.max(0, params.startTime ?? 0);
    const mode = params.interpolationMode ?? 'to';

    let initialChannels = params.channels;
    if (!initialChannels) {
      const firstObjId = targetIds[0];
      const snap = evaluateProjectAtTime(state.project, startTime);
      const startObj = firstObjId ? snap.objects[firstObjId] : undefined;
      const startX = startObj ? startObj.transform.x : 960;
      const defaultEasing = createEasingFromPreset('easeInOut');

      initialChannels = [
        {
          property: 'transform.x',
          keyframes:
            mode === 'to'
              ? [
                  {
                    id: createId('kf'),
                    offset: 0,
                    value: Math.round(startX * 100) / 100,
                    fromCurrent: true,
                    easing: { ...defaultEasing },
                  },
                  {
                    id: createId('kf'),
                    offset: 1,
                    value: Math.round((startX + 220) * 100) / 100,
                    easing: { ...defaultEasing },
                  },
                ]
              : [
                  {
                    id: createId('kf'),
                    offset: 0,
                    value: params.byOperation === 'multiply' ? 1 : 0,
                    easing: { ...defaultEasing },
                  },
                  {
                    id: createId('kf'),
                    offset: 1,
                    value: params.byOperation === 'multiply' ? 1.4 : 120,
                    easing: { ...defaultEasing },
                  },
                ],
        },
      ];
    }

    const animClip = createAnimationClip({
      trackId,
      targetObjectIds: targetIds,
      startTime,
      duration: params.duration ?? 1.2,
      staggerSeconds: params.staggerSeconds ?? (targetIds.length > 1 ? 0.15 : 0),
      interpolationMode: mode,
      byOperation: params.byOperation ?? 'add',
      loopUntilNextAP: params.loopUntilNextAP ?? false,
      byWave: params.byWave,
      name: params.name,
      channels: initialChannels,
    });

    get().mutateProject(`Add ${animClip.name}`, (draft) => {
      if (draft.tracks.length === 0) {
        draft.tracks.push(createTrack({ id: trackId, name: 'Track 1' }));
      }
      if (!draft.tracks.some((t) => t.id === animClip.trackId)) {
        animClip.trackId = draft.tracks[0].id;
      }
      draft.clips[animClip.id] = animClip;
    });

    return animClip.id;
  },

  updateAnimationClip: (clipId, patch, txKey) => {
    get().mutateProject(
      'Update Animation Clip',
      (draft) => {
        const clip = draft.clips[clipId];
        if (!clip || clip.kind !== 'animation') return;
        if (patch.name !== undefined) clip.name = patch.name;
        if (patch.trackId !== undefined && draft.tracks.some((t) => t.id === patch.trackId)) {
          clip.trackId = patch.trackId;
        }
        if (patch.targetObjectIds !== undefined) {
          clip.targetObjectIds = [...patch.targetObjectIds];
        }
        if (patch.staggerSeconds !== undefined) {
          clip.staggerSeconds = Math.max(0, patch.staggerSeconds);
        }
        if (patch.startTime !== undefined) {
          clip.startTime = Math.max(0, patch.startTime);
        }
        if (patch.duration !== undefined) {
          clip.duration = Math.max(0.05, patch.duration);
        }
        if (patch.interpolationMode !== undefined) {
          clip.interpolationMode = patch.interpolationMode;
        }
        if (patch.byOperation !== undefined) {
          clip.byOperation = patch.byOperation;
        }
        if (patch.loopUntilNextAP !== undefined) {
          clip.loopUntilNextAP = patch.loopUntilNextAP;
        }
        if (patch.byWave !== undefined) {
          clip.byWave = structuredClone(patch.byWave);
        }
        if (patch.channels !== undefined) {
          clip.channels = structuredClone(patch.channels);
        }
      },
      txKey,
    );
  },

  setAnimationClipTargets: (clipId, targetObjectIds) => {
    get().mutateProject('Set Animation Targets', (draft) => {
      const clip = draft.clips[clipId];
      if (!clip || clip.kind !== 'animation') return;
      clip.targetObjectIds = Array.from(new Set(targetObjectIds)).filter((id) =>
        Boolean(draft.objects[id]),
      );
    });
  },

  addAnimationChannel: (clipId, property, playheadTime) => {
    const state = get();
    const clip = state.project.clips[clipId];
    if (!clip || clip.kind !== 'animation') return;
    if (clip.channels.some((c) => c.property === property)) return;

    const refTime = playheadTime ?? clip.startTime;
    const snap = evaluateProjectAtTime(state.project, refTime);
    const firstObj = clip.targetObjectIds[0]
      ? snap.objects[clip.targetObjectIds[0]]
      : Object.values(snap.objects)[0];

    const currentVal =
      (firstObj ? getObjectPropertyByPath(firstObj, property) : undefined) ?? 0;
    const easing = createEasingFromPreset('easeInOut');

    let kf0Val: number | string = currentVal;
    let kf1Val: number | string = currentVal;
    if (clip.interpolationMode === 'by') {
      if (clip.byOperation === 'multiply') {
        kf0Val = 1;
        kf1Val = 1.25;
      } else if (clip.byWave?.enabled) {
        kf0Val = 24;
        kf1Val = 24;
      } else {
        kf0Val = 0;
        kf1Val =
          property.includes('opacity') || property.includes('scale')
            ? 0.25
            : 80;
      }
    } else if (typeof currentVal === 'number') {
      if (property === 'material.opacity' || property === 'material.fill.opacity') {
        kf1Val = currentVal > 0.5 ? 0.2 : 1.0;
      } else if (property.includes('scale')) {
        kf1Val = Math.round((currentVal + 0.25) * 100) / 100;
      } else {
        kf1Val = Math.round((currentVal + 80) * 100) / 100;
      }
    } else if (typeof currentVal === 'string' && currentVal.startsWith('#')) {
      kf1Val = '#38bdf8';
    }

    get().mutateProject(`Add Channel ${property}`, (draft) => {
      const targetClip = draft.clips[clipId];
      if (!targetClip || targetClip.kind !== 'animation') return;
      if (targetClip.channels.some((c) => c.property === property)) return;
      targetClip.channels.push({
        property,
        keyframes: [
          {
            id: createId('kf'),
            offset: 0,
            value: kf0Val,
            fromCurrent: targetClip.interpolationMode === 'to',
            easing: { ...easing },
          },
          {
            id: createId('kf'),
            offset: 1,
            value: kf1Val,
            easing: { ...easing },
          },
        ],
      });
    });
  },

  removeAnimationChannel: (clipId, property) => {
    get().mutateProject(`Remove Channel ${property}`, (draft) => {
      const clip = draft.clips[clipId];
      if (!clip || clip.kind !== 'animation') return;
      clip.channels = clip.channels.filter((c) => c.property !== property);
    });
  },

  upsertAnimationKeyframe: (clipId, property, keyframe, txKey) => {
    const kfId = keyframe.id ?? createId('kf');
    const clampedOffset = Math.max(0, Math.min(1, keyframe.offset));
    const defaultEasing = createEasingFromPreset('easeInOut');

    get().mutateProject(
      'Upsert Keyframe',
      (draft) => {
        const clip = draft.clips[clipId];
        if (!clip || clip.kind !== 'animation') return;
        let ch = clip.channels.find((c) => c.property === property);
        if (!ch) {
          ch = { property, keyframes: [] };
          clip.channels.push(ch);
        }

        const existing = ch.keyframes.find(
          (k) =>
            (keyframe.id && k.id === keyframe.id) ||
            Math.abs(k.offset - clampedOffset) <= 0.005,
        );
        if (existing) {
          existing.offset = clampedOffset;
          existing.value = keyframe.value;
          if (keyframe.fromCurrent !== undefined) {
            existing.fromCurrent = keyframe.fromCurrent;
          }
          if (keyframe.easing !== undefined) {
            existing.easing = structuredClone(keyframe.easing);
          }
        } else {
          ch.keyframes.push({
            id: kfId,
            offset: clampedOffset,
            value: keyframe.value,
            fromCurrent: keyframe.fromCurrent,
            easing: keyframe.easing
              ? structuredClone(keyframe.easing)
              : defaultEasing,
          });
        }
        ch.keyframes.sort((a, b) => a.offset - b.offset);
      },
      txKey,
    );

    return kfId;
  },

  updateAnimationKeyframe: (clipId, property, keyframeId, patch, txKey) => {
    get().mutateProject(
      'Update Keyframe',
      (draft) => {
        const clip = draft.clips[clipId];
        if (!clip || clip.kind !== 'animation') return;
        const ch = clip.channels.find((c) => c.property === property);
        if (!ch) return;
        const kf = ch.keyframes.find((k) => k.id === keyframeId);
        if (!kf) return;
        if (patch.offset !== undefined) {
          kf.offset = Math.max(0, Math.min(1, patch.offset));
        }
        if (patch.value !== undefined) {
          kf.value = patch.value;
        }
        if (patch.fromCurrent !== undefined) {
          kf.fromCurrent = patch.fromCurrent;
        }
        if (patch.easing !== undefined) {
          kf.easing = structuredClone(patch.easing);
        }
        ch.keyframes.sort((a, b) => a.offset - b.offset);
      },
      txKey,
    );
  },

  removeAnimationKeyframe: (clipId, property, keyframeId) => {
    get().mutateProject('Delete Keyframe', (draft) => {
      const clip = draft.clips[clipId];
      if (!clip || clip.kind !== 'animation') return;
      const ch = clip.channels.find((c) => c.property === property);
      if (!ch || ch.keyframes.length <= 1) return;
      ch.keyframes = ch.keyframes.filter((k) => k.id !== keyframeId);
    });
  },

  applyEasingToClipOrKeyframe: ({ clipId, property, keyframeId, easing }, txKey) => {
    get().mutateProject(
      'Update Bezier Easing',
      (draft) => {
        const clip = draft.clips[clipId];
        if (!clip || clip.kind !== 'animation') return;

        for (const ch of clip.channels) {
          if (property && ch.property !== property) continue;
          if (keyframeId) {
            const kf = ch.keyframes.find((k) => k.id === keyframeId);
            if (kf) {
              kf.easing = structuredClone(easing);
            }
          } else {
            for (const kf of ch.keyframes) {
              kf.easing = structuredClone(easing);
            }
          }
        }
      },
      txKey,
    );
  },

  addAudioClipFromAsset: (assetId, options = {}) => {
    const state = get();
    const asset = state.project.assets[assetId];
    if (!asset || asset.kind !== 'audio') return null;

    const fallbackTrack =
      state.project.tracks.find((t) => !t.isGroup && !t.locked) ??
      state.project.tracks[0];
    const trackId = options.trackId ?? fallbackTrack?.id ?? 'trk_1';
    const duration =
      options.duration ??
      Math.min(
        state.project.settings.duration,
        Math.max(0.2, asset.duration ?? 4),
      );

    const audioClip = createAudioClip({
      trackId,
      assetId,
      startTime: options.startTime ?? 0,
      duration,
    });

    get().mutateProject(`Add Audio Clip ${asset.name}`, (draft) => {
      if (!draft.tracks.some((t) => t.id === audioClip.trackId)) {
        audioClip.trackId = draft.tracks[0].id;
      }
      draft.clips[audioClip.id] = audioClip;
    });

    return audioClip.id;
  },

  updateAudioClip: (clipId, patch, txKey) => {
    get().mutateProject(
      'Update Audio Clip',
      (draft) => {
        const clip = draft.clips[clipId];
        if (!clip || clip.kind !== 'audio') return;
        if (patch.trackId !== undefined && draft.tracks.some((t) => t.id === patch.trackId)) {
          clip.trackId = patch.trackId;
        }
        if (patch.startTime !== undefined) {
          clip.startTime = Math.max(0, patch.startTime);
        }
        if (patch.duration !== undefined) {
          clip.duration = Math.max(0.05, patch.duration);
        }
        if (patch.trimIn !== undefined) {
          clip.trimIn = Math.max(0, patch.trimIn);
        }
        if (patch.gain !== undefined) {
          clip.gain = Math.max(0, Math.min(4, patch.gain));
        }
        if (patch.fadeInDuration !== undefined) {
          clip.fadeInDuration = Math.max(0, Math.min(clip.duration, patch.fadeInDuration));
        }
        if (patch.fadeOutDuration !== undefined) {
          clip.fadeOutDuration = Math.max(0, Math.min(clip.duration, patch.fadeOutDuration));
        }
        if (patch.playOnFastForward !== undefined) {
          clip.playOnFastForward = patch.playOnFastForward;
        }
        if (patch.playOnReverse !== undefined) {
          clip.playOnReverse = patch.playOnReverse;
        }
      },
      txKey,
    );
  },

  addCameraNode: (name, initialPatch) => {
    const state = get();
    const count = Object.keys(state.project.cameras).length + 1;
    const id = createId('cam');
    get().mutateProject('Add Camera', (draft) => {
      const fov =
        (2 * Math.atan((draft.settings.height * 0.5) / 1000) * 180) / Math.PI;
      draft.cameras[id] = {
        id,
        name: name ?? `Camera ${count}`,
        x: draft.settings.width * 0.5,
        y: draft.settings.height * 0.5,
        z: 1000,
        rx: 0,
        ry: 0,
        rz: 0,
        fov,
        near: 10,
        far: 10000,
        ...initialPatch,
      };
    });
    return id;
  },

  updateCameraNode: (cameraId, patch, txKey) => {
    get().mutateProject(
      'Update Camera Properties',
      (draft) => {
        const cam = draft.cameras[cameraId];
        if (!cam) return;
        if (patch.name !== undefined) cam.name = patch.name;
        if (patch.x !== undefined && Number.isFinite(patch.x)) cam.x = patch.x;
        if (patch.y !== undefined && Number.isFinite(patch.y)) cam.y = patch.y;
        if (patch.z !== undefined && Number.isFinite(patch.z)) cam.z = patch.z;
        if (patch.rx !== undefined && Number.isFinite(patch.rx)) cam.rx = patch.rx;
        if (patch.ry !== undefined && Number.isFinite(patch.ry)) cam.ry = patch.ry;
        if (patch.rz !== undefined && Number.isFinite(patch.rz)) cam.rz = patch.rz;
        if (patch.fov !== undefined && Number.isFinite(patch.fov)) {
          cam.fov = Math.max(5, Math.min(165, patch.fov));
        }
        if (patch.near !== undefined && Number.isFinite(patch.near)) {
          cam.near = Math.max(1, Math.min(cam.far - 10, patch.near));
        }
        if (patch.far !== undefined && Number.isFinite(patch.far)) {
          cam.far = Math.max(cam.near + 10, Math.min(100000, patch.far));
        }
      },
      txKey,
    );
  },

  deleteCameraNode: (cameraId) => {
    const state = get();
    const camIds = Object.keys(state.project.cameras);
    if (camIds.length <= 1 || !state.project.cameras[cameraId]) {
      return false;
    }
    const fallbackId = camIds.find((id) => id !== cameraId)!;
    get().mutateProject('Delete Camera', (draft) => {
      delete draft.cameras[cameraId];
      for (const clip of Object.values(draft.clips)) {
        if (clip.kind === 'camera' && clip.cameraId === cameraId) {
          clip.cameraId = fallbackId;
        }
      }
    });
    return true;
  },

  duplicateCameraNode: (cameraId) => {
    const state = get();
    const orig = state.project.cameras[cameraId];
    if (!orig) return null;
    const id = createId('cam');
    get().mutateProject('Duplicate Camera', (draft) => {
      draft.cameras[id] = {
        ...structuredClone(orig),
        id,
        name: `${orig.name} Copy`,
      };
    });
    return id;
  },

  addCameraClip: (cameraId, options = {}) => {
    const state = get();
    const resolvedCamId =
      cameraId ?? Object.keys(state.project.cameras)[0] ?? 'cam_main';
    const fallbackTrack =
      state.project.tracks.find((t) => !t.isGroup && !t.locked) ??
      state.project.tracks[0];
    const trackId = options.trackId ?? fallbackTrack?.id ?? 'trk_1';

    const camClip = createCameraClip({
      trackId,
      cameraId: resolvedCamId,
      startTime: options.startTime ?? 0,
      duration: options.duration ?? 3,
      transitionType: options.transitionType,
      transitionDuration: options.transitionDuration,
    });

    get().mutateProject('Add Camera Clip', (draft) => {
      if (!draft.cameras[resolvedCamId]) {
        draft.cameras[resolvedCamId] = {
          id: resolvedCamId,
          name: 'Main Camera',
          x: draft.settings.width * 0.5,
          y: draft.settings.height * 0.5,
          z: 1000,
          rx: 0,
          ry: 0,
          rz: 0,
          fov: 56.738092586557165,
          near: 10,
          far: 10000,
        };
      }
      if (!draft.tracks.some((t) => t.id === camClip.trackId)) {
        camClip.trackId = draft.tracks[0].id;
      }
      draft.clips[camClip.id] = camClip;
    });
    return camClip.id;
  },

  updateCameraClip: (clipId, patch, txKey) => {
    get().mutateProject(
      'Update Camera Clip',
      (draft) => {
        const clip = draft.clips[clipId];
        if (!clip || clip.kind !== 'camera') return;
        if (patch.cameraId !== undefined && draft.cameras[patch.cameraId]) {
          clip.cameraId = patch.cameraId;
        }
        if (patch.trackId !== undefined && draft.tracks.some((t) => t.id === patch.trackId)) {
          clip.trackId = patch.trackId;
        }
        if (patch.startTime !== undefined) {
          clip.startTime = Math.max(0, patch.startTime);
        }
        if (patch.duration !== undefined) {
          clip.duration = Math.max(0.1, patch.duration);
        }
        if (patch.transitionIn !== undefined) {
          clip.transitionIn = structuredClone(patch.transitionIn);
        }
      },
      txKey,
    );
  },

  deleteClips: (clipIds) => {
    if (clipIds.length === 0) return;
    get().mutateProject('Delete Clips', (draft) => {
      for (const id of clipIds) {
        delete draft.clips[id];
      }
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
          clip.duration = Math.max(0.05, patch.duration);
        }
        if (clip.kind === 'audio' && patch.trimIn !== undefined) {
          clip.trimIn = Math.max(0, patch.trimIn);
        }
        if (patch.trackId !== undefined && draft.tracks.some((t) => t.id === patch.trackId)) {
          clip.trackId = patch.trackId;
        }
      },
      txKey,
    );
  },

  applyTransformAtPlayhead: (
    objectId,
    patch,
    playheadTime,
    apSnapEnabled = true,
    txKey,
  ) => {
    const state = get();
    const obj = state.project.objects[objectId];
    if (!obj || obj.locked) {
      return { mode: 'direct' };
    }

    const snappedAp = apSnapEnabled
      ? findSnappedActionPoint(state.project, playheadTime)
      : null;

    if (!snappedAp) {
      get().updateObjectTransform(objectId, patch, txKey);
      return { mode: 'direct' };
    }

    // SPEC.md §5.3 AP Snap Editing: Auto-generate or update an absolute `To` AnimationClip
    // whose arrival target is `snappedAp.time`!
    const prevAps = state.project.actionPoints
      .filter((a) => a.time < snappedAp.time - 0.05)
      .sort((a, b) => b.time - a.time);
    const prevApTime = prevAps[0]?.time ?? 0;
    const defaultSpan = Math.max(
      0.2,
      Math.min(1.0, snappedAp.time - prevApTime),
    );
    const autoStart = Math.max(
      0,
      Math.round((snappedAp.time - defaultSpan) * 100) / 100,
    );
    const autoDuration = Math.max(
      0.1,
      Math.round((snappedAp.time - autoStart) * 100) / 100,
    );

    // Pre-evaluate start values at autoStart so start keyframes have accurate fallback values
    const preSnap = evaluateProjectAtTime(state.project, autoStart);
    const preObj = preSnap.objects[objectId] ?? obj;
    const defaultEasing = createEasingFromPreset('easeInOut');

    let usedClipId = '';

    get().mutateProject(
      `AP Snap Animate → ${snappedAp.name}`,
      (draft) => {
        let targetClip = Object.values(draft.clips).find(
          (c): c is AnimationClip =>
            c.kind === 'animation' &&
            c.interpolationMode === 'to' &&
            c.targetObjectIds.length === 1 &&
            c.targetObjectIds[0] === objectId &&
            Math.abs(c.startTime + c.duration - snappedAp.time) <= 0.05,
        );

        if (!targetClip) {
          const objClip = Object.values(draft.clips).find(
            (c) => c.kind === 'object' && c.objectId === objectId,
          );
          const preferredTrack =
            (objClip &&
              draft.tracks.find(
                (t) => t.id === objClip.trackId && !t.locked && !t.isGroup,
              )) ||
            draft.tracks.find((t) => !t.locked && !t.isGroup) ||
            draft.tracks[0];

          targetClip = createAnimationClip({
            trackId: preferredTrack?.id ?? 'trk_1',
            targetObjectIds: [objectId],
            startTime: autoStart,
            duration: autoDuration,
            interpolationMode: 'to',
            name: `${obj.name} → ${snappedAp.name}`,
            channels: [],
          });
          draft.clips[targetClip.id] = targetClip;
        }

        usedClipId = targetClip.id;

        for (const [key, rawVal] of Object.entries(patch)) {
          if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) continue;
          let cleanVal = rawVal;
          if (key === 'width' || key === 'height') {
            cleanVal = Math.max(2, cleanVal);
          }
          const propPath = `transform.${key}`;
          let ch = targetClip.channels.find((c) => c.property === propPath);
          const originVal =
            getObjectPropertyByPath(preObj, propPath) ?? cleanVal;

          if (!ch) {
            ch = {
              property: propPath,
              keyframes: [
                {
                  id: createId('kf'),
                  offset: 0,
                  value:
                    typeof originVal === 'number'
                      ? Math.round(originVal * 100) / 100
                      : originVal,
                  fromCurrent: true,
                  easing: { ...defaultEasing },
                },
                {
                  id: createId('kf'),
                  offset: 1,
                  value: cleanVal,
                  easing: { ...defaultEasing },
                },
              ],
            };
            targetClip.channels.push(ch);
          } else {
            ch.keyframes.sort((a, b) => a.offset - b.offset);
            if (ch.keyframes.length === 0) {
              ch.keyframes.push(
                {
                  id: createId('kf'),
                  offset: 0,
                  value: originVal,
                  fromCurrent: true,
                  easing: { ...defaultEasing },
                },
                {
                  id: createId('kf'),
                  offset: 1,
                  value: cleanVal,
                  easing: { ...defaultEasing },
                },
              );
            } else {
              const lastKf = ch.keyframes[ch.keyframes.length - 1];
              if (lastKf.offset >= 0.98) {
                lastKf.value = cleanVal;
              } else {
                ch.keyframes.push({
                  id: createId('kf'),
                  offset: 1,
                  value: cleanVal,
                  easing: { ...defaultEasing },
                });
              }
            }
          }
        }
      },
      txKey,
    );

    return {
      mode: 'ap_keyframe',
      clipId: usedClipId,
      apId: snappedAp.id,
    };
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
