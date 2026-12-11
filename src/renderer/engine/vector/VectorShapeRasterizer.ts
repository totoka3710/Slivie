import { BezierPathData, ShapeObject } from '@shared/schema/project';
import {
  extractTrimmedStrokeContours,
  getAllSubpaths,
  resolveShapeBezierPath,
} from './VectorEngine';

export interface VectorMaskRasterResult {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  sdfRangePx: number;
}

const INF = 1e12;

/**
 * Exact 1D squared Euclidean Distance Transform (Felzenszwalb & Huttenlocher, 2012).
 * Runs in strict O(n) time without approximation.
 */
function edt1d(
  f: Float32Array,
  n: number,
  d: Float32Array,
  v: Int32Array,
  z: Float32Array,
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;

  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) {
      k++;
    }
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

function edt2d(grid: Float32Array, width: number, height: number): void {
  const maxDim = Math.max(width, height);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  // Columns
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      f[y] = grid[y * width + x];
    }
    edt1d(f, height, d, v, z);
    for (let y = 0; y < height; y++) {
      grid[y * width + x] = d[y];
    }
  }

  // Rows
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      f[x] = grid[rowOff + x];
    }
    edt1d(f, width, d, v, z);
    for (let x = 0; x < width; x++) {
      grid[rowOff + x] = d[x];
    }
  }
}

/**
 * Computes an exact Euclidean Signed Distance Field (in pixels of the binary mask):
 * - Negative values = strictly inside the shape
 * - Zero = boundary
 * - Positive values = outside the shape
 */
export function computeSignedDistanceField(
  alphaMask: Uint8Array,
  width: number,
  height: number,
): Float32Array {
  const total = width * height;
  const distToOutside = new Float32Array(total);
  const distToInside = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const inside = alphaMask[i] >= 128;
    distToOutside[i] = inside ? INF : 0;
    distToInside[i] = inside ? 0 : INF;
  }

  edt2d(distToOutside, width, height);
  edt2d(distToInside, width, height);

  const sdf = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const inside = alphaMask[i] >= 128;
    if (inside) {
      // Negative inward distance (minus 0.5px boundary bias for subpixel zero-crossing)
      sdf[i] = -Math.max(0, Math.sqrt(distToOutside[i]) - 0.5);
    } else {
      sdf[i] = Math.max(0, Math.sqrt(distToInside[i]) - 0.5);
    }
  }
  return sdf;
}

export function traceBezierPathOnCanvas(
  ctx: CanvasRenderingContext2D,
  path: BezierPathData,
  width: number,
  height: number,
): void {
  const subpaths = getAllSubpaths(path);
  ctx.beginPath();
  for (const sp of subpaths) {
    const verts = sp.vertices;
    const n = verts.length;
    if (n < 2) continue;
    ctx.moveTo(verts[0].x * width, verts[0].y * height);
    const segCount = sp.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const v0 = verts[i];
      const v1 = verts[(i + 1) % n];
      ctx.bezierCurveTo(
        (v0.x + v0.outX) * width,
        (v0.y + v0.outY) * height,
        (v1.x + v1.inX) * width,
        (v1.y + v1.inY) * height,
        v1.x * width,
        v1.y * height,
      );
    }
    if (sp.closed) {
      ctx.closePath();
    }
  }
}

export function shapeNeedsCustomVectorRaster(shape: ShapeObject): boolean {
  if (shape.primitive === 'custom') return true;
  if (
    shape.morphTargetPath &&
    shape.morphTargetPath.vertices.length >= 2 &&
    shape.morphProgress > 1e-5
  ) {
    return true;
  }
  return false;
}

export function shapeHasTrimmedStroke(shape: ShapeObject): boolean {
  const st = shape.material.stroke;
  if (!st.enabled || st.width <= 0) return false;
  return (
    st.trimStart > 1e-4 ||
    st.trimEnd < 1 - 1e-4 ||
    Math.abs(st.trimOffset) > 1e-4 ||
    (Array.isArray(st.dashArray) && st.dashArray.length > 0)
  );
}

/**
 * Rasterizes a custom/morphed/trimmed ShapeObject into a packed RGBA8 GPU mask texture:
 * - R: crisp anti-aliased fill silhouette (using `evenodd` rule for boolean holes)
 * - G: normalized Euclidean Signed Distance Field (128 = edge, <128 = interior, >128 = exterior)
 *      used by LiquidGlassShader for exact 3D bevel refraction normals & specular rim!
 * - B: crisp anti-aliased trimmed stroke silhouette (`trimStart`, `trimEnd`, `trimOffset`)
 * - A: 255
 */
export function rasterizeVectorShapeMask(params: {
  path: BezierPathData;
  objWidth: number;
  objHeight: number;
  padPx: number;
  strokeEnabled: boolean;
  strokeWidth: number;
  trimStart: number;
  trimEnd: number;
  trimOffset: number;
  dashArray?: number[];
  computeSdf: boolean;
  qualityScale: number;
}): VectorMaskRasterResult | null {
  const {
    path,
    objWidth,
    objHeight,
    padPx,
    strokeEnabled,
    strokeWidth,
    trimStart,
    trimEnd,
    trimOffset,
    dashArray,
    computeSdf,
    qualityScale,
  } = params;

  const expandedW = Math.max(4, objWidth + padPx * 2);
  const expandedH = Math.max(4, objHeight + padPx * 2);

  // Cap raster resolution for crisp 60fps interactivity (and downscale SDF grid if huge)
  const maxTexDim = Math.round(1024 * Math.max(0.5, Math.min(1.5, qualityScale)));
  const scale = Math.min(
    Math.max(0.5, qualityScale),
    maxTexDim / Math.max(expandedW, expandedH),
  );
  const texW = Math.max(16, Math.round(expandedW * scale));
  const texH = Math.max(16, Math.round(expandedH * scale));
  const scaleX = texW / expandedW;
  const scaleY = texH / expandedH;

  const fillCanvas = document.createElement('canvas');
  fillCanvas.width = texW;
  fillCanvas.height = texH;
  const fillCtx = fillCanvas.getContext('2d');
  if (!fillCtx) return null;

  // 1. Rasterize Fill Silhouette (evenodd supports compound holes from Subtract/Exclude!)
  const hasClosedContour = getAllSubpaths(path).some((sp) => sp.closed);
  if (hasClosedContour) {
    fillCtx.save();
    fillCtx.translate(texW * 0.5, texH * 0.5);
    fillCtx.scale(scaleX, scaleY);
    traceBezierPathOnCanvas(fillCtx, path, objWidth, objHeight);
    fillCtx.fillStyle = '#ffffff';
    fillCtx.fill('evenodd');
    fillCtx.restore();
  }
  const fillData = fillCtx.getImageData(0, 0, texW, texH).data;

  // 2. Rasterize Trimmed Stroke Silhouette (arc-length exact trimStart / trimEnd / trimOffset)
  let strokeData: Uint8ClampedArray | null = null;
  if (strokeEnabled && strokeWidth > 0) {
    const strokeCanvas = document.createElement('canvas');
    strokeCanvas.width = texW;
    strokeCanvas.height = texH;
    const strokeCtx = strokeCanvas.getContext('2d');
    if (strokeCtx) {
      const trimmedContours = extractTrimmedStrokeContours({
        path,
        width: objWidth,
        height: objHeight,
        trimStart,
        trimEnd,
        trimOffset,
      });

      strokeCtx.save();
      strokeCtx.translate(texW * 0.5, texH * 0.5);
      strokeCtx.scale(scaleX, scaleY);
      strokeCtx.strokeStyle = '#ffffff';
      strokeCtx.lineWidth = strokeWidth;
      strokeCtx.lineCap = 'round';
      strokeCtx.lineJoin = 'round';
      if (dashArray && dashArray.length > 0) {
        strokeCtx.setLineDash(dashArray);
      }

      for (const contour of trimmedContours) {
        if (contour.length === 0) continue;
        strokeCtx.beginPath();
        strokeCtx.moveTo(contour[0].p0x, contour[0].p0y);
        for (const seg of contour) {
          strokeCtx.bezierCurveTo(
            seg.c1x,
            seg.c1y,
            seg.c2x,
            seg.c2y,
            seg.p3x,
            seg.p3y,
          );
        }
        strokeCtx.stroke();
      }
      strokeCtx.restore();
      strokeData = strokeCtx.getImageData(0, 0, texW, texH).data;
    }
  }

  // 3. Compute Signed Distance Field in local pixels for Liquid Glass bevel refraction
  const sdfRangePx = 96;
  const totalPx = texW * texH;
  const out = new Uint8ClampedArray(totalPx * 4);

  let sdfAtTexRes: Float32Array | null = null;
  if (computeSdf && hasClosedContour) {
    // Compute EDT on a fast grid (max 256px) and bilinearly upsample to texW x texH for smooth normals
    const sdfScale = Math.min(1, 256 / Math.max(texW, texH));
    const sdfW = Math.max(16, Math.round(texW * sdfScale));
    const sdfH = Math.max(16, Math.round(texH * sdfScale));
    const binaryMask = new Uint8Array(sdfW * sdfH);

    for (let y = 0; y < sdfH; y++) {
      const sy = Math.min(texH - 1, Math.floor((y + 0.5) / sdfScale));
      for (let x = 0; x < sdfW; x++) {
        const sx = Math.min(texW - 1, Math.floor((x + 0.5) / sdfScale));
        binaryMask[y * sdfW + x] = fillData[(sy * texW + sx) * 4 + 3];
      }
    }

    const sdfSmall = computeSignedDistanceField(binaryMask, sdfW, sdfH);
    const localPxPerSdfCell =
      1 / Math.max(1e-5, ((scaleX + scaleY) * 0.5) * sdfScale);

    sdfAtTexRes = new Float32Array(totalPx);
    for (let y = 0; y < texH; y++) {
      const fy = ((y + 0.5) * sdfH) / texH - 0.5;
      const y0 = Math.max(0, Math.min(sdfH - 1, Math.floor(fy)));
      const y1 = Math.max(0, Math.min(sdfH - 1, y0 + 1));
      const wy = Math.max(0, Math.min(1, fy - y0));
      for (let x = 0; x < texW; x++) {
        const fx = ((x + 0.5) * sdfW) / texW - 0.5;
        const x0 = Math.max(0, Math.min(sdfW - 1, Math.floor(fx)));
        const x1 = Math.max(0, Math.min(sdfW - 1, x0 + 1));
        const wx = Math.max(0, Math.min(1, fx - x0));

        const s00 = sdfSmall[y0 * sdfW + x0];
        const s10 = sdfSmall[y0 * sdfW + x1];
        const s01 = sdfSmall[y1 * sdfW + x0];
        const s11 = sdfSmall[y1 * sdfW + x1];
        const top = s00 + (s10 - s00) * wx;
        const bot = s01 + (s11 - s01) * wx;
        sdfAtTexRes[y * texW + x] = (top + (bot - top) * wy) * localPxPerSdfCell;
      }
    }
  }

  for (let i = 0; i < totalPx; i++) {
    const fillA = fillData[i * 4 + 3];
    const strokeA = strokeData ? strokeData[i * 4 + 3] : 0;
    let sdfByte = fillA >= 128 ? 64 : 192;
    if (sdfAtTexRes) {
      const normalized = Math.max(
        -1,
        Math.min(1, sdfAtTexRes[i] / sdfRangePx),
      );
      sdfByte = Math.round(128 + normalized * 127);
    }
    out[i * 4 + 0] = fillA;
    out[i * 4 + 1] = sdfByte;
    out[i * 4 + 2] = strokeA;
    out[i * 4 + 3] = 255;
  }

  return {
    width: texW,
    height: texH,
    rgba: out,
    sdfRangePx,
  };
}

/**
 * Generates a deterministic cache key for a ShapeObject's vector mask texture.
 */
export function buildVectorMaskCacheKey(
  shape: ShapeObject,
  padPx: number,
  computeSdf: boolean,
  qualityScale: number,
): string {
  const path = resolveShapeBezierPath(shape);
  const st = shape.material.stroke;
  const vertSig = getAllSubpaths(path)
    .map(
      (sp) =>
        `${sp.closed ? 1 : 0}:${sp.vertices
          .map(
            (v) =>
              `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.inX.toFixed(4)},${v.inY.toFixed(4)},${v.outX.toFixed(4)},${v.outY.toFixed(4)}`,
          )
          .join(';')}`,
    )
    .join('|');
  return [
    Math.round(shape.transform.width),
    Math.round(shape.transform.height),
    Math.round(padPx),
    computeSdf ? 1 : 0,
    qualityScale.toFixed(2),
    st.enabled ? 1 : 0,
    st.width.toFixed(2),
    st.trimStart.toFixed(4),
    st.trimEnd.toFixed(4),
    st.trimOffset.toFixed(4),
    (st.dashArray ?? []).join(','),
    vertSig,
  ].join('#');
}
