import * as THREE from 'three';
import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import { hexToRgbaTuple } from '@shared/math/geometry';
import {
  Mat4,
  mat4Multiply,
  mat4Scale,
  Vec3,
} from '@shared/math/math3d';
import { AssetRecord, Model3DObject } from '@shared/schema/project';
import { MODEL3D_FRAG_GLSL, MODEL3D_VERT_GLSL } from './shaders/Model3DShader';

interface GpuMeshPrimitive {
  vao: WebGLVertexArrayObject;
  vboPos: WebGLBuffer;
  vboNormal: WebGLBuffer;
  vboUv: WebGLBuffer;
  vboColor: WebGLBuffer;
  ebo: WebGLBuffer | null;
  vertexCount: number;
  indexCount: number;
  indexType: number; // gl.UNSIGNED_SHORT | gl.UNSIGNED_INT
  baseColorFactor: [number, number, number, number];
  metallic: number;
  roughness: number;
  emissiveFactor: [number, number, number];
  baseColorTexture: WebGLTexture | null;
  transparent: boolean;
}

interface CachedModel3DEntry {
  assetId: string;
  sourceUrl: string;
  status: 'loading' | 'ready' | 'error';
  error?: string;
  meshes: GpuMeshPrimitive[];
  textures: WebGLTexture[];
  triangleCount: number;
  meshCount: number;
}

export interface Model3DDiagnosticEntry {
  assetId: string;
  status: 'loading' | 'ready' | 'error';
  meshCount: number;
  triangleCount: number;
  error?: string;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create Model3D WebGLShader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'Model3D shader compile error';
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

function linkModelProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, MODEL3D_VERT_GLSL);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, MODEL3D_FRAG_GLSL);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Failed to create Model3D WebGLProgram');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'Model3D program link error';
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function splitDirAndFile(fullPath: string): { dir: string; file: string } {
  const normalized = fullPath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx === -1) return { dir: '', file: normalized };
  return {
    dir: fullPath.slice(0, idx),
    file: fullPath.slice(idx + 1),
  };
}

/**
 * Computes inverse-transpose of the upper-left 3x3 of a column-major 4x4 matrix
 * so surface normals remain strictly orthogonal under non-uniform 3D scaling.
 */
function computeNormalMat3FromMat4(m: Mat4): Float32Array {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];

  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;

  const det = a00 * b01 + a01 * b11 + a02 * b21;
  if (Math.abs(det) < 1e-10) {
    return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  }
  const invDet = 1 / det;

  // Inverse of M3x3 is transpose of cofactor/det; transpose of inverse is cofactor/det directly!
  return new Float32Array([
    b01 * invDet,
    b11 * invDet,
    b21 * invDet,
    (-a22 * a01 + a02 * a21) * invDet,
    (a22 * a00 - a02 * a20) * invDet,
    (-a21 * a00 + a01 * a20) * invDet,
    (a12 * a01 - a02 * a11) * invDet,
    (-a12 * a00 + a02 * a10) * invDet,
    (a11 * a00 - a01 * a10) * invDet,
  ]);
}

/**
 * Native WebGL2 .glb / .gltf 3D model parser & renderer using Three.js GLTFLoader.
 * Renders directly inside WebGL2Compositor's FBO pipeline so 3D perspective camera,
 * Free View, HUD ortho mode, Stencil Clip Content, Liquid Glass, and 3D Gizmos match seamlessly.
 */
export class Model3DRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private loader: GLTFLoader;
  private onAsyncLoad: () => void;
  private entries = new Map<string, CachedModel3DEntry>();
  private whiteTex: WebGLTexture;

  constructor(gl: WebGL2RenderingContext, onAsyncLoad: () => void) {
    this.gl = gl;
    this.onAsyncLoad = onAsyncLoad;
    this.program = linkModelProgram(gl);
    this.loader = new GLTFLoader();

    const wt = gl.createTexture();
    if (!wt) throw new Error('Failed to create Model3D white texture');
    gl.bindTexture(gl.TEXTURE_2D, wt);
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
    this.whiteTex = wt;
  }

  private disposeEntry(entry: CachedModel3DEntry): void {
    const gl = this.gl;
    for (const m of entry.meshes) {
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.vboPos);
      gl.deleteBuffer(m.vboNormal);
      gl.deleteBuffer(m.vboUv);
      gl.deleteBuffer(m.vboColor);
      if (m.ebo) gl.deleteBuffer(m.ebo);
    }
    for (const tex of entry.textures) {
      gl.deleteTexture(tex);
    }
  }

  private uploadThreeTexture(
    tex: THREE.Texture | null | undefined,
    entryTextures: WebGLTexture[],
  ): WebGLTexture | null {
    if (!tex || !tex.image) return null;
    const img = tex.image as
      | HTMLImageElement
      | HTMLCanvasElement
      | ImageBitmap
      | { data?: Uint8Array; width?: number; height?: number };
    const gl = this.gl;
    const glTex = gl.createTexture();
    if (!glTex) return null;

    try {
      gl.bindTexture(gl.TEXTURE_2D, glTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, Boolean(tex.flipY));
      if ('data' in img && img.data && img.width && img.height) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          img.width,
          img.height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          img.data,
        );
      } else {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          img as TexImageSource,
        );
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      entryTextures.push(glTex);
      return glTex;
    } catch {
      gl.deleteTexture(glTex);
      return null;
    }
  }

  private buildGpuMeshesFromGltf(gltf: GLTF, entry: CachedModel3DEntry): void {
    const gl = this.gl;
    const scene = gltf.scene;
    scene.updateMatrixWorld(true);

    // 1. Collect all meshes & compute overall scene bounding box for unit-cube normalization
    const meshList: THREE.Mesh[] = [];
    const bbox = new THREE.Box3();
    scene.traverse((node) => {
      if ((node as THREE.Mesh).isMesh) {
        const mesh = node as THREE.Mesh;
        if (mesh.geometry && mesh.geometry.getAttribute('position')) {
          meshList.push(mesh);
          mesh.geometry.computeBoundingBox();
          if (mesh.geometry.boundingBox) {
            const worldBox = mesh.geometry.boundingBox
              .clone()
              .applyMatrix4(mesh.matrixWorld);
            bbox.union(worldBox);
          }
        }
      }
    });

    if (meshList.length === 0) {
      entry.status = 'error';
      entry.error = 'glTF scene contains no renderable meshes.';
      return;
    }

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    bbox.getCenter(center);
    bbox.getSize(size);
    const maxExtent = Math.max(size.x, size.y, size.z, 1e-4);
    const invExtent = 1 / maxExtent;

    const uploadedTexCache = new Map<THREE.Texture, WebGLTexture | null>();
    let totalTriangles = 0;

    for (const mesh of meshList) {
      const geom = mesh.geometry;
      const posAttr = geom.getAttribute('position');
      if (!posAttr || posAttr.count === 0) continue;

      if (!geom.getAttribute('normal')) {
        geom.computeVertexNormals();
      }
      const normAttr = geom.getAttribute('normal');
      const uvAttr = geom.getAttribute('uv');
      const colorAttr = geom.getAttribute('color');

      const vCount = posAttr.count;
      const positions = new Float32Array(vCount * 3);
      const normals = new Float32Array(vCount * 3);
      const uvs = new Float32Array(vCount * 2);
      const colors = new Float32Array(vCount * 4);

      const normalMat = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
      const tmpPos = new THREE.Vector3();
      const tmpNorm = new THREE.Vector3();

      for (let i = 0; i < vCount; i++) {
        tmpPos.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
        positions[i * 3 + 0] = (tmpPos.x - center.x) * invExtent;
        positions[i * 3 + 1] = (tmpPos.y - center.y) * invExtent;
        positions[i * 3 + 2] = (tmpPos.z - center.z) * invExtent;

        if (normAttr) {
          tmpNorm
            .fromBufferAttribute(normAttr, i)
            .applyMatrix3(normalMat)
            .normalize();
          normals[i * 3 + 0] = tmpNorm.x;
          normals[i * 3 + 1] = tmpNorm.y;
          normals[i * 3 + 2] = tmpNorm.z;
        } else {
          normals[i * 3 + 2] = 1;
        }

        if (uvAttr) {
          uvs[i * 2 + 0] = uvAttr.getX(i);
          uvs[i * 2 + 1] = uvAttr.getY(i);
        }

        if (colorAttr) {
          colors[i * 4 + 0] = colorAttr.getX(i);
          colors[i * 4 + 1] = colorAttr.getY(i);
          colors[i * 4 + 2] = colorAttr.getZ(i);
          colors[i * 4 + 3] = colorAttr.itemSize >= 4 ? colorAttr.getW(i) : 1;
        } else {
          colors[i * 4 + 0] = 1;
          colors[i * 4 + 1] = 1;
          colors[i * 4 + 2] = 1;
          colors[i * 4 + 3] = 1;
        }
      }

      const rawMat = Array.isArray(mesh.material)
        ? mesh.material[0]
        : mesh.material;
      const stdMat = rawMat as THREE.MeshStandardMaterial | undefined;
      const baseColorFactor: [number, number, number, number] = [
        stdMat?.color?.r ?? 0.85,
        stdMat?.color?.g ?? 0.88,
        stdMat?.color?.b ?? 0.94,
        stdMat?.opacity ?? 1.0,
      ];
      const metallic =
        typeof stdMat?.metalness === 'number' ? stdMat.metalness : 0.15;
      const roughness =
        typeof stdMat?.roughness === 'number' ? stdMat.roughness : 0.55;
      const emissiveFactor: [number, number, number] = [
        (stdMat?.emissive?.r ?? 0) * (stdMat?.emissiveIntensity ?? 1),
        (stdMat?.emissive?.g ?? 0) * (stdMat?.emissiveIntensity ?? 1),
        (stdMat?.emissive?.b ?? 0) * (stdMat?.emissiveIntensity ?? 1),
      ];

      let baseColorTexture: WebGLTexture | null = null;
      if (stdMat?.map) {
        if (uploadedTexCache.has(stdMat.map)) {
          baseColorTexture = uploadedTexCache.get(stdMat.map) ?? null;
        } else {
          baseColorTexture = this.uploadThreeTexture(stdMat.map, entry.textures);
          uploadedTexCache.set(stdMat.map, baseColorTexture);
        }
      }

      const vao = gl.createVertexArray()!;
      const vboPos = gl.createBuffer()!;
      const vboNormal = gl.createBuffer()!;
      const vboUv = gl.createBuffer()!;
      const vboColor = gl.createBuffer()!;

      gl.bindVertexArray(vao);

      gl.bindBuffer(gl.ARRAY_BUFFER, vboPos);
      gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, vboNormal);
      gl.bufferData(gl.ARRAY_BUFFER, normals, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, vboUv);
      gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, vboColor);
      gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0);

      let ebo: WebGLBuffer | null = null;
      let indexCount = 0;
      let indexType: number = gl.UNSIGNED_SHORT;

      const idxAttr = geom.getIndex();
      if (idxAttr && idxAttr.count > 0) {
        ebo = gl.createBuffer()!;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
        if (vCount > 65535 || idxAttr.array instanceof Uint32Array) {
          const u32 = new Uint32Array(idxAttr.count);
          for (let i = 0; i < idxAttr.count; i++) u32[i] = idxAttr.getX(i);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, u32, gl.STATIC_DRAW);
          indexType = gl.UNSIGNED_INT;
        } else {
          const u16 = new Uint16Array(idxAttr.count);
          for (let i = 0; i < idxAttr.count; i++) u16[i] = idxAttr.getX(i);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, u16, gl.STATIC_DRAW);
          indexType = gl.UNSIGNED_SHORT;
        }
        indexCount = idxAttr.count;
        totalTriangles += Math.floor(indexCount / 3);
      } else {
        totalTriangles += Math.floor(vCount / 3);
      }

      gl.bindVertexArray(null);

      entry.meshes.push({
        vao,
        vboPos,
        vboNormal,
        vboUv,
        vboColor,
        ebo,
        vertexCount: vCount,
        indexCount,
        indexType,
        baseColorFactor,
        metallic,
        roughness,
        emissiveFactor,
        baseColorTexture,
        transparent: Boolean(stdMat?.transparent) || baseColorFactor[3] < 0.999,
      });
    }

    entry.meshCount = entry.meshes.length;
    entry.triangleCount = totalTriangles;
    entry.status = 'ready';
  }

  private ensureModelLoaded(
    asset: AssetRecord,
    status: AssetAvailabilityInfo,
  ): CachedModel3DEntry {
    const sourceUrl =
      status.dataUrl ??
      `slivie-media://local?path=${encodeURIComponent(status.resolvedPath)}`;

    const existing = this.entries.get(asset.id);
    if (existing && existing.sourceUrl === sourceUrl) {
      return existing;
    }

    if (existing) {
      this.disposeEntry(existing);
      this.entries.delete(asset.id);
    }

    const entry: CachedModel3DEntry = {
      assetId: asset.id,
      sourceUrl,
      status: 'loading',
      meshes: [],
      textures: [],
      triangleCount: 0,
      meshCount: 0,
    };
    this.entries.set(asset.id, entry);

    const isGltfJson =
      asset.mimeType === 'model/gltf+json' ||
      status.resolvedPath.toLowerCase().endsWith('.gltf');

    let fetchUrl = sourceUrl;
    let resourceBasePath = '';
    if (isGltfJson && status.resolvedPath) {
      const { dir, file } = splitDirAndFile(status.resolvedPath);
      if (dir) {
        const encDir = encodeBase64UrlUtf8(dir);
        resourceBasePath = `slivie-media://dir/${encDir}/`;
        fetchUrl = `${resourceBasePath}${encodeURIComponent(file)}`;
      }
    }

    void fetch(fetchUrl)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading 3D model`);
        }
        return isGltfJson ? res.text() : res.arrayBuffer();
      })
      .then((payload) => {
        this.loader.parse(
          payload,
          resourceBasePath,
          (gltf) => {
            const current = this.entries.get(asset.id);
            if (!current || current !== entry) return;
            this.buildGpuMeshesFromGltf(gltf, entry);
            this.onAsyncLoad();
          },
          (err) => {
            const current = this.entries.get(asset.id);
            if (!current || current !== entry) return;
            entry.status = 'error';
            entry.error = err instanceof Error ? err.message : String(err);
            this.onAsyncLoad();
          },
        );
      })
      .catch((err) => {
        const current = this.entries.get(asset.id);
        if (!current || current !== entry) return;
        entry.status = 'error';
        entry.error = err instanceof Error ? err.message : String(err);
        this.onAsyncLoad();
      });

    return entry;
  }

  drawModel(params: {
    obj: Model3DObject;
    asset: AssetRecord | undefined;
    status: AssetAvailabilityInfo | undefined;
    worldMat: Mat4;
    viewProjMat: Mat4;
    cameraPosGl: Vec3;
    stencilLevel: number;
  }): 'rendered' | 'offline' | 'loading' {
    const {
      obj,
      asset,
      status,
      worldMat,
      viewProjMat,
      cameraPosGl,
      stencilLevel,
    } = params;

    if (!asset || !status || !status.online) {
      return 'offline';
    }

    const entry = this.ensureModelLoaded(asset, status);
    if (entry.status !== 'ready' || entry.meshes.length === 0) {
      return entry.status === 'error' ? 'offline' : 'loading';
    }

    const gl = this.gl;
    const fitScale = Math.max(
      4,
      Math.min(obj.transform.width, obj.transform.height),
    );
    const modelMat = mat4Multiply(worldMat, mat4Scale(fitScale, fitScale, fitScale));
    const mvpMat = mat4Multiply(viewProjMat, modelMat);
    const normalMat = computeNormalMat3FromMat4(modelMat);

    // Clear ONLY depth buffer so this 3D model has full self-occlusion while preserving color & stencil layers
    gl.clearDepth(1.0);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);

    if (obj.render3d.backfaceMode === 'cull') {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
    } else {
      gl.disable(gl.CULL_FACE);
    }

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

    const p = this.program;
    gl.useProgram(p);
    gl.uniformMatrix4fv(gl.getUniformLocation(p, 'u_mvpMat'), false, mvpMat);
    gl.uniformMatrix4fv(gl.getUniformLocation(p, 'u_modelMat'), false, modelMat);
    gl.uniformMatrix3fv(
      gl.getUniformLocation(p, 'u_normalMat'),
      false,
      normalMat,
    );

    gl.uniform3f(
      gl.getUniformLocation(p, 'u_cameraPos'),
      cameraPosGl.x,
      cameraPosGl.y,
      cameraPosGl.z,
    );
    gl.uniform1f(gl.getUniformLocation(p, 'u_opacity'), obj.material.opacity);

    const amb = hexToRgbaTuple(obj.lighting.ambientColor, 1);
    const dirCol = hexToRgbaTuple(obj.lighting.directionalColor, 1);
    const azRad = (obj.lighting.lightAzimuth * Math.PI) / 180;
    const elRad = (obj.lighting.lightElevation * Math.PI) / 180;
    const lx = Math.cos(elRad) * Math.sin(azRad);
    const ly = Math.sin(elRad);
    const lz = Math.cos(elRad) * Math.cos(azRad);

    gl.uniform3f(gl.getUniformLocation(p, 'u_ambientColor'), amb[0], amb[1], amb[2]);
    gl.uniform1f(
      gl.getUniformLocation(p, 'u_ambientIntensity'),
      Math.max(0, obj.lighting.ambientIntensity),
    );
    gl.uniform3f(
      gl.getUniformLocation(p, 'u_directionalColor'),
      dirCol[0],
      dirCol[1],
      dirCol[2],
    );
    gl.uniform1f(
      gl.getUniformLocation(p, 'u_directionalIntensity'),
      Math.max(0, obj.lighting.directionalIntensity),
    );
    gl.uniform3f(gl.getUniformLocation(p, 'u_lightDir'), lx, ly, lz);

    const drawPrim = (prim: GpuMeshPrimitive): void => {
      gl.uniform4f(
        gl.getUniformLocation(p, 'u_baseColorFactor'),
        prim.baseColorFactor[0],
        prim.baseColorFactor[1],
        prim.baseColorFactor[2],
        prim.baseColorFactor[3],
      );
      gl.uniform2f(
        gl.getUniformLocation(p, 'u_metallicRoughness'),
        prim.metallic,
        prim.roughness,
      );
      gl.uniform3f(
        gl.getUniformLocation(p, 'u_emissiveFactor'),
        prim.emissiveFactor[0],
        prim.emissiveFactor[1],
        prim.emissiveFactor[2],
      );
      gl.uniform1i(
        gl.getUniformLocation(p, 'u_hasBaseColorTex'),
        prim.baseColorTexture ? 1 : 0,
      );
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, prim.baseColorTexture ?? this.whiteTex);
      gl.uniform1i(gl.getUniformLocation(p, 'u_baseColorTex'), 0);

      gl.bindVertexArray(prim.vao);
      if (prim.ebo && prim.indexCount > 0) {
        gl.drawElements(gl.TRIANGLES, prim.indexCount, prim.indexType, 0);
      } else {
        gl.drawArrays(gl.TRIANGLES, 0, prim.vertexCount);
      }
      gl.bindVertexArray(null);
    };

    // Opaque meshes first, then transparent meshes
    for (const prim of entry.meshes) {
      if (!prim.transparent) drawPrim(prim);
    }
    gl.depthMask(false);
    for (const prim of entry.meshes) {
      if (prim.transparent) drawPrim(prim);
    }
    gl.depthMask(true);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    return 'rendered';
  }

  getDiagnostics(): Record<string, Model3DDiagnosticEntry> {
    const out: Record<string, Model3DDiagnosticEntry> = {};
    for (const [assetId, entry] of this.entries) {
      out[assetId] = {
        assetId,
        status: entry.status,
        meshCount: entry.meshCount,
        triangleCount: entry.triangleCount,
        error: entry.error,
      };
    }
    return out;
  }

  hasPendingLoads(): boolean {
    for (const entry of this.entries.values()) {
      if (entry.status === 'loading') return true;
    }
    return false;
  }

  pruneUnusedAssets(validAssetIds: Set<string>): number {
    let freed = 0;
    for (const [assetId, entry] of Array.from(this.entries.entries())) {
      if (!validAssetIds.has(assetId)) {
        this.disposeEntry(entry);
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
    for (const [, entry] of this.entries) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
    this.gl.deleteTexture(this.whiteTex);
    this.gl.deleteProgram(this.program);
  }
}
