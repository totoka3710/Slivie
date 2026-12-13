import { TextObject } from '@shared/schema/project';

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
