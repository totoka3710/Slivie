import React, { useState } from 'react';
import {
  Box,
  Diamond,
  Film,
  FileCode2,
  Image as ImageIcon,
  Plus,
  RotateCcw,
  Sun,
  Trash2,
} from 'lucide-react';
import { ScrubNumberInput } from '@renderer/components/common/ScrubNumberInput';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import {
  AssetRecord,
  ImageObject,
  Model3DObject,
  SceneObject,
  ScriptParamDefinition,
  ScriptRegistration,
  VideoObject,
} from '@shared/schema/project';
import { BUILTIN_SAMPLE_SCRIPTS } from '@shared/script/builtinSampleScripts';
import { isScriptCompatibleWithObject } from '@shared/script/scriptEngine';

// ============================================================================
// 1. Image Object Advanced Editing (Crop, Corner Radius, Grading + Hue, Chroma Key)
// ============================================================================

export const ImageAdvancedSection: React.FC<{
  selectedObj: ImageObject;
  evaluatedObj: ImageObject;
  asset?: AssetRecord;
  assetStatus?: AssetAvailabilityInfo;
  currentTime: number;
}> = ({ selectedObj, evaluatedObj, asset, assetStatus, currentTime }) => {
  const isOnline = Boolean(assetStatus?.online);

  const addKeyframe = (property: string, value: number | string): void => {
    const cid = useProjectStore
      .getState()
      .keyframeObjectPropertyAtPlayhead(
        selectedObj.id,
        property,
        value,
        currentTime,
      );
    if (cid) {
      useUIStore.getState().setExpandedClipId(cid);
      useUIStore
        .getState()
        .setStatusMessage(
          `Keyframed ${property} at ${currentTime.toFixed(2)}s`,
        );
    }
  };

  return (
    <div className="slv-section" data-testid="section-image-advanced">
      <div className="slv-section-header">
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <ImageIcon size={12} />
          <span>Image Crop, Grading & Chroma Key</span>
        </span>
        <span
          className={`slv-badge ${
            isOnline ? 'slv-badge-online' : 'slv-badge-offline'
          }`}
          data-testid="badge-image-status"
        >
          {isOnline ? 'ONLINE' : 'MEDIA OFFLINE'}
        </span>
      </div>
      <div className="slv-section-content">
        {asset && (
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
            {asset.name}
            {asset.width && asset.height
              ? ` (${asset.width}×${asset.height})`
              : ''}
          </div>
        )}

        {!isOnline && (
          <button
            className="slv-btn slv-btn-danger"
            onClick={() => useUIStore.getState().openDialog('relinkMedia')}
            data-testid="btn-inspector-relink"
          >
            Relink Missing Source File...
          </button>
        )}

        {/* Corner Radius */}
        <ScrubNumberInput
          label="Corner Radius"
          value={evaluatedObj.cornerRadius}
          min={0}
          max={400}
          step={1}
          unit="px"
          onChange={(cornerRadius, tx) =>
            useProjectStore
              .getState()
              .updateImageProps(selectedObj.id, { cornerRadius }, tx)
          }
          testId="scrub-image-corner-radius"
        />

        {/* Crop (Top / Right / Bottom / Left) */}
        <div className="slv-row">
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              color: 'var(--text-secondary)',
            }}
          >
            Crop Trim (%)
          </span>
          <button
            className="slv-btn"
            style={{ height: 20, padding: '0 6px', fontSize: 10 }}
            onClick={() =>
              useProjectStore.getState().updateImageProps(selectedObj.id, {
                crop: { top: 0, right: 0, bottom: 0, left: 0 },
              })
            }
            data-testid="btn-image-reset-crop"
          >
            <RotateCcw size={10} />
            <span>Reset</span>
          </button>
        </div>
        <div className="slv-grid-2">
          <ScrubNumberInput
            label="Top"
            value={Math.round(evaluatedObj.crop.top * 1000) / 10}
            min={0}
            max={49}
            step={1}
            decimals={1}
            unit="%"
            onChange={(pct, tx) =>
              useProjectStore
                .getState()
                .updateImageProps(
                  selectedObj.id,
                  { crop: { top: pct / 100 } },
                  tx,
                )
            }
            testId="scrub-image-crop-top"
          />
          <ScrubNumberInput
            label="Bottom"
            value={Math.round(evaluatedObj.crop.bottom * 1000) / 10}
            min={0}
            max={49}
            step={1}
            decimals={1}
            unit="%"
            onChange={(pct, tx) =>
              useProjectStore
                .getState()
                .updateImageProps(
                  selectedObj.id,
                  { crop: { bottom: pct / 100 } },
                  tx,
                )
            }
            testId="scrub-image-crop-bottom"
          />
          <ScrubNumberInput
            label="Left"
            value={Math.round(evaluatedObj.crop.left * 1000) / 10}
            min={0}
            max={49}
            step={1}
            decimals={1}
            unit="%"
            onChange={(pct, tx) =>
              useProjectStore
                .getState()
                .updateImageProps(
                  selectedObj.id,
                  { crop: { left: pct / 100 } },
                  tx,
                )
            }
            testId="scrub-image-crop-left"
          />
          <ScrubNumberInput
            label="Right"
            value={Math.round(evaluatedObj.crop.right * 1000) / 10}
            min={0}
            max={49}
            step={1}
            decimals={1}
            unit="%"
            onChange={(pct, tx) =>
              useProjectStore
                .getState()
                .updateImageProps(
                  selectedObj.id,
                  { crop: { right: pct / 100 } },
                  tx,
                )
            }
            testId="scrub-image-crop-right"
          />
        </div>

        {/* Color Grading (Brightness, Contrast, Saturation, Hue, Monochrome) */}
        <div className="slv-row" style={{ marginTop: 2 }}>
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              color: 'var(--text-secondary)',
            }}
          >
            Color Grading (Keyframable)
          </span>
          <button
            className="slv-btn"
            style={{ height: 20, padding: '0 6px', fontSize: 10 }}
            onClick={() =>
              useProjectStore.getState().updateImageProps(selectedObj.id, {
                grading: {
                  brightness: 0,
                  contrast: 1,
                  saturation: 1,
                  hue: 0,
                  grayscale: 0,
                },
              })
            }
            data-testid="btn-image-reset-grading"
          >
            <RotateCcw size={10} />
            <span>Reset</span>
          </button>
        </div>

        <div className="slv-row" style={{ gap: 4 }}>
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label="Bright"
              value={evaluatedObj.grading.brightness}
              min={-1}
              max={1}
              step={0.02}
              decimals={2}
              onChange={(brightness, tx) =>
                useProjectStore
                  .getState()
                  .updateImageProps(selectedObj.id, { brightness }, tx)
              }
              testId="scrub-image-brightness"
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title="Keyframe Brightness at Playhead"
            onClick={() =>
              addKeyframe('grading.brightness', evaluatedObj.grading.brightness)
            }
            data-testid="btn-kf-image-brightness"
          >
            <Diamond size={10} />
          </button>
        </div>

        <div className="slv-row" style={{ gap: 4 }}>
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label="Contrast"
              value={evaluatedObj.grading.contrast}
              min={0}
              max={3}
              step={0.02}
              decimals={2}
              onChange={(contrast, tx) =>
                useProjectStore
                  .getState()
                  .updateImageProps(selectedObj.id, { contrast }, tx)
              }
              testId="scrub-image-contrast"
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title="Keyframe Contrast at Playhead"
            onClick={() =>
              addKeyframe('grading.contrast', evaluatedObj.grading.contrast)
            }
            data-testid="btn-kf-image-contrast"
          >
            <Diamond size={10} />
          </button>
        </div>

        <div className="slv-row" style={{ gap: 4 }}>
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label="Saturation"
              value={evaluatedObj.grading.saturation}
              min={0}
              max={3}
              step={0.02}
              decimals={2}
              onChange={(saturation, tx) =>
                useProjectStore
                  .getState()
                  .updateImageProps(selectedObj.id, { saturation }, tx)
              }
              testId="scrub-image-saturation"
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title="Keyframe Saturation at Playhead"
            onClick={() =>
              addKeyframe('grading.saturation', evaluatedObj.grading.saturation)
            }
            data-testid="btn-kf-image-saturation"
          >
            <Diamond size={10} />
          </button>
        </div>

        <div className="slv-row" style={{ gap: 4 }}>
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label="Hue"
              value={evaluatedObj.grading.hue}
              min={-180}
              max={180}
              step={2}
              decimals={0}
              unit="°"
              onChange={(hue, tx) =>
                useProjectStore
                  .getState()
                  .updateImageProps(selectedObj.id, { hue }, tx)
              }
              testId="scrub-image-hue"
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title="Keyframe Hue Shift at Playhead"
            onClick={() => addKeyframe('grading.hue', evaluatedObj.grading.hue)}
            data-testid="btn-kf-image-hue"
          >
            <Diamond size={10} />
          </button>
        </div>

        <div className="slv-row" style={{ gap: 4 }}>
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label="Monochrome"
              value={Math.round(evaluatedObj.grading.grayscale * 100)}
              min={0}
              max={100}
              step={1}
              decimals={0}
              unit="%"
              onChange={(pct, tx) =>
                useProjectStore
                  .getState()
                  .updateImageProps(
                    selectedObj.id,
                    { grayscale: pct / 100 },
                    tx,
                  )
              }
              testId="scrub-image-grayscale"
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title="Keyframe Monochrome at Playhead"
            onClick={() =>
              addKeyframe('grading.grayscale', evaluatedObj.grading.grayscale)
            }
            data-testid="btn-kf-image-grayscale"
          >
            <Diamond size={10} />
          </button>
        </div>

        {/* Chroma Key (Specific Color Transparency) */}
        <div
          style={{
            marginTop: 4,
            paddingTop: 6,
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <label className="slv-row" style={{ cursor: 'pointer' }}>
            <span style={{ fontWeight: 600 }}>Chroma Key (特定色透過)</span>
            <input
              type="checkbox"
              checked={selectedObj.chromaKey.enabled}
              onChange={(e) =>
                useProjectStore.getState().updateImageProps(selectedObj.id, {
                  chromaKey: { enabled: e.target.checked },
                })
              }
              data-testid="checkbox-image-chromakey-enabled"
            />
          </label>

          {selectedObj.chromaKey.enabled && (
            <>
              <div className="slv-row">
                <span>Key Color</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="color"
                    value={evaluatedObj.chromaKey.color}
                    onChange={(e) =>
                      useProjectStore
                        .getState()
                        .updateImageProps(
                          selectedObj.id,
                          { chromaKey: { color: e.target.value } },
                          'img_chromakey_color',
                        )
                    }
                    data-testid="input-image-chromakey-color"
                  />
                  <span
                    style={{
                      fontSize: 10.5,
                      fontFamily: 'monospace',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {evaluatedObj.chromaKey.color.toUpperCase()}
                  </span>
                </div>
              </div>
              <div className="slv-row" style={{ gap: 4 }}>
                <div style={{ flex: 1 }}>
                  <ScrubNumberInput
                    label="Tolerance"
                    value={Math.round(evaluatedObj.chromaKey.tolerance * 100)}
                    min={0}
                    max={100}
                    step={1}
                    decimals={0}
                    unit="%"
                    onChange={(pct, tx) =>
                      useProjectStore
                        .getState()
                        .updateImageProps(
                          selectedObj.id,
                          { chromaKey: { tolerance: pct / 100 } },
                          tx,
                        )
                    }
                    testId="scrub-image-chromakey-tolerance"
                  />
                </div>
                <button
                  className="slv-btn slv-btn-icon"
                  style={{ height: 24, minWidth: 24 }}
                  title="Keyframe Chroma Key Tolerance"
                  onClick={() =>
                    addKeyframe(
                      'chromaKey.tolerance',
                      evaluatedObj.chromaKey.tolerance,
                    )
                  }
                  data-testid="btn-kf-image-chromakey-tolerance"
                >
                  <Diamond size={10} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. Video Object Inspector (Trimming, Loop, Mute, Volume, Speed, Corner Radius)
// ============================================================================

export const VideoAdvancedSection: React.FC<{
  selectedObj: VideoObject;
  evaluatedObj: VideoObject;
  asset?: AssetRecord;
  assetStatus?: AssetAvailabilityInfo;
}> = ({ selectedObj, evaluatedObj, asset, assetStatus }) => {
  const isOnline = Boolean(assetStatus?.online);

  return (
    <div className="slv-section" data-testid="section-video-advanced">
      <div className="slv-section-header">
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Film size={12} color="#f472b6" />
          <span>Video Playback & Trim</span>
        </span>
        <span
          className={`slv-badge ${
            isOnline ? 'slv-badge-online' : 'slv-badge-offline'
          }`}
          data-testid="badge-video-status"
        >
          {isOnline ? 'ONLINE' : 'MEDIA OFFLINE'}
        </span>
      </div>
      <div className="slv-section-content">
        {asset && (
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
            {asset.name}
            {asset.duration ? ` · ${asset.duration.toFixed(2)}s` : ''}
          </div>
        )}

        {!isOnline && (
          <button
            className="slv-btn slv-btn-danger"
            onClick={() => useUIStore.getState().openDialog('relinkMedia')}
            data-testid="btn-inspector-relink-video"
          >
            Relink Missing Video File...
          </button>
        )}

        <div className="slv-grid-2">
          <ScrubNumberInput
            label="Trim In"
            value={selectedObj.trimIn}
            min={0}
            max={3600}
            step={0.05}
            decimals={2}
            unit="s"
            onChange={(trimIn, tx) =>
              useProjectStore
                .getState()
                .updateVideoProps(selectedObj.id, { trimIn }, tx)
            }
            testId="scrub-video-trim-in"
          />
          <ScrubNumberInput
            label="Trim Out"
            value={selectedObj.trimOut}
            min={0}
            max={3600}
            step={0.05}
            decimals={2}
            unit="s"
            onChange={(trimOut, tx) =>
              useProjectStore
                .getState()
                .updateVideoProps(selectedObj.id, { trimOut }, tx)
            }
            testId="scrub-video-trim-out"
          />
        </div>
        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
          Set Trim Out to 0.00s to play until the end of the source video.
        </div>

        <div className="slv-grid-2">
          <ScrubNumberInput
            label="Speed"
            value={evaluatedObj.playbackRate}
            min={0.1}
            max={4}
            step={0.05}
            decimals={2}
            unit="x"
            onChange={(playbackRate, tx) =>
              useProjectStore
                .getState()
                .updateVideoProps(selectedObj.id, { playbackRate }, tx)
            }
            testId="scrub-video-rate"
          />
          <ScrubNumberInput
            label="Volume"
            value={Math.round(evaluatedObj.volume * 100)}
            min={0}
            max={100}
            step={1}
            decimals={0}
            unit="%"
            onChange={(pct, tx) =>
              useProjectStore
                .getState()
                .updateVideoProps(selectedObj.id, { volume: pct / 100 }, tx)
            }
            testId="scrub-video-volume"
          />
        </div>

        <label className="slv-row" style={{ cursor: 'pointer' }}>
          <span>Loop Video Playback</span>
          <input
            type="checkbox"
            checked={selectedObj.loop}
            onChange={(e) =>
              useProjectStore
                .getState()
                .updateVideoProps(selectedObj.id, { loop: e.target.checked })
            }
            data-testid="checkbox-video-loop"
          />
        </label>

        <label className="slv-row" style={{ cursor: 'pointer' }}>
          <span>Mute Video Audio</span>
          <input
            type="checkbox"
            checked={selectedObj.muted}
            onChange={(e) =>
              useProjectStore
                .getState()
                .updateVideoProps(selectedObj.id, { muted: e.target.checked })
            }
            data-testid="checkbox-video-muted"
          />
        </label>

        <ScrubNumberInput
          label="Corner Radius"
          value={evaluatedObj.cornerRadius}
          min={0}
          max={400}
          step={1}
          unit="px"
          onChange={(cornerRadius, tx) =>
            useProjectStore
              .getState()
              .updateVideoProps(selectedObj.id, { cornerRadius }, tx)
          }
          testId="scrub-video-corner-radius"
        />
      </div>
    </div>
  );
};

// ============================================================================
// 3. 3D Model (.glb / .gltf) Inspector & Keyframable Lighting
// ============================================================================

export const Model3DAdvancedSection: React.FC<{
  selectedObj: Model3DObject;
  evaluatedObj: Model3DObject;
  asset?: AssetRecord;
  assetStatus?: AssetAvailabilityInfo;
  currentTime: number;
}> = ({ selectedObj, evaluatedObj, asset, assetStatus, currentTime }) => {
  const isOnline = Boolean(assetStatus?.online);

  const addKeyframe = (property: string, value: number | string): void => {
    const cid = useProjectStore
      .getState()
      .keyframeObjectPropertyAtPlayhead(
        selectedObj.id,
        property,
        value,
        currentTime,
      );
    if (cid) {
      useUIStore.getState().setExpandedClipId(cid);
      useUIStore
        .getState()
        .setStatusMessage(
          `Keyframed ${property} at ${currentTime.toFixed(2)}s`,
        );
    }
  };

  return (
    <div className="slv-section" data-testid="section-model3d-advanced">
      <div className="slv-section-header">
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Box size={12} color="#2dd4bf" />
          <span>3D Model (.glb / .gltf) & Lighting</span>
        </span>
        <span
          className={`slv-badge ${
            isOnline ? 'slv-badge-online' : 'slv-badge-offline'
          }`}
          data-testid="badge-model3d-status"
        >
          {isOnline ? 'ONLINE' : 'MEDIA OFFLINE'}
        </span>
      </div>
      <div className="slv-section-content">
        {asset && (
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
            {asset.name}
          </div>
        )}

        {!isOnline && (
          <button
            className="slv-btn slv-btn-danger"
            onClick={() => useUIStore.getState().openDialog('relinkMedia')}
            data-testid="btn-inspector-relink-model3d"
          >
            Relink Missing 3D Model...
          </button>
        )}

        <div className="slv-row">
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              color: 'var(--text-secondary)',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Sun size={11} />
            <span>Ambient Light</span>
          </span>
          <button
            className="slv-btn"
            style={{ height: 20, padding: '0 6px', fontSize: 10 }}
            onClick={() =>
              useProjectStore.getState().updateModel3DLighting(selectedObj.id, {
                ambientColor: '#ffffff',
                ambientIntensity: 0.35,
                directionalColor: '#ffffff',
                directionalIntensity: 1.15,
                lightAzimuth: 35,
                lightElevation: 35,
              })
            }
            data-testid="btn-model3d-reset-lighting"
          >
            <RotateCcw size={10} />
            <span>Reset</span>
          </button>
        </div>

        <div className="slv-row" style={{ gap: 4 }}>
          <input
            type="color"
            value={evaluatedObj.lighting.ambientColor}
            onChange={(e) =>
              useProjectStore
                .getState()
                .updateModel3DLighting(
                  selectedObj.id,
                  { ambientColor: e.target.value },
                  'm3d_amb_col',
                )
            }
            data-testid="input-model3d-ambient-color"
          />
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label="Ambient"
              value={evaluatedObj.lighting.ambientIntensity}
              min={0}
              max={5}
              step={0.05}
              decimals={2}
              onChange={(ambientIntensity, tx) =>
                useProjectStore
                  .getState()
                  .updateModel3DLighting(
                    selectedObj.id,
                    { ambientIntensity },
                    tx,
                  )
              }
              testId="scrub-model3d-ambient-intensity"
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title="Keyframe Ambient Intensity"
            onClick={() =>
              addKeyframe(
                'lighting.ambientIntensity',
                evaluatedObj.lighting.ambientIntensity,
              )
            }
            data-testid="btn-kf-model3d-ambient-intensity"
          >
            <Diamond size={10} />
          </button>
        </div>

        <div
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
          }}
        >
          Directional Key Light (Keyframable)
        </div>

        <div className="slv-row" style={{ gap: 4 }}>
          <input
            type="color"
            value={evaluatedObj.lighting.directionalColor}
            onChange={(e) =>
              useProjectStore
                .getState()
                .updateModel3DLighting(
                  selectedObj.id,
                  { directionalColor: e.target.value },
                  'm3d_dir_col',
                )
            }
            data-testid="input-model3d-dir-color"
          />
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label="Dir Int"
              value={evaluatedObj.lighting.directionalIntensity}
              min={0}
              max={5}
              step={0.05}
              decimals={2}
              onChange={(directionalIntensity, tx) =>
                useProjectStore
                  .getState()
                  .updateModel3DLighting(
                    selectedObj.id,
                    { directionalIntensity },
                    tx,
                  )
              }
              testId="scrub-model3d-dir-intensity"
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title="Keyframe Directional Intensity"
            onClick={() =>
              addKeyframe(
                'lighting.directionalIntensity',
                evaluatedObj.lighting.directionalIntensity,
              )
            }
            data-testid="btn-kf-model3d-dir-intensity"
          >
            <Diamond size={10} />
          </button>
        </div>

        <div className="slv-row" style={{ gap: 4 }}>
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label="Azimuth"
              value={evaluatedObj.lighting.lightAzimuth}
              min={-360}
              max={360}
              step={2}
              decimals={0}
              unit="°"
              onChange={(lightAzimuth, tx) =>
                useProjectStore
                  .getState()
                  .updateModel3DLighting(selectedObj.id, { lightAzimuth }, tx)
              }
              testId="scrub-model3d-light-azimuth"
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title="Keyframe Light Azimuth"
            onClick={() =>
              addKeyframe(
                'lighting.lightAzimuth',
                evaluatedObj.lighting.lightAzimuth,
              )
            }
            data-testid="btn-kf-model3d-light-azimuth"
          >
            <Diamond size={10} />
          </button>
        </div>

        <div className="slv-row" style={{ gap: 4 }}>
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label="Elevation"
              value={evaluatedObj.lighting.lightElevation}
              min={-90}
              max={90}
              step={2}
              decimals={0}
              unit="°"
              onChange={(lightElevation, tx) =>
                useProjectStore
                  .getState()
                  .updateModel3DLighting(
                    selectedObj.id,
                    { lightElevation },
                    tx,
                  )
              }
              testId="scrub-model3d-light-elevation"
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title="Keyframe Light Elevation"
            onClick={() =>
              addKeyframe(
                'lighting.lightElevation',
                evaluatedObj.lighting.lightElevation,
              )
            }
            data-testid="btn-kf-model3d-light-elevation"
          >
            <Diamond size={10} />
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 4. External Script Extension Auto-Generated Inspector UI (Level 2 SPEC §6.3)
// ============================================================================

export const ScriptEffectsInspectorSection: React.FC<{
  selectedObj: SceneObject;
  evaluatedObj: SceneObject;
  scripts: ScriptRegistration[];
  scriptErrors: Record<string, string>;
  currentTime: number;
}> = ({ selectedObj, evaluatedObj, scripts, scriptErrors, currentTime }) => {
  const [selectedChoice, setSelectedChoice] = useState<string>(
    scripts[0]?.id
      ? `project:${scripts[0].id}`
      : `sample:${BUILTIN_SAMPLE_SCRIPTS[0].id}`,
  );

  const scriptById = new Map<string, ScriptRegistration>();
  for (const s of scripts) scriptById.set(s.id, s);

  const handleAttachSelected = (): void => {
    const store = useProjectStore.getState();
    let scriptId = '';
    if (selectedChoice.startsWith('project:')) {
      scriptId = selectedChoice.slice('project:'.length);
    } else if (selectedChoice.startsWith('sample:')) {
      const sampleId = selectedChoice.slice('sample:'.length);
      const sample = BUILTIN_SAMPLE_SCRIPTS.find((s) => s.id === sampleId);
      if (!sample) return;
      const reg = store.registerScriptFromSource({
        id: sample.id,
        sourceCode: sample.sourceCode,
        fallbackName: sample.registration.name,
        sourcePath: sample.registration.sourcePath,
      });
      scriptId = reg.id;
    }
    if (!scriptId) return;
    store.applyScriptToObjects([selectedObj.id], scriptId);
    useUIStore
      .getState()
      .setStatusMessage(`Applied script effect to ${selectedObj.name}`);
  };

  const renderParamControl = (
    effectId: string,
    paramDef: ScriptParamDefinition,
    liveValue: number | boolean | string,
  ): React.ReactNode => {
    const propPath = `scriptEffects.${effectId}.params.${paramDef.key}`;
    const onKeyframe = (): void => {
      if (typeof liveValue === 'boolean') return;
      const cid = useProjectStore
        .getState()
        .keyframeObjectPropertyAtPlayhead(
          selectedObj.id,
          propPath,
          liveValue,
          currentTime,
        );
      if (cid) {
        useUIStore.getState().setExpandedClipId(cid);
        useUIStore
          .getState()
          .setStatusMessage(
            `Keyframed script param "${paramDef.label}" at ${currentTime.toFixed(2)}s`,
          );
      }
    };

    if (paramDef.control === 'slider') {
      const numVal =
        typeof liveValue === 'number'
          ? liveValue
          : Number(paramDef.defaultValue) || 0;
      const min = paramDef.min ?? 0;
      const max = paramDef.max ?? 100;
      const step = paramDef.step ?? 1;
      const decimals = step < 1 ? (step < 0.1 ? 2 : 1) : 0;
      return (
        <div
          key={paramDef.key}
          style={{ display: 'flex', flexDirection: 'column', gap: 3 }}
          data-testid={`script-param-row-${effectId}-${paramDef.key}`}
        >
          <div className="slv-row" style={{ gap: 4 }}>
            <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {paramDef.label}
            </span>
            <button
              className="slv-btn slv-btn-icon"
              style={{ height: 20, minWidth: 20, padding: 0 }}
              title={`Keyframe ${paramDef.label}`}
              onClick={onKeyframe}
              data-testid={`btn-kf-script-${effectId}-${paramDef.key}`}
            >
              <Diamond size={10} />
            </button>
          </div>
          <div className="slv-row" style={{ gap: 6 }}>
            <input
              type="range"
              style={{ flex: 1 }}
              min={min}
              max={max}
              step={step}
              value={numVal}
              onChange={(e) =>
                useProjectStore
                  .getState()
                  .updateScriptEffectParam(
                    selectedObj.id,
                    effectId,
                    paramDef.key,
                    Number(e.target.value),
                    `scr_${effectId}_${paramDef.key}`,
                  )
              }
              data-testid={`script-param-slider-${effectId}-${paramDef.key}`}
            />
            <div style={{ width: 88 }}>
              <ScrubNumberInput
                label=""
                value={numVal}
                min={min}
                max={max}
                step={step}
                decimals={decimals}
                onChange={(v, tx) =>
                  useProjectStore
                    .getState()
                    .updateScriptEffectParam(
                      selectedObj.id,
                      effectId,
                      paramDef.key,
                      v,
                      tx,
                    )
                }
                testId={`script-param-num-${effectId}-${paramDef.key}`}
              />
            </div>
          </div>
        </div>
      );
    }

    if (paramDef.control === 'number') {
      const numVal =
        typeof liveValue === 'number'
          ? liveValue
          : Number(paramDef.defaultValue) || 0;
      const step = paramDef.step ?? 0.1;
      const decimals = step < 1 ? (step < 0.1 ? 2 : 1) : 0;
      return (
        <div
          key={paramDef.key}
          className="slv-row"
          style={{ gap: 4 }}
          data-testid={`script-param-row-${effectId}-${paramDef.key}`}
        >
          <div style={{ flex: 1 }}>
            <ScrubNumberInput
              label={paramDef.label}
              value={numVal}
              min={paramDef.min}
              max={paramDef.max}
              step={step}
              decimals={decimals}
              onChange={(v, tx) =>
                useProjectStore
                  .getState()
                  .updateScriptEffectParam(
                    selectedObj.id,
                    effectId,
                    paramDef.key,
                    v,
                    tx,
                  )
              }
              testId={`script-param-num-${effectId}-${paramDef.key}`}
            />
          </div>
          <button
            className="slv-btn slv-btn-icon"
            style={{ height: 24, minWidth: 24 }}
            title={`Keyframe ${paramDef.label}`}
            onClick={onKeyframe}
            data-testid={`btn-kf-script-${effectId}-${paramDef.key}`}
          >
            <Diamond size={10} />
          </button>
        </div>
      );
    }

    if (paramDef.control === 'checkbox') {
      const checked = Boolean(liveValue);
      return (
        <label
          key={paramDef.key}
          className="slv-row"
          style={{ cursor: 'pointer' }}
          data-testid={`script-param-row-${effectId}-${paramDef.key}`}
        >
          <span>{paramDef.label}</span>
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) =>
              useProjectStore
                .getState()
                .updateScriptEffectParam(
                  selectedObj.id,
                  effectId,
                  paramDef.key,
                  e.target.checked,
                )
            }
            data-testid={`script-param-checkbox-${effectId}-${paramDef.key}`}
          />
        </label>
      );
    }

    if (paramDef.control === 'color') {
      const colVal =
        typeof liveValue === 'string' && liveValue.startsWith('#')
          ? liveValue
          : String(paramDef.defaultValue || '#38bdf8');
      return (
        <div
          key={paramDef.key}
          className="slv-row"
          style={{ gap: 4 }}
          data-testid={`script-param-row-${effectId}-${paramDef.key}`}
        >
          <span>{paramDef.label}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <input
              type="color"
              value={colVal}
              onChange={(e) =>
                useProjectStore
                  .getState()
                  .updateScriptEffectParam(
                    selectedObj.id,
                    effectId,
                    paramDef.key,
                    e.target.value,
                    `scr_col_${effectId}_${paramDef.key}`,
                  )
              }
              data-testid={`script-param-color-${effectId}-${paramDef.key}`}
            />
            <span
              style={{
                fontSize: 10,
                fontFamily: 'monospace',
                color: 'var(--text-secondary)',
              }}
            >
              {colVal.toUpperCase()}
            </span>
            <button
              className="slv-btn slv-btn-icon"
              style={{ height: 22, minWidth: 22, padding: 0 }}
              title={`Keyframe ${paramDef.label}`}
              onClick={onKeyframe}
              data-testid={`btn-kf-script-${effectId}-${paramDef.key}`}
            >
              <Diamond size={10} />
            </button>
          </div>
        </div>
      );
    }

    // select
    const opts = paramDef.options ?? [];
    const strVal = String(liveValue ?? paramDef.defaultValue ?? '');
    return (
      <div
        key={paramDef.key}
        className="slv-row"
        data-testid={`script-param-row-${effectId}-${paramDef.key}`}
      >
        <span>{paramDef.label}</span>
        <select
          className="slv-select"
          value={strVal}
          onChange={(e) =>
            useProjectStore
              .getState()
              .updateScriptEffectParam(
                selectedObj.id,
                effectId,
                paramDef.key,
                e.target.value,
              )
          }
          data-testid={`script-param-select-${effectId}-${paramDef.key}`}
        >
          {opts.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  };

  return (
    <div className="slv-section" data-testid="section-script-effects">
      <div className="slv-section-header">
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <FileCode2 size={12} color="#a78bfa" />
          <span>Script Effects ({selectedObj.scriptEffects.length})</span>
        </span>
        <span className="slv-badge slv-badge-glass">LVL 2</span>
      </div>
      <div className="slv-section-content">
        <div className="slv-row" style={{ gap: 4 }}>
          <select
            className="slv-select"
            style={{ flex: 1, minWidth: 0 }}
            value={selectedChoice}
            onChange={(e) => setSelectedChoice(e.target.value)}
            data-testid="select-add-script-effect"
          >
            {scripts.length > 0 && (
              <optgroup label="Loaded Project Scripts">
                {scripts.map((s) => (
                  <option key={s.id} value={`project:${s.id}`}>
                    {s.name}
                    {isScriptCompatibleWithObject(s, selectedObj.type)
                      ? ''
                      : ' (target mismatch)'}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Standard Sample Scripts">
              {BUILTIN_SAMPLE_SCRIPTS.map((s) => (
                <option key={s.id} value={`sample:${s.id}`}>
                  ★ {s.registration.name}
                </option>
              ))}
            </optgroup>
          </select>
          <button
            className="slv-btn slv-btn-primary"
            style={{ height: 26, padding: '0 8px' }}
            onClick={handleAttachSelected}
            data-testid="btn-add-script-effect"
          >
            <Plus size={12} />
            <span>Add</span>
          </button>
        </div>

        {selectedObj.scriptEffects.length === 0 ? (
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            Attach an external @slivie-script to generate custom animated
            parameter controls automatically.
          </div>
        ) : (
          selectedObj.scriptEffects.map((eff) => {
            const scriptDef = scriptById.get(eff.scriptId);
            const liveEff =
              evaluatedObj.scriptEffects.find((e) => e.id === eff.id) ?? eff;
            const errMsg = scriptErrors[`${selectedObj.id}:${eff.id}`];

            return (
              <div
                key={eff.id}
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 6,
                  padding: 7,
                  background: 'var(--bg-pane)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
                data-testid={`script-effect-card-${eff.id}`}
              >
                <div className="slv-row">
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                      cursor: 'pointer',
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={eff.enabled}
                      onChange={(e) =>
                        useProjectStore
                          .getState()
                          .updateScriptEffectEnabled(
                            selectedObj.id,
                            eff.id,
                            e.target.checked,
                          )
                      }
                      data-testid={`checkbox-script-enabled-${eff.id}`}
                    />
                    <strong
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {scriptDef?.name ?? eff.scriptId}
                    </strong>
                  </label>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 20, minWidth: 20, padding: 0 }}
                    title="Reset Script Parameters to Defaults"
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .resetScriptEffectParams(selectedObj.id, eff.id)
                    }
                    data-testid={`btn-script-reset-${eff.id}`}
                  >
                    <RotateCcw size={10} />
                  </button>
                  <button
                    className="slv-btn slv-btn-icon"
                    style={{ height: 20, minWidth: 20, padding: 0 }}
                    title="Remove Script Effect"
                    onClick={() =>
                      useProjectStore
                        .getState()
                        .removeScriptEffectFromObject(selectedObj.id, eff.id)
                    }
                    data-testid={`btn-script-remove-${eff.id}`}
                  >
                    <Trash2 size={10} />
                  </button>
                </div>

                {errMsg && (
                  <div
                    style={{
                      fontSize: 10.5,
                      color: 'var(--danger)',
                      background: 'var(--danger-soft)',
                      padding: '4px 6px',
                      borderRadius: 4,
                    }}
                    data-testid={`badge-script-error-${eff.id}`}
                  >
                    Script Error: {errMsg}
                  </div>
                )}

                {scriptDef ? (
                  scriptDef.params.length === 0 ? (
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      No @param controls declared.
                    </div>
                  ) : (
                    scriptDef.params.map((pDef) =>
                      renderParamControl(
                        eff.id,
                        pDef,
                        liveEff.params[pDef.key] ?? pDef.defaultValue,
                      ),
                    )
                  )
                ) : (
                  <div style={{ fontSize: 10.5, color: 'var(--warning)' }}>
                    Missing script definition ({eff.scriptId}).
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
