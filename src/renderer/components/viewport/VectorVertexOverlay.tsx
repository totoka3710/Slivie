import React, { useMemo } from 'react';
import {
  Check,
  CornerDownRight,
  Lock,
  Plus,
  Spline,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  BezierPathData,
  SceneObject,
  ShapeObject,
} from '@shared/schema/project';
import {
  computeWorldMat4,
  extractObjectWorldPose,
  intersectRayWithPlane,
  Mat4,
  mat4Invert,
  mat4TransformPoint,
  projectWorldGlPointToCanvas,
  unprojectCanvasPointToRay,
} from '@shared/math/math3d';
import {
  computeWorldMat2D,
  invertMat2D,
  transformPoint2D,
} from '@shared/math/geometry';
import {
  deleteVertexFromBezierPath,
  findClosestPointOnBezierPath,
  getAllSubpaths,
  insertVertexOnBezierSegment,
  primitiveToBezierPath,
  toggleBezierVertexSmooth,
  updateBezierVertexInPath,
} from '@renderer/engine/vector/VectorEngine';
import { useProjectStore } from '@renderer/store/projectStore';
import { useUIStore } from '@renderer/store/uiStore';
import { useI18n } from '@renderer/i18n';

export interface VectorVertexOverlayProps {
  shape: ShapeObject;
  allObjects: Record<string, SceneObject>;
  isHud: boolean;
  viewProjMat: Mat4;
  invViewProjMat: Mat4;
  canvasW: number;
  canvasH: number;
  stageWidth: number;
  stageHeight: number;
  toScreen: (canvasX: number, canvasY: number) => { x: number; y: number };
  clientToCanvas: (clientX: number, clientY: number) => { x: number; y: number };
}

export const VectorVertexOverlay: React.FC<VectorVertexOverlayProps> = ({
  shape,
  allObjects,
  isHud,
  viewProjMat,
  invViewProjMat,
  canvasW,
  canvasH,
  stageWidth,
  stageHeight,
  toScreen,
  clientToCanvas,
}) => {
  const { t } = useI18n();
  const selectedVertex = useUIStore((s) => s.selectedVertex);

  const activePath: BezierPathData = useMemo(
    () =>
      shape.bezierPath && shape.bezierPath.vertices.length >= 2
        ? shape.bezierPath
        : primitiveToBezierPath({
            primitive: shape.primitive,
            width: shape.transform.width,
            height: shape.transform.height,
            cornerRadius: shape.cornerRadius,
            sides: shape.sides,
            innerRadius: shape.innerRadius,
          }),
    [shape],
  );

  const worldMat4 = useMemo(
    () => computeWorldMat4(shape.id, allObjects),
    [shape.id, allObjects],
  );
  const worldPose = useMemo(
    () => extractObjectWorldPose(worldMat4),
    [worldMat4],
  );
  const invWorldMat4 = useMemo(() => mat4Invert(worldMat4), [worldMat4]);
  const worldMat2D = useMemo(
    () => computeWorldMat2D(shape.id, allObjects),
    [shape.id, allObjects],
  );

  const w = Math.max(2, shape.transform.width);
  const h = Math.max(2, shape.transform.height);

  const normToScreen = (nx: number, ny: number): { x: number; y: number } => {
    const localGl = { x: nx * w, y: -ny * h, z: 0 };
    const worldGl = mat4TransformPoint(worldMat4, localGl);
    const proj = projectWorldGlPointToCanvas(
      worldGl,
      viewProjMat,
      canvasW,
      canvasH,
    );
    return toScreen(proj.x, proj.y);
  };

  const clientToLocalNorm = (
    clientX: number,
    clientY: number,
  ): { nx: number; ny: number } => {
    const canvasPt = clientToCanvas(clientX, clientY);
    if (isHud) {
      const localPx = transformPoint2D(
        invertMat2D(worldMat2D),
        canvasPt.x,
        canvasPt.y,
      );
      return { nx: localPx.x / w, ny: localPx.y / h };
    }

    const ray = unprojectCanvasPointToRay(
      canvasPt.x,
      canvasPt.y,
      canvasW,
      canvasH,
      invViewProjMat,
    );
    const hit = intersectRayWithPlane(ray, worldPose.center, worldPose.normal);
    if (hit.hit && invWorldMat4) {
      const localGl = mat4TransformPoint(invWorldMat4, hit.point);
      return { nx: localGl.x / w, ny: -localGl.y / h };
    }

    const localPx = transformPoint2D(
      invertMat2D(worldMat2D),
      canvasPt.x,
      canvasPt.y,
    );
    return { nx: localPx.x / w, ny: localPx.y / h };
  };

  const subpaths = getAllSubpaths(activePath);

  // Build SVG path data strings in screen space for visual curve preview + segment click-to-insert
  const svgSubpaths = subpaths.map((sp, spIdx) => {
    const verts = sp.vertices;
    if (verts.length < 2) return { spIdx, d: '', screenVerts: [] };

    const screenVerts = verts.map((v, vIdx) => {
      const anchor = normToScreen(v.x, v.y);
      const handleIn = normToScreen(v.x + v.inX, v.y + v.inY);
      const handleOut = normToScreen(v.x + v.outX, v.y + v.outY);
      return {
        vIdx,
        v,
        anchor,
        handleIn,
        handleOut,
        hasIn: Math.hypot(v.inX, v.inY) > 1e-4,
        hasOut: Math.hypot(v.outX, v.outY) > 1e-4,
      };
    });

    const segCount = sp.closed ? verts.length : verts.length - 1;
    let d = `M ${screenVerts[0].anchor.x.toFixed(1)} ${screenVerts[0].anchor.y.toFixed(1)}`;
    for (let i = 0; i < segCount; i++) {
      const a = screenVerts[i];
      const b = screenVerts[(i + 1) % verts.length];
      d += ` C ${a.handleOut.x.toFixed(1)} ${a.handleOut.y.toFixed(1)}, ${b.handleIn.x.toFixed(1)} ${b.handleIn.y.toFixed(1)}, ${b.anchor.x.toFixed(1)} ${b.anchor.y.toFixed(1)}`;
    }
    if (sp.closed) d += ' Z';

    return { spIdx, d, screenVerts };
  });

  const startDragAnchor = (
    e: React.PointerEvent<SVGElement>,
    subpathIndex: number,
    vertexIndex: number,
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    useUIStore.getState().setSelectedVertex({ subpathIndex, vertexIndex });

    const txKey = `vec_anchor_${shape.id}_${subpathIndex}_${vertexIndex}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const { nx, ny } = clientToLocalNorm(ev.clientX, ev.clientY);
      const liveObj = useProjectStore.getState().project.objects[shape.id];
      if (!liveObj || liveObj.type !== 'shape') return;
      const basePath =
        liveObj.bezierPath ??
        primitiveToBezierPath({
          primitive: liveObj.primitive,
          width: liveObj.transform.width,
          height: liveObj.transform.height,
          cornerRadius: liveObj.cornerRadius,
          sides: liveObj.sides,
          innerRadius: liveObj.innerRadius,
        });
      const updated = updateBezierVertexInPath(
        basePath,
        vertexIndex,
        {
          x: Math.round(nx * 10000) / 10000,
          y: Math.round(ny * 10000) / 10000,
        },
        { subpathIndex },
      );
      useProjectStore
        .getState()
        .updateShapeBezierPath(shape.id, updated, txKey);
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startDragHandle = (
    e: React.PointerEvent<SVGElement>,
    subpathIndex: number,
    vertexIndex: number,
    handleKind: 'in' | 'out',
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    useUIStore.getState().setSelectedVertex({ subpathIndex, vertexIndex });

    const txKey = `vec_handle_${shape.id}_${subpathIndex}_${vertexIndex}_${handleKind}_${Date.now()}`;
    useProjectStore.getState().beginTransaction(txKey);

    const onMove = (ev: PointerEvent): void => {
      const { nx, ny } = clientToLocalNorm(ev.clientX, ev.clientY);
      const liveObj = useProjectStore.getState().project.objects[shape.id];
      if (!liveObj || liveObj.type !== 'shape') return;
      const basePath = liveObj.bezierPath ?? activePath;
      const sp = getAllSubpaths(basePath)[subpathIndex];
      const v = sp?.vertices[vertexIndex];
      if (!v) return;

      const relX = Math.round((nx - v.x) * 10000) / 10000;
      const relY = Math.round((ny - v.y) * 10000) / 10000;
      const patch =
        handleKind === 'in'
          ? { inX: relX, inY: relY }
          : { outX: relX, outY: relY };

      const updated = updateBezierVertexInPath(basePath, vertexIndex, patch, {
        // Hold Alt to break tangent symmetry; default mirrors smoothly
        mirrorOppositeHandle: !ev.altKey,
        subpathIndex,
      });
      useProjectStore
        .getState()
        .updateShapeBezierPath(shape.id, updated, txKey);
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleSegmentClick = (e: React.PointerEvent<SVGPathElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    const { nx, ny } = clientToLocalNorm(e.clientX, e.clientY);
    const closest = findClosestPointOnBezierPath(activePath, nx, ny);
    if (!closest) return;
    const nextPath = insertVertexOnBezierSegment(
      activePath,
      closest.segmentIndex,
      Math.max(0.05, Math.min(0.95, closest.t)),
      closest.subpathIndex,
    );
    useProjectStore.getState().updateShapeBezierPath(shape.id, nextPath);
    useUIStore.getState().setSelectedVertex({
      subpathIndex: closest.subpathIndex,
      vertexIndex: closest.segmentIndex + 1,
    });
  };

  const activeSubIdx = selectedVertex?.subpathIndex ?? 0;
  const activeVertIdx = selectedVertex?.vertexIndex ?? 0;
  const topAnchorScreen = normToScreen(0, -0.5);

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 28,
      }}
      data-testid="vector-vertex-overlay"
    >
      <svg
        width={stageWidth}
        height={stageHeight}
        style={{ position: 'absolute', inset: 0, overflow: 'visible' }}
      >
        {/* Curve outline + clickable wide hit path to insert vertices */}
        {svgSubpaths.map(({ spIdx, d }) => (
          <g key={`sp-${spIdx}`}>
            <path
              d={d}
              fill="none"
              stroke="transparent"
              strokeWidth={14}
              style={{ pointerEvents: 'stroke', cursor: 'copy' }}
              onPointerDown={handleSegmentClick}
              data-testid={`vector-edge-hit-${spIdx}`}
            />
            <path
              d={d}
              fill="none"
              stroke="#38bdf8"
              strokeWidth={1.8}
              strokeDasharray="5 3"
              style={{ pointerEvents: 'none' }}
            />
          </g>
        ))}

        {/* Bezier Tangent Handles & Anchor Vertices */}
        {svgSubpaths.map(({ spIdx, screenVerts }) =>
          screenVerts.map(({ vIdx, anchor, handleIn, handleOut, hasIn, hasOut }) => {
            const isSel =
              selectedVertex?.subpathIndex === spIdx &&
              selectedVertex?.vertexIndex === vIdx;
            const showHandles = isSel || hasIn || hasOut;
            return (
              <g key={`v-${spIdx}-${vIdx}`}>
                {showHandles && (
                  <>
                    <line
                      x1={anchor.x}
                      y1={anchor.y}
                      x2={handleIn.x}
                      y2={handleIn.y}
                      stroke="#f59e0b"
                      strokeWidth={1.2}
                    />
                    <line
                      x1={anchor.x}
                      y1={anchor.y}
                      x2={handleOut.x}
                      y2={handleOut.y}
                      stroke="#f59e0b"
                      strokeWidth={1.2}
                    />
                    {(isSel || hasIn) && (
                      <circle
                        cx={handleIn.x}
                        cy={handleIn.y}
                        r={5}
                        fill="#fbbf24"
                        stroke="#0b0e14"
                        strokeWidth={1.5}
                        style={{ pointerEvents: 'auto', cursor: 'grab' }}
                        onPointerDown={(e) =>
                          startDragHandle(e, spIdx, vIdx, 'in')
                        }
                        data-testid={`vertex-handle-in-${spIdx}-${vIdx}`}
                      />
                    )}
                    {(isSel || hasOut) && (
                      <circle
                        cx={handleOut.x}
                        cy={handleOut.y}
                        r={5}
                        fill="#f97316"
                        stroke="#0b0e14"
                        strokeWidth={1.5}
                        style={{ pointerEvents: 'auto', cursor: 'grab' }}
                        onPointerDown={(e) =>
                          startDragHandle(e, spIdx, vIdx, 'out')
                        }
                        data-testid={`vertex-handle-out-${spIdx}-${vIdx}`}
                      />
                    )}
                  </>
                )}

                <rect
                  x={anchor.x - 5.5}
                  y={anchor.y - 5.5}
                  width={11}
                  height={11}
                  rx={2}
                  fill={isSel ? '#38bdf8' : '#ffffff'}
                  stroke={isSel ? '#ffffff' : '#0284c7'}
                  strokeWidth={2}
                  style={{ pointerEvents: 'auto', cursor: 'move' }}
                  onPointerDown={(e) => startDragAnchor(e, spIdx, vIdx)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    const toggled = toggleBezierVertexSmooth(
                      activePath,
                      vIdx,
                      spIdx,
                    );
                    useProjectStore
                      .getState()
                      .updateShapeBezierPath(shape.id, toggled);
                  }}
                  data-testid={`vertex-anchor-${spIdx}-${vIdx}`}
                />
              </g>
            );
          }),
        )}
      </svg>

      {/* Floating On-Canvas Vertex Editing Action Bar */}
      <div
        style={{
          position: 'absolute',
          left: Math.max(180, Math.min(stageWidth - 180, topAnchorScreen.x)),
          top: Math.max(36, topAnchorScreen.y - 44),
          transform: 'translateX(-50%)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '4px 8px',
          borderRadius: 999,
          background: 'rgba(15, 23, 42, 0.92)',
          border: '1px solid var(--accent)',
          boxShadow: '0 6px 24px rgba(0,0,0,0.55)',
          pointerEvents: 'auto',
        }}
        onPointerDown={(e) => e.stopPropagation()}
        data-testid="vector-edit-floating-bar"
      >
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 700,
            color: 'var(--accent)',
            padding: '0 4px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <Spline size={12} />
          <span>
            {t('vertex.barTitle', { count: activePath.vertices.length })}
          </span>
        </span>
        <button
          className="slv-btn"
          style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
          onClick={() => {
            const next = toggleBezierVertexSmooth(
              activePath,
              activeVertIdx,
              activeSubIdx,
            );
            useProjectStore.getState().updateShapeBezierPath(shape.id, next);
          }}
          title={t('vertex.smoothTitle')}
          data-testid="btn-vertex-toggle-smooth"
        >
          <CornerDownRight size={11} />
          <span>{t('vertex.smooth')}</span>
        </button>
        <button
          className="slv-btn"
          style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
          onClick={() => {
            const next = insertVertexOnBezierSegment(
              activePath,
              activeVertIdx,
              0.5,
              activeSubIdx,
            );
            useProjectStore.getState().updateShapeBezierPath(shape.id, next);
            useUIStore.getState().setSelectedVertex({
              subpathIndex: activeSubIdx,
              vertexIndex: activeVertIdx + 1,
            });
          }}
          title={t('vertex.addPtTitle')}
          data-testid="btn-vertex-insert"
        >
          <Plus size={11} />
          <span>{t('vertex.addPt')}</span>
        </button>
        <button
          className="slv-btn"
          style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
          onClick={() => {
            const next = deleteVertexFromBezierPath(
              activePath,
              activeVertIdx,
              activeSubIdx,
            );
            useProjectStore.getState().updateShapeBezierPath(shape.id, next);
            useUIStore.getState().setSelectedVertex({
              subpathIndex: activeSubIdx,
              vertexIndex: Math.max(0, activeVertIdx - 1),
            });
          }}
          title={t('vertex.deletePtTitle')}
          data-testid="btn-vertex-delete"
        >
          <Trash2 size={11} />
        </button>
        <button
          className="slv-btn"
          style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
          onClick={() => {
            useProjectStore.getState().updateShapeBezierPath(shape.id, {
              ...activePath,
              closed: !activePath.closed,
            });
          }}
          title={t('vertex.toggleClosedTitle')}
          data-testid="btn-vertex-toggle-closed"
        >
          {activePath.closed ? <Lock size={11} /> : <Unlock size={11} />}
          <span>{activePath.closed ? t('vertex.closed') : t('vertex.open')}</span>
        </button>
        <button
          className="slv-btn slv-btn-primary"
          style={{ height: 22, padding: '0 8px', fontSize: 10.5 }}
          onClick={() => useUIStore.getState().setVertexEditObjectId(null)}
          data-testid="btn-vertex-done"
        >
          <Check size={11} />
          <span>{t('common.done')}</span>
        </button>
      </div>
    </div>
  );
};
