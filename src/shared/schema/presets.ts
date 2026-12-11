import builtinPresetsRaw from '../../../resources/presets/builtin_glass_presets.json';
import { createId, FillSpec, GlassSpec, MaterialPreset, MaterialSpec } from './project';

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
