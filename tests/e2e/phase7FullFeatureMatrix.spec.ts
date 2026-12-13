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
import { unzipSync, strFromU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import {
  createAnimationClip,
  createAudioClip,
  createCameraClip,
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
  createVideoObject,
  SlivieProject,
} from '@shared/schema/project';
import {
  buildDefaultScriptParams,
  createScriptRegistrationFromSource,
} from '@shared/script/scriptEngine';
import { encodeStereoPcmToWav } from '@main/export/pngEncoder';
import { probeMediaFile } from '@main/export/videoExporter';
import { importPptxFromFile } from '@main/pptx/pptxImporter';
import { inspectImageDimensions } from '@main/projectIO';
import {
  createTestGlbCubeBuffer,
  createTestPngBuffer,
} from '../helpers/syntheticMedia';

const SCREENSHOT_DIR = path.resolve(
  __dirname,
  '../../docs/test_screenshots',
);

function createSineWav(durationSec: number, freqHz = 440): Buffer {
  const sr = 48000;
  const n = Math.max(1, Math.round(durationSec * sr));
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = Math.sin((2 * Math.PI * freqHz * i) / sr) * 0.5;
    l[i] = s;
    r[i] = s;
  }
  return encodeStereoPcmToWav(l, r, sr);
}

function createSyntheticMp4Video(targetPath: string): void {
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static binary path unavailable');
  }
  execFileSync(
    ffmpegPath,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=24:duration=2.0',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'ultrafast',
      '-movflags',
      '+faststart',
      targetPath,
    ],
    { stdio: 'ignore' },
  );
}

const MATRIX_SCRIPT_SOURCE = `/* @slivie-script
 * @name Matrix Wave Drift
 * @description Phase 7 comprehensive matrix external script
 * @target object, shape, text
 * @param ampX slider "X Drift (px)" min=0 max=120 step=1 default=45
 * @param freq number "Wave Hz" min=0.2 max=5 step=0.1 default=1.0
 * @param boostGlass checkbox "Boost Specular" default=true
 * @param axisMode select "Mode" options="Wave:wave,Lift:lift" default="wave"
 */
export function evaluate(ctx, params) {
  const phase = Math.sin(ctx.time * Math.PI * 2 * params.freq + 0.6);
  if (params.axisMode === 'wave') {
    ctx.transform.x += phase * params.ampX;
  } else {
    ctx.transform.y -= Math.abs(phase) * params.ampX;
  }
  if (params.boostGlass) {
    ctx.material.glass.specularIntensity += 0.25;
  }
}
`;

function buildAllNineObjectMasterProject(assetDir: string): {
  project: SlivieProject;
  paths: {
    pngPath: string;
    mp4Path: string;
    wavPath: string;
    glbPath: string;
    scriptPath: string;
  };
} {
  fs.mkdirSync(assetDir, { recursive: true });
  const pngPath = path.join(assetDir, 'matrix_photo.png');
  const mp4Path = path.join(assetDir, 'matrix_video.mp4');
  const wavPath = path.join(assetDir, 'matrix_audio.wav');
  const glbPath = path.join(assetDir, 'matrix_cube.glb');
  const scriptPath = path.join(assetDir, 'matrix_wave.slv.js');

  fs.writeFileSync(
    pngPath,
    createTestPngBuffer(256, 256, (x, y) => [
      Math.round((x / 255) * 230) + 20,
      Math.round((y / 255) * 190) + 40,
      210,
      255,
    ]),
  );
  createSyntheticMp4Video(mp4Path);
  fs.writeFileSync(wavPath, createSineWav(3.6, 523.25));
  fs.writeFileSync(glbPath, createTestGlbCubeBuffer([0.2, 0.85, 0.98, 1.0]));
  fs.writeFileSync(scriptPath, MATRIX_SCRIPT_SOURCE, 'utf8');

  const project = createDefaultProject('Phase 7 All-9-Object Showcase');
  project.settings.duration = 4.2;
  project.settings.fps = 30;
  project.settings.background = {
    type: 'linearGradient',
    angle: 135,
    stops: [
      { offset: 0, color: '#090f1f', opacity: 1 },
      { offset: 0.5, color: '#172554', opacity: 1 },
      { offset: 1, color: '#0f766e', opacity: 1 },
    ],
  };

  // Register all media + script assets
  project.assets['ast_img'] = {
    id: 'ast_img',
    name: 'matrix_photo.png',
    kind: 'image',
    relativePath: 'assets/matrix_photo.png',
    absolutePath: pngPath,
    mimeType: 'image/png',
    width: 256,
    height: 256,
  };
  project.assets['ast_vid'] = {
    id: 'ast_vid',
    name: 'matrix_video.mp4',
    kind: 'video',
    relativePath: 'assets/matrix_video.mp4',
    absolutePath: mp4Path,
    mimeType: 'video/mp4',
    width: 320,
    height: 180,
    duration: 2.0,
  };
  project.assets['ast_aud'] = {
    id: 'ast_aud',
    name: 'matrix_audio.wav',
    kind: 'audio',
    relativePath: 'assets/matrix_audio.wav',
    absolutePath: wavPath,
    mimeType: 'audio/wav',
    duration: 3.6,
  };
  project.assets['ast_glb'] = {
    id: 'ast_glb',
    name: 'matrix_cube.glb',
    kind: 'model3d',
    relativePath: 'assets/matrix_cube.glb',
    absolutePath: glbPath,
    mimeType: 'model/gltf-binary',
  };
  project.assets['ast_scr'] = {
    id: 'ast_scr',
    name: 'matrix_wave.slv.js',
    kind: 'script',
    relativePath: 'assets/matrix_wave.slv.js',
    absolutePath: scriptPath,
    mimeType: 'application/javascript',
  };

  const regScript = createScriptRegistrationFromSource({
    id: 'scr_matrix_wave',
    sourceCode: MATRIX_SCRIPT_SOURCE,
    fallbackName: 'Matrix Wave Drift',
    assetId: 'ast_scr',
    sourcePath: scriptPath,
  });
  project.scripts.push(regScript);

  // Additional mixed tracks for Cameras, Audio & HUD
  const trkHud = createTrack({
    id: 'trk_hud',
    name: 'HUD Bar',
    colorLabel: '#22c55e',
  });
  trkHud.spaceOverride = 'hud';
  const trkCam = createTrack({
    id: 'trk_cam',
    name: '3D Cameras',
    colorLabel: '#a855f7',
  });
  const trkAud = createTrack({
    id: 'trk_aud',
    name: 'Narration Audio',
    colorLabel: '#10b981',
  });
  project.tracks.unshift(trkHud);
  project.tracks.push(trkCam, trkAud);

  // Second 3D Camera (zoomed & orbited)
  project.cameras['cam_angle'] = {
    ...project.cameras['cam_main'],
    id: 'cam_angle',
    name: '3D Hero Angle',
    x: 1020,
    y: 520,
    z: 760,
    ry: -8,
  };

  // 1. SHAPE (Background Orb + Multi-layer Liquid Glass Layer #1 + Script-driven Shape)
  const bgOrb = createShapeObject({
    id: 'obj_shape_orb',
    name: '1. Background Orb (Shape)',
    primitive: 'ellipse',
    x: 420,
    y: 440,
    width: 340,
    height: 340,
    color: '#f97316',
    glassEnabled: false,
  });
  bgOrb.transform.z = -120;

  const glassLayer1 = createShapeObject({
    id: 'obj_shape_glass1',
    name: '1b. Liquid Glass Base (Shape)',
    primitive: 'roundedRect',
    x: 470,
    y: 460,
    width: 420,
    height: 260,
    cornerRadius: 28,
    color: '#ffffff',
    glassEnabled: true,
  });
  glassLayer1.material.fill = { type: 'solid', color: '#ffffff', opacity: 0.16 };
  glassLayer1.material.glass.backdropBlur = 24;
  glassLayer1.material.glass.refractionStrength = 0.45;
  glassLayer1.scriptEffects = [
    {
      id: 'fx_matrix_1',
      scriptId: regScript.id,
      enabled: true,
      params: buildDefaultScriptParams(regScript.params),
    },
  ];

  // 2. CONTAINER (Stacked Multi-Layer Liquid Glass #2 + Stencil Clip Content + Nested Child)
  const containerObj = createContainerObject({
    id: 'obj_container',
    name: '2. Glass Clip Container',
    x: 560,
    y: 500,
    width: 340,
    height: 220,
    clipContent: true,
    glassEnabled: true,
  });
  containerObj.material.glass.backdropBlur = 30;
  containerObj.material.glass.refractionStrength = 0.55;

  const containerChild = createShapeObject({
    id: 'obj_container_child',
    name: '2b. Nested Child Star',
    primitive: 'star',
    x: 80,
    y: 0,
    width: 180,
    height: 180,
    color: '#38bdf8',
    glassEnabled: false,
  });
  containerChild.parentId = containerObj.id;

  // 3. TEXT (Kinetic Text with Count-Up / Character Animation)
  const textObj = createTextObject({
    id: 'obj_text',
    name: '3. Kinetic Headline (Text)',
    content: 'Slivie Phase 7 Full Matrix',
    x: 960,
    y: 150,
    width: 820,
    height: 92,
    fontSize: 48,
    color: '#f8fafc',
  });
  textObj.material.glass.enabled = true;
  textObj.material.glass.backdropBlur = 14;
  textObj.material.fill = { type: 'solid', color: '#0f172a', opacity: 0.35 };

  // 4. MATH (Offline MathJax SVG LaTeX Equation)
  const mathObj = createMathObject({
    id: 'obj_math',
    name: '4. LaTeX Equation (Math)',
    latex: 'E = mc^2 + \\int_0^{\\infty} e^{-x^2}\\,dx',
    x: 1460,
    y: 260,
    width: 520,
    height: 130,
    fontSize: 42,
    color: '#e2e8f0',
  });

  // 5. CODE (Syntax-Highlighted Code Block + Line Highlight)
  const codeObj = createCodeObject({
    id: 'obj_code',
    name: '5. TypeScript Block (Code)',
    code: 'export function morph(a: number, b: number, t: number) {\n  return a + (b - a) * (t * t * (3 - 2 * t));\n}\nconsole.log(morph(0, 100, 0.5));',
    language: 'typescript',
    x: 1460,
    y: 520,
    width: 560,
    height: 220,
  });
  codeObj.fontSize = 19;
  codeObj.highlightLines = '2';
  codeObj.dimOpacity = 0.4;

  // 6. CHART (Vector Bar Chart with Reveal Animation)
  const chartObj = createChartObject({
    id: 'obj_chart',
    name: '6. Benchmark Chart (Chart)',
    chartType: 'bar_vertical',
    x: 420,
    y: 840,
    width: 480,
    height: 260,
  });
  chartObj.revealProgress = 1;

  // 7. IMAGE (Imported PNG with Grading & Rounded Corners)
  const imageObj = createImageObject({
    id: 'obj_image',
    name: '7. Graded Photo (Image)',
    assetId: 'ast_img',
    x: 960,
    y: 840,
    width: 240,
    height: 240,
  });
  imageObj.cornerRadius = 24;
  imageObj.grading.saturation = 1.25;
  imageObj.grading.contrast = 1.1;

  // 8. VIDEO (Imported MP4 with Loop & Trim)
  const videoObj = createVideoObject({
    id: 'obj_video',
    name: '8. Synced Video (Video)',
    assetId: 'ast_vid',
    x: 1290,
    y: 840,
    width: 300,
    height: 170,
  });
  videoObj.loop = true;
  videoObj.muted = true;

  // 9. MODEL3D (Imported glTF/GLB 3D Cube with Directional Lighting)
  const model3dObj = createModel3DObject({
    id: 'obj_model3d',
    name: '9. glTF 3D Cube (Model3D)',
    assetId: 'ast_glb',
    x: 1660,
    y: 840,
    width: 250,
    height: 250,
  });
  model3dObj.transform.rx = 22;
  model3dObj.transform.ry = 34;

  // HUD Screen-Fixed Navigation Pill
  const hudPill = createShapeObject({
    id: 'obj_hud_pill',
    name: 'HUD Status Pill',
    primitive: 'roundedRect',
    x: 170,
    y: 66,
    width: 260,
    height: 52,
    cornerRadius: 26,
    color: '#10b981',
    glassEnabled: false,
  });
  hudPill.space = 'hud';

  const allObjects = [
    hudPill,
    containerObj,
    containerChild,
    glassLayer1,
    textObj,
    mathObj,
    codeObj,
    chartObj,
    imageObj,
    videoObj,
    model3dObj,
    bgOrb,
  ];
  for (const o of allObjects) {
    project.objects[o.id] = o;
  }

  // Place object clips on tracks (HUD on trk_hud, foreground on trk_1, midground on trk_2, bg on trk_3)
  const assignClip = (objId: string, trackId: string): void => {
    const cid = `ocl_${objId}`;
    project.clips[cid] = {
      id: cid,
      kind: 'object',
      trackId,
      objectId: objId,
      startTime: 0,
      duration: 4.2,
    };
  };
  assignClip(hudPill.id, 'trk_hud');
  assignClip(containerObj.id, 'trk_1');
  assignClip(containerChild.id, 'trk_1');
  assignClip(textObj.id, 'trk_1');
  assignClip(glassLayer1.id, 'trk_2');
  assignClip(mathObj.id, 'trk_2');
  assignClip(codeObj.id, 'trk_2');
  assignClip(chartObj.id, 'trk_2');
  assignClip(imageObj.id, 'trk_2');
  assignClip(videoObj.id, 'trk_2');
  assignClip(model3dObj.id, 'trk_2');
  assignClip(bgOrb.id, 'trk_3');

  // Hybrid To + By + Multi-target Stagger + AP Method ① & Method ② animations
  // 1. Multi-target Stagger To Animation (0.2s .. 1.4s -> reaches AP 1 at 1.5s)
  project.clips['anm_to_stagger'] = createAnimationClip({
    id: 'anm_to_stagger',
    name: 'Stagger To Shift',
    trackId: 'trk_1',
    targetObjectIds: [mathObj.id, codeObj.id],
    staggerSeconds: 0.15,
    startTime: 0.2,
    duration: 1.0,
    interpolationMode: 'to',
    channels: [
      {
        property: 'transform.y',
        keyframes: [
          {
            id: 'kf_st0',
            offset: 0,
            value: 260,
            fromCurrent: true,
            easing: { preset: 'easeInOut', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
          },
          {
            id: 'kf_st1',
            offset: 1,
            value: 310,
            easing: { preset: 'easeInOut', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
          },
        ],
      },
    ],
  });

  // 2. Method ① AP Waiting Loop (`loopUntilNextAP: true` By sine hover until AP 1 releases)
  project.clips['anm_method1_hover'] = createAnimationClip({
    id: 'anm_method1_hover',
    name: 'Method1 Floating Hover',
    trackId: 'trk_2',
    targetObjectIds: [imageObj.id],
    startTime: 0.5,
    duration: 1.0,
    interpolationMode: 'by',
    loopUntilNextAP: true,
    byWave: { enabled: true, waveform: 'sine', frequencyHz: 1.0 },
    channels: [
      {
        property: 'transform.y',
        keyframes: [
          {
            id: 'kf_m1_0',
            offset: 0,
            value: 0,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
          {
            id: 'kf_m1_1',
            offset: 1,
            value: -32,
            easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
          },
        ],
      },
    ],
  });

  // 3. 3D Model Spin + Post-AP1 To Transition
  project.clips['anm_model3d_spin'] = createAnimationClip({
    id: 'anm_model3d_spin',
    name: '3D Model Spin',
    trackId: 'trk_2',
    targetObjectIds: [model3dObj.id],
    startTime: 1.5,
    duration: 1.6,
    interpolationMode: 'to',
    channels: [
      {
        property: 'transform.ry',
        keyframes: [
          {
            id: 'kf_m3d_0',
            offset: 0,
            value: 34,
            fromCurrent: true,
            easing: { preset: 'easeInOut', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
          },
          {
            id: 'kf_m3d_1',
            offset: 1,
            value: 154,
            easing: { preset: 'easeInOut', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
          },
        ],
      },
    ],
  });

  // Camera Clips with 3D spatial flight transition
  project.clips['ccl_main'] = createCameraClip({
    id: 'ccl_main',
    trackId: 'trk_cam',
    cameraId: 'cam_main',
    startTime: 0,
    duration: 1.6,
    transitionType: 'cut',
    transitionDuration: 0,
  });
  project.clips['ccl_angle'] = createCameraClip({
    id: 'ccl_angle',
    trackId: 'trk_cam',
    cameraId: 'cam_angle',
    startTime: 1.6,
    duration: 2.6,
    transitionType: 'spatial3d',
    transitionDuration: 0.8,
  });

  // Audio Clip
  project.clips['acl_narration'] = createAudioClip({
    id: 'acl_narration',
    trackId: 'trk_aud',
    assetId: 'ast_aud',
    startTime: 0.1,
    duration: 3.4,
    gain: 0.85,
    fadeInDuration: 0.15,
    fadeOutDuration: 0.2,
  });

  // Action Points: AP 1 (Method ① wait) and AP 2 (Method ② timeline loopRegion + immediateDynamic)
  project.actionPoints = [
    {
      id: 'ap_m1',
      name: 'AP 1 Method1',
      time: 1.5,
      exportHoldSeconds: 0.4,
      exportLoopCycles: 1,
    },
    {
      id: 'ap_m2',
      name: 'AP 2 Method2 Loop',
      time: 3.1,
      loopRegion: {
        enabled: true,
        startTime: 2.3,
        endTime: 3.1,
        releaseMode: 'immediateDynamic',
      },
      exportHoldSeconds: 0.4,
      exportLoopCycles: 1,
    },
  ];

  return {
    project,
    paths: { pngPath, mp4Path, wavPath, glbPath, scriptPath },
  };
}

test.describe('Phase 7 Full-Feature & All-9-Object Comprehensive Matrix E2E', () => {
  test.setTimeout(180_000);

  let app: ElectronApplication;
  let tempDir: string;

  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p7-matrix-'));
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

  test('validates all 9 object types + multi-layer Liquid Glass + 3D/HUD + To/By/AP①② + Script + Presentation + .slv/.slvz/Relink + all Exports in one production workflow', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('main-workspace')).toBeVisible();

    const assetsDir = path.join(tempDir, 'assets');
    const { project, paths } = buildAllNineObjectMasterProject(assetsDir);

    // Save initial .slv and open it through real IPC so all 5 assets (image/video/audio/glb/script) resolve via Main
    const slvPath = path.join(tempDir, 'master_all9.slv');
    const savedInit = await mainWin.evaluate(
      async ({ proj, target }) => {
        const res = await window.slivieApi!.saveProjectSlv({
          project: proj,
          targetPath: target,
          currentFormat: 'unsaved',
        });
        return res;
      },
      { proj: project, target: slvPath },
    );
    expect(savedInit.error).toBeUndefined();
    expect(fs.existsSync(slvPath)).toBe(true);

    const openedSlv = await mainWin.evaluate(async (target) => {
      const res = await window.slivieApi!.openProjectDialog(target);
      if (res.project && window.__SLIVIE_TEST_HOOKS__?.loadProjectDirect) {
        window.__SLIVIE_TEST_HOOKS__.loadProjectDirect({
          project: res.project,
          assetStatuses: res.assetStatuses ?? {},
        });
      }
      return {
        ok: Boolean(res.project),
        format: res.format,
        objectTypes: res.project
          ? Array.from(new Set(Object.values(res.project.objects).map((o) => o.type))).sort()
          : [],
        allOnline: Object.values(res.assetStatuses ?? {}).every((s) => s.online),
      };
    }, slvPath);

    expect(openedSlv.ok).toBe(true);
    expect(openedSlv.format).toBe('slv');
    expect(openedSlv.allOnline).toBe(true);
    // Verify ALL 9 SPEC object types exist simultaneously!
    expect(openedSlv.objectTypes).toEqual([
      'chart',
      'code',
      'container',
      'image',
      'math',
      'model3d',
      'shape',
      'text',
      'video',
    ]);

    // Wait for async WebGL2 assets (glTF 3D model, MathJax SVG, Image PNG, Video MP4) to finish loading
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const media = window.__SLIVIE_TEST_HOOKS__?.getMediaDiagnostics?.();
            const res = window.__SLIVIE_TEST_HOOKS__?.getResourceDiagnostics?.();
            const glbReady = media?.models3d?.['ast_glb']?.status === 'ready';
            const vidReady = media?.videos?.['obj_video']?.ready ?? false;
            const imgReady = (res?.imageTextures ?? 0) >= 1;
            return { glbReady, vidReady, imgReady };
          }),
        { timeout: 12000 },
      )
      .toEqual({ glbReady: true, vidReady: true, imgReady: true });

    // Capture full-matrix showcase screenshot for TEST_REPORT.md!
    await mainWin.screenshot({
      path: path.join(SCREENSHOT_DIR, 'phase7_all9_objects_matrix.png'),
    });

    // Verify WebGL2 draw stats confirm World + HUD + External Script evaluation + non-blank GPU output
    const renderCheck = await mainWin.evaluate(() => {
      const px = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      const evalSnap = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      const glassObj = evalSnap?.objects?.['obj_shape_glass1'];
      return {
        worldCount: px?.stats?.worldRenderedIds.length ?? 0,
        hudCount: px?.stats?.hudRenderedIds.length ?? 0,
        scriptErrorCount: Object.keys(evalSnap?.scriptErrors ?? {}).length,
        glassXAtZero: glassObj?.transform.x ?? 0,
        glassSpecAtZero: glassObj?.material.glass.specularIntensity ?? 0,
        centerPixel: px?.centerRgba ?? [0, 0, 0, 0],
      };
    });
    expect(renderCheck.worldCount).toBeGreaterThanOrEqual(11);
    expect(renderCheck.hudCount).toBe(1);
    expect(renderCheck.scriptErrorCount).toBe(0);
    // Script `matrix_wave` adds sin(0.6)*45 ≈ +25.4px to glassLayer1.x (base 470 -> ~495.4) and +0.25 specular!
    expect(renderCheck.glassXAtZero).toBeGreaterThan(485);
    expect(renderCheck.glassSpecAtZero).toBeGreaterThan(0.5);

    // Verify External Script Auto-Generated UI appears in Inspector when selecting glassLayer1
    await mainWin.getByTestId('outliner-item-obj_shape_glass1').click();
    const scriptSection = mainWin.getByTestId('section-script-effects');
    await scriptSection.scrollIntoViewIfNeeded();
    await expect(scriptSection).toBeVisible();
    await expect(scriptSection).toContainText('Matrix Wave Drift');
    await expect(
      mainWin.getByTestId('script-param-slider-fx_matrix_1-ampX'),
    ).toBeVisible();
    await expect(
      mainWin.getByTestId('script-param-checkbox-fx_matrix_1-boostGlass'),
    ).toBeChecked();
    await expect(
      mainWin.getByTestId('script-param-select-fx_matrix_1-axisMode'),
    ).toHaveValue('wave');

    // Verify Undo / Redo (Ctrl+Z / Ctrl+Y) on live scene edit
    const nameBefore = await mainWin.getByTestId('input-object-name').inputValue();
    await mainWin.getByTestId('input-object-name').fill('Renamed Glass Hero');
    await expect(mainWin.getByTestId('outliner-item-obj_shape_glass1')).toContainText(
      'Renamed Glass Hero',
    );
    await mainWin.getByTestId('btn-undo').click();
    await expect(mainWin.getByTestId('input-object-name')).toHaveValue(nameBefore);
    await mainWin.getByTestId('btn-redo').click();
    await expect(mainWin.getByTestId('input-object-name')).toHaveValue(
      'Renamed Glass Hero',
    );
    await mainWin.getByTestId('btn-undo').click();

    // Verify Rehearsal Mode AP Method ① & Method ② Waiting Loop + Release
    await mainWin.getByTestId('select-playback-mode').selectOption('rehearsal');
    await mainWin.getByTestId('btn-timeline-stop').click();
    await mainWin.getByTestId('btn-timeline-play').click();
    // Wait until Rehearsal reaches AP 1 (t = 1.5s) and shows Release AP button
    await expect(mainWin.getByTestId('btn-release-ap')).toBeVisible({
      timeout: 8000,
    });
    await expect(mainWin.getByTestId('btn-release-ap')).toContainText('AP 1');
    // Let Method ① hover wait briefly, then release dynamically
    await mainWin.waitForTimeout(250);
    await mainWin.getByTestId('btn-release-ap').click();
    // Wait until Rehearsal reaches AP 2 (Method ② loopRegion [2.3..3.1])
    await expect(mainWin.getByTestId('btn-release-ap')).toBeVisible({
      timeout: 8000,
    });
    await expect(mainWin.getByTestId('btn-release-ap')).toContainText('AP 2');
    await mainWin.waitForTimeout(250);
    await mainWin.getByTestId('btn-release-ap').click();
    await mainWin.waitForTimeout(250);
    await mainWin.getByTestId('btn-timeline-stop').click();

    // Verify Dual-Window Presentation Mode (Audience + Presenter Tool) on this All-9-Objects project
    await mainWin.getByTestId('btn-presentation-menu').click();
    await mainWin.getByTestId('btn-present-dual-preview').click();
    await expect.poll(() => app.windows().length, { timeout: 10000 }).toBe(3);

    const audienceWin = app
      .windows()
      .find((w) => w.url().includes('windowMode=audience'))!;
    const presenterWin = app
      .windows()
      .find((w) => w.url().includes('windowMode=presenter'))!;
    expect(audienceWin).toBeDefined();
    expect(presenterWin).toBeDefined();

    await expect(audienceWin.getByTestId('audience-webgl-canvas')).toBeVisible();
    await expect(presenterWin.getByTestId('presenter-next-canvas')).toBeVisible();

    // Verify Blackout (B) produces pure black GPU pixel, then restore, then End Show
    await presenterWin.getByTestId('btn-presenter-blackout').click();
    await expect
      .poll(
        async () =>
          audienceWin.evaluate(() => {
            const px = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
            return px?.centerRgba ?? [255, 255, 255, 255];
          }),
        { timeout: 5000 },
      )
      .toEqual([0, 0, 0, 255]);
    await presenterWin.getByTestId('btn-presenter-blackout').click();

    // End presentation cleanly
    await presenterWin.getByTestId('btn-presenter-end').click();
    await expect.poll(() => app.windows().length, { timeout: 8000 }).toBe(1);

    // Verify Media Offline Detection & Relink + .slvz Self-Contained Package Roundtrip
    const movedDir = path.join(tempDir, 'relocated_assets');
    fs.mkdirSync(movedDir, { recursive: true });
    const movedPng = path.join(movedDir, 'matrix_photo.png');
    fs.renameSync(paths.pngPath, movedPng);

    const offlineCheck = await mainWin.evaluate(async (target) => {
      const opened = await window.slivieApi!.openProjectDialog(target);
      return {
        imgOnlineBefore: opened.assetStatuses?.['ast_img']?.online ?? true,
        project: opened.project,
      };
    }, slvPath);
    expect(offlineCheck.imgOnlineBefore).toBe(false);

    const relinkRes = await mainWin.evaluate(
      async ({ proj, folder, projPath }) => {
        return await window.slivieApi!.relinkMissingAssetsByFolder({
          project: proj,
          missingAssetIds: ['ast_img'],
          explicitFolder: folder,
          currentProjectPath: projPath,
        });
      },
      {
        proj: offlineCheck.project!,
        folder: movedDir,
        projPath: slvPath,
      },
    );
    expect(relinkRes.relinkedIds).toEqual(['ast_img']);
    expect(relinkRes.assetStatuses['ast_img'].online).toBe(true);

    // Save self-contained .slvz package with relinked assets merged cleanly
    const slvzPath = path.join(tempDir, 'master_all9.slvz');
    const pkgProject = {
      ...offlineCheck.project!,
      assets: {
        ...offlineCheck.project!.assets,
        ...relinkRes.updatedAssets,
      },
    };
    const pkgSaved = await mainWin.evaluate(
      async ({ proj, target, curPath }) => {
        return await window.slivieApi!.saveProjectPackageSlvz({
          project: proj,
          targetPath: target,
          currentProjectPath: curPath,
        });
      },
      { proj: pkgProject, target: slvzPath, curPath: slvPath },
    );
    expect(pkgSaved.error).toBeUndefined();
    expect(fs.existsSync(slvzPath)).toBe(true);

    // Delete original asset folders completely and open .slvz via UI Open button to verify 100% online + one-way .slv Save disable (SPEC §1.3)!
    fs.rmSync(assetsDir, { recursive: true, force: true });
    fs.rmSync(movedDir, { recursive: true, force: true });

    await app.evaluate(async ({ dialog }, targetFile) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [targetFile],
      })) as typeof dialog.showOpenDialog;
    }, slvzPath);
    await mainWin.getByTestId('btn-open-project').click();
    await expect(mainWin.getByTestId('badge-project-format')).toHaveText('SLVZ', {
      timeout: 8000,
    });
    await expect(mainWin.getByTestId('btn-save-slv')).toBeDisabled();

    const reopenedPkg = await mainWin.evaluate(async (target) => {
      const res = await window.slivieApi!.openProjectDialog(target);
      return {
        format: res.format,
        objectCount: Object.keys(res.project?.objects ?? {}).length,
        allOnline: Object.values(res.assetStatuses ?? {}).every((s) => s.online),
        project: res.project,
        assetStatuses: res.assetStatuses,
      };
    }, slvzPath);
    expect(reopenedPkg.format).toBe('slvz');
    expect(reopenedPkg.objectCount).toBe(12);
    expect(Object.keys(reopenedPkg.project?.assets ?? {}).length).toBe(5);
    expect(reopenedPkg.allOnline).toBe(true);

    // Verify ALL Export Formats directly from the All-9-Object .slvz project (using live WebGL2 Offline Worker):
    const exportDir = path.join(tempDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    const modeAPath = path.join(exportDir, 'matrix_mode_a.pptx');
    const modeBPath = path.join(exportDir, 'matrix_mode_b.pptx');
    const mp4OutPath = path.join(exportDir, 'matrix_video.mp4');
    const pdfOutPath = path.join(exportDir, 'matrix_slides.pdf');
    const pngOutDir = path.join(exportDir, 'png_seq');
    fs.mkdirSync(pngOutDir, { recursive: true });

    const exportResults = await mainWin.evaluate(
      async ({ proj, statuses, modeAPath: pA, modeBPath: pB, mp4OutPath: pV, pdfOutPath: pPdf, pngOutDir: pPng }) => {
        const api = window.slivieApi!;
        const rA = await api.startExport({
          jobId: 'mat_mode_a',
          format: 'pptx-mode-a',
          project: proj,
          assetStatuses: statuses,
          explicitOutputPath: pA,
          pptxModeA: {
            glassStrategy: 'baked-blur',
            morphDurationSeconds: 0.8,
            includeAudio: true,
          },
        });
        const rB = await api.startExport({
          jobId: 'mat_mode_b',
          format: 'pptx-mode-b',
          project: proj,
          assetStatuses: statuses,
          explicitOutputPath: pB,
          pptxModeB: {
            width: 640,
            height: 360,
            fps: 15,
            crf: 26,
            includeAudio: true,
            autoPlay: true,
          },
        });
        const rMp4 = await api.startExport({
          jobId: 'mat_mp4',
          format: 'mp4',
          project: proj,
          assetStatuses: statuses,
          explicitOutputPath: pV,
          video: {
            format: 'mp4',
            width: 640,
            height: 360,
            fps: 24,
            includeAudio: true,
            apTimingMode: 'uniform-override',
            uniformHoldSeconds: 0.3,
            uniformLoopCycles: 1,
            qualityCrf: 26,
          },
        });
        const rPdf = await api.startExport({
          jobId: 'mat_pdf',
          format: 'pdf',
          project: proj,
          assetStatuses: statuses,
          explicitOutputPath: pPdf,
          pdf: { width: 960, height: 540 },
        });
        const rPng = await api.startExport({
          jobId: 'mat_png',
          format: 'png-sequence',
          project: proj,
          assetStatuses: statuses,
          explicitOutputPath: pPng,
          pngSequence: { width: 960, height: 540, filePrefix: 'matrix' },
        });
        return { rA, rB, rMp4, rPdf, rPng };
      },
      {
        proj: reopenedPkg.project!,
        statuses: reopenedPkg.assetStatuses!,
        modeAPath,
        modeBPath,
        mp4OutPath,
        pdfOutPath,
        pngOutDir,
      },
    );

    // 1. Validate Mode A .pptx (baked-blur Glass PNGs + Morph + Re-import via Phase 6A)
    expect(exportResults.rA.canceled).toBe(false);
    expect(exportResults.rA.error).toBeUndefined();
    expect(exportResults.rA.slideCount).toBe(2); // 2 AP arrival states
    const zipA = unzipSync(new Uint8Array(fs.readFileSync(modeAPath)));
    const slide2Xml = strFromU8(zipA['ppt/slides/slide2.xml']);
    expect(slide2Xml).toContain('p159:morph');
    const reimportedA = importPptxFromFile(modeAPath, {
      extractMediaDir: path.join(exportDir, 'reimp_a'),
    });
    expect(reimportedA.report.slideCount).toBe(2);
    expect(Object.keys(reimportedA.project.objects).length).toBeGreaterThan(5);

    // 2. Validate Mode B .pptx (Video embedded + ffprobe + Re-import)
    expect(exportResults.rB.canceled).toBe(false);
    expect(exportResults.rB.error).toBeUndefined();
    const zipB = unzipSync(new Uint8Array(fs.readFileSync(modeBPath)));
    const embeddedMp4Key = Object.keys(zipB).find((k) => k.endsWith('.mp4'))!;
    expect(embeddedMp4Key).toBeDefined();
    const extractedMp4 = path.join(exportDir, 'modeb_probe.mp4');
    fs.writeFileSync(extractedMp4, Buffer.from(zipB[embeddedMp4Key]));
    const modeBProbe = await probeMediaFile(extractedMp4);
    expect(modeBProbe.videoStream?.codecName).toBe('h264');
    expect(modeBProbe.videoStream?.width).toBe(640);
    expect(modeBProbe.videoStream?.height).toBe(360);
    const reimportedB = importPptxFromFile(modeBPath, {
      extractMediaDir: path.join(exportDir, 'reimp_b'),
    });
    expect(
      Object.values(reimportedB.project.objects).some((o) => o.type === 'video'),
    ).toBe(true);

    // 3. Validate MP4 Export via ffprobe-static
    expect(exportResults.rMp4.canceled).toBe(false);
    expect(exportResults.rMp4.error).toBeUndefined();
    const mp4Probe = await probeMediaFile(mp4OutPath);
    expect(mp4Probe.videoStream?.codecName).toBe('h264');
    expect(mp4Probe.audioStream?.codecName).toBe('aac');
    expect(mp4Probe.videoStream?.width).toBe(640);
    expect(mp4Probe.videoStream?.height).toBe(360);
    expect(mp4Probe.durationSeconds).toBeGreaterThan(4.2);

    // 4. Validate PDF Export via pdf-lib
    expect(exportResults.rPdf.canceled).toBe(false);
    expect(exportResults.rPdf.error).toBeUndefined();
    const pdfDoc = await PDFDocument.load(fs.readFileSync(pdfOutPath));
    expect(pdfDoc.getPageCount()).toBe(2);

    // 5. Validate PNG Sequence dimensions & non-identical pixels between AP 1 & AP 2
    expect(exportResults.rPng.canceled).toBe(false);
    expect(exportResults.rPng.error).toBeUndefined();
    expect(exportResults.rPng.outputFiles?.length).toBe(2);
    const png1 = fs.readFileSync(exportResults.rPng.outputFiles![0]);
    const png2 = fs.readFileSync(exportResults.rPng.outputFiles![1]);
    expect(inspectImageDimensions(png1, 'image/png')).toEqual({
      width: 960,
      height: 540,
    });
    expect(Buffer.compare(png1, png2)).not.toBe(0);
  });
});
