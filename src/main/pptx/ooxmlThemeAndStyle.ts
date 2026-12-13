import {
  BezierPathData,
  BezierSubpath,
  BezierVertex,
  FillSpec,
  GradientStop,
  StrokeSpec,
  ShapePrimitive,
} from '@shared/schema/project';
import {
  findChild,
  findChildren,
  getAttr,
  getFloatAttr,
  getIntAttr,
  XmlNode,
} from './ooxmlXml';

export interface ResolvedRgba {
  hex: string;     // #rrggbb
  opacity: number; // 0..1
}

export interface OoxmlThemeData {
  colors: Record<string, string>; // dk1, lt1, dk2, lt2, accent1..6, hlink, folHlink -> #rrggbb
  majorFontLatin: string;
  majorFontEa: string;
  minorFontLatin: string;
  minorFontEa: string;
  fillStyleNodes: XmlNode[];
  lnStyleNodes: XmlNode[];
  bgFillStyleNodes: XmlNode[];
}

export interface OoxmlColorContext {
  theme: OoxmlThemeData;
  clrMap: Record<string, string>; // bg1->lt1, tx1->dk1, etc.
  phClr?: ResolvedRgba;           // Active placeholder color for style refs
}

const DEFAULT_THEME_COLORS: Record<string, string> = {
  dk1: '#000000',
  lt1: '#ffffff',
  dk2: '#1f497d',
  lt2: '#eeece1',
  accent1: '#4f81bd',
  accent2: '#c0504d',
  accent3: '#9bbb59',
  accent4: '#8064a2',
  accent5: '#4bacc6',
  accent6: '#f79646',
  hlink: '#0000ff',
  folHlink: '#800080',
};

const DEFAULT_CLR_MAP: Record<string, string> = {
  bg1: 'lt1',
  tx1: 'dk1',
  bg2: 'lt2',
  tx2: 'dk2',
  accent1: 'accent1',
  accent2: 'accent2',
  accent3: 'accent3',
  accent4: 'accent4',
  accent5: 'accent5',
  accent6: 'accent6',
  hlink: 'hlink',
  folHlink: 'folHlink',
};

const PRESET_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  ltGray: '#d3d3d3',
  dkGray: '#a9a9a9',
  dimGray: '#696969',
  silver: '#c0c0c0',
  orange: '#ffa500',
  darkOrange: '#ff8c00',
  gold: '#ffd700',
  navy: '#000080',
  royalBlue: '#4169e1',
  dodgerBlue: '#1e90ff',
  deepSkyBlue: '#00bfff',
  skyBlue: '#87ceeb',
  steelBlue: '#4682b4',
  teal: '#008080',
  purple: '#800080',
  indigo: '#4b0082',
  violet: '#ee82ee',
  pink: '#ffc0cb',
  hotPink: '#ff69b4',
  deepPink: '#ff1493',
  crimson: '#dc143c',
  darkRed: '#8b0000',
  maroon: '#800000',
  brown: '#a52a2a',
  coral: '#ff7f50',
  tomato: '#ff6347',
  lime: '#00ff00',
  limeGreen: '#32cd32',
  forestGreen: '#228b22',
  seaGreen: '#2e8b57',
  olive: '#808000',
  khaki: '#f0e68c',
  beige: '#f5f5dc',
  ivory: '#fffff0',
  aliceBlue: '#f0f8ff',
  slateGray: '#708090',
  darkSlateGray: '#2f4f4f',
};

// ============================================================================
// Color Math Helpers (sRGB <-> HSL & OOXML Color Modifiers)
// ============================================================================

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, '').trim();
  if (clean.length === 6) {
    const n = Number.parseInt(clean, 16);
    if (Number.isFinite(n)) {
      return [
        ((n >> 16) & 0xff) / 255,
        ((n >> 8) & 0xff) / 255,
        (n & 0xff) / 255,
      ];
    }
  }
  return [0, 0, 0];
}

function rgb01ToHex(r: number, g: number, b: number): string {
  const ri = Math.round(clamp01(r) * 255);
  const gi = Math.round(clamp01(g) * 255);
  const bi = Math.round(clamp01(b) * 255);
  return `#${ri.toString(16).padStart(2, '0')}${gi.toString(16).padStart(2, '0')}${bi.toString(16).padStart(2, '0')}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  if (max === min) {
    return [0, 0, l];
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  return [(h / 6) * 360, s, l];
}

function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const sc = clamp01(s);
  const lc = clamp01(l);
  if (sc === 0) {
    return [lc, lc, lc];
  }
  const hue2rgb = (p: number, q: number, tInput: number): number => {
    let t = tInput;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = lc < 0.5 ? lc * (1 + sc) : lc + sc - lc * sc;
  const p = 2 * lc - q;
  return [
    hue2rgb(p, q, h + 1 / 3),
    hue2rgb(p, q, h),
    hue2rgb(p, q, h - 1 / 3),
  ];
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const cl = clamp01(c);
  return cl <= 0.0031308 ? cl * 12.92 : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055;
}

function applyColorModifiers(
  baseRgb: [number, number, number],
  baseAlpha: number,
  colorNode: XmlNode,
): ResolvedRgba {
  let [r, g, b] = baseRgb;
  let alpha = baseAlpha;

  for (const mod of colorNode.children) {
    const valPct = getIntAttr(mod, 'val', 100000) / 100000;
    switch (mod.localName) {
      case 'alpha':
        alpha = clamp01(valPct);
        break;
      case 'alphaMod':
        alpha = clamp01(alpha * valPct);
        break;
      case 'alphaOff':
        alpha = clamp01(alpha + valPct);
        break;
      case 'lumMod': {
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h, s, clamp01(l * valPct));
        break;
      }
      case 'lumOff': {
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h, s, clamp01(l + valPct));
        break;
      }
      case 'satMod': {
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h, clamp01(s * valPct), l);
        break;
      }
      case 'satOff': {
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h, clamp01(s + valPct), l);
        break;
      }
      case 'hueMod': {
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h * valPct, s, l);
        break;
      }
      case 'hueOff': {
        const deg = getIntAttr(mod, 'val', 0) / 60000;
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h + deg, s, l);
        break;
      }
      case 'tint': {
        // ECMA-376 tint in linear RGB toward white (1,1,1)
        const t = clamp01(valPct);
        r = linearToSrgb(srgbToLinear(r) * t + (1 - t));
        g = linearToSrgb(srgbToLinear(g) * t + (1 - t));
        b = linearToSrgb(srgbToLinear(b) * t + (1 - t));
        break;
      }
      case 'shade': {
        // ECMA-376 shade in linear RGB toward black (0,0,0)
        const s = clamp01(valPct);
        r = linearToSrgb(srgbToLinear(r) * s);
        g = linearToSrgb(srgbToLinear(g) * s);
        b = linearToSrgb(srgbToLinear(b) * s);
        break;
      }
      case 'comp': {
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h + 180, s, l);
        break;
      }
      case 'inv':
        r = 1 - r;
        g = 1 - g;
        b = 1 - b;
        break;
      case 'gray': {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = lum;
        g = lum;
        b = lum;
        break;
      }
      default:
        break;
    }
  }

  return {
    hex: rgb01ToHex(r, g, b),
    opacity: clamp01(alpha),
  };
}

// ============================================================================
// Theme & Color Map Parsing
// ============================================================================

export function createDefaultThemeData(): OoxmlThemeData {
  return {
    colors: { ...DEFAULT_THEME_COLORS },
    majorFontLatin: 'Segoe UI',
    majorFontEa: 'Yu Gothic UI, Meiryo, Segoe UI',
    minorFontLatin: 'Segoe UI',
    minorFontEa: 'Yu Gothic UI, Meiryo, Segoe UI',
    fillStyleNodes: [],
    lnStyleNodes: [],
    bgFillStyleNodes: [],
  };
}

export function parseThemeXml(themeDoc: XmlNode | undefined): OoxmlThemeData {
  const out = createDefaultThemeData();
  if (!themeDoc) return out;

  const themeRoot = findChild(themeDoc, 'theme') ?? themeDoc;
  const themeElements = findChild(themeRoot, 'themeElements');
  if (!themeElements) return out;

  const clrScheme = findChild(themeElements, 'clrScheme');
  if (clrScheme) {
    const dummyCtx: OoxmlColorContext = {
      theme: out,
      clrMap: { ...DEFAULT_CLR_MAP },
    };
    for (const slot of clrScheme.children) {
      const resolved = resolveColorFromContainer(slot, dummyCtx);
      if (resolved) {
        out.colors[slot.localName] = resolved.hex;
      }
    }
  }

  const fontScheme = findChild(themeElements, 'fontScheme');
  if (fontScheme) {
    const major = findChild(fontScheme, 'majorFont');
    const minor = findChild(fontScheme, 'minorFont');
    const mjLat = getAttr(findChild(major, 'latin'), 'typeface');
    const mjEa = getAttr(findChild(major, 'ea'), 'typeface');
    const mnLat = getAttr(findChild(minor, 'latin'), 'typeface');
    const mnEa = getAttr(findChild(minor, 'ea'), 'typeface');
    if (mjLat) out.majorFontLatin = mjLat;
    if (mjEa) out.majorFontEa = mjEa;
    if (mnLat) out.minorFontLatin = mnLat;
    if (mnEa) out.minorFontEa = mnEa;
  }

  const fmtScheme = findChild(themeElements, 'fmtScheme');
  if (fmtScheme) {
    const fillLst = findChild(fmtScheme, 'fillStyleLst');
    if (fillLst) out.fillStyleNodes = [...fillLst.children];
    const lnLst = findChild(fmtScheme, 'lnStyleLst');
    if (lnLst) out.lnStyleNodes = [...lnLst.children];
    const bgFillLst = findChild(fmtScheme, 'bgFillStyleLst');
    if (bgFillLst) out.bgFillStyleNodes = [...bgFillLst.children];
  }

  return out;
}

export function parseClrMapNode(
  clrMapNode: XmlNode | undefined,
  baseMap: Record<string, string> = DEFAULT_CLR_MAP,
): Record<string, string> {
  const out = { ...baseMap };
  if (!clrMapNode) return out;
  for (const key of Object.keys(DEFAULT_CLR_MAP)) {
    const mapped = clrMapNode.attrs[key];
    if (mapped) {
      out[key] = mapped;
    }
  }
  return out;
}

export function resolveSlideClrMap(
  masterClrMap: Record<string, string>,
  layoutDoc?: XmlNode,
  slideDoc?: XmlNode,
): Record<string, string> {
  let active = { ...masterClrMap };
  for (const doc of [layoutDoc, slideDoc]) {
    if (!doc) continue;
    const root = doc.children[0] ?? doc;
    const ovr = findChild(root, 'clrMapOvr');
    const overrideNode = findChild(ovr, 'overrideClrMapping');
    if (overrideNode) {
      active = parseClrMapNode(overrideNode, active);
    }
  }
  return active;
}

export function resolveThemeFontFamily(
  typeface: string | undefined,
  theme: OoxmlThemeData,
): string {
  if (!typeface || typeface.startsWith('+')) {
    if (typeface === '+mj-lt') {
      return `${theme.majorFontLatin}, ${theme.majorFontEa}, system-ui, sans-serif`;
    }
    if (typeface === '+mj-ea' || typeface === '+mj-cs') {
      return `${theme.majorFontEa}, ${theme.majorFontLatin}, system-ui, sans-serif`;
    }
    if (typeface === '+mn-ea' || typeface === '+mn-cs') {
      return `${theme.minorFontEa}, ${theme.minorFontLatin}, system-ui, sans-serif`;
    }
    return `${theme.minorFontLatin}, ${theme.minorFontEa}, system-ui, sans-serif`;
  }
  return `${typeface}, ${theme.minorFontEa}, system-ui, sans-serif`;
}

// ============================================================================
// Color, Fill & Stroke Resolution
// ============================================================================

export function resolveColorNode(
  colorNode: XmlNode | undefined,
  ctx: OoxmlColorContext,
): ResolvedRgba | null {
  if (!colorNode) return null;

  let baseHex: string | null = null;
  let baseAlpha = 1;

  switch (colorNode.localName) {
    case 'srgbClr': {
      const val = getAttr(colorNode, 'val');
      if (val && /^[0-9a-fA-F]{6}$/.test(val.trim())) {
        baseHex = `#${val.trim().toLowerCase()}`;
      }
      break;
    }
    case 'sysClr': {
      const lastClr = getAttr(colorNode, 'lastClr');
      const val = getAttr(colorNode, 'val')?.toLowerCase() ?? '';
      if (lastClr && /^[0-9a-fA-F]{6}$/.test(lastClr.trim())) {
        baseHex = `#${lastClr.trim().toLowerCase()}`;
      } else if (val.includes('windowtext') || val.includes('captiontext')) {
        baseHex = '#000000';
      } else {
        baseHex = '#ffffff';
      }
      break;
    }
    case 'schemeClr': {
      const val = getAttr(colorNode, 'val') ?? '';
      if (val === 'phClr' && ctx.phClr) {
        baseHex = ctx.phClr.hex;
        baseAlpha = ctx.phClr.opacity;
      } else {
        const mappedKey = ctx.clrMap[val] ?? val;
        baseHex =
          ctx.theme.colors[mappedKey] ??
          ctx.theme.colors[val] ??
          DEFAULT_THEME_COLORS[mappedKey] ??
          '#000000';
      }
      break;
    }
    case 'prstClr': {
      const val = getAttr(colorNode, 'val') ?? '';
      baseHex =
        PRESET_COLORS[val] ??
        PRESET_COLORS[val.toLowerCase()] ??
        '#000000';
      break;
    }
    case 'scrgbClr': {
      const r = getIntAttr(colorNode, 'r', 0) / 100000;
      const g = getIntAttr(colorNode, 'g', 0) / 100000;
      const b = getIntAttr(colorNode, 'b', 0) / 100000;
      baseHex = rgb01ToHex(linearToSrgb(r), linearToSrgb(g), linearToSrgb(b));
      break;
    }
    case 'hslClr': {
      const hue = getIntAttr(colorNode, 'hue', 0) / 60000;
      const sat = getIntAttr(colorNode, 'sat', 0) / 100000;
      const lum = getIntAttr(colorNode, 'lum', 0) / 100000;
      const [r, g, b] = hslToRgb(hue, sat, lum);
      baseHex = rgb01ToHex(r, g, b);
      break;
    }
    default:
      return null;
  }

  if (!baseHex) return null;
  return applyColorModifiers(hexToRgb01(baseHex), baseAlpha, colorNode);
}

export function resolveColorFromContainer(
  containerNode: XmlNode | undefined,
  ctx: OoxmlColorContext,
): ResolvedRgba | null {
  if (!containerNode) return null;
  for (const child of containerNode.children) {
    const c = resolveColorNode(child, ctx);
    if (c) return c;
  }
  return null;
}

export function resolveFillFromNode(
  fillNode: XmlNode | undefined,
  ctx: OoxmlColorContext,
): FillSpec | null {
  if (!fillNode) return null;

  if (fillNode.localName === 'noFill') {
    return { type: 'none' };
  }

  if (fillNode.localName === 'solidFill') {
    const col = resolveColorFromContainer(fillNode, ctx);
    if (!col) return { type: 'none' };
    return {
      type: 'solid',
      color: col.hex,
      opacity: col.opacity,
    };
  }

  if (fillNode.localName === 'pattFill') {
    const fg = resolveColorFromContainer(findChild(fillNode, 'fgClr'), ctx);
    const bg = resolveColorFromContainer(findChild(fillNode, 'bgClr'), ctx);
    const col = fg ?? bg;
    if (!col) return { type: 'none' };
    return {
      type: 'solid',
      color: col.hex,
      opacity: col.opacity,
    };
  }

  if (fillNode.localName === 'gradFill') {
    const gsLst = findChild(fillNode, 'gsLst');
    const stops: GradientStop[] = [];
    for (const gs of findChildren(gsLst, 'gs')) {
      const pos = clamp01(getIntAttr(gs, 'pos', 0) / 100000);
      const col = resolveColorFromContainer(gs, ctx);
      if (col) {
        stops.push({
          offset: pos,
          color: col.hex,
          opacity: col.opacity,
        });
      }
    }
    stops.sort((a, b) => a.offset - b.offset);
    if (stops.length === 0) {
      return { type: 'none' };
    }
    if (stops.length === 1) {
      stops.push({ ...stops[0], offset: Math.min(1, stops[0].offset + 1) });
      stops[0].offset = 0;
    }

    const pathNode = findChild(fillNode, 'path');
    if (pathNode) {
      const fillToRect = findChild(pathNode, 'fillToRect');
      const l = getIntAttr(fillToRect, 'l', 50000) / 100000;
      const t = getIntAttr(fillToRect, 't', 50000) / 100000;
      return {
        type: 'radialGradient',
        centerX: clamp01(l),
        centerY: clamp01(t),
        radius: 0.75,
        stops,
      };
    }

    const linNode = findChild(fillNode, 'lin');
    const angDeg = getIntAttr(linNode, 'ang', 0) / 60000;
    return {
      type: 'linearGradient',
      angle: ((angDeg % 360) + 360) % 360,
      stops,
    };
  }

  return null;
}

export function resolveFillFromSpPrAndStyle(
  spPrNode: XmlNode | undefined,
  styleNode: XmlNode | undefined,
  ctx: OoxmlColorContext,
  groupFillFallback?: FillSpec | null,
): FillSpec {
  if (spPrNode) {
    for (const child of spPrNode.children) {
      if (child.localName === 'grpFill' && groupFillFallback) {
        return structuredClone(groupFillFallback);
      }
      const parsed = resolveFillFromNode(child, ctx);
      if (parsed) return parsed;
    }
  }

  // Consult <p:style><a:fillRef idx="...">
  const fillRef = findChild(styleNode, 'fillRef');
  if (fillRef) {
    const idx = getIntAttr(fillRef, 'idx', 0);
    if (idx <= 0) {
      return { type: 'none' };
    }
    const phClr = resolveColorFromContainer(fillRef, ctx) ?? undefined;
    const refCtx: OoxmlColorContext = { ...ctx, phClr };
    if (idx >= 1001) {
      const bgStyle = ctx.theme.bgFillStyleNodes[idx - 1001];
      const resolved = resolveFillFromNode(bgStyle, refCtx);
      if (resolved) return resolved;
    } else {
      const fillStyle = ctx.theme.fillStyleNodes[idx - 1];
      const resolved = resolveFillFromNode(fillStyle, refCtx);
      if (resolved) return resolved;
    }
    if (phClr) {
      return { type: 'solid', color: phClr.hex, opacity: phClr.opacity };
    }
  }

  return { type: 'none' };
}

function mapPrstDashToArray(
  dashVal: string | undefined,
  widthPx: number,
): number[] | undefined {
  if (!dashVal || dashVal === 'solid') return undefined;
  const w = Math.max(2, widthPx);
  switch (dashVal) {
    case 'dot':
    case 'sysDot':
      return [w, w * 2];
    case 'dash':
    case 'sysDash':
      return [w * 4, w * 3];
    case 'lgDash':
      return [w * 8, w * 3];
    case 'dashDot':
    case 'sysDashDot':
      return [w * 4, w * 2, w, w * 2];
    case 'lgDashDot':
    case 'lgDashDotDot':
      return [w * 8, w * 2, w, w * 2];
    default:
      return undefined;
  }
}

export function resolveStrokeFromSpPrAndStyle(
  spPrNode: XmlNode | undefined,
  styleNode: XmlNode | undefined,
  ctx: OoxmlColorContext,
  emuToPx: (emu: number) => number,
): StrokeSpec {
  const defaultDisabled: StrokeSpec = {
    enabled: false,
    color: '#ffffff',
    width: 0,
    trimStart: 0,
    trimEnd: 1,
    trimOffset: 0,
  };

  const lnNode = findChild(spPrNode, 'ln');
  const lnRef = findChild(styleNode, 'lnRef');

  if (lnNode) {
    if (findChild(lnNode, 'noFill')) {
      return defaultDisabled;
    }
    const rawW = getIntAttr(lnNode, 'w', 12700); // default 1pt = 12700 EMU
    const widthPx = Math.max(1, Math.round(emuToPx(rawW) * 100) / 100);
    let strokeColor: ResolvedRgba | null = null;

    const solid = findChild(lnNode, 'solidFill');
    if (solid) {
      strokeColor = resolveColorFromContainer(solid, ctx);
    } else {
      const grad = findChild(lnNode, 'gradFill');
      if (grad) {
        const gs = findChild(findChild(grad, 'gsLst'), 'gs');
        strokeColor = resolveColorFromContainer(gs, ctx);
      }
    }

    if (!strokeColor && lnRef) {
      const idx = getIntAttr(lnRef, 'idx', 0);
      if (idx > 0) {
        strokeColor = resolveColorFromContainer(lnRef, ctx);
      }
    }

    if (!strokeColor) {
      // If <a:ln w="..."> is present without noFill and without explicit solidFill, check style or default tx1
      if (!solid && !findChild(lnNode, 'gradFill') && !lnNode.attrs['w']) {
        return defaultDisabled;
      }
      const txKey = ctx.clrMap['tx1'] ?? 'dk1';
      strokeColor = {
        hex: ctx.theme.colors[txKey] ?? '#000000',
        opacity: 1,
      };
    }

    if (strokeColor.opacity <= 0.005) {
      return defaultDisabled;
    }

    const dashVal = getAttr(findChild(lnNode, 'prstDash'), 'val');
    const dashArray = mapPrstDashToArray(dashVal, widthPx);

    return {
      enabled: true,
      color: strokeColor.hex,
      width: widthPx,
      ...(dashArray ? { dashArray } : {}),
      trimStart: 0,
      trimEnd: 1,
      trimOffset: 0,
    };
  }

  if (lnRef) {
    const idx = getIntAttr(lnRef, 'idx', 0);
    if (idx > 0) {
      const phClr = resolveColorFromContainer(lnRef, ctx);
      const themeLn = ctx.theme.lnStyleNodes[idx - 1];
      if (themeLn && !findChild(themeLn, 'noFill')) {
        const refCtx: OoxmlColorContext = {
          ...ctx,
          phClr: phClr ?? undefined,
        };
        const rawW = getIntAttr(themeLn, 'w', 12700);
        const widthPx = Math.max(1, Math.round(emuToPx(rawW) * 100) / 100);
        const solid = findChild(themeLn, 'solidFill');
        const col = (solid ? resolveColorFromContainer(solid, refCtx) : null) ?? phClr;
        if (col && col.opacity > 0.005) {
          return {
            enabled: true,
            color: col.hex,
            width: widthPx,
            trimStart: 0,
            trimEnd: 1,
            trimOffset: 0,
          };
        }
      }
    }
  }

  return defaultDisabled;
}

export function resolveSlideBackgroundFill(params: {
  slideDoc: XmlNode;
  layoutDoc?: XmlNode;
  masterDoc?: XmlNode;
  ctx: OoxmlColorContext;
}): { fill: FillSpec; blipRId?: string; blipOwner?: 'slide' | 'layout' | 'master' } {
  const { slideDoc, layoutDoc, masterDoc, ctx } = params;

  const sources: Array<{
    doc: XmlNode | undefined;
    owner: 'slide' | 'layout' | 'master';
  }> = [
    { doc: slideDoc, owner: 'slide' },
    { doc: layoutDoc, owner: 'layout' },
    { doc: masterDoc, owner: 'master' },
  ];

  for (const src of sources) {
    if (!src.doc) continue;
    const root = src.doc.children[0] ?? src.doc;
    const cSld = findChild(root, 'cSld');
    const bg = findChild(cSld, 'bg');
    if (!bg) continue;

    const bgPr = findChild(bg, 'bgPr');
    if (bgPr) {
      const blipFill = findChild(bgPr, 'blipFill');
      if (blipFill) {
        const blip = findChild(blipFill, 'blip');
        const svgBlip = findChild(
          findChild(findChild(blip, 'extLst'), 'ext'),
          'svgBlip',
        );
        const rId = getAttr(svgBlip, 'embed') ?? getAttr(blip, 'embed');
        if (rId) {
          return {
            fill: { type: 'solid', color: '#000000', opacity: 1 },
            blipRId: rId,
            blipOwner: src.owner,
          };
        }
      }
      for (const child of bgPr.children) {
        const fill = resolveFillFromNode(child, ctx);
        if (fill && fill.type !== 'none') {
          return { fill };
        }
      }
    }

    const bgRef = findChild(bg, 'bgRef');
    if (bgRef) {
      const idx = getIntAttr(bgRef, 'idx', 0);
      const phClr = resolveColorFromContainer(bgRef, ctx);
      if (idx >= 1001) {
        const styleNode = ctx.theme.bgFillStyleNodes[idx - 1001];
        const resolved = resolveFillFromNode(styleNode, {
          ...ctx,
          phClr: phClr ?? undefined,
        });
        if (resolved && resolved.type !== 'none') {
          return { fill: resolved };
        }
      }
      if (phClr) {
        return {
          fill: { type: 'solid', color: phClr.hex, opacity: phClr.opacity },
        };
      }
    }
  }

  // Standard OOXML default background when bg1 is mapped
  const bg1Key = ctx.clrMap['bg1'] ?? 'lt1';
  return {
    fill: {
      type: 'solid',
      color: ctx.theme.colors[bg1Key] ?? '#ffffff',
      opacity: 1,
    },
  };
}

// ============================================================================
// Preset & Custom Vector Geometry (<a:prstGeom> & <a:custGeom>) -> Slivie Shape
// ============================================================================

export interface ResolvedOoxmlGeometry {
  primitive: ShapePrimitive;
  cornerRadius: number;
  sides: number;
  innerRadius: number;
  bezierPath?: BezierPathData;
  isLineLike: boolean;
  approximatedFrom?: string;
}

function makeStraightVertices(
  pts: Array<[number, number]>,
  closed = true,
): BezierPathData {
  return {
    closed,
    vertices: pts.map(([x, y]) => ({
      x,
      y,
      inX: 0,
      inY: 0,
      outX: 0,
      outY: 0,
    })),
  };
}

function parseGdAdjustments(avLstNode: XmlNode | undefined): Record<string, number> {
  const map: Record<string, number> = {};
  if (!avLstNode) return map;
  for (const gd of findChildren(avLstNode, 'gd')) {
    const name = gd.attrs['name'];
    const fmla = gd.attrs['fmla'] ?? '';
    const m = /^val\s+([+-]?\d+(?:\.\d+)?)/.exec(fmla.trim());
    if (name && m) {
      map[name] = Number.parseFloat(m[1]);
    }
  }
  return map;
}

function buildDirectionalArrowPath(
  dir: 'up' | 'down' | 'left' | 'right',
  adj1 = 50000, // shaft thickness ratio (0..100000)
  adj2 = 50000, // head length ratio relative to short side
  widthPx = 200,
  heightPx = 200,
): BezierPathData {
  const sRatio = Math.max(0.1, Math.min(0.9, adj1 / 100000)) * 0.5;
  const shortSide = Math.min(widthPx, heightPx);
  const longSide =
    dir === 'left' || dir === 'right'
      ? Math.max(1, widthPx)
      : Math.max(1, heightPx);
  const headFrac = Math.max(
    0.15,
    Math.min(0.85, (shortSide * (adj2 / 100000)) / longSide),
  );

  if (dir === 'right') {
    const hx = 0.5 - headFrac;
    return makeStraightVertices([
      [-0.5, -sRatio],
      [hx, -sRatio],
      [hx, -0.5],
      [0.5, 0],
      [hx, 0.5],
      [hx, sRatio],
      [-0.5, sRatio],
    ]);
  }
  if (dir === 'left') {
    const hx = -0.5 + headFrac;
    return makeStraightVertices([
      [0.5, -sRatio],
      [hx, -sRatio],
      [hx, -0.5],
      [-0.5, 0],
      [hx, 0.5],
      [hx, sRatio],
      [0.5, sRatio],
    ]);
  }
  if (dir === 'up') {
    const hy = -0.5 + headFrac;
    return makeStraightVertices([
      [-sRatio, 0.5],
      [-sRatio, hy],
      [-0.5, hy],
      [0, -0.5],
      [0.5, hy],
      [sRatio, hy],
      [sRatio, 0.5],
    ]);
  }
  // down
  const hy = 0.5 - headFrac;
  return makeStraightVertices([
    [-sRatio, -0.5],
    [sRatio, -0.5],
    [sRatio, hy],
    [0.5, hy],
    [0, 0.5],
    [-0.5, hy],
    [-sRatio, hy],
  ]);
}

function evaluateCustGeomGuides(
  custGeom: XmlNode,
  widthEmu: number,
  heightEmu: number,
): Record<string, number> {
  const w = Math.max(1, widthEmu);
  const h = Math.max(1, heightEmu);
  const ss = Math.min(w, h);
  const ls = Math.max(w, h);
  const cd = 21600000; // 360 deg in 1/60000 deg

  const env: Record<string, number> = {
    w,
    h,
    l: 0,
    t: 0,
    r: w,
    b: h,
    hc: w / 2,
    vc: h / 2,
    wd2: w / 2,
    hd2: h / 2,
    wd3: w / 3,
    hd3: h / 3,
    wd4: w / 4,
    hd4: h / 4,
    wd5: w / 5,
    hd5: h / 5,
    wd6: w / 6,
    hd6: h / 6,
    wd8: w / 8,
    hd8: h / 8,
    ss,
    ls,
    ssd2: ss / 2,
    ssd4: ss / 4,
    ssd6: ss / 6,
    ssd8: ss / 8,
    cd2: cd / 2,
    cd4: cd / 4,
    cd8: cd / 8,
    '3cd4': (3 * cd) / 4,
    '3cd8': (3 * cd) / 8,
    '5cd8': (5 * cd) / 8,
    '7cd8': (7 * cd) / 8,
  };

  const resolveToken = (tok: string): number => {
    if (tok in env) return env[tok];
    const parsed = Number.parseFloat(tok);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  for (const listName of ['avLst', 'gdLst']) {
    const lst = findChild(custGeom, listName);
    for (const gd of findChildren(lst, 'gd')) {
      const name = gd.attrs['name'];
      const fmla = (gd.attrs['fmla'] ?? '').trim();
      if (!name || !fmla) continue;
      const parts = fmla.split(/\s+/);
      const op = parts[0];
      const x = parts[1] !== undefined ? resolveToken(parts[1]) : 0;
      const y = parts[2] !== undefined ? resolveToken(parts[2]) : 0;
      const z = parts[3] !== undefined ? resolveToken(parts[3]) : 0;

      let res = 0;
      switch (op) {
        case 'val':
          res = x;
          break;
        case '*/':
          res = z !== 0 ? (x * y) / z : 0;
          break;
        case '+-':
          res = x + y - z;
          break;
        case '+/':
          res = z !== 0 ? (x + y) / z : 0;
          break;
        case '?:':
          res = x > 0 ? y : z;
          break;
        case 'abs':
          res = Math.abs(x);
          break;
        case 'min':
          res = Math.min(x, y);
          break;
        case 'max':
          res = Math.max(x, y);
          break;
        case 'pin':
          res = Math.max(x, Math.min(z, y));
          break;
        case 'sqrt':
          res = Math.sqrt(Math.max(0, x));
          break;
        case 'sin':
          res = x * Math.sin(((y / 60000) * Math.PI) / 180);
          break;
        case 'cos':
          res = x * Math.cos(((y / 60000) * Math.PI) / 180);
          break;
        case 'at2':
          res = ((Math.atan2(y, x) * 180) / Math.PI) * 60000;
          break;
        default:
          res = x;
          break;
      }
      env[name] = Number.isFinite(res) ? res : 0;
    }
  }

  return env;
}

export function parseCustomGeometryToBezier(
  custGeom: XmlNode,
  widthEmu: number,
  heightEmu: number,
): BezierPathData | null {
  const pathLst = findChild(custGeom, 'pathLst');
  if (!pathLst) return null;

  const env = evaluateCustGeomGuides(custGeom, widthEmu, heightEmu);
  const evalCoord = (raw: string | undefined, total: number): number => {
    if (!raw) return -0.5;
    const val = raw in env ? env[raw] : Number.parseFloat(raw);
    const safe = Number.isFinite(val) ? val : 0;
    return safe / Math.max(1, total) - 0.5;
  };

  const allSubpaths: BezierSubpath[] = [];

  for (const pathNode of findChildren(pathLst, 'path')) {
    const pw = getFloatAttr(pathNode, 'w', Math.max(1, widthEmu)) || Math.max(1, widthEmu);
    const ph = getFloatAttr(pathNode, 'h', Math.max(1, heightEmu)) || Math.max(1, heightEmu);

    let currentVerts: BezierVertex[] = [];
    let currentClosed = false;

    const flushSubpath = (): void => {
      if (currentVerts.length >= 2) {
        // Deduplicate closing vertex if identical to start vertex
        if (currentClosed && currentVerts.length >= 3) {
          const first = currentVerts[0];
          const last = currentVerts[currentVerts.length - 1];
          if (
            Math.hypot(first.x - last.x, first.y - last.y) < 1e-4
          ) {
            first.inX = last.inX;
            first.inY = last.inY;
            currentVerts.pop();
          }
        }
        allSubpaths.push({
          closed: currentClosed,
          vertices: currentVerts,
        });
      }
      currentVerts = [];
      currentClosed = false;
    };

    for (const cmd of pathNode.children) {
      if (cmd.localName === 'moveTo') {
        flushSubpath();
        const pt = findChild(cmd, 'pt');
        if (pt) {
          currentVerts.push({
            x: evalCoord(pt.attrs['x'], pw),
            y: evalCoord(pt.attrs['y'], ph),
            inX: 0,
            inY: 0,
            outX: 0,
            outY: 0,
          });
        }
      } else if (cmd.localName === 'lnTo') {
        const pt = findChild(cmd, 'pt');
        if (pt) {
          currentVerts.push({
            x: evalCoord(pt.attrs['x'], pw),
            y: evalCoord(pt.attrs['y'], ph),
            inX: 0,
            inY: 0,
            outX: 0,
            outY: 0,
          });
        }
      } else if (cmd.localName === 'cubicBezTo') {
        const pts = findChildren(cmd, 'pt');
        if (pts.length >= 3 && currentVerts.length > 0) {
          const prev = currentVerts[currentVerts.length - 1];
          const c1x = evalCoord(pts[0].attrs['x'], pw);
          const c1y = evalCoord(pts[0].attrs['y'], ph);
          const c2x = evalCoord(pts[1].attrs['x'], pw);
          const c2y = evalCoord(pts[1].attrs['y'], ph);
          const ex = evalCoord(pts[2].attrs['x'], pw);
          const ey = evalCoord(pts[2].attrs['y'], ph);
          prev.outX = c1x - prev.x;
          prev.outY = c1y - prev.y;
          currentVerts.push({
            x: ex,
            y: ey,
            inX: c2x - ex,
            inY: c2y - ey,
            outX: 0,
            outY: 0,
          });
        }
      } else if (cmd.localName === 'quadBezTo') {
        const pts = findChildren(cmd, 'pt');
        if (pts.length >= 2 && currentVerts.length > 0) {
          const prev = currentVerts[currentVerts.length - 1];
          const qx = evalCoord(pts[0].attrs['x'], pw);
          const qy = evalCoord(pts[0].attrs['y'], ph);
          const ex = evalCoord(pts[1].attrs['x'], pw);
          const ey = evalCoord(pts[1].attrs['y'], ph);
          const c1x = prev.x + (2 / 3) * (qx - prev.x);
          const c1y = prev.y + (2 / 3) * (qy - prev.y);
          const c2x = ex + (2 / 3) * (qx - ex);
          const c2y = ey + (2 / 3) * (qy - ey);
          prev.outX = c1x - prev.x;
          prev.outY = c1y - prev.y;
          currentVerts.push({
            x: ex,
            y: ey,
            inX: c2x - ex,
            inY: c2y - ey,
            outX: 0,
            outY: 0,
          });
        }
      } else if (cmd.localName === 'arcTo') {
        if (currentVerts.length > 0) {
          const prev = currentVerts[currentVerts.length - 1];
          const wrRaw = cmd.attrs['wR'] ?? '0';
          const hrRaw = cmd.attrs['hR'] ?? '0';
          const stAngRaw = cmd.attrs['stAng'] ?? '0';
          const swAngRaw = cmd.attrs['swAng'] ?? '0';

          const wr = ((wrRaw in env ? env[wrRaw] : Number.parseFloat(wrRaw)) || 0) / pw;
          const hr = ((hrRaw in env ? env[hrRaw] : Number.parseFloat(hrRaw)) || 0) / ph;
          const stDeg =
            ((stAngRaw in env ? env[stAngRaw] : Number.parseFloat(stAngRaw)) || 0) /
            60000;
          const swDeg =
            ((swAngRaw in env ? env[swAngRaw] : Number.parseFloat(swAngRaw)) || 0) /
            60000;

          if (wr > 1e-5 && hr > 1e-5 && Math.abs(swDeg) > 0.1) {
            const stRad = (stDeg * Math.PI) / 180;
            const cx = prev.x - wr * Math.cos(stRad);
            const cy = prev.y - hr * Math.sin(stRad);
            const steps = Math.max(2, Math.min(16, Math.ceil(Math.abs(swDeg) / 30)));
            for (let s = 1; s <= steps; s++) {
              const angRad = ((stDeg + (swDeg * s) / steps) * Math.PI) / 180;
              currentVerts.push({
                x: cx + wr * Math.cos(angRad),
                y: cy + hr * Math.sin(angRad),
                inX: 0,
                inY: 0,
                outX: 0,
                outY: 0,
              });
            }
          }
        }
      } else if (cmd.localName === 'close') {
        currentClosed = true;
      }
    }

    flushSubpath();
  }

  if (allSubpaths.length === 0) return null;
  const [primary, ...rest] = allSubpaths;
  return {
    closed: primary.closed,
    vertices: primary.vertices,
    ...(rest.length > 0 ? { subpaths: rest } : {}),
  };
}

export function primitiveShapeToBezierPath(params: {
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
    return structuredClone(bezierPath);
  }
  const KAPPA = 0.5522847498307936;
  const w = Math.max(2, params.width);
  const h = Math.max(2, params.height);

  if (primitive === 'rect') {
    return makeStraightVertices([
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ]);
  }
  if (primitive === 'roundedRect') {
    const rPx = Math.max(
      0,
      Math.min(params.cornerRadius ?? 0, Math.min(w, h) * 0.5),
    );
    if (rPx < 0.5) {
      return makeStraightVertices([
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ]);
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
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < sides; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI * 2) / sides;
      pts.push([Math.cos(ang) * 0.5, Math.sin(ang) * 0.5]);
    }
    return makeStraightVertices(pts);
  }
  if (primitive === 'star') {
    const points = Math.max(3, Math.min(24, Math.round(params.sides ?? 5)));
    const inner = Math.max(0.1, Math.min(0.95, params.innerRadius ?? 0.46));
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? 0.5 : 0.5 * inner;
      const ang = -Math.PI / 2 + (i * Math.PI) / points;
      pts.push([Math.cos(ang) * r, Math.sin(ang) * r]);
    }
    return makeStraightVertices(pts);
  }
  if (primitive === 'arrow') {
    return buildDirectionalArrowPath('right', 50000, 50000, w, h);
  }
  return makeStraightVertices(
    [
      [-0.48, 0],
      [0.48, 0],
    ],
    false,
  );
}

export function resolveOoxmlGeometry(params: {
  spPrNode: XmlNode | undefined;
  widthPx: number;
  heightPx: number;
  widthEmu: number;
  heightEmu: number;
  isConnectorTag?: boolean;
}): ResolvedOoxmlGeometry {
  const { spPrNode, widthPx, heightPx, widthEmu, heightEmu, isConnectorTag } =
    params;

  const custGeom = findChild(spPrNode, 'custGeom');
  if (custGeom) {
    const parsedPath = parseCustomGeometryToBezier(custGeom, widthEmu, heightEmu);
    if (parsedPath && parsedPath.vertices.length >= 2) {
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 6,
        innerRadius: 0.46,
        bezierPath: parsedPath,
        isLineLike: false,
      };
    }
  }

  const prstGeom = findChild(spPrNode, 'prstGeom');
  const prst = getAttr(prstGeom, 'prst') ?? (isConnectorTag ? 'line' : 'rect');
  const adjs = parseGdAdjustments(findChild(prstGeom, 'avLst'));
  const minSidePx = Math.min(widthPx, heightPx);

  switch (prst) {
    case 'rect':
    case 'flowChartProcess':
      return {
        primitive: 'rect',
        cornerRadius: 0,
        sides: 4,
        innerRadius: 0.46,
        isLineLike: false,
      };

    case 'roundRect':
    case 'round1Rect':
    case 'round2SameRect':
    case 'round2DiagRect':
    case 'flowChartAlternateProcess':
    case 'flowChartTerminator': {
      const defaultAdj = prst === 'flowChartTerminator' ? 50000 : 16667;
      const adj = adjs['adj'] ?? adjs['adj1'] ?? defaultAdj;
      const radiusPx = Math.max(0, Math.min(minSidePx * 0.5, minSidePx * (adj / 100000)));
      return {
        primitive: radiusPx > 0.5 ? 'roundedRect' : 'rect',
        cornerRadius: Math.round(radiusPx * 100) / 100,
        sides: 4,
        innerRadius: 0.46,
        isLineLike: false,
      };
    }

    case 'ellipse':
    case 'flowChartConnector':
      return {
        primitive: 'ellipse',
        cornerRadius: 0,
        sides: 6,
        innerRadius: 0.46,
        isLineLike: false,
      };

    case 'line':
    case 'straightConnector1':
      return {
        primitive: 'line',
        cornerRadius: 0,
        sides: 2,
        innerRadius: 0.46,
        isLineLike: true,
      };

    case 'bentConnector2':
    case 'bentConnector3':
    case 'bentConnector4':
    case 'bentConnector5': {
      const midX = ((adjs['adj1'] ?? 50000) / 100000) - 0.5;
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 4,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: makeStraightVertices(
          [
            [-0.5, -0.5],
            [midX, -0.5],
            [midX, 0.5],
            [0.5, 0.5],
          ],
          false,
        ),
      };
    }

    case 'curvedConnector2':
    case 'curvedConnector3':
    case 'curvedConnector4':
    case 'curvedConnector5': {
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 2,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: {
          closed: false,
          vertices: [
            { x: -0.5, y: -0.5, inX: 0, inY: 0, outX: 0.5, outY: 0 },
            { x: 0.5, y: 0.5, inX: -0.5, inY: 0, outX: 0, outY: 0 },
          ],
        },
      };
    }

    case 'rightArrow':
      return {
        primitive: 'arrow',
        cornerRadius: 0,
        sides: 7,
        innerRadius: 0.46,
        isLineLike: false,
      };

    case 'leftArrow':
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 7,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: buildDirectionalArrowPath(
          'left',
          adjs['adj1'] ?? 50000,
          adjs['adj2'] ?? 50000,
          widthPx,
          heightPx,
        ),
      };

    case 'upArrow':
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 7,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: buildDirectionalArrowPath(
          'up',
          adjs['adj1'] ?? 50000,
          adjs['adj2'] ?? 50000,
          widthPx,
          heightPx,
        ),
      };

    case 'downArrow':
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 7,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: buildDirectionalArrowPath(
          'down',
          adjs['adj1'] ?? 50000,
          adjs['adj2'] ?? 50000,
          widthPx,
          heightPx,
        ),
      };

    case 'chevron': {
      const depth = Math.max(0.1, Math.min(0.45, ((adjs['adj'] ?? 50000) / 100000) * 0.35));
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 6,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: makeStraightVertices([
          [-0.5, -0.5],
          [0.5 - depth, -0.5],
          [0.5, 0],
          [0.5 - depth, 0.5],
          [-0.5, 0.5],
          [-0.5 + depth, 0],
        ]),
      };
    }

    case 'homePlate':
    case 'pentagon': {
      if (prst === 'homePlate') {
        const depth = Math.max(0.1, Math.min(0.45, ((adjs['adj'] ?? 50000) / 100000) * 0.35));
        return {
          primitive: 'custom',
          cornerRadius: 0,
          sides: 5,
          innerRadius: 0.46,
          isLineLike: false,
          bezierPath: makeStraightVertices([
            [-0.5, -0.5],
            [0.5 - depth, -0.5],
            [0.5, 0],
            [0.5 - depth, 0.5],
            [-0.5, 0.5],
          ]),
        };
      }
      return {
        primitive: 'polygon',
        cornerRadius: 0,
        sides: 5,
        innerRadius: 0.46,
        isLineLike: false,
      };
    }

    case 'hexagon':
      return {
        primitive: 'polygon',
        cornerRadius: 0,
        sides: 6,
        innerRadius: 0.46,
        isLineLike: false,
      };

    case 'heptagon':
      return {
        primitive: 'polygon',
        cornerRadius: 0,
        sides: 7,
        innerRadius: 0.46,
        isLineLike: false,
      };

    case 'octagon':
      return {
        primitive: 'polygon',
        cornerRadius: 0,
        sides: 8,
        innerRadius: 0.46,
        isLineLike: false,
      };

    case 'decagon':
      return {
        primitive: 'polygon',
        cornerRadius: 0,
        sides: 10,
        innerRadius: 0.46,
        isLineLike: false,
      };

    case 'dodecagon':
      return {
        primitive: 'polygon',
        cornerRadius: 0,
        sides: 12,
        innerRadius: 0.46,
        isLineLike: false,
      };

    case 'triangle':
    case 'flowChartExtract': {
      const apex = ((adjs['adj'] ?? 50000) / 100000) - 0.5;
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 3,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: makeStraightVertices([
          [apex, -0.5],
          [0.5, 0.5],
          [-0.5, 0.5],
        ]),
      };
    }

    case 'rtTriangle':
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 3,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: makeStraightVertices([
          [-0.5, -0.5],
          [0.5, 0.5],
          [-0.5, 0.5],
        ]),
      };

    case 'diamond':
    case 'flowChartDecision':
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 4,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: makeStraightVertices([
          [0, -0.5],
          [0.5, 0],
          [0, 0.5],
          [-0.5, 0],
        ]),
      };

    case 'parallelogram': {
      const off = Math.max(0.05, Math.min(0.45, (adjs['adj'] ?? 25000) / 100000));
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 4,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: makeStraightVertices([
          [-0.5 + off, -0.5],
          [0.5, -0.5],
          [0.5 - off, 0.5],
          [-0.5, 0.5],
        ]),
      };
    }

    case 'trapezoid': {
      const inset = Math.max(0.05, Math.min(0.45, (adjs['adj'] ?? 25000) / 100000));
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 4,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: makeStraightVertices([
          [-0.5 + inset, -0.5],
          [0.5 - inset, -0.5],
          [0.5, 0.5],
          [-0.5, 0.5],
        ]),
      };
    }

    case 'plus':
    case 'mathPlus': {
      const arm = 0.18;
      return {
        primitive: 'custom',
        cornerRadius: 0,
        sides: 12,
        innerRadius: 0.46,
        isLineLike: false,
        bezierPath: makeStraightVertices([
          [-arm, -0.5],
          [arm, -0.5],
          [arm, -arm],
          [0.5, -arm],
          [0.5, arm],
          [arm, arm],
          [arm, 0.5],
          [-arm, 0.5],
          [-arm, arm],
          [-0.5, arm],
          [-0.5, -arm],
          [-arm, -arm],
        ]),
      };
    }

    default: {
      const starMatch = /^star(\d+)$/.exec(prst);
      if (starMatch) {
        const pts = Math.max(3, Math.min(24, Number.parseInt(starMatch[1], 10)));
        const adj = adjs['adj'] ?? 19098;
        const inner = Math.max(0.15, Math.min(0.85, (adj / 50000) || 0.45));
        return {
          primitive: 'star',
          cornerRadius: 0,
          sides: pts,
          innerRadius: inner,
          isLineLike: false,
        };
      }

      return {
        primitive: 'roundedRect',
        cornerRadius: Math.min(16, minSidePx * 0.12),
        sides: 4,
        innerRadius: 0.46,
        isLineLike: false,
        approximatedFrom: prst,
      };
    }
  }
}
