import {
  AppliedScriptEffect,
  createId,
  SceneObject,
  SceneObjectType,
  ScriptParamDefinition,
  ScriptRegistration,
} from '../schema/project';

// ============================================================================
// @slivie-script Metadata Comment Parser (SPEC.md §6.3 / PLAN §4.3)
// ============================================================================

export interface ParsedScriptMetadata {
  name: string;
  description: string;
  targets: string[];
  params: ScriptParamDefinition[];
  warnings: string[];
}

function unquote(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseKeyValueAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /(\w+)\s*=\s*("([^"\\]|\\.)*"|'([^'\\]|\\.)*'|[^\s]+)/g;
  let match: RegExpExecArray | null = attrRegex.exec(raw);
  while (match !== null) {
    const key = match[1].toLowerCase();
    const val = unquote(match[2]);
    attrs[key] = val;
    match = attrRegex.exec(raw);
  }
  return attrs;
}

function parseSelectOptions(
  rawOptions: string | undefined,
): Array<{ label: string; value: string }> {
  if (!rawOptions) return [];
  const list: Array<{ label: string; value: string }> = [];
  for (const token of rawOptions.split(',')) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx !== -1) {
      const label = trimmed.slice(0, colonIdx).trim();
      const value = trimmed.slice(colonIdx + 1).trim();
      if (value) {
        list.push({ label: label || value, value });
      }
    } else {
      list.push({ label: trimmed, value: trimmed });
    }
  }
  return list;
}

function parseParamLine(
  lineBody: string,
  warnings: string[],
): ScriptParamDefinition | null {
  // Expected: <key> <control> "<label>" [min=.. max=.. step=.. options=".." default=..]
  // Also tolerates unquoted single-word label
  const headRegex =
    /^([A-Za-z_][A-Za-z0-9_]*)\s+(slider|number|checkbox|color|select)\s+(?:"([^"]*)"|'([^']*)'|(\S+))(?:\s+(.*))?$/;
  const m = headRegex.exec(lineBody.trim());
  if (!m) {
    warnings.push(`Skipped malformed @param line: ${lineBody.trim()}`);
    return null;
  }

  const key = m[1];
  const control = m[2] as ScriptParamDefinition['control'];
  const label = (m[3] ?? m[4] ?? m[5] ?? key).trim();
  const attrStr = m[6] ?? '';
  const attrs = parseKeyValueAttributes(attrStr);

  if (control === 'slider' || control === 'number') {
    const min =
      attrs.min !== undefined && Number.isFinite(Number(attrs.min))
        ? Number(attrs.min)
        : undefined;
    const max =
      attrs.max !== undefined && Number.isFinite(Number(attrs.max))
        ? Number(attrs.max)
        : undefined;
    const step =
      attrs.step !== undefined && Number.isFinite(Number(attrs.step))
        ? Math.max(1e-6, Number(attrs.step))
        : control === 'slider'
          ? 1
          : 0.1;
    let defaultValue =
      attrs.default !== undefined && Number.isFinite(Number(attrs.default))
        ? Number(attrs.default)
        : min !== undefined
          ? min
          : 0;
    if (min !== undefined) defaultValue = Math.max(min, defaultValue);
    if (max !== undefined) defaultValue = Math.min(max, defaultValue);

    return {
      key,
      control,
      label,
      min,
      max,
      step,
      defaultValue,
    };
  }

  if (control === 'checkbox') {
    const defRaw = (attrs.default ?? 'false').toLowerCase();
    const defaultValue = defRaw === 'true' || defRaw === '1' || defRaw === 'yes';
    return {
      key,
      control,
      label,
      defaultValue,
    };
  }

  if (control === 'color') {
    const rawDef = attrs.default ?? '#38bdf8';
    const defaultValue = /^#[0-9a-fA-F]{6}$/.test(rawDef) ? rawDef : '#38bdf8';
    return {
      key,
      control,
      label,
      defaultValue,
    };
  }

  // control === 'select'
  const options = parseSelectOptions(attrs.options);
  const safeOptions =
    options.length > 0 ? options : [{ label: 'Default', value: 'default' }];
  const rawDef = attrs.default;
  const defaultValue =
    rawDef && safeOptions.some((o) => o.value === rawDef)
      ? rawDef
      : safeOptions[0].value;

  return {
    key,
    control: 'select',
    label,
    options: safeOptions,
    defaultValue,
  };
}

/**
 * Parses a `@slivie-script` comment metadata block from external JS script source code.
 */
export function parseSlivieScriptMetadata(
  sourceCode: string,
  fallbackName = 'Custom Script',
): ParsedScriptMetadata {
  const warnings: string[] = [];
  let name = fallbackName;
  let description = '';
  let targets: string[] = ['object'];
  const params: ScriptParamDefinition[] = [];
  const seenKeys = new Set<string>();

  // Locate /* @slivie-script ... */ block
  const blockMatch = /\/\*\s*@slivie-script([\s\S]*?)\*\//i.exec(sourceCode);
  let headerLines: string[] = [];

  if (blockMatch) {
    headerLines = blockMatch[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\*?\s?/, '').trim())
      .filter(Boolean);
  } else {
    // Fallback: line comments starting with // @
    const rawLines = sourceCode.split(/\r?\n/);
    for (const raw of rawLines) {
      const m = /^\s*\/\/\s*(@.*)$/.exec(raw);
      if (m) {
        headerLines.push(m[1].trim());
      } else if (raw.trim() !== '' && headerLines.length > 0) {
        break;
      }
    }
    if (headerLines.length === 0) {
      warnings.push('No @slivie-script metadata header found; using defaults.');
    }
  }

  for (const line of headerLines) {
    if (/^@slivie-script\b/i.test(line)) continue;

    const nameMatch = /^@name\s+(.+)$/i.exec(line);
    if (nameMatch) {
      name = unquote(nameMatch[1]).trim() || fallbackName;
      continue;
    }

    const descMatch = /^@description\s+(.+)$/i.exec(line);
    if (descMatch) {
      description = unquote(descMatch[1]).trim();
      continue;
    }

    const targetMatch = /^@target\s+(.+)$/i.exec(line);
    if (targetMatch) {
      const parsedTargets = targetMatch[1]
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      if (parsedTargets.length > 0) {
        targets = parsedTargets;
      }
      continue;
    }

    const paramMatch = /^@param\s+(.+)$/i.exec(line);
    if (paramMatch) {
      const def = parseParamLine(paramMatch[1], warnings);
      if (def && !seenKeys.has(def.key)) {
        seenKeys.add(def.key);
        params.push(def);
      }
    }
  }

  return {
    name,
    description,
    targets,
    params,
    warnings,
  };
}

export function createScriptRegistrationFromSource(params: {
  id?: string;
  sourceCode: string;
  fallbackName?: string;
  assetId?: string;
  sourcePath?: string;
}): ScriptRegistration {
  const meta = parseSlivieScriptMetadata(
    params.sourceCode,
    params.fallbackName ?? 'Custom Script',
  );
  return {
    id: params.id ?? createId('scr'),
    name: meta.name,
    description: meta.description || undefined,
    assetId: params.assetId,
    sourcePath: params.sourcePath,
    sourceCode: params.sourceCode,
    targets: meta.targets,
    params: meta.params,
  };
}

export function buildDefaultScriptParams(
  params: ScriptParamDefinition[],
): Record<string, number | boolean | string> {
  const out: Record<string, number | boolean | string> = {};
  for (const p of params) {
    out[p.key] = p.defaultValue;
  }
  return out;
}

export function isScriptCompatibleWithObject(
  script: Pick<ScriptRegistration, 'targets'>,
  objType: SceneObjectType,
): boolean {
  if (!script.targets || script.targets.length === 0) return true;
  return script.targets.some(
    (t) => t === 'all' || t === 'object' || t === objType,
  );
}

// ============================================================================
// Deterministic Sandbox Compiler & Per-Frame Executor
// ============================================================================

export interface ScriptExecutionContext {
  time: number;
  duration: number;
  fps: number;
  frame: number;
  index: number;
  objectId: string;
  objectType: SceneObjectType;
  objectName: string;
  transform: SceneObject['transform'];
  material: SceneObject['material'];
  object: SceneObject;
  random: (seedOffset?: number) => number;
  clamp: (v: number, min: number, max: number) => number;
  lerp: (a: number, b: number, t: number) => number;
  smoothstep: (edge0: number, edge1: number, x: number) => number;
}

type CompiledEvaluateFn = (
  ctx: ScriptExecutionContext,
  params: Record<string, number | boolean | string>,
  sandboxMath: Math,
) => void;

interface CompiledScriptCacheEntry {
  fn: CompiledEvaluateFn | null;
  error: string | null;
}

const compiledScriptCache = new Map<string, CompiledScriptCacheEntry>();
const MAX_COMPILED_CACHE = 128;

const SHADOWED_GLOBALS = [
  'window',
  'self',
  'globalThis',
  'global',
  'document',
  'process',
  'require',
  'module',
  'exports',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'navigator',
  'location',
  'slivieApi',
  'Function',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'importScripts',
] as const;

const FORBIDDEN_SANDBOX_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b__proto__\b/, reason: 'Access to __proto__ is prohibited in script sandbox.' },
  { pattern: /\bconstructor\b/, reason: 'Access to constructor is prohibited in script sandbox.' },
  { pattern: /\bprototype\b/, reason: 'Access to prototype is prohibited in script sandbox.' },
  { pattern: /\bimport\s*\(/, reason: 'Dynamic import() is prohibited in script sandbox.' },
  { pattern: /\beval\b/, reason: 'eval is prohibited in script sandbox.' },
  { pattern: /\bnew\s+Function\b/, reason: 'new Function is prohibited in script sandbox.' },
];

function stripCommentsForStaticCheck(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\r\n]*/g, '');
}

function normalizeScriptBody(sourceCode: string): string {
  // Rewrite ES module export declarations around `evaluate` so Function body runs cleanly in strict mode
  let body = sourceCode;
  body = body.replace(
    /\bexport\s+default\s+function\s+evaluate\b/g,
    'function evaluate',
  );
  body = body.replace(/\bexport\s+function\s+evaluate\b/g, 'function evaluate');
  body = body.replace(
    /\bexport\s+(const|let|var)\s+evaluate\s*=/g,
    'const evaluate =',
  );
  body = body.replace(/\bexport\s+default\s+function\s*\(/g, 'const evaluate = function(');
  body = body.replace(/\bexport\s+\{[^}]*\}\s*;?/g, '');
  return body;
}

/**
 * Deterministic 32-bit hash & mulberry32 PRNG for reproducible per-frame randomness.
 */
function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function createDeterministicRng(baseSeed: number): () => number {
  let a = baseSeed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createDeterministicMath(rng: () => number): Math {
  const m = Object.create(null) as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(Math)) {
    m[key] = (Math as unknown as Record<string, unknown>)[key];
  }
  m.random = rng;
  return Object.freeze(m) as unknown as Math;
}

export function compileSlivieScript(sourceCode: string): CompiledScriptCacheEntry {
  const cached = compiledScriptCache.get(sourceCode);
  if (cached) return cached;

  const stripped = stripCommentsForStaticCheck(sourceCode);
  for (const check of FORBIDDEN_SANDBOX_PATTERNS) {
    if (check.pattern.test(stripped)) {
      const entry: CompiledScriptCacheEntry = { fn: null, error: check.reason };
      compiledScriptCache.set(sourceCode, entry);
      return entry;
    }
  }

  const normalized = normalizeScriptBody(sourceCode);
  const wrapperSource = `'use strict';
${normalized}
if (typeof evaluate !== 'function') {
  throw new Error('Script must define export function evaluate(ctx, params).');
}
return evaluate;`;

  try {
    // Pass shadowed host globals as undefined parameters so scripts cannot touch DOM/IPC/Node APIs
    const argNames = ['Math', ...SHADOWED_GLOBALS];
    const factory = new Function(...argNames, wrapperSource);

    const compiledFn: CompiledEvaluateFn = (ctx, params, sandboxMath) => {
      const shadowedUndefined = SHADOWED_GLOBALS.map(() => undefined);
      const evalFn = factory(sandboxMath, ...shadowedUndefined) as (
        c: ScriptExecutionContext,
        p: Record<string, number | boolean | string>,
      ) => void;
      evalFn(ctx, params);
    };

    if (compiledScriptCache.size >= MAX_COMPILED_CACHE) {
      const firstKey = compiledScriptCache.keys().next().value;
      if (firstKey !== undefined) {
        compiledScriptCache.delete(firstKey);
      }
    }
    const entry: CompiledScriptCacheEntry = { fn: compiledFn, error: null };
    compiledScriptCache.set(sourceCode, entry);
    return entry;
  } catch (err) {
    const entry: CompiledScriptCacheEntry = {
      fn: null,
      error: err instanceof Error ? err.message : String(err),
    };
    compiledScriptCache.set(sourceCode, entry);
    return entry;
  }
}

function sanitizeMutatedObject(obj: SceneObject, fallback: SceneObject): void {
  const safeNum = (val: number, fb: number, min?: number, max?: number): number => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fb;
    let v = val;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    return v;
  };

  obj.transform.x = safeNum(obj.transform.x, fallback.transform.x);
  obj.transform.y = safeNum(obj.transform.y, fallback.transform.y);
  obj.transform.z = safeNum(obj.transform.z, fallback.transform.z);
  obj.transform.rx = safeNum(obj.transform.rx, fallback.transform.rx);
  obj.transform.ry = safeNum(obj.transform.ry, fallback.transform.ry);
  obj.transform.rz = safeNum(obj.transform.rz, fallback.transform.rz);
  obj.transform.scaleX = safeNum(obj.transform.scaleX, fallback.transform.scaleX, 0.01, 100);
  obj.transform.scaleY = safeNum(obj.transform.scaleY, fallback.transform.scaleY, 0.01, 100);
  obj.transform.scaleZ = safeNum(obj.transform.scaleZ, fallback.transform.scaleZ, 0.01, 100);
  obj.transform.width = safeNum(obj.transform.width, fallback.transform.width, 2, 16384);
  obj.transform.height = safeNum(obj.transform.height, fallback.transform.height, 2, 16384);

  obj.material.opacity = safeNum(obj.material.opacity, fallback.material.opacity, 0, 1);
  obj.material.glass.backdropBlur = safeNum(
    obj.material.glass.backdropBlur,
    fallback.material.glass.backdropBlur,
    0,
    120,
  );
  obj.material.glass.refractionStrength = safeNum(
    obj.material.glass.refractionStrength,
    fallback.material.glass.refractionStrength,
    0,
    2,
  );
  obj.material.glass.specularIntensity = safeNum(
    obj.material.glass.specularIntensity,
    fallback.material.glass.specularIntensity,
    0,
    2,
  );
  obj.material.glass.grainIntensity = safeNum(
    obj.material.glass.grainIntensity,
    fallback.material.glass.grainIntensity,
    0,
    1,
  );
}

export interface ExecuteScriptResult {
  ok: boolean;
  error?: string;
}

/**
 * Executes a single AppliedScriptEffect deterministically inside the sandbox,
 * mutating the cloned evaluated SceneObject in place.
 */
export function executeScriptEffectOnObject(params: {
  script: ScriptRegistration;
  effect: AppliedScriptEffect;
  obj: SceneObject;
  time: number;
  duration: number;
  fps: number;
  objectIndex: number;
}): ExecuteScriptResult {
  const { script, effect, obj, time, duration, fps, objectIndex } = params;

  if (!effect.enabled) {
    return { ok: true };
  }

  const compiled = compileSlivieScript(script.sourceCode);
  if (!compiled.fn) {
    return { ok: false, error: compiled.error ?? 'Failed to compile script' };
  }

  const safeFps = Math.max(1, fps || 60);
  const frame = Math.floor(time * safeFps + 1e-6);

  // Merge metadata defaults with current (possibly keyframed) effect params
  const mergedParams: Record<string, number | boolean | string> = {};
  for (const def of script.params) {
    const raw = effect.params[def.key];
    if (raw !== undefined) {
      mergedParams[def.key] = raw;
    } else {
      mergedParams[def.key] = def.defaultValue;
    }
  }
  for (const [k, v] of Object.entries(effect.params)) {
    if (!(k in mergedParams)) {
      mergedParams[k] = v;
    }
  }

  const baseSeed = hashSeed(`${script.id}:${obj.id}:${objectIndex}:${frame}`);
  const frameRng = createDeterministicRng(baseSeed);
  const sandboxMath = createDeterministicMath(frameRng);

  const fallbackSnapshot = structuredClone(obj);

  const ctx: ScriptExecutionContext = {
    time,
    duration,
    fps: safeFps,
    frame,
    index: objectIndex,
    objectId: obj.id,
    objectType: obj.type,
    objectName: obj.name,
    transform: obj.transform,
    material: obj.material,
    object: obj,
    random: (seedOffset = 0) => {
      const r = createDeterministicRng(
        (baseSeed + Math.imul(Math.floor(seedOffset * 1000) | 0, 2654435761)) >>> 0,
      );
      return r();
    },
    clamp: (v, min, max) => Math.max(min, Math.min(max, v)),
    lerp: (a, b, t) => a + (b - a) * t,
    smoothstep: (edge0, edge1, x) => {
      const span = edge1 - edge0;
      if (Math.abs(span) < 1e-8) return x >= edge1 ? 1 : 0;
      const t = Math.max(0, Math.min(1, (x - edge0) / span));
      return t * t * (3 - 2 * t);
    },
  };

  try {
    compiled.fn(ctx, Object.freeze({ ...mergedParams }), sandboxMath);
    sanitizeMutatedObject(obj, fallbackSnapshot);
    return { ok: true };
  } catch (err) {
    // Restore safe pre-script state on runtime error so scene never gets half-corrupted
    Object.assign(obj, fallbackSnapshot);
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
