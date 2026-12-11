import { GuideLine, SceneObject, Transform3D } from '../schema/project';

export interface Mat2D {
  // 3x3 affine matrix in row-major [a, c, tx, b, d, ty, 0, 0, 1]
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

export interface BoundingBox2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
}

export interface SmartSnapGuide {
  orientation: 'horizontal' | 'vertical';
  position: number;
  kind: 'center' | 'edge' | 'canvas' | 'grid' | 'guide' | 'spacing';
  label?: string;
}

export interface SnapResult {
  x: number;
  y: number;
  activeGuides: SmartSnapGuide[];
}

export const IDENTITY_MAT2D: Mat2D = {
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  tx: 0,
  ty: 0,
};

export function multiplyMat2D(parent: Mat2D, local: Mat2D): Mat2D {
  return {
    a: parent.a * local.a + parent.c * local.b,
    b: parent.b * local.a + parent.d * local.b,
    c: parent.a * local.c + parent.c * local.d,
    d: parent.b * local.c + parent.d * local.d,
    tx: parent.a * local.tx + parent.c * local.ty + parent.tx,
    ty: parent.b * local.tx + parent.d * local.ty + parent.ty,
  };
}

export function invertMat2D(m: Mat2D): Mat2D {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-8) {
    return IDENTITY_MAT2D;
  }
  const invDet = 1 / det;
  return {
    a: m.d * invDet,
    b: -m.b * invDet,
    c: -m.c * invDet,
    d: m.a * invDet,
    tx: (m.c * m.ty - m.d * m.tx) * invDet,
    ty: (m.b * m.tx - m.a * m.ty) * invDet,
  };
}

export function transformPoint2D(m: Mat2D, x: number, y: number): { x: number; y: number } {
  return {
    x: m.a * x + m.c * y + m.tx,
    y: m.b * x + m.d * y + m.ty,
  };
}

/**
 * Computes the local 2D affine matrix from Transform3D.
 * Parent-relative coordinates: when an object has a parent container, its (x, y)
 * are relative to the parent's center (or top-left? Wait: using parent's center (0,0)
 * or parent's local coordinate frame makes rotation/scaling around anchor natural!).
 * Specifically:
 * - Root object: (x, y) is in canvas space (0..width, 0..height), e.g., (960, 540) = center.
 * - Child object: (x, y) is in parent's local space where (0, 0) is the parent's center!
 */
export function getLocalMat2D(t: Transform3D): Mat2D {
  const rad = (t.rz * Math.PI) / 180;
  // Approximate 3D foreshortening on X/Y when rx/ry are rotated
  const cosRx = Math.cos((t.rx * Math.PI) / 180);
  const cosRy = Math.cos((t.ry * Math.PI) / 180);
  const sx = t.scaleX * cosRy;
  const sy = t.scaleY * cosRx;

  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const anchorOffsetX = (0.5 - t.anchorX) * t.width;
  const anchorOffsetY = (0.5 - t.anchorY) * t.height;

  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;

  return {
    a,
    b,
    c,
    d,
    tx: t.x + a * anchorOffsetX + c * anchorOffsetY,
    ty: t.y + b * anchorOffsetX + d * anchorOffsetY,
  };
}

export function computeWorldMat2D(
  objectId: string,
  objects: Record<string, SceneObject>,
  visited = new Set<string>(),
): Mat2D {
  const obj = objects[objectId];
  if (!obj || visited.has(objectId)) {
    return IDENTITY_MAT2D;
  }
  visited.add(objectId);
  const local = getLocalMat2D(obj.transform);
  if (obj.parentId && objects[obj.parentId]) {
    const parentWorld = computeWorldMat2D(obj.parentId, objects, visited);
    return multiplyMat2D(parentWorld, local);
  }
  return local;
}

export function computeWorldZ(
  objectId: string,
  objects: Record<string, SceneObject>,
  visited = new Set<string>(),
): number {
  const obj = objects[objectId];
  if (!obj || visited.has(objectId)) {
    return 0;
  }
  visited.add(objectId);
  const parentZ = obj.parentId ? computeWorldZ(obj.parentId, objects, visited) : 0;
  return parentZ + obj.transform.z;
}

export function computeObjectWorldAABB(
  obj: SceneObject,
  objects: Record<string, SceneObject>,
): BoundingBox2D {
  const world = computeWorldMat2D(obj.id, objects);
  const hw = obj.transform.width * 0.5;
  const hh = obj.transform.height * 0.5;
  const corners = [
    transformPoint2D(world, -hw, -hh),
    transformPoint2D(world, hw, -hh),
    transformPoint2D(world, hw, hh),
    transformPoint2D(world, -hw, hh),
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of corners) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    centerX: (minX + maxX) * 0.5,
    centerY: (minY + maxY) * 0.5,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function hitTestObjectAtCanvasPoint(
  obj: SceneObject,
  objects: Record<string, SceneObject>,
  canvasX: number,
  canvasY: number,
): boolean {
  const world = computeWorldMat2D(obj.id, objects);
  const inv = invertMat2D(world);
  const localPt = transformPoint2D(inv, canvasX, canvasY);
  const hw = obj.transform.width * 0.5;
  const hh = obj.transform.height * 0.5;
  if (Math.abs(localPt.x) > hw || Math.abs(localPt.y) > hh) {
    return false;
  }
  if (
    (obj.type === 'shape' && obj.primitive === 'ellipse') ||
    (obj.type === 'container' && obj.primitive === 'ellipse')
  ) {
    const nx = localPt.x / Math.max(hw, 1e-4);
    const ny = localPt.y / Math.max(hh, 1e-4);
    return nx * nx + ny * ny <= 1;
  }
  return true;
}

/**
 * Computes smart snapping for a dragged object in world canvas coordinates:
 * - Canvas center & borders
 * - Other objects' edges, centers, and equal-spacing intervals
 * - User guides & optional grid
 */
export function computeCanvasSnap(params: {
  targetCenterX: number;
  targetCenterY: number;
  targetWidth: number;
  targetHeight: number;
  excludeIds: Set<string>;
  objects: Record<string, SceneObject>;
  canvasWidth: number;
  canvasHeight: number;
  guides: GuideLine[];
  showGuides: boolean;
  showGrid: boolean;
  gridSize: number;
  thresholdPx: number;
  disableSnap: boolean;
}): SnapResult {
  const {
    targetCenterX,
    targetCenterY,
    targetWidth,
    targetHeight,
    excludeIds,
    objects,
    canvasWidth,
    canvasHeight,
    guides,
    showGuides,
    showGrid,
    gridSize,
    thresholdPx,
    disableSnap,
  } = params;

  if (disableSnap) {
    return { x: targetCenterX, y: targetCenterY, activeGuides: [] };
  }

  let bestDx = Infinity;
  let bestDy = Infinity;
  let snappedX = targetCenterX;
  let snappedY = targetCenterY;
  const activeGuides: SmartSnapGuide[] = [];
  let bestGuideX: SmartSnapGuide | null = null;
  let bestGuideY: SmartSnapGuide | null = null;

  const halfW = targetWidth * 0.5;
  const halfH = targetHeight * 0.5;
  const targetXs = [
    { offset: -halfW, value: targetCenterX - halfW },
    { offset: 0, value: targetCenterX },
    { offset: halfW, value: targetCenterX + halfW },
  ];
  const targetYs = [
    { offset: -halfH, value: targetCenterY - halfH },
    { offset: 0, value: targetCenterY },
    { offset: halfH, value: targetCenterY + halfH },
  ];

  const trySnapX = (lineX: number, kind: SmartSnapGuide['kind'], label?: string): void => {
    for (const tx of targetXs) {
      const dist = Math.abs(lineX - tx.value);
      if (dist <= thresholdPx && dist < bestDx) {
        bestDx = dist;
        snappedX = lineX - tx.offset;
        bestGuideX = { orientation: 'vertical', position: lineX, kind, label };
      }
    }
  };

  const trySnapY = (lineY: number, kind: SmartSnapGuide['kind'], label?: string): void => {
    for (const ty of targetYs) {
      const dist = Math.abs(lineY - ty.value);
      if (dist <= thresholdPx && dist < bestDy) {
        bestDy = dist;
        snappedY = lineY - ty.offset;
        bestGuideY = { orientation: 'horizontal', position: lineY, kind, label };
      }
    }
  };

  // 1. Canvas center & edges
  trySnapX(0, 'canvas');
  trySnapX(canvasWidth * 0.5, 'canvas', 'Canvas Center');
  trySnapX(canvasWidth, 'canvas');
  trySnapY(0, 'canvas');
  trySnapY(canvasHeight * 0.5, 'canvas', 'Canvas Center');
  trySnapY(canvasHeight, 'canvas');

  // 2. User guides
  if (showGuides) {
    for (const g of guides) {
      if (g.orientation === 'vertical') {
        trySnapX(g.position, 'guide');
      } else {
        trySnapY(g.position, 'guide');
      }
    }
  }

  // 3. Other visible objects (edges + centers + equal spacing)
  const otherBoxes: BoundingBox2D[] = [];
  for (const obj of Object.values(objects)) {
    if (!obj.visible || excludeIds.has(obj.id)) continue;
    const box = computeObjectWorldAABB(obj, objects);
    otherBoxes.push(box);
    trySnapX(box.minX, 'edge');
    trySnapX(box.centerX, 'center');
    trySnapX(box.maxX, 'edge');
    trySnapY(box.minY, 'edge');
    trySnapY(box.centerY, 'center');
    trySnapY(box.maxY, 'edge');
  }

  // Equal spacing check among sorted horizontal/vertical neighbors
  if (otherBoxes.length >= 2) {
    const sortedX = [...otherBoxes].sort((a, b) => a.centerX - b.centerX);
    for (let i = 0; i < sortedX.length - 1; i++) {
      const left = sortedX[i];
      const right = sortedX[i + 1];
      const gap = right.minX - left.maxX;
      if (gap > 0) {
        // Right of right with equal gap
        const candidateRightCenter = right.maxX + gap + halfW;
        if (Math.abs(candidateRightCenter - targetCenterX) <= thresholdPx && Math.abs(candidateRightCenter - targetCenterX) < bestDx) {
          bestDx = Math.abs(candidateRightCenter - targetCenterX);
          snappedX = candidateRightCenter;
          bestGuideX = {
            orientation: 'vertical',
            position: right.maxX + gap * 0.5,
            kind: 'spacing',
            label: `${Math.round(gap)}px`,
          };
        }
        // Left of left with equal gap
        const candidateLeftCenter = left.minX - gap - halfW;
        if (Math.abs(candidateLeftCenter - targetCenterX) <= thresholdPx && Math.abs(candidateLeftCenter - targetCenterX) < bestDx) {
          bestDx = Math.abs(candidateLeftCenter - targetCenterX);
          snappedX = candidateLeftCenter;
          bestGuideX = {
            orientation: 'vertical',
            position: left.minX - gap * 0.5,
            kind: 'spacing',
            label: `${Math.round(gap)}px`,
          };
        }
      }
    }
  }

  // 4. Grid snap (if no tighter object/guide snap hit)
  if (showGrid && gridSize >= 4) {
    if (bestDx === Infinity) {
      const gx = Math.round(targetCenterX / gridSize) * gridSize;
      if (Math.abs(gx - targetCenterX) <= thresholdPx) {
        snappedX = gx;
        bestGuideX = { orientation: 'vertical', position: gx, kind: 'grid' };
      }
    }
    if (bestDy === Infinity) {
      const gy = Math.round(targetCenterY / gridSize) * gridSize;
      if (Math.abs(gy - targetCenterY) <= thresholdPx) {
        snappedY = gy;
        bestGuideY = { orientation: 'horizontal', position: gy, kind: 'grid' };
      }
    }
  }

  if (bestGuideX) activeGuides.push(bestGuideX);
  if (bestGuideY) activeGuides.push(bestGuideY);

  return { x: snappedX, y: snappedY, activeGuides };
}

export function hexToRgbaTuple(
  hex: string,
  alpha = 1,
): [number, number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return [
      Number.isFinite(r) ? r : 0,
      Number.isFinite(g) ? g : 0,
      Number.isFinite(b) ? b : 0,
      alpha,
    ];
  }
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0,
    alpha,
  ];
}

export function formatTimelineTime(
  seconds: number,
  fps: number,
  format: 'seconds' | 'frames',
): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (format === 'frames') {
    const frame = Math.floor((clamped - Math.floor(clamped)) * fps + 1e-6);
    const ff = String(Math.min(fps - 1, Math.max(0, frame))).padStart(2, '0');
    return `${mm}:${ss}:${ff}`;
  }
  const centis = Math.floor((clamped - Math.floor(clamped)) * 100 + 1e-6);
  const cc = String(Math.min(99, Math.max(0, centis))).padStart(2, '0');
  return `${mm}:${ss}.${cc}`;
}
