import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import { AssetRecord } from '@shared/schema/project';

interface CachedTextureEntry {
  texture: WebGLTexture;
  sourceUrl: string;
  ready: boolean;
}

/**
 * Manages GPU textures for image assets and generates a crisp procedural
 * "MEDIA OFFLINE" texture whenever an external asset reference is missing.
 */
export class WebGLTextureCache {
  private gl: WebGL2RenderingContext;
  private entries = new Map<string, CachedTextureEntry>();
  private offlineTexture: WebGLTexture | null = null;
  private placeholderTexture: WebGLTexture | null = null;
  private onAsyncLoad: () => void;

  constructor(gl: WebGL2RenderingContext, onAsyncLoad: () => void) {
    this.gl = gl;
    this.onAsyncLoad = onAsyncLoad;
  }

  getPlaceholderWhiteTexture(): WebGLTexture {
    if (this.placeholderTexture) return this.placeholderTexture;
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) {
      throw new Error('Failed to create placeholder WebGLTexture');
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
      new Uint8Array([255, 255, 255, 255]),
    );
    this.placeholderTexture = tex;
    return tex;
  }

  getMediaOfflineTexture(): WebGLTexture {
    if (this.offlineTexture) return this.offlineTexture;

    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) {
      throw new Error('Failed to create Media Offline WebGLTexture');
    }

    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      // Deep crimson/slate diagnostic backdrop with hazard stripes
      const grad = ctx.createLinearGradient(0, 0, 640, 360);
      grad.addColorStop(0, '#450a0a');
      grad.addColorStop(1, '#1e1b2e');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 640, 360);

      ctx.save();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.22)';
      ctx.lineWidth = 18;
      for (let x = -360; x < 1000; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 360, 360);
        ctx.stroke();
      }
      ctx.restore();

      // Border frame
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 6;
      ctx.strokeRect(12, 12, 616, 336);

      // Warning badge
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.moveTo(320, 88);
      ctx.lineTo(362, 160);
      ctx.lineTo(278, 160);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#180404';
      ctx.font = 'bold 36px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', 320, 136);

      // Text
      ctx.fillStyle = '#fecaca';
      ctx.font = 'bold 36px system-ui, sans-serif';
      ctx.fillText('MEDIA OFFLINE', 320, 214);

      ctx.fillStyle = '#fca5a5';
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText('Missing source file — Use Relink Media to restore', 320, 256);
    }

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (ctx) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        canvas,
      );
    } else {
      // Headless jsdom fallback: solid bright crimson pixel
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([220, 38, 38, 255]),
      );
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.offlineTexture = tex;
    return tex;
  }

  getTextureForAsset(
    asset: AssetRecord | undefined,
    status: AssetAvailabilityInfo | undefined,
  ): { texture: WebGLTexture; isOffline: boolean } {
    if (!asset || !status || !status.online) {
      return { texture: this.getMediaOfflineTexture(), isOffline: true };
    }

    const url =
      status.dataUrl ??
      `slivie-media://local?path=${encodeURIComponent(status.resolvedPath)}`;

    const cached = this.entries.get(asset.id);
    if (cached && cached.sourceUrl === url) {
      return {
        texture: cached.ready
          ? cached.texture
          : this.getPlaceholderWhiteTexture(),
        isOffline: false,
      };
    }

    if (cached) {
      this.gl.deleteTexture(cached.texture);
      this.entries.delete(asset.id);
    }

    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) {
      return { texture: this.getPlaceholderWhiteTexture(), isOffline: false };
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
      new Uint8Array([120, 140, 170, 255]),
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const entry: CachedTextureEntry = {
      texture: tex,
      sourceUrl: url,
      ready: false,
    };
    this.entries.set(asset.id, entry);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const current = this.entries.get(asset.id);
      if (!current || current !== entry) return;
      const maxTexSize =
        (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number | null) || 4096;
      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      let uploadSource: TexImageSource = img;
      if (srcW > maxTexSize || srcH > maxTexSize) {
        const scale = Math.min(maxTexSize / srcW, maxTexSize / srcH);
        const targetW = Math.max(1, Math.floor(srcW * scale));
        const targetH = Math.max(1, Math.floor(srcH * scale));
        const downCanvas = document.createElement('canvas');
        downCanvas.width = targetW;
        downCanvas.height = targetH;
        const ctx2d = downCanvas.getContext('2d');
        if (ctx2d) {
          ctx2d.drawImage(img, 0, 0, targetW, targetH);
          uploadSource = downCanvas;
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        uploadSource,
      );
      entry.ready = true;
      this.onAsyncLoad();
    };
    img.onerror = () => {
      this.entries.delete(asset.id);
    };
    img.src = url;

    return { texture: this.getPlaceholderWhiteTexture(), isOffline: false };
  }

  hasPendingLoads(): boolean {
    for (const entry of this.entries.values()) {
      if (!entry.ready) return true;
    }
    return false;
  }

  pruneUnusedAssets(validAssetIds: Set<string>): number {
    let freed = 0;
    for (const [assetId, entry] of Array.from(this.entries.entries())) {
      if (!validAssetIds.has(assetId)) {
        this.gl.deleteTexture(entry.texture);
        this.entries.delete(assetId);
        freed++;
      }
    }
    return freed;
  }

  getCacheCount(): number {
    return this.entries.size;
  }

  dispose(): void {
    const gl = this.gl;
    for (const [, entry] of this.entries) {
      gl.deleteTexture(entry.texture);
    }
    this.entries.clear();
    if (this.offlineTexture) {
      gl.deleteTexture(this.offlineTexture);
      this.offlineTexture = null;
    }
    if (this.placeholderTexture) {
      gl.deleteTexture(this.placeholderTexture);
      this.placeholderTexture = null;
    }
  }
}
