import {
  CameraNode,
  SceneObject,
  SlivieProject,
  TimelineTrack,
  Transform3D,
} from '../schema/project';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Ray3D {
  origin: Vec3;
  dir: Vec3;
}

export interface FreeViewCameraState {
  targetX: number;
  targetY: number;
  targetZ: number;
  yaw: number; // degrees
  pitch: number; // degrees (-89..89)
  distance: number; // px
  fov: number; // degrees
}

/**
 * Column-major 4x4 matrix (matches WebGL2 `uniformMatrix4fv(..., false, m)` directly).
 * Coordinate convention:
 * - Slivie logical canvas coordinates: X right (0..W), Y down (0..H), Z out toward viewer (+Z front)
 * - Right-handed 3D GL world space: X_gl = x, Y_gl = -y, Z_gl = z
 */
export type Mat4 = Float32Array;

const DEG_TO_RAD = Math.PI / 180;

export function createDefaultFreeViewState(
  canvasWidth = 1920,
  canvasHeight = 1080,
): FreeViewCameraState {
  return {
    targetX: canvasWidth * 0.5,
    targetY: canvasHeight * 0.5,
    targetZ: 0,
    yaw: -28,
    pitch: 18,
    distance: 2350,
    fov: 50,
  };
}

export function getDefaultCameraNode(
  canvasWidth = 1920,
  canvasHeight = 1080,
): CameraNode {
  const fov = (2 * Math.atan((canvasHeight * 0.5) / 1000) * 180) / Math.PI;
  return {
    id: 'cam_default_synthetic',
    name: 'Default Camera',
    x: canvasWidth * 0.5,
    y: canvasHeight * 0.5,
    z: 1000,
    rx: 0,
    ry: 0,
    rz: 0,
    fov,
    near: 10,
    far: 10000,
  };
}

export function canvasToWorldGl(x: number, y: number, z: number): Vec3 {
  return { x, y: -y, z };
}

export function worldGlToCanvas(p: Vec3): Vec3 {
  return { x: p.x, y: -p.y, z: p.z };
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vec3Scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vec3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vec3Length(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function vec3Normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-8) {
    return { x: 0, y: 0, z: 1 };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

// ============================================================================
// 4x4 Column-Major Matrix Operations
// ============================================================================

export function mat4Identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

export function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4 + 0];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

export function mat4Translation(x: number, y: number, z: number): Mat4 {
  const m = mat4Identity();
  m[12] = x;
  m[13] = y;
  m[14] = z;
  return m;
}

export function mat4Scale(sx: number, sy: number, sz: number): Mat4 {
  const m = mat4Identity();
  m[0] = sx;
  m[5] = sy;
  m[10] = sz;
  return m;
}

export function mat4RotateX(rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = mat4Identity();
  m[5] = c;
  m[6] = s;
  m[9] = -s;
  m[10] = c;
  return m;
}

export function mat4RotateY(rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = mat4Identity();
  m[0] = c;
  m[2] = -s;
  m[8] = s;
  m[10] = c;
  return m;
}

export function mat4RotateZ(rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = mat4Identity();
  m[0] = c;
  m[1] = s;
  m[4] = -s;
  m[5] = c;
  return m;
}

export function mat4Invert(m: Mat4): Mat4 | null {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  const det =
    b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-12) {
    return null;
  }
  const invDet = 1 / det;
  const out = new Float32Array(16);
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * invDet;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * invDet;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * invDet;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * invDet;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * invDet;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * invDet;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * invDet;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * invDet;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * invDet;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * invDet;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * invDet;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * invDet;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * invDet;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * invDet;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * invDet;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * invDet;
  return out;
}

export function mat4ExtractUpper3x3(m: Mat4): Float32Array {
  return new Float32Array([
    m[0], m[1], m[2],
    m[4], m[5], m[6],
    m[8], m[9], m[10],
  ]);
}

export function mat4TransformVec4(
  m: Mat4,
  x: number,
  y: number,
  z: number,
  w = 1,
): { x: number; y: number; z: number; w: number } {
  return {
    x: m[0] * x + m[4] * y + m[8] * z + m[12] * w,
    y: m[1] * x + m[5] * y + m[9] * z + m[13] * w,
    z: m[2] * x + m[6] * y + m[10] * z + m[14] * w,
    w: m[3] * x + m[7] * y + m[11] * z + m[15] * w,
  };
}

export function mat4TransformPoint(m: Mat4, p: Vec3): Vec3 {
  const v = mat4TransformVec4(m, p.x, p.y, p.z, 1);
  if (Math.abs(v.w) > 1e-8 && Math.abs(v.w - 1) > 1e-8) {
    return { x: v.x / v.w, y: v.y / v.w, z: v.z / v.w };
  }
  return { x: v.x, y: v.y, z: v.z };
}

export function mat4TransformDirection(m: Mat4, d: Vec3): Vec3 {
  return {
    x: m[0] * d.x + m[4] * d.y + m[8] * d.z,
    y: m[1] * d.x + m[5] * d.y + m[9] * d.z,
    z: m[2] * d.x + m[6] * d.y + m[10] * d.z,
  };
}

export function mat4Perspective(
  fovYDeg: number,
  aspect: number,
  near: number,
  far: number,
): Mat4 {
  const safeFov = Math.max(1, Math.min(175, fovYDeg));
  const safeNear = Math.max(0.1, near);
  const safeFar = Math.max(safeNear + 1, far);
  const f = 1 / Math.tan((safeFov * DEG_TO_RAD) * 0.5);
  const nf = 1 / (safeNear - safeFar);

  const out = new Float32Array(16);
  out[0] = f / Math.max(1e-4, aspect);
  out[5] = f;
  out[10] = (safeFar + safeNear) * nf;
  out[11] = -1;
  out[14] = 2 * safeFar * safeNear * nf;
  out[15] = 0;
  return out;
}

/**
 * Orthographic projection for HUD screen-space fixed rendering.
 * Maps GL world (X ∈ [0..W], Y ∈ [-H..0], Z) identically to 2D canvas NDC.
 */
export function mat4OrthoCanvas(canvasWidth: number, canvasHeight: number): Mat4 {
  const w = Math.max(1, canvasWidth);
  const h = Math.max(1, canvasHeight);
  const out = new Float32Array(16);
  out[0] = 2 / w;
  out[5] = 2 / h;
  out[10] = -1 / 10000;
  out[12] = -1;
  out[13] = 1;
  out[14] = 0;
  out[15] = 1;
  return out;
}

// ============================================================================
// Object 3D Transform & Pose
// ============================================================================

/**
 * Builds local 3D model matrix in right-handed GL space (X right, Y up = -canvasY, Z out).
 * Matches `getLocalMat2D` identically when rx = ry = 0.
 */
export function getLocalMat4(t: Transform3D): Mat4 {
  const anchorOffsetX = (0.5 - t.anchorX) * t.width;
  const anchorOffsetY = (0.5 - t.anchorY) * t.height;

  // M = T(pos) * Rz(-rz) * Ry(ry) * Rx(rx) * S(sx, sy, sz) * T(anchorOffset)
  const tPos = mat4Translation(t.x, -t.y, t.z);
  const rZ = mat4RotateZ(-t.rz * DEG_TO_RAD);
  const rY = mat4RotateY(t.ry * DEG_TO_RAD);
  const rX = mat4RotateX(t.rx * DEG_TO_RAD);
  const scl = mat4Scale(t.scaleX, t.scaleY, t.scaleZ);
  const tAnc = mat4Translation(anchorOffsetX, -anchorOffsetY, 0);

  let m = mat4Multiply(tPos, rZ);
  m = mat4Multiply(m, rY);
  m = mat4Multiply(m, rX);
  m = mat4Multiply(m, scl);
  m = mat4Multiply(m, tAnc);
  return m;
}

export function computeWorldMat4(
  objectId: string,
  objects: Record<string, SceneObject>,
  visited = new Set<string>(),
): Mat4 {
  const obj = objects[objectId];
  if (!obj || visited.has(objectId)) {
    return mat4Identity();
  }
  visited.add(objectId);
  const local = getLocalMat4(obj.transform);
  if (obj.parentId && objects[obj.parentId]) {
    const parentWorld = computeWorldMat4(obj.parentId, objects, visited);
    return mat4Multiply(parentWorld, local);
  }
  return local;
}

export interface ObjectWorldPose3D {
  worldMat: Mat4;
  center: Vec3; // GL world space
  right: Vec3; // World +X tangent
  up: Vec3; // World +Y tangent (canvas -Y)
  normal: Vec3; // Unit front-face normal (+Z at identity)
}

export function extractObjectWorldPose(worldMat: Mat4): ObjectWorldPose3D {
  const center = mat4TransformPoint(worldMat, { x: 0, y: 0, z: 0 });
  const right = mat4TransformDirection(worldMat, { x: 1, y: 0, z: 0 });
  const up = mat4TransformDirection(worldMat, { x: 0, y: 1, z: 0 });
  const normal = vec3Normalize(vec3Cross(right, up));
  return { worldMat, center, right, up, normal };
}

// ============================================================================
// Camera Matrices, Free Orbit Camera, Interpolation & Frustum Geometry
// ============================================================================

export interface CameraMatrices {
  position: Vec3; // GL world space
  right: Vec3;
  up: Vec3;
  forward: Vec3; // Unit viewing direction (-Z at identity)
  viewMat: Mat4;
  projMat: Mat4;
  viewProjMat: Mat4;
  invViewProjMat: Mat4;
}

export function computeCameraMatrices(
  cam: CameraNode,
  canvasWidth: number,
  canvasHeight: number,
): CameraMatrices {
  const pos = canvasToWorldGl(cam.x, cam.y, cam.z);

  // Camera world orientation: YXZ (Yaw ry -> Pitch rx -> Roll -rz)
  let rCam = mat4RotateY(cam.ry * DEG_TO_RAD);
  rCam = mat4Multiply(rCam, mat4RotateX(cam.rx * DEG_TO_RAD));
  rCam = mat4Multiply(rCam, mat4RotateZ(-cam.rz * DEG_TO_RAD));

  const right = vec3Normalize(mat4TransformDirection(rCam, { x: 1, y: 0, z: 0 }));
  const up = vec3Normalize(mat4TransformDirection(rCam, { x: 0, y: 1, z: 0 }));
  const back = vec3Normalize(mat4TransformDirection(rCam, { x: 0, y: 0, z: 1 }));
  const forward = { x: -back.x, y: -back.y, z: -back.z };

  // View matrix = R^T * T(-pos)
  const viewMat = new Float32Array(16);
  viewMat[0] = right.x;
  viewMat[1] = up.x;
  viewMat[2] = back.x;
  viewMat[3] = 0;

  viewMat[4] = right.y;
  viewMat[5] = up.y;
  viewMat[6] = back.y;
  viewMat[7] = 0;

  viewMat[8] = right.z;
  viewMat[9] = up.z;
  viewMat[10] = back.z;
  viewMat[11] = 0;

  viewMat[12] = -vec3Dot(right, pos);
  viewMat[13] = -vec3Dot(up, pos);
  viewMat[14] = -vec3Dot(back, pos);
  viewMat[15] = 1;

  const aspect = Math.max(1e-4, canvasWidth / Math.max(1, canvasHeight));
  const projMat = mat4Perspective(cam.fov, aspect, cam.near, cam.far);
  const viewProjMat = mat4Multiply(projMat, viewMat);
  const invViewProjMat = mat4Invert(viewProjMat) ?? mat4Identity();

  return {
    position: pos,
    right,
    up,
    forward,
    viewMat,
    projMat,
    viewProjMat,
    invViewProjMat,
  };
}

export function buildOrbitCameraNode(orbit: FreeViewCameraState): CameraNode {
  const clampedPitch = Math.max(-89, Math.min(89, orbit.pitch));
  const clampedDist = Math.max(120, Math.min(20000, orbit.distance));
  const yawRad = orbit.yaw * DEG_TO_RAD;
  const pitchRad = clampedPitch * DEG_TO_RAD;

  const dx = clampedDist * Math.cos(pitchRad) * Math.sin(yawRad);
  const dy = clampedDist * Math.sin(pitchRad);
  const dz = clampedDist * Math.cos(pitchRad) * Math.cos(yawRad);

  return {
    id: 'cam_free_orbit',
    name: 'Free View Orbit Camera',
    x: orbit.targetX + dx,
    y: orbit.targetY - dy,
    z: orbit.targetZ + dz,
    rx: -clampedPitch,
    ry: orbit.yaw,
    rz: 0,
    fov: orbit.fov,
    near: 10,
    far: 30000,
  };
}

export function interpolateCameraNodes(
  from: CameraNode,
  to: CameraNode,
  t: number,
): CameraNode {
  const lerp = (a: number, b: number): number => a + (b - a) * t;
  return {
    id: to.id,
    name: to.name,
    x: lerp(from.x, to.x),
    y: lerp(from.y, to.y),
    z: lerp(from.z, to.z),
    rx: lerp(from.rx, to.rx),
    ry: lerp(from.ry, to.ry),
    rz: lerp(from.rz, to.rz),
    fov: Math.max(5, Math.min(165, lerp(from.fov, to.fov))),
    near: Math.max(1, lerp(from.near, to.near)),
    far: Math.max(50, lerp(from.far, to.far)),
  };
}

export interface ProjectedPoint2D {
  x: number; // Logical canvas X (0..W)
  y: number; // Logical canvas Y (0..H)
  ndcZ: number;
  inFront: boolean;
}

export function projectWorldGlPointToCanvas(
  worldPtGl: Vec3,
  viewProj: Mat4,
  canvasW: number,
  canvasH: number,
): ProjectedPoint2D {
  const clip = mat4TransformVec4(viewProj, worldPtGl.x, worldPtGl.y, worldPtGl.z, 1);
  if (clip.w <= 1e-4) {
    return { x: -100000, y: -100000, ndcZ: 2, inFront: false };
  }
  const ndcX = clip.x / clip.w;
  const ndcY = clip.y / clip.w;
  const ndcZ = clip.z / clip.w;
  return {
    x: (ndcX * 0.5 + 0.5) * canvasW,
    y: (0.5 - ndcY * 0.5) * canvasH,
    ndcZ,
    inFront: true,
  };
}

export function unprojectCanvasPointToRay(
  canvasX: number,
  canvasY: number,
  canvasW: number,
  canvasH: number,
  invViewProj: Mat4,
): Ray3D {
  const ndcX = (canvasX / Math.max(1, canvasW)) * 2 - 1;
  const ndcY = 1 - (canvasY / Math.max(1, canvasH)) * 2;
  const pNear = mat4TransformPoint(invViewProj, { x: ndcX, y: ndcY, z: -1 });
  const pFar = mat4TransformPoint(invViewProj, { x: ndcX, y: ndcY, z: 1 });
  const dir = vec3Normalize(vec3Sub(pFar, pNear));
  return { origin: pNear, dir };
}

export function intersectRayWithPlane(
  ray: Ray3D,
  planePoint: Vec3,
  planeNormal: Vec3,
): { hit: boolean; point: Vec3; t: number } {
  const denom = vec3Dot(ray.dir, planeNormal);
  if (Math.abs(denom) < 1e-6) {
    return { hit: false, point: { x: 0, y: 0, z: 0 }, t: 0 };
  }
  const t = vec3Dot(vec3Sub(planePoint, ray.origin), planeNormal) / denom;
  if (t < 0) {
    return { hit: false, point: { x: 0, y: 0, z: 0 }, t };
  }
  return {
    hit: true,
    point: vec3Add(ray.origin, vec3Scale(ray.dir, t)),
    t,
  };
}

/**
 * Computes 3D hit test of a scene object against a viewport ray (works in 3D Camera View & Free View).
 */
export function hitTestObject3DRay(
  obj: SceneObject,
  worldMat: Mat4,
  ray: Ray3D,
  cameraPosGl: Vec3,
): { hit: boolean; distance: number } {
  const pose = extractObjectWorldPose(worldMat);

  // For true volumetric 3D models, test ray against the object's local 3D bounding AABB
  // so picking succeeds even when the model is rotated edge-on (e.g. ry = 90°)
  if (obj.type === 'model3d') {
    const invWorld = mat4Invert(worldMat);
    if (!invWorld) {
      return { hit: false, distance: Infinity };
    }
    const localOrigin = mat4TransformPoint(invWorld, ray.origin);
    const localFar = mat4TransformPoint(invWorld, vec3Add(ray.origin, ray.dir));
    const localDir = vec3Sub(localFar, localOrigin);

    const hw = obj.transform.width * 0.5;
    const hh = obj.transform.height * 0.5;
    const hd = Math.min(hw, hh);
    const boundsMin = [-hw, -hh, -hd];
    const boundsMax = [hw, hh, hd];
    const origArr = [localOrigin.x, localOrigin.y, localOrigin.z];
    const dirArr = [localDir.x, localDir.y, localDir.z];

    let tMin = 0;
    let tMax = Infinity;
    for (let axis = 0; axis < 3; axis++) {
      if (Math.abs(dirArr[axis]) < 1e-8) {
        if (origArr[axis] < boundsMin[axis] || origArr[axis] > boundsMax[axis]) {
          return { hit: false, distance: Infinity };
        }
      } else {
        let t1 = (boundsMin[axis] - origArr[axis]) / dirArr[axis];
        let t2 = (boundsMax[axis] - origArr[axis]) / dirArr[axis];
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) {
          return { hit: false, distance: Infinity };
        }
      }
    }
    return { hit: true, distance: tMin };
  }

  const sideDot = vec3Dot(vec3Sub(cameraPosGl, pose.center), pose.normal);
  if (obj.render3d.backfaceMode === 'cull' && sideDot < -1e-4) {
    return { hit: false, distance: Infinity };
  }

  const isect = intersectRayWithPlane(ray, pose.center, pose.normal);
  if (!isect.hit) {
    return { hit: false, distance: Infinity };
  }

  const invWorld = mat4Invert(worldMat);
  if (!invWorld) {
    return { hit: false, distance: Infinity };
  }

  const localGl = mat4TransformPoint(invWorld, isect.point);
  const localX = localGl.x;
  const localY = -localGl.y; // Back to local canvas Y-down
  const hw = obj.transform.width * 0.5;
  const hh = obj.transform.height * 0.5;

  if (Math.abs(localX) > hw || Math.abs(localY) > hh) {
    return { hit: false, distance: Infinity };
  }

  if (
    (obj.type === 'shape' && obj.primitive === 'ellipse') ||
    (obj.type === 'container' && obj.primitive === 'ellipse')
  ) {
    const nx = localX / Math.max(hw, 1e-4);
    const ny = localY / Math.max(hh, 1e-4);
    if (nx * nx + ny * ny > 1) {
      return { hit: false, distance: Infinity };
    }
  }

  return { hit: true, distance: isect.t };
}

/**
 * Generates line-segment vertex positions (pairs of GL world points) visualizing
 * a camera's frustum pyramid, near/far planes, and up-indicator fin.
 */
export function buildCameraFrustumLineSegments(
  cam: CameraNode,
  canvasWidth: number,
  canvasHeight: number,
  visualFarDistance = 1100,
): number[] {
  const aspect = Math.max(1e-4, canvasWidth / Math.max(1, canvasHeight));
  const basis = computeCameraMatrices(cam, canvasWidth, canvasHeight);
  const tanHalf = Math.tan((Math.max(5, Math.min(165, cam.fov)) * DEG_TO_RAD) * 0.5);

  const nearD = Math.max(40, Math.min(180, cam.near * 6));
  const farD = Math.max(nearD + 80, Math.min(cam.far, visualFarDistance));

  const planeCorners = (dist: number): [Vec3, Vec3, Vec3, Vec3] => {
    const hh = dist * tanHalf;
    const hw = hh * aspect;
    const center = vec3Add(basis.position, vec3Scale(basis.forward, dist));
    const dx = vec3Scale(basis.right, hw);
    const dy = vec3Scale(basis.up, hh);
    return [
      vec3Add(vec3Sub(center, dx), dy), // top-left
      vec3Add(vec3Add(center, dx), dy), // top-right
      vec3Sub(vec3Add(center, dx), dy), // bottom-right
      vec3Sub(vec3Sub(center, dx), dy), // bottom-left
    ];
  };

  const nearC = planeCorners(nearD);
  const farC = planeCorners(farD);
  const apex = basis.position;

  const verts: number[] = [];
  const pushSeg = (a: Vec3, b: Vec3): void => {
    verts.push(a.x, a.y, a.z, b.x, b.y, b.z);
  };

  // Near rect & far rect
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4;
    pushSeg(nearC[i], nearC[next]);
    pushSeg(farC[i], farC[next]);
    // Apex -> near -> far rays
    pushSeg(apex, nearC[i]);
    pushSeg(nearC[i], farC[i]);
  }

  // Top "Up" triangle indicator above near plane top edge
  const nearTopMid = vec3Scale(vec3Add(nearC[0], nearC[1]), 0.5);
  const upTip = vec3Add(nearTopMid, vec3Scale(basis.up, nearD * tanHalf * 0.55));
  const upLeft = vec3Add(nearC[0], vec3Scale(vec3Sub(nearC[1], nearC[0]), 0.3));
  const upRight = vec3Add(nearC[0], vec3Scale(vec3Sub(nearC[1], nearC[0]), 0.7));
  pushSeg(upLeft, upTip);
  pushSeg(upRight, upTip);

  return verts;
}

// ============================================================================
// Effective HUD / World Space Resolution (Track Override + Object Space)
// ============================================================================

export function resolveEffectiveTrackSpaceOverride(
  trackId: string | undefined,
  tracks: TimelineTrack[],
): 'inherit' | 'world' | 'hud' {
  if (!trackId) return 'inherit';
  const trackMap = new Map<string, TimelineTrack>();
  for (const t of tracks) trackMap.set(t.id, t);

  let curr = trackMap.get(trackId);
  const visited = new Set<string>();
  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    if (curr.spaceOverride === 'hud' || curr.spaceOverride === 'world') {
      return curr.spaceOverride;
    }
    curr = curr.parentTrackId ? trackMap.get(curr.parentTrackId) : undefined;
  }
  return 'inherit';
}

export function resolveEffectiveObjectSpace(
  obj: SceneObject,
  objects: Record<string, SceneObject>,
  project: SlivieProject,
  activeTrackIdByObjId?: Map<string, string>,
): 'world' | 'hud' {
  const trackId = activeTrackIdByObjId?.get(obj.id);
  const trackOverride = resolveEffectiveTrackSpaceOverride(trackId, project.tracks);
  if (trackOverride === 'hud') return 'hud';
  if (trackOverride === 'world') return 'world';

  if (obj.space === 'hud') return 'hud';
  let currParentId = obj.parentId;
  const visited = new Set<string>([obj.id]);
  while (currParentId && !visited.has(currParentId)) {
    visited.add(currParentId);
    const parent = objects[currParentId];
    if (!parent) break;
    if (parent.space === 'hud') return 'hud';
    const parentTrackOverride = resolveEffectiveTrackSpaceOverride(
      activeTrackIdByObjId?.get(parent.id),
      project.tracks,
    );
    if (parentTrackOverride === 'hud') return 'hud';
    if (parentTrackOverride === 'world') return 'world';
    currParentId = parent.parentId;
  }
  return 'world';
}

// ============================================================================
// Depth & Coplanar Backface Auto-Flip Resolver (SPEC.md §4.2, PLAN §2.2)
// ============================================================================

export interface ResolvedWorldDrawItem {
  obj: SceneObject;
  worldMat: Mat4;
  center: Vec3;
  normal: Vec3;
  cameraSideDot: number; // s = (p_cam - p_obj) · n_w
  isBackfacing: boolean; // s < -1e-4
  culled: boolean; // backfaceMode === 'cull' && isBackfacing
  coplanarFlipped: boolean; // isBackfacing && autoFlipCoplanarOrder
  cameraDepth: number; // (p_obj - p_cam) · camForward (larger = farther)
  trackRank: number;
  stackRank: number;
}

interface CoplanarCluster {
  canonicalNormal: Vec3;
  canonicalPlaneOffset: number;
  items: ResolvedWorldDrawItem[];
  avgDepth: number;
  signedCamPlaneDist: number;
  absCamPlaneDist: number;
}

function canonicalizePlane(normal: Vec3, point: Vec3): { n: Vec3; d: number } {
  let sign = 1;
  if (Math.abs(normal.z) > 1e-4) {
    sign = normal.z >= 0 ? 1 : -1;
  } else if (Math.abs(normal.y) > 1e-4) {
    sign = normal.y >= 0 ? 1 : -1;
  } else if (normal.x < 0) {
    sign = -1;
  }
  const n: Vec3 = {
    x: normal.x * sign,
    y: normal.y * sign,
    z: normal.z * sign,
  };
  const d = vec3Dot(n, point);
  return { n, d };
}

/**
 * Resolves back-to-front painter's draw order for a list of sibling world objects:
 * 1. Computes 3D world pose, front-face normal n_w, and signed camera-side dot s = (p_cam - p_obj) · n_w.
 * 2. Marks objects with `backfaceMode === 'cull'` and `s < 0` as culled.
 * 3. Groups objects lying on the same 3D plane (within normal & offset epsilon) into coplanar clusters.
 * 4. Orders distinct planes by 3D distance from the camera (parallel planes use exact perpendicular distance |s|,
 *    non-parallel planes use camera-forward depth).
 * 5. Inside each coplanar cluster, orders objects by timeline track stack rank, AUTOMATICALLY REVERSING
 *    draw order when `s < 0` and `autoFlipCoplanarOrder === true` (SPEC.md §4.2).
 */
export function resolveWorldDrawOrder(params: {
  candidates: SceneObject[];
  allObjects: Record<string, SceneObject>;
  camera: CameraNode;
  canvasWidth: number;
  canvasHeight: number;
  trackRankByObjId: Map<string, number>;
  insertionOrderByObjId: Map<string, number>;
}): ResolvedWorldDrawItem[] {
  const {
    candidates,
    allObjects,
    camera,
    canvasWidth,
    canvasHeight,
    trackRankByObjId,
    insertionOrderByObjId,
  } = params;

  if (candidates.length === 0) return [];

  const camBasis = computeCameraMatrices(camera, canvasWidth, canvasHeight);
  const camPos = camBasis.position;

  const items: ResolvedWorldDrawItem[] = candidates.map((obj) => {
    const worldMat = computeWorldMat4(obj.id, allObjects);
    const pose = extractObjectWorldPose(worldMat);
    const cameraSideDot = vec3Dot(vec3Sub(camPos, pose.center), pose.normal);
    const isBackfacing = cameraSideDot < -1e-4;
    const culled =
      obj.type !== 'model3d' &&
      obj.render3d.backfaceMode === 'cull' &&
      isBackfacing;
    const coplanarFlipped = isBackfacing && obj.render3d.autoFlipCoplanarOrder;
    const cameraDepth = vec3Dot(vec3Sub(pose.center, camPos), camBasis.forward);
    const trackRank = trackRankByObjId.get(obj.id) ?? 999;
    const insIdx = insertionOrderByObjId.get(obj.id) ?? 0;
    // Smaller stackRank = closer to front on surface side (upper track wins; newer insertion wins within same track)
    const stackRank = trackRank * 10000 - insIdx;

    return {
      obj,
      worldMat,
      center: pose.center,
      normal: pose.normal,
      cameraSideDot,
      isBackfacing,
      culled,
      coplanarFlipped,
      cameraDepth,
      trackRank,
      stackRank,
    };
  });

  // Partition into coplanar clusters (normal parallel within cos ~0.9995, plane offset within 0.05 px)
  const clusters: CoplanarCluster[] = [];
  for (const item of items) {
    const canon = canonicalizePlane(item.normal, item.center);
    let matched: CoplanarCluster | null = null;
    for (const c of clusters) {
      const dotN = vec3Dot(c.canonicalNormal, canon.n);
      if (
        dotN >= 0.9995 &&
        Math.abs(c.canonicalPlaneOffset - canon.d) <= 0.05
      ) {
        matched = c;
        break;
      }
    }
    if (matched) {
      matched.items.push(item);
    } else {
      const signedCamPlaneDist = vec3Dot(camPos, canon.n) - canon.d;
      clusters.push({
        canonicalNormal: canon.n,
        canonicalPlaneOffset: canon.d,
        items: [item],
        avgDepth: item.cameraDepth,
        signedCamPlaneDist,
        absCamPlaneDist: Math.abs(signedCamPlaneDist),
      });
    }
  }

  // Compute cluster aggregate depths and sort internal coplanar items
  let minStackRank = Infinity;
  let maxStackRank = -Infinity;
  for (const it of items) {
    if (it.stackRank < minStackRank) minStackRank = it.stackRank;
    if (it.stackRank > maxStackRank) maxStackRank = it.stackRank;
  }
  const rankRange = Math.max(1, maxStackRank - minStackRank + 2);

  for (const cluster of clusters) {
    let sumDepth = 0;
    for (const it of cluster.items) {
      sumDepth += it.cameraDepth;
    }
    cluster.avgDepth = sumDepth / cluster.items.length;

    // Sort items inside the coplanar cluster back-to-front:
    // Surface elevation e ∈ (0, 1): larger = closer to front on surface side (smaller stackRank).
    // When s < 0 and autoFlipCoplanarOrder === true, elevation flips sign to -e!
    cluster.items.sort((a, b) => {
      const elevA = (maxStackRank - a.stackRank + 1) / rankRange;
      const elevB = (maxStackRank - b.stackRank + 1) / rankRange;
      const scoreA = a.coplanarFlipped ? -elevA : elevA;
      const scoreB = b.coplanarFlipped ? -elevB : elevB;
      if (Math.abs(scoreA - scoreB) > 1e-12) {
        return scoreA - scoreB; // Smaller score drawn FIRST (farther back), larger score drawn LAST (in front)
      }
      return b.stackRank - a.stackRank;
    });
  }

  // Sort clusters back-to-front (farther plane drawn FIRST, nearer plane drawn LAST)
  clusters.sort((a, b) => {
    const dotN = Math.abs(vec3Dot(a.canonicalNormal, b.canonicalNormal));
    if (
      dotN >= 0.9995 &&
      a.avgDepth > 0 &&
      b.avgDepth > 0 &&
      Math.sign(a.signedCamPlaneDist) === Math.sign(b.signedCamPlaneDist)
    ) {
      // Parallel planes on the same side in front of camera: exact perpendicular distance prevents oblique parallax inversions
      const diffDist = b.absCamPlaneDist - a.absCamPlaneDist;
      if (Math.abs(diffDist) > 1e-4) {
        return diffDist;
      }
    }
    return b.avgDepth - a.avgDepth;
  });

  const ordered: ResolvedWorldDrawItem[] = [];
  for (const c of clusters) {
    for (const it of c.items) {
      ordered.push(it);
    }
  }
  return ordered;
}
