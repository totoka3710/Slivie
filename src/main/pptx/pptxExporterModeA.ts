import fs from 'node:fs';
import path from 'node:path';
import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import {
  BezierPathData,
  ChartObject,
  CodeObject,
  ContainerObject,
  FillSpec,
  ImageObject,
  MathObject,
  Model3DObject,
  SceneObject,
  ShapeObject,
  SlivieProject,
  StrokeSpec,
  TextObject,
  VideoObject,
} from '@shared/schema/project';
import {
  ExportProgressEvent,
  ExportResult,
  PptxModeAExportOptions,
  PptxModeAGlassStrategy,
} from '@shared/schema/export';
import {
  evaluateProjectAtState,
  PlaybackEvaluationState,
} from '@shared/evaluator/TimelineEvaluator';
import {
  ProjectedSlideObject2D,
  resolveApArrivalStates,
  resolveOrderedProjectedSlideObjects,
} from '@shared/export/exportSchedule';
import { resolveDisplayedText } from '@shared/math/textInterpolation';
import { hexToRgbaTuple } from '@shared/math/geometry';
import { isTrackAudible } from '@shared/audio/audioWaveform';
import { evaluateProjectAssetsAvailability } from '../projectIO';
import { encodeRgbaToPng } from '../export/pngEncoder';
import {
  buildCreationIdExtLstXml,
  buildFillXml,
  buildSrgbColorXml,
  computeSlideEmuMetrics,
  deterministicCreationGuid,
  escapeXml,
  normalizeHex6,
  OoxmlPresentationBuilder,
  REL_TYPE,
  SlideRelEntry,
} from './ooxmlPackageBuilder';

export interface ModeABakedGlassRequest {
  evalState: PlaybackEvaluationState;
  targetObjectId: string;
  cropLeft: number;
  cropTop: number;
  cropWidth: number;
  cropHeight: number;
  canvasWidth: number;
  canvasHeight: number;
}

export interface ModeAExportProvider {
  /** GPU WebGL2 renderer callback for Liquid Glass baked-blur PNGs (optional; software fallback used in headless Node) */
  renderGlassBackdropPng?: (
    req: ModeABakedGlassRequest,
  ) => Promise<Uint8Array | null>;
  /** GPU WebGL2 snapshot callback for 3D models / non-native objects */
  renderObjectSnapshotPng?: (
    req: ModeABakedGlassRequest,
  ) => Promise<Uint8Array | null>;
}

// ============================================================================
// Pure-TS Software Liquid Glass Baked-Blur PNG Fallback (for Headless / Node)
// ============================================================================

function sampleFillRgbAtUv(
  fill: FillSpec,
  u: number,
  v: number,
): [number, number, number, number] {
  if (fill.type === 'none') return [0, 0, 0, 0];
  if (fill.type === 'solid') return hexToRgbaTuple(fill.color, fill.opacity);

  const stops =
    fill.stops.length >= 2
      ? [...fill.stops].sort((a, b) => a.offset - b.offset)
      : [
          { offset: 0, color: '#0f172a', opacity: 1 },
          { offset: 1, color: '#1e293b', opacity: 1 },
        ];

  let t = 0;
  if (fill.type === 'linearGradient') {
    const rad = ((fill.angle - 90) * Math.PI) / 180;
    t = (u - 0.5) * Math.cos(rad) + (v - 0.5) * Math.sin(rad) + 0.5;
  } else {
    t = Math.hypot(u - fill.centerX, v - fill.centerY) / Math.max(0.01, fill.radius);
  }
  t = Math.max(0, Math.min(1, t));

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t >= a.offset && t <= b.offset) {
      const f = (t - a.offset) / Math.max(1e-4, b.offset - a.offset);
      const ca = hexToRgbaTuple(a.color, a.opacity);
      const cb = hexToRgbaTuple(b.color, b.opacity);
      return [
        ca[0] + (cb[0] - ca[0]) * f,
        ca[1] + (cb[1] - ca[1]) * f,
        ca[2] + (cb[2] - ca[2]) * f,
        ca[3] + (cb[3] - ca[3]) * f,
      ];
    }
  }
  const last = stops[stops.length - 1];
  return hexToRgbaTuple(last.color, last.opacity);
}

function boxBlurRgbaSeparable(
  rgba: Float32Array,
  w: number,
  h: number,
  radius: number,
): Float32Array {
  const r = Math.max(1, Math.min(28, Math.round(radius)));
  const temp = new Float32Array(rgba.length);
  const out = new Float32Array(rgba.length);
  const inv = 1 / (2 * r + 1);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let k = -r; k <= r; k++) {
        const sx = Math.max(0, Math.min(w - 1, x + k));
        const idx = (y * w + sx) * 4;
        sr += rgba[idx];
        sg += rgba[idx + 1];
        sb += rgba[idx + 2];
        sa += rgba[idx + 3];
      }
      const d = (y * w + x) * 4;
      temp[d] = sr * inv;
      temp[d + 1] = sg * inv;
      temp[d + 2] = sb * inv;
      temp[d + 3] = sa * inv;
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let k = -r; k <= r; k++) {
        const sy = Math.max(0, Math.min(h - 1, y + k));
        const idx = (sy * w + x) * 4;
        sr += temp[idx];
        sg += temp[idx + 1];
        sb += temp[idx + 2];
        sa += temp[idx + 3];
      }
      const d = (y * w + x) * 4;
      out[d] = sr * inv;
      out[d + 1] = sg * inv;
      out[d + 2] = sb * inv;
      out[d + 3] = sa * inv;
    }
  }
  return out;
}

/**
 * Software multi-pass blurred Liquid Glass PNG generator used when Mode A runs
 * headless in Node.js (e.g. unit tests) without a live Electron WebGL2 window.
 */
function renderSoftwareBakedGlassPng(params: {
  project: SlivieProject;
  target: ProjectedSlideObject2D;
  underlying: ProjectedSlideObject2D[];
  applyRoundedAlphaClip: boolean;
}): Uint8Array {
  const { project, target, underlying, applyRoundedAlphaClip } = params;
  const canvasW = Math.max(1, project.settings.width);
  const canvasH = Math.max(1, project.settings.height);

  // Cap software raster size so unit tests stay sub-20ms while preserving crisp blur gradients
  const scale = Math.min(1, 256 / Math.max(target.width, target.height, 1));
  const outW = Math.max(16, Math.round(target.width * scale));
  const outH = Math.max(16, Math.round(target.height * scale));
  const left = target.centerX - target.width * 0.5;
  const top = target.centerY - target.height * 0.5;

  const buf = new Float32Array(outW * outH * 4);

  // 1. Sample project background & underlying objects inside target's region
  for (let y = 0; y < outH; y++) {
    const cy = top + ((y + 0.5) / outH) * target.height;
    const bgV = Math.max(0, Math.min(1, cy / canvasH));
    for (let x = 0; x < outW; x++) {
      const cx = left + ((x + 0.5) / outW) * target.width;
      const bgU = Math.max(0, Math.min(1, cx / canvasW));
      const bg = sampleFillRgbAtUv(project.settings.background, bgU, bgV);
      let r = bg[0];
      let g = bg[1];
      let b = bg[2];

      for (const under of underlying) {
        const ul = under.centerX - under.width * 0.5;
        const ut = under.centerY - under.height * 0.5;
        if (
          cx >= ul &&
          cx <= ul + under.width &&
          cy >= ut &&
          cy <= ut + under.height
        ) {
          const uu = (cx - ul) / Math.max(1, under.width);
          const uv = (cy - ut) / Math.max(1, under.height);
          const uf = sampleFillRgbAtUv(under.obj.material.fill, uu, uv);
          const a = uf[3] * under.obj.material.opacity;
          r = r * (1 - a) + uf[0] * a;
          g = g * (1 - a) + uf[1] * a;
          b = b * (1 - a) + uf[2] * a;
        }
      }

      const idx = (y * outW + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 1;
    }
  }

  // 2. Two-pass separable Gaussian approximation matching glass.backdropBlur
  const glass = target.obj.material.glass;
  const blurRad = Math.max(2, glass.backdropBlur * scale * 0.55);
  const blurred1 = boxBlurRgbaSeparable(buf, outW, outH, blurRad);
  const blurred = boxBlurRgbaSeparable(blurred1, outW, outH, Math.max(1, blurRad * 0.7));

  // 3. Apply backdrop saturation/brightness/contrast, base glass tint & directional specular rim
  const outU8 = new Uint8Array(outW * outH * 4);
  const cornerR =
    applyRoundedAlphaClip && 'cornerRadius' in target.obj
      ? Math.min(
          Math.min(outW, outH) * 0.5,
          ((target.obj as { cornerRadius?: number }).cornerRadius ?? 0) * scale,
        )
      : 0;
  const specAngleRad = (glass.specularAngle * Math.PI) / 180;
  const lightX = Math.cos(specAngleRad);
  const lightY = Math.sin(specAngleRad);

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const u = (x + 0.5) / outW;
      const v = (y + 0.5) / outH;
      const idx = (y * outW + x) * 4;

      let r = blurred[idx];
      let g = blurred[idx + 1];
      let b = blurred[idx + 2];

      // Backdrop grading
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = luma + (r - luma) * glass.backdropSaturation;
      g = luma + (g - luma) * glass.backdropSaturation;
      b = luma + (b - luma) * glass.backdropSaturation;
      r = (r - 0.5) * glass.backdropContrast + 0.5 + glass.backdropBrightness;
      g = (g - 0.5) * glass.backdropContrast + 0.5 + glass.backdropBrightness;
      b = (b - 0.5) * glass.backdropContrast + 0.5 + glass.backdropBrightness;

      // Base fill tint
      const tint = sampleFillRgbAtUv(target.obj.material.fill, u, v);
      const tintAlpha = Math.max(0, Math.min(1, tint[3]));
      r = r * (1 - tintAlpha) + tint[0] * tintAlpha;
      g = g * (1 - tintAlpha) + tint[1] * tintAlpha;
      b = b * (1 - tintAlpha) + tint[2] * tintAlpha;

      // Specular rim near edges
      const edgeDist = Math.min(x, outW - 1 - x, y, outH - 1 - y);
      const rimBand = Math.max(2, glass.specularWidth * scale);
      if (edgeDist < rimBand && glass.specularIntensity > 0) {
        const nx = (u - 0.5) * 2;
        const ny = (v - 0.5) * 2;
        const len = Math.max(0.001, Math.hypot(nx, ny));
        const align = Math.max(0.15, (nx / len) * lightX + (ny / len) * lightY);
        const rim = (1 - edgeDist / rimBand) * glass.specularIntensity * align * 0.45;
        r += rim;
        g += rim;
        b += rim;
      }

      // Rounded rect alpha clipping when embedded behind text/math/code/chart
      let alpha = target.obj.material.opacity;
      if (applyRoundedAlphaClip && cornerR > 0.5) {
        const px = Math.abs(x + 0.5 - outW * 0.5) - (outW * 0.5 - cornerR);
        const py = Math.abs(y + 0.5 - outH * 0.5) - (outH * 0.5 - cornerR);
        const dist = Math.hypot(Math.max(px, 0), Math.max(py, 0)) - cornerR;
        if (dist > 0.5) alpha = 0;
        else if (dist > -0.5) alpha *= 0.5 - dist;
      }

      outU8[idx] = Math.round(Math.max(0, Math.min(1, r)) * 255);
      outU8[idx + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
      outU8[idx + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
      outU8[idx + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }

  return encodeRgbaToPng(outU8, outW, outH, false);
}

// ============================================================================
// OOXML Geometry, Stroke, Morph Naming, Math OMML & Native Chart Builders
// ============================================================================

function buildMorphObjectName(obj: SceneObject, suffix = ''): string {
  const raw = (obj.name || obj.id).trim();
  if (raw.startsWith('!!')) {
    return suffix ? `${raw}_${suffix}` : raw;
  }
  const cleanLabel = raw.replace(/[\r\n\t]+/g, ' ').slice(0, 36);
  const shortId = obj.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(-10) || 'obj';
  const base = `!!${cleanLabel}__${shortId}`;
  return suffix ? `${base}_${suffix}` : base;
}

function buildStrokeXml(
  stroke: StrokeSpec,
  pxToEmu: (px: number) => number,
  extraGlassRim?: { intensity: number; opacity: number },
): string {
  if (stroke.enabled && stroke.width > 0.05) {
    const wEmu = Math.max(6350, pxToEmu(stroke.width));
    const dashXml =
      stroke.dashArray && stroke.dashArray.length > 0
        ? `<a:prstDash val="dash"/>`
        : '';
    return `<a:ln w="${wEmu}"><a:solidFill>${buildSrgbColorXml(stroke.color, 1)}</a:solidFill>${dashXml}</a:ln>`;
  }
  if (extraGlassRim && extraGlassRim.intensity > 0.05) {
    const rimAlpha = Math.max(
      0.18,
      Math.min(0.65, extraGlassRim.intensity * 0.45 * extraGlassRim.opacity),
    );
    return `<a:ln w="12700"><a:solidFill>${buildSrgbColorXml('#FFFFFF', rimAlpha)}</a:solidFill></a:ln>`;
  }
  return `<a:ln><a:noFill/></a:ln>`;
}

function buildCustomBezierGeomXml(pathData: BezierPathData): string {
  const COORD_MAX = 100000;
  const mapX = (nx: number): number =>
    Math.round((nx + 0.5) * COORD_MAX);
  const mapY = (ny: number): number =>
    Math.round((ny + 0.5) * COORD_MAX);

  const emitContour = (
    vertices: BezierPathData['vertices'],
    closed: boolean,
  ): string => {
    if (vertices.length < 2) return '';
    const cmds: string[] = [];
    const v0 = vertices[0];
    cmds.push(`<a:moveTo><a:pt x="${mapX(v0.x)}" y="${mapY(v0.y)}"/></a:moveTo>`);

    const segCount = closed ? vertices.length : vertices.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = vertices[i];
      const b = vertices[(i + 1) % vertices.length];
      const hasHandles =
        Math.abs(a.outX) > 1e-4 ||
        Math.abs(a.outY) > 1e-4 ||
        Math.abs(b.inX) > 1e-4 ||
        Math.abs(b.inY) > 1e-4;
      if (hasHandles) {
        cmds.push(
          `<a:cubicBezTo>` +
            `<a:pt x="${mapX(a.x + a.outX)}" y="${mapY(a.y + a.outY)}"/>` +
            `<a:pt x="${mapX(b.x + b.inX)}" y="${mapY(b.y + b.inY)}"/>` +
            `<a:pt x="${mapX(b.x)}" y="${mapY(b.y)}"/>` +
            `</a:cubicBezTo>`,
        );
      } else {
        cmds.push(`<a:lnTo><a:pt x="${mapX(b.x)}" y="${mapY(b.y)}"/></a:lnTo>`);
      }
    }
    if (closed) {
      cmds.push(`<a:close/>`);
    }
    return `<a:path w="${COORD_MAX}" h="${COORD_MAX}">${cmds.join('')}</a:path>`;
  };

  const pathXmlParts: string[] = [];
  const mainP = emitContour(pathData.vertices, pathData.closed);
  if (mainP) pathXmlParts.push(mainP);
  for (const sub of pathData.subpaths ?? []) {
    const sp = emitContour(sub.vertices, sub.closed);
    if (sp) pathXmlParts.push(sp);
  }

  return (
    `<a:custGeom>` +
    `<a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/>` +
    `<a:rect l="0" t="0" r="r" b="b"/>` +
    `<a:pathLst>${pathXmlParts.join('')}</a:pathLst>` +
    `</a:custGeom>`
  );
}

function buildGeometryXmlForShape(
  obj: ShapeObject | ContainerObject,
  projW: number,
  projH: number,
): string {
  if (obj.type === 'shape') {
    if (obj.primitive === 'custom' && obj.bezierPath && obj.bezierPath.vertices.length >= 2) {
      return buildCustomBezierGeomXml(obj.bezierPath);
    }
    if (
      obj.morphTargetPath &&
      obj.morphProgress >= 0.5 &&
      obj.morphTargetPath.vertices.length >= 2
    ) {
      return buildCustomBezierGeomXml(obj.morphTargetPath);
    }
    switch (obj.primitive) {
      case 'rect':
        return `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
      case 'roundedRect': {
        const minDim = Math.max(2, Math.min(projW, projH));
        const adj = Math.max(
          0,
          Math.min(50000, Math.round((obj.cornerRadius / minDim) * 100000)),
        );
        return `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom>`;
      }
      case 'ellipse':
        return `<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>`;
      case 'polygon': {
        const map: Record<number, string> = {
          3: 'triangle',
          4: 'diamond',
          5: 'pentagon',
          6: 'hexagon',
          7: 'heptagon',
          8: 'octagon',
          10: 'decagon',
          12: 'dodecagon',
        };
        const prst = map[Math.round(obj.sides)] ?? 'hexagon';
        return `<a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>`;
      }
      case 'star': {
        const starMap: Record<number, string> = {
          4: 'star4',
          5: 'star5',
          6: 'star6',
          7: 'star7',
          8: 'star8',
          10: 'star10',
          12: 'star12',
        };
        const prst = starMap[Math.round(obj.sides)] ?? 'star5';
        const adj = Math.max(
          10000,
          Math.min(48000, Math.round((obj.innerRadius ?? 0.45) * 50000)),
        );
        return `<a:prstGeom prst="${prst}"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom>`;
      }
      case 'arrow':
        return `<a:prstGeom prst="rightArrow"><a:avLst/></a:prstGeom>`;
      case 'line':
        return `<a:prstGeom prst="line"><a:avLst/></a:prstGeom>`;
      default:
        return `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
    }
  }

  // ContainerObject
  if (obj.primitive === 'ellipse') {
    return `<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>`;
  }
  if (obj.primitive === 'custom' && obj.shapePath && obj.shapePath.vertices.length >= 2) {
    return buildCustomBezierGeomXml(obj.shapePath);
  }
  if (obj.primitive === 'roundedRect' && obj.cornerRadius > 0.5) {
    const minDim = Math.max(2, Math.min(projW, projH));
    const adj = Math.max(
      0,
      Math.min(50000, Math.round((obj.cornerRadius / minDim) * 100000)),
    );
    return `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom>`;
  }
  return `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
}

function buildXfrmXml(params: {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotationDeg: number;
  pxToEmu: (px: number) => number;
  degToOoxmlAngle: (deg: number) => number;
}): string {
  const { centerX, centerY, width, height, rotationDeg, pxToEmu, degToOoxmlAngle } =
    params;
  const cx = Math.max(6350, pxToEmu(width));
  const cy = Math.max(6350, pxToEmu(height));
  const x = pxToEmu(centerX - width * 0.5);
  const y = pxToEmu(centerY - height * 0.5);
  const rotAttr =
    Math.abs(rotationDeg) > 0.05 ? ` rot="${degToOoxmlAngle(rotationDeg)}"` : '';
  return `<a:xfrm${rotAttr}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
}

function buildSimpleTranslucentGlassFillXml(obj: SceneObject): string {
  const fill = obj.material.fill;
  const op = obj.material.opacity;
  if (fill.type === 'none') {
    return `<a:solidFill>${buildSrgbColorXml('#FFFFFF', Math.max(0.22, 0.28 * op))}</a:solidFill>`;
  }
  if (fill.type === 'solid') {
    // Keep clearly visible translucent surface in PowerPoint while preserving hue
    const effectiveAlpha = Math.max(0.2, Math.min(0.82, fill.opacity * op));
    return `<a:solidFill>${buildSrgbColorXml(fill.color, effectiveAlpha)}</a:solidFill>`;
  }
  return buildFillXml(fill, Math.max(0.25, Math.min(0.85, op)));
}

/**
 * Converts a basic LaTeX equation string into valid Office Math Markup Language (OMML `<m:oMath>`)
 * so PowerPoint renders it as an editable equation and `importPptxFromFile` restores a `MathObject`.
 */
function buildSimpleOmmlRunXml(latex: string, fontSizeHpt: number, colorHex: string): string {
  const rPr = `<a:rPr lang="en-US" sz="${fontSizeHpt}"><a:solidFill><a:srgbClr val="${normalizeHex6(colorHex)}"/></a:solidFill><a:latin typeface="Cambria Math"/></a:rPr>`;
  const emitRun = (text: string): string =>
    `<m:r>${rPr}<m:t>${escapeXml(text)}</m:t></m:r>`;

  // Handle common LaTeX tokens (\frac{a}{b}, \sqrt{x}, x^{2}, x_{i}, Greek) cleanly
  let src = latex.trim();
  const greekMap: Record<string, string> = {
    '\\alpha': 'α',
    '\\beta': 'β',
    '\\gamma': 'γ',
    '\\delta': 'δ',
    '\\theta': 'θ',
    '\\lambda': 'λ',
    '\\mu': 'μ',
    '\\pi': 'π',
    '\\sigma': 'σ',
    '\\omega': 'ω',
    '\\Sigma': 'Σ',
    '\\Delta': 'Δ',
    '\\Omega': 'Ω',
    '\\infty': '∞',
    '\\times': '×',
    '\\cdot': '·',
    '\\pm': '±',
    '\\le': '≤',
    '\\ge': '≥',
    '\\neq': '≠',
    '\\approx': '≈',
    '\\rightarrow': '→',
    '\\Rightarrow': '⇒',
  };
  for (const [k, v] of Object.entries(greekMap)) {
    src = src.split(k).join(v);
  }

  // Extract \frac{num}{den} recursively when present
  const fracMatch = /^(.*?)\\frac\{([^{}]+)\}\{([^{}]+)\}(.*)$/.exec(src);
  if (fracMatch) {
    const before = fracMatch[1].trim();
    const num = fracMatch[2].trim();
    const den = fracMatch[3].trim();
    const after = fracMatch[4].trim();
    return (
      (before ? emitRun(before) : '') +
      `<m:f><m:num>${emitRun(num)}</m:num><m:den>${emitRun(den)}</m:den></m:f>` +
      (after ? emitRun(after) : '')
    );
  }

  const sqrtMatch = /^(.*?)\\sqrt\{([^{}]+)\}(.*)$/.exec(src);
  if (sqrtMatch) {
    const before = sqrtMatch[1].trim();
    const body = sqrtMatch[2].trim();
    const after = sqrtMatch[3].trim();
    return (
      (before ? emitRun(before) : '') +
      `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${emitRun(body)}</m:e></m:rad>` +
      (after ? emitRun(after) : '')
    );
  }

  return emitRun(src || 'x = 0');
}

function buildOoxmlChartXml(chart: ChartObject): string {
  const rows = chart.tableData;
  const header = rows[0] ?? ['Category', 'Series 1'];
  const dataRows = rows.slice(1);
  const categories = dataRows.map((r, i) => String(r[0] ?? `Item ${i + 1}`));
  const seriesCount = Math.max(1, header.length - 1);

  const buildStrRef = (vals: string[]): string =>
    `<c:strLit><c:ptCount val="${vals.length}"/>` +
    vals
      .map((v, i) => `<c:pt idx="${i}"><c:v>${escapeXml(v)}</c:v></c:pt>`)
      .join('') +
    `</c:strLit>`;

  const buildNumRef = (vals: number[]): string =>
    `<c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>` +
    vals
      .map((v, i) => `<c:pt idx="${i}"><c:v>${Number.isFinite(v) ? v : 0}</c:v></c:pt>`)
      .join('') +
    `</c:numLit>`;

  const palette =
    chart.palette.length > 0
      ? chart.palette
      : ['#3b82f6', '#ec4899', '#10b981', '#f59e0b', '#a855f7'];

  const seriesXmlParts: string[] = [];
  for (let s = 0; s < seriesCount; s++) {
    const serName = String(header[s + 1] ?? `Series ${s + 1}`);
    const serVals = dataRows.map((r) => {
      const n = Number(r[s + 1]);
      return Number.isFinite(n) ? n : 0;
    });
    const colHex = normalizeHex6(palette[s % palette.length]);

    if (chart.chartType === 'scatter') {
      const xVals = dataRows.map((r, i) => {
        const n = Number(r[0]);
        return Number.isFinite(n) ? n : i + 1;
      });
      seriesXmlParts.push(
        `<c:ser>` +
          `<c:idx val="${s}"/><c:order val="${s}"/>` +
          `<c:tx><c:v>${escapeXml(serName)}</c:v></c:tx>` +
          `<c:spPr><a:solidFill><a:srgbClr val="${colHex}"/></a:solidFill></c:spPr>` +
          `<c:xVal>${buildNumRef(xVals)}</c:xVal>` +
          `<c:yVal>${buildNumRef(serVals)}</c:yVal>` +
          `</c:ser>`,
      );
    } else {
      seriesXmlParts.push(
        `<c:ser>` +
          `<c:idx val="${s}"/><c:order val="${s}"/>` +
          `<c:tx><c:v>${escapeXml(serName)}</c:v></c:tx>` +
          `<c:spPr><a:solidFill><a:srgbClr val="${colHex}"/></a:solidFill></c:spPr>` +
          `<c:cat>${buildStrRef(categories)}</c:cat>` +
          `<c:val>${buildNumRef(serVals)}</c:val>` +
          `</c:ser>`,
      );
    }
  }

  let plotAreaBody = '';
  const hasAxes = chart.chartType !== 'pie';
  if (chart.chartType === 'pie') {
    plotAreaBody = `<c:pieChart><c:varyColors val="1"/>${seriesXmlParts[0] ?? ''}</c:pieChart>`;
  } else if (chart.chartType === 'line') {
    plotAreaBody =
      `<c:lineChart><c:grouping val="standard"/>${seriesXmlParts.join('')}` +
      `<c:axId val="1"/><c:axId val="2"/></c:lineChart>`;
  } else if (chart.chartType === 'scatter') {
    plotAreaBody =
      `<c:scatterChart><c:scatterStyle val="lineMarker"/>${seriesXmlParts.join('')}` +
      `<c:axId val="1"/><c:axId val="2"/></c:scatterChart>`;
  } else {
    const barDir =
      chart.chartType === 'bar_horizontal' || chart.chartType === 'band'
        ? 'bar'
        : 'col';
    const grouping =
      chart.chartType === 'bar_stacked_100' || chart.chartType === 'band'
        ? 'percentStacked'
        : chart.chartType === 'bar_stacked'
          ? 'stacked'
          : 'clustered';
    plotAreaBody =
      `<c:barChart><c:barDir val="${barDir}"/><c:grouping val="${grouping}"/>` +
      `${seriesXmlParts.join('')}` +
      `<c:axId val="1"/><c:axId val="2"/></c:barChart>`;
  }

  const axesXml = hasAxes
    ? `<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx>` +
      `<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>`
    : '';

  const titleXml = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escapeXml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
    : `<c:autoTitleDeleted val="1"/>`;

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<c:chart>` +
    titleXml +
    `<c:plotArea><c:layout/>${plotAreaBody}${axesXml}</c:plotArea>` +
    (chart.showLegend ? `<c:legend><c:legendPos val="b"/></c:legend>` : '') +
    `</c:chart>` +
    `</c:chartSpace>`
  );
}

function resolveAssetBinary(
  project: SlivieProject,
  assetId: string,
  statuses: Record<string, AssetAvailabilityInfo>,
): { bytes: Uint8Array; ext: string } | null {
  const asset = project.assets[assetId];
  if (!asset) return null;
  const st = statuses[assetId];
  const candidatePath =
    (st?.online && st.resolvedPath && fs.existsSync(st.resolvedPath)
      ? st.resolvedPath
      : null) ??
    (asset.absolutePath && fs.existsSync(asset.absolutePath)
      ? asset.absolutePath
      : null);

  if (candidatePath) {
    const ext = path.extname(candidatePath).replace(/^\./, '').toLowerCase() || 'png';
    return {
      bytes: new Uint8Array(fs.readFileSync(candidatePath)),
      ext,
    };
  }

  if (st?.dataUrl && st.dataUrl.startsWith('data:')) {
    const comma = st.dataUrl.indexOf(',');
    if (comma > 0) {
      const meta = st.dataUrl.slice(5, comma);
      const mime = meta.split(';')[0] ?? 'image/png';
      const body = st.dataUrl.slice(comma + 1);
      const bytes = meta.includes('base64')
        ? new Uint8Array(Buffer.from(body, 'base64'))
        : new Uint8Array(Buffer.from(decodeURIComponent(body), 'utf8'));
      const extMap: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/svg+xml': 'svg',
        'image/webp': 'webp',
        'image/gif': 'gif',
        'audio/wav': 'wav',
        'audio/mpeg': 'mp3',
        'video/mp4': 'mp4',
      };
      return { bytes, ext: extMap[mime] ?? 'png' };
    }
  }

  return null;
}

function buildTextBodyXml(params: {
  text: string;
  fontFamily: string;
  fontSizeHpt: number;
  fontWeight: number;
  colorHex: string;
  align: 'left' | 'center' | 'right';
  paddingEmu: number;
  verticalAnchor?: 't' | 'ctr' | 'b';
}): string {
  const {
    text,
    fontFamily,
    fontSizeHpt,
    fontWeight,
    colorHex,
    align,
    paddingEmu,
    verticalAnchor = 'ctr',
  } = params;
  const algnAttr = align === 'center' ? 'ctr' : align === 'right' ? 'r' : 'l';
  const boldAttr = fontWeight >= 600 ? ' b="1"' : ' b="0"';
  const cleanHex = normalizeHex6(colorHex);
  const safeFont = escapeXml(fontFamily || 'Segoe UI');
  const lines = (text || '').split(/\r?\n/);

  const pXml = lines
    .map(
      (line) =>
        `<a:p>` +
        `<a:pPr algn="${algnAttr}"/>` +
        (line.length > 0
          ? `<a:r>` +
            `<a:rPr lang="ja-JP" sz="${fontSizeHpt}"${boldAttr} dirty="0">` +
            `<a:solidFill><a:srgbClr val="${cleanHex}"/></a:solidFill>` +
            `<a:latin typeface="${safeFont}"/><a:ea typeface="${safeFont}"/>` +
            `</a:rPr>` +
            `<a:t>${escapeXml(line)}</a:t>` +
            `</a:r>`
          : `<a:endParaRPr lang="ja-JP" sz="${fontSizeHpt}"/>`) +
        `</a:p>`,
    )
    .join('');

  return (
    `<p:txBody>` +
    `<a:bodyPr wrap="square" lIns="${paddingEmu}" tIns="${paddingEmu}" rIns="${paddingEmu}" bIns="${paddingEmu}" anchor="${verticalAnchor}"/>` +
    `<a:lstStyle/>` +
    pXml +
    `</p:txBody>`
  );
}

// ============================================================================
// Main Mode A `.pptx` Exporter Entrypoint (SPEC.md §8.2)
// ============================================================================

export async function exportPptxModeA(params: {
  jobId: string;
  project: SlivieProject;
  outputPath: string;
  options: PptxModeAExportOptions;
  provider?: ModeAExportProvider;
  assetStatuses?: Record<string, AssetAvailabilityInfo>;
  currentProjectPath?: string | null;
  signal?: AbortSignal;
  onProgress?: (ev: ExportProgressEvent) => void;
}): Promise<ExportResult> {
  const {
    jobId,
    project,
    outputPath,
    options,
    provider,
    currentProjectPath,
    signal,
    onProgress,
  } = params;

  const glassStrategy: PptxModeAGlassStrategy =
    options.glassStrategy ?? 'baked-blur';
  const includeAudio = options.includeAudio ?? true;

  const emit = (
    stage: ExportProgressEvent['stage'],
    percent: number,
    currentItem: number,
    totalItems: number,
    message: string,
  ): void => {
    onProgress?.({
      jobId,
      format: 'pptx-mode-a',
      stage,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      currentItem,
      totalItems,
      message,
    });
  };

  try {
    const statuses =
      params.assetStatuses ??
      evaluateProjectAssetsAvailability(project, currentProjectPath);
    const states = resolveApArrivalStates(project);
    const metrics = computeSlideEmuMetrics(
      project.settings.width,
      project.settings.height,
    );

    emit(
      'preparing',
      5,
      0,
      states.length,
      `Preparing Mode A PPTX (${states.length} AP slide(s), glass=${glassStrategy})...`,
    );

    const builder = new OoxmlPresentationBuilder({
      title: project.meta.name || 'Slivie Presentation',
      slideCxEmu: metrics.slideCxEmu,
      slideCyEmu: metrics.slideCyEmu,
    });

    const warnings: string[] = [];
    let bakedGlassPngCount = 0;

    // Collect audible audio clips for optional per-slide embedding
    const audibleAudioClips = includeAudio
      ? Object.values(project.clips).filter(
          (c) =>
            c.kind === 'audio' &&
            c.gain > 1e-4 &&
            isTrackAudible(c.trackId, project.tracks),
        )
      : [];

    for (let sIdx = 0; sIdx < states.length; sIdx++) {
      if (signal?.aborted) {
        emit('canceled', 0, sIdx, states.length, 'PPTX Mode A export canceled.');
        return { canceled: true, jobId, format: 'pptx-mode-a' };
      }

      const ap = states[sIdx];
      const slideNum = sIdx + 1;
      const prevApTime = sIdx > 0 ? states[sIdx - 1].time : -1e-4;

      emit(
        'rendering',
        10 + (sIdx / Math.max(1, states.length)) * 75,
        slideNum,
        states.length,
        `Building Slide ${slideNum} / ${states.length} (${ap.name})...`,
      );

      const evalState: PlaybackEvaluationState = {
        currentTime: ap.time,
        playbackMode: 'rehearsal',
        status: ap.apId ? 'waiting_at_ap' : 'stopped',
        waitingApId: ap.apId,
        apWaitElapsed: 0,
        releaseTransition: null,
      };
      const evaluated = evaluateProjectAtState(project, evalState);
      const projectedList = resolveOrderedProjectedSlideObjects(project, evaluated);

      const slideRels: SlideRelEntry[] = [];
      let nextRelNum = 2; // rId1 is slideLayout1.xml
      let nextShapeId = 2;
      const addSlideRel = (type: string, target: string): string => {
        const id = `rId${nextRelNum++}`;
        slideRels.push({ id, type, target });
        return id;
      };

      const spTreeItems: string[] = [];
      const audioTimingCmds: Array<{ spid: number; durMs: number }> = [];

      for (let itemIdx = 0; itemIdx < projectedList.length; itemIdx++) {
        const item = projectedList[itemIdx];
        const obj = item.obj;
        const xfrmXml = buildXfrmXml({
          centerX: item.centerX,
          centerY: item.centerY,
          width: item.width,
          height: item.height,
          rotationDeg: item.rotationDeg,
          pxToEmu: metrics.pxToEmu,
          degToOoxmlAngle: metrics.degToOoxmlAngle,
        });

        const hasGlass = obj.material.glass.enabled;
        const morphName = buildMorphObjectName(obj);
        const creationGuid = deterministicCreationGuid(obj.id);
        const creationExtXml = buildCreationIdExtLstXml(creationGuid);

        // Helper: generate baked glass PNG (GPU WebGL2 if provided, else software Gaussian blur)
        const generateBakedGlassMedia = async (
          forBackingBehindContent: boolean,
        ): Promise<string> => {
          const cropLeft = Math.max(
            0,
            Math.floor(item.centerX - item.width * 0.5),
          );
          const cropTop = Math.max(
            0,
            Math.floor(item.centerY - item.height * 0.5),
          );
          const cropWidth = Math.max(4, Math.round(item.width));
          const cropHeight = Math.max(4, Math.round(item.height));

          let pngBytes: Uint8Array | null = null;
          if (provider?.renderGlassBackdropPng) {
            pngBytes = await provider.renderGlassBackdropPng({
              evalState,
              targetObjectId: obj.id,
              cropLeft,
              cropTop,
              cropWidth,
              cropHeight,
              canvasWidth: project.settings.width,
              canvasHeight: project.settings.height,
            });
          }

          if (!pngBytes) {
            pngBytes = renderSoftwareBakedGlassPng({
              project,
              target: item,
              underlying: projectedList.slice(0, itemIdx),
              applyRoundedAlphaClip: forBackingBehindContent,
            });
          }

          bakedGlassPngCount++;
          const mediaRef = builder.addMedia(
            pngBytes,
            'png',
            `glass_s${slideNum}_${obj.id}`,
            false,
          );
          return addSlideRel(REL_TYPE.IMAGE, mediaRef.slideRelativeTarget);
        };

        // 1. ShapeObject & ContainerObject
        if (obj.type === 'shape' || obj.type === 'container') {
          const spid = nextShapeId++;
          const geomXml = buildGeometryXmlForShape(obj, item.width, item.height);

          let fillXml: string;
          let strokeXml: string;

          if (hasGlass && glassStrategy === 'baked-blur') {
            const rIdGlass = await generateBakedGlassMedia(false);
            fillXml =
              `<a:blipFill rotWithShape="1">` +
              `<a:blip r:embed="${rIdGlass}"/>` +
              `<a:stretch><a:fillRect/></a:stretch>` +
              `</a:blipFill>`;
            strokeXml = buildStrokeXml(obj.material.stroke, metrics.pxToEmu);
          } else if (hasGlass && glassStrategy === 'simple-translucent') {
            fillXml = buildSimpleTranslucentGlassFillXml(obj);
            strokeXml = buildStrokeXml(obj.material.stroke, metrics.pxToEmu, {
              intensity: obj.material.glass.specularIntensity,
              opacity: obj.material.opacity,
            });
          } else {
            fillXml = buildFillXml(obj.material.fill, obj.material.opacity);
            strokeXml = buildStrokeXml(obj.material.stroke, metrics.pxToEmu);
          }

          // Line primitive: use stroke color as line stroke so PowerPoint renders line visibly
          if (obj.type === 'shape' && obj.primitive === 'line') {
            const lineHex =
              obj.material.stroke.enabled
                ? obj.material.stroke.color
                : obj.material.fill.type === 'solid'
                  ? obj.material.fill.color
                  : '#FFFFFF';
            const lineWEmu = Math.max(
              12700,
              metrics.pxToEmu(
                obj.material.stroke.enabled ? obj.material.stroke.width : item.height,
              ),
            );
            strokeXml = `<a:ln w="${lineWEmu}"><a:solidFill>${buildSrgbColorXml(lineHex, obj.material.opacity)}</a:solidFill></a:ln>`;
            fillXml = '<a:noFill/>';
          }

          spTreeItems.push(
            `<p:sp>` +
              `<p:nvSpPr>` +
              `<p:cNvPr id="${spid}" name="${escapeXml(morphName)}">${creationExtXml}</p:cNvPr>` +
              `<p:cNvSpPr/>` +
              `<p:nvPr/>` +
              `</p:nvSpPr>` +
              `<p:spPr>${xfrmXml}${geomXml}${fillXml}${strokeXml}</p:spPr>` +
              `</p:sp>`,
          );
          continue;
        }

        // 2. TextObject (keeps native editable PowerPoint text!)
        if (obj.type === 'text') {
          const txtObj = obj as TextObject;
          const displayStr = resolveDisplayedText(txtObj);
          const cornerR = txtObj.cornerRadius ?? 0;
          const minDim = Math.max(2, Math.min(item.width, item.height));
          const geomXml =
            cornerR > 0.5
              ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.min(50000, Math.round((cornerR / minDim) * 100000))}"/></a:avLst></a:prstGeom>`
              : `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;

          let boxFillXml: string;
          let boxStrokeXml: string;

          if (hasGlass && glassStrategy === 'baked-blur') {
            // Embed baked blur PNG directly behind the editable text box so text remains 100% editable!
            const glassSpid = nextShapeId++;
            const rIdGlass = await generateBakedGlassMedia(true);
            const glassGuid = deterministicCreationGuid(`${obj.id}__glass_bg`);
            spTreeItems.push(
              `<p:pic>` +
                `<p:nvPicPr>` +
                `<p:cNvPr id="${glassSpid}" name="${escapeXml(buildMorphObjectName(obj, 'glass'))}">${buildCreationIdExtLstXml(glassGuid)}</p:cNvPr>` +
                `<p:cNvPicPr><a:picLocks noChangeAspect="0"/></p:cNvPicPr>` +
                `<p:nvPr/>` +
                `</p:nvPicPr>` +
                `<p:blipFill><a:blip r:embed="${rIdGlass}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
                `<p:spPr>${xfrmXml}${geomXml}</p:spPr>` +
                `</p:pic>`,
            );
            boxFillXml = '<a:noFill/>';
            boxStrokeXml = buildStrokeXml(obj.material.stroke, metrics.pxToEmu);
          } else if (hasGlass && glassStrategy === 'simple-translucent') {
            boxFillXml = buildSimpleTranslucentGlassFillXml(obj);
            boxStrokeXml = buildStrokeXml(obj.material.stroke, metrics.pxToEmu, {
              intensity: obj.material.glass.specularIntensity,
              opacity: obj.material.opacity,
            });
          } else {
            boxFillXml = buildFillXml(obj.material.fill, obj.material.opacity);
            boxStrokeXml = buildStrokeXml(obj.material.stroke, metrics.pxToEmu);
          }

          const spid = nextShapeId++;
          const scaledFontSizePx = txtObj.fontSize * item.scaleFactor;
          const txBodyXml = buildTextBodyXml({
            text: displayStr,
            fontFamily: txtObj.fontFamily,
            fontSizeHpt: metrics.pxToHundredthsPt(scaledFontSizePx),
            fontWeight: txtObj.fontWeight,
            colorHex: txtObj.color,
            align: txtObj.textAlign,
            paddingEmu: metrics.pxToEmu((txtObj.padding ?? 12) * item.scaleFactor),
            verticalAnchor: 'ctr',
          });

          spTreeItems.push(
            `<p:sp>` +
              `<p:nvSpPr>` +
              `<p:cNvPr id="${spid}" name="${escapeXml(morphName)}">${creationExtXml}</p:cNvPr>` +
              `<p:cNvSpPr txBox="1"/>` +
              `<p:nvPr/>` +
              `</p:nvSpPr>` +
              `<p:spPr>${xfrmXml}${geomXml}${boxFillXml}${boxStrokeXml}</p:spPr>` +
              txBodyXml +
              `</p:sp>`,
          );
          continue;
        }

        // 3. MathObject (OMML <a14:m><m:oMath> for native PowerPoint equation + roundtrip MathObject!)
        if (obj.type === 'math') {
          const mathObj = obj as MathObject;
          const cornerR = mathObj.cornerRadius ?? 0;
          const minDim = Math.max(2, Math.min(item.width, item.height));
          const geomXml =
            cornerR > 0.5
              ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.min(50000, Math.round((cornerR / minDim) * 100000))}"/></a:avLst></a:prstGeom>`
              : `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;

          let boxFillXml = buildFillXml(obj.material.fill, obj.material.opacity);
          if (hasGlass && glassStrategy === 'baked-blur') {
            const glassSpid = nextShapeId++;
            const rIdGlass = await generateBakedGlassMedia(true);
            const glassGuid = deterministicCreationGuid(`${obj.id}__glass_bg`);
            spTreeItems.push(
              `<p:pic>` +
                `<p:nvPicPr>` +
                `<p:cNvPr id="${glassSpid}" name="${escapeXml(buildMorphObjectName(obj, 'glass'))}">${buildCreationIdExtLstXml(glassGuid)}</p:cNvPr>` +
                `<p:cNvPicPr/><p:nvPr/>` +
                `</p:nvPicPr>` +
                `<p:blipFill><a:blip r:embed="${rIdGlass}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
                `<p:spPr>${xfrmXml}${geomXml}</p:spPr>` +
                `</p:pic>`,
            );
            boxFillXml = '<a:noFill/>';
          } else if (hasGlass && glassStrategy === 'simple-translucent') {
            boxFillXml = buildSimpleTranslucentGlassFillXml(obj);
          }

          const spid = nextShapeId++;
          const fontSizeHpt = metrics.pxToHundredthsPt(
            mathObj.fontSize * item.scaleFactor,
          );
          const ommlInner = buildSimpleOmmlRunXml(
            mathObj.latex,
            fontSizeHpt,
            mathObj.color,
          );
          const txBodyXml =
            `<p:txBody>` +
            `<a:bodyPr wrap="square" anchor="ctr"/>` +
            `<a:lstStyle/>` +
            `<a:p><a:pPr algn="ctr"/>` +
            `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
            `<mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">` +
            `<a14:m><m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMath>${ommlInner}</m:oMath></m:oMathPara></a14:m>` +
            `</mc:Choice>` +
            `<mc:Fallback><a:r><a:rPr lang="en-US" sz="${fontSizeHpt}"><a:solidFill><a:srgbClr val="${normalizeHex6(mathObj.color)}"/></a:solidFill></a:rPr><a:t>${escapeXml(mathObj.latex)}</a:t></a:r></mc:Fallback>` +
            `</mc:AlternateContent>` +
            `</a:p>` +
            `</p:txBody>`;

          spTreeItems.push(
            `<p:sp>` +
              `<p:nvSpPr>` +
              `<p:cNvPr id="${spid}" name="${escapeXml(morphName)}">${creationExtXml}</p:cNvPr>` +
              `<p:cNvSpPr txBox="1"/><p:nvPr/>` +
              `</p:nvSpPr>` +
              `<p:spPr>${xfrmXml}${geomXml}${boxFillXml}${buildStrokeXml(obj.material.stroke, metrics.pxToEmu)}</p:spPr>` +
              txBodyXml +
              `</p:sp>`,
          );
          continue;
        }

        // 4. CodeObject (styled monospace editable code card)
        if (obj.type === 'code') {
          const codeObj = obj as CodeObject;
          const cornerR = codeObj.cornerRadius ?? 12;
          const minDim = Math.max(2, Math.min(item.width, item.height));
          const geomXml = `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.min(50000, Math.round((cornerR / minDim) * 100000))}"/></a:avLst></a:prstGeom>`;

          let boxFillXml =
            obj.material.fill.type === 'none'
              ? `<a:solidFill>${buildSrgbColorXml(codeObj.theme === 'github-light' ? '#F8FAFC' : '#0F172A', 0.94 * obj.material.opacity)}</a:solidFill>`
              : buildFillXml(obj.material.fill, obj.material.opacity);

          if (hasGlass && glassStrategy === 'baked-blur') {
            const glassSpid = nextShapeId++;
            const rIdGlass = await generateBakedGlassMedia(true);
            const glassGuid = deterministicCreationGuid(`${obj.id}__glass_bg`);
            spTreeItems.push(
              `<p:pic>` +
                `<p:nvPicPr>` +
                `<p:cNvPr id="${glassSpid}" name="${escapeXml(buildMorphObjectName(obj, 'glass'))}">${buildCreationIdExtLstXml(glassGuid)}</p:cNvPr>` +
                `<p:cNvPicPr/><p:nvPr/>` +
                `</p:nvPicPr>` +
                `<p:blipFill><a:blip r:embed="${rIdGlass}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
                `<p:spPr>${xfrmXml}${geomXml}</p:spPr>` +
                `</p:pic>`,
            );
            boxFillXml = '<a:noFill/>';
          } else if (hasGlass && glassStrategy === 'simple-translucent') {
            boxFillXml = buildSimpleTranslucentGlassFillXml(obj);
          }

          const spid = nextShapeId++;
          const txBodyXml = buildTextBodyXml({
            text: codeObj.code,
            fontFamily: 'Consolas',
            fontSizeHpt: metrics.pxToHundredthsPt(
              codeObj.fontSize * item.scaleFactor,
            ),
            fontWeight: 400,
            colorHex: codeObj.theme === 'github-light' ? '#1E293B' : '#E2E8F0',
            align: 'left',
            paddingEmu: metrics.pxToEmu((codeObj.padding ?? 18) * item.scaleFactor),
            verticalAnchor: 't',
          });

          spTreeItems.push(
            `<p:sp>` +
              `<p:nvSpPr>` +
              `<p:cNvPr id="${spid}" name="${escapeXml(morphName)}">${creationExtXml}</p:cNvPr>` +
              `<p:cNvSpPr txBox="1"/><p:nvPr/>` +
              `</p:nvSpPr>` +
              `<p:spPr>${xfrmXml}${geomXml}${boxFillXml}${buildStrokeXml(obj.material.stroke, metrics.pxToEmu)}</p:spPr>` +
              txBodyXml +
              `</p:sp>`,
          );
          continue;
        }

        // 5. ChartObject (Native OOXML Chart part ppt/charts/chartN.xml!)
        if (obj.type === 'chart') {
          const chartObj = obj as ChartObject;
          if (hasGlass && glassStrategy === 'baked-blur') {
            const glassSpid = nextShapeId++;
            const rIdGlass = await generateBakedGlassMedia(true);
            const glassGuid = deterministicCreationGuid(`${obj.id}__glass_bg`);
            spTreeItems.push(
              `<p:pic>` +
                `<p:nvPicPr>` +
                `<p:cNvPr id="${glassSpid}" name="${escapeXml(buildMorphObjectName(obj, 'glass'))}">${buildCreationIdExtLstXml(glassGuid)}</p:cNvPr>` +
                `<p:cNvPicPr/><p:nvPr/>` +
                `</p:nvPicPr>` +
                `<p:blipFill><a:blip r:embed="${rIdGlass}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
                `<p:spPr>${xfrmXml}<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom></p:spPr>` +
                `</p:pic>`,
            );
          }

          const chartXml = buildOoxmlChartXml(chartObj);
          const chartRef = builder.addChart(chartXml);
          const rIdChart = addSlideRel(
            REL_TYPE.CHART,
            chartRef.slideRelativeTarget,
          );
          const spid = nextShapeId++;
          const cx = Math.max(6350, metrics.pxToEmu(item.width));
          const cy = Math.max(6350, metrics.pxToEmu(item.height));
          const x = metrics.pxToEmu(item.centerX - item.width * 0.5);
          const y = metrics.pxToEmu(item.centerY - item.height * 0.5);

          spTreeItems.push(
            `<p:graphicFrame>` +
              `<p:nvGraphicFramePr>` +
              `<p:cNvPr id="${spid}" name="${escapeXml(morphName)}">${creationExtXml}</p:cNvPr>` +
              `<p:cNvGraphicFramePr/>` +
              `<p:nvPr/>` +
              `</p:nvGraphicFramePr>` +
              `<p:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></p:xfrm>` +
              `<a:graphic>` +
              `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">` +
              `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rIdChart}"/>` +
              `</a:graphicData>` +
              `</a:graphic>` +
              `</p:graphicFrame>`,
          );
          continue;
        }

        // 6. ImageObject
        if (obj.type === 'image') {
          const imgObj = obj as ImageObject;
          const bin = resolveAssetBinary(project, imgObj.assetId, statuses);
          if (!bin) {
            warnings.push(
              `Slide ${slideNum}: skipped offline image "${obj.name}" (${imgObj.assetId}).`,
            );
            continue;
          }
          const mediaRef = builder.addMedia(bin.bytes, bin.ext, `img_${obj.id}`, true);
          const rIdImg = addSlideRel(REL_TYPE.IMAGE, mediaRef.slideRelativeTarget);
          const spid = nextShapeId++;

          const crop = imgObj.crop;
          const hasCrop =
            crop.left > 0.001 ||
            crop.right > 0.001 ||
            crop.top > 0.001 ||
            crop.bottom > 0.001;
          const srcRectXml = hasCrop
            ? `<a:srcRect l="${Math.round(crop.left * 100000)}" t="${Math.round(crop.top * 100000)}" r="${Math.round(crop.right * 100000)}" b="${Math.round(crop.bottom * 100000)}"/>`
            : '';

          const alphaXml =
            obj.material.opacity < 0.999
              ? `<a:alphaModFix amt="${Math.round(obj.material.opacity * 100000)}"/>`
              : '';

          const minDim = Math.max(2, Math.min(item.width, item.height));
          const geomXml =
            imgObj.cornerRadius > 0.5
              ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.min(50000, Math.round((imgObj.cornerRadius / minDim) * 100000))}"/></a:avLst></a:prstGeom>`
              : `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;

          spTreeItems.push(
            `<p:pic>` +
              `<p:nvPicPr>` +
              `<p:cNvPr id="${spid}" name="${escapeXml(morphName)}">${creationExtXml}</p:cNvPr>` +
              `<p:cNvPicPr><a:picLocks noChangeAspect="0"/></p:cNvPicPr>` +
              `<p:nvPr/>` +
              `</p:nvPicPr>` +
              `<p:blipFill><a:blip r:embed="${rIdImg}">${alphaXml}</a:blip>${srcRectXml}<a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
              `<p:spPr>${xfrmXml}${geomXml}${buildStrokeXml(obj.material.stroke, metrics.pxToEmu)}</p:spPr>` +
              `</p:pic>`,
          );
          continue;
        }

        // 7. VideoObject & Model3DObject (snapshot or embedded media in Mode A)
        if (obj.type === 'video' || obj.type === 'model3d') {
          const spid = nextShapeId++;
          if (obj.type === 'video') {
            const vidObj = obj as VideoObject;
            const bin = resolveAssetBinary(project, vidObj.assetId, statuses);
            if (bin) {
              const vidMedia = builder.addMedia(bin.bytes, bin.ext, `vid_${obj.id}`, true);
              const rIdVidLink = addSlideRel(REL_TYPE.VIDEO, vidMedia.slideRelativeTarget);
              const rIdVidEmbed = addSlideRel(REL_TYPE.MEDIA_P14, vidMedia.slideRelativeTarget);
              // Neutral poster PNG
              const posterPng = encodeRgbaToPng(
                new Uint8Array([20, 28, 46, 255, 20, 28, 46, 255, 20, 28, 46, 255, 20, 28, 46, 255]),
                2,
                2,
              );
              const posterRef = builder.addMedia(posterPng, 'png', `vid_poster_${obj.id}`, true);
              const rIdPoster = addSlideRel(REL_TYPE.IMAGE, posterRef.slideRelativeTarget);

              spTreeItems.push(
                `<p:pic>` +
                  `<p:nvPicPr>` +
                  `<p:cNvPr id="${spid}" name="${escapeXml(morphName)}">${creationExtXml}</p:cNvPr>` +
                  `<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>` +
                  `<p:nvPr>` +
                  `<a:videoFile r:link="${rIdVidLink}"/>` +
                  `<p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="${rIdVidEmbed}"/></p:ext></p:extLst>` +
                  `</p:nvPr>` +
                  `</p:nvPicPr>` +
                  `<p:blipFill><a:blip r:embed="${rIdPoster}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
                  `<p:spPr>${xfrmXml}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
                  `</p:pic>`,
              );
              continue;
            }
          }

          // Model3DObject snapshot via WebGL2 provider or fallback card
          const mObj = obj as Model3DObject;
          const snapPng = provider?.renderObjectSnapshotPng
            ? await provider.renderObjectSnapshotPng({
                evalState,
                targetObjectId: mObj.id,
                cropLeft: Math.max(0, Math.floor(item.centerX - item.width * 0.5)),
                cropTop: Math.max(0, Math.floor(item.centerY - item.height * 0.5)),
                cropWidth: Math.max(8, Math.round(item.width)),
                cropHeight: Math.max(8, Math.round(item.height)),
                canvasWidth: project.settings.width,
                canvasHeight: project.settings.height,
              })
            : null;
          if (snapPng) {
            const mediaRef = builder.addMedia(snapPng, 'png', `model3d_s${slideNum}_${mObj.id}`, false);
            const rIdImg = addSlideRel(REL_TYPE.IMAGE, mediaRef.slideRelativeTarget);
            spTreeItems.push(
              `<p:pic>` +
                `<p:nvPicPr>` +
                `<p:cNvPr id="${spid}" name="${escapeXml(morphName)}">${creationExtXml}</p:cNvPr>` +
                `<p:cNvPicPr/><p:nvPr/>` +
                `</p:nvPicPr>` +
                `<p:blipFill><a:blip r:embed="${rIdImg}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
                `<p:spPr>${xfrmXml}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
                `</p:pic>`,
            );
          } else {
            spTreeItems.push(
              `<p:sp>` +
                `<p:nvSpPr>` +
                `<p:cNvPr id="${spid}" name="${escapeXml(morphName)}">${creationExtXml}</p:cNvPr>` +
                `<p:cNvSpPr/><p:nvPr/>` +
                `</p:nvSpPr>` +
                `<p:spPr>${xfrmXml}<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>${buildFillXml(obj.material.fill, obj.material.opacity)}</p:spPr>` +
                buildTextBodyXml({
                  text: `3D Model: ${obj.name}`,
                  fontFamily: 'Segoe UI',
                  fontSizeHpt: 1800,
                  fontWeight: 600,
                  colorHex: '#E2E8F0',
                  align: 'center',
                  paddingEmu: 91440,
                }) +
                `</p:sp>`,
            );
          }
        }
      }

      // Optional per-AP audio clips (hidden speaker icon + auto-play timing)
      if (includeAudio && audibleAudioClips.length > 0) {
        const sectionAudio = audibleAudioClips.filter(
          (c) => c.kind === 'audio' && c.startTime > prevApTime && c.startTime <= ap.time + 1e-3,
        );
        for (const aClip of sectionAudio) {
          if (aClip.kind !== 'audio') continue;
          const bin = resolveAssetBinary(project, aClip.assetId, statuses);
          if (!bin) continue;
          const audioMedia = builder.addMedia(bin.bytes, bin.ext, `audio_${aClip.assetId}`, true);
          const rIdAudioLink = addSlideRel(REL_TYPE.AUDIO, audioMedia.slideRelativeTarget);
          const rIdAudioEmbed = addSlideRel(REL_TYPE.MEDIA_P14, audioMedia.slideRelativeTarget);
          const iconPng = encodeRgbaToPng(new Uint8Array([0, 0, 0, 0]), 1, 1);
          const iconRef = builder.addMedia(iconPng, 'png', 'audio_icon_blank', true);
          const rIdIcon = addSlideRel(REL_TYPE.IMAGE, iconRef.slideRelativeTarget);
          const spid = nextShapeId++;

          spTreeItems.push(
            `<p:pic>` +
              `<p:nvPicPr>` +
              `<p:cNvPr id="${spid}" name="Audio ${escapeXml(aClip.id)}" hidden="1"/>` +
              `<p:cNvPicPr/><p:nvPr>` +
              `<a:audioFile r:link="${rIdAudioLink}"/>` +
              `<p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="${rIdAudioEmbed}"/></p:ext></p:extLst>` +
              `</p:nvPr>` +
              `</p:nvPicPr>` +
              `<p:blipFill><a:blip r:embed="${rIdIcon}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
              `<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="127000" cy="127000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
              `</p:pic>`,
          );
          audioTimingCmds.push({
            spid,
            durMs: Math.max(100, Math.round(aClip.duration * 1000)),
          });
        }
      }

      // Slide Background (<p:bg>)
      const bgXml = `<p:bg><p:bgPr>${buildFillXml(project.settings.background, 1)}<a:effectLst/></p:bgPr></p:bg>`;

      // Morph Transition on Slide 2..N (<p159:morph option="byObject"/> + advClick="1")
      let transitionXml = '';
      if (sIdx > 0) {
        const rawDelta = Math.max(0.35, ap.time - states[sIdx - 1].time);
        const durSec =
          options.morphDurationSeconds !== undefined
            ? Math.max(0.2, Math.min(5.0, options.morphDurationSeconds))
            : Math.max(0.5, Math.min(1.8, rawDelta));
        const durMs = Math.round(durSec * 1000);
        transitionXml =
          `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
          `<mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159">` +
          `<p:transition xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" spd="med" p14:dur="${durMs}" advClick="1">` +
          `<p159:morph option="byObject"/>` +
          `</p:transition>` +
          `</mc:Choice>` +
          `<mc:Fallback>` +
          `<p:transition spd="med" advClick="1"><p:fade/></p:transition>` +
          `</mc:Fallback>` +
          `</mc:AlternateContent>`;
      }

      // Optional audio auto-play timing block
      let timingXml = '';
      if (audioTimingCmds.length > 0) {
        const cmdNodes = audioTimingCmds
          .map(
            (a, idx) =>
              `<p:par><p:cTn id="${10 + idx * 2}" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="withEffect">` +
              `<p:stCondLst><p:cond delay="0"/></p:stCondLst>` +
              `<p:childTnLst><p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="${11 + idx * 2}" dur="${a.durMs}" fill="hold"/><p:tgtEl><p:spTgt spid="${a.spid}"/></p:tgtEl></p:cBhvr></p:cmd></p:childTnLst>` +
              `</p:cTn></p:par>`,
          )
          .join('');
        timingXml =
          `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>` +
          `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>` +
          `<p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${cmdNodes}</p:childTnLst></p:cTn></p:par>` +
          `</p:childTnLst></p:cTn></p:seq>` +
          `</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
      }

      const slideXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
        `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
        `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
        `<p:cSld name="${escapeXml(ap.name)}">` +
        bgXml +
        `<p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
        `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
        spTreeItems.join('') +
        `</p:spTree>` +
        `</p:cSld>` +
        `<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>` +
        transitionXml +
        timingXml +
        `</p:sld>`;

      builder.addSlide(slideXml, slideRels);
    }

    if (signal?.aborted) {
      emit('canceled', 0, states.length, states.length, 'PPTX Mode A export canceled.');
      return { canceled: true, jobId, format: 'pptx-mode-a' };
    }

    emit('packaging', 92, states.length, states.length, 'Packaging OOXML .pptx archive...');
    const zipBytes = builder.buildZipBytes();
    const absOut = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, zipBytes);

    emit(
      'done',
      100,
      states.length,
      states.length,
      `Exported Mode A .pptx (${states.length} slides, ${glassStrategy === 'baked-blur' ? `${bakedGlassPngCount} baked glass PNG(s)` : 'simple translucent shapes'})`,
    );

    return {
      canceled: false,
      jobId,
      format: 'pptx-mode-a',
      outputPath: absOut,
      slideCount: states.length,
      width: project.settings.width,
      height: project.settings.height,
      byteSize: zipBytes.byteLength,
      glassStrategy,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  } catch (err) {
    if (signal?.aborted) {
      emit('canceled', 0, 0, 1, 'PPTX Mode A export canceled.');
      return { canceled: true, jobId, format: 'pptx-mode-a' };
    }
    const message = err instanceof Error ? err.message : String(err);
    emit('error', 0, 0, 1, message);
    return {
      canceled: false,
      jobId,
      format: 'pptx-mode-a',
      error: message,
    };
  }
}
