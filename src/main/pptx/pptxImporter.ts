import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { unzipSync, strFromU8 } from 'fflate';
import {
  ActionPoint,
  AnimationClip,
  AssetRecord,
  AudioClip,
  BezierEasingSpec,
  BezierPathData,
  CameraNode,
  ChartObject,
  createAnimationClip,
  createAudioClip,
  createDefaultMaterial,
  createDefaultTransform,
  createId,
  createImageObject,
  createShapeObject,
  createTextObject,
  createTrack,
  createVideoObject,
  FillSpec,
  ImageObject,
  MathObject,
  ObjectClip,
  PropertyChannel,
  SceneObject,
  SectionMarker,
  ShapeObject,
  SlivieProject,
  TextObject,
  TimelineClip,
  TimelineTrack,
  validateProject,
} from '@shared/schema/project';
import {
  PptxConversionNotice,
  PptxImportOptions,
  PptxImportReport,
  PptxNoticeCategory,
  PptxNoticeSeverity,
  PptxSlideTimelineSummary,
  PptxSmartArtSummary,
} from '@shared/schema/pptxReport';
import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import { getDefaultCameraNode } from '@shared/math/math3d';
import {
  inspectAudioDuration,
  inspectImageDimensions,
  inspectVideoDuration,
} from '../projectIO';
import {
  findChild,
  findChildren,
  findDescendant,
  findDescendants,
  getAttr,
  getBoolAttr,
  getFloatAttr,
  getIntAttr,
  getRelsPathForPart,
  OoxmlRelationship,
  parseRelationshipsXml,
  parseXml,
  XmlNode,
} from './ooxmlXml';
import {
  createDefaultThemeData,
  OoxmlColorContext,
  OoxmlThemeData,
  parseClrMapNode,
  parseThemeXml,
  primitiveShapeToBezierPath,
  resolveFillFromSpPrAndStyle,
  resolveOoxmlGeometry,
  resolveSlideBackgroundFill,
  resolveSlideClrMap,
  resolveStrokeFromSpPrAndStyle,
} from './ooxmlThemeAndStyle';
import {
  decomposeOoxmlTable,
  decomposeSmartArtDiagram,
  extractShapeMathObject,
  extractTypographyFromTxBody,
  parseOoxmlChartToSlivieChart,
} from './ooxmlSmartArtAndChart';

const PPTX_MEDIA_CACHE_ROOT = path.join(os.tmpdir(), 'slivie-pptx-media');

const EASE_IN_OUT: BezierEasingSpec = {
  preset: 'easeInOut',
  x1: 0.42,
  y1: 0,
  x2: 0.58,
  y2: 1,
};

const EASE_OUT: BezierEasingSpec = {
  preset: 'easeOut',
  x1: 0.16,
  y1: 1,
  x2: 0.3,
  y2: 1,
};

const LINEAR_EASING: BezierEasingSpec = {
  preset: 'linear',
  x1: 0,
  y1: 0,
  x2: 1,
  y2: 1,
};

export interface PptxImportBundle {
  project: SlivieProject;
  assetStatuses: Record<string, AssetAvailabilityInfo>;
  report: PptxImportReport;
}

// ============================================================================
// ZIP Archive Wrapper (Case-Insensitive Path Lookup & Part Caching)
// ============================================================================

class OoxmlZipPackage {
  private entries = new Map<string, Uint8Array>();
  private lowerKeyMap = new Map<string, string>();
  private xmlCache = new Map<string, XmlNode>();
  private relsCache = new Map<string, Map<string, OoxmlRelationship>>();

  constructor(rawZipBytes: Uint8Array) {
    const unzipped = unzipSync(rawZipBytes);
    for (const [rawKey, bytes] of Object.entries(unzipped)) {
      const clean = rawKey.replace(/\\/g, '/').replace(/^\/+/, '');
      this.entries.set(clean, bytes);
      this.lowerKeyMap.set(clean.toLowerCase(), clean);
    }
  }

  resolvePath(partPath: string): string | null {
    const clean = partPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (this.entries.has(clean)) return clean;
    return this.lowerKeyMap.get(clean.toLowerCase()) ?? null;
  }

  has(partPath: string): boolean {
    return this.resolvePath(partPath) !== null;
  }

  readBytes(partPath: string): Uint8Array | undefined {
    const key = this.resolvePath(partPath);
    return key ? this.entries.get(key) : undefined;
  }

  readText(partPath: string): string | undefined {
    const bytes = this.readBytes(partPath);
    return bytes ? strFromU8(bytes) : undefined;
  }

  readXml(partPath: string, resolveAlternateContent = true): XmlNode | undefined {
    const key = this.resolvePath(partPath);
    if (!key) return undefined;
    const cacheKey = `${key}::${resolveAlternateContent ? '1' : '0'}`;
    const hit = this.xmlCache.get(cacheKey);
    if (hit) return hit;
    const text = this.readText(key);
    if (text === undefined) return undefined;
    const parsed = parseXml(text, resolveAlternateContent);
    this.xmlCache.set(cacheKey, parsed);
    return parsed;
  }

  readRels(ownerPartPath: string): Map<string, OoxmlRelationship> {
    const resolvedOwner = this.resolvePath(ownerPartPath) ?? ownerPartPath;
    const hit = this.relsCache.get(resolvedOwner);
    if (hit) return hit;
    const relsPath = getRelsPathForPart(resolvedOwner);
    const relsText = this.readText(relsPath);
    const parsed = parseRelationshipsXml(resolvedOwner, relsText);
    this.relsCache.set(resolvedOwner, parsed);
    return parsed;
  }

  listPaths(): string[] {
    return Array.from(this.entries.keys());
  }
}

// ============================================================================
// Media Extraction, MP3 Duration Estimation & Windows WIC (.wdp / .tif) Helper
// ============================================================================

function estimateMp3Duration(buf: Buffer): number | null {
  try {
    if (buf.length < 128) return null;
    let offset = 0;
    // Skip ID3v2 header if present
    if (
      buf[0] === 0x49 &&
      buf[1] === 0x44 &&
      buf[2] === 0x33 &&
      buf.length >= 10
    ) {
      const id3Size =
        ((buf[6] & 0x7f) << 21) |
        ((buf[7] & 0x7f) << 14) |
        ((buf[8] & 0x7f) << 7) |
        (buf[9] & 0x7f);
      offset = 10 + id3Size;
    }

    const bitratesV1L3 = [
      0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
    ];
    const bitratesV2L3 = [
      0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
    ];

    for (let i = offset; i < Math.min(buf.length - 4, offset + 16384); i++) {
      if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
        const versionBits = (buf[i + 1] >> 3) & 0x03;
        const layerBits = (buf[i + 1] >> 1) & 0x03;
        const bitrateIdx = (buf[i + 2] >> 4) & 0x0f;
        const srIdx = (buf[i + 2] >> 2) & 0x03;
        if (versionBits === 1 || layerBits !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || srIdx === 3) {
          continue;
        }
        const kbps =
          versionBits === 3
            ? bitratesV1L3[bitrateIdx]
            : bitratesV2L3[bitrateIdx];
        if (kbps > 0) {
          const audioBytes = Math.max(0, buf.length - i);
          const seconds = (audioBytes * 8) / (kbps * 1000);
          return Math.round(seconds * 1000) / 1000;
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

function createFallbackPlaceholderPng(): Buffer {
  // Valid 1x1 neutral translucent slate PNG for unsupported legacy raster formats on non-WIC hosts
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
}

function tryConvertWicImageToPng(srcPath: string, destPngPath: string): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const psScript = [
      'Add-Type -AssemblyName PresentationCore',
      `$src = [System.IO.File]::OpenRead(${JSON.stringify(srcPath)})`,
      'try {',
      '  $dec = [System.Windows.Media.Imaging.BitmapDecoder]::Create($src, [System.Windows.Media.Imaging.BitmapCreateOptions]::PreservePixelFormat, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)',
      '  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder',
      '  $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($dec.Frames[0]))',
      `  $out = [System.IO.File]::Create(${JSON.stringify(destPngPath)})`,
      '  try { $enc.Save($out) } finally { $out.Close() }',
      '} finally { $src.Close() }',
    ].join('; ');

    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 8000, stdio: 'ignore' },
    );
    return fs.existsSync(destPngPath) && fs.statSync(destPngPath).size > 0;
  } catch {
    return false;
  }
}

function classifyMediaExtension(extLower: string): {
  kind: AssetRecord['kind'];
  mimeType: string;
  needsRasterConversion: boolean;
} {
  switch (extLower) {
    case '.png':
      return { kind: 'image', mimeType: 'image/png', needsRasterConversion: false };
    case '.jpg':
    case '.jpeg':
      return { kind: 'image', mimeType: 'image/jpeg', needsRasterConversion: false };
    case '.gif':
      return { kind: 'image', mimeType: 'image/gif', needsRasterConversion: false };
    case '.webp':
      return { kind: 'image', mimeType: 'image/webp', needsRasterConversion: false };
    case '.svg':
      return { kind: 'image', mimeType: 'image/svg+xml', needsRasterConversion: false };
    case '.bmp':
      return { kind: 'image', mimeType: 'image/bmp', needsRasterConversion: false };
    case '.wdp':
    case '.hdp':
    case '.jxr':
    case '.tif':
    case '.tiff':
    case '.emf':
    case '.wmf':
      return { kind: 'image', mimeType: 'image/png', needsRasterConversion: true };
    case '.wav':
      return { kind: 'audio', mimeType: 'audio/wav', needsRasterConversion: false };
    case '.mp3':
      return { kind: 'audio', mimeType: 'audio/mpeg', needsRasterConversion: false };
    case '.ogg':
    case '.oga':
      return { kind: 'audio', mimeType: 'audio/ogg', needsRasterConversion: false };
    case '.m4a':
    case '.aac':
      return { kind: 'audio', mimeType: 'audio/mp4', needsRasterConversion: false };
    case '.mp4':
    case '.m4v':
      return { kind: 'video', mimeType: 'video/mp4', needsRasterConversion: false };
    case '.webm':
      return { kind: 'video', mimeType: 'video/webm', needsRasterConversion: false };
    case '.mov':
      return { kind: 'video', mimeType: 'video/quicktime', needsRasterConversion: false };
    default:
      return { kind: 'image', mimeType: 'application/octet-stream', needsRasterConversion: false };
  }
}

// ============================================================================
// Placeholder Lookup Helpers (Layout -> Master Inheritance)
// ============================================================================

interface PlaceholderFallbackSpec {
  xEmu?: number;
  yEmu?: number;
  cxEmu?: number;
  cyEmu?: number;
  defaultFontSizePt?: number;
  defaultAlign?: 'left' | 'center' | 'right';
}

function findMatchingPlaceholderShape(
  doc: XmlNode | undefined,
  phType: string | undefined,
  phIdx: string | undefined,
): XmlNode | undefined {
  if (!doc) return undefined;
  const root = doc.children[0] ?? doc;
  const spTree = findChild(findChild(root, 'cSld'), 'spTree');
  if (!spTree) return undefined;

  let byTypeMatch: XmlNode | undefined;
  for (const sp of findChildren(spTree, 'sp')) {
    const nvPr = findChild(findChild(sp, 'nvSpPr'), 'nvPr');
    const ph = findChild(nvPr, 'ph');
    if (!ph) continue;
    const candIdx = ph.attrs['idx'];
    const candType = ph.attrs['type'];
    if (phIdx && candIdx && phIdx === candIdx) {
      return sp;
    }
    if (phType && candType === phType && !byTypeMatch) {
      byTypeMatch = sp;
    }
    if (
      (phType === 'ctrTitle' || phType === 'title') &&
      (candType === 'title' || candType === 'ctrTitle') &&
      !byTypeMatch
    ) {
      byTypeMatch = sp;
    }
    if (
      (phType === 'subTitle' || phType === 'body') &&
      (candType === 'subTitle' || candType === 'body') &&
      !byTypeMatch
    ) {
      byTypeMatch = sp;
    }
  }
  return byTypeMatch;
}

function resolvePlaceholderDefaults(
  phNode: XmlNode | undefined,
  layoutDoc: XmlNode | undefined,
  masterDoc: XmlNode | undefined,
): PlaceholderFallbackSpec {
  if (!phNode) return {};
  const phType = phNode.attrs['type'];
  const phIdx = phNode.attrs['idx'];

  const spec: PlaceholderFallbackSpec = {};
  if (phType === 'title' || phType === 'ctrTitle') {
    spec.defaultFontSizePt = 44;
    if (phType === 'ctrTitle') spec.defaultAlign = 'center';
  } else if (phType === 'subTitle') {
    spec.defaultFontSizePt = 28;
    spec.defaultAlign = 'center';
  } else {
    spec.defaultFontSizePt = 24;
  }

  for (const ancestorDoc of [layoutDoc, masterDoc]) {
    const matchedSp = findMatchingPlaceholderShape(ancestorDoc, phType, phIdx);
    if (!matchedSp) continue;
    const xfrm = findChild(findChild(matchedSp, 'spPr'), 'xfrm');
    const off = findChild(xfrm, 'off');
    const ext = findChild(xfrm, 'ext');
    if (spec.xEmu === undefined && off && ext) {
      spec.xEmu = getFloatAttr(off, 'x', 0);
      spec.yEmu = getFloatAttr(off, 'y', 0);
      spec.cxEmu = getFloatAttr(ext, 'cx', 0);
      spec.cyEmu = getFloatAttr(ext, 'cy', 0);
    }
    const lvl1pPr = findDescendant(findChild(matchedSp, 'txBody'), 'lvl1pPr');
    const defRPr = findChild(lvl1pPr, 'defRPr');
    const sz = getIntAttr(defRPr, 'sz', 0);
    if (sz > 0) {
      spec.defaultFontSizePt = sz / 100;
    }
    const algn = getAttr(lvl1pPr, 'algn');
    if (algn === 'ctr') spec.defaultAlign = 'center';
    else if (algn === 'r') spec.defaultAlign = 'right';
    else if (algn === 'l') spec.defaultAlign = 'left';
  }

  // Also check master <p:txStyles> if font size was not overridden on placeholder
  if (masterDoc) {
    const txStyles = findChild(masterDoc.children[0] ?? masterDoc, 'txStyles');
    const styleBlock =
      phType === 'title' || phType === 'ctrTitle'
        ? findChild(txStyles, 'titleStyle')
        : phType === 'body' || phType === 'subTitle'
          ? findChild(txStyles, 'bodyStyle')
          : findChild(txStyles, 'otherStyle');
    const lvl1 = findChild(styleBlock, 'lvl1pPr');
    const defRPr = findChild(lvl1, 'defRPr');
    const sz = getIntAttr(defRPr, 'sz', 0);
    if (sz > 0 && spec.defaultFontSizePt === undefined) {
      spec.defaultFontSizePt = sz / 100;
    }
  }

  return spec;
}

// ============================================================================
// Parsed Slide Element & Morph Matching Structures
// ============================================================================

interface SlideParsedItem {
  spid: string;
  rawName: string;
  bangKey: string | null;     // Normalized token after '!!' if rawName starts with '!!'
  creationId: string | null;  // <a16:creationId id="{...}">
  groupPath: string;          // Nested group prefix for disambiguation
  zOrderIndex: number;        // 0..M-1 back-to-front on this slide
  primaryObject: SceneObject;
  companionObjects: SceneObject[]; // Children (e.g., text label inside non-rect shape or SmartArt children)
}

interface ActiveMorphTrackable {
  objectId: string;
  clipId: string;
  trackId: string;
  spidOnSlide: string;
  rawName: string;
  bangKey: string | null;
  creationId: string | null;
  groupPath: string;
  currentSnapshot: SceneObject; // Latest target values at end of most recent slide
  companionObjectIds: string[];
  companionClipIds: string[];
}

function extractBangBangKey(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.startsWith('!!') && trimmed.length > 2) {
    return trimmed.slice(2).trim().toLowerCase();
  }
  return null;
}

function extractCreationId(cNvPr: XmlNode | undefined): string | null {
  const cidNode = findDescendant(cNvPr, 'creationId');
  const id = getAttr(cidNode, 'id');
  return id && id.trim().length > 0 ? id.trim() : null;
}

function areMorphCompatibleTypes(a: SceneObject, b: SceneObject): boolean {
  if (a.type === b.type) {
    if (a.type === 'image') {
      return a.assetId === (b as ImageObject).assetId;
    }
    if (a.type === 'chart') {
      const cb = b as ChartObject;
      return (
        a.chartType === cb.chartType &&
        (a.title ?? '') === (cb.title ?? '') &&
        JSON.stringify(a.tableData) === JSON.stringify(cb.tableData)
      );
    }
    if (a.type === 'math') {
      return a.latex === (b as MathObject).latex;
    }
    if (a.type === 'container') {
      return a.name === b.name;
    }
    return true;
  }
  // A rect / roundedRect ShapeObject can seamlessly upgrade to/from a TextObject across Morph slides!
  const isRectShape = (o: SceneObject): boolean =>
    o.type === 'shape' &&
    (o.primitive === 'rect' || o.primitive === 'roundedRect');
  if (
    (isRectShape(a) && b.type === 'text') ||
    (a.type === 'text' && isRectShape(b))
  ) {
    return true;
  }
  return false;
}

function upgradeRectShapeToTextObjectInPlace(
  shape: ShapeObject,
  templateText: TextObject,
): TextObject {
  const upgraded: TextObject = {
    id: shape.id,
    name: shape.name,
    type: 'text',
    content: '',
    fontFamily: templateText.fontFamily,
    fontSize: templateText.fontSize,
    fontWeight: templateText.fontWeight,
    color: templateText.color,
    letterSpacing: 0,
    lineHeight: 1.3,
    textAlign: templateText.textAlign,
    charAnimProgress: 1,
    charStagger: 0.35,
    charOffset: { x: 0, y: 28, z: 0 },
    charScale: 1,
    charRotate: 0,
    charOpacity: 0,
    typewriterProgress: 1,
    typewriterCursor: false,
    countUpEnabled: false,
    countFrom: 0,
    countTo: 100,
    countProgress: 1,
    decimals: 0,
    prefix: '',
    suffix: '',
    textMorphEnabled: false,
    textMorphTarget: '',
    textMorphProgress: 0,
    highlightLines: '',
    dimOpacity: 0.25,
    dimBlur: 4,
    cornerRadius: shape.primitive === 'rect' ? 0 : shape.cornerRadius,
    padding: templateText.padding ?? 8,
    parentId: shape.parentId,
    space: shape.space,
    visible: shape.visible,
    locked: shape.locked,
    clipContent: shape.clipContent,
    render3d: structuredClone(shape.render3d),
    transform: structuredClone(shape.transform),
    material: structuredClone(shape.material),
    scriptEffects: structuredClone(shape.scriptEffects),
  };
  return upgraded;
}

function ensureAnimatableMaterialBaseline(
  baseObj: SceneObject,
  currSnap: SceneObject,
  nextObj: SceneObject,
): void {
  // If fill transitions between 'none' and 'solid', represent 'none' as solid opacity=0 so Fill Alpha animates smoothly
  if (
    currSnap.material.fill.type === 'none' &&
    nextObj.material.fill.type === 'solid'
  ) {
    const col = nextObj.material.fill.color;
    currSnap.material.fill = { type: 'solid', color: col, opacity: 0 };
    if (baseObj.material.fill.type === 'none') {
      baseObj.material.fill = { type: 'solid', color: col, opacity: 0 };
    }
  } else if (
    currSnap.material.fill.type === 'solid' &&
    nextObj.material.fill.type === 'none'
  ) {
    nextObj.material.fill = {
      type: 'solid',
      color: currSnap.material.fill.color,
      opacity: 0,
    };
  }

  // If stroke toggles on/off across Morph, keep stroke.enabled=true with width=0 when off
  if (!currSnap.material.stroke.enabled && nextObj.material.stroke.enabled) {
    currSnap.material.stroke.enabled = true;
    currSnap.material.stroke.width = 0;
    currSnap.material.stroke.color = nextObj.material.stroke.color;
    if (!baseObj.material.stroke.enabled) {
      baseObj.material.stroke.enabled = true;
      baseObj.material.stroke.width = 0;
      baseObj.material.stroke.color = nextObj.material.stroke.color;
    }
  } else if (currSnap.material.stroke.enabled && !nextObj.material.stroke.enabled) {
    nextObj.material.stroke.enabled = true;
    nextObj.material.stroke.width = 0;
    nextObj.material.stroke.color = currSnap.material.stroke.color;
  }
}

function bezierPathsDiffer(
  a: BezierPathData | undefined,
  b: BezierPathData | undefined,
): boolean {
  if (!a || !b) return Boolean(a) !== Boolean(b);
  if (a.closed !== b.closed || a.vertices.length !== b.vertices.length) {
    return true;
  }
  for (let i = 0; i < a.vertices.length; i++) {
    const va = a.vertices[i];
    const vb = b.vertices[i];
    if (
      Math.abs(va.x - vb.x) > 1e-3 ||
      Math.abs(va.y - vb.y) > 1e-3 ||
      Math.abs(va.inX - vb.inX) > 1e-3 ||
      Math.abs(va.inY - vb.inY) > 1e-3 ||
      Math.abs(va.outX - vb.outX) > 1e-3 ||
      Math.abs(va.outY - vb.outY) > 1e-3
    ) {
      return true;
    }
  }
  return false;
}

function buildMorphPropertyChannels(
  baseObj: SceneObject,
  prevSnap: SceneObject,
  targetObj: SceneObject,
): PropertyChannel[] {
  ensureAnimatableMaterialBaseline(baseObj, prevSnap, targetObj);

  const channels: PropertyChannel[] = [];

  const pushNumDiff = (
    property: string,
    prevVal: number,
    nextVal: number,
    eps = 0.05,
  ): void => {
    if (!Number.isFinite(prevVal) || !Number.isFinite(nextVal)) return;
    if (Math.abs(prevVal - nextVal) > eps) {
      channels.push({
        property,
        keyframes: [
          {
            id: createId('kf'),
            offset: 0,
            value: prevVal,
            fromCurrent: true,
            easing: { ...EASE_IN_OUT },
          },
          {
            id: createId('kf'),
            offset: 1,
            value: nextVal,
            easing: { ...EASE_IN_OUT },
          },
        ],
      });
    }
  };

  const pushStrDiff = (
    property: string,
    prevVal: string,
    nextVal: string,
  ): void => {
    if (prevVal !== nextVal) {
      channels.push({
        property,
        keyframes: [
          {
            id: createId('kf'),
            offset: 0,
            value: prevVal,
            fromCurrent: true,
            easing: { ...EASE_IN_OUT },
          },
          {
            id: createId('kf'),
            offset: 1,
            value: nextVal,
            easing: { ...EASE_IN_OUT },
          },
        ],
      });
    }
  };

  pushNumDiff('transform.x', prevSnap.transform.x, targetObj.transform.x, 0.25);
  pushNumDiff('transform.y', prevSnap.transform.y, targetObj.transform.y, 0.25);
  pushNumDiff(
    'transform.width',
    prevSnap.transform.width,
    targetObj.transform.width,
    0.25,
  );
  pushNumDiff(
    'transform.height',
    prevSnap.transform.height,
    targetObj.transform.height,
    0.25,
  );
  pushNumDiff('transform.rz', prevSnap.transform.rz, targetObj.transform.rz, 0.1);
  pushNumDiff(
    'transform.scaleX',
    prevSnap.transform.scaleX,
    targetObj.transform.scaleX,
    0.01,
  );
  pushNumDiff(
    'transform.scaleY',
    prevSnap.transform.scaleY,
    targetObj.transform.scaleY,
    0.01,
  );
  pushNumDiff(
    'material.opacity',
    prevSnap.material.opacity,
    targetObj.material.opacity,
    0.005,
  );

  if (
    prevSnap.material.fill.type === 'solid' &&
    targetObj.material.fill.type === 'solid'
  ) {
    pushStrDiff(
      'material.fill.color',
      prevSnap.material.fill.color.toLowerCase(),
      targetObj.material.fill.color.toLowerCase(),
    );
    pushNumDiff(
      'material.fill.opacity',
      prevSnap.material.fill.opacity,
      targetObj.material.fill.opacity,
      0.005,
    );
  }

  if (prevSnap.material.stroke.enabled && targetObj.material.stroke.enabled) {
    pushNumDiff(
      'material.stroke.width',
      prevSnap.material.stroke.width,
      targetObj.material.stroke.width,
      0.05,
    );
    pushStrDiff(
      'material.stroke.color',
      prevSnap.material.stroke.color.toLowerCase(),
      targetObj.material.stroke.color.toLowerCase(),
    );
  }

  if ('cornerRadius' in prevSnap && 'cornerRadius' in targetObj) {
    const r0 = (prevSnap as { cornerRadius?: number }).cornerRadius ?? 0;
    const r1 = (targetObj as { cornerRadius?: number }).cornerRadius ?? 0;
    pushNumDiff('cornerRadius', r0, r1, 0.25);
  }

  // Vector Vertex Path Morphing (e.g. `!!` shape morphing from circle -> star or custom -> custom!)
  if (
    baseObj.type === 'shape' &&
    prevSnap.type === 'shape' &&
    targetObj.type === 'shape' &&
    prevSnap.primitive !== 'line' &&
    targetObj.primitive !== 'line'
  ) {
    const shapeChanged =
      prevSnap.primitive !== targetObj.primitive ||
      (targetObj.primitive === 'custom' &&
        bezierPathsDiffer(prevSnap.bezierPath, targetObj.bezierPath));

    // Exclude simple rect <-> roundedRect which already animates smoothly via cornerRadius
    const bothRectFamily =
      (prevSnap.primitive === 'rect' || prevSnap.primitive === 'roundedRect') &&
      (targetObj.primitive === 'rect' || targetObj.primitive === 'roundedRect');

    if (shapeChanged && !bothRectFamily && !baseObj.morphTargetPath) {
      const fromPath = primitiveShapeToBezierPath({
        primitive: prevSnap.primitive,
        width: prevSnap.transform.width,
        height: prevSnap.transform.height,
        cornerRadius: prevSnap.cornerRadius,
        sides: prevSnap.sides,
        innerRadius: prevSnap.innerRadius,
        bezierPath: prevSnap.bezierPath,
      });
      const toPath = primitiveShapeToBezierPath({
        primitive: targetObj.primitive,
        width: targetObj.transform.width,
        height: targetObj.transform.height,
        cornerRadius: targetObj.cornerRadius,
        sides: targetObj.sides,
        innerRadius: targetObj.innerRadius,
        bezierPath: targetObj.bezierPath,
      });
      baseObj.primitive = 'custom';
      baseObj.bezierPath = fromPath;
      baseObj.morphTargetPath = toPath;
      baseObj.morphProgress = 0;
      pushNumDiff('morphProgress', 0, 1, 0.001);
    }
  }

  if (prevSnap.type === 'text' && targetObj.type === 'text') {
    pushNumDiff('fontSize', prevSnap.fontSize, targetObj.fontSize, 0.25);
    pushStrDiff(
      'color',
      prevSnap.color.toLowerCase(),
      targetObj.color.toLowerCase(),
    );
    pushStrDiff('content', prevSnap.content, targetObj.content);
  }

  if (prevSnap.type === 'image' && targetObj.type === 'image') {
    pushNumDiff('crop.top', prevSnap.crop.top, targetObj.crop.top, 0.002);
    pushNumDiff('crop.right', prevSnap.crop.right, targetObj.crop.right, 0.002);
    pushNumDiff('crop.bottom', prevSnap.crop.bottom, targetObj.crop.bottom, 0.002);
    pushNumDiff('crop.left', prevSnap.crop.left, targetObj.crop.left, 0.002);
  }

  return channels;
}

// ============================================================================
// <p:timing> Animation & Audio Trigger Parser
// ============================================================================

interface ParsedSlideTimingEvent {
  kind: 'audio' | 'animation' | 'visibility' | 'clickStep';
  spid: string;
  startOffsetSec: number;
  durationSec: number;
  holdSlideDurationSec: number; // For audio: 0.001s when numSld=999, else full audio duration
  interpolationMode?: 'to' | 'by';
  channels?: PropertyChannel[];
  visibilityTarget?: 'visible' | 'hidden';
  approximatedFilter?: string;
  mappedLabel?: string;
}

function parseSvgMotionPathOffsets(
  pathAttr: string,
  canvasW: number,
  canvasH: number,
): Array<{ dx: number; dy: number }> {
  const pts: Array<{ dx: number; dy: number }> = [];
  if (!pathAttr) return pts;

  const tokens =
    pathAttr.match(/[A-Za-z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? [];
  let idx = 0;
  let cmd = 'M';
  let curX = 0;
  let curY = 0;

  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (/^[A-Za-z]$/.test(tok)) {
      cmd = tok;
      idx++;
      if (cmd === 'Z' || cmd === 'z') {
        if (pts.length > 0) pts.push({ ...pts[0] });
      }
      continue;
    }

    const readNum = (): number => {
      const v = Number.parseFloat(tokens[idx++] ?? '0');
      return Number.isFinite(v) ? v : 0;
    };

    if (cmd === 'M' || cmd === 'L') {
      curX = readNum() * canvasW;
      curY = readNum() * canvasH;
      pts.push({ dx: curX, dy: curY });
    } else if (cmd === 'm' || cmd === 'l') {
      curX += readNum() * canvasW;
      curY += readNum() * canvasH;
      pts.push({ dx: curX, dy: curY });
    } else if (cmd === 'C') {
      // Sample cubic midpoint + endpoint for smooth curved motion
      const x1 = readNum() * canvasW;
      const y1 = readNum() * canvasH;
      const x2 = readNum() * canvasW;
      const y2 = readNum() * canvasH;
      const x3 = readNum() * canvasW;
      const y3 = readNum() * canvasH;
      const midX = 0.125 * curX + 0.375 * x1 + 0.375 * x2 + 0.125 * x3;
      const midY = 0.125 * curY + 0.375 * y1 + 0.375 * y2 + 0.125 * y3;
      pts.push({ dx: midX, dy: midY });
      curX = x3;
      curY = y3;
      pts.push({ dx: curX, dy: curY });
    } else if (cmd === 'c') {
      const x1 = curX + readNum() * canvasW;
      const y1 = curY + readNum() * canvasH;
      const x2 = curX + readNum() * canvasW;
      const y2 = curY + readNum() * canvasH;
      const x3 = curX + readNum() * canvasW;
      const y3 = curY + readNum() * canvasH;
      const midX = 0.125 * curX + 0.375 * x1 + 0.375 * x2 + 0.125 * x3;
      const midY = 0.125 * curY + 0.375 * y1 + 0.375 * y2 + 0.125 * y3;
      pts.push({ dx: midX, dy: midY });
      curX = x3;
      curY = y3;
      pts.push({ dx: curX, dy: curY });
    } else {
      idx++;
    }
  }

  return pts;
}

function resolveTimingEasing(cTn: XmlNode | undefined): BezierEasingSpec {
  const accel = getIntAttr(cTn, 'accel', 0) / 100000;
  const decel = getIntAttr(cTn, 'decel', 0) / 100000;
  if (accel > 0.15 && decel > 0.15) return { ...EASE_IN_OUT };
  if (decel > 0.15) return { ...EASE_OUT };
  if (accel > 0.15) {
    return { preset: 'easeIn', x1: 0.42, y1: 0, x2: 1, y2: 1 };
  }
  return { ...LINEAR_EASING };
}

function parseSlideTimingTree(params: {
  timingNode: XmlNode | undefined;
  canvasW: number;
  canvasH: number;
  objectsBySpid: Map<string, SceneObject>;
  audioBySpid: Map<string, { assetId: string; durationSec: number }>;
}): {
  events: ParsedSlideTimingEvent[];
  audioVolumesBySpid: Map<string, number>;
  crossSlideAudioSpids: Set<string>;
} {
  const { timingNode, canvasW, canvasH, objectsBySpid, audioBySpid } = params;
  const events: ParsedSlideTimingEvent[] = [];
  const audioVolumesBySpid = new Map<string, number>();
  const crossSlideAudioSpids = new Set<string>();

  if (!timingNode) {
    return { events, audioVolumesBySpid, crossSlideAudioSpids };
  }

  // 1. Inspect <p:audio><p:cMediaNode vol="..." numSld="..."> descriptors
  for (const audioNode of findDescendants(timingNode, 'audio')) {
    const mediaNode = findChild(audioNode, 'cMediaNode');
    const spTgt = findDescendant(mediaNode, 'spTgt');
    const spid = getAttr(spTgt, 'spid');
    if (!spid) continue;
    const vol = getIntAttr(mediaNode, 'vol', 100000) / 100000;
    audioVolumesBySpid.set(spid, Math.max(0, Math.min(2, vol)));
    const numSld = getIntAttr(mediaNode, 'numSld', 1);
    if (numSld > 1) {
      crossSlideAudioSpids.add(spid);
    }
  }

  // 2. Walk mainSeq (or fallback tnLst) to extract timed animation & media commands
  const extractCondDelaySec = (cTn: XmlNode | undefined): number => {
    const stCondLst = findChild(cTn, 'stCondLst');
    if (!stCondLst) return 0;
    for (const cond of findChildren(stCondLst, 'cond')) {
      const d = cond.attrs['delay'];
      if (d && d !== 'indefinite') {
        const ms = Number.parseFloat(d);
        if (Number.isFinite(ms) && ms >= 0) return ms / 1000;
      }
    }
    return 0;
  };

  const extractDurSec = (cTn: XmlNode | undefined, fallbackSec = 0.5): number => {
    const raw = cTn?.attrs['dur'];
    if (!raw || raw === 'indefinite') return fallbackSec;
    const ms = Number.parseFloat(raw);
    return Number.isFinite(ms) && ms > 0 ? ms / 1000 : fallbackSec;
  };

  const parseBehaviorLeaf = (
    leaf: XmlNode,
    parentStartSec: number,
    parentCTn: XmlNode | undefined,
  ): number => {
    const cBhvr = findChild(leaf, 'cBhvr');
    const leafCTn = findChild(cBhvr, 'cTn') ?? findChild(leaf, 'cTn');
    const localDelay = extractCondDelaySec(leafCTn);
    const startSec = parentStartSec + localDelay;
    const spTgt = findDescendant(cBhvr ?? leaf, 'spTgt');
    const spid = getAttr(spTgt, 'spid') ?? '';
    if (!spid) return startSec;

    const easing = resolveTimingEasing(parentCTn ?? leafCTn);

    // Media playFrom command
    if (leaf.localName === 'cmd') {
      const cmdStr = getAttr(leaf, 'cmd') ?? '';
      if (cmdStr.includes('play') && audioBySpid.has(spid)) {
        const audioInfo = audioBySpid.get(spid)!;
        const rawDurMs = Number.parseFloat(leafCTn?.attrs['dur'] ?? '0');
        const isCrossSlide =
          crossSlideAudioSpids.has(spid) || (rawDurMs > 0 && rawDurMs <= 10);
        const holdDur = isCrossSlide
          ? Math.max(0.001, rawDurMs / 1000)
          : rawDurMs > 10
            ? rawDurMs / 1000
            : audioInfo.durationSec;

        events.push({
          kind: 'audio',
          spid,
          startOffsetSec: startSec,
          durationSec: Math.max(0.1, audioInfo.durationSec),
          holdSlideDurationSec: holdDur,
        });
        return startSec + holdDur;
      }
      return startSec;
    }

    const targetObj = objectsBySpid.get(spid);
    if (!targetObj) return startSec;

    // Visibility toggle (<p:set> style.visibility)
    if (leaf.localName === 'set') {
      const attrName = findDescendant(cBhvr, 'attrName')?.text?.trim() ?? '';
      const strVal = getAttr(findDescendant(findChild(leaf, 'to'), 'strVal'), 'val');
      if (
        attrName === 'style.visibility' &&
        (strVal === 'visible' || strVal === 'hidden')
      ) {
        events.push({
          kind: 'visibility',
          spid,
          startOffsetSec: startSec,
          durationSec: 0.02,
          holdSlideDurationSec: 0.02,
          visibilityTarget: strVal,
        });
      }
      return startSec + 0.001;
    }

    // Motion path (<p:animMotion>)
    if (leaf.localName === 'animMotion') {
      const dur = Math.max(0.05, extractDurSec(leafCTn, 0.8));
      const pathStr = getAttr(leaf, 'path') ?? '';
      const pts = parseSvgMotionPathOffsets(pathStr, canvasW, canvasH);
      if (pts.length >= 2) {
        const n = pts.length;
        const xKfs = pts.map((pt, idx) => ({
          id: createId('kf'),
          offset: idx / (n - 1),
          value: targetObj.transform.x + pt.dx,
          ...(idx === 0 ? { fromCurrent: true } : {}),
          easing: { ...easing },
        }));
        const yKfs = pts.map((pt, idx) => ({
          id: createId('kf'),
          offset: idx / (n - 1),
          value: targetObj.transform.y + pt.dy,
          ...(idx === 0 ? { fromCurrent: true } : {}),
          easing: { ...easing },
        }));
        events.push({
          kind: 'animation',
          spid,
          startOffsetSec: startSec,
          durationSec: dur,
          holdSlideDurationSec: dur,
          interpolationMode: 'to',
          channels: [
            { property: 'transform.x', keyframes: xKfs },
            { property: 'transform.y', keyframes: yKfs },
          ],
        });
        return startSec + dur;
      }
      return startSec;
    }

    // Filter effect (<p:animEffect transition="in|out" filter="fade|wipe|...">)
    if (leaf.localName === 'animEffect') {
      const dur = Math.max(0.05, extractDurSec(leafCTn, 0.5));
      const transDir = getAttr(leaf, 'transition') === 'out' ? 'out' : 'in';
      const rawFilter = (getAttr(leaf, 'filter') ?? 'fade').toLowerCase();
      const filterBase = rawFilter.split('(')[0].trim();
      const baseOpacity = targetObj.material.opacity;

      const channels: PropertyChannel[] = [
        {
          property: 'material.opacity',
          keyframes: [
            {
              id: createId('kf'),
              offset: 0,
              value: transDir === 'in' ? 0 : baseOpacity,
              fromCurrent: transDir === 'out',
              easing: { ...easing },
            },
            {
              id: createId('kf'),
              offset: 1,
              value: transDir === 'in' ? baseOpacity : 0,
              easing: { ...easing },
            },
          ],
        },
      ];

      let approximatedFilter: string | undefined;
      let mappedLabel: string | undefined;

      if (filterBase !== 'fade') {
        approximatedFilter = `p:animEffect (${rawFilter}, ${transDir})`;
        if (filterBase.includes('zoom') || filterBase.includes('box') || filterBase.includes('circle')) {
          const s0 = transDir === 'in' ? 0.72 : 1;
          const s1 = transDir === 'in' ? 1 : 0.72;
          channels.push(
            {
              property: 'transform.scaleX',
              keyframes: [
                { id: createId('kf'), offset: 0, value: s0, easing: { ...easing } },
                { id: createId('kf'), offset: 1, value: s1, easing: { ...easing } },
              ],
            },
            {
              property: 'transform.scaleY',
              keyframes: [
                { id: createId('kf'), offset: 0, value: s0, easing: { ...easing } },
                { id: createId('kf'), offset: 1, value: s1, easing: { ...easing } },
              ],
            },
          );
          mappedLabel = 'Slivie Scale + Fade To Animation';
        } else if (
          filterBase.includes('wipe') ||
          filterBase.includes('slide') ||
          filterBase.includes('strips') ||
          filterBase.includes('fly')
        ) {
          let shiftX = 0;
          let shiftY = 0;
          if (rawFilter.includes('left')) shiftX = 48;
          else if (rawFilter.includes('right')) shiftX = -48;
          else if (rawFilter.includes('down')) shiftY = -36;
          else shiftY = 36;

          if (shiftX !== 0) {
            channels.push({
              property: 'transform.x',
              keyframes: [
                {
                  id: createId('kf'),
                  offset: 0,
                  value:
                    transDir === 'in'
                      ? targetObj.transform.x + shiftX
                      : targetObj.transform.x,
                  easing: { ...easing },
                },
                {
                  id: createId('kf'),
                  offset: 1,
                  value:
                    transDir === 'in'
                      ? targetObj.transform.x
                      : targetObj.transform.x - shiftX,
                  easing: { ...easing },
                },
              ],
            });
          }
          if (shiftY !== 0) {
            channels.push({
              property: 'transform.y',
              keyframes: [
                {
                  id: createId('kf'),
                  offset: 0,
                  value:
                    transDir === 'in'
                      ? targetObj.transform.y + shiftY
                      : targetObj.transform.y,
                  easing: { ...easing },
                },
                {
                  id: createId('kf'),
                  offset: 1,
                  value:
                    transDir === 'in'
                      ? targetObj.transform.y
                      : targetObj.transform.y - shiftY,
                  easing: { ...easing },
                },
              ],
            });
          }
          mappedLabel = 'Slivie Directional Slide + Fade To Animation';
        } else {
          mappedLabel = 'Slivie Standard Fade To Animation';
        }
      }

      events.push({
        kind: 'animation',
        spid,
        startOffsetSec: startSec,
        durationSec: dur,
        holdSlideDurationSec: dur,
        interpolationMode: 'to',
        channels,
        approximatedFilter,
        mappedLabel,
      });
      return startSec + dur;
    }

    // Rotation (<p:animRot by="..." to="..." from="...">)
    if (leaf.localName === 'animRot') {
      const dur = Math.max(0.05, extractDurSec(leafCTn, 0.5));
      const byAttr = leaf.attrs['by'];
      const toAttr = leaf.attrs['to'];
      const fromAttr = leaf.attrs['from'];

      if (byAttr !== undefined && toAttr === undefined) {
        const deltaDeg = Number.parseFloat(byAttr) / 60000;
        if (Number.isFinite(deltaDeg) && Math.abs(deltaDeg) > 0.01) {
          events.push({
            kind: 'animation',
            spid,
            startOffsetSec: startSec,
            durationSec: dur,
            holdSlideDurationSec: dur,
            interpolationMode: 'by',
            channels: [
              {
                property: 'transform.rz',
                keyframes: [
                  { id: createId('kf'), offset: 0, value: 0, easing: { ...easing } },
                  {
                    id: createId('kf'),
                    offset: 1,
                    value: deltaDeg,
                    easing: { ...easing },
                  },
                ],
              },
            ],
          });
          return startSec + dur;
        }
      } else if (toAttr !== undefined) {
        const toDeg = Number.parseFloat(toAttr) / 60000;
        const fromDeg =
          fromAttr !== undefined
            ? Number.parseFloat(fromAttr) / 60000
            : targetObj.transform.rz;
        events.push({
          kind: 'animation',
          spid,
          startOffsetSec: startSec,
          durationSec: dur,
          holdSlideDurationSec: dur,
          interpolationMode: 'to',
          channels: [
            {
              property: 'transform.rz',
              keyframes: [
                {
                  id: createId('kf'),
                  offset: 0,
                  value: fromDeg,
                  fromCurrent: fromAttr === undefined,
                  easing: { ...easing },
                },
                { id: createId('kf'), offset: 1, value: toDeg, easing: { ...easing } },
              ],
            },
          ],
        });
        return startSec + dur;
      }
      return startSec;
    }

    // Scale (<p:animScale>)
    if (leaf.localName === 'animScale') {
      const dur = Math.max(0.05, extractDurSec(leafCTn, 0.5));
      const byNode = findChild(leaf, 'by');
      const toNode = findChild(leaf, 'to');
      const fromNode = findChild(leaf, 'from');

      const sx1 = toNode
        ? getIntAttr(toNode, 'x', 100000) / 100000
        : byNode
          ? (getIntAttr(byNode, 'x', 100000) / 100000) * targetObj.transform.scaleX
          : targetObj.transform.scaleX;
      const sy1 = toNode
        ? getIntAttr(toNode, 'y', 100000) / 100000
        : byNode
          ? (getIntAttr(byNode, 'y', 100000) / 100000) * targetObj.transform.scaleY
          : targetObj.transform.scaleY;
      const sx0 = fromNode
        ? getIntAttr(fromNode, 'x', 100000) / 100000
        : targetObj.transform.scaleX;
      const sy0 = fromNode
        ? getIntAttr(fromNode, 'y', 100000) / 100000
        : targetObj.transform.scaleY;

      events.push({
        kind: 'animation',
        spid,
        startOffsetSec: startSec,
        durationSec: dur,
        holdSlideDurationSec: dur,
        interpolationMode: 'to',
        channels: [
          {
            property: 'transform.scaleX',
            keyframes: [
              {
                id: createId('kf'),
                offset: 0,
                value: Math.max(0.02, sx0),
                fromCurrent: !fromNode,
                easing: { ...easing },
              },
              {
                id: createId('kf'),
                offset: 1,
                value: Math.max(0.02, sx1),
                easing: { ...easing },
              },
            ],
          },
          {
            property: 'transform.scaleY',
            keyframes: [
              {
                id: createId('kf'),
                offset: 0,
                value: Math.max(0.02, sy0),
                fromCurrent: !fromNode,
                easing: { ...easing },
              },
              {
                id: createId('kf'),
                offset: 1,
                value: Math.max(0.02, sy1),
                easing: { ...easing },
              },
            ],
          },
        ],
      });
      return startSec + dur;
    }

    // Generic property keyframe animation (<p:anim>)
    if (leaf.localName === 'anim') {
      const dur = Math.max(0.05, extractDurSec(leafCTn, 0.5));
      const attrName = findDescendant(cBhvr, 'attrName')?.text?.trim() ?? '';
      const tavLst = findChild(leaf, 'tavLst');
      const tavs = findChildren(tavLst, 'tav');

      const mapAttrToSlivie = (
        attr: string,
        rawVal: string,
      ): { prop: string; val: number } | null => {
        const cleaned = rawVal
          .replace(/#ppt_x/g, String(targetObj.transform.x / canvasW))
          .replace(/#ppt_y/g, String(targetObj.transform.y / canvasH))
          .replace(/#ppt_w/g, String(targetObj.transform.width / canvasW))
          .replace(/#ppt_h/g, String(targetObj.transform.height / canvasH));

        // Evaluate simple +/- arithmetic expressions like "0.5+0.1" or "0.5-0.25"
        let num = Number.parseFloat(cleaned);
        if (!Number.isFinite(num) || /[+-]/.test(cleaned.slice(1))) {
          const terms = cleaned.match(/[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g);
          if (terms && terms.length > 0) {
            num = terms.reduce((acc, t) => acc + Number.parseFloat(t), 0);
          }
        }
        if (!Number.isFinite(num)) return null;

        if (attr === 'ppt_x') return { prop: 'transform.x', val: num * canvasW };
        if (attr === 'ppt_y') return { prop: 'transform.y', val: num * canvasH };
        if (attr === 'ppt_w') {
          return { prop: 'transform.width', val: Math.max(4, num * canvasW) };
        }
        if (attr === 'ppt_h') {
          return { prop: 'transform.height', val: Math.max(4, num * canvasH) };
        }
        if (attr === 'style.opacity') {
          return {
            prop: 'material.opacity',
            val: Math.max(0, Math.min(1, num > 1 ? num / 100 : num)),
          };
        }
        if (attr === 'r' || attr === 'style.rotation') {
          return { prop: 'transform.rz', val: num };
        }
        return null;
      };

      if (tavs.length >= 2) {
        let mappedProp = '';
        const kfs = tavs
          .map((tav, i) => {
            const tm = Math.max(0, Math.min(1, getIntAttr(tav, 'tm', i === 0 ? 0 : 100000) / 100000));
            const valNode = findChild(tav, 'val');
            const vChild = valNode?.children[0];
            const rawV = getAttr(vChild, 'val') ?? '';
            const mapped = mapAttrToSlivie(attrName, rawV);
            if (!mapped) return null;
            mappedProp = mapped.prop;
            return {
              id: createId('kf'),
              offset: tm,
              value: mapped.val,
              easing: { ...easing },
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        if (mappedProp && kfs.length >= 2) {
          events.push({
            kind: 'animation',
            spid,
            startOffsetSec: startSec,
            durationSec: dur,
            holdSlideDurationSec: dur,
            interpolationMode: 'to',
            channels: [{ property: mappedProp, keyframes: kfs }],
          });
          return startSec + dur;
        }
      }
    }

    return startSec;
  };

  // Recursive time-container walker handling PowerPoint click groups / withEffect / afterEffect
  const walkTimeContainer = (
    containerNode: XmlNode,
    baseStartSec: number,
  ): number => {
    const cTn = findChild(containerNode, 'cTn');
    const delaySec = extractCondDelaySec(cTn);
    const ownStart = baseStartSec + delaySec;
    const childTnLst = findChild(cTn, 'childTnLst');
    if (!childTnLst) return ownStart;

    let cursorEnd = ownStart;
    let prevEffectStart = ownStart;
    let prevEffectEnd = ownStart;
    let seenFirstClickInSeq = false;

    for (const child of childTnLst.children) {
      if (
        child.localName === 'par' ||
        child.localName === 'seq' ||
        child.localName === 'excl'
      ) {
        const childCTn = findChild(child, 'cTn');
        const nodeType = getAttr(childCTn, 'nodeType') ?? '';
        const stCond = findChild(findChild(childCTn, 'stCondLst'), 'cond');
        const isIndefiniteClick =
          nodeType === 'clickEffect' ||
          (nodeType === '' &&
            stCond?.attrs['delay'] === 'indefinite' &&
            getAttr(cTn, 'nodeType') === 'mainSeq');

        let branchBase = ownStart;
        if (isIndefiniteClick) {
          if (seenFirstClickInSeq || cursorEnd > ownStart + 0.01) {
            const clickApTime = cursorEnd + 0.15;
            events.push({
              kind: 'clickStep',
              spid: '',
              startOffsetSec: clickApTime,
              durationSec: 0,
              holdSlideDurationSec: 0,
            });
            branchBase = clickApTime + 0.02;
          } else {
            branchBase = cursorEnd;
          }
          seenFirstClickInSeq = true;
        } else if (nodeType === 'afterEffect') {
          branchBase = prevEffectEnd;
        } else if (nodeType === 'withEffect') {
          branchBase = prevEffectStart;
        } else {
          branchBase = ownStart;
        }

        const childDelay = extractCondDelaySec(childCTn);
        const effectiveChildStart = branchBase + childDelay;
        // Walk child's children relative to effectiveChildStart (avoiding double-adding childDelay)
        const innerLst = findChild(childCTn, 'childTnLst');
        let branchEnd = effectiveChildStart;
        if (innerLst) {
          let subPrevStart = effectiveChildStart;
          let subPrevEnd = effectiveChildStart;
          for (const grand of innerLst.children) {
            if (
              grand.localName === 'par' ||
              grand.localName === 'seq' ||
              grand.localName === 'excl'
            ) {
              const gCTn = findChild(grand, 'cTn');
              const gNodeType = getAttr(gCTn, 'nodeType') ?? '';
              const gBase =
                gNodeType === 'afterEffect'
                  ? subPrevEnd
                  : gNodeType === 'withEffect'
                    ? subPrevStart
                    : effectiveChildStart;
              const gEnd = walkTimeContainer(grand, gBase);
              subPrevStart = gBase + extractCondDelaySec(gCTn);
              subPrevEnd = Math.max(subPrevEnd, gEnd);
              branchEnd = Math.max(branchEnd, gEnd);
            } else {
              const lEnd = parseBehaviorLeaf(grand, effectiveChildStart, childCTn);
              branchEnd = Math.max(branchEnd, lEnd);
            }
          }
        }

        prevEffectStart = effectiveChildStart;
        prevEffectEnd = branchEnd;
        cursorEnd = Math.max(cursorEnd, branchEnd);
      } else {
        const leafEnd = parseBehaviorLeaf(child, ownStart, cTn);
        cursorEnd = Math.max(cursorEnd, leafEnd);
      }
    }

    return cursorEnd;
  };

  // Find mainSeq if available, else walk tnLst root
  const allCTns = findDescendants(timingNode, 'cTn');
  const mainSeqCTn = allCTns.find((n) => getAttr(n, 'nodeType') === 'mainSeq');
  if (mainSeqCTn) {
    const fakeContainer: XmlNode = {
      tag: 'p:seq',
      prefix: 'p',
      localName: 'seq',
      attrs: {},
      children: [mainSeqCTn],
      text: '',
    };
    walkTimeContainer(fakeContainer, 0);
  } else {
    const tnLst = findChild(timingNode, 'tnLst');
    for (const child of tnLst?.children ?? []) {
      walkTimeContainer(child, 0);
    }
  }

  return { events, audioVolumesBySpid, crossSlideAudioSpids };
}

// ============================================================================
// Main OOXML (.pptx) Importer Entrypoint (SPEC.md §8.1)
// ============================================================================

export function importPptxFromFile(
  pptxFilePath: string,
  options: PptxImportOptions = {},
): PptxImportBundle {
  const absPptxPath = path.resolve(pptxFilePath);
  if (!fs.existsSync(absPptxPath)) {
    throw new Error(`PPTX file not found: ${absPptxPath}`);
  }

  const rawBytes = new Uint8Array(fs.readFileSync(absPptxPath));
  const pkg = new OoxmlZipPackage(rawBytes);

  const presDoc = pkg.readXml('ppt/presentation.xml');
  if (!presDoc) {
    throw new Error('Invalid .pptx archive: missing ppt/presentation.xml');
  }
  const presRoot = findChild(presDoc, 'presentation') ?? presDoc;
  const presRels = pkg.readRels('ppt/presentation.xml');

  // 1. Canvas Size & EMU Conversion Factors
  const sldSz = findChild(presRoot, 'sldSz');
  const slideCxEmu = Math.max(914400, getFloatAttr(sldSz, 'cx', 12192000));
  const slideCyEmu = Math.max(914400, getFloatAttr(sldSz, 'cy', 6858000));

  const canvasWidth = 1920;
  const rawCanvasHeight = (canvasWidth * slideCyEmu) / slideCxEmu;
  const canvasHeight = Math.max(
    240,
    Math.min(4320, Math.round(rawCanvasHeight / 2) * 2),
  );

  const emuScale = canvasWidth / slideCxEmu;
  const emuToPx = (emu: number): number => emu * emuScale;
  const ptToPx = (pt: number): number => pt * 12700 * emuScale;

  // Project Title
  let projectTitle = path.basename(absPptxPath, path.extname(absPptxPath));
  const coreDoc = pkg.readXml('docProps/core.xml');
  const dcTitle = findDescendant(coreDoc, 'title')?.text?.trim();
  if (dcTitle && dcTitle.length > 0 && dcTitle !== 'PowerPoint プレゼンテーション') {
    projectTitle = dcTitle;
  }

  // Media Extraction Directory
  const projectSlug = projectTitle
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 36);
  const extractDir = options.extractMediaDir
    ? path.resolve(options.extractMediaDir)
    : path.join(
        PPTX_MEDIA_CACHE_ROOT,
        `${projectSlug || 'pptx'}_${Date.now().toString(36)}`,
      );
  fs.mkdirSync(extractDir, { recursive: true });

  const defaultStaticSlideDur = Math.max(
    0.4,
    options.defaultStaticSlideDuration ?? 1.2,
  );
  const defaultMorphDur = Math.max(0.3, options.defaultMorphDuration ?? 1.5);

  // Accumulators for SlivieProject & PptxImportReport
  const assets: Record<string, AssetRecord> = {};
  const assetStatuses: Record<string, AssetAvailabilityInfo> = {};
  const assetIdByZipEntry = new Map<string, string>();
  const mediaCountsByExtension: Record<string, number> = {};

  const notices: PptxConversionNotice[] = [];
  const slideSummaries: PptxSlideTimelineSummary[] = [];
  const smartArtSummaries: PptxSmartArtSummary[] = [];

  const addNotice = (params: {
    slideNumber: number;
    timelineTime: number;
    severity: PptxNoticeSeverity;
    category: PptxNoticeCategory;
    elementName: string;
    sourceFeature: string;
    mappedTo: string;
    detail: string;
  }): void => {
    notices.push({
      id: createId('ntc'),
      ...params,
    });
  };

  // Media asset extraction & registration helper
  const ensureMediaAssetImported = (
    zipMediaPath: string,
    slideNumber: number,
    timelineTime: number,
  ): AssetRecord | null => {
    const resolvedEntry = pkg.resolvePath(zipMediaPath);
    if (!resolvedEntry) return null;

    const existingId = assetIdByZipEntry.get(resolvedEntry);
    if (existingId && assets[existingId]) {
      return assets[existingId];
    }

    const rawMediaBytes = pkg.readBytes(resolvedEntry);
    if (!rawMediaBytes) return null;

    const origBase = path.posix.basename(resolvedEntry);
    const origExt = path.posix.extname(origBase).toLowerCase();
    mediaCountsByExtension[origExt || '.bin'] =
      (mediaCountsByExtension[origExt || '.bin'] ?? 0) + 1;

    const cls = classifyMediaExtension(origExt);
    const id = createId('ast');
    let outFileName = `${id}_${origBase.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    let outAbsPath = path.join(extractDir, outFileName);
    let finalBuf: Buffer = Buffer.from(rawMediaBytes);

    if (cls.needsRasterConversion) {
      const tempRawPath = path.join(extractDir, `raw_${outFileName}`);
      fs.writeFileSync(tempRawPath, finalBuf);
      outFileName = `${outFileName}.png`;
      outAbsPath = path.join(extractDir, outFileName);

      const convertedOk = tryConvertWicImageToPng(tempRawPath, outAbsPath);
      try {
        fs.unlinkSync(tempRawPath);
      } catch {
        // Ignore temp cleanup warning
      }

      if (convertedOk) {
        finalBuf = fs.readFileSync(outAbsPath);
        addNotice({
          slideNumber,
          timelineTime,
          severity: 'approximated',
          category: 'media',
          elementName: origBase,
          sourceFeature: `Legacy Image Format (${origExt.toUpperCase()})`,
          mappedTo: 'Converted to Lossless PNG Raster',
          detail: `Decoded ${origBase} via Windows Imaging Component to PNG for WebGL2 GPU rendering.`,
        });
      } else {
        finalBuf = createFallbackPlaceholderPng();
        fs.writeFileSync(outAbsPath, finalBuf);
        addNotice({
          slideNumber,
          timelineTime,
          severity: 'unsupported',
          category: 'media',
          elementName: origBase,
          sourceFeature: `Vector Metafile / Legacy Image (${origExt.toUpperCase()})`,
          mappedTo: 'Placeholder PNG Raster',
          detail: `Native decoder unavailable for ${origBase}; substituted placeholder image.`,
        });
      }
    } else {
      fs.writeFileSync(outAbsPath, finalBuf);
    }

    let width: number | undefined;
    let height: number | undefined;
    let duration: number | undefined;

    if (cls.kind === 'image') {
      const dims = inspectImageDimensions(finalBuf, cls.mimeType);
      if (dims) {
        width = dims.width;
        height = dims.height;
      }
    } else if (cls.kind === 'audio') {
      duration =
        inspectAudioDuration(finalBuf, cls.mimeType) ??
        (cls.mimeType === 'audio/mpeg' ? estimateMp3Duration(finalBuf) : null) ??
        undefined;
    } else if (cls.kind === 'video') {
      duration = inspectVideoDuration(finalBuf, cls.mimeType) ?? undefined;
    }

    const record: AssetRecord = {
      id,
      name: path.basename(outAbsPath),
      kind: cls.kind,
      relativePath: path.basename(outAbsPath),
      absolutePath: outAbsPath,
      mimeType: cls.mimeType,
      byteSize: finalBuf.length,
      width,
      height,
      duration,
    };

    const mediaUrl =
      cls.kind === 'image' && finalBuf.length <= 96 * 1024
        ? `data:${cls.mimeType};base64,${finalBuf.toString('base64')}`
        : `slivie-media://local?path=${encodeURIComponent(outAbsPath)}`;

    assets[id] = record;
    assetStatuses[id] = {
      assetId: id,
      online: true,
      resolvedPath: outAbsPath,
      dataUrl: mediaUrl,
    };
    assetIdByZipEntry.set(resolvedEntry, id);
    return record;
  };

  // 2. Ordered Slide List from <p:sldIdLst>
  const sldIdLst = findChild(presRoot, 'sldIdLst');
  const orderedSlidePaths: string[] = [];
  for (const sldIdNode of findChildren(sldIdLst, 'sldId')) {
    const rId = getAttr(sldIdNode, 'id');
    if (!rId) continue;
    const rel = presRels.get(rId);
    if (rel && pkg.has(rel.resolvedPath)) {
      orderedSlidePaths.push(rel.resolvedPath);
    }
  }

  // Fallback if sldIdLst was empty
  if (orderedSlidePaths.length === 0) {
    const discovered = pkg
      .listPaths()
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number.parseInt(/slide(\d+)\.xml/i.exec(a)?.[1] ?? '0', 10);
        const nb = Number.parseInt(/slide(\d+)\.xml/i.exec(b)?.[1] ?? '0', 10);
        return na - nb;
      });
    orderedSlidePaths.push(...discovered);
  }

  // Caches for parsed themes & master color maps
  const themeByMasterPath = new Map<string, OoxmlThemeData>();
  const clrMapByMasterPath = new Map<string, Record<string, string>>();

  const getMasterContext = (
    layoutPath: string | undefined,
  ): {
    layoutDoc?: XmlNode;
    layoutRels?: Map<string, OoxmlRelationship>;
    masterDoc?: XmlNode;
    masterRels?: Map<string, OoxmlRelationship>;
    theme: OoxmlThemeData;
    masterClrMap: Record<string, string>;
  } => {
    let layoutDoc: XmlNode | undefined;
    let layoutRels: Map<string, OoxmlRelationship> | undefined;
    let masterPath: string | undefined;

    if (layoutPath && pkg.has(layoutPath)) {
      layoutDoc = pkg.readXml(layoutPath);
      layoutRels = pkg.readRels(layoutPath);
      for (const rel of layoutRels.values()) {
        if (rel.type.endsWith('/slideMaster')) {
          masterPath = rel.resolvedPath;
          break;
        }
      }
    }

    if (!masterPath) {
      for (const rel of presRels.values()) {
        if (rel.type.endsWith('/slideMaster')) {
          masterPath = rel.resolvedPath;
          break;
        }
      }
    }

    const masterDoc = masterPath ? pkg.readXml(masterPath) : undefined;
    const masterRels = masterPath ? pkg.readRels(masterPath) : undefined;

    let theme = masterPath ? themeByMasterPath.get(masterPath) : undefined;
    if (!theme) {
      let themePath: string | undefined;
      if (masterRels) {
        for (const rel of masterRels.values()) {
          if (rel.type.endsWith('/theme')) {
            themePath = rel.resolvedPath;
            break;
          }
        }
      }
      if (!themePath) {
        for (const rel of presRels.values()) {
          if (rel.type.endsWith('/theme')) {
            themePath = rel.resolvedPath;
            break;
          }
        }
      }
      theme = parseThemeXml(themePath ? pkg.readXml(themePath) : undefined);
      if (masterPath) themeByMasterPath.set(masterPath, theme);
    }

    let masterClrMap = masterPath ? clrMapByMasterPath.get(masterPath) : undefined;
    if (!masterClrMap) {
      const masterRoot = masterDoc ? (masterDoc.children[0] ?? masterDoc) : undefined;
      masterClrMap = parseClrMapNode(findChild(masterRoot, 'clrMap'));
      if (masterPath) clrMapByMasterPath.set(masterPath, masterClrMap);
    }

    return {
      layoutDoc,
      layoutRels,
      masterDoc,
      masterRels,
      theme: theme ?? createDefaultThemeData(),
      masterClrMap,
    };
  };

  // 3. Set up Timeline Tracks (Z-Ordered Visual Layers + Animations + Backgrounds + Audio)
  const VISUAL_LAYER_COUNT = 10;
  const animGroupTrack = createTrack({
    id: 'trk_pptx_anim_grp',
    name: 'PPTX Animations & Morph',
    colorLabel: '#a855f7',
    isGroup: true,
  });
  const animSubTracks: TimelineTrack[] = [
    createTrack({
      id: 'trk_pptx_anim_1',
      name: 'Morph Transitions',
      colorLabel: '#c084fc',
      parentTrackId: animGroupTrack.id,
    }),
    createTrack({
      id: 'trk_pptx_anim_2',
      name: 'Slide Timing Effects',
      colorLabel: '#38bdf8',
      parentTrackId: animGroupTrack.id,
    }),
  ];

  const layerPalette = [
    '#38bdf8',
    '#60a5fa',
    '#818cf8',
    '#a78bfa',
    '#f472b6',
    '#fb7185',
    '#fb923c',
    '#facc15',
    '#34d399',
    '#2dd4bf',
  ];
  // Track 0 in visualLayers = Topmost Foreground; Track 9 = Lower Midground
  const visualLayerTracks: TimelineTrack[] = Array.from(
    { length: VISUAL_LAYER_COUNT },
    (_, idx) =>
      createTrack({
        id: `trk_pptx_layer_${idx + 1}`,
        name:
          idx === 0
            ? 'Layer 1 (Foreground)'
            : idx === VISUAL_LAYER_COUNT - 1
              ? `Layer ${idx + 1} (Base)`
              : `Layer ${idx + 1}`,
        colorLabel: layerPalette[idx % layerPalette.length],
      }),
  );

  const slideBgTrack = createTrack({
    id: 'trk_pptx_bg',
    name: 'Slide Backgrounds',
    colorLabel: '#64748b',
  });

  const audioTracks: TimelineTrack[] = [
    createTrack({
      id: 'trk_pptx_audio_1',
      name: 'Audio Narration 1',
      colorLabel: '#10b981',
    }),
    createTrack({
      id: 'trk_pptx_audio_2',
      name: 'Audio Narration 2',
      colorLabel: '#14b8a6',
    }),
  ];
  const audioTrackNextFree = [0, 0];

  const objects: Record<string, SceneObject> = {};
  const clips: Record<string, TimelineClip> = {};
  const actionPoints: ActionPoint[] = [];
  const sectionMarkers: SectionMarker[] = [];

  let primaryCanvasBackground: FillSpec | null = null;
  let timelineCursor = 0;
  let activePrevSlideItems: ActiveMorphTrackable[] = [];

  let clickWaitSlideCount = 0;
  let autoAdvanceSlideCount = 0;
  let morphTransitionSlideCount = 0;
  let unifiedMorphObjectCount = 0;
  let morphAnimationClipCount = 0;
  let decomposedSmartArtCount = 0;
  let decomposedSmartArtElementCount = 0;
  let audioClipCount = 0;
  let timingAnimationClipCount = 0;

  const scheduleAudioClip = (
    assetId: string,
    startTime: number,
    duration: number,
    gain: number,
  ): AudioClip => {
    let laneIdx = 0;
    if (
      startTime < audioTrackNextFree[0] - 0.02 &&
      startTime >= audioTrackNextFree[1] - 0.02
    ) {
      laneIdx = 1;
    }
    audioTrackNextFree[laneIdx] = Math.max(
      audioTrackNextFree[laneIdx],
      startTime + duration,
    );

    const clip = createAudioClip({
      trackId: audioTracks[laneIdx].id,
      assetId,
      startTime,
      duration: Math.max(0.1, duration),
      gain,
    });
    clips[clip.id] = clip;
    audioClipCount++;
    return clip;
  };

  // ==========================================================================
  // 4. Process Slides Sequentially onto Continuous Slivie Timeline
  // ==========================================================================
  let importedSlideNumber = 0;

  for (let rawIdx = 0; rawIdx < orderedSlidePaths.length; rawIdx++) {
    const slideZipPath = orderedSlidePaths[rawIdx];
    const slideDoc = pkg.readXml(slideZipPath, true);
    if (!slideDoc) continue;

    const sldRoot = findChild(slideDoc, 'sld') ?? slideDoc.children[0] ?? slideDoc;
    if (sldRoot.attrs['show'] === '0' || sldRoot.attrs['show'] === 'false') {
      addNotice({
        slideNumber: rawIdx + 1,
        timelineTime: timelineCursor,
        severity: 'info',
        category: 'other',
        elementName: `Slide ${rawIdx + 1}`,
        sourceFeature: 'p:sld show="0" (Hidden Slide)',
        mappedTo: 'Skipped Hidden Slide',
        detail: `Slide ${rawIdx + 1} is marked hidden in PowerPoint and was omitted from the active timeline.`,
      });
      continue;
    }

    importedSlideNumber++;
    const slideNum = importedSlideNumber;
    const isFirstSlide = slideNum === 1;
    const slideRels = pkg.readRels(slideZipPath);

    let layoutPath: string | undefined;
    let diagramDrawingRelPath: string | undefined;
    for (const rel of slideRels.values()) {
      if (rel.type.endsWith('/slideLayout')) {
        layoutPath = rel.resolvedPath;
      } else if (rel.type.includes('diagramDrawing')) {
        diagramDrawingRelPath = rel.resolvedPath;
      }
    }

    const {
      layoutDoc,
      layoutRels,
      masterDoc,
      masterRels,
      theme,
      masterClrMap,
    } = getMasterContext(layoutPath);
    const clrMap = resolveSlideClrMap(masterClrMap, layoutDoc, slideDoc);
    const colorCtx: OoxmlColorContext = { theme, clrMap };

    // ------------------------------------------------------------------------
    // 4.1 Parse <p:transition> (Morph, Fade, Push, Wipe, advClick, advTm, dur)
    // ------------------------------------------------------------------------
    const transNode = findChild(sldRoot, 'transition');
    // Also inspect raw un-unwrapped slide XML in case p14:dur was in one AlternateContent and p159:morph in another
    const allTransitionNodes = findChildren(sldRoot, 'transition');
    const mergedTransAttrs: Record<string, string> = {};
    let transitionChildTag = '';
    for (const tn of allTransitionNodes) {
      Object.assign(mergedTransAttrs, tn.attrs);
      for (const ch of tn.children) {
        if (ch.localName === 'morph') {
          transitionChildTag = 'morph';
        } else if (!transitionChildTag && ch.localName !== 'sndAc') {
          transitionChildTag = ch.localName;
        }
      }
    }

    const isMorphTransition = !isFirstSlide && transitionChildTag === 'morph';
    if (isMorphTransition) {
      morphTransitionSlideCount++;
    }

    const advClickRaw = mergedTransAttrs['advClick'];
    const autoAdvance =
      advClickRaw === '0' ||
      (advClickRaw !== undefined && advClickRaw.toLowerCase() === 'false');
    if (autoAdvance) {
      autoAdvanceSlideCount++;
    } else {
      clickWaitSlideCount++;
    }

    const advTmMs =
      mergedTransAttrs['advTm'] !== undefined
        ? Number.parseFloat(mergedTransAttrs['advTm'])
        : NaN;
    const advanceAfterSeconds =
      Number.isFinite(advTmMs) && advTmMs >= 0 ? advTmMs / 1000 : null;

    // Resolve incoming transition duration
    let p14DurSec: number | null = null;
    for (const [k, v] of Object.entries(mergedTransAttrs)) {
      if (k === 'dur' || k.endsWith(':dur')) {
        const ms = Number.parseFloat(v);
        if (Number.isFinite(ms) && ms >= 0) {
          p14DurSec = ms / 1000;
        }
      }
    }

    const spd = mergedTransAttrs['spd'] ?? 'slow';
    let inTransDur = 0;
    if (!isFirstSlide && (transNode || allTransitionNodes.length > 0)) {
      if (p14DurSec !== null) {
        inTransDur = p14DurSec;
      } else if (isMorphTransition) {
        inTransDur =
          spd === 'fast'
            ? 0.75
            : spd === 'med'
              ? 1.15
              : defaultMorphDur;
      } else if (transitionChildTag) {
        inTransDur = spd === 'fast' ? 0.45 : spd === 'med' ? 0.7 : 1.0;
      } else {
        inTransDur = 0;
      }
    }

    let transitionCategory: PptxSlideTimelineSummary['transitionType'] = 'none';
    if (!isFirstSlide && transitionChildTag) {
      if (transitionChildTag === 'morph') transitionCategory = 'morph';
      else if (transitionChildTag === 'fade') transitionCategory = 'fade';
      else if (transitionChildTag === 'push') transitionCategory = 'push';
      else if (transitionChildTag === 'wipe') transitionCategory = 'wipe';
      else {
        transitionCategory = 'other';
        addNotice({
          slideNumber: slideNum,
          timelineTime: timelineCursor,
          severity: 'approximated',
          category: 'transition',
          elementName: `Slide ${slideNum} Transition`,
          sourceFeature: `p:transition (${transitionChildTag})`,
          mappedTo: 'Slivie Crossfade Opacity Transition',
          detail: `Mapped PowerPoint "${transitionChildTag}" slide transition to smooth opacity crossfade.`,
        });
      }
    }

    const transStartTime = timelineCursor;
    const bodyStartTime = transStartTime + inTransDur;

    sectionMarkers.push({
      id: createId('sec'),
      time: Math.round(transStartTime * 1000) / 1000,
      name: `Slide ${slideNum}`,
      color: isMorphTransition ? '#c084fc' : '#38bdf8',
    });

    // ------------------------------------------------------------------------
    // 4.2 Resolve Slide Background (<p:bg> -> Slide / Layout / Master)
    // ------------------------------------------------------------------------
    const bgResolved = resolveSlideBackgroundFill({
      slideDoc,
      layoutDoc,
      masterDoc,
      ctx: colorCtx,
    });

    if (!primaryCanvasBackground && !bgResolved.blipRId) {
      primaryCanvasBackground = bgResolved.fill;
    }

    // ------------------------------------------------------------------------
    // 4.3 Parse All Shapes, Pictures, Connectors, Groups, SmartArt, Charts, Math
    // ------------------------------------------------------------------------
    const cSld = findChild(sldRoot, 'cSld');
    const spTree = findChild(cSld, 'spTree');

    const slideParsedItems: SlideParsedItem[] = [];
    const slideObjectsBySpid = new Map<string, SceneObject>();
    const slideAudioBySpid = new Map<
      string,
      { assetId: string; durationSec: number }
    >();
    let zCounter = 0;

    interface GroupTransform {
      offsetXEmu: number;
      offsetYEmu: number;
      scaleX: number;
      scaleY: number;
      rotDeg: number;
      groupPath: string;
      groupFill: FillSpec | null;
    }

    const parseSpTreeNode = (
      treeNode: XmlNode | undefined,
      grp: GroupTransform,
    ): void => {
      if (!treeNode) return;

      for (const el of treeNode.children) {
        // 1. Hand-drawn Ink (<p:contentPart> -> ppt/ink/*.xml) — Non-Goal per SPEC §1.4
        if (el.localName === 'contentPart') {
          const rId = getAttr(el, 'id');
          const rel = rId ? slideRels.get(rId) : undefined;
          const nvPr = findChild(el, 'nvContentPartPr');
          const cNvPr = findChild(nvPr, 'cNvPr');
          const inkName = getAttr(cNvPr, 'name') ?? 'Hand-drawn Ink';
          addNotice({
            slideNumber: slideNum,
            timelineTime: bodyStartTime,
            severity: 'unsupported',
            category: 'ink',
            elementName: inkName,
            sourceFeature: `p:contentPart (${rel?.target ?? 'ink'})`,
            mappedTo: 'Skipped (SPEC §1.4 Ink Non-Goal)',
            detail: `Hand-drawn ink element "${inkName}" is excluded per SPEC.md §1.4 Non-Goals.`,
          });
          continue;
        }

        // 2. Group Shape (<p:grpSp>)
        if (el.localName === 'grpSp') {
          const nvGrp = findChild(el, 'nvGrpSpPr');
          const cNvPr = findChild(nvGrp, 'cNvPr');
          if (cNvPr?.attrs['hidden'] === '1') continue;
          const grpName = getAttr(cNvPr, 'name') ?? 'Group';

          const grpSpPr = findChild(el, 'grpSpPr');
          const xfrm = findChild(grpSpPr, 'xfrm');
          const off = findChild(xfrm, 'off');
          const ext = findChild(xfrm, 'ext');
          const chOff = findChild(xfrm, 'chOff');
          const chExt = findChild(xfrm, 'chExt');

          let nextScaleX = grp.scaleX;
          let nextScaleY = grp.scaleY;
          let nextOffX = grp.offsetXEmu;
          let nextOffY = grp.offsetYEmu;
          const addRot = getIntAttr(xfrm, 'rot', 0) / 60000;

          if (off && ext && chOff && chExt) {
            const gCx = getFloatAttr(ext, 'cx', 0);
            const gCy = getFloatAttr(ext, 'cy', 0);
            const cCx = getFloatAttr(chExt, 'cx', 0);
            const cCy = getFloatAttr(chExt, 'cy', 0);
            if (gCx > 0 && cCx > 0 && gCy > 0 && cCy > 0) {
              const sx = gCx / cCx;
              const sy = gCy / cCy;
              nextOffX =
                grp.offsetXEmu +
                (getFloatAttr(off, 'x', 0) - getFloatAttr(chOff, 'x', 0) * sx) *
                  grp.scaleX;
              nextOffY =
                grp.offsetYEmu +
                (getFloatAttr(off, 'y', 0) - getFloatAttr(chOff, 'y', 0) * sy) *
                  grp.scaleY;
              nextScaleX = grp.scaleX * sx;
              nextScaleY = grp.scaleY * sy;
            }
          }

          const grpFill = grpSpPr
            ? resolveFillFromSpPrAndStyle(
                grpSpPr,
                undefined,
                colorCtx,
                grp.groupFill,
              )
            : grp.groupFill;

          parseSpTreeNode(el, {
            offsetXEmu: nextOffX,
            offsetYEmu: nextOffY,
            scaleX: nextScaleX,
            scaleY: nextScaleY,
            rotDeg: grp.rotDeg + addRot,
            groupPath: grp.groupPath ? `${grp.groupPath}/${grpName}` : grpName,
            groupFill: grpFill && grpFill.type !== 'none' ? grpFill : grp.groupFill,
          });
          continue;
        }

        // 3. Picture / Embedded Audio / Embedded Video (<p:pic>)
        if (el.localName === 'pic') {
          const nvPicPr = findChild(el, 'nvPicPr');
          const cNvPr = findChild(nvPicPr, 'cNvPr');
          const spid = getAttr(cNvPr, 'id') ?? createId('spid');
          const rawName = getAttr(cNvPr, 'name') ?? 'Picture';
          const isHidden = cNvPr?.attrs['hidden'] === '1';
          const nvPr = findChild(nvPicPr, 'nvPr');

          // Check for embedded audio (<a:audioFile> or <p14:media> pointing to audio)
          const audioFileNode = findChild(nvPr, 'audioFile');
          const videoFileNode = findChild(nvPr, 'videoFile');
          const p14MediaNode = findDescendant(nvPr, 'media');
          const audioRId =
            getAttr(audioFileNode, 'link') ??
            getAttr(audioFileNode, 'embed') ??
            (!videoFileNode ? getAttr(p14MediaNode, 'embed') : undefined);

          if (audioRId && slideRels.has(audioRId)) {
            const rel = slideRels.get(audioRId)!;
            const ext = path.posix.extname(rel.resolvedPath).toLowerCase();
            if (
              rel.type.includes('/audio') ||
              ext === '.wav' ||
              ext === '.mp3' ||
              ext === '.m4a' ||
              ext === '.ogg' ||
              Boolean(audioFileNode)
            ) {
              const audioAsset = ensureMediaAssetImported(
                rel.resolvedPath,
                slideNum,
                bodyStartTime,
              );
              if (audioAsset && audioAsset.kind === 'audio') {
                slideAudioBySpid.set(spid, {
                  assetId: audioAsset.id,
                  durationSec: audioAsset.duration ?? 2.0,
                });
              }
              // Suppress speaker icon picture from rendering on visual canvas
              continue;
            }
          }

          if (isHidden) continue;

          const spPr = findChild(el, 'spPr');
          const xfrm = findChild(spPr, 'xfrm');
          const off = findChild(xfrm, 'off');
          const ext = findChild(xfrm, 'ext');
          if (!off || !ext) continue;

          const xEmu = grp.offsetXEmu + getFloatAttr(off, 'x', 0) * grp.scaleX;
          const yEmu = grp.offsetYEmu + getFloatAttr(off, 'y', 0) * grp.scaleY;
          const cxEmu = getFloatAttr(ext, 'cx', 0) * grp.scaleX;
          const cyEmu = getFloatAttr(ext, 'cy', 0) * grp.scaleY;
          if (cxEmu <= 0 || cyEmu <= 0) continue;

          const wPx = Math.max(2, emuToPx(cxEmu));
          const hPx = Math.max(2, emuToPx(cyEmu));
          const centerX = emuToPx(xEmu) + wPx * 0.5;
          const centerY = emuToPx(yEmu) + hPx * 0.5;
          const rotDeg = grp.rotDeg + getIntAttr(xfrm, 'rot', 0) / 60000;

          // Check for embedded video (<a:videoFile>)
          const videoRId =
            getAttr(videoFileNode, 'link') ??
            getAttr(videoFileNode, 'embed') ??
            (videoFileNode ? getAttr(p14MediaNode, 'embed') : undefined);
          if (videoRId && slideRels.has(videoRId)) {
            const vRel = slideRels.get(videoRId)!;
            const videoAsset = ensureMediaAssetImported(
              vRel.resolvedPath,
              slideNum,
              bodyStartTime,
            );
            if (videoAsset && videoAsset.kind === 'video') {
              const vidObj = createVideoObject({
                name: rawName,
                assetId: videoAsset.id,
                x: centerX,
                y: centerY,
                width: wPx,
                height: hPx,
                duration: videoAsset.duration,
              });
              vidObj.transform.rz = rotDeg;
              slideObjectsBySpid.set(spid, vidObj);
              slideParsedItems.push({
                spid,
                rawName,
                bangKey: extractBangBangKey(rawName),
                creationId: extractCreationId(cNvPr),
                groupPath: grp.groupPath,
                zOrderIndex: zCounter++,
                primaryObject: vidObj,
                companionObjects: [],
              });
              continue;
            }
          }

          // Standard Picture (<p:blipFill>) — prefer crisp <asvg:svgBlip> when present!
          const blipFill = findChild(el, 'blipFill');
          const blip = findChild(blipFill, 'blip');
          const svgBlip = findDescendant(blip, 'svgBlip');
          const imgLayer = findDescendant(blip, 'imgLayer');

          let chosenRId = getAttr(svgBlip, 'embed');
          if (!chosenRId || !slideRels.has(chosenRId)) {
            chosenRId = getAttr(blip, 'embed') ?? getAttr(blip, 'link');
          }

          // Note if an artistic HDPhoto (.wdp) layer accompanied a baked PNG blip
          const wdpLayerRId = getAttr(imgLayer, 'embed');
          if (wdpLayerRId && slideRels.has(wdpLayerRId) && chosenRId !== wdpLayerRId) {
            const wdpRel = slideRels.get(wdpLayerRId)!;
            if (wdpRel.resolvedPath.toLowerCase().endsWith('.wdp')) {
              mediaCountsByExtension['.wdp'] =
                (mediaCountsByExtension['.wdp'] ?? 0) + 1;
              addNotice({
                slideNumber: slideNum,
                timelineTime: bodyStartTime,
                severity: 'info',
                category: 'media',
                elementName: rawName,
                sourceFeature: `a14:imgLayer (${path.posix.basename(wdpRel.resolvedPath)})`,
                mappedTo: 'Embedded Pre-Rendered PNG Blip',
                detail: `Imported PowerPoint artistic effect layer (${path.posix.basename(wdpRel.resolvedPath)}) using its baked PNG raster.`,
              });
            }
          }

          if (!chosenRId || !slideRels.has(chosenRId)) continue;
          const imgRel = slideRels.get(chosenRId)!;
          const imgAsset = ensureMediaAssetImported(
            imgRel.resolvedPath,
            slideNum,
            bodyStartTime,
          );
          if (!imgAsset || imgAsset.kind !== 'image') continue;

          const geom = resolveOoxmlGeometry({
            spPrNode: spPr,
            widthPx: wPx,
            heightPx: hPx,
            widthEmu: cxEmu,
            heightEmu: cyEmu,
          });

          const imgObj = createImageObject({
            name: rawName,
            assetId: imgAsset.id,
            x: centerX,
            y: centerY,
            width: wPx,
            height: hPx,
            cornerRadius: geom.cornerRadius,
          });
          imgObj.transform.rz = rotDeg;

          // Crop (<a:srcRect l="..." t="..." r="..." b="..."/>)
          const srcRect = findChild(blipFill, 'srcRect');
          if (srcRect) {
            const clampCrop = (v: number): number =>
              Math.max(0, Math.min(0.49, v / 100000));
            imgObj.crop = {
              left: clampCrop(getIntAttr(srcRect, 'l', 0)),
              top: clampCrop(getIntAttr(srcRect, 't', 0)),
              right: clampCrop(getIntAttr(srcRect, 'r', 0)),
              bottom: clampCrop(getIntAttr(srcRect, 'b', 0)),
            };
          }

          // Alpha modifier (<a:alphaModFix amt="..."/>)
          const alphaModFix = findChild(blip, 'alphaModFix');
          if (alphaModFix) {
            imgObj.material.opacity = Math.max(
              0,
              Math.min(1, getIntAttr(alphaModFix, 'amt', 100000) / 100000),
            );
          }

          const stroke = resolveStrokeFromSpPrAndStyle(
            spPr,
            findChild(el, 'style'),
            colorCtx,
            emuToPx,
          );
          imgObj.material.stroke = stroke;

          slideObjectsBySpid.set(spid, imgObj);
          slideParsedItems.push({
            spid,
            rawName,
            bangKey: extractBangBangKey(rawName),
            creationId: extractCreationId(cNvPr),
            groupPath: grp.groupPath,
            zOrderIndex: zCounter++,
            primaryObject: imgObj,
            companionObjects: [],
          });
          continue;
        }

        // 4. Graphic Frame (<p:graphicFrame>: SmartArt Diagram, Chart, Table, OLE)
        if (el.localName === 'graphicFrame') {
          const nvGf = findChild(el, 'nvGraphicFramePr');
          const cNvPr = findChild(nvGf, 'cNvPr');
          if (cNvPr?.attrs['hidden'] === '1') continue;
          const spid = getAttr(cNvPr, 'id') ?? createId('spid');
          const rawName = getAttr(cNvPr, 'name') ?? 'Graphic';

          const xfrm = findChild(el, 'xfrm');
          const off = findChild(xfrm, 'off');
          const ext = findChild(xfrm, 'ext');
          const xEmu = grp.offsetXEmu + getFloatAttr(off, 'x', 0) * grp.scaleX;
          const yEmu = grp.offsetYEmu + getFloatAttr(off, 'y', 0) * grp.scaleY;
          const cxEmu = getFloatAttr(ext, 'cx', 4000000) * grp.scaleX;
          const cyEmu = getFloatAttr(ext, 'cy', 3000000) * grp.scaleY;
          const wPx = Math.max(40, emuToPx(cxEmu));
          const hPx = Math.max(40, emuToPx(cyEmu));
          const centerX = emuToPx(xEmu) + wPx * 0.5;
          const centerY = emuToPx(yEmu) + hPx * 0.5;

          const graphicData = findChild(findChild(el, 'graphic'), 'graphicData');
          const uri = getAttr(graphicData, 'uri') ?? '';

          // 4A. SmartArt Diagram (http://schemas.openxmlformats.org/drawingml/2006/diagram)
          if (uri.includes('/diagram')) {
            const relIds = findDescendant(graphicData, 'relIds');
            const dmRId = getAttr(relIds, 'dm');
            const loRId = getAttr(relIds, 'lo');
            const csRId = getAttr(relIds, 'cs');

            const dataPath = dmRId ? slideRels.get(dmRId)?.resolvedPath : undefined;
            const layoutDiagramPath = loRId
              ? slideRels.get(loRId)?.resolvedPath
              : undefined;
            const colorsPath = csRId ? slideRels.get(csRId)?.resolvedPath : undefined;

            // Find diagram drawing*.xml via <dsp:drawing r:id="..."/>, slideRels, or matching dataN.xml -> drawingN.xml
            let drawingPath: string | undefined;
            const dspExt = findDescendant(el, 'drawing');
            const dspRId = getAttr(dspExt, 'id');
            if (dspRId && slideRels.has(dspRId)) {
              drawingPath = slideRels.get(dspRId)!.resolvedPath;
            } else if (dataPath) {
              const numMatch = /data(\d+)\.xml$/i.exec(dataPath);
              if (numMatch) {
                const candidate = `ppt/diagrams/drawing${numMatch[1]}.xml`;
                if (pkg.has(candidate)) drawingPath = candidate;
              }
            }
            if (!drawingPath && diagramDrawingRelPath && pkg.has(diagramDrawingRelPath)) {
              drawingPath = diagramDrawingRelPath;
            }

            const decomposed = decomposeSmartArtDiagram({
              diagramName: rawName,
              slideNumber: slideNum,
              timelineTime: bodyStartTime,
              frameXEmu: xEmu,
              frameYEmu: yEmu,
              frameCxEmu: cxEmu,
              frameCyEmu: cyEmu,
              drawingDoc: drawingPath ? pkg.readXml(drawingPath) : undefined,
              dataDoc: dataPath ? pkg.readXml(dataPath) : undefined,
              layoutDoc: layoutDiagramPath
                ? pkg.readXml(layoutDiagramPath)
                : undefined,
              colorsDoc: colorsPath ? pkg.readXml(colorsPath) : undefined,
              ctx: colorCtx,
              emuToPx,
              ptToPx,
            });

            decomposedSmartArtCount++;
            const childCount = Math.max(0, decomposed.objects.length - 1);
            decomposedSmartArtElementCount += childCount;
            smartArtSummaries.push(decomposed.summary);

            addNotice({
              slideNumber: slideNum,
              timelineTime: bodyStartTime,
              severity: 'info',
              category: 'smartart',
              elementName: rawName,
              sourceFeature: `SmartArt (${decomposed.summary.sourceMode === 'drawingXml' ? 'dsp:drawing' : 'dgm:dataModel'})`,
              mappedTo: `Decomposed into ${decomposed.summary.generatedShapeCount} shapes, ${decomposed.summary.generatedTextCount} texts, ${decomposed.summary.generatedConnectorCount} connectors`,
              detail: `SmartArt "${rawName}" decomposed into ${childCount} individual editable Slivie objects.`,
            });

            const [primaryContainer, ...companions] = decomposed.objects;
            slideObjectsBySpid.set(spid, primaryContainer);
            slideParsedItems.push({
              spid,
              rawName,
              bangKey: extractBangBangKey(rawName),
              creationId: extractCreationId(cNvPr),
              groupPath: grp.groupPath,
              zOrderIndex: zCounter++,
              primaryObject: primaryContainer,
              companionObjects: companions,
            });
            continue;
          }

          // 4B. Chart (http://schemas.openxmlformats.org/drawingml/2006/chart)
          if (uri.includes('/chart')) {
            const chartRef = findDescendant(graphicData, 'chart');
            const cRId = getAttr(chartRef, 'id');
            const chartPath = cRId ? slideRels.get(cRId)?.resolvedPath : undefined;
            const chartDoc = chartPath ? pkg.readXml(chartPath) : undefined;

            if (chartDoc) {
              const { chart, approximatedFrom } = parseOoxmlChartToSlivieChart({
                chartDoc,
                name: rawName,
                x: centerX,
                y: centerY,
                width: wPx,
                height: hPx,
                ctx: colorCtx,
              });
              if (approximatedFrom) {
                addNotice({
                  slideNumber: slideNum,
                  timelineTime: bodyStartTime,
                  severity: 'approximated',
                  category: 'chart',
                  elementName: rawName,
                  sourceFeature: approximatedFrom,
                  mappedTo: `Slivie Vector Chart (${chart.chartType})`,
                  detail: `Mapped PowerPoint ${approximatedFrom} to Slivie native editable ${chart.chartType} chart.`,
                });
              }
              slideObjectsBySpid.set(spid, chart);
              slideParsedItems.push({
                spid,
                rawName,
                bangKey: extractBangBangKey(rawName),
                creationId: extractCreationId(cNvPr),
                groupPath: grp.groupPath,
                zOrderIndex: zCounter++,
                primaryObject: chart,
                companionObjects: [],
              });
            }
            continue;
          }

          // 4C. Table (http://schemas.openxmlformats.org/drawingml/2006/table)
          if (uri.includes('/table')) {
            const tblNode = findDescendant(graphicData, 'tbl');
            if (tblNode) {
              const tableObjs = decomposeOoxmlTable({
                tblNode,
                tableName: rawName,
                frameXEmu: xEmu,
                frameYEmu: yEmu,
                frameCxEmu: cxEmu,
                frameCyEmu: cyEmu,
                ctx: colorCtx,
                emuToPx,
                ptToPx,
              });
              const [tblContainer, ...cells] = tableObjs;
              addNotice({
                slideNumber: slideNum,
                timelineTime: bodyStartTime,
                severity: 'approximated',
                category: 'table',
                elementName: rawName,
                sourceFeature: 'a:tbl (OOXML Table)',
                mappedTo: `Container + ${cells.length} Editable Cell Layers`,
                detail: `Decomposed table "${rawName}" into ${cells.length} positioned cell objects.`,
              });
              slideObjectsBySpid.set(spid, tblContainer);
              slideParsedItems.push({
                spid,
                rawName,
                bangKey: extractBangBangKey(rawName),
                creationId: extractCreationId(cNvPr),
                groupPath: grp.groupPath,
                zOrderIndex: zCounter++,
                primaryObject: tblContainer,
                companionObjects: cells,
              });
            }
            continue;
          }

          // Other GraphicFrame (e.g. OLE embedded object)
          addNotice({
            slideNumber: slideNum,
            timelineTime: bodyStartTime,
            severity: 'unsupported',
            category: 'other',
            elementName: rawName,
            sourceFeature: `p:graphicFrame (${uri.split('/').pop() || 'unknown'})`,
            mappedTo: 'Skipped Embedded External Object',
            detail: `Unsupported embedded graphicFrame "${rawName}" (${uri}) was skipped.`,
          });
          continue;
        }

        // 5. Standard Shape (<p:sp>) & Connector Shape (<p:cxnSp>)
        if (el.localName === 'sp' || el.localName === 'cxnSp') {
          const isConnector = el.localName === 'cxnSp';
          const nvContainer = findChild(
            el,
            isConnector ? 'nvCxnSpPr' : 'nvSpPr',
          );
          const cNvPr = findChild(nvContainer, 'cNvPr');
          if (cNvPr?.attrs['hidden'] === '1') continue;

          const spid = getAttr(cNvPr, 'id') ?? createId('spid');
          const rawName =
            getAttr(cNvPr, 'name') ?? (isConnector ? 'Connector' : 'Shape');
          const nvPr = findChild(nvContainer, 'nvPr');
          const phNode = findChild(nvPr, 'ph');

          // Skip slide number / date-time / footer empty auto-fields if blank
          const phType = phNode?.attrs['type'];
          const spPr = findChild(el, 'spPr');
          const styleNode = findChild(el, 'style');
          const txBody = findChild(el, 'txBody');

          const phDefaults = resolvePlaceholderDefaults(
            phNode,
            layoutDoc,
            masterDoc,
          );

          const xfrm = findChild(spPr, 'xfrm');
          const off = findChild(xfrm, 'off');
          const ext = findChild(xfrm, 'ext');

          const rawOffX =
            off !== undefined ? getFloatAttr(off, 'x', 0) : phDefaults.xEmu;
          const rawOffY =
            off !== undefined ? getFloatAttr(off, 'y', 0) : phDefaults.yEmu;
          const rawExtCx =
            ext !== undefined ? getFloatAttr(ext, 'cx', 0) : phDefaults.cxEmu;
          const rawExtCy =
            ext !== undefined ? getFloatAttr(ext, 'cy', 0) : phDefaults.cyEmu;

          if (
            rawOffX === undefined ||
            rawOffY === undefined ||
            rawExtCx === undefined ||
            rawExtCy === undefined
          ) {
            continue;
          }

          const xEmu = grp.offsetXEmu + rawOffX * grp.scaleX;
          const yEmu = grp.offsetYEmu + rawOffY * grp.scaleY;
          const cxEmu = rawExtCx * grp.scaleX;
          const cyEmu = rawExtCy * grp.scaleY;

          const leftPx = emuToPx(xEmu);
          const topPx = emuToPx(yEmu);
          const rawWPx = emuToPx(cxEmu);
          const rawHPx = emuToPx(cyEmu);
          const rotDeg = grp.rotDeg + getIntAttr(xfrm, 'rot', 0) / 60000;
          const flipH = getBoolAttr(xfrm, 'flipH', false);
          const flipV = getBoolAttr(xfrm, 'flipV', false);

          // Check for blipFill inside <p:spPr> (shape filled with image!)
          const shapeBlipFill = findChild(spPr, 'blipFill');
          if (shapeBlipFill) {
            const blip = findChild(shapeBlipFill, 'blip');
            const svgBlip = findDescendant(blip, 'svgBlip');
            let bRId = getAttr(svgBlip, 'embed');
            if (!bRId || !slideRels.has(bRId)) {
              bRId = getAttr(blip, 'embed') ?? getAttr(blip, 'link');
            }
            const relMap =
              (bRId && slideRels.has(bRId) && slideRels) ||
              (bRId && layoutRels?.has(bRId) && layoutRels) ||
              (bRId && masterRels?.has(bRId) && masterRels) ||
              null;
            if (bRId && relMap) {
              const imgRel = relMap.get(bRId)!;
              const imgAsset = ensureMediaAssetImported(
                imgRel.resolvedPath,
                slideNum,
                bodyStartTime,
              );
              if (imgAsset && imgAsset.kind === 'image') {
                const wPx = Math.max(2, rawWPx);
                const hPx = Math.max(2, rawHPx);
                const imgObj = createImageObject({
                  name: rawName,
                  assetId: imgAsset.id,
                  x: leftPx + wPx * 0.5,
                  y: topPx + hPx * 0.5,
                  width: wPx,
                  height: hPx,
                });
                imgObj.transform.rz = rotDeg;
                slideObjectsBySpid.set(spid, imgObj);
                slideParsedItems.push({
                  spid,
                  rawName,
                  bangKey: extractBangBangKey(rawName),
                  creationId: extractCreationId(cNvPr),
                  groupPath: grp.groupPath,
                  zOrderIndex: zCounter++,
                  primaryObject: imgObj,
                  companionObjects: [],
                });
                continue;
              }
            }
          }

          const fill = resolveFillFromSpPrAndStyle(
            spPr,
            styleNode,
            colorCtx,
            grp.groupFill,
          );
          const stroke = resolveStrokeFromSpPrAndStyle(
            spPr,
            styleNode,
            colorCtx,
            emuToPx,
          );

          const geom = resolveOoxmlGeometry({
            spPrNode: spPr,
            widthPx: Math.max(2, rawWPx),
            heightPx: Math.max(2, rawHPx),
            widthEmu: Math.max(1, cxEmu),
            heightEmu: Math.max(1, cyEmu),
            isConnectorTag: isConnector,
          });

          if (geom.approximatedFrom) {
            addNotice({
              slideNumber: slideNum,
              timelineTime: bodyStartTime,
              severity: 'approximated',
              category: 'geometry',
              elementName: rawName,
              sourceFeature: `a:prstGeom (${geom.approximatedFrom})`,
              mappedTo: 'Slivie Rounded Rectangle Primitive',
              detail: `Approximated preset geometry "${geom.approximatedFrom}" as roundedRect.`,
            });
          }

          // 5A. Line / Straight Connector -> GPU Capsule Line SDF (`primitive: 'line'`)
          if (geom.isLineLike) {
            if (!stroke.enabled && fill.type === 'none') continue;
            const halfW = rawWPx * 0.5;
            const halfH = rawHPx * 0.5;
            const cx = leftPx + halfW;
            const cy = topPx + halfH;

            // Endpoints in local unrotated space accounting for flipH / flipV
            const lx1 = flipH ? halfW : -halfW;
            const ly1 = flipV ? halfH : -halfH;
            const lx2 = -lx1;
            const ly2 = -ly1;

            const rad = (rotDeg * Math.PI) / 180;
            const cosR = Math.cos(rad);
            const sinR = Math.sin(rad);
            const x1 = cx + lx1 * cosR - ly1 * sinR;
            const y1 = cy + lx1 * sinR + ly1 * cosR;
            const x2 = cx + lx2 * cosR - ly2 * sinR;
            const y2 = cy + lx2 * sinR + ly2 * cosR;

            const segLen = Math.max(2, Math.hypot(x2 - x1, y2 - y1));
            const angleDeg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
            const thickness = Math.max(2, stroke.enabled ? stroke.width : 3);
            const lineColor = stroke.enabled
              ? stroke.color
              : fill.type === 'solid'
                ? fill.color
                : '#ffffff';

            const lineObj = createShapeObject({
              name: rawName,
              primitive: 'line',
              x: cx,
              y: cy,
              width: Math.max(4, segLen + thickness),
              height: thickness,
              color: lineColor,
              glassEnabled: false,
            });
            lineObj.transform.rz = angleDeg;
            lineObj.material.stroke.enabled = false;

            slideObjectsBySpid.set(spid, lineObj);
            slideParsedItems.push({
              spid,
              rawName,
              bangKey: extractBangBangKey(rawName),
              creationId: extractCreationId(cNvPr),
              groupPath: grp.groupPath,
              zOrderIndex: zCounter++,
              primaryObject: lineObj,
              companionObjects: [],
            });
            continue;
          }

          const wPx = Math.max(4, rawWPx);
          const hPx = Math.max(4, rawHPx);
          const centerX = leftPx + wPx * 0.5;
          const centerY = topPx + hPx * 0.5;

          // 5B. Check for OMML Math Equation (<a14:m><m:oMath>) -> Native Slivie LaTeX MathObject!
          const defaultTxKey = colorCtx.clrMap['tx1'] ?? 'dk1';
          const defaultTextColor =
            colorCtx.theme.colors[defaultTxKey] ?? '#000000';
          const mathCandidate = extractShapeMathObject({
            txBodyNode: txBody,
            name: rawName,
            x: centerX,
            y: centerY,
            width: wPx,
            height: hPx,
            rz: rotDeg,
            defaultColor: defaultTextColor,
            defaultFontSizePx: Math.round(
              ptToPx(phDefaults.defaultFontSizePt ?? 24),
            ),
            ctx: colorCtx,
            ptToPx,
          });

          if (mathCandidate) {
            mathCandidate.material.fill = fill;
            mathCandidate.material.stroke = stroke;
            mathCandidate.cornerRadius = geom.cornerRadius;
            slideObjectsBySpid.set(spid, mathCandidate);
            slideParsedItems.push({
              spid,
              rawName,
              bangKey: extractBangBangKey(rawName),
              creationId: extractCreationId(cNvPr),
              groupPath: grp.groupPath,
              zOrderIndex: zCounter++,
              primaryObject: mathCandidate,
              companionObjects: [],
            });
            continue;
          }

          // 5C. Extract Typography if <p:txBody> is present
          const typo = extractTypographyFromTxBody({
            txBody,
            ctx: colorCtx,
            ptToPx,
            emuToPx,
            defaultFontSizePt: phDefaults.defaultFontSizePt ?? 18,
            defaultAlign: phDefaults.defaultAlign ?? 'left',
            styleFontRef: findChild(styleNode, 'fontRef'),
          });

          const hasText = typo.text.trim().length > 0;
          const hasVisibleFillOrStroke = fill.type !== 'none' || stroke.enabled;

          if (!hasText && !hasVisibleFillOrStroke) {
            // Skip completely invisible empty placeholder boxes (e.g. blank slideNum/ftr placeholders)
            if (phType === 'sldNum' || phType === 'dt' || phType === 'ftr' || phNode) {
              continue;
            }
            continue;
          }

          const isRectOrRounded =
            geom.primitive === 'rect' || geom.primitive === 'roundedRect';

          if (hasText && isRectOrRounded) {
            // Single unified TextObject carrying both typography and card fill/stroke/cornerRadius
            const txtObj = createTextObject({
              name: rawName,
              content: typo.text,
              x: centerX,
              y: centerY,
              width: wPx,
              height: hPx,
              fontSize: typo.fontSizePx,
              color: typo.color,
            });
            txtObj.transform.rz = rotDeg;
            txtObj.fontWeight = typo.fontWeight;
            txtObj.fontFamily = typo.fontFamily;
            txtObj.textAlign = typo.textAlign;
            txtObj.padding = typo.paddingPx;
            txtObj.cornerRadius =
              geom.primitive === 'rect' ? 0 : geom.cornerRadius;
            txtObj.material.fill = fill;
            txtObj.material.stroke = stroke;

            slideObjectsBySpid.set(spid, txtObj);
            slideParsedItems.push({
              spid,
              rawName,
              bangKey: extractBangBangKey(rawName),
              creationId: extractCreationId(cNvPr),
              groupPath: grp.groupPath,
              zOrderIndex: zCounter++,
              primaryObject: txtObj,
              companionObjects: [],
            });
          } else {
            // Vector ShapeObject (plus optional child TextObject if non-rect shape contains text!)
            const shapeObj: ShapeObject = {
              id: createId('obj'),
              name: rawName,
              type: 'shape',
              primitive: geom.primitive,
              cornerRadius: geom.cornerRadius,
              sides: geom.sides,
              innerRadius: geom.innerRadius,
              ...(geom.bezierPath ? { bezierPath: geom.bezierPath } : {}),
              morphProgress: 0,
              parentId: null,
              space: 'world',
              visible: true,
              locked: false,
              clipContent: false,
              render3d: {
                backfaceMode: 'mirror',
                autoFlipCoplanarOrder: true,
              },
              transform: createDefaultTransform({
                x: centerX,
                y: centerY,
                width: wPx,
                height: hPx,
                rz: rotDeg,
                scaleX: flipH && geom.primitive === 'arrow' ? -1 : 1,
                scaleY: flipV && geom.primitive === 'arrow' ? -1 : 1,
              }),
              material: {
                ...createDefaultMaterial('#3b82f6', 1, false),
                fill,
                stroke,
              },
              scriptEffects: [],
            };

            const companions: SceneObject[] = [];
            if (hasText) {
              const childTxt = createTextObject({
                name: `${rawName} Text`,
                content: typo.text,
                x: 0,
                y: 0,
                width: wPx,
                height: hPx,
                fontSize: typo.fontSizePx,
                color: typo.color,
                parentId: shapeObj.id,
              });
              childTxt.fontWeight = typo.fontWeight;
              childTxt.fontFamily = typo.fontFamily;
              childTxt.textAlign = typo.textAlign;
              childTxt.padding = Math.min(16, typo.paddingPx);
              childTxt.cornerRadius = 0;
              childTxt.material.fill = { type: 'none' };
              childTxt.material.stroke.enabled = false;
              companions.push(childTxt);
            }

            slideObjectsBySpid.set(spid, shapeObj);
            slideParsedItems.push({
              spid,
              rawName,
              bangKey: extractBangBangKey(rawName),
              creationId: extractCreationId(cNvPr),
              groupPath: grp.groupPath,
              zOrderIndex: zCounter++,
              primaryObject: shapeObj,
              companionObjects: companions,
            });
          }
        }
      }
    };

    parseSpTreeNode(spTree, {
      offsetXEmu: 0,
      offsetYEmu: 0,
      scaleX: 1,
      scaleY: 1,
      rotDeg: 0,
      groupPath: '',
      groupFill: null,
    });

    // ------------------------------------------------------------------------
    // 4.4 Parse <p:timing> (On-Slide Animations, Click Steps & Audio Triggers)
    // ------------------------------------------------------------------------
    const timingNode = findChild(sldRoot, 'timing');
    const timingParsed = parseSlideTimingTree({
      timingNode,
      canvasW: canvasWidth,
      canvasH: canvasHeight,
      objectsBySpid: slideObjectsBySpid,
      audioBySpid: slideAudioBySpid,
    });

    // Compute total on-slide content duration
    let maxOnSlideOffset = 0;
    const triggeredAudioSpids = new Set<string>();
    for (const ev of timingParsed.events) {
      if (ev.kind === 'audio') {
        triggeredAudioSpids.add(ev.spid);
        maxOnSlideOffset = Math.max(
          maxOnSlideOffset,
          ev.startOffsetSec + ev.holdSlideDurationSec,
        );
      } else {
        maxOnSlideOffset = Math.max(
          maxOnSlideOffset,
          ev.startOffsetSec + ev.durationSec,
        );
      }
    }

    // Any audio shape on the slide that had no explicit <p:cmd playFrom> trigger plays automatically at bodyStartTime
    for (const [spid, audioInfo] of slideAudioBySpid.entries()) {
      if (!triggeredAudioSpids.has(spid)) {
        const isCross = timingParsed.crossSlideAudioSpids.has(spid);
        const holdDur = isCross ? 0.01 : audioInfo.durationSec;
        timingParsed.events.push({
          kind: 'audio',
          spid,
          startOffsetSec: 0,
          durationSec: audioInfo.durationSec,
          holdSlideDurationSec: holdDur,
        });
        maxOnSlideOffset = Math.max(maxOnSlideOffset, holdDur);
      }
    }

    // Determine exact slide interval completion time (`slideEndTime`)
    let slideBodyDuration = maxOnSlideOffset;
    if (advanceAfterSeconds !== null) {
      slideBodyDuration = Math.max(slideBodyDuration, advanceAfterSeconds);
    }

    if (autoAdvance) {
      // advClick="0": automatic continuous progression with NO Action Point stop!
      // Ensure Slide 1 or non-transition static auto-advance slides have non-zero visual presence
      if (inTransDur <= 0.001 && slideBodyDuration <= 0.001) {
        slideBodyDuration = defaultStaticSlideDur;
      }
    } else {
      // Click-waiting slide: ensure comfortable dwell interval before AP if static
      if (inTransDur <= 0.001 && slideBodyDuration <= 0.05) {
        slideBodyDuration = defaultStaticSlideDur;
      } else if (slideBodyDuration <= 0.05) {
        // Incoming transition already ran over [transStartTime, bodyStartTime]; place AP right at arrival!
        slideBodyDuration = 0;
      }
    }

    const apArrivalTime = Math.round((bodyStartTime + slideBodyDuration) * 1000) / 1000;
    // Leave a tiny 0.02s post-AP margin on click-wait slides so if the next slide is an instant 0s cut,
    // AP sits strictly inside this slide's ObjectClips without boundary overlap.
    const slideEndTime = autoAdvance
      ? apArrivalTime
      : Math.round((apArrivalTime + 0.02) * 1000) / 1000;

    let slideActionPointId: string | null = null;
    if (!autoAdvance) {
      // Place any intermediate on-slide click-effect APs first
      let clickStepIdx = 0;
      for (const ev of timingParsed.events) {
        if (ev.kind === 'clickStep') {
          clickStepIdx++;
          const stepApTime =
            Math.round((bodyStartTime + ev.startOffsetSec) * 1000) / 1000;
          if (stepApTime < apArrivalTime - 0.05) {
            actionPoints.push({
              id: createId('ap'),
              name: `Slide ${slideNum} (Step ${clickStepIdx})`,
              time: stepApTime,
              exportHoldSeconds: 1.5,
              exportLoopCycles: 1,
            });
          }
        }
      }

      const apId = createId('ap');
      slideActionPointId = apId;
      actionPoints.push({
        id: apId,
        name: `Slide ${slideNum}`,
        time: apArrivalTime,
        exportHoldSeconds: 1.5,
        exportLoopCycles: 1,
      });
    }

    // ------------------------------------------------------------------------
    // 4.5 Slide Background Override Object (if different from primaryCanvasBackground or image bg)
    // ------------------------------------------------------------------------
    const clipSpawnStart =
      !isFirstSlide && inTransDur > 0.001 ? transStartTime : bodyStartTime;

    if (bgResolved.blipRId) {
      const ownerRels =
        bgResolved.blipOwner === 'slide'
          ? slideRels
          : bgResolved.blipOwner === 'layout'
            ? layoutRels
            : masterRels;
      const bgRel = ownerRels?.get(bgResolved.blipRId);
      if (bgRel) {
        const bgAsset = ensureMediaAssetImported(
          bgRel.resolvedPath,
          slideNum,
          bodyStartTime,
        );
        if (bgAsset && bgAsset.kind === 'image') {
          const bgImg = createImageObject({
            name: `Slide ${slideNum} Background Image`,
            assetId: bgAsset.id,
            x: canvasWidth * 0.5,
            y: canvasHeight * 0.5,
            width: canvasWidth,
            height: canvasHeight,
          });
          objects[bgImg.id] = bgImg;
          const bgClip: ObjectClip = {
            id: createId('clp'),
            kind: 'object',
            trackId: slideBgTrack.id,
            objectId: bgImg.id,
            startTime: clipSpawnStart,
            duration: Math.max(0.05, slideEndTime - clipSpawnStart),
          };
          clips[bgClip.id] = bgClip;
        }
      }
    } else if (
      primaryCanvasBackground &&
      JSON.stringify(bgResolved.fill) !== JSON.stringify(primaryCanvasBackground)
    ) {
      const bgShape = createShapeObject({
        name: `Slide ${slideNum} Background`,
        primitive: 'rect',
        x: canvasWidth * 0.5,
        y: canvasHeight * 0.5,
        width: canvasWidth,
        height: canvasHeight,
        cornerRadius: 0,
        glassEnabled: false,
      });
      bgShape.material.fill = bgResolved.fill;
      bgShape.material.stroke.enabled = false;
      objects[bgShape.id] = bgShape;
      const bgClip: ObjectClip = {
        id: createId('clp'),
        kind: 'object',
        trackId: slideBgTrack.id,
        objectId: bgShape.id,
        startTime: clipSpawnStart,
        duration: Math.max(0.05, slideEndTime - clipSpawnStart),
      };
      clips[bgClip.id] = bgClip;
    }

    // ------------------------------------------------------------------------
    // 4.6 Morph Object Unification & Visual Object / Animation Clip Creation
    // ------------------------------------------------------------------------
    const matchedPrevIndices = new Set<number>();
    const matchedCurrToPrev = new Map<number, number>(); // currIdx -> prevIdx

    if (isMorphTransition && activePrevSlideItems.length > 0) {
      // Priority 1: Explicit `!!` naming rule (SPEC.md §8.1 / IMPLEMENTATION_PLAN §1)
      slideParsedItems.forEach((curr, cIdx) => {
        if (!curr.bangKey) return;
        for (let pIdx = 0; pIdx < activePrevSlideItems.length; pIdx++) {
          if (matchedPrevIndices.has(pIdx)) continue;
          const prev = activePrevSlideItems[pIdx];
          if (prev.bangKey && prev.bangKey === curr.bangKey) {
            // `!!` allows cross-shape morphing as well as compatible types
            if (
              areMorphCompatibleTypes(prev.currentSnapshot, curr.primaryObject) ||
              (prev.currentSnapshot.type === 'shape' &&
                curr.primaryObject.type === 'shape')
            ) {
              matchedPrevIndices.add(pIdx);
              matchedCurrToPrev.set(cIdx, pIdx);
              break;
            }
          }
        }
      });

      // Priority 2: Exact `<a16:creationId>` match
      slideParsedItems.forEach((curr, cIdx) => {
        if (matchedCurrToPrev.has(cIdx) || !curr.creationId) return;
        for (let pIdx = 0; pIdx < activePrevSlideItems.length; pIdx++) {
          if (matchedPrevIndices.has(pIdx)) continue;
          const prev = activePrevSlideItems[pIdx];
          if (
            prev.creationId === curr.creationId &&
            areMorphCompatibleTypes(prev.currentSnapshot, curr.primaryObject)
          ) {
            matchedPrevIndices.add(pIdx);
            matchedCurrToPrev.set(cIdx, pIdx);
            break;
          }
        }
      });

      // Priority 3: Duplicate-slide `<p:cNvPr name="...">` match (disambiguated by distance & content)
      slideParsedItems.forEach((curr, cIdx) => {
        if (matchedCurrToPrev.has(cIdx) || !curr.rawName) return;
        let bestPIdx = -1;
        let bestScore = Infinity;

        for (let pIdx = 0; pIdx < activePrevSlideItems.length; pIdx++) {
          if (matchedPrevIndices.has(pIdx)) continue;
          const prev = activePrevSlideItems[pIdx];
          if (prev.rawName !== curr.rawName) continue;
          if (!areMorphCompatibleTypes(prev.currentSnapshot, curr.primaryObject)) {
            continue;
          }

          const dist = Math.hypot(
            prev.currentSnapshot.transform.x - curr.primaryObject.transform.x,
            prev.currentSnapshot.transform.y - curr.primaryObject.transform.y,
          );
          let penalty = dist;
          if (prev.groupPath !== curr.groupPath) penalty += 300;
          if (
            prev.currentSnapshot.type === 'text' &&
            curr.primaryObject.type === 'text' &&
            prev.currentSnapshot.content === curr.primaryObject.content
          ) {
            penalty -= 500;
          }
          if (penalty < bestScore) {
            bestScore = penalty;
            bestPIdx = pIdx;
          }
        }

        if (bestPIdx >= 0) {
          matchedPrevIndices.add(bestPIdx);
          matchedCurrToPrev.set(cIdx, bestPIdx);
        }
      });

      // Priority 4: Same Image Asset or Identical Non-Trivial Text Content Fallback
      slideParsedItems.forEach((curr, cIdx) => {
        if (matchedCurrToPrev.has(cIdx)) return;
        let bestPIdx = -1;
        let bestDist = Infinity;

        for (let pIdx = 0; pIdx < activePrevSlideItems.length; pIdx++) {
          if (matchedPrevIndices.has(pIdx)) continue;
          const prev = activePrevSlideItems[pIdx];
          let sameIdentity = false;

          if (
            prev.currentSnapshot.type === 'image' &&
            curr.primaryObject.type === 'image' &&
            prev.currentSnapshot.assetId === curr.primaryObject.assetId
          ) {
            sameIdentity = true;
          } else if (
            prev.currentSnapshot.type === 'text' &&
            curr.primaryObject.type === 'text' &&
            curr.primaryObject.content.trim().length >= 2 &&
            prev.currentSnapshot.content.trim() ===
              curr.primaryObject.content.trim()
          ) {
            sameIdentity = true;
          } else if (
            prev.currentSnapshot.type === 'math' &&
            curr.primaryObject.type === 'math' &&
            prev.currentSnapshot.latex === curr.primaryObject.latex
          ) {
            sameIdentity = true;
          }

          if (sameIdentity) {
            const d = Math.hypot(
              prev.currentSnapshot.transform.x - curr.primaryObject.transform.x,
              prev.currentSnapshot.transform.y - curr.primaryObject.transform.y,
            );
            if (d < bestDist) {
              bestDist = d;
              bestPIdx = pIdx;
            }
          }
        }

        if (bestPIdx >= 0) {
          matchedPrevIndices.add(bestPIdx);
          matchedCurrToPrev.set(cIdx, bestPIdx);
        }
      });
    }

    // Fade out unmatched outgoing objects during non-zero incoming transitions (Morph or Fade/Push/Wipe)
    if (!isFirstSlide && inTransDur > 0.02) {
      activePrevSlideItems.forEach((prev, pIdx) => {
        if (matchedPrevIndices.has(pIdx)) return;
        const outClip = clips[prev.clipId];
        if (outClip && outClip.kind === 'object') {
          outClip.duration = Math.max(0.05, bodyStartTime - outClip.startTime);
        }
        for (const compClipId of prev.companionClipIds) {
          const cc = clips[compClipId];
          if (cc && cc.kind === 'object') {
            cc.duration = Math.max(0.05, bodyStartTime - cc.startTime);
          }
        }

        const fadeOutAnim = createAnimationClip({
          name: `Transition Out (${prev.rawName})`,
          trackId: animSubTracks[0].id,
          targetObjectIds: [prev.objectId, ...prev.companionObjectIds],
          startTime: transStartTime,
          duration: inTransDur,
          interpolationMode: 'to',
          channels: [
            {
              property: 'material.opacity',
              keyframes: [
                {
                  id: createId('kf'),
                  offset: 0,
                  value: prev.currentSnapshot.material.opacity,
                  fromCurrent: true,
                  easing: { ...EASE_IN_OUT },
                },
                {
                  id: createId('kf'),
                  offset: 1,
                  value: 0,
                  easing: { ...EASE_IN_OUT },
                },
              ],
            },
          ],
        });
        clips[fadeOutAnim.id] = fadeOutAnim;
      });
    } else if (!isFirstSlide) {
      // Instant cut: clamp outgoing clips strictly before transStartTime to prevent boundary double-draw
      activePrevSlideItems.forEach((prev) => {
        const outClip = clips[prev.clipId];
        if (outClip && outClip.kind === 'object') {
          outClip.duration = Math.max(
            0.02,
            transStartTime - 0.001 - outClip.startTime,
          );
        }
        for (const compClipId of prev.companionClipIds) {
          const cc = clips[compClipId];
          if (cc && cc.kind === 'object') {
            cc.duration = Math.max(0.02, transStartTime - 0.001 - cc.startTime);
          }
        }
      });
    }

    const nextActiveItems: ActiveMorphTrackable[] = [];
    const effectiveObjectIdBySpid = new Map<string, string>();
    const newlyCreatedSpids = new Set<string>();
    let slideUnifiedMorphCount = 0;
    let slideCreatedObjectCount = 0;

    const totalItemsOnSlide = Math.max(1, slideParsedItems.length);

    slideParsedItems.forEach((item, cIdx) => {
      const matchedPrevIdx = matchedCurrToPrev.get(cIdx);

      if (matchedPrevIdx !== undefined) {
        // ====================================================================
        // UNIFIED MORPH CONTINUATION (No duplicate SceneObject or ObjectClip!)
        // ====================================================================
        const prev = activePrevSlideItems[matchedPrevIdx];
        slideUnifiedMorphCount++;
        unifiedMorphObjectCount++;

        let baseObj = objects[prev.objectId];
        // Upgrade rect/roundedRect ShapeObject -> TextObject if target slide adds text!
        if (baseObj.type === 'shape' && item.primaryObject.type === 'text') {
          baseObj = upgradeRectShapeToTextObjectInPlace(
            baseObj,
            item.primaryObject,
          );
          objects[prev.objectId] = baseObj;
          if (prev.currentSnapshot.type === 'shape') {
            prev.currentSnapshot = upgradeRectShapeToTextObjectInPlace(
              prev.currentSnapshot,
              item.primaryObject,
            );
          }
        } else if (
          baseObj.type === 'text' &&
          item.primaryObject.type === 'shape'
        ) {
          item.primaryObject = upgradeRectShapeToTextObjectInPlace(
            item.primaryObject,
            baseObj,
          );
        }

        // Extend existing ObjectClip continuously across this slide!
        const existingClip = clips[prev.clipId];
        if (existingClip && existingClip.kind === 'object') {
          existingClip.duration = Math.max(
            0.05,
            slideEndTime - existingClip.startTime,
          );
        }
        for (const compClipId of prev.companionClipIds) {
          const cc = clips[compClipId];
          if (cc && cc.kind === 'object') {
            cc.duration = Math.max(0.05, slideEndTime - cc.startTime);
          }
        }

        // Emit absolute `To` AnimationClip for all changed properties!
        const morphChannels = buildMorphPropertyChannels(
          baseObj,
          prev.currentSnapshot,
          item.primaryObject,
        );

        if (morphChannels.length > 0) {
          const morphDur = Math.max(0.05, inTransDur || 0.5);
          const morphAnim: AnimationClip = createAnimationClip({
            name: `Morph → Slide ${slideNum} (${item.rawName})`,
            trackId: animSubTracks[0].id,
            targetObjectIds: [prev.objectId],
            startTime: transStartTime,
            duration: morphDur,
            interpolationMode: 'to',
            channels: morphChannels,
          });
          clips[morphAnim.id] = morphAnim;
          morphAnimationClipCount++;
        }

        const updatedSnapshot = structuredClone(item.primaryObject);
        updatedSnapshot.id = prev.objectId;

        effectiveObjectIdBySpid.set(item.spid, prev.objectId);
        nextActiveItems.push({
          ...prev,
          spidOnSlide: item.spid,
          rawName: item.rawName,
          bangKey: item.bangKey,
          creationId: item.creationId,
          groupPath: item.groupPath,
          currentSnapshot: updatedSnapshot,
        });
      } else {
        // ====================================================================
        // NEW SCENE OBJECT ON THIS SLIDE
        // ====================================================================
        // Map back-to-front zOrderIndex [0 .. totalItems-1] to tracks:
        // zOrderIndex 0 (backmost) -> visualLayerTracks[9]; zOrderIndex max (frontmost) -> visualLayerTracks[0]
        const normFront =
          totalItemsOnSlide <= 1
            ? 0.5
            : item.zOrderIndex / (totalItemsOnSlide - 1);
        const layerTrackIdx = Math.max(
          0,
          Math.min(
            VISUAL_LAYER_COUNT - 1,
            Math.round((1 - normFront) * (VISUAL_LAYER_COUNT - 1)),
          ),
        );
        const targetTrackId = visualLayerTracks[layerTrackIdx].id;

        const primary = item.primaryObject;
        objects[primary.id] = primary;
        slideCreatedObjectCount++;

        const objClip: ObjectClip = {
          id: createId('clp'),
          kind: 'object',
          trackId: targetTrackId,
          objectId: primary.id,
          startTime: clipSpawnStart,
          duration: Math.max(0.05, slideEndTime - clipSpawnStart),
        };
        clips[objClip.id] = objClip;

        const companionObjectIds: string[] = [];
        const companionClipIds: string[] = [];
        for (const comp of item.companionObjects) {
          objects[comp.id] = comp;
          slideCreatedObjectCount++;
          companionObjectIds.push(comp.id);
          const compClip: ObjectClip = {
            id: createId('clp'),
            kind: 'object',
            trackId: targetTrackId,
            objectId: comp.id,
            startTime: clipSpawnStart,
            duration: Math.max(0.05, slideEndTime - clipSpawnStart),
          };
          clips[compClip.id] = compClip;
          companionClipIds.push(compClip.id);
        }

        // Smooth fade-in during incoming Morph or Slide Fade/Push/Wipe transition
        if (!isFirstSlide && inTransDur > 0.02) {
          const targetAlpha = primary.material.opacity;
          const fadeInAnim = createAnimationClip({
            name: `Transition In (${item.rawName})`,
            trackId: animSubTracks[0].id,
            targetObjectIds: [primary.id, ...companionObjectIds],
            startTime: transStartTime,
            duration: inTransDur,
            interpolationMode: 'to',
            channels: [
              {
                property: 'material.opacity',
                keyframes: [
                  {
                    id: createId('kf'),
                    offset: 0,
                    value: 0,
                    fromCurrent: false,
                    easing: { ...EASE_IN_OUT },
                  },
                  {
                    id: createId('kf'),
                    offset: 1,
                    value: targetAlpha,
                    easing: { ...EASE_IN_OUT },
                  },
                ],
              },
            ],
          });
          clips[fadeInAnim.id] = fadeInAnim;
        }

        effectiveObjectIdBySpid.set(item.spid, primary.id);
        newlyCreatedSpids.add(item.spid);

        nextActiveItems.push({
          objectId: primary.id,
          clipId: objClip.id,
          trackId: targetTrackId,
          spidOnSlide: item.spid,
          rawName: item.rawName,
          bangKey: item.bangKey,
          creationId: item.creationId,
          groupPath: item.groupPath,
          currentSnapshot: structuredClone(primary),
          companionObjectIds,
          companionClipIds,
        });
      }
    });

    // ------------------------------------------------------------------------
    // 4.7 Materialize <p:timing> AudioClips, Visibility & Standard Animations
    // ------------------------------------------------------------------------
    let slideAudioClipCount = 0;
    let slideTimingAnimCount = 0;
    const seenVisibilityInit = new Set<string>();

    for (const ev of timingParsed.events) {
      if (ev.kind === 'audio') {
        const audioInfo = slideAudioBySpid.get(ev.spid);
        if (!audioInfo) continue;
        const gain = timingParsed.audioVolumesBySpid.get(ev.spid) ?? 1.0;
        scheduleAudioClip(
          audioInfo.assetId,
          bodyStartTime + ev.startOffsetSec,
          ev.durationSec,
          gain,
        );
        slideAudioClipCount++;
        continue;
      }

      if (ev.kind === 'visibility') {
        const objId = effectiveObjectIdBySpid.get(ev.spid);
        const obj = objId ? objects[objId] : undefined;
        if (!obj || !objId) continue;

        const targetAlpha =
          ev.visibilityTarget === 'visible' ? obj.material.opacity || 1 : 0;

        // If a newly created object on this slide becomes visible after delay > 0, hold opacity=0 until that cue!
        if (
          ev.visibilityTarget === 'visible' &&
          ev.startOffsetSec > 0.02 &&
          newlyCreatedSpids.has(ev.spid) &&
          !seenVisibilityInit.has(objId)
        ) {
          seenVisibilityInit.add(objId);
          const holdHidden = createAnimationClip({
            name: `Appear Cue (${obj.name})`,
            trackId: animSubTracks[1].id,
            targetObjectIds: [objId],
            startTime: clipSpawnStart,
            duration: Math.max(
              0.05,
              bodyStartTime + ev.startOffsetSec - clipSpawnStart,
            ),
            interpolationMode: 'to',
            channels: [
              {
                property: 'material.opacity',
                keyframes: [
                  {
                    id: createId('kf'),
                    offset: 0,
                    value: 0,
                    fromCurrent: false,
                    easing: { ...LINEAR_EASING },
                  },
                  {
                    id: createId('kf'),
                    offset: 0.98,
                    value: 0,
                    easing: { ...LINEAR_EASING },
                  },
                  {
                    id: createId('kf'),
                    offset: 1,
                    value: targetAlpha,
                    easing: { ...LINEAR_EASING },
                  },
                ],
              },
            ],
          });
          clips[holdHidden.id] = holdHidden;
          slideTimingAnimCount++;
          timingAnimationClipCount++;
        } else if (ev.visibilityTarget === 'hidden') {
          const hideClip = createAnimationClip({
            name: `Hide (${obj.name})`,
            trackId: animSubTracks[1].id,
            targetObjectIds: [objId],
            startTime: bodyStartTime + ev.startOffsetSec,
            duration: 0.05,
            interpolationMode: 'to',
            channels: [
              {
                property: 'material.opacity',
                keyframes: [
                  {
                    id: createId('kf'),
                    offset: 0,
                    value: obj.material.opacity,
                    fromCurrent: true,
                    easing: { ...LINEAR_EASING },
                  },
                  {
                    id: createId('kf'),
                    offset: 1,
                    value: 0,
                    easing: { ...LINEAR_EASING },
                  },
                ],
              },
            ],
          });
          clips[hideClip.id] = hideClip;
          slideTimingAnimCount++;
          timingAnimationClipCount++;
        }
        continue;
      }

      if (ev.kind === 'animation' && ev.channels && ev.channels.length > 0) {
        const objId = effectiveObjectIdBySpid.get(ev.spid);
        const obj = objId ? objects[objId] : undefined;
        if (!obj || !objId) continue;

        const animClip = createAnimationClip({
          name: `${obj.name} Effect`,
          trackId: animSubTracks[1].id,
          targetObjectIds: [objId],
          startTime: bodyStartTime + ev.startOffsetSec,
          duration: Math.max(0.05, ev.durationSec),
          interpolationMode: ev.interpolationMode ?? 'to',
          channels: ev.channels,
        });
        clips[animClip.id] = animClip;
        slideTimingAnimCount++;
        timingAnimationClipCount++;

        // Update tracked Morph snapshot if To animation moved/rotated/faded this object before next Morph slide!
        if (animClip.interpolationMode === 'to') {
          const tracked = nextActiveItems.find((t) => t.objectId === objId);
          if (tracked) {
            for (const ch of ev.channels) {
              const lastKf = ch.keyframes[ch.keyframes.length - 1];
              if (!lastKf) continue;
              if (ch.property === 'transform.x' && typeof lastKf.value === 'number') {
                tracked.currentSnapshot.transform.x = lastKf.value;
              } else if (
                ch.property === 'transform.y' &&
                typeof lastKf.value === 'number'
              ) {
                tracked.currentSnapshot.transform.y = lastKf.value;
              } else if (
                ch.property === 'transform.rz' &&
                typeof lastKf.value === 'number'
              ) {
                tracked.currentSnapshot.transform.rz = lastKf.value;
              } else if (
                ch.property === 'material.opacity' &&
                typeof lastKf.value === 'number'
              ) {
                tracked.currentSnapshot.material.opacity = lastKf.value;
              }
            }
          }
        }

        if (ev.approximatedFilter) {
          addNotice({
            slideNumber: slideNum,
            timelineTime: bodyStartTime + ev.startOffsetSec,
            severity: 'approximated',
            category: 'animation',
            elementName: obj.name,
            sourceFeature: ev.approximatedFilter,
            mappedTo: ev.mappedLabel ?? 'Slivie Standard Animation',
            detail: `Mapped PowerPoint effect "${ev.approximatedFilter}" on "${obj.name}" to ${ev.mappedLabel ?? 'Slivie standard animation'}.`,
          });
        }
      }
    }

    slideSummaries.push({
      slideNumber: slideNum,
      slidePath: slideZipPath,
      startTime: Math.round(transStartTime * 1000) / 1000,
      bodyStartTime: Math.round(bodyStartTime * 1000) / 1000,
      endTime: slideEndTime,
      transitionType: transitionCategory,
      transitionDuration: Math.round(inTransDur * 1000) / 1000,
      autoAdvance,
      advanceAfterSeconds,
      actionPointId: slideActionPointId,
      unifiedMorphCount: slideUnifiedMorphCount,
      createdObjectCount: slideCreatedObjectCount,
      audioClipCount: slideAudioClipCount,
      timingAnimationCount: slideTimingAnimCount,
    });

    timelineCursor = slideEndTime;
    activePrevSlideItems = nextActiveItems;
  }

  // Ensure total duration encompasses any cross-slide audio tails cleanly
  const maxAudioEnd = Math.max(0, ...audioTrackNextFree);
  const totalDurationSeconds = Math.max(
    1,
    Math.round(Math.max(timelineCursor, maxAudioEnd) * 1000) / 1000,
  );

  // Prune completely empty tracks to keep the imported timeline crisp and uncluttered
  const usedTrackIds = new Set<string>();
  for (const clip of Object.values(clips)) {
    usedTrackIds.add(clip.trackId);
  }
  const hasAnyAnimClip =
    usedTrackIds.has(animSubTracks[0].id) ||
    usedTrackIds.has(animSubTracks[1].id);

  const assembledTracks: TimelineTrack[] = [];
  if (hasAnyAnimClip) {
    assembledTracks.push(animGroupTrack);
    for (const sub of animSubTracks) {
      if (usedTrackIds.has(sub.id)) assembledTracks.push(sub);
    }
  }
  for (const lyr of visualLayerTracks) {
    if (usedTrackIds.has(lyr.id)) assembledTracks.push(lyr);
  }
  if (usedTrackIds.has(slideBgTrack.id)) {
    assembledTracks.push(slideBgTrack);
  }
  for (const aud of audioTracks) {
    if (usedTrackIds.has(aud.id)) assembledTracks.push(aud);
  }
  if (assembledTracks.length === 0) {
    assembledTracks.push(visualLayerTracks[0]);
  }

  // Exact frustum camera matching (canvasWidth × canvasHeight) at z=1000
  const defaultCam = getDefaultCameraNode(canvasWidth, canvasHeight);
  const mainCam: CameraNode = {
    ...defaultCam,
    id: 'cam_main',
    name: 'Main Camera',
  };

  const nowIso = new Date().toISOString();
  const rawProject: SlivieProject = {
    schemaVersion: '1.0.0',
    meta: {
      id: createId('prj'),
      name: projectTitle || 'Imported Presentation',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    settings: {
      width: canvasWidth,
      height: canvasHeight,
      fps: 60,
      duration: totalDurationSeconds,
      background: primaryCanvasBackground ?? {
        type: 'solid',
        color: '#ffffff',
        opacity: 1,
      },
      showRulers: true,
      showGrid: false,
      gridSize: 60,
      showGuides: true,
      guides: [],
      timeDisplayFormat: 'seconds',
      fastForwardMultiplier: 4,
    },
    assets,
    materialPresets: [],
    easingPresets: [],
    animationPresets: [],
    scripts: [],
    cameras: {
      [mainCam.id]: mainCam,
    },
    objects,
    tracks: assembledTracks,
    clips,
    actionPoints,
    sectionMarkers,
  };

  const project = validateProject(rawProject);

  // Tally object counts by type & notice counts
  const objectCountsByType: PptxImportReport['objectCountsByType'] = {};
  for (const obj of Object.values(project.objects)) {
    objectCountsByType[obj.type] = (objectCountsByType[obj.type] ?? 0) + 1;
  }

  let approximatedCount = 0;
  let unsupportedCount = 0;
  for (const n of notices) {
    if (n.severity === 'approximated') approximatedCount++;
    else if (n.severity === 'unsupported') unsupportedCount++;
  }

  const report: PptxImportReport = {
    sourceFileName: path.basename(absPptxPath),
    sourceFilePath: absPptxPath,
    importedAt: nowIso,
    canvasWidth,
    canvasHeight,
    totalDurationSeconds,
    slideCount: slideSummaries.length,
    clickWaitSlideCount,
    autoAdvanceSlideCount,
    actionPointCount: actionPoints.length,
    morphTransitionSlideCount,
    unifiedMorphObjectCount,
    morphAnimationClipCount,
    decomposedSmartArtCount,
    decomposedSmartArtElementCount,
    smartArtSummaries,
    totalSceneObjectCount: Object.keys(project.objects).length,
    objectCountsByType,
    totalAssetCount: Object.keys(project.assets).length,
    mediaCountsByExtension,
    audioClipCount,
    timingAnimationClipCount,
    approximatedCount,
    unsupportedCount,
    notices,
    slides: slideSummaries,
  };

  return {
    project,
    assetStatuses,
    report,
  };
}
