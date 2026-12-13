import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Box,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Film,
  FolderSearch,
  Frame,
  Image as ImageIcon,
  Layers,
  Lock,
  Play,
  Plus,
  Scissors,
  Sigma,
  Sparkles,
  Spline,
  Trash2,
  Type,
  Unlock,
  Upload,
  Video,
  Volume2,
} from 'lucide-react';
import { PaneHeader } from '@renderer/components/floating/PaneHeader';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import {
  buildAnimationPresetExchange,
  buildBundlePresetExchange,
  buildEasingPresetExchange,
  buildGlassPresetExchange,
  BUILTIN_MATERIAL_PRESETS,
  serializePresetExchangeJson,
} from '@shared/schema/presets';
import {
  AnimationClipPreset,
  EasingPreset,
  SceneObject,
} from '@shared/schema/project';
import {
  BUILTIN_SAMPLE_SCRIPTS,
  SampleScriptDescriptor,
} from '@shared/script/builtinSampleScripts';
import { createScriptRegistrationFromSource } from '@shared/script/scriptEngine';
import { evaluateCameraStateAtTime } from '@renderer/engine/evaluator/TimelineEvaluator';
import { resolveEffectiveObjectSpace } from '@shared/math/math3d';
import { useI18n } from '@renderer/i18n';

export interface LeftPaneProps {
  isFloatingWindow?: boolean;
}

export const LeftPane: React.FC<LeftPaneProps> = ({
  isFloatingWindow = false,
}) => {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);
  const userPresets = useProjectStore((s) => s.userPresets);
  const userEasingPresets = useProjectStore((s) => s.userEasingPresets);
  const userAnimationPresets = useProjectStore((s) => s.userAnimationPresets);

  const [diskSampleScripts, setDiskSampleScripts] = useState<
    SampleScriptDescriptor[]
  >(BUILTIN_SAMPLE_SCRIPTS);

  useEffect(() => {
    if (!window.slivieApi?.listSampleScripts) return;
    let cancelled = false;
    void window.slivieApi.listSampleScripts().then((files) => {
      if (cancelled || !files || files.length === 0) return;
      const merged = new Map<string, SampleScriptDescriptor>();
      for (const b of BUILTIN_SAMPLE_SCRIPTS) {
        merged.set(b.fileName, b);
      }
      for (const f of files) {
        const existing = merged.get(f.fileName);
        const stableId =
          existing?.id ??
          `sample_${f.fileName.replace(/[^a-zA-Z0-9_]/g, '_')}`;
        merged.set(f.fileName, {
          id: stableId,
          fileName: f.fileName,
          sourceCode: f.sourceCode,
          registration: createScriptRegistrationFromSource({
            id: stableId,
            sourceCode: f.sourceCode,
            fallbackName: f.fileName.replace(/(\.slv)?\.js$/i, ''),
            sourcePath: f.filePath,
          }),
        });
      }
      setDiskSampleScripts(Array.from(merged.values()));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const activeTab = useUIStore((s) => s.leftPaneTab);
  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const selectedCameraId = useUIStore((s) => s.selectedCameraId);
  const inspectorFocus = useUIStore((s) => s.inspectorFocus);
  const currentTime = useUIStore((s) => s.currentTime);

  const activeCameraEval = evaluateCameraStateAtTime(project, currentTime);

  const trackIdByObjId = new Map<string, string>();
  for (const clip of Object.values(project.clips)) {
    if (clip.kind === 'object' && !trackIdByObjId.has(clip.objectId)) {
      trackIdByObjId.set(clip.objectId, clip.trackId);
    }
  }

  const animHighlightedObjIds = new Set<string>();
  for (const cid of selectedClipIds) {
    const clip = project.clips[cid];
    if (clip && clip.kind === 'animation') {
      for (const tid of clip.targetObjectIds) {
        animHighlightedObjIds.add(tid);
      }
    }
  }

  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  const childrenByParent = new Map<string | null, SceneObject[]>();
  for (const obj of Object.values(project.objects)) {
    const parentKey =
      obj.parentId && project.objects[obj.parentId] ? obj.parentId : null;
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(obj);
    childrenByParent.set(parentKey, list);
  }

  const handleImportMedia = async (): Promise<void> => {
    if (!window.slivieApi) return;
    const pState = useProjectStore.getState();
    const res = await window.slivieApi.importMediaDialog({
      currentProjectPath: pState.currentFilePath,
    });
    if (res.canceled || !res.assets) return;
    const createdIds = pState.registerImportedAssets(res.assets, false);
    if (createdIds.length > 0) {
      useUIStore.getState().selectObjects([createdIds[0]]);
    }
  };

  const handleImportPresetJson = async (): Promise<void> => {
    if (!window.slivieApi) return;
    const res = await window.slivieApi.importJsonPresetFile();
    if (res.canceled) return;
    if (res.error || !res.jsonContent) {
      useUIStore.getState().setStatusMessage(
        t('status.presetImportFailed', {
          error: res.error ?? t('common.unknownError'),
        }),
      );
      return;
    }
    try {
      const summary = useProjectStore
        .getState()
        .importPresetJsonText(res.jsonContent);
      useUIStore.getState().setStatusMessage(
        t('status.presetImported', {
          material: summary.materialCount,
          easing: summary.easingCount,
          animation: summary.animationCount,
        }),
      );
    } catch (err) {
      useUIStore.getState().setStatusMessage(
        t('status.presetInvalidJson', {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  };

  const handleExportPresetJson = async (
    suggestedName: string,
    jsonContent: string,
  ): Promise<void> => {
    if (!window.slivieApi) return;
    const res = await window.slivieApi.exportJsonPresetFile({
      suggestedName,
      jsonContent,
    });
    if (res.canceled) return;
    if (res.error) {
      useUIStore
        .getState()
        .setStatusMessage(t('status.presetExportFailed', { error: res.error }));
    } else if (res.filePath) {
      useUIStore
        .getState()
        .setStatusMessage(t('status.presetExported', { path: res.filePath }));
    }
  };

  const handleImportScript = async (): Promise<void> => {
    if (!window.slivieApi) return;
    const pState = useProjectStore.getState();
    const res = await window.slivieApi.importScriptDialog({
      currentProjectPath: pState.currentFilePath,
    });
    if (res.canceled || !res.scripts || res.scripts.length === 0) return;
    const loadedNames: string[] = [];
    for (const item of res.scripts) {
      const reg = pState.registerScriptFromSource({
        sourceCode: item.sourceCode,
        fallbackName: item.fileName.replace(/(\.slv)?\.js$/i, ''),
        assetRecord: item.assetRecord,
        status: item.status,
        sourcePath: item.filePath,
      });
      loadedNames.push(reg.name);
    }
    useUIStore
      .getState()
      .setStatusMessage(
        t('status.scriptsLoaded', { names: loadedNames.join(', ') }),
      );
  };

  const renderTreeNodes = (
    parentId: string | null,
    depth: number,
  ): React.ReactNode => {
    const list = childrenByParent.get(parentId) ?? [];
    return list.map((obj) => {
      const isSelected = selectedObjectIds.includes(obj.id);
      const isAnimTargeted = animHighlightedObjIds.has(obj.id);
      const isDropTarget = dropTargetId === obj.id;
      const children = childrenByParent.get(obj.id) ?? [];

      return (
        <div key={obj.id}>
          <div
            className={`slv-tree-item ${isSelected ? 'selected' : ''} ${
              isDropTarget ? 'drop-target' : ''
            }`}
            style={{
              paddingLeft: 6 + depth * 16,
              ...(isAnimTargeted && !isSelected
                ? {
                    borderColor: '#c084fc',
                    background: 'rgba(168, 85, 247, 0.14)',
                  }
                : {}),
            }}
            draggable
            onDragStart={() => setDraggedId(obj.id)}
            onDragEnd={() => {
              setDraggedId(null);
              setDropTargetId(null);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (draggedId && draggedId !== obj.id) {
                setDropTargetId(obj.id);
              }
            }}
            onDragLeave={() => {
              if (dropTargetId === obj.id) setDropTargetId(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (draggedId && draggedId !== obj.id) {
                useProjectStore.getState().reparentObject(draggedId, obj.id);
              }
              setDraggedId(null);
              setDropTargetId(null);
            }}
            onClick={(e) =>
              useUIStore.getState().selectObjects([obj.id], e.shiftKey || e.ctrlKey)
            }
            data-testid={`outliner-item-${obj.id}`}
          >
            {obj.type === 'container' ? (
              <Frame size={13} color="var(--accent)" />
            ) : obj.type === 'image' ? (
              <ImageIcon size={13} />
            ) : obj.type === 'video' ? (
              <Film size={13} color="#f472b6" />
            ) : obj.type === 'model3d' ? (
              <Box size={13} color="#2dd4bf" />
            ) : obj.type === 'text' ? (
              <Type size={13} color="#38bdf8" />
            ) : obj.type === 'math' ? (
              <Sigma size={13} color="#c084fc" />
            ) : obj.type === 'code' ? (
              <Code2 size={13} color="#34d399" />
            ) : obj.type === 'chart' ? (
              <BarChart3 size={13} color="#fbbf24" />
            ) : obj.type === 'shape' && obj.primitive === 'custom' ? (
              <Spline size={13} color="#fb7185" />
            ) : (
              <Layers size={13} />
            )}
            <span
              style={{
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {obj.name}
            </span>
            {isAnimTargeted && (
              <span
                className="slv-badge"
                style={{
                  background: 'rgba(168, 85, 247, 0.28)',
                  color: '#e9d5ff',
                }}
                title={t('left.outliner.targetTitle')}
                data-testid={`outliner-anim-target-${obj.id}`}
              >
                {t('left.outliner.targetBadge')}
              </span>
            )}
            {obj.material.glass.enabled && (
              <span
                className="slv-badge slv-badge-glass"
                title={t('left.outliner.glassTitle')}
              >
                {t('left.outliner.glassBadge')}
              </span>
            )}
            {obj.scriptEffects.some((e) => e.enabled) && (
              <span
                className="slv-badge"
                style={{
                  background: 'rgba(167, 139, 250, 0.22)',
                  color: '#c4b5fd',
                }}
                title={t('left.outliner.scriptTitle')}
                data-testid={`outliner-script-badge-${obj.id}`}
              >
                FX
              </span>
            )}
            {obj.clipContent && (
              <span
                className="slv-badge slv-badge-glass"
                title={t('left.outliner.clipTitle')}
              >
                <Scissors size={9} />
              </span>
            )}
            {resolveEffectiveObjectSpace(
              obj,
              project.objects,
              project,
              trackIdByObjId,
            ) === 'hud' && (
              <span
                className="slv-badge slv-badge-online"
                data-testid={`outliner-hud-badge-${obj.id}`}
              >
                HUD
              </span>
            )}
            <button
              className="slv-btn slv-btn-icon"
              style={{ height: 20, minWidth: 20, padding: 0 }}
              onClick={(e) => {
                e.stopPropagation();
                useProjectStore
                  .getState()
                  .updateObjectMeta(obj.id, { visible: !obj.visible });
              }}
              title={
                obj.visible
                  ? t('left.outliner.hideObj')
                  : t('left.outliner.showObj')
              }
              data-testid={`btn-vis-${obj.id}`}
            >
              {obj.visible ? <Eye size={12} /> : <EyeOff size={12} />}
            </button>
            <button
              className="slv-btn slv-btn-icon"
              style={{ height: 20, minWidth: 20, padding: 0 }}
              onClick={(e) => {
                e.stopPropagation();
                useProjectStore
                  .getState()
                  .updateObjectMeta(obj.id, { locked: !obj.locked });
              }}
              title={
                obj.locked
                  ? t('left.outliner.unlockObj')
                  : t('left.outliner.lockObj')
              }
              data-testid={`btn-lock-${obj.id}`}
            >
              {obj.locked ? <Lock size={12} /> : <Unlock size={12} />}
            </button>
          </div>
          {children.length > 0 && renderTreeNodes(obj.id, depth + 1)}
        </div>
      );
    });
  };

  // Merge userPresets & project presets deduplicated by id
  const customPresetMap = new Map<string, (typeof BUILTIN_MATERIAL_PRESETS)[0]>();
  for (const p of userPresets) {
    if (!p.builtIn) customPresetMap.set(p.id, p);
  }
  for (const p of project.materialPresets) {
    if (!p.builtIn) customPresetMap.set(p.id, p);
  }
  const customPresets = Array.from(customPresetMap.values());

  const easingPresetMap = new Map<string, EasingPreset>();
  for (const p of userEasingPresets) easingPresetMap.set(p.id, p);
  for (const p of project.easingPresets ?? []) easingPresetMap.set(p.id, p);
  const allEasingPresets = Array.from(easingPresetMap.values());

  const animPresetMap = new Map<string, AnimationClipPreset>();
  for (const p of userAnimationPresets) animPresetMap.set(p.id, p);
  for (const p of project.animationPresets ?? []) animPresetMap.set(p.id, p);
  const allAnimPresets = Array.from(animPresetMap.values());

  const selectedClipForPreset =
    selectedClipIds.length > 0 ? project.clips[selectedClipIds[0]] : undefined;
  const selectedAnimClip =
    selectedClipForPreset?.kind === 'animation'
      ? selectedClipForPreset
      : undefined;
  const selectedCamClip =
    selectedClipForPreset?.kind === 'camera'
      ? selectedClipForPreset
      : undefined;

  return (
    <aside
      className="slv-pane"
      style={{ width: '100%', height: '100%' }}
      data-testid="left-pane"
    >
      <PaneHeader
        paneId="left"
        title={t('left.title')}
        isFloatingWindow={isFloatingWindow}
        onCollapse={
          isFloatingWindow
            ? undefined
            : () => useUIStore.getState().setLeftPaneCollapsed(true)
        }
      />

      <div className="slv-tabs">
        <button
          className={`slv-tab ${activeTab === 'outliner' ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setLeftPaneTab('outliner')}
          data-testid="tab-outliner"
        >
          {t('left.tab.outliner', { count: Object.keys(project.objects).length })}
        </button>
        <button
          className={`slv-tab ${activeTab === 'assets' ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setLeftPaneTab('assets')}
          data-testid="tab-assets"
        >
          {t('left.tab.assets', { count: Object.keys(project.assets).length })}
        </button>
        <button
          className={`slv-tab ${activeTab === 'presets' ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setLeftPaneTab('presets')}
          data-testid="tab-presets"
        >
          {t('left.tab.presets')}
        </button>
        <button
          className={`slv-tab ${activeTab === 'scripts' ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setLeftPaneTab('scripts')}
          data-testid="tab-scripts"
        >
          {t('left.tab.scripts')}
        </button>
      </div>

      <div className="slv-pane-body">
        {activeTab === 'outliner' && (
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: 4, minHeight: '100%' }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (draggedId) {
                useProjectStore.getState().reparentObject(draggedId, null);
                setDraggedId(null);
                setDropTargetId(null);
              }
            }}
          >
            <div className="slv-row" style={{ marginBottom: 4 }}>
              <button
                className="slv-btn"
                style={{ flex: 1 }}
                disabled={selectedObjectIds.length === 0}
                onClick={() => {
                  const clones = useProjectStore
                    .getState()
                    .duplicateObjects(selectedObjectIds);
                  if (clones.length > 0) {
                    useUIStore.getState().selectObjects(clones);
                  }
                }}
                data-testid="btn-duplicate-selected"
              >
                <Copy size={12} />
                <span>{t('common.duplicate')}</span>
              </button>
              <button
                className="slv-btn slv-btn-danger"
                style={{ flex: 1 }}
                disabled={selectedObjectIds.length === 0}
                onClick={() => {
                  useProjectStore.getState().deleteObjects(selectedObjectIds);
                  useUIStore.getState().clearSelection();
                }}
                data-testid="btn-delete-selected"
              >
                <Trash2 size={12} />
                <span>{t('common.delete')}</span>
              </button>
            </div>

            {Object.keys(project.objects).length === 0 ? (
              <div
                style={{
                  color: 'var(--text-muted)',
                  textAlign: 'center',
                  padding: '24px 8px',
                }}
              >
                {t('left.outliner.empty')}
              </div>
            ) : (
              renderTreeNodes(null, 0)
            )}

            {/* Cameras Section (SPEC.md §4.3) */}
            <div
              style={{
                marginTop: 10,
                paddingTop: 8,
                borderTop: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
              data-testid="outliner-cameras-section"
            >
              <div className="slv-row">
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: 'var(--text-secondary)',
                  }}
                >
                  {t('left.cameras.title', {
                    count: Object.keys(project.cameras).length,
                  })}
                </span>
                <button
                  className="slv-btn"
                  style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                  onClick={() => {
                    const camId = useProjectStore.getState().addCameraNode();
                    useUIStore.getState().selectCamera(camId);
                  }}
                  title={t('left.cameras.addTitle')}
                  data-testid="btn-outliner-add-camera"
                >
                  <Plus size={11} />
                  <span>{t('left.cameras.add')}</span>
                </button>
              </div>
              {Object.values(project.cameras).map((cam) => {
                const isSelectedCam =
                  inspectorFocus === 'camera' && selectedCameraId === cam.id;
                const isActiveCam = activeCameraEval.activeCameraId === cam.id;
                return (
                  <div
                    key={cam.id}
                    className={`slv-tree-item ${isSelectedCam ? 'selected' : ''}`}
                    onClick={() => useUIStore.getState().selectCamera(cam.id)}
                    data-testid={`outliner-camera-${cam.id}`}
                  >
                    <Video size={13} color={isActiveCam ? 'var(--accent)' : '#a78bfa'} />
                    <span
                      style={{
                        flex: 1,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {cam.name}
                    </span>
                    {isActiveCam && (
                      <span className="slv-badge slv-badge-glass">
                        {t('left.cameras.activeBadge')}
                      </span>
                    )}
                    <button
                      className="slv-btn slv-btn-icon"
                      style={{ height: 20, minWidth: 20, padding: 0 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        const cloneId = useProjectStore
                          .getState()
                          .duplicateCameraNode(cam.id);
                        if (cloneId) {
                          useUIStore.getState().selectCamera(cloneId);
                        }
                      }}
                      title={t('left.cameras.duplicateTitle')}
                      data-testid={`btn-dup-camera-${cam.id}`}
                    >
                      <Copy size={11} />
                    </button>
                    <button
                      className="slv-btn slv-btn-icon"
                      style={{ height: 20, minWidth: 20, padding: 0 }}
                      disabled={Object.keys(project.cameras).length <= 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        useProjectStore.getState().deleteCameraNode(cam.id);
                        if (selectedCameraId === cam.id) {
                          useUIStore.getState().selectCamera(null);
                        }
                      }}
                      title={t('left.cameras.deleteTitle')}
                      data-testid={`btn-del-camera-${cam.id}`}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'assets' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="slv-row">
              <button
                className="slv-btn slv-btn-primary"
                style={{ flex: 1 }}
                onClick={handleImportMedia}
                data-testid="btn-assets-import"
              >
                <Plus size={13} />
                <span>{t('left.assets.import')}</span>
              </button>
              <button
                className="slv-btn"
                onClick={() => useUIStore.getState().openDialog('relinkMedia')}
                title={t('left.assets.relinkTitle')}
                data-testid="btn-open-relink-dialog"
              >
                <FolderSearch size={13} />
                <span>{t('left.assets.relink')}</span>
              </button>
            </div>

            {Object.values(project.assets).length === 0 ? (
              <div
                style={{
                  color: 'var(--text-muted)',
                  textAlign: 'center',
                  padding: '24px 8px',
                }}
              >
                {t('left.assets.empty')}
              </div>
            ) : (
              Object.values(project.assets).map((asset) => {
                const status = assetStatuses[asset.id];
                const isOnline = Boolean(status?.online);
                return (
                  <div
                    key={asset.id}
                    className="slv-section"
                    style={{ marginBottom: 0 }}
                    data-testid={`asset-card-${asset.id}`}
                  >
                    <div className="slv-section-content">
                      <div className="slv-row">
                        <strong
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {asset.name}
                        </strong>
                        <span
                          className={`slv-badge ${
                            isOnline ? 'slv-badge-online' : 'slv-badge-offline'
                          }`}
                          data-testid={`asset-status-${asset.id}`}
                        >
                          {isOnline ? t('common.online') : t('common.mediaOffline')}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: 10.5,
                          color: 'var(--text-secondary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={asset.absolutePath}
                      >
                        {asset.width && asset.height
                          ? `${asset.width}×${asset.height} · `
                          : ''}
                        {asset.duration
                          ? `${asset.duration.toFixed(2)}s · `
                          : ''}
                        {asset.relativePath || asset.absolutePath}
                      </div>
                      <div className="slv-row">
                        {asset.kind === 'image' && (
                          <button
                            className="slv-btn"
                            style={{ flex: 1, height: 24 }}
                            onClick={() => {
                              const id = useProjectStore
                                .getState()
                                .addImageObjectFromAsset(asset.id);
                              if (id) {
                                useUIStore.getState().selectObjects([id]);
                              }
                            }}
                            data-testid={`btn-place-asset-${asset.id}`}
                          >
                            {t('left.assets.placeCanvas')}
                          </button>
                        )}
                        {asset.kind === 'video' && (
                          <button
                            className="slv-btn"
                            style={{ flex: 1, height: 24 }}
                            onClick={() => {
                              const id = useProjectStore
                                .getState()
                                .addVideoObjectFromAsset(asset.id);
                              if (id) {
                                useUIStore.getState().selectObjects([id]);
                              }
                            }}
                            data-testid={`btn-place-video-${asset.id}`}
                          >
                            <Film size={12} />
                            <span>{t('left.assets.placeVideo')}</span>
                          </button>
                        )}
                        {asset.kind === 'model3d' && (
                          <button
                            className="slv-btn"
                            style={{ flex: 1, height: 24 }}
                            onClick={() => {
                              const id = useProjectStore
                                .getState()
                                .addModel3DObjectFromAsset(asset.id);
                              if (id) {
                                useUIStore.getState().selectObjects([id]);
                              }
                            }}
                            data-testid={`btn-place-model3d-${asset.id}`}
                          >
                            <Box size={12} />
                            <span>{t('left.assets.placeModel3d')}</span>
                          </button>
                        )}
                        {asset.kind === 'audio' && (
                          <button
                            className="slv-btn"
                            style={{ flex: 1, height: 24 }}
                            onClick={() => {
                              const cid = useProjectStore
                                .getState()
                                .addAudioClipFromAsset(asset.id, {
                                  startTime: currentTime,
                                });
                              if (cid) {
                                useUIStore.getState().selectClips([cid], true);
                              }
                            }}
                            data-testid={`btn-place-audio-${asset.id}`}
                          >
                            <Volume2 size={12} />
                            <span>{t('left.assets.addTimeline')}</span>
                          </button>
                        )}
                        {!isOnline && (
                          <button
                            className="slv-btn slv-btn-danger"
                            style={{ height: 24 }}
                            onClick={() =>
                              useUIStore.getState().openDialog('relinkMedia')
                            }
                          >
                            {t('left.assets.relink')}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'presets' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {/* JSON Preset Exchange Toolbar (SPEC.md §6.3) */}
            <div className="slv-row" style={{ gap: 4 }}>
              <button
                className="slv-btn slv-btn-primary"
                style={{ flex: 1 }}
                onClick={() => void handleImportPresetJson()}
                data-testid="btn-import-preset-json"
              >
                <Upload size={12} />
                <span>{t('left.presets.importJson')}</span>
              </button>
              <button
                className="slv-btn"
                title={t('left.presets.exportAllTitle')}
                onClick={() => {
                  const json = serializePresetExchangeJson(
                    buildBundlePresetExchange({
                      name: `${project.meta.name} Presets`,
                      materialPresets: customPresets,
                      easingPresets: allEasingPresets,
                      animationPresets: allAnimPresets,
                    }),
                  );
                  void handleExportPresetJson(`${project.meta.name}_bundle`, json);
                }}
                data-testid="btn-export-bundle-json"
              >
                <Download size={12} />
                <span>{t('left.presets.exportAll')}</span>
              </button>
            </div>

            <button
              className="slv-btn"
              disabled={selectedObjectIds.length === 0}
              onClick={() => useUIStore.getState().openDialog('savePreset')}
              data-testid="btn-save-my-preset"
            >
              <Sparkles size={13} />
              <span>{t('left.presets.saveSelected')}</span>
            </button>

            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
              {t('left.presets.builtinGlass')}
            </div>
            {BUILTIN_MATERIAL_PRESETS.map((preset) => (
              <div
                key={preset.id}
                className="slv-row"
                style={{
                  padding: '6px 8px',
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 6,
                  gap: 4,
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{preset.name}</div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                    {t('left.presets.blurRefract', {
                      blur: preset.material.glass.backdropBlur,
                      refract: preset.material.glass.refractionStrength,
                    })}
                  </div>
                </div>
                <button
                  className="slv-btn"
                  disabled={selectedObjectIds.length === 0}
                  onClick={() =>
                    useProjectStore
                      .getState()
                      .applyPresetToObjects(selectedObjectIds, preset.id)
                  }
                  data-testid={`btn-apply-preset-${preset.id}`}
                >
                  {t('common.apply')}
                </button>
                <button
                  className="slv-btn slv-btn-icon"
                  title={t('left.presets.exportGlassTitle')}
                  onClick={() => {
                    const json = serializePresetExchangeJson(
                      buildGlassPresetExchange(preset),
                    );
                    void handleExportPresetJson(preset.name, json);
                  }}
                  data-testid={`btn-export-glass-preset-${preset.id}`}
                >
                  <Download size={12} />
                </button>
              </div>
            ))}

            <div
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: 'var(--text-secondary)',
                marginTop: 4,
              }}
            >
              {t('left.presets.myGlass', { count: customPresets.length })}
            </div>
            {customPresets.length === 0 ? (
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {t('left.presets.myGlassEmpty')}
              </div>
            ) : (
              customPresets.map((preset) => (
                <div
                  key={preset.id}
                  className="slv-row"
                  style={{
                    padding: '6px 8px',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 6,
                    gap: 4,
                  }}
                  data-testid={`custom-preset-${preset.id}`}
                >
                  <div style={{ flex: 1, overflow: 'hidden' }}>
                    <div style={{ fontWeight: 600 }}>{preset.name}</div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                      {t('left.presets.blurRefract', {
                        blur: preset.material.glass.backdropBlur,
                        refract: preset.material.glass.refractionStrength,
                      })}
                    </div>
                  </div>
                  <button
                    className="slv-btn"
                    disabled={selectedObjectIds.length === 0}
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .applyPresetToObjects(selectedObjectIds, preset.id)
                    }
                    data-testid={`btn-apply-preset-${preset.id}`}
                  >
                    {t('common.apply')}
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    title={t('left.presets.exportGlassTitle')}
                    onClick={() => {
                      const json = serializePresetExchangeJson(
                        buildGlassPresetExchange(preset),
                      );
                      void handleExportPresetJson(preset.name, json);
                    }}
                    data-testid={`btn-export-glass-preset-${preset.id}`}
                  >
                    <Download size={12} />
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    onClick={() =>
                      useProjectStore.getState().deleteCustomPreset(preset.id)
                    }
                    title={t('left.presets.deleteGlassTitle')}
                    data-testid={`btn-delete-preset-${preset.id}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))
            )}

            {/* Easing JSON Presets (SPEC.md §6.3) */}
            <div
              className="slv-row"
              style={{
                marginTop: 6,
                paddingTop: 6,
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: 'var(--text-secondary)',
                }}
              >
                {t('left.presets.easingTitle', { count: allEasingPresets.length })}
              </span>
              <button
                className="slv-btn"
                style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                disabled={!selectedAnimClip && !selectedCamClip}
                onClick={() => {
                  const targetEasing = selectedAnimClip
                    ? (selectedAnimClip.channels[0]?.keyframes[
                        selectedAnimClip.channels[0].keyframes.length - 1
                      ]?.easing ?? {
                        preset: 'easeInOut' as const,
                        x1: 0.42,
                        y1: 0,
                        x2: 0.58,
                        y2: 1,
                      })
                    : selectedCamClip?.transitionIn.easing;
                  if (!targetEasing) return;
                  const saved = useProjectStore
                    .getState()
                    .saveCustomEasingPreset(
                      `Easing ${allEasingPresets.length + 1}`,
                      targetEasing,
                    );
                  useUIStore
                    .getState()
                    .setStatusMessage(
                      t('status.easingSaved', { name: saved.name }),
                    );
                }}
                data-testid="btn-save-easing-preset-left"
              >
                <Plus size={11} />
                <span>{t('common.save')}</span>
              </button>
            </div>
            {allEasingPresets.length === 0 ? (
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {t('left.presets.easingEmpty')}
              </div>
            ) : (
              allEasingPresets.map((ep) => (
                <div
                  key={ep.id}
                  className="slv-row"
                  style={{
                    padding: '5px 7px',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 6,
                    gap: 4,
                  }}
                  data-testid={`easing-preset-${ep.id}`}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {ep.name}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                      ({ep.easing.x1.toFixed(2)}, {ep.easing.y1.toFixed(2)},{' '}
                      {ep.easing.x2.toFixed(2)}, {ep.easing.y2.toFixed(2)})
                    </div>
                  </div>
                  <button
                    className="slv-btn"
                    style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                    disabled={!selectedAnimClip && !selectedCamClip}
                    onClick={() => {
                      if (selectedAnimClip) {
                        useProjectStore
                          .getState()
                          .applyEasingToClipOrKeyframe({
                            clipId: selectedAnimClip.id,
                            easing: ep.easing,
                          });
                      } else if (selectedCamClip) {
                        useProjectStore
                          .getState()
                          .updateCameraClip(selectedCamClip.id, {
                            transitionIn: {
                              ...selectedCamClip.transitionIn,
                              easing: ep.easing,
                            },
                          });
                      }
                      useUIStore
                        .getState()
                        .setStatusMessage(
                          t('status.easingApplied', { name: ep.name }),
                        );
                    }}
                    data-testid={`btn-apply-easing-preset-${ep.id}`}
                  >
                    {t('common.apply')}
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 22, minWidth: 22, padding: 0 }}
                    title={t('left.presets.exportEasingTitle')}
                    onClick={() => {
                      const json = serializePresetExchangeJson(
                        buildEasingPresetExchange(ep),
                      );
                      void handleExportPresetJson(ep.name, json);
                    }}
                    data-testid={`btn-export-easing-preset-${ep.id}`}
                  >
                    <Download size={11} />
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 22, minWidth: 22, padding: 0 }}
                    onClick={() =>
                      useProjectStore.getState().deleteCustomEasingPreset(ep.id)
                    }
                    title={t('left.presets.deleteEasingTitle')}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))
            )}

            {/* Animation Clip JSON Presets (SPEC.md §6.3) */}
            <div
              className="slv-row"
              style={{
                marginTop: 6,
                paddingTop: 6,
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: 'var(--text-secondary)',
                }}
              >
                {t('left.presets.animTitle', { count: allAnimPresets.length })}
              </span>
              <button
                className="slv-btn"
                style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                disabled={!selectedAnimClip}
                onClick={() => {
                  if (!selectedAnimClip) return;
                  const saved = useProjectStore
                    .getState()
                    .saveCustomAnimationPreset(
                      selectedAnimClip.name,
                      selectedAnimClip,
                    );
                  useUIStore
                    .getState()
                    .setStatusMessage(
                      t('status.animPresetSaved', { name: saved.name }),
                    );
                }}
                data-testid="btn-save-anim-preset-left"
              >
                <Plus size={11} />
                <span>{t('common.save')}</span>
              </button>
            </div>
            {allAnimPresets.length === 0 ? (
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {t('left.presets.animEmpty')}
              </div>
            ) : (
              allAnimPresets.map((ap) => (
                <div
                  key={ap.id}
                  className="slv-row"
                  style={{
                    padding: '5px 7px',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 6,
                    gap: 4,
                  }}
                  data-testid={`anim-preset-${ap.id}`}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {ap.name}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                      {ap.interpolationMode.toUpperCase()} · {ap.channels.length}ch ·{' '}
                      {ap.duration.toFixed(1)}s
                    </div>
                  </div>
                  <button
                    className="slv-btn"
                    style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                    disabled={selectedObjectIds.length === 0}
                    onClick={() => {
                      const cid = useProjectStore
                        .getState()
                        .applyAnimationPresetToObjects(
                          ap.id,
                          selectedObjectIds,
                          currentTime,
                        );
                      if (cid) {
                        useUIStore.getState().selectClips([cid], true);
                        useUIStore.getState().setExpandedClipId(cid);
                        useUIStore
                          .getState()
                          .setStatusMessage(
                            t('status.animPresetApplied', { name: ap.name }),
                          );
                      }
                    }}
                    data-testid={`btn-apply-anim-preset-${ap.id}`}
                  >
                    {t('common.apply')}
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 22, minWidth: 22, padding: 0 }}
                    title={t('left.presets.exportAnimTitle')}
                    onClick={() => {
                      const json = serializePresetExchangeJson(
                        buildAnimationPresetExchange(ap),
                      );
                      void handleExportPresetJson(ap.name, json);
                    }}
                    data-testid={`btn-export-anim-preset-${ap.id}`}
                  >
                    <Download size={11} />
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 22, minWidth: 22, padding: 0 }}
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .deleteCustomAnimationPreset(ap.id)
                    }
                    title={t('left.presets.deleteAnimTitle')}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'scripts' && (
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
            data-testid="left-scripts-panel"
          >
            <button
              className="slv-btn slv-btn-primary"
              onClick={() => void handleImportScript()}
              data-testid="btn-import-script"
            >
              <Upload size={13} />
              <span>{t('left.scripts.import')}</span>
            </button>

            <div
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: 'var(--text-secondary)',
              }}
            >
              {t('left.scripts.projectTitle', { count: project.scripts.length })}
            </div>
            {project.scripts.length === 0 ? (
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {t('left.scripts.projectEmpty')}
              </div>
            ) : (
              project.scripts.map((scr) => (
                <div
                  key={scr.id}
                  className="slv-section"
                  style={{ marginBottom: 0 }}
                  data-testid={`project-script-card-${scr.id}`}
                >
                  <div className="slv-section-content" style={{ gap: 4 }}>
                    <div className="slv-row">
                      <span
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 5,
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        <FileCode2 size={12} color="#a78bfa" />
                        <strong
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {scr.name}
                        </strong>
                      </span>
                      <span className="slv-badge slv-badge-glass">
                        {t('left.scripts.paramsCount', {
                          count: scr.params.length,
                        })}
                      </span>
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                      {t('left.scripts.targets', {
                        targets: scr.targets.join(', '),
                      })}
                    </div>
                    <div className="slv-row" style={{ gap: 4 }}>
                      <button
                        className="slv-btn"
                        style={{ flex: 1, height: 23, fontSize: 10.5 }}
                        disabled={selectedObjectIds.length === 0}
                        onClick={() => {
                          const ids = useProjectStore
                            .getState()
                            .applyScriptToObjects(selectedObjectIds, scr.id);
                          if (ids.length > 0) {
                            useUIStore.getState().setStatusMessage(
                              t('status.scriptApplied', {
                                name: scr.name,
                                count: ids.length,
                              }),
                            );
                          }
                        }}
                        data-testid={`btn-apply-script-${scr.id}`}
                      >
                        <Play size={11} />
                        <span>{t('left.scripts.applySelected')}</span>
                      </button>
                      <button
                        className="slv-btn slv-btn-icon"
                        style={{ height: 23, minWidth: 23, padding: 0 }}
                        onClick={() =>
                          useProjectStore
                            .getState()
                            .removeScriptRegistration(scr.id)
                        }
                        title={t('left.scripts.removeTitle')}
                        data-testid={`btn-remove-script-${scr.id}`}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}

            <div
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: 'var(--text-secondary)',
                marginTop: 6,
                paddingTop: 6,
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              {t('left.scripts.samplesTitle')}
            </div>
            {diskSampleScripts.map((sample) => {
              const isLoaded = project.scripts.some((s) => s.id === sample.id);
              return (
                <div
                  key={sample.id}
                  className="slv-section"
                  style={{ marginBottom: 0 }}
                  data-testid={`sample-script-card-${sample.id}`}
                >
                  <div className="slv-section-content" style={{ gap: 4 }}>
                    <div className="slv-row">
                      <strong
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          flex: 1,
                        }}
                      >
                        {sample.registration.name}
                      </strong>
                      <span className="slv-badge slv-badge-glass">
                        {t('left.scripts.uiParams', {
                          count: sample.registration.params.length,
                        })}
                      </span>
                    </div>
                    {sample.registration.description && (
                      <div
                        style={{
                          fontSize: 10,
                          color: 'var(--text-secondary)',
                          lineHeight: 1.35,
                        }}
                      >
                        {sample.registration.description}
                      </div>
                    )}
                    <div className="slv-row" style={{ gap: 4 }}>
                      <button
                        className="slv-btn slv-btn-primary"
                        style={{ flex: 1, height: 23, fontSize: 10.5 }}
                        disabled={selectedObjectIds.length === 0}
                        onClick={() => {
                          const store = useProjectStore.getState();
                          const reg = store.registerScriptFromSource({
                            id: sample.id,
                            sourceCode: sample.sourceCode,
                            fallbackName: sample.registration.name,
                            sourcePath: sample.registration.sourcePath,
                          });
                          store.applyScriptToObjects(selectedObjectIds, reg.id);
                          useUIStore.getState().setStatusMessage(
                            t('status.sampleScriptApplied', { name: reg.name }),
                          );
                        }}
                        data-testid={`btn-load-sample-script-${sample.id}`}
                      >
                        <Sparkles size={11} />
                        <span>{t('common.apply')}</span>
                      </button>
                      <button
                        className="slv-btn"
                        style={{ height: 23, padding: '0 7px', fontSize: 10.5 }}
                        disabled={isLoaded}
                        onClick={() => {
                          const reg = useProjectStore
                            .getState()
                            .registerScriptFromSource({
                              id: sample.id,
                              sourceCode: sample.sourceCode,
                              fallbackName: sample.registration.name,
                              sourcePath: sample.registration.sourcePath,
                            });
                          useUIStore.getState().setStatusMessage(
                            t('status.sampleScriptLoaded', { name: reg.name }),
                          );
                        }}
                        data-testid={`btn-register-sample-script-${sample.id}`}
                      >
                        {isLoaded ? t('common.loaded') : t('common.load')}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
