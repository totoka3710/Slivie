/* @slivie-script
 * @name フローティング発光ウェーブ
 * @description サイン波で対象を浮遊させ、オプションでLiquid Glassのエッジ反射とアクセント色を周期強調します。
 * @target object, text
 * @param amplitude slider "振幅 (px)" min=0 max=200 step=1 default=24
 * @param frequency number "周波数 (Hz)" min=0.1 max=10 step=0.1 default=1.5
 * @param enableGlow checkbox "ガラス反射強調" default=true
 * @param tintColor color "アクセント色" default="#4fd1c5"
 * @param axis select "振動軸" options="Y軸:y,X軸:x,Z軸:z" default="y"
 */
export function evaluate(ctx, params) {
  const wave = Math.sin(ctx.time * Math.PI * 2 * params.frequency + ctx.index * 0.4) * params.amplitude;
  if (params.axis === 'x' || params.axis === 'y' || params.axis === 'z') {
    ctx.transform[params.axis] += wave;
  }
  if (params.enableGlow) {
    const pulse = 0.5 + 0.5 * Math.sin(ctx.time * Math.PI * 2 * params.frequency);
    ctx.material.glass.specularIntensity = ctx.clamp(
      ctx.material.glass.specularIntensity + 0.35 * pulse,
      0,
      2,
    );
    if (ctx.material.fill && ctx.material.fill.type === 'solid' && params.tintColor) {
      ctx.material.fill.color = params.tintColor;
    }
  }
}
