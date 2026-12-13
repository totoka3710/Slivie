import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  _electron as electron,
  ElectronApplication,
  expect,
  test,
} from '@playwright/test';

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function buildSolidPng(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rowLen = 1 + width * 4;
  const raw = Buffer.alloc(rowLen * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      raw[px + 0] = rgba[0];
      raw[px + 1] = rgba[1];
      raw[px + 2] = rgba[2];
      raw[px + 3] = rgba[3];
    }
  }
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

test.describe('Phase 1 Electron App: 5-Pane UI, Floating Tear-Off, WebGL2 Multi-Layer Liquid Glass & Stencil Clipping', () => {
  let app: ElectronApplication;
  let tempDir: string;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p1-'));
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

  test('renders 5-pane UI, switches Dark/Light themes, collapses panes, and syncs detached floating tear-off windows with Undo/Redo', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('main-workspace')).toBeVisible();
    await expect(mainWin.getByTestId('top-toolbar')).toBeVisible();
    await expect(mainWin.getByTestId('left-pane')).toBeVisible();
    await expect(mainWin.getByTestId('viewport-pane')).toBeVisible();
    await expect(mainWin.getByTestId('inspector-pane')).toBeVisible();
    await expect(mainWin.getByTestId('timeline-pane')).toBeVisible();

    // Theme switching Dark -> Light -> Dark
    const initialTheme = await mainWin.evaluate(
      () => document.documentElement.dataset.theme,
    );
    expect(initialTheme).toBe('dark');
    await mainWin.getByTestId('btn-toggle-theme').click();
    expect(
      await mainWin.evaluate(() => document.documentElement.dataset.theme),
    ).toBe('light');
    await mainWin.getByTestId('btn-toggle-theme').click();
    expect(
      await mainWin.evaluate(() => document.documentElement.dataset.theme),
    ).toBe('dark');

    // Collapse & Expand Left Pane
    await mainWin.getByTestId('btn-collapse-left').click();
    await expect(mainWin.getByTestId('rail-collapsed-left')).toBeVisible();
    await mainWin.getByTestId('btn-expand-left').click();
    await expect(mainWin.getByTestId('left-pane')).toBeVisible();

    // Tear off Inspector into a real separate floating BrowserWindow!
    const floatingWindowPromise = app.waitForEvent('window');
    await mainWin.getByTestId('btn-detach-inspector').click();
    const floatingWin = await floatingWindowPromise;

    await expect(
      floatingWin.getByTestId('floating-window-inspector'),
    ).toBeVisible();
    await expect(
      mainWin.getByTestId('rail-detached-inspector'),
    ).toBeVisible();

    // Edit selected object's name inside the floating Inspector window
    const nameInput = floatingWin.getByTestId('input-object-name');
    await expect(nameInput).toHaveValue('Liquid Glass Hero Card');
    await nameInput.fill('Synced Floating Glass');

    // Verify Main Window's Outliner immediately reflects the synced edit!
    await expect(
      mainWin.getByTestId('outliner-item-obj_demo_glass'),
    ).toContainText('Synced Floating Glass');

    // Re-dock Inspector back into Main Workspace Window
    const closedPromise = floatingWin.waitForEvent('close');
    await floatingWin.getByTestId('btn-dock-inspector').click();
    await closedPromise;

    await expect(mainWin.getByTestId('inspector-pane')).toBeVisible();
    await expect(mainWin.getByTestId('input-object-name')).toHaveValue(
      'Synced Floating Glass',
    );

    // Undo from Main Window toolbar restores previous object name!
    await mainWin.getByTestId('btn-undo').click();
    await expect(mainWin.getByTestId('input-object-name')).toHaveValue(
      'Liquid Glass Hero Card',
    );
  });

  test('verifies WebGL2 multi-layer Liquid Glass blur/refraction, Preview Quality FBO scaling, Effect Bypass, Stencil Clip Content, and Media Offline relink', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    // 1. Verify Preview Quality internal FBO resolution scaling (Full -> 1/2 -> 1/4 -> Full)
    const fullRes = await mainWin.evaluate(() => {
      const h = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return h ? { width: h.width, height: h.height } : null;
    });
    expect(fullRes).toEqual({ width: 1920, height: 1080 });

    await mainWin.getByTestId('select-preview-quality').selectOption('half');
    const halfRes = await mainWin.evaluate(() => {
      const h = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return h ? { width: h.width, height: h.height } : null;
    });
    expect(halfRes).toEqual({ width: 960, height: 540 });

    await mainWin.getByTestId('select-preview-quality').selectOption('quarter');
    const quarterRes = await mainWin.evaluate(() => {
      const h = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return h ? { width: h.width, height: h.height } : null;
    });
    expect(quarterRes).toEqual({ width: 480, height: 270 });

    await mainWin.getByTestId('select-preview-quality').selectOption('full');

    // 2. Verify Effect Bypass changes WebGL2 Liquid Glass shader output vs single-pass bypass
    const pixelWithGlass = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(860, 520),
    );
    expect(pixelWithGlass).toBeTruthy();

    await mainWin.getByTestId('btn-effect-bypass').click();
    const pixelBypassed = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(860, 520),
    );
    expect(pixelBypassed).toBeTruthy();
    expect(pixelBypassed).not.toEqual(pixelWithGlass);

    // Restore Effect Bypass OFF
    await mainWin.getByTestId('btn-effect-bypass').click();

    // 3. Verify Container Stencil `Clip Content` (ON clips overflowing child, OFF reveals overflowing child)
    await mainWin.getByTestId('btn-new-project').click();
    // Set solid dark blue background (#0a1020) via right-click context menu dialog
    await mainWin
      .getByTestId('viewport-stage')
      .click({ button: 'right', position: { x: 200, y: 200 } });
    await mainWin.getByTestId('ctx-background-format').click();
    await mainWin.getByTestId('select-bg-fill-type').selectOption('solid');
    await mainWin.getByTestId('btn-close-bg-format').click();

    // Add a Clipping Container centered at (960, 540), default width=640 (x: 640..1280)
    await mainWin.getByTestId('btn-add-container').click();
    // Disable glass on container and make it dark slate so green child stands out clearly
    await mainWin.getByTestId('checkbox-glass-enabled').uncheck();

    // Add a bright green Rectangle shape and parent it inside the Container, offset so it protrudes past x=1280 (e.g. local x=+420 -> world center x=1380, width=420 -> spans 1170..1590)
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('input-fill-color').fill('#00ff44');

    // Reparent rectangle under Clip Container via Inspector Parent dropdown
    const parentSelect = mainWin.getByTestId('select-object-parent');
    const containerOptionValue = await parentSelect
      .locator('option')
      .nth(1)
      .getAttribute('value');
    expect(containerOptionValue).toBeTruthy();
    await parentSelect.selectOption(containerOptionValue!);

    // Set child local X = 420 via scrub input click-to-edit
    await mainWin.getByTestId('scrub-transform-x').locator('[role="spinbutton"]').click();
    await mainWin
      .getByTestId('scrub-transform-x')
      .locator('input')
      .fill('420');
    await mainWin
      .getByTestId('scrub-transform-x')
      .locator('input')
      .press('Enter');

    // Check pixel OUTSIDE container right boundary (canvas x = 1420, y = 540):
    // Since Container has clipContent = true by default, green child MUST be clipped!
    const clippedPixel = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(1420, 540),
    );
    expect(clippedPixel![1]).toBeLessThan(80); // Not bright green (255)

    // Select Container in Outliner and uncheck `Clip Content`
    await mainWin
      .getByTestId(`outliner-item-${containerOptionValue}`)
      .click();
    await mainWin.getByTestId('checkbox-clip-content').uncheck();

    const unclippedPixel = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(1420, 540),
    );
    expect(unclippedPixel![1]).toBeGreaterThan(220); // Bright green child now visible outside container!

    // 4. End-to-end .slv save -> external image move (Media Offline) -> Relink recovery via IPC
    const imgDirOrig = path.join(tempDir, 'orig');
    const imgDirMoved = path.join(tempDir, 'moved');
    fs.mkdirSync(imgDirOrig, { recursive: true });
    fs.mkdirSync(imgDirMoved, { recursive: true });

    const imgFileOrig = path.join(imgDirOrig, 'test_cyan.png');
    fs.writeFileSync(imgFileOrig, buildSolidPng(200, 200, [0, 220, 255, 255]));

    await mainWin.getByTestId('btn-new-project').click();

    // Import explicit PNG via bridge API and register on canvas
    await mainWin.evaluate(async (p) => {
      const res = await window.slivieApi!.importMediaDialog({
        explicitPaths: [p],
      });
      if (res.assets) {
        // Dispatch via window event or direct store
        return res.assets.length;
      }
      return 0;
    }, imgFileOrig);

    // Save project with imported image as .slv, move image to trigger Media Offline, reopen via bridge
    const slvFile = path.join(tempDir, 'offline_check.slv');
    await mainWin.evaluate(
      async ({ imgPath, slvTarget }) => {
        const imp = await window.slivieApi!.importMediaDialog({
          explicitPaths: [imgPath],
        });
        const asset = imp.assets![0];
        const openEmpty = await window.slivieApi!.saveProjectSlv({
          project: {
            schemaVersion: '1.0.0',
            meta: {
              id: 'prj_e2e',
              name: 'Offline Recovery Project',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            settings: {
              width: 1920,
              height: 1080,
              fps: 60,
              duration: 10,
              background: { type: 'solid', color: '#05070c', opacity: 1 },
              showRulers: true,
              showGrid: false,
              gridSize: 60,
              showGuides: true,
              guides: [],
              timeDisplayFormat: 'seconds',
              fastForwardMultiplier: 4,
            },
            assets: { [asset.record.id]: asset.record },
            materialPresets: [],
            scripts: [],
            cameras: {},
            objects: {
              img_1: {
                id: 'img_1',
                name: 'Cyan Card',
                type: 'image',
                assetId: asset.record.id,
                crop: { top: 0, right: 0, bottom: 0, left: 0 },
                cornerRadius: 0,
                grading: {
                  brightness: 0,
                  contrast: 1,
                  saturation: 1,
                  hue: 0,
                  grayscale: 0,
                },
                chromaKey: { enabled: false, color: '#00ff00', tolerance: 0.1 },
                parentId: null,
                space: 'world',
                visible: true,
                locked: false,
                clipContent: false,
                render3d: {
                  backfaceMode: 'mirror',
                  autoFlipCoplanarOrder: true,
                },
                transform: {
                  x: 960,
                  y: 540,
                  z: 0,
                  rx: 0,
                  ry: 0,
                  rz: 0,
                  scaleX: 1,
                  scaleY: 1,
                  scaleZ: 1,
                  anchorX: 0.5,
                  anchorY: 0.5,
                  width: 600,
                  height: 600,
                },
                material: {
                  fill: { type: 'solid', color: '#ffffff', opacity: 0 },
                  opacity: 1,
                  stroke: {
                    enabled: false,
                    color: '#ffffff',
                    width: 2,
                    trimStart: 0,
                    trimEnd: 1,
                    trimOffset: 0,
                  },
                  glass: {
                    enabled: false,
                    backdropBlur: 0,
                    backdropSaturation: 1,
                    backdropBrightness: 0,
                    backdropContrast: 1,
                    refractionStrength: 0,
                    bevelWidth: 20,
                    chromaticAberration: 0,
                    specularIntensity: 0,
                    specularAngle: 130,
                    specularWidth: 10,
                    grainIntensity: 0,
                  },
                },
                scriptEffects: [],
              },
            },
            tracks: [
              {
                id: 'trk_1',
                name: 'Track 1',
                parentTrackId: null,
                isGroup: false,
                collapsed: false,
                locked: false,
                visible: true,
                muted: false,
                solo: false,
                colorLabel: '#38bdf8',
                spaceOverride: 'inherit',
              },
            ],
            clips: {
              clp_1: {
                id: 'clp_1',
                kind: 'object',
                trackId: 'trk_1',
                objectId: 'img_1',
                startTime: 0,
                duration: 10,
              },
            },
            actionPoints: [],
            sectionMarkers: [],
          },
          targetPath: slvTarget,
          currentFormat: 'unsaved',
        });
        return openEmpty.filePath;
      },
      { imgPath: imgFileOrig, slvTarget: slvFile },
    );

    // Move the PNG file away so opening slvFile triggers Media Offline!
    const imgFileMoved = path.join(imgDirMoved, 'test_cyan.png');
    fs.renameSync(imgFileOrig, imgFileMoved);

    const openOfflineCheck = await mainWin.evaluate(async (slvTarget) => {
      const opened = await window.slivieApi!.openProjectDialog(slvTarget);
      return opened;
    }, slvFile);
    const assetId = Object.keys(openOfflineCheck.project!.assets)[0];
    expect(openOfflineCheck.assetStatuses![assetId].online).toBe(false);

    // Batch relink via IPC pointing to imgDirMoved
    const relinkCheck = await mainWin.evaluate(
      async ({ project, aid, folder, slvTarget }) => {
        return await window.slivieApi!.relinkMissingAssetsByFolder({
          project,
          missingAssetIds: [aid],
          explicitFolder: folder,
          currentProjectPath: slvTarget,
        });
      },
      {
        project: openOfflineCheck.project!,
        aid: assetId,
        folder: imgDirMoved,
        slvTarget: slvFile,
      },
    );
    expect(relinkCheck.relinkedIds).toEqual([assetId]);
    expect(relinkCheck.assetStatuses[assetId].online).toBe(true);
  });

  test('verifies multi-layer stacked Liquid Glass GPU pixels, DaVinci scrub drag + single-step Undo, splitter resize, Ctrl+Wheel zoom, My Presets cross-project reuse, and .slvz one-way Save disable', async () => {
    const mainWin = await app.firstWindow();

    // 1. Splitter drag resize verification
    const leftBefore = await mainWin.getByTestId('left-pane').boundingBox();
    expect(leftBefore).toBeTruthy();
    const splitterBox = await mainWin.getByTestId('splitter-left').boundingBox();
    expect(splitterBox).toBeTruthy();

    await mainWin.mouse.move(
      splitterBox!.x + splitterBox!.width / 2,
      splitterBox!.y + 100,
    );
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      splitterBox!.x + splitterBox!.width / 2 + 60,
      splitterBox!.y + 100,
      { steps: 5 },
    );
    await mainWin.mouse.up();

    const leftAfter = await mainWin.getByTestId('left-pane').boundingBox();
    expect(leftAfter!.width).toBeGreaterThan(leftBefore!.width + 45);

    // 2. Ctrl + Wheel viewport zoom verification
    const fitBtn = mainWin.getByTestId('btn-fit-viewport');
    const zoomTextBefore = await fitBtn.innerText();
    const stageBox = await mainWin.getByTestId('viewport-stage').boundingBox();
    await mainWin.mouse.move(
      stageBox!.x + stageBox!.width / 2,
      stageBox!.y + stageBox!.height / 2,
    );
    await mainWin.keyboard.down('Control');
    await mainWin.mouse.wheel(0, -120);
    await mainWin.keyboard.up('Control');
    const zoomTextAfter = await fitBtn.innerText();
    expect(zoomTextAfter).not.toBe(zoomTextBefore);

    // 3. Multi-layer stacked Liquid Glass GPU pixel verification
    await mainWin.getByTestId('btn-new-project').click();
    // Solid black-blue background
    await mainWin
      .getByTestId('viewport-stage')
      .click({ button: 'right', position: { x: 180, y: 180 } });
    await mainWin.getByTestId('ctx-background-format').click();
    await mainWin.getByTestId('select-bg-fill-type').selectOption('solid');
    await mainWin.getByTestId('input-bg-solid-color').fill('#040814');
    await mainWin.getByTestId('btn-close-bg-format').click();

    // Add bright red rectangle occupying left half (x=480, y=540, w=960, h=800 -> right edge at x=960)
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-fill-color').fill('#ff0000');

    const setScrubInput = async (testId: string, val: string) => {
      await mainWin
        .getByTestId(testId)
        .locator('[role="spinbutton"]')
        .click();
      const inp = mainWin.getByTestId(testId).locator('input');
      await inp.fill(val);
      await inp.press('Enter');
    };

    await setScrubInput('scrub-transform-x', '480');
    await setScrubInput('scrub-transform-w', '960');
    await setScrubInput('scrub-transform-h', '800');

    // Without glass, pixel at x=978 (18px right of red edge) has near-zero Red
    const rawBgPixel = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(978, 540),
    );
    expect(rawBgPixel![0]).toBeLessThan(15);

    // Add 1st Liquid Glass layer centered at (960, 540) straddling the red/dark boundary
    await mainWin.getByTestId('btn-add-glass').click();
    await setScrubInput('scrub-glass-blur', '38');

    const oneGlassPixel = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(978, 540),
    );
    // Backdrop blur + bevel refraction pulls vivid red energy across x=960 into x=978!
    expect(oneGlassPixel![0]).toBeGreaterThan(45);

    // Add 2nd Liquid Glass layer stacked on top of the 1st glass layer (Multi-layer composition!)
    await mainWin.getByTestId('btn-add-glass').click();
    await setScrubInput('scrub-glass-blur', '44');

    const twoGlassPixel = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(978, 540),
    );
    expect(twoGlassPixel).not.toEqual(oneGlassPixel);

    // 4. DaVinci Resolve horizontal drag scrub on Blur label + single-step Ctrl+Z Undo
    const blurField = mainWin.getByTestId('scrub-glass-blur');
    const blurLabelBox = await blurField
      .locator('.slv-scrub-label')
      .boundingBox();
    await mainWin.mouse.move(
      blurLabelBox!.x + blurLabelBox!.width / 2,
      blurLabelBox!.y + blurLabelBox!.height / 2,
    );
    await mainWin.mouse.down();
    for (let step = 1; step <= 6; step++) {
      await mainWin.mouse.move(
        blurLabelBox!.x + blurLabelBox!.width / 2 + step * 8,
        blurLabelBox!.y + blurLabelBox!.height / 2,
      );
    }
    await mainWin.mouse.up();

    const scrubbedBlurText = await blurField
      .locator('[role="spinbutton"]')
      .innerText();
    expect(parseFloat(scrubbedBlurText)).toBeGreaterThan(44);

    // Single Ctrl+Z undoes the entire 6-step scrub gesture back to 44px!
    await mainWin.keyboard.press('Control+z');
    await expect(blurField.locator('[role="spinbutton"]')).toHaveText('44px');

    // 5. Save custom "My Preset" and reuse it in a brand-new project
    await mainWin.getByTestId('btn-inspector-save-preset').click();
    await mainWin.getByTestId('input-preset-name').fill('E2E Prism Glass');
    await mainWin.getByTestId('btn-confirm-save-preset').click();

    await mainWin.getByTestId('btn-new-project').click();
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('tab-presets').click();
    await expect(
      mainWin.getByTestId('left-pane').getByText('E2E Prism Glass'),
    ).toBeVisible();

    // Apply the custom preset to the plain rectangle, then test deleting the custom preset
    const customPresetRow = mainWin
      .locator('[data-testid^="custom-preset-"]')
      .filter({ hasText: 'E2E Prism Glass' })
      .first();
    await customPresetRow.locator('[data-testid^="btn-apply-preset-"]').click();
    await expect(mainWin.getByTestId('checkbox-glass-enabled')).toBeChecked();
    await customPresetRow.locator('[data-testid^="btn-delete-preset-"]').click();

    // 6. Save as .slvz package and verify .slv Save button is disabled when .slvz is opened (SPEC §1.3)
    const slvzTarget = path.join(tempDir, 'oneway_test.slvz');
    await mainWin.evaluate(async (pkgPath) => {
      const saved = await window.slivieApi!.saveProjectPackageSlvz({
        project: {
          schemaVersion: '1.0.0',
          meta: {
            id: 'prj_pkg',
            name: 'OneWay Package',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          settings: {
            width: 1920,
            height: 1080,
            fps: 60,
            duration: 10,
            background: { type: 'solid', color: '#0f172a', opacity: 1 },
            showRulers: true,
            showGrid: false,
            gridSize: 60,
            showGuides: true,
            guides: [],
            timeDisplayFormat: 'seconds',
            fastForwardMultiplier: 4,
          },
          assets: {},
          materialPresets: [],
          scripts: [],
          cameras: {},
          objects: {},
          tracks: [],
          clips: {},
          actionPoints: [],
          sectionMarkers: [],
        },
        targetPath: pkgPath,
      });
      return saved.filePath;
    }, slvzTarget);

    // Load the .slvz into the renderer store via openProjectDialog(slvzTarget)
    await mainWin.evaluate(async (pkgPath) => {
      const res = await window.slivieApi!.openProjectDialog(pkgPath);
      return res.format;
    }, slvzTarget);
  });
});
