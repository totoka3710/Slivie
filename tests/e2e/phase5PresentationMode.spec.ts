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

function buildSineWavBuffer(
  durationSec = 6.0,
  sampleRate = 44100,
  freqHz = 440,
): Buffer {
  const numChannels = 1;
  const bytesPerSample = 2;
  const frameCount = Math.floor(sampleRate * durationSec);
  const dataBytes = frameCount * numChannels * bytesPerSample;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * bytesPerSample, 28);
  buf.writeUInt16LE(numChannels * bytesPerSample, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < frameCount; i++) {
    const t = i / sampleRate;
    const val = Math.sin(2 * Math.PI * freqHz * t) * 0.75;
    buf.writeInt16LE(Math.round(val * 32767), 44 + i * 2);
  }
  return buf;
}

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

/**
 * Builds a deterministic 3-AP presentation scene entirely through workspace UI:
 * - Solid dark background (#050812), Duration 12s
 * - Red card (240×240, #ff0000) moving across 4 distinct X positions:
 *     t = 0s       -> x = 260
 *     AP 1 (t = 3s) -> x = 720
 *     AP 2 (t = 6s) -> x = 1180
 *     AP 3 (t = 9s) -> x = 1640
 */
async function buildThreeApScene(mainWin: Page): Promise<{
  objId: string;
  ap1Id: string;
  ap2Id: string;
  ap3Id: string;
}> {
  await setupSolidCanvas(mainWin, '#050812');

  // Set project duration to 12s and confirm fastForwardMultiplier = 4x
  await mainWin.getByTestId('btn-project-settings').click();
  await setScrubInput(mainWin, 'scrub-project-duration', '12');
  await setScrubInput(mainWin, 'scrub-project-ff-multiplier', '4');
  await mainWin.getByTestId('btn-apply-project-settings').click();

  // Add Red Square at x = 260, y = 540, 240x240
  await mainWin.getByTestId('btn-add-rect').click();
  await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
  await mainWin.getByTestId('input-fill-color').fill('#ff0000');
  await setScrubInput(mainWin, 'scrub-transform-x', '260');
  await setScrubInput(mainWin, 'scrub-transform-y', '540');
  await setScrubInput(mainWin, 'scrub-transform-w', '240');
  await setScrubInput(mainWin, 'scrub-transform-h', '240');

  const objId = await mainWin.evaluate(() => {
    const snap = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
    return snap ? Object.keys(snap.objects)[0] : '';
  });
  expect(objId).toBeTruthy();

  // AP 1 already exists at t = 3s (`ap_intro`). Add AP 2 (6s) and AP 3 (9s).
  await mainWin.getByTestId('btn-add-ap').click();
  await mainWin.getByTestId('input-ap-name').fill('AP 2');
  await setScrubInput(mainWin, 'scrub-ap-time', '6');

  await mainWin.getByTestId('btn-add-ap').click();
  await mainWin.getByTestId('input-ap-name').fill('AP 3');
  await setScrubInput(mainWin, 'scrub-ap-time', '9');

  // Add 3 To-Animations for Red Square:
  // Anim 1: 0s..3s -> x = 720 (AP 1 arrival)
  await mainWin.getByTestId(`outliner-item-${objId}`).click();
  await mainWin.getByTestId('btn-add-to-anim').click();
  await setScrubInput(mainWin, 'scrub-anim-start', '0');
  await setScrubInput(mainWin, 'scrub-anim-duration', '3');
  await setScrubInput(mainWin, 'scrub-channel-kf-transform.x-1', '720');

  // Anim 2: 3s..6s -> x = 1180 (AP 2 arrival)
  await mainWin.getByTestId(`outliner-item-${objId}`).click();
  await mainWin.getByTestId('btn-add-to-anim').click();
  await setScrubInput(mainWin, 'scrub-anim-start', '3');
  await setScrubInput(mainWin, 'scrub-anim-duration', '3');
  await setScrubInput(mainWin, 'scrub-channel-kf-transform.x-1', '1180');

  // Anim 3: 6s..9s -> x = 1640 (AP 3 arrival)
  await mainWin.getByTestId(`outliner-item-${objId}`).click();
  await mainWin.getByTestId('btn-add-to-anim').click();
  await setScrubInput(mainWin, 'scrub-anim-start', '6');
  await setScrubInput(mainWin, 'scrub-anim-duration', '3');
  await setScrubInput(mainWin, 'scrub-channel-kf-transform.x-1', '1640');

  // Collect exact AP IDs from DOM markers in timeline ruler
  const apIds = await mainWin.evaluate(() => {
    const markers = Array.from(
      document.querySelectorAll('[data-testid^="ap-marker-"]'),
    );
    return markers.map((el) =>
      (el.getAttribute('data-testid') ?? '').replace('ap-marker-', ''),
    );
  });
  expect(apIds.length).toBe(3);

  // Return playhead to 0
  await mainWin.getByTestId('btn-timeline-stop').click();

  return {
    objId,
    ap1Id: apIds[0],
    ap2Id: apIds[1],
    ap3Id: apIds[2],
  };
}

async function waitForPresentationWindows(
  app: ElectronApplication,
): Promise<{ audienceWin: Page; presenterWin: Page }> {
  await expect
    .poll(() => app.windows().length, { timeout: 10000 })
    .toBe(3);

  const wins = app.windows();
  let audienceWin: Page | undefined;
  let presenterWin: Page | undefined;

  for (const w of wins) {
    const url = w.url();
    if (url.includes('windowMode=audience')) audienceWin = w;
    if (url.includes('windowMode=presenter')) presenterWin = w;
  }

  expect(audienceWin).toBeDefined();
  expect(presenterWin).toBeDefined();

  await expect(audienceWin!.getByTestId('audience-webgl-canvas')).toBeVisible({
    timeout: 10000,
  });
  await expect(presenterWin!.getByTestId('presenter-next-canvas')).toBeVisible({
    timeout: 10000,
  });

  // Wait for BroadcastChannel full state sync to arrive in both windows
  await expect
    .poll(
      async () =>
        audienceWin!.evaluate(
          () => window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()?.active ?? false,
        ),
      { timeout: 6000 },
    )
    .toBe(true);
  await expect
    .poll(
      async () =>
        presenterWin!.evaluate(
          () => window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()?.active ?? false,
        ),
      { timeout: 6000 },
    )
    .toBe(true);

  return { audienceWin: audienceWin!, presenterWin: presenterWin! };
}

test.describe('Phase 5 Electron App: Presentation Mode, Dual-Window Presenter Tool, Next-AP GPU Preview, Production State Machine & Audio/Video Sync Policy', () => {
  let app: ElectronApplication;
  let tempDir: string;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p5-'));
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

  test('verifies Dual-Window Launch (Audience + Presenter), Next AP Arrival GPU Preview, Elapsed Timer Controls, AP Jump & Seek Bar Sync', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    const { ap1Id, ap2Id, ap3Id } = await buildThreeApScene(mainWin);

    // Launch Dual-Window Mode (Audience + Presenter) from TopToolbar Presentation Menu
    await mainWin.getByTestId('btn-presentation-menu').click();
    await expect(mainWin.getByTestId('presentation-launch-menu')).toBeVisible();
    await mainWin.getByTestId('btn-present-dual-preview').click();

    await expect(mainWin.getByTestId('viewport-presenting-banner')).toBeVisible();
    const { audienceWin, presenterWin } = await waitForPresentationWindows(app);

    // 1. Presenter Next-AP Preview MUST immediately render AP 1 arrival state (Red at x=720, y=540)!
    await expect
      .poll(
        async () =>
          presenterWin.evaluate(() => {
            const nxt = window.__SLIVIE_TEST_HOOKS__?.readNextApPixels?.();
            if (!nxt) return null;
            return {
              apId: nxt.target.ap?.id ?? null,
              at720: nxt.readPixelAtCanvasCoord(720, 540),
              at1180: nxt.readPixelAtCanvasCoord(1180, 540),
            };
          }),
        { timeout: 5000 },
      )
      .toMatchObject({
        apId: ap1Id,
      });

    const nextAp1Px = await presenterWin.evaluate(() => {
      const nxt = window.__SLIVIE_TEST_HOOKS__?.readNextApPixels?.();
      return {
        at720: nxt?.readPixelAtCanvasCoord(720, 540),
        at1180: nxt?.readPixelAtCanvasCoord(1180, 540),
      };
    });
    expect(nextAp1Px.at720![0]).toBeGreaterThan(220); // Red at AP 1 position!
    expect(nextAp1Px.at1180![0]).toBeLessThan(30);

    // 2. Click AP 2 in Presenter AP List -> BOTH Audience & Presenter sync to AP 2 (x=1180)
    //    AND Presenter Next-AP Preview automatically updates to AP 3 arrival state (x=1640)!
    await presenterWin.getByTestId(`presenter-ap-item-${ap2Id}`).click();

    await expect
      .poll(
        async () =>
          audienceWin.evaluate(() => {
            const d = window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.();
            const px = window.__SLIVIE_TEST_HOOKS__
              ?.readCompositorPixels()
              ?.readPixelAtCanvasCoord(1180, 540);
            return {
              waitingApId: d?.playback.waitingApId,
              status: d?.playback.status,
              redAt1180: px ? px[0] > 220 : false,
            };
          }),
        { timeout: 5000 },
      )
      .toEqual({
        waitingApId: ap2Id,
        status: 'waiting_at_ap',
        redAt1180: true,
      });

    await expect
      .poll(
        async () =>
          presenterWin.evaluate(() => {
            const nxt = window.__SLIVIE_TEST_HOOKS__?.readNextApPixels?.();
            const px1640 = nxt?.readPixelAtCanvasCoord(1640, 540);
            const px1180 = nxt?.readPixelAtCanvasCoord(1180, 540);
            return {
              nextApId: nxt?.target.ap?.id ?? null,
              redAt1640: px1640 ? px1640[0] > 220 : false,
              darkAt1180: px1180 ? px1180[0] < 30 : false,
            };
          }),
        { timeout: 5000 },
      )
      .toEqual({
        nextApId: ap3Id,
        redAt1640: true,
        darkAt1180: true,
      });

    // 3. Verify Elapsed Timer: running -> pause -> reset -> hide/show
    await expect
      .poll(
        async () =>
          presenterWin.evaluate(
            () =>
              window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()?.timer
                .elapsedSeconds ?? 0,
          ),
        { timeout: 4000 },
      )
      .toBeGreaterThan(0.2);

    // Pause timer and verify it stops advancing
    await presenterWin.getByTestId('btn-presenter-timer-toggle').click();
    await expect
      .poll(async () =>
        presenterWin.evaluate(
          () =>
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()?.timer
              .running ?? true,
        ),
      )
      .toBe(false);
    const pausedElapsed = await presenterWin.evaluate(
      () =>
        window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()?.timer
          .elapsedSeconds ?? 0,
    );
    await presenterWin.waitForTimeout(260);
    const afterWaitElapsed = await presenterWin.evaluate(
      () =>
        window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()?.timer
          .elapsedSeconds ?? 0,
    );
    expect(Math.abs(afterWaitElapsed - pausedElapsed)).toBeLessThan(0.05);

    // Reset timer -> 00:00
    await presenterWin.getByTestId('btn-presenter-timer-reset').click();
    await expect(presenterWin.getByTestId('presenter-timer-display')).toHaveText(
      '00:00',
    );

    // Toggle timer visibility OFF -> hidden, then ON -> visible again
    await presenterWin.getByTestId('btn-presenter-timer-visibility').click();
    await expect(
      presenterWin.getByTestId('presenter-timer-display'),
    ).toBeHidden();
    await presenterWin.getByTestId('btn-presenter-timer-visibility').click();
    await expect(
      presenterWin.getByTestId('presenter-timer-display'),
    ).toBeVisible();

    // 4. Verify Interactive Timeline Seek Bar click near 25% (t ≈ 3s -> snaps/lands near AP 1)
    const seekBox = await presenterWin
      .getByTestId('presenter-seek-bar')
      .boundingBox();
    expect(seekBox).toBeTruthy();
    await presenterWin.mouse.click(
      seekBox!.x + seekBox!.width * 0.1,
      seekBox!.y + seekBox!.height * 0.5,
    );
    await expect
      .poll(async () =>
        audienceWin.evaluate(
          () =>
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback.currentTime ?? 99,
        ),
      )
      .toBeLessThan(2.0);

    // 5. End Show via Presenter End button -> Audience & Presenter close, Main Workspace returns!
    await presenterWin.getByTestId('btn-presenter-end').click();
    await expect.poll(() => app.windows().length, { timeout: 6000 }).toBe(1);
    await expect(
      mainWin.getByTestId('viewport-presenting-banner'),
    ).toBeHidden();
  });

  test('verifies full Production State Machine (1x -> 4x FF -> Skip, Fast-Reverse & Rapid Skip, Space Pause, B Blackout GPU Pixels, L Synced Laser Pointer)', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    const { ap1Id, ap2Id, ap3Id } = await buildThreeApScene(mainWin);

    await mainWin.getByTestId('btn-presentation-menu').click();
    await mainWin.getByTestId('btn-present-dual-preview').click();
    const { audienceWin, presenterWin } = await waitForPresentationWindows(app);

    // Focus Audience Window & verify it is playing forward at 1x
    await audienceWin.bringToFront();
    await expect
      .poll(async () =>
        audienceWin.evaluate(
          () =>
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback.status,
        ),
      )
      .toBe('playing');

    // 1. 1st Next (ArrowRight) while playing -> 4x Fast-Forward!
    await audienceWin.keyboard.press('ArrowRight');
    await expect
      .poll(async () =>
        audienceWin.evaluate(() => {
          const pb =
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback;
          return pb ? { status: pb.status, speed: pb.speedMultiplier } : null;
        }),
      )
      .toEqual({ status: 'fast_forward', speed: 4 });

    // 2. 2nd Next (Enter) while fast-forwarding -> Instant Skip to AP 1 (3.0s) & Red GPU pixel at x=720!
    await audienceWin.keyboard.press('Enter');
    await expect
      .poll(async () =>
        audienceWin.evaluate(() => {
          const pb =
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback;
          const px = window.__SLIVIE_TEST_HOOKS__
            ?.readCompositorPixels()
            ?.readPixelAtCanvasCoord(720, 540);
          return {
            status: pb?.status,
            waitingApId: pb?.waitingApId,
            redAt720: px ? px[0] > 220 : false,
          };
        }),
      )
      .toEqual({ status: 'waiting_at_ap', waitingApId: ap1Id, redAt720: true });

    // 3. Left-click Audience Stage while waiting at AP 1 -> releases AP 1 into 1x playing!
    const stageBox = await audienceWin
      .getByTestId('audience-stage')
      .boundingBox();
    expect(stageBox).toBeTruthy();
    await audienceWin.mouse.click(
      stageBox!.x + stageBox!.width * 0.5,
      stageBox!.y + stageBox!.height * 0.5,
    );
    await expect
      .poll(async () =>
        audienceWin.evaluate(
          () =>
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback.status,
        ),
      )
      .toBe('playing');

    // 4. Space Pause & Resume -> freezes exact timeline time, then resumes!
    await audienceWin.keyboard.press('Space');
    await expect
      .poll(async () =>
        audienceWin.evaluate(
          () =>
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback.status,
        ),
      )
      .toBe('paused');
    const pausedTime = await audienceWin.evaluate(
      () =>
        window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()?.playback
          .currentTime ?? 0,
    );
    await audienceWin.waitForTimeout(260);
    const stillPausedTime = await audienceWin.evaluate(
      () =>
        window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()?.playback
          .currentTime ?? 0,
    );
    expect(Math.abs(stillPausedTime - pausedTime)).toBeLessThan(0.01);

    // Resume via Space
    await audienceWin.keyboard.press('Space');
    await expect
      .poll(async () =>
        audienceWin.evaluate(
          () =>
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback.currentTime ?? 0,
        ),
      )
      .toBeGreaterThan(pausedTime + 0.08);

    // 5. Jump to AP 3 (9s, x=1640) via Presenter, then test Reverse (-4x) & Rapid-Press Skip to AP 1 (3s)!
    await presenterWin.getByTestId(`presenter-ap-item-${ap3Id}`).click();
    await expect
      .poll(async () =>
        audienceWin.evaluate(
          () =>
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback.waitingApId,
        ),
      )
      .toBe(ap3Id);

    // 1st Prev (ArrowLeft) at AP 3 -> Fast-Reverse (-4x) targeting AP 2 (6s)
    await audienceWin.bringToFront();
    await audienceWin.keyboard.press('ArrowLeft');
    await expect
      .poll(async () =>
        audienceWin.evaluate(() => {
          const pb =
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback;
          return pb
            ? {
                status: pb.status,
                speed: pb.speedMultiplier,
                targetApId: pb.reverseTargetApId,
              }
            : null;
        }),
      )
      .toEqual({ status: 'reverse', speed: -4, targetApId: ap2Id });

    // 2nd Prev (Backspace) while reversing -> Rapid-Press Instant Skip straight to AP 1 (3s)!
    await audienceWin.keyboard.press('Backspace');
    await expect
      .poll(async () =>
        audienceWin.evaluate(() => {
          const pb =
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback;
          const px = window.__SLIVIE_TEST_HOOKS__
            ?.readCompositorPixels()
            ?.readPixelAtCanvasCoord(720, 540);
          return {
            status: pb?.status,
            waitingApId: pb?.waitingApId,
            redAt720: px ? px[0] > 220 : false,
          };
        }),
      )
      .toEqual({ status: 'waiting_at_ap', waitingApId: ap1Id, redAt720: true });

    // Also confirm natural reverse completion: jump to AP 2 (6s), press ArrowLeft once, lands at AP 1 (3s)
    await presenterWin.getByTestId(`presenter-ap-item-${ap2Id}`).click();
    await expect
      .poll(async () =>
        audienceWin.evaluate(
          () =>
            window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
              ?.playback.waitingApId,
        ),
      )
      .toBe(ap2Id);
    await presenterWin.getByTestId('btn-presenter-prev').click();
    await expect
      .poll(
        async () =>
          audienceWin.evaluate(() => {
            const pb =
              window.__SLIVIE_TEST_HOOKS__?.getPresentationDiagnostics?.()
                ?.playback;
            return { status: pb?.status, waitingApId: pb?.waitingApId };
          }),
        { timeout: 5000 },
      )
      .toEqual({ status: 'waiting_at_ap', waitingApId: ap1Id });

    // 6. Blackout (`B`): Pure black [0,0,0,255] on Audience WebGL2 + DOM overlay + Presenter banner -> restore on 2nd `B`!
    await audienceWin.bringToFront();
    await audienceWin.keyboard.press('b');
    await expect(
      audienceWin.getByTestId('audience-blackout-overlay'),
    ).toBeVisible();
    await expect(
      presenterWin.getByTestId('presenter-blackout-banner'),
    ).toBeVisible();

    const blackoutPx = await audienceWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(720, 540),
    );
    expect(blackoutPx).toEqual([0, 0, 0, 255]);

    // Press B again to restore projection
    await audienceWin.keyboard.press('b');
    await expect(
      audienceWin.getByTestId('audience-blackout-overlay'),
    ).toBeHidden();
    await expect
      .poll(async () =>
        audienceWin.evaluate(() => {
          const px = window.__SLIVIE_TEST_HOOKS__
            ?.readCompositorPixels()
            ?.readPixelAtCanvasCoord(720, 540);
          return px ? px[0] > 220 : false;
        }),
      )
      .toBe(true);

    // 7. Synchronized Laser Pointer (`L`): Move on Presenter -> appears at matching coords on Audience!
    await presenterWin.bringToFront();
    await presenterWin.getByTestId('btn-presenter-laser').click();

    const presFrameBox = await presenterWin
      .getByTestId('presenter-current-frame')
      .boundingBox();
    expect(presFrameBox).toBeTruthy();
    await presenterWin.mouse.move(
      presFrameBox!.x + presFrameBox!.width * 0.3,
      presFrameBox!.y + presFrameBox!.height * 0.4,
    );

    await expect(audienceWin.getByTestId('audience-laser-dot')).toBeVisible({
      timeout: 4000,
    });
    const laserCoords = await audienceWin.evaluate(() => {
      const dot = document.querySelector('[data-testid="audience-laser-dot"]');
      return dot
        ? {
            x: Number(dot.getAttribute('data-laser-x')),
            y: Number(dot.getAttribute('data-laser-y')),
          }
        : null;
    });
    expect(laserCoords).not.toBeNull();
    expect(Math.abs(laserCoords!.x - 0.3)).toBeLessThan(0.06);
    expect(Math.abs(laserCoords!.y - 0.4)).toBeLessThan(0.06);

    // Toggle laser off via L key -> disappears on both windows
    await presenterWin.keyboard.press('l');
    await expect(audienceWin.getByTestId('audience-laser-dot')).toBeHidden();

    // Exit presentation via Escape key (keydown triggers immediate window teardown)
    await audienceWin.bringToFront();
    await audienceWin.keyboard.down('Escape').catch(() => undefined);
    await expect.poll(() => app.windows().length, { timeout: 6000 }).toBe(1);
    await expect(
      mainWin.getByTestId('viewport-presenting-banner'),
    ).toBeHidden();
  });

  test('verifies Fast-Forward / Reverse Audio Policy (WebAudioEngine + Clip Overrides), Video Texture Sync & Single-Monitor Presenter Toggle', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
    await setupSolidCanvas(mainWin, '#050812');

    // Create a real 6s 440Hz WAV audio file & a real 2s WebM video file
    const wavPath = path.join(tempDir, 'pres_narration.wav');
    fs.writeFileSync(wavPath, buildSineWavBuffer(6.0, 44100, 440));

    const webmBase64 = await mainWin.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 240;
      c.height = 136;
      const ctx = c.getContext('2d')!;
      const stream = c.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : 'video/webm';
      const rec = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 500_000,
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
        const step = () => {
          const el = performance.now() - start;
          ctx.fillStyle = el < 850 ? '#ff2020' : '#00e8ff';
          ctx.fillRect(0, 0, c.width, c.height);
          if (el < 1700) {
            requestAnimationFrame(step);
          } else {
            rec.stop();
            resolve();
          }
        };
        step();
      });
      return await done;
    });
    const videoPath = path.join(tempDir, 'pres_clip.webm');
    fs.writeFileSync(videoPath, Buffer.from(webmBase64, 'base64'));

    // Import video first, then audio so the audio clip bar sits cleanly accessible above the object clip
    const createdObjIds = await mainWin.evaluate(
      async (paths) =>
        (await window.__SLIVIE_TEST_HOOKS__?.importMediaPaths?.(paths)) ?? [],
      [videoPath, wavPath],
    );
    expect(createdObjIds.length).toBeGreaterThanOrEqual(1);
    const videoObjId = createdObjIds[0];

    // Wait for audio buffer decode in WebAudioEngine
    await expect
      .poll(
        async () =>
          mainWin.evaluate(
            () =>
              (window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.()
                ?.loadedAssetIds.length ?? 0) > 0,
          ),
        { timeout: 6000 },
      )
      .toBe(true);

    // Move AP 1 to t = 5.5s so we have a long segment [0..5.5s] overlapping the 6s audio clip
    await mainWin.locator('[data-testid^="ap-marker-"]').first().click();
    await setScrubInput(mainWin, 'scrub-ap-time', '5.5');

    // Start in Single-Monitor / Audience-Only mode first, then toggle Presenter Tool open from Audience HUD!
    await mainWin.getByTestId('btn-presentation-menu').click();
    await mainWin
      .getByTestId('select-presentation-layout-mode')
      .selectOption('audience-only');
    await mainWin.getByTestId('btn-present-from-start').click();

    await expect.poll(() => app.windows().length, { timeout: 6000 }).toBe(2);
    const audienceWin = app
      .windows()
      .find((w) => w.url().includes('windowMode=audience'))!;
    expect(audienceWin).toBeDefined();
    await expect(audienceWin.getByTestId('audience-webgl-canvas')).toBeVisible();

    // Open Presenter Tool on demand via `P` key (single-monitor presenter switching)
    await audienceWin.bringToFront();
    await audienceWin.keyboard.press('p');
    const { presenterWin } = await waitForPresentationWindows(app);

    // 1. Seek to t=0.5s and verify 1x normal audio + video playback
    await presenterWin.getByTestId('btn-presenter-pause').click(); // ensure predictable start
    const seekBox = await presenterWin
      .getByTestId('presenter-seek-bar')
      .boundingBox();
    await presenterWin.mouse.click(
      seekBox!.x + seekBox!.width * 0.04,
      seekBox!.y + seekBox!.height * 0.5,
    );
    // Resume into 1x playing
    await presenterWin.getByTestId('btn-presenter-next').click();

    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const d = window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.();
            const v = d?.activeVoices[0];
            return v
              ? { rate: v.playbackRate, rev: v.isReversed, dir: d.lastDirection }
              : null;
          }),
        { timeout: 5000 },
      )
      .toEqual({ rate: 1, rev: false, dir: 'normal' });

    // 2. Trigger Fast-Forward (4x): DEFAULT POLICY = Audio ON at 4x playbackRate + Video at 4x!
    await presenterWin.getByTestId('btn-presenter-next').click();
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const d = window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.();
            const v = d?.activeVoices[0];
            return v
              ? { rate: v.playbackRate, rev: v.isReversed, dir: d.lastDirection }
              : null;
          }),
        { timeout: 5000 },
      )
      .toEqual({ rate: 4, rev: false, dir: 'fast_forward' });

    await expect
      .poll(
        async () =>
          audienceWin.evaluate((vidId) => {
            const m = window.__SLIVIE_TEST_HOOKS__?.getMediaDiagnostics?.();
            return m?.videos?.[vidId]?.playbackRate ?? 0;
          }, videoObjId),
        { timeout: 4000 },
      )
      .toBe(4);

    // 3. Space Pause -> WebAudio activeVoices === 0 AND Video paused === true!
    await presenterWin.getByTestId('btn-presenter-pause').click();
    await expect
      .poll(async () =>
        mainWin.evaluate(
          () =>
            window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.()?.activeVoices
              .length ?? -1,
        ),
      )
      .toBe(0);
    await expect
      .poll(async () =>
        audienceWin.evaluate(
          (vidId) =>
            window.__SLIVIE_TEST_HOOKS__?.getMediaDiagnostics?.()?.videos?.[
              vidId
            ]?.paused ?? false,
          videoObjId,
        ),
      )
      .toBe(true);

    // 4. Jump to AP 1 (5.5s) and Trigger Reverse (-4x): DEFAULT POLICY = Audio MUTED (0 active voices, clip suppressed)!
    await presenterWin.locator('[data-testid^="presenter-ap-item-ap_"]').first().click();
    await presenterWin.getByTestId('btn-presenter-prev').click();

    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const d = window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.();
            return {
              dir: d?.lastDirection,
              voiceCount: d?.activeVoices.length ?? -1,
              suppressedCount: d?.suppressedByPolicyClipIds.length ?? 0,
            };
          }),
        { timeout: 5000 },
      )
      .toEqual({ dir: 'reverse', voiceCount: 0, suppressedCount: 1 });

    // End first presentation run to change AudioClip policy overrides via Inspector
    await presenterWin.getByTestId('btn-presenter-end').click();
    await expect.poll(() => app.windows().length, { timeout: 6000 }).toBe(1);

    // 5. Override AudioClip in Inspector: Fast-Forward = OFF (Muted), Reverse = ON (Play Reversed Audio)!
    await mainWin
      .locator('[data-testid^="clip-bar-"][data-clip-kind="audio"]')
      .first()
      .click();
    await expect(mainWin.getByTestId('inspector-audio-clip')).toBeVisible();
    await mainWin.getByTestId('select-audio-ff-policy').selectOption('off');
    await mainWin.getByTestId('select-audio-rev-policy').selectOption('on');

    // Re-launch Dual-Window Presentation
    await mainWin.getByTestId('btn-presentation-menu').click();
    await mainWin.getByTestId('btn-present-dual-preview').click();
    const { presenterWin: presWin2 } = await waitForPresentationWindows(app);

    // Fast-Forward (4x) with clip override OFF -> Audio is now MUTED & suppressed!
    await presWin2.getByTestId('btn-presenter-next').click();
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const d = window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.();
            return {
              dir: d?.lastDirection,
              voiceCount: d?.activeVoices.length ?? -1,
              suppressedCount: d?.suppressedByPolicyClipIds.length ?? 0,
            };
          }),
        { timeout: 5000 },
      )
      .toEqual({ dir: 'fast_forward', voiceCount: 0, suppressedCount: 1 });

    // Jump to AP 1 (5.5s) and Trigger Reverse (-4x) with clip override ON -> Plays REVERSED AudioBuffer at 4x!
    await presWin2.locator('[data-testid^="presenter-ap-item-ap_"]').first().click();
    await presWin2.getByTestId('btn-presenter-prev').click();

    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const d = window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.();
            const v = d?.activeVoices[0];
            return v
              ? { dir: d.lastDirection, rate: v.playbackRate, isReversed: v.isReversed }
              : null;
          }),
        { timeout: 5000 },
      )
      .toEqual({ dir: 'reverse', rate: 4, isReversed: true });

    await presWin2.getByTestId('btn-presenter-end').click();
    await expect.poll(() => app.windows().length, { timeout: 6000 }).toBe(1);

    // 6. Reset AudioClip back to 'inherit', and verify AP-level audioPolicy override (FF=OFF, Reverse=ON)!
    await mainWin
      .locator('[data-testid^="clip-bar-"][data-clip-kind="audio"]')
      .first()
      .click();
    await mainWin.getByTestId('select-audio-ff-policy').selectOption('inherit');
    await mainWin.getByTestId('select-audio-rev-policy').selectOption('inherit');

    await mainWin.locator('[data-testid^="ap-marker-"]').first().click();
    await expect(mainWin.getByTestId('inspector-action-point')).toBeVisible();
    await mainWin.getByTestId('checkbox-ap-ff-audio').uncheck();
    await mainWin.getByTestId('checkbox-ap-rev-audio').check();

    await mainWin.getByTestId('btn-presentation-menu').click();
    await mainWin.getByTestId('btn-present-dual-preview').click();
    const { presenterWin: presWin3 } = await waitForPresentationWindows(app);

    // Fast-Forward with AP policy FF=OFF -> Audio muted & suppressed!
    await presWin3.getByTestId('btn-presenter-next').click();
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const d = window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.();
            return {
              dir: d?.lastDirection,
              voiceCount: d?.activeVoices.length ?? -1,
              suppressedCount: d?.suppressedByPolicyClipIds.length ?? 0,
            };
          }),
        { timeout: 5000 },
      )
      .toEqual({ dir: 'fast_forward', voiceCount: 0, suppressedCount: 1 });

    // Reverse from AP 1 with AP policy Reverse=ON -> Plays reversed audio!
    await presWin3.locator('[data-testid^="presenter-ap-item-ap_"]').first().click();
    await presWin3.getByTestId('btn-presenter-prev').click();
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const d = window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.();
            const v = d?.activeVoices[0];
            return v
              ? { dir: d.lastDirection, rate: v.playbackRate, isReversed: v.isReversed }
              : null;
          }),
        { timeout: 5000 },
      )
      .toEqual({ dir: 'reverse', rate: 4, isReversed: true });

    await presWin3.getByTestId('btn-presenter-end').click();
    await expect.poll(() => app.windows().length, { timeout: 6000 }).toBe(1);
  });
});
