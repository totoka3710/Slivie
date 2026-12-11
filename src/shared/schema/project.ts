import { z } from 'zod';

// ============================================================================
// Fill, Stroke, Glass & Material Specifications
// ============================================================================

export interface GradientStop {
  offset: number; // 0.0 - 1.0
  color: string;  // #RRGGBB
  opacity: number; // 0.0 - 1.0
}

export type FillSpec =
  | { type: 'none' }
  | { type: 'solid'; color: string; opacity: number }
  | { type: 'linearGradient'; angle: number; stops: GradientStop[] }
  | {
      type: 'radialGradient';
      centerX: number;
      centerY: number;
      radius: number;
      stops: GradientStop[];
    };

export interface StrokeSpec {
  enabled: boolean;
  color: string;
  width: number;
  dashArray?: number[];
  trimStart: number;
  trimEnd: number;
  trimOffset: number;
}

export interface GlassSpec {
  enabled: boolean;
  backdropBlur: number;        // 0 - 120 px
  backdropSaturation: number;  // 0.0 - 3.0 (default 1.0)
  backdropBrightness: number;  // -1.0 - 1.0 (default 0.0)
  backdropContrast: number;    // 0.0 - 3.0 (default 1.0)
  refractionStrength: number;  // 0.0 - 2.0
  bevelWidth: number;          // 0 - 120 px
  chromaticAberration: number; // 0.0 - 1.0
  specularIntensity: number;   // 0.0 - 2.0
  specularAngle: number;       // 0 - 360 deg
  specularWidth: number;       // 1 - 80 px
  grainIntensity: number;      // 0.0 - 1.0
}

export interface MaterialSpec {
  fill: FillSpec;
  opacity: number; // 0.0 - 1.0
  stroke: StrokeSpec;
  glass: GlassSpec;
}

export interface MaterialPreset {
  id: string;
  name: string;
  builtIn: boolean;
  category: 'glass' | 'solid' | 'custom';
  createdAt?: string;
  material: {
    fill: FillSpec;
    opacity: number;
    glass: GlassSpec;
  };
}

// ============================================================================
// Transform, Vector Paths & Scripts
// ============================================================================

export interface Transform3D {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
}

export interface BezierVertex {
  x: number;      // Normalized (-0.5 .. 0.5) or local coordinates
  y: number;
  inX: number;    // Relative handle in
  inY: number;
  outX: number;   // Relative handle out
  outY: number;
}

export interface BezierSubpath {
  closed: boolean;
  vertices: BezierVertex[];
}

export interface BezierPathData {
  closed: boolean;
  vertices: BezierVertex[];
  /** Additional contour subpaths (e.g. holes from Subtract / Exclude boolean operations) */
  subpaths?: BezierSubpath[];
}

export interface AppliedScriptEffect {
  id: string;
  scriptId: string;
  enabled: boolean;
  params: Record<string, number | boolean | string>;
}

export interface ScriptParamDefinition {
  key: string;
  control: 'slider' | 'number' | 'checkbox' | 'color' | 'select';
  label: string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ label: string; value: string }>;
  defaultValue: number | boolean | string;
}

export interface EasingPreset {
  id: string;
  name: string;
  createdAt?: string;
  easing: BezierEasingSpec;
}

export interface AnimationClipPreset {
  id: string;
  name: string;
  createdAt?: string;
  duration: number;
  staggerSeconds: number;
  interpolationMode: 'to' | 'by';
  byOperation?: 'add' | 'multiply';
  loopUntilNextAP: boolean;
  byWave?: {
    enabled: boolean;
    waveform: 'sine' | 'cosine' | 'triangle' | 'sawtooth';
    frequencyHz: number;
  };
  channels: PropertyChannel[];
}

export interface ScriptRegistration {
  id: string;
  name: string;
  description?: string;
  assetId?: string;
  sourcePath?: string;
  sourceCode: string;
  targets: string[];
  params: ScriptParamDefinition[];
}

// ============================================================================
// Scene Objects (All 9 Types per IMPLEMENTATION_PLAN.md §4.1)
// ============================================================================

export type SceneObjectType =
  | 'shape'
  | 'text'
  | 'math'
  | 'code'
  | 'chart'
  | 'image'
  | 'video'
  | 'model3d'
  | 'container';

export interface BaseSceneObject {
  id: string;
  name: string;
  type: SceneObjectType;
  parentId: string | null;
  space: 'world' | 'hud';
  visible: boolean;
  locked: boolean;
  clipContent: boolean;
  render3d: {
    backfaceMode: 'mirror' | 'cull';
    autoFlipCoplanarOrder: boolean;
  };
  transform: Transform3D;
  material: MaterialSpec;
  scriptEffects: AppliedScriptEffect[];
}

export type ShapePrimitive =
  | 'rect'
  | 'roundedRect'
  | 'ellipse'
  | 'polygon'
  | 'star'
  | 'arrow'
  | 'line'
  | 'custom';

export interface ShapeObject extends BaseSceneObject {
  type: 'shape';
  primitive: ShapePrimitive;
  cornerRadius: number;
  sides: number;       // For polygon / star (default 5 or 6)
  innerRadius: number; // For star (0.0 - 1.0, default 0.45)
  bezierPath?: BezierPathData;
  morphTargetPath?: BezierPathData;
  morphProgress: number;
}

export interface TextObject extends BaseSceneObject {
  type: 'text';
  content: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  letterSpacing: number;
  lineHeight: number;
  textAlign: 'left' | 'center' | 'right';
  charAnimProgress: number;
  charStagger: number;
  charOffset: { x: number; y: number; z: number };
  charScale: number;
  charRotate: number;
  charOpacity: number;
  typewriterProgress: number;
  typewriterCursor?: boolean;
  countUpEnabled: boolean;
  countFrom: number;
  countTo: number;
  countProgress: number;
  decimals: number;
  prefix: string;
  suffix: string;
  textMorphEnabled?: boolean;
  textMorphTarget?: string;
  textMorphProgress?: number;
  highlightLines: string;
  dimOpacity: number;
  dimBlur: number;
  cornerRadius?: number;
  padding?: number;
}

export interface MathObject extends BaseSceneObject {
  type: 'math';
  latex: string;
  color: string;
  fontSize: number;
  displayMode: boolean;
  cornerRadius?: number;
  padding?: number;
}

export interface CodeObject extends BaseSceneObject {
  type: 'code';
  code: string;
  language: string;
  theme: 'dark-plus' | 'github-light' | 'monokai' | 'nord' | 'dracula';
  showLineNumbers: boolean;
  fontSize: number;
  highlightLines: string;
  dimOpacity: number;
  dimBlur: number;
  cornerRadius?: number;
  padding?: number;
}

export type ChartKind =
  | 'bar_vertical'
  | 'bar_horizontal'
  | 'bar_stacked'
  | 'bar_stacked_100'
  | 'line'
  | 'pie'
  | 'band'
  | 'boxplot'
  | 'scatter';

export interface ChartObject extends BaseSceneObject {
  type: 'chart';
  chartType: ChartKind;
  tableData: Array<Array<string | number>>;
  palette: string[];
  showLegend: boolean;
  showGrid: boolean;
  showValues?: boolean;
  title?: string;
  textColor?: string;
  cornerRadius?: number;
  revealProgress: number;
  elementStagger: number;
  revealStyle: 'grow' | 'fade' | 'sweep';
}

export interface ImageObject extends BaseSceneObject {
  type: 'image';
  assetId: string;
  crop: { top: number; right: number; bottom: number; left: number };
  cornerRadius: number;
  grading: {
    brightness: number;
    contrast: number;
    saturation: number;
    hue: number;
    grayscale: number;
  };
  chromaKey: {
    enabled: boolean;
    color: string;
    tolerance: number;
  };
}

export interface VideoObject extends BaseSceneObject {
  type: 'video';
  assetId: string;
  trimIn: number;
  trimOut: number;
  loop: boolean;
  muted: boolean;
  playbackRate: number;
  volume: number;
  cornerRadius: number;
}

export interface Model3DObject extends BaseSceneObject {
  type: 'model3d';
  assetId: string;
  lighting: {
    ambientColor: string;
    ambientIntensity: number;
    directionalColor: string;
    directionalIntensity: number;
    lightAzimuth: number;
    lightElevation: number;
  };
}

export interface ContainerObject extends BaseSceneObject {
  type: 'container';
  primitive: 'rect' | 'roundedRect' | 'ellipse' | 'custom';
  cornerRadius: number;
  shapePath?: BezierPathData;
}

export type SceneObject =
  | ShapeObject
  | TextObject
  | MathObject
  | CodeObject
  | ChartObject
  | ImageObject
  | VideoObject
  | Model3DObject
  | ContainerObject;

// ============================================================================
// Camera, Assets, Timeline, Clips & Action Points
// ============================================================================

export interface CameraNode {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  fov: number;
  near: number;
  far: number;
}

export interface AssetRecord {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio' | 'model3d' | 'script';
  relativePath: string;
  absolutePath: string;
  packagedEntry?: string;
  mimeType: string;
  byteSize?: number;
  width?: number;
  height?: number;
  duration?: number;
}

export interface BezierEasingSpec {
  preset: 'linear' | 'easeInOut' | 'easeOut' | 'easeIn' | 'spring' | 'bounce' | 'custom';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface KeyframeNode {
  id: string;
  offset: number; // Normalized 0.0 - 1.0 or local seconds within clip
  value: number | string;
  fromCurrent?: boolean;
  easing: BezierEasingSpec;
}

export interface PropertyChannel {
  property: string; // e.g. 'transform.x', 'material.glass.backdropBlur'
  keyframes: KeyframeNode[];
}

export interface TimelineTrack {
  id: string;
  name: string;
  parentTrackId: string | null;
  isGroup: boolean;
  collapsed: boolean;
  locked: boolean;
  visible: boolean;
  muted: boolean;
  solo: boolean;
  colorLabel: string;
  spaceOverride: 'inherit' | 'world' | 'hud';
  /** Optional track-level override for Fast-Forward / Reverse audio playback (SPEC.md §7.2) */
  audioPolicy?: {
    fastForwardAudio?: 'inherit' | 'on' | 'off';
    reverseAudio?: 'inherit' | 'on' | 'off';
  };
}

export interface ObjectClip {
  id: string;
  kind: 'object';
  trackId: string;
  objectId: string;
  startTime: number;
  duration: number;
}

export interface AnimationClip {
  id: string;
  kind: 'animation';
  name: string;
  trackId: string;
  targetObjectIds: string[];
  staggerSeconds: number;
  startTime: number;
  duration: number;
  interpolationMode: 'to' | 'by';
  byOperation?: 'add' | 'multiply';
  loopUntilNextAP: boolean;
  byWave?: {
    enabled: boolean;
    waveform: 'sine' | 'cosine' | 'triangle' | 'sawtooth';
    frequencyHz: number;
  };
  channels: PropertyChannel[];
}

export interface CameraClip {
  id: string;
  kind: 'camera';
  trackId: string;
  cameraId: string;
  startTime: number;
  duration: number;
  transitionIn: {
    type:
      | 'cut'
      | 'spatial3d'
      | 'crossfade'
      | 'slide'
      | 'push'
      | 'wipe'
      | 'zoomBlur'
      | 'dipToBlack'
      | 'dipToWhite';
    duration: number;
    direction?: 'left' | 'right' | 'up' | 'down';
    easing: BezierEasingSpec;
  };
}

export interface AudioClip {
  id: string;
  kind: 'audio';
  trackId: string;
  assetId: string;
  startTime: number;
  duration: number;
  trimIn: number;
  gain: number;
  fadeInDuration: number;
  fadeOutDuration: number;
  playOnFastForward: 'inherit' | 'on' | 'off';
  playOnReverse: 'inherit' | 'on' | 'off';
}

export type TimelineClip = ObjectClip | AnimationClip | CameraClip | AudioClip;

export interface ActionPoint {
  id: string;
  name: string;
  time: number;
  loopRegion?: {
    enabled: boolean;
    startTime: number;
    endTime: number;
    releaseMode: 'completeCycle' | 'immediateDynamic';
  };
  audioPolicy?: {
    fastForwardAudio?: boolean;
    reverseAudio?: boolean;
  };
  exportHoldSeconds: number;
  exportLoopCycles: number;
}

export interface GuideLine {
  id: string;
  orientation: 'horizontal' | 'vertical';
  position: number; // Canvas coordinate in px
}

export interface SectionMarker {
  id: string;
  time: number;
  name: string;
  color: string;
}

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
  duration: number;
  background: FillSpec;
  showRulers: boolean;
  showGrid: boolean;
  gridSize: number;
  showGuides: boolean;
  guides: GuideLine[];
  timeDisplayFormat: 'seconds' | 'frames';
  fastForwardMultiplier: number;
}

export interface SlivieProject {
  schemaVersion: '1.0.0';
  meta: {
    id: string;
    name: string;
    createdAt: string;
    updatedAt: string;
  };
  settings: ProjectSettings;
  assets: Record<string, AssetRecord>;
  materialPresets: MaterialPreset[];
  easingPresets?: EasingPreset[];
  animationPresets?: AnimationClipPreset[];
  scripts: ScriptRegistration[];
  cameras: Record<string, CameraNode>;
  objects: Record<string, SceneObject>;
  tracks: TimelineTrack[];
  clips: Record<string, TimelineClip>;
  actionPoints: ActionPoint[];
  sectionMarkers: SectionMarker[];
}

export interface SlvzManifest {
  format: 'slivie-package';
  version: '1.0.0';
  packagedAt: string;
  projectName: string;
}

// ============================================================================
// Zod Runtime Validation Schema
// ============================================================================

const GradientStopSchema = z.object({
  offset: z.number().min(0).max(1),
  color: z.string(),
  opacity: z.number().min(0).max(1),
});

export const FillSpecSchema: z.ZodType<FillSpec> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({
    type: z.literal('solid'),
    color: z.string(),
    opacity: z.number().min(0).max(1),
  }),
  z.object({
    type: z.literal('linearGradient'),
    angle: z.number(),
    stops: z.array(GradientStopSchema).min(2),
  }),
  z.object({
    type: z.literal('radialGradient'),
    centerX: z.number(),
    centerY: z.number(),
    radius: z.number().positive(),
    stops: z.array(GradientStopSchema).min(2),
  }),
]);

export const GlassSpecSchema = z.object({
  enabled: z.boolean(),
  backdropBlur: z.number().min(0),
  backdropSaturation: z.number().min(0),
  backdropBrightness: z.number().min(-1).max(1),
  backdropContrast: z.number().min(0),
  refractionStrength: z.number().min(0),
  bevelWidth: z.number().min(0),
  chromaticAberration: z.number().min(0),
  specularIntensity: z.number().min(0),
  specularAngle: z.number(),
  specularWidth: z.number().min(0),
  grainIntensity: z.number().min(0),
});

export const StrokeSpecSchema = z.object({
  enabled: z.boolean(),
  color: z.string(),
  width: z.number().min(0),
  dashArray: z.array(z.number()).optional(),
  trimStart: z.number().min(0).max(1),
  trimEnd: z.number().min(0).max(1),
  trimOffset: z.number(),
});

export const MaterialSpecSchema = z.object({
  fill: FillSpecSchema,
  opacity: z.number().min(0).max(1),
  stroke: StrokeSpecSchema,
  glass: GlassSpecSchema,
});

export const Transform3DSchema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number(),
  rx: z.number(),
  ry: z.number(),
  rz: z.number(),
  scaleX: z.number(),
  scaleY: z.number(),
  scaleZ: z.number(),
  anchorX: z.number(),
  anchorY: z.number(),
  width: z.number().min(1),
  height: z.number().min(1),
});

export const AssetRecordSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(['image', 'video', 'audio', 'model3d', 'script']),
  relativePath: z.string(),
  absolutePath: z.string(),
  packagedEntry: z.string().optional(),
  mimeType: z.string(),
  byteSize: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  duration: z.number().optional(),
});

export const ProjectSettingsSchema = z.object({
  width: z.number().int().min(64).max(16384),
  height: z.number().int().min(64).max(16384),
  fps: z.number().min(1).max(240),
  duration: z.number().positive(),
  background: FillSpecSchema,
  showRulers: z.boolean(),
  showGrid: z.boolean(),
  gridSize: z.number().min(4).max(1024),
  showGuides: z.boolean(),
  guides: z.array(
    z.object({
      id: z.string(),
      orientation: z.enum(['horizontal', 'vertical']),
      position: z.number(),
    }),
  ),
  timeDisplayFormat: z.enum(['seconds', 'frames']),
  fastForwardMultiplier: z.number().positive(),
});

export const SlivieProjectSchema = z.object({
  schemaVersion: z.literal('1.0.0'),
  meta: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    createdAt: z.string(),
    updatedAt: z.string(),
  }),
  settings: ProjectSettingsSchema,
  assets: z.record(z.string(), AssetRecordSchema),
  materialPresets: z.array(z.any()),
  easingPresets: z.array(z.any()).optional().default([]),
  animationPresets: z.array(z.any()).optional().default([]),
  scripts: z.array(z.any()),
  cameras: z.record(z.string(), z.any()),
  objects: z.record(z.string(), z.any()),
  tracks: z.array(z.any()),
  clips: z.record(z.string(), z.any()),
  actionPoints: z.array(z.any()),
  sectionMarkers: z.array(z.any()),
});

export function validateProject(raw: unknown): SlivieProject {
  const parsed = SlivieProjectSchema.parse(raw);
  return parsed as SlivieProject;
}

// ============================================================================
// Factory Helpers
// ============================================================================

let idSeq = 0;
export function createId(prefix: string): string {
  idSeq = (idSeq + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${idSeq.toString(36)}_${rand}`;
}

export function createDefaultGlassSpec(enabled = false): GlassSpec {
  return {
    enabled,
    backdropBlur: enabled ? 20 : 0,
    backdropSaturation: 1.25,
    backdropBrightness: 0.03,
    backdropContrast: 1.06,
    refractionStrength: enabled ? 0.4 : 0,
    bevelWidth: 24,
    chromaticAberration: 0.12,
    specularIntensity: 0.65,
    specularAngle: 130,
    specularWidth: 14,
    grainIntensity: 0.03,
  };
}

export function createDefaultMaterial(
  color = '#4f8cff',
  fillOpacity = 1,
  glassEnabled = false,
): MaterialSpec {
  return {
    fill: {
      type: 'solid',
      color,
      opacity: fillOpacity,
    },
    opacity: 1,
    stroke: {
      enabled: false,
      color: '#ffffff',
      width: 2,
      trimStart: 0,
      trimEnd: 1,
      trimOffset: 0,
    },
    glass: createDefaultGlassSpec(glassEnabled),
  };
}

export function createDefaultTransform(
  overrides: Partial<Transform3D> = {},
): Transform3D {
  return {
    x: 960,
    y: 540,
    z: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
    anchorX: 0.5,
    anchorY: 0.5,
    width: 360,
    height: 240,
    ...overrides,
  };
}

export function createShapeObject(params: {
  id?: string;
  name?: string;
  primitive?: ShapePrimitive;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  cornerRadius?: number;
  color?: string;
  glassEnabled?: boolean;
  parentId?: string | null;
}): ShapeObject {
  const id = params.id ?? createId('obj');
  const primitive = params.primitive ?? 'roundedRect';
  const glassEnabled = params.glassEnabled ?? false;
  return {
    id,
    name: params.name ?? (glassEnabled ? 'Liquid Glass Card' : `Shape (${primitive})`),
    type: 'shape',
    primitive,
    cornerRadius: params.cornerRadius ?? (primitive === 'roundedRect' ? 28 : 0),
    sides: primitive === 'star' ? 5 : 6,
    innerRadius: 0.46,
    morphProgress: 0,
    parentId: params.parentId ?? null,
    space: 'world',
    visible: true,
    locked: false,
    clipContent: false,
    render3d: {
      backfaceMode: 'mirror',
      autoFlipCoplanarOrder: true,
    },
    transform: createDefaultTransform({
      x: params.x ?? 960,
      y: params.y ?? 540,
      width: params.width ?? 420,
      height: params.height ?? 260,
    }),
    material: createDefaultMaterial(
      params.color ?? (glassEnabled ? '#ffffff' : '#3b82f6'),
      glassEnabled ? 0.18 : 1,
      glassEnabled,
    ),
    scriptEffects: [],
  };
}

export function createContainerObject(params: {
  id?: string;
  name?: string;
  primitive?: 'rect' | 'roundedRect' | 'ellipse';
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  cornerRadius?: number;
  clipContent?: boolean;
  glassEnabled?: boolean;
  parentId?: string | null;
}): ContainerObject {
  const id = params.id ?? createId('cnt');
  const glassEnabled = params.glassEnabled ?? true;
  return {
    id,
    name: params.name ?? 'Container Frame',
    type: 'container',
    primitive: params.primitive ?? 'roundedRect',
    cornerRadius: params.cornerRadius ?? 32,
    parentId: params.parentId ?? null,
    space: 'world',
    visible: true,
    locked: false,
    clipContent: params.clipContent ?? true,
    render3d: {
      backfaceMode: 'mirror',
      autoFlipCoplanarOrder: true,
    },
    transform: createDefaultTransform({
      x: params.x ?? 960,
      y: params.y ?? 540,
      width: params.width ?? 640,
      height: params.height ?? 400,
    }),
    material: createDefaultMaterial(
      glassEnabled ? '#e2f1ff' : '#1e293b',
      glassEnabled ? 0.16 : 0.85,
      glassEnabled,
    ),
    scriptEffects: [],
  };
}

export function createImageObject(params: {
  id?: string;
  name?: string;
  assetId: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  cornerRadius?: number;
  parentId?: string | null;
}): ImageObject {
  const id = params.id ?? createId('img');
  return {
    id,
    name: params.name ?? 'Image Layer',
    type: 'image',
    assetId: params.assetId,
    crop: { top: 0, right: 0, bottom: 0, left: 0 },
    cornerRadius: params.cornerRadius ?? 0,
    grading: {
      brightness: 0,
      contrast: 1,
      saturation: 1,
      hue: 0,
      grayscale: 0,
    },
    chromaKey: {
      enabled: false,
      color: '#00ff00',
      tolerance: 0.15,
    },
    parentId: params.parentId ?? null,
    space: 'world',
    visible: true,
    locked: false,
    clipContent: false,
    render3d: {
      backfaceMode: 'mirror',
      autoFlipCoplanarOrder: true,
    },
    transform: createDefaultTransform({
      x: params.x ?? 960,
      y: params.y ?? 540,
      width: params.width ?? 640,
      height: params.height ?? 360,
    }),
    material: createDefaultMaterial('#ffffff', 0, false),
    scriptEffects: [],
  };
}

export function createVideoObject(params: {
  id?: string;
  name?: string;
  assetId: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  duration?: number;
  cornerRadius?: number;
  parentId?: string | null;
}): VideoObject {
  const id = params.id ?? createId('vid');
  return {
    id,
    name: params.name ?? 'Video Layer',
    type: 'video',
    assetId: params.assetId,
    trimIn: 0,
    trimOut: params.duration && params.duration > 0 ? params.duration : 0,
    loop: false,
    muted: false,
    playbackRate: 1,
    volume: 1,
    cornerRadius: params.cornerRadius ?? 0,
    parentId: params.parentId ?? null,
    space: 'world',
    visible: true,
    locked: false,
    clipContent: false,
    render3d: {
      backfaceMode: 'mirror',
      autoFlipCoplanarOrder: true,
    },
    transform: createDefaultTransform({
      x: params.x ?? 960,
      y: params.y ?? 540,
      width: params.width ?? 720,
      height: params.height ?? 405,
    }),
    material: createDefaultMaterial('#ffffff', 0, false),
    scriptEffects: [],
  };
}

export function createModel3DObject(params: {
  id?: string;
  name?: string;
  assetId: string;
  x?: number;
  y?: number;
  z?: number;
  width?: number;
  height?: number;
  parentId?: string | null;
}): Model3DObject {
  const id = params.id ?? createId('m3d');
  const mat = createDefaultMaterial('#0f172a', 0, false);
  mat.fill = { type: 'none' };
  return {
    id,
    name: params.name ?? '3D Model',
    type: 'model3d',
    assetId: params.assetId,
    lighting: {
      ambientColor: '#ffffff',
      ambientIntensity: 0.35,
      directionalColor: '#ffffff',
      directionalIntensity: 1.15,
      lightAzimuth: 35,
      lightElevation: 35,
    },
    parentId: params.parentId ?? null,
    space: 'world',
    visible: true,
    locked: false,
    clipContent: false,
    render3d: {
      backfaceMode: 'mirror',
      autoFlipCoplanarOrder: true,
    },
    transform: createDefaultTransform({
      x: params.x ?? 960,
      y: params.y ?? 540,
      z: params.z ?? 0,
      width: params.width ?? 480,
      height: params.height ?? 480,
    }),
    material: mat,
    scriptEffects: [],
  };
}

export function createTextObject(params: {
  id?: string;
  name?: string;
  content?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fontSize?: number;
  color?: string;
  glassEnabled?: boolean;
  parentId?: string | null;
} = {}): TextObject {
  const id = params.id ?? createId('txt');
  const glassEnabled = params.glassEnabled ?? false;
  const mat = createDefaultMaterial('#0f172a', glassEnabled ? 0.25 : 0, glassEnabled);
  if (!glassEnabled) {
    mat.fill = { type: 'none' };
  }
  return {
    id,
    name: params.name ?? 'Text Layer',
    type: 'text',
    content: params.content ?? 'Slivie Motion Typography\nKinetic Line Highlight',
    fontFamily: 'Segoe UI, system-ui, sans-serif',
    fontSize: params.fontSize ?? 52,
    fontWeight: 700,
    color: params.color ?? '#f8fafc',
    letterSpacing: 0,
    lineHeight: 1.35,
    textAlign: 'center',
    charAnimProgress: 1,
    charStagger: 0.35,
    charOffset: { x: 0, y: 28, z: 0 },
    charScale: 1,
    charRotate: 0,
    charOpacity: 0,
    typewriterProgress: 1,
    typewriterCursor: true,
    countUpEnabled: false,
    countFrom: 0,
    countTo: 100,
    countProgress: 1,
    decimals: 0,
    prefix: '',
    suffix: '%',
    textMorphEnabled: false,
    textMorphTarget: 'Next Milestone Ready',
    textMorphProgress: 0,
    highlightLines: '',
    dimOpacity: 0.25,
    dimBlur: 4,
    cornerRadius: 20,
    padding: 24,
    parentId: params.parentId ?? null,
    space: 'world',
    visible: true,
    locked: false,
    clipContent: false,
    render3d: {
      backfaceMode: 'mirror',
      autoFlipCoplanarOrder: true,
    },
    transform: createDefaultTransform({
      x: params.x ?? 960,
      y: params.y ?? 540,
      width: params.width ?? 760,
      height: params.height ?? 240,
    }),
    material: mat,
    scriptEffects: [],
  };
}

export function createMathObject(params: {
  id?: string;
  name?: string;
  latex?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fontSize?: number;
  color?: string;
  glassEnabled?: boolean;
  parentId?: string | null;
} = {}): MathObject {
  const id = params.id ?? createId('mth');
  const glassEnabled = params.glassEnabled ?? false;
  const mat = createDefaultMaterial('#0f172a', glassEnabled ? 0.25 : 0, glassEnabled);
  if (!glassEnabled) {
    mat.fill = { type: 'none' };
  }
  return {
    id,
    name: params.name ?? 'LaTeX Equation',
    type: 'math',
    latex:
      params.latex ??
      '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}',
    color: params.color ?? '#f8fafc',
    fontSize: params.fontSize ?? 54,
    displayMode: true,
    cornerRadius: 20,
    padding: 24,
    parentId: params.parentId ?? null,
    space: 'world',
    visible: true,
    locked: false,
    clipContent: false,
    render3d: {
      backfaceMode: 'mirror',
      autoFlipCoplanarOrder: true,
    },
    transform: createDefaultTransform({
      x: params.x ?? 960,
      y: params.y ?? 540,
      width: params.width ?? 680,
      height: params.height ?? 220,
    }),
    material: mat,
    scriptEffects: [],
  };
}

export function createCodeObject(params: {
  id?: string;
  name?: string;
  code?: string;
  language?: string;
  theme?: CodeObject['theme'];
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  glassEnabled?: boolean;
  parentId?: string | null;
} = {}): CodeObject {
  const id = params.id ?? createId('cod');
  const theme = params.theme ?? 'dark-plus';
  const glassEnabled = params.glassEnabled ?? false;
  const defaultBg = theme === 'github-light' ? '#f8fafc' : '#111827';
  const mat = createDefaultMaterial(
    defaultBg,
    glassEnabled ? 0.45 : 0.94,
    glassEnabled,
  );
  mat.stroke = {
    enabled: true,
    color: theme === 'github-light' ? '#cbd5e1' : '#334155',
    width: 2,
    trimStart: 0,
    trimEnd: 1,
    trimOffset: 0,
  };
  return {
    id,
    name: params.name ?? 'Code Block',
    type: 'code',
    code:
      params.code ??
      `function evaluateScene(time: number) {\n  const ease = 1 - Math.pow(1 - time, 3);\n  const scale = 1.0 + ease * 0.25;\n  return { ease, scale };\n}`,
    language: params.language ?? 'typescript',
    theme,
    showLineNumbers: true,
    fontSize: 24,
    highlightLines: '',
    dimOpacity: 0.28,
    dimBlur: 3.5,
    cornerRadius: 18,
    padding: 24,
    parentId: params.parentId ?? null,
    space: 'world',
    visible: true,
    locked: false,
    clipContent: false,
    render3d: {
      backfaceMode: 'mirror',
      autoFlipCoplanarOrder: true,
    },
    transform: createDefaultTransform({
      x: params.x ?? 960,
      y: params.y ?? 540,
      width: params.width ?? 780,
      height: params.height ?? 320,
    }),
    material: mat,
    scriptEffects: [],
  };
}

export const DEFAULT_CHART_PALETTE = [
  '#38bdf8',
  '#a78bfa',
  '#fb7185',
  '#34d399',
  '#fbbf24',
  '#f97316',
  '#22d3ee',
];

export function getDefaultChartTableData(
  chartType: ChartKind,
): Array<Array<string | number>> {
  switch (chartType) {
    case 'pie':
      return [
        ['Segment', 'Share'],
        ['WebGL2 GPU', 42],
        ['Motion UI', 28],
        ['Vector Engine', 18],
        ['Audio Sync', 12],
      ];
    case 'band':
      return [
        ['Survey', 'Strongly Agree', 'Agree', 'Neutral', 'Disagree'],
        ['2025 Q4', 34, 41, 16, 9],
        ['2026 Q1', 46, 35, 13, 6],
        ['2026 Q2', 54, 30, 11, 5],
      ];
    case 'boxplot':
      return [
        ['Metric', 'CPU', 'WebGL2', 'Shader'],
        ['Sample 1', 12, 24, 30],
        ['Sample 2', 18, 29, 34],
        ['Sample 3', 21, 35, 42],
        ['Sample 4', 25, 39, 48],
        ['Sample 5', 31, 44, 55],
        ['Sample 6', 44, 52, 62],
        ['Sample 7', 15, 27, 82],
      ];
    case 'scatter':
      return [
        ['X', 'Series A', 'Series B'],
        [10, 22, 14],
        [24, 38, 28],
        [36, 45, 40],
        [52, 61, 47],
        [68, 72, 66],
        [84, 88, 79],
      ];
    case 'bar_stacked':
    case 'bar_stacked_100':
    case 'line':
    case 'bar_horizontal':
    case 'bar_vertical':
    default:
      return [
        ['Quarter', 'Desktop', 'Cloud', 'Mobile'],
        ['Q1', 45, 32, 24],
        ['Q2', 62, 48, 35],
        ['Q3', 78, 56, 44],
        ['Q4', 94, 71, 58],
      ];
  }
}

export function createChartObject(params: {
  id?: string;
  name?: string;
  chartType?: ChartKind;
  tableData?: Array<Array<string | number>>;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  glassEnabled?: boolean;
  parentId?: string | null;
} = {}): ChartObject {
  const id = params.id ?? createId('cht');
  const chartType = params.chartType ?? 'bar_vertical';
  const glassEnabled = params.glassEnabled ?? false;
  const mat = createDefaultMaterial(
    '#0f172a',
    glassEnabled ? 0.35 : 0.88,
    glassEnabled,
  );
  mat.stroke = {
    enabled: true,
    color: '#334155',
    width: 2,
    trimStart: 0,
    trimEnd: 1,
    trimOffset: 0,
  };
  return {
    id,
    name: params.name ?? `Chart (${chartType})`,
    type: 'chart',
    chartType,
    tableData: params.tableData ?? getDefaultChartTableData(chartType),
    palette: [...DEFAULT_CHART_PALETTE],
    showLegend: true,
    showGrid: true,
    showValues: false,
    title: 'Quarterly Performance',
    textColor: '#f1f5f9',
    cornerRadius: 20,
    revealProgress: 1,
    elementStagger: 0.35,
    revealStyle: 'grow',
    parentId: params.parentId ?? null,
    space: 'world',
    visible: true,
    locked: false,
    clipContent: false,
    render3d: {
      backfaceMode: 'mirror',
      autoFlipCoplanarOrder: true,
    },
    transform: createDefaultTransform({
      x: params.x ?? 960,
      y: params.y ?? 540,
      width: params.width ?? 760,
      height: params.height ?? 480,
    }),
    material: mat,
    scriptEffects: [],
  };
}

export function createTrack(params: {
  id?: string;
  name: string;
  colorLabel?: string;
  isGroup?: boolean;
  parentTrackId?: string | null;
}): TimelineTrack {
  return {
    id: params.id ?? createId('trk'),
    name: params.name,
    parentTrackId: params.parentTrackId ?? null,
    isGroup: params.isGroup ?? false,
    collapsed: false,
    locked: false,
    visible: true,
    muted: false,
    solo: false,
    colorLabel: params.colorLabel ?? '#3b82f6',
    spaceOverride: 'inherit',
  };
}

export function createAnimationClip(params: {
  id?: string;
  name?: string;
  trackId: string;
  targetObjectIds: string[];
  startTime?: number;
  duration?: number;
  staggerSeconds?: number;
  interpolationMode?: 'to' | 'by';
  byOperation?: 'add' | 'multiply';
  loopUntilNextAP?: boolean;
  byWave?: AnimationClip['byWave'];
  channels?: PropertyChannel[];
}): AnimationClip {
  const mode = params.interpolationMode ?? 'to';
  const defaultEasing: BezierEasingSpec = {
    preset: 'easeInOut',
    x1: 0.42,
    y1: 0,
    x2: 0.58,
    y2: 1,
  };
  return {
    id: params.id ?? createId('anm'),
    kind: 'animation',
    name: params.name ?? (mode === 'to' ? 'To Animation' : 'By Offset'),
    trackId: params.trackId,
    targetObjectIds: [...params.targetObjectIds],
    staggerSeconds: params.staggerSeconds ?? 0,
    startTime: Math.max(0, params.startTime ?? 0),
    duration: Math.max(0.1, params.duration ?? 1.0),
    interpolationMode: mode,
    byOperation: params.byOperation ?? 'add',
    loopUntilNextAP: params.loopUntilNextAP ?? false,
    byWave: params.byWave ?? {
      enabled: false,
      waveform: 'sine',
      frequencyHz: 1.0,
    },
    channels: params.channels ?? [
      {
        property: 'transform.x',
        keyframes:
          mode === 'to'
            ? [
                {
                  id: createId('kf'),
                  offset: 0,
                  value: 960,
                  fromCurrent: true,
                  easing: { ...defaultEasing },
                },
                {
                  id: createId('kf'),
                  offset: 1,
                  value: 1160,
                  easing: { ...defaultEasing },
                },
              ]
            : [
                {
                  id: createId('kf'),
                  offset: 0,
                  value: 0,
                  easing: { ...defaultEasing },
                },
                {
                  id: createId('kf'),
                  offset: 1,
                  value: 120,
                  easing: { ...defaultEasing },
                },
              ],
      },
    ],
  };
}

export function createAudioClip(params: {
  id?: string;
  trackId: string;
  assetId: string;
  startTime?: number;
  duration?: number;
  trimIn?: number;
  gain?: number;
  fadeInDuration?: number;
  fadeOutDuration?: number;
}): AudioClip {
  return {
    id: params.id ?? createId('aud'),
    kind: 'audio',
    trackId: params.trackId,
    assetId: params.assetId,
    startTime: Math.max(0, params.startTime ?? 0),
    duration: Math.max(0.1, params.duration ?? 4),
    trimIn: Math.max(0, params.trimIn ?? 0),
    gain: params.gain ?? 1.0,
    fadeInDuration: Math.max(0, params.fadeInDuration ?? 0),
    fadeOutDuration: Math.max(0, params.fadeOutDuration ?? 0),
    playOnFastForward: 'inherit',
    playOnReverse: 'inherit',
  };
}

export function createCameraClip(params: {
  id?: string;
  trackId: string;
  cameraId: string;
  startTime?: number;
  duration?: number;
  transitionType?: CameraClip['transitionIn']['type'];
  transitionDuration?: number;
}): CameraClip {
  return {
    id: params.id ?? createId('ccl'),
    kind: 'camera',
    trackId: params.trackId,
    cameraId: params.cameraId,
    startTime: Math.max(0, params.startTime ?? 0),
    duration: Math.max(0.1, params.duration ?? 3),
    transitionIn: {
      type: params.transitionType ?? 'spatial3d',
      duration: Math.max(0, params.transitionDuration ?? 0.6),
      direction: 'left',
      easing: {
        preset: 'easeInOut',
        x1: 0.42,
        y1: 0,
        x2: 0.58,
        y2: 1,
      },
    },
  };
}

export function createDefaultProject(name = 'Untitled Project'): SlivieProject {
  const now = new Date().toISOString();
  const mainCamId = 'cam_main';
  const defaultCamera: CameraNode = {
    id: mainCamId,
    name: 'Main Camera',
    x: 960,
    y: 540,
    z: 1000,
    rx: 0,
    ry: 0,
    rz: 0,
    fov: 56.738092586557165, // Exact match: 2*atan(540/1000) so 1080px height fills frustum at z=1000
    near: 10,
    far: 10000,
  };

  const track1 = createTrack({ id: 'trk_1', name: 'Track 1 (Foreground)', colorLabel: '#38bdf8' });
  const track2 = createTrack({ id: 'trk_2', name: 'Track 2 (Midground)', colorLabel: '#a78bfa' });
  const track3 = createTrack({ id: 'trk_3', name: 'Track 3 (Background)', colorLabel: '#fb7185' });

  return {
    schemaVersion: '1.0.0',
    meta: {
      id: createId('prj'),
      name,
      createdAt: now,
      updatedAt: now,
    },
    settings: {
      width: 1920,
      height: 1080,
      fps: 60,
      duration: 15,
      background: {
        type: 'linearGradient',
        angle: 135,
        stops: [
          { offset: 0, color: '#0f172a', opacity: 1 },
          { offset: 0.5, color: '#1e1b4b', opacity: 1 },
          { offset: 1, color: '#0f766e', opacity: 1 },
        ],
      },
      showRulers: true,
      showGrid: false,
      gridSize: 60,
      showGuides: true,
      guides: [],
      timeDisplayFormat: 'seconds',
      fastForwardMultiplier: 4,
    },
    assets: {},
    materialPresets: [],
    easingPresets: [],
    animationPresets: [],
    scripts: [],
    cameras: {
      [mainCamId]: defaultCamera,
    },
    objects: {},
    tracks: [track1, track2, track3],
    clips: {},
    actionPoints: [
      {
        id: 'ap_intro',
        name: 'AP 1',
        time: 3,
        exportHoldSeconds: 1.5,
        exportLoopCycles: 1,
      },
    ],
    sectionMarkers: [],
  };
}
