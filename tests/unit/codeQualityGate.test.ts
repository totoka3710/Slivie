import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_MATERIAL_PRESETS } from '@shared/schema/presets';
import { FillSpecSchema, GlassSpecSchema } from '@shared/schema/project';

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, acc);
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

describe('Static Quality Gate (No TODO/FIXME, No Empty Dummy Handlers)', () => {
  const srcRoot = path.resolve(__dirname, '../../src');
  const files = collectSourceFiles(srcRoot);

  it('finds TypeScript source files in src/', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it('contains zero TODO or FIXME markers across all src/ files', () => {
    const violations: string[] = [];
    const markerPattern = /\b(TODO|FIXME)\b/;

    for (const file of files) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (markerPattern.test(line)) {
          violations.push(`${path.relative(srcRoot, file)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it('contains zero empty dummy arrow event handlers () => {} in UI or store code', () => {
    const violations: string[] = [];
    const emptyArrowPattern = /\(\s*\)\s*=>\s*\{\s*\}/;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (emptyArrowPattern.test(content)) {
        violations.push(path.relative(srcRoot, file));
      }
    }

    expect(violations).toEqual([]);
  });

  it('validates all built-in Liquid Glass presets against Zod schemas', () => {
    expect(BUILTIN_MATERIAL_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const preset of BUILTIN_MATERIAL_PRESETS) {
      expect(preset.builtIn).toBe(true);
      expect(() => FillSpecSchema.parse(preset.material.fill)).not.toThrow();
      expect(() => GlassSpecSchema.parse(preset.material.glass)).not.toThrow();
    }
  });
});
