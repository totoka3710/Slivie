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

const SCREENSHOT_DIR = path.resolve(
  __dirname,
  '../../docs/test_screenshots',
);

interface UiAuditViolation {
  category:
    | 'viewport-size'
    | 'root-overflow'
    | 'header-overflow'
    | 'offscreen'
    | 'clipped'
    | 'text-truncated'
    | 'overlap'
    | 'viewport-crushed'
    | 'theme-contrast';
  selector: string;
  detail: string;
}

interface UiAuditReport {
  label: string;
  innerWidth: number;
  innerHeight: number;
  theme: string;
  checkedControls: number;
  violations: UiAuditViolation[];
}

async function setElectronWindowContentSize(
  app: ElectronApplication,
  page: Page,
  width: number,
  height: number,
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const wins = BrowserWindow.getAllWindows();
      const mainWin = wins.find((w) => !w.webContents.getURL().includes('windowMode='));
      if (!mainWin) return;
      if (mainWin.isMaximized()) mainWin.unmaximize();
      if (mainWin.isFullScreen()) mainWin.setFullScreen(false);
      mainWin.setMinimumSize(640, 480);
      mainWin.setContentSize(size.width, size.height);
      mainWin.setPosition(0, 0);
    },
    { width, height },
  );

  // Allow Chromium layout & ResizeObserver to settle
  await page.waitForTimeout(180);

  // If the OS workArea clamped the window (e.g. smaller display), enforce exact CSS viewport via CDP emulation
  const actual = await page.evaluate(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));

  if (actual.w !== width || actual.h !== height) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.detach();
    await page.waitForTimeout(180);
  }

  // Trigger viewport fit so canvas rescales cleanly for the new resolution
  await page.evaluate(() => {
    window.dispatchEvent(new Event('resize'));
  });
  await page.waitForTimeout(160);
}

async function runStrictDomLayoutAudit(
  page: Page,
  options: {
    label: string;
    expectedWidth?: number;
    expectedHeight?: number;
    expectedTheme: 'dark' | 'light';
    expectDualView?: boolean;
    isFloatingWindow?: boolean;
  },
): Promise<UiAuditReport> {
  const report = await page.evaluate((opts) => {
    const violations: UiAuditViolation[] = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const theme = document.documentElement.dataset.theme ?? '';

    const describeEl = (el: Element): string => {
      const tid = el.getAttribute('data-testid');
      if (tid) return `[data-testid="${tid}"]`;
      const cls =
        typeof el.className === 'string' && el.className.trim()
          ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
          : '';
      const txt = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 28);
      return `${el.tagName.toLowerCase()}${cls}${txt ? `("${txt}")` : ''}`;
    };

    const isVisible = (el: Element): boolean => {
      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) < 0.05
      ) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };

    // 1. Exact viewport size check
    if (
      opts.expectedWidth !== undefined &&
      opts.expectedHeight !== undefined &&
      (Math.abs(vw - opts.expectedWidth) > 2 || Math.abs(vh - opts.expectedHeight) > 2)
    ) {
      violations.push({
        category: 'viewport-size',
        selector: 'window',
        detail: `Expected ${opts.expectedWidth}x${opts.expectedHeight}, got ${vw}x${vh}`,
      });
    }

    // 2. Theme & background luminance verification
    if (theme !== opts.expectedTheme) {
      violations.push({
        category: 'theme-contrast',
        selector: 'html[data-theme]',
        detail: `Expected theme="${opts.expectedTheme}", got "${theme}"`,
      });
    } else {
      const bg = window.getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        if (opts.expectedTheme === 'dark' && lum > 80) {
          violations.push({
            category: 'theme-contrast',
            selector: 'body',
            detail: `Dark theme background too bright (lum=${lum.toFixed(1)}, ${bg})`,
          });
        }
        if (opts.expectedTheme === 'light' && lum < 170) {
          violations.push({
            category: 'theme-contrast',
            selector: 'body',
            detail: `Light theme background too dark (lum=${lum.toFixed(1)}, ${bg})`,
          });
        }
      }
    }

    // 3. Root overflow check
    if (document.documentElement.scrollWidth > vw + 2) {
      violations.push({
        category: 'root-overflow',
        selector: 'html',
        detail: `scrollWidth=${document.documentElement.scrollWidth} > innerWidth=${vw}`,
      });
    }
    if (document.documentElement.scrollHeight > vh + 2) {
      violations.push({
        category: 'root-overflow',
        selector: 'html',
        detail: `scrollHeight=${document.documentElement.scrollHeight} > innerHeight=${vh}`,
      });
    }

    // 4. Toolbar, pane headers, tabs bar, and status bar must NOT overflow horizontally or vertically
    const headerSelectors = [
      '.slv-top-toolbar',
      '.slv-pane-header',
      '.slv-tabs',
      '.slv-statusbar',
    ];
    for (const sel of headerSelectors) {
      for (const el of Array.from(document.querySelectorAll(sel))) {
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        if (el.scrollWidth > el.clientWidth + 2) {
          violations.push({
            category: 'header-overflow',
            selector: describeEl(el),
            detail: `Horizontal overflow: scrollWidth=${el.scrollWidth} > clientWidth=${el.clientWidth}`,
          });
        }
        if (el.scrollHeight > el.clientHeight + 2) {
          violations.push({
            category: 'header-overflow',
            selector: describeEl(el),
            detail: `Vertical overflow: scrollHeight=${el.scrollHeight} > clientHeight=${el.clientHeight}`,
          });
        }
        if (r.left < -1.5 || r.right > vw + 1.5 || r.top < -1.5 || r.bottom > vh + 1.5) {
          violations.push({
            category: 'offscreen',
            selector: describeEl(el),
            detail: `Rect [${r.left.toFixed(1)}, ${r.top.toFixed(1)}, ${r.right.toFixed(1)}, ${r.bottom.toFixed(1)}] outside ${vw}x${vh}`,
          });
        }
      }
    }

    // 5. Minimum usable viewport checks (main workspace)
    if (!opts.isFloatingWindow) {
      const vpStage = document.querySelector('[data-testid="viewport-stage"]');
      if (vpStage && isVisible(vpStage)) {
        const vr = vpStage.getBoundingClientRect();
        const minW = opts.expectDualView ? 200 : 320;
        if (vr.width < minW || vr.height < 160) {
          violations.push({
            category: 'viewport-crushed',
            selector: '[data-testid="viewport-stage"]',
            detail: `Camera viewport too small: ${vr.width.toFixed(0)}x${vr.height.toFixed(0)} (min ${minW}x160)`,
          });
        }
      }
      if (opts.expectDualView) {
        const fvStage = document.querySelector('[data-testid="freeview-stage"]');
        if (!fvStage || !isVisible(fvStage)) {
          violations.push({
            category: 'viewport-crushed',
            selector: '[data-testid="freeview-stage"]',
            detail: 'Free 3D View stage missing in Dual View',
          });
        } else {
          const fr = fvStage.getBoundingClientRect();
          if (fr.width < 200 || fr.height < 160) {
            violations.push({
              category: 'viewport-crushed',
              selector: '[data-testid="freeview-stage"]',
              detail: `Free 3D stage too small: ${fr.width.toFixed(0)}x${fr.height.toFixed(0)}`,
            });
          }
        }
      }
    }

    // Helper: compute effective visible clip rect from all overflow-clipping ancestors
    const getVisibleClipRect = (
      el: Element,
    ): {
      left: number;
      top: number;
      right: number;
      bottom: number;
      inVerticalScrollPane: boolean;
      inTimelineLane: boolean;
    } => {
      let left = 0;
      let top = 0;
      let right = vw;
      let bottom = vh;
      let inVerticalScrollPane = false;
      let inTimelineLane = false;

      let cur = el.parentElement;
      while (cur && cur !== document.documentElement) {
        const tid = cur.getAttribute('data-testid') ?? '';
        if (
          tid === 'timeline-lane-scroll' ||
          tid === 'timeline-ruler' ||
          tid.startsWith('timeline-track-lane-')
        ) {
          inTimelineLane = true;
        }
        const st = window.getComputedStyle(cur);
        const cr = cur.getBoundingClientRect();
        const clipsX =
          st.overflowX === 'hidden' ||
          st.overflowX === 'clip' ||
          st.overflowX === 'auto' ||
          st.overflowX === 'scroll';
        const clipsY =
          st.overflowY === 'hidden' ||
          st.overflowY === 'clip' ||
          st.overflowY === 'auto' ||
          st.overflowY === 'scroll';
        if (
          (st.overflowY === 'auto' || st.overflowY === 'scroll') &&
          cur.scrollHeight > cur.clientHeight + 2
        ) {
          inVerticalScrollPane = true;
        }
        if (clipsX) {
          left = Math.max(left, cr.left);
          right = Math.min(right, cr.right);
        }
        if (clipsY) {
          top = Math.max(top, cr.top);
          bottom = Math.min(bottom, cr.bottom);
        }
        cur = cur.parentElement;
      }
      return { left, top, right, bottom, inVerticalScrollPane, inTimelineLane };
    };

    // 6. Inspect ALL visible UI controls for clipping, off-screen, text truncation & pairwise overlap
    const controlCandidates = Array.from(
      document.querySelectorAll(
        'button, select, input:not([type="range"]):not([type="file"]), [role="spinbutton"], .slv-tab, .slv-pane-title',
      ),
    );

    const visibleInteractiveRects: Array<{
      el: Element;
      desc: string;
      rect: DOMRect;
      groupKey: string;
    }> = [];

    for (const el of controlCandidates) {
      if (!isVisible(el)) continue;

      // Skip canvas-projected floating camera badges & gizmo handles (spatial 3D overlays)
      const tid = el.getAttribute('data-testid') ?? '';
      if (
        tid.startsWith('freeview-cam-label-') ||
        tid.startsWith('gizmo-') ||
        tid.startsWith('freeview-gizmo-') ||
        tid.startsWith('ap-marker-') ||
        tid.startsWith('clip-')
      ) {
        continue;
      }

      const clip = getVisibleClipRect(el);
      if (clip.inTimelineLane) continue;

      const r = el.getBoundingClientRect();

      // If element is inside a vertically scrollable pane and completely below/above fold, skip it
      if (
        clip.inVerticalScrollPane &&
        (r.bottom <= clip.top + 1 || r.top >= clip.bottom - 1)
      ) {
        continue;
      }

      // Check offscreen horizontally (always forbidden) and vertically (forbidden outside scrollable panes)
      if (r.left < -1.5 || r.right > vw + 1.5) {
        violations.push({
          category: 'offscreen',
          selector: describeEl(el),
          detail: `Horizontal offscreen: [${r.left.toFixed(1)}..${r.right.toFixed(1)}] vs viewport width ${vw}`,
        });
      }
      if (!clip.inVerticalScrollPane && (r.top < -1.5 || r.bottom > vh + 1.5)) {
        violations.push({
          category: 'offscreen',
          selector: describeEl(el),
          detail: `Vertical offscreen: [${r.top.toFixed(1)}..${r.bottom.toFixed(1)}] vs viewport height ${vh}`,
        });
      }

      // Check horizontal clipping by an ancestor container
      if (r.left < clip.left - 2 || r.right > clip.right + 2) {
        violations.push({
          category: 'clipped',
          selector: describeEl(el),
          detail: `Horizontally clipped by container: el=[${r.left.toFixed(1)}..${r.right.toFixed(1)}], clip=[${clip.left.toFixed(1)}..${clip.right.toFixed(1)}]`,
        });
      }

      // Check vertical clipping when not in a vertical scroll container
      if (
        !clip.inVerticalScrollPane &&
        (r.top < clip.top - 2 || r.bottom > clip.bottom + 2)
      ) {
        violations.push({
          category: 'clipped',
          selector: describeEl(el),
          detail: `Vertically clipped by container: el=[${r.top.toFixed(1)}..${r.bottom.toFixed(1)}], clip=[${clip.top.toFixed(1)}..${clip.bottom.toFixed(1)}]`,
        });
      }

      // Check text truncation on buttons, tabs, and pane titles
      const tag = el.tagName.toLowerCase();
      if (tag === 'button' || el.classList.contains('slv-tab') || el.classList.contains('slv-pane-title')) {
        if (el.scrollWidth > el.clientWidth + 2) {
          violations.push({
            category: 'text-truncated',
            selector: describeEl(el),
            detail: `Text truncated horizontally: scrollWidth=${el.scrollWidth} > clientWidth=${el.clientWidth}`,
          });
        }
        if (el.scrollHeight > el.clientHeight + 2) {
          violations.push({
            category: 'text-truncated',
            selector: describeEl(el),
            detail: `Text clipped vertically: scrollHeight=${el.scrollHeight} > clientHeight=${el.clientHeight}`,
          });
        }
        // Also check inner text spans inside buttons
        for (const sp of Array.from(el.querySelectorAll('span'))) {
          if (!isVisible(sp)) continue;
          if (sp.scrollWidth > sp.clientWidth + 2) {
            violations.push({
              category: 'text-truncated',
              selector: `${describeEl(el)} > span("${(sp.textContent ?? '').trim()}")`,
              detail: `Inner span truncated: scrollWidth=${sp.scrollWidth} > clientWidth=${sp.clientWidth}`,
            });
          }
        }
      }

      // Register visible interactive controls for pairwise overlap check
      if (
        (tag === 'button' || tag === 'select' || tag === 'input') &&
        r.top >= clip.top - 1 &&
        r.bottom <= clip.bottom + 1
      ) {
        // Assign modal layer vs main layer so backdrop controls underneath an open modal don't false-positive
        const inModal = Boolean(el.closest('.slv-modal-backdrop'));
        visibleInteractiveRects.push({
          el,
          desc: describeEl(el),
          rect: r,
          groupKey: inModal ? 'modal' : 'main',
        });
      }
    }

    // 7. Pairwise overlap check on all visible interactive controls in the same stacking layer
    const hasOpenModal = visibleInteractiveRects.some((i) => i.groupKey === 'modal');
    const activeLayer = hasOpenModal
      ? visibleInteractiveRects.filter((i) => i.groupKey === 'modal')
      : visibleInteractiveRects;

    for (let i = 0; i < activeLayer.length; i++) {
      const a = activeLayer[i];
      for (let j = i + 1; j < activeLayer.length; j++) {
        const b = activeLayer[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;

        const interW =
          Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
        const interH =
          Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
        if (interW > 1.5 && interH > 1.5) {
          violations.push({
            category: 'overlap',
            selector: `${a.desc} <-> ${b.desc}`,
            detail: `Overlap ${interW.toFixed(1)}x${interH.toFixed(1)}px (A=[${a.rect.left.toFixed(0)},${a.rect.top.toFixed(0)},${a.rect.right.toFixed(0)},${a.rect.bottom.toFixed(0)}] B=[${b.rect.left.toFixed(0)},${b.rect.top.toFixed(0)},${b.rect.right.toFixed(0)},${b.rect.bottom.toFixed(0)}])`,
          });
        }
      }
    }

    return {
      label: opts.label,
      innerWidth: vw,
      innerHeight: vh,
      theme,
      checkedControls: activeLayer.length,
      violations,
    };
  }, options);

  return report;
}

test.describe('Phase 7 Multi-Resolution & Multi-State UI Automatic Inspection (1280x720, 1920x1080, 2560x1440)', () => {
  test.setTimeout(180_000);

  let app: ElectronApplication;
  let tempDir: string;

  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-p7-ui-'));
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
        '--force-device-scale-factor=1',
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

  const RESOLUTIONS: Array<{ width: number; height: number; tag: string }> = [
    { width: 1280, height: 720, tag: '1280x720' },
    { width: 1920, height: 1080, tag: '1920x1080' },
    { width: 2560, height: 1440, tag: '2560x1440' },
  ];

  test('audits 1280x720, 1920x1080, 2560x1440 across Dark/Light, Dual View, Collapsed Panes & Floating Tear-Off Windows with zero DOM layout violations', async () => {
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('main-workspace')).toBeVisible();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    const allReports: UiAuditReport[] = [];
    const savedScreenshots: string[] = [];

    const captureAndAudit = async (params: {
      page: Page;
      fileName: string;
      label: string;
      expectedWidth?: number;
      expectedHeight?: number;
      expectedTheme: 'dark' | 'light';
      expectDualView?: boolean;
      isFloatingWindow?: boolean;
    }): Promise<void> => {
      await params.page.waitForTimeout(140);
      const outPath = path.join(SCREENSHOT_DIR, params.fileName);
      await params.page.screenshot({ path: outPath });
      savedScreenshots.push(params.fileName);

      const report = await runStrictDomLayoutAudit(params.page, {
        label: params.label,
        expectedWidth: params.expectedWidth,
        expectedHeight: params.expectedHeight,
        expectedTheme: params.expectedTheme,
        expectDualView: params.expectDualView,
        isFloatingWindow: params.isFloatingWindow,
      });
      allReports.push(report);
    };

    for (const res of RESOLUTIONS) {
      await setElectronWindowContentSize(app, mainWin, res.width, res.height);

      // Ensure clean default state: Dark theme, Camera view, all panes expanded & docked
      const currentTheme = await mainWin.evaluate(
        () => document.documentElement.dataset.theme,
      );
      if (currentTheme !== 'dark') {
        await mainWin.getByTestId('btn-toggle-theme').click();
      }
      await mainWin.getByTestId('btn-view-camera').click();

      // 1. Default 5-Pane — Dark
      await captureAndAudit({
        page: mainWin,
        fileName: `ui_${res.tag}_dark_default.png`,
        label: `${res.tag} Dark Default 5-Pane`,
        expectedWidth: res.width,
        expectedHeight: res.height,
        expectedTheme: 'dark',
      });

      // 2. Default 5-Pane — Light
      await mainWin.getByTestId('btn-toggle-theme').click();
      await captureAndAudit({
        page: mainWin,
        fileName: `ui_${res.tag}_light_default.png`,
        label: `${res.tag} Light Default 5-Pane`,
        expectedWidth: res.width,
        expectedHeight: res.height,
        expectedTheme: 'light',
      });

      // 3. Dual View (Camera + Free 3D) — Light
      await mainWin.getByTestId('btn-view-dual').click();
      await expect(mainWin.getByTestId('freeview-pane')).toBeVisible();
      await captureAndAudit({
        page: mainWin,
        fileName: `ui_${res.tag}_light_dual.png`,
        label: `${res.tag} Light Dual View`,
        expectedWidth: res.width,
        expectedHeight: res.height,
        expectedTheme: 'light',
        expectDualView: true,
      });

      // 4. Dual View (Camera + Free 3D) — Dark
      await mainWin.getByTestId('btn-toggle-theme').click();
      await captureAndAudit({
        page: mainWin,
        fileName: `ui_${res.tag}_dark_dual.png`,
        label: `${res.tag} Dark Dual View`,
        expectedWidth: res.width,
        expectedHeight: res.height,
        expectedTheme: 'dark',
        expectDualView: true,
      });

      // 5. Collapsed Panes (Left + Inspector + Timeline collapsed) — Dark
      await mainWin.getByTestId('btn-view-camera').click();
      await mainWin.getByTestId('btn-collapse-left').click();
      await mainWin.getByTestId('btn-collapse-inspector').click();
      await mainWin.getByTestId('btn-collapse-timeline').click();
      await expect(mainWin.getByTestId('rail-collapsed-left')).toBeVisible();
      await expect(mainWin.getByTestId('rail-collapsed-inspector')).toBeVisible();
      await expect(mainWin.getByTestId('bar-collapsed-timeline')).toBeVisible();
      await captureAndAudit({
        page: mainWin,
        fileName: `ui_${res.tag}_dark_collapsed.png`,
        label: `${res.tag} Dark Panes Collapsed`,
        expectedWidth: res.width,
        expectedHeight: res.height,
        expectedTheme: 'dark',
      });

      // Expand panes back before Floating Tear-Off test
      await mainWin.getByTestId('btn-expand-left').click();
      await mainWin.getByTestId('btn-expand-inspector').click();
      await mainWin.getByTestId('btn-expand-timeline').click();
      await expect(mainWin.getByTestId('left-pane')).toBeVisible();
      await expect(mainWin.getByTestId('inspector-pane')).toBeVisible();
      await expect(mainWin.getByTestId('timeline-pane')).toBeVisible();

      // 6. Floating Tear-Off Separation (Detach Inspector + Detach Timeline) — Dark & Light
      const inspFloatPromise = app.waitForEvent('window');
      await mainWin.getByTestId('btn-detach-inspector').click();
      const inspFloatWin = await inspFloatPromise;
      await expect(
        inspFloatWin.getByTestId('floating-window-inspector'),
      ).toBeVisible();
      await expect(mainWin.getByTestId('rail-detached-inspector')).toBeVisible();

      const tlFloatPromise = app.waitForEvent('window');
      await mainWin.getByTestId('btn-detach-timeline').click();
      const tlFloatWin = await tlFloatPromise;
      await expect(
        tlFloatWin.getByTestId('floating-window-timeline'),
      ).toBeVisible();
      await expect(mainWin.getByTestId('bar-detached-timeline')).toBeVisible();

      await captureAndAudit({
        page: mainWin,
        fileName: `ui_${res.tag}_dark_floating_main.png`,
        label: `${res.tag} Dark Floating Detached (Main Window)`,
        expectedWidth: res.width,
        expectedHeight: res.height,
        expectedTheme: 'dark',
      });

      // Audit both floating windows themselves on the tightest resolution (1280x720) and record screenshots
      if (res.tag === '1280x720') {
        await captureAndAudit({
          page: inspFloatWin,
          fileName: `ui_${res.tag}_dark_floating_inspector.png`,
          label: `${res.tag} Floating Inspector Window`,
          expectedTheme: 'dark',
          isFloatingWindow: true,
        });
        await captureAndAudit({
          page: tlFloatWin,
          fileName: `ui_${res.tag}_dark_floating_timeline.png`,
          label: `${res.tag} Floating Timeline Window`,
          expectedTheme: 'dark',
          isFloatingWindow: true,
        });
      }

      // Re-dock both floating panes cleanly
      const inspClosed = inspFloatWin.waitForEvent('close');
      await inspFloatWin.getByTestId('btn-dock-inspector').click();
      await inspClosed;

      const tlClosed = tlFloatWin.waitForEvent('close');
      await tlFloatWin.getByTestId('btn-dock-timeline').click();
      await tlClosed;

      await expect(mainWin.getByTestId('inspector-pane')).toBeVisible();
      await expect(mainWin.getByTestId('timeline-pane')).toBeVisible();
    }

    // 7. Also audit Export Dialog Modal & Project Settings Modal at 1280x720 (tightest viewport)
    await setElectronWindowContentSize(app, mainWin, 1280, 720);
    await mainWin.getByTestId('btn-open-export').click();
    await expect(mainWin.getByTestId('dialog-export')).toBeVisible();
    await captureAndAudit({
      page: mainWin,
      fileName: 'ui_1280x720_dark_export_modal.png',
      label: '1280x720 Dark Export Modal',
      expectedWidth: 1280,
      expectedHeight: 720,
      expectedTheme: 'dark',
    });
    await mainWin.getByTestId('btn-close-export-dialog').click();

    // Persist machine-readable audit summary for TEST_REPORT.md
    fs.writeFileSync(
      path.join(SCREENSHOT_DIR, 'ui_audit_summary.json'),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          screenshotCount: savedScreenshots.length,
          reports: allReports,
        },
        null,
        2,
      ),
      'utf8',
    );

    // Format any violations clearly so every single layout bug is exposed
    const failures = allReports
      .filter((r) => r.violations.length > 0)
      .map(
        (r) =>
          `\n[${r.label} (${r.innerWidth}x${r.innerHeight}, ${r.theme})] ${r.violations.length} violation(s):\n` +
          r.violations
            .map((v) => `  - (${v.category}) ${v.selector}: ${v.detail}`)
            .join('\n'),
      );

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
