/* @slivie-script
 * @name キネティック・パルス＆ティント
 * @description BPM同期の回転ウォブルと不透明度・アクセントカラーのパルス演出を付加します。
 * @target object, text, shape, image, code
 * @param wobbleDeg slider "揺れ角度 (°)" min=0 max=45 step=0.5 default=8
 * @param bpm number "テンポ (BPM)" min=30 max=240 step=1 default=120
 * @param pulseOpacity checkbox "不透明度パルス" default=false
 * @param accentColor color "ハイライト色" default="#f43f5e"
 * @param style select "波形スタイル" options="スムース:smooth,スナップ:snap,バウンス:bounce" default="smooth"
 */
export function evaluate(ctx, params) {
  const beatsPerSec = ctx.clamp(params.bpm, 1, 600) / 60;
  const phase = ctx.time * beatsPerSec + ctx.index * 0.25;
  let wave = Math.sin(phase * Math.PI * 2);

  if (params.style === 'snap') {
    wave = Math.sign(wave) * Math.pow(Math.abs(wave), 0.35);
  } else if (params.style === 'bounce') {
    const frac = phase - Math.floor(phase);
    wave = Math.abs(Math.sin(frac * Math.PI)) * 2 - 1;
  }

  ctx.transform.rz += wave * params.wobbleDeg;

  if (params.pulseOpacity) {
    const alphaFactor = 0.65 + 0.35 * (0.5 + 0.5 * wave);
    ctx.material.opacity = ctx.clamp(ctx.material.opacity * alphaFactor, 0.05, 1);
  }

  if (params.accentColor && ctx.object && typeof ctx.object.color === 'string') {
    if (wave > 0.5) {
      ctx.object.color = params.accentColor;
    }
  }
}
