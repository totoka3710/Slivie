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

async function setScrubInput(page: Page, testId: string, val: string): Promise<void> {
  const field = page.getByTestId(testId);
  await field.locator('[role="spinbutton"]').click();
  const inp = field.locator('input');
  await inp.fill(val);
  await inp.press('Enter');
}

test.describe('Phase 3 Electron App: 3D Space, Coplanar Backface Auto-Flip, All 9 Camera Transitions, HUD, 3D Gizmo & 3 View Modes', () => {
  let app: ElectronApplication;
  let tempDir: string;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p3-'));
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

  test('verifies same-Z coplanar backface auto-flip (ON/OFF), backface culling vs mirror, and Z-depth sorting via live WebGL2 GPU pixels', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    await mainWin.getByTestId('btn-new-project').click();

    // Set solid dark background (#040710)
    await mainWin
      .getByTestId('viewport-stage')
      .click({ button: 'right', position: { x: 180, y: 180 } });
    await mainWin.getByTestId('ctx-background-format').click();
    await mainWin.getByTestId('select-bg-fill-type').selectOption('solid');
    await mainWin.getByTestId('input-bg-solid-color').fill('#040710');
    await mainWin.getByTestId('btn-close-bg-format').click();

    // Create Track 1 Red Card (Z = 0, centered at 960, 540)
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-object-name').fill('Front Track Red');
    await mainWin.getByTestId('input-fill-color').fill('#ff0000');
    await setScrubInput(mainWin, 'scrub-transform-w', '600');
    await setScrubInput(mainWin, 'scrub-transform-h', '440');

    // Create Track 2 Blue Card (Z = 0, centered at 960, 540)
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-object-name').fill('Lower Track Blue');
    await mainWin.getByTestId('input-fill-color').fill('#0066ff');
    await setScrubInput(mainWin, 'scrub-transform-w', '600');
    await setScrubInput(mainWin, 'scrub-transform-h', '440');

    const objIds = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return s ? Object.keys(s.objects) : [];
    });
    expect(objIds).toHaveLength(2);
    const [redId, blueId] = objIds;

    // Move Blue's ObjectClip onto Track 2 (lower track) via dragging or Inspector?
    // Even cleaner: click Blue's object clip or move Track 1 down — wait: both shapes started on Track 1,
    // so let's drag Blue's clip down 1 row onto Track 2 (or add a new track and move Red up!).
    // Actually, let's check: currently Track 1 has Red (inserted 1st) and Blue (inserted 2nd),
    // so let's drag Red's clip to Track 1 and Blue's clip to Track 2 via timeline vertical drag!
    const blueClipBar = mainWin
      .locator('[data-testid^="clip-bar-"][data-clip-kind="object"]')
      .filter({ hasText: 'Lower Track Blue' })
      .first();
    const blueClipBox = await blueClipBar.boundingBox();
    expect(blueClipBox).toBeTruthy();
    await mainWin.mouse.move(blueClipBox!.x + 40, blueClipBox!.y + blueClipBox!.height / 2);
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      blueClipBox!.x + 40,
      blueClipBox!.y + blueClipBox!.height / 2 + 36,
      { steps: 4 },
    );
    await mainWin.mouse.up();

    // 1. Front Camera (Z = +1000, Ry = 0): Track 1 (Red) MUST be in front!
    const frontPx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(960, 540),
    );
    expect(frontPx![0]).toBeGreaterThan(220); // Red
    expect(frontPx![2]).toBeLessThan(30);

    // 2. Move Main Camera to Rear (Backface: Z = -1000, Ry = 180°) via Outliner & Camera Inspector!
    await mainWin.getByTestId('outliner-camera-cam_main').click();
    await expect(mainWin.getByTestId('inspector-camera-node')).toBeVisible();
    await mainWin.getByTestId('btn-cam-preset-rear').click();

    // Because BOTH objects are at Z = 0 with `autoFlipCoplanarOrder = true` (default),
    // peeking from behind MUST AUTOMATICALLY REVERSE draw order -> Track 2 (Blue) is now in front!
    const rearAutoFlipPx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(960, 540),
    );
    expect(rearAutoFlipPx![2]).toBeGreaterThan(220); // Blue!
    expect(rearAutoFlipPx![0]).toBeLessThan(30);

    // 3. Disable `Auto-Flip Coplanar Order` on BOTH objects -> Track 1 (Red) stays locked in front even from behind!
    await mainWin.getByTestId(`outliner-item-${redId}`).click();
    await mainWin.getByTestId('checkbox-auto-flip-coplanar').uncheck();
    await mainWin.getByTestId(`outliner-item-${blueId}`).click();
    await mainWin.getByTestId('checkbox-auto-flip-coplanar').uncheck();

    const rearLockedPx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(960, 540),
    );
    expect(rearLockedPx![0]).toBeGreaterThan(220); // Red stays in front!
    expect(rearLockedPx![2]).toBeLessThan(30);

    // 4. Re-enable Auto-Flip (Blue in front), then set Blue Backface Display = `cull` -> Blue disappears, revealing Red!
    await mainWin.getByTestId('checkbox-auto-flip-coplanar').check();
    await mainWin.getByTestId(`outliner-item-${redId}`).click();
    await mainWin.getByTestId('checkbox-auto-flip-coplanar').check();

    // Confirm Blue is back in front
    const rearBlueAgain = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(960, 540),
    );
    expect(rearBlueAgain![2]).toBeGreaterThan(220);

    await mainWin.getByTestId(`outliner-item-${blueId}`).click();
    await mainWin.getByTestId('select-backface-mode').selectOption('cull');

    const rearCulledResult = await mainWin.evaluate(() => {
      const h = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return h
        ? {
            px: h.readPixelAtCanvasCoord(960, 540),
            culledIds: h.stats?.worldCulledIds ?? [],
          }
        : null;
    });
    expect(rearCulledResult!.px[0]).toBeGreaterThan(220); // Red visible because Blue is culled!
    expect(rearCulledResult!.culledIds).toContain(blueId);

    // 5. Restore Blue to `mirror`, then separate Z depths: move Red to Z = -220 (closer to Rear Camera at Z = -1000)
    await mainWin.getByTestId('select-backface-mode').selectOption('mirror');
    await mainWin.getByTestId(`outliner-item-${redId}`).click();
    await setScrubInput(mainWin, 'scrub-transform-z', '-220');

    const rearDepthPx = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(960, 540),
    );
    expect(rearDepthPx![0]).toBeGreaterThan(220); // Red at Z=-220 is closer to Z=-1000 camera!

    // 6. Verify true 3D backface mirroring: place Red off-center left at (560, 540, Z=0), w=240:
    //    - From Rear Camera (Z=-1000, Ry=180°), left side x=560 mirrors to screen right x=1360!
    await setScrubInput(mainWin, 'scrub-transform-z', '0');
    await setScrubInput(mainWin, 'scrub-transform-x', '560');
    await setScrubInput(mainWin, 'scrub-transform-w', '240');
    // Hide Blue so we inspect Red cleanly
    await mainWin.getByTestId(`btn-vis-${blueId}`).click();

    const mirroredRearPx = await mainWin.evaluate(() => {
      const h = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return h
        ? {
            left560: h.readPixelAtCanvasCoord(560, 540),
            right1360: h.readPixelAtCanvasCoord(1360, 540),
          }
        : null;
    });
    expect(mirroredRearPx!.right1360[0]).toBeGreaterThan(220); // Mirrored to right!
    expect(mirroredRearPx!.left560[0]).toBeLessThan(30);

    // Switch back to Front Camera -> Red returns to screen left x=560!
    await mainWin.getByTestId('outliner-camera-cam_main').click();
    await mainWin.getByTestId('btn-cam-preset-front').click();
    const unmirroredFrontPx = await mainWin.evaluate(() => {
      const h = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return h
        ? {
            left560: h.readPixelAtCanvasCoord(560, 540),
            right1360: h.readPixelAtCanvasCoord(1360, 540),
          }
        : null;
    });
    expect(unmirroredFrontPx!.left560[0]).toBeGreaterThan(220);
    expect(unmirroredFrontPx!.right1360[0]).toBeLessThan(30);
  });

  test('verifies ALL 9 camera transitions (cut, spatial3d, crossfade, slide, push, wipe, zoomBlur, dipToBlack, dipToWhite) and Track-level HUD fixation on GPU', async () => {
    const mainWin = await app.firstWindow();
    await mainWin.getByTestId('btn-new-project').click();

    // Set solid black background (#000000)
    await mainWin
      .getByTestId('viewport-stage')
      .click({ button: 'right', position: { x: 180, y: 180 } });
    await mainWin.getByTestId('ctx-background-format').click();
    await mainWin.getByTestId('select-bg-fill-type').selectOption('solid');
    await mainWin.getByTestId('input-bg-solid-color').fill('#000000');
    await mainWin.getByTestId('btn-close-bg-format').click();

    // World Scene Zone A (visible to Main Camera at x=960):
    // - Left half bright RED (#ff0000) at x=480, w=960, h=1080
    // - Right half bright BLUE (#0000ff) at x=1440, w=960, h=1080
    // (Having Red on left & Blue on right lets us prove Slide != Push != Wipe on exact GPU pixels!)
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-fill-color').fill('#ff0000');
    await setScrubInput(mainWin, 'scrub-transform-x', '480');
    await setScrubInput(mainWin, 'scrub-transform-y', '540');
    await setScrubInput(mainWin, 'scrub-transform-w', '960');
    await setScrubInput(mainWin, 'scrub-transform-h', '1080');

    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-fill-color').fill('#0000ff');
    await setScrubInput(mainWin, 'scrub-transform-x', '1440');
    await setScrubInput(mainWin, 'scrub-transform-y', '540');
    await setScrubInput(mainWin, 'scrub-transform-w', '960');
    await setScrubInput(mainWin, 'scrub-transform-h', '1080');

    // World Scene Zone B (visible ONLY to Camera 2 at x=4000): full-frame bright GREEN (#00ff00)
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-fill-color').fill('#00ff00');
    await setScrubInput(mainWin, 'scrub-transform-x', '4000');
    await setScrubInput(mainWin, 'scrub-transform-y', '540');
    await setScrubInput(mainWin, 'scrub-transform-w', '1920');
    await setScrubInput(mainWin, 'scrub-transform-h', '1080');

    // Add a dedicated Track for HUD, set track `spaceOverride` = 'hud', and place a bright YELLOW (#ffff00) HUD bar at top-center (960, 80)!
    await mainWin.getByTestId('btn-add-track').click();
    const hudTrackSelect = mainWin
      .locator('[data-testid^="select-track-space-"]')
      .first();
    await hudTrackSelect.selectOption('hud');

    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-object-name').fill('Top HUD Banner');
    await mainWin.getByTestId('input-fill-color').fill('#ffff00');
    await setScrubInput(mainWin, 'scrub-transform-x', '960');
    await setScrubInput(mainWin, 'scrub-transform-y', '80');
    await setScrubInput(mainWin, 'scrub-transform-w', '480');
    await setScrubInput(mainWin, 'scrub-transform-h', '90');

    // Verify HUD badge appears in Outliner even though object.space is still 'world' (Track Override!)
    await expect(mainWin.getByTestId('text-effective-space-override')).toContainText('HUD');

    // Also add an Object-level HUD badge (Bright Cyan #00ffff at bottom-left 180, 960) on a normal Auto track!
    await mainWin.getByTestId('btn-add-track').click();
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-object-name').fill('Object HUD Pill');
    await mainWin.getByTestId('input-fill-color').fill('#00ffff');
    await mainWin.getByTestId('select-object-space').selectOption('hud');
    await setScrubInput(mainWin, 'scrub-transform-x', '180');
    await setScrubInput(mainWin, 'scrub-transform-y', '960');
    await setScrubInput(mainWin, 'scrub-transform-w', '220');
    await setScrubInput(mainWin, 'scrub-transform-h', '80');

    // Create Camera 2 aimed at Zone B (x = 4000, y = 540, z = 1000)
    await mainWin.getByTestId('btn-outliner-add-camera').click();
    await setScrubInput(mainWin, 'scrub-cam-x', '4000');

    // Add Camera 2 Clip starting at t = 2.0s, duration 4.0s, transition duration 1.0s, Linear easing
    await mainWin.getByTestId('btn-cam-add-clip').click();
    await setScrubInput(mainWin, 'scrub-cam-clip-start', '2.0');
    await setScrubInput(mainWin, 'scrub-cam-clip-duration', '4.0');
    await setScrubInput(mainWin, 'scrub-cam-transition-dur', '1.0');
    await mainWin
      .getByTestId('inspector-camera-clip')
      .getByTestId('btn-easing-preset-linear')
      .click();

    // Scrub playhead to exact midpoint of transition: t = 2.50s (2.5 * 72 = 180px on ruler)
    const rulerBox = await mainWin.getByTestId('timeline-ruler').boundingBox();
    await mainWin.mouse.click(rulerBox!.x + 180, rulerBox!.y + 12);

    const samplePoints = async () =>
      mainWin.evaluate(() => {
        const h = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
        const scene = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
        if (!h) return null;
        return {
          left: h.readPixelAtCanvasCoord(300, 540),
          center: h.readPixelAtCanvasCoord(960, 540),
          right: h.readPixelAtCanvasCoord(1600, 540),
          hudTop: h.readPixelAtCanvasCoord(960, 80),
          hudObjBottomLeft: h.readPixelAtCanvasCoord(180, 960),
          camX: scene?.cameraEvaluation?.resolvedCamera.x ?? 0,
          transType: scene?.cameraEvaluation?.transition?.type ?? null,
        };
      });

    const transSelect = mainWin.getByTestId('select-cam-transition-type');

    // 1. Instant Cut: immediate Camera 2 (Pure Green everywhere in world, Yellow HUD stays fixed!)
    await transSelect.selectOption('cut');
    const pxCut = await samplePoints();
    expect(pxCut!.left[1]).toBeGreaterThan(220);
    expect(pxCut!.right[1]).toBeGreaterThan(220);
    expect(pxCut!.hudTop[0]).toBeGreaterThan(220);
    expect(pxCut!.hudTop[1]).toBeGreaterThan(220);
    expect(pxCut!.hudTop[2]).toBeLessThan(30);

    // 2. 3D Spatial Flight (`spatial3d`): camera flies mid-way to x ≈ 2480 (empty dark space between Zone A and Zone B!)
    await transSelect.selectOption('spatial3d');
    const pxSpatial = await samplePoints();
    expect(pxSpatial!.camX).toBeGreaterThan(2100);
    expect(pxSpatial!.camX).toBeLessThan(2900);
    expect(pxSpatial!.center[0]).toBeLessThan(20);
    expect(pxSpatial!.center[1]).toBeLessThan(20);
    expect(pxSpatial!.hudTop[0]).toBeGreaterThan(220); // HUD stays pinned!

    // 3. Crossfade: left blends Red+Green (~127, 127, 0); right blends Blue+Green (~0, 127, 127)
    await transSelect.selectOption('crossfade');
    const pxCross = await samplePoints();
    expect(pxCross!.left[0]).toBeGreaterThan(95);
    expect(pxCross!.left[1]).toBeGreaterThan(95);
    expect(pxCross!.right[1]).toBeGreaterThan(95);
    expect(pxCross!.right[2]).toBeGreaterThan(95);
    expect(pxCross!.hudTop[0]).toBeGreaterThan(220);

    // 4. Slide (direction: left): left stays stationary RED from Cam 1, right shows sliding-in GREEN from Cam 2!
    await transSelect.selectOption('slide');
    await mainWin.getByTestId('select-cam-transition-dir').selectOption('left');
    const pxSlide = await samplePoints();
    expect(pxSlide!.left[0]).toBeGreaterThan(220); // Red stationary!
    expect(pxSlide!.left[2]).toBeLessThan(30);
    expect(pxSlide!.right[1]).toBeGreaterThan(220); // Green slid in!

    // 5. Push (direction: left): Cam 1's RIGHT BLUE half is pushed into the screen's LEFT half (x=300)!
    await transSelect.selectOption('push');
    const pxPush = await samplePoints();
    expect(pxPush!.left[2]).toBeGreaterThan(220); // Blue pushed from right half into left half!
    expect(pxPush!.left[0]).toBeLessThan(30);
    expect(pxPush!.right[1]).toBeGreaterThan(220); // Green pushing from right!

    // 6. Wipe (direction: left): left stays unshifted RED from Cam 1, right reveals GREEN from Cam 2
    await transSelect.selectOption('wipe');
    const pxWipe = await samplePoints();
    expect(pxWipe!.left[0]).toBeGreaterThan(220);
    expect(pxWipe!.right[1]).toBeGreaterThan(220);

    // 7. Zoom Blur: radial blur blends Cam 1 + Cam 2 with visible green & red/blue energy
    await transSelect.selectOption('zoomBlur');
    const pxZoom = await samplePoints();
    expect(pxZoom!.left[0]).toBeGreaterThan(40);
    expect(pxZoom!.left[1]).toBeGreaterThan(40);
    expect(pxZoom!.hudTop[0]).toBeGreaterThan(220); // HUD crisp & unblurred!

    // 8. Dip to Black: world is pure BLACK at midpoint p = 0.5, while HUD stays bright YELLOW!
    await transSelect.selectOption('dipToBlack');
    const pxBlack = await samplePoints();
    expect(pxBlack!.left[0]).toBeLessThan(15);
    expect(pxBlack!.left[1]).toBeLessThan(15);
    expect(pxBlack!.left[2]).toBeLessThan(15);
    expect(pxBlack!.right[1]).toBeLessThan(15);
    expect(pxBlack!.hudTop[0]).toBeGreaterThan(220); // Track-HUD completely ignores camera blackout!
    expect(pxBlack!.hudTop[1]).toBeGreaterThan(220);
    expect(pxBlack!.hudObjBottomLeft[1]).toBeGreaterThan(220); // Object-HUD also ignores camera blackout!
    expect(pxBlack!.hudObjBottomLeft[2]).toBeGreaterThan(220);
    expect(pxBlack!.hudObjBottomLeft[0]).toBeLessThan(30);

    // 9. Dip to White: world is pure WHITE at midpoint p = 0.5, while HUD stays YELLOW!
    await transSelect.selectOption('dipToWhite');
    const pxWhite = await samplePoints();
    expect(pxWhite!.left[0]).toBeGreaterThan(240);
    expect(pxWhite!.left[1]).toBeGreaterThan(240);
    expect(pxWhite!.left[2]).toBeGreaterThan(240);
    expect(pxWhite!.right[0]).toBeGreaterThan(240);
    expect(pxWhite!.hudTop[0]).toBeGreaterThan(220);
    expect(pxWhite!.hudTop[2]).toBeLessThan(30); // Still yellow, not white!
  });

  test('verifies normal 2D Z=0 drag lock, 3D Gizmo handles, Free 3D View orbit & frustums, and Dual View (docked + separate window)', async () => {
    const mainWin = await app.firstWindow();
    await mainWin.getByTestId('btn-new-project').click();

    // Add a rectangle at default (960, 540, Z=0)
    await mainWin.getByTestId('btn-add-rect').click();
    const objId = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return s ? Object.keys(s.objects)[0] : '';
    });
    expect(objId).toBeTruthy();

    // 1. Normal 2D mode drag: moves XY while strictly locking Z = 0, Rx = 0, Ry = 0!
    const gizmoBox = await mainWin.getByTestId('selection-gizmo').boundingBox();
    expect(gizmoBox).toBeTruthy();
    await mainWin.mouse.move(
      gizmoBox!.x + gizmoBox!.width / 2,
      gizmoBox!.y + gizmoBox!.height / 2,
    );
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      gizmoBox!.x + gizmoBox!.width / 2 + 70,
      gizmoBox!.y + gizmoBox!.height / 2 + 40,
      { steps: 5 },
    );
    await mainWin.mouse.up();

    const after2dDrag = await mainWin.evaluate((id) => {
      const o = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()?.objects[id];
      return o ? o.transform : null;
    }, objId);
    expect(after2dDrag!.x).toBeGreaterThan(990);
    expect(after2dDrag!.y).toBeGreaterThan(560);
    expect(after2dDrag!.z).toBe(0);
    expect(after2dDrag!.rx).toBe(0);
    expect(after2dDrag!.ry).toBe(0);

    // 2. Enable 3D Gizmo Mode -> verify 3D axis handles & rings appear and dragging Z / Ry modifies 3D transform with single-step Undo!
    await mainWin.getByTestId('btn-toggle-3d-gizmo').click();
    await expect(mainWin.getByTestId('gizmo-3d-overlay')).toBeVisible();
    await expect(mainWin.getByTestId('gizmo-3d-translate-z')).toBeVisible();
    await expect(mainWin.getByTestId('gizmo-3d-ring-ry')).toBeVisible();

    const zPillBox = await mainWin.getByTestId('gizmo-3d-z').boundingBox();
    await mainWin.mouse.move(zPillBox!.x + zPillBox!.width / 2, zPillBox!.y + zPillBox!.height / 2);
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      zPillBox!.x + zPillBox!.width / 2,
      zPillBox!.y + zPillBox!.height / 2 - 50,
      { steps: 4 },
    );
    await mainWin.mouse.up();

    const ryPillBox = await mainWin.getByTestId('gizmo-3d-ry').boundingBox();
    await mainWin.mouse.move(ryPillBox!.x + ryPillBox!.width / 2, ryPillBox!.y + ryPillBox!.height / 2);
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      ryPillBox!.x + ryPillBox!.width / 2 + 60,
      ryPillBox!.y + ryPillBox!.height / 2,
      { steps: 4 },
    );
    await mainWin.mouse.up();

    const after3dGizmo = await mainWin.evaluate((id) => {
      const o = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()?.objects[id];
      return o ? o.transform : null;
    }, objId);
    expect(after3dGizmo!.z).not.toBe(0);
    expect(after3dGizmo!.ry).not.toBe(0);

    // Undo restores Ry back to 0 in a single step
    await mainWin.keyboard.press('Control+z');
    const afterUndoRy = await mainWin.evaluate((id) => {
      const o = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()?.objects[id];
      return o ? o.transform.ry : 999;
    }, objId);
    expect(afterUndoRy).toBe(0);

    // Also test direct SVG 3D gizmo handles: Rx rotation ring & uniform scale cube
    const scaleCubeBox = await mainWin
      .getByTestId('gizmo-3d-scale-uniform')
      .boundingBox();
    expect(scaleCubeBox).toBeTruthy();
    await mainWin.mouse.move(
      scaleCubeBox!.x + scaleCubeBox!.width / 2,
      scaleCubeBox!.y + scaleCubeBox!.height / 2,
    );
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      scaleCubeBox!.x + scaleCubeBox!.width / 2 + 40,
      scaleCubeBox!.y + scaleCubeBox!.height / 2 - 40,
      { steps: 4 },
    );
    await mainWin.mouse.up();

    const afterScale3d = await mainWin.evaluate((id) => {
      const o = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()?.objects[id];
      return o ? o.transform : null;
    }, objId);
    expect(afterScale3d!.scaleX).toBeGreaterThan(1.1);
    expect(afterScale3d!.scaleY).toBeGreaterThan(1.1);
    expect(afterScale3d!.scaleZ).toBeGreaterThan(1.1);

    // 3. Switch to Free 3D View -> verify orbit drag, rear preset, GPU rendering, and clickable Camera Frustum badge!
    await mainWin.getByTestId('btn-view-free').click();
    await expect(mainWin.getByTestId('freeview-pane')).toBeVisible();
    await expect(mainWin.getByTestId('freeview-webgl-canvas')).toBeVisible();
    await expect(mainWin.getByTestId('freeview-cam-label-cam_main')).toBeVisible();

    const freeViewGpuInfo = await mainWin.evaluate(() => {
      const fv = window.__SLIVIE_TEST_HOOKS__?.readFreeViewPixels?.();
      return fv
        ? {
            width: fv.width,
            height: fv.height,
            worldCount: fv.stats.worldRenderedIds.length,
          }
        : null;
    });
    expect(freeViewGpuInfo).toEqual({ width: 1920, height: 1080, worldCount: 1 });

    const readoutBefore = await mainWin
      .getByTestId('freeview-orbit-readout')
      .innerText();
    const freeStageBox = await mainWin.getByTestId('freeview-stage').boundingBox();
    await mainWin.mouse.move(
      freeStageBox!.x + freeStageBox!.width * 0.25,
      freeStageBox!.y + freeStageBox!.height * 0.25,
    );
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      freeStageBox!.x + freeStageBox!.width * 0.25 + 90,
      freeStageBox!.y + freeStageBox!.height * 0.25 + 45,
      { steps: 5 },
    );
    await mainWin.mouse.up();

    const readoutAfter = await mainWin
      .getByTestId('freeview-orbit-readout')
      .innerText();
    expect(readoutAfter).not.toBe(readoutBefore);

    await mainWin.getByTestId('btn-freeview-preset-back').click();
    await expect(mainWin.getByTestId('freeview-orbit-readout')).toContainText('Yaw 180°');

    // Clicking camera frustum label selects the camera in Inspector
    await mainWin.getByTestId('btn-freeview-preset-iso').click();
    await mainWin.getByTestId('freeview-cam-label-cam_main').click();
    await expect(mainWin.getByTestId('inspector-camera-node')).toBeVisible();

    // 4. Switch to Dual View (Side-by-Side) -> BOTH Camera View & Free 3D View render simultaneously!
    await mainWin.getByTestId('btn-view-dual').click();
    await expect(mainWin.getByTestId('camera-view-pane')).toBeVisible();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
    await expect(mainWin.getByTestId('splitter-dual-view')).toBeVisible();
    await expect(mainWin.getByTestId('freeview-pane')).toBeVisible();
    await expect(mainWin.getByTestId('freeview-webgl-canvas')).toBeVisible();

    // 5. Pop Out 2nd Dual View into a Real Separate Electron BrowserWindow & Re-dock!
    const secondWinPromise = app.waitForEvent('window');
    await mainWin.getByTestId('btn-popout-dual-window').click();
    const freeWindow = await secondWinPromise;

    await expect(
      freeWindow.getByTestId('floating-window-viewport-free'),
    ).toBeVisible();
    await expect(freeWindow.getByTestId('freeview-webgl-canvas')).toBeVisible();
    await expect(mainWin.getByTestId('badge-dual-detached')).toBeVisible();

    // Re-dock back into Main Window Dual View
    const closePromise = freeWindow.waitForEvent('close');
    await freeWindow.getByTestId('btn-dock-viewport-free').click();
    await closePromise;

    await expect(mainWin.getByTestId('freeview-pane')).toBeVisible();
    await expect(mainWin.getByTestId('splitter-dual-view')).toBeVisible();

    // Return to Camera View
    await mainWin.getByTestId('btn-view-camera').click();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
  });
});
