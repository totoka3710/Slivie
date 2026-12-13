import {
  BezierPathData,
  ChartObject,
  CodeObject,
  ContainerObject,
  MathObject,
  ShapeObject,
  TextObject,
} from '@shared/schema/project';
import { resolveShapeBezierPath } from '../vector/VectorEngine';
import {
  buildVectorMaskCacheKey,
  rasterizeVectorShapeMask,
} from '../vector/VectorShapeRasterizer';
import { buildTextCacheKey, renderTextObjectToCanvas } from './renderers/TextRenderer';
import {
  buildMathCacheKey,
  CompiledLatexSvg,
  compileLatexToSvg,
  drawMathImageToCanvas,
  renderMathErrorToCanvas,
} from './renderers/MathLatexRenderer';
import {
  buildCodeCacheKey,
  renderCodeObjectToCanvas,
} from './renderers/CodeBlockRenderer';
import {
  buildChartCacheKey,
  renderChartObjectToCanvas,
} from './renderers/ChartRenderer';

interface CachedMaskGpuEntry {
  texture: WebGLTexture;
  cacheKey: string;
  width: number;
  height: number;
  sdfRangePx: number;
}

interface CachedOverlayGpuEntry {
  texture: WebGLTexture;
  cacheKey: string;
  width: number;
  height: number;
}

interface DecodedMathSvgEntry {
  img: HTMLImageElement;
  ready: boolean;
  failed: boolean;
}

/**
 * Manages reusable GPU textures for Phase 4A procedural objects:
 * - Vector shape masks + Euclidean SDF + trimmed strokes (`ShapeObject` / custom `ContainerObject`)
 * - Rich Typography (`TextObject`), Offline MathJax SVG (`MathObject`),
 *   Syntax-Highlighted Code (`CodeObject`), and 9-Type Charts (`ChartObject`).
 *
 * Reuses one WebGLTexture per object ID to prevent VRAM churn during 60fps scrubbing/playback.
 */
export class ProceduralTextureCache {
  private gl: WebGL2RenderingContext;
  private onAsyncLoad: () => void;

  private maskEntries = new Map<string, CachedMaskGpuEntry>();
  private overlayEntries = new Map<string, CachedOverlayGpuEntry>();
  private mathSvgImages = new Map<string, DecodedMathSvgEntry>();
  private transparentTex: WebGLTexture | null = null;

  constructor(gl: WebGL2RenderingContext, onAsyncLoad: () => void) {
    this.gl = gl;
    this.onAsyncLoad = onAsyncLoad;
  }

  getTransparentTexture(): WebGLTexture {
    if (this.transparentTex) return this.transparentTex;
    const gl = this.gl;
    const tex = gl.createTexture()!;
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
      new Uint8Array([0, 0, 0, 0]),
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.transparentTex = tex;
    return tex;
  }

  private createReusableTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  getVectorMaskForShape(
    shape: ShapeObject,
    padPx: number,
    computeSdf: boolean,
    qualityScale: number,
  ): {
    texture: WebGLTexture;
    width: number;
    height: number;
    sdfRangePx: number;
  } | null {
    const cacheKey = buildVectorMaskCacheKey(
      shape,
      padPx,
      computeSdf,
      qualityScale,
    );
    const existing = this.maskEntries.get(shape.id);
    if (existing && existing.cacheKey === cacheKey) {
      return {
        texture: existing.texture,
        width: existing.width,
        height: existing.height,
        sdfRangePx: existing.sdfRangePx,
      };
    }

    const path = resolveShapeBezierPath(shape);
    const raster = rasterizeVectorShapeMask({
      path,
      objWidth: shape.transform.width,
      objHeight: shape.transform.height,
      padPx,
      strokeEnabled: shape.material.stroke.enabled,
      strokeWidth: shape.material.stroke.width,
      trimStart: shape.material.stroke.trimStart,
      trimEnd: shape.material.stroke.trimEnd,
      trimOffset: shape.material.stroke.trimOffset,
      dashArray: shape.material.stroke.dashArray,
      computeSdf,
      qualityScale,
    });
    if (!raster) return null;

    const gl = this.gl;
    const tex = existing ? existing.texture : this.createReusableTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      raster.width,
      raster.height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      raster.rgba,
    );

    const entry: CachedMaskGpuEntry = {
      texture: tex,
      cacheKey,
      width: raster.width,
      height: raster.height,
      sdfRangePx: raster.sdfRangePx,
    };
    this.maskEntries.set(shape.id, entry);
    return {
      texture: entry.texture,
      width: entry.width,
      height: entry.height,
      sdfRangePx: entry.sdfRangePx,
    };
  }

  getVectorMaskForContainer(
    container: ContainerObject,
    path: BezierPathData,
    padPx: number,
    computeSdf: boolean,
    qualityScale: number,
  ): {
    texture: WebGLTexture;
    width: number;
    height: number;
    sdfRangePx: number;
  } | null {
    const pseudoShape: ShapeObject = {
      ...container,
      type: 'shape',
      primitive: 'custom',
      sides: 6,
      innerRadius: 0.46,
      bezierPath: path,
      morphProgress: 0,
    };
    return this.getVectorMaskForShape(
      pseudoShape,
      padPx,
      computeSdf,
      qualityScale,
    );
  }

  private uploadOverlayCanvas(
    objectId: string,
    cacheKey: string,
    canvas: HTMLCanvasElement,
  ): WebGLTexture {
    const gl = this.gl;
    const existing = this.overlayEntries.get(objectId);
    const tex = existing ? existing.texture : this.createReusableTexture();

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    // Premultiply RGB by alpha on upload so linear filtering over transparent edges has ZERO dark halo!
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      canvas,
    );
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

    this.overlayEntries.set(objectId, {
      texture: tex,
      cacheKey,
      width: canvas.width,
      height: canvas.height,
    });
    return tex;
  }

  getContentOverlayTexture(
    obj: TextObject | MathObject | CodeObject | ChartObject,
    qualityScale: number,
  ): WebGLTexture {
    if (obj.type === 'text') {
      const key = buildTextCacheKey(obj, qualityScale);
      const cached = this.overlayEntries.get(obj.id);
      if (cached && cached.cacheKey === key) return cached.texture;
      const canvas = renderTextObjectToCanvas(obj, qualityScale);
      if (!canvas) return this.getTransparentTexture();
      return this.uploadOverlayCanvas(obj.id, key, canvas);
    }

    if (obj.type === 'code') {
      const key = buildCodeCacheKey(obj, qualityScale);
      const cached = this.overlayEntries.get(obj.id);
      if (cached && cached.cacheKey === key) return cached.texture;
      const canvas = renderCodeObjectToCanvas(obj, qualityScale);
      if (!canvas) return this.getTransparentTexture();
      return this.uploadOverlayCanvas(obj.id, key, canvas);
    }

    if (obj.type === 'chart') {
      const key = buildChartCacheKey(obj, qualityScale);
      const cached = this.overlayEntries.get(obj.id);
      if (cached && cached.cacheKey === key) return cached.texture;
      const canvas = renderChartObjectToCanvas(obj, qualityScale);
      if (!canvas) return this.getTransparentTexture();
      return this.uploadOverlayCanvas(obj.id, key, canvas);
    }

    // MathObject (Offline MathJax tex-svg)
    const key = buildMathCacheKey(obj, qualityScale);
    const cached = this.overlayEntries.get(obj.id);
    if (cached && cached.cacheKey === key) return cached.texture;

    const compiled: CompiledLatexSvg = compileLatexToSvg(obj.latex, {
      displayMode: obj.displayMode,
      color: obj.color,
    });

    if (compiled.error) {
      const errCanvas = renderMathErrorToCanvas(
        obj,
        compiled.error,
        qualityScale,
      );
      if (!errCanvas) return this.getTransparentTexture();
      return this.uploadOverlayCanvas(obj.id, key, errCanvas);
    }

    if (!compiled.svgMarkup) {
      return this.getTransparentTexture();
    }

    const svgEntry = this.mathSvgImages.get(compiled.svgMarkup);
    if (svgEntry?.ready) {
      const canvas = drawMathImageToCanvas(
        obj,
        svgEntry.img,
        compiled,
        qualityScale,
      );
      if (!canvas) return this.getTransparentTexture();
      return this.uploadOverlayCanvas(obj.id, key, canvas);
    }

    if (!svgEntry) {
      const img = new Image();
      const entry: DecodedMathSvgEntry = { img, ready: false, failed: false };
      if (this.mathSvgImages.size >= 192) {
        const oldestKey = this.mathSvgImages.keys().next().value;
        if (oldestKey !== undefined) this.mathSvgImages.delete(oldestKey);
      }
      this.mathSvgImages.set(compiled.svgMarkup, entry);

      img.onload = () => {
        entry.ready = true;
        this.onAsyncLoad();
      };
      img.onerror = () => {
        entry.failed = true;
        this.mathSvgImages.delete(compiled.svgMarkup);
      };
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(compiled.svgMarkup)}`;
    }

    return cached ? cached.texture : this.getTransparentTexture();
  }

  hasPendingLoads(): boolean {
    for (const entry of this.mathSvgImages.values()) {
      if (!entry.ready && !entry.failed) return true;
    }
    return false;
  }

  pruneUnusedObjects(validObjectIds: Set<string>): number {
    let freed = 0;
    const gl = this.gl;
    for (const [objId, entry] of Array.from(this.maskEntries.entries())) {
      if (!validObjectIds.has(objId)) {
        gl.deleteTexture(entry.texture);
        this.maskEntries.delete(objId);
        freed++;
      }
    }
    for (const [objId, entry] of Array.from(this.overlayEntries.entries())) {
      if (!validObjectIds.has(objId)) {
        gl.deleteTexture(entry.texture);
        this.overlayEntries.delete(objId);
        freed++;
      }
    }
    return freed;
  }

  getCacheCounts(): {
    maskTextures: number;
    overlayTextures: number;
    mathSvgImages: number;
  } {
    return {
      maskTextures: this.maskEntries.size,
      overlayTextures: this.overlayEntries.size,
      mathSvgImages: this.mathSvgImages.size,
    };
  }

  dispose(): void {
    const gl = this.gl;
    for (const [, entry] of this.maskEntries) {
      gl.deleteTexture(entry.texture);
    }
    this.maskEntries.clear();
    for (const [, entry] of this.overlayEntries) {
      gl.deleteTexture(entry.texture);
    }
    this.overlayEntries.clear();
    this.mathSvgImages.clear();
    if (this.transparentTex) {
      gl.deleteTexture(this.transparentTex);
      this.transparentTex = null;
    }
  }
}
