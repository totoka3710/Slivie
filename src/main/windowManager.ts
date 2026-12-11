import { join } from 'node:path';
import { BrowserWindow } from 'electron';
import { DetachablePaneId, IPC_CHANNELS } from '@shared/ipc/channels';

const PANE_TITLES: Record<DetachablePaneId, string> = {
  left: 'Slivie — Assets & Outliner',
  inspector: 'Slivie — Inspector',
  timeline: 'Slivie — Timeline',
  'viewport-free': 'Slivie — Free 3D View (Dual Viewport)',
};

const PANE_SIZES: Record<DetachablePaneId, { width: number; height: number }> = {
  left: { width: 340, height: 680 },
  inspector: { width: 380, height: 740 },
  timeline: { width: 960, height: 340 },
  'viewport-free': { width: 920, height: 600 },
};

export class WindowManager {
  private mainWindow: BrowserWindow | null = null;
  private floatingWindows = new Map<DetachablePaneId, BrowserWindow>();
  private preloadPath: string;

  constructor(preloadPath: string) {
    this.preloadPath = preloadPath;
  }

  getMainWindow(): BrowserWindow | null {
    return this.mainWindow;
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
      },
    });

    this.mainWindow = win;
    this.loadRendererEntry(win, '');

    win.on('closed', () => {
      this.mainWindow = null;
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

  private broadcastDetachedList(): void {
    const list = this.getDetachedPanes();
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC_CHANNELS.WINDOW_DETACHED_CHANGED, list);
    }
    for (const [, win] of this.floatingWindows) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.WINDOW_DETACHED_CHANGED, list);
      }
    }
  }

  private loadRendererEntry(win: BrowserWindow, query: string): void {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl) {
      void win.loadURL(`${devUrl}${query}`);
    } else {
      const htmlPath = join(__dirname, '../renderer/index.html');
      if (query.startsWith('?')) {
        const searchParams = Object.fromEntries(new URLSearchParams(query.slice(1)));
        void win.loadFile(htmlPath, { query: searchParams });
      } else {
        void win.loadFile(htmlPath);
      }
    }
  }
}
