import React, { useState } from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  FolderSearch,
  Frame,
  Image as ImageIcon,
  Layers,
  Lock,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Unlock,
  Volume2,
} from 'lucide-react';
import { PaneHeader } from '@renderer/components/floating/PaneHeader';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { BUILTIN_MATERIAL_PRESETS } from '@shared/schema/presets';
import { SceneObject } from '@shared/schema/project';

export interface LeftPaneProps {
  isFloatingWindow?: boolean;
}

export const LeftPane: React.FC<LeftPaneProps> = ({
  isFloatingWindow = false,
}) => {
  const project = useProjectStore((s) => s.project);
  const assetStatuses = useProjectStore((s) => s.assetStatuses);
  const userPresets = useProjectStore((s) => s.userPresets);

  const activeTab = useUIStore((s) => s.leftPaneTab);
  const selectedObjectIds = useUIStore((s) => s.selectedObjectIds);
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const currentTime = useUIStore((s) => s.currentTime);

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
                title="Targeted by Selected Animation Clip"
                data-testid={`outliner-anim-target-${obj.id}`}
              >
                Target
              </span>
            )}
            {obj.material.glass.enabled && (
              <span className="slv-badge slv-badge-glass" title="Liquid Glass Enabled">
                Glass
              </span>
            )}
            {obj.clipContent && (
              <span
                className="slv-badge slv-badge-glass"
                title="Clip Content Enabled"
              >
                <Scissors size={9} />
              </span>
            )}
            {obj.space === 'hud' && (
              <span className="slv-badge slv-badge-online">HUD</span>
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
              title={obj.visible ? 'Hide Object' : 'Show Object'}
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
              title={obj.locked ? 'Unlock Object' : 'Lock Object'}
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

  // Merge userPresets & project.materialPresets deduplicated by id
  const customPresetMap = new Map<string, (typeof BUILTIN_MATERIAL_PRESETS)[0]>();
  for (const p of userPresets) {
    if (!p.builtIn) customPresetMap.set(p.id, p);
  }
  for (const p of project.materialPresets) {
    if (!p.builtIn) customPresetMap.set(p.id, p);
  }
  const customPresets = Array.from(customPresetMap.values());

  return (
    <aside
      className="slv-pane"
      style={{ width: '100%', height: '100%' }}
      data-testid="left-pane"
    >
      <PaneHeader
        paneId="left"
        title="Assets & Outliner"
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
          Outliner ({Object.keys(project.objects).length})
        </button>
        <button
          className={`slv-tab ${activeTab === 'assets' ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setLeftPaneTab('assets')}
          data-testid="tab-assets"
        >
          Assets ({Object.keys(project.assets).length})
        </button>
        <button
          className={`slv-tab ${activeTab === 'presets' ? 'active' : ''}`}
          onClick={() => useUIStore.getState().setLeftPaneTab('presets')}
          data-testid="tab-presets"
        >
          Presets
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
                <span>Duplicate</span>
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
                <span>Delete</span>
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
                No objects in scene. Use toolbar buttons to add shapes, glass layers, or containers.
              </div>
            ) : (
              renderTreeNodes(null, 0)
            )}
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
                <span>Import Media</span>
              </button>
              <button
                className="slv-btn"
                onClick={() => useUIStore.getState().openDialog('relinkMedia')}
                title="Open Media Relink Dialog"
                data-testid="btn-open-relink-dialog"
              >
                <FolderSearch size={13} />
                <span>Relink</span>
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
                No external media imported yet.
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
                          {isOnline ? 'ONLINE' : 'MEDIA OFFLINE'}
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
                            Place on Canvas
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
                            <span>Add to Timeline</span>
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
                            Relink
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
            <button
              className="slv-btn slv-btn-primary"
              disabled={selectedObjectIds.length === 0}
              onClick={() => useUIStore.getState().openDialog('savePreset')}
              data-testid="btn-save-my-preset"
            >
              <Sparkles size={13} />
              <span>Save Selected as My Preset</span>
            </button>

            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
              Built-in Standard Presets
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
                }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>{preset.name}</div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                    Blur {preset.material.glass.backdropBlur}px · Refract{' '}
                    {preset.material.glass.refractionStrength}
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
                  Apply
                </button>
              </div>
            ))}

            <div
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: 'var(--text-secondary)',
                marginTop: 6,
              }}
            >
              My Presets ({customPresets.length})
            </div>
            {customPresets.length === 0 ? (
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Adjust Liquid Glass parameters in Inspector and click &quot;Save Selected as My Preset&quot; to reuse across projects.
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
                  }}
                  data-testid={`custom-preset-${preset.id}`}
                >
                  <div style={{ flex: 1, overflow: 'hidden' }}>
                    <div style={{ fontWeight: 600 }}>{preset.name}</div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                      Blur {preset.material.glass.backdropBlur}px · Refract{' '}
                      {preset.material.glass.refractionStrength}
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
                    Apply
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    onClick={() =>
                      useProjectStore.getState().deleteCustomPreset(preset.id)
                    }
                    title="Delete Custom Preset"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
