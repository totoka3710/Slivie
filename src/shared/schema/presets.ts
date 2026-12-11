import { z } from 'zod';
import builtinPresetsRaw from '../../../resources/presets/builtin_glass_presets.json';
import {
  AnimationClip,
  AnimationClipPreset,
  BezierEasingSpec,
  createId,
  EasingPreset,
  FillSpec,
  FillSpecSchema,
  GlassSpec,
  GlassSpecSchema,
  MaterialPreset,
  MaterialSpec,
} from './project';

export const BUILTIN_MATERIAL_PRESETS: MaterialPreset[] = (
  builtinPresetsRaw as MaterialPreset[]
).map((p) => ({
  ...p,
  builtIn: true,
}));

export function applyPresetToMaterial(
  current: MaterialSpec,
  preset: MaterialPreset,
): MaterialSpec {
  return {
    ...current,
    fill: structuredClone(preset.material.fill),
    opacity: preset.material.opacity,
    glass: structuredClone(preset.material.glass),
  };
}

export function createCustomPresetFromMaterial(
  name: string,
  material: { fill: FillSpec; opacity: number; glass: GlassSpec },
): MaterialPreset {
  return {
    id: createId('prs'),
    name: name.trim() || 'Custom Glass Preset',
    builtIn: false,
    category: material.glass.enabled ? 'glass' : 'custom',
    createdAt: new Date().toISOString(),
    material: {
      fill: structuredClone(material.fill),
      opacity: material.opacity,
      glass: structuredClone(material.glass),
    },
  };
}

export function createCustomEasingPreset(
  name: string,
  easing: BezierEasingSpec,
): EasingPreset {
  return {
    id: createId('epr'),
    name: name.trim() || 'Custom Easing',
    createdAt: new Date().toISOString(),
    easing: structuredClone(easing),
  };
}

export function createCustomAnimationPreset(
  name: string,
  clip: AnimationClip,
): AnimationClipPreset {
  return {
    id: createId('apr'),
    name: name.trim() || clip.name || 'Animation Preset',
    createdAt: new Date().toISOString(),
    duration: Math.max(0.05, clip.duration),
    staggerSeconds: Math.max(0, clip.staggerSeconds),
    interpolationMode: clip.interpolationMode,
    byOperation: clip.byOperation ?? 'add',
    loopUntilNextAP: Boolean(clip.loopUntilNextAP),
    byWave: clip.byWave ? structuredClone(clip.byWave) : undefined,
    channels: structuredClone(clip.channels),
  };
}

export function instantiateAnimationClipFromPreset(
  preset: AnimationClipPreset,
  params: {
    trackId: string;
    targetObjectIds: string[];
    startTime: number;
  },
): AnimationClip {
  return {
    id: createId('anm'),
    kind: 'animation',
    name: preset.name,
    trackId: params.trackId,
    targetObjectIds: [...params.targetObjectIds],
    staggerSeconds: Math.max(0, preset.staggerSeconds),
    startTime: Math.max(0, params.startTime),
    duration: Math.max(0.05, preset.duration),
    interpolationMode: preset.interpolationMode,
    byOperation: preset.byOperation ?? 'add',
    loopUntilNextAP: Boolean(preset.loopUntilNextAP),
    byWave: preset.byWave
      ? structuredClone(preset.byWave)
      : { enabled: false, waveform: 'sine', frequencyHz: 1 },
    channels: preset.channels.map((ch) => ({
      property: ch.property,
      keyframes: ch.keyframes.map((kf) => ({
        ...structuredClone(kf),
        id: createId('kf'),
      })),
    })),
  };
}

// ============================================================================
// JSON Preset Sharing Schema & Serializer/Validator (SPEC.md §6.3)
// ============================================================================

export const BezierEasingSpecSchema: z.ZodType<BezierEasingSpec> = z.object({
  preset: z.enum([
    'linear',
    'easeInOut',
    'easeOut',
    'easeIn',
    'spring',
    'bounce',
    'custom',
  ]),
  x1: z.number().min(0).max(1),
  y1: z.number().min(-2).max(3),
  x2: z.number().min(0).max(1),
  y2: z.number().min(-2).max(3),
});

export const KeyframeNodeSchema = z.object({
  id: z.string().min(1),
  offset: z.number().min(0).max(1),
  value: z.union([z.number(), z.string()]),
  fromCurrent: z.boolean().optional(),
  easing: BezierEasingSpecSchema,
});

export const PropertyChannelSchema = z.object({
  property: z.string().min(1),
  keyframes: z.array(KeyframeNodeSchema).min(1),
});

export const MaterialPresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  builtIn: z.boolean().optional().default(false),
  category: z.enum(['glass', 'solid', 'custom']).optional().default('glass'),
  createdAt: z.string().optional(),
  material: z.object({
    fill: FillSpecSchema,
    opacity: z.number().min(0).max(1),
    glass: GlassSpecSchema,
  }),
});

export const EasingPresetSchema: z.ZodType<EasingPreset> = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  createdAt: z.string().optional(),
  easing: BezierEasingSpecSchema,
});

export const AnimationClipPresetSchema: z.ZodType<AnimationClipPreset> =
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    createdAt: z.string().optional(),
    duration: z.number().positive(),
    staggerSeconds: z.number().min(0),
    interpolationMode: z.enum(['to', 'by']),
    byOperation: z.enum(['add', 'multiply']).optional(),
    loopUntilNextAP: z.boolean(),
    byWave: z
      .object({
        enabled: z.boolean(),
        waveform: z.enum(['sine', 'cosine', 'triangle', 'sawtooth']),
        frequencyHz: z.number().positive(),
      })
      .optional(),
    channels: z.array(PropertyChannelSchema).min(1),
  });

export type ShareablePresetKind = 'glass' | 'easing' | 'animation' | 'bundle';

export interface SliviePresetExchangeFile {
  format: 'slivie-preset';
  version: '1.0.0';
  kind: ShareablePresetKind;
  name: string;
  exportedAt: string;
  materialPreset?: MaterialPreset;
  easingPreset?: EasingPreset;
  animationPreset?: AnimationClipPreset;
  materialPresets?: MaterialPreset[];
  easingPresets?: EasingPreset[];
  animationPresets?: AnimationClipPreset[];
}

export const SliviePresetExchangeFileSchema = z.object({
  format: z.literal('slivie-preset'),
  version: z.literal('1.0.0'),
  kind: z.enum(['glass', 'easing', 'animation', 'bundle']),
  name: z.string().min(1),
  exportedAt: z.string(),
  materialPreset: MaterialPresetSchema.optional(),
  easingPreset: EasingPresetSchema.optional(),
  animationPreset: AnimationClipPresetSchema.optional(),
  materialPresets: z.array(MaterialPresetSchema).optional(),
  easingPresets: z.array(EasingPresetSchema).optional(),
  animationPresets: z.array(AnimationClipPresetSchema).optional(),
});

export function buildGlassPresetExchange(
  preset: MaterialPreset,
): SliviePresetExchangeFile {
  return {
    format: 'slivie-preset',
    version: '1.0.0',
    kind: 'glass',
    name: preset.name,
    exportedAt: new Date().toISOString(),
    materialPreset: {
      ...structuredClone(preset),
      builtIn: false,
    },
  };
}

export function buildEasingPresetExchange(
  preset: EasingPreset,
): SliviePresetExchangeFile {
  return {
    format: 'slivie-preset',
    version: '1.0.0',
    kind: 'easing',
    name: preset.name,
    exportedAt: new Date().toISOString(),
    easingPreset: structuredClone(preset),
  };
}

export function buildAnimationPresetExchange(
  preset: AnimationClipPreset,
): SliviePresetExchangeFile {
  return {
    format: 'slivie-preset',
    version: '1.0.0',
    kind: 'animation',
    name: preset.name,
    exportedAt: new Date().toISOString(),
    animationPreset: structuredClone(preset),
  };
}

export function buildBundlePresetExchange(params: {
  name: string;
  materialPresets: MaterialPreset[];
  easingPresets: EasingPreset[];
  animationPresets: AnimationClipPreset[];
}): SliviePresetExchangeFile {
  return {
    format: 'slivie-preset',
    version: '1.0.0',
    kind: 'bundle',
    name: params.name.trim() || 'Slivie Preset Bundle',
    exportedAt: new Date().toISOString(),
    materialPresets: params.materialPresets.map((p) => ({
      ...structuredClone(p),
      builtIn: false,
    })),
    easingPresets: params.easingPresets.map((p) => structuredClone(p)),
    animationPresets: params.animationPresets.map((p) => structuredClone(p)),
  };
}

export function serializePresetExchangeJson(
  payload: SliviePresetExchangeFile,
): string {
  const validated = SliviePresetExchangeFileSchema.parse(payload);
  return JSON.stringify(validated, null, 2);
}

export function parsePresetExchangeJson(
  rawJson: string,
): {
  file: SliviePresetExchangeFile;
  materialPresets: MaterialPreset[];
  easingPresets: EasingPreset[];
  animationPresets: AnimationClipPreset[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(
      `Invalid preset JSON syntax: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const file = SliviePresetExchangeFileSchema.parse(parsed);
  const materialPresets: MaterialPreset[] = [];
  const easingPresets: EasingPreset[] = [];
  const animationPresets: AnimationClipPreset[] = [];

  if (file.materialPreset) {
    materialPresets.push({ ...structuredClone(file.materialPreset), builtIn: false });
  }
  if (file.materialPresets) {
    for (const p of file.materialPresets) {
      materialPresets.push({ ...structuredClone(p), builtIn: false });
    }
  }
  if (file.easingPreset) {
    easingPresets.push(structuredClone(file.easingPreset));
  }
  if (file.easingPresets) {
    for (const p of file.easingPresets) {
      easingPresets.push(structuredClone(p));
    }
  }
  if (file.animationPreset) {
    animationPresets.push(structuredClone(file.animationPreset));
  }
  if (file.animationPresets) {
    for (const p of file.animationPresets) {
      animationPresets.push(structuredClone(p));
    }
  }

  return {
    file,
    materialPresets,
    easingPresets,
    animationPresets,
  };
}
