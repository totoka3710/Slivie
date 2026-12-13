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

function createCleanEnv(): Record<string, string> {
  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') {
      cleanEnv[k] = v;
    }
  }
  return cleanEnv;
}

async function launchSlivie(userDataDir: string): Promise<ElectronApplication> {
  return electron.launch({
    args: [
      path.resolve(__dirname, '../../out/main/index.js'),
      `--user-data-dir=${userDataDir}`,
    ],
    env: createCleanEnv(),
  });
}

async function waitForWindowByUrlSubstring(
  app: ElectronApplication,
  substring: string,
  timeoutMs = 10000,
): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(
      () => {
        found = app.windows().find((w) => w.url().includes(substring));
        return Boolean(found);
      },
      { timeout: timeoutMs },
    )
    .toBe(true);
  return found!;
}

test.describe('i18n Localization & Multi-Window BroadcastChannel Sync', () => {
  let tempDir: string;
  let userDataDir: string;
  let app: ElectronApplication | null = null;

  test.beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-e2e-i18n-'));
    userDataDir = path.join(tempDir, 'electron-user-data');
  });

  test.afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('launches in Japanese by default, toggles ja <=> en via Toolbar & Project Settings, syncs Main/Floating/Audience/Presenter windows via BroadcastChannel, and persists across restart', async () => {
    app = await launchSlivie(userDataDir);
    const mainWin = await app.firstWindow();
    await expect(mainWin.getByTestId('main-workspace')).toBeVisible();
    await expect(mainWin.getByTestId('webgl-canvas')).toBeVisible();

    // ----------------------------------------------------------------------
    // 1. Verify Japanese (ja) Default UI on Initial Launch
    // ----------------------------------------------------------------------
    await expect(mainWin.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(mainWin.locator('html')).toHaveAttribute('data-locale', 'ja');
    await expect(mainWin.getByTestId('btn-toggle-locale')).toHaveText('日本語');
    await expect(mainWin.getByTestId('btn-new-project')).toContainText('新規');
    await expect(mainWin.getByTestId('btn-open-export')).toContainText('書き出し');
    await expect(mainWin.getByTestId('btn-start-presentation')).toContainText('発表');
    await expect(mainWin.getByTestId('left-pane')).toContainText('アセット＆アウトライナー');
    await expect(mainWin.getByTestId('tab-outliner')).toContainText('階層(3)');
    await expect(mainWin.getByTestId('inspector-pane')).toContainText('インスペクタ');
    await expect(mainWin.getByTestId('timeline-pane')).toContainText('タイムライン');
    await expect(mainWin.getByTestId('btn-timeline-play')).toContainText('再生');
    await expect(mainWin.getByTestId('status-bar')).toContainText('準備完了');
    await expect(mainWin.getByTestId('status-bar')).toContainText('未保存');

    // ----------------------------------------------------------------------
    // 2. One-Click Switch to English via TopToolbar + Export Modal Check
    // ----------------------------------------------------------------------
    await mainWin.getByTestId('btn-toggle-locale').click();
    await expect(mainWin.locator('html')).toHaveAttribute('lang', 'en');
    await expect(mainWin.locator('html')).toHaveAttribute('data-locale', 'en');
    await expect(mainWin.getByTestId('btn-toggle-locale')).toHaveText('EN');
    await expect(mainWin.getByTestId('btn-new-project')).toContainText('New');
    await expect(mainWin.getByTestId('btn-open-export')).toContainText('Export');
    await expect(mainWin.getByTestId('btn-start-presentation')).toContainText('Present');
    await expect(mainWin.getByTestId('left-pane')).toContainText('Assets & Outliner');
    await expect(mainWin.getByTestId('inspector-pane')).toContainText('Inspector');
    await expect(mainWin.getByTestId('timeline-pane')).toContainText('Timeline');
    await expect(mainWin.getByTestId('btn-timeline-play')).toContainText('Play');
    await expect(mainWin.getByTestId('status-bar')).toContainText(
      'Switched display language to English',
    );

    const savedAfterToggle = await mainWin.evaluate(() =>
      window.localStorage.getItem('slivie-locale'),
    );
    expect(savedAfterToggle).toBe('en');

    // Open Export dialog and confirm English localization
    await mainWin.getByTestId('btn-open-export').click();
    await expect(mainWin.getByTestId('dialog-export')).toContainText('Export Project');
    await expect(mainWin.getByTestId('export-format-pptx-mode-a')).toContainText(
      'PPTX Mode A',
    );
    await mainWin.getByTestId('btn-dismiss-export').click();
    await expect(mainWin.getByTestId('dialog-export')).toBeHidden();

    // ----------------------------------------------------------------------
    // 3. Multi-Window Real-Time BroadcastChannel Sync
    //    (Main + Floating Inspector + Audience + Presenter simultaneously!)
    // ----------------------------------------------------------------------
    // 3a. Detach Inspector into a Floating Tear-Off Window
    await mainWin.getByTestId('btn-detach-inspector').click();
    const floatingInspectorWin = await waitForWindowByUrlSubstring(
      app,
      'windowMode=floating&pane=inspector',
    );
    await expect(floatingInspectorWin.getByTestId('inspector-pane')).toBeVisible();
    await expect(floatingInspectorWin.locator('html')).toHaveAttribute('lang', 'en');
    await expect(floatingInspectorWin.getByTestId('inspector-pane')).toContainText(
      'Inspector',
    );
    await expect(floatingInspectorWin.getByTestId('btn-dock-inspector')).toContainText(
      'Dock',
    );

    // 3b. Launch Dual-Window Presentation (Audience + Presenter)
    await mainWin.getByTestId('btn-presentation-menu').click();
    await mainWin.getByTestId('btn-present-dual-preview').click();
    const audienceWin = await waitForWindowByUrlSubstring(
      app,
      'windowMode=audience',
    );
    const presenterWin = await waitForWindowByUrlSubstring(
      app,
      'windowMode=presenter',
    );
    await expect(audienceWin.getByTestId('audience-webgl-canvas')).toBeVisible();
    await expect(presenterWin.getByTestId('presenter-next-canvas')).toBeVisible();

    // Confirm Audience & Presenter both booted in synced English
    await expect(audienceWin.locator('html')).toHaveAttribute('lang', 'en');
    await expect(audienceWin.getByTestId('btn-audience-toggle-presenter')).toContainText(
      'Presenter',
    );
    await expect(presenterWin.locator('html')).toHaveAttribute('lang', 'en');
    await expect(presenterWin.getByTestId('btn-presenter-end')).toContainText('End Show');
    await expect(presenterWin.getByTestId('btn-presenter-blackout')).toContainText(
      'Blackout (B)',
    );
    expect(await audienceWin.title()).toContain('Presentation Output');
    expect(await presenterWin.title()).toContain('Presenter Tool');

    // 3c. Switch back to Japanese via Project Settings Modal on Main Window
    await mainWin.getByTestId('btn-project-settings').click();
    await expect(mainWin.getByTestId('dialog-project-settings')).toContainText(
      'Project Settings',
    );
    await mainWin.getByTestId('btn-settings-locale-ja').click();

    // Verify ALL 4 windows update to Japanese in real time!
    await expect(mainWin.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(mainWin.getByTestId('dialog-project-settings')).toContainText(
      'プロジェクト設定',
    );
    await expect(floatingInspectorWin.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(floatingInspectorWin.getByTestId('inspector-pane')).toContainText(
      'インスペクタ',
    );
    await expect(floatingInspectorWin.getByTestId('btn-dock-inspector')).toContainText(
      'ドック',
    );
    await expect
      .poll(async () => floatingInspectorWin.title())
      .toContain('インスペクタ');

    await expect(audienceWin.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(audienceWin.getByTestId('btn-audience-toggle-presenter')).toContainText(
      '発表者ツール',
    );
    await expect
      .poll(async () => audienceWin.title())
      .toContain('投影出力');

    await expect(presenterWin.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(presenterWin.getByTestId('btn-presenter-end')).toContainText('発表終了');
    await expect(presenterWin.getByTestId('btn-presenter-blackout')).toContainText(
      '暗転 (B)',
    );
    await expect
      .poll(async () => presenterWin.title())
      .toContain('発表者ツール');

    // 3d. Switch back to English via Project Settings Modal and verify all 4 windows sync again
    await mainWin.getByTestId('btn-settings-locale-en').click();
    await expect(mainWin.locator('html')).toHaveAttribute('lang', 'en');
    await expect(floatingInspectorWin.locator('html')).toHaveAttribute('lang', 'en');
    await expect(audienceWin.locator('html')).toHaveAttribute('lang', 'en');
    await expect(presenterWin.locator('html')).toHaveAttribute('lang', 'en');
    await expect(presenterWin.getByTestId('btn-presenter-end')).toContainText('End Show');

    // Close modal, end presentation, redock floating inspector cleanly
    await mainWin.getByTestId('btn-apply-project-settings').click();
    await presenterWin.getByTestId('btn-presenter-end').click();
    await expect
      .poll(() => app!.windows().some((w) => w.url().includes('windowMode=audience')))
      .toBe(false);
    await mainWin.getByTestId('btn-redock-inspector').click();
    await expect(mainWin.getByTestId('inspector-pane')).toBeVisible();

    // ----------------------------------------------------------------------
    // 4. Verify localStorage Locale Persistence Across Full App Relaunch
    // ----------------------------------------------------------------------
    await app.close();
    app = null;

    app = await launchSlivie(userDataDir);
    const relaunchedMain = await app.firstWindow();
    await expect(relaunchedMain.getByTestId('main-workspace')).toBeVisible();
    await expect(relaunchedMain.locator('html')).toHaveAttribute('lang', 'en');
    await expect(relaunchedMain.getByTestId('btn-toggle-locale')).toHaveText('EN');
    await expect(relaunchedMain.getByTestId('btn-open-export')).toContainText('Export');

    // Toggle back to Japanese and verify clean return
    await relaunchedMain.getByTestId('btn-toggle-locale').click();
    await expect(relaunchedMain.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(relaunchedMain.getByTestId('btn-toggle-locale')).toHaveText('日本語');
    const restoredStorage = await relaunchedMain.evaluate(() =>
      window.localStorage.getItem('slivie-locale'),
    );
    expect(restoredStorage).toBe('ja');
  });
});
