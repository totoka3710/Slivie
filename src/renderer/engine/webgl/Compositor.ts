import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import {
  computeWorldMat2D,
  computeWorldZ,
  hexToRgbaTuple,
  Mat2D,
} from '@shared/math/geometry';
import {
  FillSpec,
  SceneObject,
  ShapePrimitive,
  SlivieProject,
} from '@shared/schema/project';
import { PreviewQuality } from '@renderer/store/uiStore';
import {
  EvaluatedSceneSnapshot,
  evaluateProjectAtTime,
  isTrackEffectivelyVisible,
} from '@renderer/engine/evaluator/TimelineEvaluator';
import {
  BACKGROUND_FRAG_GLSL,
  BLUR_FRAG_GLSL,
  FULLSCREEN_VERT_GLSL,
  OBJECT_FRAG_GLSL,
  OBJECT_VERT_GLSL,
} from './shaders/LiquidGlassShader';
import { WebGLTextureCache } from './TextureCache';

interface FramebufferBundle {
  fbo: WebGLFramebuffer;
  colorTex: WebGLTexture;
  depthStencilRb: WebGLRenderbuffer | null;
  width: number;
  height: number;
}

export interface RenderFrameParams {
  project: SlivieProject;
  evaluatedScene?: EvaluatedSceneSnapshot;
  assetStatuses: Record<string, AssetAvailabilityInfo>;
  currentTime: number;
  previewQuality: PreviewQuality;
  effectBypass: boolean;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Failed to allocate WebGLShader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(`GLSL compile error: ${log}`);
  }
  return shader;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) {
    throw new Error('Failed to allocate WebGLProgram');
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'Unknown program link error';
    gl.deleteProgram(prog);
    throw new Error(`GLSL link error: ${log}`);
  }
  return prog;
}

function qualityToMultiplier(quality: PreviewQuality): number {
  switch (quality) {
    case 'full':
      return 1.0;
    case 'half':
      return 0.5;
    case 'quarter':
      return 0.25;
  }
}

function mapPrimitiveToShaderKind(primitive: ShapePrimitive | 'custom'): number {
  switch (primitive) {
    case 'rect':
    case 'roundedRect':
    case 'custom':
      return 0;
    case 'ellipse':
      return 1;
    case 'polygon':
      return 2;
    case 'star':
      return 3;
    case 'arrow':
      return 4;
    case 'line':
      return 5;
  }
}

/**
 * Multi-Pass WebGL2 Real-Time Compositor:
 * - Internal FBO resolution scaling (Full / 1/2 / 1/4)
 * - Effect Bypass instant single-pass fallback
 * - Multi-layer Dual-Kawase Backdrop Blur + Liquid Glass bevel refraction,
 *   chromatic aberration, backdrop grading, directional specular rim, frost grain
 * - Arbitrary-depth Stencil Buffer `clipContent` masking for nested containers
 * - Shapes, Containers, Images, and procedural "MEDIA OFFLINE" fallback
 */
export class WebGL2Compositor {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private textureCache: WebGLTextureCache;

  private bgProgram: WebGLProgram;
  private blurProgram: WebGLProgram;
  private objProgram: WebGLProgram;

  private fsQuadVao: WebGLVertexArrayObject;
  private fsQuadVbo: WebGLBuffer;
  private unitQuadVao: WebGLVertexArrayObject;
  private unitQuadVbo: WebGLBuffer;

  private accumFbo: FramebufferBundle | null = null;
  private snapshotFbo: FramebufferBundle | null = null;
  private blurPingFbo: FramebufferBundle | null = null;
  private blurPongFbo: FramebufferBundle | null = null;

  private lastFboWidth = 0;
  private lastFboHeight = 0;
  private lastCanvasWidth = 1920;
  private lastCanvasHeight = 1080;

  constructor(canvas: HTMLCanvasElement, onAsyncAssetLoaded: () => void) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: true,
      stencil: true,
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
    });
    if (!gl) {
      throw new Error('WebGL2 is required by Slivie GPU rendering engine.');
    }
    this.gl = gl;
    this.textureCache = new WebGLTextureCache(gl, onAsyncAssetLoaded);

    this.bgProgram = linkProgram(gl, FULLSCREEN_VERT_GLSL, BACKGROUND_FRAG_GLSL);
    this.blurProgram = linkProgram(gl, FULLSCREEN_VERT_GLSL, BLUR_FRAG_GLSL);
    this.objProgram = linkProgram(gl, OBJECT_VERT_GLSL, OBJECT_FRAG_GLSL);

    // Fullscreen NDC quad [-1..1]
    const fsVao = gl.createVertexArray()!;
    const fsVbo = gl.createBuffer()!;
    gl.bindVertexArray(fsVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fsVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.fsQuadVao = fsVao;
    this.fsQuadVbo = fsVbo;

    // Unit object quad [-0.5..0.5]
    const uVao = gl.createVertexArray()!;
    const uVbo = gl.createBuffer()!;
    gl.bindVertexArray(uVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, uVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
      ]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.unitQuadVao = uVao;
    this.unitQuadVbo = uVbo;
  }

  getInternalResolution(): { width: number; height: number } {
    return { width: this.lastFboWidth, height: this.lastFboHeight };
  }

  /**
   * Reads an RGBA pixel [0..255] from `accumFbo` at logical project canvas coordinates
   * (0..settings.width left-to-right, 0..settings.height top-to-bottom).
   */
  readPixelAtCanvasCoord(
    canvasX: number,
    canvasY: number,
  ): [number, number, number, number] {
    if (!this.accumFbo) return [0, 0, 0, 0];
    const gl = this.gl;
    const fx = Math.max(
      0,
      Math.min(
        this.accumFbo.width - 1,
        Math.floor((canvasX / Math.max(1, this.lastCanvasWidth)) * this.accumFbo.width),
      ),
    );
    // WebGL FBO Y=0 is bottom, whereas logical canvas Y=0 is top
    const fy = Math.max(
      0,
      Math.min(
        this.accumFbo.height - 1,
        Math.floor(
          (1 - canvasY / Math.max(1, this.lastCanvasHeight)) * this.accumFbo.height,
        ),
      ),
    );

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbo.fbo);
    const out = new Uint8Array(4);
    gl.readPixels(fx, fy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return [out[0], out[1], out[2], out[3]];
  }

  renderFrame(params: RenderFrameParams): void {
    const {
      project,
      evaluatedScene,
      assetStatuses,
      currentTime,
      previewQuality,
      effectBypass,
    } = params;
    const gl = this.gl;
    const resolvedScene =
      evaluatedScene ?? evaluateProjectAtTime(project, currentTime);
    const resolvedObjects = resolvedScene.objects;
    const activeObjectIds = resolvedScene.activeObjectIds;

    const canvasW = project.settings.width;
    const canvasH = project.settings.height;
    this.lastCanvasWidth = canvasW;
    this.lastCanvasHeight = canvasH;

    const q = qualityToMultiplier(previewQuality);
    const fboW = Math.max(16, Math.round(canvasW * q));
    const fboH = Math.max(16, Math.round(canvasH * q));

    this.ensureFramebuffers(fboW, fboH);
    if (this.canvas.width !== fboW || this.canvas.height !== fboH) {
      this.canvas.width = fboW;
      this.canvas.height = fboH;
    }

    const accum = this.accumFbo!;

    // 1. Bind accumFbo & clear color + stencil
    gl.bindFramebuffer(gl.FRAMEBUFFER, accum.fbo);
    gl.viewport(0, 0, fboW, fboH);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.clearColor(0.05, 0.07, 0.11, 1.0);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    // 2. Render Canvas Background Fill (solid / linear / radial gradient)
    this.renderBackgroundPass(project.settings.background);

    // 3. Collect visible scene hierarchy sorted back-to-front
    const trackOrderMap = new Map<string, number>();
    const visibleTrackIds = new Set<string>();
    project.tracks.forEach((trk, idx) => {
      trackOrderMap.set(trk.id, idx);
      if (isTrackEffectivelyVisible(trk.id, project.tracks)) {
        visibleTrackIds.add(trk.id);
      }
    });

    const bestTrackRankByObjId = new Map<string, number>();
    for (const clip of Object.values(project.clips)) {
      if (clip.kind === 'object') {
        if (!visibleTrackIds.has(clip.trackId)) continue;
        const inRange =
          currentTime >= clip.startTime - 1e-4 &&
          currentTime <= clip.startTime + clip.duration + 1e-4;
        if (!inRange && bestTrackRankByObjId.has(clip.objectId)) continue;
        const rank = trackOrderMap.get(clip.trackId) ?? 999;
        const prev = bestTrackRankByObjId.get(clip.objectId);
        if (prev === undefined || rank < prev) {
          bestTrackRankByObjId.set(clip.objectId, rank);
        }
      }
    }

    const isObjectActive = (obj: SceneObject): boolean =>
      activeObjectIds.has(obj.id);

    // Sort helper: smaller Z first (further back); if equal Z, larger trackIndex first (lower track = background)
    const compareDrawOrder = (a: SceneObject, b: SceneObject): number => {
      if (a.space !== b.space) {
        return a.space === 'world' ? -1 : 1; // HUD drawn last
      }
      const za = computeWorldZ(a.id, resolvedObjects);
      const zb = computeWorldZ(b.id, resolvedObjects);
      if (Math.abs(za - zb) > 1e-4) {
        return za - zb;
      }
      const trackIdxA = bestTrackRankByObjId.get(a.id) ?? 999;
      const trackIdxB = bestTrackRankByObjId.get(b.id) ?? 999;
      return trackIdxB - trackIdxA; // Higher track index (bottom track) drawn first
    };

    const childrenByParent = new Map<string | null, SceneObject[]>();
    for (const obj of Object.values(resolvedObjects)) {
      const parentKey =
        obj.parentId && resolvedObjects[obj.parentId] ? obj.parentId : null;
      const list = childrenByParent.get(parentKey) ?? [];
      list.push(obj);
      childrenByParent.set(parentKey, list);
    }
    for (const [, list] of childrenByParent) {
      list.sort(compareDrawOrder);
    }

    // 4. Enable stencil testing and recursively render back-to-front with nested clipContent support
    gl.enable(gl.STENCIL_TEST);

    const renderSubtree = (node: SceneObject, stencilLevel: number): void => {
      if (!isObjectActive(node)) return;

      const worldMat = computeWorldMat2D(node.id, resolvedObjects);

      // Draw the node itself into accumFbo at current stencilLevel
      this.renderSingleObject({
        obj: node,
        worldMat,
        project,
        assetStatuses,
        fboW,
        fboH,
        qualityScale: q,
        effectBypass,
        stencilLevel,
      });

      const children = childrenByParent.get(node.id);
      if (!children || children.length === 0) return;

      if (node.clipContent && stencilLevel < 254) {
        // Increment stencil buffer inside parent's silhouette
        this.writeStencilMask(node, worldMat, project, stencilLevel, 'increment');

        for (const child of children) {
          renderSubtree(child, stencilLevel + 1);
        }

        // Decrement stencil buffer back to restore parent level
        this.writeStencilMask(node, worldMat, project, stencilLevel + 1, 'decrement');
      } else {
        for (const child of children) {
          renderSubtree(child, stencilLevel);
        }
      }
    };

    const roots = childrenByParent.get(null) ?? [];
    for (const root of roots) {
      renderSubtree(root, 0);
    }

    gl.disable(gl.STENCIL_TEST);

    // 5. Blit accumFbo to default canvas framebuffer
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, accum.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(
      0,
      0,
      fboW,
      fboH,
      0,
      0,
      fboW,
      fboH,
      gl.COLOR_BUFFER_BIT,
      gl.NEAREST,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private renderBackgroundPass(fill: FillSpec): void {
    const gl = this.gl;
    gl.useProgram(this.bgProgram);
    this.uploadFillUniforms(this.bgProgram, fill);
    gl.bindVertexArray(this.fsQuadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  private runBackdropBlurPass(
    blurRadiusPx: number,
    qualityScale: number,
    fboW: number,
    fboH: number,
  ): WebGLTexture {
    const gl = this.gl;
    const accum = this.accumFbo!;
    const snap = this.snapshotFbo!;
    const ping = this.blurPingFbo!;
    const pong = this.blurPongFbo!;

    // Fast hardware copy of current accumulated scene (including lower glass layers!)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, accum.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, snap.fbo);
    gl.blitFramebuffer(
      0,
      0,
      fboW,
      fboH,
      0,
      0,
      fboW,
      fboH,
      gl.COLOR_BUFFER_BIT,
      gl.LINEAR,
    );

    const effectiveBlur = blurRadiusPx * qualityScale;
    if (effectiveBlur <= 0.35) {
      return snap.colorTex;
    }

    // Dual-Kawase style progressive multi-pass Ping-Pong blur
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(this.blurProgram);
    gl.bindVertexArray(this.fsQuadVao);

    const locTex = gl.getUniformLocation(this.blurProgram, 'u_tex');
    const locTexel = gl.getUniformLocation(this.blurProgram, 'u_texelSize');
    const locOffset = gl.getUniformLocation(this.blurProgram, 'u_offset');

    gl.uniform1i(locTex, 0);
    gl.uniform2f(locTexel, 1 / fboW, 1 / fboH);

    // Choose iteration count (2..8 passes) based on requested radius
    const passes = Math.min(8, Math.max(2, Math.ceil(effectiveBlur / 5)));
    const baseStep = effectiveBlur / passes;

    let currentReadTex = snap.colorTex;
    let targetBundle = ping;

    for (let i = 0; i < passes; i++) {
      targetBundle = i % 2 === 0 ? ping : pong;
      gl.bindFramebuffer(gl.FRAMEBUFFER, targetBundle.fbo);
      gl.viewport(0, 0, fboW, fboH);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, currentReadTex);
      const radiusStep = Math.max(0.5, baseStep * (0.65 + i * 0.38));
      gl.uniform1f(locOffset, radiusStep);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      currentReadTex = targetBundle.colorTex;
    }

    gl.bindVertexArray(null);
    gl.enable(gl.STENCIL_TEST);
    return currentReadTex;
  }

  private renderSingleObject(params: {
    obj: SceneObject;
    worldMat: Mat2D;
    project: SlivieProject;
    assetStatuses: Record<string, AssetAvailabilityInfo>;
    fboW: number;
    fboH: number;
    qualityScale: number;
    effectBypass: boolean;
    stencilLevel: number;
  }): void {
    const {
      obj,
      worldMat,
      project,
      assetStatuses,
      fboW,
      fboH,
      qualityScale,
      effectBypass,
      stencilLevel,
    } = params;
    const gl = this.gl;
    const glass = obj.material.glass;
    const useGlassShader = glass.enabled && !effectBypass;

    let backdropTex: WebGLTexture = this.textureCache.getPlaceholderWhiteTexture();
    if (useGlassShader) {
      backdropTex = this.runBackdropBlurPass(
        glass.backdropBlur,
        qualityScale,
        fboW,
        fboH,
      );
    }

    // Bind back to accumFbo for drawing the object
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbo!.fbo);
    gl.viewport(0, 0, fboW, fboH);

    gl.enable(gl.STENCIL_TEST);
    gl.stencilFunc(gl.EQUAL, stencilLevel, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );

    gl.useProgram(this.objProgram);
    this.uploadObjectGeometryUniforms(obj, worldMat, project, false);
    this.uploadObjectMaterialUniforms(
      obj,
      project,
      assetStatuses,
      fboW,
      fboH,
      useGlassShader,
      backdropTex,
    );

    gl.bindVertexArray(this.unitQuadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  private writeStencilMask(
    obj: SceneObject,
    worldMat: Mat2D,
    project: SlivieProject,
    expectedLevel: number,
    mode: 'increment' | 'decrement',
  ): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbo!.fbo);
    gl.disable(gl.BLEND);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.EQUAL, expectedLevel, 0xff);
    gl.stencilOp(
      gl.KEEP,
      gl.KEEP,
      mode === 'increment' ? gl.INCR : gl.DECR,
    );

    gl.useProgram(this.objProgram);
    this.uploadObjectGeometryUniforms(obj, worldMat, project, true);

    gl.bindVertexArray(this.unitQuadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);

    gl.colorMask(true, true, true, true);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
  }

  private uploadObjectGeometryUniforms(
    obj: SceneObject,
    worldMat: Mat2D,
    project: SlivieProject,
    stencilMaskOnly: boolean,
  ): void {
    const gl = this.gl;
    const p = this.objProgram;

    const strokePad = obj.material.stroke.enabled
      ? obj.material.stroke.width + 4
      : 4;

    gl.uniform2f(
      gl.getUniformLocation(p, 'u_canvasSize'),
      project.settings.width,
      project.settings.height,
    );
    gl.uniform2f(
      gl.getUniformLocation(p, 'u_objSize'),
      obj.transform.width,
      obj.transform.height,
    );
    gl.uniform1f(gl.getUniformLocation(p, 'u_padPx'), strokePad);
    gl.uniform2f(gl.getUniformLocation(p, 'u_matCol0'), worldMat.a, worldMat.b);
    gl.uniform2f(gl.getUniformLocation(p, 'u_matCol1'), worldMat.c, worldMat.d);
    gl.uniform2f(
      gl.getUniformLocation(p, 'u_matTrans'),
      worldMat.tx,
      worldMat.ty,
    );
    gl.uniform1i(
      gl.getUniformLocation(p, 'u_stencilMaskOnly'),
      stencilMaskOnly ? 1 : 0,
    );

    let shapeKind = 0;
    let cornerRadius = 0;
    let polySides = 6;
    let starInner = 0.46;

    if (obj.type === 'shape') {
      shapeKind = mapPrimitiveToShaderKind(obj.primitive);
      cornerRadius =
        obj.primitive === 'rect' ? 0 : obj.cornerRadius;
      polySides = obj.sides ?? 6;
      starInner = obj.innerRadius ?? 0.46;
    } else if (obj.type === 'container') {
      shapeKind = mapPrimitiveToShaderKind(obj.primitive);
      cornerRadius = obj.primitive === 'rect' ? 0 : obj.cornerRadius;
    } else if (obj.type === 'image') {
      shapeKind = 0;
      cornerRadius = obj.cornerRadius;
    }

    gl.uniform1i(gl.getUniformLocation(p, 'u_shapeKind'), shapeKind);
    gl.uniform1f(gl.getUniformLocation(p, 'u_cornerRadius'), cornerRadius);
    gl.uniform1i(gl.getUniformLocation(p, 'u_polySides'), polySides);
    gl.uniform1f(gl.getUniformLocation(p, 'u_starInnerRatio'), starInner);
  }

  private uploadObjectMaterialUniforms(
    obj: SceneObject,
    project: SlivieProject,
    assetStatuses: Record<string, AssetAvailabilityInfo>,
    fboW: number,
    fboH: number,
    useGlassShader: boolean,
    backdropTex: WebGLTexture,
  ): void {
    const gl = this.gl;
    const p = this.objProgram;

    gl.uniform2f(gl.getUniformLocation(p, 'u_fboSize'), fboW, fboH);
    gl.uniform1f(gl.getUniformLocation(p, 'u_opacity'), obj.material.opacity);

    if (obj.type === 'image') {
      const asset = project.assets[obj.assetId];
      const status = assetStatuses[obj.assetId];
      const { texture, isOffline } = this.textureCache.getTextureForAsset(
        asset,
        status,
      );

      gl.uniform1i(gl.getUniformLocation(p, 'u_fillType'), 4);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(gl.getUniformLocation(p, 'u_imageTex'), 1);

      if (isOffline) {
        gl.uniform4f(gl.getUniformLocation(p, 'u_imageCrop'), 0, 0, 0, 0);
        gl.uniform4f(gl.getUniformLocation(p, 'u_imageGrade'), 0, 1, 1, 0);
      } else {
        gl.uniform4f(
          gl.getUniformLocation(p, 'u_imageCrop'),
          obj.crop.top,
          obj.crop.right,
          obj.crop.bottom,
          obj.crop.left,
        );
        gl.uniform4f(
          gl.getUniformLocation(p, 'u_imageGrade'),
          obj.grading.brightness,
          obj.grading.contrast,
          obj.grading.saturation,
          obj.grading.grayscale,
        );
      }
    } else {
      this.uploadFillUniforms(p, obj.material.fill);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(
        gl.TEXTURE_2D,
        this.textureCache.getPlaceholderWhiteTexture(),
      );
      gl.uniform1i(gl.getUniformLocation(p, 'u_imageTex'), 1);
    }

    // Stroke
    const stroke = obj.material.stroke;
    const strokeRgba = hexToRgbaTuple(stroke.color, 1);
    gl.uniform1i(
      gl.getUniformLocation(p, 'u_strokeEnabled'),
      stroke.enabled ? 1 : 0,
    );
    gl.uniform4f(
      gl.getUniformLocation(p, 'u_strokeColor'),
      strokeRgba[0],
      strokeRgba[1],
      strokeRgba[2],
      strokeRgba[3],
    );
    gl.uniform1f(gl.getUniformLocation(p, 'u_strokeWidth'), stroke.width);

    // Liquid Glass uniforms
    const glass = obj.material.glass;
    gl.uniform1i(
      gl.getUniformLocation(p, 'u_glassEnabled'),
      useGlassShader ? 1 : 0,
    );
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, backdropTex);
    gl.uniform1i(gl.getUniformLocation(p, 'u_backdropTex'), 0);

    gl.uniform3f(
      gl.getUniformLocation(p, 'u_backdropGrade'),
      glass.backdropSaturation,
      glass.backdropBrightness,
      glass.backdropContrast,
    );
    gl.uniform1f(
      gl.getUniformLocation(p, 'u_refractionStrength'),
      glass.refractionStrength,
    );
    gl.uniform1f(gl.getUniformLocation(p, 'u_bevelWidth'), glass.bevelWidth);
    gl.uniform1f(
      gl.getUniformLocation(p, 'u_chromaticAberration'),
      glass.chromaticAberration,
    );
    gl.uniform1f(
      gl.getUniformLocation(p, 'u_specularIntensity'),
      glass.specularIntensity,
    );
    gl.uniform1f(
      gl.getUniformLocation(p, 'u_specularAngleRad'),
      (glass.specularAngle * Math.PI) / 180,
    );
    gl.uniform1f(
      gl.getUniformLocation(p, 'u_specularWidth'),
      glass.specularWidth,
    );
    gl.uniform1f(
      gl.getUniformLocation(p, 'u_grainIntensity'),
      glass.grainIntensity,
    );
  }

  private uploadFillUniforms(prog: WebGLProgram, fill: FillSpec): void {
    const gl = this.gl;
    if (fill.type === 'none') {
      gl.uniform1i(gl.getUniformLocation(prog, 'u_fillType'), 0);
      return;
    }

    if (fill.type === 'solid') {
      const rgba = hexToRgbaTuple(fill.color, fill.opacity);
      gl.uniform1i(gl.getUniformLocation(prog, 'u_fillType'), 1);
      gl.uniform4f(
        gl.getUniformLocation(prog, 'u_solidColor'),
        rgba[0],
        rgba[1],
        rgba[2],
        rgba[3],
      );
      return;
    }

    const stops = fill.stops.slice(0, 4);
    const stopColors = new Float32Array(16);
    const stopOffsets = new Float32Array(4);
    stops.forEach((st, i) => {
      const rgba = hexToRgbaTuple(st.color, st.opacity);
      stopColors[i * 4 + 0] = rgba[0];
      stopColors[i * 4 + 1] = rgba[1];
      stopColors[i * 4 + 2] = rgba[2];
      stopColors[i * 4 + 3] = rgba[3];
      stopOffsets[i] = st.offset;
    });

    gl.uniform1i(gl.getUniformLocation(prog, 'u_stopCount'), stops.length);
    gl.uniform4fv(gl.getUniformLocation(prog, 'u_stopColors[0]'), stopColors);
    gl.uniform1fv(gl.getUniformLocation(prog, 'u_stopOffsets[0]'), stopOffsets);

    if (fill.type === 'linearGradient') {
      gl.uniform1i(gl.getUniformLocation(prog, 'u_fillType'), 2);
      gl.uniform1f(
        gl.getUniformLocation(prog, 'u_gradAngleRad'),
        ((fill.angle - 90) * Math.PI) / 180,
      );
    } else {
      gl.uniform1i(gl.getUniformLocation(prog, 'u_fillType'), 3);
      gl.uniform3f(
        gl.getUniformLocation(prog, 'u_radialParams'),
        fill.centerX,
        fill.centerY,
        fill.radius,
      );
    }
  }

  private createFboBundle(
    width: number,
    height: number,
    withDepthStencil: boolean,
  ): FramebufferBundle {
    const gl = this.gl;
    const fbo = gl.createFramebuffer()!;
    const tex = gl.createTexture()!;

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      tex,
      0,
    );

    let depthStencilRb: WebGLRenderbuffer | null = null;
    if (withDepthStencil) {
      depthStencilRb = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, depthStencilRb);
      gl.renderbufferStorage(
        gl.RENDERBUFFER,
        gl.DEPTH24_STENCIL8,
        width,
        height,
      );
      gl.framebufferRenderbuffer(
        gl.FRAMEBUFFER,
        gl.DEPTH_STENCIL_ATTACHMENT,
        gl.RENDERBUFFER,
        depthStencilRb,
      );
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, colorTex: tex, depthStencilRb, width, height };
  }

  private destroyFboBundle(bundle: FramebufferBundle | null): void {
    if (!bundle) return;
    const gl = this.gl;
    gl.deleteFramebuffer(bundle.fbo);
    gl.deleteTexture(bundle.colorTex);
    if (bundle.depthStencilRb) {
      gl.deleteRenderbuffer(bundle.depthStencilRb);
    }
  }

  private ensureFramebuffers(width: number, height: number): void {
    if (
      this.accumFbo &&
      this.lastFboWidth === width &&
      this.lastFboHeight === height
    ) {
      return;
    }

    this.destroyFboBundle(this.accumFbo);
    this.destroyFboBundle(this.snapshotFbo);
    this.destroyFboBundle(this.blurPingFbo);
    this.destroyFboBundle(this.blurPongFbo);

    this.accumFbo = this.createFboBundle(width, height, true);
    this.snapshotFbo = this.createFboBundle(width, height, false);
    this.blurPingFbo = this.createFboBundle(width, height, false);
    this.blurPongFbo = this.createFboBundle(width, height, false);

    this.lastFboWidth = width;
    this.lastFboHeight = height;
  }

  dispose(): void {
    const gl = this.gl;
    this.textureCache.dispose();
    this.destroyFboBundle(this.accumFbo);
    this.destroyFboBundle(this.snapshotFbo);
    this.destroyFboBundle(this.blurPingFbo);
    this.destroyFboBundle(this.blurPongFbo);

    gl.deleteProgram(this.bgProgram);
    gl.deleteProgram(this.blurProgram);
    gl.deleteProgram(this.objProgram);
    gl.deleteVertexArray(this.fsQuadVao);
    gl.deleteBuffer(this.fsQuadVbo);
    gl.deleteVertexArray(this.unitQuadVao);
    gl.deleteBuffer(this.unitQuadVbo);
  }
}
