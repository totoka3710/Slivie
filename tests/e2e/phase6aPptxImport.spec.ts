import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  ElectronApplication,
  expect,
  test,
} from '@playwright/test';
import { createComprehensiveSyntheticPptxBuffer } from '../helpers/syntheticPptx';

test.describe('Phase 6A Electron App: .pptx OOXML Import, Morph Unification, SmartArt Decomposition, Conversion Report UI, WebGL2 GPU & Timeline Playback', () => {
  let app: ElectronApplication;
  let tempDir: string;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p6a-'));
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

  test('imports .pptx via TopToolbar native dialog IPC, verifies Conversion Report UI tabs/filters/seek, SmartArt & Morph WebGL2 GPU rendering, and advClick="0" Rehearsal progression', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    const syntheticPptxPath = path.join(tempDir, 'toolbar_morph_smartart.pptx');
    fs.writeFileSync(
      syntheticPptxPath,
      createComprehensiveSyntheticPptxBuffer(),
    );

    // Mock Electron's native showOpenDialog in Main process so clicking the real TopToolbar button exercises full IPC!
    await app.evaluate(async ({ dialog }, targetFile) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [targetFile],
      })) as typeof dialog.showOpenDialog;
    }, syntheticPptxPath);

    await mainWin.getByTestId('btn-import-pptx').click();

    // Conversion Report Dialog opens automatically with exact KPI metrics
    const reportModal = mainWin.getByTestId('dialog-pptx-import-report');
    await expect(reportModal).toBeVisible({ timeout: 10000 });
    await expect(mainWin.getByTestId('report-slide-count')).toHaveText('3');
    await expect(mainWin.getByTestId('report-ap-count')).toContainText('2');
    await expect(
      mainWin.getByTestId('report-auto-advance-count'),
    ).toContainText('1');
    await expect(mainWin.getByTestId('report-morph-unified-count')).toHaveText(
      '4',
    );
    await expect(mainWin.getByTestId('report-smartart-count')).toHaveText('2');

    // Interactive Notice Filters (Approximated wipe(right) & Unsupported Ink Non-Goal)
    await mainWin.getByTestId('filter-report-severity-approximated').click();
    await expect(mainWin.getByTestId('report-notices-list')).toContainText(
      'wipe(right)',
    );
    await mainWin.getByTestId('filter-report-severity-unsupported').click();
    await expect(mainWin.getByTestId('report-notices-list')).toContainText(
      '手書きメモ インク 1',
    );

    // SmartArt Breakdown Tab
    await mainWin.getByTestId('tab-report-smartart').click();
    await expect(mainWin.getByTestId('report-smartart-list')).toContainText(
      'Pipeline SmartArt',
    );
    await expect(mainWin.getByTestId('report-smartart-list')).toContainText(
      'Cycle Architecture SmartArt',
    );

    // Slides & Timeline Tab + Interactive Playhead Seek Button
    await mainWin.getByTestId('tab-report-slides').click();
    await expect(mainWin.getByTestId('report-slide-row-2')).toContainText(
      'Auto (advClick=0)',
    );
    await mainWin.getByTestId('btn-report-seek-slide-2').click();
    const soughtTime = await mainWin.evaluate(
      () =>
        window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()?.timelineTime ?? 0,
    );
    expect(soughtTime).toBeGreaterThan(1.0);

    // Close report & verify toolbar re-open report button works, then return to t=0
    await mainWin.getByTestId('btn-done-pptx-report').click();
    await expect(reportModal).toBeHidden();
    await mainWin.getByTestId('btn-open-pptx-report').click();
    await expect(reportModal).toBeVisible();
    await mainWin.getByTestId('tab-report-slides').click();
    await mainWin.getByTestId('btn-report-seek-slide-1').click();
    await mainWin.getByTestId('btn-close-pptx-report').click();
    await expect(reportModal).toBeHidden();

    // Verify Live WebGL2 GPU pixels on Slide 1 (t=0):
    // `!!morphBadge` red ellipse (#EF4444) is centered at (250, 450) -> R > 200, G < 90, B < 90
    // SmartArt #1 custom Bezier chevron (#0284C7) spans x=600..900, y=720..860 with centered white text around y=790:
    // - Upper interior (650, 745) is pure #0284C7 blue (B > 170, G > 100, R < 35)
    // - Top-right beveled corner (890, 730) is outside the custom Bezier chevron polygon (dark bg #101828)
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
            const badgePx = p?.readPixelAtCanvasCoord(250, 450) ?? [0, 0, 0, 0];
            const chevronFillPx =
              p?.readPixelAtCanvasCoord(650, 745) ?? [0, 0, 0, 0];
            const chevronBevelOutPx =
              p?.readPixelAtCanvasCoord(890, 730) ?? [0, 0, 0, 0];
            return {
              isRedBadge:
                badgePx[0] > 200 && badgePx[1] < 95 && badgePx[2] < 95,
              isBlueChevron:
                chevronFillPx[2] > 170 &&
                chevronFillPx[1] > 100 &&
                chevronFillPx[0] < 35,
              isChevronBevelCutout:
                chevronBevelOutPx[0] < 40 &&
                chevronBevelOutPx[1] < 45 &&
                chevronBevelOutPx[2] < 65,
            };
          }),
        { timeout: 6000 },
      )
      .toEqual({
        isRedBadge: true,
        isBlueChevron: true,
        isChevronBevelCutout: true,
      });

    // Switch to Rehearsal Mode, play to AP 1 (Slide 1), then release AP 1 once:
    // Playback MUST auto-advance across Slide 2 (advClick="0") without stopping and wait at AP 2 (Slide 3)!
    await mainWin
      .getByTestId('select-playback-mode')
      .selectOption('rehearsal');
    await mainWin.getByTestId('btn-timeline-play').click();

    await expect(mainWin.getByTestId('btn-release-ap')).toBeVisible({
      timeout: 6000,
    });
    await expect(mainWin.getByTestId('btn-release-ap')).toContainText(
      'Release Slide 1',
    );

    // Trigger single action to release AP 1 -> crosses Slide 2 automatically -> waits at AP 2 (Slide 3)!
    await mainWin.getByTestId('btn-release-ap').click();

    await expect(mainWin.getByTestId('btn-release-ap')).toContainText(
      'Release Slide 3',
      { timeout: 8000 },
    );

    // On Slide 3 (AP 2), `!!morphBadge` morphed to a blue 5-point star (#3B82F6) at (1650, 450)!
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
            const starRightPx =
              p?.readPixelAtCanvasCoord(1650, 450) ?? [0, 0, 0, 0];
            return starRightPx[2] > 200 && starRightPx[0] < 100;
          }),
        { timeout: 6000 },
      )
      .toBe(true);
  });

  test('imports real test_assets/test2.pptx (72 slides, Morph + advClick="0", Charts, WDP & Ink report) and renders WebGL2 frames + timeline playback', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    const test2Path = path.resolve(__dirname, '../../test_assets/test2.pptx');
    const ok = await mainWin.evaluate(
      async (p) => (await window.__SLIVIE_TEST_HOOKS__?.importPptxPath?.(p)) ?? false,
      test2Path,
    );
    expect(ok).toBe(true);

    const reportModal = mainWin.getByTestId('dialog-pptx-import-report');
    await expect(reportModal).toBeVisible({ timeout: 15000 });
    await expect(mainWin.getByTestId('report-slide-count')).toHaveText('72');
    await expect(mainWin.getByTestId('report-ap-count')).toContainText('37');
    await expect(
      mainWin.getByTestId('report-auto-advance-count'),
    ).toContainText('35');

    const morphCountText = await mainWin
      .getByTestId('report-morph-unified-count')
      .textContent();
    expect(Number(morphCountText)).toBeGreaterThan(350);

    // Seek to Slide 55 (survey band chart slide) via Slides tab and verify WebGL2 GPU renders non-black chart pixels
    await mainWin.getByTestId('tab-report-slides').click();
    const row55 = mainWin.getByTestId('report-slide-row-55');
    await row55.scrollIntoViewIfNeeded();
    await mainWin.getByTestId('btn-report-seek-slide-55').click();
    await mainWin.getByTestId('btn-done-pptx-report').click();

    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
            if (!p) return 0;
            let litPixels = 0;
            for (let x = 200; x <= 1700; x += 100) {
              for (let y = 180; y <= 900; y += 90) {
                const rgba = p.readPixelAtCanvasCoord(x, y);
                if (rgba[0] + rgba[1] + rgba[2] > 40) {
                  litPixels++;
                }
              }
            }
            return litPixels;
          }),
        { timeout: 8000 },
      )
      .toBeGreaterThan(10);

    // Verify Continuous Timeline Playback advances smoothly on imported 72-slide project
    const tBefore = await mainWin.evaluate(
      () =>
        window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()?.timelineTime ?? 0,
    );
    await mainWin.keyboard.press('Space');
    await expect
      .poll(
        async () =>
          mainWin.evaluate(
            () =>
              window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.()
                ?.timelineTime ?? 0,
          ),
        { timeout: 5000 },
      )
      .toBeGreaterThan(tBefore + 0.35);
    await mainWin.keyboard.press('Space');
  });

  test('imports real test_assets/test1.pptx (85 slides, 60MB, Morph, 130 WAV narrations, SVG & OMML Math) with live WebGL2 1920x1200 rendering & Web Audio playback', async () => {
    test.setTimeout(60000);
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    const test1Path = path.resolve(__dirname, '../../test_assets/test1.pptx');
    const ok = await mainWin.evaluate(
      async (p) => (await window.__SLIVIE_TEST_HOOKS__?.importPptxPath?.(p)) ?? false,
      test1Path,
    );
    expect(ok).toBe(true);

    const reportModal = mainWin.getByTestId('dialog-pptx-import-report');
    await expect(reportModal).toBeVisible({ timeout: 25000 });
    await expect(mainWin.getByTestId('report-slide-count')).toHaveText('85');
    await expect(
      mainWin.getByTestId('report-auto-advance-count'),
    ).toContainText('85');
    await expect(mainWin.getByTestId('report-ap-count')).toContainText('0');

    const morphUnified = Number(
      await mainWin.getByTestId('report-morph-unified-count').textContent(),
    );
    expect(morphUnified).toBeGreaterThan(800);

    // Jump to Slide 19 (OMML LaTeX Math equation slide) and verify WebGL2 1920x1200 GPU rendering
    await mainWin.getByTestId('tab-report-slides').click();
    const row19 = mainWin.getByTestId('report-slide-row-19');
    await row19.scrollIntoViewIfNeeded();
    await mainWin.getByTestId('btn-report-seek-slide-19').click();

    // Poll until Slide 19's active OMML MathObjects finish async MathJax SVG decoding and render on WebGL2!
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
            const sc = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
            if (!p || !sc) {
              return { w: 0, h: 0, mathCount: 0, mathPixelsLit: false, canvasLit: false };
            }
            const activeMaths = sc.activeObjectIds
              .map((id) => sc.objects[id])
              .filter((o) => o && o.type === 'math');

            let litMathPixels = 0;
            for (const m of activeMaths) {
              const left = Math.max(0, Math.floor(m.transform.x - m.transform.width * 0.5));
              const right = Math.min(p.width - 1, Math.ceil(m.transform.x + m.transform.width * 0.5));
              const top = Math.max(0, Math.floor(m.transform.y - m.transform.height * 0.5));
              const bottom = Math.min(p.height - 1, Math.ceil(m.transform.y + m.transform.height * 0.5));
              for (let x = left; x <= right; x += 6) {
                for (let y = top; y <= bottom; y += 6) {
                  const rgba = p.readPixelAtCanvasCoord(x, y);
                  if (rgba[0] + rgba[1] + rgba[2] > 80) litMathPixels++;
                }
              }
            }

            let litCanvasPixels = 0;
            for (let x = 40; x <= 1880; x += 48) {
              for (let y = 40; y <= 1160; y += 48) {
                const rgba = p.readPixelAtCanvasCoord(x, y);
                if (rgba[0] + rgba[1] + rgba[2] > 35) litCanvasPixels++;
              }
            }

            return {
              w: p.width,
              h: p.height,
              mathCount: activeMaths.length,
              mathPixelsLit: litMathPixels >= 10,
              canvasLit: litCanvasPixels >= 25,
            };
          }),
        { timeout: 10000 },
      )
      .toEqual({
        w: 1920,
        h: 1200,
        mathCount: 4,
        mathPixelsLit: true,
        canvasLit: true,
      });

    // Jump back to Slide 1, close report, start playback, and confirm timeline + Web Audio WAV narration playback!
    await row19.scrollIntoViewIfNeeded();
    const row1 = mainWin.getByTestId('report-slide-row-1');
    await row1.scrollIntoViewIfNeeded();
    await mainWin.getByTestId('btn-report-seek-slide-1').click();
    await mainWin.getByTestId('btn-done-pptx-report').click();

    await mainWin.keyboard.press('Space');
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const sc = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
            const aud = window.__SLIVIE_TEST_HOOKS__?.getAudioDiagnostics?.();
            return {
              playingPastZero: (sc?.timelineTime ?? 0) > 0.3,
              activeVoices: aud?.activeVoices.length ?? 0,
            };
          }),
        { timeout: 10000 },
      )
      .toEqual({
        playingPastZero: true,
        activeVoices: 1,
      });

    await mainWin.keyboard.press('Space');
  });
});
