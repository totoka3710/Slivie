import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  BarChart3,
  Box,
  ChevronDown,
  Circle,
  Code2,
  Columns2,
  Compass,
  ExternalLink,
  FileCheck2,
  FileInput,
  FileOutput,
  FilePlus2,
  FolderOpen,
  Frame,
  Grid3X3,
  Hand,
  ImagePlus,
  Languages,
  Maximize,
  MonitorPlay,
  Moon,
  MousePointer,
  Play,
  Presentation,
  Redo2,
  Ruler,
  Save,
  Settings,
  Sigma,
  Sparkles,
  Spline,
  Square,
  Star,
  Sun,
  Type,
  Undo2,
  Video,
  ZapOff,
} from 'lucide-react';
import { useProjectStore } from '@renderer/store/projectStore';
import { PreviewQuality, useUIStore, ViewportMode } from '@renderer/store/uiStore';
import { usePresentationStore } from '@renderer/store/presentationStore';
import {
  endPresentationSession,
  launchPresentationFromWorkspace,
} from '@renderer/store/windowSync';
import { PresentationLayoutMode } from '@shared/ipc/channels';
import { PptxImportOptions } from '@shared/schema/pptxReport';
import { t as translateGlobal, useI18n } from '@renderer/i18n';

export async function importPptxIntoWorkspace(params?: {
  explicitPath?: string;
  options?: PptxImportOptions;
}): Promise<boolean> {
  if (!window.slivieApi) return false;
  const ui = useUIStore.getState();
  ui.setIsImportingPptx(true);
  ui.setStatusMessage(translateGlobal('status.importingPptx'));
  try {
    const res = await window.slivieApi.importPptxDialog(params);
    if (res.canceled) {
      ui.setStatusMessage(translateGlobal('status.pptxImportCanceled'));
      return false;
    }
    if (res.error || !res.project || !res.report) {
      ui.setStatusMessage(
        translateGlobal('status.pptxImportFailed', {
          error: res.error ?? translateGlobal('common.unknownError'),
        }),
      );
      return false;
    }

    useProjectStore.getState().loadProjectFromDisk({
      project: res.project,
      filePath: null,
      format: 'unsaved',
      assetStatuses: res.assetStatuses,
      isDirty: true,
    });

    const nextUi = useUIStore.getState();
    nextUi.setIsPlaying(false);
    nextUi.setCurrentTime(0);
    const firstObjId = Object.keys(res.project.objects)[0];
    nextUi.selectObjects(firstObjId ? [firstObjId] : []);
    nextUi.requestViewportFit();
    nextUi.setLastPptxImportReport(res.report);
    nextUi.openDialog('pptxImportReport');
    nextUi.setStatusMessage(
      translateGlobal('status.pptxImported', {
        file: res.report.sourceFileName,
        slides: res.report.slideCount,
        morph: res.report.unifiedMorphObjectCount,
        smartArt: res.report.decomposedSmartArtCount,
      }),
    );
    return true;
  } finally {
    useUIStore.getState().setIsImportingPptx(false);
  }
}

export const TopToolbar: React.FC = () => {
  const { toggleLocale, t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const currentFilePath = useProjectStore((s) => s.currentFilePath);
  const sourceFormat = useProjectStore((s) => s.sourceFormat);
  const isDirty = useProjectStore((s) => s.isDirty);
  const pastCount = useProjectStore((s) => s.past.length);
  const futureCount = useProjectStore((s) => s.future.length);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);

  const theme = useUIStore((s) => s.theme);
  const activeTool = useUIStore((s) => s.activeTool);
  const gizmo3dEnabled = useUIStore((s) => s.gizmo3dEnabled);
  const vertexEditObjectId = useUIStore((s) => s.vertexEditObjectId);
  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const viewportMode = useUIStore((s) => s.viewportMode);
  const detachedPanes = useUIStore((s) => s.detachedPanes);
  const previewQuality = useUIStore((s) => s.previewQuality);
  const effectBypass = useUIStore((s) => s.effectBypass);
  const viewportZoom = useUIStore((s) => s.viewportZoom);
  const isImportingPptx = useUIStore((s) => s.isImportingPptx);
  const lastPptxImportReport = useUIStore((s) => s.lastPptxImportReport);

  const presentationActive = usePresentationStore((s) => s.active);
  const presWindowStatus = usePresentationStore((s) => s.windowStatus);
  const preferredLayoutMode = usePresentationStore((s) => s.preferredLayoutMode);
  const preferredAudienceDisplayId = usePresentationStore(
    (s) => s.preferredAudienceDisplayId,
  );
  const preferredPresenterDisplayId = usePresentationStore(
    (s) => s.preferredPresenterDisplayId,
  );

  const [presMenuOpen, setPresMenuOpen] = useState(false);
  const [presMenuPos, setPresMenuPos] = useState({ top: 44, right: 12 });
  const presMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const presMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!presMenuOpen) return;
    const onDocDown = (e: MouseEvent): void => {
      const target = e.target as Node | null;
      if (
        presMenuRef.current?.contains(target) ||
        presMenuBtnRef.current?.contains(target)
      ) {
        return;
      }
      setPresMenuOpen(false);
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [presMenuOpen]);

  const togglePresMenu = (): void => {
    if (!presMenuOpen && presMenuBtnRef.current) {
      const rect = presMenuBtnRef.current.getBoundingClientRect();
      setPresMenuPos({
        top: Math.round(rect.bottom + 4),
        right: Math.max(8, Math.round(window.innerWidth - rect.right)),
      });
      if (window.slivieApi) {
        void window.slivieApi.getPresentationStatus().then((st) => {
          usePresentationStore.getState().setWindowStatus(st);
        });
      }
    }
    setPresMenuOpen((prev) => !prev);
  };

  const offlineCount = Object.keys(project.assets).filter(
    (id) => !assetStatuses[id]?.online,
  ).length;

  const handleNewProject = (): void => {
    useProjectStore.getState().newProject(t('toolbar.untitledProject'));
    useUIStore.getState().clearSelection();
    useUIStore.getState().requestViewportFit();
    useUIStore.getState().setStatusMessage(t('status.newProject'));
  };

  const handleOpenProject = async (): Promise<void> => {
    if (!window.slivieApi) return;
    const res = await window.slivieApi.openProjectDialog();
    if (res.canceled) return;
    if (res.error || !res.project) {
      useUIStore.getState().setStatusMessage(
        t('status.openFailed', {
          error: res.error ?? t('common.unknownError'),
        }),
      );
      return;
    }
    useProjectStore.getState().loadProjectFromDisk({
      project: res.project,
      filePath: res.filePath ?? null,
      format: res.format ?? 'slv',
      assetStatuses: res.assetStatuses,
    });
    const firstObjId = Object.keys(res.project.objects)[0];
    useUIStore.getState().selectObjects(firstObjId ? [firstObjId] : []);
    useUIStore.getState().requestViewportFit();
    useUIStore.getState().setStatusMessage(
      t('status.openedProject', {
        name: res.project.meta.name,
        format: (res.format ?? 'slv').toUpperCase(),
      }),
    );
  };

  const handleSaveSlv = async (): Promise<void> => {
    if (!window.slivieApi) return;
    const pState = useProjectStore.getState();
    const res = await window.slivieApi.saveProjectSlv({
      project: pState.project,
      targetPath:
        pState.sourceFormat === 'slv' && pState.currentFilePath
          ? pState.currentFilePath
          : undefined,
      currentFormat: pState.sourceFormat,
    });
    if (res.canceled) return;
    if (res.error || !res.filePath) {
      useUIStore.getState().setStatusMessage(
        t('status.saveFailed', {
          error: res.error ?? t('common.unknownError'),
        }),
      );
      return;
    }
    pState.markProjectSaved({
      filePath: res.filePath,
      format: 'slv',
      updatedProject: res.project,
    });
    useUIStore
      .getState()
      .setStatusMessage(t('status.savedSlv', { path: res.filePath }));
  };

  const handleSavePackageSlvz = async (): Promise<void> => {
    if (!window.slivieApi) return;
    const pState = useProjectStore.getState();
    const res = await window.slivieApi.saveProjectPackageSlvz({
      project: pState.project,
      currentProjectPath: pState.currentFilePath,
    });
    if (res.canceled) return;
    if (res.error || !res.filePath) {
      useUIStore.getState().setStatusMessage(
        t('status.packageSaveFailed', {
          error: res.error ?? t('common.unknownError'),
        }),
      );
      return;
    }
    pState.markProjectSaved({
      filePath: res.filePath,
      format: 'slvz',
      updatedProject: res.project,
    });
    useUIStore
      .getState()
      .setStatusMessage(t('status.savedSlvz', { path: res.filePath }));
  };

  const handleQuickAddGlassCard = (): void => {
    const id = useProjectStore.getState().addShape({
      primitive: 'roundedRect',
      glassEnabled: true,
      name: t('toolbar.newGlassLayerName'),
    });
    useUIStore.getState().selectObjects([id]);
    useUIStore.getState().setActiveTool('select');
  };

  const handleQuickAddContainer = (): void => {
    const id = useProjectStore.getState().addContainer({
      clipContent: true,
      glassEnabled: true,
      name: t('toolbar.newContainerName'),
    });
    useUIStore.getState().selectObjects([id]);
    useUIStore.getState().setActiveTool('select');
  };

  const handleImportImage = async (): Promise<void> => {
    if (!window.slivieApi) return;
    const pState = useProjectStore.getState();
    const res = await window.slivieApi.importMediaDialog({
      currentProjectPath: pState.currentFilePath,
    });
    if (res.canceled || !res.assets) return;
    const createdIds = pState.registerImportedAssets(res.assets, true);
    if (createdIds.length > 0) {
      useUIStore.getState().selectObjects([createdIds[createdIds.length - 1]]);
    }
    useUIStore
      .getState()
      .setStatusMessage(t('status.importedMedia', { count: res.assets.length }));
  };

  return (
    <header className="slv-top-toolbar" data-testid="top-toolbar">
      {/* Project File Group */}
      <div className="slv-toolbar-group">
        <button
          className="slv-btn"
          onClick={handleNewProject}
          title={t('toolbar.newTitle')}
          data-testid="btn-new-project"
        >
          <FilePlus2 size={14} />
          <span>{t('toolbar.new')}</span>
        </button>
        <button
          className="slv-btn"
          onClick={handleOpenProject}
          title={t('toolbar.openTitle')}
          data-testid="btn-open-project"
        >
          <FolderOpen size={14} />
          <span>{t('toolbar.open')}</span>
        </button>
        <button
          className="slv-btn"
          onClick={handleSaveSlv}
          disabled={sourceFormat === 'slvz'}
          title={
            sourceFormat === 'slvz'
              ? t('toolbar.saveSlvzLockedTitle')
              : t('toolbar.saveTitle')
          }
          data-testid="btn-save-slv"
        >
          <Save size={14} />
          <span>
            {t('toolbar.save')}
            {isDirty && sourceFormat !== 'slvz' ? '*' : ''}
          </span>
        </button>
        <button
          className="slv-btn"
          onClick={handleSavePackageSlvz}
          title={t('toolbar.packageTitle')}
          data-testid="btn-save-slvz"
        >
          <Archive size={14} />
          <span>{t('toolbar.package')}</span>
        </button>
        <button
          className="slv-btn"
          disabled={isImportingPptx}
          onClick={() => void importPptxIntoWorkspace()}
          title={t('toolbar.importPptxTitle')}
          data-testid="btn-import-pptx"
        >
          <FileInput size={14} />
          <span>
            {isImportingPptx
              ? t('toolbar.importingPptx')
              : t('toolbar.importPptx')}
          </span>
        </button>
        {lastPptxImportReport && (
          <button
            className="slv-btn slv-btn-icon"
            onClick={() => useUIStore.getState().openDialog('pptxImportReport')}
            title={t('toolbar.pptxReportTitle', {
              file: lastPptxImportReport.sourceFileName,
            })}
            data-testid="btn-open-pptx-report"
          >
            <FileCheck2 size={14} />
          </button>
        )}
        <button
          className="slv-btn"
          onClick={() => useUIStore.getState().openDialog('exportProject')}
          title={t('toolbar.exportTitle')}
          data-testid="btn-open-export"
        >
          <FileOutput size={14} />
          <span>{t('toolbar.export')}</span>
        </button>
        <button
          className="slv-btn slv-btn-icon"
          onClick={() => useUIStore.getState().openDialog('projectSettings')}
          title={t('toolbar.settingsTitle')}
          data-testid="btn-project-settings"
        >
          <Settings size={14} />
        </button>
        {offlineCount > 0 && (
          <button
            className="slv-btn slv-btn-danger"
            onClick={() => useUIStore.getState().openDialog('relinkMedia')}
            title={t('toolbar.offlineTitle')}
            data-testid="btn-toolbar-relink"
          >
            <AlertTriangle size={13} />
            <span>{t('toolbar.offline', { count: offlineCount })}</span>
          </button>
        )}
      </div>

      {/* Undo / Redo */}
      <div className="slv-toolbar-group">
        <button
          className="slv-btn slv-btn-icon"
          disabled={pastCount === 0}
          onClick={() => useProjectStore.getState().undo()}
          title={t('toolbar.undoTitle')}
          data-testid="btn-undo"
        >
          <Undo2 size={14} />
        </button>
        <button
          className="slv-btn slv-btn-icon"
          disabled={futureCount === 0}
          onClick={() => useProjectStore.getState().redo()}
          title={t('toolbar.redoTitle')}
          data-testid="btn-redo"
        >
          <Redo2 size={14} />
        </button>
      </div>

      {/* Tools & Object Creation */}
      <div className="slv-toolbar-group">
        <button
          className={`slv-btn slv-btn-icon ${activeTool === 'select' ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setActiveTool('select')}
          title={t('toolbar.toolSelectTitle')}
          data-testid="tool-select"
        >
          <MousePointer size={14} />
        </button>
        <button
          className={`slv-btn slv-btn-icon ${activeTool === 'hand' ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setActiveTool('hand')}
          title={t('toolbar.toolHandTitle')}
          data-testid="tool-hand"
        >
          <Hand size={14} />
        </button>
        <button
          className={`slv-btn slv-btn-icon ${activeTool === 'roundedRect' ? 'active' : ''}`}
          onClick={() => {
            const id = useProjectStore
              .getState()
              .addShape({ primitive: 'roundedRect', glassEnabled: false });
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title={t('toolbar.addRectTitle')}
          data-testid="btn-add-rect"
        >
          <Square size={14} />
        </button>
        <button
          className={`slv-btn slv-btn-icon ${activeTool === 'ellipse' ? 'active' : ''}`}
          onClick={() => {
            const id = useProjectStore
              .getState()
              .addShape({ primitive: 'ellipse', glassEnabled: false, color: '#ec4899' });
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title={t('toolbar.addEllipseTitle')}
          data-testid="btn-add-ellipse"
        >
          <Circle size={14} />
        </button>
        <button
          className={`slv-btn slv-btn-icon ${activeTool === 'star' ? 'active' : ''}`}
          onClick={() => {
            const id = useProjectStore
              .getState()
              .addShape({ primitive: 'star', glassEnabled: false, color: '#f59e0b' });
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title={t('toolbar.addStarTitle')}
          data-testid="btn-add-star"
        >
          <Star size={14} />
        </button>
        <button
          className="slv-btn"
          onClick={handleQuickAddGlassCard}
          title={t('toolbar.glassTitle')}
          data-testid="btn-add-glass"
        >
          <Sparkles size={14} />
          <span>{t('toolbar.glass')}</span>
        </button>
        <button
          className="slv-btn"
          onClick={handleQuickAddContainer}
          title={t('toolbar.containerTitle')}
          data-testid="btn-add-container"
        >
          <Frame size={14} />
          <span>{t('toolbar.container')}</span>
        </button>
        <button
          className="slv-btn"
          onClick={() => {
            const id = useProjectStore.getState().addText();
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title={t('toolbar.textTitle')}
          data-testid="btn-add-text"
        >
          <Type size={14} />
          <span>{t('toolbar.text')}</span>
        </button>
        <button
          className="slv-btn"
          onClick={() => {
            const id = useProjectStore.getState().addMath();
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title={t('toolbar.mathTitle')}
          data-testid="btn-add-math"
        >
          <Sigma size={14} />
          <span>{t('toolbar.math')}</span>
        </button>
        <button
          className="slv-btn"
          onClick={() => {
            const id = useProjectStore.getState().addCode();
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title={t('toolbar.codeTitle')}
          data-testid="btn-add-code"
        >
          <Code2 size={14} />
          <span>{t('toolbar.code')}</span>
        </button>
        <button
          className="slv-btn"
          onClick={() => {
            const id = useProjectStore.getState().addChart();
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title={t('toolbar.chartTitle')}
          data-testid="btn-add-chart"
        >
          <BarChart3 size={14} />
          <span>{t('toolbar.chart')}</span>
        </button>
        <button
          className="slv-btn"
          onClick={handleImportImage}
          title={t('toolbar.mediaTitle')}
          data-testid="btn-import-image"
        >
          <ImagePlus size={14} />
          <span>{t('toolbar.media')}</span>
        </button>
        <button
          className={`slv-btn slv-btn-icon ${vertexEditObjectId ? 'active' : ''}`}
          disabled={
            !(
              selectedObjectIds.length === 1 &&
              project.objects[selectedObjectIds[0]]?.type === 'shape'
            )
          }
          onClick={() => {
            const targetId = selectedObjectIds[0];
            if (!targetId) return;
            if (vertexEditObjectId === targetId) {
              useUIStore.getState().setVertexEditObjectId(null);
            } else {
              useProjectStore.getState().convertShapeToBezier(targetId);
              useUIStore.getState().setVertexEditObjectId(targetId);
            }
          }}
          title={t('toolbar.vertexEditTitle')}
          data-testid="btn-toggle-vertex-edit"
        >
          <Spline size={14} />
        </button>
      </div>

      {/* 3D Gizmo Toggle & Viewport 3-Mode Switcher (SPEC.md §4.1, §4.5) */}
      <div className="slv-toolbar-group">
        <button
          className={`slv-btn ${gizmo3dEnabled ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setGizmo3dEnabled(!gizmo3dEnabled)}
          title={t('toolbar.gizmo3dTitle')}
          data-testid="btn-toggle-3d-gizmo"
        >
          <Box size={14} />
          <span>{t('toolbar.gizmo3d')}</span>
        </button>
      </div>

      <div className="slv-toolbar-group" data-testid="viewport-mode-group">
        {(
          [
            ['camera', t('toolbar.viewCamera'), Video, t('toolbar.viewCameraTitle')],
            ['free', t('toolbar.viewFree'), Compass, t('toolbar.viewFreeTitle')],
            ['dual', t('toolbar.viewDual'), Columns2, t('toolbar.viewDualTitle')],
          ] as Array<[ViewportMode, string, typeof Video, string]>
        ).map(([mode, label, Icon, tip]) => (
          <button
            key={mode}
            className={`slv-btn ${viewportMode === mode ? 'active' : ''}`}
            onClick={() => useUIStore.getState().setViewportMode(mode)}
            title={tip}
            data-testid={`btn-view-${mode}`}
          >
            <Icon size={13} />
            <span>{label}</span>
          </button>
        ))}
        <button
          className={`slv-btn slv-btn-icon ${detachedPanes.includes('viewport-free') ? 'active' : ''}`}
          onClick={() => {
            if (detachedPanes.includes('viewport-free')) {
              void window.slivieApi?.dockPane('viewport-free');
            } else {
              useUIStore.getState().setViewportMode('dual');
              void window.slivieApi?.detachPane('viewport-free');
            }
          }}
          title={
            detachedPanes.includes('viewport-free')
              ? t('toolbar.redockFreeViewTitle')
              : t('toolbar.popoutFreeViewTitle')
          }
          data-testid="btn-popout-freeview"
        >
          <ExternalLink size={13} />
        </button>
      </div>

      <div className="slv-toolbar-spacer" />

      {/* View Aids (Rulers / Grid / Fit) */}
      <div className="slv-toolbar-group">
        <button
          className={`slv-btn slv-btn-icon ${project.settings.showRulers ? 'active' : ''}`}
          onClick={() =>
            useProjectStore
              .getState()
              .updateSettings({ showRulers: !project.settings.showRulers })
          }
          title={t('toolbar.rulersTitle')}
          data-testid="btn-toggle-rulers"
        >
          <Ruler size={14} />
        </button>
        <button
          className={`slv-btn slv-btn-icon ${project.settings.showGrid ? 'active' : ''}`}
          onClick={() =>
            useProjectStore
              .getState()
              .updateSettings({ showGrid: !project.settings.showGrid })
          }
          title={t('toolbar.gridTitle')}
          data-testid="btn-toggle-grid"
        >
          <Grid3X3 size={14} />
        </button>
        <button
          className="slv-btn"
          onClick={() => useUIStore.getState().requestViewportFit()}
          title={t('toolbar.fitViewportTitle')}
          data-testid="btn-fit-viewport"
        >
          <Maximize size={13} />
          <span>{Math.round(viewportZoom * 100)}%</span>
        </button>
      </div>

      {/* Preview Quality & Effect Bypass (SPEC.md §3.2) */}
      <div className="slv-toolbar-group">
        <select
          className="slv-select"
          value={previewQuality}
          onChange={(e) =>
            useUIStore
              .getState()
              .setPreviewQuality(e.target.value as PreviewQuality)
          }
          title={t('toolbar.previewQualityTitle')}
          data-testid="select-preview-quality"
        >
          <option value="full">{t('toolbar.qualityFull')}</option>
          <option value="half">{t('toolbar.qualityHalf')}</option>
          <option value="quarter">{t('toolbar.qualityQuarter')}</option>
        </select>
        <button
          className={`slv-btn ${effectBypass ? 'active' : ''}`}
          onClick={() => useUIStore.getState().toggleEffectBypass()}
          title={t('toolbar.bypassTitle')}
          data-testid="btn-effect-bypass"
        >
          <ZapOff size={14} />
          <span>{t('toolbar.bypass')}</span>
        </button>
      </div>

      {/* Presentation Mode Start / End & Multi-Monitor Selector (SPEC.md §7.1) */}
      <div className="slv-toolbar-group" data-testid="toolbar-presentation-group">
        {presentationActive ? (
          <button
            className="slv-btn slv-btn-danger"
            onClick={() => void endPresentationSession()}
            title={t('toolbar.endShowTitle')}
            data-testid="btn-stop-presentation"
          >
            <Square size={12} />
            <span>{t('toolbar.endShow')}</span>
          </button>
        ) : (
          <button
            className="slv-btn slv-btn-primary"
            onClick={() =>
              void launchPresentationFromWorkspace({ startFrom: 'beginning' })
            }
            title={t('toolbar.presentTitle')}
            data-testid="btn-start-presentation"
          >
            <Presentation size={14} />
            <span>{t('toolbar.present')}</span>
          </button>
        )}
        <button
          ref={presMenuBtnRef}
          className={`slv-btn slv-btn-icon ${presMenuOpen ? 'active' : ''}`}
          onClick={togglePresMenu}
          title={t('toolbar.presMenuTitle')}
          data-testid="btn-presentation-menu"
        >
          <ChevronDown size={13} />
        </button>
      </div>

      {/* Language & Theme Switcher */}
      <div className="slv-toolbar-group">
        <button
          className="slv-btn"
          onClick={toggleLocale}
          title={t('toolbar.localeSwitchTitle')}
          data-testid="btn-toggle-locale"
        >
          <Languages size={13} />
          <span>{t('toolbar.localeLabel')}</span>
        </button>
        <button
          className="slv-btn slv-btn-icon"
          onClick={() => useUIStore.getState().toggleTheme()}
          title={
            theme === 'dark'
              ? t('toolbar.themeToLight')
              : t('toolbar.themeToDark')
          }
          data-testid="btn-toggle-theme"
        >
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </button>
      </div>

      {/* Active format indicator */}
      {currentFilePath && (
        <span
          className="slv-badge slv-badge-glass"
          title={currentFilePath}
          data-testid="badge-project-format"
        >
          {sourceFormat.toUpperCase()}
        </span>
      )}

      {/* Presentation Display & Launch Mode Popover Menu */}
      {presMenuOpen && (
        <div
          ref={presMenuRef}
          className="slv-context-menu slv-pres-menu"
          style={{
            top: presMenuPos.top,
            right: presMenuPos.right,
            width: 305,
          }}
          data-testid="presentation-launch-menu"
        >
          <div className="slv-pres-menu-title">
            <span>{t('presMenu.title')}</span>
            <span className="slv-badge slv-badge-glass">
              {t('presMenu.displays', {
                count: presWindowStatus.displays.length || 1,
              })}
            </span>
          </div>

          <button
            className="slv-context-item"
            onClick={() => {
              setPresMenuOpen(false);
              void launchPresentationFromWorkspace({ startFrom: 'beginning' });
            }}
            data-testid="btn-present-from-start"
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Play size={12} />
              <span>{t('presMenu.startBeginning')}</span>
            </span>
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>F5</span>
          </button>

          <button
            className="slv-context-item"
            onClick={() => {
              setPresMenuOpen(false);
              void launchPresentationFromWorkspace({ startFrom: 'current' });
            }}
            data-testid="btn-present-from-current"
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Presentation size={12} />
              <span>{t('presMenu.startCurrent')}</span>
            </span>
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              Shift+F5
            </span>
          </button>

          <button
            className="slv-context-item"
            onClick={() => {
              setPresMenuOpen(false);
              void launchPresentationFromWorkspace({
                startFrom: 'beginning',
                layoutMode: 'dual-preview',
                audienceFullscreen: false,
              });
            }}
            data-testid="btn-present-dual-preview"
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <MonitorPlay size={12} />
              <span>{t('presMenu.dualWindow')}</span>
            </span>
          </button>

          <div className="slv-context-sep" />

          <div style={{ padding: '4px 6px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label className="slv-row" style={{ fontSize: 11 }}>
              <span>{t('presMenu.layoutMode')}</span>
              <select
                className="slv-select"
                style={{ width: 170 }}
                value={preferredLayoutMode}
                onChange={(e) =>
                  usePresentationStore.getState().setDisplayPreferences({
                    layoutMode: e.target.value as PresentationLayoutMode,
                  })
                }
                data-testid="select-presentation-layout-mode"
              >
                <option value="auto">{t('presMenu.layoutAuto')}</option>
                <option value="dual-preview">{t('presMenu.layoutDualPreview')}</option>
                <option value="audience-only">{t('presMenu.layoutAudienceOnly')}</option>
              </select>
            </label>

            {presWindowStatus.displays.length > 0 && (
              <>
                <label className="slv-row" style={{ fontSize: 11 }}>
                  <span>{t('presMenu.audienceDisplay')}</span>
                  <select
                    className="slv-select"
                    style={{ width: 170 }}
                    value={
                      preferredAudienceDisplayId ??
                      presWindowStatus.audienceDisplayId ??
                      ''
                    }
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isFinite(val)) return;
                      usePresentationStore
                        .getState()
                        .setDisplayPreferences({ audienceDisplayId: val });
                      void window.slivieApi?.setPresentationDisplays({
                        audienceDisplayId: val,
                      });
                    }}
                    data-testid="select-audience-display"
                  >
                    <option value="">{t('common.auto')}</option>
                    {presWindowStatus.displays.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="slv-row" style={{ fontSize: 11 }}>
                  <span>{t('presMenu.presenterDisplay')}</span>
                  <select
                    className="slv-select"
                    style={{ width: 170 }}
                    value={
                      preferredPresenterDisplayId ??
                      presWindowStatus.presenterDisplayId ??
                      ''
                    }
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isFinite(val)) return;
                      usePresentationStore
                        .getState()
                        .setDisplayPreferences({ presenterDisplayId: val });
                      void window.slivieApi?.setPresentationDisplays({
                        presenterDisplayId: val,
                      });
                    }}
                    data-testid="select-presenter-display"
                  >
                    <option value="">{t('common.auto')}</option>
                    {presWindowStatus.displays.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  className="slv-btn"
                  style={{ width: '100%' }}
                  onClick={() => void window.slivieApi?.swapPresentationDisplays()}
                  data-testid="btn-toolbar-swap-displays"
                >
                  <ArrowLeftRight size={12} />
                  <span>{t('presMenu.swapDisplays')}</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
};
