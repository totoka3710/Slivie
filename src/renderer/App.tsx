import React, { useEffect, useMemo, useState } from 'react';
import {
  Minimize2,
  PanelBottomOpen,
  PanelLeftOpen,
  PanelRightOpen,
} from 'lucide-react';
import { TopToolbar } from './components/toolbar/TopToolbar';
import { LeftPane } from './components/left-pane/LeftPane';
import { ViewportPane } from './components/viewport/ViewportPane';
import { FreeViewViewport } from './components/viewport/FreeViewViewport';
import { InspectorPane } from './components/inspector/InspectorPane';
import { TimelinePane } from './components/timeline/TimelinePane';
import { WorkspaceDialogs } from './components/dialogs/WorkspaceDialogs';
import { AudienceView } from './components/presentation/AudienceView';
import { PresenterView } from './components/presentation/PresenterView';
import { useProjectStore } from './store/projectStore';
import { useUIStore } from './store/uiStore';
import { usePresentationStore } from './store/presentationStore';
import {
  initMultiWindowSync,
  launchPresentationFromWorkspace,
  triggerCrossWindowRedo,
  triggerCrossWindowUndo,
} from './store/windowSync';
import { useMasterPlaybackLoop } from './engine/useMasterPlaybackLoop';
import { attachOfflineExportRendererBridge } from './engine/export/OfflineWebGLRenderer';
import { translateWindowTitle, useI18n } from './i18n';
import { DetachablePaneId } from '@shared/ipc/channels';

export const App: React.FC = () => {
  const windowParams = useMemo(() => {
    const sp = new URLSearchParams(window.location.search);
    const mode = sp.get('windowMode');
    const pane = sp.get('pane') as DetachablePaneId | null;
    return {
      isFloating: mode === 'floating' && Boolean(pane),
      isAudience: mode === 'audience',
      isPresenter: mode === 'presenter',
      pane,
    };
  }, []);

  const isMainWindow =
    !windowParams.isFloating &&
    !windowParams.isAudience &&
    !windowParams.isPresenter;
  useMasterPlaybackLoop(isMainWindow);

  const project = useProjectStore((s) => s.project);
  const sourceFormat = useProjectStore((s) => s.sourceFormat);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const { locale, t } = useI18n();
  const theme = useUIStore((s) => s.theme);
  const leftWidth = useUIStore((s) => s.leftPaneWidth);
  const leftCollapsed = useUIStore((s) => s.leftPaneCollapsed);
  const rightWidth = useUIStore((s) => s.rightPaneWidth);
  const rightCollapsed = useUIStore((s) => s.rightPaneCollapsed);
  const timelineHeight = useUIStore((s) => s.timelineHeight);
  const timelineCollapsed = useUIStore((s) => s.timelineCollapsed);
  const detachedPanes = useUIStore((s) => s.detachedPanes);
  const previewQuality = useUIStore((s) => s.previewQuality);
  const effectBypass = useUIStore((s) => s.effectBypass);
  const statusMessage = useUIStore((s) => s.statusMessage);

  const [draggingSplitter, setDraggingSplitter] = useState<
    null | 'left' | 'right' | 'timeline'
  >(null);

  // Sync theme attribute on mount
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Sync document language & window title across Main, Floating, Audience & Presenter windows
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.locale = locale;
    const mode = windowParams.isAudience
      ? 'audience'
      : windowParams.isPresenter
        ? 'presenter'
        : windowParams.isFloating
          ? 'floating'
          : 'main';
    document.title = translateWindowTitle(locale, mode, windowParams.pane);
  }, [locale, windowParams.isAudience, windowParams.isPresenter, windowParams.isFloating, windowParams.pane]);

  // Multi-window BroadcastChannel synchronization + IPC detached panes list + load user presets
  useEffect(() => {
    const cleanupSync = initMultiWindowSync(isMainWindow);

    let cleanupIpc: (() => void) | undefined;
    let cleanupPresIpc: (() => void) | undefined;
    let cleanupExportBridge: (() => void) | undefined;
    if (window.slivieApi) {
      if (isMainWindow) {
        cleanupExportBridge = attachOfflineExportRendererBridge();
      }
      void window.slivieApi.getDetachedPanes().then((panes) => {
        useUIStore.getState().setDetachedPanes(panes);
      });
      cleanupIpc = window.slivieApi.onDetachedPanesChanged((panes) => {
        useUIStore.getState().setDetachedPanes(panes);
      });

      void window.slivieApi.getPresentationStatus().then((status) => {
        usePresentationStore.getState().setWindowStatus(status);
      });
      cleanupPresIpc = window.slivieApi.onPresentationStatusChanged((status) => {
        const presStore = usePresentationStore.getState();
        presStore.setWindowStatus(status);
        if (isMainWindow && !status.active && presStore.active) {
          presStore.endSession();
          useUIStore.getState().setStatusMessage(t('status.presentationEnded'));
        }
      });

      if (isMainWindow) {
        void window.slivieApi.loadUserPresets().then((presets) => {
          useProjectStore.getState().setUserPresets(presets);
        });
        void window.slivieApi.loadUserExtraPresets().then((extra) => {
          useProjectStore.getState().setUserExtraPresets(extra);
        });
      }
    }

    return () => {
      cleanupSync();
      cleanupIpc?.();
      cleanupPresIpc?.();
      cleanupExportBridge?.();
    };
  }, [isMainWindow]);

  // Global keyboard shortcuts (SPEC.md §2.2 & §7.1 F5 launch; disabled inside Presentation subwindows which handle §7.2 directly)
  useEffect(() => {
    if (windowParams.isAudience || windowParams.isPresenter) {
      return () => undefined;
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      const isTextFocused =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'F5' && !isTextFocused && isMainWindow) {
        e.preventDefault();
        void launchPresentationFromWorkspace({
          startFrom: e.shiftKey ? 'current' : 'beginning',
        });
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          if (isTextFocused) return;
          e.preventDefault();
          triggerCrossWindowUndo(isMainWindow);
          return;
        }
        if (key === 'y' || (key === 'z' && e.shiftKey)) {
          if (isTextFocused) return;
          e.preventDefault();
          triggerCrossWindowRedo(isMainWindow);
          return;
        }
        if (key === 'd' && !isTextFocused) {
          e.preventDefault();
          const sel = useUIStore.getState().selectedObjectIds;
          if (sel.length > 0) {
            const clones = useProjectStore.getState().duplicateObjects(sel);
            useUIStore.getState().selectObjects(clones);
          }
          return;
        }
      }

      if (isTextFocused) return;

      if (e.code === 'Space') {
        e.preventDefault();
        useUIStore
          .getState()
          .togglePlayPause(useProjectStore.getState().project.settings.duration);
        return;
      }

      if (e.key === 'Enter' || e.key === 'ArrowRight') {
        const uState = useUIStore.getState();
        if (
          uState.playbackMode === 'rehearsal' &&
          uState.playbackStatus === 'waiting_at_ap'
        ) {
          e.preventDefault();
          uState.triggerRehearsalAction(useProjectStore.getState().project);
          return;
        }
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const uState = useUIStore.getState();
        if (
          uState.inspectorFocus === 'clip' &&
          uState.selectedClipIds.length > 0
        ) {
          e.preventDefault();
          useProjectStore.getState().deleteClips(uState.selectedClipIds);
          uState.selectClips([], false);
          return;
        }
        if (
          uState.inspectorFocus === 'actionPoint' &&
          uState.selectedActionPointId
        ) {
          e.preventDefault();
          useProjectStore
            .getState()
            .removeActionPoint(uState.selectedActionPointId);
          uState.selectActionPoint(null);
          return;
        }
        const sel = uState.selectedObjectIds;
        if (sel.length > 0) {
          e.preventDefault();
          useProjectStore.getState().deleteObjects(sel);
          uState.clearSelection();
        }
        return;
      }

      if (e.key === 'Escape') {
        const uState = useUIStore.getState();
        if (uState.vertexEditObjectId) {
          uState.setVertexEditObjectId(null);
          return;
        }
      }

      if (e.key.toLowerCase() === 'v') {
        useUIStore.getState().setActiveTool('select');
      } else if (e.key.toLowerCase() === 'h') {
        useUIStore.getState().setActiveTool('hand');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMainWindow, windowParams.isAudience, windowParams.isPresenter]);

  // Render dedicated Presentation Output Window (?windowMode=audience)
  if (windowParams.isAudience) {
    return <AudienceView />;
  }

  // Render dedicated Presenter Tool Window (?windowMode=presenter)
  if (windowParams.isPresenter) {
    return <PresenterView />;
  }

  // Render dedicated Floating Tear-Off Window when launched with ?windowMode=floating
  if (windowParams.isFloating && windowParams.pane) {
    return (
      <div className="slv-app-shell" data-testid={`floating-window-${windowParams.pane}`}>
        {windowParams.pane === 'left' && <LeftPane isFloatingWindow />}
        {windowParams.pane === 'inspector' && <InspectorPane isFloatingWindow />}
        {windowParams.pane === 'timeline' && <TimelinePane isFloatingWindow />}
        {windowParams.pane === 'viewport-free' && <FreeViewViewport isFloatingWindow />}
        <WorkspaceDialogs />
      </div>
    );
  }

  const startResizeLeft = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setDraggingSplitter('left');
    const startX = e.clientX;
    const origW = leftWidth;
    const onMove = (ev: PointerEvent): void => {
      useUIStore.getState().setLeftPaneWidth(origW + (ev.clientX - startX));
    };
    const onUp = (): void => {
      setDraggingSplitter(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startResizeRight = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setDraggingSplitter('right');
    const startX = e.clientX;
    const origW = rightWidth;
    const onMove = (ev: PointerEvent): void => {
      useUIStore.getState().setRightPaneWidth(origW - (ev.clientX - startX));
    };
    const onUp = (): void => {
      setDraggingSplitter(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startResizeTimeline = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setDraggingSplitter('timeline');
    const startY = e.clientY;
    const origH = timelineHeight;
    const onMove = (ev: PointerEvent): void => {
      useUIStore.getState().setTimelineHeight(origH - (ev.clientY - startY));
    };
    const onUp = (): void => {
      setDraggingSplitter(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const isLeftDetached = detachedPanes.includes('left');
  const isRightDetached = detachedPanes.includes('inspector');
  const isTimelineDetached = detachedPanes.includes('timeline');

  const offlineCount = Object.keys(project.assets).filter(
    (id) => !assetStatuses[id]?.online,
  ).length;

  return (
    <div className="slv-app-shell" data-testid="main-workspace">
      {/* 1. Top Toolbar */}
      <TopToolbar />

      {/* Upper 3-Pane Row (Left + Center Viewport + Right Inspector) */}
      <div className="slv-upper-workspace">
        {/* 2. Left Pane (Assets & Outliner) */}
        {isLeftDetached ? (
          <div className="slv-pane-collapsed-rail" data-testid="rail-detached-left">
            <button
              className="slv-btn slv-btn-icon"
              onClick={() => window.slivieApi?.dockPane('left')}
              title={t('app.rail.leftDetachedTitle')}
              data-testid="btn-redock-left"
            >
              <Minimize2 size={14} />
            </button>
            <span className="slv-pane-collapsed-label">
              {t('app.rail.leftDetached')}
            </span>
          </div>
        ) : leftCollapsed ? (
          <div className="slv-pane-collapsed-rail" data-testid="rail-collapsed-left">
            <button
              className="slv-btn slv-btn-icon"
              onClick={() => useUIStore.getState().setLeftPaneCollapsed(false)}
              title={t('app.rail.leftCollapsedTitle')}
              data-testid="btn-expand-left"
            >
              <PanelLeftOpen size={14} />
            </button>
            <span className="slv-pane-collapsed-label">
              {t('app.rail.leftCollapsed')}
            </span>
          </div>
        ) : (
          <>
            <div style={{ width: leftWidth, flexShrink: 0, display: 'flex' }}>
              <LeftPane />
            </div>
            <div
              className={`slv-splitter-v ${draggingSplitter === 'left' ? 'dragging' : ''}`}
              onPointerDown={startResizeLeft}
              data-testid="splitter-left"
            />
          </>
        )}

        {/* 3. Center Viewport */}
        <ViewportPane />

        {/* 4. Right Pane (Inspector) */}
        {isRightDetached ? (
          <div className="slv-pane-collapsed-rail" data-testid="rail-detached-inspector">
            <button
              className="slv-btn slv-btn-icon"
              onClick={() => window.slivieApi?.dockPane('inspector')}
              title={t('app.rail.inspectorDetachedTitle')}
              data-testid="btn-redock-inspector"
            >
              <Minimize2 size={14} />
            </button>
            <span className="slv-pane-collapsed-label">
              {t('app.rail.inspectorDetached')}
            </span>
          </div>
        ) : rightCollapsed ? (
          <div className="slv-pane-collapsed-rail" data-testid="rail-collapsed-inspector">
            <button
              className="slv-btn slv-btn-icon"
              onClick={() => useUIStore.getState().setRightPaneCollapsed(false)}
              title={t('app.rail.inspectorCollapsedTitle')}
              data-testid="btn-expand-inspector"
            >
              <PanelRightOpen size={14} />
            </button>
            <span className="slv-pane-collapsed-label">
              {t('app.rail.inspectorCollapsed')}
            </span>
          </div>
        ) : (
          <>
            <div
              className={`slv-splitter-v ${draggingSplitter === 'right' ? 'dragging' : ''}`}
              onPointerDown={startResizeRight}
              data-testid="splitter-right"
            />
            <div style={{ width: rightWidth, flexShrink: 0, display: 'flex' }}>
              <InspectorPane />
            </div>
          </>
        )}
      </div>

      {/* 5. Bottom Timeline Pane */}
      {isTimelineDetached ? (
        <div
          className="slv-pane-header"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
          data-testid="bar-detached-timeline"
        >
          <span className="slv-pane-title">{t('app.bar.timelineDetached')}</span>
          <button
            className="slv-btn"
            onClick={() => window.slivieApi?.dockPane('timeline')}
            data-testid="btn-redock-timeline"
          >
            <Minimize2 size={13} />
            <span>{t('app.bar.timelineRedock')}</span>
          </button>
        </div>
      ) : timelineCollapsed ? (
        <div
          className="slv-pane-header"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
          data-testid="bar-collapsed-timeline"
        >
          <span className="slv-pane-title">{t('app.bar.timelineCollapsed')}</span>
          <button
            className="slv-btn"
            onClick={() => useUIStore.getState().setTimelineCollapsed(false)}
            data-testid="btn-expand-timeline"
          >
            <PanelBottomOpen size={13} />
            <span>{t('app.bar.timelineExpand')}</span>
          </button>
        </div>
      ) : (
        <>
          <div
            className={`slv-splitter-h ${draggingSplitter === 'timeline' ? 'dragging' : ''}`}
            onPointerDown={startResizeTimeline}
            data-testid="splitter-timeline"
          />
          <div style={{ height: timelineHeight, flexShrink: 0, display: 'flex' }}>
            <TimelinePane />
          </div>
        </>
      )}

      {/* Status Footer */}
      <footer className="slv-statusbar" data-testid="status-bar">
        <span>{statusMessage || t('status.ready')}</span>
        <span>
          {project.meta.name} · {project.settings.width}×{project.settings.height}{' '}
          @ {project.settings.fps}fps · {t('app.status.quality')}:{' '}
          {t(`app.status.quality.${previewQuality}`)}
          {effectBypass ? t('app.status.effectBypass') : ''} ·{' '}
          {t('app.status.format')}:{' '}
          {sourceFormat === 'unsaved'
            ? t('app.status.formatUnsaved')
            : sourceFormat.toUpperCase()}
          {offlineCount > 0
            ? ` · ${t('app.status.mediaOfflineCount', { count: offlineCount })}`
            : ''}
        </span>
      </footer>

      {/* Modal Dialogs */}
      <WorkspaceDialogs />
    </div>
  );
};
