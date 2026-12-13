import crypto from 'node:crypto';
import { strToU8, zipSync, Zippable } from 'fflate';
import { FillSpec, GradientStop } from '@shared/schema/project';

// Standard ECMA-376 Relationship Type URIs
export const REL_TYPE = {
  OFFICE_DOC:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  CORE_PROPS:
    'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  EXT_PROPS:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties',
  SLIDE:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide',
  SLIDE_LAYOUT:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout',
  SLIDE_MASTER:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster',
  THEME:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme',
  PRES_PROPS:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps',
  VIEW_PROPS:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps',
  TABLE_STYLES:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles',
  IMAGE:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
  VIDEO:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/video',
  AUDIO:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/audio',
  MEDIA_P14:
    'http://schemas.microsoft.com/office/2007/relationships/media',
  CHART:
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart',
} as const;

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function normalizeHex6(color: string, fallback = 'FFFFFF'): string {
  const clean = color.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return clean.toUpperCase();
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return (
      clean[0] +
      clean[0] +
      clean[1] +
      clean[1] +
      clean[2] +
      clean[2]
    ).toUpperCase();
  }
  return fallback;
}

/**
 * Computes a deterministic RFC-4122-formatted uppercase GUID `{XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}`
 * from an arbitrary string key (such as Slivie's `object.id`), ensuring PowerPoint's
 * `<a16:creationId>` stays 100% identical across slides for Morph pairing.
 */
export function deterministicCreationGuid(seed: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`slivie-ooxml-creation-id:${seed}`)
    .digest('hex')
    .toUpperCase();
  return `{${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-A${hash.slice(17, 20)}-${hash.slice(20, 32)}}`;
}

export function buildCreationIdExtLstXml(guid: string): string {
  return (
    `<a:extLst>` +
    `<a:ext uri="{FF2B5EF4-FFF2-40B4-BE49-F238E27FC236}">` +
    `<a16:creationId xmlns:a16="http://schemas.microsoft.com/office/drawing/2014/main" id="${escapeXml(guid)}"/>` +
    `</a:ext>` +
    `</a:extLst>`
  );
}

/**
 * Computes ECMA-376 slide dimensions in EMU that preserve the exact project aspect ratio
 * and round-trip cleanly with `importPptxFromFile` (`slideCx = 12192000` for 1920px -> 6350 EMU/px).
 */
export function computeSlideEmuMetrics(
  canvasWidth: number,
  canvasHeight: number,
): {
  slideCxEmu: number;
  slideCyEmu: number;
  emuPerPx: number;
  pxToEmu: (px: number) => number;
  pxToHundredthsPt: (px: number) => number;
  degToOoxmlAngle: (deg: number) => number;
} {
  const safeW = Math.max(64, canvasWidth);
  const safeH = Math.max(64, canvasHeight);
  const slideCxEmu = 12192000; // Standard 16:9 widescreen 13.3333" (960pt)
  const slideCyEmu = Math.max(
    914400,
    Math.round(slideCxEmu * (safeH / safeW)),
  );
  const emuPerPx = slideCxEmu / safeW;

  const pxToEmu = (px: number): number => Math.round(px * emuPerPx);
  const pxToHundredthsPt = (px: number): number => {
    const pt = (px * emuPerPx) / 12700;
    return Math.max(400, Math.min(400000, Math.round(pt * 100)));
  };
  const degToOoxmlAngle = (deg: number): number => {
    const norm = ((deg % 360) + 360) % 360;
    return Math.round(norm * 60000);
  };

  return {
    slideCxEmu,
    slideCyEmu,
    emuPerPx,
    pxToEmu,
    pxToHundredthsPt,
    degToOoxmlAngle,
  };
}

export function buildSrgbColorXml(hex: string, opacity = 1): string {
  const cleanHex = normalizeHex6(hex);
  const clampedAlpha = Math.max(0, Math.min(1, opacity));
  if (clampedAlpha >= 0.999) {
    return `<a:srgbClr val="${cleanHex}"/>`;
  }
  const alphaVal = Math.round(clampedAlpha * 100000);
  return `<a:srgbClr val="${cleanHex}"><a:alpha val="${alphaVal}"/></a:srgbClr>`;
}

export function buildFillXml(fill: FillSpec, extraOpacity = 1): string {
  const mul = Math.max(0, Math.min(1, extraOpacity));
  if (fill.type === 'none') {
    return '<a:noFill/>';
  }
  if (fill.type === 'solid') {
    const effOpacity = fill.opacity * mul;
    if (effOpacity <= 0.002) {
      return '<a:noFill/>';
    }
    return `<a:solidFill>${buildSrgbColorXml(fill.color, effOpacity)}</a:solidFill>`;
  }

  const stops: GradientStop[] =
    fill.stops.length >= 2
      ? [...fill.stops].sort((a, b) => a.offset - b.offset)
      : [
          { offset: 0, color: '#0f172a', opacity: 1 },
          { offset: 1, color: '#1e293b', opacity: 1 },
        ];

  const gsXml = stops
    .map((st) => {
      const pos = Math.max(0, Math.min(100000, Math.round(st.offset * 100000)));
      return `<a:gs pos="${pos}">${buildSrgbColorXml(st.color, st.opacity * mul)}</a:gs>`;
    })
    .join('');

  if (fill.type === 'linearGradient') {
    // Slivie CSS-style angle (0=up, 90=right, 135=down-right) -> OOXML <a:lin ang> (0=right, 90=down)
    const ooxmlDeg = (((fill.angle - 90) % 360) + 360) % 360;
    const ang = Math.round(ooxmlDeg * 60000);
    return `<a:gradFill flip="none" rotWithShape="1"><a:gsLst>${gsXml}</a:gsLst><a:lin ang="${ang}" scaled="1"/></a:gradFill>`;
  }

  // Radial gradient
  const cx = Math.max(0, Math.min(100000, Math.round(fill.centerX * 100000)));
  const cy = Math.max(0, Math.min(100000, Math.round(fill.centerY * 100000)));
  const rRight = Math.max(0, 100000 - cx);
  const rBottom = Math.max(0, 100000 - cy);
  return (
    `<a:gradFill flip="none" rotWithShape="1">` +
    `<a:gsLst>${gsXml}</a:gsLst>` +
    `<a:path path="circle"><a:fillToRect l="${cx}" t="${cy}" r="${rRight}" b="${rBottom}"/></a:path>` +
    `</a:gradFill>`
  );
}

export interface SlideRelEntry {
  id: string;
  type: string;
  target: string;
}

export interface PackagedSlideEntry {
  slideIndex: number; // 1-based
  xml: string;
  rels: SlideRelEntry[];
}

export interface PackagedChartEntry {
  chartIndex: number; // 1-based
  xml: string;
}

export interface PackagedMediaEntry {
  zipPath: string; // e.g. 'ppt/media/image1.png'
  ext: string;     // lowercase without dot e.g. 'png', 'mp4', 'wav'
  bytes: Uint8Array;
  storeUncompressed: boolean;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
};

const PRECOMPRESSED_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'mp4',
  'm4v',
  'webm',
  'mov',
  'mp3',
  'm4a',
  'ogg',
]);

export class OoxmlPresentationBuilder {
  private title: string;
  private slideCxEmu: number;
  private slideCyEmu: number;
  private slides: PackagedSlideEntry[] = [];
  private charts: PackagedChartEntry[] = [];
  private mediaEntries = new Map<string, PackagedMediaEntry>();
  private mediaHashToPath = new Map<string, string>();
  private mediaCounter = 0;

  constructor(params: {
    title: string;
    slideCxEmu: number;
    slideCyEmu: number;
  }) {
    this.title = params.title || 'Slivie Presentation';
    this.slideCxEmu = params.slideCxEmu;
    this.slideCyEmu = params.slideCyEmu;
  }

  addMedia(
    bytes: Uint8Array,
    extRaw: string,
    suggestedBaseName?: string,
    deduplicate = true,
  ): { zipPath: string; slideRelativeTarget: string } {
    const ext = extRaw.replace(/^\./, '').toLowerCase() || 'png';
    if (deduplicate) {
      const hash = `${ext}:${bytes.byteLength}:${crypto.createHash('sha1').update(bytes).digest('hex')}`;
      const existing = this.mediaHashToPath.get(hash);
      if (existing) {
        return {
          zipPath: existing,
          slideRelativeTarget: `../media/${existing.split('/').pop()}`,
        };
      }
      this.mediaCounter++;
      const base = suggestedBaseName
        ? suggestedBaseName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)
        : `media_${this.mediaCounter}`;
      let fileName = `${base}.${ext}`;
      let zipPath = `ppt/media/${fileName}`;
      while (this.mediaEntries.has(zipPath)) {
        this.mediaCounter++;
        fileName = `${base}_${this.mediaCounter}.${ext}`;
        zipPath = `ppt/media/${fileName}`;
      }
      this.mediaEntries.set(zipPath, {
        zipPath,
        ext,
        bytes,
        storeUncompressed: PRECOMPRESSED_EXTS.has(ext),
      });
      this.mediaHashToPath.set(hash, zipPath);
      return {
        zipPath,
        slideRelativeTarget: `../media/${fileName}`,
      };
    }

    this.mediaCounter++;
    const base = suggestedBaseName
      ? suggestedBaseName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)
      : `media_${this.mediaCounter}`;
    let fileName = `${base}.${ext}`;
    let zipPath = `ppt/media/${fileName}`;
    while (this.mediaEntries.has(zipPath)) {
      this.mediaCounter++;
      fileName = `${base}_${this.mediaCounter}.${ext}`;
      zipPath = `ppt/media/${fileName}`;
    }
    this.mediaEntries.set(zipPath, {
      zipPath,
      ext,
      bytes,
      storeUncompressed: PRECOMPRESSED_EXTS.has(ext),
    });
    return {
      zipPath,
      slideRelativeTarget: `../media/${fileName}`,
    };
  }

  addChart(chartXml: string): { chartIndex: number; slideRelativeTarget: string } {
    const chartIndex = this.charts.length + 1;
    this.charts.push({ chartIndex, xml: chartXml });
    return {
      chartIndex,
      slideRelativeTarget: `../charts/chart${chartIndex}.xml`,
    };
  }

  addSlide(xml: string, extraRels: SlideRelEntry[]): number {
    const slideIndex = this.slides.length + 1;
    const rels: SlideRelEntry[] = [
      {
        id: 'rId1',
        type: REL_TYPE.SLIDE_LAYOUT,
        target: '../slideLayouts/slideLayout1.xml',
      },
      ...extraRels,
    ];
    this.slides.push({ slideIndex, xml, rels });
    return slideIndex;
  }

  buildZipBytes(): Uint8Array {
    const files: Zippable = {};
    const putXml = (zipPath: string, xml: string): void => {
      files[zipPath] = [strToU8(xml), { level: 6 }];
    };

    const usedExtensions = new Set<string>(['rels', 'xml']);
    for (const m of this.mediaEntries.values()) {
      usedExtensions.add(m.ext);
      files[m.zipPath] = [
        m.bytes,
        { level: m.storeUncompressed ? 0 : 6 },
      ];
    }

    // [Content_Types].xml
    const defaultEntries: string[] = [
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`,
      `<Default Extension="xml" ContentType="application/xml"/>`,
    ];
    for (const ext of usedExtensions) {
      if (ext === 'rels' || ext === 'xml') continue;
      const mime = MIME_BY_EXT[ext] ?? 'application/octet-stream';
      defaultEntries.push(
        `<Default Extension="${escapeXml(ext)}" ContentType="${escapeXml(mime)}"/>`,
      );
    }

    const overrideEntries: string[] = [
      `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>`,
      `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>`,
      `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>`,
      `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`,
      `<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>`,
      `<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>`,
      `<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>`,
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
      `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>`,
    ];

    for (const s of this.slides) {
      overrideEntries.push(
        `<Override PartName="/ppt/slides/slide${s.slideIndex}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
      );
    }
    for (const c of this.charts) {
      overrideEntries.push(
        `<Override PartName="/ppt/charts/chart${c.chartIndex}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
      );
    }

    putXml(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        defaultEntries.join('') +
        overrideEntries.join('') +
        `</Types>`,
    );

    // _rels/.rels
    putXml(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL_TYPE.OFFICE_DOC}" Target="ppt/presentation.xml"/>` +
        `<Relationship Id="rId2" Type="${REL_TYPE.CORE_PROPS}" Target="docProps/core.xml"/>` +
        `<Relationship Id="rId3" Type="${REL_TYPE.EXT_PROPS}" Target="docProps/app.xml"/>` +
        `</Relationships>`,
    );

    // docProps/core.xml & docProps/app.xml
    const nowIso = new Date().toISOString();
    putXml(
      'docProps/core.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
        `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ` +
        `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        `<dc:title>${escapeXml(this.title)}</dc:title>` +
        `<dc:creator>Slivie</dc:creator>` +
        `<cp:lastModifiedBy>Slivie</cp:lastModifiedBy>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>` +
        `<dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>` +
        `</cp:coreProperties>`,
    );

    putXml(
      'docProps/app.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">` +
        `<Application>Slivie Presentation Engine</Application>` +
        `<Slides>${this.slides.length}</Slides>` +
        `</Properties>`,
    );

    // ppt/presentation.xml & ppt/_rels/presentation.xml.rels
    const presRels: string[] = [
      `<Relationship Id="rId1" Type="${REL_TYPE.SLIDE_MASTER}" Target="slideMasters/slideMaster1.xml"/>`,
      `<Relationship Id="rId2" Type="${REL_TYPE.THEME}" Target="theme/theme1.xml"/>`,
      `<Relationship Id="rId3" Type="${REL_TYPE.PRES_PROPS}" Target="presProps.xml"/>`,
      `<Relationship Id="rId4" Type="${REL_TYPE.VIEW_PROPS}" Target="viewProps.xml"/>`,
      `<Relationship Id="rId5" Type="${REL_TYPE.TABLE_STYLES}" Target="tableStyles.xml"/>`,
    ];

    const sldIdLstEntries: string[] = [];
    for (const s of this.slides) {
      const rId = `rId${5 + s.slideIndex}`;
      const slideNumericId = 255 + s.slideIndex;
      presRels.push(
        `<Relationship Id="${rId}" Type="${REL_TYPE.SLIDE}" Target="slides/slide${s.slideIndex}.xml"/>`,
      );
      sldIdLstEntries.push(`<p:sldId id="${slideNumericId}" r:id="${rId}"/>`);
    }

    putXml(
      'ppt/presentation.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
        `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
        `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
        `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
        `<p:sldIdLst>${sldIdLstEntries.join('')}</p:sldIdLst>` +
        `<p:sldSz cx="${this.slideCxEmu}" cy="${this.slideCyEmu}"/>` +
        `<p:notesSz cx="6858000" cy="9144000"/>` +
        `</p:presentation>`,
    );

    putXml(
      'ppt/_rels/presentation.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        presRels.join('') +
        `</Relationships>`,
    );

    putXml(
      'ppt/presProps.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:presentationPr xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`,
    );

    putXml(
      'ppt/viewProps.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:viewPr xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`,
    );

    putXml(
      'ppt/tableStyles.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
    );

    // Minimal compliant Office Theme, SlideMaster & Blank SlideLayout
    putXml('ppt/theme/theme1.xml', buildMinimalThemeXml());
    putXml('ppt/slideMasters/slideMaster1.xml', buildMinimalSlideMasterXml());
    putXml(
      'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL_TYPE.SLIDE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/>` +
        `<Relationship Id="rId2" Type="${REL_TYPE.THEME}" Target="../theme/theme1.xml"/>` +
        `</Relationships>`,
    );
    putXml('ppt/slideLayouts/slideLayout1.xml', buildMinimalBlankLayoutXml());
    putXml(
      'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL_TYPE.SLIDE_MASTER}" Target="../slideMasters/slideMaster1.xml"/>` +
        `</Relationships>`,
    );

    // Slides & per-slide .rels
    for (const s of this.slides) {
      putXml(`ppt/slides/slide${s.slideIndex}.xml`, s.xml);
      const relXml = s.rels
        .map(
          (r) =>
            `<Relationship Id="${escapeXml(r.id)}" Type="${escapeXml(r.type)}" Target="${escapeXml(r.target)}"/>`,
        )
        .join('');
      putXml(
        `ppt/slides/_rels/slide${s.slideIndex}.xml.rels`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          relXml +
          `</Relationships>`,
      );
    }

    // Charts
    for (const c of this.charts) {
      putXml(`ppt/charts/chart${c.chartIndex}.xml`, c.xml);
    }

    return zipSync(files);
  }
}

function buildMinimalThemeXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Slivie Theme">` +
    `<a:themeElements>` +
    `<a:clrScheme name="Slivie">` +
    `<a:dk1><a:srgbClr val="0F172A"/></a:dk1>` +
    `<a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>` +
    `<a:dk2><a:srgbClr val="1E293B"/></a:dk2>` +
    `<a:lt2><a:srgbClr val="F1F5F9"/></a:lt2>` +
    `<a:accent1><a:srgbClr val="3B82F6"/></a:accent1>` +
    `<a:accent2><a:srgbClr val="EC4899"/></a:accent2>` +
    `<a:accent3><a:srgbClr val="10B981"/></a:accent3>` +
    `<a:accent4><a:srgbClr val="A855F7"/></a:accent4>` +
    `<a:accent5><a:srgbClr val="06B6D4"/></a:accent5>` +
    `<a:accent6><a:srgbClr val="F59E0B"/></a:accent6>` +
    `<a:hlink><a:srgbClr val="38BDF8"/></a:hlink>` +
    `<a:folHlink><a:srgbClr val="818CF8"/></a:folHlink>` +
    `</a:clrScheme>` +
    `<a:fontScheme name="Slivie">` +
    `<a:majorFont><a:latin typeface="Segoe UI"/><a:ea typeface="Yu Gothic UI"/><a:cs typeface=""/></a:majorFont>` +
    `<a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface="Yu Gothic UI"/><a:cs typeface=""/></a:minorFont>` +
    `</a:fontScheme>` +
    `<a:fmtScheme name="Slivie">` +
    `<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>` +
    `<a:lnStyleLst><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="38100"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>` +
    `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>` +
    `<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>` +
    `</a:fmtScheme>` +
    `</a:themeElements>` +
    `</a:theme>`
  );
}

function buildMinimalSlideMasterXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
    `<p:cSld>` +
    `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
    `<p:spTree>` +
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    `</p:spTree>` +
    `</p:cSld>` +
    `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
    `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>` +
    `</p:sldMaster>`
  );
}

function buildMinimalBlankLayoutXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">` +
    `<p:cSld name="Blank">` +
    `<p:spTree>` +
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    `</p:cSld>` +
    `</p:sldLayout>`
  );
}
