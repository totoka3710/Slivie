import React from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  Box,
  Circle,
  Code2,
  Columns2,
  Compass,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  Frame,
  Grid3X3,
  Hand,
  ImagePlus,
  Maximize,
  Moon,
  MousePointer,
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

export const TopToolbar: React.FC = () => {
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

  const offlineCount = Object.keys(project.assets).filter(
    (id) => !assetStatuses[id]?.online,
  ).length;

  const handleNewProject = (): void => {
    useProjectStore.getState().newProject('Untitled Project');
    useUIStore.getState().clearSelection();
    useUIStore.getState().requestViewportFit();
    useUIStore.getState().setStatusMessage('Created new project (1920x1080 @ 60fps)');
  };

  const handleOpenProject = async (): Promise<void> => {
    if (!window.slivieApi) return;
    const res = await window.slivieApi.openProjectDialog();
    if (res.canceled) return;
    if (res.error || !res.project) {
      useUIStore
        .getState()
        .setStatusMessage(`Open failed: ${res.error ?? 'Unknown error'}`);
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
    useUIStore
      .getState()
      .setStatusMessage(`Opened ${res.project.meta.name} (${res.format?.toUpperCase()})`);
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
      useUIStore
        .getState()
        .setStatusMessage(`Save failed: ${res.error ?? 'Unknown error'}`);
      return;
    }
    pState.markProjectSaved({
      filePath: res.filePath,
      format: 'slv',
      updatedProject: res.project,
    });
    useUIStore.getState().setStatusMessage(`Saved .slv: ${res.filePath}`);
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
      useUIStore
        .getState()
        .setStatusMessage(`Package save failed: ${res.error ?? 'Unknown error'}`);
      return;
    }
    pState.markProjectSaved({
      filePath: res.filePath,
      format: 'slvz',
      updatedProject: res.project,
    });
    useUIStore
      .getState()
      .setStatusMessage(`Saved self-contained package (.slvz): ${res.filePath}`);
  };

  const handleQuickAddGlassCard = (): void => {
    const id = useProjectStore.getState().addShape({
      primitive: 'roundedRect',
      glassEnabled: true,
      name: 'Liquid Glass Layer',
    });
    useUIStore.getState().selectObjects([id]);
    useUIStore.getState().setActiveTool('select');
  };

  const handleQuickAddContainer = (): void => {
    const id = useProjectStore.getState().addContainer({
      clipContent: true,
      glassEnabled: true,
      name: 'Clip Container',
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
      .setStatusMessage(`Imported ${res.assets.length} media asset(s)`);
  };

  return (
    <header className="slv-top-toolbar" data-testid="top-toolbar">
      {/* Project File Group */}
      <div className="slv-toolbar-group">
        <button
          className="slv-btn"
          onClick={handleNewProject}
          title="New Project"
          data-testid="btn-new-project"
        >
          <FilePlus2 size={14} />
          <span>New</span>
        </button>
        <button
          className="slv-btn"
          onClick={handleOpenProject}
          title="Open Project (.slv / .slvz)"
          data-testid="btn-open-project"
        >
          <FolderOpen size={14} />
          <span>Open</span>
        </button>
        <button
          className="slv-btn"
          onClick={handleSaveSlv}
          disabled={sourceFormat === 'slvz'}
          title={
            sourceFormat === 'slvz'
              ? 'Package (.slvz) cannot be unpacked back to external (.slv) per SPEC §1.3'
              : 'Save External-Reference Project (.slv)'
          }
          data-testid="btn-save-slv"
        >
          <Save size={14} />
          <span>Save{isDirty && sourceFormat !== 'slvz' ? '*' : ''}</span>
        </button>
        <button
          className="slv-btn"
          onClick={handleSavePackageSlvz}
          title="Save as Self-Contained Package (.slvz)"
          data-testid="btn-save-slvz"
        >
          <Archive size={14} />
          <span>Package</span>
        </button>
        <button
          className="slv-btn slv-btn-icon"
          onClick={() => useUIStore.getState().openDialog('projectSettings')}
          title="Project Settings (Resolution / FPS)"
          data-testid="btn-project-settings"
        >
          <Settings size={14} />
        </button>
        {offlineCount > 0 && (
          <button
            className="slv-btn slv-btn-danger"
            onClick={() => useUIStore.getState().openDialog('relinkMedia')}
            title="Some external media files are missing — Click to Relink"
            data-testid="btn-toolbar-relink"
          >
            <AlertTriangle size={13} />
            <span>Offline ({offlineCount})</span>
          </button>
        )}
      </div>

      {/* Undo / Redo */}
      <div className="slv-toolbar-group">
        <button
          className="slv-btn slv-btn-icon"
          disabled={pastCount === 0}
          onClick={() => useProjectStore.getState().undo()}
          title="Undo (Ctrl+Z)"
          data-testid="btn-undo"
        >
          <Undo2 size={14} />
        </button>
        <button
          className="slv-btn slv-btn-icon"
          disabled={futureCount === 0}
          onClick={() => useProjectStore.getState().redo()}
          title="Redo (Ctrl+Y)"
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
          title="Select & Transform Tool (V)"
          data-testid="tool-select"
        >
          <MousePointer size={14} />
        </button>
        <button
          className={`slv-btn slv-btn-icon ${activeTool === 'hand' ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setActiveTool('hand')}
          title="Hand Pan Tool (H)"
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
          title="Add Rounded Rectangle"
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
          title="Add Ellipse"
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
          title="Add Star / Polygon"
          data-testid="btn-add-star"
        >
          <Star size={14} />
        </button>
        <button
          className="slv-btn"
          onClick={handleQuickAddGlassCard}
          title="Add Multi-Layer Liquid Glass Shape"
          data-testid="btn-add-glass"
        >
          <Sparkles size={14} />
          <span>Glass</span>
        </button>
        <button
          className="slv-btn"
          onClick={handleQuickAddContainer}
          title="Add Clipping Container Frame"
          data-testid="btn-add-container"
        >
          <Frame size={14} />
          <span>Container</span>
        </button>
        <button
          className="slv-btn"
          onClick={() => {
            const id = useProjectStore.getState().addText();
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title="Add Kinetic Text Layer"
          data-testid="btn-add-text"
        >
          <Type size={14} />
          <span>Text</span>
        </button>
        <button
          className="slv-btn"
          onClick={() => {
            const id = useProjectStore.getState().addMath();
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title="Add Offline LaTeX Math Equation (MathJax SVG)"
          data-testid="btn-add-math"
        >
          <Sigma size={14} />
          <span>Math</span>
        </button>
        <button
          className="slv-btn"
          onClick={() => {
            const id = useProjectStore.getState().addCode();
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title="Add Syntax-Highlighted Code Block"
          data-testid="btn-add-code"
        >
          <Code2 size={14} />
          <span>Code</span>
        </button>
        <button
          className="slv-btn"
          onClick={() => {
            const id = useProjectStore.getState().addChart();
            useUIStore.getState().selectObjects([id]);
            useUIStore.getState().setActiveTool('select');
          }}
          title="Add Vector Chart (All 9 Types + Mini Table Editor)"
          data-testid="btn-add-chart"
        >
          <BarChart3 size={14} />
          <span>Chart</span>
        </button>
        <button
          className="slv-btn"
          onClick={handleImportImage}
          title="Import Image / Video (MP4, WebM) / 3D Model (.glb, .gltf) / Audio"
          data-testid="btn-import-image"
        >
          <ImagePlus size={14} />
          <span>Media</span>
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
          title="Toggle Vector Vertex & Bezier Handle Editing"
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
          title="3D Gizmo Mode (Unlocks X/Y/Z 3D translation arrows, Rx/Ry/Rz rings & scale handles)"
          data-testid="btn-toggle-3d-gizmo"
        >
          <Box size={14} />
          <span>3D Gizmo</span>
        </button>
      </div>

      <div className="slv-toolbar-group" data-testid="viewport-mode-group">
        {(
          [
            ['camera', 'Camera', Video, 'Camera View (Active Camera Output)'],
            ['free', 'Free 3D', Compass, 'Free View (Orbit 3D Space & Camera Frustums)'],
            ['dual', 'Dual', Columns2, 'Dual View (Camera + Free 3D Side-by-Side)'],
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
              ? 'Re-dock Detached Free 3D View Window'
              : 'Open Dual Free 3D View in Separate Window'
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
          title="Toggle Rulers"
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
          title="Toggle Canvas Grid"
          data-testid="btn-toggle-grid"
        >
          <Grid3X3 size={14} />
        </button>
        <button
          className="slv-btn"
          onClick={() => useUIStore.getState().requestViewportFit()}
          title="Fit Canvas to Viewport"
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
          title="Preview Render Resolution Quality"
          data-testid="select-preview-quality"
        >
          <option value="full">Quality: Full</option>
          <option value="half">Quality: 1/2</option>
          <option value="quarter">Quality: 1/4</option>
        </select>
        <button
          className={`slv-btn ${effectBypass ? 'active' : ''}`}
          onClick={() => useUIStore.getState().toggleEffectBypass()}
          title="Effect Bypass (Temporarily skip heavy Backdrop Blur & Liquid Glass shaders)"
          data-testid="btn-effect-bypass"
        >
          <ZapOff size={14} />
          <span>Bypass</span>
        </button>
      </div>

      {/* Theme Switcher */}
      <div className="slv-toolbar-group">
        <button
          className="slv-btn slv-btn-icon"
          onClick={() => useUIStore.getState().toggleTheme()}
          title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`}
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
    </header>
  );
};
