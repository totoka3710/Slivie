import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import { computeVideoSampleTime } from '@shared/math/mediaTiming';
import { AssetRecord, VideoObject } from '@shared/schema/project';
import { WebGLTextureCache } from './TextureCache';

export interface VideoDiagnosticEntry {
  objectId: string;
  assetId: string;
  ready: boolean;
  isOffline: boolean;
  currentTime: number;
  targetTime: number;
  duration: number;
  videoWidth: number;
  videoHeight: number;
  paused: boolean;
  muted: boolean;
  volume: number;
  playbackRate: number;
}

interface CachedVideoEntry {
  objectId: string;
  assetId: string;
  sourceUrl: string;
  video: HTMLVideoElement;
  texture: WebGLTexture;
  ready: boolean;
  uploadedAtTime: number;
  targetTime: number;
  pendingSeekTime: number | null;
  lastError: string | null;
  cleanup: () => void;
}

/**
 * Manages timeline-synchronized HTMLVideoElement decoders and live WebGL2 GPU textures
 * for all VideoObjects (SPEC.md §6.2: MP4/WebM, trimIn/trimOut, loop, mute, volume, playbackRate).
 */
export class VideoTextureManager {
  private gl: WebGL2RenderingContext;
  private textureCache: WebGLTextureCache;
  private onFrameReady: () => void;
  private entries = new Map<string, CachedVideoEntry>();

  constructor(
    gl: WebGL2RenderingContext,
    textureCache: WebGLTextureCache,
    onFrameReady: () => void,
  ) {
    this.gl = gl;
    this.textureCache = textureCache;
    this.onFrameReady = onFrameReady;
  }

  private createEntry(
    objectId: string,
    assetId: string,
    sourceUrl: string,
  ): CachedVideoEntry {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) {
      throw new Error('Failed to create video WebGLTexture');
    }

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([18, 24, 38, 255]),
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.playsInline = true;
    video.preload = 'auto';
    video.muted = true;

    const entry: CachedVideoEntry = {
      objectId,
      assetId,
      sourceUrl,
      video,
      texture: tex,
      ready: false,
      uploadedAtTime: -1,
      targetTime: 0,
      pendingSeekTime: null,
      lastError: null,
      cleanup: () => undefined,
    };

    const uploadCurrentFrame = (): void => {
      if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
        return;
      }
      const current = this.entries.get(objectId);
      if (!current || current !== entry) return;
      try {
        gl.bindTexture(gl.TEXTURE_2D, entry.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          video,
        );
        entry.ready = true;
        entry.uploadedAtTime = video.currentTime;
      } catch {
        // Ignore transient decode frame upload failure
      }
    };

    const onLoadedMetadata = (): void => {
      if (entry.pendingSeekTime !== null) {
        const nextSeek = entry.pendingSeekTime;
        entry.pendingSeekTime = null;
        try {
          video.currentTime = nextSeek;
        } catch {
          // Ignore seek range error
        }
      }
      this.onFrameReady();
    };

    const onLoadedData = (): void => {
      uploadCurrentFrame();
      this.onFrameReady();
    };

    const onSeeked = (): void => {
      uploadCurrentFrame();
      if (
        entry.pendingSeekTime !== null &&
        Math.abs(video.currentTime - entry.pendingSeekTime) > 0.02
      ) {
        const nextSeek = entry.pendingSeekTime;
        entry.pendingSeekTime = null;
        try {
          video.currentTime = nextSeek;
        } catch {
          // Ignore seek error
        }
      } else {
        entry.pendingSeekTime = null;
      }
      this.onFrameReady();
    };

    const onCanPlay = (): void => {
      uploadCurrentFrame();
      this.onFrameReady();
    };

    const onError = (): void => {
      entry.lastError = video.error?.message || 'Video decode error';
    };

    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('error', onError);

    entry.cleanup = () => {
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onError);
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore teardown errors
      }
      this.gl.deleteTexture(entry.texture);
    };

    video.src = sourceUrl;
    video.load();

    this.entries.set(objectId, entry);
    return entry;
  }

  getTextureForVideo(params: {
    obj: VideoObject;
    asset: AssetRecord | undefined;
    status: AssetAvailabilityInfo | undefined;
    timelineTime: number;
    clipStartTime: number;
    isPlaying: boolean;
    isTrackMuted: boolean;
    playbackSpeed?: number;
    allowAudio?: boolean;
    muteAudioOverride?: boolean;
  }): { texture: WebGLTexture; isOffline: boolean } {
    const {
      obj,
      asset,
      status,
      timelineTime,
      clipStartTime,
      isPlaying,
      isTrackMuted,
      playbackSpeed = isPlaying ? 1 : 0,
      allowAudio = true,
      muteAudioOverride = false,
    } = params;

    if (!asset || !status || !status.online) {
      const existing = this.entries.get(obj.id);
      if (existing) {
        try {
          existing.video.pause();
          existing.video.muted = true;
        } catch {
          // Ignore pause errors
        }
      }
      return {
        texture: this.textureCache.getMediaOfflineTexture(),
        isOffline: true,
      };
    }

    const url =
      status.dataUrl ??
      `slivie-media://local?path=${encodeURIComponent(status.resolvedPath)}`;

    let entry = this.entries.get(obj.id);
    if (!entry || entry.sourceUrl !== url || entry.assetId !== asset.id) {
      if (entry) {
        entry.cleanup();
        this.entries.delete(obj.id);
      }
      entry = this.createEntry(obj.id, asset.id, url);
    }

    const video = entry.video;
    const knownDuration =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : (asset.duration ?? 0);

    const sample = computeVideoSampleTime({
      timelineTime,
      clipStartTime,
      trimIn: obj.trimIn,
      trimOut: obj.trimOut,
      loop: obj.loop,
      playbackRate: obj.playbackRate,
      mediaDuration: knownDuration,
    });
    entry.targetTime = sample.sourceTime;

    const isForwardPlaying = isPlaying && playbackSpeed > 0.01 && !sample.ended;
    const isReversing = isPlaying && playbackSpeed < -0.01;
    const speedMag = isForwardPlaying ? playbackSpeed : 1;

    // Synchronize playback rate, volume, and mute state (incorporating Presentation FF/Reverse policy)
    const safeRate = Math.max(0.1, Math.min(16, (obj.playbackRate || 1) * speedMag));
    if (Math.abs(video.playbackRate - safeRate) > 1e-3) {
      try {
        video.playbackRate = safeRate;
      } catch {
        // Ignore unsupported playbackRate
      }
    }
    const safeVol = Math.max(0, Math.min(1, obj.volume));
    if (Math.abs(video.volume - safeVol) > 1e-3) {
      video.volume = safeVol;
    }
    const effectiveMuted =
      muteAudioOverride ||
      !isForwardPlaying ||
      !allowAudio ||
      obj.muted ||
      isTrackMuted;
    if (video.muted !== effectiveMuted) {
      video.muted = effectiveMuted;
    }

    // Synchronize timeline head <-> HTMLVideoElement decoder clock
    if (video.readyState >= 1) {
      const drift = Math.abs(video.currentTime - sample.sourceTime);
      if (isForwardPlaying) {
        const maxDrift = Math.max(0.25, 0.16 * safeRate);
        if (drift > maxDrift) {
          if (video.seeking) {
            entry.pendingSeekTime = sample.sourceTime;
          } else {
            try {
              video.currentTime = sample.sourceTime;
            } catch {
              // Ignore seek errors
            }
          }
        }
        if (video.paused && video.readyState >= 2) {
          void video.play().catch(() => undefined);
        }
      } else {
        if (!video.paused) {
          try {
            video.pause();
          } catch {
            // Ignore pause errors
          }
        }
        const seekThreshold = isReversing ? 0.04 : 0.025;
        if (drift > seekThreshold) {
          if (video.seeking) {
            entry.pendingSeekTime = sample.sourceTime;
          } else {
            try {
              video.currentTime = sample.sourceTime;
            } catch {
              // Ignore seek errors
            }
          }
        }
      }
    } else {
      entry.pendingSeekTime = sample.sourceTime;
    }

    // Upload current decoded frame to WebGL2 texture
    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      const gl = this.gl;
      try {
        gl.bindTexture(gl.TEXTURE_2D, entry.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          video,
        );
        entry.ready = true;
        entry.uploadedAtTime = video.currentTime;
      } catch {
        // Ignore transient frame upload error
      }
    }

    return {
      texture: entry.ready
        ? entry.texture
        : this.textureCache.getPlaceholderWhiteTexture(),
      isOffline: false,
    };
  }

  pauseInactiveVideos(activeVideoObjectIds: Set<string>): void {
    for (const [objId, entry] of this.entries) {
      if (!activeVideoObjectIds.has(objId)) {
        try {
          if (!entry.video.paused) entry.video.pause();
          entry.video.muted = true;
        } catch {
          // Ignore pause errors
        }
      }
    }
  }

  pauseAllVideos(): void {
    this.pauseInactiveVideos(new Set());
  }

  getDiagnostics(): Record<string, VideoDiagnosticEntry> {
    const out: Record<string, VideoDiagnosticEntry> = {};
    for (const [objId, entry] of this.entries) {
      out[objId] = {
        objectId: objId,
        assetId: entry.assetId,
        ready: entry.ready,
        isOffline: false,
        currentTime: Number.isFinite(entry.video.currentTime)
          ? entry.video.currentTime
          : 0,
        targetTime: entry.targetTime,
        duration: Number.isFinite(entry.video.duration)
          ? entry.video.duration
          : 0,
        videoWidth: entry.video.videoWidth,
        videoHeight: entry.video.videoHeight,
        paused: entry.video.paused,
        muted: entry.video.muted,
        volume: entry.video.volume,
        playbackRate: entry.video.playbackRate,
      };
    }
    return out;
  }

  hasPendingLoads(): boolean {
    for (const entry of this.entries.values()) {
      if (entry.lastError) continue;
      if (!entry.ready || entry.video.seeking || entry.video.readyState < 2) {
        return true;
      }
    }
    return false;
  }

  pruneUnusedObjects(validObjectIds: Set<string>): number {
    let freed = 0;
    for (const [objId, entry] of Array.from(this.entries.entries())) {
      if (!validObjectIds.has(objId)) {
        entry.cleanup();
        this.entries.delete(objId);
        freed++;
      }
    }
    return freed;
  }

  getCacheCount(): number {
    return this.entries.size;
  }

  dispose(): void {
    for (const [, entry] of this.entries) {
      entry.cleanup();
    }
    this.entries.clear();
  }
}
