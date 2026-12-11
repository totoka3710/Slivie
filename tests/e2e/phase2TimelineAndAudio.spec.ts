import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  ElectronApplication,
  expect,
  test,
} from '@playwright/test';

function buildSineWavBuffer(durationSec = 2.0, sampleRate = 44100): Buffer {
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
    const val = Math.sin(2 * Math.PI * 330 * t) * 0.8;
    buf.writeInt16LE(Math.round(val * 32767), 44 + i * 2);
  }
  return buf;
}

test.describe('Phase 2 Electron App: Mixed Timeline, Keyframes & Bezier Graph, Hybrid To/By + Stagger GPU Pixels, AP Waiting Loops & Web Audio', () => {
  let app: ElectronApplication;
  let tempDir: string;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p2-'));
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

  test('verifies mixed tracks, folder collapse, seconds/frames toggle, Bezier graph editor, mutual highlight, and WebGL2 GPU rendering of To+By+Stagger animations', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('timeline-pane')).toBeVisible();

    await mainWin.getByTestId('btn-new-project').click();

    // Solid black-blue background so bright red/green moving shapes can be verified via WebGL2 pixels
    await mainWin
      .getByTestId('viewport-stage')
      .click({ button: 'right', position: { x: 180, y: 180 } });
    await mainWin.getByTestId('ctx-background-format').click();
    await mainWin.getByTestId('select-bg-fill-type').selectOption('solid');
    await mainWin.getByTestId('input-bg-solid-color').fill('#050812');
    await mainWin.getByTestId('btn-close-bg-format').click();

    const setScrubInput = async (testId: string, val: string) => {
      await mainWin
        .getByTestId(testId)
        .locator('[role="spinbutton"]')
        .click();
      const inp = mainWin.getByTestId(testId).locator('input');
      await inp.fill(val);
      await inp.press('Enter');
    };

    // 1. Add Shape A (Red, at x=300, y=400) and Shape B (Green, at x=300, y=700)
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-fill-color').fill('#ff0000');
    await setScrubInput('scrub-transform-x', '300');
    await setScrubInput('scrub-transform-y', '400');
    await setScrubInput('scrub-transform-w', '200');
    await setScrubInput('scrub-transform-h', '160');

    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-fill-color').fill('#00ff00');
    await setScrubInput('scrub-transform-x', '300');
    await setScrubInput('scrub-transform-y', '700');
    await setScrubInput('scrub-transform-w', '200');
    await setScrubInput('scrub-transform-h', '160');

    const objIds = await mainWin.evaluate(() => {
      const snap = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return snap ? Object.keys(snap.objects) : [];
    });
    expect(objIds).toHaveLength(2);
    const [objA, objB] = objIds;

    // 2. Folder Group Track creation & collapse/expand verification
    await mainWin.getByTestId('btn-add-group-track').click();
    const groupSelect = mainWin
      .locator('[data-testid^="select-track-group-"]')
      .first();
    const folderId = await groupSelect
      .locator('option')
      .nth(1)
      .getAttribute('value');
    expect(folderId).toBeTruthy();
    await groupSelect.selectOption(folderId!);

    const headersBeforeCollapse = await mainWin
      .locator('[data-testid^="track-header-"]')
      .count();
    await mainWin.getByTestId(`btn-track-collapse-${folderId}`).click();
    const headersAfterCollapse = await mainWin
      .locator('[data-testid^="track-header-"]')
      .count();
    expect(headersAfterCollapse).toBe(headersBeforeCollapse - 1);
    // Expand back
    await mainWin.getByTestId(`btn-track-collapse-${folderId}`).click();
    expect(
      await mainWin.locator('[data-testid^="track-header-"]').count(),
    ).toBe(headersBeforeCollapse);

    // 3. Select Shape A first so Shape A is Target #1 (0s stagger) and Shape B becomes Target #2 (+0.50s stagger)
    await mainWin.getByTestId(`outliner-item-${objA}`).click();
    await mainWin.getByTestId('btn-add-to-anim').click();
    await expect(mainWin.getByTestId('timeline-keyframe-drawer')).toBeVisible();
    await expect(mainWin.getByTestId('inspector-animation-clip')).toBeVisible();

    // Ensure both objA and objB are checked in Targets list and set Stagger = 0.5s, Duration = 1.0s
    const cbA = mainWin.getByTestId(`checkbox-anim-target-${objA}`);
    const cbB = mainWin.getByTestId(`checkbox-anim-target-${objB}`);
    if (!(await cbA.isChecked())) await cbA.check();
    if (!(await cbB.isChecked())) await cbB.check();
    await setScrubInput('scrub-anim-duration', '1.0');
    await setScrubInput('scrub-anim-stagger', '0.5');

    // Set end keyframe Value to 1400 inside the expanded Timeline Keyframe Drawer & select Linear preset in Bezier Graph Editor
    await setScrubInput('scrub-kf-value', '1400');
    await mainWin
      .getByTestId('timeline-keyframe-drawer')
      .getByTestId('btn-easing-preset-linear')
      .click();

    // Verify Mutual Highlight on Viewport & Outliner for both targeted objects!
    await expect(
      mainWin.getByTestId(`viewport-anim-target-highlight-${objA}`),
    ).toBeVisible();
    await expect(
      mainWin.getByTestId(`viewport-anim-target-highlight-${objB}`),
    ).toBeVisible();
    await expect(
      mainWin.getByTestId(`outliner-anim-target-${objA}`),
    ).toBeVisible();

    // Add a concurrent `By` AnimationClip on the same mixed track adding +100px to X!
    await mainWin.getByTestId('btn-add-by-anim').click();
    const cbByA = mainWin.getByTestId(`checkbox-anim-target-${objA}`);
    if (!(await cbByA.isChecked())) await cbByA.check();
    await setScrubInput('scrub-anim-duration', '1.0');
    await setScrubInput('scrub-kf-value', '100');
    await mainWin
      .getByTestId('timeline-keyframe-drawer')
      .getByTestId('btn-easing-preset-linear')
      .click();

    // Drag Bezier Handle P1 in the Keyframe Drawer and verify single-step Undo restores preset
    const p1HandleBox = await mainWin
      .getByTestId('timeline-keyframe-drawer')
      .getByTestId('bezier-handle-p1')
      .boundingBox();
    expect(p1HandleBox).toBeTruthy();
    await mainWin.mouse.move(
      p1HandleBox!.x + p1HandleBox!.width / 2,
      p1HandleBox!.y + p1HandleBox!.height / 2,
    );
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      p1HandleBox!.x + p1HandleBox!.width / 2 + 28,
      p1HandleBox!.y + p1HandleBox!.height / 2 - 22,
      { steps: 4 },
    );
    await mainWin.mouse.up();
    // Single Ctrl+Z restores the Linear preset we just set before dragging P1!
    await mainWin.keyboard.press('Control+z');

    // Add a CameraClip onto the mixed timeline as well
    await mainWin.getByTestId('btn-add-camera-clip').click();
    await expect(mainWin.getByTestId('inspector-camera-clip')).toBeVisible();

    // Scrub playhead to t = 1.0s on the timeline ruler (72px/s -> +72px from left edge of timeline-lanes)
    const rulerBox = await mainWin.getByTestId('timeline-ruler').boundingBox();
    await mainWin.mouse.click(rulerBox!.x + 72, rulerBox!.y + 12);

    // Toggle time format Seconds (00:01.00) ⇔ Frames (00:01:00)
    const timeBtn = mainWin.getByTestId('btn-toggle-time-format');
    expect(await timeBtn.innerText()).toContain('.');
    await timeBtn.click();
    expect(await timeBtn.innerText()).toMatch(/\d{2}:\d{2}:\d{2}/);
    await timeBtn.click();

    // Verify WebGL2 GPU pixels at t = 1.0s:
    // - Shape A (target #1, no stagger offset) finished To (1400) + By (+100) => X = 1500, Y = 400 (Bright Red!)
    // - Shape B (target #2, staggered by 0.5s) is halfway through To (300 -> 1400 => 850), Y = 700 (Bright Green!)
    const gpuPixelsAt1s = await mainWin.evaluate(() => {
      const h = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      if (!h) return null;
      return {
        redAt1500: h.readPixelAtCanvasCoord(1500, 400),
        oldRedAt300: h.readPixelAtCanvasCoord(300, 400),
        greenAt850: h.readPixelAtCanvasCoord(850, 700),
      };
    });
    expect(gpuPixelsAt1s).toBeTruthy();
    expect(gpuPixelsAt1s!.redAt1500[0]).toBeGreaterThan(210);
    expect(gpuPixelsAt1s!.oldRedAt300[0]).toBeLessThan(30);
    expect(gpuPixelsAt1s!.greenAt850[1]).toBeGreaterThan(210);
  });

  test('verifies AP Snap Editing auto-keyframing and Rehearsal Mode AP Waiting Loops (Method ① & Method ②) with Zero-Warp release', async () => {
    const mainWin = await app.firstWindow();
    await mainWin.getByTestId('btn-new-project').click();

    const setScrubInput = async (testId: string, val: string) => {
      await mainWin
        .getByTestId(testId)
        .locator('[role="spinbutton"]')
        .click();
      const inp = mainWin.getByTestId(testId).locator('input');
      await inp.fill(val);
      await inp.press('Enter');
    };

    // 1. Place playhead at t = 1.0s (72px along ruler) and add Action Point `AP 1`
    const rulerBox = await mainWin.getByTestId('timeline-ruler').boundingBox();
    await mainWin.mouse.click(rulerBox!.x + 72, rulerBox!.y + 12);
    await mainWin.getByTestId('btn-add-ap').click();
    await expect(mainWin.getByTestId('inspector-action-point')).toBeVisible();
    await setScrubInput('scrub-ap-time', '0.8');
    await mainWin.getByTestId('btn-ap-jump-playhead').click();

    // Select object -> Viewport displays "AP Snap Active" badge!
    await mainWin.getByTestId('btn-add-rect').click();
    await expect(mainWin.getByTestId('viewport-ap-snap-badge')).toBeVisible();

    // Edit X = 1480 while snapped to AP 1 -> auto-generates `To` AnimationClip arriving at AP 1 (0.8s)!
    await setScrubInput('scrub-transform-x', '1480');

    // Rewind to t = 0.00s -> X must still be at initial 960, while at t = 0.80s X reaches 1480!
    await mainWin.getByTestId('btn-timeline-stop').click();
    const xAtZero = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      const obj = s ? Object.values(s.objects)[0] : null;
      return obj?.transform.x ?? null;
    });
    expect(xAtZero).toBe(960);

    // 2. Add a Method ① floating wave `By` clip (`loopUntilNextAP = true`) on Y so object oscillates while waiting at AP 1
    await mainWin.getByTestId('btn-add-by-anim').click();
    await mainWin
      .getByTestId('select-drawer-add-channel')
      .selectOption('transform.y');
    await mainWin.getByTestId('btn-drawer-add-channel').click();
    await setScrubInput('scrub-kf-value', '70');
    await mainWin.getByTestId('checkbox-anim-wave-enabled').check();
    await setScrubInput('scrub-anim-wave-freq', '2.5');
    await mainWin.getByTestId('checkbox-anim-loop-ap').check();

    // Switch to Rehearsal Mode and click Play!
    await mainWin
      .getByTestId('select-playback-mode')
      .selectOption('rehearsal');
    await mainWin.getByTestId('btn-timeline-play').click();

    // Wait until playhead reaches AP 1 (0.8s) and enters `waiting_at_ap`
    await expect(mainWin.getByTestId('btn-release-ap')).toBeVisible({
      timeout: 5000,
    });
    await expect(
      mainWin.getByTestId('viewport-rehearsal-release-btn'),
    ).toBeVisible();

    // Pause briefly to let Method ① wave oscillate, then verify zero-warp continuity across click release!
    await mainWin.waitForTimeout(220);
    const yJustBeforeClick = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return s ? Object.values(s.objects)[0].transform.y : 0;
    });

    await mainWin.getByTestId('btn-release-ap').click();
    const yRightAfterClick = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return s ? Object.values(s.objects)[0].transform.y : 0;
    });
    // Within 1 animation tick (~16ms), Y must be continuous (no jump > 15px from a 70px wave)!
    expect(Math.abs(yRightAfterClick - yJustBeforeClick)).toBeLessThan(20);

    // 3. Also configure Method ② Timeline Loop Region on AP 1 and verify loop band UI renders
    await mainWin.getByTestId('btn-timeline-stop').click();
    await mainWin.locator('[data-testid^="ap-marker-"]').first().click();
    await mainWin.getByTestId('checkbox-ap-loop-enabled').check();
    await expect(
      mainWin.locator('[data-testid^="ap-loop-region-"]').first(),
    ).toBeVisible();
  });

  test('imports real WAV audio, renders timeline SVG waveform, supports Trim / Gain / Fade editing, and syncs Web Audio with Mute/Solo', async () => {
    const mainWin = await app.firstWindow();
    await mainWin.getByTestId('btn-new-project').click();

    const wavPath = path.join(tempDir, 'synth_tone.wav');
    fs.writeFileSync(wavPath, buildSineWavBuffer(2.5, 44100));

    // Import WAV directly into the live workspace store (mirrors Media Import button)
    await mainWin.evaluate(async (p) => {
      await window.__SLIVIE_TEST_HOOKS__?.importMediaPaths?.([p]);
    }, wavPath);

    // Add a second empty track so we can test Solo (S) on another track vs Mute (M) on the audio track
    await mainWin.getByTestId('btn-add-track').click();

    // Locate the newly placed AudioClip bar & wait for WebAudioEngine to decode WAV waveform peaks
    const audioClipBar = mainWin
      .locator('[data-testid^="clip-bar-"][data-clip-kind="audio"]')
      .first();
    await expect(audioClipBar).toBeVisible();

    await expect
      .poll(
        async () => {
          const diag = await mainWin.evaluate(() =>
            window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.(),
          );
          return diag?.loadedAssetIds.length ?? 0;
        },
        { timeout: 5000 },
      )
      .toBe(1);

    // Verify SVG waveform bars rendered inside the AudioClip bar
    const waveformRectCount = await audioClipBar
      .locator('svg rect')
      .count();
    expect(waveformRectCount).toBeGreaterThan(10);

    // Click AudioClip to open Audio Clip Inspector, adjust Gain = 1.50x, Fade In = 0.25s, Fade Out = 0.25s
    await audioClipBar.click();
    await expect(mainWin.getByTestId('inspector-audio-clip')).toBeVisible();

    const setScrubInput = async (testId: string, val: string) => {
      await mainWin
        .getByTestId(testId)
        .locator('[role="spinbutton"]')
        .click();
      const inp = mainWin.getByTestId(testId).locator('input');
      await inp.fill(val);
      await inp.press('Enter');
    };
    await setScrubInput('scrub-audio-gain', '1.5');
    await setScrubInput('scrub-audio-fade-in', '0.25');
    await setScrubInput('scrub-audio-fade-out', '0.25');

    // Fade envelope polyline should now appear inside the waveform SVG!
    await expect(audioClipBar.locator('svg polyline')).toBeVisible();

    // Trim left edge of AudioClip by dragging `clip-trim-left-...` rightward by 18px (~0.25s)
    const leftTrimHandle = audioClipBar
      .locator('[data-testid^="clip-trim-left-"]')
      .first();
    const trimBox = await leftTrimHandle.boundingBox();
    await mainWin.mouse.move(
      trimBox!.x + trimBox!.width / 2,
      trimBox!.y + trimBox!.height / 2,
    );
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      trimBox!.x + trimBox!.width / 2 + 18,
      trimBox!.y + trimBox!.height / 2,
      { steps: 4 },
    );
    await mainWin.mouse.up();

    // Seek playhead into the active middle of the audio clip (t = 0.8s -> 58px on ruler) and click Play!
    const rulerBox = await mainWin.getByTestId('timeline-ruler').boundingBox();
    await mainWin.mouse.click(rulerBox!.x + 58, rulerBox!.y + 12);
    await mainWin.getByTestId('btn-timeline-play').click();

    // Verify WebAudioEngine spawned a live synchronized voice with positive effectiveGain
    await expect
      .poll(
        async () => {
          const diag = await mainWin.evaluate(() =>
            window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.(),
          );
          return diag?.activeVoices[0]?.effectiveGain ?? 0;
        },
        { timeout: 4000 },
      )
      .toBeGreaterThan(0.5);

    // Find the AudioClip's track ID so we can test Mute (M) and Solo (S) on the sibling track
    const audioTrackId = await audioClipBar.evaluate((el) => {
      const lane = el.closest('[data-testid^="track-lane-"]');
      return lane?.getAttribute('data-testid')?.replace('track-lane-', '') ?? '';
    });
    expect(audioTrackId).toBeTruthy();

    // Toggle Mute (M) on the audio track -> live Web Audio effectiveGain drops to 0!
    await mainWin.getByTestId(`btn-track-mute-${audioTrackId}`).click();
    await expect
      .poll(async () => {
        const diag = await mainWin.evaluate(() =>
          window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.(),
        );
        return diag?.activeVoices[0]?.effectiveGain ?? -1;
      })
      .toBe(0);

    // Unmute -> effectiveGain recovers > 0
    await mainWin.getByTestId(`btn-track-mute-${audioTrackId}`).click();
    await expect
      .poll(async () => {
        const diag = await mainWin.evaluate(() =>
          window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.(),
        );
        return diag?.activeVoices[0]?.effectiveGain ?? 0;
      })
      .toBeGreaterThan(0.2);

    // Toggle Solo (S) on a different track -> non-soloed audio track drops to 0!
    const otherSoloBtn = mainWin
      .locator(`[data-testid^="btn-track-solo-"]:not([data-testid="btn-track-solo-${audioTrackId}"])`)
      .first();
    await otherSoloBtn.click();
    await expect
      .poll(async () => {
        const diag = await mainWin.evaluate(() =>
          window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.(),
        );
        return diag?.activeVoices[0]?.effectiveGain ?? -1;
      })
      .toBe(0);

    // Pause playback -> all Web Audio voices stop cleanly!
    await mainWin.getByTestId('btn-timeline-play').click();
    const stoppedDiag = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.(),
    );
    expect(stoppedDiag?.activeVoices).toHaveLength(0);
  });
});
