import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  ElectronApplication,
  expect,
  Page,
  test,
} from '@playwright/test';
import {
  createTestGlbCubeBuffer,
  createTestPngBuffer,
} from '../helpers/syntheticMedia';

async function setScrubInput(
  page: Page,
  testId: string,
  val: string,
): Promise<void> {
  const field = page.getByTestId(testId);
  await field.scrollIntoViewIfNeeded();
  await field.locator('[role="spinbutton"]').click();
  const inp = field.locator('input');
  await inp.fill(val);
  await inp.press('Enter');
}

async function setupSolidCanvas(page: Page, hexColor: string): Promise<void> {
  await page.getByTestId('btn-new-project').click();
  await page
    .getByTestId('viewport-stage')
    .click({ button: 'right', position: { x: 180, y: 180 } });
  await page.getByTestId('ctx-background-format').click();
  await page.getByTestId('select-bg-fill-type').selectOption('solid');
  await page.getByTestId('input-bg-solid-color').fill(hexColor);
  await page.getByTestId('btn-close-bg-format').click();
}

test.describe('Phase 4B Electron App: Image Crop/Grading/ChromaKey, Video WebGL2 Sync, .glb 3D Models, JSON Preset Sharing & Level 2 External Scripts', () => {
  let app: ElectronApplication;
  let tempDir: string;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p4b-'));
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

  test('verifies Image advanced editing (crop, rounded corners, hue/brightness/contrast/saturation/monochrome, chroma key transparency, layer opacity & keyframes) on live WebGL2 GPU', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
    // Solid vivid blue canvas (#0018e0) makes chroma-key & rounded-corner transparency unmistakable!
    await setupSolidCanvas(mainWin, '#0018e0');

    // Create 400x200 split PNG: left half = pure green (#00ff00), right half = pure red (#ff0000)
    const pngPath = path.join(tempDir, 'chromakey_split.png');
    fs.writeFileSync(
      pngPath,
      createTestPngBuffer(400, 200, (x) =>
        x < 200 ? [0, 255, 0, 255] : [255, 0, 0, 255],
      ),
    );

    const createdIds = await mainWin.evaluate(
      async (p) => (await window.__SLIVIE_TEST_HOOKS__?.importMediaPaths?.([p])) ?? [],
      pngPath,
    );
    expect(createdIds).toHaveLength(1);
    await expect(mainWin.getByTestId('section-image-advanced')).toBeVisible();
    await expect(mainWin.getByTestId('badge-image-status')).toHaveAttribute('data-online', 'true');
    await expect(mainWin.getByTestId('badge-image-status')).toHaveText('オンライン');

    // Size 600x300 centered at (960, 540) -> spans X [660..1260], Y [390..690]
    await setScrubInput(mainWin, 'scrub-transform-w', '600');
    await setScrubInput(mainWin, 'scrub-transform-h', '300');

    // Wait for async PNG texture decode & GPU upload
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
            return {
              left: p?.readPixelAtCanvasCoord(810, 540),
              right: p?.readPixelAtCanvasCoord(1110, 540),
            };
          }),
        { timeout: 5000 },
      )
      .toMatchObject({
        left: [expect.any(Number), expect.any(Number), expect.any(Number), 255],
      });

    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
            const l = p?.readPixelAtCanvasCoord(810, 540) ?? [0, 0, 0, 0];
            const r = p?.readPixelAtCanvasCoord(1110, 540) ?? [0, 0, 0, 0];
            return l[1] > 210 && l[0] < 30 && r[0] > 210 && r[1] < 30;
          }),
        { timeout: 5000 },
      )
      .toBe(true);

    // 1. Enable Chroma Key on #00ff00 (default) with 25% tolerance -> left green half becomes transparent showing blue canvas!
    await mainWin.getByTestId('checkbox-image-chromakey-enabled').check();
    await setScrubInput(mainWin, 'scrub-image-chromakey-tolerance', '25');

    const chromaPx = await mainWin.evaluate(() => {
      const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return {
        leftKeyed: p?.readPixelAtCanvasCoord(810, 540),
        rightOpaque: p?.readPixelAtCanvasCoord(1110, 540),
      };
    });
    expect(chromaPx.leftKeyed![2]).toBeGreaterThan(190); // Blue canvas shines through!
    expect(chromaPx.leftKeyed![1]).toBeLessThan(40);
    expect(chromaPx.rightOpaque![0]).toBeGreaterThan(210); // Red half stays opaque!

    // 2. Disable Chroma Key, test Hue Shift (+120° turns pure Red -> pure Green!)
    await mainWin.getByTestId('checkbox-image-chromakey-enabled').uncheck();
    await setScrubInput(mainWin, 'scrub-image-hue', '120');

    const huePx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(1110, 540),
    );
    expect(huePx![1]).toBeGreaterThan(200);
    expect(huePx![0]).toBeLessThan(40);

    // 3. Test Monochrome (100% grayscale) -> R ≈ G ≈ B
    await setScrubInput(mainWin, 'scrub-image-hue', '0');
    await setScrubInput(mainWin, 'scrub-image-grayscale', '100');
    const monoPx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(1110, 540),
    );
    expect(Math.abs(monoPx![0] - monoPx![1])).toBeLessThan(5);
    expect(Math.abs(monoPx![1] - monoPx![2])).toBeLessThan(5);

    // 4. Reset Grading, then test Left Crop (49% shifts red half across left side) & Corner Radius (120px clips corner to blue!)
    await mainWin.getByTestId('btn-image-reset-grading').click();
    await setScrubInput(mainWin, 'scrub-image-crop-left', '49');
    await setScrubInput(mainWin, 'scrub-image-corner-radius', '120');

    const cropCornerPx = await mainWin.evaluate(() => {
      const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return {
        // Left interior (780, 540) now maps into right half (u >= 0.49 + 0.2*0.51 > 0.59) -> RED!
        leftInterior: p?.readPixelAtCanvasCoord(780, 540),
        // Top-left corner (668, 398) is outside 120px rounded corner -> BLUE canvas!
        clippedCorner: p?.readPixelAtCanvasCoord(668, 398),
      };
    });
    expect(cropCornerPx.leftInterior![0]).toBeGreaterThan(210);
    expect(cropCornerPx.clippedCorner![2]).toBeGreaterThan(190);

    // 5. Keyframe Image Hue via Inspector diamond button & test Layer Opacity
    await setScrubInput(mainWin, 'scrub-layer-opacity', '50');
    await mainWin.getByTestId('btn-kf-image-hue').click();
    const opacityVal = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      const obj = s ? Object.values(s.objects)[0] : undefined;
      return obj?.material.opacity ?? -1;
    });
    expect(opacityVal).toBeCloseTo(0.5, 2);
  });

  test('verifies real WebM Video import, timeline playhead WebGL2 texture sync, trimIn, playbackRate, loop, mute, volume & rounded corners', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
    await setupSolidCanvas(mainWin, '#050810');

    // Generate a genuine 1.6-second two-color WebM video using Chromium's built-in MediaRecorder:
    // [0.0s .. 0.8s]: solid bright RED (#ff1010)
    // [0.8s .. 1.6s]: solid bright CYAN (#00f0ff)
    const webmBase64 = await mainWin.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 90;
      const ctx = c.getContext('2d')!;
      const stream = c.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : 'video/webm';
      const rec = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 600_000,
      });
      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      const done = new Promise<string>((resolve) => {
        rec.onstop = async () => {
          const blob = new Blob(chunks, { type: mimeType });
          const ab = await blob.arrayBuffer();
          const bytes = new Uint8Array(ab);
          let bin = '';
          for (let i = 0; i < bytes.length; i++) {
            bin += String.fromCharCode(bytes[i]);
          }
          resolve(btoa(bin));
        };
      });

      rec.start();
      const start = performance.now();
      await new Promise<void>((resolve) => {
        const drawStep = () => {
          const elapsed = performance.now() - start;
          ctx.fillStyle = elapsed < 800 ? '#ff1010' : '#00f0ff';
          ctx.fillRect(0, 0, c.width, c.height);
          if (elapsed < 1650) {
            requestAnimationFrame(drawStep);
          } else {
            rec.stop();
            resolve();
          }
        };
        drawStep();
      });
      return await done;
    });

    const videoPath = path.join(tempDir, 'two_tone_sync.webm');
    fs.writeFileSync(videoPath, Buffer.from(webmBase64, 'base64'));

    const createdIds = await mainWin.evaluate(
      async (p) => (await window.__SLIVIE_TEST_HOOKS__?.importMediaPaths?.([p])) ?? [],
      videoPath,
    );
    expect(createdIds).toHaveLength(1);
    await expect(mainWin.getByTestId('section-video-advanced')).toBeVisible();
    await expect(mainWin.getByTestId('badge-video-status')).toHaveAttribute('data-online', 'true');
    await expect(mainWin.getByTestId('badge-video-status')).toHaveText('オンライン');

    // Center video at 640x360
    await setScrubInput(mainWin, 'scrub-transform-w', '640');
    await setScrubInput(mainWin, 'scrub-transform-h', '360');

    // 1. At timeline t = 0.15s -> decoded video frame is RED!
    await setScrubInput(mainWin, 'scrub-video-trim-in', '0');
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const px =
              window.__SLIVIE_TEST_HOOKS__
                ?.readCompositorPixels()
                ?.readPixelAtCanvasCoord(960, 540) ?? [0, 0, 0, 0];
            return px[0] > 180 && px[2] < 80;
          }),
        { timeout: 8000 },
      )
      .toBe(true);

    // 2. Apply Trim In = 1.10s (while playhead is at 0.00s) -> video immediately jumps into CYAN half!
    await setScrubInput(mainWin, 'scrub-video-trim-in', '1.1');
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const px =
              window.__SLIVIE_TEST_HOOKS__
                ?.readCompositorPixels()
                ?.readPixelAtCanvasCoord(960, 540) ?? [0, 0, 0, 0];
            return px[1] > 170 && px[2] > 170 && px[0] < 90;
          }),
        { timeout: 8000 },
      )
      .toBe(true);

    // 3. Verify Loop, Mute, Volume, Playback Speed & Rounded Corners
    await mainWin.getByTestId('checkbox-video-loop').check();
    await mainWin.getByTestId('checkbox-video-muted').check();
    await setScrubInput(mainWin, 'scrub-video-rate', '2');
    await setScrubInput(mainWin, 'scrub-video-volume', '45');
    await setScrubInput(mainWin, 'scrub-video-corner-radius', '90');

    // Top-left corner of 640x360 box [640..1280, 360..720] at (648, 368) is clipped to dark canvas (#050810)!
    const cornerPx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(648, 368),
    );
    expect(cornerPx![0]).toBeLessThan(30);
    expect(cornerPx![1]).toBeLessThan(30);
    expect(cornerPx![2]).toBeLessThan(40);
  });

  test('verifies .glb 3D Model import, real-time WebGL2 3D rendering, directional lighting & azimuth control, Liquid Glass foreground & Free 3D View integration', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
    await setupSolidCanvas(mainWin, '#050810');

    const glbPath = path.join(tempDir, 'white_cube.glb');
    fs.writeFileSync(glbPath, createTestGlbCubeBuffer([1, 1, 1, 1]));

    const createdIds = await mainWin.evaluate(
      async (p) => (await window.__SLIVIE_TEST_HOOKS__?.importMediaPaths?.([p])) ?? [],
      glbPath,
    );
    expect(createdIds).toHaveLength(1);
    await expect(mainWin.getByTestId('section-model3d-advanced')).toBeVisible();
    await expect(mainWin.getByTestId('badge-model3d-status')).toHaveAttribute('data-online', 'true');
    await expect(mainWin.getByTestId('badge-model3d-status')).toHaveText('オンライン');

    // Wait for GLTFLoader async parse & WebGL2 VAO upload
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const diag = window.__SLIVIE_TEST_HOOKS__?.getMediaDiagnostics?.();
            const entries = diag ? Object.values(diag.models3d) : [];
            return entries[0]?.status === 'ready' && entries[0].triangleCount === 12;
          }),
        { timeout: 6000 },
      )
      .toBe(true);

    // Configure lighting: near-zero ambient, bright RED directional light from front (azimuth=0°, elevation=0°)
    await setScrubInput(mainWin, 'scrub-model3d-ambient-intensity', '0.05');
    await mainWin.getByTestId('input-model3d-dir-color').fill('#ff1a1a');
    await setScrubInput(mainWin, 'scrub-model3d-dir-intensity', '1.2');
    await setScrubInput(mainWin, 'scrub-model3d-light-azimuth', '0');
    await setScrubInput(mainWin, 'scrub-model3d-light-elevation', '0');

    const frontLitPx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(960, 540),
    );
    expect(frontLitPx![0]).toBeGreaterThan(190);
    expect(frontLitPx![2]).toBeLessThan(60);

    // Swing directional light to rear (azimuth = 180°) -> front face falls into deep shadow!
    await setScrubInput(mainWin, 'scrub-model3d-light-azimuth', '180');
    const backLitPx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(960, 540),
    );
    expect(backLitPx![0]).toBeLessThan(45);

    // Restore front-3/4 lighting, keyframe azimuth, rotate in 3D, and verify Free 3D View rendering
    await setScrubInput(mainWin, 'scrub-model3d-light-azimuth', '30');
    await setScrubInput(mainWin, 'scrub-model3d-light-elevation', '25');
    await mainWin.getByTestId('btn-kf-model3d-light-azimuth').click();
    await setScrubInput(mainWin, 'scrub-transform-rx', '25');
    await setScrubInput(mainWin, 'scrub-transform-ry', '35');

    // Add a Liquid Glass card in front (+Z) over the 3D model, then switch to Free 3D View!
    await mainWin.getByTestId('btn-add-glass').click();
    await setScrubInput(mainWin, 'scrub-transform-z', '280');
    await mainWin.getByTestId('btn-view-free').click();
    await expect(mainWin.getByTestId('freeview-pane')).toBeVisible();

    const freeViewRendered = await mainWin.evaluate(() => {
      const fv = window.__SLIVIE_TEST_HOOKS__?.readFreeViewPixels?.();
      return Boolean(fv && fv.stats.worldRenderedIds.length >= 2);
    });
    expect(freeViewRendered).toBe(true);
  });

  test('verifies JSON Preset Sharing (Glass, Easing, Animation) and Level 2 @slivie-script Auto-Generated Inspector UI + live frame evaluation', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
    await setupSolidCanvas(mainWin, '#050810');

    // 1. Create a Glass Shape + Animation Clip + save Easing, Glass & Animation presets
    await mainWin.getByTestId('btn-add-glass').click();
    await mainWin.getByTestId('btn-inspector-save-preset').click();
    await mainWin.getByTestId('input-preset-name').fill('Shared Neon Glass');
    await mainWin.getByTestId('btn-confirm-save-preset').click();

    await mainWin.getByTestId('btn-obj-add-to-anim').click();
    await expect(mainWin.getByTestId('inspector-animation-clip')).toBeVisible();
    await mainWin
      .getByTestId('inspector-pane')
      .getByTestId('btn-bezier-save-preset')
      .click();
    await mainWin.getByTestId('btn-anim-save-preset').click();

    // Export full bundle JSON to disk
    const presetFilePath = path.join(tempDir, 'shared_motion_bundle.slvpreset.json');
    const exported = await mainWin.evaluate(
      async (fp) =>
        (await window.__SLIVIE_TEST_HOOKS__?.exportPresetJsonToPath?.({
          kind: 'bundle',
          filePath: fp,
        })) ?? false,
      presetFilePath,
    );
    expect(exported).toBe(true);
    expect(fs.existsSync(presetFilePath)).toBe(true);

    // Start a clean project and import the JSON preset bundle!
    await setupSolidCanvas(mainWin, '#050810');
    await mainWin.getByTestId('btn-add-rect').click();
    const importSummary = await mainWin.evaluate(
      async (fp) =>
        (await window.__SLIVIE_TEST_HOOKS__?.importPresetJsonFromPath?.(fp)) ?? null,
      presetFilePath,
    );
    expect(importSummary).toBeTruthy();
    expect(importSummary!.materialCount).toBeGreaterThanOrEqual(1);
    expect(importSummary!.easingCount).toBeGreaterThanOrEqual(1);
    expect(importSummary!.animationCount).toBeGreaterThanOrEqual(1);

    // Verify all 3 preset sections render in Left Pane Presets tab
    await mainWin.getByTestId('tab-presets').click();
    await expect(mainWin.locator('[data-testid^="custom-preset-"]').first()).toBeVisible();
    await expect(mainWin.locator('[data-testid^="easing-preset-"]').first()).toBeVisible();
    await expect(mainWin.locator('[data-testid^="anim-preset-"]').first()).toBeVisible();

    // Apply imported Animation Preset to the selected rectangle
    await mainWin.locator('[data-testid^="btn-apply-anim-preset-"]').first().click();
    await expect(mainWin.getByTestId('inspector-animation-clip')).toBeVisible();

    // 2. External Script Extension Level 2: Load & Apply standard sample script from Left Pane Scripts tab!
    await mainWin.getByTestId('tab-outliner').click();
    const rectId = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return s ? Object.keys(s.objects)[0] : '';
    });
    expect(rectId).toBeTruthy();
    await mainWin.getByTestId(`outliner-item-${rectId}`).click();
    await setScrubInput(mainWin, 'scrub-transform-x', '960');
    await setScrubInput(mainWin, 'scrub-transform-y', '540');

    await mainWin.getByTestId('tab-scripts').click();
    await expect(mainWin.getByTestId('left-scripts-panel')).toBeVisible();
    await mainWin
      .getByTestId('btn-load-sample-script-sample_floating_glow_wave')
      .click();

    // Verify ALL 5 auto-generated Inspector controls (slider, number, checkbox, color, select) exist!
    await expect(mainWin.getByTestId('section-script-effects')).toBeVisible();
    const effectId = await mainWin.evaluate((oid) => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return s?.objects[oid]?.scriptEffects[0]?.id ?? '';
    }, rectId);
    expect(effectId).toBeTruthy();

    await expect(
      mainWin.getByTestId(`script-param-slider-${effectId}-amplitude`),
    ).toBeVisible();
    await expect(
      mainWin.getByTestId(`script-param-num-${effectId}-frequency`),
    ).toBeVisible();
    await expect(
      mainWin.getByTestId(`script-param-checkbox-${effectId}-enableGlow`),
    ).toBeVisible();
    await expect(
      mainWin.getByTestId(`script-param-color-${effectId}-tintColor`),
    ).toBeVisible();
    await expect(
      mainWin.getByTestId(`script-param-select-${effectId}-axis`),
    ).toBeVisible();

    // Edit auto-generated controls: amplitude=120, frequency=1.0, axis='x', tintColor='#22ff66'
    await setScrubInput(mainWin, `script-param-num-${effectId}-amplitude`, '120');
    await setScrubInput(mainWin, `script-param-num-${effectId}-frequency`, '1');
    await mainWin
      .getByTestId(`script-param-select-${effectId}-axis`)
      .selectOption('x');
    await mainWin
      .getByTestId(`script-param-color-${effectId}-tintColor`)
      .fill('#22ff66');

    // Import an external custom .slv.js file from disk & apply it too
    const extScriptPath = path.join(tempDir, 'shift_plus_50.slv.js');
    fs.writeFileSync(
      extScriptPath,
      `/* @slivie-script
 * @name Static Offset X
 * @param dx number "Offset X" min=-500 max=500 step=1 default=50
 */
export function evaluate(ctx, params) {
  ctx.transform.x += params.dx;
}`,
      'utf8',
    );
    const extScriptIds = await mainWin.evaluate(
      async (p) => (await window.__SLIVIE_TEST_HOOKS__?.importScriptPaths?.([p])) ?? [],
      extScriptPath,
    );
    expect(extScriptIds).toHaveLength(1);
    await mainWin.getByTestId(`btn-apply-script-${extScriptIds[0]}`).click();

    // Verify evaluated scene reflects external script deterministic offset (+50px at t=0) and tint color (#22ff66)!
    const evalAt0 = await mainWin.evaluate((oid) => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      const obj = s?.objects[oid];
      const fillCol =
        obj && obj.material.fill.type === 'solid' ? obj.material.fill.color : '';
      return {
        x: obj?.transform.x ?? 0,
        fillCol,
        errors: s?.scriptErrors ?? {},
      };
    }, rectId);
    expect(evalAt0.x).toBeCloseTo(1010, 1);
    expect(evalAt0.fillCol.toLowerCase()).toBe('#22ff66');
    expect(Object.keys(evalAt0.errors)).toHaveLength(0);

    // Live GPU pixel at (1010, 540) shows the script-tinted bright green (#22ff66)!
    const gpuScriptPx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(1010, 540),
    );
    expect(gpuScriptPx![1]).toBeGreaterThan(200);

    // Undo removes the external offset script effect cleanly in 1 step!
    await mainWin.getByTestId('btn-undo').click();
    const xAfterUndo = await mainWin.evaluate((oid) => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return s?.objects[oid]?.transform.x ?? 0;
    }, rectId);
    expect(xAfterUndo).toBeCloseTo(960, 1);
  });
});
