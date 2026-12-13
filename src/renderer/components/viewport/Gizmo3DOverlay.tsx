import React from 'react';
import {
  computeWorldMat4,
  extractObjectWorldPose,
  Mat4,
  mat4TransformPoint,
  projectWorldGlPointToCanvas,
  vec3Add,
  vec3Scale,
  Vec3,
} from '@shared/math/math3d';
import { SceneObject } from '@shared/schema/project';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { useI18n } from '@renderer/i18n';

export interface Gizmo3DOverlayProps {
  selectedObj: SceneObject;
  isLocked: boolean;
  allObjects: Record<string, SceneObject>;
  viewProjMat: Mat4;
  canvasW: number;
  canvasH: number;
  stageWidth: number;
  stageHeight: number;
  toScreen: (canvasX: number, canvasY: number) => { x: number; y: number };
  testIdPrefix?: string;
}

type Gizmo3DDragKind =
  | 'translate-x'
  | 'translate-y'
  | 'translate-z'
  | 'rotate-rx'
  | 'rotate-ry'
  | 'rotate-rz'
  | 'scale-x'
  | 'scale-y'
  | 'scale-uniform';

function buildProjectedRingPoints(params: {
  center: Vec3;
  axisU: Vec3;
  axisV: Vec3;
  radiusWorld: number;
  viewProjMat: Mat4;
  canvasW: number;
  canvasH: number;
  toScreen: (cx: number, cy: number) => { x: number; y: number };
  segments?: number;
}): string {
  const {
    center,
    axisU,
    axisV,
    radiusWorld,
    viewProjMat,
    canvasW,
    canvasH,
    toScreen,
    segments = 36,
  } = params;
  const pts: string[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const p = vec3Add(
      center,
      vec3Add(
        vec3Scale(axisU, Math.cos(a) * radiusWorld),
        vec3Scale(axisV, Math.sin(a) * radiusWorld),
      ),
    );
    const proj = projectWorldGlPointToCanvas(p, viewProjMat, canvasW, canvasH);
    if (!proj.inFront) continue;
    const sc = toScreen(proj.x, proj.y);
    pts.push(`${sc.x.toFixed(1)},${sc.y.toFixed(1)}`);
  }
  return pts.join(' ');
}

/**
 * Projected 3D Manipulation Gizmo Overlay (SPEC.md §4.1):
 * - 3-Axis Translation Arrows (X Red, Y Green, Z Blue)
 * - 3-Axis Rotation Rings (Rx Red, Ry Green, Rz Blue)
 * - X / Y / Uniform Scale Handles
 * - Direct numeric quick-scrub pills (Z, Rx, Ry, Rz)
 * Works seamlessly in both Camera View and Free 3D View with single-step Undo & AP Snap Editing.
 */
export const Gizmo3DOverlay: React.FC<Gizmo3DOverlayProps> = ({
  selectedObj,
  isLocked,
  allObjects,
  viewProjMat,
  canvasW,
  canvasH,
  stageWidth,
  stageHeight,
  toScreen,
  testIdPrefix = 'gizmo-3d',
}) => {
  const { t } = useI18n();
  const worldMat = computeWorldMat4(selectedObj.id, allObjects);
  const pose = extractObjectWorldPose(worldMat);

  const centerProj = projectWorldGlPointToCanvas(
    pose.center,
    viewProjMat,
    canvasW,
    canvasH,
  );
  if (!centerProj.inFront) return null;

  const originSc = toScreen(centerProj.x, centerProj.y);

  // Measure approximate world-to-screen pixel scale near the object center so the gizmo stays consistent size
  const probeStep = 100;
  const probeRightProj = projectWorldGlPointToCanvas(
    vec3Add(pose.center, { x: probeStep, y: 0, z: 0 }),
    viewProjMat,
    canvasW,
    canvasH,
  );
  const probeUpProj = projectWorldGlPointToCanvas(
    vec3Add(pose.center, { x: 0, y: probeStep, z: 0 }),
    viewProjMat,
    canvasW,
    canvasH,
  );
  const probeRightSc = toScreen(probeRightProj.x, probeRightProj.y);
  const probeUpSc = toScreen(probeUpProj.x, probeUpProj.y);
  const pxPerWorldX = Math.hypot(
    probeRightSc.x - originSc.x,
    probeRightSc.y - originSc.y,
  ) / probeStep;
  const pxPerWorldY = Math.hypot(
    probeUpSc.x - originSc.x,
    probeUpSc.y - originSc.y,
  ) / probeStep;
  const screenPerWorld = Math.max(0.05, Math.max(pxPerWorldX, pxPerWorldY));

  const desiredAxisScreenPx = 78;
  const axisWorldLen = Math.max(40, Math.min(900, desiredAxisScreenPx / screenPerWorld));
  const ringWorldRadius = axisWorldLen * 0.72;

  // World basis directions (X right, Y canvas-down = -Y_gl, Z front normal = +Z_gl)
  const dirX: Vec3 = { x: 1, y: 0, z: 0 };
  const dirYCanvas: Vec3 = { x: 0, y: -1, z: 0 };
  const dirZ: Vec3 = { x: 0, y: 0, z: 1 };

  const projectTip = (
    dir: Vec3,
    len: number,
    fallbackDx: number,
    fallbackDy: number,
  ): { x: number; y: number; ux: number; uy: number; degenerate: boolean } => {
    const tipWorld = vec3Add(pose.center, vec3Scale(dir, len));
    const tipProj = projectWorldGlPointToCanvas(
      tipWorld,
      viewProjMat,
      canvasW,
      canvasH,
    );
    const tipSc = tipProj.inFront
      ? toScreen(tipProj.x, tipProj.y)
      : { x: originSc.x + fallbackDx, y: originSc.y + fallbackDy };

    const dx = tipSc.x - originSc.x;
    const dy = tipSc.y - originSc.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 16) {
      // Axis points almost straight toward/away from camera (e.g. Z axis in straight-on front view):
      // display an ergonomic diagonal projection so the handle is always clickable & draggable!
      const flen = Math.hypot(fallbackDx, fallbackDy) || 1;
      return {
        x: originSc.x + fallbackDx,
        y: originSc.y + fallbackDy,
        ux: fallbackDx / flen,
        uy: fallbackDy / flen,
        degenerate: true,
      };
    }
    const clampedLen = Math.min(115, Math.max(42, dist));
    return {
      x: originSc.x + (dx / dist) * clampedLen,
      y: originSc.y + (dy / dist) * clampedLen,
      ux: dx / dist,
      uy: dy / dist,
      degenerate: false,
    };
  };

  const tipX = projectTip(dirX, axisWorldLen, 78, 0);
  const tipY = projectTip(dirYCanvas, axisWorldLen, 0, 78);
  const tipZ = projectTip(dirZ, axisWorldLen, -48, 48);

  const scaleXPt = {
    x: originSc.x + (tipX.x - originSc.x) * 0.66,
    y: originSc.y + (tipX.y - originSc.y) * 0.66,
  };
  const scaleYPt = {
    x: originSc.x + (tipY.x - originSc.x) * 0.66,
    y: originSc.y + (tipY.y - originSc.y) * 0.66,
  };

  // Projected 3D rotation rings (Rx in YZ plane, Ry in XZ plane, Rz in XY plane)
  const rxRingPts = buildProjectedRingPoints({
    center: pose.center,
    axisU: { x: 0, y: 1, z: 0 },
    axisV: { x: 0, y: 0, z: 1 },
    radiusWorld: ringWorldRadius,
    viewProjMat,
    canvasW,
    canvasH,
    toScreen,
  });
  const ryRingPts = buildProjectedRingPoints({
    center: pose.center,
    axisU: { x: 1, y: 0, z: 0 },
    axisV: { x: 0, y: 0, z: 1 },
    radiusWorld: ringWorldRadius,
    viewProjMat,
    canvasW,
    canvasH,
    toScreen,
  });
  const rzRingPts = buildProjectedRingPoints({
    center: pose.center,
    axisU: { x: 1, y: 0, z: 0 },
    axisV: { x: 0, y: 1, z: 0 },
    radiusWorld: ringWorldRadius,
    viewProjMat,
    canvasW,
    canvasH,
    toScreen,
  });

  // Also compute object 3D bounding quad outline for visual clarity
  const hw = selectedObj.transform.width * 0.5;
  const hh = selectedObj.transform.height * 0.5;
  const localCorners: Vec3[] = [
    { x: -hw, y: hh, z: 0 },
    { x: hw, y: hh, z: 0 },
    { x: hw, y: -hh, z: 0 },
    { x: -hw, y: -hh, z: 0 },
  ];
  const quadScreenPts = localCorners
    .map((lc) => {
      const wp = mat4TransformPoint(worldMat, lc);
      const pr = projectWorldGlPointToCanvas(wp, viewProjMat, canvasW, canvasH);
      return pr.inFront ? toScreen(pr.x, pr.y) : null;
    })
    .filter((pt): pt is { x: number; y: number } => pt !== null);

  const startDrag = (
    e: React.PointerEvent<SVGElement | HTMLDivElement>,
    kind: Gizmo3DDragKind,
  ): void => {
    if (isLocked) return;
    e.preventDefault();
    e.stopPropagation();

    const objId = selectedObj.id;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const orig = { ...selectedObj.transform };
    const txKey = `gizmo3d_${kind}_${objId}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      const uState = useUIStore.getState();
      const patch: Partial<SceneObject['transform']> = {};

      if (kind === 'translate-x') {
        const projPx = tipX.degenerate ? dx : dx * tipX.ux + dy * tipX.uy;
        patch.x = Math.round((orig.x + projPx / screenPerWorld) * 10) / 10;
      } else if (kind === 'translate-y') {
        const projPx = tipY.degenerate ? dy : dx * tipY.ux + dy * tipY.uy;
        patch.y = Math.round((orig.y + projPx / screenPerWorld) * 10) / 10;
      } else if (kind === 'translate-z') {
        const projPx = tipZ.degenerate ? -dy : dx * tipZ.ux + dy * tipZ.uy;
        const factor = tipZ.degenerate ? 2.0 : 1 / screenPerWorld;
        patch.z = Math.round((orig.z + projPx * factor) * 10) / 10;
      } else if (kind === 'rotate-rx') {
        const raw = orig.rx - dy * 0.55;
        patch.rx = ev.shiftKey
          ? Math.round(raw / 15) * 15
          : Math.round(raw * 10) / 10;
      } else if (kind === 'rotate-ry') {
        const raw = orig.ry + dx * 0.55;
        patch.ry = ev.shiftKey
          ? Math.round(raw / 15) * 15
          : Math.round(raw * 10) / 10;
      } else if (kind === 'rotate-rz') {
        const raw = orig.rz + (dx - dy) * 0.45;
        patch.rz = ev.shiftKey
          ? Math.round(raw / 15) * 15
          : Math.round(raw * 10) / 10;
      } else if (kind === 'scale-x') {
        const projPx = tipX.degenerate ? dx : dx * tipX.ux + dy * tipX.uy;
        patch.scaleX = Math.max(
          0.05,
          Math.round((orig.scaleX + projPx * 0.006) * 100) / 100,
        );
      } else if (kind === 'scale-y') {
        const projPx = tipY.degenerate ? dy : dx * tipY.ux + dy * tipY.uy;
        patch.scaleY = Math.max(
          0.05,
          Math.round((orig.scaleY + projPx * 0.006) * 100) / 100,
        );
      } else if (kind === 'scale-uniform') {
        const delta = (dx - dy) * 0.005;
        patch.scaleX = Math.max(
          0.05,
          Math.round((orig.scaleX + delta) * 100) / 100,
        );
        patch.scaleY = Math.max(
          0.05,
          Math.round((orig.scaleY + delta) * 100) / 100,
        );
        patch.scaleZ = Math.max(
          0.05,
          Math.round((orig.scaleZ + delta) * 100) / 100,
        );
      }

      useProjectStore
        .getState()
        .applyTransformAtPlayhead(
          objId,
          patch,
          uState.currentTime,
          uState.apSnapAutoKeyframe,
          txKey,
        );
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 20,
      }}
      data-testid={`${testIdPrefix}-overlay`}
    >
      <svg
        width={stageWidth}
        height={stageHeight}
        style={{ position: 'absolute', inset: 0, overflow: 'visible' }}
      >
        {/* Projected 3D Object Silhouette Wireframe */}
        {quadScreenPts.length === 4 && (
          <polygon
            points={quadScreenPts
              .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
              .join(' ')}
            fill="none"
            stroke="rgba(56, 189, 248, 0.72)"
            strokeWidth={1.5}
            strokeDasharray="5 3"
          />
        )}

        {/* 3D Rotation Rings (Rx Red, Ry Green, Rz Blue) */}
        {rxRingPts.length > 0 && (
          <polyline
            points={rxRingPts}
            fill="none"
            stroke="rgba(239, 68, 68, 0.78)"
            strokeWidth={2.2}
            style={{ pointerEvents: 'stroke', cursor: 'ns-resize' }}
            onPointerDown={(e) => startDrag(e, 'rotate-rx')}
            data-testid={`${testIdPrefix}-ring-rx`}
          >
            <title>{t('gizmo3d.ringRxTitle')}</title>
          </polyline>
        )}
        {ryRingPts.length > 0 && (
          <polyline
            points={ryRingPts}
            fill="none"
            stroke="rgba(34, 197, 94, 0.78)"
            strokeWidth={2.2}
            style={{ pointerEvents: 'stroke', cursor: 'ew-resize' }}
            onPointerDown={(e) => startDrag(e, 'rotate-ry')}
            data-testid={`${testIdPrefix}-ring-ry`}
          >
            <title>{t('gizmo3d.ringRyTitle')}</title>
          </polyline>
        )}
        {rzRingPts.length > 0 && (
          <polyline
            points={rzRingPts}
            fill="none"
            stroke="rgba(59, 130, 246, 0.78)"
            strokeWidth={2.2}
            style={{ pointerEvents: 'stroke', cursor: 'grab' }}
            onPointerDown={(e) => startDrag(e, 'rotate-rz')}
            data-testid={`${testIdPrefix}-ring-rz`}
          >
            <title>{t('gizmo3d.ringRzTitle')}</title>
          </polyline>
        )}

        {/* X Axis Arrow (Red) */}
        <line
          x1={originSc.x}
          y1={originSc.y}
          x2={tipX.x}
          y2={tipX.y}
          stroke="#ef4444"
          strokeWidth={2.8}
          style={{ pointerEvents: 'stroke', cursor: 'ew-resize' }}
          onPointerDown={(e) => startDrag(e, 'translate-x')}
        />
        <circle
          cx={tipX.x}
          cy={tipX.y}
          r={7}
          fill="#ef4444"
          stroke="#ffffff"
          strokeWidth={1.5}
          style={{ pointerEvents: 'auto', cursor: 'ew-resize' }}
          onPointerDown={(e) => startDrag(e, 'translate-x')}
          data-testid={`${testIdPrefix}-translate-x`}
        >
          <title>{t('gizmo3d.translateXTitle')}</title>
        </circle>
        <text
          x={tipX.x + 10}
          y={tipX.y + 4}
          fill="#fca5a5"
          fontSize={10}
          fontWeight={800}
        >
          X
        </text>
        <rect
          x={scaleXPt.x - 4.5}
          y={scaleXPt.y - 4.5}
          width={9}
          height={9}
          rx={1.5}
          fill="#fca5a5"
          stroke="#991b1b"
          strokeWidth={1.2}
          style={{ pointerEvents: 'auto', cursor: 'ew-resize' }}
          onPointerDown={(e) => startDrag(e, 'scale-x')}
          data-testid={`${testIdPrefix}-scale-x`}
        >
          <title>{t('gizmo3d.scaleXTitle')}</title>
        </rect>

        {/* Y Axis Arrow (Green) */}
        <line
          x1={originSc.x}
          y1={originSc.y}
          x2={tipY.x}
          y2={tipY.y}
          stroke="#22c55e"
          strokeWidth={2.8}
          style={{ pointerEvents: 'stroke', cursor: 'ns-resize' }}
          onPointerDown={(e) => startDrag(e, 'translate-y')}
        />
        <circle
          cx={tipY.x}
          cy={tipY.y}
          r={7}
          fill="#22c55e"
          stroke="#ffffff"
          strokeWidth={1.5}
          style={{ pointerEvents: 'auto', cursor: 'ns-resize' }}
          onPointerDown={(e) => startDrag(e, 'translate-y')}
          data-testid={`${testIdPrefix}-translate-y`}
        >
          <title>{t('gizmo3d.translateYTitle')}</title>
        </circle>
        <text
          x={tipY.x + 10}
          y={tipY.y + 4}
          fill="#86efac"
          fontSize={10}
          fontWeight={800}
        >
          Y
        </text>
        <rect
          x={scaleYPt.x - 4.5}
          y={scaleYPt.y - 4.5}
          width={9}
          height={9}
          rx={1.5}
          fill="#86efac"
          stroke="#166534"
          strokeWidth={1.2}
          style={{ pointerEvents: 'auto', cursor: 'ns-resize' }}
          onPointerDown={(e) => startDrag(e, 'scale-y')}
          data-testid={`${testIdPrefix}-scale-y`}
        >
          <title>{t('gizmo3d.scaleYTitle')}</title>
        </rect>

        {/* Z Axis Arrow (Blue) */}
        <line
          x1={originSc.x}
          y1={originSc.y}
          x2={tipZ.x}
          y2={tipZ.y}
          stroke="#3b82f6"
          strokeWidth={2.8}
          style={{ pointerEvents: 'stroke', cursor: 'ns-resize' }}
          onPointerDown={(e) => startDrag(e, 'translate-z')}
        />
        <circle
          cx={tipZ.x}
          cy={tipZ.y}
          r={7.5}
          fill="#2563eb"
          stroke="#ffffff"
          strokeWidth={1.5}
          style={{ pointerEvents: 'auto', cursor: 'ns-resize' }}
          onPointerDown={(e) => startDrag(e, 'translate-z')}
          data-testid={`${testIdPrefix}-translate-z`}
        >
          <title>{t('gizmo3d.translateZTitle')}</title>
        </circle>
        <text
          x={tipZ.x - 16}
          y={tipZ.y + 4}
          fill="#93c5fd"
          fontSize={10}
          fontWeight={800}
        >
          Z
        </text>

        {/* Center Uniform Scale Cube */}
        <rect
          x={originSc.x - 6}
          y={originSc.y - 6}
          width={12}
          height={12}
          rx={2}
          fill="#f8fafc"
          stroke="#0284c7"
          strokeWidth={2}
          style={{ pointerEvents: 'auto', cursor: 'nwse-resize' }}
          onPointerDown={(e) => startDrag(e, 'scale-uniform')}
          data-testid={`${testIdPrefix}-scale-uniform`}
        >
          <title>{t('gizmo3d.scaleUniformTitle')}</title>
        </rect>
      </svg>

      {/* Interactive Quick-Scrub Numeric 3D Control Pills */}
      <div
        style={{
          position: 'absolute',
          left: Math.max(8, Math.min(stageWidth - 230, originSc.x - 105)),
          top: Math.max(8, Math.min(stageHeight - 36, originSc.y + 84)),
          display: 'flex',
          gap: 5,
          pointerEvents: 'auto',
        }}
        data-testid={`${testIdPrefix}-controls`}
      >
        <div
          onPointerDown={(e) => startDrag(e, 'translate-z')}
          title={t('gizmo3d.pillZTitle')}
          style={{
            padding: '2px 7px',
            borderRadius: 4,
            background: '#2563eb',
            color: '#fff',
            fontSize: 10,
            fontWeight: 700,
            cursor: 'ns-resize',
            boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
            whiteSpace: 'nowrap',
          }}
          data-testid={`${testIdPrefix}-z`}
        >
          Z: {Math.round(selectedObj.transform.z)}
        </div>
        <div
          onPointerDown={(e) => startDrag(e, 'rotate-rx')}
          title={t('gizmo3d.pillRxTitle')}
          style={{
            padding: '2px 7px',
            borderRadius: 4,
            background: '#dc2626',
            color: '#fff',
            fontSize: 10,
            fontWeight: 700,
            cursor: 'ns-resize',
            boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
            whiteSpace: 'nowrap',
          }}
          data-testid={`${testIdPrefix}-rx`}
        >
          Rx: {Math.round(selectedObj.transform.rx)}°
        </div>
        <div
          onPointerDown={(e) => startDrag(e, 'rotate-ry')}
          title={t('gizmo3d.pillRyTitle')}
          style={{
            padding: '2px 7px',
            borderRadius: 4,
            background: '#16a34a',
            color: '#fff',
            fontSize: 10,
            fontWeight: 700,
            cursor: 'ew-resize',
            boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
            whiteSpace: 'nowrap',
          }}
          data-testid={`${testIdPrefix}-ry`}
        >
          Ry: {Math.round(selectedObj.transform.ry)}°
        </div>
        <div
          onPointerDown={(e) => startDrag(e, 'rotate-rz')}
          title={t('gizmo3d.pillRzTitle')}
          style={{
            padding: '2px 7px',
            borderRadius: 4,
            background: '#7c3aed',
            color: '#fff',
            fontSize: 10,
            fontWeight: 700,
            cursor: 'grab',
            boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
            whiteSpace: 'nowrap',
          }}
          data-testid={`${testIdPrefix}-rz`}
        >
          Rz: {Math.round(selectedObj.transform.rz)}°
        </div>
      </div>
    </div>
  );
};
