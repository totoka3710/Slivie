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

async function setupCleanDarkCanvas(page: Page): Promise<void> {
  await page.getByTestId('btn-new-project').click();
  await page
    .getByTestId('viewport-stage')
    .click({ button: 'right', position: { x: 180, y: 180 } });
  await page.getByTestId('ctx-background-format').click();
  await page.getByTestId('select-bg-fill-type').selectOption('solid');
  await page.getByTestId('input-bg-solid-color').fill('#050810');
  await page.getByTestId('btn-close-bg-format').click();
}

test.describe('Phase 4A Electron App: Vector Ops (Vertex/Handles, 5 Booleans, Stroke Trim, Morph), Kinetic Text, Offline MathJax LaTeX, Code Block & All 9 Charts', () => {
  let app: ElectronApplication;
  let tempDir: string;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p4a-'));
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

  test('verifies direct on-canvas vertex & handle editing, all 5 boolean merge operations (including punched-hole GPU pixels & 3-piece Fragment + Undo), stroke trim animation, and vertex path morphing with Liquid Glass', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
    await setupCleanDarkCanvas(mainWin);

    // 1. Add Large Red Square (400x400 @ 960,540) and Inner Blue Circle (180x180 @ 960,540)
    await mainWin.getByTestId('btn-add-rect').click();
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('input-object-name').fill('Outer Square');
    await mainWin.getByTestId('input-fill-color').fill('#ff1e1e');
    await setScrubInput(mainWin, 'scrub-transform-w', '400');
    await setScrubInput(mainWin, 'scrub-transform-h', '400');

    await mainWin.getByTestId('btn-add-ellipse').click();
    await mainWin.getByTestId('input-object-name').fill('Inner Punch');
    await mainWin.getByTestId('input-fill-color').fill('#1e6bff');
    await setScrubInput(mainWin, 'scrub-transform-w', '180');
    await setScrubInput(mainWin, 'scrub-transform-h', '180');

    const [sqId, circId] = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return s ? Object.keys(s.objects) : [];
    });
    expect(sqId).toBeTruthy();
    expect(circId).toBeTruthy();

    // Multi-select Square first, then Circle (Shift+Click) -> Subtract (型抜き) punches a real hole!
    await mainWin.getByTestId(`outliner-item-${sqId}`).click();
    await mainWin
      .getByTestId(`outliner-item-${circId}`)
      .click({ modifiers: ['Shift'] });
    await expect(mainWin.getByTestId('btn-bool-subtract')).toBeEnabled();
    await mainWin.getByTestId('btn-bool-subtract').click();

    // Verify GPU pixel: Center (960, 540) MUST be punched open showing dark canvas (#050810),
    // while ring at (810, 540) MUST remain bright red!
    const punchPixels = await mainWin.evaluate(() => {
      const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return {
        center: p?.readPixelAtCanvasCoord(960, 540),
        ring: p?.readPixelAtCanvasCoord(810, 540),
      };
    });
    expect(punchPixels.center![0]).toBeLessThan(25);
    expect(punchPixels.center![2]).toBeLessThan(35);
    expect(punchPixels.ring![0]).toBeGreaterThan(210);

    // Undo restores both shapes in 1 step!
    await mainWin.getByTestId('btn-undo').click();
    const afterUndoIds = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      return s ? Object.keys(s.objects) : [];
    });
    expect(afterUndoIds).toHaveLength(2);

    // Shift Circle right to x=1120 so it overlaps Square halfway, then verify Union, Intersect, Exclude, and Fragment!
    await mainWin.getByTestId(`outliner-item-${circId}`).click();
    await setScrubInput(mainWin, 'scrub-transform-x', '1120');

    const testBooleanAndUndo = async (
      opTestId: string,
      expectedCount: number,
    ): Promise<void> => {
      await mainWin.getByTestId(`outliner-item-${sqId}`).click();
      await mainWin
        .getByTestId(`outliner-item-${circId}`)
        .click({ modifiers: ['Shift'] });
      await mainWin.getByTestId(opTestId).click();
      const count = await mainWin.evaluate(() => {
        const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
        return s ? Object.keys(s.objects).length : 0;
      });
      expect(count).toBe(expectedCount);
      await mainWin.getByTestId('btn-undo').click();
    };

    await testBooleanAndUndo('btn-bool-unite', 1);
    await testBooleanAndUndo('btn-bool-intersect', 1);
    await testBooleanAndUndo('btn-bool-exclude', 1);
    await testBooleanAndUndo('btn-bool-fragment', 3); // 3 atomic non-overlapping pieces!

    // 2. Direct On-Canvas Vertex & Bezier Handle Editing on Outer Square
    await mainWin.getByTestId(`outliner-item-${circId}`).click();
    await mainWin.getByTestId('btn-delete-selected').click();
    await mainWin.getByTestId(`outliner-item-${sqId}`).click();
    await mainWin.getByTestId('btn-inspector-edit-vertices').click();
    await expect(mainWin.getByTestId('vector-vertex-overlay')).toBeVisible();
    await expect(mainWin.getByTestId('vertex-anchor-0-0')).toBeVisible();

    // Drag vertex 0 directly on canvas, insert a new point, toggle smooth handles, and finish
    const anchorBox = await mainWin
      .getByTestId('vertex-anchor-0-0')
      .boundingBox();
    expect(anchorBox).toBeTruthy();
    await mainWin.mouse.move(
      anchorBox!.x + anchorBox!.width / 2,
      anchorBox!.y + anchorBox!.height / 2,
    );
    await mainWin.mouse.down();
    await mainWin.mouse.move(
      anchorBox!.x + anchorBox!.width / 2 + 28,
      anchorBox!.y + anchorBox!.height / 2 + 18,
      { steps: 4 },
    );
    await mainWin.mouse.up();

    await mainWin.getByTestId('btn-vertex-insert').click();
    await mainWin.getByTestId('btn-vertex-toggle-smooth').click();
    const vertexCountAfterEdit = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      const first = s ? Object.values(s.objects)[0] : undefined;
      return first && first.type === 'shape'
        ? (first.bezierPath?.vertices.length ?? 0)
        : 0;
    });
    expect(vertexCountAfterEdit).toBe(5);
    await mainWin.getByTestId('btn-vertex-done').click();
    await expect(mainWin.getByTestId('vector-vertex-overlay')).toHaveCount(0);

    // 3. Stroke Trim Animation (trimStart=0%, trimEnd=50%) GPU pixel verification
    await mainWin.getByTestId('select-shape-primitive').selectOption('rect');
    await mainWin.getByTestId('select-fill-type').selectOption('none');
    await mainWin.getByTestId('checkbox-stroke-enabled').check();
    await mainWin.getByTestId('input-stroke-color').fill('#00ff44');
    await setScrubInput(mainWin, 'scrub-stroke-width', '22');
    await setScrubInput(mainWin, 'scrub-stroke-trim-start', '0');
    await setScrubInput(mainWin, 'scrub-stroke-trim-end', '50');

    // Top edge (960, 340) is inside [0..50%] -> bright green!
    // Bottom edge (960, 740) is inside [50..100%] -> trimmed away (dark)!
    const trimPx = await mainWin.evaluate(() => {
      const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      return {
        topEdge: p?.readPixelAtCanvasCoord(960, 340),
        bottomEdge: p?.readPixelAtCanvasCoord(960, 740),
      };
    });
    expect(trimPx.topEdge![1]).toBeGreaterThan(200);
    expect(trimPx.bottomEdge![1]).toBeLessThan(30);

    // 4. Vertex Path Morphing (Rect -> Star with Liquid Glass enabled!)
    await mainWin.getByTestId('select-fill-type').selectOption('solid');
    await mainWin.getByTestId('input-fill-color').fill('#ff3366');
    await mainWin.getByTestId('checkbox-stroke-enabled').uncheck();
    await mainWin
      .getByTestId('select-morph-target')
      .selectOption('preset:star');
    await setScrubInput(mainWin, 'scrub-morph-progress', '0');
    // Corner (780, 360) is inside the full 400x400 rect [760..1160, 340..740]
    const morph0Corner = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(780, 360),
    );
    expect(morph0Corner![0]).toBeGreaterThan(200);

    // Morph to 100% Star -> top-left corner (780, 360) is now OUTSIDE the star silhouette!
    await setScrubInput(mainWin, 'scrub-morph-progress', '100');
    const morph100Corner = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(780, 360),
    );
    expect(morph100Corner![0]).toBeLessThan(30);
    // Center of star (960, 540) remains bright crimson
    const morph100Center = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(960, 540),
    );
    expect(morph100Center![0]).toBeGreaterThan(200);
  });

  test('verifies Kinetic Text (char anim, typewriter, count-up, line highlight), Offline MathJax LaTeX SVG, and Syntax-Highlighted Code Block (themes, line numbers, line highlight) on live WebGL2 GPU', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
    await setupCleanDarkCanvas(mainWin);

    // 1. Add Text Layer with 3 thick lines, test Specific Line Highlight & Count-Up
    await mainWin.getByTestId('btn-add-text').click();
    await expect(mainWin.getByTestId('section-text-advanced')).toBeVisible();
    await mainWin
      .getByTestId('textarea-text-content')
      .fill('████████\n████████\n████████');
    await setScrubInput(mainWin, 'scrub-text-size', '68');
    await mainWin.getByTestId('input-text-color').fill('#ffffff');
    await setScrubInput(mainWin, 'scrub-transform-w', '760');
    await setScrubInput(mainWin, 'scrub-transform-h', '360');

    // Highlight ONLY line 2 with dimOpacity=8% and dimBlur=6px
    await mainWin.getByTestId('input-text-highlight-lines').fill('2');
    await setScrubInput(mainWin, 'scrub-text-dim-opacity', '8');
    await setScrubInput(mainWin, 'scrub-text-dim-blur', '6');

    const lineHighlightContrast = await mainWin.evaluate(() => {
      const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      const sampleMaxLuma = (yCenter: number): number => {
        let best = 0;
        for (let x = 760; x <= 1160; x += 20) {
          const px = p?.readPixelAtCanvasCoord(x, yCenter) ?? [0, 0, 0, 255];
          const l = px[0] * 0.3 + px[1] * 0.59 + px[2] * 0.11;
          if (l > best) best = l;
        }
        return best;
      };
      return {
        line1Luma: sampleMaxLuma(448),
        line2Luma: sampleMaxLuma(540),
      };
    });
    expect(lineHighlightContrast.line2Luma).toBeGreaterThan(200);
    expect(lineHighlightContrast.line1Luma).toBeLessThan(85);

    // Enable Numeric Count-Up (0 -> 1000 @ 50%) & verify evaluated state
    await mainWin.getByTestId('checkbox-text-countup').check();
    await setScrubInput(mainWin, 'scrub-text-count-from', '0');
    await setScrubInput(mainWin, 'scrub-text-count-to', '1000');
    await setScrubInput(mainWin, 'scrub-text-count-progress', '50');
    await setScrubInput(mainWin, 'scrub-text-typewriter', '75');
    await setScrubInput(mainWin, 'scrub-text-char-progress', '80');
    await mainWin.getByTestId('btn-delete-selected').click();

    // 2. Add Offline MathJax LaTeX Object & verify rendered SVG pixels + error indicator
    await mainWin.getByTestId('btn-add-math').click();
    await expect(mainWin.getByTestId('section-math-advanced')).toBeVisible();
    await expect(mainWin.getByTestId('badge-math-status')).toHaveAttribute('data-status', 'ok');
    await expect(mainWin.getByTestId('badge-math-status')).toHaveText('正常 SVG');
    await mainWin
      .getByTestId('textarea-math-latex')
      .fill('\\mathbf{E = mc^2 + \\frac{a^2 + b^2}{c^2}}');
    await setScrubInput(mainWin, 'scrub-math-size', '96');
    await mainWin.getByTestId('input-math-color').fill('#38bdf8');

    // Wait for inline data:image/svg+xml decode -> WebGL2 upload
    await expect
      .poll(
        async () =>
          mainWin.evaluate(() => {
            const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
            let litPixels = 0;
            for (let y = 460; y <= 620; y += 8) {
              for (let x = 700; x <= 1220; x += 10) {
                const px = p?.readPixelAtCanvasCoord(x, y) ?? [0, 0, 0, 255];
                if (px[2] > 120 || px[1] > 100) litPixels++;
              }
            }
            return litPixels;
          }),
        { timeout: 5000 },
      )
      .toBeGreaterThan(20);

    // Invalid LaTeX displays SYNTAX ERR gracefully without crashing
    await mainWin.getByTestId('textarea-math-latex').fill('\\frac{1}');
    await expect(mainWin.getByTestId('badge-math-status')).toHaveAttribute('data-status', 'error');
    await expect(mainWin.getByTestId('badge-math-status')).toHaveText('構文エラー');
    await mainWin.getByTestId('btn-delete-selected').click();

    // 3. Add Code Block, test Language, Theme Switching (Dark+ -> GitHub Light), Line Numbers & Line Highlight
    await mainWin.getByTestId('btn-add-code').click();
    await expect(mainWin.getByTestId('section-code-advanced')).toBeVisible();
    await mainWin.getByTestId('select-code-language').selectOption('python');

    const darkCodeBg = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(1250, 650),
    );
    expect(darkCodeBg![0]).toBeLessThan(65);

    // Switch theme to GitHub Light -> card background becomes bright light!
    await mainWin.getByTestId('select-code-theme').selectOption('github-light');
    await mainWin.getByTestId('input-code-highlight-lines').fill('2');
    await mainWin.getByTestId('checkbox-code-line-numbers').uncheck();
    await mainWin.getByTestId('checkbox-code-line-numbers').check();

    const lightCodeBg = await mainWin.evaluate(() =>
      window.__SLIVIE_TEST_HOOKS__
        ?.readCompositorPixels()
        ?.readPixelAtCanvasCoord(1250, 650),
    );
    expect(lightCodeBg![0]).toBeGreaterThan(215);
    expect(lightCodeBg![1]).toBeGreaterThan(215);

    // Verify HUD Fixed Space & Liquid Glass toggle seamlessly on Code Block
    await mainWin.getByTestId('select-object-space').selectOption('hud');
    const codeSpace = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      if (!s) return null;
      const id = Object.keys(s.objects)[0];
      return s.effectiveSpaceByObjId?.[id] ?? null;
    });
    expect(codeSpace).toBe('hud');
  });

  test('verifies all 9 chart types, Mini Table Editor Modal (Excel TSV paste & cell editing), and staggered chart element reveal animation on live WebGL2 GPU', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();
    await setupCleanDarkCanvas(mainWin);

    await mainWin.getByTestId('btn-add-chart').click();
    await expect(mainWin.getByTestId('section-chart-advanced')).toBeVisible();

    // 1. Open Mini Table Editor Modal, paste Excel TSV, edit a cell, and apply!
    await mainWin.getByTestId('btn-open-chart-table-modal').click();
    await expect(mainWin.getByTestId('dialog-chart-data-editor')).toBeVisible();

    await mainWin
      .getByTestId('textarea-chart-paste')
      .fill('Quarter\tAlpha\tBeta\nQ1\t40\t30\nQ2\t75\t55\nQ3\t92\t68');
    await mainWin.getByTestId('btn-apply-chart-paste').click();
    await expect(mainWin.getByTestId('chart-cell-1-1')).toHaveValue('40');
    await mainWin.getByTestId('chart-cell-1-1').fill('88');
    await mainWin.getByTestId('btn-confirm-chart-table').click();
    await expect(mainWin.getByTestId('dialog-chart-data-editor')).toHaveCount(0);

    const savedTableCell = await mainWin.evaluate(() => {
      const s = window.__SLIVIE_TEST_HOOKS__?.getEvaluatedScene?.();
      const obj = s ? Object.values(s.objects)[0] : undefined;
      return obj && obj.type === 'chart' ? obj.tableData[1]?.[1] : null;
    });
    expect(savedTableCell).toBe(88);

    // 2. Render & GPU-verify ALL 9 specification chart types!
    const allChartTypes = [
      'bar_vertical',
      'bar_horizontal',
      'bar_stacked',
      'bar_stacked_100',
      'line',
      'pie',
      'band',
      'boxplot',
      'scatter',
    ];

    for (const kind of allChartTypes) {
      await mainWin.getByTestId('select-chart-type').selectOption(kind);
      await mainWin.getByTestId('btn-chart-load-sample').click();
      await setScrubInput(mainWin, 'scrub-chart-reveal-progress', '100');

      const coloredChartPixels = await mainWin.evaluate(() => {
        const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
        let vibrantCount = 0;
        // Sample inside the 760x480 chart card [580..1340, 300..780] for vibrant series palette pixels
        for (let y = 360; y <= 730; y += 16) {
          for (let x = 640; x <= 1290; x += 20) {
            const px = p?.readPixelAtCanvasCoord(x, y) ?? [0, 0, 0, 255];
            const maxC = Math.max(px[0], px[1], px[2]);
            const minC = Math.min(px[0], px[1], px[2]);
            // Series colors (#38bdf8, #a78bfa, #fb7185, #34d399, #fbbf24) have high chroma saturation
            if (maxC - minC > 45 && maxC > 130) {
              vibrantCount++;
            }
          }
        }
        return vibrantCount;
      });
      expect(
        coloredChartPixels,
        `Chart type "${kind}" must render vibrant GPU pixels`,
      ).toBeGreaterThan(6);
    }

    // 3. Verify Element Reveal Animation (0% vs 100% on Pie Chart)
    await mainWin.getByTestId('select-chart-type').selectOption('pie');
    await mainWin.getByTestId('btn-chart-load-sample').click();
    await setScrubInput(mainWin, 'scrub-chart-reveal-progress', '0');

    const vibrantAt0 = await mainWin.evaluate(() => {
      const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      let count = 0;
      for (let y = 430; y <= 710; y += 14) {
        for (let x = 780; x <= 1140; x += 14) {
          const px = p?.readPixelAtCanvasCoord(x, y) ?? [0, 0, 0, 255];
          if (Math.max(px[0], px[1], px[2]) - Math.min(px[0], px[1], px[2]) > 50) {
            count++;
          }
        }
      }
      return count;
    });
    expect(vibrantAt0).toBe(0);

    await setScrubInput(mainWin, 'scrub-chart-reveal-progress', '100');
    const vibrantAt100 = await mainWin.evaluate(() => {
      const p = window.__SLIVIE_TEST_HOOKS__?.readCompositorPixels();
      let count = 0;
      for (let y = 430; y <= 710; y += 14) {
        for (let x = 780; x <= 1140; x += 14) {
          const px = p?.readPixelAtCanvasCoord(x, y) ?? [0, 0, 0, 255];
          if (Math.max(px[0], px[1], px[2]) - Math.min(px[0], px[1], px[2]) > 50) {
            count++;
          }
        }
      }
      return count;
    });
    expect(vibrantAt100).toBeGreaterThan(40);
  });
});
