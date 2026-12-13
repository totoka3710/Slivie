import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  ElectronApplication,
  expect,
  test,
} from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import {
  createAnimationClip,
  createAudioClip,
  createCameraClip,
  createDefaultProject,
  createShapeObject,
  createTextObject,
  createTrack,
  SlivieProject,
} from '@shared/schema/project';
import { encodeStereoPcmToWav } from '@main/export/pngEncoder';
import { probeMediaFile } from '@main/export/videoExporter';
import { importPptxFromFile } from '@main/pptx/pptxImporter';
import { inspectImageDimensions } from '@main/projectIO';

function createE2ESineWav(durationSec: number, freqHz = 440): Buffer {
  const sr = 48000;
  const n = Math.max(1, Math.round(durationSec * sr));
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = Math.sin((2 * Math.PI * freqHz * i) / sr) * 0.55;
    l[i] = s;
    r[i] = s;
  }
  return encodeStereoPcmToWav(l, r, sr);
}

function buildE2EExportProjectFile(tempDir: string): {
  slvPath: string;
  project: SlivieProject;
} {
  const project = createDefaultProject('Slivie Phase 6B E2E');
  project.settings.duration = 2.6;
  project.settings.fps = 30;
  project.settings.background = {
    type: 'linearGradient',
    angle: 135,
    stops: [
      { offset: 0, color: '#0f172a', opacity: 1 },
      { offset: 1, color: '#0ea5e9', opacity: 1 },
    ],
  };

  const wavPath = path.join(tempDir, 'voiceover.wav');
  fs.writeFileSync(wavPath, createE2ESineWav(2.4, 523.25));
  project.assets['ast_e2e_wav'] = {
    id: 'ast_e2e_wav',
    name: 'voiceover.wav',
    kind: 'audio',
    relativePath: 'voiceover.wav',
    absolutePath: wavPath,
    mimeType: 'audio/wav',
    duration: 2.4,
  };

  const trkCam = createTrack({ id: 'trk_e2e_cam', name: 'Camera' });
  const trkAud = createTrack({ id: 'trk_e2e_aud', name: 'Audio' });
  project.tracks.push(trkCam, trkAud);

  // Camera 2 zooms in 2x and pans +180px right on AP 2
  project.cameras['cam_closeup'] = {
    ...project.cameras['cam_main'],
    id: 'cam_closeup',
    name: 'Close-Up',
    x: 960 + 180,
    y: 540,
    z: 500,
  };

  // Bright red/amber orb behind the Liquid Glass card
  const bgOrb = createShapeObject({
    id: 'obj_e2e_orb',
    name: 'Crimson Orb',
    primitive: 'ellipse',
    x: 680,
    y: 540,
    width: 360,
    height: 360,
    color: '#ef4444',
    glassEnabled: false,
  });

  // Liquid Glass rounded card moving between AP 1 and AP 2
  const glassCard = createShapeObject({
    id: 'obj_e2e_glass',
    name: 'Hero Glass Panel',
    primitive: 'roundedRect',
    x: 680,
    y: 540,
    width: 460,
    height: 280,
    color: '#ffffff',
    glassEnabled: true,
  });
  glassCard.material.fill = { type: 'solid', color: '#ffffff', opacity: 0.2 };
  glassCard.material.glass.backdropBlur = 26;
  glassCard.material.glass.refractionStrength = 0.55;

  // Editable Title Text
  const titleObj = createTextObject({
    id: 'obj_e2e_title',
    name: 'Slide Heading',
    content: 'Liquid Glass Presentation',
    x: 960,
    y: 200,
    width: 780,
    height: 110,
    fontSize: 54,
    color: '#f8fafc',
  });

  // HUD Header Badge (stays fixed regardless of camera zoom)
  const hudObj = createShapeObject({
    id: 'obj_e2e_hud',
    name: 'HUD Corner Badge',
    primitive: 'roundedRect',
    x: 200,
    y: 90,
    width: 240,
    height: 60,
    color: '#10b981',
    glassEnabled: false,
  });
  hudObj.space = 'hud';

  for (const o of [bgOrb, glassCard, titleObj, hudObj]) {
    project.objects[o.id] = o;
  }

  project.clips['ocl_orb'] = {
    id: 'ocl_orb',
    kind: 'object',
    trackId: 'trk_3',
    objectId: 'obj_e2e_orb',
    startTime: 0,
    duration: 2.6,
  };
  project.clips['ocl_glass'] = {
    id: 'ocl_glass',
    kind: 'object',
    trackId: 'trk_2',
    objectId: 'obj_e2e_glass',
    startTime: 0,
    duration: 2.6,
  };
  project.clips['ocl_title'] = {
    id: 'ocl_title',
    kind: 'object',
    trackId: 'trk_1',
    objectId: 'obj_e2e_title',
    startTime: 0,
    duration: 2.6,
  };
  project.clips['ocl_hud'] = {
    id: 'ocl_hud',
    kind: 'object',
    trackId: 'trk_1',
    objectId: 'obj_e2e_hud',
    startTime: 0,
    duration: 2.6,
  };

  project.clips['anm_slide_glass'] = createAnimationClip({
    id: 'anm_slide_glass',
    name: 'Move Glass Panel',
    trackId: 'trk_1',
    targetObjectIds: ['obj_e2e_glass'],
    startTime: 1.0,
    duration: 1.2,
    interpolationMode: 'to',
    channels: [
      {
        property: 'transform.x',
        keyframes: [
          {
            id: 'kf_e2e_x0',
            offset: 0,
            value: 680,
            fromCurrent: true,
            easing: { preset: 'easeInOut', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
          },
          {
            id: 'kf_e2e_x1',
            offset: 1,
            value: 1180,
            easing: { preset: 'easeInOut', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
          },
        ],
      },
    ],
  });

  project.clips['ccl_e2e_1'] = createCameraClip({
    id: 'ccl_e2e_1',
    trackId: 'trk_e2e_cam',
    cameraId: 'cam_main',
    startTime: 0,
    duration: 1.1,
    transitionType: 'cut',
    transitionDuration: 0,
  });
  project.clips['ccl_e2e_2'] = createCameraClip({
    id: 'ccl_e2e_2',
    trackId: 'trk_e2e_cam',
    cameraId: 'cam_closeup',
    startTime: 1.1,
    duration: 1.5,
    transitionType: 'spatial3d',
    transitionDuration: 0.6,
  });

  project.clips['acl_e2e_voice'] = createAudioClip({
    id: 'acl_e2e_voice',
    trackId: 'trk_e2e_aud',
    assetId: 'ast_e2e_wav',
    startTime: 0.1,
    duration: 2.3,
    gain: 0.9,
  });

  project.actionPoints = [
    {
      id: 'ap_e2e_1',
      name: 'AP 1 Overview',
      time: 0.9,
      exportHoldSeconds: 0.5,
      exportLoopCycles: 1,
    },
    {
      id: 'ap_e2e_2',
      name: 'AP 2 Detail',
      time: 2.2,
      exportHoldSeconds: 0.4,
      exportLoopCycles: 1,
    },
  ];

  const slvPath = path.join(tempDir, 'phase6b_e2e.slv');
  fs.writeFileSync(slvPath, JSON.stringify(project, null, 2), 'utf8');
  return { slvPath, project };
}

test.describe('Phase 6B Electron App: Dual-Mode PPTX Export, MP4/WebM Video (ffprobe), PDF, PNG Sequence & Export Modal UI', () => {
  let app: ElectronApplication;
  let tempDir: string;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p6b-'));
    const cleanEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') {
        cleanEnv[k] = v;
      }
    }
    app = await electron.launch({
      args: [
        path.resolve(__dirname, '../../out/main/index.js'),
        `--user-data-dir=${path.join(tempDir, 'electron-user-data')}`,
      ],
      env: cleanEnv,
    });
  });

  test.afterEach(async () => {
    if (app) {
      await app.close();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('exports Mode A .pptx (both GPU Baked-Blur PNG and Simple Translucent) & Mode B .pptx via Export Dialog UI and validates OOXML, ffprobe MP4 streams, and Phase 6A re-import', async () => {
    test.setTimeout(90000);
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    const { slvPath } = buildE2EExportProjectFile(tempDir);

    // Open crafted 2-AP Liquid Glass + Camera Zoom + Audio project via real Open button IPC
    await app.evaluate(async ({ dialog }, targetFile) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [targetFile],
      })) as typeof dialog.showOpenDialog;
    }, slvPath);
    await mainWin.getByTestId('btn-open-project').click();
    await expect(mainWin.getByTestId('status-bar')).toContainText(
      'Slivie Phase 6B E2E',
      { timeout: 10000 },
    );

    // Open Export Modal from TopToolbar
    await mainWin.getByTestId('btn-open-export').click();
    const exportDialog = mainWin.getByTestId('dialog-export');
    await expect(exportDialog).toBeVisible();

    // ------------------------------------------------------------------------
    // 1. Mode A — Strategy ① GPU Baked-Blur Liquid Glass PNG Embedding
    // ------------------------------------------------------------------------
    const modeABakedPath = path.join(tempDir, 'e2e_modeA_baked.pptx');
    await app.evaluate(async ({ dialog }, outPath) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: outPath,
      })) as typeof dialog.showSaveDialog;
    }, modeABakedPath);

    await mainWin.getByTestId('export-format-pptx-mode-a').click();
    await mainWin.getByTestId('radio-glass-baked-blur').check();
    await mainWin.getByTestId('btn-start-export').click();

    await expect(mainWin.getByTestId('export-result-banner')).toBeVisible({
      timeout: 30000,
    });
    await expect(mainWin.getByTestId('export-result-path')).toContainText(
      'e2e_modeA_baked.pptx',
    );
    expect(fs.existsSync(modeABakedPath)).toBe(true);

    const bakedZip = unzipSync(new Uint8Array(fs.readFileSync(modeABakedPath)));
    const bakedSlide1 = strFromU8(bakedZip['ppt/slides/slide1.xml']);
    const bakedSlide2 = strFromU8(bakedZip['ppt/slides/slide2.xml']);
    expect(bakedSlide2).toContain('<p159:morph option="byObject"/>');
    expect(bakedSlide1).toContain('!!Hero Glass Panel__');
    expect(bakedSlide2).toContain('!!Hero Glass Panel__');
    const gpuGlassPngs = Object.keys(bakedZip).filter((k) =>
      /^ppt\/media\/glass_s\d+_.*\.png$/.test(k),
    );
    expect(gpuGlassPngs.length).toBe(2); // 1 glass panel × 2 AP slides
    const glassPngBytes = Buffer.from(bakedZip[gpuGlassPngs[0]]);
    expect(glassPngBytes.byteLength).toBeGreaterThan(1000);
    const glassDims = inspectImageDimensions(glassPngBytes, 'image/png');
    expect(glassDims && glassDims.width > 100 && glassDims.height > 100).toBe(
      true,
    );

    // Verify camera inverse-transform scaling in Mode A XML:
    // On Slide 2 (cam_closeup z=500), World Hero Glass Panel scales ~2x while HUD Corner Badge stays fixed!
    const extractBox = (xml: string, marker: string) => {
      const i = xml.indexOf(marker);
      expect(i).toBeGreaterThan(-1);
      const sub = xml.slice(i, i + 900);
      const offM = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(sub);
      const extM = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(sub);
      return {
        x: Number(offM?.[1] ?? 0),
        cx: Number(extM?.[1] ?? 0),
      };
    };
    const glassS1 = extractBox(bakedSlide1, '!!Hero Glass Panel__');
    const glassS2 = extractBox(bakedSlide2, '!!Hero Glass Panel__');
    expect(glassS2.cx).toBeGreaterThan(glassS1.cx * 1.8);
    const hudS1 = extractBox(bakedSlide1, '!!HUD Corner Badge__');
    const hudS2 = extractBox(bakedSlide2, '!!HUD Corner Badge__');
    expect(Math.abs(hudS2.x - hudS1.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(hudS2.cx - hudS1.cx)).toBeLessThanOrEqual(1);

    // Re-import Mode A Baked PPTX via Phase 6A importer
    const reimpBaked = importPptxFromFile(modeABakedPath, {
      extractMediaDir: path.join(tempDir, 'reimp_e2e_baked'),
    });
    expect(reimpBaked.report.slideCount).toBe(2);
    expect(reimpBaked.report.actionPointCount).toBe(2);
    expect(reimpBaked.report.morphTransitionSlideCount).toBe(1);
    expect(reimpBaked.report.unifiedMorphObjectCount).toBeGreaterThanOrEqual(3);

    // ------------------------------------------------------------------------
    // 2. Mode A — Strategy ② Simple Translucent Shape Conversion
    // ------------------------------------------------------------------------
    const modeATransPath = path.join(tempDir, 'e2e_modeA_translucent.pptx');
    await app.evaluate(async ({ dialog }, outPath) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: outPath,
      })) as typeof dialog.showSaveDialog;
    }, modeATransPath);

    await mainWin.getByTestId('radio-glass-simple-translucent').check();
    await mainWin.getByTestId('btn-start-export').click();
    await expect(mainWin.getByTestId('export-result-path')).toContainText(
      'e2e_modeA_translucent.pptx',
      { timeout: 20000 },
    );

    const transZip = unzipSync(new Uint8Array(fs.readFileSync(modeATransPath)));
    const transGlassPngs = Object.keys(transZip).filter((k) =>
      /^ppt\/media\/glass_s\d+_.*\.png$/.test(k),
    );
    expect(transGlassPngs).toHaveLength(0);
    expect(strFromU8(transZip['ppt/slides/slide1.xml'])).toContain('<a:alpha val="');

    // ------------------------------------------------------------------------
    // 3. Mode B — Real WebGL2 Offline Rendered Full-Slide Auto-Play MP4 PPTX
    // ------------------------------------------------------------------------
    const modeBPath = path.join(tempDir, 'e2e_modeB_video.pptx');
    await app.evaluate(async ({ dialog }, outPath) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: outPath,
      })) as typeof dialog.showSaveDialog;
    }, modeBPath);

    await mainWin.getByTestId('export-format-pptx-mode-b').click();
    await mainWin.getByTestId('input-export-width').fill('480');
    await mainWin.getByTestId('input-export-height').fill('270');
    await mainWin.getByTestId('select-export-fps').selectOption('15');
    await mainWin.getByTestId('btn-start-export').click();

    await expect(mainWin.getByTestId('export-result-path')).toContainText(
      'e2e_modeB_video.pptx',
      { timeout: 45000 },
    );
    expect(fs.existsSync(modeBPath)).toBe(true);

    const modeBZip = unzipSync(new Uint8Array(fs.readFileSync(modeBPath)));
    expect(modeBZip['ppt/media/slide_video_1.mp4']).toBeDefined();
    expect(modeBZip['ppt/media/slide_video_2.mp4']).toBeDefined();
    const s1ModeB = strFromU8(modeBZip['ppt/slides/slide1.xml']);
    expect(s1ModeB).toContain('cmd="playFrom(0.0)"');

    const extractedMp4 = path.join(tempDir, 'e2e_modeb_s1.mp4');
    fs.writeFileSync(extractedMp4, modeBZip['ppt/media/slide_video_1.mp4']);
    const modeBProbe = await probeMediaFile(extractedMp4);
    expect(modeBProbe.videoStream?.codecName).toBe('h264');
    expect(modeBProbe.videoStream?.width).toBe(480);
    expect(modeBProbe.videoStream?.height).toBe(270);
    expect(modeBProbe.audioStream?.codecName).toBe('aac');

    const reimpModeB = importPptxFromFile(modeBPath, {
      extractMediaDir: path.join(tempDir, 'reimp_e2e_modeb'),
    });
    expect(reimpModeB.report.slideCount).toBe(2);
    expect(
      Object.values(reimpModeB.project.objects).filter((o) => o.type === 'video')
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  test('exports MP4, WebM, PDF & PNG Sequence via Export Dialog UI with WebGL2 offline pipeline, ffprobe/pdf-lib verification, and tests live Cancel', async () => {
    test.setTimeout(120000);
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    const { slvPath } = buildE2EExportProjectFile(tempDir);

    await app.evaluate(async ({ dialog }, targetFile) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [targetFile],
      })) as typeof dialog.showOpenDialog;
    }, slvPath);
    await mainWin.getByTestId('btn-open-project').click();
    await expect(mainWin.getByTestId('status-bar')).toContainText(
      'Slivie Phase 6B E2E',
      { timeout: 10000 },
    );

    await mainWin.getByTestId('btn-open-export').click();
    await expect(mainWin.getByTestId('dialog-export')).toBeVisible();

    // ------------------------------------------------------------------------
    // 1. MP4 Export (H.264 / AAC) with Uniform AP Hold Override
    // ------------------------------------------------------------------------
    const mp4OutPath = path.join(tempDir, 'e2e_output.mp4');
    await app.evaluate(async ({ dialog }, outPath) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: outPath,
      })) as typeof dialog.showSaveDialog;
    }, mp4OutPath);

    await mainWin.getByTestId('export-format-mp4').click();
    await mainWin.getByTestId('input-export-width').fill('480');
    await mainWin.getByTestId('input-export-height').fill('270');
    await mainWin.getByTestId('select-export-fps').selectOption('30');
    await mainWin
      .getByTestId('select-video-ap-timing-mode')
      .selectOption('uniform-override');
    await mainWin.getByTestId('input-uniform-hold-seconds').fill('0.5');
    await mainWin.getByTestId('btn-start-export').click();

    await expect(mainWin.getByTestId('export-result-path')).toContainText(
      'e2e_output.mp4',
      { timeout: 45000 },
    );
    const mp4Probe = await probeMediaFile(mp4OutPath);
    expect(mp4Probe.videoStream?.codecName).toBe('h264');
    expect(mp4Probe.videoStream?.width).toBe(480);
    expect(mp4Probe.videoStream?.height).toBe(270);
    expect(mp4Probe.videoStream?.fps).toBeCloseTo(30, 0);
    // Project 2.6s + 2 APs × 0.5s hold = 3.6s
    expect(mp4Probe.durationSeconds).toBeGreaterThan(3.3);
    expect(mp4Probe.durationSeconds).toBeLessThan(4.0);
    expect(mp4Probe.audioStream?.codecName).toBe('aac');

    // ------------------------------------------------------------------------
    // 2. WebM Export (VP9 / Opus)
    // ------------------------------------------------------------------------
    const webmOutPath = path.join(tempDir, 'e2e_output.webm');
    await app.evaluate(async ({ dialog }, outPath) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: outPath,
      })) as typeof dialog.showSaveDialog;
    }, webmOutPath);

    await mainWin.getByTestId('export-format-webm').click();
    await mainWin.getByTestId('input-export-width').fill('480');
    await mainWin.getByTestId('input-export-height').fill('270');
    await mainWin.getByTestId('select-export-fps').selectOption('15');
    await mainWin.getByTestId('btn-start-export').click();

    await expect(mainWin.getByTestId('export-result-path')).toContainText(
      'e2e_output.webm',
      { timeout: 45000 },
    );
    const webmProbe = await probeMediaFile(webmOutPath);
    expect(webmProbe.videoStream?.codecName).toBe('vp9');
    expect(webmProbe.videoStream?.width).toBe(480);
    expect(webmProbe.videoStream?.height).toBe(270);
    expect(webmProbe.audioStream?.codecName).toBe('opus');

    // ------------------------------------------------------------------------
    // 3. PDF Export (pdf-lib verification)
    // ------------------------------------------------------------------------
    const pdfOutPath = path.join(tempDir, 'e2e_handout.pdf');
    await app.evaluate(async ({ dialog }, outPath) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: outPath,
      })) as typeof dialog.showSaveDialog;
    }, pdfOutPath);

    await mainWin.getByTestId('export-format-pdf').click();
    await mainWin.getByTestId('input-export-width').fill('960');
    await mainWin.getByTestId('input-export-height').fill('540');
    await mainWin.getByTestId('btn-start-export').click();

    await expect(mainWin.getByTestId('export-result-path')).toContainText(
      'e2e_handout.pdf',
      { timeout: 30000 },
    );
    const pdfDoc = await PDFDocument.load(new Uint8Array(fs.readFileSync(pdfOutPath)));
    expect(pdfDoc.getPageCount()).toBe(2);
    const pdfSize = pdfDoc.getPage(0).getSize();
    expect(pdfSize.width).toBeCloseTo(480, 1);
    expect(pdfSize.height).toBeCloseTo(270, 1);

    // ------------------------------------------------------------------------
    // 4. PNG Sequence Export (real WebGL2 GPU rendered AP arrival states)
    // ------------------------------------------------------------------------
    const pngSeqDir = path.join(tempDir, 'e2e_png_sequence');
    fs.mkdirSync(pngSeqDir, { recursive: true });
    await app.evaluate(async ({ dialog }, outDir) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [outDir],
      })) as typeof dialog.showOpenDialog;
    }, pngSeqDir);

    await mainWin.getByTestId('export-format-png-sequence').click();
    await mainWin.getByTestId('input-export-width').fill('960');
    await mainWin.getByTestId('input-export-height').fill('540');
    await mainWin.getByTestId('input-png-prefix').fill('slivie_ap');
    await mainWin.getByTestId('btn-start-export').click();

    await expect(mainWin.getByTestId('export-result-path')).toContainText(
      'e2e_png_sequence',
      { timeout: 30000 },
    );

    const png1 = path.join(pngSeqDir, 'slivie_ap_001.png');
    const png2 = path.join(pngSeqDir, 'slivie_ap_002.png');
    expect(fs.existsSync(png1)).toBe(true);
    expect(fs.existsSync(png2)).toBe(true);
    const buf1 = fs.readFileSync(png1);
    const buf2 = fs.readFileSync(png2);
    expect(inspectImageDimensions(buf1, 'image/png')).toEqual({
      width: 960,
      height: 540,
    });
    expect(inspectImageDimensions(buf2, 'image/png')).toEqual({
      width: 960,
      height: 540,
    });
    expect(buf1.byteLength).toBeGreaterThan(5000);
    expect(Buffer.compare(buf1, buf2)).not.toBe(0);

    // ------------------------------------------------------------------------
    // 5. Live Cancel Button Test (start 60fps FHD MP4 export, cancel mid-render)
    // ------------------------------------------------------------------------
    const canceledMp4Path = path.join(tempDir, 'e2e_canceled.mp4');
    await app.evaluate(async ({ dialog }, outPath) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: outPath,
      })) as typeof dialog.showSaveDialog;
    }, canceledMp4Path);

    await mainWin.getByTestId('export-format-mp4').click();
    await mainWin.getByTestId('select-export-resolution').selectOption('fhd');
    await mainWin.getByTestId('select-export-fps').selectOption('60');
    await mainWin.getByTestId('btn-start-export').click();

    const cancelBtn = mainWin.getByTestId('btn-cancel-export');
    await expect(cancelBtn).toBeVisible({ timeout: 10000 });
    await cancelBtn.click();

    await expect(mainWin.getByTestId('export-result-banner')).toContainText(
      'Export Canceled',
      { timeout: 15000 },
    );

    // Close dialog cleanly
    await mainWin.getByTestId('btn-dismiss-export').click();
    await expect(mainWin.getByTestId('dialog-export')).toBeHidden();
  });
});
