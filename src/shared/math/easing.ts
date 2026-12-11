import { BezierEasingSpec } from '../schema/project';
import { hexToRgbaTuple } from './geometry';

export const EASING_PRESETS: Record<
  Exclude<BezierEasingSpec['preset'], 'custom'>,
  BezierEasingSpec
> = {
  linear: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
  easeInOut: { preset: 'easeInOut', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
  easeOut: { preset: 'easeOut', x1: 0.16, y1: 1, x2: 0.3, y2: 1 },
  easeIn: { preset: 'easeIn', x1: 0.7, y1: 0, x2: 0.84, y2: 0 },
  spring: { preset: 'spring', x1: 0.22, y1: 1.32, x2: 0.36, y2: 1 },
  bounce: { preset: 'bounce', x1: 0.34, y1: 1.45, x2: 0.64, y2: 1 },
};

export function createEasingFromPreset(
  preset: Exclude<BezierEasingSpec['preset'], 'custom'>,
): BezierEasingSpec {
  return { ...EASING_PRESETS[preset] };
}

function sampleCurve(a: number, b: number, c: number, t: number): number {
  return ((a * t + b) * t + c) * t;
}

function sampleCurveDerivative(a: number, b: number, c: number, t: number): number {
  return (3 * a * t + 2 * b) * t + c;
}

/**
 * Solves 1D cubic Bezier Y(X) where P0=(0,0), P1=(x1,y1), P2=(x2,y2), P3=(1,1).
 * Uses Newton-Raphson iterations with bisection fallback for stability.
 */
export function solveCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x: number,
): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (Math.abs(x1 - y1) < 1e-6 && Math.abs(x2 - y2) < 1e-6) {
    return x;
  }

  const cx = 3 * Math.max(0, Math.min(1, x1));
  const bx = 3 * (Math.max(0, Math.min(1, x2)) - Math.max(0, Math.min(1, x1))) - cx;
  const ax = 1 - cx - bx;

  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;

  let s = x;
  for (let i = 0; i < 8; i++) {
    const xEst = sampleCurve(ax, bx, cx, s) - x;
    if (Math.abs(xEst) < 1e-7) {
      return sampleCurve(ay, by, cy, s);
    }
    const dEst = sampleCurveDerivative(ax, bx, cx, s);
    if (Math.abs(dEst) < 1e-6) break;
    s -= xEst / dEst;
  }

  // Fallback bisection in [0, 1]
  let lo = 0;
  let hi = 1;
  s = Math.max(0, Math.min(1, x));
  for (let i = 0; i < 14; i++) {
    const xEst = sampleCurve(ax, bx, cx, s);
    if (Math.abs(xEst - x) < 1e-7) break;
    if (x > xEst) {
      lo = s;
    } else {
      hi = s;
    }
    s = (lo + hi) * 0.5;
  }

  return sampleCurve(ay, by, cy, s);
}

/**
 * Analytic under-damped spring curve normalized to f(0) = 0 and f(1) = 1.
 */
export function evaluateSpringCurve(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const damping = 6.2;
  const omega = 13.5;
  const raw = (t: number): number =>
    1 - Math.exp(-damping * t) * (Math.cos(omega * t) + (damping / omega) * Math.sin(omega * t));
  const endVal = raw(1);
  return Math.abs(endVal) > 1e-6 ? raw(u) / endVal : u;
}

/**
 * Classic Robert Penner multi-bounce landing curve normalized to [0, 1].
 */
export function evaluateBounceCurve(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const n1 = 7.5625;
  const d1 = 2.75;
  let t = u;
  if (t < 1 / d1) {
    return n1 * t * t;
  }
  if (t < 2 / d1) {
    t -= 1.5 / d1;
    return n1 * t * t + 0.75;
  }
  if (t < 2.5 / d1) {
    t -= 2.25 / d1;
    return n1 * t * t + 0.9375;
  }
  t -= 2.625 / d1;
  return n1 * t * t + 0.984375;
}

export function evaluateEasing(spec: BezierEasingSpec, progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  switch (spec.preset) {
    case 'linear':
      return progress;
    case 'spring':
      return evaluateSpringCurve(progress);
    case 'bounce':
      return evaluateBounceCurve(progress);
    case 'easeInOut':
    case 'easeOut':
    case 'easeIn':
    case 'custom':
      return solveCubicBezier(spec.x1, spec.y1, spec.x2, spec.y2, progress);
  }
}

export function easeOutCubic(u: number): number {
  const clamped = Math.max(0, Math.min(1, u));
  const inv = 1 - clamped;
  return 1 - inv * inv * inv;
}

/**
 * Evaluates periodic waveform in [-1, 1] for `By` wave animations.
 */
export function evaluatePeriodicWaveform(
  waveform: 'sine' | 'cosine' | 'triangle' | 'sawtooth',
  frequencyHz: number,
  elapsedSeconds: number,
): number {
  const phase = elapsedSeconds * Math.max(0.001, frequencyHz);
  const c = ((phase % 1) + 1) % 1; // [0, 1)
  switch (waveform) {
    case 'sine':
      return Math.sin(c * Math.PI * 2);
    case 'cosine':
      return Math.cos(c * Math.PI * 2);
    case 'triangle': {
      const shifted = (c + 0.25) % 1;
      return 1 - 4 * Math.abs(shifted - 0.5);
    }
    case 'sawtooth': {
      const shifted = (c + 0.5) % 1;
      return 2 * shifted - 1;
    }
  }
}

function byteToHex(v: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(v)));
  return clamped.toString(16).padStart(2, '0');
}

export function interpolateHexColor(
  fromHex: string,
  toHex: string,
  alpha: number,
): string {
  const c0 = hexToRgbaTuple(fromHex, 1);
  const c1 = hexToRgbaTuple(toHex, 1);
  const r = (c0[0] + (c1[0] - c0[0]) * alpha) * 255;
  const g = (c0[1] + (c1[1] - c0[1]) * alpha) * 255;
  const b = (c0[2] + (c1[2] - c0[2]) * alpha) * 255;
  return `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
}
