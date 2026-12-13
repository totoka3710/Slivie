import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import {
  DetachablePaneId,
  DisplayInfo,
  IPC_CHANNELS,
  PresentationLayoutMode,
  PresentationWindowStatus,
  StartPresentationOptions,
} from '@shared/ipc/channels';
import { resolvePresentationWindowPlan } from '@shared/presentation/displayLayout';

const PANE_TITLES: Record<DetachablePaneId, string> = {
  left: 'Slivie — Assets & Outliner',
  inspector: 'Slivie — Inspector',
  timeline: 'Slivie — Timeline',
  'viewport-free': 'Slivie — Free 3D View (Dual Viewport)',
};

const PANE_SIZES: Record<DetachablePaneId, { width: number; height: number }> = {
  left: { width: 340, height: 680 },
  inspector: { width: 380, height: 740 },
  timeline: { width: 1080, height: 360 },
  'viewport-free': { width: 920, height: 600 },
};

export class WindowManager {
  private mainWindow: BrowserWindow | null = null;
  private floatingWindows = new Map<DetachablePaneId, BrowserWindow>();
  private audienceWindow: BrowserWindow | null = null;
  private presenterWindow: BrowserWindow | null = null;
  private preloadPath: string;

  private presentationActive = false;
  private presentationLayoutMode: PresentationLayoutMode = 'auto';
  private audienceDisplayId: number | null = null;
  private presenterDisplayId: number | null = null;
  private audienceFullscreenDesired = true;
  private stoppingPresentation = false;

  constructor(preloadPath: string) {
    this.preloadPath = preloadPath;
  }

  getMainWindow(): BrowserWindow | null {
    return this.mainWindow;
  }

  getDisplays(): DisplayInfo[] {
    const all = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    return all.map((d, idx) => {
      const isPrimary = d.id === primary.id;
      const baseName =
        d.label && d.label.trim().length > 0
          ? d.label.trim()
          : `Display ${idx + 1}`;
      return {
        id: d.id,
        label: `${baseName}${isPrimary ? ' (Primary)' : ''} · ${d.bounds.width}×${d.bounds.height}`,
        bounds: { ...d.bounds },
        workArea: { ...d.workArea },
        scaleFactor: d.scaleFactor,
        isPrimary,
      };
    });
  }

  attachDisplayListeners(): () => void {
    const onDisplayChange = (): void => {
      this.broadcastPresentationStatus();
    };
    screen.on('display-added', onDisplayChange);
    screen.on('display-removed', onDisplayChange);
    screen.on('display-metrics-changed', onDisplayChange);
    return () => {
      screen.removeListener('display-added', onDisplayChange);
      screen.removeListener('display-removed', onDisplayChange);
      screen.removeListener('display-metrics-changed', onDisplayChange);
    };
  }

  createMainWindow(): BrowserWindow {
    const win = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 1024,
      minHeight: 640,
      title: 'Slivie',
      backgroundColor: '#0b0f19',
      autoHideMenuBar: true,
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });

    this.mainWindow = win;
    this.loadRendererEntry(win, '');

    win.on('closed', () => {
      this.mainWindow = null;
      this.stopPresentation();
      // Close all child floating panes if main workspace closes
      for (const [, child] of this.floatingWindows) {
        if (!child.isDestroyed()) {
          child.close();
        }
      }
      this.floatingWindows.clear();
    });

    return win;
  }

  detachPane(paneId: DetachablePaneId): boolean {
    const existing = this.floatingWindows.get(paneId);
    if (existing && !existing.isDestroyed()) {
      existing.focus();
      this.broadcastDetachedList();
      return true;
    }

    const size = PANE_SIZES[paneId];
    const floating = new BrowserWindow({
      width: size.width,
      height: size.height,
      minWidth: 260,
      minHeight: 220,
      title: PANE_TITLES[paneId],
      backgroundColor: '#0f1420',
      autoHideMenuBar: true,
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });

    this.floatingWindows.set(paneId, floating);
    this.loadRendererEntry(floating, `?windowMode=floating&pane=${paneId}`);

    floating.on('closed', () => {
      this.floatingWindows.delete(paneId);
      this.broadcastDetachedList();
    });

    this.broadcastDetachedList();
    return true;
  }

  dockPane(paneId: DetachablePaneId): boolean {
    const existing = this.floatingWindows.get(paneId);
    if (existing && !existing.isDestroyed()) {
      this.floatingWindows.delete(paneId);
      existing.close();
    } else {
      this.floatingWindows.delete(paneId);
    }
    this.broadcastDetachedList();
    return true;
  }

  getDetachedPanes(): DetachablePaneId[] {
    const active: DetachablePaneId[] = [];
    for (const [id, win] of this.floatingWindows.entries()) {
      if (!win.isDestroyed()) {
        active.push(id);
      }
    }
    return active;
  }

  // ============================================================================
  // Presentation Mode Multi-Window & Dual-Monitor Control (SPEC.md §7.1)
  // ============================================================================

  getPresentationStatus(): PresentationWindowStatus {
    const audienceOpen = Boolean(
      this.audienceWindow && !this.audienceWindow.isDestroyed(),
    );
    const presenterOpen = Boolean(
      this.presenterWindow && !this.presenterWindow.isDestroyed(),
    );
    const audienceFullscreen =
      audienceOpen && this.audienceWindow
        ? this.audienceWindow.isFullScreen()
        : this.audienceFullscreenDesired;

    return {
      active: this.presentationActive && audienceOpen,
      audienceOpen,
      presenterOpen,
      audienceFullscreen,
      audienceDisplayId: this.audienceDisplayId,
      presenterDisplayId: this.presenterDisplayId,
      layoutMode: this.presentationLayoutMode,
      displays: this.getDisplays(),
    };
  }

  startPresentation(
    options: StartPresentationOptions = {},
  ): PresentationWindowStatus {
    const displays = this.getDisplays();
    const mergedOptions: StartPresentationOptions = {
      ...options,
      audienceDisplayId:
        options.audienceDisplayId ?? this.audienceDisplayId ?? undefined,
      presenterDisplayId:
        options.presenterDisplayId ?? this.presenterDisplayId ?? undefined,
    };

    const plan = resolvePresentationWindowPlan(displays, mergedOptions);
    this.presentationActive = true;
    this.presentationLayoutMode = plan.layoutMode;
    this.audienceDisplayId = plan.audienceDisplayId;
    this.presenterDisplayId = plan.presenterDisplayId;
    this.audienceFullscreenDesired = plan.audienceFullscreen;

    // 1. Create or reposition Audience Projection Window
    if (this.audienceWindow && !this.audienceWindow.isDestroyed()) {
      this.positionWindow(
        this.audienceWindow,
        plan.audienceBounds,
        plan.audienceFullscreen,
      );
      this.audienceWindow.show();
    } else {
      const aud = new BrowserWindow({
        x: plan.audienceBounds.x,
        y: plan.audienceBounds.y,
        width: plan.audienceBounds.width,
        height: plan.audienceBounds.height,
        minWidth: 480,
        minHeight: 270,
        title: 'Slivie — Presentation Output',
        backgroundColor: '#000000',
        autoHideMenuBar: true,
        fullscreen: plan.audienceFullscreen,
        fullscreenable: true,
        webPreferences: {
          preload: this.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          backgroundThrottling: false,
        },
      });
      this.audienceWindow = aud;
      this.loadRendererEntry(aud, '?windowMode=audience');

      aud.on('enter-full-screen', () => {
        this.audienceFullscreenDesired = true;
        this.broadcastPresentationStatus();
      });
      aud.on('leave-full-screen', () => {
        this.audienceFullscreenDesired = false;
        this.broadcastPresentationStatus();
      });
      aud.on('closed', () => {
        this.audienceWindow = null;
        if (!this.stoppingPresentation) {
          this.stopPresentation();
        }
      });
    }

    // 2. Create, reposition, or close Presenter Tool Window
    if (plan.openPresenter) {
      this.ensurePresenterWindow(plan.presenterBounds);
    } else if (this.presenterWindow && !this.presenterWindow.isDestroyed()) {
      const prevPres = this.presenterWindow;
      this.presenterWindow = null;
      prevPres.close();
    }

    // Focus Presenter when dual-window so presenter has immediate controls, else Audience
    if (
      plan.openPresenter &&
      this.presenterWindow &&
      !this.presenterWindow.isDestroyed()
    ) {
      this.presenterWindow.focus();
    } else if (this.audienceWindow && !this.audienceWindow.isDestroyed()) {
      this.audienceWindow.focus();
    }

    this.broadcastPresentationStatus();
    return this.getPresentationStatus();
  }

  private ensurePresenterWindow(bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): void {
    if (this.presenterWindow && !this.presenterWindow.isDestroyed()) {
      this.presenterWindow.setBounds(bounds);
      this.presenterWindow.show();
      this.presenterWindow.focus();
      return;
    }

    const pres = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      minWidth: 780,
      minHeight: 520,
      title: 'Slivie — Presenter Tool',
      backgroundColor: '#0b0e14',
      autoHideMenuBar: true,
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });
    this.presenterWindow = pres;
    this.loadRendererEntry(pres, '?windowMode=presenter');

    pres.on('closed', () => {
      this.presenterWindow = null;
      this.presenterDisplayId = null;
      if (!this.stoppingPresentation) {
        this.broadcastPresentationStatus();
      }
    });
  }

  private positionWindow(
    win: BrowserWindow,
    bounds: { x: number; y: number; width: number; height: number },
    fullscreen: boolean,
  ): void {
    if (win.isDestroyed()) return;
    const wasFs = win.isFullScreen();
    if (wasFs && !fullscreen) {
      win.setFullScreen(false);
    }
    if (wasFs && fullscreen) {
      // On Windows, exit fullscreen briefly to move between monitors cleanly
      win.setFullScreen(false);
    }
    win.setBounds(bounds);
    if (fullscreen) {
      win.setFullScreen(true);
    }
  }

  stopPresentation(): PresentationWindowStatus {
    if (this.stoppingPresentation) {
      return this.getPresentationStatus();
    }
    this.stoppingPresentation = true;
    this.presentationActive = false;
    try {
      if (this.presenterWindow && !this.presenterWindow.isDestroyed()) {
        const p = this.presenterWindow;
        this.presenterWindow = null;
        p.close();
      }
      if (this.audienceWindow && !this.audienceWindow.isDestroyed()) {
        const a = this.audienceWindow;
        this.audienceWindow = null;
        if (a.isFullScreen()) {
          a.setFullScreen(false);
        }
        a.close();
      }
    } finally {
      this.stoppingPresentation = false;
    }

    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.focus();
    }

    this.broadcastPresentationStatus();
    return this.getPresentationStatus();
  }

  setPresentationDisplays(params: {
    audienceDisplayId?: number;
    presenterDisplayId?: number;
  }): PresentationWindowStatus {
    const displays = this.getDisplays();
    if (
      params.audienceDisplayId !== undefined &&
      displays.some((d) => d.id === params.audienceDisplayId)
    ) {
      this.audienceDisplayId = params.audienceDisplayId;
    }
    if (
      params.presenterDisplayId !== undefined &&
      displays.some((d) => d.id === params.presenterDisplayId)
    ) {
      this.presenterDisplayId = params.presenterDisplayId;
    }

    if (
      this.presentationActive &&
      this.audienceWindow &&
      !this.audienceWindow.isDestroyed()
    ) {
      const plan = resolvePresentationWindowPlan(displays, {
        layoutMode: this.presentationLayoutMode,
        audienceDisplayId: this.audienceDisplayId ?? undefined,
        presenterDisplayId: this.presenterDisplayId ?? undefined,
        audienceFullscreen: this.audienceFullscreenDesired,
      });
      this.positionWindow(
        this.audienceWindow,
        plan.audienceBounds,
        plan.audienceFullscreen,
      );
      if (this.presenterWindow && !this.presenterWindow.isDestroyed()) {
        this.presenterWindow.setBounds(plan.presenterBounds);
      }
    }

    this.broadcastPresentationStatus();
    return this.getPresentationStatus();
  }

  swapPresentationDisplays(): PresentationWindowStatus {
    const displays = this.getDisplays();

    if (displays.length >= 2) {
      const currentAud =
        displays.find((d) => d.id === this.audienceDisplayId) ?? displays[1];
      const currentPres =
        displays.find((d) => d.id === this.presenterDisplayId) ??
        displays.find((d) => d.id !== currentAud.id) ??
        displays[0];

      const nextAudId = currentPres.id;
      const nextPresId = currentAud.id;
      this.audienceDisplayId = nextAudId;
      this.presenterDisplayId = nextPresId;

      if (
        this.presentationActive &&
        this.audienceWindow &&
        !this.audienceWindow.isDestroyed()
      ) {
        const plan = resolvePresentationWindowPlan(displays, {
          layoutMode: this.presentationLayoutMode,
          audienceDisplayId: nextAudId,
          presenterDisplayId: nextPresId,
          audienceFullscreen: this.audienceFullscreenDesired,
        });
        this.positionWindow(
          this.audienceWindow,
          plan.audienceBounds,
          plan.audienceFullscreen,
        );
        if (this.presenterWindow && !this.presenterWindow.isDestroyed()) {
          this.presenterWindow.setBounds(plan.presenterBounds);
        }
      }
    } else if (
      this.presentationActive &&
      this.audienceWindow &&
      !this.audienceWindow.isDestroyed() &&
      this.presenterWindow &&
      !this.presenterWindow.isDestroyed()
    ) {
      // Single-monitor dual-window swap: swap window rectangles on screen!
      const audBounds = this.audienceWindow.getBounds();
      const presBounds = this.presenterWindow.getBounds();
      if (this.audienceWindow.isFullScreen()) {
        this.audienceWindow.setFullScreen(false);
        this.audienceFullscreenDesired = false;
      }
      this.audienceWindow.setBounds(presBounds);
      this.presenterWindow.setBounds(audBounds);
    }

    this.broadcastPresentationStatus();
    return this.getPresentationStatus();
  }

  togglePresenterWindow(forceOpen?: boolean): PresentationWindowStatus {
    if (!this.presentationActive) {
      return this.getPresentationStatus();
    }
    const isCurrentlyOpen = Boolean(
      this.presenterWindow && !this.presenterWindow.isDestroyed(),
    );
    const shouldOpen = forceOpen !== undefined ? forceOpen : !isCurrentlyOpen;

    if (shouldOpen) {
      const displays = this.getDisplays();
      const singleMonitor = displays.length < 2;
      const plan = resolvePresentationWindowPlan(displays, {
        layoutMode: singleMonitor ? 'dual-preview' : this.presentationLayoutMode,
        audienceDisplayId: this.audienceDisplayId ?? undefined,
        presenterDisplayId: this.presenterDisplayId ?? undefined,
        audienceFullscreen: singleMonitor
          ? false
          : this.audienceFullscreenDesired,
      });
      this.presenterDisplayId = plan.presenterDisplayId;
      if (
        singleMonitor &&
        this.audienceWindow &&
        !this.audienceWindow.isDestroyed()
      ) {
        this.audienceFullscreenDesired = false;
        this.positionWindow(this.audienceWindow, plan.audienceBounds, false);
      }
      this.ensurePresenterWindow(plan.presenterBounds);
    } else if (this.presenterWindow && !this.presenterWindow.isDestroyed()) {
      const p = this.presenterWindow;
      this.presenterWindow = null;
      this.presenterDisplayId = null;
      p.close();
    }

    this.broadcastPresentationStatus();
    return this.getPresentationStatus();
  }

  setAudienceFullscreen(fullscreen: boolean): PresentationWindowStatus {
    this.audienceFullscreenDesired = fullscreen;
    if (this.audienceWindow && !this.audienceWindow.isDestroyed()) {
      this.audienceWindow.setFullScreen(fullscreen);
    }
    this.broadcastPresentationStatus();
    return this.getPresentationStatus();
  }

  focusPresentationWindow(
    target: 'audience' | 'presenter' | 'main',
  ): boolean {
    const win =
      target === 'audience'
        ? this.audienceWindow
        : target === 'presenter'
          ? this.presenterWindow
          : this.mainWindow;
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
      return true;
    }
    return false;
  }

  private getAllLiveWindows(): BrowserWindow[] {
    const out: BrowserWindow[] = [];
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      out.push(this.mainWindow);
    }
    for (const [, win] of this.floatingWindows) {
      if (!win.isDestroyed()) out.push(win);
    }
    if (this.audienceWindow && !this.audienceWindow.isDestroyed()) {
      out.push(this.audienceWindow);
    }
    if (this.presenterWindow && !this.presenterWindow.isDestroyed()) {
      out.push(this.presenterWindow);
    }
    return out;
  }

  private broadcastDetachedList(): void {
    const list = this.getDetachedPanes();
    for (const win of this.getAllLiveWindows()) {
      win.webContents.send(IPC_CHANNELS.WINDOW_DETACHED_CHANGED, list);
    }
  }

  private broadcastPresentationStatus(): void {
    const status = this.getPresentationStatus();
    for (const win of this.getAllLiveWindows()) {
      win.webContents.send(IPC_CHANNELS.PRESENTATION_STATUS_CHANGED, status);
    }
  }

  private loadRendererEntry(win: BrowserWindow, query: string): void {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl) {
      void win.loadURL(`${devUrl}${query}`);
    } else {
      const htmlPath = join(__dirname, '../renderer/index.html');
      if (query.startsWith('?')) {
        const searchParams = Object.fromEntries(
          new URLSearchParams(query.slice(1)),
        );
        void win.loadFile(htmlPath, { query: searchParams });
      } else {
        void win.loadFile(htmlPath);
      }
    }
  }
}
