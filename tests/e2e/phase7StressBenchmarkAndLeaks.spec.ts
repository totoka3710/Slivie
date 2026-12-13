import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  ElectronApplication,
  expect,
  test,
} from '@playwright/test';
import ffmpegPath from 'ffmpeg-static';
import {
  createAnimationClip,
  createAudioClip,
  createChartObject,
  createCodeObject,
  createContainerObject,
  createDefaultProject,
  createImageObject,
  createMathObject,
  createModel3DObject,
  createShapeObject,
  createTextObject,
  createTrack,
  SlivieProject,
} from '@shared/schema/project';
import { encodeStereoPcmToWav } from '@main/export/pngEncoder';
import { inspectImageDimensions } from '@main/projectIO';
import { createTestGlbCubeBuffer } from '../helpers/syntheticMedia';

const REPORT_OUT_DIR = path.resolve(
  __dirname,
  '../../docs/test_screenshots',
);
const BENCHMARK_JSON_PATH = path.join(
  REPORT_OUT_DIR,
  'stress_benchmark_results.json',
);

function generateHighResPngViaFfmpeg(
  outPath: string,
  width: number,
  height: number,
): void {
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static unavailable');
  }
  execFileSync(
    ffmpegPath,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `testsrc2=size=${width}x${height}:rate=1:duration=1`,
      '-frames:v',
      '1',
      '-compression_level',
      '1',
      outPath,
    ],
    { stdio: 'ignore' },
  );
}

function createSineWav(durationSec: number, freqHz = 330): Buffer {
  const sr = 48000;
  const n = Math.max(1, Math.round(durationSec * sr));
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = Math.sin((2 * Math.PI * freqHz * i) / sr) * 0.35;
    l[i] = s;
    r[i] = s;
  }
  return encodeStereoPcmToWav(l, r, sr);
}

function buildHeavyStressProject(params: {
  assetDir: string;
  imageWidth: number;
  imageHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  glassLayers: number;
  totalTargetObjects: number;
  modelCount: number;
}): {
  project: SlivieProject;
  imagePath: string;
  glbPath: string;
  wavPath: string;
  summary: {
    canvasWidth: number;
    canvasHeight: number;
    imageWidth: number;
    imageHeight: number;
    totalObjects: number;
    glassLayers: number;
    model3dCount: number;
  };
} {
  fs.mkdirSync(params.assetDir, { recursive: true });
  const imagePath = path.join(
    params.assetDir,
    `backdrop_${params.imageWidth}x${params.imageHeight}.png`,
  );
  const glbPath = path.join(params.assetDir, 'stress_cube.glb');
  const wavPath = path.join(params.assetDir, 'stress_sync.wav');

  if (!fs.existsSync(imagePath)) {
    generateHighResPngViaFfmpeg(imagePath, params.imageWidth, params.imageHeight);
  }
  fs.writeFileSync(glbPath, createTestGlbCubeBuffer([0.22, 0.78, 0.96, 1.0]));
  fs.writeFileSync(wavPath, createSineWav(6.0, 440));

  const project = createDefaultProject(
    `Stress ${params.imageWidth}x${params.imageHeight} (${params.totalTargetObjects}+ objs)`,
  );
  project.settings.width = params.canvasWidth;
  project.settings.height = params.canvasHeight;
  project.settings.fps = 60;
  project.settings.duration = 8.0;
  project.actionPoints = [
    {
      id: 'ap_stress_1',
      name: 'AP 1 Stress',
      time: 4.0,
      exportHoldSeconds: 0.3,
      exportLoopCycles: 1,
    },
  ];

  project.assets['ast_hi_img'] = {
    id: 'ast_hi_img',
    name: path.basename(imagePath),
    kind: 'image',
    relativePath: path.basename(imagePath),
    absolutePath: imagePath,
    mimeType: 'image/png',
    width: params.imageWidth,
    height: params.imageHeight,
  };
  project.assets['ast_stress_glb'] = {
    id: 'ast_stress_glb',
    name: 'stress_cube.glb',
    kind: 'model3d',
    relativePath: 'stress_cube.glb',
    absolutePath: glbPath,
    mimeType: 'model/gltf-binary',
  };
  project.assets['ast_stress_wav'] = {
    id: 'ast_stress_wav',
    name: 'stress_sync.wav',
    kind: 'audio',
    relativePath: 'stress_sync.wav',
    absolutePath: wavPath,
    mimeType: 'audio/wav',
    duration: 6.0,
  };

  const trkGlass = createTrack({ id: 'trk_glass', name: 'Multi-Layer Glass' });
  const trkModels = createTrack({ id: 'trk_3d', name: '3D Models' });
  const trkAud = createTrack({ id: 'trk_aud', name: 'Audio' });
  project.tracks.unshift(trkGlass);
  project.tracks.push(trkModels, trkAud);

  const scaleX = params.canvasWidth / 1920;
  const scaleY = params.canvasHeight / 1080;

  const addClip = (objId: string, trackId: string): void => {
    const cid = `ocl_${objId}`;
    project.clips[cid] = {
      id: cid,
      kind: 'object',
      trackId,
      objectId: objId,
      startTime: 0,
      duration: 8.0,
    };
  };

  // 1. Full-bleed 4K/8K High-Resolution Backdrop Image
  const hiImg = createImageObject({
    id: 'obj_hi_backdrop',
    name: `Backdrop ${params.imageWidth}x${params.imageHeight}`,
    assetId: 'ast_hi_img',
    x: params.canvasWidth * 0.5,
    y: params.canvasHeight * 0.5,
    width: params.canvasWidth,
    height: params.canvasHeight,
  });
  hiImg.transform.z = -240;
  project.objects[hiImg.id] = hiImg;
  addClip(hiImg.id, 'trk_3');

  // 2. `.glb` 3D Models
  const animatedIds: string[] = [];
  for (let m = 0; m < params.modelCount; m++) {
    const modelObj = createModel3DObject({
      id: `obj_glb_${m}`,
      name: `3D Model #${m + 1}`,
      assetId: 'ast_stress_glb',
      x: (320 + m * 420) * scaleX,
      y: 540 * scaleY,
      width: 240 * scaleX,
      height: 240 * scaleY,
    });
    modelObj.transform.rx = 18 + m * 10;
    modelObj.transform.ry = 24 + m * 25;
    project.objects[modelObj.id] = modelObj;
    addClip(modelObj.id, trkModels.id);
    animatedIds.push(modelObj.id);
  }

  // 3. Rich procedural objects (Text, Math, Code, Chart, Clipping Container)
  const headline = createTextObject({
    id: 'obj_stress_title',
    name: 'Stress Headline',
    content: `Slivie Stress Benchmark (${params.imageWidth}x${params.imageHeight})`,
    x: 960 * scaleX,
    y: 110 * scaleY,
    width: 1100 * scaleX,
    height: 90 * scaleY,
    fontSize: Math.round(44 * scaleY),
    color: '#f8fafc',
  });
  headline.space = 'hud';
  project.objects[headline.id] = headline;
  addClip(headline.id, 'trk_1');

  const mathObj = createMathObject({
    id: 'obj_stress_math',
    name: 'Stress Math',
    latex: '\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}',
    x: 1520 * scaleX,
    y: 260 * scaleY,
    width: 440 * scaleX,
    height: 110 * scaleY,
    fontSize: Math.round(38 * scaleY),
  });
  project.objects[mathObj.id] = mathObj;
  addClip(mathObj.id, 'trk_2');

  const codeObj = createCodeObject({
    id: 'obj_stress_code',
    name: 'Stress Code',
    code: 'for (let pass = 0; pass < 8; pass++) {\n  dualKawaseBlur(ping, pong, offset);\n}',
    language: 'typescript',
    x: 1520 * scaleX,
    y: 840 * scaleY,
    width: 480 * scaleX,
    height: 180 * scaleY,
  });
  project.objects[codeObj.id] = codeObj;
  addClip(codeObj.id, 'trk_2');

  const chartObj = createChartObject({
    id: 'obj_stress_chart',
    name: 'Stress Chart',
    chartType: 'bar_stacked',
    x: 380 * scaleX,
    y: 840 * scaleY,
    width: 440 * scaleX,
    height: 220 * scaleY,
  });
  project.objects[chartObj.id] = chartObj;
  addClip(chartObj.id, 'trk_2');

  const clipCont = createContainerObject({
    id: 'obj_stress_container',
    name: 'Stress Clip Container',
    x: 960 * scaleX,
    y: 840 * scaleY,
    width: 420 * scaleX,
    height: 200 * scaleY,
    clipContent: true,
    glassEnabled: true,
  });
  clipCont.material.glass.backdropBlur = 24;
  project.objects[clipCont.id] = clipCont;
  addClip(clipCont.id, trkGlass.id);

  // 4. Stacked Multi-Layer Liquid Glass Panels (each triggers real Dual-Kawase blur + bevel refraction FBO pass!)
  for (let g = 0; g < params.glassLayers; g++) {
    const col = g % 4;
    const row = Math.floor(g / 4);
    const glass = createShapeObject({
      id: `obj_glass_${g}`,
      name: `Liquid Glass Layer #${g + 1}`,
      primitive: 'roundedRect',
      x: (420 + col * 340 + (g % 2) * 35) * scaleX,
      y: (320 + row * 155) * scaleY,
      width: 390 * scaleX,
      height: 210 * scaleY,
      cornerRadius: Math.round(28 * scaleX),
      glassEnabled: true,
    });
    glass.material.fill = {
      type: 'solid',
      color: g % 2 === 0 ? '#ffffff' : '#38bdf8',
      opacity: 0.14,
    };
    glass.material.glass.backdropBlur = 26 + (g % 4) * 6;
    glass.material.glass.refractionStrength = 0.48;
    glass.material.glass.chromaticAberration = 0.08;
    glass.material.glass.specularIntensity = 0.45;
    project.objects[glass.id] = glass;
    addClip(glass.id, trkGlass.id);
    if (g < 6) animatedIds.push(glass.id);
  }

  // 5. Fill remaining object count (>100 total objects) with grid of animated geometric shapes
  const palette = ['#ef4444', '#f59e0b', '#10b981', '#06b6d4', '#6366f1', '#ec4899'];
  const primitives = ['roundedRect', 'ellipse', 'star', 'polygon'] as const;
  let idx = 0;
  while (Object.keys(project.objects).length < params.totalTargetObjects) {
    const gx = idx % 14;
    const gy = Math.floor(idx / 14);
    const sh = createShapeObject({
      id: `obj_grid_${idx}`,
      name: `Grid Shape #${idx + 1}`,
      primitive: primitives[idx % primitives.length],
      x: (120 + gx * 130) * scaleX,
      y: (220 + gy * 115) * scaleY,
      width: 96 * scaleX,
      height: 96 * scaleY,
      color: palette[idx % palette.length],
      glassEnabled: false,
    });
    sh.transform.z = -100 + (idx % 5) * 20;
    project.objects[sh.id] = sh;
    addClip(sh.id, 'trk_2');
    if (idx < 12) animatedIds.push(sh.id);
    idx++;
  }

  // Add multi-target To animation & periodic By wave so every rendered frame mutates transforms
  project.clips['anm_stress_spin'] = createAnimationClip({
    id: 'anm_stress_spin',
    name: 'Stress Rotation Sweep',
    trackId: 'trk_1',
    targetObjectIds: animatedIds,
    staggerSeconds: 0.02,
    startTime: 0,
    duration: 4.0,
    interpolationMode: 'to',
    channels: [
      {
        property: 'transform.rz',
        keyframes: [
          {
            id: 'kf_sr0',
            offset: 0,
            value: 0,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
          {
            id: 'kf_sr1',
            offset: 1,
            value: 180,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
        ],
      },
    ],
  });

  project.clips['anm_stress_wave'] = createAnimationClip({
    id: 'anm_stress_wave',
    name: 'Stress Vertical Wave',
    trackId: 'trk_2',
    targetObjectIds: animatedIds.slice(0, 8),
    startTime: 0,
    duration: 8.0,
    interpolationMode: 'by',
    byWave: { enabled: true, waveform: 'sine', frequencyHz: 1.0 },
    channels: [
      {
        property: 'transform.y',
        keyframes: [
          {
            id: 'kf_sw0',
            offset: 0,
            value: 0,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
          {
            id: 'kf_sw1',
            offset: 1,
            value: 40 * scaleY,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
        ],
      },
    ],
  });

  project.clips['acl_stress_sync'] = createAudioClip({
    id: 'acl_stress_sync',
    trackId: trkAud.id,
    assetId: 'ast_stress_wav',
    startTime: 0,
    duration: 6.0,
    gain: 0.4,
  });

  const totalObjects = Object.keys(project.objects).length;
  return {
    project,
    imagePath,
    glbPath,
    wavPath,
    summary: {
      canvasWidth: params.canvasWidth,
      canvasHeight: params.canvasHeight,
      imageWidth: params.imageWidth,
      imageHeight: params.imageHeight,
      totalObjects,
      glassLayers: params.glassLayers + 1, // + clipCont
      model3dCount: params.modelCount,
    },
  };
}

function makeCleanEnv(): Record<string, string> {
  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') {
      cleanEnv[k] = v;
    }
  }
  return cleanEnv;
}

function saveBenchmarkSection(key: string, value: unknown): void {
  fs.mkdirSync(REPORT_OUT_DIR, { recursive: true });
  let existing: Record<string, unknown> = {};
  if (fs.existsSync(BENCHMARK_JSON_PATH)) {
    try {
      existing = JSON.parse(fs.readFileSync(BENCHMARK_JSON_PATH, 'utf8'));
    } catch {
      existing = {};
    }
  }
  existing.generatedAt = new Date().toISOString();
  existing[key] = value;
  fs.writeFileSync(
    BENCHMARK_JSON_PATH,
    JSON.stringify(existing, null, 2),
    'utf8',
  );
}

test.describe('Phase 7 High-Load Stress Benchmark, Low-Spec Software Sync & Memory Leak Verification', () => {
  test.setTimeout(240_000);

  test.beforeAll(() => {
    fs.mkdirSync(REPORT_OUT_DIR, { recursive: true });
  });

  test('1. Hardware GPU Stress Benchmark (8K 7680x4320 image + 4K canvas + 124 objects + 17 multi-layer Liquid Glass + 4 .glb 3D models) comparing Full / 1/2 / 1/4 / Effect Bypass ON', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-p7-gpu-'));
    let app: ElectronApplication | undefined;
    try {
      const stress = buildHeavyStressProject({
        assetDir: path.join(tempDir, 'assets'),
        imageWidth: 7680,
        imageHeight: 4320,
        canvasWidth: 3840,
        canvasHeight: 2160,
        glassLayers: 16,
        totalTargetObjects: 124,
        modelCount: 4,
      });

      // Verify the synthesized 8K image dimensions genuinely equal 7680x4320!
      const imgDims = inspectImageDimensions(
        fs.readFileSync(stress.imagePath),
        'image/png',
      );
      expect(imgDims).toEqual({ width: 7680, height: 4320 });
      expect(stress.summary.totalObjects).toBe(124);

      const slvPath = path.join(tempDir, 'stress_8k_124obj.slv');

      app = await electron.launch({
        args: [
          path.resolve(__dirname, '../../out/main/index.js'),
          `--user-data-dir=${path.join(tempDir, 'electron-user-data')}`,
        ],
        env: makeCleanEnv(),
      });

      const mainWin = await app.firstWindow();
      await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

      // Save & reopen via real IPC so Main resolves 8K PNG, .glb, WAV assets
      await mainWin.evaluate(
        async ({ proj, target }) => {
          await window.slivieApi!.saveProjectSlv({
            project: proj,
            targetPath: target,
            currentFormat: 'unsaved',
          });
          const opened = await window.slivieApi!.openProjectDialog(target);
          window.__SLIVIE_TEST_HOOKS__!.loadProjectDirect!({
            project: opened.project!,
            assetStatuses: opened.assetStatuses ?? {},
          });
        },
        { proj: stress.project, target: slvPath },
      );

      // Wait until 8K PNG texture and glTF 3D model finish GPU upload
      await expect
        .poll(
          async () =>
            mainWin.evaluate(() => {
              const res = window.__SLIVIE_TEST_HOOKS__?.getResourceDiagnostics?.();
              const med = window.__SLIVIE_TEST_HOOKS__?.getMediaDiagnostics?.();
              return {
                img: (res?.imageTextures ?? 0) >= 1,
                glb: med?.models3d?.['ast_stress_glb']?.status === 'ready',
              };
            }),
          { timeout: 20000 },
        )
        .toEqual({ img: true, glb: true });

      const gpuInfo = await mainWin.evaluate(() =>
        window.__SLIVIE_TEST_HOOKS__?.getResourceDiagnostics?.(),
      );

      // Capture stress-scene visual screenshot for TEST_REPORT.md
      await mainWin.screenshot({
        path: path.join(REPORT_OUT_DIR, 'phase7_stress_8k_124obj.png'),
      });

      // Benchmark all 4 primary modes (+ 1/2 Bypass ON) with strict GPU `gl.finish()` synchronization
      const modes: Array<{
        key: string;
        label: string;
        quality: 'full' | 'half' | 'quarter';
        bypass: boolean;
      }> = [
        { key: 'full', label: 'Full (3840×2160) · Bypass OFF', quality: 'full', bypass: false },
        { key: 'half', label: '1/2 (1920×1080) · Bypass OFF', quality: 'half', bypass: false },
        { key: 'quarter', label: '1/4 (960×540) · Bypass OFF', quality: 'quarter', bypass: false },
        { key: 'full_bypass', label: 'Full (3840×2160) · Effect Bypass ON', quality: 'full', bypass: true },
        { key: 'half_bypass', label: '1/2 (1920×1080) · Effect Bypass ON', quality: 'half', bypass: true },
      ];

      const results: Record<string, ReturnType<NonNullable<NonNullable<Window['__SLIVIE_TEST_HOOKS__']>['benchmarkRenderFrames']>>> = {};

      for (const m of modes) {
        const res = await mainWin.evaluate(
          ({ q, bypass }) =>
            window.__SLIVIE_TEST_HOOKS__!.benchmarkRenderFrames!({
              frames: 24,
              previewQuality: q,
              effectBypass: bypass,
              syncGpu: true,
            }),
          { q: m.quality, bypass: m.bypass },
        );
        expect(res).toBeTruthy();
        expect(res!.renderedWorldCount + res!.renderedHudCount).toBe(124);
        results[m.key] = res;
      }

      // Verify genuine measurable performance gains from preview quality downscaling & Effect Bypass!
      expect(results.half!.avgFrameMs).toBeLessThan(results.full!.avgFrameMs);
      expect(results.quarter!.avgFrameMs).toBeLessThan(results.half!.avgFrameMs);
      expect(results.full_bypass!.avgFrameMs).toBeLessThan(results.full!.avgFrameMs);
      expect(results.quarter!.fps).toBeGreaterThan(results.full!.fps);
      expect(results.full_bypass!.fps).toBeGreaterThan(results.full!.fps);

      saveBenchmarkSection('hardwareGpuBenchmark', {
        glRenderer: gpuInfo?.glRenderer ?? 'unknown',
        maxTextureSize: gpuInfo?.maxTextureSize ?? 0,
        scene: stress.summary,
        modes: modes.map((m) => ({
          key: m.key,
          label: m.label,
          ...results[m.key],
        })),
      });
    } finally {
      if (app) await app.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('2. Low-Spec Software Rendering (SwiftShader CPU WebGL2) Benchmark & Wall-Clock Time-Base Sync Verification', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-p7-sw-'));
    let app: ElectronApplication | undefined;
    try {
      const stress = buildHeavyStressProject({
        assetDir: path.join(tempDir, 'assets'),
        imageWidth: 3840,
        imageHeight: 2160,
        canvasWidth: 1920,
        canvasHeight: 1080,
        glassLayers: 10,
        totalTargetObjects: 110,
        modelCount: 2,
      });

      const slvPath = path.join(tempDir, 'stress_sw_110obj.slv');

      // Explicitly force CPU Software WebGL2 (SwiftShader) to simulate low-spec / no-GPU hardware!
      app = await electron.launch({
        args: [
          path.resolve(__dirname, '../../out/main/index.js'),
          `--user-data-dir=${path.join(tempDir, 'electron-user-data')}`,
          '--disable-gpu',
          '--disable-gpu-compositing',
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
        ],
        env: makeCleanEnv(),
      });

      const mainWin = await app.firstWindow();
      await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible({ timeout: 20000 });

      await mainWin.evaluate(
        async ({ proj, target }) => {
          await window.slivieApi!.saveProjectSlv({
            project: proj,
            targetPath: target,
            currentFormat: 'unsaved',
          });
          const opened = await window.slivieApi!.openProjectDialog(target);
          window.__SLIVIE_TEST_HOOKS__!.loadProjectDirect!({
            project: opened.project!,
            assetStatuses: opened.assetStatuses ?? {},
          });
        },
        { proj: stress.project, target: slvPath },
      );

      await expect
        .poll(
          async () =>
            mainWin.evaluate(() => {
              const res = window.__SLIVIE_TEST_HOOKS__?.getResourceDiagnostics?.();
              const med = window.__SLIVIE_TEST_HOOKS__?.getMediaDiagnostics?.();
              return {
                img: (res?.imageTextures ?? 0) >= 1,
                glb: med?.models3d?.['ast_stress_glb']?.status === 'ready',
              };
            }),
          { timeout: 25000 },
        )
        .toEqual({ img: true, glb: true });

      const swInfo = await mainWin.evaluate(() =>
        window.__SLIVIE_TEST_HOOKS__?.getResourceDiagnostics?.(),
      );

      // Measure Software-Rendered FPS & Frame Time across Full / 1/2 / 1/4 / Effect Bypass ON
      const swModes: Array<{
        key: string;
        label: string;
        quality: 'full' | 'half' | 'quarter';
        bypass: boolean;
      }> = [
        { key: 'full', label: 'Full (1920×1080) · Bypass OFF', quality: 'full', bypass: false },
        { key: 'half', label: '1/2 (960×540) · Bypass OFF', quality: 'half', bypass: false },
        { key: 'quarter', label: '1/4 (480×270) · Bypass OFF', quality: 'quarter', bypass: false },
        { key: 'full_bypass', label: 'Full (1920×1080) · Effect Bypass ON', quality: 'full', bypass: true },
      ];

      const swResults: Record<string, ReturnType<NonNullable<NonNullable<Window['__SLIVIE_TEST_HOOKS__']>['benchmarkRenderFrames']>>> = {};
      for (const m of swModes) {
        const res = await mainWin.evaluate(
          ({ q, bypass }) =>
            window.__SLIVIE_TEST_HOOKS__!.benchmarkRenderFrames!({
              frames: 5,
              previewQuality: q,
              effectBypass: bypass,
              syncGpu: true,
            }),
          { q: m.quality, bypass: m.bypass },
        );
        expect(res).toBeTruthy();
        swResults[m.key] = res;
      }

      // Verify 1/2, 1/4 and Effect Bypass ON deliver huge speedups on CPU software rendering!
      expect(swResults.half!.avgFrameMs).toBeLessThan(swResults.full!.avgFrameMs);
      expect(swResults.quarter!.avgFrameMs).toBeLessThan(swResults.half!.avgFrameMs);
      expect(swResults.full_bypass!.avgFrameMs).toBeLessThan(swResults.full!.avgFrameMs);

      // Time-Base Synchronization Verification under Heavy Software Rendering Load (SwiftShader 1/2 quality, Bypass OFF -> genuine low-FPS ~3-12 FPS):
      await mainWin.getByTestId('select-preview-quality').selectOption('half');
      await mainWin.getByTestId('select-playback-mode').selectOption('continuous');
      await mainWin.getByTestId('btn-timeline-stop').click();
      await mainWin.getByTestId('btn-timeline-play').click();

      // Wait until the first playback tick advances timelineTime > 0 so stopwatch measures pure steady-state playback
      await expect
        .poll(
          async () =>
            mainWin.evaluate(
              () =>
                window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()?.timelineTime ??
                0,
            ),
          { timeout: 10000 },
        )
        .toBeGreaterThan(0.01);

      const syncSample = await mainWin.evaluate(async () => {
        let t0 = 0;
        let startTimeline = 0;
        let t1 = 0;
        let endTimeline = 0;
        let renderedTicks = 0;
        let lastTimelineSeen =
          window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()?.timelineTime ?? 0;

        await new Promise<void>((resolve) => {
          const startedWait = performance.now();
          const check = (): void => {
            const now = performance.now();
            const cur =
              window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()?.timelineTime ??
              lastTimelineSeen;
            if (cur > lastTimelineSeen + 1e-4) {
              if (t0 === 0) {
                t0 = now;
                startTimeline = cur;
              } else {
                renderedTicks++;
                t1 = now;
                endTimeline = cur;
              }
              lastTimelineSeen = cur;
            }
            if (t0 > 0 && t1 - t0 >= 2000 && renderedTicks >= 3) {
              resolve();
              return;
            }
            if (now - startedWait >= 6000) {
              if (t1 === 0) {
                t1 = now;
                endTimeline = cur;
              }
              resolve();
              return;
            }
            requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });

        const wallElapsedSec = Math.max(0.001, (t1 - t0) / 1000);
        const playBtn = document.querySelector(
          '[data-testid="btn-timeline-play"]',
        ) as HTMLButtonElement;
        playBtn.click(); // pause cleanly (also verifies UI remains responsive!)
        const timelineElapsedSec = endTimeline - startTimeline;
        const driftSec = Math.abs(timelineElapsedSec - wallElapsedSec);
        const effectiveFps = renderedTicks / wallElapsedSec;
        return {
          wallElapsedSec: Math.round(wallElapsedSec * 1000) / 1000,
          timelineElapsedSec: Math.round(timelineElapsedSec * 1000) / 1000,
          driftSec: Math.round(driftSec * 1000) / 1000,
          renderedTicks,
          effectiveFps: Math.round(effectiveFps * 10) / 10,
        };
      });

      // Strict time-base synchronization: timeline elapsed must match real wall-clock within 0.25s even under low-FPS software rendering!
      expect(syncSample.renderedTicks).toBeGreaterThanOrEqual(3);
      expect(syncSample.timelineElapsedSec).toBeGreaterThan(1.8);
      expect(syncSample.driftSec).toBeLessThan(0.25);

      // Verify UI stays responsive immediately after heavy software playback
      await mainWin.getByTestId('btn-effect-bypass').click();
      await expect(mainWin.getByTestId('status-bar')).toContainText('EFFECT BYPASS');

      saveBenchmarkSection('softwareRenderingBenchmark', {
        glRenderer: swInfo?.glRenderer ?? 'SwiftShader',
        maxTextureSize: swInfo?.maxTextureSize ?? 0,
        scene: stress.summary,
        modes: swModes.map((m) => ({
          key: m.key,
          label: m.label,
          ...swResults[m.key],
        })),
        timeBaseSync: syncSample,
      });
    } finally {
      if (app) await app.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('3. Repeated Playback, Editing, Undo/Redo & Offline Export Loop Memory & GPU/Audio Resource Leak Verification', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-p7-leak-'));
    let app: ElectronApplication | undefined;
    try {
      const stress = buildHeavyStressProject({
        assetDir: path.join(tempDir, 'assets'),
        imageWidth: 3840,
        imageHeight: 2160,
        canvasWidth: 1920,
        canvasHeight: 1080,
        glassLayers: 6,
        totalTargetObjects: 40,
        modelCount: 1,
      });
      const slvPath = path.join(tempDir, 'leak_probe.slv');

      app = await electron.launch({
        args: [
          path.resolve(__dirname, '../../out/main/index.js'),
          `--user-data-dir=${path.join(tempDir, 'electron-user-data')}`,
          '--enable-precise-memory-info',
          '--js-flags=--expose-gc',
        ],
        env: makeCleanEnv(),
      });

      const mainWin = await app.firstWindow();
      await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
      const cdp = await mainWin.context().newCDPSession(mainWin);
      await cdp.send('HeapProfiler.enable');

      // Load heavy 4K + 3D + Audio project once as warmup
      await mainWin.evaluate(
        async ({ proj, target }) => {
          await window.slivieApi!.saveProjectSlv({
            project: proj,
            targetPath: target,
            currentFormat: 'unsaved',
          });
          const opened = await window.slivieApi!.openProjectDialog(target);
          window.__SLIVIE_TEST_HOOKS__!.loadProjectDirect!({
            project: opened.project!,
            assetStatuses: opened.assetStatuses ?? {},
          });
        },
        { proj: stress.project, target: slvPath },
      );

      await expect
        .poll(
          async () =>
            mainWin.evaluate(() => {
              const res = window.__SLIVIE_TEST_HOOKS__?.getResourceDiagnostics?.();
              const med = window.__SLIVIE_TEST_HOOKS__?.getMediaDiagnostics?.();
              return {
                img: (res?.imageTextures ?? 0) >= 1,
                glb: med?.models3d?.['ast_stress_glb']?.status === 'ready',
              };
            }),
          { timeout: 15000 },
        )
        .toEqual({ img: true, glb: true });

      const sampleMemory = async (phase: string) => {
        // Trigger exact V8 major GC cycles via CDP HeapProfiler + measure byte-exact V8 isolate heap usage
        await cdp.send('HeapProfiler.collectGarbage');
        await mainWin.waitForTimeout(50);
        await cdp.send('HeapProfiler.collectGarbage');
        await mainWin.waitForTimeout(50);
        const heapUsage = await cdp.send('Runtime.getHeapUsage');

        const rendererRes = await mainWin.evaluate(() => {
          const res = window.__SLIVIE_TEST_HOOKS__?.getResourceDiagnostics?.();
          const aud = window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.();
          return {
            imageTextures: res?.imageTextures ?? 0,
            maskTextures: res?.maskTextures ?? 0,
            overlayTextures: res?.overlayTextures ?? 0,
            videoEntries: res?.videoEntries ?? 0,
            model3dEntries: res?.model3dEntries ?? 0,
            audioCachedAssets: aud?.loadedAssetIds.length ?? 0,
          };
        });
        const mainMem = await app!.evaluate(() => {
          const m = process.memoryUsage();
          return {
            mainRssMB: Math.round((m.rss / (1024 * 1024)) * 100) / 100,
            mainHeapUsedMB: Math.round((m.heapUsed / (1024 * 1024)) * 100) / 100,
          };
        });
        return {
          phase,
          jsHeapUsedMB:
            Math.round((heapUsage.usedSize / (1024 * 1024)) * 100) / 100,
          jsHeapTotalMB:
            Math.round((heapUsage.totalSize / (1024 * 1024)) * 100) / 100,
          ...rendererRes,
          ...mainMem,
        };
      };

      // Warmup export once so V8 JIT + pdf-lib/canvas buffers are initialized before baseline
      const warmupPngDir = path.join(tempDir, 'warmup_png');
      fs.mkdirSync(warmupPngDir, { recursive: true });
      await mainWin.evaluate(
        async ({ proj, outDir }) => {
          const opened = await window.slivieApi!.openProjectDialog(proj);
          await window.slivieApi!.startExport({
            jobId: 'leak_warmup',
            format: 'png-sequence',
            project: opened.project!,
            assetStatuses: opened.assetStatuses ?? {},
            explicitOutputPath: outDir,
            pngSequence: { width: 640, height: 360, filePrefix: 'warm' },
          });
        },
        { proj: slvPath, outDir: warmupPngDir },
      );

      const snapshots: Array<Awaited<ReturnType<typeof sampleMemory>>> = [];
      const baseline = await sampleMemory('Baseline (After Warmup)');
      snapshots.push(baseline);

      // Run 5 intensive stress cycles: Add objects -> Edit -> Undo/Redo -> Playback -> Offline Export -> Delete -> Re-render
      for (let cycle = 1; cycle <= 5; cycle++) {
        // 1. Add 8 procedural objects (shapes, texts, charts, codes) via toolbar UI
        for (let k = 0; k < 2; k++) {
          await mainWin.getByTestId('btn-add-rect').click();
          await mainWin.getByTestId('btn-add-text').click();
          await mainWin.getByTestId('btn-add-code').click();
          await mainWin.getByTestId('btn-add-chart').click();
        }
        await mainWin.waitForTimeout(80);

        // 2. Rapid Undo 8x -> Redo 8x -> Undo 8x (deletes all 8 newly added objects cleanly!)
        for (let u = 0; u < 8; u++) {
          await mainWin.getByTestId('btn-undo').click();
        }
        for (let r = 0; r < 8; r++) {
          await mainWin.getByTestId('btn-redo').click();
        }
        for (let u = 0; u < 8; u++) {
          await mainWin.getByTestId('btn-undo').click();
        }

        // 3. Playback burst (0.35s) + stop
        await mainWin.getByTestId('btn-timeline-play').click();
        await mainWin.waitForTimeout(350);
        await mainWin.getByTestId('btn-timeline-stop').click();

        // 4. Offline WebGL2 Export (allocates & disposes isolated WebGL2 context!) on cycles 1, 3, 5
        if (cycle % 2 === 1) {
          const outDir = path.join(tempDir, `cycle_${cycle}_png`);
          fs.mkdirSync(outDir, { recursive: true });
          const expRes = await mainWin.evaluate(
            async ({ slvFile, targetDir, cid }) => {
              const opened = await window.slivieApi!.openProjectDialog(slvFile);
              return await window.slivieApi!.startExport({
                jobId: `leak_exp_${cid}`,
                format: 'png-sequence',
                project: opened.project!,
                assetStatuses: opened.assetStatuses ?? {},
                explicitOutputPath: targetDir,
                pngSequence: { width: 640, height: 360, filePrefix: `c${cid}` },
              });
            },
            { slvFile: slvPath, targetDir: outDir, cid: cycle },
          );
          expect(expRes.error).toBeUndefined();
        }

        snapshots.push(await sampleMemory(`Cycle ${cycle} End`));
      }

      const postCycles = snapshots[snapshots.length - 1];

      // 5. Reset to empty New Project -> verify ALL heavy GPU textures, 3D VAOs/VBOs, overlays & Web Audio buffers are pruned to ZERO!
      await mainWin.getByTestId('btn-new-project').click();
      await mainWin.waitForTimeout(200);
      const afterClear = await sampleMemory('After New Project (Resource Release)');
      snapshots.push(afterClear);

      // Strict leak assertions:
      // A. GPU resource counts MUST return to exact baseline after temporary objects are undone!
      expect(postCycles.imageTextures).toBe(baseline.imageTextures);
      expect(postCycles.model3dEntries).toBe(baseline.model3dEntries);
      expect(postCycles.overlayTextures).toBe(baseline.overlayTextures);
      expect(postCycles.maskTextures).toBe(baseline.maskTextures);
      expect(postCycles.videoEntries).toBe(baseline.videoEntries);

      // B. Clearing project MUST prune ALL heavy textures, overlays, 3D models & decoded audio buffers to 0!
      expect(afterClear.imageTextures).toBe(0);
      expect(afterClear.model3dEntries).toBe(0);
      expect(afterClear.overlayTextures).toBe(0);
      expect(afterClear.maskTextures).toBe(0);
      expect(afterClear.videoEntries).toBe(0);
      expect(afterClear.audioCachedAssets).toBe(0);

      // C. Retained JS heap after 5 cycles must stay bounded (no runaway memory leak!)
      const heapDeltaMB =
        Math.round((postCycles.jsHeapUsedMB - baseline.jsHeapUsedMB) * 100) / 100;
      const lateSlopeMB =
        Math.round((snapshots[5].jsHeapUsedMB - snapshots[2].jsHeapUsedMB) * 100) / 100;
      expect(heapDeltaMB).toBeLessThan(25);
      expect(lateSlopeMB).toBeLessThan(12);

      saveBenchmarkSection('memoryLeakVerification', {
        cycles: 5,
        baselineJsHeapMB: baseline.jsHeapUsedMB,
        postCyclesJsHeapMB: postCycles.jsHeapUsedMB,
        afterClearJsHeapMB: afterClear.jsHeapUsedMB,
        heapDeltaMB,
        lateSlopeCycle2To5MB: lateSlopeMB,
        snapshots,
      });
    } finally {
      if (app) await app.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
