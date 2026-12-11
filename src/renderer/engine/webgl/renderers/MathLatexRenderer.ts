import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import { MathObject } from '@shared/schema/project';

export interface CompiledLatexSvg {
  svgMarkup: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
  error: string | null;
}

interface MathJaxEngineSingleton {
  adaptor: ReturnType<typeof liteAdaptor>;
  doc: ReturnType<typeof mathjax.document>;
}

let singleton: MathJaxEngineSingleton | null = null;
const compiledSvgCache = new Map<string, CompiledLatexSvg>();
const MAX_SVG_CACHE = 256;

function getMathJaxEngine(): MathJaxEngineSingleton {
  if (singleton) return singleton;
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const tex = new TeX({
    packages: AllPackages,
    formatError: (_jax: unknown, err: Error) => {
      throw err;
    },
  });
  const svg = new SVG({
    fontCache: 'none', // Embeds 100% self-contained inline <path> vectors, zero external font fetches!
  });
  const doc = mathjax.document('', {
    InputJax: tex,
    OutputJax: svg,
  });
  singleton = { adaptor, doc };
  return singleton;
}

/**
 * Synchronously compiles a LaTeX expression completely offline using MathJax `tex-svg`
 * into standalone inline vector `<svg>` markup with explicit stroke/fill color.
 */
export function compileLatexToSvg(
  latex: string,
  options: { displayMode?: boolean; color?: string } = {},
): CompiledLatexSvg {
  const displayMode = options.displayMode ?? true;
  const color = options.color ?? '#f8fafc';
  const trimmed = latex.trim();
  const cacheKey = `${displayMode ? 'D' : 'I'}|${color}|${trimmed}`;
  const cached = compiledSvgCache.get(cacheKey);
  if (cached) return cached;

  if (!trimmed) {
    return {
      svgMarkup: '',
      viewBoxWidth: 100,
      viewBoxHeight: 40,
      error: null,
    };
  }

  try {
    const { adaptor, doc } = getMathJaxEngine();
    const node = doc.convert(trimmed, { display: displayMode });
    let rawSvg = adaptor.innerHTML(node);

    // Ensure standalone SVG namespace and explicit color (since currentColor inside <img> defaults to black)
    if (!rawSvg.includes('xmlns="http://www.w3.org/2000/svg"')) {
      rawSvg = rawSvg.replace(
        '<svg ',
        '<svg xmlns="http://www.w3.org/2000/svg" ',
      );
    }
    rawSvg = rawSvg.replace(/currentColor/g, color);

    let viewBoxWidth = 1000;
    let viewBoxHeight = 500;
    const vbMatch = rawSvg.match(
      /viewBox="([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)"/,
    );
    if (vbMatch) {
      viewBoxWidth = Math.max(1, parseFloat(vbMatch[3]));
      viewBoxHeight = Math.max(1, parseFloat(vbMatch[4]));
    }

    // Set explicit pixel-ratio width & height attributes on <svg> so Image decoding scales cleanly
    const aspect = viewBoxWidth / Math.max(1, viewBoxHeight);
    const baseHeight = 512;
    const baseWidth = Math.max(32, Math.round(baseHeight * aspect));
    rawSvg = rawSvg
      .replace(/\swidth="[^"]*"/, ` width="${baseWidth}"`)
      .replace(/\sheight="[^"]*"/, ` height="${baseHeight}"`);

    const compiled: CompiledLatexSvg = {
      svgMarkup: rawSvg,
      viewBoxWidth,
      viewBoxHeight,
      error: null,
    };
    if (compiledSvgCache.size >= MAX_SVG_CACHE) {
      const firstKey = compiledSvgCache.keys().next().value;
      if (firstKey !== undefined) compiledSvgCache.delete(firstKey);
    }
    compiledSvgCache.set(cacheKey, compiled);
    return compiled;
  } catch (err) {
    return {
      svgMarkup: '',
      viewBoxWidth: 1000,
      viewBoxHeight: 300,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function buildMathCacheKey(
  obj: MathObject,
  qualityScale: number,
): string {
  return [
    Math.round(obj.transform.width),
    Math.round(obj.transform.height),
    qualityScale.toFixed(2),
    obj.latex,
    obj.color,
    obj.fontSize.toFixed(2),
    obj.displayMode ? 1 : 0,
    obj.padding ?? 24,
  ].join('|');
}

export function renderMathErrorToCanvas(
  obj: MathObject,
  errorText: string,
  qualityScale: number,
): HTMLCanvasElement | null {
  const w = Math.max(16, obj.transform.width);
  const h = Math.max(16, obj.transform.height);
  const scale = Math.min(1.5, Math.max(0.5, qualityScale), 1536 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(16, Math.round(w * scale));
  canvas.height = Math.max(16, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.scale(canvas.width / w, canvas.height / h);
  ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(10, 10, w - 20, h - 20, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#fecaca';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('LaTeX Syntax Error', w * 0.5, h * 0.42);

  ctx.fillStyle = '#fca5a5';
  ctx.font = '15px Consolas, monospace';
  ctx.fillText(errorText.slice(0, 72), w * 0.5, h * 0.62);
  ctx.restore();
  return canvas;
}

/**
 * Draws a decoded MathJax SVG Image onto a sized offscreen canvas respecting
 * `obj.fontSize`, `obj.padding`, and `qualityScale`, keeping crisp vector proportions.
 */
export function drawMathImageToCanvas(
  obj: MathObject,
  img: HTMLImageElement,
  compiled: CompiledLatexSvg,
  qualityScale: number,
): HTMLCanvasElement | null {
  const w = Math.max(16, obj.transform.width);
  const h = Math.max(16, obj.transform.height);
  const dpr = Math.min(2.0, Math.max(0.5, qualityScale * 1.25));
  const scale = Math.min(dpr, 2048 / Math.max(w, h));
  const texW = Math.max(16, Math.round(w * scale));
  const texH = Math.max(16, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const pad = obj.padding ?? 24;
  const availW = Math.max(12, w - pad * 2);
  const availH = Math.max(12, h - pad * 2);

  // MathJax internal unit is ~1000 units per 1em; compute desired natural pixel size from fontSize
  const naturalW = (compiled.viewBoxWidth / 1000) * obj.fontSize * 1.12;
  const naturalH = (compiled.viewBoxHeight / 1000) * obj.fontSize * 1.12;
  const fitFactor = Math.min(
    1,
    availW / Math.max(1, naturalW),
    availH / Math.max(1, naturalH),
  );
  const drawW = Math.max(4, naturalW * fitFactor);
  const drawH = Math.max(4, naturalH * fitFactor);
  const drawX = (w - drawW) * 0.5;
  const drawY = (h - drawH) * 0.5;

  ctx.save();
  ctx.scale(texW / w, texH / h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
  ctx.restore();

  return canvas;
}
