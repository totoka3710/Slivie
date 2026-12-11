import { easeOutCubic } from '@shared/math/easing';
import { TextObject } from '@shared/schema/project';

export interface PerCharAnimState {
  progress: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  rotateDeg: number;
  opacity: number;
}

/**
 * Parses a 1-based line highlight specification like "2", "1, 3-5", "2-4".
 * Empty / whitespace-only strings return an empty Set (meaning no lines are dimmed).
 */
export function parseHighlightLineSpec(
  spec: string,
  totalLines: number,
): Set<number> {
  const result = new Set<number>();
  const trimmed = spec.trim();
  if (!trimmed || totalLines <= 0) return result;

  const tokens = trimmed.split(/[\s,;]+/).filter(Boolean);
  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const a = Math.max(1, Math.min(totalLines, parseInt(rangeMatch[1], 10)));
      const b = Math.max(1, Math.min(totalLines, parseInt(rangeMatch[2], 10)));
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let line = lo; line <= hi; line++) {
        result.add(line);
      }
      continue;
    }
    const single = parseInt(token, 10);
    if (Number.isFinite(single) && single >= 1 && single <= totalLines) {
      result.add(single);
    }
  }
  return result;
}

const MORPH_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+=-';

/**
 * Deterministically interpolates between two text strings as `progress` moves 0 -> 1.
 * Smoothly blends string length and transitions characters progressively from left to right.
 */
export function interpolateTextStrings(
  fromText: string,
  toText: string,
  progress: number,
): string {
  const u = Math.max(0, Math.min(1, progress));
  if (u <= 1e-4) return fromText;
  if (u >= 1 - 1e-4) return toText;

  const fromChars = Array.from(fromText);
  const toChars = Array.from(toText);
  const maxLen = Math.max(fromChars.length, toChars.length);
  if (maxLen === 0) return '';

  const currentLen = Math.max(
    0,
    Math.round(fromChars.length + (toChars.length - fromChars.length) * u),
  );

  const out: string[] = [];
  for (let i = 0; i < currentLen; i++) {
    const threshold = (i + 0.5) / Math.max(1, maxLen);
    const fCh = fromChars[i];
    const tCh = toChars[i];

    if (fCh === '\n' && tCh === '\n') {
      out.push('\n');
      continue;
    }
    if (u >= threshold + 0.08) {
      if (tCh !== undefined) out.push(tCh);
    } else if (u <= threshold - 0.08) {
      if (fCh !== undefined) out.push(fCh);
      else if (tCh !== undefined) out.push(tCh);
    } else {
      // Frontier transition glyph (preserve newlines & spaces cleanly)
      const ref = tCh ?? fCh ?? ' ';
      if (ref === '\n' || ref === ' ' || ref === '\t') {
        out.push(ref);
      } else {
        const seed = Math.abs(
          Math.floor(u * 37) + i * 17 + (ref.codePointAt(0) ?? 0),
        );
        out.push(MORPH_GLYPHS[seed % MORPH_GLYPHS.length]);
      }
    }
  }

  return out.join('');
}

/**
 * Resolves the final displayed string for a TextObject after applying:
 * 1. Numeric count-up (`countUpEnabled`), OR
 * 2. Text string interpolation (`textMorphEnabled`), OR raw `content`
 * 3. Typewriter progressive reveal (`typewriterProgress`)
 */
export function resolveDisplayedText(obj: TextObject): string {
  let baseText: string;

  if (obj.countUpEnabled) {
    const p = Math.max(0, Math.min(1, obj.countProgress));
    const current = obj.countFrom + (obj.countTo - obj.countFrom) * p;
    const dec = Math.max(0, Math.min(6, Math.round(obj.decimals)));
    const formatted = current.toLocaleString('en-US', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    });
    baseText = `${obj.prefix}${formatted}${obj.suffix}`;
  } else if (obj.textMorphEnabled && obj.textMorphTarget !== undefined) {
    baseText = interpolateTextStrings(
      obj.content,
      obj.textMorphTarget,
      obj.textMorphProgress ?? 0,
    );
  } else {
    baseText = obj.content;
  }

  const tw = Math.max(0, Math.min(1, obj.typewriterProgress));
  if (tw >= 1 - 1e-4) {
    return baseText;
  }

  const chars = Array.from(baseText);
  if (chars.length === 0) return '';
  const visibleCount = Math.floor(chars.length * tw + 1e-6);
  const sliced = chars.slice(0, visibleCount).join('');
  if (obj.typewriterCursor !== false && tw > 1e-4) {
    return `${sliced}|`;
  }
  return sliced;
}

/**
 * Evaluates staggered per-character animation transforms (fade, translate, scale, rotate)
 * for character `charIndex` out of `totalChars`.
 */
export function computePerCharAnimState(
  charIndex: number,
  totalChars: number,
  obj: TextObject,
): PerCharAnimState {
  const globalProgress = Math.max(0, Math.min(1, obj.charAnimProgress));
  if (globalProgress >= 1 - 1e-5) {
    return {
      progress: 1,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
      rotateDeg: 0,
      opacity: 1,
    };
  }

  const stagger = Math.max(0, Math.min(0.92, obj.charStagger));
  const denom = Math.max(1, totalChars - 1);
  const charStart = totalChars > 1 ? (charIndex / denom) * stagger : 0;
  const charSpan = Math.max(0.05, 1 - stagger);
  const localU = Math.max(
    0,
    Math.min(1, (globalProgress - charStart) / charSpan),
  );
  const eased = easeOutCubic(localU);
  const inv = 1 - eased;

  return {
    progress: eased,
    offsetX: obj.charOffset.x * inv,
    offsetY: obj.charOffset.y * inv,
    scale: Math.max(0.02, obj.charScale + (1 - obj.charScale) * eased),
    rotateDeg: obj.charRotate * inv,
    opacity: Math.max(
      0,
      Math.min(1, obj.charOpacity + (1 - obj.charOpacity) * eased),
    ),
  };
}

export function buildTextCacheKey(
  obj: TextObject,
  qualityScale: number,
): string {
  return [
    Math.round(obj.transform.width),
    Math.round(obj.transform.height),
    qualityScale.toFixed(2),
    obj.content,
    obj.fontFamily,
    obj.fontSize.toFixed(2),
    obj.fontWeight,
    obj.color,
    obj.letterSpacing.toFixed(2),
    obj.lineHeight.toFixed(3),
    obj.textAlign,
    obj.charAnimProgress.toFixed(4),
    obj.charStagger.toFixed(3),
    obj.charOffset.x.toFixed(2),
    obj.charOffset.y.toFixed(2),
    obj.charScale.toFixed(3),
    obj.charRotate.toFixed(2),
    obj.charOpacity.toFixed(3),
    obj.typewriterProgress.toFixed(4),
    obj.typewriterCursor ? 1 : 0,
    obj.countUpEnabled ? 1 : 0,
    obj.countFrom.toFixed(3),
    obj.countTo.toFixed(3),
    obj.countProgress.toFixed(4),
    obj.decimals,
    obj.prefix,
    obj.suffix,
    obj.textMorphEnabled ? 1 : 0,
    obj.textMorphTarget ?? '',
    (obj.textMorphProgress ?? 0).toFixed(4),
    obj.highlightLines,
    obj.dimOpacity.toFixed(3),
    obj.dimBlur.toFixed(2),
    obj.padding ?? 24,
  ].join('|');
}

/**
 * Renders a TextObject's typography (with per-character kinetic animation, typewriter reveal,
 * numeric count-up / text interpolation, and specific-line dimming + blur highlight) onto
 * a high-DPI offscreen canvas ready for WebGL2 overlay upload.
 */
export function renderTextObjectToCanvas(
  obj: TextObject,
  qualityScale: number,
): HTMLCanvasElement | null {
  const w = Math.max(16, obj.transform.width);
  const h = Math.max(16, obj.transform.height);
  const dpr = Math.min(2.0, Math.max(0.5, qualityScale * 1.25));
  const maxDim = 2048;
  const scale = Math.min(dpr, maxDim / Math.max(w, h));
  const texW = Math.max(16, Math.round(w * scale));
  const texH = Math.max(16, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const displayed = resolveDisplayedText(obj);
  const lines = displayed.split(/\r?\n/);
  const totalLines = lines.length;
  const highlightedLines = parseHighlightLineSpec(
    obj.highlightLines,
    totalLines,
  );
  const hasLineHighlight = highlightedLines.size > 0;

  const padding = obj.padding ?? 24;
  const fontSize = Math.max(8, obj.fontSize);
  const lineStep = fontSize * Math.max(0.8, obj.lineHeight);
  const totalTextHeight = lines.length * lineStep;

  ctx.save();
  ctx.scale(texW / w, texH / h);
  ctx.font = `${obj.fontWeight} ${fontSize}px ${obj.fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  // Count total visible non-newline characters for continuous cross-line stagger
  const lineCharArrays = lines.map((ln) => Array.from(ln));
  const totalChars = lineCharArrays.reduce((sum, arr) => sum + arr.length, 0);

  const startY = (h - totalTextHeight) * 0.5 + lineStep * 0.5;
  let globalCharIdx = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const chars = lineCharArrays[lineIdx];
    const lineNum1 = lineIdx + 1;
    const isDimmed = hasLineHighlight && !highlightedLines.has(lineNum1);

    // Compute exact line advance width including letterSpacing
    const charWidths = chars.map((ch) => ctx.measureText(ch).width);
    const totalLineWidth =
      charWidths.reduce((a, b) => a + b, 0) +
      Math.max(0, chars.length - 1) * obj.letterSpacing;

    let cursorX: number;
    if (obj.textAlign === 'center') {
      cursorX = (w - totalLineWidth) * 0.5;
    } else if (obj.textAlign === 'right') {
      cursorX = w - padding - totalLineWidth;
    } else {
      cursorX = padding;
    }

    const lineY = startY + lineIdx * lineStep;

    ctx.save();
    if (isDimmed) {
      ctx.globalAlpha = Math.max(0, Math.min(1, obj.dimOpacity));
      if (obj.dimBlur > 0.05) {
        ctx.filter = `blur(${(obj.dimBlur * (texW / w)).toFixed(2)}px)`;
      }
    } else if (hasLineHighlight) {
      // Subtle warm glow behind focused highlighted line
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      const bandX = Math.max(8, cursorX - 12);
      const bandW = Math.min(w - bandX - 8, totalLineWidth + 24);
      ctx.beginPath();
      ctx.roundRect(bandX, lineY - lineStep * 0.44, bandW, lineStep * 0.88, 8);
      ctx.fill();
    }

    ctx.fillStyle = obj.color;

    for (let c = 0; c < chars.length; c++) {
      const ch = chars[c];
      const cw = charWidths[c];
      const anim = computePerCharAnimState(globalCharIdx, totalChars, obj);
      globalCharIdx++;

      const centerX = cursorX + cw * 0.5 + anim.offsetX;
      const centerY = lineY + anim.offsetY;

      if (anim.opacity > 0.005) {
        ctx.save();
        ctx.globalAlpha *= anim.opacity;
        ctx.translate(centerX, centerY);
        if (Math.abs(anim.rotateDeg) > 1e-3) {
          ctx.rotate((anim.rotateDeg * Math.PI) / 180);
        }
        if (Math.abs(anim.scale - 1) > 1e-3) {
          ctx.scale(anim.scale, anim.scale);
        }
        ctx.fillText(ch, -cw * 0.5, 0);
        ctx.restore();
      }

      cursorX += cw + obj.letterSpacing;
    }

    ctx.restore();
  }

  ctx.restore();
  return canvas;
}
