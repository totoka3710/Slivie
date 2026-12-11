import paper from 'paper/dist/paper-core';
import {
  BezierPathData,
  BezierSubpath,
  BezierVertex,
  SceneObject,
  ShapeObject,
  ShapePrimitive,
} from '@shared/schema/project';
import { computeWorldMat2D, transformPoint2D } from '@shared/math/geometry';

export type BooleanOperation =
  | 'unite'
  | 'subtract'
  | 'intersect'
  | 'exclude'
  | 'fragment';

export type MorphPresetKind =
  | 'circle'
  | 'roundedRect'
  | 'star'
  | 'hexagon'
  | 'diamond'
  | 'heart'
  | 'arrow';

export interface BooleanShapeResult {
  x: number;
  y: number;
  width: number;
  height: number;
  bezierPath: BezierPathData;
  area: number;
}

export interface TrimmedCubicSegment {
  p0x: number;
  p0y: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  p3x: number;
  p3y: number;
}

export interface ClosestPathPointHit {
  subpathIndex: number;
  segmentIndex: number;
  t: number;
  x: number;
  y: number;
  distance: number;
}

const KAPPA = 0.5522847498307936; // 4 * (sqrt(2) - 1) / 3

let sharedPaperScope: paper.PaperScope | null = null;

function getPaperScope(): paper.PaperScope {
  if (!sharedPaperScope) {
    const scope = new paper.PaperScope();
    scope.setup(new scope.Size(1920, 1080));
    sharedPaperScope = scope;
  }
  sharedPaperScope.activate();
  sharedPaperScope.project.clear();
  return sharedPaperScope;
}

// ============================================================================
// Subpath Normalization & Cloning Utilities
// ============================================================================

export function getAllSubpaths(path: BezierPathData): BezierSubpath[] {
  const result: BezierSubpath[] = [
    { closed: path.closed, vertices: path.vertices },
  ];
  if (path.subpaths && path.subpaths.length > 0) {
    for (const sp of path.subpaths) {
      if (sp.vertices.length >= 2) {
        result.push(sp);
      }
    }
  }
  return result;
}

export function cloneBezierPath(path: BezierPathData): BezierPathData {
  return {
    closed: path.closed,
    vertices: path.vertices.map((v) => ({ ...v })),
    ...(path.subpaths && path.subpaths.length > 0
      ? {
          subpaths: path.subpaths.map((sp) => ({
            closed: sp.closed,
            vertices: sp.vertices.map((v) => ({ ...v })),
          })),
        }
      : {}),
  };
}

// ============================================================================
// Primitive Shapes & Built-in Presets -> Normalized BezierPathData [-0.5..0.5]
// ============================================================================

export function primitiveToBezierPath(params: {
  primitive: ShapePrimitive;
  width: number;
  height: number;
  cornerRadius?: number;
  sides?: number;
  innerRadius?: number;
  bezierPath?: BezierPathData;
}): BezierPathData {
  const { primitive, bezierPath } = params;
  if (primitive === 'custom' && bezierPath && bezierPath.vertices.length >= 2) {
    return cloneBezierPath(bezierPath);
  }

  const w = Math.max(2, params.width);
  const h = Math.max(2, params.height);

  if (primitive === 'rect') {
    return {
      closed: true,
      vertices: [
        { x: -0.5, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
        { x: 0.5, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
        { x: 0.5, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
        { x: -0.5, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
      ],
    };
  }

  if (primitive === 'roundedRect') {
    const rPx = Math.max(
      0,
      Math.min(params.cornerRadius ?? 0, Math.min(w, h) * 0.5),
    );
    if (rPx < 0.5) {
      return primitiveToBezierPath({ ...params, primitive: 'rect' });
    }
    const rx = rPx / w;
    const ry = rPx / h;
    const kx = rx * KAPPA;
    const ky = ry * KAPPA;
    return {
      closed: true,
      vertices: [
        { x: -0.5 + rx, y: -0.5, inX: -kx, inY: 0, outX: 0, outY: 0 },
        { x: 0.5 - rx, y: -0.5, inX: 0, inY: 0, outX: kx, outY: 0 },
        { x: 0.5, y: -0.5 + ry, inX: 0, inY: -ky, outX: 0, outY: 0 },
        { x: 0.5, y: 0.5 - ry, inX: 0, inY: 0, outX: 0, outY: ky },
        { x: 0.5 - rx, y: 0.5, inX: kx, inY: 0, outX: 0, outY: 0 },
        { x: -0.5 + rx, y: 0.5, inX: 0, inY: 0, outX: -kx, outY: 0 },
        { x: -0.5, y: 0.5 - ry, inX: 0, inY: ky, outX: 0, outY: 0 },
        { x: -0.5, y: -0.5 + ry, inX: 0, inY: 0, outX: 0, outY: -ky },
      ],
    };
  }

  if (primitive === 'ellipse') {
    const k = 0.5 * KAPPA;
    return {
      closed: true,
      vertices: [
        { x: 0, y: -0.5, inX: -k, inY: 0, outX: k, outY: 0 },
        { x: 0.5, y: 0, inX: 0, inY: -k, outX: 0, outY: k },
        { x: 0, y: 0.5, inX: k, inY: 0, outX: -k, outY: 0 },
        { x: -0.5, y: 0, inX: 0, inY: k, outX: 0, outY: -k },
      ],
    };
  }

  if (primitive === 'polygon') {
    const sides = Math.max(3, Math.min(24, Math.round(params.sides ?? 6)));
    const vertices: BezierVertex[] = [];
    for (let i = 0; i < sides; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI * 2) / sides;
      vertices.push({
        x: Math.cos(ang) * 0.5,
        y: Math.sin(ang) * 0.5,
        inX: 0,
        inY: 0,
        outX: 0,
        outY: 0,
      });
    }
    return { closed: true, vertices };
  }

  if (primitive === 'star') {
    const points = Math.max(3, Math.min(24, Math.round(params.sides ?? 5)));
    const inner = Math.max(0.1, Math.min(0.95, params.innerRadius ?? 0.46));
    const vertices: BezierVertex[] = [];
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? 0.5 : 0.5 * inner;
      const ang = -Math.PI / 2 + (i * Math.PI) / points;
      vertices.push({
        x: Math.cos(ang) * r,
        y: Math.sin(ang) * r,
        inX: 0,
        inY: 0,
        outX: 0,
        outY: 0,
      });
    }
    return { closed: true, vertices };
  }

  if (primitive === 'arrow') {
    const halfW = w * 0.5;
    const halfH = h * 0.5;
    const headLen = Math.min(halfW * 0.85, halfH * 1.4);
    const shaftRightNorm = (halfW - headLen) / w;
    const shaftHalfHNorm = 0.18; // 0.36 * 0.5
    return {
      closed: true,
      vertices: [
        { x: -0.5, y: -shaftHalfHNorm, inX: 0, inY: 0, outX: 0, outY: 0 },
        {
          x: shaftRightNorm,
          y: -shaftHalfHNorm,
          inX: 0,
          inY: 0,
          outX: 0,
          outY: 0,
        },
        { x: shaftRightNorm, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
        { x: 0.5, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
        { x: shaftRightNorm, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
        {
          x: shaftRightNorm,
          y: shaftHalfHNorm,
          inX: 0,
          inY: 0,
          outX: 0,
          outY: 0,
        },
        { x: -0.5, y: shaftHalfHNorm, inX: 0, inY: 0, outX: 0, outY: 0 },
      ],
    };
  }

  // Line primitive (open horizontal curve with 2 editable vertices)
  return {
    closed: false,
    vertices: [
      { x: -0.48, y: 0, inX: 0, inY: 0, outX: 0.25, outY: 0 },
      { x: 0.48, y: 0, inX: -0.25, inY: 0, outX: 0, outY: 0 },
    ],
  };
}

export function createMorphPresetPath(
  preset: MorphPresetKind,
  width = 360,
  height = 360,
): BezierPathData {
  switch (preset) {
    case 'circle':
      return primitiveToBezierPath({ primitive: 'ellipse', width, height });
    case 'roundedRect':
      return primitiveToBezierPath({
        primitive: 'roundedRect',
        width,
        height,
        cornerRadius: Math.min(width, height) * 0.14,
      });
    case 'star':
      return primitiveToBezierPath({
        primitive: 'star',
        width,
        height,
        sides: 5,
        innerRadius: 0.44,
      });
    case 'hexagon':
      return primitiveToBezierPath({
        primitive: 'polygon',
        width,
        height,
        sides: 6,
      });
    case 'diamond':
      return {
        closed: true,
        vertices: [
          { x: 0, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
          { x: 0.5, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
          { x: 0, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
          { x: -0.5, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
        ],
      };
    case 'arrow':
      return primitiveToBezierPath({ primitive: 'arrow', width, height });
    case 'heart':
      return {
        closed: true,
        vertices: [
          { x: 0, y: -0.22, inX: -0.14, inY: -0.28, outX: 0.14, outY: -0.28 },
          { x: 0.48, y: -0.14, inX: 0, inY: -0.26, outX: 0, outY: 0.24 },
          { x: 0, y: 0.48, inX: 0.22, inY: -0.12, outX: -0.22, outY: -0.12 },
          { x: -0.48, y: -0.14, inX: 0, inY: 0.24, outX: 0, outY: -0.26 },
        ],
      };
  }
}

// ============================================================================
// Cubic Bezier Evaluation, de Casteljau Subdivision & Direct Vertex Editing
// ============================================================================

export function evalCubicPoint(
  p0x: number,
  p0y: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  p3x: number,
  p3y: number,
  t: number,
): { x: number; y: number } {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const b0 = mt2 * mt;
  const b1 = 3 * mt2 * t;
  const b2 = 3 * mt * t2;
  const b3 = t2 * t;
  return {
    x: b0 * p0x + b1 * c1x + b2 * c2x + b3 * p3x,
    y: b0 * p0y + b1 * c1y + b2 * c2y + b3 * p3y,
  };
}

export function splitCubicSegment(
  seg: TrimmedCubicSegment,
  t: number,
): [TrimmedCubicSegment, TrimmedCubicSegment] {
  const u = Math.max(0, Math.min(1, t));
  const lerp = (a: number, b: number) => a + (b - a) * u;

  const q0x = lerp(seg.p0x, seg.c1x);
  const q0y = lerp(seg.p0y, seg.c1y);
  const q1x = lerp(seg.c1x, seg.c2x);
  const q1y = lerp(seg.c1y, seg.c2y);
  const q2x = lerp(seg.c2x, seg.p3x);
  const q2y = lerp(seg.c2y, seg.p3y);

  const r0x = lerp(q0x, q1x);
  const r0y = lerp(q0y, q1y);
  const r1x = lerp(q1x, q2x);
  const r1y = lerp(q1y, q2y);

  const sx = lerp(r0x, r1x);
  const sy = lerp(r0y, r1y);

  return [
    {
      p0x: seg.p0x,
      p0y: seg.p0y,
      c1x: q0x,
      c1y: q0y,
      c2x: r0x,
      c2y: r0y,
      p3x: sx,
      p3y: sy,
    },
    {
      p0x: sx,
      p0y: sy,
      c1x: r1x,
      c1y: r1y,
      c2x: q2x,
      c2y: q2y,
      p3x: seg.p3x,
      p3y: seg.p3y,
    },
  ];
}

export function sliceCubicSegment(
  seg: TrimmedCubicSegment,
  t0: number,
  t1: number,
): TrimmedCubicSegment {
  const a = Math.max(0, Math.min(1, t0));
  const b = Math.max(a, Math.min(1, t1));
  if (a <= 1e-6 && b >= 1 - 1e-6) return { ...seg };
  const [, right] = splitCubicSegment(seg, a);
  const denom = Math.max(1e-7, 1 - a);
  const localT = Math.max(0, Math.min(1, (b - a) / denom));
  const [middle] = splitCubicSegment(right, localT);
  return middle;
}

export function insertVertexOnBezierSegment(
  path: BezierPathData,
  segmentIndex: number,
  t = 0.5,
  subpathIndex = 0,
): BezierPathData {
  const cloned = cloneBezierPath(path);
  const target: BezierSubpath =
    subpathIndex === 0
      ? cloned
      : cloned.subpaths?.[subpathIndex - 1] ?? cloned;

  const verts = target.vertices;
  const n = verts.length;
  if (n < 2) return cloned;

  const segCount = target.closed ? n : n - 1;
  const idx0 = ((segmentIndex % segCount) + segCount) % segCount;
  const idx1 = (idx0 + 1) % n;
  const v0 = verts[idx0];
  const v1 = verts[idx1];

  const [left, right] = splitCubicSegment(
    {
      p0x: v0.x,
      p0y: v0.y,
      c1x: v0.x + v0.outX,
      c1y: v0.y + v0.outY,
      c2x: v1.x + v1.inX,
      c2y: v1.y + v1.inY,
      p3x: v1.x,
      p3y: v1.y,
    },
    t,
  );

  v0.outX = left.c1x - v0.x;
  v0.outY = left.c1y - v0.y;
  v1.inX = right.c2x - v1.x;
  v1.inY = right.c2y - v1.y;

  const newVert: BezierVertex = {
    x: left.p3x,
    y: left.p3y,
    inX: left.c2x - left.p3x,
    inY: left.c2y - left.p3y,
    outX: right.c1x - right.p0x,
    outY: right.c1y - right.p0y,
  };

  verts.splice(idx0 + 1, 0, newVert);
  return cloned;
}

export function deleteVertexFromBezierPath(
  path: BezierPathData,
  vertexIndex: number,
  subpathIndex = 0,
): BezierPathData {
  const cloned = cloneBezierPath(path);
  const target: BezierSubpath =
    subpathIndex === 0
      ? cloned
      : cloned.subpaths?.[subpathIndex - 1] ?? cloned;

  const minVerts = target.closed ? 3 : 2;
  if (
    target.vertices.length <= minVerts ||
    vertexIndex < 0 ||
    vertexIndex >= target.vertices.length
  ) {
    return cloned;
  }
  target.vertices.splice(vertexIndex, 1);
  return cloned;
}

export function updateBezierVertexInPath(
  path: BezierPathData,
  vertexIndex: number,
  patch: Partial<BezierVertex>,
  options: { mirrorOppositeHandle?: boolean; subpathIndex?: number } = {},
): BezierPathData {
  const cloned = cloneBezierPath(path);
  const subpathIndex = options.subpathIndex ?? 0;
  const target: BezierSubpath =
    subpathIndex === 0
      ? cloned
      : cloned.subpaths?.[subpathIndex - 1] ?? cloned;

  const v = target.vertices[vertexIndex];
  if (!v) return cloned;

  if (patch.x !== undefined) v.x = patch.x;
  if (patch.y !== undefined) v.y = patch.y;

  if (patch.inX !== undefined || patch.inY !== undefined) {
    if (patch.inX !== undefined) v.inX = patch.inX;
    if (patch.inY !== undefined) v.inY = patch.inY;
    if (options.mirrorOppositeHandle) {
      v.outX = -v.inX;
      v.outY = -v.inY;
    }
  } else if (patch.outX !== undefined || patch.outY !== undefined) {
    if (patch.outX !== undefined) v.outX = patch.outX;
    if (patch.outY !== undefined) v.outY = patch.outY;
    if (options.mirrorOppositeHandle) {
      v.inX = -v.outX;
      v.inY = -v.outY;
    }
  }

  return cloned;
}

export function toggleBezierVertexSmooth(
  path: BezierPathData,
  vertexIndex: number,
  subpathIndex = 0,
): BezierPathData {
  const cloned = cloneBezierPath(path);
  const target: BezierSubpath =
    subpathIndex === 0
      ? cloned
      : cloned.subpaths?.[subpathIndex - 1] ?? cloned;

  const verts = target.vertices;
  const n = verts.length;
  const v = verts[vertexIndex];
  if (!v || n < 2) return cloned;

  const hasHandles =
    Math.hypot(v.inX, v.inY) > 1e-4 || Math.hypot(v.outX, v.outY) > 1e-4;
  if (hasHandles) {
    v.inX = 0;
    v.inY = 0;
    v.outX = 0;
    v.outY = 0;
    return cloned;
  }

  const prev =
    vertexIndex > 0
      ? verts[vertexIndex - 1]
      : target.closed
        ? verts[n - 1]
        : v;
  const next =
    vertexIndex < n - 1 ? verts[vertexIndex + 1] : target.closed ? verts[0] : v;

  const tx = (next.x - prev.x) * 0.22;
  const ty = (next.y - prev.y) * 0.22;
  v.inX = -tx;
  v.inY = -ty;
  v.outX = tx;
  v.outY = ty;
  return cloned;
}

export function findClosestPointOnBezierPath(
  path: BezierPathData,
  normX: number,
  normY: number,
): ClosestPathPointHit | null {
  const subpaths = getAllSubpaths(path);
  let best: ClosestPathPointHit | null = null;

  subpaths.forEach((sp, spIdx) => {
    const verts = sp.vertices;
    const n = verts.length;
    if (n < 2) return;
    const segCount = sp.closed ? n : n - 1;
    const steps = 28;
    for (let s = 0; s < segCount; s++) {
      const v0 = verts[s];
      const v1 = verts[(s + 1) % n];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const pt = evalCubicPoint(
          v0.x,
          v0.y,
          v0.x + v0.outX,
          v0.y + v0.outY,
          v1.x + v1.inX,
          v1.y + v1.inY,
          v1.x,
          v1.y,
          t,
        );
        const d = Math.hypot(pt.x - normX, pt.y - normY);
        if (!best || d < best.distance) {
          best = {
            subpathIndex: spIdx,
            segmentIndex: s,
            t,
            x: pt.x,
            y: pt.y,
            distance: d,
          };
        }
      }
    }
  });

  return best;
}

// ============================================================================
// Stroke Trimming Animation (trimStart / trimEnd / trimOffset)
// ============================================================================

function approximateCubicLengthUpTo(
  seg: TrimmedCubicSegment,
  tMax: number,
  steps = 32,
): number {
  const clamped = Math.max(0, Math.min(1, tMax));
  if (clamped <= 0) return 0;
  let len = 0;
  let prevX = seg.p0x;
  let prevY = seg.p0y;
  for (let i = 1; i <= steps; i++) {
    const pt = evalCubicPoint(
      seg.p0x,
      seg.p0y,
      seg.c1x,
      seg.c1y,
      seg.c2x,
      seg.c2y,
      seg.p3x,
      seg.p3y,
      (clamped * i) / steps,
    );
    len += Math.hypot(pt.x - prevX, pt.y - prevY);
    prevX = pt.x;
    prevY = pt.y;
  }
  return len;
}

function approximateCubicLength(seg: TrimmedCubicSegment, steps = 32): number {
  return approximateCubicLengthUpTo(seg, 1, steps);
}

function findTAtArcLength(
  seg: TrimmedCubicSegment,
  targetDist: number,
): number {
  if (targetDist <= 0) return 0;
  const total = approximateCubicLength(seg, 32);
  if (targetDist >= total) return 1;

  // Monotone binary search gives sub-0.001px arc-length precision even on zero-handle cubics
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 18; iter++) {
    const mid = (lo + hi) * 0.5;
    if (approximateCubicLengthUpTo(seg, mid, 24) < targetDist) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) * 0.5;
}

function extractArcLengthInterval(
  segments: Array<{ seg: TrimmedCubicSegment; startLen: number; len: number }>,
  distStart: number,
  distEnd: number,
): TrimmedCubicSegment[] {
  const out: TrimmedCubicSegment[] = [];
  if (distEnd <= distStart + 1e-6) return out;
  for (const item of segments) {
    const segEnd = item.startLen + item.len;
    if (segEnd <= distStart + 1e-6 || item.startLen >= distEnd - 1e-6) {
      continue;
    }
    if (item.len <= 1e-7) continue;
    const localStart = Math.max(0, distStart - item.startLen);
    const localEnd = Math.min(item.len, distEnd - item.startLen);
    const t0 =
      localStart <= 1e-6 ? 0 : findTAtArcLength(item.seg, localStart);
    const t1 =
      localEnd >= item.len - 1e-6 ? 1 : findTAtArcLength(item.seg, localEnd);
    if (t1 > t0 + 1e-6) {
      out.push(sliceCubicSegment(item.seg, t0, t1));
    }
  }
  return out;
}

/**
 * Computes exact arc-length trimmed cubic Bezier contours in local pixel coordinates
 * (centered at 0,0 spanning [-width/2..width/2, -height/2..height/2]).
 * Supports `trimStart`, `trimEnd`, and continuous cyclic `trimOffset` wrapping on closed contours.
 */
export function extractTrimmedStrokeContours(params: {
  path: BezierPathData;
  width: number;
  height: number;
  trimStart: number;
  trimEnd: number;
  trimOffset: number;
}): TrimmedCubicSegment[][] {
  const { path, width, height, trimStart, trimEnd, trimOffset } = params;
  const sRaw = Math.max(0, Math.min(1, trimStart));
  const eRaw = Math.max(0, Math.min(1, trimEnd));
  const startFrac = Math.min(sRaw, eRaw);
  const endFrac = Math.max(sRaw, eRaw);
  const spanFrac = endFrac - startFrac;
  if (spanFrac <= 1e-5) return [];

  const contours: TrimmedCubicSegment[][] = [];
  const subpaths = getAllSubpaths(path);

  for (const sp of subpaths) {
    const verts = sp.vertices;
    const n = verts.length;
    if (n < 2) continue;
    const segCount = sp.closed ? n : n - 1;

    const measured: Array<{
      seg: TrimmedCubicSegment;
      startLen: number;
      len: number;
    }> = [];
    let totalLen = 0;

    for (let i = 0; i < segCount; i++) {
      const v0 = verts[i];
      const v1 = verts[(i + 1) % n];
      const seg: TrimmedCubicSegment = {
        p0x: v0.x * width,
        p0y: v0.y * height,
        c1x: (v0.x + v0.outX) * width,
        c1y: (v0.y + v0.outY) * height,
        c2x: (v1.x + v1.inX) * width,
        c2y: (v1.y + v1.inY) * height,
        p3x: v1.x * width,
        p3y: v1.y * height,
      };
      const len = approximateCubicLength(seg);
      measured.push({ seg, startLen: totalLen, len });
      totalLen += len;
    }

    if (totalLen <= 1e-5) continue;

    if (spanFrac >= 1 - 1e-5 && sp.closed) {
      contours.push(measured.map((m) => m.seg));
      continue;
    }

    if (sp.closed) {
      // Closed path wraps seamlessly around 0..1 with trimOffset
      const wrap = (v: number): number => ((v % 1) + 1) % 1;
      const u0 = wrap(startFrac + trimOffset);
      const u1 = u0 + spanFrac;

      if (u1 <= 1 + 1e-6) {
        const piece = extractArcLengthInterval(
          measured,
          u0 * totalLen,
          Math.min(1, u1) * totalLen,
        );
        if (piece.length > 0) contours.push(piece);
      } else {
        // Wraps past seam: stitch tail [u0..1] + head [0..(u1-1)] into one continuous contour!
        const tail = extractArcLengthInterval(measured, u0 * totalLen, totalLen);
        const head = extractArcLengthInterval(
          measured,
          0,
          (u1 - 1) * totalLen,
        );
        const combined = [...tail, ...head];
        if (combined.length > 0) contours.push(combined);
      }
    } else {
      // Open path: shift by offset and clamp to [0..1]
      const u0 = Math.max(0, Math.min(1, startFrac + trimOffset));
      const u1 = Math.max(0, Math.min(1, endFrac + trimOffset));
      if (u1 > u0 + 1e-5) {
        const piece = extractArcLengthInterval(
          measured,
          u0 * totalLen,
          u1 * totalLen,
        );
        if (piece.length > 0) contours.push(piece);
      }
    }
  }

  return contours;
}

// ============================================================================
// Vertex Path Morphing (Arc-Length Resampling + Optimal Cyclic Alignment)
// ============================================================================

interface Pt2 {
  x: number;
  y: number;
}

function resampleSubpathByArcLength(
  sp: BezierSubpath,
  sampleCount: number,
): Pt2[] {
  const verts = sp.vertices;
  const n = verts.length;
  if (n === 0) return [];
  if (n === 1) {
    return Array.from({ length: sampleCount }, () => ({
      x: verts[0].x,
      y: verts[0].y,
    }));
  }

  const segCount = sp.closed ? n : n - 1;
  const densePts: Pt2[] = [];
  const cumLen: number[] = [0];
  const stepsPerSeg = 24;

  for (let s = 0; s < segCount; s++) {
    const v0 = verts[s];
    const v1 = verts[(s + 1) % n];
    const startStep = s === 0 ? 0 : 1;
    for (let i = startStep; i <= stepsPerSeg; i++) {
      const pt = evalCubicPoint(
        v0.x,
        v0.y,
        v0.x + v0.outX,
        v0.y + v0.outY,
        v1.x + v1.inX,
        v1.y + v1.inY,
        v1.x,
        v1.y,
        i / stepsPerSeg,
      );
      if (densePts.length > 0) {
        const prev = densePts[densePts.length - 1];
        cumLen.push(
          cumLen[cumLen.length - 1] + Math.hypot(pt.x - prev.x, pt.y - prev.y),
        );
      }
      densePts.push(pt);
    }
  }

  const totalLen = cumLen[cumLen.length - 1];
  if (totalLen <= 1e-7) {
    return Array.from({ length: sampleCount }, () => ({ ...densePts[0] }));
  }

  const out: Pt2[] = [];
  const divisor = sp.closed ? sampleCount : Math.max(1, sampleCount - 1);
  let cursor = 0;

  for (let k = 0; k < sampleCount; k++) {
    const targetDist = (k / divisor) * totalLen;
    while (
      cursor + 1 < cumLen.length - 1 &&
      cumLen[cursor + 1] < targetDist
    ) {
      cursor++;
    }
    const d0 = cumLen[cursor];
    const d1 = cumLen[cursor + 1];
    const span = Math.max(1e-8, d1 - d0);
    const frac = Math.max(0, Math.min(1, (targetDist - d0) / span));
    const p0 = densePts[cursor];
    const p1 = densePts[cursor + 1];
    out.push({
      x: p0.x + (p1.x - p0.x) * frac,
      y: p0.y + (p1.y - p0.y) * frac,
    });
  }

  return out;
}

function signedPolygonArea(pts: Pt2[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function alignClosedRings(ringA: Pt2[], ringB: Pt2[]): Pt2[] {
  const n = ringA.length;
  if (n === 0 || ringB.length !== n) return ringB;

  const areaA = signedPolygonArea(ringA);
  const areaB = signedPolygonArea(ringB);
  const orientedB =
    areaA * areaB < 0 ? [...ringB].reverse() : [...ringB];

  let bestShift = 0;
  let bestCost = Infinity;
  for (let shift = 0; shift < n; shift++) {
    let cost = 0;
    for (let i = 0; i < n; i++) {
      const a = ringA[i];
      const b = orientedB[(i + shift) % n];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      cost += dx * dx + dy * dy;
    }
    if (cost < bestCost) {
      bestCost = cost;
      bestShift = shift;
    }
  }

  if (bestShift === 0) return orientedB;
  return [...orientedB.slice(bestShift), ...orientedB.slice(0, bestShift)];
}

function fitSmoothBezierFromSamples(pts: Pt2[], closed: boolean): BezierSubpath {
  const n = pts.length;
  const vertices: BezierVertex[] = [];
  const tension = 1 / 6;

  for (let i = 0; i < n; i++) {
    const curr = pts[i];
    const prev =
      i > 0 ? pts[i - 1] : closed ? pts[n - 1] : pts[0];
    const next =
      i < n - 1 ? pts[i + 1] : closed ? pts[0] : pts[n - 1];

    // Reduce handle magnitude around sharp corners so corners stay crisp during morph
    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);

    let smoothWeight = 1;
    if (l1 > 1e-6 && l2 > 1e-6) {
      const cosAngle = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (cosAngle < 0.35) {
        smoothWeight = 0;
      }
    } else {
      smoothWeight = 0;
    }

    const tx = (next.x - prev.x) * tension * smoothWeight;
    const ty = (next.y - prev.y) * tension * smoothWeight;

    vertices.push({
      x: curr.x,
      y: curr.y,
      inX: !closed && i === 0 ? 0 : -tx,
      inY: !closed && i === 0 ? 0 : -ty,
      outX: !closed && i === n - 1 ? 0 : tx,
      outY: !closed && i === n - 1 ? 0 : ty,
    });
  }

  return { closed, vertices };
}

function interpolateSingleSubpath(
  spA: BezierSubpath,
  spB: BezierSubpath,
  t: number,
  sampleCount = 64,
): BezierSubpath {
  const closed = spA.closed || spB.closed;
  const ptsA = resampleSubpathByArcLength(spA, sampleCount);
  let ptsB = resampleSubpathByArcLength(spB, sampleCount);

  if (closed) {
    ptsB = alignClosedRings(ptsA, ptsB);
  } else {
    // Choose forward or reversed orientation for open curves to minimize travel distance
    let costFwd = 0;
    let costRev = 0;
    for (let i = 0; i < sampleCount; i++) {
      const a = ptsA[i];
      const bf = ptsB[i];
      const br = ptsB[sampleCount - 1 - i];
      costFwd += (a.x - bf.x) ** 2 + (a.y - bf.y) ** 2;
      costRev += (a.x - br.x) ** 2 + (a.y - br.y) ** 2;
    }
    if (costRev < costFwd) {
      ptsB = [...ptsB].reverse();
    }
  }

  const blended: Pt2[] = [];
  for (let i = 0; i < sampleCount; i++) {
    blended.push({
      x: ptsA[i].x + (ptsB[i].x - ptsA[i].x) * t,
      y: ptsA[i].y + (ptsB[i].y - ptsA[i].y) * t,
    });
  }

  return fitSmoothBezierFromSamples(blended, closed);
}

function collapseSubpathToCentroid(sp: BezierSubpath): BezierSubpath {
  let cx = 0;
  let cy = 0;
  for (const v of sp.vertices) {
    cx += v.x;
    cy += v.y;
  }
  const denom = Math.max(1, sp.vertices.length);
  cx /= denom;
  cy /= denom;
  return {
    closed: sp.closed,
    vertices: [
      { x: cx, y: cy, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: cx, y: cy, inX: 0, inY: 0, outX: 0, outY: 0 },
    ],
  };
}

/**
 * Smoothly morphs any BezierPathData A into any BezierPathData B at `progress` in [0, 1].
 * Uses uniform arc-length resampling + signed area orientation + optimal cyclic shift alignment.
 */
export function interpolateBezierPaths(
  pathA: BezierPathData,
  pathB: BezierPathData,
  progress: number,
  sampleCount = 64,
): BezierPathData {
  const t = Math.max(0, Math.min(1, progress));
  if (t <= 1e-5) return cloneBezierPath(pathA);
  if (t >= 1 - 1e-5) return cloneBezierPath(pathB);

  const subA = getAllSubpaths(pathA);
  const subB = getAllSubpaths(pathB);
  const maxSubs = Math.max(subA.length, subB.length);

  const interpolatedSubs: BezierSubpath[] = [];
  for (let i = 0; i < maxSubs; i++) {
    const a = subA[i] ?? collapseSubpathToCentroid(subB[i]);
    const b = subB[i] ?? collapseSubpathToCentroid(subA[i]);
    interpolatedSubs.push(interpolateSingleSubpath(a, b, t, sampleCount));
  }

  const primary = interpolatedSubs[0];
  return {
    closed: primary.closed,
    vertices: primary.vertices,
    ...(interpolatedSubs.length > 1
      ? { subpaths: interpolatedSubs.slice(1) }
      : {}),
  };
}

/**
 * Returns the live BezierPathData for a ShapeObject, applying active vertex path morphing
 * (`morphTargetPath` & `morphProgress`) whenever present.
 */
export function resolveShapeBezierPath(shape: ShapeObject): BezierPathData {
  const basePath = primitiveToBezierPath({
    primitive: shape.primitive,
    width: shape.transform.width,
    height: shape.transform.height,
    cornerRadius: shape.cornerRadius,
    sides: shape.sides,
    innerRadius: shape.innerRadius,
    bezierPath: shape.bezierPath,
  });

  if (
    shape.morphTargetPath &&
    shape.morphTargetPath.vertices.length >= 2 &&
    shape.morphProgress > 1e-5
  ) {
    return interpolateBezierPaths(
      basePath,
      shape.morphTargetPath,
      shape.morphProgress,
    );
  }
  return basePath;
}

// ============================================================================
// Paper.js Headless Boolean Operations (All 5 Merge Shapes Operations)
// 1. unite     (合体)
// 2. subtract  (型抜き)
// 3. intersect (重なり抽出)
// 4. exclude   (単純型抜き)
// 5. fragment  (切り出し)
// ============================================================================

function shapeToPaperWorldItem(
  scope: paper.PaperScope,
  shape: ShapeObject,
  allObjects: Record<string, SceneObject>,
): paper.PathItem {
  const pathData = resolveShapeBezierPath(shape);
  const worldMat = computeWorldMat2D(shape.id, allObjects);
  const w = Math.max(2, shape.transform.width);
  const h = Math.max(2, shape.transform.height);

  const buildPaperPath = (sp: BezierSubpath): paper.Path => {
    const p = new scope.Path();
    for (const v of sp.vertices) {
      const anchor = transformPoint2D(worldMat, v.x * w, v.y * h);
      const handleInAbs = transformPoint2D(
        worldMat,
        (v.x + v.inX) * w,
        (v.y + v.inY) * h,
      );
      const handleOutAbs = transformPoint2D(
        worldMat,
        (v.x + v.outX) * w,
        (v.y + v.outY) * h,
      );
      p.add(
        new scope.Segment(
          new scope.Point(anchor.x, anchor.y),
          new scope.Point(handleInAbs.x - anchor.x, handleInAbs.y - anchor.y),
          new scope.Point(handleOutAbs.x - anchor.x, handleOutAbs.y - anchor.y),
        ),
      );
    }
    p.closed = true;
    return p;
  };

  const subs = getAllSubpaths(pathData);
  if (subs.length === 1) {
    return buildPaperPath(subs[0]);
  }
  const cp = new scope.CompoundPath({
    children: subs.map((sp) => buildPaperPath(sp)),
  });
  cp.fillRule = 'evenodd';
  return cp;
}

function extractSubPathsFromPaperItem(item: paper.PathItem): paper.Path[] {
  if (item instanceof paper.CompoundPath || (item.children && item.children.length > 0)) {
    const out: paper.Path[] = [];
    for (const child of item.children ?? []) {
      const p = child as paper.Path;
      if (p.segments && p.segments.length >= 2 && Math.abs(p.area) > 0.5) {
        out.push(p);
      }
    }
    return out;
  }
  const single = item as paper.Path;
  if (single.segments && single.segments.length >= 2 && Math.abs(single.area) > 0.5) {
    return [single];
  }
  return [];
}

/**
 * Splits a CompoundPath into disconnected outer-contour groups (each paired with any nested holes),
 * used by `fragment` (切り出し) so disjoint sliced pieces become independent editable shapes!
 */
function splitIntoIndependentRegions(
  scope: paper.PaperScope,
  item: paper.PathItem,
): paper.PathItem[] {
  const rawPaths = extractSubPathsFromPaperItem(item);
  if (rawPaths.length === 0) return [];
  if (rawPaths.length === 1) {
    const clone = rawPaths[0].clone({ insert: false }) as paper.Path;
    clone.closed = true;
    return [clone];
  }

  // Sort largest absolute area first so outer shells precede nested holes
  const sorted = [...rawPaths].sort(
    (a, b) => Math.abs(b.area) - Math.abs(a.area),
  );
  const clones = sorted.map((p) => {
    const c = p.clone({ insert: false }) as paper.Path;
    c.closed = true;
    return c;
  });

  // Determine containment depth for each contour using an interior test point
  const parentOf: Array<number | null> = clones.map(() => null);
  const depthOf: number[] = clones.map(() => 0);

  for (let i = 0; i < clones.length; i++) {
    const samplePt = clones[i].interiorPoint ?? clones[i].bounds.center;
    let bestParent: number | null = null;
    for (let j = i - 1; j >= 0; j--) {
      if (clones[j].contains(samplePt)) {
        bestParent = j;
        break;
      }
    }
    parentOf[i] = bestParent;
    depthOf[i] = bestParent !== null ? depthOf[bestParent] + 1 : 0;
  }

  // Every even-depth contour is an independent solid island; its immediate odd-depth children are its holes!
  const regions: paper.PathItem[] = [];
  for (let i = 0; i < clones.length; i++) {
    if (depthOf[i] % 2 !== 0) continue;
    const holes: paper.Path[] = [];
    for (let k = i + 1; k < clones.length; k++) {
      if (parentOf[k] === i && depthOf[k] === depthOf[i] + 1) {
        holes.push(clones[k]);
      }
    }
    if (holes.length === 0) {
      regions.push(clones[i]);
    } else {
      const cp = new scope.CompoundPath({
        children: [clones[i], ...holes],
      });
      cp.fillRule = 'evenodd';
      regions.push(cp);
    }
  }

  return regions;
}

function getPaperItemArea(item: paper.PathItem): number {
  const withArea = item as paper.Path | paper.CompoundPath;
  return typeof withArea.area === 'number' ? withArea.area : 0;
}

function paperItemToBooleanResult(
  item: paper.PathItem,
): BooleanShapeResult | null {
  const paths = extractSubPathsFromPaperItem(item);
  if (paths.length === 0) return null;

  const bounds = item.bounds;
  if (!bounds || bounds.width < 0.5 || bounds.height < 0.5) return null;

  const w = Math.max(2, bounds.width);
  const h = Math.max(2, bounds.height);
  const cx = bounds.center.x;
  const cy = bounds.center.y;

  const convertSubpath = (p: paper.Path): BezierSubpath => ({
    closed: p.closed,
    vertices: p.segments.map((seg) => ({
      x: (seg.point.x - cx) / w,
      y: (seg.point.y - cy) / h,
      inX: seg.handleIn.x / w,
      inY: seg.handleIn.y / h,
      outX: seg.handleOut.x / w,
      outY: seg.handleOut.y / h,
    })),
  });

  // Ensure largest contour is primary subpath (important for inspector / morph)
  const sortedPaths = [...paths].sort(
    (a, b) => Math.abs(b.area) - Math.abs(a.area),
  );
  const primary = convertSubpath(sortedPaths[0]);
  const extra = sortedPaths.slice(1).map(convertSubpath);

  const area = Math.abs(getPaperItemArea(item));
  if (area < 0.5) return null;

  return {
    x: Math.round(cx * 100) / 100,
    y: Math.round(cy * 100) / 100,
    width: Math.round(w * 100) / 100,
    height: Math.round(h * 100) / 100,
    bezierPath: {
      closed: primary.closed,
      vertices: primary.vertices,
      ...(extra.length > 0 ? { subpaths: extra } : {}),
    },
    area,
  };
}

/**
 * Executes any of the 5 Merge Shapes boolean operations on 2+ ShapeObjects using Paper.js.
 * - `unite` (合体): 1 combined silhouette
 * - `subtract` (型抜き): Shape[0] minus Shape[1..N]
 * - `intersect` (重なり抽出): Overlap of all selected shapes
 * - `exclude` (単純型抜き): Symmetric difference (XOR)
 * - `fragment` (切り出し): All disjoint atomic regions (e.g. A\B, B\A, A∩B)
 */
export function performBooleanOperation(
  shapes: ShapeObject[],
  allObjects: Record<string, SceneObject>,
  operation: BooleanOperation,
): BooleanShapeResult[] {
  if (shapes.length < 2) return [];

  const scope = getPaperScope();
  const paperItems = shapes.map((s) =>
    shapeToPaperWorldItem(scope, s, allObjects),
  );

  if (operation === 'fragment') {
    let pieces: paper.PathItem[] = splitIntoIndependentRegions(
      scope,
      paperItems[0],
    );

    for (let i = 1; i < paperItems.length; i++) {
      const incoming = paperItems[i];
      let remainingIncoming: paper.PathItem = incoming.clone({
        insert: false,
      }) as paper.PathItem;
      const nextPieces: paper.PathItem[] = [];

      for (const existing of pieces) {
        const overlap = existing.intersect(incoming, { insert: false });
        if (Math.abs(getPaperItemArea(overlap)) > 1.0) {
          nextPieces.push(...splitIntoIndependentRegions(scope, overlap));
        }
        const onlyExisting = existing.subtract(incoming, { insert: false });
        if (Math.abs(getPaperItemArea(onlyExisting)) > 1.0) {
          nextPieces.push(...splitIntoIndependentRegions(scope, onlyExisting));
        }
        if (Math.abs(getPaperItemArea(remainingIncoming)) > 1.0) {
          remainingIncoming = remainingIncoming.subtract(existing, {
            insert: false,
          });
        }
      }

      if (Math.abs(getPaperItemArea(remainingIncoming)) > 1.0) {
        nextPieces.push(
          ...splitIntoIndependentRegions(scope, remainingIncoming),
        );
      }

      pieces = nextPieces;
    }

    const results: BooleanShapeResult[] = [];
    for (const p of pieces) {
      const converted = paperItemToBooleanResult(p);
      if (converted) results.push(converted);
    }
    return results;
  }

  let acc: paper.PathItem = paperItems[0];
  for (let i = 1; i < paperItems.length; i++) {
    const rhs = paperItems[i];
    if (operation === 'unite') {
      acc = acc.unite(rhs, { insert: false });
    } else if (operation === 'subtract') {
      acc = acc.subtract(rhs, { insert: false });
    } else if (operation === 'intersect') {
      acc = acc.intersect(rhs, { insert: false });
    } else if (operation === 'exclude') {
      acc = acc.exclude(rhs, { insert: false });
    }
  }

  const res = paperItemToBooleanResult(acc);
  return res ? [res] : [];
}

/**
 * Computes the geometric area of a BezierPathData in pixel^2 using Paper.js.
 * Useful for verification and area conservation checks.
 */
export function computeBezierPathPixelArea(
  path: BezierPathData,
  width: number,
  height: number,
): number {
  const scope = getPaperScope();
  const subs = getAllSubpaths(path);
  const toPaper = (sp: BezierSubpath): paper.Path => {
    const p = new scope.Path();
    for (const v of sp.vertices) {
      p.add(
        new scope.Segment(
          new scope.Point(v.x * width, v.y * height),
          new scope.Point(v.inX * width, v.inY * height),
          new scope.Point(v.outX * width, v.outY * height),
        ),
      );
    }
    p.closed = sp.closed;
    return p;
  };
  if (subs.length === 1) {
    return Math.abs(toPaper(subs[0]).area);
  }
  const cp = new scope.CompoundPath({ children: subs.map(toPaper) });
  cp.fillRule = 'evenodd';
  return Math.abs(cp.area);
}
