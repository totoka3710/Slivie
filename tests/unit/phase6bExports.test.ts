// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import {
  createAnimationClip,
  createAudioClip,
  createCameraClip,
  createChartObject,
  createCodeObject,
  createDefaultProject,
  createImageObject,
  createMathObject,
  createShapeObject,
  createTextObject,
  createTrack,
  SlivieProject,
} from '@shared/schema/project';
import {
  buildVideoExportSchedule,
  resolveApArrivalStates,
  resolveModeBIntervals,
} from '@shared/export/exportSchedule';
import { evaluateProjectAtState } from '@shared/evaluator/TimelineEvaluator';
import { importPptxFromFile } from '@main/pptx/pptxImporter';
import { exportPptxModeA } from '@main/pptx/pptxExporterModeA';
import { exportPptxModeB } from '@main/pptx/pptxExporterModeB';
import {
  exportVideoFile,
  mixProjectAudioForSchedule,
  probeMediaFile,
  VideoFrameProvider,
} from '@main/export/videoExporter';
import {
  exportPdfFile,
  exportPngSequence,
} from '@main/export/documentExporter';
import { encodeRgbaToPng, encodeStereoPcmToWav } from '@main/export/pngEncoder';
import { inspectImageDimensions } from '@main/projectIO';

function createSineWavBuffer(
  durationSec: number,
  freqHz = 440,
  sampleRate = 48000,
  amplitude = 0.55,
): Buffer {
  const frames = Math.max(1, Math.round(durationSec * sampleRate));
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const val = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude;
    left[i] = val;
    right[i] = val * 0.8;
  }
  return encodeStereoPcmToWav(left, right, sampleRate);
}

function createSamplePngBytes(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      rgba[idx] = Math.min(255, r + Math.floor((x / Math.max(1, width)) * 40));
      rgba[idx + 1] = Math.min(255, g + Math.floor((y / Math.max(1, height)) * 40));
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
  return encodeRgbaToPng(rgba, width, height, false);
}

/**
 * Deterministic software frame renderer that reflects evaluated object transforms & colors
 * so FFmpeg / PDF / PNG Sequence / Mode B unit tests produce genuine time-varying imagery.
 */
function createDeterministicSoftwareFrameProvider(
  project: SlivieProject,
): VideoFrameProvider & {
  renderFramePng: (params: {
    evalState: Parameters<typeof evaluateProjectAtState>[1];
    width: number;
    height: number;
  }) => Promise<Uint8Array>;
} {
  const renderFrameRgba = async (params: {
    evalState: Parameters<typeof evaluateProjectAtState>[1];
    width: number;
    height: number;
  }): Promise<Uint8Array> => {
    const { evalState, width, height } = params;
    const snap = evaluateProjectAtState(project, evalState);
    const buf = new Uint8Array(width * height * 4);

    // Distinct time-reactive dark gradient backdrop
    const tNorm = Math.max(
      0,
      Math.min(1, evalState.currentTime / Math.max(0.1, project.settings.duration)),
    );
    const bgR = Math.round(18 + tNorm * 40);
    const bgG = Math.round(28 + (1 - tNorm) * 35);
    const bgB = Math.round(58 + tNorm * 50);
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      buf[p] = bgR;
      buf[p + 1] = bgG;
      buf[p + 2] = bgB;
      buf[p + 3] = 255;
    }

    // Draw each active object rectangle scaled into output resolution
    const sx = width / project.settings.width;
    const sy = height / project.settings.height;
    for (const objId of snap.activeObjectIds) {
      const obj = snap.objects[objId];
      if (!obj) continue;
      const cx = obj.transform.x * sx;
      const cy = obj.transform.y * sy;
      const w = Math.max(2, obj.transform.width * obj.transform.scaleX * sx);
      const h = Math.max(2, obj.transform.height * obj.transform.scaleY * sy);
      const x0 = Math.max(0, Math.floor(cx - w * 0.5));
      const x1 = Math.min(width - 1, Math.ceil(cx + w * 0.5));
      const y0 = Math.max(0, Math.floor(cy - h * 0.5));
      const y1 = Math.min(height - 1, Math.ceil(cy + h * 0.5));

      let r = 80;
      let g = 165;
      let b = 250;
      if (obj.material.fill.type === 'solid') {
        const hex = obj.material.fill.color.replace(/^#/, '');
        if (hex.length === 6) {
          r = Number.parseInt(hex.slice(0, 2), 16);
          g = Number.parseInt(hex.slice(2, 4), 16);
          b = Number.parseInt(hex.slice(4, 6), 16);
        }
      }
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const p = (y * width + x) * 4;
          buf[p] = r;
          buf[p + 1] = g;
          buf[p + 2] = b;
          buf[p + 3] = 255;
        }
      }
    }

    return buf;
  };

  return {
    pixelOrigin: 'top-down',
    renderFrameRgba,
    renderFramePng: async (params) => {
      const rgba = await renderFrameRgba(params);
      return encodeRgbaToPng(rgba, params.width, params.height, false);
    },
  };
}

function buildPhase6BTestProject(tempDir: string): {
  project: SlivieProject;
  wavPath: string;
  pngPath: string;
} {
  const project = createDefaultProject('Phase 6B Export Demo');
  project.settings.duration = 4.5;
  project.settings.fps = 30;
  project.settings.background = {
    type: 'linearGradient',
    angle: 135,
    stops: [
      { offset: 0, color: '#0f172a', opacity: 1 },
      { offset: 1, color: '#0e7490', opacity: 1 },
    ],
  };

  // Write real WAV narration and PNG asset to disk
  const wavPath = path.join(tempDir, 'narration.wav');
  fs.writeFileSync(wavPath, createSineWavBuffer(3.0, 440, 48000, 0.6));

  const mutedWavPath = path.join(tempDir, 'muted_track.wav');
  fs.writeFileSync(mutedWavPath, createSineWavBuffer(3.0, 880, 48000, 0.9));

  const pngPath = path.join(tempDir, 'badge.png');
  fs.writeFileSync(pngPath, createSamplePngBytes(96, 96, 220, 60, 120));

  project.assets['ast_wav'] = {
    id: 'ast_wav',
    name: 'narration.wav',
    kind: 'audio',
    relativePath: 'narration.wav',
    absolutePath: wavPath,
    mimeType: 'audio/wav',
    duration: 3.0,
  };
  project.assets['ast_wav_muted'] = {
    id: 'ast_wav_muted',
    name: 'muted_track.wav',
    kind: 'audio',
    relativePath: 'muted_track.wav',
    absolutePath: mutedWavPath,
    mimeType: 'audio/wav',
    duration: 3.0,
  };
  project.assets['ast_img'] = {
    id: 'ast_img',
    name: 'badge.png',
    kind: 'image',
    relativePath: 'badge.png',
    absolutePath: pngPath,
    mimeType: 'image/png',
    width: 96,
    height: 96,
  };

  const trackCam = createTrack({ id: 'trk_cam', name: 'Camera Track' });
  const trackAudio = createTrack({ id: 'trk_aud', name: 'Audio Track' });
  const trackAudioMuted = createTrack({ id: 'trk_aud_muted', name: 'Muted Track' });
  trackAudioMuted.muted = true;
  project.tracks.push(trackCam, trackAudio, trackAudioMuted);

  // Camera 2: panned +200px right and zoomed in 2x (z=500 vs default z=1000)
  project.cameras['cam_zoom'] = {
    ...project.cameras['cam_main'],
    id: 'cam_zoom',
    name: 'Zoomed Camera',
    x: 960 + 200,
    y: 540,
    z: 500,
  };

  // Objects:
  // 1. Vibrant underlying shape behind glass
  const bgOrb = createShapeObject({
    id: 'obj_bg_orb',
    name: 'Background Orb',
    primitive: 'ellipse',
    x: 620,
    y: 540,
    width: 300,
    height: 300,
    color: '#ef4444',
    glassEnabled: false,
  });

  // 2. Liquid Glass shape moving from left (AP 1) -> right (AP 2 -> AP 3)
  const glassCard = createShapeObject({
    id: 'obj_glass_card',
    name: 'Liquid Glass Card',
    primitive: 'roundedRect',
    x: 620,
    y: 540,
    width: 420,
    height: 260,
    color: '#ffffff',
    glassEnabled: true,
  });
  glassCard.material.fill = { type: 'solid', color: '#ffffff', opacity: 0.22 };
  glassCard.material.glass.backdropBlur = 24;

  // 3. Liquid Glass editable TextObject
  const titleText = createTextObject({
    id: 'obj_title_text',
    name: 'Hero Title',
    content: 'Slivie Phase 6B',
    x: 960,
    y: 220,
    width: 720,
    height: 120,
    fontSize: 56,
    color: '#f8fafc',
  });
  titleText.material.glass.enabled = true;
  titleText.material.glass.backdropBlur = 18;
  titleText.material.fill = { type: 'solid', color: '#38bdf8', opacity: 0.18 };

  // 4. HUD fixed badge (must NOT shift or scale when camera zooms/pans!)
  const hudBadge = createShapeObject({
    id: 'obj_hud_badge',
    name: 'HUD Header Badge',
    primitive: 'roundedRect',
    x: 200,
    y: 80,
    width: 240,
    height: 60,
    color: '#10b981',
    glassEnabled: false,
  });
  hudBadge.space = 'hud';

  // 5. MathObject, CodeObject, ChartObject & ImageObject
  const mathObj = createMathObject({
    id: 'obj_math',
    name: 'Euler Equation',
    latex: '\\frac{a+b}{2}',
    x: 1450,
    y: 260,
    width: 340,
    height: 120,
    color: '#f8fafc',
  });

  const codeObj = createCodeObject({
    id: 'obj_code',
    name: 'Code Sample',
    code: 'const mode = "Mode A";\nconsole.log(mode);',
    x: 1450,
    y: 540,
    width: 380,
    height: 160,
  });

  const chartObj = createChartObject({
    id: 'obj_chart',
    name: 'Revenue Chart',
    chartType: 'bar_vertical',
    x: 1450,
    y: 820,
    width: 420,
    height: 220,
  });

  const imgObj = createImageObject({
    id: 'obj_img',
    name: 'Logo Badge',
    assetId: 'ast_img',
    x: 220,
    y: 860,
    width: 120,
    height: 120,
  });

  const allObjs = [
    bgOrb,
    glassCard,
    titleText,
    hudBadge,
    mathObj,
    codeObj,
    chartObj,
    imgObj,
  ];
  for (const o of allObjs) {
    project.objects[o.id] = o;
  }

  // Place ObjectClips across full duration with proper Z-order (Track 1 foreground -> Track 3 background)
  const trackAssign: Array<[string, string]> = [
    ['obj_bg_orb', 'trk_3'],
    ['obj_glass_card', 'trk_2'],
    ['obj_title_text', 'trk_1'],
    ['obj_hud_badge', 'trk_1'],
    ['obj_math', 'trk_2'],
    ['obj_code', 'trk_2'],
    ['obj_chart', 'trk_2'],
    ['obj_img', 'trk_2'],
  ];
  for (const [oid, tid] of trackAssign) {
    const cid = `ocl_${oid}`;
    project.clips[cid] = {
      id: cid,
      kind: 'object',
      trackId: tid,
      objectId: oid,
      startTime: 0,
      duration: 4.5,
    };
  }

  // To Animation moving glassCard between AP 1 (t=1.0) and AP 3 (t=4.0)
  const moveAnim = createAnimationClip({
    id: 'anm_move_card',
    name: 'Move Glass Card',
    trackId: 'trk_1',
    targetObjectIds: ['obj_glass_card'],
    startTime: 2.5,
    duration: 1.5,
    interpolationMode: 'to',
    channels: [
      {
        property: 'transform.x',
        keyframes: [
          {
            id: 'kf_x0',
            offset: 0,
            value: 620,
            fromCurrent: true,
            easing: { preset: 'easeInOut', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
          },
          {
            id: 'kf_x1',
            offset: 1,
            value: 1120,
            easing: { preset: 'easeInOut', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
          },
        ],
      },
    ],
  });
  project.clips[moveAnim.id] = moveAnim;

  // Camera clips: Main camera at AP 1 (0..1.5), Zoomed camera at AP 2 (1.5..3.0), Main camera at AP 3 (3.0..4.5)
  const camClip1 = createCameraClip({
    id: 'ccl_1',
    trackId: 'trk_cam',
    cameraId: 'cam_main',
    startTime: 0,
    duration: 1.5,
    transitionType: 'cut',
    transitionDuration: 0,
  });
  const camClip2 = createCameraClip({
    id: 'ccl_2',
    trackId: 'trk_cam',
    cameraId: 'cam_zoom',
    startTime: 1.5,
    duration: 1.5,
    transitionType: 'spatial3d',
    transitionDuration: 0.5,
  });
  const camClip3 = createCameraClip({
    id: 'ccl_3',
    trackId: 'trk_cam',
    cameraId: 'cam_main',
    startTime: 3.0,
    duration: 1.5,
    transitionType: 'spatial3d',
    transitionDuration: 0.5,
  });
  project.clips[camClip1.id] = camClip1;
  project.clips[camClip2.id] = camClip2;
  project.clips[camClip3.id] = camClip3;

  // Audio clips (one audible, one on muted track)
  const aud1 = createAudioClip({
    id: 'acl_1',
    trackId: 'trk_aud',
    assetId: 'ast_wav',
    startTime: 0.2,
    duration: 2.8,
    gain: 0.9,
    fadeInDuration: 0.1,
    fadeOutDuration: 0.1,
  });
  const audMuted = createAudioClip({
    id: 'acl_muted',
    trackId: 'trk_aud_muted',
    assetId: 'ast_wav_muted',
    startTime: 0,
    duration: 2.0,
    gain: 1.0,
  });
  project.clips[aud1.id] = aud1;
  project.clips[audMuted.id] = audMuted;

  // 3 Action Points (SPEC §8.2 & §8.3)
  project.actionPoints = [
    {
      id: 'ap_1',
      name: 'AP 1 Intro',
      time: 1.0,
      exportHoldSeconds: 0.8,
      exportLoopCycles: 1,
    },
    {
      id: 'ap_2',
      name: 'AP 2 Zoom',
      time: 2.5,
      exportHoldSeconds: 0.6,
      exportLoopCycles: 2,
      loopRegion: {
        enabled: true,
        startTime: 2.0,
        endTime: 2.5,
        releaseMode: 'immediateDynamic',
      },
    },
    {
      id: 'ap_3',
      name: 'AP 3 Finale',
      time: 4.0,
      exportHoldSeconds: 0.5,
      exportLoopCycles: 1,
    },
  ];

  return { project, wavPath, pngPath };
}

describe('Phase 6B: Dual-Mode .pptx Export, MP4/WebM Video (ffprobe), Offline Audio, PDF & PNG Sequence', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-unit-p6b-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('exports Mode A .pptx with Baked-Blur Liquid Glass PNGs, Morph (<p159:morph>, !!, a16:creationId), Camera Inverse Transform (World vs HUD), and re-imports cleanly via importPptxFromFile', async () => {
    const { project } = buildPhase6BTestProject(tempDir);
    const outPath = path.join(tempDir, 'mode_a_baked.pptx');

    const res = await exportPptxModeA({
      jobId: 'job_mode_a_baked',
      project,
      outputPath: outPath,
      options: {
        glassStrategy: 'baked-blur',
        morphDurationSeconds: 0.85,
        includeAudio: true,
      },
    });

    expect(res.canceled).toBe(false);
    expect(res.error).toBeUndefined();
    expect(res.slideCount).toBe(3);
    expect(res.glassStrategy).toBe('baked-blur');
    expect(fs.existsSync(outPath)).toBe(true);

    // Inspect OOXML package structure directly
    const unzipped = unzipSync(new Uint8Array(fs.readFileSync(outPath)));
    const entryKeys = Object.keys(unzipped);

    // 1. Strictly 3 AP arrival slides (no 0-second auto-advance slides!)
    const slideXmlPaths = entryKeys.filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k));
    expect(slideXmlPaths).toHaveLength(3);

    const slide1Xml = strFromU8(unzipped['ppt/slides/slide1.xml']);
    const slide2Xml = strFromU8(unzipped['ppt/slides/slide2.xml']);
    const slide3Xml = strFromU8(unzipped['ppt/slides/slide3.xml']);

    // 2. <p159:morph> on Slide 2 & Slide 3 (not on Slide 1), zero advClick="0"
    expect(slide1Xml).not.toContain('p159:morph');
    expect(slide2Xml).toContain('<p159:morph option="byObject"/>');
    expect(slide3Xml).toContain('<p159:morph option="byObject"/>');
    expect(slide2Xml).not.toContain('advClick="0"');
    expect(slide3Xml).not.toContain('advClick="0"');

    // 3. `!!` naming AND identical `<a16:creationId>` across Slide 1 & Slide 2
    expect(slide1Xml).toContain('name="!!Liquid Glass Card__glass_card"');
    expect(slide2Xml).toContain('name="!!Liquid Glass Card__glass_card"');
    const cidRegex = /name="!!Liquid Glass Card__glass_card"><a:extLst>[\s\S]*?<a16:creationId[^>]*id="(\{[0-9A-F-]+\})"/;
    const cid1 = cidRegex.exec(slide1Xml)?.[1];
    const cid2 = cidRegex.exec(slide2Xml)?.[1];
    expect(cid1).toBeTruthy();
    expect(cid1).toBe(cid2);

    // 4. Baked-blur glass PNGs generated & embedded (valid PNG header + non-trivial bytes)
    const bakedGlassMedia = entryKeys.filter((k) => /^ppt\/media\/glass_s\d+_.*\.png$/.test(k));
    expect(bakedGlassMedia.length).toBeGreaterThanOrEqual(6); // 2 glass objects × 3 slides
    for (const gm of bakedGlassMedia) {
      const pngBytes = unzipped[gm];
      expect(pngBytes.byteLength).toBeGreaterThan(200);
      expect(pngBytes[0]).toBe(0x89);
      expect(pngBytes[1]).toBe(0x50);
      expect(pngBytes[2]).toBe(0x4e);
      expect(pngBytes[3]).toBe(0x47);
    }
    // Editable text remains a real <p:txBody> even with baked glass behind it!
    expect(slide1Xml).toContain('<a:t>Slivie Phase 6B</a:t>');

    // 5. Camera inverse transform check:
    // On Slide 2, cam_zoom is at z=500 (2x zoom) & x=960+200 (pan right -> world objects shift left & grow 2x!)
    // Meanwhile HUD badge stays identical in position & size!
    const extractBoxEmu = (xml: string, nameFragment: string) => {
      const idx = xml.indexOf(nameFragment);
      expect(idx).toBeGreaterThan(-1);
      const snippet = xml.slice(idx, idx + 900);
      const offM = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(snippet);
      const extM = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(snippet);
      return {
        x: Number(offM?.[1] ?? 0),
        y: Number(offM?.[2] ?? 0),
        cx: Number(extM?.[1] ?? 0),
        cy: Number(extM?.[2] ?? 0),
      };
    };

    const cardS1 = extractBoxEmu(slide1Xml, '!!Liquid Glass Card__');
    const cardS2 = extractBoxEmu(slide2Xml, '!!Liquid Glass Card__');
    expect(cardS2.cx).toBeGreaterThan(cardS1.cx * 1.85);
    expect(cardS2.cy).toBeGreaterThan(cardS1.cy * 1.85);
    expect(cardS2.x).toBeLessThan(cardS1.x); // Camera panned right -> object projected left!

    const hudS1 = extractBoxEmu(slide1Xml, '!!HUD Header Badge__');
    const hudS2 = extractBoxEmu(slide2Xml, '!!HUD Header Badge__');
    expect(Math.abs(hudS2.x - hudS1.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(hudS2.cx - hudS1.cx)).toBeLessThanOrEqual(1);

    // 6. Round-trip verification with Phase 6A `importPptxFromFile`!
    const reimported = importPptxFromFile(outPath, {
      extractMediaDir: path.join(tempDir, 'reimport_baked_media'),
    });
    expect(reimported.report.slideCount).toBe(3);
    expect(reimported.report.actionPointCount).toBe(3);
    expect(reimported.report.autoAdvanceSlideCount).toBe(0);
    expect(reimported.report.morphTransitionSlideCount).toBe(2);
    expect(reimported.report.unifiedMorphObjectCount).toBeGreaterThanOrEqual(4);
    expect(
      Object.values(reimported.project.objects).some(
        (o) => o.type === 'text' && o.content.includes('Slivie Phase 6B'),
      ),
    ).toBe(true);
    expect(
      Object.values(reimported.project.objects).some((o) => o.type === 'chart'),
    ).toBe(true);
    expect(
      Object.values(reimported.project.objects).some((o) => o.type === 'math'),
    ).toBe(true);
  });

  it('exports Mode A .pptx with Simple Translucent Glass strategy (zero glass PNGs, native OOXML alpha shapes) and re-imports cleanly', async () => {
    const { project } = buildPhase6BTestProject(tempDir);
    const outPath = path.join(tempDir, 'mode_a_translucent.pptx');

    const res = await exportPptxModeA({
      jobId: 'job_mode_a_translucent',
      project,
      outputPath: outPath,
      options: {
        glassStrategy: 'simple-translucent',
        includeAudio: false,
      },
    });

    expect(res.canceled).toBe(false);
    expect(res.error).toBeUndefined();
    expect(res.slideCount).toBe(3);
    expect(res.glassStrategy).toBe('simple-translucent');

    const unzipped = unzipSync(new Uint8Array(fs.readFileSync(outPath)));
    const bakedGlassMedia = Object.keys(unzipped).filter((k) =>
      /^ppt\/media\/glass_s\d+_.*\.png$/.test(k),
    );
    expect(bakedGlassMedia).toHaveLength(0);

    const slide1Xml = strFromU8(unzipped['ppt/slides/slide1.xml']);
    const cardIdx = slide1Xml.indexOf('!!Liquid Glass Card__');
    expect(cardIdx).toBeGreaterThan(-1);
    const cardXml = slide1Xml.slice(cardIdx, cardIdx + 1200);
    expect(cardXml).toContain('<a:solidFill>');
    expect(cardXml).toContain('<a:alpha val="');
    expect(cardXml).not.toContain('<a:blipFill');

    // Re-import verifies glass card returns as native editable ShapeObject with translucent alpha
    const reimported = importPptxFromFile(outPath, {
      extractMediaDir: path.join(tempDir, 'reimport_translucent_media'),
    });
    expect(reimported.report.slideCount).toBe(3);
    expect(reimported.report.morphTransitionSlideCount).toBe(2);
    const glassShape = Object.values(reimported.project.objects).find(
      (o) => o.name.includes('Liquid Glass Card') && o.type === 'shape',
    );
    expect(glassShape).toBeDefined();
    expect(glassShape?.material.fill.type).toBe('solid');
    if (glassShape?.material.fill.type === 'solid') {
      expect(glassShape.material.fill.opacity).toBeLessThan(0.85);
      expect(glassShape.material.fill.opacity).toBeGreaterThan(0.15);
    }
  });

  it('exports Mode B .pptx (full-slide auto-play H.264/AAC MP4 per AP interval), probes embedded MP4 via ffprobe, and re-imports via importPptxFromFile', async () => {
    const { project } = buildPhase6BTestProject(tempDir);
    // Keep 2 crisp AP intervals for fast unit encoding
    project.actionPoints = project.actionPoints.slice(0, 2);
    project.settings.duration = 2.5;
    const outPath = path.join(tempDir, 'mode_b_video.pptx');

    const intervals = resolveModeBIntervals(project);
    expect(intervals).toHaveLength(2);
    expect(intervals[0].outputDuration).toBeCloseTo(1.0, 2);
    expect(intervals[1].outputDuration).toBeCloseTo(1.5, 2);

    const res = await exportPptxModeB({
      jobId: 'job_mode_b',
      project,
      outputPath: outPath,
      options: {
        width: 320,
        height: 180,
        fps: 15,
        includeAudio: true,
        autoPlay: true,
      },
      frameProvider: createDeterministicSoftwareFrameProvider(project),
    });

    expect(res.canceled).toBe(false);
    expect(res.error).toBeUndefined();
    expect(res.slideCount).toBe(2);
    expect(res.hasAudio).toBe(true);
    expect(fs.existsSync(outPath)).toBe(true);

    const unzipped = unzipSync(new Uint8Array(fs.readFileSync(outPath)));
    expect(unzipped['ppt/media/slide_video_1.mp4']).toBeDefined();
    expect(unzipped['ppt/media/slide_video_2.mp4']).toBeDefined();
    expect(unzipped['ppt/media/slide_poster_1.png']).toBeDefined();

    const slide1Xml = strFromU8(unzipped['ppt/slides/slide1.xml']);
    expect(slide1Xml).toContain('<a:videoFile r:link="rId2"/>');
    expect(slide1Xml).toContain('<p14:media');
    expect(slide1Xml).toContain('cmd="playFrom(0.0)"');
    expect(slide1Xml).toContain('showWhenStopped="1"');
    expect(slide1Xml).toContain('<a:off x="0" y="0"/><a:ext cx="12192000" cy="6858000"/>');

    // Probe extracted slide_video_1.mp4 via ffprobe-static
    const extractedMp4 = path.join(tempDir, 'extracted_slide1.mp4');
    fs.writeFileSync(extractedMp4, unzipped['ppt/media/slide_video_1.mp4']);
    const probe = await probeMediaFile(extractedMp4);
    expect(probe.videoStream?.codecName).toBe('h264');
    expect(probe.videoStream?.width).toBe(320);
    expect(probe.videoStream?.height).toBe(180);
    expect(probe.videoStream?.fps).toBeCloseTo(15, 0);
    expect(probe.durationSeconds).toBeGreaterThan(0.85);
    expect(probe.audioStream?.codecName).toBe('aac');

    // Re-import Mode B .pptx with Phase 6A importer -> restores VideoObject per slide!
    const reimported = importPptxFromFile(outPath, {
      extractMediaDir: path.join(tempDir, 'reimport_modeb_media'),
    });
    expect(reimported.report.slideCount).toBe(2);
    const importedVideos = Object.values(reimported.project.objects).filter(
      (o) => o.type === 'video',
    );
    expect(importedVideos.length).toBeGreaterThanOrEqual(2);
  }, 30000);

  it('exports MP4 (H.264/AAC) & WebM (VP9/Opus) reflecting per-AP hold/loopCycles & uniform-override with offline mixed audio, verified via ffprobe-static, and supports clean AbortSignal cancellation', async () => {
    const { project } = buildPhase6BTestProject(tempDir);
    project.settings.duration = 3.0;
    // AP 1 @ t=1.0 (static hold 0.8s), AP 2 @ t=2.5 (Method ② loop [2.0..2.5] × 2 cycles = 1.0s)
    // Total expected duration = 3.0 + 0.8 + 1.0 = 4.8s!
    project.actionPoints = [
      {
        id: 'ap_1',
        name: 'AP 1',
        time: 1.0,
        exportHoldSeconds: 0.8,
        exportLoopCycles: 1,
      },
      {
        id: 'ap_2',
        name: 'AP 2 Loop',
        time: 2.5,
        exportHoldSeconds: 0.5,
        exportLoopCycles: 2,
        loopRegion: {
          enabled: true,
          startTime: 2.0,
          endTime: 2.5,
          releaseMode: 'immediateDynamic',
        },
      },
    ];

    const schedPerAp = buildVideoExportSchedule(project, {
      fps: 30,
      apTimingMode: 'per-ap',
    });
    expect(schedPerAp.totalDurationSeconds).toBeCloseTo(4.8, 2);
    expect(schedPerAp.totalFrames).toBe(144);

    // Offline audio mixer honors track mute (muted track ignored, audible track mixed)
    const audioMix = mixProjectAudioForSchedule({
      project,
      segments: schedPerAp.segments,
      totalDurationSeconds: schedPerAp.totalDurationSeconds,
    });
    expect(audioMix.hasAudibleAudio).toBe(true);
    expect(audioMix.peakAmplitude).toBeGreaterThan(0.2);

    // 1. MP4 Export (per-AP hold + Method ② loop cycles + AAC audio)
    const mp4Path = path.join(tempDir, 'out_video.mp4');
    const mp4Res = await exportVideoFile({
      jobId: 'job_mp4',
      project,
      outputPath: mp4Path,
      options: {
        format: 'mp4',
        width: 320,
        height: 180,
        fps: 30,
        includeAudio: true,
        apTimingMode: 'per-ap',
      },
      frameProvider: createDeterministicSoftwareFrameProvider(project),
    });

    expect(mp4Res.canceled).toBe(false);
    expect(mp4Res.error).toBeUndefined();
    expect(mp4Res.hasAudio).toBe(true);

    const mp4Probe = await probeMediaFile(mp4Path);
    expect(mp4Probe.videoStream?.codecName).toBe('h264');
    expect(mp4Probe.videoStream?.width).toBe(320);
    expect(mp4Probe.videoStream?.height).toBe(180);
    expect(mp4Probe.videoStream?.fps).toBeCloseTo(30, 0);
    expect(mp4Probe.durationSeconds).toBeGreaterThan(4.5);
    expect(mp4Probe.durationSeconds).toBeLessThan(5.2);
    expect(mp4Probe.audioStream?.codecName).toBe('aac');
    expect(mp4Probe.audioStream?.channels).toBe(2);
    expect(mp4Probe.audioStream?.sampleRate).toBe(48000);

    // 2. WebM Export (VP9/Opus) with Uniform Override (hold=0.4s, loopCycles=1 -> 3.0 + 0.4 + 0.5 = 3.9s)
    const webmPath = path.join(tempDir, 'out_video.webm');
    const webmRes = await exportVideoFile({
      jobId: 'job_webm',
      project,
      outputPath: webmPath,
      options: {
        format: 'webm',
        width: 320,
        height: 180,
        fps: 15,
        includeAudio: true,
        apTimingMode: 'uniform-override',
        uniformHoldSeconds: 0.4,
        uniformLoopCycles: 1,
      },
      frameProvider: createDeterministicSoftwareFrameProvider(project),
    });

    expect(webmRes.canceled).toBe(false);
    expect(webmRes.error).toBeUndefined();
    expect(webmRes.hasAudio).toBe(true);

    const webmProbe = await probeMediaFile(webmPath);
    expect(webmProbe.videoStream?.codecName).toBe('vp9');
    expect(webmProbe.videoStream?.width).toBe(320);
    expect(webmProbe.videoStream?.height).toBe(180);
    expect(webmProbe.durationSeconds).toBeGreaterThan(3.6);
    expect(webmProbe.durationSeconds).toBeLessThan(4.3);
    expect(webmProbe.audioStream?.codecName).toBe('opus');

    // 3. Cancellation check: abort after 5 frames -> returns canceled=true and removes partial file
    const cancelPath = path.join(tempDir, 'canceled.mp4');
    const abortCtrl = new AbortController();
    let renderedCount = 0;
    const baseProvider = createDeterministicSoftwareFrameProvider(project);
    const cancelRes = await exportVideoFile({
      jobId: 'job_cancel',
      project,
      outputPath: cancelPath,
      options: {
        format: 'mp4',
        width: 320,
        height: 180,
        fps: 30,
        includeAudio: false,
        apTimingMode: 'per-ap',
      },
      frameProvider: {
        pixelOrigin: baseProvider.pixelOrigin,
        renderFrameRgba: async (p) => {
          renderedCount++;
          if (renderedCount >= 5) {
            abortCtrl.abort();
          }
          return baseProvider.renderFrameRgba(p);
        },
      },
      signal: abortCtrl.signal,
    });
    expect(cancelRes.canceled).toBe(true);
    expect(renderedCount).toBeLessThan(20);

    // 4. Full-HD 1920x1080 @ 60fps MP4 probe verification (SPEC.md §8.3)
    const fhdProject = createDefaultProject('FHD 60fps Check');
    fhdProject.settings.duration = 0.2;
    fhdProject.settings.fps = 60;
    fhdProject.actionPoints = [];
    const fhdPath = path.join(tempDir, 'fhd_60fps.mp4');
    const fhdRes = await exportVideoFile({
      jobId: 'job_fhd_60',
      project: fhdProject,
      outputPath: fhdPath,
      options: {
        format: 'mp4',
        width: 1920,
        height: 1080,
        fps: 60,
        includeAudio: false,
        apTimingMode: 'per-ap',
      },
      frameProvider: createDeterministicSoftwareFrameProvider(fhdProject),
    });
    expect(fhdRes.error).toBeUndefined();
    const fhdProbe = await probeMediaFile(fhdPath);
    expect(fhdProbe.videoStream?.codecName).toBe('h264');
    expect(fhdProbe.videoStream?.width).toBe(1920);
    expect(fhdProbe.videoStream?.height).toBe(1080);
    expect(fhdProbe.videoStream?.fps).toBeCloseTo(60, 0);
  }, 40000);

  it('exports PDF (via pdf-lib) and PNG Sequence for each AP arrival state with verified page count, point size, and distinct PNG images', async () => {
    const { project } = buildPhase6BTestProject(tempDir);
    const states = resolveApArrivalStates(project);
    expect(states).toHaveLength(3);

    const frameProvider = createDeterministicSoftwareFrameProvider(project);

    // 1. PDF Export
    const pdfPath = path.join(tempDir, 'handout.pdf');
    const pdfRes = await exportPdfFile({
      jobId: 'job_pdf',
      project,
      outputPath: pdfPath,
      options: { width: 640, height: 360 },
      frameProvider,
    });

    expect(pdfRes.canceled).toBe(false);
    expect(pdfRes.error).toBeUndefined();
    expect(pdfRes.slideCount).toBe(3);
    expect(fs.existsSync(pdfPath)).toBe(true);

    const loadedPdf = await PDFDocument.load(fs.readFileSync(pdfPath));
    expect(loadedPdf.getPageCount()).toBe(3);
    const p0 = loadedPdf.getPage(0).getSize();
    expect(p0.width).toBeCloseTo(320, 1);
    expect(p0.height).toBeCloseTo(180, 1);

    // 2. PNG Sequence Export
    const pngDir = path.join(tempDir, 'png_seq');
    const pngRes = await exportPngSequence({
      jobId: 'job_png',
      project,
      outputDir: pngDir,
      options: { width: 640, height: 360, filePrefix: 'deck' },
      frameProvider,
    });

    expect(pngRes.canceled).toBe(false);
    expect(pngRes.error).toBeUndefined();
    expect(pngRes.slideCount).toBe(3);
    expect(pngRes.outputFiles).toHaveLength(3);

    const fileBuffers = (pngRes.outputFiles ?? []).map((fp) => {
      expect(fs.existsSync(fp)).toBe(true);
      const buf = fs.readFileSync(fp);
      const dims = inspectImageDimensions(buf, 'image/png');
      expect(dims).toEqual({ width: 640, height: 360 });
      return buf;
    });

    // Slide 1 (t=1.0) and Slide 3 (t=4.0, moved card + changed bg) must be distinct non-blank PNGs
    expect(Buffer.compare(fileBuffers[0], fileBuffers[2])).not.toBe(0);
  });
});
