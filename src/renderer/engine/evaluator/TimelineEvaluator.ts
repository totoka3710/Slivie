import {
  ActionPoint,
  AnimationClip,
  CameraClip,
  CameraNode,
  KeyframeNode,
  PropertyChannel,
  SceneObject,
  ScriptRegistration,
  SlivieProject,
  TimelineTrack,
} from '@shared/schema/project';
import {
  easeOutCubic,
  evaluateEasing,
  evaluatePeriodicWaveform,
  interpolateHexColor,
} from '@shared/math/easing';
import {
  getDefaultCameraNode,
  interpolateCameraNodes,
  resolveEffectiveObjectSpace,
} from '@shared/math/math3d';
import { executeScriptEffectOnObject } from '@shared/script/scriptEngine';
import { interpolateTextStrings } from '@renderer/engine/webgl/renderers/TextRenderer';

export interface AnimatablePropertyMeta {
  path: string;
  label: string;
  group:
    | 'Transform'
    | 'Geometry'
    | 'Material'
    | 'Liquid Glass'
    | 'Vector'
    | 'Text & Code'
    | 'Chart'
    | 'Image & Media'
    | '3D Lighting';
  unit?: string;
  step: number;
  min?: number;
  max?: number;
  isColor?: boolean;
}

export const ANIMATABLE_PROPERTIES: AnimatablePropertyMeta[] = [
  { path: 'transform.x', label: 'Position X', group: 'Transform', unit: 'px', step: 1 },
  { path: 'transform.y', label: 'Position Y', group: 'Transform', unit: 'px', step: 1 },
  { path: 'transform.z', label: 'Position Z', group: 'Transform', unit: 'px', step: 2 },
  { path: 'transform.width', label: 'Width', group: 'Transform', unit: 'px', step: 2, min: 2 },
  { path: 'transform.height', label: 'Height', group: 'Transform', unit: 'px', step: 2, min: 2 },
  { path: 'transform.rx', label: 'Rotation Rx', group: 'Transform', unit: '°', step: 1 },
  { path: 'transform.ry', label: 'Rotation Ry', group: 'Transform', unit: '°', step: 1 },
  { path: 'transform.rz', label: 'Rotation Rz', group: 'Transform', unit: '°', step: 1 },
  { path: 'transform.scaleX', label: 'Scale X', group: 'Transform', step: 0.05, min: 0.01 },
  { path: 'transform.scaleY', label: 'Scale Y', group: 'Transform', step: 0.05, min: 0.01 },
  { path: 'transform.scaleZ', label: 'Scale Z', group: 'Transform', step: 0.05, min: 0.01 },
  { path: 'cornerRadius', label: 'Corner Radius', group: 'Geometry', unit: 'px', step: 1, min: 0 },
  { path: 'morphProgress', label: 'Path Morph Progress', group: 'Vector', step: 0.02, min: 0, max: 1 },
  { path: 'material.stroke.trimStart', label: 'Stroke Trim Start', group: 'Vector', step: 0.02, min: 0, max: 1 },
  { path: 'material.stroke.trimEnd', label: 'Stroke Trim End', group: 'Vector', step: 0.02, min: 0, max: 1 },
  { path: 'material.stroke.trimOffset', label: 'Stroke Trim Offset', group: 'Vector', step: 0.02 },
  { path: 'material.opacity', label: 'Opacity', group: 'Material', step: 0.02, min: 0, max: 1 },
  { path: 'material.fill.color', label: 'Fill Color', group: 'Material', step: 1, isColor: true },
  { path: 'material.fill.opacity', label: 'Fill Alpha', group: 'Material', step: 0.02, min: 0, max: 1 },
  { path: 'material.stroke.width', label: 'Stroke Width', group: 'Material', unit: 'px', step: 0.5, min: 0 },
  { path: 'material.stroke.color', label: 'Stroke Color', group: 'Material', step: 1, isColor: true },
  { path: 'material.glass.backdropBlur', label: 'Backdrop Blur', group: 'Liquid Glass', unit: 'px', step: 1, min: 0, max: 120 },
  { path: 'material.glass.refractionStrength', label: 'Refraction', group: 'Liquid Glass', step: 0.02, min: 0, max: 2 },
  { path: 'material.glass.bevelWidth', label: 'Bevel Width', group: 'Liquid Glass', unit: 'px', step: 1, min: 1, max: 120 },
  { path: 'material.glass.chromaticAberration', label: 'Chromatic Aberration', group: 'Liquid Glass', step: 0.01, min: 0, max: 1 },
  { path: 'material.glass.specularIntensity', label: 'Specular Intensity', group: 'Liquid Glass', step: 0.05, min: 0, max: 2 },
  { path: 'material.glass.specularAngle', label: 'Specular Angle', group: 'Liquid Glass', unit: '°', step: 2 },
  { path: 'material.glass.grainIntensity', label: 'Frost Grain', group: 'Liquid Glass', step: 0.02, min: 0, max: 1 },
  { path: 'fontSize', label: 'Font Size', group: 'Text & Code', unit: 'px', step: 1, min: 8, max: 400 },
  { path: 'color', label: 'Text / Math Color', group: 'Text & Code', step: 1, isColor: true },
  { path: 'letterSpacing', label: 'Letter Spacing', group: 'Text & Code', unit: 'px', step: 0.5, min: -20, max: 120 },
  { path: 'lineHeight', label: 'Line Height', group: 'Text & Code', step: 0.05, min: 0.8, max: 3.5 },
  { path: 'charAnimProgress', label: 'Char Anim Progress', group: 'Text & Code', step: 0.02, min: 0, max: 1 },
  { path: 'charStagger', label: 'Char Stagger', group: 'Text & Code', step: 0.02, min: 0, max: 0.92 },
  { path: 'charOffset.x', label: 'Char Offset X', group: 'Text & Code', unit: 'px', step: 2 },
  { path: 'charOffset.y', label: 'Char Offset Y', group: 'Text & Code', unit: 'px', step: 2 },
  { path: 'charScale', label: 'Char Initial Scale', group: 'Text & Code', step: 0.05, min: 0.05, max: 5 },
  { path: 'charRotate', label: 'Char Initial Rotate', group: 'Text & Code', unit: '°', step: 2 },
  { path: 'charOpacity', label: 'Char Initial Opacity', group: 'Text & Code', step: 0.02, min: 0, max: 1 },
  { path: 'typewriterProgress', label: 'Typewriter Progress', group: 'Text & Code', step: 0.02, min: 0, max: 1 },
  { path: 'countProgress', label: 'Count-Up Progress', group: 'Text & Code', step: 0.02, min: 0, max: 1 },
  { path: 'textMorphProgress', label: 'Text Morph Progress', group: 'Text & Code', step: 0.02, min: 0, max: 1 },
  { path: 'dimOpacity', label: 'Dimmed Line Opacity', group: 'Text & Code', step: 0.02, min: 0, max: 1 },
  { path: 'dimBlur', label: 'Dimmed Line Blur', group: 'Text & Code', unit: 'px', step: 0.5, min: 0, max: 32 },
  { path: 'revealProgress', label: 'Chart Reveal Progress', group: 'Chart', step: 0.02, min: 0, max: 1 },
  { path: 'elementStagger', label: 'Chart Element Stagger', group: 'Chart', step: 0.02, min: 0, max: 0.9 },
  { path: 'crop.top', label: 'Crop Top', group: 'Image & Media', step: 0.01, min: 0, max: 0.49 },
  { path: 'crop.right', label: 'Crop Right', group: 'Image & Media', step: 0.01, min: 0, max: 0.49 },
  { path: 'crop.bottom', label: 'Crop Bottom', group: 'Image & Media', step: 0.01, min: 0, max: 0.49 },
  { path: 'crop.left', label: 'Crop Left', group: 'Image & Media', step: 0.01, min: 0, max: 0.49 },
  { path: 'grading.brightness', label: 'Image Brightness', group: 'Image & Media', step: 0.02, min: -1, max: 1 },
  { path: 'grading.contrast', label: 'Image Contrast', group: 'Image & Media', step: 0.02, min: 0, max: 3 },
  { path: 'grading.saturation', label: 'Image Saturation', group: 'Image & Media', step: 0.02, min: 0, max: 3 },
  { path: 'grading.hue', label: 'Image Hue Shift', group: 'Image & Media', unit: '°', step: 2, min: -180, max: 180 },
  { path: 'grading.grayscale', label: 'Image Monochrome', group: 'Image & Media', step: 0.02, min: 0, max: 1 },
  { path: 'chromaKey.color', label: 'Chroma Key Color', group: 'Image & Media', step: 1, isColor: true },
  { path: 'chromaKey.tolerance', label: 'Chroma Key Tolerance', group: 'Image & Media', step: 0.01, min: 0, max: 1 },
  { path: 'volume', label: 'Video Volume', group: 'Image & Media', step: 0.02, min: 0, max: 1 },
  { path: 'playbackRate', label: 'Video Playback Rate', group: 'Image & Media', unit: 'x', step: 0.05, min: 0.1, max: 4 },
  { path: 'lighting.ambientColor', label: 'Ambient Light Color', group: '3D Lighting', step: 1, isColor: true },
  { path: 'lighting.ambientIntensity', label: 'Ambient Light Intensity', group: '3D Lighting', step: 0.05, min: 0, max: 5 },
  { path: 'lighting.directionalColor', label: 'Directional Light Color', group: '3D Lighting', step: 1, isColor: true },
  { path: 'lighting.directionalIntensity', label: 'Directional Light Intensity', group: '3D Lighting', step: 0.05, min: 0, max: 5 },
  { path: 'lighting.lightAzimuth', label: 'Light Azimuth', group: '3D Lighting', unit: '°', step: 2, min: -360, max: 360 },
  { path: 'lighting.lightElevation', label: 'Light Elevation', group: '3D Lighting', unit: '°', step: 2, min: -90, max: 90 },
];

export interface DynamicReleaseSnapshot {
  apId: string;
  releaseTimelineTime: number;
  capturedValues: Record<string, Record<string, number | string>>;
  residualOffsets: Record<string, Record<string, number>>;
  residualColors?: Record<string, Record<string, string>>;
  convergeDuration: number;
}

export type PlaybackRuntimeStatus =
  | 'stopped'
  | 'playing'
  | 'waiting_at_ap'
  | 'releasing_cycle';

export interface PlaybackEvaluationState {
  currentTime: number;
  playbackMode: 'continuous' | 'rehearsal';
  status: PlaybackRuntimeStatus;
  waitingApId: string | null;
  apWaitElapsed: number;
  releaseTransition: DynamicReleaseSnapshot | null;
}

export type CameraTransitionType = CameraClip['transitionIn']['type'];
export type CameraTransitionDirection = 'left' | 'right' | 'up' | 'down';

export interface ActiveCameraTransition {
  type: CameraTransitionType;
  fromCameraId: string;
  toCameraId: string;
  fromCamera: CameraNode;
  toCamera: CameraNode;
  rawProgress: number;
  easedProgress: number;
  direction: CameraTransitionDirection;
  clipId: string;
}

export interface EvaluatedCameraState {
  activeCameraId: string | null;
  activeClipId: string | null;
  resolvedCamera: CameraNode;
  transition: ActiveCameraTransition | null;
}

export interface EvaluatedSceneSnapshot {
  timelineTime: number;
  objects: Record<string, SceneObject>;
  activeObjectIds: Set<string>;
  activeCameraId: string | null;
  cameraEvaluation: EvaluatedCameraState;
  activeTrackIdByObjId: Record<string, string>;
  effectiveSpaceByObjId: Record<string, 'world' | 'hud'>;
  scriptErrors: Record<string, string>;
}

export function createInitialPlaybackEvaluationState(
  currentTime = 0,
  playbackMode: 'continuous' | 'rehearsal' = 'continuous',
): PlaybackEvaluationState {
  return {
    currentTime,
    playbackMode,
    status: 'stopped',
    waitingApId: null,
    apWaitElapsed: 0,
    releaseTransition: null,
  };
}

// ============================================================================
// Track Hierarchy Helpers (Folder / Group Collapse & Effective Visibility)
// ============================================================================

export function isTrackEffectivelyVisible(
  trackId: string,
  tracks: TimelineTrack[],
): boolean {
  const trackMap = new Map<string, TimelineTrack>();
  for (const t of tracks) trackMap.set(t.id, t);

  let curr = trackMap.get(trackId);
  const visited = new Set<string>();
  while (curr) {
    if (visited.has(curr.id)) break;
    visited.add(curr.id);
    if (!curr.visible) return false;
    curr = curr.parentTrackId ? trackMap.get(curr.parentTrackId) : undefined;
  }
  return true;
}

export function isTrackEffectivelyLocked(
  trackId: string,
  tracks: TimelineTrack[],
): boolean {
  const trackMap = new Map<string, TimelineTrack>();
  for (const t of tracks) trackMap.set(t.id, t);

  let curr = trackMap.get(trackId);
  const visited = new Set<string>();
  while (curr) {
    if (visited.has(curr.id)) break;
    visited.add(curr.id);
    if (curr.locked) return true;
    curr = curr.parentTrackId ? trackMap.get(curr.parentTrackId) : undefined;
  }
  return false;
}

export interface VisibleTrackRow {
  track: TimelineTrack;
  depth: number;
  indexInProject: number;
}

export function getVisibleTrackRows(tracks: TimelineTrack[]): VisibleTrackRow[] {
  const trackMap = new Map<string, TimelineTrack>();
  for (const t of tracks) trackMap.set(t.id, t);

  const rows: VisibleTrackRow[] = [];
  tracks.forEach((track, indexInProject) => {
    let depth = 0;
    let hiddenByCollapsedAncestor = false;
    let parentId = track.parentTrackId;
    const seen = new Set<string>([track.id]);

    while (parentId && trackMap.has(parentId) && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = trackMap.get(parentId)!;
      depth += 1;
      if (parent.isGroup && parent.collapsed) {
        hiddenByCollapsedAncestor = true;
      }
      parentId = parent.parentTrackId;
    }

    if (!hiddenByCollapsedAncestor) {
      rows.push({ track, depth, indexInProject });
    }
  });

  return rows;
}

// ============================================================================
// Object Property Path Reader & Writer
// ============================================================================

export function getObjectPropertyByPath(
  obj: SceneObject,
  path: string,
): number | string | undefined {
  if (path === 'material.fill.color') {
    if (obj.material.fill.type === 'solid') {
      return obj.material.fill.color;
    }
    if (
      obj.material.fill.type === 'linearGradient' ||
      obj.material.fill.type === 'radialGradient'
    ) {
      return obj.material.fill.stops[0]?.color ?? '#ffffff';
    }
    return '#ffffff';
  }

  if (path === 'material.fill.opacity') {
    if (obj.material.fill.type === 'solid') {
      return obj.material.fill.opacity;
    }
    if (
      obj.material.fill.type === 'linearGradient' ||
      obj.material.fill.type === 'radialGradient'
    ) {
      return obj.material.fill.stops[0]?.opacity ?? 1;
    }
    return 0;
  }

  if (path === 'textMorphProgress' && obj.type === 'text') {
    return obj.textMorphProgress ?? 0;
  }

  if (path.startsWith('scriptEffects.')) {
    const match = /^scriptEffects\.([^.]+)\.params\.([^.]+)$/.exec(path);
    if (match) {
      const eff = obj.scriptEffects.find((e) => e.id === match[1]);
      const val = eff?.params[match[2]];
      if (typeof val === 'number' || typeof val === 'string') {
        return val;
      }
      return undefined;
    }
  }

  const parts = path.split('.');
  let curr: unknown = obj;
  for (const part of parts) {
    if (curr === null || typeof curr !== 'object') return undefined;
    curr = (curr as Record<string, unknown>)[part];
  }
  if (typeof curr === 'number' || typeof curr === 'string') {
    return curr;
  }
  return undefined;
}

export function setObjectPropertyByPath(
  obj: SceneObject,
  path: string,
  value: number | string,
): void {
  if (path === 'material.fill.color' && typeof value === 'string') {
    if (obj.material.fill.type === 'solid') {
      obj.material.fill.color = value;
    } else if (
      (obj.material.fill.type === 'linearGradient' ||
        obj.material.fill.type === 'radialGradient') &&
      obj.material.fill.stops.length > 0
    ) {
      obj.material.fill.stops[0].color = value;
    }
    return;
  }

  if (path === 'material.fill.opacity' && typeof value === 'number') {
    const clamped = Math.max(0, Math.min(1, value));
    if (obj.material.fill.type === 'solid') {
      obj.material.fill.opacity = clamped;
    } else if (
      (obj.material.fill.type === 'linearGradient' ||
        obj.material.fill.type === 'radialGradient') &&
      obj.material.fill.stops.length > 0
    ) {
      obj.material.fill.stops[0].opacity = clamped;
    }
    return;
  }

  if (path.startsWith('scriptEffects.')) {
    const match = /^scriptEffects\.([^.]+)\.params\.([^.]+)$/.exec(path);
    if (match) {
      const eff = obj.scriptEffects.find((e) => e.id === match[1]);
      if (eff) {
        if (typeof value === 'number' && !Number.isFinite(value)) return;
        eff.params[match[2]] = value;
      }
    }
    return;
  }

  const parts = path.split('.');
  let curr: Record<string, unknown> = obj as unknown as Record<string, unknown>;
  for (let i = 0; i < parts.length - 1; i++) {
    const next = curr[parts[i]];
    if (next === null || typeof next !== 'object') return;
    curr = next as Record<string, unknown>;
  }

  const leaf = parts[parts.length - 1];
  const allowOptionalLeaf =
    (leaf === 'textMorphProgress' && obj.type === 'text') ||
    (leaf === 'cornerRadius' &&
      (obj.type === 'text' ||
        obj.type === 'math' ||
        obj.type === 'code' ||
        obj.type === 'chart'));
  if (!(leaf in curr) && !allowOptionalLeaf) return;

  let finalVal = value;
  if (typeof finalVal === 'number') {
    if (!Number.isFinite(finalVal)) return;
    if (path === 'transform.width' || path === 'transform.height') {
      finalVal = Math.max(2, finalVal);
    } else if (
      path === 'material.opacity' ||
      path === 'material.stroke.trimStart' ||
      path === 'material.stroke.trimEnd' ||
      path === 'morphProgress' ||
      path === 'charAnimProgress' ||
      path === 'charOpacity' ||
      path === 'typewriterProgress' ||
      path === 'countProgress' ||
      path === 'textMorphProgress' ||
      path === 'dimOpacity' ||
      path === 'revealProgress' ||
      path === 'grading.grayscale' ||
      path === 'chromaKey.tolerance' ||
      path === 'volume'
    ) {
      finalVal = Math.max(0, Math.min(1, finalVal));
    } else if (
      path === 'crop.top' ||
      path === 'crop.right' ||
      path === 'crop.bottom' ||
      path === 'crop.left'
    ) {
      finalVal = Math.max(0, Math.min(0.49, finalVal));
    } else if (path === 'grading.brightness') {
      finalVal = Math.max(-1, Math.min(1, finalVal));
    } else if (path === 'grading.contrast' || path === 'grading.saturation') {
      finalVal = Math.max(0, Math.min(3, finalVal));
    } else if (path === 'grading.hue') {
      finalVal = Math.max(-180, Math.min(180, finalVal));
    } else if (path === 'playbackRate') {
      finalVal = Math.max(0.05, Math.min(16, finalVal));
    } else if (
      path === 'lighting.ambientIntensity' ||
      path === 'lighting.directionalIntensity'
    ) {
      finalVal = Math.max(0, Math.min(5, finalVal));
    } else if (path === 'lighting.lightElevation') {
      finalVal = Math.max(-90, Math.min(90, finalVal));
    } else if (path === 'charStagger' || path === 'elementStagger') {
      finalVal = Math.max(0, Math.min(0.92, finalVal));
    } else if (path === 'fontSize') {
      finalVal = Math.max(8, Math.min(400, finalVal));
    } else if (path === 'lineHeight') {
      finalVal = Math.max(0.8, Math.min(3.5, finalVal));
    } else if (
      path === 'cornerRadius' ||
      path === 'dimBlur' ||
      path === 'material.stroke.width' ||
      path === 'material.glass.backdropBlur' ||
      path === 'material.glass.refractionStrength' ||
      path === 'material.glass.chromaticAberration' ||
      path === 'material.glass.specularIntensity' ||
      path === 'material.glass.grainIntensity'
    ) {
      finalVal = Math.max(0, finalVal);
    } else if (
      path === 'transform.scaleX' ||
      path === 'transform.scaleY' ||
      path === 'transform.scaleZ' ||
      path === 'charScale'
    ) {
      finalVal = Math.max(0.01, finalVal);
    }
  }

  curr[leaf] = finalVal;
}

// ============================================================================
// Keyframe & Hybrid To / By Channel Evaluation
// ============================================================================

export function evaluateChannelKeyframes(
  keyframes: KeyframeNode[],
  progress: number,
  currentStartValue: number | string,
): number | string {
  if (keyframes.length === 0) return currentStartValue;

  const sorted =
    keyframes.length > 1
      ? [...keyframes].sort((a, b) => a.offset - b.offset)
      : keyframes;

  const u = Math.max(0, Math.min(1, progress));
  const valAt = (idx: number): number | string => {
    const kf = sorted[idx];
    if (idx === 0 && kf.fromCurrent) {
      return currentStartValue;
    }
    return kf.value;
  };

  if (sorted.length === 1) {
    const kf0 = sorted[0];
    if (kf0.offset > 1e-5 && !kf0.fromCurrent) {
      if (u >= kf0.offset) return kf0.value;
      const segU = u / kf0.offset;
      const alpha = evaluateEasing(kf0.easing, segU);
      return blendValues(currentStartValue, kf0.value, alpha);
    }
    return valAt(0);
  }

  if (u <= sorted[0].offset + 1e-7) {
    if (sorted[0].offset > 1e-5 && !sorted[0].fromCurrent) {
      const segU = u / sorted[0].offset;
      const alpha = evaluateEasing(sorted[0].easing, segU);
      return blendValues(currentStartValue, sorted[0].value, alpha);
    }
    return valAt(0);
  }

  const lastIdx = sorted.length - 1;
  if (u >= sorted[lastIdx].offset - 1e-7) {
    return valAt(lastIdx);
  }

  for (let i = 0; i < lastIdx; i++) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (u >= k0.offset && u <= k1.offset) {
      const span = Math.max(1e-6, k1.offset - k0.offset);
      const localU = (u - k0.offset) / span;
      const alpha = evaluateEasing(k1.easing, localU);
      return blendValues(valAt(i), valAt(i + 1), alpha);
    }
  }

  return valAt(lastIdx);
}

function blendValues(
  v0: number | string,
  v1: number | string,
  alpha: number,
): number | string {
  if (typeof v0 === 'number' && typeof v1 === 'number') {
    return v0 + (v1 - v0) * alpha;
  }
  if (typeof v0 === 'string' && typeof v1 === 'string') {
    if (v0.startsWith('#') && v1.startsWith('#')) {
      return interpolateHexColor(v0, v1, alpha);
    }
    return interpolateTextStrings(v0, v1, alpha);
  }
  const n0 = Number(v0);
  const n1 = Number(v1);
  if (Number.isFinite(n0) && Number.isFinite(n1)) {
    return n0 + (n1 - n0) * alpha;
  }
  return alpha < 0.5 ? v0 : v1;
}

function findNextActionPointAfter(
  sortedAps: ActionPoint[],
  clipEffectiveStart: number,
): ActionPoint | null {
  for (const ap of sortedAps) {
    if (ap.time > clipEffectiveStart + 1e-4) {
      return ap;
    }
  }
  return null;
}

interface ClipChannelEntry {
  clip: AnimationClip;
  channel: PropertyChannel;
  effectiveStart: number;
  duration: number;
  effectiveEnd: number;
  trackRank: number;
}

interface ByEvalResult {
  started: boolean;
  isActive: boolean;
  isFinished: boolean;
  deltaAdd: number;
  factorMul: number;
}

function evaluateByEntry(
  entry: ClipChannelEntry,
  queryTime: number,
  sortedAps: ActionPoint[],
  state: PlaybackEvaluationState,
): ByEvalResult {
  if (queryTime < entry.effectiveStart - 1e-6) {
    return {
      started: false,
      isActive: false,
      isFinished: false,
      deltaAdd: 0,
      factorMul: 1,
    };
  }

  const isRehearsal = state.playbackMode === 'rehearsal';
  const nextAp = entry.clip.loopUntilNextAP
    ? findNextActionPointAfter(sortedAps, entry.effectiveStart)
    : null;

  const isMethod1LoopActive =
    isRehearsal &&
    entry.clip.loopUntilNextAP &&
    (queryTime < (nextAp?.time ?? Infinity) - 1e-5 ||
      (nextAp !== null && state.waitingApId === nextAp.id));

  const isMethod1LoopReleased =
    isRehearsal &&
    entry.clip.loopUntilNextAP &&
    nextAp !== null &&
    queryTime >= nextAp.time - 1e-5 &&
    state.waitingApId !== nextAp.id;

  let u = 1;
  let waveElapsed = entry.duration;
  let isActive = false;
  let isFinished = false;

  if (isMethod1LoopActive) {
    const isWaitingHere = nextAp !== null && state.waitingApId === nextAp.id;
    const baseTimelineSpan = isWaitingHere
      ? nextAp.time - entry.effectiveStart
      : queryTime - entry.effectiveStart;
    const totalElapsed = Math.max(
      0,
      baseTimelineSpan + (isWaitingHere ? state.apWaitElapsed : 0),
    );
    const wrapped =
      ((totalElapsed % entry.duration) + entry.duration) % entry.duration;
    u = wrapped / entry.duration;
    waveElapsed = totalElapsed;
    isActive = true;
    isFinished = false;
  } else if (!isMethod1LoopReleased && queryTime < entry.effectiveEnd - 1e-6) {
    const local = Math.max(
      0,
      Math.min(entry.duration, queryTime - entry.effectiveStart),
    );
    u = local / entry.duration;
    waveElapsed = local;
    isActive = true;
    isFinished = false;
  } else {
    u = 1;
    waveElapsed = entry.duration;
    isActive = false;
    isFinished = true;
  }

  const op = entry.clip.byOperation ?? 'add';
  const defaultOrigin = op === 'multiply' ? 1 : 0;
  const raw = Number(
    evaluateChannelKeyframes(entry.channel.keyframes, u, defaultOrigin),
  );
  const safeRaw = Number.isFinite(raw) ? raw : defaultOrigin;

  if (entry.clip.byWave?.enabled) {
    if (!isActive) {
      return {
        started: true,
        isActive: false,
        isFinished: true,
        deltaAdd: 0,
        factorMul: 1,
      };
    }
    const wave = evaluatePeriodicWaveform(
      entry.clip.byWave.waveform,
      entry.clip.byWave.frequencyHz,
      waveElapsed,
    );
    if (op === 'multiply') {
      return {
        started: true,
        isActive: true,
        isFinished: false,
        deltaAdd: 0,
        factorMul: Math.max(0.001, 1 + safeRaw * wave),
      };
    }
    return {
      started: true,
      isActive: true,
      isFinished: false,
      deltaAdd: safeRaw * wave,
      factorMul: 1,
    };
  }

  if (op === 'multiply') {
    return {
      started: true,
      isActive,
      isFinished,
      deltaAdd: 0,
      factorMul: safeRaw,
    };
  }

  return {
    started: true,
    isActive,
    isFinished,
    deltaAdd: safeRaw,
    factorMul: 1,
  };
}

function resolveSingleObjectProperty(params: {
  objectId: string;
  property: string;
  baseValue: number | string;
  toEntries: ClipChannelEntry[];
  byEntries: ClipChannelEntry[];
  sortedAps: ActionPoint[];
  state: PlaybackEvaluationState;
  applyResidualDecay: boolean;
}): number | string {
  const {
    objectId,
    property,
    baseValue,
    toEntries,
    byEntries,
    sortedAps,
    state,
    applyResidualDecay,
  } = params;

  const t = state.currentTime;
  const isRehearsal = state.playbackMode === 'rehearsal';
  const rel = state.releaseTransition;

  let runningValue: number | string = baseValue;
  let absorbedByCutoff = -Infinity;

  for (const entry of toEntries) {
    if (t < entry.effectiveStart - 1e-6) {
      continue;
    }

    // Absorb any non-wave `By` clips that finished at or before this `To` clip's start
    if (typeof runningValue === 'number') {
      let mulAcc = 1;
      let addAcc = 0;
      for (const byEntry of byEntries) {
        if (
          byEntry.effectiveEnd <= entry.effectiveStart + 1e-5 &&
          byEntry.effectiveEnd > absorbedByCutoff + 1e-5
        ) {
          const ev = evaluateByEntry(
            byEntry,
            entry.effectiveStart,
            sortedAps,
            state,
          );
          if (ev.isFinished) {
            mulAcc *= ev.factorMul;
            addAcc += ev.deltaAdd;
          }
        }
      }
      runningValue = runningValue * mulAcc + addAcc;
    }
    absorbedByCutoff = Math.max(absorbedByCutoff, entry.effectiveStart);

    // Determine start value for `fromCurrent`
    let startVal: number | string = runningValue;
    const firstKf = entry.channel.keyframes[0];
    const usesFromCurrent = firstKf ? Boolean(firstKf.fromCurrent) : true;

    if (
      usesFromCurrent &&
      rel &&
      Math.abs(entry.effectiveStart - rel.releaseTimelineTime) <= 1e-3
    ) {
      const captured = rel.capturedValues[objectId]?.[property];
      if (captured !== undefined) {
        if (typeof captured === 'number') {
          // Account for any still-active `By` contribution at releaseTimelineTime so To + active By equals captured
          let activeMulAtRelease = 1;
          let activeAddAtRelease = 0;
          for (const byEntry of byEntries) {
            if (byEntry.effectiveEnd > absorbedByCutoff + 1e-5) {
              const ev = evaluateByEntry(
                byEntry,
                rel.releaseTimelineTime,
                sortedAps,
                state,
              );
              if (ev.started && !ev.isFinished) {
                activeMulAtRelease *= ev.factorMul;
                activeAddAtRelease += ev.deltaAdd;
              }
            }
          }
          startVal =
            (captured - activeAddAtRelease) /
            (Math.abs(activeMulAtRelease) > 1e-6 ? activeMulAtRelease : 1);
        } else {
          startVal = captured;
        }
      }
    }

    const nextAp = entry.clip.loopUntilNextAP
      ? findNextActionPointAfter(sortedAps, entry.effectiveStart)
      : null;

    const isMethod1LoopActive =
      isRehearsal &&
      entry.clip.loopUntilNextAP &&
      (t < (nextAp?.time ?? Infinity) - 1e-5 ||
        (nextAp !== null && state.waitingApId === nextAp.id));

    const isMethod1LoopReleased =
      isRehearsal &&
      entry.clip.loopUntilNextAP &&
      nextAp !== null &&
      t >= nextAp.time - 1e-5 &&
      state.waitingApId !== nextAp.id;

    let u = 1;
    if (isMethod1LoopActive) {
      const isWaitingHere = nextAp !== null && state.waitingApId === nextAp.id;
      const baseSpan = isWaitingHere
        ? nextAp.time - entry.effectiveStart
        : t - entry.effectiveStart;
      const totalElapsed = Math.max(
        0,
        baseSpan + (isWaitingHere ? state.apWaitElapsed : 0),
      );
      const wrapped =
        ((totalElapsed % entry.duration) + entry.duration) % entry.duration;
      u = wrapped / entry.duration;
    } else if (isMethod1LoopReleased) {
      u = 1;
    } else {
      u = Math.max(0, Math.min(1, (t - entry.effectiveStart) / entry.duration));
    }

    runningValue = evaluateChannelKeyframes(
      entry.channel.keyframes,
      u,
      startVal,
    );
  }

  // Compose active & unabsorbed `By` clips on top of resolved `To` baseline
  if (typeof runningValue === 'number') {
    let mulAcc = 1;
    let addAcc = 0;
    for (const byEntry of byEntries) {
      const ev = evaluateByEntry(byEntry, t, sortedAps, state);
      if (!ev.started) continue;
      if (ev.isFinished && byEntry.effectiveEnd <= absorbedByCutoff + 1e-5) {
        continue;
      }
      mulAcc *= ev.factorMul;
      addAcc += ev.deltaAdd;
    }
    runningValue = runningValue * mulAcc + addAcc;

    // Apply zero-warp dynamic convergence envelope for residual post-release offset
    if (
      applyResidualDecay &&
      rel &&
      t >= rel.releaseTimelineTime - 1e-6 &&
      t < rel.releaseTimelineTime + rel.convergeDuration
    ) {
      const r0 = rel.residualOffsets[objectId]?.[property] ?? 0;
      if (Math.abs(r0) > 1e-9) {
        const elapsedAfter = Math.max(0, t - rel.releaseTimelineTime);
        const decay =
          1 -
          easeOutCubic(
            elapsedAfter / Math.max(1e-4, rel.convergeDuration),
          );
        runningValue += r0 * decay;
      }
    }
  } else if (
    typeof runningValue === 'string' &&
    runningValue.startsWith('#') &&
    applyResidualDecay &&
    rel &&
    t >= rel.releaseTimelineTime - 1e-6 &&
    t < rel.releaseTimelineTime + rel.convergeDuration
  ) {
    const capColor = rel.residualColors?.[objectId]?.[property];
    if (capColor && capColor.startsWith('#')) {
      const elapsedAfter = Math.max(0, t - rel.releaseTimelineTime);
      const alpha = easeOutCubic(
        elapsedAfter / Math.max(1e-4, rel.convergeDuration),
      );
      runningValue = interpolateHexColor(capColor, runningValue, alpha);
    }
  }

  return runningValue;
}

/**
 * Resolves the active CameraNode and any active camera transition (all 9 transition types:
 * cut, spatial3d, crossfade, slide, push, wipe, zoomBlur, dipToBlack, dipToWhite).
 */
export function evaluateCameraStateAtTime(
  project: SlivieProject,
  queryTime: number,
  visibleTrackSet?: Set<string>,
  trackRankMap?: Map<string, number>,
): EvaluatedCameraState {
  const rankMap = trackRankMap ?? new Map<string, number>();
  const visSet = visibleTrackSet ?? new Set<string>();
  if (!trackRankMap || !visibleTrackSet) {
    project.tracks.forEach((trk, idx) => {
      rankMap.set(trk.id, idx);
      if (isTrackEffectivelyVisible(trk.id, project.tracks)) {
        visSet.add(trk.id);
      }
    });
  }

  const defaultCamId = project.cameras['cam_main']
    ? 'cam_main'
    : (Object.keys(project.cameras)[0] ?? null);
  const defaultCam = defaultCamId
    ? project.cameras[defaultCamId]
    : getDefaultCameraNode(project.settings.width, project.settings.height);

  const visibleCameraClips: CameraClip[] = [];
  for (const clip of Object.values(project.clips)) {
    if (
      clip.kind === 'camera' &&
      visSet.has(clip.trackId) &&
      Boolean(project.cameras[clip.cameraId])
    ) {
      visibleCameraClips.push(clip);
    }
  }

  // Find clips covering queryTime, prioritizing strictly-active clips over clips at their exact end boundary
  const coveringClips = visibleCameraClips.filter(
    (c) =>
      queryTime >= c.startTime - 1e-4 &&
      queryTime <= c.startTime + c.duration + 1e-4,
  );

  if (coveringClips.length === 0) {
    return {
      activeCameraId: defaultCamId,
      activeClipId: null,
      resolvedCamera: defaultCam,
      transition: null,
    };
  }

  const strictlyActive = coveringClips.filter(
    (c) => queryTime < c.startTime + c.duration - 1e-4,
  );
  const pool = strictlyActive.length > 0 ? strictlyActive : coveringClips;

  pool.sort((a, b) => {
    const rankA = rankMap.get(a.trackId) ?? 999;
    const rankB = rankMap.get(b.trackId) ?? 999;
    if (rankA !== rankB) return rankA - rankB;
    return b.startTime - a.startTime;
  });

  const activeClip = pool[0];
  const toCamera = project.cameras[activeClip.cameraId] ?? defaultCam;

  // Locate preceding camera clip (for transitionIn source camera)
  const precedingClips = visibleCameraClips.filter(
    (c) => c.id !== activeClip.id && c.startTime < activeClip.startTime - 1e-4,
  );

  let fromCamera: CameraNode | null = null;
  if (precedingClips.length > 0) {
    const overlappingPrev = precedingClips.filter(
      (c) => c.startTime + c.duration >= activeClip.startTime - 1e-3,
    );
    if (overlappingPrev.length > 0) {
      overlappingPrev.sort((a, b) => {
        const rankA = rankMap.get(a.trackId) ?? 999;
        const rankB = rankMap.get(b.trackId) ?? 999;
        if (rankA !== rankB) return rankA - rankB;
        return b.startTime - a.startTime;
      });
      fromCamera = project.cameras[overlappingPrev[0].cameraId] ?? defaultCam;
    } else {
      precedingClips.sort(
        (a, b) => b.startTime + b.duration - (a.startTime + a.duration),
      );
      fromCamera = project.cameras[precedingClips[0].cameraId] ?? defaultCam;
    }
  } else if (activeClip.startTime > 1e-4) {
    // No explicit preceding clip, so transition from default Main Camera
    fromCamera = defaultCam;
  }

  const transSpec = activeClip.transitionIn;
  const transDur =
    transSpec.type === 'cut'
      ? 0
      : Math.max(0, Math.min(activeClip.duration, transSpec.duration));
  const elapsed = queryTime - activeClip.startTime;

  if (
    fromCamera &&
    transDur > 1e-5 &&
    elapsed >= -1e-5 &&
    elapsed < transDur - 1e-5
  ) {
    const rawProgress = Math.max(0, Math.min(1, elapsed / transDur));
    const easedProgress = evaluateEasing(transSpec.easing, rawProgress);
    const direction = transSpec.direction ?? 'left';

    const resolvedCamera =
      transSpec.type === 'spatial3d'
        ? interpolateCameraNodes(fromCamera, toCamera, easedProgress)
        : toCamera;

    return {
      activeCameraId: activeClip.cameraId,
      activeClipId: activeClip.id,
      resolvedCamera,
      transition: {
        type: transSpec.type,
        fromCameraId: fromCamera.id,
        toCameraId: toCamera.id,
        fromCamera,
        toCamera,
        rawProgress,
        easedProgress,
        direction,
        clipId: activeClip.id,
      },
    };
  }

  return {
    activeCameraId: activeClip.cameraId,
    activeClipId: activeClip.id,
    resolvedCamera: toCamera,
    transition: null,
  };
}

/**
 * Evaluates the entire SlivieProject at a given PlaybackEvaluationState, returning
 * resolved SceneObjects (preserving parent-local coordinate conventions), active object IDs,
 * effective space (world vs HUD), and active camera / transition state.
 */
export function evaluateProjectAtState(
  project: SlivieProject,
  state: PlaybackEvaluationState,
  applyResidualDecay = true,
): EvaluatedSceneSnapshot {
  const sortedAps = [...project.actionPoints].sort((a, b) => a.time - b.time);

  const trackRankMap = new Map<string, number>();
  const visibleTrackSet = new Set<string>();
  project.tracks.forEach((trk, idx) => {
    trackRankMap.set(trk.id, idx);
    if (isTrackEffectivelyVisible(trk.id, project.tracks)) {
      visibleTrackSet.add(trk.id);
    }
  });

  // Index AnimationClip channels by (objectId -> propertyPath)
  const toIndex = new Map<string, Map<string, ClipChannelEntry[]>>();
  const byIndex = new Map<string, Map<string, ClipChannelEntry[]>>();

  // Track active ObjectClips
  const objectClipsByObj = new Map<
    string,
    Array<{ trackId: string; startTime: number; duration: number }>
  >();

  for (const clip of Object.values(project.clips)) {
    if (clip.kind === 'object') {
      const arr = objectClipsByObj.get(clip.objectId) ?? [];
      arr.push(clip);
      objectClipsByObj.set(clip.objectId, arr);
      continue;
    }

    if (clip.kind === 'animation') {
      if (!visibleTrackSet.has(clip.trackId)) continue;
      const trackRank = trackRankMap.get(clip.trackId) ?? 999;
      const targetIndexMap = clip.interpolationMode === 'to' ? toIndex : byIndex;

      clip.targetObjectIds.forEach((targetObjId, idx) => {
        if (!project.objects[targetObjId]) return;
        const effectiveStart =
          clip.startTime + idx * Math.max(0, clip.staggerSeconds);
        const duration = Math.max(1e-4, clip.duration);
        const effectiveEnd = effectiveStart + duration;

        let propMap = targetIndexMap.get(targetObjId);
        if (!propMap) {
          propMap = new Map<string, ClipChannelEntry[]>();
          targetIndexMap.set(targetObjId, propMap);
        }

        for (const channel of clip.channels) {
          if (!channel.property || channel.keyframes.length === 0) continue;
          const list = propMap.get(channel.property) ?? [];
          list.push({
            clip,
            channel,
            effectiveStart,
            duration,
            effectiveEnd,
            trackRank,
          });
          propMap.set(channel.property, list);
        }
      });
    }
  }

  const cameraEvaluation = evaluateCameraStateAtTime(
    project,
    state.currentTime,
    visibleTrackSet,
    trackRankMap,
  );

  const evaluatedObjects: Record<string, SceneObject> = {};
  const activeObjectIds = new Set<string>();
  const activeTrackIdMap = new Map<string, string>();
  const scriptErrors: Record<string, string> = {};

  const scriptMap = new Map<string, ScriptRegistration>();
  for (const scr of project.scripts) {
    scriptMap.set(scr.id, scr);
  }

  const objectEntries = Object.entries(project.objects);
  for (let objIdx = 0; objIdx < objectEntries.length; objIdx++) {
    const [objId, baseObj] = objectEntries[objIdx];
    const objToProps = toIndex.get(objId);
    const objByProps = byIndex.get(objId);
    const hasResidual =
      applyResidualDecay &&
      state.releaseTransition !== null &&
      (Boolean(state.releaseTransition.residualOffsets[objId]) ||
        Boolean(state.releaseTransition.residualColors?.[objId]));
    const hasActiveScripts =
      baseObj.scriptEffects.length > 0 &&
      baseObj.scriptEffects.some((e) => e.enabled && scriptMap.has(e.scriptId));

    let resolvedObj: SceneObject;
    if (!objToProps && !objByProps && !hasResidual && !hasActiveScripts) {
      resolvedObj = baseObj;
    } else {
      resolvedObj = structuredClone(baseObj);
      const affectedProperties = new Set<string>();
      objToProps?.forEach((_, prop) => affectedProperties.add(prop));
      objByProps?.forEach((_, prop) => affectedProperties.add(prop));
      if (hasResidual && state.releaseTransition?.residualOffsets[objId]) {
        for (const prop of Object.keys(
          state.releaseTransition.residualOffsets[objId],
        )) {
          affectedProperties.add(prop);
        }
      }
      if (hasResidual && state.releaseTransition?.residualColors?.[objId]) {
        for (const prop of Object.keys(
          state.releaseTransition.residualColors[objId],
        )) {
          affectedProperties.add(prop);
        }
      }

      for (const prop of affectedProperties) {
        const baseVal = getObjectPropertyByPath(baseObj, prop);
        if (baseVal === undefined) continue;

        const toEntries = [...(objToProps?.get(prop) ?? [])].sort((a, b) => {
          if (Math.abs(a.effectiveStart - b.effectiveStart) > 1e-6) {
            return a.effectiveStart - b.effectiveStart;
          }
          return b.trackRank - a.trackRank; // Lower track first, foreground track last (wins)
        });
        const byEntries = objByProps?.get(prop) ?? [];

        const resolvedVal = resolveSingleObjectProperty({
          objectId: objId,
          property: prop,
          baseValue: baseVal,
          toEntries,
          byEntries,
          sortedAps,
          state,
          applyResidualDecay,
        });
        setObjectPropertyByPath(resolvedObj, prop, resolvedVal);
      }

      // Post-stage deterministic external script hook (SPEC.md §6.3 / PLAN §2.3)
      if (hasActiveScripts) {
        for (const effect of resolvedObj.scriptEffects) {
          if (!effect.enabled) continue;
          const scriptDef = scriptMap.get(effect.scriptId);
          if (!scriptDef) continue;
          const execRes = executeScriptEffectOnObject({
            script: scriptDef,
            effect,
            obj: resolvedObj,
            time: state.currentTime,
            duration: project.settings.duration,
            fps: project.settings.fps,
            objectIndex: objIdx,
          });
          if (!execRes.ok && execRes.error) {
            scriptErrors[`${objId}:${effect.id}`] = execRes.error;
          }
        }
      }
    }

    evaluatedObjects[objId] = resolvedObj;

    const objClips = objectClipsByObj.get(objId);
    if (objClips && objClips.length > 0) {
      // Pick active clip with highest track priority (smallest rank)
      let bestTrackId: string | null = null;
      let bestRank = Infinity;
      let fallbackTrackId: string | null = null;
      let fallbackRank = Infinity;

      for (const c of objClips) {
        if (!visibleTrackSet.has(c.trackId)) continue;
        const r = trackRankMap.get(c.trackId) ?? 999;
        if (r < fallbackRank) {
          fallbackRank = r;
          fallbackTrackId = c.trackId;
        }
        if (
          state.currentTime >= c.startTime - 1e-4 &&
          state.currentTime <= c.startTime + c.duration + 1e-4
        ) {
          if (r < bestRank) {
            bestRank = r;
            bestTrackId = c.trackId;
          }
        }
      }

      if (bestTrackId) {
        activeTrackIdMap.set(objId, bestTrackId);
        if (resolvedObj.visible) {
          activeObjectIds.add(objId);
        }
      } else if (fallbackTrackId) {
        activeTrackIdMap.set(objId, fallbackTrackId);
      }
    } else if (resolvedObj.visible) {
      activeObjectIds.add(objId);
    }
  }

  const activeTrackIdByObjId: Record<string, string> = {};
  const effectiveSpaceByObjId: Record<string, 'world' | 'hud'> = {};
  for (const [objId, obj] of Object.entries(evaluatedObjects)) {
    const tid = activeTrackIdMap.get(objId);
    if (tid) {
      activeTrackIdByObjId[objId] = tid;
    }
    effectiveSpaceByObjId[objId] = resolveEffectiveObjectSpace(
      obj,
      evaluatedObjects,
      project,
      activeTrackIdMap,
    );
  }

  return {
    timelineTime: state.currentTime,
    objects: evaluatedObjects,
    activeObjectIds,
    activeCameraId: cameraEvaluation.activeCameraId,
    cameraEvaluation,
    activeTrackIdByObjId,
    effectiveSpaceByObjId,
    scriptErrors,
  };
}

export function evaluateProjectAtTime(
  project: SlivieProject,
  timelineTime: number,
  playbackMode: 'continuous' | 'rehearsal' = 'continuous',
): EvaluatedSceneSnapshot {
  return evaluateProjectAtState(project, {
    currentTime: timelineTime,
    playbackMode,
    status: 'stopped',
    waitingApId: null,
    apWaitElapsed: 0,
    releaseTransition: null,
  });
}

// ============================================================================
// Wall-Clock Playback & AP Waiting Loop State Machine (Method ① & Method ②)
// ============================================================================

const ALL_CAPTURE_PATHS: string[] = ANIMATABLE_PROPERTIES.map((p) => p.path);

function captureSceneProperties(
  objects: Record<string, SceneObject>,
): Record<string, Record<string, number | string>> {
  const snap: Record<string, Record<string, number | string>> = {};
  for (const [objId, obj] of Object.entries(objects)) {
    const props: Record<string, number | string> = {};
    for (const path of ALL_CAPTURE_PATHS) {
      const val = getObjectPropertyByPath(obj, path);
      if (val !== undefined) {
        props[path] = val;
      }
    }
    snap[objId] = props;
  }
  return snap;
}

function buildZeroWarpReleaseState(
  project: SlivieProject,
  prevState: PlaybackEvaluationState,
  releasedAp: ActionPoint,
  exitTimelineTime: number,
  convergeDuration = 0.45,
): PlaybackEvaluationState {
  // 1. Evaluate exact live object properties at the instant of action click
  const beforeSnap = evaluateProjectAtState(project, prevState, true);
  const capturedValues = captureSceneProperties(beforeSnap.objects);

  // 2. Build post-release state with capturedValues fed into outgoing `fromCurrent` To clips,
  //    BEFORE computing residual offsets for non-To / wave-exit properties
  const provisionalState: PlaybackEvaluationState = {
    currentTime: exitTimelineTime,
    playbackMode: prevState.playbackMode,
    status: 'playing',
    waitingApId: null,
    apWaitElapsed: 0,
    releaseTransition: {
      apId: releasedAp.id,
      releaseTimelineTime: exitTimelineTime,
      capturedValues,
      residualOffsets: {},
      convergeDuration,
    },
  };

  const postWithoutResidual = evaluateProjectAtState(
    project,
    provisionalState,
    false,
  );

  // 3. Compute exact residual difference R0 = P_capture - P_post(t_exit) for every numeric/color property
  const residualOffsets: Record<string, Record<string, number>> = {};
  const residualColors: Record<string, Record<string, string>> = {};
  for (const [objId, capProps] of Object.entries(capturedValues)) {
    const postObj = postWithoutResidual.objects[objId];
    if (!postObj) continue;
    const objRes: Record<string, number> = {};
    const objCol: Record<string, string> = {};
    let hasNonZero = false;
    let hasColorDiff = false;
    for (const [path, capVal] of Object.entries(capProps)) {
      const postVal = getObjectPropertyByPath(postObj, path);
      if (typeof capVal === 'number' && typeof postVal === 'number') {
        const diff = capVal - postVal;
        if (Math.abs(diff) > 1e-7) {
          objRes[path] = diff;
          hasNonZero = true;
        }
      } else if (
        typeof capVal === 'string' &&
        typeof postVal === 'string' &&
        capVal.startsWith('#') &&
        postVal.startsWith('#') &&
        capVal.toLowerCase() !== postVal.toLowerCase()
      ) {
        objCol[path] = capVal;
        hasColorDiff = true;
      }
    }
    if (hasNonZero) {
      residualOffsets[objId] = objRes;
    }
    if (hasColorDiff) {
      residualColors[objId] = objCol;
    }
  }

  return {
    ...provisionalState,
    releaseTransition: {
      apId: releasedAp.id,
      releaseTimelineTime: exitTimelineTime,
      capturedValues,
      residualOffsets,
      residualColors,
      convergeDuration,
    },
  };
}

/**
 * Advances playback state by wall-clock `dt` seconds.
 * Handles Continuous Mode, Rehearsal AP Waiting (Method ① & Method ②),
 * and Method ② `completeCycle` completion.
 */
export function stepPlaybackState(
  project: SlivieProject,
  state: PlaybackEvaluationState,
  dtSeconds: number,
): PlaybackEvaluationState {
  const dt = Math.max(0, dtSeconds);
  const duration = project.settings.duration;
  const sortedAps = [...project.actionPoints].sort((a, b) => a.time - b.time);

  // Continuous mode: ignore AP stops and AP waiting loops
  if (state.playbackMode === 'continuous') {
    if (state.status === 'stopped') return state;
    const nextTime = state.currentTime + dt;
    if (nextTime >= duration) {
      return {
        ...state,
        currentTime: duration,
        status: 'stopped',
        waitingApId: null,
        apWaitElapsed: 0,
      };
    }
    return {
      ...state,
      currentTime: nextTime,
      status: 'playing',
      waitingApId: null,
      apWaitElapsed: 0,
    };
  }

  // Rehearsal mode
  if (state.status === 'stopped') {
    return state;
  }

  // Currently waiting at an AP
  if (state.status === 'waiting_at_ap' && state.waitingApId) {
    const ap = sortedAps.find((a) => a.id === state.waitingApId);
    if (!ap) {
      return { ...state, status: 'playing', waitingApId: null, apWaitElapsed: 0 };
    }

    const lr = ap.loopRegion;
    if (lr && lr.enabled && lr.endTime > lr.startTime + 1e-3) {
      // Method ②: Timeline loop region [lr.startTime, lr.endTime]
      const span = lr.endTime - lr.startTime;
      const rel = state.currentTime - lr.startTime + dt;
      const wrapped = lr.startTime + (((rel % span) + span) % span);
      return {
        ...state,
        currentTime: wrapped,
        apWaitElapsed: state.apWaitElapsed + dt,
      };
    }

    // Method ① (or static pause at AP): playhead stays at ap.time while apWaitElapsed advances
    return {
      ...state,
      currentTime: ap.time,
      apWaitElapsed: state.apWaitElapsed + dt,
    };
  }

  // Method ② `completeCycle` release in progress: play until lr.endTime without wrapping, then exit
  if (state.status === 'releasing_cycle' && state.waitingApId) {
    const ap = sortedAps.find((a) => a.id === state.waitingApId);
    const lr = ap?.loopRegion;
    if (!ap || !lr || !lr.enabled || lr.endTime <= lr.startTime + 1e-3) {
      return { ...state, status: 'playing', waitingApId: null, apWaitElapsed: 0 };
    }

    const nextInLoop = state.currentTime + dt;
    if (nextInLoop < lr.endTime - 1e-6) {
      return {
        ...state,
        currentTime: nextInLoop,
        apWaitElapsed: state.apWaitElapsed + dt,
      };
    }

    // Cycle completed! Transition past max(ap.time, lr.endTime) with leftover dt
    const leftover = Math.max(0, nextInLoop - lr.endTime);
    const atLoopEndState: PlaybackEvaluationState = {
      ...state,
      currentTime: lr.endTime,
    };
    const exitTime = Math.max(ap.time, lr.endTime);
    const released = buildZeroWarpReleaseState(
      project,
      atLoopEndState,
      ap,
      exitTime,
    );
    if (leftover > 0) {
      return stepPlaybackState(project, released, leftover);
    }
    return released;
  }

  // Normal forward rehearsal playback ('playing')
  const prevTime = state.currentTime;
  const nextTime = prevTime + dt;

  // Check if we cross an Action Point during (prevTime, nextTime]
  const crossedAp = sortedAps.find(
    (ap) => ap.time > prevTime + 1e-5 && ap.time <= nextTime + 1e-5,
  );

  if (crossedAp) {
    const lr = crossedAp.loopRegion;
    const leftover = Math.max(0, nextTime - crossedAp.time);
    if (lr && lr.enabled && lr.endTime > lr.startTime + 1e-3) {
      // Enter Method ② timeline loop region
      const span = lr.endTime - lr.startTime;
      const entryPos =
        crossedAp.time >= lr.endTime - 1e-5
          ? lr.startTime + (leftover % span)
          : Math.min(lr.endTime, Math.max(lr.startTime, crossedAp.time + leftover));
      return {
        ...state,
        currentTime: entryPos,
        status: 'waiting_at_ap',
        waitingApId: crossedAp.id,
        apWaitElapsed: leftover,
      };
    }

    // Enter Method ① / AP Wait at crossedAp.time
    return {
      ...state,
      currentTime: crossedAp.time,
      status: 'waiting_at_ap',
      waitingApId: crossedAp.id,
      apWaitElapsed: leftover,
    };
  }

  if (nextTime >= duration) {
    return {
      ...state,
      currentTime: duration,
      status: 'stopped',
      waitingApId: null,
      apWaitElapsed: 0,
    };
  }

  return {
    ...state,
    currentTime: nextTime,
  };
}

/**
 * Triggers Presenter / Rehearsal Action (e.g. Left Click / Enter / ArrowRight / Next button)
 * to release a currently waiting Action Point with Zero-Warp dynamic interpolation
 * or `completeCycle` exit.
 */
export function releaseWaitingActionPoint(
  project: SlivieProject,
  state: PlaybackEvaluationState,
  convergeDuration = 0.45,
): PlaybackEvaluationState {
  if (state.status !== 'waiting_at_ap' || !state.waitingApId) {
    return state;
  }

  const ap = project.actionPoints.find((a) => a.id === state.waitingApId);
  if (!ap) {
    return {
      ...state,
      status: 'playing',
      waitingApId: null,
      apWaitElapsed: 0,
    };
  }

  const lr = ap.loopRegion;
  if (
    lr &&
    lr.enabled &&
    lr.endTime > lr.startTime + 1e-3 &&
    lr.releaseMode === 'completeCycle'
  ) {
    if (state.currentTime >= lr.endTime - 1e-4) {
      const exitTime = Math.max(ap.time, lr.endTime);
      return buildZeroWarpReleaseState(project, state, ap, exitTime, convergeDuration);
    }
    return {
      ...state,
      status: 'releasing_cycle',
    };
  }

  // Method ① OR Method ② with `immediateDynamic`: immediate zero-warp dynamic capture!
  const exitTime =
    lr && lr.enabled && lr.endTime > lr.startTime + 1e-3
      ? Math.max(ap.time, lr.endTime)
      : ap.time;

  return buildZeroWarpReleaseState(project, state, ap, exitTime, convergeDuration);
}
