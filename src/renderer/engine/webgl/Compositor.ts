import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import { computeWorldZ, hexToRgbaTuple } from '@shared/math/geometry';
import {
  buildCameraFrustumLineSegments,
  canvasToWorldGl,
  computeCameraMatrices,
  computeWorldMat4,
  Mat4,
  mat4ExtractUpper3x3,
  mat4Identity,
  mat4Multiply,
  mat4OrthoCanvas,
  resolveWorldDrawOrder,
  Vec3,
} from '@shared/math/math3d';
import {
  CameraNode,
  FillSpec,
  SceneObject,
  ShapePrimitive,
  SlivieProject,
} from '@shared/schema/project';
import { PreviewQuality } from '@renderer/store/uiStore';
import {
  ActiveCameraTransition,
  CameraTransitionDirection,
  CameraTransitionType,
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
import {
  CAMERA_TRANSITION_FRAG_GLSL,
  LINE_3D_FRAG_GLSL,
  LINE_3D_VERT_GLSL,
} from './shaders/CameraTransitionShader';
import { WebGLTextureCache } from './TextureCache';
import { ProceduralTextureCache } from './ProceduralTextureCache';
import {
  VideoDiagnosticEntry,
  VideoTextureManager,
} from './VideoTextureManager';
import {
  Model3DDiagnosticEntry,
  Model3DRenderer,
} from './Model3DRenderer';
import {
  shapeHasTrimmedStroke,
  shapeNeedsCustomVectorRaster,
} from '../vector/VectorShapeRasterizer';
import {
  AudioPlaybackDirection,
  resolveAudioPlaybackPolicy,
} from '../presentation/PresentationStateMachine';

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
  isPlaying?: boolean;
  previewQuality: PreviewQuality;
  effectBypass: boolean;
  /** Optional observer camera (e.g. Free View orbit camera) */
  cameraOverride?: CameraNode;
  /** Draw 3D grid, canvas frame, world axes & all camera frustums (Free View) */
  show3dHelpers?: boolean;
  /** Whether to draw HUD screen-space fixed objects (default true) */
  renderHud?: boolean;
  /** Currently inspected/selected camera ID for highlight in Free View */
  selectedCameraId?: string | null;
  /** Signed wall-clock playback speed (+1 normal, +4 fast-forward, -4 reverse, 0 paused) */
  playbackSpeed?: number;
  /** Audio direction for fast-forward / reverse policy evaluation on video tracks */
  audioDirection?: AudioPlaybackDirection;
  /** Forces all HTMLVideoElement decoders muted (used on Presenter previews) */
  muteVideos?: boolean;
  /** Blackout mode (SPEC.md §7.2): clears output to pure #000000 and pauses video textures */
  blackout?: boolean;
  /** Optional explicit offline export resolution (overrides previewQuality scaling) */
  outputWidth?: number;
  outputHeight?: number;
}

export interface CompositorDrawStats {
  worldRenderedIds: string[];
  worldCulledIds: string[];
  hudRenderedIds: string[];
  transitionType: CameraTransitionType | null;
  transitionProgress: number;
  activeCameraId: string | null;
}

export interface CompositorMediaDiagnostics {
  videos: Record<string, VideoDiagnosticEntry>;
  models3d: Record<string, Model3DDiagnosticEntry>;
}

export interface CompositorResourceStats {
  imageTextures: number;
  maskTextures: number;
  overlayTextures: number;
  mathSvgImages: number;
  videoEntries: number;
  model3dEntries: number;
  fboWidth: number;
  fboHeight: number;
  glRenderer: string;
  maxTextureSize: number;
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

function mapTransitionTypeToShaderId(type: CameraTransitionType): number {
  switch (type) {
    case 'crossfade':
      return 0;
    case 'slide':
      return 1;
    case 'push':
      return 2;
    case 'wipe':
      return 3;
    case 'zoomBlur':
      return 4;
    case 'dipToBlack':
      return 5;
    case 'dipToWhite':
      return 6;
    default:
      return 0;
  }
}

function mapDirectionToShaderId(dir: CameraTransitionDirection): number {
  switch (dir) {
    case 'left':
      return 0;
    case 'right':
      return 1;
    case 'up':
      return 2;
    case 'down':
      return 3;
  }
}

function isMultiPassTransition(
  trans: ActiveCameraTransition | null,
): trans is ActiveCameraTransition {
  return (
    trans !== null &&
    trans.type !== 'cut' &&
    trans.type !== 'spatial3d'
  );
}

/**
 * Multi-Pass WebGL2 Real-Time 3D Compositor:
 * - Full 3D perspective camera projection & orthographic HUD screen-space fixed pass
 * - Z-distance depth sorting + coplanar same-Z backface auto-flip (`autoFlipCoplanarOrder`)
 *   and per-object backface mirror/cull control (`SPEC.md` §4.2)
 * - Multi-pass FBO camera transitions: cut, spatial3d, crossfade, slide, push, wipe,
 *   zoomBlur, dipToBlack, dipToWhite (`SPEC.md` §4.3)
 * - Multi-layer Dual-Kawase Backdrop Blur + Liquid Glass bevel refraction, chromatic aberration,
 *   backdrop grading, directional specular rim, frost grain
 * - Arbitrary-depth Stencil Buffer `clipContent` masking in full 3D perspective
 * - Free View 3D wireframe helpers (canvas frame, grid, axes, all camera frustums & flight path)
 */
export class WebGL2Compositor {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private textureCache: WebGLTextureCache;
  private proceduralCache: ProceduralTextureCache;
  private videoManager: VideoTextureManager;
  private model3dRenderer: Model3DRenderer;

  private bgProgram: WebGLProgram;
  private blurProgram: WebGLProgram;
  private objProgram: WebGLProgram;
  private transitionProgram: WebGLProgram;
  private lineProgram: WebGLProgram;

  private fsQuadVao: WebGLVertexArrayObject;
  private fsQuadVbo: WebGLBuffer;
  private unitQuadVao: WebGLVertexArrayObject;
  private unitQuadVbo: WebGLBuffer;
  private lineVao: WebGLVertexArrayObject;
  private lineVbo: WebGLBuffer;

  private accumFbo: FramebufferBundle | null = null;
  private snapshotFbo: FramebufferBundle | null = null;
  private blurPingFbo: FramebufferBundle | null = null;
  private blurPongFbo: FramebufferBundle | null = null;
  private transitionFromFbo: FramebufferBundle | null = null;
  private transitionToFbo: FramebufferBundle | null = null;

  private lastFboWidth = 0;
  private lastFboHeight = 0;
  private lastCanvasWidth = 1920;
  private lastCanvasHeight = 1080;
  private lastPrunedObjectsRef: SlivieProject['objects'] | null = null;
  private lastPrunedAssetsRef: SlivieProject['assets'] | null = null;
  private syncPixelBuf = new Uint8Array(4);
  private framePlaybackSpeed = 1;
  private frameAudioDirection: AudioPlaybackDirection = 'normal';
  private frameMuteVideos = false;
  private frameActiveTrackByObjId: Record<string, string> = {};

  private lastStats: CompositorDrawStats = {
    worldRenderedIds: [],
    worldCulledIds: [],
    hudRenderedIds: [],
    transitionType: null,
    transitionProgress: 0,
    activeCameraId: null,
  };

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
    this.proceduralCache = new ProceduralTextureCache(gl, onAsyncAssetLoaded);
    this.videoManager = new VideoTextureManager(
      gl,
      this.textureCache,
      onAsyncAssetLoaded,
    );
    this.model3dRenderer = new Model3DRenderer(gl, onAsyncAssetLoaded);

    this.bgProgram = linkProgram(gl, FULLSCREEN_VERT_GLSL, BACKGROUND_FRAG_GLSL);
    this.blurProgram = linkProgram(gl, FULLSCREEN_VERT_GLSL, BLUR_FRAG_GLSL);
    this.objProgram = linkProgram(gl, OBJECT_VERT_GLSL, OBJECT_FRAG_GLSL);
    this.transitionProgram = linkProgram(
      gl,
      FULLSCREEN_VERT_GLSL,
      CAMERA_TRANSITION_FRAG_GLSL,
    );
    this.lineProgram = linkProgram(gl, LINE_3D_VERT_GLSL, LINE_3D_FRAG_GLSL);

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
    this.unitQuadVao = uVao;
    this.unitQuadVbo = uVbo;

    // Dynamic 3D line buffer for frustums & 3D spatial grid
    const lVao = gl.createVertexArray()!;
    const lVbo = gl.createBuffer()!;
    gl.bindVertexArray(lVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, lVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.lineVao = lVao;
    this.lineVbo = lVbo;
  }

  getInternalResolution(): { width: number; height: number } {
    return { width: this.lastFboWidth, height: this.lastFboHeight };
  }

  getLastDrawStats(): CompositorDrawStats {
    return this.lastStats;
  }

  getMediaDiagnostics(): CompositorMediaDiagnostics {
    return {
      videos: this.videoManager.getDiagnostics(),
      models3d: this.model3dRenderer.getDiagnostics(),
    };
  }

  getResourceStats(): CompositorResourceStats {
    const proc = this.proceduralCache.getCacheCounts();
    const gl = this.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const glRenderer = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? gl.getParameter(gl.RENDERER))
      : String(gl.getParameter(gl.RENDERER) ?? 'WebGL2');
    const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? 4096);
    return {
      imageTextures: this.textureCache.getCacheCount(),
      maskTextures: proc.maskTextures,
      overlayTextures: proc.overlayTextures,
      mathSvgImages: proc.mathSvgImages,
      videoEntries: this.videoManager.getCacheCount(),
      model3dEntries: this.model3dRenderer.getCacheCount(),
      fboWidth: this.lastFboWidth,
      fboHeight: this.lastFboHeight,
      glRenderer,
      maxTextureSize,
    };
  }

  finishGpuWork(): void {
    const gl = this.gl;
    gl.flush();
    // 1x1 readPixels forces a true synchronous cross-process fence across Chromium's GPU command buffer & hardware/SwiftShader queue
    if (this.accumFbo) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbo.fbo);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.syncPixelBuf);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.syncPixelBuf);
    }
  }

  private pruneUnusedCaches(project: SlivieProject): void {
    if (project.assets !== this.lastPrunedAssetsRef) {
      this.lastPrunedAssetsRef = project.assets;
      const validAssetIds = new Set(Object.keys(project.assets));
      this.textureCache.pruneUnusedAssets(validAssetIds);
      this.model3dRenderer.pruneUnusedAssets(validAssetIds);
    }
    if (project.objects !== this.lastPrunedObjectsRef) {
      this.lastPrunedObjectsRef = project.objects;
      const validObjectIds = new Set(Object.keys(project.objects));
      this.proceduralCache.pruneUnusedObjects(validObjectIds);
      this.videoManager.pruneUnusedObjects(validObjectIds);
    }
  }

  pauseAllVideos(): void {
    this.videoManager.pauseAllVideos();
  }

  hasPendingAsyncAssets(): boolean {
    return (
      this.textureCache.hasPendingLoads() ||
      this.proceduralCache.hasPendingLoads() ||
      this.videoManager.hasPendingLoads() ||
      this.model3dRenderer.hasPendingLoads()
    );
  }

  /**
   * Reads the full rendered `accumFbo` frame as bottom-up RGBA Uint8Array (size = fboW * fboH * 4).
   * Designed for zero-copy streaming into FFmpeg with `-vf vflip`.
   */
  readAccumFrameRgba(reusableBuffer?: Uint8Array): Uint8Array {
    if (!this.accumFbo) {
      return new Uint8Array(0);
    }
    const gl = this.gl;
    const w = this.accumFbo.width;
    const h = this.accumFbo.height;
    const byteLen = w * h * 4;
    const buf =
      reusableBuffer && reusableBuffer.byteLength === byteLen
        ? reusableBuffer
        : new Uint8Array(byteLen);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbo.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return buf;
  }

  /**
   * Renders ONLY the Liquid Glass surface of `targetObjectId` over the exact blurred backdrop
   * of all layers strictly behind it (supporting multi-layer Glass-over-Glass), crops to its
   * projected bounding box, and returns a top-down 2D canvas ready for PNG encoding (PPTX Mode A).
   */
  renderIsolatedGlassCropCanvas(params: {
    project: SlivieProject;
    evaluatedScene: EvaluatedSceneSnapshot;
    assetStatuses: Record<string, AssetAvailabilityInfo>;
    targetObjectId: string;
    cropLeft: number;
    cropTop: number;
    cropWidth: number;
    cropHeight: number;
    outputWidth?: number;
    outputHeight?: number;
    suppressOverlayAndStroke?: boolean;
  }): HTMLCanvasElement | null {
    const {
      project,
      evaluatedScene,
      assetStatuses,
      targetObjectId,
      cropLeft,
      cropTop,
      cropWidth,
      cropHeight,
      outputWidth,
      outputHeight,
      suppressOverlayAndStroke = true,
    } = params;
    const gl = this.gl;
    const canvasW = project.settings.width;
    const canvasH = project.settings.height;
    this.lastCanvasWidth = canvasW;
    this.lastCanvasHeight = canvasH;
    this.framePlaybackSpeed = 0;
    this.frameAudioDirection = 'normal';
    this.frameMuteVideos = true;
    this.frameActiveTrackByObjId = evaluatedScene.activeTrackIdByObjId;

    const fboW = Math.max(16, Math.round(outputWidth ?? canvasW));
    const fboH = Math.max(16, Math.round(outputHeight ?? canvasH));
    const q = fboW / Math.max(1, canvasW);

    this.ensureFramebuffers(fboW, fboH);
    this.ensureTransitionFramebuffers(fboW, fboH);
    const accum = this.accumFbo!;
    const isoFbo = this.transitionToFbo!;

    const {
      trackRankByObjId,
      insertionOrderByObjId,
      clipStartTimeByObjId,
      isTrackMutedByObjId,
    } = this.buildObjectRankMaps(project, evaluatedScene, evaluatedScene.timelineTime);
    const activeVideoObjectIds = new Set<string>();

    const captured: {
      found: boolean;
      obj?: SceneObject;
      worldMat?: Mat4;
      viewProjMat?: Mat4;
      cameraPosGl?: Vec3;
      mvpMat?: Mat4;
      viewModelDirMat?: Float32Array;
      clipStartTime?: number;
      isTrackMuted?: boolean;
    } = { found: false };

    const camEval = evaluatedScene.cameraEvaluation;
    this.renderWorldPassIntoTarget({
      targetFbo: accum,
      camera: camEval.resolvedCamera,
      project,
      resolvedScene: evaluatedScene,
      assetStatuses,
      currentTime: evaluatedScene.timelineTime,
      isPlaying: false,
      fboW,
      fboH,
      qualityScale: q,
      effectBypass: false,
      trackRankByObjId,
      insertionOrderByObjId,
      clipStartTimeByObjId,
      isTrackMutedByObjId,
      activeVideoObjectIds,
      stopBeforeObjectId: targetObjectId,
      capturedTarget: captured,
    });

    if (!captured.found) {
      this.renderHudPassIntoTarget({
        targetFbo: accum,
        project,
        resolvedScene: evaluatedScene,
        assetStatuses,
        currentTime: evaluatedScene.timelineTime,
        isPlaying: false,
        fboW,
        fboH,
        qualityScale: q,
        effectBypass: false,
        trackRankByObjId,
        clipStartTimeByObjId,
        isTrackMutedByObjId,
        activeVideoObjectIds,
        stopBeforeObjectId: targetObjectId,
        capturedTarget: captured,
      });
    }

    if (!captured.found || !captured.obj || !captured.mvpMat || !captured.viewModelDirMat || !captured.worldMat || !captured.viewProjMat || !captured.cameraPosGl) {
      return null;
    }

    const targetObj = suppressOverlayAndStroke
      ? ({
          ...captured.obj,
          material: {
            ...captured.obj.material,
            stroke: { ...captured.obj.material.stroke, enabled: false },
          },
        } as SceneObject)
      : captured.obj;

    // Run Dual-Kawase blur on the accumulated scene strictly behind targetObj
    const backdropTex = this.runBackdropBlurPass(
      accum,
      targetObj.material.glass.backdropBlur,
      q,
      fboW,
      fboH,
    );

    // Clear isoFbo to fully transparent (0,0,0,0) and render ONLY targetObj's Liquid Glass pass
    gl.bindFramebuffer(gl.FRAMEBUFFER, isoFbo.fbo);
    gl.viewport(0, 0, fboW, fboH);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );

    gl.useProgram(this.objProgram);
    this.uploadObjectGeometryUniforms(
      targetObj,
      captured.mvpMat,
      captured.viewModelDirMat,
      false,
      true,
      q,
    );
    this.uploadObjectMaterialUniforms(
      targetObj,
      project,
      assetStatuses,
      evaluatedScene.timelineTime,
      false,
      captured.clipStartTime ?? 0,
      captured.isTrackMuted ?? false,
      activeVideoObjectIds,
      fboW,
      fboH,
      true,
      backdropTex,
      q,
      false,
    );
    if (suppressOverlayAndStroke) {
      gl.uniform1i(gl.getUniformLocation(this.objProgram, 'u_overlayEnabled'), 0);
    }

    gl.bindVertexArray(this.unitQuadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);

    return this.extractCropCanvasFromFbo(
      isoFbo,
      cropLeft,
      cropTop,
      cropWidth,
      cropHeight,
      canvasW,
      canvasH,
    );
  }

  /**
   * Renders a single object (such as a 3D GLTF model) in isolation onto a transparent canvas
   * cropped to its projected bounding box (used by PPTX Mode A).
   */
  renderIsolatedObjectCropCanvas(params: {
    project: SlivieProject;
    evaluatedScene: EvaluatedSceneSnapshot;
    assetStatuses: Record<string, AssetAvailabilityInfo>;
    targetObjectId: string;
    cropLeft: number;
    cropTop: number;
    cropWidth: number;
    cropHeight: number;
    outputWidth?: number;
    outputHeight?: number;
  }): HTMLCanvasElement | null {
    const {
      project,
      evaluatedScene,
      assetStatuses,
      targetObjectId,
      cropLeft,
      cropTop,
      cropWidth,
      cropHeight,
      outputWidth,
      outputHeight,
    } = params;
    const targetObj = evaluatedScene.objects[targetObjectId];
    if (!targetObj) return null;

    const gl = this.gl;
    const canvasW = project.settings.width;
    const canvasH = project.settings.height;
    const fboW = Math.max(16, Math.round(outputWidth ?? canvasW));
    const fboH = Math.max(16, Math.round(outputHeight ?? canvasH));
    const q = fboW / Math.max(1, canvasW);

    this.ensureFramebuffers(fboW, fboH);
    this.ensureTransitionFramebuffers(fboW, fboH);
    const isoFbo = this.transitionToFbo!;

    gl.bindFramebuffer(gl.FRAMEBUFFER, isoFbo.fbo);
    gl.viewport(0, 0, fboW, fboH);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    const cam = evaluatedScene.cameraEvaluation.resolvedCamera;
    const camMatrices = computeCameraMatrices(cam, canvasW, canvasH);
    const worldMat = computeWorldMat4(targetObjectId, evaluatedScene.objects);
    const isHud = evaluatedScene.effectiveSpaceByObjId[targetObjectId] === 'hud';
    const viewProjMat = isHud
      ? mat4OrthoCanvas(canvasW, canvasH)
      : camMatrices.viewProjMat;
    const mvpMat = mat4Multiply(viewProjMat, worldMat);
    const viewModelDirMat = mat4ExtractUpper3x3(
      isHud ? worldMat : mat4Multiply(camMatrices.viewMat, worldMat),
    );

    this.renderSingleObject({
      targetFbo: isoFbo,
      obj: targetObj,
      worldMat,
      viewProjMat,
      cameraPosGl: isHud
        ? { x: canvasW * 0.5, y: -canvasH * 0.5, z: 2000 }
        : camMatrices.position,
      mvpMat,
      viewModelDirMat,
      project,
      assetStatuses,
      currentTime: evaluatedScene.timelineTime,
      isPlaying: false,
      clipStartTime: 0,
      isTrackMuted: true,
      activeVideoObjectIds: new Set<string>(),
      fboW,
      fboH,
      qualityScale: q,
      effectBypass: true,
      stencilLevel: 0,
    });

    return this.extractCropCanvasFromFbo(
      isoFbo,
      cropLeft,
      cropTop,
      cropWidth,
      cropHeight,
      canvasW,
      canvasH,
    );
  }

  private extractCropCanvasFromFbo(
    fbo: FramebufferBundle,
    cropLeft: number,
    cropTop: number,
    cropWidth: number,
    cropHeight: number,
    canvasW: number,
    canvasH: number,
  ): HTMLCanvasElement | null {
    const gl = this.gl;
    const sx = fbo.width / Math.max(1, canvasW);
    const sy = fbo.height / Math.max(1, canvasH);

    const pxLeft = Math.max(0, Math.min(fbo.width - 1, Math.floor(cropLeft * sx)));
    const pxTop = Math.max(0, Math.min(fbo.height - 1, Math.floor(cropTop * sy)));
    const pxW = Math.max(
      2,
      Math.min(fbo.width - pxLeft, Math.ceil(cropWidth * sx)),
    );
    const pxH = Math.max(
      2,
      Math.min(fbo.height - pxTop, Math.ceil(cropHeight * sy)),
    );

    const glY = Math.max(0, fbo.height - (pxTop + pxH));
    const rawBottomUp = new Uint8Array(pxW * pxH * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.fbo);
    gl.readPixels(pxLeft, glY, pxW, pxH, gl.RGBA, gl.UNSIGNED_BYTE, rawBottomUp);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = pxW;
    outCanvas.height = pxH;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return null;

    const imgData = ctx.createImageData(pxW, pxH);
    const rowBytes = pxW * 4;
    for (let y = 0; y < pxH; y++) {
      const srcRow = (pxH - 1 - y) * rowBytes;
      const dstRow = y * rowBytes;
      imgData.data.set(rawBottomUp.subarray(srcRow, srcRow + rowBytes), dstRow);
    }
    ctx.putImageData(imgData, 0, 0);
    return outCanvas;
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
        Math.floor(
          (canvasX / Math.max(1, this.lastCanvasWidth)) * this.accumFbo.width,
        ),
      ),
    );
    const fy = Math.max(
      0,
      Math.min(
        this.accumFbo.height - 1,
        Math.floor(
          (1 - canvasY / Math.max(1, this.lastCanvasHeight)) *
            this.accumFbo.height,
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
      isPlaying = false,
      previewQuality,
      effectBypass,
      cameraOverride,
      show3dHelpers = false,
      renderHud = true,
      selectedCameraId = null,
      playbackSpeed,
      audioDirection = 'normal',
      muteVideos = false,
      blackout = false,
      outputWidth,
      outputHeight,
    } = params;
    const gl = this.gl;
    this.pruneUnusedCaches(project);
    const resolvedScene =
      evaluatedScene ?? evaluateProjectAtTime(project, currentTime);

    this.framePlaybackSpeed =
      playbackSpeed !== undefined ? playbackSpeed : isPlaying ? 1 : 0;
    this.frameAudioDirection = audioDirection;
    this.frameMuteVideos = muteVideos;
    this.frameActiveTrackByObjId = resolvedScene.activeTrackIdByObjId;

    const canvasW = project.settings.width;
    const canvasH = project.settings.height;
    this.lastCanvasWidth = canvasW;
    this.lastCanvasHeight = canvasH;

    const q = outputWidth
      ? outputWidth / Math.max(1, canvasW)
      : qualityToMultiplier(previewQuality);
    const fboW = outputWidth
      ? Math.max(16, Math.round(outputWidth))
      : Math.max(16, Math.round(canvasW * q));
    const fboH = outputHeight
      ? Math.max(16, Math.round(outputHeight))
      : Math.max(16, Math.round(canvasH * q));

    this.ensureFramebuffers(fboW, fboH);
    if (this.canvas.width !== fboW || this.canvas.height !== fboH) {
      this.canvas.width = fboW;
      this.canvas.height = fboH;
    }

    const accum = this.accumFbo!;

    // Blackout Mode (SPEC.md §7.2): Output complete pure black (#000000) & pause video textures
    if (blackout) {
      this.videoManager.pauseAllVideos();
      gl.bindFramebuffer(gl.FRAMEBUFFER, accum.fbo);
      gl.viewport(0, 0, fboW, fboH);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);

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

      this.lastStats = {
        worldRenderedIds: [],
        worldCulledIds: [],
        hudRenderedIds: [],
        transitionType: null,
        transitionProgress: 0,
        activeCameraId: resolvedScene.cameraEvaluation.activeCameraId,
      };
      return;
    }
    const camEval = resolvedScene.cameraEvaluation;
    const activeTransition = cameraOverride ? null : camEval.transition;

    // Build track priority, clip start times, mute status & insertion rank maps once per frame
    const {
      trackRankByObjId,
      insertionOrderByObjId,
      clipStartTimeByObjId,
      isTrackMutedByObjId,
    } = this.buildObjectRankMaps(project, resolvedScene, currentTime);

    const activeVideoObjectIds = new Set<string>();
    const worldRenderedIds: string[] = [];
    const worldCulledIds: string[] = [];
    const hudRenderedIds: string[] = [];

    // 1. World Space 3D Render Pass (single camera, spatial3d flight, or multi-pass FBO transition)
    if (isMultiPassTransition(activeTransition)) {
      this.ensureTransitionFramebuffers(fboW, fboH);
      const fromFbo = this.transitionFromFbo!;
      const toFbo = this.transitionToFbo!;

      this.renderWorldPassIntoTarget({
        targetFbo: fromFbo,
        camera: activeTransition.fromCamera,
        project,
        resolvedScene,
        assetStatuses,
        currentTime,
        isPlaying,
        fboW,
        fboH,
        qualityScale: q,
        effectBypass,
        trackRankByObjId,
        insertionOrderByObjId,
        clipStartTimeByObjId,
        isTrackMutedByObjId,
        activeVideoObjectIds,
      });

      const toStats = this.renderWorldPassIntoTarget({
        targetFbo: toFbo,
        camera: activeTransition.toCamera,
        project,
        resolvedScene,
        assetStatuses,
        currentTime,
        isPlaying,
        fboW,
        fboH,
        qualityScale: q,
        effectBypass,
        trackRankByObjId,
        insertionOrderByObjId,
        clipStartTimeByObjId,
        isTrackMutedByObjId,
        activeVideoObjectIds,
      });
      worldRenderedIds.push(...toStats.rendered);
      worldCulledIds.push(...toStats.culled);

      this.renderTransitionComposite({
        targetFbo: accum,
        fromTex: fromFbo.colorTex,
        toTex: toFbo.colorTex,
        transition: activeTransition,
        fboW,
        fboH,
      });
    } else {
      const renderCam = cameraOverride ?? camEval.resolvedCamera;
      const stats = this.renderWorldPassIntoTarget({
        targetFbo: accum,
        camera: renderCam,
        project,
        resolvedScene,
        assetStatuses,
        currentTime,
        isPlaying,
        fboW,
        fboH,
        qualityScale: q,
        effectBypass,
        trackRankByObjId,
        insertionOrderByObjId,
        clipStartTimeByObjId,
        isTrackMutedByObjId,
        activeVideoObjectIds,
      });
      worldRenderedIds.push(...stats.rendered);
      worldCulledIds.push(...stats.culled);

      if (show3dHelpers) {
        this.render3dSceneHelpers({
          targetFbo: accum,
          observerCamera: renderCam,
          project,
          resolvedScene,
          selectedCameraId,
          fboW,
          fboH,
        });
      }
    }

    // 2. HUD Screen-Space Fixed Render Pass (ignores 3D camera transform & transitions)
    if (renderHud) {
      const hudIds = this.renderHudPassIntoTarget({
        targetFbo: accum,
        project,
        resolvedScene,
        assetStatuses,
        currentTime,
        isPlaying,
        fboW,
        fboH,
        qualityScale: q,
        effectBypass,
        trackRankByObjId,
        clipStartTimeByObjId,
        isTrackMutedByObjId,
        activeVideoObjectIds,
      });
      hudRenderedIds.push(...hudIds);
    }

    // Pause & mute any video elements whose clips are not active on the current frame
    this.videoManager.pauseInactiveVideos(activeVideoObjectIds);

    this.lastStats = {
      worldRenderedIds,
      worldCulledIds,
      hudRenderedIds,
      transitionType: activeTransition ? activeTransition.type : null,
      transitionProgress: activeTransition ? activeTransition.easedProgress : 0,
      activeCameraId: camEval.activeCameraId,
    };

    // 3. Blit accumFbo to default canvas framebuffer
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

  private buildObjectRankMaps(
    project: SlivieProject,
    resolvedScene: EvaluatedSceneSnapshot,
    currentTime: number,
  ): {
    trackRankByObjId: Map<string, number>;
    insertionOrderByObjId: Map<string, number>;
    clipStartTimeByObjId: Map<string, number>;
    isTrackMutedByObjId: Map<string, boolean>;
  } {
    const trackOrderMap = new Map<string, number>();
    const trackById = new Map(project.tracks.map((t) => [t.id, t]));
    const visibleTrackIds = new Set<string>();
    const anyTrackSolo = project.tracks.some((t) => !t.isGroup && t.solo);

    const isTrackMutedEffective = (trackId: string): boolean => {
      const t = trackById.get(trackId);
      if (!t) return false;
      if (anyTrackSolo && !t.solo) return true;
      let curr: typeof t | undefined = t;
      const seen = new Set<string>();
      while (curr && !seen.has(curr.id)) {
        seen.add(curr.id);
        if (curr.muted) return true;
        curr = curr.parentTrackId ? trackById.get(curr.parentTrackId) : undefined;
      }
      return false;
    };

    project.tracks.forEach((trk, idx) => {
      trackOrderMap.set(trk.id, idx);
      if (isTrackEffectivelyVisible(trk.id, project.tracks)) {
        visibleTrackIds.add(trk.id);
      }
    });

    const trackRankByObjId = new Map<string, number>();
    const clipStartTimeByObjId = new Map<string, number>();
    const isTrackMutedByObjId = new Map<string, boolean>();
    for (const clip of Object.values(project.clips)) {
      if (clip.kind === 'object') {
        if (!visibleTrackIds.has(clip.trackId)) continue;
        const inRange =
          currentTime >= clip.startTime - 1e-4 &&
          currentTime <= clip.startTime + clip.duration + 1e-4;
        if (!inRange && trackRankByObjId.has(clip.objectId)) continue;
        const rank = trackOrderMap.get(clip.trackId) ?? 999;
        const prev = trackRankByObjId.get(clip.objectId);
        if (prev === undefined || rank < prev || inRange) {
          if (prev === undefined || rank < prev) {
            trackRankByObjId.set(clip.objectId, rank);
            clipStartTimeByObjId.set(clip.objectId, clip.startTime);
            isTrackMutedByObjId.set(
              clip.objectId,
              isTrackMutedEffective(clip.trackId),
            );
          }
        }
      }
    }

    // Insertion order with hierarchy depth bias so children naturally sit above their non-clipping parent on same track
    const insertionOrderByObjId = new Map<string, number>();
    const objKeys = Object.keys(resolvedScene.objects);
    const computeDepth = (oid: string): number => {
      let depth = 0;
      let curr = resolvedScene.objects[oid]?.parentId ?? null;
      const seen = new Set<string>([oid]);
      while (curr && resolvedScene.objects[curr] && !seen.has(curr)) {
        seen.add(curr);
        depth += 1;
        curr = resolvedScene.objects[curr].parentId;
      }
      return depth;
    };
    objKeys.forEach((oid, idx) => {
      insertionOrderByObjId.set(oid, idx + computeDepth(oid) * 1000);
    });

    return {
      trackRankByObjId,
      insertionOrderByObjId,
      clipStartTimeByObjId,
      isTrackMutedByObjId,
    };
  }

  private renderWorldPassIntoTarget(params: {
    targetFbo: FramebufferBundle;
    camera: CameraNode;
    project: SlivieProject;
    resolvedScene: EvaluatedSceneSnapshot;
    assetStatuses: Record<string, AssetAvailabilityInfo>;
    currentTime: number;
    isPlaying: boolean;
    fboW: number;
    fboH: number;
    qualityScale: number;
    effectBypass: boolean;
    trackRankByObjId: Map<string, number>;
    insertionOrderByObjId: Map<string, number>;
    clipStartTimeByObjId: Map<string, number>;
    isTrackMutedByObjId: Map<string, boolean>;
    activeVideoObjectIds: Set<string>;
    stopBeforeObjectId?: string;
    capturedTarget?: {
      found: boolean;
      obj?: SceneObject;
      worldMat?: Mat4;
      viewProjMat?: Mat4;
      cameraPosGl?: Vec3;
      mvpMat?: Mat4;
      viewModelDirMat?: Float32Array;
      clipStartTime?: number;
      isTrackMuted?: boolean;
    };
  }): { rendered: string[]; culled: string[] } {
    const {
      targetFbo,
      camera,
      project,
      resolvedScene,
      assetStatuses,
      currentTime,
      isPlaying,
      fboW,
      fboH,
      qualityScale,
      effectBypass,
      trackRankByObjId,
      insertionOrderByObjId,
      clipStartTimeByObjId,
      isTrackMutedByObjId,
      activeVideoObjectIds,
      stopBeforeObjectId,
      capturedTarget,
    } = params;

    const gl = this.gl;
    const canvasW = project.settings.width;
    const canvasH = project.settings.height;
    const resolvedObjects = resolvedScene.objects;
    const activeObjectIds = resolvedScene.activeObjectIds;

    // 1. Bind targetFbo & clear color + stencil
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
    gl.viewport(0, 0, fboW, fboH);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.clearColor(0.05, 0.07, 0.11, 1.0);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    // 2. Background pass
    this.renderBackgroundPass(project.settings.background);

    // 3. Collect active world objects; group children ONLY under active clipping containers (clipContent === true)
    //    so non-clipping parent/child hierarchies freely participate in global 3D Z-sorting and coplanar auto-flip.
    const camMatrices = computeCameraMatrices(camera, canvasW, canvasH);
    const clippedChildrenByParent = new Map<string, SceneObject[]>();
    const topLevelWorldObjects: SceneObject[] = [];

    const findNearestClippingAncestor = (obj: SceneObject): string | null => {
      let curr = obj.parentId;
      const seen = new Set<string>([obj.id]);
      while (curr && resolvedObjects[curr] && !seen.has(curr)) {
        seen.add(curr);
        const p = resolvedObjects[curr];
        if (
          p.clipContent &&
          activeObjectIds.has(p.id) &&
          resolvedScene.effectiveSpaceByObjId[p.id] === 'world'
        ) {
          return p.id;
        }
        curr = p.parentId;
      }
      return null;
    };

    for (const obj of Object.values(resolvedObjects)) {
      if (!activeObjectIds.has(obj.id)) continue;
      if (resolvedScene.effectiveSpaceByObjId[obj.id] !== 'world') continue;

      const clipParentId = findNearestClippingAncestor(obj);
      if (clipParentId) {
        const list = clippedChildrenByParent.get(clipParentId) ?? [];
        list.push(obj);
        clippedChildrenByParent.set(clipParentId, list);
      } else {
        topLevelWorldObjects.push(obj);
      }
    }

    const rendered: string[] = [];
    const culled: string[] = [];

    gl.enable(gl.STENCIL_TEST);

    const renderWorldCandidates = (
      candidates: SceneObject[],
      stencilLevel: number,
    ): void => {
      const sortedItems = resolveWorldDrawOrder({
        candidates,
        allObjects: resolvedObjects,
        camera,
        canvasWidth: canvasW,
        canvasHeight: canvasH,
        trackRankByObjId,
        insertionOrderByObjId,
      });

      for (const item of sortedItems) {
        if (capturedTarget?.found) return;
        const node = item.obj;
        const mvpMat = mat4Multiply(camMatrices.viewProjMat, item.worldMat);
        const viewModelMat = mat4Multiply(camMatrices.viewMat, item.worldMat);
        const viewModelDirMat = mat4ExtractUpper3x3(viewModelMat);

        if (stopBeforeObjectId && node.id === stopBeforeObjectId && capturedTarget) {
          capturedTarget.found = true;
          capturedTarget.obj = node;
          capturedTarget.worldMat = item.worldMat;
          capturedTarget.viewProjMat = camMatrices.viewProjMat;
          capturedTarget.cameraPosGl = camMatrices.position;
          capturedTarget.mvpMat = mvpMat;
          capturedTarget.viewModelDirMat = viewModelDirMat;
          capturedTarget.clipStartTime = clipStartTimeByObjId.get(node.id) ?? 0;
          capturedTarget.isTrackMuted = isTrackMutedByObjId.get(node.id) ?? false;
          return;
        }

        const clippedChildren = clippedChildrenByParent.get(node.id);
        const hasClippedChildren =
          node.clipContent &&
          clippedChildren !== undefined &&
          clippedChildren.length > 0 &&
          stencilLevel < 254;

        // If viewing a clipping container from behind with autoFlipCoplanarOrder enabled,
        // front-surface children draw first under the stencil mask, then container draws over them!
        if (hasClippedChildren && item.coplanarFlipped) {
          const frontSideChildren = clippedChildren.filter(
            (c) => c.transform.z >= -1e-4,
          );
          const backSideChildren = clippedChildren.filter(
            (c) => c.transform.z < -1e-4,
          );

          if (frontSideChildren.length > 0) {
            this.writeStencilMask(
              targetFbo,
              node,
              mvpMat,
              stencilLevel,
              'increment',
              qualityScale,
            );
            renderWorldCandidates(frontSideChildren, stencilLevel + 1);
            this.writeStencilMask(
              targetFbo,
              node,
              mvpMat,
              stencilLevel + 1,
              'decrement',
              qualityScale,
            );
          }

          if (item.culled) {
            culled.push(node.id);
          } else {
            this.renderSingleObject({
              targetFbo,
              obj: node,
              worldMat: item.worldMat,
              viewProjMat: camMatrices.viewProjMat,
              cameraPosGl: camMatrices.position,
              mvpMat,
              viewModelDirMat,
              project,
              assetStatuses,
              currentTime,
              isPlaying,
              clipStartTime: clipStartTimeByObjId.get(node.id) ?? 0,
              isTrackMuted: isTrackMutedByObjId.get(node.id) ?? false,
              activeVideoObjectIds,
              fboW,
              fboH,
              qualityScale,
              effectBypass,
              stencilLevel,
            });
            rendered.push(node.id);
          }

          if (backSideChildren.length > 0) {
            this.writeStencilMask(
              targetFbo,
              node,
              mvpMat,
              stencilLevel,
              'increment',
              qualityScale,
            );
            renderWorldCandidates(backSideChildren, stencilLevel + 1);
            this.writeStencilMask(
              targetFbo,
              node,
              mvpMat,
              stencilLevel + 1,
              'decrement',
              qualityScale,
            );
          }
          continue;
        }

        if (item.culled) {
          culled.push(node.id);
        } else {
          this.renderSingleObject({
            targetFbo,
            obj: node,
            worldMat: item.worldMat,
            viewProjMat: camMatrices.viewProjMat,
            cameraPosGl: camMatrices.position,
            mvpMat,
            viewModelDirMat,
            project,
            assetStatuses,
            currentTime,
            isPlaying,
            clipStartTime: clipStartTimeByObjId.get(node.id) ?? 0,
            isTrackMuted: isTrackMutedByObjId.get(node.id) ?? false,
            activeVideoObjectIds,
            fboW,
            fboH,
            qualityScale,
            effectBypass,
            stencilLevel,
          });
          rendered.push(node.id);
        }

        if (hasClippedChildren) {
          this.writeStencilMask(
            targetFbo,
            node,
            mvpMat,
            stencilLevel,
            'increment',
            qualityScale,
          );
          renderWorldCandidates(clippedChildren, stencilLevel + 1);
          this.writeStencilMask(
            targetFbo,
            node,
            mvpMat,
            stencilLevel + 1,
            'decrement',
            qualityScale,
          );
        }
      }
    };

    renderWorldCandidates(topLevelWorldObjects, 0);
    gl.disable(gl.STENCIL_TEST);

    return { rendered, culled };
  }

  private renderHudPassIntoTarget(params: {
    targetFbo: FramebufferBundle;
    project: SlivieProject;
    resolvedScene: EvaluatedSceneSnapshot;
    assetStatuses: Record<string, AssetAvailabilityInfo>;
    currentTime: number;
    isPlaying: boolean;
    fboW: number;
    fboH: number;
    qualityScale: number;
    effectBypass: boolean;
    trackRankByObjId: Map<string, number>;
    clipStartTimeByObjId: Map<string, number>;
    isTrackMutedByObjId: Map<string, boolean>;
    activeVideoObjectIds: Set<string>;
    stopBeforeObjectId?: string;
    capturedTarget?: {
      found: boolean;
      obj?: SceneObject;
      worldMat?: Mat4;
      viewProjMat?: Mat4;
      cameraPosGl?: Vec3;
      mvpMat?: Mat4;
      viewModelDirMat?: Float32Array;
      clipStartTime?: number;
      isTrackMuted?: boolean;
    };
  }): string[] {
    const {
      targetFbo,
      project,
      resolvedScene,
      assetStatuses,
      currentTime,
      isPlaying,
      fboW,
      fboH,
      qualityScale,
      effectBypass,
      trackRankByObjId,
      clipStartTimeByObjId,
      isTrackMutedByObjId,
      activeVideoObjectIds,
      stopBeforeObjectId,
      capturedTarget,
    } = params;

    const gl = this.gl;
    const resolvedObjects = resolvedScene.objects;
    const activeObjectIds = resolvedScene.activeObjectIds;

    const hudObjects: SceneObject[] = [];
    for (const obj of Object.values(resolvedObjects)) {
      if (!activeObjectIds.has(obj.id)) continue;
      if (resolvedScene.effectiveSpaceByObjId[obj.id] === 'hud') {
        hudObjects.push(obj);
      }
    }
    if (hudObjects.length === 0) return [];

    const hudOrthoProj = mat4OrthoCanvas(
      project.settings.width,
      project.settings.height,
    );
    const identityView = mat4Identity();

    const compareHudOrder = (a: SceneObject, b: SceneObject): number => {
      const za = computeWorldZ(a.id, resolvedObjects);
      const zb = computeWorldZ(b.id, resolvedObjects);
      if (Math.abs(za - zb) > 1e-4) return za - zb;
      const ra = trackRankByObjId.get(a.id) ?? 999;
      const rb = trackRankByObjId.get(b.id) ?? 999;
      return rb - ra;
    };

    const hudSet = new Set(hudObjects.map((o) => o.id));
    const childrenByParent = new Map<string | null, SceneObject[]>();
    for (const obj of hudObjects) {
      const parentKey =
        obj.parentId && hudSet.has(obj.parentId) ? obj.parentId : null;
      const list = childrenByParent.get(parentKey) ?? [];
      list.push(obj);
      childrenByParent.set(parentKey, list);
    }
    for (const [, list] of childrenByParent) {
      list.sort(compareHudOrder);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
    gl.viewport(0, 0, fboW, fboH);
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.STENCIL_TEST);

    const renderedIds: string[] = [];

    const renderHudSubtree = (node: SceneObject, stencilLevel: number): void => {
      if (capturedTarget?.found) return;
      const worldMat = computeWorldMat4(node.id, resolvedObjects);
      const mvpMat = mat4Multiply(hudOrthoProj, worldMat);
      const viewModelDirMat = mat4ExtractUpper3x3(
        mat4Multiply(identityView, worldMat),
      );
      const hudCamPos: Vec3 = {
        x: project.settings.width * 0.5,
        y: -project.settings.height * 0.5,
        z: 2000,
      };

      if (stopBeforeObjectId && node.id === stopBeforeObjectId && capturedTarget) {
        capturedTarget.found = true;
        capturedTarget.obj = node;
        capturedTarget.worldMat = worldMat;
        capturedTarget.viewProjMat = hudOrthoProj;
        capturedTarget.cameraPosGl = hudCamPos;
        capturedTarget.mvpMat = mvpMat;
        capturedTarget.viewModelDirMat = viewModelDirMat;
        capturedTarget.clipStartTime = clipStartTimeByObjId.get(node.id) ?? 0;
        capturedTarget.isTrackMuted = isTrackMutedByObjId.get(node.id) ?? false;
        return;
      }

      this.renderSingleObject({
        targetFbo,
        obj: node,
        worldMat,
        viewProjMat: hudOrthoProj,
        cameraPosGl: hudCamPos,
        mvpMat,
        viewModelDirMat,
        project,
        assetStatuses,
        currentTime,
        isPlaying,
        clipStartTime: clipStartTimeByObjId.get(node.id) ?? 0,
        isTrackMuted: isTrackMutedByObjId.get(node.id) ?? false,
        activeVideoObjectIds,
        fboW,
        fboH,
        qualityScale,
        effectBypass,
        stencilLevel,
      });
      renderedIds.push(node.id);

      const children = childrenByParent.get(node.id);
      if (!children || children.length === 0) return;

      if (node.clipContent && stencilLevel < 254) {
        this.writeStencilMask(
          targetFbo,
          node,
          mvpMat,
          stencilLevel,
          'increment',
          qualityScale,
        );
        for (const child of children) {
          renderHudSubtree(child, stencilLevel + 1);
        }
        this.writeStencilMask(
          targetFbo,
          node,
          mvpMat,
          stencilLevel + 1,
          'decrement',
          qualityScale,
        );
      } else {
        for (const child of children) {
          renderHudSubtree(child, stencilLevel);
        }
      }
    };

    const roots = childrenByParent.get(null) ?? [];
    for (const root of roots) {
      renderHudSubtree(root, 0);
    }

    gl.disable(gl.STENCIL_TEST);
    return renderedIds;
  }

  private renderTransitionComposite(params: {
    targetFbo: FramebufferBundle;
    fromTex: WebGLTexture;
    toTex: WebGLTexture;
    transition: ActiveCameraTransition;
    fboW: number;
    fboH: number;
  }): void {
    const { targetFbo, fromTex, toTex, transition, fboW, fboH } = params;
    const gl = this.gl;

    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
    gl.viewport(0, 0, fboW, fboH);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);

    gl.useProgram(this.transitionProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fromTex);
    gl.uniform1i(
      gl.getUniformLocation(this.transitionProgram, 'u_fromTex'),
      0,
    );
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, toTex);
    gl.uniform1i(gl.getUniformLocation(this.transitionProgram, 'u_toTex'), 1);

    gl.uniform1i(
      gl.getUniformLocation(this.transitionProgram, 'u_transitionType'),
      mapTransitionTypeToShaderId(transition.type),
    );
    gl.uniform1f(
      gl.getUniformLocation(this.transitionProgram, 'u_progress'),
      transition.easedProgress,
    );
    gl.uniform1i(
      gl.getUniformLocation(this.transitionProgram, 'u_direction'),
      mapDirectionToShaderId(transition.direction),
    );

    gl.bindVertexArray(this.fsQuadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  private render3dSceneHelpers(params: {
    targetFbo: FramebufferBundle;
    observerCamera: CameraNode;
    project: SlivieProject;
    resolvedScene: EvaluatedSceneSnapshot;
    selectedCameraId: string | null;
    fboW: number;
    fboH: number;
  }): void {
    const {
      targetFbo,
      observerCamera,
      project,
      resolvedScene,
      selectedCameraId,
      fboW,
      fboH,
    } = params;
    const gl = this.gl;
    const canvasW = project.settings.width;
    const canvasH = project.settings.height;
    const obsMatrices = computeCameraMatrices(observerCamera, canvasW, canvasH);

    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
    gl.viewport(0, 0, fboW, fboH);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );

    gl.useProgram(this.lineProgram);
    gl.uniformMatrix4fv(
      gl.getUniformLocation(this.lineProgram, 'u_viewProjMat'),
      false,
      obsMatrices.viewProjMat,
    );

    const drawLines = (
      verts: number[],
      rgba: [number, number, number, number],
    ): void => {
      if (verts.length < 6) return;
      gl.uniform4f(
        gl.getUniformLocation(this.lineProgram, 'u_color'),
        rgba[0],
        rgba[1],
        rgba[2],
        rgba[3],
      );
      gl.bindVertexArray(this.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.LINES, 0, verts.length / 3);
      gl.bindVertexArray(null);
    };

    // 1. 3D Floor Reference Grid (XZ plane below the canvas at y = canvasH -> Y_gl = -canvasH)
    const floorY = -canvasH;
    const gridVerts: number[] = [];
    const gridStep = 240;
    const minX = -canvasW * 0.5;
    const maxX = canvasW * 1.5;
    const minZ = -1440;
    const maxZ = 1440;
    for (let x = minX; x <= maxX + 1; x += gridStep) {
      gridVerts.push(x, floorY, minZ, x, floorY, maxZ);
    }
    for (let z = minZ; z <= maxZ + 1; z += gridStep) {
      gridVerts.push(minX, floorY, z, maxX, floorY, z);
    }
    drawLines(gridVerts, [0.58, 0.68, 0.85, 0.22]);

    // 2. Canvas Boundary Frame at Z = 0
    const frameVerts = [
      0, 0, 0, canvasW, 0, 0,
      canvasW, 0, 0, canvasW, -canvasH, 0,
      canvasW, -canvasH, 0, 0, -canvasH, 0,
      0, -canvasH, 0, 0, 0, 0,
    ];
    drawLines(frameVerts, [0.22, 0.74, 0.97, 0.85]);

    // 3. World Origin Axes at Canvas Center (X = Red, Y = Green, +Z Front Normal = Blue)
    const cx = canvasW * 0.5;
    const cy = -canvasH * 0.5;
    const axisLen = 220;
    drawLines([cx, cy, 0, cx + axisLen, cy, 0], [0.95, 0.28, 0.28, 0.92]);
    drawLines([cx, cy, 0, cx, cy + axisLen, 0], [0.22, 0.85, 0.45, 0.92]);
    drawLines([cx, cy, 0, cx, cy, axisLen], [0.25, 0.55, 1.0, 0.95]);

    // 4. All Camera Frustums (SPEC.md §4.5)
    const activeCamId = resolvedScene.cameraEvaluation.activeCameraId;
    for (const cam of Object.values(project.cameras)) {
      const frustumVerts = buildCameraFrustumLineSegments(
        cam,
        canvasW,
        canvasH,
        1050,
      );
      const isSelected = selectedCameraId === cam.id;
      const isActive = activeCamId === cam.id;
      const color: [number, number, number, number] = isSelected
        ? [0.98, 0.75, 0.14, 0.98]
        : isActive
          ? [0.22, 0.78, 0.98, 0.95]
          : [0.68, 0.55, 0.98, 0.72];
      drawLines(frustumVerts, color);
    }

    // 5. Spatial 3D Flight Path & Live Interpolated Camera Frustum (if active)
    const trans = resolvedScene.cameraEvaluation.transition;
    if (trans && trans.type === 'spatial3d') {
      const pFrom = canvasToWorldGl(
        trans.fromCamera.x,
        trans.fromCamera.y,
        trans.fromCamera.z,
      );
      const pTo = canvasToWorldGl(
        trans.toCamera.x,
        trans.toCamera.y,
        trans.toCamera.z,
      );
      drawLines(
        [pFrom.x, pFrom.y, pFrom.z, pTo.x, pTo.y, pTo.z],
        [0.2, 0.88, 0.62, 0.9],
      );
      const liveFrustum = buildCameraFrustumLineSegments(
        resolvedScene.cameraEvaluation.resolvedCamera,
        canvasW,
        canvasH,
        1050,
      );
      drawLines(liveFrustum, [0.2, 0.92, 0.65, 0.98]);
    }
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
    sourceFbo: FramebufferBundle,
    blurRadiusPx: number,
    qualityScale: number,
    fboW: number,
    fboH: number,
  ): WebGLTexture {
    const gl = this.gl;
    const snap = this.snapshotFbo!;
    const ping = this.blurPingFbo!;
    const pong = this.blurPongFbo!;

    // Fast hardware copy of current accumulated scene (including lower glass layers!)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, sourceFbo.fbo);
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

    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(this.blurProgram);
    gl.bindVertexArray(this.fsQuadVao);

    const locTex = gl.getUniformLocation(this.blurProgram, 'u_tex');
    const locTexel = gl.getUniformLocation(this.blurProgram, 'u_texelSize');
    const locOffset = gl.getUniformLocation(this.blurProgram, 'u_offset');

    gl.uniform1i(locTex, 0);
    gl.uniform2f(locTexel, 1 / fboW, 1 / fboH);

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
    targetFbo: FramebufferBundle;
    obj: SceneObject;
    worldMat: Mat4;
    viewProjMat: Mat4;
    cameraPosGl: Vec3;
    mvpMat: Mat4;
    viewModelDirMat: Float32Array;
    project: SlivieProject;
    assetStatuses: Record<string, AssetAvailabilityInfo>;
    currentTime: number;
    isPlaying: boolean;
    clipStartTime: number;
    isTrackMuted: boolean;
    activeVideoObjectIds: Set<string>;
    fboW: number;
    fboH: number;
    qualityScale: number;
    effectBypass: boolean;
    stencilLevel: number;
  }): void {
    const {
      targetFbo,
      obj,
      worldMat,
      viewProjMat,
      cameraPosGl,
      mvpMat,
      viewModelDirMat,
      project,
      assetStatuses,
      currentTime,
      isPlaying,
      clipStartTime,
      isTrackMuted,
      activeVideoObjectIds,
      fboW,
      fboH,
      qualityScale,
      effectBypass,
      stencilLevel,
    } = params;
    const gl = this.gl;
    const glass = obj.material.glass;
    const useGlassShader = glass.enabled && !effectBypass;

    // 3D glTF / GLB Model Object: optional card/Liquid Glass backdrop + real-time 3D mesh pass
    if (obj.type === 'model3d') {
      const hasCardBackdrop =
        useGlassShader ||
        obj.material.fill.type !== 'none' ||
        obj.material.stroke.enabled;
      if (hasCardBackdrop) {
        let cardBackdropTex: WebGLTexture =
          this.textureCache.getPlaceholderWhiteTexture();
        if (useGlassShader) {
          cardBackdropTex = this.runBackdropBlurPass(
            targetFbo,
            glass.backdropBlur,
            qualityScale,
            fboW,
            fboH,
          );
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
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
        this.uploadObjectGeometryUniforms(
          obj,
          mvpMat,
          viewModelDirMat,
          false,
          useGlassShader,
          qualityScale,
        );
        this.uploadObjectMaterialUniforms(
          obj,
          project,
          assetStatuses,
          currentTime,
          isPlaying,
          clipStartTime,
          isTrackMuted,
          activeVideoObjectIds,
          fboW,
          fboH,
          useGlassShader,
          cardBackdropTex,
          qualityScale,
          false,
        );
        gl.bindVertexArray(this.unitQuadVao);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindVertexArray(null);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
      gl.viewport(0, 0, fboW, fboH);
      const drawResult = this.model3dRenderer.drawModel({
        obj,
        asset: project.assets[obj.assetId],
        status: assetStatuses[obj.assetId],
        worldMat,
        viewProjMat,
        cameraPosGl,
        stencilLevel,
      });

      if (drawResult === 'offline') {
        // Render standard Media Offline badge card on missing/corrupt .glb/.gltf
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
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
        this.uploadObjectGeometryUniforms(
          obj,
          mvpMat,
          viewModelDirMat,
          false,
          false,
          qualityScale,
        );
        this.uploadObjectMaterialUniforms(
          obj,
          project,
          assetStatuses,
          currentTime,
          isPlaying,
          clipStartTime,
          isTrackMuted,
          activeVideoObjectIds,
          fboW,
          fboH,
          false,
          this.textureCache.getPlaceholderWhiteTexture(),
          qualityScale,
          true,
        );
        gl.bindVertexArray(this.unitQuadVao);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindVertexArray(null);
      }
      return;
    }

    let backdropTex: WebGLTexture =
      this.textureCache.getPlaceholderWhiteTexture();
    if (useGlassShader) {
      backdropTex = this.runBackdropBlurPass(
        targetFbo,
        glass.backdropBlur,
        qualityScale,
        fboW,
        fboH,
      );
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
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
    this.uploadObjectGeometryUniforms(
      obj,
      mvpMat,
      viewModelDirMat,
      false,
      useGlassShader,
      qualityScale,
    );
    this.uploadObjectMaterialUniforms(
      obj,
      project,
      assetStatuses,
      currentTime,
      isPlaying,
      clipStartTime,
      isTrackMuted,
      activeVideoObjectIds,
      fboW,
      fboH,
      useGlassShader,
      backdropTex,
      qualityScale,
      false,
    );

    gl.bindVertexArray(this.unitQuadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  private writeStencilMask(
    targetFbo: FramebufferBundle,
    obj: SceneObject,
    mvpMat: Mat4,
    expectedLevel: number,
    mode: 'increment' | 'decrement',
    qualityScale: number,
  ): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
    gl.disable(gl.BLEND);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.EQUAL, expectedLevel, 0xff);
    gl.stencilOp(
      gl.KEEP,
      gl.KEEP,
      mode === 'increment' ? gl.INCR : gl.DECR,
    );

    gl.useProgram(this.objProgram);
    this.uploadObjectGeometryUniforms(
      obj,
      mvpMat,
      new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
      true,
      false,
      qualityScale,
    );

    gl.bindVertexArray(this.unitQuadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);

    gl.colorMask(true, true, true, true);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
  }

  private uploadObjectGeometryUniforms(
    obj: SceneObject,
    mvpMat: Mat4,
    viewModelDirMat: Float32Array,
    stencilMaskOnly: boolean,
    useGlassShader: boolean,
    qualityScale: number,
  ): void {
    const gl = this.gl;
    const p = this.objProgram;

    const strokePad = obj.material.stroke.enabled
      ? obj.material.stroke.width + 8
      : 8;

    gl.uniform2f(
      gl.getUniformLocation(p, 'u_objSize'),
      obj.transform.width,
      obj.transform.height,
    );
    gl.uniform1f(gl.getUniformLocation(p, 'u_padPx'), strokePad);
    gl.uniformMatrix4fv(gl.getUniformLocation(p, 'u_mvpMat'), false, mvpMat);
    gl.uniformMatrix3fv(
      gl.getUniformLocation(p, 'u_viewModelDirMat'),
      false,
      viewModelDirMat,
    );
    gl.uniform1i(
      gl.getUniformLocation(p, 'u_stencilMaskOnly'),
      stencilMaskOnly ? 1 : 0,
    );

    let shapeKind = 0;
    let cornerRadius = 0;
    let polySides = 6;
    let starInner = 0.46;
    let customMaskMode = 0;
    let maskTex: WebGLTexture = this.proceduralCache.getTransparentTexture();
    let maskSdfRangePx = 96;
    let maskTexelX = 1 / 64;
    let maskTexelY = 1 / 64;

    if (obj.type === 'shape') {
      shapeKind = mapPrimitiveToShaderKind(obj.primitive);
      cornerRadius = obj.primitive === 'rect' ? 0 : obj.cornerRadius;
      polySides = obj.sides ?? 6;
      starInner = obj.innerRadius ?? 0.46;

      const needsFullCustom = shapeNeedsCustomVectorRaster(obj);
      const hasTrimStroke = !stencilMaskOnly && shapeHasTrimmedStroke(obj);
      if (needsFullCustom || hasTrimStroke) {
        const maskBundle = this.proceduralCache.getVectorMaskForShape(
          obj,
          strokePad,
          needsFullCustom && useGlassShader && !stencilMaskOnly,
          qualityScale,
        );
        if (maskBundle) {
          customMaskMode = needsFullCustom ? 1 : 2;
          maskTex = maskBundle.texture;
          maskSdfRangePx = maskBundle.sdfRangePx;
          maskTexelX = 1 / Math.max(1, maskBundle.width);
          maskTexelY = 1 / Math.max(1, maskBundle.height);
        }
      }
    } else if (obj.type === 'container') {
      shapeKind = mapPrimitiveToShaderKind(obj.primitive);
      cornerRadius = obj.primitive === 'rect' ? 0 : obj.cornerRadius;
      if (
        obj.primitive === 'custom' &&
        obj.shapePath &&
        obj.shapePath.vertices.length >= 2
      ) {
        const maskBundle = this.proceduralCache.getVectorMaskForContainer(
          obj,
          obj.shapePath,
          strokePad,
          useGlassShader && !stencilMaskOnly,
          qualityScale,
        );
        if (maskBundle) {
          customMaskMode = 1;
          maskTex = maskBundle.texture;
          maskSdfRangePx = maskBundle.sdfRangePx;
          maskTexelX = 1 / Math.max(1, maskBundle.width);
          maskTexelY = 1 / Math.max(1, maskBundle.height);
        }
      }
    } else if (obj.type === 'image' || obj.type === 'video') {
      shapeKind = 0;
      cornerRadius = obj.cornerRadius;
    } else if (obj.type === 'model3d') {
      shapeKind = 0;
      cornerRadius = 18;
    } else if (
      obj.type === 'text' ||
      obj.type === 'math' ||
      obj.type === 'code' ||
      obj.type === 'chart'
    ) {
      shapeKind = 0;
      cornerRadius = obj.cornerRadius ?? 18;
    }

    gl.uniform1i(gl.getUniformLocation(p, 'u_shapeKind'), shapeKind);
    gl.uniform1f(gl.getUniformLocation(p, 'u_cornerRadius'), cornerRadius);
    gl.uniform1i(gl.getUniformLocation(p, 'u_polySides'), polySides);
    gl.uniform1f(gl.getUniformLocation(p, 'u_starInnerRatio'), starInner);

    gl.uniform1i(gl.getUniformLocation(p, 'u_customMaskMode'), customMaskMode);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.uniform1i(gl.getUniformLocation(p, 'u_maskTex'), 2);
    gl.uniform1f(
      gl.getUniformLocation(p, 'u_maskSdfRangePx'),
      maskSdfRangePx,
    );
    gl.uniform2f(
      gl.getUniformLocation(p, 'u_maskTexelSize'),
      maskTexelX,
      maskTexelY,
    );
  }

  private uploadObjectMaterialUniforms(
    obj: SceneObject,
    project: SlivieProject,
    assetStatuses: Record<string, AssetAvailabilityInfo>,
    currentTime: number,
    isPlaying: boolean,
    clipStartTime: number,
    isTrackMuted: boolean,
    activeVideoObjectIds: Set<string>,
    fboW: number,
    fboH: number,
    useGlassShader: boolean,
    backdropTex: WebGLTexture,
    qualityScale: number,
    forceMediaOfflineCard: boolean,
  ): void {
    const gl = this.gl;
    const p = this.objProgram;

    gl.uniform2f(gl.getUniformLocation(p, 'u_fboSize'), fboW, fboH);
    gl.uniform1f(gl.getUniformLocation(p, 'u_opacity'), obj.material.opacity);

    // Reset image/video grading & chroma key defaults cleanly each draw
    gl.uniform4f(gl.getUniformLocation(p, 'u_imageCrop'), 0, 0, 0, 0);
    gl.uniform4f(gl.getUniformLocation(p, 'u_imageGrade'), 0, 1, 1, 0);
    gl.uniform1f(gl.getUniformLocation(p, 'u_imageHueRad'), 0);
    gl.uniform1i(gl.getUniformLocation(p, 'u_chromaKeyEnabled'), 0);
    gl.uniform3f(gl.getUniformLocation(p, 'u_chromaKeyColor'), 0, 1, 0);
    gl.uniform1f(gl.getUniformLocation(p, 'u_chromaKeyTolerance'), 0);

    if (forceMediaOfflineCard) {
      gl.uniform1i(gl.getUniformLocation(p, 'u_fillType'), 4);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.textureCache.getMediaOfflineTexture());
      gl.uniform1i(gl.getUniformLocation(p, 'u_imageTex'), 1);
    } else if (obj.type === 'image') {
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

      if (!isOffline) {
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
        gl.uniform1f(
          gl.getUniformLocation(p, 'u_imageHueRad'),
          (obj.grading.hue * Math.PI) / 180,
        );
        if (obj.chromaKey.enabled) {
          const keyRgba = hexToRgbaTuple(obj.chromaKey.color, 1);
          gl.uniform1i(gl.getUniformLocation(p, 'u_chromaKeyEnabled'), 1);
          gl.uniform3f(
            gl.getUniformLocation(p, 'u_chromaKeyColor'),
            keyRgba[0],
            keyRgba[1],
            keyRgba[2],
          );
          gl.uniform1f(
            gl.getUniformLocation(p, 'u_chromaKeyTolerance'),
            Math.max(0, Math.min(1, obj.chromaKey.tolerance)),
          );
        }
      }
    } else if (obj.type === 'video') {
      activeVideoObjectIds.add(obj.id);
      const asset = project.assets[obj.assetId];
      const status = assetStatuses[obj.assetId];
      const allowVideoAudioByPolicy = resolveAudioPlaybackPolicy({
        project,
        direction: this.frameAudioDirection,
        timelineTime: currentTime,
        trackId: this.frameActiveTrackByObjId[obj.id],
      });
      const { texture } = this.videoManager.getTextureForVideo({
        obj,
        asset,
        status,
        timelineTime: currentTime,
        clipStartTime,
        isPlaying,
        isTrackMuted,
        playbackSpeed: this.framePlaybackSpeed,
        allowAudio: allowVideoAudioByPolicy,
        muteAudioOverride: this.frameMuteVideos,
      });

      gl.uniform1i(gl.getUniformLocation(p, 'u_fillType'), 4);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(gl.getUniformLocation(p, 'u_imageTex'), 1);
    } else {
      this.uploadFillUniforms(p, obj.material.fill);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(
        gl.TEXTURE_2D,
        this.textureCache.getPlaceholderWhiteTexture(),
      );
      gl.uniform1i(gl.getUniformLocation(p, 'u_imageTex'), 1);
    }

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

    // Rich Content Overlay Texture (Text / LaTeX Math / Code Block / 9-Type Charts)
    const hasOverlay =
      obj.type === 'text' ||
      obj.type === 'math' ||
      obj.type === 'code' ||
      obj.type === 'chart';
    gl.uniform1i(
      gl.getUniformLocation(p, 'u_overlayEnabled'),
      hasOverlay ? 1 : 0,
    );
    gl.activeTexture(gl.TEXTURE3);
    if (hasOverlay) {
      const ovTex = this.proceduralCache.getContentOverlayTexture(
        obj,
        qualityScale,
      );
      gl.bindTexture(gl.TEXTURE_2D, ovTex);
    } else {
      gl.bindTexture(
        gl.TEXTURE_2D,
        this.proceduralCache.getTransparentTexture(),
      );
    }
    gl.uniform1i(gl.getUniformLocation(p, 'u_overlayTex'), 3);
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
    this.destroyFboBundle(this.transitionFromFbo);
    this.destroyFboBundle(this.transitionToFbo);
    this.transitionFromFbo = null;
    this.transitionToFbo = null;

    this.accumFbo = this.createFboBundle(width, height, true);
    this.snapshotFbo = this.createFboBundle(width, height, false);
    this.blurPingFbo = this.createFboBundle(width, height, false);
    this.blurPongFbo = this.createFboBundle(width, height, false);

    this.lastFboWidth = width;
    this.lastFboHeight = height;
  }

  private ensureTransitionFramebuffers(width: number, height: number): void {
    if (
      this.transitionFromFbo &&
      this.transitionToFbo &&
      this.transitionFromFbo.width === width &&
      this.transitionFromFbo.height === height
    ) {
      return;
    }
    this.destroyFboBundle(this.transitionFromFbo);
    this.destroyFboBundle(this.transitionToFbo);
    this.transitionFromFbo = this.createFboBundle(width, height, true);
    this.transitionToFbo = this.createFboBundle(width, height, true);
  }

  dispose(): void {
    const gl = this.gl;
    this.textureCache.dispose();
    this.proceduralCache.dispose();
    this.videoManager.dispose();
    this.model3dRenderer.dispose();
    this.destroyFboBundle(this.accumFbo);
    this.destroyFboBundle(this.snapshotFbo);
    this.destroyFboBundle(this.blurPingFbo);
    this.destroyFboBundle(this.blurPongFbo);
    this.destroyFboBundle(this.transitionFromFbo);
    this.destroyFboBundle(this.transitionToFbo);

    gl.deleteProgram(this.bgProgram);
    gl.deleteProgram(this.blurProgram);
    gl.deleteProgram(this.objProgram);
    gl.deleteProgram(this.transitionProgram);
    gl.deleteProgram(this.lineProgram);
    gl.deleteVertexArray(this.fsQuadVao);
    gl.deleteBuffer(this.fsQuadVbo);
    gl.deleteVertexArray(this.unitQuadVao);
    gl.deleteBuffer(this.unitQuadVbo);
    gl.deleteVertexArray(this.lineVao);
    gl.deleteBuffer(this.lineVbo);
  }
}
