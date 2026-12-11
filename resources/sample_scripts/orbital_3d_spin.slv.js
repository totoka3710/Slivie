/* @slivie-script
 * @name 3Dオービタルスピン
 * @description 3D空間内で連続自転および軌道公転を行い、呼吸スケールを加えます（3Dモデルやカード演出に最適）。
 * @target object, model3d, shape, image, video
 * @param spinSpeed slider "自転速度 (deg/s)" min=0 max=360 step=1 default=45
 * @param orbitRadius number "公転半径 (px)" min=0 max=600 step=5 default=0
 * @param pulseScale slider "呼吸スケール幅" min=0 max=0.5 step=0.01 default=0.08
 * @param reverseDir checkbox "逆回転" default=false
 * @param orbitPlane select "公転平面" options="XZ水平:xz,XY正面:xy,YZ縦面:yz" default="xz"
 */
export function evaluate(ctx, params) {
  const dir = params.reverseDir ? -1 : 1;
  const angleDeg = ctx.time * params.spinSpeed * dir;
  const angleRad = (angleDeg * Math.PI) / 180;

  ctx.transform.ry += angleDeg;

  if (params.orbitRadius > 0) {
    const dx = Math.sin(angleRad) * params.orbitRadius;
    const dy = (Math.cos(angleRad) - 1) * params.orbitRadius;
    if (params.orbitPlane === 'xy') {
      ctx.transform.x += dx;
      ctx.transform.y += dy;
    } else if (params.orbitPlane === 'yz') {
      ctx.transform.y += dx;
      ctx.transform.z += dy;
    } else {
      ctx.transform.x += dx;
      ctx.transform.z += dy;
    }
  }

  if (params.pulseScale > 0) {
    const breath = 1 + Math.sin(ctx.time * Math.PI * 2 * 1.0) * params.pulseScale;
    ctx.transform.scaleX *= breath;
    ctx.transform.scaleY *= breath;
    ctx.transform.scaleZ *= breath;
  }
}
